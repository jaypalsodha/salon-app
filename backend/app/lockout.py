"""Owner login lockouts stored on disk.

The in-memory database is wiped whenever the API process restarts. Lockouts
are not booking data, so they live in a small JSON file. Expired rows are
removed on every read. Passwords are never written here.
"""
import asyncio
import json
import os
from datetime import datetime, timedelta
from pathlib import Path

WINDOW = timedelta(minutes=15)
MAX_FAILS = 5
_lock = asyncio.Lock()


def _path() -> Path:
    override = os.environ.get("LOGIN_LOCKOUT_PATH")
    if override:
        return Path(override)
    return Path(__file__).resolve().parent.parent / "data" / "login_lockouts.json"


def _parse(value):
    if not value:
        return None
    if isinstance(value, datetime):
        return value
    try:
        return datetime.fromisoformat(value)
    except (TypeError, ValueError):
        return None


def _read() -> dict:
    path = _path()
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    if not isinstance(data, dict):
        return {}
    return data


def _write(rows: dict) -> None:
    path = _path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(rows), encoding="utf-8")
    os.replace(tmp, path)


def _purge(rows: dict, now: datetime) -> dict:
    kept = {}
    for email, row in rows.items():
        if not isinstance(row, dict) or not isinstance(email, str):
            continue
        locked = _parse(row.get("locked_until"))
        updated = _parse(row.get("updated_at")) or now
        if locked and locked > now:
            kept[email] = row
            continue
        if locked:
            continue
        try:
            count = int(row.get("fail_count", 0))
        except (TypeError, ValueError):
            continue
        if count > 0 and now - updated < WINDOW:
            kept[email] = row
    return kept


def _load(now: datetime) -> dict:
    raw = _read()
    purged = _purge(raw, now)
    if purged != raw:
        _write(purged)
    return purged


async def failure_message(email: str, now: datetime) -> str | None:
    async with _lock:
        row = _load(now).get(email)
        if not row:
            return None
        locked = _parse(row.get("locked_until"))
        if not locked or locked <= now:
            return None
        wait = int((locked - now).total_seconds() / 60) + 1
        return f"Too many failed attempts. Try again in {wait} minutes."


async def record_failure(email: str, now: datetime) -> None:
    async with _lock:
        rows = _load(now)
        previous = rows.get(email) or {}
        try:
            count = int(previous.get("fail_count", 0)) + 1
        except (TypeError, ValueError):
            count = 1
        stored = {"fail_count": count, "updated_at": now.isoformat()}
        if count >= MAX_FAILS:
            stored["locked_until"] = (now + WINDOW).isoformat()
        rows[email] = stored
        _write(rows)


async def clear_lockout(email: str) -> None:
    async with _lock:
        rows = _load(datetime.utcnow())
        if email not in rows:
            return
        rows.pop(email, None)
        _write(rows)
