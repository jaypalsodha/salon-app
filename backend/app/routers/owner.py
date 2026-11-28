from fastapi import APIRouter, Depends, HTTPException, Query
from datetime import datetime, timedelta
from app.database import db, parse_object_id
from app.config import settings
from app.routers.auth import get_current_owner
from app.routers.bookings import (
    DUPLICATE_KEY_ERRORS,
    as_utc_naive,
    assert_bookable,
    assert_walk_in_bookable,
    generate_reference,
    held_starts,
    public_booking,
    release_blocks,
    reserve_blocks,
)
from app.routers.salons import public_review, rating_of
from app.salon_photos import photo_for_index
from app.models import QueueCollectBody, RescheduleCreate, SalonCreate, StaffAssign, StaffUpdate, WalkInCreate
from app.timeutil import IST, block_starts, iso_z, utcnow, week_hours
from app.timeutil import to_ist
from app.staffing import available_capacity, staff_on_leave

router = APIRouter()


@router.get("/owner/me")
async def owner_me(owner=Depends(get_current_owner)):
    salon = None
    if owner.get("salon_id"):
        found = await db.salons.find_one({"_id": parse_object_id(owner["salon_id"])})
        if found:
            rating, review_count = rating_of(found)
            salon = {
                "id": str(found["_id"]),
                "name": found.get("name"),
                "tagline": found.get("tagline") or "",
                "address": found.get("address") or "",
                "area": found.get("area") or "",
                "lat": found.get("lat"),
                "lng": found.get("lng"),
                "chairs": found.get("chairs"),
                "open_time": found.get("open_time"),
                "close_time": found.get("close_time"),
                "hours": week_hours(found),
                "photo_url": found.get("photo_url") or "",
                "is_active": bool(found.get("is_active")),
                "review_status": found.get("review_status", "approved" if found.get("is_active") else "pending"),
                "review_note": found.get("review_note"),
                "services": found.get("services") or [],
                "staff": [
                    {
                        "id": person.get("id"),
                        "name": person.get("name"),
                        "leaves": person.get("leaves") or [],
                    }
                    for person in (found.get("staff") or [])
                    if person.get("id") and person.get("name")
                ],
                "grace_no_show_min": int(found.get("grace_no_show_min") or 10),
                "leave_ahead_min": int(
                    found["leave_ahead_min"]
                    if found.get("leave_ahead_min") is not None
                    else settings.NOTIFY_LEAVE_AHEAD_MIN
                ),
                "default_service_id": found.get("default_service_id"),
                "rating": rating,
                "review_count": review_count,
            }
    return {
        "name": owner.get("name"),
        "email": owner.get("email"),
        "is_admin": bool(owner.get("is_admin")),
        "salon": salon,
    }


@router.get("/owner/reviews")
async def owner_reviews(limit: int = Query(50, ge=1, le=100), owner=Depends(get_current_owner)):
    if not owner.get("salon_id"):
        raise HTTPException(404, "Add your salon first")
    salon = await db.salons.find_one({"_id": parse_object_id(owner["salon_id"])})
    if not salon:
        raise HTTPException(404, "Salon not found")
    rating, review_count = rating_of(salon)
    cursor = db.reviews.find({"salon_id": str(salon["_id"])}).sort("created_at", -1)
    docs = await cursor.to_list(limit)
    return {
        "rating": rating,
        "review_count": review_count,
        "reviews": [public_review(doc) for doc in docs],
    }


@router.put("/owner/salon")
async def update_salon(data: SalonCreate, owner=Depends(get_current_owner)):
    if (
        not owner.get("salon_id")
        and not settings.ALLOW_SALON_SELF_SIGNUP
        and not owner.get("salon_invited")
    ):
        raise HTTPException(status_code=403, detail="Salon registration is currently invitation-only")
    salon_data = data.model_dump()
    # Keep prior queue settings when the client omits them (legacy PUT bodies).
    for key in ("grace_no_show_min", "leave_ahead_min", "default_service_id"):
        if salon_data.get(key) is None:
            salon_data.pop(key, None)
    if salon_data.get("hours"):
        ordered = week_hours(salon_data)
        salon_data["hours"] = ordered
        first = next(row for row in ordered if not row["closed"])
        salon_data["open_time"] = first["open_time"]
        salon_data["close_time"] = first["close_time"]
    else:
        salon_data.pop("hours", None)
        if not owner.get("salon_id"):
            salon_data["hours"] = week_hours(salon_data)
    salon_data["owner_id"] = str(owner["_id"])
    salon_data["is_demo"] = bool(owner.get("is_demo", False))
    if not salon_data.get("photo_url"):
        # Pick a stock photo so new listings do not all share the same default.
        count = await db.salons.count_documents({})
        salon_data["photo_url"] = photo_for_index(count)

    if owner.get("salon_id"):
        existing = await db.salons.find_one({"_id": parse_object_id(owner["salon_id"])})
        if not existing:
            raise HTTPException(404, "Salon not found")
        review_status = existing.get("review_status")
        if review_status == "rejected":
            review_status = "pending"
            salon_data["review_note"] = None
        if not review_status:
            review_status = "approved" if existing.get("is_active") else "pending"
        salon_data["review_status"] = review_status
        salon_data["is_active"] = bool(existing.get("is_active")) and review_status == "approved"
        await db.salons.update_one({"_id": parse_object_id(owner["salon_id"])}, {"$set": salon_data})
        salon_id = owner["salon_id"]
    else:
        salon_data.setdefault("grace_no_show_min", 10)
        salon_data.setdefault("leave_ahead_min", int(settings.NOTIFY_LEAVE_AHEAD_MIN))
        if not salon_data.get("default_service_id") and salon_data.get("services"):
            salon_data["default_service_id"] = salon_data["services"][0]["id"]
        salon_data["rating_sum"] = 0
        salon_data["rating_count"] = 0
        salon_data["created_at"] = utcnow()
        salon_data["is_active"] = settings.SALON_AUTO_APPROVE
        salon_data["review_status"] = "approved" if settings.SALON_AUTO_APPROVE else "pending"
        result = await db.salons.insert_one(salon_data)
        salon_id = str(result.inserted_id)
        await db.owners.update_one({"_id": owner["_id"]}, {"$set": {"salon_id": salon_id}})

    return {"salon_id": salon_id}


@router.put("/owner/staff")
async def update_staff(data: StaffUpdate, owner=Depends(get_current_owner)):
    if not owner.get("salon_id"):
        raise HTTPException(400, "Add your salon before adding people")
    staff = [person.model_dump(mode="json") for person in data.staff]
    result = await db.salons.update_one(
        {"_id": parse_object_id(owner["salon_id"])},
        {"$set": {"staff": staff}},
    )
    if result.matched_count == 0:
        raise HTTPException(404, "Salon not found")
    return {"staff": staff}


@router.get("/owner/bookings")
async def owner_bookings(date: str = None, month: str = None, owner=Depends(get_current_owner)):
    if not owner.get("salon_id"):
        return []
    if date and month:
        raise HTTPException(400, "Pass date or month, not both")
    query = {"salon_id": owner["salon_id"]}
    limit = 500
    if date:
        try:
            target = datetime.strptime(date, "%Y-%m-%d").date()
        except Exception:
            raise HTTPException(400, "Invalid date")
        start_ist = datetime(target.year, target.month, target.day, tzinfo=IST)
        query["start_at"] = {"$gte": as_utc_naive(start_ist), "$lt": as_utc_naive(start_ist + timedelta(days=1))}
    elif month:
        try:
            year_s, month_s = month.split("-")
            year, month_n = int(year_s), int(month_s)
            if month_n < 1 or month_n > 12 or len(year_s) != 4:
                raise ValueError("bad month")
            start_ist = datetime(year, month_n, 1, tzinfo=IST)
        except Exception:
            raise HTTPException(400, "Invalid month")
        if month_n == 12:
            end_ist = datetime(year + 1, 1, 1, tzinfo=IST)
        else:
            end_ist = datetime(year, month_n + 1, 1, tzinfo=IST)
        query["start_at"] = {"$gte": as_utc_naive(start_ist), "$lt": as_utc_naive(end_ist)}
        limit = 2000
    bookings = await db.bookings.find(query).sort("start_at", 1).to_list(limit)
    return [public_booking(booking) for booking in bookings]


@router.post("/owner/bookings")
async def create_walk_in(data: WalkInCreate, owner=Depends(get_current_owner)):
    if not owner.get("salon_id"):
        raise HTTPException(400, "Add your salon before taking a walk-in")
    salon = await db.salons.find_one({"_id": parse_object_id(owner["salon_id"]), "is_active": True})
    if not salon:
        raise HTTPException(404, "Salon not found")
    service = next((item for item in salon.get("services", []) if item["id"] == data.service_id), None)
    if not service:
        raise HTTPException(400, "Invalid service")

    start = as_utc_naive(data.start_at)
    staff_id = (data.staff_id or "").strip()
    staff_name = None
    if staff_id:
        match = next((person for person in salon.get("staff") or [] if person.get("id") == staff_id), None)
        if not match or not match.get("name"):
            raise HTTPException(400, "Choose someone who works here")
        if staff_on_leave(match, to_ist(start).date()):
            raise HTTPException(400, "That team member is on leave for this date")
        staff_name = match["name"]

    blocks = block_starts(start, service["duration_min"])
    assert_walk_in_bookable(start, blocks, salon)
    await reserve_blocks(owner["salon_id"], blocks, available_capacity(salon, to_ist(start).date()))

    now = utcnow()
    user = await db.users.find_one({"phone": data.customer_phone, "deleted_at": None})
    if user:
        user_id = user["_id"]
    else:
        user_id = (await db.users.insert_one({
            "phone": data.customer_phone,
            "name": data.customer_name,
            "google_sub": None,
            "email": None,
            "picture": None,
            "created_at": now,
            "deleted_at": None,
        })).inserted_id

    booking = {
        "user_id": user_id,
        "salon_id": owner["salon_id"],
        "service_id": data.service_id,
        "service_name_snapshot": service["name"],
        "price_snapshot": service["price_inr"],
        "duration_snapshot": service["duration_min"],
        "start_at": start,
        "slot_starts": blocks,
        "customer_name": data.customer_name,
        "customer_phone": data.customer_phone,
        "status": "confirmed",
        "payment_mode": "at_salon",
        "payment_status": "due",
        "source": "walk_in",
        "staff_id": staff_id or None,
        "staff_name": staff_name,
        "hold_expires_at": None,
        "created_at": now,
        "updated_at": now,
        "rating": None,
    }
    result = None
    for _ in range(5):
        booking["reference"] = generate_reference()
        try:
            result = await db.bookings.insert_one(booking)
            break
        except DUPLICATE_KEY_ERRORS:
            result = None
    if result is None:
        await release_blocks(owner["salon_id"], blocks)
        raise HTTPException(500, "Could not add the walk-in")
    booking["_id"] = result.inserted_id
    return public_booking(booking)


@router.post("/owner/bookings/{booking_id}/done")
async def mark_done(booking_id: str, owner=Depends(get_current_owner)):
    booking = await _owner_booking(booking_id, owner)
    if booking["start_at"] > utcnow():
        raise HTTPException(400, "Cannot mark done before start time")
    if booking["status"] not in ("confirmed",):
        raise HTTPException(400, "Cannot mark this booking done")
    result = await db.bookings.update_one(
        {"_id": booking["_id"], "status": "confirmed"},
        {"$set": {"status": "done", "updated_at": utcnow()}},
    )
    if result.matched_count == 0:
        raise HTTPException(400, "Cannot mark this booking done")
    # Free the chair so another walk-in can use this slot.
    await release_blocks(booking["salon_id"], held_starts(booking))
    return {"ok": True}


@router.post("/owner/bookings/{booking_id}/no-show")
async def mark_noshow(booking_id: str, owner=Depends(get_current_owner)):
    booking = await _owner_booking(booking_id, owner)
    if booking["start_at"] > utcnow():
        raise HTTPException(400, "Cannot mark no-show before start time")
    if booking["status"] not in ("confirmed",):
        raise HTTPException(400, "Cannot mark this booking as a no-show")
    result = await db.bookings.update_one(
        {"_id": booking["_id"], "status": "confirmed"},
        {"$set": {"status": "no_show", "updated_at": utcnow()}},
    )
    if result.matched_count == 0:
        raise HTTPException(400, "Cannot mark this booking as a no-show")
    await release_blocks(booking["salon_id"], held_starts(booking))
    return {"ok": True}


async def _queue_entry_for_booking(booking_id) -> dict | None:
    return await db.queue_entries.find_one({"booking_id": str(booking_id)})


async def _assert_booking_not_in_chair(booking_id) -> dict | None:
    """Block cancel/reschedule once the guest is in the chair."""
    entry = await _queue_entry_for_booking(booking_id)
    if entry and entry.get("status") == "in_service":
        raise HTTPException(400, "Finish this guest before changing the booking")
    return entry


async def _sync_queue_after_booking_change(booking: dict, *, new_start=None, cancelled: bool = False) -> None:
    """Keep Today in sync when an owner cancels or moves a booked visit."""
    from app.queue_service import refresh_wait_cache

    entry = await _queue_entry_for_booking(booking["_id"])
    if not entry or entry.get("status") not in {"waiting", "in_service"}:
        return
    now = utcnow()
    salon = await db.salons.find_one({"_id": parse_object_id(booking["salon_id"])})

    def drop_from_queue() -> None:
        return db.queue_entries.update_one(
            {"_id": entry["_id"], "status": entry.get("status")},
            {"$set": {
                "status": "cancelled",
                "finished_at": now,
                "updated_at": now,
                "previous_status": entry.get("status"),
            }},
        )

    if cancelled:
        await drop_from_queue()
        if salon:
            await refresh_wait_cache(salon)
        return

    if new_start is None or entry.get("status") != "waiting":
        return

    today = to_ist(now).date()
    if to_ist(new_start).date() != today:
        # Moved off today — drop from LIVE QUEUE until that day syncs.
        await drop_from_queue()
    else:
        await db.queue_entries.update_one(
            {"_id": entry["_id"], "status": "waiting"},
            {"$set": {
                "reserved_start_at": new_start,
                "estimated_start_at": new_start,
                "updated_at": now,
                "turn_ready_at": None,
            }},
        )
    if salon:
        await refresh_wait_cache(salon)


@router.post("/owner/bookings/{booking_id}/reschedule")
async def reschedule_owner_booking(booking_id: str, data: RescheduleCreate, owner=Depends(get_current_owner)):
    booking = await _owner_booking(booking_id, owner)
    if booking["status"] != "confirmed":
        raise HTTPException(400, "Cannot move this visit")
    entry = await _assert_booking_not_in_chair(booking["_id"])
    started = as_utc_naive(booking["start_at"]) <= utcnow()
    if started and not (entry and entry.get("status") == "waiting"):
        raise HTTPException(400, "Visit has already started")
    salon = await db.salons.find_one({"_id": parse_object_id(owner["salon_id"]), "is_active": True})
    if not salon:
        raise HTTPException(404, "Salon not found")
    new_start = as_utc_naive(data.start_at)
    new_blocks = block_starts(new_start, int(booking.get("duration_snapshot") or 30))
    if new_start == as_utc_naive(booking["start_at"]) and new_blocks == held_starts(booking):
        return {"ok": True, "start_at": iso_z(new_start)}
    assert_bookable(new_start, new_blocks, salon)
    old_blocks = held_starts(booking)
    old_set = set(old_blocks)
    new_set = set(new_blocks)
    fresh = [start for start in new_blocks if start not in old_set]
    await reserve_blocks(booking["salon_id"], fresh, available_capacity(salon, to_ist(new_start).date()))
    result = await db.bookings.update_one(
        {"_id": booking["_id"], "status": "confirmed"},
        {"$set": {"start_at": new_start, "slot_starts": new_blocks, "updated_at": utcnow()}},
    )
    if result.matched_count == 0:
        await release_blocks(booking["salon_id"], fresh)
        raise HTTPException(400, "Cannot move this visit")
    await release_blocks(booking["salon_id"], [start for start in old_blocks if start not in new_set])
    await _sync_queue_after_booking_change(booking, new_start=new_start)
    return {"ok": True, "start_at": iso_z(new_start)}


@router.post("/owner/bookings/{booking_id}/staff")
async def assign_staff(booking_id: str, data: StaffAssign, owner=Depends(get_current_owner)):
    booking = await _owner_booking(booking_id, owner)
    salon = await db.salons.find_one({"_id": parse_object_id(owner["salon_id"])})
    if not salon:
        raise HTTPException(404, "Salon not found")
    staff_id = (data.staff_id or "").strip()
    if not staff_id:
        await db.bookings.update_one(
            {"_id": booking["_id"]},
            {"$set": {"staff_id": None, "staff_name": None, "updated_at": utcnow()}},
        )
        return {"ok": True, "staff_id": None, "staff_name": None}
    match = next((person for person in salon.get("staff") or [] if person.get("id") == staff_id), None)
    if not match or not match.get("name"):
        raise HTTPException(400, "Choose someone who works here")
    if staff_on_leave(match, to_ist(booking["start_at"]).date()):
        raise HTTPException(400, "That team member is on leave for this date")
    await db.bookings.update_one(
        {"_id": booking["_id"]},
        {"$set": {"staff_id": staff_id, "staff_name": match["name"], "updated_at": utcnow()}},
    )
    return {"ok": True, "staff_id": staff_id, "staff_name": match["name"]}


@router.post("/owner/bookings/{booking_id}/collect")
async def collect_payment(
    booking_id: str,
    owner=Depends(get_current_owner),
    data: QueueCollectBody | None = None,
):
    booking = await _owner_booking(booking_id, owner)
    if booking["status"] not in ("confirmed", "done"):
        raise HTTPException(400, "This visit cannot be marked paid")
    if booking.get("payment_status") in ("collected", "paid"):
        return {"ok": True}
    body = data or QueueCollectBody()
    amount = body.amount_inr
    if amount is None:
        amount = int(booking.get("price_snapshot") or 0)
    now = utcnow()
    result = await db.bookings.update_one(
        {"_id": booking["_id"], "status": booking["status"]},
        {"$set": {
            "payment_status": "collected",
            "price_snapshot": int(amount),
            "updated_at": now,
        }},
    )
    if result.matched_count == 0:
        raise HTTPException(400, "This visit cannot be marked paid")
    # Keep linked queue entry Totals in sync when extras were added.
    if booking.get("queue_entry_id"):
        await db.queue_entries.update_one(
            {"_id": parse_object_id(booking["queue_entry_id"])},
            {"$set": {"payment_status": "collected", "price_snapshot": int(amount), "updated_at": now}},
        )
    else:
        await db.queue_entries.update_one(
            {"booking_id": str(booking["_id"])},
            {"$set": {"payment_status": "collected", "price_snapshot": int(amount), "updated_at": now}},
        )
    return {"ok": True, "amount_inr": int(amount)}


@router.post("/owner/bookings/{booking_id}/uncollect")
async def uncollect_payment(booking_id: str, owner=Depends(get_current_owner)):
    booking = await _owner_booking(booking_id, owner)
    if booking.get("payment_status") == "paid":
        raise HTTPException(400, "Online payments stay paid")
    if booking.get("payment_status") != "collected":
        return {"ok": True}
    if booking["status"] not in ("confirmed", "done"):
        raise HTTPException(400, "This visit cannot be marked unpaid")
    payment_status = "due" if booking.get("source") == "walk_in" else "not_required"
    result = await db.bookings.update_one(
        {"_id": booking["_id"], "payment_status": "collected"},
        {"$set": {"payment_status": payment_status, "updated_at": utcnow()}},
    )
    if result.matched_count == 0:
        raise HTTPException(400, "This visit cannot be marked unpaid")
    return {"ok": True}


@router.post("/owner/bookings/{booking_id}/cancel")
async def cancel_owner_booking(booking_id: str, owner=Depends(get_current_owner)):
    booking = await _owner_booking(booking_id, owner)
    if booking["status"] not in ("confirmed", "pending_payment"):
        raise HTTPException(400, "Cannot cancel this booking")
    entry = await _assert_booking_not_in_chair(booking["_id"])
    started = as_utc_naive(booking["start_at"]) <= utcnow()
    # Allow cancel for overdue booked guests still waiting on Today.
    if started and not (entry and entry.get("status") == "waiting"):
        raise HTTPException(400, "Visit has already started")

    update = {"status": "cancelled", "updated_at": utcnow()}
    if booking.get("payment_status") == "paid":
        update["payment_status"] = "refund_due"
    elif booking.get("payment_status") == "pending":
        update["payment_status"] = "cancelled"
    result = await db.bookings.update_one(
        {"_id": booking["_id"], "status": booking["status"]},
        {"$set": update},
    )
    if result.matched_count == 0:
        raise HTTPException(400, "Cannot cancel this booking")
    await release_blocks(booking["salon_id"], held_starts(booking))
    await _sync_queue_after_booking_change(booking, cancelled=True)
    return {"ok": True}


async def _owner_booking(booking_id: str, owner: dict):
    if not owner.get("salon_id"):
        raise HTTPException(404, "Booking not found")
    booking = await db.bookings.find_one({
        "_id": parse_object_id(booking_id),
        "salon_id": owner["salon_id"],
    })
    if not booking:
        raise HTTPException(404, "Booking not found")
    return booking


@router.delete("/owner/account")
async def delete_owner_account(owner=Depends(get_current_owner)):
    now = utcnow()
    if owner.get("salon_id"):
        await db.salons.update_one({"_id": parse_object_id(owner["salon_id"])}, {"$set": {"is_active": False}})
        upcoming = await db.bookings.find({
            "salon_id": owner["salon_id"],
            "status": {"$in": ["confirmed", "pending_payment"]},
            "start_at": {"$gt": now},
        }).to_list(500)
        for booking in upcoming:
            update = {"status": "cancelled", "updated_at": now}
            if booking.get("payment_status") == "paid":
                update["payment_status"] = "refund_due"
            elif booking.get("payment_status") == "pending":
                update["payment_status"] = "cancelled"
            result = await db.bookings.update_one(
                {"_id": booking["_id"], "status": booking["status"]},
                {"$set": update},
            )
            if result.matched_count:
                await release_blocks(booking["salon_id"], held_starts(booking))
    await db.owners.update_one({"_id": owner["_id"]}, {"$set": {"deleted_at": now}})
    return {"ok": True}
