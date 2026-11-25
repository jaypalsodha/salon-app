import unittest
from datetime import datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from bson import ObjectId
from fastapi import HTTPException

from app.models import OwnerForgotPassword, OwnerResetPassword
from app.routers import auth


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

    async def update_many(self, query, update):
        matched = 0
        for document in self.documents:
            if self.matches(document, query):
                document.update(update.get("$set", {}))
                matched += 1
        return SimpleNamespace(matched_count=matched)


class FakeRequest:
    def __init__(self, host="127.0.0.1"):
        self.client = SimpleNamespace(host=host)
        self.headers = {}


class OwnerForgotPasswordTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.owner_id = ObjectId()
        self.email = "owner.reset@example.com"
        self.owners = FakeCollection([{
            "_id": self.owner_id,
            "email": self.email,
            "password_hash": auth.hash_password("OldPassword1"),
            "deleted_at": None,
        }])
        self.resets = FakeCollection()
        self.notifications = FakeCollection()
        self.db = SimpleNamespace(
            owners=self.owners,
            owner_password_resets=self.resets,
            notification_log=self.notifications,
        )

    async def test_forgot_password_returns_dev_code_and_does_not_leak_missing_emails(self):
        with (
            patch.object(auth, "db", self.db),
            patch.object(auth.settings, "ENVIRONMENT", "test"),
            patch.object(auth.settings, "OTP_DEV_FIXED_CODE", "123456"),
            patch.object(auth.settings, "EMAIL_PROVIDER", "stub"),
            patch("app.routers.auth.deliver_email", AsyncMock()) as mailed,
            patch("app.routers.auth.email_provider", return_value="stub"),
        ):
            known = await auth.owner_forgot_password(
                OwnerForgotPassword(email=self.email),
                FakeRequest(),
            )
            missing = await auth.owner_forgot_password(
                OwnerForgotPassword(email="nobody@example.com"),
                FakeRequest(),
            )

        self.assertTrue(known["ok"])
        self.assertEqual(known["dev_code"], "123456")
        self.assertEqual(len(self.resets.documents), 1)
        self.assertTrue(missing["ok"])
        self.assertNotIn("dev_code", missing)
        mailed.assert_awaited()

    async def test_reset_password_with_code(self):
        with (
            patch.object(auth, "db", self.db),
            patch.object(auth.settings, "ENVIRONMENT", "test"),
            patch.object(auth.settings, "OTP_DEV_FIXED_CODE", "123456"),
            patch.object(auth.settings, "EMAIL_PROVIDER", "stub"),
            patch("app.routers.auth.deliver_email", AsyncMock()),
            patch("app.routers.auth.email_provider", return_value="stub"),
            patch("app.routers.auth.clear_lockout", AsyncMock()) as cleared,
        ):
            await auth.owner_forgot_password(OwnerForgotPassword(email=self.email), FakeRequest())
            result = await auth.owner_reset_password(OwnerResetPassword(
                email=self.email,
                code="123456",
                new_password="NewPassword9",
            ))

        self.assertEqual(result, {"ok": True})
        owner = self.owners.documents[0]
        self.assertTrue(auth.verify_password("NewPassword9", owner["password_hash"]))
        self.assertIsNotNone(self.resets.documents[0].get("consumed_at"))
        cleared.assert_awaited_once_with(self.email)

    async def test_reset_rejects_bad_code(self):
        with (
            patch.object(auth, "db", self.db),
            patch.object(auth.settings, "ENVIRONMENT", "test"),
            patch.object(auth.settings, "OTP_DEV_FIXED_CODE", "123456"),
            patch.object(auth.settings, "EMAIL_PROVIDER", "stub"),
            patch("app.routers.auth.deliver_email", AsyncMock()),
            patch("app.routers.auth.email_provider", return_value="stub"),
        ):
            await auth.owner_forgot_password(OwnerForgotPassword(email=self.email), FakeRequest())
            with self.assertRaises(HTTPException) as raised:
                await auth.owner_reset_password(OwnerResetPassword(
                    email=self.email,
                    code="000000",
                    new_password="NewPassword9",
                ))

        self.assertEqual(raised.exception.status_code, 400)
        self.assertEqual(self.resets.documents[0]["attempts"], 1)


if __name__ == "__main__":
    unittest.main()
