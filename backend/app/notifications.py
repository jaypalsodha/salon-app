"""Stub notification log for Phase 5. Real SMS/WhatsApp/push providers come later."""

from __future__ import annotations

from typing import Any

from app.database import db
from app.timeutil import utcnow


async def log_event(
    event: str,
    *,
    channel: str = "stub",
    salon_id: str | None = None,
    user_id: str | None = None,
    queue_entry_id: str | None = None,
    phone: str | None = None,
    payload: dict | None = None,
    status: str = "logged",
    idempotent: bool = False,
) -> dict | None:
    """Append a notification_log row. When idempotent+queue_entry_id, skip duplicates."""
    if idempotent and queue_entry_id:
        existing = await db.notification_log.find_one({
            "event": event,
            "queue_entry_id": queue_entry_id,
        })
        if existing:
            return existing

    doc: dict[str, Any] = {
        "event": event,
        "channel": channel,
        "status": status,
        "salon_id": salon_id,
        "user_id": user_id,
        "queue_entry_id": queue_entry_id,
        "phone": phone,
        "payload": payload or {},
        "created_at": utcnow(),
    }
    result = await db.notification_log.insert_one(doc)
    doc["_id"] = result.inserted_id
    return doc


async def has_event(event: str, queue_entry_id: str) -> bool:
    row = await db.notification_log.find_one({"event": event, "queue_entry_id": queue_entry_id})
    return bool(row)
