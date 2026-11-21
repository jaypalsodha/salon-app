"""Owner live-queue API smoke tests (in-memory fakes)."""

from __future__ import annotations

import unittest
from datetime import datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from bson import ObjectId

from app.routers import queue as queue_router
from app.models import LiveStatusUpdate, QueueWalkInCreate
from tests.test_owner_dashboard_actions import FakeCollection


NOW = datetime(2026, 11, 21, 10, 0, 0)


def salon_doc():
    return {
        "_id": ObjectId(),
        "name": "UI Test Salon",
        "is_active": True,
        "chairs": 1,
        "open_time": "09:00",
        "close_time": "20:00",
        "live_status": "open",
        "services": [
            {"id": "haircut", "name": "Haircut", "category": "Haircut", "price_inr": 300, "duration_min": 30},
            {"id": "beard", "name": "Beard", "category": "Beard", "price_inr": 150, "duration_min": 20},
        ],
        "staff": [],
        "hours": [
            {"day": d, "closed": False, "open_time": "09:00", "close_time": "20:00"}
            for d in ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
        ],
    }


class OwnerQueueApiTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.salon = salon_doc()
        self.owner = {"_id": ObjectId(), "salon_id": str(self.salon["_id"]), "is_admin": False}
        self.db = SimpleNamespace(
            salons=FakeCollection([self.salon]),
            queue_entries=FakeCollection([]),
            bookings=FakeCollection([]),
            service_duration_stats=FakeCollection([]),
            users=FakeCollection([]),
            notification_log=FakeCollection([]),
        )

    async def test_walk_in_start_done_flow(self):
        with patch.object(queue_router, "db", self.db), \
             patch("app.queue_service.db", self.db), \
             patch("app.notifications.db", self.db), \
             patch("app.queue_service.utcnow", return_value=NOW), \
             patch("app.routers.queue.utcnow", return_value=NOW), \
             patch("app.notifications.utcnow", return_value=NOW), \
             patch("app.routers.queue.generate_reference", return_value="QTEST1"):
            created = await queue_router.queue_walk_in(
                QueueWalkInCreate(service_id="haircut"),
                owner=self.owner,
                idempotency_key="k1",
            )
            self.assertEqual(created["status"], "waiting")
            self.assertEqual(created["service_name"], "Haircut")

            started = await queue_router.queue_start(created["id"], owner=self.owner)
            self.assertEqual(started["status"], "in_service")

            # Advance clock for duration sample
            later = NOW + timedelta(minutes=25)
            with patch("app.queue_service.utcnow", return_value=later), \
                 patch("app.routers.queue.utcnow", return_value=later):
                done = await queue_router.queue_done(created["id"], owner=self.owner)
            self.assertEqual(done["status"], "done")

            payload = await queue_router.owner_queue(owner=self.owner)
            self.assertEqual(payload["salon"]["live_status"], "open")
            self.assertTrue(any(item["id"] == created["id"] for item in payload["needs_payment"]))

            paid = await queue_router.queue_collect(created["id"], owner=self.owner)
            self.assertEqual(paid["payment_status"], "collected")

    async def test_busy_status(self):
        with patch.object(queue_router, "db", self.db), \
             patch("app.queue_service.db", self.db), \
             patch("app.notifications.db", self.db), \
             patch("app.queue_service.utcnow", return_value=NOW), \
             patch("app.routers.queue.utcnow", return_value=NOW), \
             patch("app.notifications.utcnow", return_value=NOW):
            result = await queue_router.set_live_status(LiveStatusUpdate(live_status="busy"), owner=self.owner)
            self.assertEqual(result["live_status"], "busy")
            self.assertFalse(result["wait"]["accept_joins"])


if __name__ == "__main__":
    unittest.main()
