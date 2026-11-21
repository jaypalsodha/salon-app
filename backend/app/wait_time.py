"""Pure wait-time engine for Spalon live queues.

No DB I/O. Callers pass salon capacity, queue entries, appointments, and stats.
Recompute whenever the queue changes; cache results on the salon document.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta
from statistics import median
from typing import Iterable, Literal, Sequence

Confidence = Literal["high", "medium", "low"]
LiveStatus = Literal["open", "busy", "closed", "last_slots_only"]
QueueStatus = Literal["waiting", "in_service", "done", "cancelled", "no_show"]
QueueSource = Literal["app", "walk_in", "appointment"]

DEFAULT_BUFFER_MIN = 3
DEFAULT_GRACE_NO_SHOW_MIN = 10
DEFAULT_DONE_PROMPT_BUFFER_MIN = 5
DEFAULT_STALE_OWNER_MIN = 15
DEFAULT_APPOINTMENT_TOLERANCE_MIN = 10
LEARNING_BLEND_AFTER = 10
MAX_STAT_SAMPLES = 40
OUTLIER_RATIO = 2.5


@dataclass(frozen=True)
class QueuePerson:
    id: str
    status: QueueStatus
    source: QueueSource
    duration_min: int
    joined_at: datetime
    started_at: datetime | None = None
    service_ids: tuple[str, ...] = ()
    # For appointments: reserved chair start (UTC naive)
    reserved_start_at: datetime | None = None


@dataclass(frozen=True)
class DurationStat:
    service_id: str
    default_min: int
    samples: tuple[int, ...] = ()


@dataclass(frozen=True)
class WaitEstimate:
    wait_min: int
    wait_min_low: int
    wait_min_high: int
    people_ahead: int
    confidence: Confidence
    live_status: LiveStatus
    accept_joins: bool
    stale: bool
    estimated_start_at: datetime
    estimated_finish_at: datetime
    notes: tuple[str, ...] = ()


@dataclass
class ChairTimeline:
    free_at: datetime


def remaining_in_service(person: QueuePerson, now: datetime) -> int:
    if person.status != "in_service" or person.started_at is None:
        return 0
    elapsed = max(0, int((now - person.started_at).total_seconds() // 60))
    return max(0, int(person.duration_min) - elapsed)


def blend_duration(default_min: int, samples: Sequence[int], blend_after: int = LEARNING_BLEND_AFTER) -> int:
    cleaned = _clean_samples(default_min, samples)
    if not cleaned:
        return max(1, int(default_min))
    avg = sum(cleaned) / len(cleaned)
    weight = min(1.0, len(cleaned) / float(blend_after))
    blended = (1.0 - weight) * float(default_min) + weight * avg
    return max(1, int(round(blended)))


def planned_duration(person: QueuePerson, stats_by_service: dict[str, DurationStat] | None = None) -> int:
    if not person.service_ids or not stats_by_service:
        return max(1, int(person.duration_min))
    total = 0
    for service_id in person.service_ids:
        stat = stats_by_service.get(service_id)
        if not stat:
            total += max(1, int(person.duration_min // max(1, len(person.service_ids))))
            continue
        total += blend_duration(stat.default_min, stat.samples)
    return max(1, total)


def confidence_for(
    *,
    sample_count: int,
    stale: bool,
    has_in_service: bool,
) -> Confidence:
    if stale:
        return "low"
    if sample_count >= LEARNING_BLEND_AFTER and has_in_service:
        return "high"
    if sample_count >= 3 or has_in_service:
        return "medium"
    return "low"


def range_for(wait_min: int, confidence: Confidence) -> tuple[int, int]:
    wait_min = max(0, int(wait_min))
    if confidence == "high":
        pad = max(2, wait_min // 10)
    elif confidence == "medium":
        pad = max(3, wait_min // 6)
    else:
        pad = max(5, wait_min // 4)
    low = max(0, wait_min - pad)
    high = wait_min + pad
    return low, high


def active_chair_count(chairs: int, staff_present: int | None = None) -> int:
    chairs = max(0, int(chairs))
    if staff_present is None:
        return chairs
    return max(0, min(chairs, int(staff_present)))


def should_prompt_done(
    person: QueuePerson,
    now: datetime,
    *,
    done_prompt_buffer_min: int = DEFAULT_DONE_PROMPT_BUFFER_MIN,
) -> bool:
    if person.status != "in_service" or person.started_at is None:
        return False
    expected_end = person.started_at + timedelta(minutes=int(person.duration_min) + int(done_prompt_buffer_min))
    return now >= expected_end


def should_mark_no_show(
    person: QueuePerson,
    now: datetime,
    *,
    grace_no_show_min: int = DEFAULT_GRACE_NO_SHOW_MIN,
    turn_ready_at: datetime | None = None,
) -> bool:
    """True when a waiting customer was ready for a chair longer than the grace window."""
    if person.status != "waiting":
        return False
    ready = turn_ready_at or person.joined_at
    return now >= ready + timedelta(minutes=int(grace_no_show_min))


def record_duration_sample(
    samples: Sequence[int],
    actual_min: int,
    *,
    default_min: int,
    max_samples: int = MAX_STAT_SAMPLES,
) -> tuple[int, ...]:
    if actual_min <= 0:
        return tuple(samples)
    # Drop extreme outliers vs default / current median
    cleaned = _clean_samples(default_min, list(samples) + [int(actual_min)])
    if len(cleaned) > max_samples:
        cleaned = cleaned[-max_samples:]
    return tuple(cleaned)


def estimate_wait(
    *,
    now: datetime,
    chairs: int,
    staff_present: int | None = None,
    in_service: Sequence[QueuePerson],
    waiting: Sequence[QueuePerson],
    appointments: Sequence[QueuePerson] = (),
    buffer_min: int = DEFAULT_BUFFER_MIN,
    closing_at: datetime | None = None,
    live_status: LiveStatus = "open",
    owner_last_active_at: datetime | None = None,
    stale_after_min: int = DEFAULT_STALE_OWNER_MIN,
    appointment_tolerance_min: int = DEFAULT_APPOINTMENT_TOLERANCE_MIN,
    stats_by_service: dict[str, DurationStat] | None = None,
    sample_count: int = 0,
) -> WaitEstimate:
    notes: list[str] = []
    status = live_status
    if status == "closed":
        return WaitEstimate(
            wait_min=0,
            wait_min_low=0,
            wait_min_high=0,
            people_ahead=0,
            confidence="low",
            live_status="closed",
            accept_joins=False,
            stale=False,
            estimated_start_at=now,
            estimated_finish_at=now,
            notes=("Salon is closed",),
        )
    if status == "busy":
        notes.append("Salon paused new app joins")

    n_chairs = active_chair_count(chairs, staff_present)
    if n_chairs <= 0:
        return WaitEstimate(
            wait_min=0,
            wait_min_low=0,
            wait_min_high=0,
            people_ahead=len(waiting),
            confidence="low",
            live_status=status,
            accept_joins=False,
            stale=False,
            estimated_start_at=now,
            estimated_finish_at=now,
            notes=("No chairs available",),
        )

    stale = False
    if owner_last_active_at is not None and status == "open":
        stale = now >= owner_last_active_at + timedelta(minutes=int(stale_after_min))
        if stale:
            notes.append("Wait time may be inaccurate")

    timelines = _seed_chairs(now, list(in_service), n_chairs)
    people_ahead = len(waiting)
    ordered_waiting = sorted(waiting, key=lambda p: p.joined_at)

    # Assign each waiting person to the next free chair, respecting appointment holds.
    for person in ordered_waiting:
        duration = planned_duration(person, stats_by_service)
        chair = min(timelines, key=lambda c: c.free_at)
        start = chair.free_at
        start = _respect_appointments(start, appointments, appointment_tolerance_min, duration)
        if buffer_min > 0 and start > now:
            # Buffer already applied when previous customer finished on this chair
            pass
        finish = start + timedelta(minutes=duration)
        chair.free_at = finish + timedelta(minutes=max(0, int(buffer_min)))

    # New customer (the join being estimated) gets the earliest chair after all ahead.
    chair = min(timelines, key=lambda c: c.free_at)
    start = chair.free_at
    start = _respect_appointments(start, appointments, appointment_tolerance_min, 30)
    wait_min = max(0, int((start - now).total_seconds() // 60))

    # Closing / last slots
    accept_joins = status == "open"
    if status == "busy":
        accept_joins = False
    if closing_at is not None:
        # Assume a typical next service of 30 min if unknown for cutoff check
        if start + timedelta(minutes=30) > closing_at:
            accept_joins = False
            status = "last_slots_only"
            notes.append("Past closing for a full service")

    conf = confidence_for(sample_count=sample_count, stale=stale, has_in_service=bool(in_service))
    low, high = range_for(wait_min, conf)
    finish = start + timedelta(minutes=30)

    return WaitEstimate(
        wait_min=wait_min,
        wait_min_low=low,
        wait_min_high=high,
        people_ahead=people_ahead,
        confidence=conf,
        live_status=status,
        accept_joins=accept_joins and status != "last_slots_only",
        stale=stale,
        estimated_start_at=start,
        estimated_finish_at=finish,
        notes=tuple(notes),
    )


def simulate_assignment(
    *,
    now: datetime,
    chairs: int,
    in_service: Sequence[QueuePerson],
    waiting: Sequence[QueuePerson],
    buffer_min: int = DEFAULT_BUFFER_MIN,
    stats_by_service: dict[str, DurationStat] | None = None,
) -> list[dict]:
    """Return per-waiting-person estimated start times (for owner/customer tracking)."""
    n_chairs = active_chair_count(chairs)
    timelines = _seed_chairs(now, list(in_service), n_chairs)
    rows: list[dict] = []
    for person in sorted(waiting, key=lambda p: p.joined_at):
        duration = planned_duration(person, stats_by_service)
        chair = min(timelines, key=lambda c: c.free_at)
        start = chair.free_at
        finish = start + timedelta(minutes=duration)
        chair.free_at = finish + timedelta(minutes=max(0, int(buffer_min)))
        rows.append({
            "id": person.id,
            "estimated_start_at": start,
            "estimated_finish_at": finish,
            "wait_min": max(0, int((start - now).total_seconds() // 60)),
        })
    return rows


def wait_badge(wait_min: int | None, live_status: LiveStatus) -> Literal["green", "amber", "red", "grey"]:
    if live_status in {"closed", "busy"}:
        return "grey"
    if wait_min is None:
        return "grey"
    if wait_min < 15:
        return "green"
    if wait_min <= 40:
        return "amber"
    return "red"


def public_wait_payload(estimate: WaitEstimate) -> dict:
    return {
        "wait_min": estimate.wait_min,
        "wait_min_low": estimate.wait_min_low,
        "wait_min_high": estimate.wait_min_high,
        "people_ahead": estimate.people_ahead,
        "confidence": estimate.confidence,
        "live_status": estimate.live_status,
        "accept_joins": estimate.accept_joins,
        "stale": estimate.stale,
        "badge": wait_badge(estimate.wait_min, estimate.live_status),
        "label": _wait_label(estimate),
        "estimated_start_at": estimate.estimated_start_at.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "notes": list(estimate.notes),
    }


def _wait_label(estimate: WaitEstimate) -> str:
    if estimate.live_status == "closed":
        return "Closed"
    if estimate.live_status == "busy":
        return "Busy"
    if estimate.confidence == "low":
        return f"~{estimate.wait_min_low}–{estimate.wait_min_high} min wait · {estimate.people_ahead} ahead"
    return f"~{estimate.wait_min} min wait · {estimate.people_ahead} ahead"


def _seed_chairs(now: datetime, in_service: list[QueuePerson], n_chairs: int) -> list[ChairTimeline]:
    timelines = [ChairTimeline(free_at=now) for _ in range(n_chairs)]
    # Longest remaining work occupies chairs first (worst-case free times)
    remainders = sorted(
        (remaining_in_service(person, now) for person in in_service if person.status == "in_service"),
        reverse=True,
    )
    for index, rem in enumerate(remainders[:n_chairs]):
        timelines[index].free_at = now + timedelta(minutes=rem)
    return timelines


def _respect_appointments(
    candidate_start: datetime,
    appointments: Sequence[QueuePerson],
    tolerance_min: int,
    duration_min: int,
) -> datetime:
    """Push start forward if it would collide with a reserved appointment window."""
    start = candidate_start
    for appt in sorted(appointments, key=lambda a: a.reserved_start_at or a.joined_at):
        reserved = appt.reserved_start_at or appt.joined_at
        window_start = reserved - timedelta(minutes=int(tolerance_min))
        window_end = reserved + timedelta(minutes=int(appt.duration_min))
        finish = start + timedelta(minutes=duration_min)
        overlaps = start < window_end and finish > window_start
        if overlaps:
            start = window_end
    return start


def _clean_samples(default_min: int, samples: Iterable[int]) -> list[int]:
    values = [int(v) for v in samples if int(v) > 0]
    if not values:
        return []
    center = median(values) if len(values) >= 3 else float(default_min)
    lo = max(1, center / OUTLIER_RATIO)
    hi = center * OUTLIER_RATIO
    return [v for v in values if lo <= v <= hi]
