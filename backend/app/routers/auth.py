from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from jose import jwt, JWTError
import bcrypt
import httpx
import hashlib
from datetime import datetime, timedelta
from app.database import db, parse_object_id
from app.config import settings
from app.lockout import clear_lockout, failure_message, record_failure
from app.models import (
    OwnerChangePassword,
    OwnerCreate,
    OwnerForgotPassword,
    OwnerLogin,
    OwnerResetPassword,
    GuestCreate,
    GoogleSession,
    OtpRequest,
    OtpVerify,
)
from app.otp import request_otp, verify_otp
from app.messaging import deliver_email, email_provider
from bson import ObjectId
import secrets

OWNER_RESET_TTL_SEC = 15 * 60
OWNER_RESET_PER_EMAIL_PER_HOUR = 5

EMERGENT_SESSION_URL = "https://demobackend.emergentagent.com/auth/v1/env/oauth/session-data"

router = APIRouter()
security = HTTPBearer()


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(password: str, hashed: str) -> bool:
    if not hashed or not hashed.startswith("$2"):
        return False
    try:
        return bcrypt.checkpw(password.encode("utf-8"), hashed.encode("utf-8"))
    except Exception:
        return False


def create_access_token(data: dict, expires_delta: timedelta = None):
    to_encode = data.copy()
    expire = datetime.utcnow() + (expires_delta or timedelta(hours=8))
    to_encode.update({"exp": expire})
    return jwt.encode(to_encode, settings.JWT_SECRET, algorithm="HS256")


async def get_current_owner(credentials: HTTPAuthorizationCredentials = Depends(security)):
    try:
        payload = jwt.decode(credentials.credentials, settings.JWT_SECRET, algorithms=["HS256"])
        owner_id = payload.get("sub")
        if not owner_id:
            raise HTTPException(status_code=401, detail="Invalid token")
        owner = await db.owners.find_one({"_id": ObjectId(owner_id), "deleted_at": None})
        if not owner:
            raise HTTPException(status_code=401, detail="Owner not found")
        return owner
    except JWTError:
        raise HTTPException(status_code=401, detail="Invalid token")


def client_ip(request: Request) -> str:
    forwarded = request.headers.get("X-Forwarded-For")
    if forwarded:
        return forwarded.split(",")[0].strip() or "unknown"
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


@router.post("/owner/signup")
async def owner_signup(data: OwnerCreate, request: Request):
    if not settings.ALLOW_SALON_SELF_SIGNUP and not settings.SALON_INVITES_ENABLED:
        raise HTTPException(status_code=403, detail="Salon registration is currently invitation-only")
    ip = client_ip(request)
    now = datetime.utcnow()
    hour_ago = now - timedelta(hours=1)
    attempts = await db.signup_attempts.count_documents({"ip": ip, "at": {"$gte": hour_ago}})
    if attempts >= 5:
        raise HTTPException(status_code=429, detail="Too many signup attempts. Try again later.")
    await db.signup_attempts.insert_one({"ip": ip, "at": now})

    email = data.email.lower()
    if await db.owners.find_one({"email": email}):
        raise HTTPException(status_code=400, detail="Email already registered")

    invite = None
    if not settings.ALLOW_SALON_SELF_SIGNUP:
        if not data.invite_code:
            raise HTTPException(status_code=403, detail="A valid salon invitation is required")
        code_hash = hashlib.sha256(data.invite_code.encode("utf-8")).hexdigest()
        invite = await db.salon_invites.find_one({
            "code_hash": code_hash,
            "used_at": None,
            "revoked_at": None,
            "expires_at": {"$gt": now},
        })
        if not invite or invite.get("email") != email:
            raise HTTPException(status_code=400, detail="Invitation is invalid or expired")
        consumed = await db.salon_invites.update_one(
            {
                "_id": invite["_id"],
                "email": email,
                "used_at": None,
                "revoked_at": None,
                "expires_at": {"$gt": now},
            },
            {"$set": {"used_at": now, "used_by_email": email}},
        )
        if consumed.matched_count == 0:
            raise HTTPException(status_code=400, detail="Invitation is invalid or expired")

    owner_doc = {
        "name": data.name.strip(),
        "email": email,
        "password_hash": hash_password(data.password),
        "salon_id": None,
        "created_at": now,
        "deleted_at": None,
        "is_demo": False,
        "is_admin": False,
        "salon_invited": invite is not None,
    }
    result = await db.owners.insert_one(owner_doc)
    if invite:
        await db.salon_invites.update_one(
            {"_id": invite["_id"]},
            {"$set": {"owner_id": str(result.inserted_id)}},
        )
    token = create_access_token({"sub": str(result.inserted_id)})
    return {"token": token, "owner_id": str(result.inserted_id)}


@router.post("/owner/login")
async def owner_login(data: OwnerLogin):
    email = data.email.lower()
    now = datetime.utcnow()

    locked = await failure_message(email, now)
    if locked:
        raise HTTPException(status_code=429, detail=locked)

    owner = await db.owners.find_one({"email": email, "deleted_at": None})
    if not owner or not verify_password(data.password, owner.get("password_hash", "")):
        await record_failure(email, now)
        raise HTTPException(status_code=401, detail="Invalid email or password")

    await clear_lockout(email)
    token = create_access_token({"sub": str(owner["_id"])})
    return {
        "token": token,
        "salon_id": owner.get("salon_id"),
        "is_admin": bool(owner.get("is_admin")),
    }


@router.post("/owner/change-password")
async def owner_change_password(data: OwnerChangePassword, owner=Depends(get_current_owner)):
    if not verify_password(data.current_password, owner.get("password_hash", "")):
        raise HTTPException(status_code=400, detail="Current password is incorrect")
    if data.current_password == data.new_password:
        raise HTTPException(status_code=400, detail="New password must be different")
    await db.owners.update_one(
        {"_id": owner["_id"]},
        {"$set": {"password_hash": hash_password(data.new_password), "updated_at": datetime.utcnow()}},
    )
    return {"ok": True}


def _reset_pepper() -> str:
    return (settings.JWT_SECRET or "local")[:48]


def hash_owner_reset_code(email: str, code: str) -> str:
    raw = f"owner-reset:{email}:{code}:{_reset_pepper()}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def generate_owner_reset_code() -> str:
    if settings.ENVIRONMENT in {"development", "test"} and settings.OTP_DEV_FIXED_CODE:
        digits = "".join(ch for ch in settings.OTP_DEV_FIXED_CODE if ch.isdigit())
        if len(digits) >= 4:
            return digits[:6].ljust(6, "0")[:6]
    return f"{secrets.randbelow(1_000_000):06d}"


@router.post("/owner/forgot-password")
async def owner_forgot_password(data: OwnerForgotPassword, request: Request):
    """Email a reset code. Always returns ok so emails cannot be enumerated."""
    email = str(data.email).lower()
    now = datetime.utcnow()
    ip = client_ip(request)
    hour_ago = now - timedelta(hours=1)

    recent_email = await db.owner_password_resets.count_documents({
        "email": email,
        "created_at": {"$gte": hour_ago},
    })
    if recent_email >= OWNER_RESET_PER_EMAIL_PER_HOUR:
        raise HTTPException(status_code=429, detail="Too many reset emails. Try again later.")

    recent_ip = await db.owner_password_resets.count_documents({
        "ip": ip,
        "created_at": {"$gte": hour_ago},
    })
    if recent_ip >= OWNER_RESET_PER_EMAIL_PER_HOUR * 2:
        raise HTTPException(status_code=429, detail="Too many reset emails. Try again later.")

    owner = await db.owners.find_one({"email": email, "deleted_at": None})
    out = {"ok": True, "expires_in_sec": OWNER_RESET_TTL_SEC}
    if not owner:
        # Same shape as a real send so callers cannot probe accounts.
        return out

    code = generate_owner_reset_code()
    await db.owner_password_resets.update_many(
        {"email": email, "consumed_at": None},
        {"$set": {"consumed_at": now, "updated_at": now}},
    )
    inserted = await db.owner_password_resets.insert_one({
        "email": email,
        "owner_id": str(owner["_id"]),
        "code_hash": hash_owner_reset_code(email, code),
        "attempts": 0,
        "max_attempts": 5,
        "ip": ip,
        "consumed_at": None,
        "expires_at": now + timedelta(seconds=OWNER_RESET_TTL_SEC),
        "created_at": now,
        "updated_at": now,
    })
    await deliver_email(
        to_email=email,
        subject="Spalon password reset code",
        body=(
            f"Your Spalon salon owner reset code is {code}. "
            f"It expires in {OWNER_RESET_TTL_SEC // 60} minutes. "
            "If you did not ask for this, you can ignore the email."
        ),
        purpose="owner_password_reset",
        payload={
            "reset_id": str(inserted.inserted_id),
            "ttl_sec": OWNER_RESET_TTL_SEC,
        },
    )
    if settings.ENVIRONMENT in {"development", "test"} and email_provider() == "stub":
        out["dev_code"] = code
    return out


@router.post("/owner/reset-password")
async def owner_reset_password(data: OwnerResetPassword):
    email = str(data.email).lower()
    now = datetime.utcnow()
    owner = await db.owners.find_one({"email": email, "deleted_at": None})
    if not owner:
        raise HTTPException(status_code=400, detail="Invalid code or email")

    open_resets = await db.owner_password_resets.find({
        "email": email,
        "consumed_at": None,
        "expires_at": {"$gt": now},
    }).sort("created_at", -1).to_list(1)
    challenge = open_resets[0] if open_resets else None
    if not challenge:
        raise HTTPException(status_code=400, detail="Code expired. Request a new one.")

    attempts = int(challenge.get("attempts") or 0)
    max_attempts = int(challenge.get("max_attempts") or 5)
    if attempts >= max_attempts:
        raise HTTPException(status_code=400, detail="Too many attempts. Request a new code.")

    expected = challenge.get("code_hash")
    provided = hash_owner_reset_code(email, data.code)
    if not expected or not secrets.compare_digest(str(expected), provided):
        await db.owner_password_resets.update_one(
            {"_id": challenge["_id"]},
            {"$set": {"attempts": attempts + 1, "updated_at": now}},
        )
        raise HTTPException(status_code=400, detail="Invalid code or email")

    if verify_password(data.new_password, owner.get("password_hash", "")):
        raise HTTPException(status_code=400, detail="New password must be different")

    await db.owners.update_one(
        {"_id": owner["_id"]},
        {"$set": {"password_hash": hash_password(data.new_password), "updated_at": now}},
    )
    await db.owner_password_resets.update_one(
        {"_id": challenge["_id"]},
        {"$set": {"consumed_at": now, "updated_at": now}},
    )
    await clear_lockout(email)
    return {"ok": True}


@router.post("/auth/guest")
async def guest_session(data: GuestCreate):
    if not settings.ALLOW_UNVERIFIED_GUEST_AUTH:
        raise HTTPException(status_code=503, detail="Verified phone sign-in is not configured")
    now = datetime.utcnow()
    user = await db.users.find_one({"phone": data.phone, "deleted_at": None})
    if not user:
        result = await db.users.insert_one({
            "phone": data.phone,
            "name": data.name,
            "google_sub": None,
            "email": None,
            "picture": None,
            "created_at": now,
            "deleted_at": None,
        })
        user_id = result.inserted_id
    else:
        user_id = user["_id"]
        await db.users.update_one({"_id": user_id}, {"$set": {"name": data.name}})

    session_token = secrets.token_urlsafe(32)
    await db.user_sessions.insert_one({
        "session_token": session_token,
        "user_id": user_id,
        "auth_method": "guest",
        "expires_at": now + timedelta(days=30),
    })
    return {"token": session_token, "user_id": str(user_id)}


@router.post("/auth/otp/request")
async def otp_request(data: OtpRequest, request: Request):
    try:
        return await request_otp(phone=data.phone, name=data.name, ip=client_ip(request))
    except ValueError as exc:
        code = str(exc)
        if code == "otp_disabled":
            raise HTTPException(503, "Phone verification is not enabled") from exc
        if code == "rate_limited":
            raise HTTPException(429, "Too many codes sent. Try again later.") from exc
        if code == "sms_failed":
            raise HTTPException(503, "Could not send SMS. Try again shortly.") from exc
        raise HTTPException(400, "Could not send code") from exc


@router.post("/auth/otp/verify")
async def otp_verify(data: OtpVerify):
    try:
        return await verify_otp(phone=data.phone, code=data.code, name=data.name)
    except ValueError as exc:
        code = str(exc)
        if code == "otp_disabled":
            raise HTTPException(503, "Phone verification is not enabled") from exc
        if code == "no_challenge":
            raise HTTPException(400, "Request a new code first") from exc
        if code == "too_many_attempts":
            raise HTTPException(429, "Too many wrong codes. Request a new one.") from exc
        if code == "bad_code":
            raise HTTPException(400, "That code is wrong or expired") from exc
        raise HTTPException(400, "Could not verify code") from exc


@router.post("/auth/google/session")
async def google_session(data: GoogleSession):
    if not settings.ALLOW_EMERGENT_GOOGLE_AUTH:
        raise HTTPException(status_code=503, detail="Google sign-in is not configured")
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get(
                EMERGENT_SESSION_URL,
                headers={"X-Session-ID": data.session_id},
            )
    except httpx.HTTPError:
        raise HTTPException(status_code=502, detail="Google sign-in is unavailable. Try again.")
    if resp.status_code != 200:
        raise HTTPException(status_code=401, detail="Google sign-in could not be confirmed")
    try:
        profile = resp.json()
    except ValueError:
        raise HTTPException(status_code=502, detail="Google sign-in is unavailable. Try again.")
    if not isinstance(profile, dict):
        raise HTTPException(status_code=502, detail="Google sign-in is unavailable. Try again.")

    email = str(profile.get("email") or "").strip().lower()
    sub = str(profile.get("id") or profile.get("sub") or "").strip()
    name = str(profile.get("name") or "").strip() or "Google user"
    picture = profile.get("picture")
    if not sub and not email:
        raise HTTPException(status_code=401, detail="Google sign-in could not be confirmed")

    now = datetime.utcnow()
    user = None
    if sub:
        user = await db.users.find_one({"google_sub": sub, "deleted_at": None})
    if not user and email:
        user = await db.users.find_one({"email": email, "deleted_at": None})
    if not user:
        result = await db.users.insert_one({
            "phone": None,
            "name": name,
            "google_sub": sub or None,
            "email": email or None,
            "picture": picture,
            "created_at": now,
            "deleted_at": None,
        })
        user_id = result.inserted_id
    else:
        user_id = user["_id"]
        await db.users.update_one({"_id": user_id}, {"$set": {
            "name": name,
            "email": email or user.get("email"),
            "picture": picture,
            "google_sub": sub or user.get("google_sub"),
        }})

    session_token = secrets.token_urlsafe(32)
    await db.user_sessions.insert_one({
        "session_token": session_token,
        "user_id": user_id,
        "auth_method": "emergent_google",
        "expires_at": now + timedelta(days=30),
    })
    return {"token": session_token, "user_id": str(user_id), "name": name, "email": email or None}


async def get_current_user(credentials: HTTPAuthorizationCredentials = Depends(security)):
    token = credentials.credentials
    session = await db.user_sessions.find_one({
        "session_token": token,
        "expires_at": {"$gt": datetime.utcnow()},
    })
    if not session:
        raise HTTPException(status_code=401, detail="Invalid or expired session")
    user = await db.users.find_one({"_id": session["user_id"], "deleted_at": None})
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    auth_method = session.get("auth_method")
    legacy_guest_session = (
        not auth_method
        and user.get("phone")
        and not user.get("google_sub")
    )
    if auth_method == "phone_otp":
        user["_session_auth_method"] = "phone_otp"
        return user
    if (auth_method == "guest" or legacy_guest_session) and not settings.ALLOW_UNVERIFIED_GUEST_AUTH:
        raise HTTPException(status_code=401, detail="Verified phone sign-in is required")
    legacy_google_session = not auth_method and user.get("google_sub")
    if (
        auth_method == "emergent_google" or legacy_google_session
    ) and not settings.ALLOW_EMERGENT_GOOGLE_AUTH:
        raise HTTPException(status_code=401, detail="Verified sign-in is required")
    user["_session_auth_method"] = auth_method or ("guest" if legacy_guest_session else None)
    return user


@router.delete("/auth/account")
async def delete_customer_account(user=Depends(get_current_user)):
    """Soft-delete the signed-in customer, clear the live queue, and cancel upcoming visits."""
    from app.queue_service import refresh_wait_cache
    from app.routers.bookings import held_starts, release_blocks
    from app.timeutil import utcnow

    now = utcnow()
    user_id = user["_id"]
    user_id_str = str(user_id)

    active_queue = await db.queue_entries.find({
        "user_id": {"$in": [user_id, user_id_str]},
        "status": {"$in": ["waiting", "in_service"]},
    }).to_list(50)
    cancelled_queue = 0
    salon_ids: set[str] = set()
    for entry in active_queue:
        result = await db.queue_entries.update_one(
            {"_id": entry["_id"], "status": entry.get("status")},
            {"$set": {
                "status": "cancelled",
                "finished_at": now,
                "updated_at": now,
                "previous_status": entry.get("status"),
            }},
        )
        if not result.matched_count:
            continue
        cancelled_queue += 1
        if entry.get("salon_id"):
            salon_ids.add(str(entry["salon_id"]))
        if entry.get("booking_id"):
            linked = await db.bookings.find_one({"_id": parse_object_id(entry["booking_id"])})
            if linked and linked.get("status") in {"confirmed", "pending_payment"}:
                await db.bookings.update_one(
                    {"_id": linked["_id"], "status": linked["status"]},
                    {"$set": {"status": "cancelled", "updated_at": now}},
                )

    for salon_id in salon_ids:
        salon = await db.salons.find_one({"_id": parse_object_id(salon_id)})
        if salon:
            await refresh_wait_cache(salon)

    upcoming = await db.bookings.find({
        "user_id": user_id,
        "status": {"$in": ["confirmed", "pending_payment"]},
        "start_at": {"$gt": now},
    }).to_list(200)
    cancelled = 0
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
            cancelled += 1

    await db.user_sessions.update_many(
        {"user_id": user_id},
        {"$set": {"expires_at": now - timedelta(seconds=1)}},
    )
    await db.users.update_one(
        {"_id": user_id},
        {"$set": {
            "deleted_at": now,
            "name": "Deleted user",
            "phone": None,
            "email": None,
            "google_sub": None,
            "picture": None,
            "deletion_requested_at": now,
        }},
    )
    return {
        "ok": True,
        "cancelled_upcoming": cancelled,
        "cancelled_queue": cancelled_queue,
        "message": "Account deleted. Live queue places and upcoming visits were cancelled.",
    }
