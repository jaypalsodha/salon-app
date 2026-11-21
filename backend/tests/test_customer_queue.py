"""Customer join / track / cancel (Phase 4) smoke tests."""

from __future__ import annotations

import unittest
from contextlib import ExitStack
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import patch

from bson import ObjectId
from fastapi import HTTPException

from app.models import LiveStatusUpdate, QueueJoinCreate
from app.routers import queue as queue_router
from app.routers import salons as salons_router
from tests.test_owner_dashboard_actions import FakeCollection
from tests.test_owner_queue import salon_doc


NOW = datetime(2026, 11, 21, 10, 0, 0)


class CustomerQueueApiTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.salon = salon_doc()
        self.salon["lat"] = 23.185
        self.salon["lng"] = 72.618
        self.salon["area"] = "Sector 21"
        self.user = {
            "_id": ObjectId(),
            "name": "Riya Guest",
            "phone": "9876543210",
            "deleted_at": None,
        }
        self.owner = {"_id": ObjectId(), "salon_id": str(self.salon["_id"]), "is_admin": False}
        self.db = SimpleNamespace(
            salons=FakeCollection([self.salon]),
            queue_entries=FakeCollection([]),
            bookings=FakeCollection([]),
            service_duration_stats=FakeCollection([]),
            users=FakeCollection([self.user]),
            slot_counters=FakeCollection([]),
            notification_log=FakeCollection([]),
            otp_challenges=FakeCollection([]),
            user_sessions=FakeCollection([]),
        )

    def _stack(self):
        stack = ExitStack()
        stack.enter_context(patch.object(queue_router, "db", self.db))
        stack.enter_context(patch.object(salons_router, "db", self.db))
        stack.enter_context(patch("app.queue_service.db", self.db))
        stack.enter_context(patch("app.notifications.db", self.db))
        stack.enter_context(patch("app.queue_service.utcnow", return_value=NOW))
        stack.enter_context(patch("app.routers.queue.utcnow", return_value=NOW))
        stack.enter_context(patch("app.routers.salons.utcnow", return_value=NOW))
        stack.enter_context(patch("app.notifications.utcnow", return_value=NOW))
        stack.enter_context(patch("app.routers.queue.generate_reference", return_value="CJOIN1"))
        return stack

    async def test_join_when_open(self):
        with self._stack():
            created = await queue_router.queue_join(
                QueueJoinCreate(
                    salon_id=str(self.salon["_id"]),
                    service_ids=["haircut"],
                    customer_name="Riya Guest",
                    customer_phone="9876543210",
                ),
                user=self.user,
                idempotency_key="join-1",
            )
            self.assertEqual(created["status"], "waiting")
            self.assertEqual(created["source"], "app")
            self.assertEqual(created["position"], 1)
            self.assertEqual(created["people_ahead"], 0)

            mine = await queue_router.queue_mine(user=self.user)
            self.assertEqual(len(mine["entries"]), 1)
            self.assertEqual(mine["entries"][0]["id"], created["id"])
            self.assertEqual(mine["entries"][0]["position"], 1)

    async def test_busy_rejects_join(self):
        self.salon["live_status"] = "busy"
        with self._stack():
            with self.assertRaises(HTTPException) as ctx:
                await queue_router.queue_join(
                    QueueJoinCreate(
                        salon_id=str(self.salon["_id"]),
                        service_ids=["haircut"],
                        customer_name="Riya Guest",
                        customer_phone="9876543210",
                    ),
                    user=self.user,
                    idempotency_key="join-busy",
                )
            self.assertEqual(ctx.exception.status_code, 400)
            self.assertEqual(len(self.db.queue_entries.documents), 0)

    async def test_idempotent_join(self):
        with self._stack():
            first = await queue_router.queue_join(
                QueueJoinCreate(
                    salon_id=str(self.salon["_id"]),
                    service_ids=["haircut"],
                    customer_name="Riya Guest",
                    customer_phone="9876543210",
                ),
                user=self.user,
                idempotency_key="same-key",
            )
            second = await queue_router.queue_join(
                QueueJoinCreate(
                    salon_id=str(self.salon["_id"]),
                    service_ids=["haircut"],
                    customer_name="Riya Guest",
                    customer_phone="9876543210",
                ),
                user=self.user,
                idempotency_key="same-key",
            )
            self.assertEqual(first["id"], second["id"])
            self.assertEqual(len(self.db.queue_entries.documents), 1)

    async def test_second_join_blocked(self):
        with self._stack():
            await queue_router.queue_join(
                QueueJoinCreate(
                    salon_id=str(self.salon["_id"]),
                    service_ids=["haircut"],
                    customer_name="Riya Guest",
                    customer_phone="9876543210",
                ),
                user=self.user,
                idempotency_key="first",
            )
            with self.assertRaises(HTTPException) as ctx:
                await queue_router.queue_join(
                    QueueJoinCreate(
                        salon_id=str(self.salon["_id"]),
                        service_ids=["beard"],
                        customer_name="Riya Guest",
                        customer_phone="9876543210",
                    ),
                    user=self.user,
                    idempotency_key="second",
                )
            self.assertEqual(ctx.exception.status_code, 400)

    async def test_cancel_waiting(self):
        with self._stack():
            created = await queue_router.queue_join(
                QueueJoinCreate(
                    salon_id=str(self.salon["_id"]),
                    service_ids=["haircut"],
                    customer_name="Riya Guest",
                    customer_phone="9876543210",
                ),
                user=self.user,
                idempotency_key="cancel-me",
            )
            cancelled = await queue_router.queue_cancel(created["id"], user=self.user)
            self.assertEqual(cancelled["status"], "cancelled")
            payload = await queue_router.owner_queue(owner=self.owner)
            self.assertFalse(any(item["id"] == created["id"] for item in payload["entries"]))

    async def test_salon_list_includes_wait_badge(self):
        with self._stack():
            await queue_router.set_live_status(LiveStatusUpdate(live_status="open"), owner=self.owner)
            cards = await salons_router.list_salons(lat=23.185, lng=72.618)
            self.assertTrue(len(cards) >= 1)
            card = next(c for c in cards if c["id"] == str(self.salon["_id"]))
            self.assertIn("wait", card)
            self.assertIn(card["wait"]["badge"], {"green", "amber", "red", "grey"})


if __name__ == "__main__":
    unittest.main()
