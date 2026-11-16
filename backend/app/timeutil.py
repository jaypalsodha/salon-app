from datetime import datetime, timedelta, time
from zoneinfo import ZoneInfo

IST = ZoneInfo("Asia/Kolkata")
UTC = ZoneInfo("UTC")
DAY_KEYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
DAY_LABELS = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")


def utcnow() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None)


def iso_z(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    return as_utc_naive(dt).strftime("%Y-%m-%dT%H:%M:%SZ")


def as_utc_naive(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt
    return dt.astimezone(UTC).replace(tzinfo=None)


def to_ist(dt: datetime) -> datetime:
    return as_utc_naive(dt).replace(tzinfo=UTC).astimezone(IST)


def block_starts(start: datetime, duration_min: int) -> list[datetime]:
    count = max(1, (duration_min + 29) // 30)
    return [start + timedelta(minutes=30 * i) for i in range(count)]


def blocks_fit(starts: list[datetime], open_time: str, close_time: str) -> bool:
    if not starts:
        return False
    open_t = _hhmm(open_time)
    close_t = _hhmm(close_time)
    dates = set()
    for start in starts:
        ist = to_ist(start)
        dates.add(ist.date())
        open_dt = ist.replace(hour=open_t.hour, minute=open_t.minute, second=0, microsecond=0)
        close_dt = ist.replace(hour=close_t.hour, minute=close_t.minute, second=0, microsecond=0)
        if ist < open_dt or ist + timedelta(minutes=30) > close_dt:
            return False
    return len(dates) == 1


def on_slot_grid(start: datetime, open_time: str) -> bool:
    ist = to_ist(start)
    if ist.second or ist.microsecond:
        return False
    open_t = _hhmm(open_time)
    open_minutes = open_t.hour * 60 + open_t.minute
    current = ist.hour * 60 + ist.minute
    return current >= open_minutes and (current - open_minutes) % 30 == 0


def week_hours(salon: dict) -> list[dict]:
    open_time = salon.get("open_time") or "10:00"
    close_time = salon.get("close_time") or "20:00"
    by_day = {}
    raw = salon.get("hours")
    if isinstance(raw, list):
        for row in raw:
            if isinstance(row, dict) and row.get("day") in DAY_KEYS:
                by_day[row["day"]] = row
    week = []
    for day in DAY_KEYS:
        row = by_day.get(day) or {}
        week.append({
            "day": day,
            "closed": bool(row.get("closed")),
            "open_time": row.get("open_time") or open_time,
            "close_time": row.get("close_time") or close_time,
        })
    return week


def hours_on(salon: dict, day) -> dict | None:
    row = week_hours(salon)[day.weekday()]
    if row["closed"]:
        return None
    return row


def opens_label(salon: dict, moment: datetime | None = None) -> str:
    moment = moment or utcnow()
    ist = to_ist(moment)
    week = week_hours(salon)
    today = week[ist.weekday()]
    if not today["closed"] and ist.time() < _hhmm(today["open_time"]):
        return today["open_time"]
    for offset in range(1, 8):
        nxt = ist + timedelta(days=offset)
        row = week[nxt.weekday()]
        if not row["closed"]:
            return f"{DAY_LABELS[nxt.weekday()]} {row['open_time']}"
    return "later"


def is_open_at(salon: dict, moment: datetime) -> bool:
    ist = to_ist(moment)
    window = hours_on(salon, ist.date())
    if window is None:
        return False
    open_t = _hhmm(window["open_time"])
    close_t = _hhmm(window["close_time"])
    return open_t <= ist.time() < close_t


def current_slot_start(salon: dict, moment: datetime | None = None) -> datetime | None:
    moment = moment or utcnow()
    ist = to_ist(moment)
    window = hours_on(salon, ist.date())
    if window is None:
        return None
    open_t = _hhmm(window["open_time"])
    close_t = _hhmm(window["close_time"])
    if not (open_t <= ist.time() < close_t):
        return None
    minute = 0 if ist.minute < 30 else 30
    slot = ist.replace(minute=minute, second=0, microsecond=0)
    open_dt = ist.replace(hour=open_t.hour, minute=open_t.minute, second=0, microsecond=0)
    if slot < open_dt:
        slot = open_dt
    if slot.time() >= close_t:
        return None
    return as_utc_naive(slot)


def _hhmm(value: str) -> time:
    hour, minute = value.split(":")
    return time(int(hour), int(minute))
