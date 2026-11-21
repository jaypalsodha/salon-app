import os
import secrets
from pathlib import Path
from typing import Optional
from urllib.parse import urlparse

from pydantic import EmailStr, model_validator
from pydantic_settings import BaseSettings

_PUBLIC_SECRETS = {"", "change-me", "change-me-in-production"}
_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}


def _local_jwt_secret(configured: str) -> str:
    if configured not in _PUBLIC_SECRETS:
        return configured
    path = Path(__file__).resolve().parent.parent / ".data" / "jwt_secret"
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        stored = path.read_text().strip()
        if len(stored) >= 32:
            return stored
    generated = secrets.token_urlsafe(32)
    path.write_text(generated)
    os.chmod(path, 0o600)
    return generated


class Settings(BaseSettings):
    ENVIRONMENT: str = "development"
    MONGO_URL: str = "mongodb://localhost:27017"
    DB_NAME: str = "strandlive"
    JWT_SECRET: str = "change-me-in-production"
    DEV_ADMIN_EMAIL: Optional[EmailStr] = None
    DEV_ADMIN_PASSWORD: Optional[str] = None
    SHOW_DEMO_SALONS: bool = False
    DEMO_OWNER_PASSWORD: str = ""
    ALLOW_UNVERIFIED_GUEST_AUTH: bool = False
    ALLOW_EMERGENT_GOOGLE_AUTH: bool = False
    ALLOW_SALON_SELF_SIGNUP: bool = False
    SALON_INVITES_ENABLED: bool = True
    SALON_AUTO_APPROVE: bool = False
    ENABLE_RAZORPAY_PAYMENTS: bool = False
    RAZORPAY_KEY_ID: Optional[str] = None
    RAZORPAY_KEY_SECRET: Optional[str] = None
    RAZORPAY_WEBHOOK_SECRET: Optional[str] = None
    PUBLIC_BASE_URL: str = "http://localhost:8000"
    SUPPORT_EMAIL: EmailStr = "support@spalon.app"
    USE_MEMORY_DB: bool = False
    CORS_ORIGINS: str = "*"
    # Phase 5 — phone OTP (stub provider until a real SMS gateway is wired)
    OTP_AUTH_ENABLED: bool = True
    OTP_DEV_FIXED_CODE: str = "123456"
    OTP_CODE_TTL_SEC: int = 300
    OTP_MAX_ATTEMPTS: int = 5
    OTP_REQUEST_PER_PHONE_PER_HOUR: int = 8
    NOTIFY_LEAVE_AHEAD_MIN: int = 20

    @model_validator(mode="after")
    def use_private_jwt_secret(self):
        if self.ENVIRONMENT not in {"development", "test", "production"}:
            raise ValueError("ENVIRONMENT must be development, test, or production")
        if self.SHOW_DEMO_SALONS and not self.DEMO_OWNER_PASSWORD:
            raise ValueError("DEMO_OWNER_PASSWORD is required when demo salons are enabled")
        if bool(self.DEV_ADMIN_EMAIL) != bool(self.DEV_ADMIN_PASSWORD):
            raise ValueError("DEV_ADMIN_EMAIL and DEV_ADMIN_PASSWORD must be set together")
        if self.DEV_ADMIN_EMAIL:
            if self.ENVIRONMENT not in {"development", "test"}:
                raise ValueError("DEV_ADMIN credentials are only allowed in development or test")
            mongo_url = urlparse(self.MONGO_URL)
            if not self.USE_MEMORY_DB and mongo_url.hostname not in _LOCAL_HOSTS:
                raise ValueError("DEV_ADMIN credentials require a local or in-memory database")
            if len(self.DEV_ADMIN_PASSWORD or "") < 12:
                raise ValueError("DEV_ADMIN_PASSWORD must be at least 12 characters")
        if self.ENVIRONMENT == "production":
            errors = []
            if self.USE_MEMORY_DB:
                errors.append("USE_MEMORY_DB must be disabled")
            if self.SHOW_DEMO_SALONS:
                errors.append("SHOW_DEMO_SALONS must be disabled")
            if self.ALLOW_UNVERIFIED_GUEST_AUTH:
                errors.append("ALLOW_UNVERIFIED_GUEST_AUTH must be disabled")
            if self.ALLOW_EMERGENT_GOOGLE_AUTH:
                errors.append("ALLOW_EMERGENT_GOOGLE_AUTH must be disabled")
            if self.ALLOW_SALON_SELF_SIGNUP:
                errors.append("ALLOW_SALON_SELF_SIGNUP must be disabled")
            if self.SALON_AUTO_APPROVE:
                errors.append("SALON_AUTO_APPROVE must be disabled")
            if self.JWT_SECRET in _PUBLIC_SECRETS or len(self.JWT_SECRET) < 32:
                errors.append("JWT_SECRET must be a private value of at least 32 characters")
            if self.CORS_ORIGINS.strip() == "*":
                errors.append("CORS_ORIGINS must list explicit HTTPS origins")
            else:
                origins = self.allowed_origins()
                if not origins or any(
                    urlparse(origin).scheme != "https" or not urlparse(origin).hostname
                    for origin in origins
                ):
                    errors.append("CORS_ORIGINS must list explicit HTTPS origins")
            public_url = urlparse(self.PUBLIC_BASE_URL)
            if public_url.scheme != "https" or not public_url.hostname:
                errors.append("PUBLIC_BASE_URL must use HTTPS")
            mongo_url = urlparse(self.MONGO_URL)
            if (
                mongo_url.scheme not in {"mongodb", "mongodb+srv"}
                or not mongo_url.hostname
                or mongo_url.hostname in _LOCAL_HOSTS
            ):
                errors.append("MONGO_URL must point to a remote database")
            if self.ENABLE_RAZORPAY_PAYMENTS and not all((
                self.RAZORPAY_KEY_ID,
                self.RAZORPAY_KEY_SECRET,
                self.RAZORPAY_WEBHOOK_SECRET,
            )):
                errors.append("Razorpay payments require API keys and a webhook secret")
            if errors:
                raise ValueError("Invalid production configuration: " + "; ".join(errors))
            return self
        self.JWT_SECRET = _local_jwt_secret(self.JWT_SECRET)
        return self

    def allowed_origins(self) -> list[str]:
        if self.CORS_ORIGINS.strip() == "*":
            return ["*"]
        return [item.strip() for item in self.CORS_ORIGINS.split(",") if item.strip()]

    class Config:
        env_file = ".env"

settings = Settings()
