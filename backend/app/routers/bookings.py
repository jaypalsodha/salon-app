from fastapi import APIRouter, Depends, HTTPException
from datetime import timedelta
from app.database import db, parse_object_id
from app.routers.auth import get_current_user
from app.routers.payments import create_payment_link, payments_enabled
from app.models import BookingCreate, RatingCreate, RescheduleCreate
from app.memory_db import DuplicateKeyError as MemoryDuplicateKeyError
from app.timeutil import as_utc_naive, block_starts, blocks_fit, hours_on, iso_z, on_slot_grid, to_ist, utcnow
from app.staffing import available_capacity
import secrets
import string
import asyncio

try:
    from pymongo.errors import DuplicateKeyError as MongoDuplicateKeyError
except Exception:  # pragma: no cover
    MongoDuplicateKeyError = MemoryDuplicateKeyError

router = APIRouter()
_slot_lock = asyncio.Lock()
MAX_BOOKING_DAYS_AHEAD = 30
DUPLICATE_KEY_ERRORS = (MemoryDuplicateKeyError, MongoDuplicateKeyError)


def generate_reference():
    chars = string.ascii_uppercase.replace("I", "").replace("O", "") + "23456789"
    return "SL-" + "".join(secrets.choice(chars) for _ in range(6))


def public_booking(booking: dict) -> dict:
    out = {}
    for key, value in booking.items():
        if key == "_id":
            continue
        if key in ("user_id", "salon_id") and value is not None:
            out[key] = str(value)
        elif key in ("start_at", "created_at", "updated_at", "hold_expires_at"):
            out[key] = iso_z(value)
        elif key == "slot_starts" and value:
            out[key] = [iso_z(start) for start in value]
        else:
            out[key] = value
    out["id"] = str(booking["_id"])
    return out


def held_starts(booking: dict) -> list:
    starts = booking.get("slot_starts")
    if starts:
        return [as_utc_naive(start) for start in starts]
    if booking.get("start_at") is not None:
        return [as_utc_naive(booking["start_at"])]
    return []


async def reserve_one(salon_id: str, start_at, chairs: int) -> bool:
    """Take one chair for a single 30-minute block.

    Upsert is intentionally not used. A full counter does not match
    `booked < chairs`, and an upsert would insert a second counter.
    """
    query = {"salon_id": salon_id, "start_at": start_at, "booked": {"$lt": chairs}}
    async with _slot_lock:
        updated = await db.slot_counters.find_one_and_update(
            query,
            {"$inc": {"booked": 1}},
            upsert=False,
            return_document=True,
        )
        if updated:
            return True
        existing = await db.slot_counters.find_one({"salon_id": salon_id, "start_at": start_at})
        if existing:
            return False
        try:
            await db.slot_counters.insert_one({
                "salon_id": salon_id,
                "start_at": start_at,
                "booked": 1,
            })
            return True
        except DUPLICATE_KEY_ERRORS:
            updated = await db.slot_counters.find_one_and_update(
                query,
                {"$inc": {"booked": 1}},
                upsert=False,
                return_document=True,
            )
            return bool(updated)


async def release_slot(salon_id: str, start_at):
    start_at = as_utc_naive(start_at)
    async with _slot_lock:
        counter = await db.slot_counters.find_one({"salon_id": salon_id, "start_at": start_at})
        if not counter or counter.get("booked", 0) <= 0:
            return
        await db.slot_counters.update_one(
            {"salon_id": salon_id, "start_at": start_at, "booked": {"$gt": 0}},
            {"$inc": {"booked": -1}},
        )


async def reserve_blocks(salon_id: str, starts: list, chairs: int):
    if chairs < 1:
        raise HTTPException(status_code=409, detail="No team members are available on that date")
    taken = []
    for start in starts:
        if not await reserve_one(salon_id, start, chairs):
            for held in taken:
                await release_slot(salon_id, held)
            raise HTTPException(status_code=409, detail="That slot just filled up")
        taken.append(start)


async def release_blocks(salon_id: str, starts: list):
    for start in starts:
        await release_slot(salon_id, start)


def _assert_hours_and_grid(start, blocks: list, salon: dict, now):
    if to_ist(start).date() > (to_ist(now) + timedelta(days=MAX_BOOKING_DAYS_AHEAD)).date():
        raise HTTPException(status_code=400, detail=f"Booking window is at most {MAX_BOOKING_DAYS_AHEAD} days ahead")
    window = hours_on(salon, to_ist(start).date())
    if window is None:
        raise HTTPException(status_code=400, detail="The salon is closed that day")
    if not on_slot_grid(start, window["open_time"]):
        raise HTTPException(status_code=400, detail="Choose a listed time")
    if not blocks_fit(blocks, window["open_time"], window["close_time"]):
        raise HTTPException(status_code=400, detail="Service runs past closing time")


def assert_bookable(start, blocks: list, salon: dict):
    now = utcnow()
    if start < now + timedelta(minutes=30):
        raise HTTPException(status_code=400, detail="Booking must be at least 30 minutes from now")
    _assert_hours_and_grid(start, blocks, salon, now)


def assert_walk_in_bookable(start, blocks: list, salon: dict):
    """Walk-ins can start in the current chair slot (up to ~30 minutes ago)."""
    now = utcnow()
    if start < now - timedelta(minutes=30):
        raise HTTPException(status_code=400, detail="Walk-in time is too far in the past")
    if to_ist(start).date() > to_ist(now).date():
        raise HTTPException(status_code=400, detail="Walk-ins are only for today")
    _assert_hours_and_grid(start, blocks, salon, now)


async def load_salon(salon_id: str):
    salon = await db.salons.find_one({"_id": parse_object_id(salon_id), "is_active": True})
    if not salon:
        raise HTTPException(status_code=404, detail="Salon not found")
    return salon


@router.post("/bookings")
async def create_booking(data: BookingCreate, user=Depends(get_current_user)):
    if data.payment_mode == "online" and not payments_enabled():
        raise HTTPException(status_code=400, detail="Online payments are not enabled")

    salon = await load_salon(data.salon_id)
    service = next((item for item in salon.get("services", []) if item["id"] == data.service_id), None)
    if not service:
        raise HTTPException(status_code=400, detail="Invalid service")

    start = as_utc_naive(data.start_at)
    blocks = block_starts(start, service["duration_min"])
    assert_bookable(start, blocks, salon)
    await reserve_blocks(data.salon_id, blocks, available_capacity(salon, to_ist(start).date()))

    now = utcnow()
    online = data.payment_mode == "online"
    booking = {
        "user_id": user["_id"],
        "salon_id": data.salon_id,
        "service_id": data.service_id,
        "service_name_snapshot": service["name"],
        "price_snapshot": service["price_inr"],
        "duration_snapshot": service["duration_min"],
        "start_at": start,
        "slot_starts": blocks,
        "customer_name": data.customer_name,
        "customer_phone": data.customer_phone,
        "status": "pending_payment" if online else "confirmed",
        "payment_mode": data.payment_mode,
        "payment_status": "pending" if online else "not_required",
        "hold_expires_at": now + timedelta(minutes=20) if online else None,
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
        await release_blocks(data.salon_id, blocks)
        raise HTTPException(status_code=500, detail="Could not create the booking")

    response = {
        "id": str(result.inserted_id),
        "reference": booking["reference"],
        "payment_status": booking["payment_status"],
        "status": booking["status"],
    }
    if not online:
        return response

    try:
        link_id, short_url = await create_payment_link(booking)
    except Exception:
        await db.bookings.update_one(
            {"_id": result.inserted_id},
            {"$set": {"status": "cancelled", "payment_status": "failed", "updated_at": utcnow()}},
        )
        await release_blocks(data.salon_id, blocks)
        raise HTTPException(status_code=502, detail="Could not start the payment")

    await db.bookings.update_one(
        {"_id": result.inserted_id},
        {"$set": {"razorpay_payment_link_id": link_id}},
    )
    response["payment_url"] = short_url
    return response


@router.get("/bookings/mine")
async def my_bookings(user=Depends(get_current_user)):
    bookings = await db.bookings.find({"user_id": user["_id"]}).sort("start_at", -1).to_list(50)
    salons = {}
    for booking in bookings:
        salon_id = str(booking.get("salon_id") or "")
        if not salon_id or salon_id in salons:
            continue
        try:
            salon = await db.salons.find_one({"_id": parse_object_id(salon_id)})
        except HTTPException:
            salon = None
        salons[salon_id] = salon
    results = []
    for booking in bookings:
        payload = public_booking(booking)
        salon = salons.get(str(booking.get("salon_id") or ""))
        if salon:
            payload["salon_name"] = salon.get("name")
            payload["salon_area"] = salon.get("area")
            payload["salon_address"] = salon.get("address")
            payload["salon_lat"] = salon.get("lat")
            payload["salon_lng"] = salon.get("lng")
        results.append(payload)
    return results


@router.get("/bookings/{booking_id}")
async def get_booking(booking_id: str, user=Depends(get_current_user)):
    booking = await db.bookings.find_one({"_id": parse_object_id(booking_id), "user_id": user["_id"]})
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found")
    salon = await db.salons.find_one({"_id": parse_object_id(booking["salon_id"])})
    payload = public_booking(booking)
    if salon:
        payload["salon_name"] = salon.get("name")
        payload["salon_area"] = salon.get("area")
        payload["salon_address"] = salon.get("address")
        payload["salon_lat"] = salon.get("lat")
        payload["salon_lng"] = salon.get("lng")
    return payload


@router.post("/bookings/{booking_id}/cancel")
async def cancel_booking(booking_id: str, user=Depends(get_current_user)):
    booking = await db.bookings.find_one({"_id": parse_object_id(booking_id), "user_id": user["_id"]})
    if not booking or booking["status"] not in ("confirmed", "pending_payment"):
        raise HTTPException(status_code=400, detail="Cannot cancel this booking")
    if as_utc_naive(booking["start_at"]) <= utcnow():
        raise HTTPException(status_code=400, detail="Visit has already started")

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
        raise HTTPException(status_code=400, detail="Cannot cancel this booking")
    await release_blocks(booking["salon_id"], held_starts(booking))
    return {"ok": True}


@router.post("/bookings/{booking_id}/reschedule")
async def reschedule_booking(booking_id: str, data: RescheduleCreate, user=Depends(get_current_user)):
    booking = await db.bookings.find_one({"_id": parse_object_id(booking_id), "user_id": user["_id"]})
    if not booking or booking["status"] != "confirmed":
        raise HTTPException(status_code=400, detail="Cannot reschedule this booking")
    if as_utc_naive(booking["start_at"]) <= utcnow():
        raise HTTPException(status_code=400, detail="Visit has already started")

    salon = await load_salon(booking["salon_id"])
    new_start = as_utc_naive(data.start_at)
    new_blocks = block_starts(new_start, booking["duration_snapshot"])
    assert_bookable(new_start, new_blocks, salon)

    old_blocks = held_starts(booking)
    old_set = set(old_blocks)
    new_set = set(new_blocks)
    fresh = [start for start in new_blocks if start not in old_set]
    try:
        await reserve_blocks(booking["salon_id"], fresh, available_capacity(salon, to_ist(new_start).date()))
    except HTTPException:
        raise

    result = await db.bookings.update_one(
        {"_id": booking["_id"], "status": "confirmed"},
        {"$set": {"start_at": new_start, "slot_starts": new_blocks, "updated_at": utcnow()}},
    )
    if result.matched_count == 0:
        await release_blocks(booking["salon_id"], fresh)
        raise HTTPException(status_code=400, detail="Cannot reschedule this booking")
    await release_blocks(booking["salon_id"], [start for start in old_blocks if start not in new_set])
    return {"ok": True, "start_at": iso_z(new_start)}


def _review_author_label(booking: dict, user: dict | None) -> str:
    raw = str(booking.get("customer_name") or (user or {}).get("name") or "").strip()
    if not raw:
        return "Guest"
    first = raw.split()[0]
    return first[:40]


def _normalize_review_comment(value: str | None) -> str | None:
    if value is None:
        return None
    text = " ".join(str(value).split()).strip()
    if not text:
        return None
    return text[:280]


@router.post("/bookings/{booking_id}/rate")
async def rate_booking(booking_id: str, data: RatingCreate, user=Depends(get_current_user)):
    booking = await db.bookings.find_one({
        "_id": parse_object_id(booking_id),
        "user_id": user["_id"],
        "status": "done",
    })
    if not booking or booking.get("rating") is not None:
        raise HTTPException(status_code=409, detail="Cannot rate this booking")

    comment = _normalize_review_comment(data.comment)
    now = utcnow()
    result = await db.bookings.update_one(
        {"_id": booking["_id"], "status": "done", "rating": None},
        {"$set": {
            "rating": data.rating,
            "rating_comment": comment,
            "updated_at": now,
        }},
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=409, detail="Cannot rate this booking")

    author = _review_author_label(booking, user)
    await db.reviews.insert_one({
        "salon_id": str(booking["salon_id"]),
        "booking_id": str(booking["_id"]),
        "user_id": str(user["_id"]),
        "rating": data.rating,
        "comment": comment,
        "author_name": author,
        "service_name": booking.get("service_name_snapshot"),
        "created_at": now,
    })
    await db.salons.update_one(
        {"_id": parse_object_id(booking["salon_id"])},
        {"$inc": {"rating_sum": data.rating, "rating_count": 1}},
    )
    return {"ok": True, "rating": data.rating, "comment": comment}
