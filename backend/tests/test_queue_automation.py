"""Queue automation: auto no-show + leave_now (Phase 5)."""

from __future__ import annotations

import unittest
from contextlib import ExitStack
from datetime import datetime, timedelta
from types import SimpleNamespace
from unittest.mock import patch

from bson import ObjectId

from app.queue_service import apply_queue_automation
from tests.test_owner_dashboard_actions import FakeCollection
from tests.test_owner_queue import salon_doc


NOW = datetime(2026, 11, 21, 10, 30, 0)


class QueueAutomationTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.salon = salon_doc()
        self.salon["grace_no_show_min"] = 10
        self.entry_id = ObjectId()
        ready = NOW - timedelta(minutes=20)
        self.entry = {
            "_id": self.entry_id,
            "salon_id": str(self.salon["_id"]),
            "status": "waiting",
            "source": "app",
            "customer_name": "Late Guest",
            "customer_phone": "9123456780",
            "user_id": str(ObjectId()),
            "service_ids": ["haircut"],
            "service_name_snapshot": "Haircut",
            "price_snapshot": 300,
            "duration_plan_min": 30,
            "joined_at": ready - timedelta(minutes=5),
            "estimated_start_at": ready,
            "started_at": None,
            "finished_at": None,
            "booking_id": str(ObjectId()),
            "payment_status": "due",
        }
        self.db = SimpleNamespace(
            salons=FakeCollection([self.salon]),
            queue_entries=FakeCollection([self.entry]),
            bookings=FakeCollection([{
                "_id": ObjectId(self.entry["booking_id"]),
                "status": "confirmed",
            }]),
            notification_log=FakeCollection([]),
            service_duration_stats=FakeCollection([]),
        )

    def _stack(self):
        stack = ExitStack()
        stack.enter_context(patch("app.queue_service.db", self.db))
        stack.enter_context(patch("app.notifications.db", self.db))
        stack.enter_context(patch("app.queue_service.utcnow", return_value=NOW))
        stack.enter_context(patch("app.notifications.utcnow", return_value=NOW))
        stack.enter_context(patch("app.queue_service.settings.NOTIFY_LEAVE_AHEAD_MIN", 20))
        return stack

    async def test_auto_no_show_after_grace(self):
        with self._stack():
            result = await apply_queue_automation(self.salon)
            self.assertEqual(result["no_shows"], 1)
            self.assertEqual(self.db.queue_entries.documents[0]["status"], "no_show")
            self.assertTrue(self.db.queue_entries.documents[0].get("auto_no_show"))
            events = [row["event"] for row in self.db.notification_log.documents]
            self.assertIn("no_show", events)

    async def test_leave_now_once(self):
        # Ready in 10 minutes — within 20 min leave window, not past grace
        self.entry["estimated_start_at"] = NOW + timedelta(minutes=10)
        self.entry["joined_at"] = NOW - timedelta(minutes=2)
        with self._stack():
            first = await apply_queue_automation(self.salon)
            second = await apply_queue_automation(self.salon)
            self.assertEqual(first["leave_now"], 1)
            self.assertEqual(first["no_shows"], 0)
            self.assertEqual(second["leave_now"], 0)  # idempotent
            self.assertEqual(
                sum(1 for row in self.db.notification_log.documents if row["event"] == "leave_now"),
                1,
            )

    async def test_leave_now_uses_salon_leave_ahead_min(self):
        # 25 min out is outside env default 20, but inside salon override 30.
        self.salon["leave_ahead_min"] = 30
        self.entry["estimated_start_at"] = NOW + timedelta(minutes=25)
        self.entry["joined_at"] = NOW - timedelta(minutes=2)
        with self._stack():
            result = await apply_queue_automation(self.salon)
            self.assertEqual(result["leave_now"], 1)
            self.assertEqual(
                sum(1 for row in self.db.notification_log.documents if row["event"] == "leave_now"),
                1,
            )

    async def test_overnight_waiting_cleared(self):
        self.entry["joined_at"] = NOW - timedelta(days=2)
        self.entry["estimated_start_at"] = NOW + timedelta(minutes=5)
        self.entry.pop("turn_ready_at", None)
        with self._stack():
            result = await apply_queue_automation(self.salon)
            self.assertEqual(result["no_shows"], 1)
            self.assertEqual(self.db.queue_entries.documents[0]["status"], "no_show")
            self.assertEqual(self.db.queue_entries.documents[0].get("auto_no_show_reason"), "overnight")

    async def test_grace_uses_frozen_turn_ready_at(self):
        # Moving estimated_start_at must not reset grace once turn_ready_at is set.
        self.entry["turn_ready_at"] = NOW - timedelta(minutes=15)
        self.entry["estimated_start_at"] = NOW + timedelta(minutes=30)
        self.entry["joined_at"] = NOW - timedelta(minutes=40)
        with self._stack():
            result = await apply_queue_automation(self.salon)
            self.assertEqual(result["no_shows"], 1)
            self.assertEqual(self.db.queue_entries.documents[0].get("auto_no_show_reason"), "grace")


if __name__ == "__main__":
    unittest.main()
