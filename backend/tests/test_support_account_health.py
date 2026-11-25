import asyncio
import os
import unittest
from datetime import timedelta
from unittest import mock

os.environ.setdefault("USE_MEMORY_DB", "1")
os.environ.setdefault("ENVIRONMENT", "test")
os.environ.setdefault("SHOW_DEMO_SALONS", "false")
os.environ.setdefault("ALLOW_UNVERIFIED_GUEST_AUTH", "true")

from bson import ObjectId
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import ValidationError

from app.config import Settings
from app.models import SupportRequestCreate
from app.routers import auth, support
from app.routers.admin import resolve_support_request
from app.timeutil import utcnow


class FakeRequest:
    def __init__(self, host="127.0.0.1"):
        self.client = type("C", (), {"host": host})()
        self.headers = {}


class FakeCollection:
    def __init__(self, docs=None):
        self.documents = list(docs or [])

    async def insert_one(self, doc):
        stored = dict(doc)
        stored.setdefault("_id", ObjectId())
        self.documents.append(stored)
        return type("R", (), {"inserted_id": stored["_id"]})()

    async def find_one(self, query):
        for doc in self.documents:
            if all(doc.get(key) == value for key, value in query.items()):
                return dict(doc)
        return None

    async def count_documents(self, query):
        count = 0
        for doc in self.documents:
            ok = True
            for key, value in query.items():
                actual = doc.get(key)
                if isinstance(value, dict) and "$gte" in value:
                    if actual is None or actual < value["$gte"]:
                        ok = False
                        break
                elif actual != value:
                    ok = False
                    break
            if ok:
                count += 1
        return count

    def find(self, query):
        matched = []
        for doc in self.documents:
            ok = True
            for key, expected in query.items():
                actual = doc.get(key)
                if isinstance(expected, dict) and "$in" in expected:
                    if actual not in expected["$in"]:
                        ok = False
                        break
                elif isinstance(expected, dict) and "$gt" in expected:
                    if actual is None or not (actual > expected["$gt"]):
                        ok = False
                        break
                elif actual != expected:
                    ok = False
                    break
            if ok:
                matched.append(dict(doc))

        class Cursor:
            def __init__(self, items):
                self.items = items

            def sort(self, *_args, **_kwargs):
                return self

            async def to_list(self, n=None):
                return self.items[:n] if n else self.items

        return Cursor(matched)

    async def update_one(self, query, update):
        for doc in self.documents:
            if all(doc.get(key) == value for key, value in query.items()):
                doc.update(update.get("$set", {}))
                return type("R", (), {"matched_count": 1})()
        return type("R", (), {"matched_count": 0})()

    async def update_many(self, query, update):
        matched = 0
        for doc in self.documents:
            if all(doc.get(key) == value for key, value in query.items()):
                doc.update(update.get("$set", {}))
                matched += 1
        return type("R", (), {"matched_count": matched})()


class FakeDB:
    def __init__(self):
        self.support_requests = FakeCollection()
        self.users = FakeCollection()
        self.user_sessions = FakeCollection()
        self.bookings = FakeCollection()
        self.queue_entries = FakeCollection()
        self.salons = FakeCollection()
        self.admin_audit = FakeCollection()


class SupportAccountHealthTests(unittest.TestCase):
    def test_support_request_requires_message(self):
        with self.assertRaises(ValidationError):
            SupportRequestCreate(
                category="booking",
                name="Aarav",
                email="aarav@example.com",
                message="short",
            )

    def test_create_support_request_stores_open_case(self):
        fake_db = FakeDB()

        async def run():
            with mock.patch.object(support, "db", fake_db):
                result = await support.create_support_request(
                    SupportRequestCreate(
                        category="privacy_deletion",
                        name="Aarav Sharma",
                        email="aarav@example.com",
                        booking_reference="sl-abc123",
                        message="Please delete my Spalon customer account and booking history request.",
                    ),
                    FakeRequest(),
                )
            return result

        result = asyncio.run(run())
        self.assertEqual(result["status"], "open")
        self.assertEqual(len(fake_db.support_requests.documents), 1)
        stored = fake_db.support_requests.documents[0]
        self.assertEqual(stored["email"], "aarav@example.com")
        self.assertEqual(stored["booking_reference"], "SL-ABC123")
        self.assertEqual(stored["status"], "open")

    def test_delete_customer_account_cancels_upcoming_and_redacts_profile(self):
        fake_db = FakeDB()
        user_id = ObjectId()
        now = utcnow()
        salon_id = ObjectId()
        fake_db.users.documents.append({
            "_id": user_id,
            "name": "Aarav",
            "phone": "9876543210",
            "email": "aarav@example.com",
            "google_sub": "sub-1",
            "picture": "https://example.com/a.png",
            "deleted_at": None,
        })
        fake_db.user_sessions.documents.append({
            "session_token": "tok",
            "user_id": user_id,
            "expires_at": now + timedelta(days=7),
        })
        booking_id = ObjectId()
        queue_booking_id = ObjectId()
        fake_db.bookings.documents.append({
            "_id": booking_id,
            "user_id": user_id,
            "salon_id": str(salon_id),
            "status": "confirmed",
            "payment_status": "not_required",
            "start_at": now + timedelta(days=2),
            "slot_starts": [now + timedelta(days=2)],
        })
        fake_db.bookings.documents.append({
            "_id": queue_booking_id,
            "user_id": user_id,
            "salon_id": str(salon_id),
            "status": "confirmed",
            "payment_status": "due",
            "start_at": now - timedelta(minutes=5),
            "slot_starts": [now - timedelta(minutes=5)],
        })
        fake_db.queue_entries.documents.append({
            "_id": ObjectId(),
            "user_id": str(user_id),
            "salon_id": str(salon_id),
            "booking_id": str(queue_booking_id),
            "status": "waiting",
            "customer_name": "Aarav",
        })
        fake_db.salons.documents.append({
            "_id": salon_id,
            "name": "Test Salon",
            "chairs": 2,
        })

        async def run():
            with mock.patch.object(auth, "db", fake_db), mock.patch(
                "app.routers.bookings.release_blocks",
                new=mock.AsyncMock(return_value=None),
            ), mock.patch(
                "app.routers.bookings.held_starts",
                return_value=[],
            ), mock.patch(
                "app.queue_service.refresh_wait_cache",
                new=mock.AsyncMock(return_value={"wait_min": 0}),
            ):
                return await auth.delete_customer_account({"_id": user_id})

        result = asyncio.run(run())
        self.assertTrue(result["ok"])
        self.assertEqual(result["cancelled_upcoming"], 1)
        self.assertEqual(result["cancelled_queue"], 1)
        user = fake_db.users.documents[0]
        self.assertIsNotNone(user["deleted_at"])
        self.assertEqual(user["name"], "Deleted user")
        self.assertIsNone(user["phone"])
        self.assertEqual(fake_db.bookings.documents[0]["status"], "cancelled")
        self.assertEqual(fake_db.bookings.documents[1]["status"], "cancelled")
        self.assertEqual(fake_db.queue_entries.documents[0]["status"], "cancelled")
        self.assertLess(fake_db.user_sessions.documents[0]["expires_at"], now)

    def test_resolve_support_request(self):
        fake_db = FakeDB()
        request_id = ObjectId()
        fake_db.support_requests.documents.append({
            "_id": request_id,
            "status": "open",
        })

        async def run():
            with mock.patch("app.routers.admin.db", fake_db):
                return await resolve_support_request(str(request_id), admin={"_id": ObjectId()})

        result = asyncio.run(run())
        self.assertTrue(result["ok"])
        self.assertEqual(fake_db.support_requests.documents[0]["status"], "resolved")

    def test_settings_expose_support_email_default(self):
        settings = Settings(
            ENVIRONMENT="development",
            USE_MEMORY_DB=True,
            SHOW_DEMO_SALONS=False,
        )
        self.assertEqual(str(settings.SUPPORT_EMAIL), "support@spalon.app")


if __name__ == "__main__":
    unittest.main()
