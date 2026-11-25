import unittest
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from bson import ObjectId
from fastapi import HTTPException

from app.models import RescheduleCreate, StaffAssign, WalkInCreate
from app.routers import owner
from app.timeutil import utcnow


class FakeCursor:
    def __init__(self, documents):
        self.documents = documents

    def sort(self, key, direction=1):
        self.documents.sort(
            key=lambda item: (item.get(key) is None, item.get(key)),
            reverse=direction == -1,
        )
        return self

    async def to_list(self, limit=None):
        return self.documents[:limit] if limit else self.documents


class FakeCollection:
    def __init__(self, documents=None):
        self.documents = list(documents or [])

    @staticmethod
    def matches(document, query):
        for key, expected in query.items():
            actual = document.get(key)
            if isinstance(expected, dict):
                for operator, value in expected.items():
                    if operator == "$gte" and not (actual is not None and actual >= value):
                        return False
                    if operator == "$gt" and not (actual is not None and actual > value):
                        return False
                    if operator == "$lt" and not (actual is not None and actual < value):
                        return False
                    if operator == "$in" and actual not in value:
                        return False
            elif actual != expected:
                return False
        return True

    async def find_one(self, query):
        return next((item for item in self.documents if self.matches(item, query)), None)

    def find(self, query):
        return FakeCursor([item for item in self.documents if self.matches(item, query)])

    async def count_documents(self, query):
        return sum(1 for item in self.documents if self.matches(item, query))

    async def insert_one(self, document):
        stored = dict(document)
        stored.setdefault("_id", ObjectId())
        self.documents.append(stored)
        return SimpleNamespace(inserted_id=stored["_id"])

    async def update_one(self, query, update):
        document = next((item for item in self.documents if self.matches(item, query)), None)
        if not document:
            return SimpleNamespace(matched_count=0)
        document.update(update.get("$set", {}))
        for key, amount in update.get("$inc", {}).items():
            document[key] = document.get(key, 0) + amount
        return SimpleNamespace(matched_count=1)

    async def delete_one(self, query):
        for index, document in enumerate(self.documents):
            if self.matches(document, query):
                self.documents.pop(index)
                return SimpleNamespace(matched_count=1)
        return SimpleNamespace(matched_count=0)


def booking(salon_id, *, status="confirmed", payment_status="due", start_at=None, **extra):
    return {
        "_id": ObjectId(),
        "salon_id": salon_id,
        "status": status,
        "payment_status": payment_status,
        "start_at": start_at or utcnow() - timedelta(hours=1),
        "slot_starts": [start_at or utcnow() - timedelta(hours=1)],
        "source": "walk_in",
        **extra,
    }


class OwnerDashboardActionTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.salon_id = str(ObjectId())
        self.owner = {"salon_id": self.salon_id}

    def database(self, bookings=(), salons=(), users=(), queue_entries=()):
        return SimpleNamespace(
            bookings=FakeCollection(bookings),
            salons=FakeCollection(salons),
            users=FakeCollection(users),
            queue_entries=FakeCollection(queue_entries),
        )

    async def test_finish_and_no_show_update_only_started_confirmed_visits(self):
        finished = booking(self.salon_id)
        absent = booking(self.salon_id)
        future = booking(self.salon_id, start_at=utcnow() + timedelta(hours=1))
        db = self.database([finished, absent, future])
        released = AsyncMock()

        with patch.object(owner, "db", db), patch.object(owner, "release_blocks", released):
            await owner.mark_done(str(finished["_id"]), self.owner)
            await owner.mark_noshow(str(absent["_id"]), self.owner)
            with self.assertRaises(HTTPException) as raised:
                await owner.mark_done(str(future["_id"]), self.owner)

        self.assertEqual(finished["status"], "done")
        self.assertEqual(absent["status"], "no_show")
        self.assertEqual(future["status"], "confirmed")
        self.assertEqual(raised.exception.status_code, 400)
        self.assertEqual(released.await_count, 2)
        released.assert_any_await(self.salon_id, finished["slot_starts"])
        released.assert_any_await(self.salon_id, absent["slot_starts"])

    async def test_collect_and_uncollect_preserve_online_payment_state(self):
        walk_in = booking(self.salon_id)
        online = booking(self.salon_id, payment_status="paid", source="booking")
        db = self.database([walk_in, online])

        with patch.object(owner, "db", db):
            await owner.collect_payment(str(walk_in["_id"]), self.owner)
            await owner.uncollect_payment(str(walk_in["_id"]), self.owner)
            with self.assertRaises(HTTPException) as raised:
                await owner.uncollect_payment(str(online["_id"]), self.owner)

        self.assertEqual(walk_in["payment_status"], "due")
        self.assertEqual(online["payment_status"], "paid")
        self.assertEqual(raised.exception.status_code, 400)

    async def test_cancellation_releases_the_booking_and_updates_pending_payment(self):
        pending = booking(
            self.salon_id,
            status="pending_payment",
            payment_status="pending",
            start_at=utcnow() + timedelta(days=1),
        )
        db = self.database([pending])
        released = AsyncMock()

        with patch.object(owner, "db", db), patch.object(owner, "release_blocks", released):
            await owner.cancel_owner_booking(str(pending["_id"]), self.owner)

        self.assertEqual(pending["status"], "cancelled")
        self.assertEqual(pending["payment_status"], "cancelled")
        released.assert_awaited_once_with(self.salon_id, pending["slot_starts"])

    async def test_staff_assignment_and_unassignment_update_booking(self):
        visit = booking(self.salon_id, start_at=utcnow() + timedelta(hours=2))
        salon = {
            "_id": ObjectId(self.salon_id),
            "staff": [{"id": "stylist-1", "name": "Alex", "leaves": []}],
        }
        db = self.database([visit], [salon])

        with patch.object(owner, "db", db):
            assigned = await owner.assign_staff(str(visit["_id"]), StaffAssign(staff_id="stylist-1"), self.owner)
            unassigned = await owner.assign_staff(str(visit["_id"]), StaffAssign(staff_id=None), self.owner)

        self.assertEqual(assigned, {"ok": True, "staff_id": "stylist-1", "staff_name": "Alex"})
        self.assertEqual(unassigned, {"ok": True, "staff_id": None, "staff_name": None})
        self.assertIsNone(visit["staff_id"])
        self.assertIsNone(visit["staff_name"])

    async def test_reschedule_reserves_new_blocks_and_releases_old_blocks(self):
        old_start = utcnow() + timedelta(hours=2)
        new_start = old_start + timedelta(minutes=30)
        visit = booking(self.salon_id, start_at=old_start)
        salon = {"_id": ObjectId(self.salon_id), "is_active": True, "chairs": 2, "staff": []}
        db = self.database([visit], [salon])
        reserve = AsyncMock()
        release = AsyncMock()

        with (
            patch.object(owner, "db", db),
            patch.object(owner, "assert_bookable"),
            patch.object(owner, "reserve_blocks", reserve),
            patch.object(owner, "release_blocks", release),
        ):
            result = await owner.reschedule_owner_booking(
                str(visit["_id"]),
                RescheduleCreate(start_at=new_start),
                self.owner,
            )

        self.assertEqual(visit["start_at"], new_start)
        self.assertEqual(result["start_at"], new_start.strftime("%Y-%m-%dT%H:%M:%SZ"))
        reserve.assert_awaited_once_with(self.salon_id, [new_start], 2)
        release.assert_awaited_once_with(self.salon_id, [old_start])

    async def test_cancel_waiting_booked_guest_drops_queue_entry(self):
        start = utcnow() + timedelta(hours=1)
        visit = booking(self.salon_id, start_at=start, source="booking", payment_status="not_required")
        salon = {"_id": ObjectId(self.salon_id), "is_active": True, "chairs": 1, "staff": []}
        entry = {
            "_id": ObjectId(),
            "booking_id": str(visit["_id"]),
            "status": "waiting",
            "source": "appointment",
            "salon_id": self.salon_id,
        }
        db = self.database([visit], [salon], queue_entries=[entry])
        released = AsyncMock()
        refresh = AsyncMock()

        with (
            patch.object(owner, "db", db),
            patch.object(owner, "release_blocks", released),
            patch("app.queue_service.refresh_wait_cache", refresh),
        ):
            await owner.cancel_owner_booking(str(visit["_id"]), self.owner)

        self.assertEqual(visit["status"], "cancelled")
        self.assertEqual(entry["status"], "cancelled")
        self.assertIsNotNone(entry.get("finished_at"))
        released.assert_awaited_once_with(self.salon_id, visit["slot_starts"])
        refresh.assert_awaited_once()

    async def test_cancel_overdue_waiting_booked_guest_is_allowed(self):
        start = utcnow() - timedelta(minutes=20)
        visit = booking(self.salon_id, start_at=start, source="booking", payment_status="not_required")
        salon = {"_id": ObjectId(self.salon_id), "is_active": True, "chairs": 1, "staff": []}
        entry = {
            "_id": ObjectId(),
            "booking_id": str(visit["_id"]),
            "status": "waiting",
            "source": "appointment",
            "salon_id": self.salon_id,
        }
        db = self.database([visit], [salon], queue_entries=[entry])
        released = AsyncMock()
        refresh = AsyncMock()

        with (
            patch.object(owner, "db", db),
            patch.object(owner, "release_blocks", released),
            patch("app.queue_service.refresh_wait_cache", refresh),
        ):
            await owner.cancel_owner_booking(str(visit["_id"]), self.owner)

        self.assertEqual(visit["status"], "cancelled")
        self.assertEqual(entry["status"], "cancelled")

    async def test_cancel_in_chair_booked_guest_is_blocked(self):
        start = utcnow() - timedelta(minutes=10)
        visit = booking(self.salon_id, start_at=start, source="booking", payment_status="not_required")
        entry = {
            "_id": ObjectId(),
            "booking_id": str(visit["_id"]),
            "status": "in_service",
            "source": "appointment",
            "salon_id": self.salon_id,
        }
        db = self.database([visit], queue_entries=[entry])

        with patch.object(owner, "db", db):
            with self.assertRaises(HTTPException) as raised:
                await owner.cancel_owner_booking(str(visit["_id"]), self.owner)

        self.assertEqual(raised.exception.status_code, 400)
        self.assertEqual(visit["status"], "confirmed")
        self.assertEqual(entry["status"], "in_service")

    async def test_reschedule_waiting_updates_reserved_start(self):
        old_start = utcnow() + timedelta(hours=2)
        new_start = old_start + timedelta(minutes=30)
        visit = booking(self.salon_id, start_at=old_start, source="booking", payment_status="not_required")
        salon = {"_id": ObjectId(self.salon_id), "is_active": True, "chairs": 2, "staff": []}
        entry = {
            "_id": ObjectId(),
            "booking_id": str(visit["_id"]),
            "status": "waiting",
            "source": "appointment",
            "salon_id": self.salon_id,
            "reserved_start_at": old_start,
            "estimated_start_at": old_start,
        }
        db = self.database([visit], [salon], queue_entries=[entry])
        reserve = AsyncMock()
        release = AsyncMock()
        refresh = AsyncMock()

        with (
            patch.object(owner, "db", db),
            patch.object(owner, "assert_bookable"),
            patch.object(owner, "reserve_blocks", reserve),
            patch.object(owner, "release_blocks", release),
            patch("app.queue_service.refresh_wait_cache", refresh),
        ):
            await owner.reschedule_owner_booking(
                str(visit["_id"]),
                RescheduleCreate(start_at=new_start),
                self.owner,
            )

        self.assertEqual(visit["start_at"], new_start)
        self.assertEqual(entry["status"], "waiting")
        self.assertEqual(entry["reserved_start_at"], new_start)
        self.assertEqual(entry["estimated_start_at"], new_start)
        self.assertIsNone(entry.get("turn_ready_at"))
        refresh.assert_awaited_once()

    async def test_reschedule_off_today_drops_waiting_queue_entry(self):
        old_start = utcnow() + timedelta(hours=1)
        new_start = old_start + timedelta(days=1)
        visit = booking(self.salon_id, start_at=old_start, source="booking", payment_status="not_required")
        salon = {"_id": ObjectId(self.salon_id), "is_active": True, "chairs": 2, "staff": []}
        entry = {
            "_id": ObjectId(),
            "booking_id": str(visit["_id"]),
            "status": "waiting",
            "source": "appointment",
            "salon_id": self.salon_id,
            "reserved_start_at": old_start,
        }
        db = self.database([visit], [salon], queue_entries=[entry])
        reserve = AsyncMock()
        release = AsyncMock()
        refresh = AsyncMock()

        with (
            patch.object(owner, "db", db),
            patch.object(owner, "assert_bookable"),
            patch.object(owner, "reserve_blocks", reserve),
            patch.object(owner, "release_blocks", release),
            patch("app.queue_service.refresh_wait_cache", refresh),
        ):
            await owner.reschedule_owner_booking(
                str(visit["_id"]),
                RescheduleCreate(start_at=new_start),
                self.owner,
            )

        self.assertEqual(visit["start_at"], new_start)
        self.assertEqual(entry["status"], "cancelled")
        refresh.assert_awaited_once()

    async def test_walk_in_creates_a_snapshot_with_optional_stylist(self):
        start = utcnow() + timedelta(hours=1)
        salon = {
            "_id": ObjectId(self.salon_id),
            "is_active": True,
            "chairs": 2,
            "services": [{"id": "cut", "name": "Haircut", "price_inr": 30, "duration_min": 30}],
            "staff": [{"id": "stylist-1", "name": "Alex", "leaves": []}],
        }
        db = self.database(salons=[salon])
        reserve = AsyncMock()

        with (
            patch.object(owner, "db", db),
            patch.object(owner, "assert_walk_in_bookable"),
            patch.object(owner, "reserve_blocks", reserve),
        ):
            result = await owner.create_walk_in(
                WalkInCreate(
                    service_id="cut",
                    start_at=start,
                    customer_name="Guest",
                    customer_phone="9876543210",
                    staff_id="stylist-1",
                ),
                self.owner,
            )

        stored = db.bookings.documents[0]
        self.assertEqual(result["id"], str(stored["_id"]))
        self.assertEqual(stored["source"], "walk_in")
        self.assertEqual(stored["status"], "confirmed")
        self.assertEqual(stored["service_name_snapshot"], "Haircut")
        self.assertEqual(stored["staff_name"], "Alex")
        reserve.assert_awaited_once()


if __name__ == "__main__":
    unittest.main()
