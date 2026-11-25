"""Owner live-queue API (Phase 3) + customer join/track/cancel (Phase 4)."""

from __future__ import annotations

import secrets
from datetime import timedelta

from fastapi import APIRouter, Depends, Header, HTTPException

from app.database import db, parse_object_id
from app.models import LiveStatusUpdate, QueueCollectBody, QueueJoinCreate, QueueStartBody, QueueWalkInCreate
from app.queue_service import (
    build_owner_queue_payload,
    cancel_queue_entry,
    create_app_join,
    customer_tracking_payload,
    live_status_of,
    load_salon_for_owner,
    public_queue_entry,
    record_service_sample,
    refresh_wait_cache,
    wait_for_salon,
)
from app.notifications import log_event
from app.routers.auth import get_current_owner, get_current_user
from app.routers.bookings import DUPLICATE_KEY_ERRORS, generate_reference
from app.staffing import staff_on_leave
from app.timeutil import to_ist, utcnow

router = APIRouter()


def _idempotency(header_value: str | None, body_value: str | None) -> str:
    key = (header_value or body_value or "").strip()
    if key:
        return key[:80]
    return secrets.token_urlsafe(12)


async def _salon(owner: dict) -> dict:
    try:
        return await load_salon_for_owner(owner)
    except ValueError as exc:
        if str(exc) == "no_salon":
            raise HTTPException(400, "Add your salon first") from exc
        raise HTTPException(404, "Salon not found") from exc


@router.get("/owner/queue")
async def owner_queue(owner=Depends(get_current_owner)):
    salon = await _salon(owner)
    return await build_owner_queue_payload(salon)


@router.patch("/owner/salon/live-status")
async def set_live_status(data: LiveStatusUpdate, owner=Depends(get_current_owner)):
    salon = await _salon(owner)
    now = utcnow()
    await db.salons.update_one(
        {"_id": salon["_id"]},
        {"$set": {"live_status": data.live_status, "owner_last_active_at": now, "updated_at": now}},
    )
    salon["live_status"] = data.live_status
    wait = await refresh_wait_cache(salon)
    return {"live_status": data.live_status, "wait": wait}


@router.post("/owner/queue/walk-in")
async def queue_walk_in(
    data: QueueWalkInCreate,
    owner=Depends(get_current_owner),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
):
    salon = await _salon(owner)
    if not salon.get("is_active"):
        raise HTTPException(400, "Salon listing is not live yet")
    status = live_status_of(salon, utcnow())
    if status == "closed":
        raise HTTPException(400, "Salon is closed. Set status to Open first.")

    services = salon.get("services") or []
    service = next((item for item in services if item.get("id") == data.service_id), None)
    if not service:
        # Fall back to default / first service
        default_id = salon.get("default_service_id")
        service = next((item for item in services if item.get("id") == default_id), None) or (services[0] if services else None)
    if not service:
        raise HTTPException(400, "Add a service in Salon settings first")

    key = _idempotency(idempotency_key, data.idempotency_key)
    existing = await db.queue_entries.find_one({"salon_id": str(salon["_id"]), "idempotency_key": key})
    if existing:
        return public_queue_entry(existing)

    now = utcnow()
    name = data.customer_name or "Walk-in"
    phone = data.customer_phone or ""
    user_id = None
    # Real mobiles link to a customer account so finished visits can be rated.
    if phone.isdigit() and len(phone) == 10 and phone[0] in "6789":
        user = await db.users.find_one({"phone": phone, "deleted_at": None})
        if user:
            user_id = user["_id"]
        else:
            user_id = (await db.users.insert_one({
                "phone": phone,
                "name": name,
                "google_sub": None,
                "email": None,
                "picture": None,
                "created_at": now,
                "deleted_at": None,
            })).inserted_id

    # Mirror a booking so Money / Got money keep working
    booking = {
        "user_id": user_id,
        "salon_id": str(salon["_id"]),
        "service_id": service["id"],
        "service_name_snapshot": service["name"],
        "price_snapshot": service["price_inr"],
        "duration_snapshot": service["duration_min"],
        "start_at": now,
        "slot_starts": [now],
        "customer_name": name,
        "customer_phone": phone or "9999999999",
        "status": "confirmed",
        "payment_mode": "at_salon",
        "payment_status": "due",
        "source": "walk_in",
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
        except DUPLICATE_KEY_ERRORS:
            booking_result = None
    if booking_result is None:
        raise HTTPException(500, "Could not add walk-in")

    entry = {
        "salon_id": str(salon["_id"]),
        "booking_id": str(booking_result.inserted_id),
        "user_id": str(user_id) if user_id is not None else None,
        "status": "waiting",
        "source": "walk_in",
        "customer_name": name,
        "customer_phone": phone,
        "service_ids": [service["id"]],
        "service_name_snapshot": service["name"],
        "price_snapshot": service["price_inr"],
        "duration_plan_min": int(service["duration_min"]),
        "joined_at": now,
        "started_at": None,
        "finished_at": None,
        "reserved_start_at": None,
        "estimated_start_at": now,
        "payment_status": "due",
        "reference": booking["reference"],
        "idempotency_key": key,
        "created_at": now,
        "updated_at": now,
    }
    try:
        inserted = await db.queue_entries.insert_one(entry)
    except Exception:
        # Idempotent retry
        existing = await db.queue_entries.find_one({"salon_id": str(salon["_id"]), "idempotency_key": key})
        if existing:
            return public_queue_entry(existing)
        raise HTTPException(500, "Could not add walk-in to queue") from None
    entry["_id"] = inserted.inserted_id
    await db.bookings.update_one({"_id": booking_result.inserted_id}, {"$set": {"queue_entry_id": str(entry["_id"])}})
    await refresh_wait_cache(salon)
    # Prefer most-used as default
    await db.salons.update_one({"_id": salon["_id"]}, {"$set": {"default_service_id": service["id"]}})
    return public_queue_entry(entry)


async def _owner_entry(entry_id: str, owner: dict) -> dict:
    salon = await _salon(owner)
    entry = await db.queue_entries.find_one({"_id": parse_object_id(entry_id), "salon_id": str(salon["_id"])})
    if not entry:
        raise HTTPException(404, "Queue entry not found")
    return entry, salon


@router.post("/owner/queue/{entry_id}/start")
async def queue_start(
    entry_id: str,
    data: QueueStartBody | None = None,
    owner=Depends(get_current_owner),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
):
    entry, salon = await _owner_entry(entry_id, owner)
    if entry.get("status") == "in_service":
        return public_queue_entry(entry)
    if entry.get("status") != "waiting":
        raise HTTPException(400, "Only waiting customers can be started")

    chairs = max(1, int(salon.get("chairs") or 1))
    active = await db.queue_entries.find({
        "salon_id": str(salon["_id"]),
        "status": "in_service",
    }).to_list(50)
    used = {
        int(doc["chair_no"])
        for doc in active
        if doc.get("chair_no") is not None
    }
    body = data or QueueStartBody()
    now = utcnow()
    chair = body.chair_no
    if chair is None:
        free = [n for n in range(1, chairs + 1) if n not in used]
        if not free:
            raise HTTPException(400, "All chairs are busy")
        chair = free[0]
    else:
        if chair < 1 or chair > chairs:
            raise HTTPException(400, f"Pick a chair between 1 and {chairs}")
        if chair in used:
            raise HTTPException(400, f"Chair {chair} is already serving someone")

    staff_id = (body.staff_id or "").strip() or None
    staff_name = None
    team = [person for person in (salon.get("staff") or []) if person.get("id") and person.get("name")]
    if staff_id:
        match = next((person for person in team if person.get("id") == staff_id), None)
        if not match:
            raise HTTPException(400, "That stylist is not on your team")
        if staff_on_leave(match, to_ist(now).date()):
            raise HTTPException(400, f"{match['name']} is on leave today")
        staff_name = match["name"]
    elif team:
        # Shared login floors with a team should pick who is serving.
        raise HTTPException(400, "Pick who is serving")

    patch = {
        "status": "in_service",
        "started_at": now,
        "updated_at": now,
        "chair_no": int(chair),
        "staff_id": staff_id,
        "staff_name": staff_name,
    }
    result = await db.queue_entries.update_one(
        {"_id": entry["_id"], "status": "waiting"},
        {"$set": patch},
    )
    if result.matched_count == 0:
        fresh = await db.queue_entries.find_one({"_id": entry["_id"]})
        if fresh and fresh.get("status") == "in_service":
            return public_queue_entry(fresh)
        raise HTTPException(400, "Could not start this customer")
    if entry.get("booking_id"):
        booking_patch = {"start_at": now, "updated_at": now}
        if staff_id:
            booking_patch["staff_id"] = staff_id
            booking_patch["staff_name"] = staff_name
        await db.bookings.update_one(
            {"_id": parse_object_id(entry["booking_id"])},
            {"$set": booking_patch},
        )
    await refresh_wait_cache(salon)
    fresh = await db.queue_entries.find_one({"_id": entry["_id"]})
    await log_event(
        "your_turn",
        salon_id=str(salon["_id"]),
        user_id=entry.get("user_id"),
        queue_entry_id=str(entry["_id"]),
        phone=entry.get("customer_phone"),
        idempotent=True,
    )
    return public_queue_entry(fresh or entry)


@router.post("/owner/queue/{entry_id}/done")
async def queue_done(
    entry_id: str,
    owner=Depends(get_current_owner),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
):
    entry, salon = await _owner_entry(entry_id, owner)
    if entry.get("status") == "done":
        return public_queue_entry(entry)
    if entry.get("status") != "in_service":
        raise HTTPException(400, "Start the customer before Done")
    now = utcnow()
    started = entry.get("started_at") or now
    actual = max(1, int((now - started).total_seconds() // 60))
    result = await db.queue_entries.update_one(
        {"_id": entry["_id"], "status": "in_service"},
        {"$set": {
            "status": "done",
            "finished_at": now,
            "updated_at": now,
            "duration_actual_min": actual,
            "payment_status": entry.get("payment_status") or "due",
        }},
    )
    if result.matched_count == 0:
        fresh = await db.queue_entries.find_one({"_id": entry["_id"]})
        if fresh and fresh.get("status") == "done":
            return public_queue_entry(fresh)
        raise HTTPException(400, "Could not finish this customer")

    if entry.get("booking_id"):
        await db.bookings.update_one(
            {"_id": parse_object_id(entry["booking_id"]), "status": {"$in": ["confirmed", "pending_payment"]}},
            {"$set": {"status": "done", "updated_at": now}},
        )

    defaults = {s["id"]: int(s.get("duration_min") or 30) for s in (salon.get("services") or []) if s.get("id")}
    await record_service_sample(str(salon["_id"]), list(entry.get("service_ids") or []), actual, defaults)
    await refresh_wait_cache(salon)
    fresh = await db.queue_entries.find_one({"_id": entry["_id"]})
    return public_queue_entry(fresh or entry)


@router.post("/owner/queue/{entry_id}/extend")
async def queue_extend(entry_id: str, owner=Depends(get_current_owner)):
    """Owner taps +5 min on the forgotten-Done prompt."""
    entry, salon = await _owner_entry(entry_id, owner)
    if entry.get("status") != "in_service":
        raise HTTPException(400, "Only in-service visits can be extended")
    now = utcnow()
    duration = int(entry.get("duration_plan_min") or 30) + 5
    await db.queue_entries.update_one(
        {"_id": entry["_id"]},
        {"$set": {"duration_plan_min": duration, "updated_at": now}},
    )
    await refresh_wait_cache(salon)
    fresh = await db.queue_entries.find_one({"_id": entry["_id"]})
    return public_queue_entry(fresh or entry)


@router.post("/owner/queue/{entry_id}/no-show")
async def queue_no_show(entry_id: str, owner=Depends(get_current_owner)):
    entry, salon = await _owner_entry(entry_id, owner)
    if entry.get("status") not in {"waiting", "in_service"}:
        raise HTTPException(400, "Cannot mark this visit as no-show")
    now = utcnow()
    await db.queue_entries.update_one(
        {"_id": entry["_id"]},
        {"$set": {"status": "no_show", "finished_at": now, "updated_at": now, "previous_status": entry.get("status")}},
    )
    if entry.get("booking_id"):
        await db.bookings.update_one(
            {"_id": parse_object_id(entry["booking_id"])},
            {"$set": {"status": "no_show", "updated_at": now}},
        )
    await refresh_wait_cache(salon)
    fresh = await db.queue_entries.find_one({"_id": entry["_id"]})
    return public_queue_entry(fresh or entry)


@router.post("/owner/queue/{entry_id}/undo-no-show")
async def queue_undo_no_show(entry_id: str, owner=Depends(get_current_owner)):
    entry, salon = await _owner_entry(entry_id, owner)
    if entry.get("status") != "no_show":
        raise HTTPException(400, "Not a no-show")
    restore = entry.get("previous_status") or "waiting"
    now = utcnow()
    fields = {
        "status": restore,
        "finished_at": None,
        "updated_at": now,
        "auto_no_show": False,
        "auto_no_show_reason": None,
    }
    if restore == "waiting":
        # Bump join time so overnight auto no-show does not immediately re-fire.
        fields["started_at"] = None
        fields["joined_at"] = now
        fields["turn_ready_at"] = None
        fields["estimated_start_at"] = None
    await db.queue_entries.update_one({"_id": entry["_id"]}, {"$set": fields})
    if entry.get("booking_id"):
        await db.bookings.update_one(
            {"_id": parse_object_id(entry["booking_id"])},
            {"$set": {"status": "confirmed", "updated_at": now}},
        )
    await refresh_wait_cache(salon)
    fresh = await db.queue_entries.find_one({"_id": entry["_id"]})
    return public_queue_entry(fresh or entry)


@router.post("/owner/queue/{entry_id}/collect")
async def queue_collect(
    entry_id: str,
    data: QueueCollectBody | None = None,
    owner=Depends(get_current_owner),
):
    entry, salon = await _owner_entry(entry_id, owner)
    if entry.get("status") != "done":
        raise HTTPException(400, "Finish the visit before Got money")
    now = utcnow()
    body = data or QueueCollectBody()
    amount = body.amount_inr
    if amount is None:
        amount = int(entry.get("price_snapshot") or 0)
    patch = {
        "payment_status": "collected",
        "price_snapshot": int(amount),
        "updated_at": now,
    }
    await db.queue_entries.update_one({"_id": entry["_id"]}, {"$set": patch})
    if entry.get("booking_id"):
        await db.bookings.update_one(
            {"_id": parse_object_id(entry["booking_id"])},
            {"$set": {
                "payment_status": "collected",
                "price_snapshot": int(amount),
                "updated_at": now,
            }},
        )
    fresh = await db.queue_entries.find_one({"_id": entry["_id"]})
    return public_queue_entry(fresh or entry)


# --- Phase 4: customer join / track / cancel ---


@router.post("/queue/join")
async def queue_join(
    data: QueueJoinCreate,
    user=Depends(get_current_user),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
):
    salon = await db.salons.find_one({"_id": parse_object_id(data.salon_id), "is_active": True})
    if not salon:
        raise HTTPException(404, "Salon not found")

    wait = await wait_for_salon(salon, force=True)
    if not wait.get("accept_joins"):
        status = wait.get("live_status") or live_status_of(salon, utcnow())
        if status == "busy":
            raise HTTPException(400, "Salon is busy. Try Book for later.")
        if status == "closed":
            raise HTTPException(400, "Salon is closed right now.")
        raise HTTPException(400, "This salon is not taking queue joins right now.")

    key = _idempotency(idempotency_key, data.idempotency_key)
    try:
        entry = await create_app_join(
            salon=salon,
            user=user,
            service_ids=list(data.service_ids),
            customer_name=data.customer_name,
            customer_phone=data.customer_phone,
            idempotency_key=key,
            generate_reference=generate_reference,
            duplicate_key_errors=DUPLICATE_KEY_ERRORS,
        )
    except ValueError as exc:
        code = str(exc)
        if code == "already_in_queue":
            raise HTTPException(400, "You are already in this salon’s queue") from exc
        if code.startswith("unknown_service"):
            raise HTTPException(400, "Choose a service this salon offers") from exc
        if code == "booking_failed":
            raise HTTPException(500, "Could not join the queue") from exc
        raise HTTPException(400, "Could not join the queue") from exc

    # Attach position for tracking handoff
    entries = await db.queue_entries.find({
        "salon_id": str(salon["_id"]),
        "status": "waiting",
    }).sort("joined_at", 1).to_list(200)
    position = next((i for i, doc in enumerate(entries, start=1) if str(doc["_id"]) == entry["id"]), 1)
    wait = await wait_for_salon(salon)
    entry["position"] = position
    entry["people_ahead"] = max(0, position - 1)
    entry["salon_name"] = salon.get("name") or ""
    entry["wait"] = wait
    await log_event(
        "queue_joined",
        salon_id=str(salon["_id"]),
        user_id=str(user["_id"]),
        queue_entry_id=entry["id"],
        phone=data.customer_phone,
        payload={"position": position, "source": "app"},
        idempotent=True,
    )
    return entry


@router.get("/queue/mine")
async def queue_mine(user=Depends(get_current_user)):
    return await customer_tracking_payload(user)


@router.post("/queue/{entry_id}/cancel")
async def queue_cancel(entry_id: str, user=Depends(get_current_user)):
    entry = await db.queue_entries.find_one({"_id": parse_object_id(entry_id)})
    if not entry:
        raise HTTPException(404, "Queue entry not found")
    try:
        return await cancel_queue_entry(entry=entry, user=user)
    except ValueError as exc:
        code = str(exc)
        if code == "forbidden":
            raise HTTPException(403, "Not your queue place") from exc
        if code == "not_waiting":
            raise HTTPException(400, "Only waiting visits can be cancelled") from exc
        raise HTTPException(400, "Could not cancel") from exc
