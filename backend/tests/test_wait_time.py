"""Unit tests for the live wait-time engine."""

from __future__ import annotations

import unittest
from datetime import datetime, timedelta

from app.wait_time import (
    QueuePerson,
    DurationStat,
    blend_duration,
    estimate_wait,
    planned_duration,
    public_wait_payload,
    record_duration_sample,
    remaining_in_service,
    should_mark_no_show,
    should_prompt_done,
    simulate_assignment,
    wait_badge,
)


NOW = datetime(2026, 11, 21, 10, 0, 0)


def person(
    pid: str,
    *,
    status: str = "waiting",
    duration: int = 30,
    joined_offset: int = 0,
    started_offset: int | None = None,
    source: str = "app",
    reserved_offset: int | None = None,
    service_ids: tuple[str, ...] = ("haircut",),
) -> QueuePerson:
    joined = NOW + timedelta(minutes=joined_offset)
    started = None if started_offset is None else NOW + timedelta(minutes=started_offset)
    reserved = None if reserved_offset is None else NOW + timedelta(minutes=reserved_offset)
    return QueuePerson(
        id=pid,
        status=status,  # type: ignore[arg-type]
        source=source,  # type: ignore[arg-type]
        duration_min=duration,
        joined_at=joined,
        started_at=started,
        service_ids=service_ids,
        reserved_start_at=reserved,
    )


class RemainingAndLearningTests(unittest.TestCase):
    def test_remaining_in_service(self):
        p = person("a", status="in_service", duration=30, started_offset=-10)
        self.assertEqual(remaining_in_service(p, NOW), 20)

    def test_remaining_never_negative(self):
        p = person("a", status="in_service", duration=30, started_offset=-90)
        self.assertEqual(remaining_in_service(p, NOW), 0)

    def test_blend_shifts_toward_actual_after_samples(self):
        early = blend_duration(30, [20, 20, 20])
        late = blend_duration(30, [20] * 10)
        self.assertLess(late, early)
        self.assertLessEqual(late, 22)

    def test_outliers_ignored_in_samples(self):
        samples = record_duration_sample((30, 28, 32), 200, default_min=30)
        self.assertNotIn(200, samples)


class EmptyAndChairTests(unittest.TestCase):
    def test_empty_queue_zero_wait(self):
        est = estimate_wait(now=NOW, chairs=1, in_service=[], waiting=[])
        self.assertEqual(est.wait_min, 0)
        self.assertEqual(est.people_ahead, 0)
        self.assertTrue(est.accept_joins)
        self.assertEqual(wait_badge(est.wait_min, est.live_status), "green")

    def test_one_chair_queues_serially(self):
        waiting = [
            person("w1", duration=30, joined_offset=-5),
            person("w2", duration=30, joined_offset=-4),
        ]
        est = estimate_wait(now=NOW, chairs=1, in_service=[], waiting=waiting, buffer_min=0)
        # Two people ahead of a new join → ~60 min
        self.assertEqual(est.people_ahead, 2)
        self.assertEqual(est.wait_min, 60)

    def test_two_chairs_halve_wait_vs_one(self):
        waiting = [person(f"w{i}", duration=30, joined_offset=-10 + i) for i in range(4)]
        one = estimate_wait(now=NOW, chairs=1, in_service=[], waiting=waiting, buffer_min=0)
        two = estimate_wait(now=NOW, chairs=2, in_service=[], waiting=waiting, buffer_min=0)
        self.assertLess(two.wait_min, one.wait_min)
        self.assertEqual(two.wait_min, 60)  # 4 people / 2 chairs × 30


class InServiceAndForgottenDoneTests(unittest.TestCase):
    def test_in_service_remaining_affects_wait(self):
        in_service = [person("s1", status="in_service", duration=30, started_offset=-10)]
        est = estimate_wait(now=NOW, chairs=1, in_service=in_service, waiting=[], buffer_min=0)
        self.assertEqual(est.wait_min, 20)

    def test_forgotten_done_prompt(self):
        overdue = person("s1", status="in_service", duration=30, started_offset=-40)
        self.assertTrue(should_prompt_done(overdue, NOW, done_prompt_buffer_min=5))
        fresh = person("s2", status="in_service", duration=30, started_offset=-10)
        self.assertFalse(should_prompt_done(fresh, NOW, done_prompt_buffer_min=5))

    def test_forgotten_done_still_blocks_chair_until_prompt_handled(self):
        # Engine uses planned duration; if owner forgot Done past duration, remaining is 0
        overdue = person("s1", status="in_service", duration=30, started_offset=-90)
        est = estimate_wait(now=NOW, chairs=1, in_service=[overdue], waiting=[], buffer_min=0)
        self.assertEqual(est.wait_min, 0)
        self.assertTrue(should_prompt_done(overdue, NOW))


class NoShowAndBusyClosedTests(unittest.TestCase):
    def test_no_show_grace(self):
        waiting = person("w1", joined_offset=-15)
        self.assertTrue(should_mark_no_show(waiting, NOW, grace_no_show_min=10, turn_ready_at=NOW + timedelta(minutes=-15)))
        fresh = person("w2", joined_offset=-2)
        self.assertFalse(should_mark_no_show(fresh, NOW, grace_no_show_min=10, turn_ready_at=NOW + timedelta(minutes=-2)))

    def test_busy_blocks_joins(self):
        est = estimate_wait(now=NOW, chairs=2, in_service=[], waiting=[], live_status="busy")
        self.assertFalse(est.accept_joins)
        self.assertEqual(wait_badge(est.wait_min, est.live_status), "grey")

    def test_closed_blocks_joins(self):
        est = estimate_wait(now=NOW, chairs=2, in_service=[], waiting=[], live_status="closed")
        self.assertFalse(est.accept_joins)
        self.assertEqual(est.live_status, "closed")


class AppointmentsAndClosingTests(unittest.TestCase):
    def test_appointment_reserves_capacity(self):
        # Walk-in waiting 5 min service would finish at NOW+5 without appointment.
        # Appointment at NOW+10 for 30 min should push a new join past the appointment window.
        waiting = [person("walk", duration=5, joined_offset=-1, source="walk_in")]
        appt = person("appt", duration=30, source="appointment", reserved_offset=10)
        est = estimate_wait(
            now=NOW,
            chairs=1,
            in_service=[],
            waiting=waiting,
            appointments=[appt],
            buffer_min=0,
            appointment_tolerance_min=0,
        )
        # After walk-in (5) chair free at +5; appointment occupies until +40; new join starts ~40
        self.assertGreaterEqual(est.wait_min, 35)

    def test_closing_cutoff(self):
        closing = NOW + timedelta(minutes=20)
        waiting = [person("w1", duration=30, joined_offset=-1)]
        est = estimate_wait(
            now=NOW,
            chairs=1,
            in_service=[],
            waiting=waiting,
            buffer_min=0,
            closing_at=closing,
        )
        self.assertIn(est.live_status, {"last_slots_only", "open"})
        # New join after 30 min waiting person starts at +30, past closing → no accept
        self.assertFalse(est.accept_joins)


class StaleAndConfidenceTests(unittest.TestCase):
    def test_stale_owner_lowers_confidence(self):
        est = estimate_wait(
            now=NOW,
            chairs=1,
            in_service=[],
            waiting=[],
            owner_last_active_at=NOW - timedelta(minutes=30),
            stale_after_min=15,
            sample_count=20,
        )
        self.assertTrue(est.stale)
        self.assertEqual(est.confidence, "low")
        payload = public_wait_payload(est)
        self.assertIn("–", payload["label"])

    def test_simulate_assignment_order(self):
        waiting = [
            person("a", duration=30, joined_offset=-3),
            person("b", duration=30, joined_offset=-2),
        ]
        rows = simulate_assignment(now=NOW, chairs=1, in_service=[], waiting=waiting, buffer_min=0)
        self.assertEqual(rows[0]["id"], "a")
        self.assertEqual(rows[0]["wait_min"], 0)
        self.assertEqual(rows[1]["wait_min"], 30)


class PlannedDurationTests(unittest.TestCase):
    def test_planned_uses_stats(self):
        stats = {
            "haircut": DurationStat(service_id="haircut", default_min=30, samples=(20,) * 10),
        }
        p = person("x", duration=30, service_ids=("haircut",))
        self.assertLess(planned_duration(p, stats), 30)


if __name__ == "__main__":
    unittest.main()
