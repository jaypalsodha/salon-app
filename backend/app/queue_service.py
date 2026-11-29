"""Persist live queue entries and refresh salon wait_cache."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from app.database import db, parse_object_id
from app.staffing import available_capacity, staff_on_leave
from app.timeutil import iso_z, to_ist, utcnow, week_hours
from app.config import settings
from app.notifications import has_event, log_event
from app.wait_time import (
    DEFAULT_BUFFER_MIN,
    DEFAULT_DONE_PROMPT_BUFFER_MIN,
    DEFAULT_GRACE_NO_SHOW_MIN,
    DEFAULT_STALE_OWNER_MIN,
    DurationStat,
    QueuePerson,
    estimate_wait,
    public_wait_payload,
    record_duration_sample,
    should_mark_no_show,
    should_prompt_done,
    simulate_assignment,
)


ACTIVE_STATUSES = ("waiting", "in_service")


def _oid(value: Any):
    if hasattr(value, "binary"):
        return value
    return parse_object_id(str(value))


def public_queue_entry(doc: dict, *, now: datetime | None = None) -> dict:
    now = now or utcnow()
    prompt_done = False
    if doc.get("status") == "in_service" and doc.get("started_at"):
        person = _as_person(doc)
        prompt_done = should_prompt_done(
            person,
            now,
            done_prompt_buffer_min=int(doc.get("done_prompt_buffer_min") or DEFAULT_DONE_PROMPT_BUFFER_MIN),
        )
    return {
        "id": str(doc["_id"]),
        "salon_id": doc.get("salon_id"),
        "booking_id": str(doc["booking_id"]) if doc.get("booking_id") else None,
        "status": doc.get("status"),
        "source": doc.get("source"),
        "customer_name": doc.get("customer_name") or "Guest",
        "customer_phone": doc.get("customer_phone") or "",
        "service_ids": list(doc.get("service_ids") or []),
        "service_name": doc.get("service_name_snapshot") or "",
        "price_inr": int(doc.get("price_snapshot") or 0),
        "duration_min": int(doc.get("duration_plan_min") or 30),
        "joined_at": iso_z(doc.get("joined_at")),
        "started_at": iso_z(doc.get("started_at")),
        "finished_at": iso_z(doc.get("finished_at")),
        "estimated_start_at": iso_z(doc.get("estimated_start_at")),
        "reserved_start_at": iso_z(doc.get("reserved_start_at")),
        "prompt_done": prompt_done,
        "payment_status": doc.get("payment_status"),
        "reference": doc.get("reference"),
        "chair_no": int(doc["chair_no"]) if doc.get("chair_no") else None,
        "staff_id": doc.get("staff_id"),
        "staff_name": doc.get("staff_name"),
    }


def _as_person(doc: dict) -> QueuePerson:
    return QueuePerson(
        id=str(doc["_id"]),
        status=doc.get("status") or "waiting",
        source=doc.get("source") or "app",
        duration_min=int(doc.get("duration_plan_min") or 30),
        joined_at=doc.get("joined_at") or utcnow(),
        started_at=doc.get("started_at"),
        service_ids=tuple(doc.get("service_ids") or ()),
        reserved_start_at=doc.get("reserved_start_at"),
    )


async def load_salon_for_owner(owner: dict) -> dict:
    if not owner.get("salon_id"):
        raise ValueError("no_salon")
    salon = await db.salons.find_one({"_id": parse_object_id(owner["salon_id"])})
    if not salon:
        raise ValueError("salon_missing")
    return salon


async def list_active_entries(salon_id: str) -> list[dict]:
    rows = await db.queue_entries.find({
        "salon_id": salon_id,
        "status": {"$in": list(ACTIVE_STATUSES)},
    }).sort("joined_at", 1).to_list(200)
    return rows


def _is_live_queue_booking(booking: dict) -> bool:
    """Walk-in / app join rows already have queue entries; do not re-import as appointments."""
    if booking.get("fulfillment") == "queue":
        return True
    if booking.get("source") in {"walk_in", "app"}:
        return True
    return False


def public_upcoming_booking(booking: dict) -> dict:
    start_at = booking.get("start_at")
    return {
        "id": str(booking["_id"]),
        "booking_id": str(booking["_id"]),
        "customer_name": booking.get("customer_name") or "Guest",
        "customer_phone": booking.get("customer_phone") or "",
        "service_name": booking.get("service_name_snapshot") or "Service",
        "price_inr": int(booking.get("price_snapshot") or 0),
        "duration_min": int(booking.get("duration_snapshot") or 30),
        "start_at": iso_z(start_at),
        "reference": booking.get("reference"),
        "status": booking.get("status") or "confirmed",
    }


async def list_upcoming_appointments(salon: dict, *, now: datetime | None = None) -> list[dict]:
    """
    Book-for-later visits from now through end of tomorrow (IST) that are not already
    on the live queue. Today's due slots are also synced into waiting via sync_today_appointments.
    """
    from app.routers.bookings import as_utc_naive

    salon_id = str(salon["_id"])
    now = now or utcnow()
    ist_now = to_ist(now)
    day_start_ist = ist_now.replace(hour=0, minute=0, second=0, microsecond=0)
    end_utc = as_utc_naive(day_start_ist + timedelta(days=2))

    bookings = await db.bookings.find({
        "salon_id": salon_id,
        "status": {"$in": ["confirmed", "pending_payment"]},
        "start_at": {"$gte": now, "$lt": end_utc},
    }).sort("start_at", 1).to_list(80)

    upcoming: list[dict] = []
    for booking in bookings:
        if _is_live_queue_booking(booking):
            continue
        active = await db.queue_entries.find_one({
            "booking_id": str(booking["_id"]),
            "status": {"$in": list(ACTIVE_STATUSES)},
        })
        if active:
            continue
        upcoming.append(public_upcoming_booking(booking))
    return upcoming


async def sync_today_appointments(salon: dict) -> None:
    """Ensure today's confirmed appointments appear in the live queue."""
    from app.routers.bookings import as_utc_naive

    salon_id = str(salon["_id"])
    now = utcnow()
    ist_now = to_ist(now)
    day_start_ist = ist_now.replace(hour=0, minute=0, second=0, microsecond=0)
    day_end_ist = day_start_ist + timedelta(days=1)
    start_utc = as_utc_naive(day_start_ist)
    end_utc = as_utc_naive(day_end_ist)

    bookings = await db.bookings.find({
        "salon_id": salon_id,
        "status": {"$in": ["confirmed", "pending_payment"]},
        "start_at": {"$gte": start_utc, "$lt": end_utc},
    }).to_list(200)

    for booking in bookings:
        if _is_live_queue_booking(booking):
            continue
        existing = await db.queue_entries.find_one({"booking_id": str(booking["_id"])})
        if existing:
            continue
        service_ids = [booking.get("service_id")] if booking.get("service_id") else []
        duration = int(booking.get("duration_snapshot") or 30)
        start_at = booking.get("start_at") or now
        if isinstance(start_at, datetime) and start_at.tzinfo is not None:
            start_at = start_at.replace(tzinfo=None)
        doc = {
            "salon_id": salon_id,
            "booking_id": str(booking["_id"]),
            "user_id": str(booking["user_id"]) if booking.get("user_id") is not None else None,
            "status": "waiting",
            "source": "appointment",
            "customer_name": booking.get("customer_name") or "Guest",
            "customer_phone": booking.get("customer_phone") or "",
            "service_ids": service_ids,
            "service_name_snapshot": booking.get("service_name_snapshot") or "",
            "price_snapshot": int(booking.get("price_snapshot") or 0),
            "duration_plan_min": duration,
            "joined_at": booking.get("created_at") or start_at,
            "started_at": None,
            "finished_at": None,
            "reserved_start_at": start_at,
            "estimated_start_at": start_at,
            "payment_status": booking.get("payment_status"),
            "reference": booking.get("reference"),
            "idempotency_key": f"booking:{booking['_id']}",
            "created_at": now,
            "updated_at": now,
        }
        try:
            await db.queue_entries.insert_one(doc)
        except Exception:
            # Unique race on idempotency — ignore
            pass


def closing_at_for_salon(salon: dict, now: datetime) -> datetime | None:
    hours = week_hours(salon)
    ist = to_ist(now)
    day_key = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")[ist.weekday()]
    row = next((item for item in hours if item["day"] == day_key), None)
    if not row or row.get("closed"):
        return now
    close = row.get("close_time") or salon.get("close_time") or "20:00"
    hour, minute = [int(part) for part in close.split(":")[:2]]
    close_ist = ist.replace(hour=hour, minute=minute, second=0, microsecond=0)
    from app.routers.bookings import as_utc_naive
    return as_utc_naive(close_ist)


def live_status_of(salon: dict, now: datetime) -> str:
    status = salon.get("live_status")
    if status in {"open", "busy", "closed"}:
        return status
    closing = closing_at_for_salon(salon, now)
    if closing is not None and now >= closing:
        return "closed"
    hours = week_hours(salon)
    ist = to_ist(now)
    day_key = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")[ist.weekday()]
    row = next((item for item in hours if item["day"] == day_key), None)
    if row and row.get("closed"):
        return "closed"
    open_time = (row or {}).get("open_time") or salon.get("open_time") or "10:00"
    hour, minute = [int(part) for part in open_time.split(":")[:2]]
    open_ist = ist.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if ist < open_ist:
        return "closed"
    return "open"


async def stats_map(salon: dict) -> dict[str, DurationStat]:
    salon_id = str(salon["_id"])
    rows = await db.service_duration_stats.find({"salon_id": salon_id}).to_list(100)
    by_id = {row.get("service_id"): row for row in rows}
    out: dict[str, DurationStat] = {}
    for service in salon.get("services") or []:
        sid = service.get("id")
        if not sid:
            continue
        row = by_id.get(sid) or {}
        samples = tuple(int(v) for v in (row.get("samples") or []) if int(v) > 0)
        out[sid] = DurationStat(
            service_id=sid,
            default_min=int(service.get("duration_min") or 30),
            samples=samples,
        )
    return out


async def refresh_wait_cache(salon: dict) -> dict:
    now = utcnow()
    salon_id = str(salon["_id"])
    entries = await list_active_entries(salon_id)
    in_service = [_as_person(doc) for doc in entries if doc.get("status") == "in_service"]
    waiting = [_as_person(doc) for doc in entries if doc.get("status") == "waiting"]
    appointments = [
        _as_person(doc)
        for doc in entries
        if doc.get("source") == "appointment" and doc.get("reserved_start_at") and doc.get("status") == "waiting"
    ]
    stats = await stats_map(salon)
    sample_count = sum(len(stat.samples) for stat in stats.values())
    chairs = available_capacity(salon, to_ist(now).date())
    staff = salon.get("staff") or []
    present = None
    if staff:
        present = sum(1 for person in staff if person.get("id") and not staff_on_leave(person, to_ist(now).date()))

    estimate = estimate_wait(
        now=now,
        chairs=chairs or int(salon.get("chairs") or 1),
        staff_present=present,
        in_service=in_service,
        waiting=waiting,
        appointments=appointments,
        buffer_min=int(salon.get("buffer_between_min") or DEFAULT_BUFFER_MIN),
        closing_at=closing_at_for_salon(salon, now),
        live_status=live_status_of(salon, now),  # type: ignore[arg-type]
        owner_last_active_at=salon.get("owner_last_active_at") or salon.get("wait_cache", {}).get("updated_at"),
        stale_after_min=int(salon.get("stale_after_min") or DEFAULT_STALE_OWNER_MIN),
        stats_by_service=stats,
        sample_count=sample_count,
    )
    payload = public_wait_payload(estimate)
    payload["updated_at"] = iso_z(now)
    assignments = simulate_assignment(
        now=now,
        chairs=chairs or int(salon.get("chairs") or 1),
        in_service=in_service,
        waiting=waiting,
        buffer_min=int(salon.get("buffer_between_min") or DEFAULT_BUFFER_MIN),
        stats_by_service=stats,
    )
    by_id = {row["id"]: row for row in assignments}
    for doc in entries:
        row = by_id.get(str(doc["_id"]))
        if not row:
            continue
        patch = {
            "estimated_start_at": row["estimated_start_at"],
            "updated_at": now,
        }
        # Freeze first moment they were ready for a chair so grace does not reset on every poll.
        if doc.get("status") == "waiting" and not doc.get("turn_ready_at"):
            est = row["estimated_start_at"]
            if est and est <= now:
                patch["turn_ready_at"] = est
                doc["turn_ready_at"] = est
        await db.queue_entries.update_one(
            {"_id": doc["_id"]},
            {"$set": patch},
        )
    await db.salons.update_one(
        {"_id": salon["_id"]},
        {"$set": {"wait_cache": payload, "owner_last_active_at": now}},
    )
    return payload


async def record_service_sample(salon_id: str, service_ids: list[str], actual_min: int, defaults: dict[str, int]) -> None:
    if actual_min <= 0 or not service_ids:
        return
    per = max(1, int(round(actual_min / len(service_ids))))
    for service_id in service_ids:
        existing = await db.service_duration_stats.find_one({"salon_id": salon_id, "service_id": service_id})
        samples = list((existing or {}).get("samples") or [])
        default_min = int(defaults.get(service_id) or per)
        next_samples = list(record_duration_sample(samples, per, default_min=default_min))
        avg = int(round(sum(next_samples) / len(next_samples))) if next_samples else default_min
        payload = {
            "salon_id": salon_id,
            "service_id": service_id,
            "samples": next_samples,
            "avg_actual_min": avg,
            "sample_count": len(next_samples),
            "updated_at": utcnow(),
        }
        if existing:
            await db.service_duration_stats.update_one({"_id": existing["_id"]}, {"$set": payload})
        else:
            payload["created_at"] = utcnow()
            await db.service_duration_stats.insert_one(payload)


def leave_ahead_for_salon(salon: dict | None) -> int:
    """Minutes before ETA to nudge the next guest to leave now."""
    if salon and salon.get("leave_ahead_min") is not None:
        try:
            return max(5, min(120, int(salon["leave_ahead_min"])))
        except (TypeError, ValueError):
            pass
    return int(settings.NOTIFY_LEAVE_AHEAD_MIN)


async def apply_queue_automation(salon: dict) -> dict:
    """Auto no-show past grace; log leave_now once per waiting entry."""
    now = utcnow()
    salon_id = str(salon["_id"])
    grace = int(salon.get("grace_no_show_min") or DEFAULT_GRACE_NO_SHOW_MIN)
    leave_ahead = leave_ahead_for_salon(salon)
    entries = await list_active_entries(salon_id)
    no_shows = 0
    leave_now = 0
    warnings = 0

    today_ist = to_ist(now).date()

    async def mark_no_show(doc: dict, *, reason: str) -> None:
        nonlocal no_shows
        entry_id = str(doc["_id"])
        await db.queue_entries.update_one(
            {"_id": doc["_id"], "status": "waiting"},
            {"$set": {
                "status": "no_show",
                "finished_at": now,
                "updated_at": now,
                "previous_status": "waiting",
                "auto_no_show": True,
                "auto_no_show_reason": reason,
            }},
        )
        if doc.get("booking_id"):
            await db.bookings.update_one(
                {"_id": parse_object_id(doc["booking_id"])},
                {"$set": {"status": "no_show", "updated_at": now}},
            )
        await log_event(
            "no_show",
            salon_id=salon_id,
            user_id=doc.get("user_id"),
            queue_entry_id=entry_id,
            phone=doc.get("customer_phone"),
            payload={"auto": True, "reason": reason},
            idempotent=True,
        )
        no_shows += 1

    for doc in list(entries):
        if doc.get("status") != "waiting":
            continue
        entry_id = str(doc["_id"])
        person = _as_person(doc)
        joined = doc.get("joined_at")
        # Overnight leftovers: waiting from a previous IST day never stay on Today.
        if joined and to_ist(joined).date() < today_ist:
            await mark_no_show(doc, reason="overnight")
            continue

        # Prefer frozen turn_ready_at so refresh_wait_cache cannot reset the grace clock.
        ready = doc.get("turn_ready_at")
        if ready is None:
            est = doc.get("estimated_start_at")
            if est and est <= now:
                ready = est
                if not doc.get("turn_ready_at"):
                    await db.queue_entries.update_one(
                        {"_id": doc["_id"]},
                        {"$set": {"turn_ready_at": est, "updated_at": now}},
                    )
                    doc["turn_ready_at"] = est

        if ready is not None:
            warn_at = ready + timedelta(minutes=max(1, grace // 2))
            if now >= warn_at and now < ready + timedelta(minutes=grace):
                if not await has_event("no_show_warning", entry_id):
                    await log_event(
                        "no_show_warning",
                        salon_id=salon_id,
                        user_id=doc.get("user_id"),
                        queue_entry_id=entry_id,
                        phone=doc.get("customer_phone"),
                        payload={"grace_no_show_min": grace},
                        idempotent=True,
                    )
                    warnings += 1

            if should_mark_no_show(person, now, grace_no_show_min=grace, turn_ready_at=ready):
                await mark_no_show(doc, reason="grace")
                continue

        est = doc.get("estimated_start_at")
        if est and now >= est - timedelta(minutes=leave_ahead):
            if not await has_event("leave_now", entry_id):
                await log_event(
                    "leave_now",
                    salon_id=salon_id,
                    user_id=doc.get("user_id"),
                    queue_entry_id=entry_id,
                    phone=doc.get("customer_phone"),
                    payload={
                        "estimated_start_at": iso_z(est),
                        "leave_ahead_min": leave_ahead,
                    },
                    idempotent=True,
                )
                leave_now += 1

    if no_shows:
        await refresh_wait_cache(salon)
    return {"no_shows": no_shows, "leave_now": leave_now, "warnings": warnings}


async def build_owner_queue_payload(salon: dict) -> dict:
    now = utcnow()
    await sync_today_appointments(salon)
    # reload salon for latest live_status
    salon = await db.salons.find_one({"_id": salon["_id"]}) or salon
    automation = await apply_queue_automation(salon)
    wait = await refresh_wait_cache(salon)
    entries = await list_active_entries(str(salon["_id"]))
    # Also surface unpaid done from today for Got money (linked bookings)
    unpaid = await db.queue_entries.find({
        "salon_id": str(salon["_id"]),
        "status": "done",
        "payment_status": "due",
        "finished_at": {"$gte": now - timedelta(hours=16)},
    }).sort("finished_at", -1).to_list(50)
    needs_pay = unpaid
    recent_no_shows = await db.queue_entries.find({
        "salon_id": str(salon["_id"]),
        "status": "no_show",
        "finished_at": {"$gte": now - timedelta(hours=6)},
    }).sort("finished_at", -1).to_list(20)

    services = salon.get("services") or []
    default_service_id = salon.get("default_service_id") or (services[0]["id"] if services else None)
    today = to_ist(now).date()
    staff = [
        {
            "id": person.get("id"),
            "name": person.get("name"),
            "on_leave": staff_on_leave(person, today),
        }
        for person in (salon.get("staff") or [])
        if person.get("id") and person.get("name")
    ]
    rating_count = int(salon.get("rating_count") or 0)
    rating_avg = (
        round(float(salon.get("rating_sum") or 0) / rating_count, 1)
        if rating_count
        else None
    )
    upcoming = await list_upcoming_appointments(salon, now=now)
    return {
        "salon": {
            "id": str(salon["_id"]),
            "name": salon.get("name") or "",
            "chairs": int(salon.get("chairs") or 1),
            "live_status": live_status_of(salon, now),
            "is_active": bool(salon.get("is_active")),
            "default_service_id": default_service_id,
            "rating": rating_avg,
            "review_count": rating_count,
            "services": [
                {
                    "id": s.get("id"),
                    "name": s.get("name"),
                    "price_inr": s.get("price_inr"),
                    "duration_min": s.get("duration_min"),
                    "category": s.get("category"),
                }
                for s in services
                if s.get("id") and s.get("name")
            ],
            "staff": staff,
            "grace_no_show_min": int(salon.get("grace_no_show_min") or DEFAULT_GRACE_NO_SHOW_MIN),
            "leave_ahead_min": leave_ahead_for_salon(salon),
            "done_prompt_buffer_min": int(salon.get("done_prompt_buffer_min") or DEFAULT_DONE_PROMPT_BUFFER_MIN),
        },
        "wait": wait,
        "entries": [public_queue_entry(doc, now=now) for doc in entries],
        "upcoming": upcoming,
        "needs_payment": [public_queue_entry(doc, now=now) for doc in needs_pay],
        "recent_no_shows": [public_queue_entry(doc, now=now) for doc in recent_no_shows],
        "automation": automation,
    }


WAIT_CACHE_FRESH_SEC = 120


def compact_wait(wait: dict | None) -> dict | None:
    if not wait:
        return None
    return {
        "badge": wait.get("badge"),
        "label": wait.get("label"),
        "wait_min": wait.get("wait_min"),
        "wait_min_low": wait.get("wait_min_low"),
        "wait_min_high": wait.get("wait_min_high"),
        "people_ahead": wait.get("people_ahead"),
        "live_status": wait.get("live_status"),
        "accept_joins": wait.get("accept_joins"),
        "stale": wait.get("stale"),
        "confidence": wait.get("confidence"),
        "estimated_start_at": wait.get("estimated_start_at"),
        "updated_at": wait.get("updated_at"),
    }


def _parse_iso_naive(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return value.replace(tzinfo=None) if value.tzinfo else value
    if not value or not isinstance(value, str):
        return None
    try:
        text = value.replace("Z", "")
        return datetime.fromisoformat(text)
    except ValueError:
        return None


async def wait_for_salon(salon: dict, *, force: bool = False) -> dict:
    """Return wait_cache, refreshing when missing or older than ~2 minutes."""
    now = utcnow()
    cached = salon.get("wait_cache")
    updated = _parse_iso_naive((cached or {}).get("updated_at"))
    fresh = (
        not force
        and cached
        and updated is not None
        and (now - updated).total_seconds() <= WAIT_CACHE_FRESH_SEC
    )
    if fresh:
        return compact_wait(cached) or cached
    return compact_wait(await refresh_wait_cache(salon)) or {}


async def public_salon_queue_summary(salon: dict) -> dict:
    wait = await wait_for_salon(salon)
    entries = await list_active_entries(str(salon["_id"]))
    waiting = sum(1 for doc in entries if doc.get("status") == "waiting")
    in_service = sum(1 for doc in entries if doc.get("status") == "in_service")
    return {
        "salon_id": str(salon["_id"]),
        "waiting": waiting,
        "in_service": in_service,
        "live_status": (wait or {}).get("live_status") or live_status_of(salon, utcnow()),
        "wait": wait,
    }


def resolve_services(salon: dict, service_ids: list[str]) -> list[dict]:
    catalog = {s.get("id"): s for s in (salon.get("services") or []) if s.get("id")}
    picked = []
    for sid in service_ids:
        service = catalog.get(sid)
        if not service:
            raise ValueError(f"unknown_service:{sid}")
        picked.append(service)
    if not picked:
        raise ValueError("no_service")
    return picked


def waiting_position(entries: list[dict], entry_id: str) -> int | None:
    waiting = [doc for doc in entries if doc.get("status") == "waiting"]
    waiting.sort(key=lambda doc: doc.get("joined_at") or utcnow())
    for index, doc in enumerate(waiting, start=1):
        if str(doc["_id"]) == str(entry_id):
            return index
    return None


async def create_app_join(
    *,
    salon: dict,
    user: dict,
    service_ids: list[str],
    customer_name: str,
    customer_phone: str,
    idempotency_key: str,
    generate_reference,
    duplicate_key_errors: tuple,
) -> dict:
    """Create linked booking + queue entry for a customer app join."""
    now = utcnow()
    salon_id = str(salon["_id"])
    user_id = str(user["_id"])

    existing_key = await db.queue_entries.find_one({"salon_id": salon_id, "idempotency_key": idempotency_key})
    if existing_key:
        return public_queue_entry(existing_key, now=now)

    active = await db.queue_entries.find_one({
        "salon_id": salon_id,
        "user_id": user_id,
        "status": {"$in": list(ACTIVE_STATUSES)},
    })
    if active:
        raise ValueError("already_in_queue")

    services = resolve_services(salon, service_ids)
    primary = services[0]
    duration = sum(int(s.get("duration_min") or 30) for s in services)
    price = sum(int(s.get("price_inr") or 0) for s in services)
    service_name = " + ".join(s.get("name") or "Service" for s in services)

    booking = {
        "user_id": user["_id"],
        "salon_id": salon_id,
        "service_id": primary["id"],
        "service_ids": [s["id"] for s in services],
        "service_name_snapshot": service_name,
        "price_snapshot": price,
        "duration_snapshot": duration,
        "start_at": now,
        "slot_starts": [now],
        "customer_name": customer_name,
        "customer_phone": customer_phone,
        "status": "confirmed",
        "payment_mode": "at_salon",
        "payment_status": "due",
        "source": "app",
        "staff_id": None,
        "staff_name": None,
        "hold_expires_at": None,
        "fulfillment": "queue",
        "created_at": now,
        "updated_at": now,
        "rating": None,
    }
    booking_result = None
    for _ in range(5):
        booking["reference"] = generate_reference()
        try:
            booking_result = await db.bookings.insert_one(booking)
            break
        except duplicate_key_errors:
            booking_result = None
    if booking_result is None:
        raise ValueError("booking_failed")

    entry = {
        "salon_id": salon_id,
        "booking_id": str(booking_result.inserted_id),
        "user_id": user_id,
        "status": "waiting",
        "source": "app",
        "customer_name": customer_name,
        "customer_phone": customer_phone,
        "service_ids": [s["id"] for s in services],
        "service_name_snapshot": service_name,
        "price_snapshot": price,
        "duration_plan_min": duration,
        "joined_at": now,
        "started_at": None,
        "finished_at": None,
        "reserved_start_at": None,
        "estimated_start_at": now,
        "payment_status": "due",
        "reference": booking["reference"],
        "idempotency_key": idempotency_key,
        "created_at": now,
        "updated_at": now,
    }
    try:
        inserted = await db.queue_entries.insert_one(entry)
    except Exception:
        existing = await db.queue_entries.find_one({"salon_id": salon_id, "idempotency_key": idempotency_key})
        if existing:
            return public_queue_entry(existing, now=now)
        raise
    entry["_id"] = inserted.inserted_id
    await db.bookings.update_one(
        {"_id": booking_result.inserted_id},
        {"$set": {"queue_entry_id": str(entry["_id"])}},
    )
    await refresh_wait_cache(salon)
    return public_queue_entry(entry, now=now)


async def customer_tracking_payload(user: dict) -> dict:
    now = utcnow()
    user_id = str(user["_id"])
    rows = await db.queue_entries.find({
        "user_id": user_id,
        "status": {"$in": list(ACTIVE_STATUSES) + ["done", "cancelled", "no_show"]},
    }).sort("joined_at", -1).to_list(20)

    # Prefer active; fall back to recent terminal for tracking screen after Done/cancel
    active = [doc for doc in rows if doc.get("status") in ACTIVE_STATUSES]
    recent = active or rows[:3]
    items = []
    for doc in recent:
        salon = await db.salons.find_one({"_id": parse_object_id(doc["salon_id"])})
        if salon and doc.get("status") in ACTIVE_STATUSES:
            await apply_queue_automation(salon)
            # reload entry after possible auto no-show
            fresh = await db.queue_entries.find_one({"_id": doc["_id"]})
            if fresh:
                doc = fresh
        wait = await wait_for_salon(salon) if salon else None
        entries = await list_active_entries(doc["salon_id"]) if salon else []
        position = waiting_position(entries, str(doc["_id"])) if doc.get("status") == "waiting" else None
        people_ahead = max(0, (position - 1)) if position else (wait or {}).get("people_ahead")
        leave_ahead = leave_ahead_for_salon(salon)
        est = doc.get("estimated_start_at")
        # Only nudge the next guest (#1). People further back should not leave home yet.
        head_out_soon = bool(
            doc.get("status") == "waiting"
            and position == 1
            and est
            and now >= est - timedelta(minutes=leave_ahead)
        )
        pub = public_queue_entry(doc, now=now)
        pub.update({
            "position": position,
            "people_ahead": people_ahead if doc.get("status") == "waiting" else 0,
            "salon_name": (salon or {}).get("name") or "",
            "salon_address": (salon or {}).get("address") or "",
            "salon_area": (salon or {}).get("area") or "",
            "salon_lat": (salon or {}).get("lat"),
            "salon_lng": (salon or {}).get("lng"),
            "wait": wait,
            "head_out_soon": head_out_soon,
            "leave_ahead_min": leave_ahead,
        })
        items.append(pub)
    return {"entries": items}


async def cancel_queue_entry(*, entry: dict, user: dict) -> dict:
    now = utcnow()
    if str(entry.get("user_id") or "") != str(user["_id"]):
        raise ValueError("forbidden")
    if entry.get("status") != "waiting":
        raise ValueError("not_waiting")
    await db.queue_entries.update_one(
        {"_id": entry["_id"], "status": "waiting"},
        {"$set": {"status": "cancelled", "finished_at": now, "updated_at": now}},
    )
    if entry.get("booking_id"):
        await db.bookings.update_one(
            {"_id": parse_object_id(entry["booking_id"])},
            {"$set": {"status": "cancelled", "updated_at": now}},
        )
    await log_event(
        "queue_cancelled",
        salon_id=str(entry.get("salon_id")),
        user_id=str(user["_id"]),
        queue_entry_id=str(entry["_id"]),
        phone=entry.get("customer_phone"),
        idempotent=True,
    )
    salon = await db.salons.find_one({"_id": parse_object_id(entry["salon_id"])})
    if salon:
        await refresh_wait_cache(salon)
    fresh = await db.queue_entries.find_one({"_id": entry["_id"]})
    return public_queue_entry(fresh or entry, now=now)
