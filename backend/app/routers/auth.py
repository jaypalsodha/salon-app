from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from jose import jwt, JWTError
import bcrypt
import httpx
from datetime import datetime, timedelta
from app.database import db
from app.config import settings
from app.lockout import clear_lockout, failure_message, record_failure
from app.models import OwnerCreate, OwnerLogin, GuestCreate, GoogleSession
from bson import ObjectId
import secrets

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
    ip = client_ip(request)
    now = datetime.utcnow()
    hour_ago = now - timedelta(hours=1)
    attempts = await db.signup_attempts.count_documents({"ip": ip, "at": {"$gte": hour_ago}})
    if attempts >= 5:
        raise HTTPException(status_code=429, detail="Too many signup attempts. Try again later.")
    await db.signup_attempts.insert_one({"ip": ip, "at": now})

    if await db.owners.find_one({"email": data.email.lower()}):
        raise HTTPException(status_code=400, detail="Email already registered")

    owner_doc = {
        "name": data.name.strip(),
        "email": data.email.lower(),
        "password_hash": hash_password(data.password),
        "salon_id": None,
        "created_at": now,
        "deleted_at": None,
        "is_demo": False,
    }
    result = await db.owners.insert_one(owner_doc)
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
    return {"token": token, "salon_id": owner.get("salon_id")}


@router.post("/auth/guest")
async def guest_session(data: GuestCreate):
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
        "expires_at": now + timedelta(days=30),
    })
    return {"token": session_token, "user_id": str(user_id)}


@router.post("/auth/google/session")
async def google_session(data: GoogleSession):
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
    return user
