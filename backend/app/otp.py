"""Phone OTP challenges. Delivery goes through app.messaging (stub or MSG91)."""

from __future__ import annotations

import hashlib
import secrets
from datetime import datetime, timedelta

from app.config import settings
from app.database import db
from app.messaging import deliver_otp_sms, sms_provider
from app.timeutil import utcnow


def _pepper() -> str:
    return (settings.JWT_SECRET or "local")[:48]


def hash_code(phone: str, code: str) -> str:
    raw = f"{phone}:{code}:{_pepper()}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def generate_code() -> str:
    if settings.ENVIRONMENT in {"development", "test"} and settings.OTP_DEV_FIXED_CODE:
        digits = "".join(ch for ch in settings.OTP_DEV_FIXED_CODE if ch.isdigit())
        if len(digits) >= 4:
            return digits[:6].ljust(6, "0")[:6]
    return f"{secrets.randbelow(1_000_000):06d}"


def expose_dev_code() -> bool:
    return settings.ENVIRONMENT in {"development", "test"}


async def request_otp(*, phone: str, name: str | None, ip: str) -> dict:
    if not settings.OTP_AUTH_ENABLED:
        raise ValueError("otp_disabled")

    now = utcnow()
    hour_ago = now - timedelta(hours=1)
    recent = await db.otp_challenges.count_documents({
        "phone": phone,
        "created_at": {"$gte": hour_ago},
    })
    if recent >= int(settings.OTP_REQUEST_PER_PHONE_PER_HOUR):
        raise ValueError("rate_limited")

    ip_recent = await db.otp_challenges.count_documents({
        "ip": ip,
        "created_at": {"$gte": hour_ago},
    })
    if ip_recent >= int(settings.OTP_REQUEST_PER_PHONE_PER_HOUR) * 2:
        raise ValueError("rate_limited")

    code = generate_code()
    ttl = int(settings.OTP_CODE_TTL_SEC)
    doc = {
        "phone": phone,
        "name": (name or "").strip() or None,
        "code_hash": hash_code(phone, code),
        "attempts": 0,
        "max_attempts": int(settings.OTP_MAX_ATTEMPTS),
        "ip": ip,
        "consumed_at": None,
        "expires_at": now + timedelta(seconds=ttl),
        "created_at": now,
    }
    inserted = await db.otp_challenges.insert_one(doc)
    try:
        await deliver_otp_sms(phone=phone, code=code, purpose="otp")
    except Exception as exc:
        # Drop the unused challenge so a failed send does not burn attempts.
        await db.otp_challenges.delete_one({"_id": inserted.inserted_id})
        raise ValueError("sms_failed") from exc
    out = {"ok": True, "expires_in_sec": ttl, "sms_provider": sms_provider()}
    if expose_dev_code() and sms_provider() == "stub":
        out["dev_code"] = code
    return out


async def verify_otp(*, phone: str, code: str, name: str) -> dict:
    if not settings.OTP_AUTH_ENABLED:
        raise ValueError("otp_disabled")

    now = utcnow()
    open_challenges = await db.otp_challenges.find({
        "phone": phone,
        "consumed_at": None,
        "expires_at": {"$gt": now},
    }).sort("created_at", -1).to_list(1)
    challenge = open_challenges[0] if open_challenges else None
    if not challenge:
        raise ValueError("no_challenge")

    attempts = int(challenge.get("attempts") or 0)
    max_attempts = int(challenge.get("max_attempts") or settings.OTP_MAX_ATTEMPTS)
    if attempts >= max_attempts:
        raise ValueError("too_many_attempts")

    expected = challenge.get("code_hash")
    if hash_code(phone, code.strip()) != expected:
        await db.otp_challenges.update_one(
            {"_id": challenge["_id"]},
            {"$set": {"attempts": attempts + 1}},
        )
        raise ValueError("bad_code")

    await db.otp_challenges.update_one(
        {"_id": challenge["_id"]},
        {"$set": {"consumed_at": now, "attempts": attempts + 1}},
    )

    clean_name = " ".join(name.split())
    user = await db.users.find_one({"phone": phone, "deleted_at": None})
    if not user:
        result = await db.users.insert_one({
            "phone": phone,
            "name": clean_name,
            "google_sub": None,
            "email": None,
            "picture": None,
            "phone_verified_at": now,
            "created_at": now,
            "deleted_at": None,
        })
        user_id = result.inserted_id
    else:
        user_id = user["_id"]
        await db.users.update_one(
            {"_id": user_id},
            {"$set": {"name": clean_name, "phone_verified_at": now}},
        )

    session_token = secrets.token_urlsafe(32)
    await db.user_sessions.insert_one({
        "session_token": session_token,
        "user_id": user_id,
        "auth_method": "phone_otp",
        "expires_at": now + timedelta(days=30),
    })
    return {"token": session_token, "user_id": str(user_id), "name": clean_name}
