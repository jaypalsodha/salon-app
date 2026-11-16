from fastapi import APIRouter, HTTPException, Query
from app.database import db, parse_object_id
from app.config import settings
from datetime import datetime, timedelta
from app.timeutil import IST, as_utc_naive, current_slot_start, hours_on, is_open_at, opens_label, utcnow, week_hours
from math import radians, cos, sin, asin, sqrt

router = APIRouter()

DEFAULT_PHOTO = "https://images.unsplash.com/photo-1560066984-138dadb4c035?w=800"


def haversine(lat1, lon1, lat2, lon2):
    radius = 6371
    dlat = radians(lat2 - lat1)
    dlon = radians(lon2 - lon1)
    a = sin(dlat / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(dlon / 2) ** 2
    return radius * 2 * asin(sqrt(a))


def rating_of(salon: dict):
    count = salon.get("rating_count") or 0
    if not count:
        return None, 0
    return round(salon.get("rating_sum", 0) / count, 1), count


async def chairs_free(salon: dict, moment: datetime | None = None):
    moment = moment or utcnow()
    total = salon.get("chairs", 0)
    if not is_open_at(salon, moment):
        return 0, False
    start = current_slot_start(salon, moment)
    if start is None:
        return 0, False
    counter = await db.slot_counters.find_one({"salon_id": str(salon["_id"]), "start_at": start})
    booked = counter["booked"] if counter else 0
    return max(0, total - booked), True


def base_fields(salon: dict, free: int, open_now: bool):
    rating, reviews = rating_of(salon)
    return {
        "id": str(salon["_id"]),
        "name": salon["name"],
        "photo_url": salon.get("photo_url") or DEFAULT_PHOTO,
        "area": salon["area"],
        "rating": rating,
        "review_count": reviews,
        "starting_price": min((service["price_inr"] for service in salon.get("services", [])), default=0),
        "categories": list({service["category"] for service in salon.get("services", [])}),
        "chairs_total": salon.get("chairs", 0),
        "chairs_free_now": free,
        "is_open_now": open_now,
        "open_time": salon.get("open_time"),
        "close_time": salon.get("close_time"),
        "hours": week_hours(salon),
        "opens_label": opens_label(salon),
    }


@router.get("/salons")
async def list_salons(lat: float = Query(12.9784), lng: float = Query(77.6408), category: str = None):
    query = {"is_active": True}
    if not settings.SHOW_DEMO_SALONS:
        query["is_demo"] = {"$ne": True}
    if category and category not in ("All", "Saved"):
        query["services.category"] = category

    salons = await db.salons.find(query).to_list(None)
    now = utcnow()
    results = []
    for salon in salons:
        free, open_now = await chairs_free(salon, now)
        card = base_fields(salon, free, open_now)
        card["distance_km"] = round(haversine(lat, lng, salon["lat"], salon["lng"]), 1)
        results.append(card)
    results.sort(key=lambda item: item["distance_km"])
    return results


@router.get("/salons/{salon_id}")
async def get_salon(salon_id: str):
    salon = await db.salons.find_one({"_id": parse_object_id(salon_id), "is_active": True})
    if not salon:
        raise HTTPException(404, "Salon not found")
    free, open_now = await chairs_free(salon)
    detail = base_fields(salon, free, open_now)
    detail.update({
        "tagline": salon.get("tagline"),
        "address": salon.get("address"),
        "lat": salon.get("lat"),
        "lng": salon.get("lng"),
        "services": salon.get("services", []),
    })
    return detail


@router.get("/salons/{salon_id}/slots")
async def get_slots(salon_id: str, date: str):
    salon = await db.salons.find_one({"_id": parse_object_id(salon_id)})
    if not salon or not salon.get("is_active", True):
        raise HTTPException(404, "Salon not found")

    try:
        target_date = datetime.strptime(date, "%Y-%m-%d").date()
    except Exception:
        raise HTTPException(400, "Invalid date")

    now_utc = utcnow()
    window = hours_on(salon, target_date)
    if window is None:
        return []
    open_h, open_m = map(int, window["open_time"].split(":"))
    close_h, close_m = map(int, window["close_time"].split(":"))

    current = datetime.combine(target_date, datetime.min.time()).replace(tzinfo=IST)
    current = current.replace(hour=open_h, minute=open_m, second=0, microsecond=0)
    end = current.replace(hour=close_h, minute=close_m)
    slots = []
    while current + timedelta(minutes=30) <= end:
        start_utc = as_utc_naive(current)
        counter = await db.slot_counters.find_one({"salon_id": salon_id, "start_at": start_utc})
        booked = counter["booked"] if counter else 0
        free = max(0, salon["chairs"] - booked)
        if start_utc < now_utc + timedelta(minutes=30):
            state = "past"
        elif free == 0:
            state = "full"
        elif free <= 2 and salon["chairs"] > 2:
            state = "few_left"
        else:
            state = "available"
        period = "morning" if current.hour < 12 else "afternoon" if current.hour < 17 else "evening"
        if state == "past":
            label = "Past"
        elif free == 0:
            label = "Full"
        elif free <= 2 and salon["chairs"] > 2:
            label = f"{free} left"
        else:
            label = f"{free} free"
        slots.append({
            "start_at": start_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "period": period,
            "free": free,
            "state": state,
            "label": label,
        })
        current += timedelta(minutes=30)
    return slots
