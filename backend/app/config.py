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
    # Phase 5 — phone OTP. SMS_PROVIDER=stub logs only; msg91 sends via MSG91 SendOTP.
    # Local .env.example enables OTP + fixed code; production must use MSG91 (or disable OTP).
    OTP_AUTH_ENABLED: bool = True
    OTP_DEV_FIXED_CODE: str = ""
    OTP_CODE_TTL_SEC: int = 300
    OTP_MAX_ATTEMPTS: int = 5
    OTP_REQUEST_PER_PHONE_PER_HOUR: int = 8
    NOTIFY_LEAVE_AHEAD_MIN: int = 20
    SMS_PROVIDER: str = "stub"  # stub | msg91
    SMS_COUNTRY_CODE: str = "91"
    MSG91_AUTH_KEY: Optional[str] = None
    MSG91_OTP_TEMPLATE_ID: Optional[str] = None
    EMAIL_PROVIDER: str = "stub"  # stub until SMTP/ESP is wired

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
            if self.OTP_DEV_FIXED_CODE and self.OTP_DEV_FIXED_CODE.strip():
                errors.append("OTP_DEV_FIXED_CODE must be empty in production")
            sms_provider = (self.SMS_PROVIDER or "stub").strip().lower()
            if self.OTP_AUTH_ENABLED:
                if sms_provider == "stub":
                    errors.append("SMS_PROVIDER must be msg91 when OTP_AUTH_ENABLED in production")
                elif sms_provider == "msg91":
                    if not (self.MSG91_AUTH_KEY or "").strip():
                        errors.append("MSG91_AUTH_KEY is required for SMS_PROVIDER=msg91")
                    if not (self.MSG91_OTP_TEMPLATE_ID or "").strip():
                        errors.append("MSG91_OTP_TEMPLATE_ID is required for SMS_PROVIDER=msg91")
                else:
                    errors.append("SMS_PROVIDER must be stub or msg91")
            email_provider = (self.EMAIL_PROVIDER or "stub").strip().lower()
            if email_provider not in {"stub", ""}:
                errors.append("EMAIL_PROVIDER must be stub until an ESP is implemented")
            if errors:
                raise ValueError("Invalid production configuration: " + "; ".join(errors))
            return self
        # Development/test: if someone switches to msg91, require credentials up front.
        sms_provider = (self.SMS_PROVIDER or "stub").strip().lower()
        if sms_provider == "msg91":
            if not (self.MSG91_AUTH_KEY or "").strip() or not (self.MSG91_OTP_TEMPLATE_ID or "").strip():
                raise ValueError(
                    "SMS_PROVIDER=msg91 requires MSG91_AUTH_KEY and MSG91_OTP_TEMPLATE_ID "
                    "(see docs/MSG91_SETUP.md)"
                )
        elif sms_provider not in {"stub", ""}:
            raise ValueError("SMS_PROVIDER must be stub or msg91")
        self.JWT_SECRET = _local_jwt_secret(self.JWT_SECRET)
        return self

    def allowed_origins(self) -> list[str]:
        if self.CORS_ORIGINS.strip() == "*":
            return ["*"]
        return [item.strip() for item in self.CORS_ORIGINS.split(",") if item.strip()]

    class Config:
        env_file = ".env"

settings = Settings()
