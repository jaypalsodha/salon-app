import os
import secrets
from pathlib import Path
from typing import Optional

from pydantic import model_validator
from pydantic_settings import BaseSettings

_PUBLIC_SECRETS = {"", "change-me", "change-me-in-production"}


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
    MONGO_URL: str = "mongodb://localhost:27017"
    DB_NAME: str = "strandlive"
    JWT_SECRET: str = "change-me-in-production"
    SHOW_DEMO_SALONS: bool = True
    DEMO_OWNER_PASSWORD: str = "demo1234"
    RAZORPAY_KEY_ID: Optional[str] = None
    RAZORPAY_KEY_SECRET: Optional[str] = None
    RAZORPAY_WEBHOOK_SECRET: Optional[str] = None
    PUBLIC_BASE_URL: str = "http://localhost:8000"
    USE_MEMORY_DB: bool = True
    CORS_ORIGINS: str = "*"

    @model_validator(mode="after")
    def use_private_jwt_secret(self):
        self.JWT_SECRET = _local_jwt_secret(self.JWT_SECRET)
        return self

    def allowed_origins(self) -> list[str]:
        if self.CORS_ORIGINS.strip() == "*":
            return ["*"]
        return [item.strip() for item in self.CORS_ORIGINS.split(",") if item.strip()]

    class Config:
        env_file = ".env"

settings = Settings()
