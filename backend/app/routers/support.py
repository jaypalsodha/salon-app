from datetime import timedelta

from fastapi import APIRouter, HTTPException, Request

from app.database import db
from app.models import SupportRequestCreate
from app.routers.auth import client_ip
from app.timeutil import utcnow

router = APIRouter()

CATEGORY_LABELS = {
    "privacy_deletion": "Account or data deletion",
    "privacy_access": "Access my data",
    "privacy_correction": "Correct my data",
    "booking": "Booking help",
    "refund": "Payment or refund",
    "listing": "Salon listing issue",
    "signin": "Sign-in or account access",
    "other": "Other",
}


@router.post("/support/requests")
async def create_support_request(data: SupportRequestCreate, request: Request):
    ip = client_ip(request)
    now = utcnow()
    hour_ago = now - timedelta(hours=1)
    recent = await db.support_requests.count_documents({"ip": ip, "created_at": {"$gte": hour_ago}})
    if recent >= 8:
        raise HTTPException(status_code=429, detail="Too many support requests. Try again later.")

    doc = {
        "category": data.category,
        "category_label": CATEGORY_LABELS.get(data.category, data.category),
        "name": data.name,
        "email": str(data.email).lower(),
        "booking_reference": data.booking_reference,
        "message": data.message,
        "status": "open",
        "ip": ip,
        "created_at": now,
        "updated_at": now,
        "resolved_at": None,
        "resolved_by": None,
    }
    result = await db.support_requests.insert_one(doc)
    return {
        "id": str(result.inserted_id),
        "status": "open",
        "message": "Request received. Spalon support will reply by email.",
    }
