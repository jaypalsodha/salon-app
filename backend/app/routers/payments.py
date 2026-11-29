from fastapi import APIRouter, Request, HTTPException
from app.database import db
from app.config import settings
from app.messaging import msg91_configured, sms_provider
from datetime import datetime
import hmac
import hashlib
import json
import httpx

router = APIRouter()


def payments_enabled() -> bool:
    return bool(
        settings.ENABLE_RAZORPAY_PAYMENTS
        and settings.RAZORPAY_KEY_ID
        and settings.RAZORPAY_KEY_SECRET
        and settings.RAZORPAY_WEBHOOK_SECRET
    )


@router.get("/config")
async def public_config():
    online = payments_enabled()
    provider = sms_provider()
    # sms_ready: stub is always "ready" for local; msg91 needs keys present.
    sms_ready = provider == "stub" or (provider == "msg91" and msg91_configured())
    return {
        "payments_enabled": online,
        "payment_promise": "online_available" if online else "pay_at_salon",
        "booking_reminders_enabled": False,
        "support_email": str(settings.SUPPORT_EMAIL),
        "guest_booking_enabled": settings.ALLOW_UNVERIFIED_GUEST_AUTH,
        "otp_auth_enabled": bool(settings.OTP_AUTH_ENABLED),
        "sms_provider": provider,
        "sms_ready": sms_ready,
        "google_auth_enabled": bool(settings.ALLOW_EMERGENT_GOOGLE_AUTH),
        "salon_signup_enabled": (
            settings.ALLOW_SALON_SELF_SIGNUP or settings.SALON_INVITES_ENABLED
        ),
        "salon_invite_required": (
            not settings.ALLOW_SALON_SELF_SIGNUP and settings.SALON_INVITES_ENABLED
        ),
    }


async def create_payment_link(booking: dict) -> tuple[str, str]:
    if not payments_enabled():
        raise HTTPException(status_code=400, detail="Online payments are not enabled")
    payload = {
        "amount": int(booking["price_snapshot"]) * 100,
        "currency": "INR",
        "accept_partial": False,
        "description": booking["service_name_snapshot"],
        "reference_id": booking["reference"],
        "customer": {
            "name": booking["customer_name"],
            "contact": f"+91{booking['customer_phone']}",
        },
        "notify": {"sms": False, "email": False},
        "reminder_enable": False,
        "notes": {"booking_reference": booking["reference"]},
        "callback_url": f"{settings.PUBLIC_BASE_URL}/api/payments/callback",
        "callback_method": "get",
    }
    async with httpx.AsyncClient(timeout=20) as client:
        response = await client.post(
            "https://api.razorpay.com/v1/payment_links",
            json=payload,
            auth=(settings.RAZORPAY_KEY_ID, settings.RAZORPAY_KEY_SECRET),
        )
    if response.status_code >= 400:
        raise HTTPException(status_code=502, detail="Could not start the payment")
    body = response.json()
    link_id = body.get("id")
    short_url = body.get("short_url")
    if not link_id or not short_url:
        raise HTTPException(status_code=502, detail="Could not start the payment")
    return link_id, short_url


async def fetch_payment_link(link_id: str) -> dict | None:
    if not payments_enabled() or not link_id:
        return None
    async with httpx.AsyncClient(timeout=20) as client:
        response = await client.get(
            f"https://api.razorpay.com/v1/payment_links/{link_id}",
            auth=(settings.RAZORPAY_KEY_ID, settings.RAZORPAY_KEY_SECRET),
        )
    if response.status_code >= 400:
        return None
    return response.json()


async def confirm_paid_link(link_id: str) -> bool:
    """Mark a booking paid only after Razorpay reports the same amount and reference."""
    remote = await fetch_payment_link(link_id)
    if not remote or remote.get("status") != "paid":
        return False
    booking = await db.bookings.find_one({"razorpay_payment_link_id": link_id})
    if not booking:
        reference = remote.get("reference_id")
        if reference:
            booking = await db.bookings.find_one({"reference": reference})
    if not booking:
        return False
    expected = int(booking["price_snapshot"]) * 100
    if int(remote.get("amount_paid") or 0) != expected:
        return False
    if remote.get("reference_id") and remote.get("reference_id") != booking["reference"]:
        return False
    if booking.get("payment_status") == "paid":
        return True
    await db.bookings.update_one(
        {"_id": booking["_id"], "payment_status": {"$ne": "paid"}},
        {"$set": {
            "status": "confirmed",
            "payment_status": "paid",
            "updated_at": datetime.utcnow(),
        }},
    )
    return True


@router.post("/payments/webhook")
async def razorpay_webhook(request: Request):
    body = await request.body()
    signature = request.headers.get("X-Razorpay-Signature", "")
    if not settings.RAZORPAY_WEBHOOK_SECRET:
        raise HTTPException(400, "Webhook not configured")

    expected = hmac.new(
        settings.RAZORPAY_WEBHOOK_SECRET.encode(),
        body,
        hashlib.sha256,
    ).hexdigest()
    if not hmac.compare_digest(expected, signature):
        raise HTTPException(400, "Invalid signature")

    try:
        payload = json.loads(body)
    except Exception:
        return {"ok": True}

    event_id = payload.get("id") or payload.get("event")
    if event_id:
        existing = await db.webhook_events.find_one({"event_id": event_id})
        if existing:
            return {"ok": True, "deduped": True}
        await db.webhook_events.insert_one({"event_id": event_id, "processed_at": datetime.utcnow()})

    event = payload.get("event")
    if event == "payment_link.paid":
        entity = (
            payload.get("payload", {})
            .get("payment_link", {})
            .get("entity", {})
        )
        link_id = entity.get("id")
        if link_id:
            await confirm_paid_link(link_id)
    return {"ok": True}


@router.get("/payments/callback")
async def payment_callback(payment_link_id: str = None, reference_id: str = None, status: str = None, payment_id: str = None):
    if payment_link_id and payments_enabled():
        await confirm_paid_link(payment_link_id)
    return {"message": "Payment callback received. Status will be confirmed server-side."}
