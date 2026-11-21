import unittest
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import patch

from bson import ObjectId
from fastapi import HTTPException

from app.routers import owner
from app.timeutil import IST, as_utc_naive
from tests.test_owner_dashboard_actions import FakeCollection


def booking(salon_id, start_at, **extra):
    return {
        "_id": ObjectId(),
        "salon_id": salon_id,
        "status": "done",
        "payment_status": "collected",
        "start_at": start_at,
        "slot_starts": [start_at],
        "service_name_snapshot": "Haircut",
        "price_snapshot": 100,
        "customer_name": "Guest",
        "customer_phone": "9876543210",
        "source": "walk_in",
        **extra,
    }


class OwnerBookingsQueryTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.salon_id = str(ObjectId())
        self.owner = {"salon_id": self.salon_id}

    async def test_month_filter_uses_ist_calendar_bounds(self):
        in_month = booking(
            self.salon_id,
            as_utc_naive(datetime(2026, 11, 1, 0, 0, tzinfo=IST)),
        )
        next_month = booking(
            self.salon_id,
            as_utc_naive(datetime(2026, 12, 1, 0, 0, tzinfo=IST)),
        )
        prev_month = booking(
            self.salon_id,
            as_utc_naive(datetime(2026, 10, 31, 23, 30, tzinfo=IST)),
        )
        db = SimpleNamespace(bookings=FakeCollection([prev_month, in_month, next_month]))

        with (
            patch.object(owner, "db", db),
            patch.object(owner, "public_booking", side_effect=lambda item: {"id": str(item["_id"]), "start_at": item["start_at"]}),
        ):
            rows = await owner.owner_bookings(month="2026-11", owner=self.owner)

        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["id"], str(in_month["_id"]))

    async def test_rejects_date_and_month_together(self):
        with self.assertRaises(HTTPException) as raised:
            await owner.owner_bookings(date="2026-11-21", month="2026-11", owner=self.owner)
        self.assertEqual(raised.exception.status_code, 400)

    async def test_rejects_invalid_month(self):
        with self.assertRaises(HTTPException) as raised:
            await owner.owner_bookings(month="2026-13", owner=self.owner)
        self.assertEqual(raised.exception.status_code, 400)

    async def test_day_filter_unchanged(self):
        day = booking(
            self.salon_id,
            as_utc_naive(datetime(2026, 11, 21, 12, 0, tzinfo=IST)),
        )
        other = booking(
            self.salon_id,
            as_utc_naive(datetime(2026, 11, 22, 12, 0, tzinfo=IST)),
        )
        db = SimpleNamespace(bookings=FakeCollection([day, other]))

        with (
            patch.object(owner, "db", db),
            patch.object(owner, "public_booking", side_effect=lambda item: {"id": str(item["_id"])}),
        ):
            rows = await owner.owner_bookings(date="2026-11-21", owner=self.owner)

        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["id"], str(day["_id"]))


if __name__ == "__main__":
    unittest.main()
