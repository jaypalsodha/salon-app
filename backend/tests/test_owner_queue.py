"""Owner live-queue API smoke tests (in-memory fakes)."""

from __future__ import annotations

import unittest
from datetime import datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from bson import ObjectId
from fastapi import HTTPException

from app.routers import queue as queue_router
from app.models import LiveStatusUpdate, QueueCollectBody, QueueStartBody, QueueWalkInCreate
from tests.test_owner_dashboard_actions import FakeCollection


NOW = datetime(2026, 11, 21, 10, 0, 0)


def salon_doc():
    return {
        "_id": ObjectId(),
        "name": "UI Test Salon",
        "is_active": True,
        "chairs": 3,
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

            started = await queue_router.queue_start(
                created["id"],
                data=QueueStartBody(chair_no=2),
                owner=self.owner,
            )
            self.assertEqual(started["status"], "in_service")
            self.assertEqual(started["chair_no"], 2)
            self.assertIsNone(started.get("staff_id"))

            # Same chair busy
            other = await queue_router.queue_walk_in(
                QueueWalkInCreate(service_id="haircut"),
                owner=self.owner,
                idempotency_key="k-chair-busy",
            )
            with self.assertRaises(HTTPException) as busy_chair:
                await queue_router.queue_start(
                    other["id"],
                    data=QueueStartBody(chair_no=2),
                    owner=self.owner,
                )
            self.assertEqual(busy_chair.exception.status_code, 400)
            started_other = await queue_router.queue_start(
                other["id"],
                data=QueueStartBody(chair_no=1),
                owner=self.owner,
            )
            self.assertEqual(started_other["chair_no"], 1)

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

            # Fresh walk-in → collect with edited amount (extra services)
            created2 = await queue_router.queue_walk_in(
                QueueWalkInCreate(service_id="haircut"),
                owner=self.owner,
                idempotency_key="k2-amount",
            )
            await queue_router.queue_start(created2["id"], owner=self.owner)
            with patch("app.queue_service.utcnow", return_value=later), \
                 patch("app.routers.queue.utcnow", return_value=later):
                await queue_router.queue_done(created2["id"], owner=self.owner)
            paid2 = await queue_router.queue_collect(
                created2["id"],
                data=QueueCollectBody(amount_inr=850),
                owner=self.owner,
            )
            self.assertEqual(paid2["payment_status"], "collected")
            self.assertEqual(paid2["price_inr"], 850)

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

    async def test_start_assigns_staff_and_undo_no_show(self):
        self.salon["staff"] = [
            {"id": "alex", "name": "Alex", "leaves": []},
            {"id": "riya", "name": "Riya", "leaves": []},
        ]
        with patch.object(queue_router, "db", self.db), \
             patch("app.queue_service.db", self.db), \
             patch("app.notifications.db", self.db), \
             patch("app.queue_service.utcnow", return_value=NOW), \
             patch("app.routers.queue.utcnow", return_value=NOW), \
             patch("app.notifications.utcnow", return_value=NOW), \
             patch("app.routers.queue.generate_reference", return_value="QSTAFF1"):
            created = await queue_router.queue_walk_in(
                QueueWalkInCreate(service_id="haircut", customer_phone="9876543210"),
                owner=self.owner,
                idempotency_key="staff-start",
            )
            with self.assertRaises(HTTPException) as missing_staff:
                await queue_router.queue_start(
                    created["id"],
                    data=QueueStartBody(chair_no=1),
                    owner=self.owner,
                )
            self.assertEqual(missing_staff.exception.status_code, 400)

            started = await queue_router.queue_start(
                created["id"],
                data=QueueStartBody(chair_no=1, staff_id="alex"),
                owner=self.owner,
            )
            self.assertEqual(started["staff_id"], "alex")
            self.assertEqual(started["staff_name"], "Alex")

            marked = await queue_router.queue_no_show(created["id"], owner=self.owner)
            self.assertEqual(marked["status"], "no_show")
            restored = await queue_router.queue_undo_no_show(created["id"], owner=self.owner)
            self.assertEqual(restored["status"], "in_service")

            payload = await queue_router.owner_queue(owner=self.owner)
            self.assertEqual(len(payload["salon"]["staff"]), 2)
            self.assertTrue(any(row["id"] == created["id"] for row in payload["entries"]))


if __name__ == "__main__":
    unittest.main()
