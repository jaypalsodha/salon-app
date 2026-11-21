import unittest
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch

from bson import ObjectId
from fastapi import HTTPException
from pydantic import ValidationError

from app.models import StaffUpdate, WalkInCreate
from app.routers import owner, salons as salon_router
from app.routers.bookings import reserve_blocks
from app.staffing import available_capacity
from app.timeutil import IST


class StaffLeaveTests(unittest.IsolatedAsyncioTestCase):
    def test_leave_reduces_capacity_only_during_its_date_range(self):
        salon = {
            "chairs": 3,
            "staff": [
                {"id": "a", "name": "A", "leaves": [{"id": "l1", "start_date": "2026-11-18", "end_date": "2026-11-20"}]},
                {"id": "b", "name": "B", "leaves": []},
                {"id": "c", "name": "C", "leaves": []},
            ],
        }

        self.assertEqual(available_capacity(salon, date(2026, 11, 17)), 3)
        self.assertEqual(available_capacity(salon, date(2026, 11, 18)), 2)
        self.assertEqual(available_capacity(salon, date(2026, 11, 20)), 2)
        self.assertEqual(available_capacity(salon, date(2026, 11, 21)), 3)

    def test_leave_capacity_respects_chairs_and_remaining_staff(self):
        salon = {
            "chairs": 3,
            "staff": [
                {"id": str(index), "name": str(index), "leaves": []}
                for index in range(4)
            ],
        }
        salon["staff"][0]["leaves"] = [{"id": "l1", "start_date": "2026-11-18", "end_date": "2026-11-18"}]

        self.assertEqual(available_capacity(salon, date(2026, 11, 18)), 3)

    def test_all_staff_on_leave_means_no_bookable_capacity(self):
        salon = {
            "chairs": 3,
            "staff": [{
                "id": "a",
                "name": "A",
                "leaves": [{"id": "l1", "start_date": "2026-11-18", "end_date": "2026-11-18"}],
            }],
        }

        self.assertEqual(available_capacity(salon, date(2026, 11, 18)), 0)

    def test_leave_periods_must_be_valid_and_non_overlapping(self):
        valid = {
            "id": "staff-1",
            "name": "Riya",
            "leaves": [
                {"id": "leave-1", "start_date": "2026-11-18", "end_date": "2026-11-20"},
                {"id": "leave-2", "start_date": "2026-11-21", "end_date": "2026-11-21"},
            ],
        }
        StaffUpdate(staff=[valid])

        with self.assertRaises(ValidationError):
            StaffUpdate(staff=[{**valid, "leaves": [
                {"id": "leave-1", "start_date": "2026-11-18", "end_date": "2026-11-20"},
                {"id": "leave-2", "start_date": "2026-11-20", "end_date": "2026-11-21"},
            ]}])
        with self.assertRaises(ValidationError):
            StaffUpdate(staff=[{**valid, "leaves": [
                {"id": "leave-1", "start_date": "2026-02-31", "end_date": "2026-03-01"},
            ]}])

    async def test_reservations_fail_when_no_staff_are_available(self):
        with self.assertRaises(HTTPException) as raised:
            await reserve_blocks("salon", [], 0)
        self.assertEqual(raised.exception.status_code, 409)

    async def test_walk_in_cannot_be_assigned_to_a_staff_member_on_leave(self):
        salon_id = str(ObjectId())
        salon = {
            "_id": ObjectId(salon_id),
            "is_active": True,
            "chairs": 3,
            "services": [{"id": "cut", "name": "Cut", "price_inr": 30, "duration_min": 30}],
            "staff": [{
                "id": "a",
                "name": "A",
                "leaves": [{"id": "l1", "start_date": "2026-11-18", "end_date": "2026-11-18"}],
            }],
        }

        class Salons:
            async def find_one(self, _query):
                return salon

        data = WalkInCreate(
            service_id="cut",
            start_at=datetime(2026, 11, 18, 4, 30, tzinfo=timezone.utc),
            customer_name="Guest",
            customer_phone="9876543210",
            staff_id="a",
        )
        with patch.object(owner, "db", SimpleNamespace(salons=Salons())):
            with self.assertRaises(HTTPException) as raised:
                await owner.create_walk_in(data, {"salon_id": salon_id})
        self.assertEqual(raised.exception.status_code, 400)
        self.assertIn("on leave", str(raised.exception.detail))

    async def test_public_slots_use_reduced_leave_capacity(self):
        salon_id = str(ObjectId())
        leave_date = (datetime.now(IST).date() + timedelta(days=1)).isoformat()
        salon = {
            "_id": ObjectId(salon_id),
            "open_time": "10:00",
            "close_time": "11:00",
            "chairs": 3,
            "staff": [
                {"id": "a", "name": "A", "leaves": [{"id": "l1", "start_date": leave_date, "end_date": leave_date}]},
                {"id": "b", "name": "B", "leaves": []},
                {"id": "c", "name": "C", "leaves": []},
            ],
        }

        class Salons:
            async def find_one(self, _query):
                return salon

        class Counters:
            async def find_one(self, _query):
                return {"booked": 0}

        with patch.object(salon_router, "db", SimpleNamespace(salons=Salons(), slot_counters=Counters())):
            slots = await salon_router.get_slots(salon_id, leave_date)
        self.assertEqual([slot["free"] for slot in slots], [2, 2])

    async def test_staff_update_persists_leave_dates_as_strings(self):
        salon_id = str(ObjectId())
        stored = {}

        class Salons:
            async def update_one(self, _query, update):
                stored.update(update["$set"])
                return SimpleNamespace(matched_count=1)

        data = StaffUpdate(staff=[{
            "id": "a",
            "name": "Alex",
            "leaves": [{"id": "l1", "start_date": "2026-11-18", "end_date": "2026-11-19"}],
        }])
        with patch.object(owner, "db", SimpleNamespace(salons=Salons())):
            await owner.update_staff(data, {"salon_id": salon_id})
        self.assertEqual(stored["staff"][0]["leaves"][0]["start_date"], "2026-11-18")


if __name__ == "__main__":
    unittest.main()
