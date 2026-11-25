from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from app.config import settings
from app.database import db
import asyncio
from datetime import datetime, timedelta
import logging
from app.timeutil import utcnow

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="Spalon API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.on_event("startup")
async def startup():
    await ensure_indexes()
    await seed_development_admin()
    if settings.SHOW_DEMO_SALONS:
        await seed_demo_salons()
        await seed_gandhinagar_salons()
        await seed_listed_salons(GUJARAT_SALONS, 17, "Gujarat")
        await refresh_published_pins()
        await refresh_mascot_sunday()
    if hasattr(db, "save"):
        db.save()
    asyncio.create_task(expire_holds_loop())

@app.on_event("shutdown")
async def shutdown():
    if hasattr(db, "save"):
        db.save()

async def ensure_indexes():
    await db.slot_counters.create_index([("salon_id", 1), ("start_at", 1)], unique=True)
    await db.bookings.create_index("reference", unique=True)
    await db.salon_invites.create_index("code_hash", unique=True)
    await db.admin_audit.create_index([("created_at", -1)])
    await db.admin_audit.create_index("action")
    # Live wait-time queue (Phase 2+)
    await db.queue_entries.create_index([("salon_id", 1), ("status", 1), ("joined_at", 1)])
    await db.queue_entries.create_index([("salon_id", 1), ("idempotency_key", 1)], unique=True, sparse=True)
    await db.queue_entries.create_index("booking_id", sparse=True)
    await db.service_duration_stats.create_index([("salon_id", 1), ("service_id", 1)], unique=True)
    await db.notification_log.create_index([("created_at", -1)])
    await db.notification_log.create_index([("event", 1), ("queue_entry_id", 1)])
    await db.otp_challenges.create_index([("phone", 1), ("created_at", -1)])
    await db.otp_challenges.create_index("expires_at")
    await db.owner_password_resets.create_index([("email", 1), ("created_at", -1)])
    await db.owner_password_resets.create_index("expires_at")
    await db.reviews.create_index([("salon_id", 1), ("created_at", -1)])
    await db.reviews.create_index("booking_id", unique=True)


async def seed_development_admin():
    if not settings.DEV_ADMIN_EMAIL:
        return
    password = settings.DEV_ADMIN_PASSWORD
    if not password:
        raise RuntimeError("DEV_ADMIN_PASSWORD is required when DEV_ADMIN_EMAIL is set")
    email = str(settings.DEV_ADMIN_EMAIL).lower()
    from app.routers.auth import hash_password

    password_hash = hash_password(password)
    existing = await db.owners.find_one({"email": email})
    if existing:
        if existing.get("deleted_at") is not None:
            raise RuntimeError(f"Development admin account is deleted and cannot be bootstrapped: {email}")
        await db.owners.update_one(
            {"_id": existing["_id"]},
            {"$set": {
                "is_admin": True,
                "is_demo": False,
                "password_hash": password_hash,
            }},
        )
        logger.info("Enabled local development admin account for %s", email)
        return

    await db.owners.insert_one({
        "name": "Local Development Admin",
        "email": email,
        "password_hash": password_hash,
        "salon_id": None,
        "created_at": utcnow(),
        "deleted_at": None,
        "is_demo": False,
        "is_admin": True,
        "salon_invited": False,
    })
    logger.info("Created local development admin account for %s", email)


async def seed_demo_salons():
    if await db.salons.count_documents({"is_demo": True}) > 0:
        return
    from app.routers.auth import hash_password
    logger.info("Seeding 8 demo salons...")
    areas = ["Indiranagar", "Koramangala", "Domlur", "HSR Layout", "Frazer Town", "Jayanagar", "Vimanapura", "Indiranagar"]
    names = ["The Green Chair", "Luxe Locks", "Urban Trim", "Botanica Salon", "Strand Studio", "Mirror Mirror", "Cut & Craft", "Silk & Shears"]
    photos = [
        "https://images.unsplash.com/photo-1560066984-138dadb4c035?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1521590832167-7bcbfaa6381f?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1503951914875-452162b0f3f1?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1562322140-8baeececf3df?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1522337360788-8b13dee7a37e?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1633681926022-84c23e8cb2d6?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1595476108010-b4d1f102b1b1?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1605497788044-5a32c7078486?auto=format&fit=crop&w=800&q=80",
    ]
    ratings = [(46, 12), (49, 28), (42, 9), (0, 0), (47, 16), (50, 34), (44, 7), (48, 21)]
    password_hash = hash_password(settings.DEMO_OWNER_PASSWORD)
    for i, (name, area) in enumerate(zip(names, areas)):
        owner_id = (await db.owners.insert_one({
            "name": f"Demo Owner {i+1}",
            "email": f"owner{i+1}@demo.strandlive.in",
            "password_hash": password_hash,
            "is_demo": True,
            "salon_id": None,
            "created_at": datetime.utcnow(),
            "deleted_at": None,
        })).inserted_id
        salon_id = str((await db.salons.insert_one({
            "owner_id": str(owner_id),
            "name": name,
            "tagline": f"Modern cuts in {area}",
            "address": f"{100+i} Main Road, {area}, Bengaluru",
            "area": area,
            "lat": 12.97 + i*0.01,
            "lng": 77.64 + i*0.01,
            "chairs": 2 + (i % 7),
            "open_time": "10:00",
            "close_time": "20:00",
            "photo_url": photos[i],
            "services": [
                {"id": "haircut", "name": "Haircut", "category": "Haircut", "price_inr": 400 + i * 50, "duration_min": 30},
                {"id": "beard", "name": "Beard Trim", "category": "Beard", "price_inr": 200, "duration_min": 20},
                {"id": "color", "name": "Color", "category": "Color", "price_inr": 1500, "duration_min": 90},
                {"id": "style", "name": "Blowdry", "category": "Styling", "price_inr": 700, "duration_min": 60} if i % 2 == 0
                else {"id": "spa", "name": "Head spa", "category": "Spa", "price_inr": 900, "duration_min": 60},
            ],
            "rating_sum": ratings[i][0],
            "rating_count": ratings[i][1],
            "is_demo": True,
            "is_active": True
        })).inserted_id)
        await db.owners.update_one({"_id": owner_id}, {"$set": {"salon_id": salon_id}})
    logger.info("Demo salons seeded")

def _gandhinagar_services(haircut: int, beard: int, color: int, extra: dict):
    return [
        {"id": "haircut", "name": "Haircut", "category": "Haircut", "price_inr": haircut, "duration_min": 30},
        {"id": "beard", "name": "Beard trim", "category": "Beard", "price_inr": beard, "duration_min": 20},
        {"id": "color", "name": "Color", "category": "Color", "price_inr": color, "duration_min": 90},
        extra,
    ]


def _style(price: int):
    return {"id": "style", "name": "Blowdry", "category": "Styling", "price_inr": price, "duration_min": 60}


def _spa(price: int):
    return {"id": "spa", "name": "Hair spa", "category": "Spa", "price_inr": price, "duration_min": 60}


# Public Gandhinagar listings. Empire and Infinity use published shop pins.
# The other pins sit in the named neighbourhood when no shop pin was published.
# Hours are on the 30-minute grid. Unknown open times use a bookable window.
# Prices are a starter menu an owner can edit, except N&B color and hair spa,
# which follow a published offer. Stars follow the public listing. Review
# counts stay small so they are not the directory totals.
GANDHINAGAR_SALONS = [
    {
        "name": "N&B Unisex Salon",
        "tagline": "Unisex salon at Pramukh Tangent",
        "address": "Shop 107, Pramukh Tangent, Sargasan Cross Road, Sargasan, Gandhinagar, Gujarat 382421",
        "area": "Sargasan, Gandhinagar",
        "lat": 23.19190,
        "lng": 72.61680,
        "chairs": 4,
        "open_time": "10:00",
        "close_time": "21:30",
        "services": _gandhinagar_services(400, 200, 2500, _spa(900)),
        "rating_sum": 88,
        "rating_count": 18,
    },
    {
        "name": "Empire The Unisex Salon",
        "tagline": "Unisex salon above Arvind Store",
        "address": "Shop 125, first floor, Pramukh Tangent, Sargasan Cross Road, Sargasan, Gandhinagar, Gujarat 382421",
        "area": "Sargasan, Gandhinagar",
        "lat": 23.1918023,
        "lng": 72.61654,
        "chairs": 4,
        "open_time": "09:30",
        "close_time": "22:00",
        "services": _gandhinagar_services(450, 250, 1800, _style(700)),
        "rating_sum": 75,
        "rating_count": 16,
    },
    {
        "name": "Infinity The Unisex Salon",
        "tagline": "Unisex salon at Vrundavan Trade Center",
        "address": "Shop 106, 1st floor, A block, Vrundavan Trade Center, Reliance Cross Road, Kudasan, Gandhinagar, Gujarat 382421",
        "area": "Kudasan, Gandhinagar",
        "lat": 23.1821224,
        "lng": 72.6288312,
        "chairs": 5,
        "open_time": "10:00",
        "close_time": "21:00",
        "services": _gandhinagar_services(400, 200, 1600, _spa(800)),
        "rating_sum": 69,
        "rating_count": 14,
    },
    {
        "name": "Elegance Unisex Hair & Skin Salon",
        "tagline": "Hair and skin salon at Pramukh Mastana",
        "address": "FF-138, 139, Pramukh Mastana, Reliance Circle, Kudasan, Gandhinagar, Gujarat 382421",
        "area": "Kudasan, Gandhinagar",
        "lat": 23.1798,
        "lng": 72.6310,
        "chairs": 4,
        "open_time": "10:00",
        "close_time": "21:00",
        "services": _gandhinagar_services(500, 250, 2000, _spa(900)),
        "rating_sum": 50,
        "rating_count": 12,
    },
    {
        "name": "Eden The Salon",
        "tagline": "Salon at Sargasan Char Rasta",
        "address": "Shop 12, Atariya, Sargasan Char Rasta, Sargasan, Gandhinagar, Gujarat 382421",
        "area": "Sargasan, Gandhinagar",
        "lat": 23.1865,
        "lng": 72.6172,
        "chairs": 3,
        "open_time": "09:00",
        "close_time": "21:00",
        "services": _gandhinagar_services(350, 200, 1500, _style(600)),
        "rating_sum": 31,
        "rating_count": 8,
    },
    {
        "name": "Kreations Hair & Beauty Studio",
        "tagline": "Hair and beauty studio at Reliance Cross Road",
        "address": "103, above Domino's Pizza, near Reliance Cross Road, Kudasan, Gandhinagar, Gujarat 382421",
        "area": "Kudasan, Gandhinagar",
        "lat": 23.1850039,
        "lng": 72.6300012,
        "chairs": 4,
        "open_time": "09:00",
        "close_time": "21:00",
        "services": _gandhinagar_services(450, 250, 1800, _style(750)),
        "rating_sum": 50,
        "rating_count": 12,
    },
    {
        "name": "The Ganga Spalon",
        "tagline": "Salon at Super Mall, Sector 7",
        "address": "Super Mall, Sector 7, Gandhinagar, Gujarat 382007",
        "area": "Sector 7, Gandhinagar",
        "lat": 23.1961880,
        "lng": 72.6330640,
        "chairs": 5,
        "open_time": "10:00",
        "close_time": "21:00",
        "services": _gandhinagar_services(500, 300, 2000, _spa(1000)),
        "rating_sum": 77,
        "rating_count": 16,
    },
    {
        "name": "Mascot The Salon",
        "tagline": "Salon on Shreeji Road, Sargasan",
        "address": "G-12, Sahjanand Sarjan, Shreeji Road, near City Mart, Sargasan, Gandhinagar, Gujarat 382421",
        "area": "Sargasan, Gandhinagar",
        "lat": 23.1884,
        "lng": 72.6210,
        "chairs": 3,
        "open_time": "09:00",
        "close_time": "18:00",
        "services": _gandhinagar_services(400, 200, 1500, _style(650)),
        "rating_sum": 0,
        "rating_count": 0,
    },
]


async def seed_gandhinagar_salons():
    await seed_listed_salons(GANDHINAGAR_SALONS, 9, "Gandhinagar")


async def seed_listed_salons(rows, email_start: int, label: str):
    missing = []
    for row in rows:
        found = await db.salons.find_one({"name": row["name"], "is_demo": True})
        if not found:
            missing.append(row)
    if not missing:
        return
    from app.routers.auth import hash_password
    photos = [
        "https://images.unsplash.com/photo-1560066984-138dadb4c035?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1521590832167-7bcbfaa6381f?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1503951914875-452162b0f3f1?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1562322140-8baeececf3df?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1522337360788-8b13dee7a37e?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1633681926022-84c23e8cb2d6?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1595476108010-b4d1f102b1b1?auto=format&fit=crop&w=800&q=80",
        "https://images.unsplash.com/photo-1605497788044-5a32c7078486?auto=format&fit=crop&w=800&q=80",
    ]
    password_hash = hash_password(settings.DEMO_OWNER_PASSWORD)
    for row in missing:
        index = rows.index(row)
        email = f"owner{email_start + index}@demo.strandlive.in"
        owner = await db.owners.find_one({"email": email})
        if owner:
            owner_id = owner["_id"]
        else:
            owner_id = (await db.owners.insert_one({
                "name": f"Demo Owner {email_start + index}",
                "email": email,
                "password_hash": password_hash,
                "is_demo": True,
                "salon_id": None,
                "created_at": datetime.utcnow(),
                "deleted_at": None,
            })).inserted_id
            owner = {"salon_id": None}
        salon_id = str((await db.salons.insert_one({
            "owner_id": str(owner_id),
            "name": row["name"],
            "tagline": row["tagline"],
            "address": row["address"],
            "area": row["area"],
            "lat": row["lat"],
            "lng": row["lng"],
            "chairs": row["chairs"],
            "open_time": row["open_time"],
            "close_time": row["close_time"],
            "photo_url": photos[index % len(photos)],
            "services": row["services"],
            "rating_sum": row["rating_sum"],
            "rating_count": row["rating_count"],
            "is_demo": True,
            "is_active": True,
        })).inserted_id)
        if not owner.get("salon_id"):
            await db.owners.update_one({"_id": owner_id}, {"$set": {"salon_id": salon_id}})
    logger.info("Seeded %s %s salons", len(missing), label)


async def refresh_published_pins():
    """Move a demo salon onto a shop pin published after the first seed."""
    salon = await db.salons.find_one({"name": "Kreations Hair & Beauty Studio", "is_demo": True})
    if not salon:
        return
    fields = {
        "lat": 23.1850039,
        "lng": 72.6300012,
        "address": "103, above Domino's Pizza, near Reliance Cross Road, Kudasan, Gandhinagar, Gujarat 382421",
    }
    if salon.get("open_time") == "10:00" and salon.get("close_time") == "21:00":
        fields["open_time"] = "09:00"
    if abs(float(salon.get("lat") or 0) - fields["lat"]) < 0.00001 and salon.get("address") == fields["address"]:
        return
    await db.salons.update_one({"_id": salon["_id"]}, {"$set": fields})


async def refresh_mascot_sunday():
    """Mascot publishes Monday–Saturday. Leave a saved weekly timetable alone."""
    salon = await db.salons.find_one({"name": "Mascot The Salon", "is_demo": True})
    if not salon or salon.get("hours"):
        return
    from app.timeutil import week_hours
    hours = week_hours(salon)
    for row in hours:
        if row["day"] == "sun":
            row["closed"] = True
    await db.salons.update_one({"_id": salon["_id"]}, {"$set": {"hours": hours}})


async def expire_holds_loop():
    from app.routers.bookings import held_starts, release_blocks
    from app.timeutil import utcnow
    while True:
        try:
            now = utcnow()
            holds = await db.bookings.find({
                "status": "pending_payment",
                "hold_expires_at": {"$lt": now},
            }).to_list(100)
            for booking in holds:
                result = await db.bookings.update_one(
                    {"_id": booking["_id"], "status": "pending_payment"},
                    {"$set": {"status": "cancelled", "payment_status": "expired", "updated_at": now}},
                )
                if result.matched_count:
                    await release_blocks(booking["salon_id"], held_starts(booking))
        except Exception:
            logger.exception("hold expiry failed")
        await asyncio.sleep(60)

from app.demo_gujarat import GUJARAT_SALONS
from app.routers import salons, auth, bookings, owner, payments, admin, support, queue
app.include_router(salons.router, prefix="/api")
app.include_router(auth.router, prefix="/api")
app.include_router(bookings.router, prefix="/api")
app.include_router(owner.router, prefix="/api")
app.include_router(queue.router, prefix="/api")
app.include_router(payments.router, prefix="/api")
app.include_router(admin.router, prefix="/api")
app.include_router(support.router, prefix="/api")

@app.get("/")
async def root():
    return {"status": "ok", "app": "Spalon"}


@app.get("/health")
async def health():
    return {"status": "ok", "app": "Spalon", "environment": settings.ENVIRONMENT}


@app.get("/ready")
async def ready():
    try:
        await db.salons.find_one({})
    except Exception:
        logger.exception("readiness check failed")
        raise HTTPException(status_code=503, detail="Database unavailable")
    return {
        "status": "ready",
        "app": "Spalon",
        "database": "memory" if settings.USE_MEMORY_DB else "mongo",
    }
