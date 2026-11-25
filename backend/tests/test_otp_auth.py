"""Phone OTP request/verify (Phase 5) smoke tests."""

from __future__ import annotations

import unittest
from contextlib import ExitStack
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import patch

from bson import ObjectId
from fastapi import HTTPException

from app.models import OtpRequest, OtpVerify
from app.routers import auth as auth_router
from tests.test_owner_dashboard_actions import FakeCollection


NOW = datetime(2026, 11, 21, 10, 0, 0)


class FakeRequest:
    def __init__(self, ip="127.0.0.1"):
        self.client = SimpleNamespace(host=ip)
        self.headers = {}


class OtpAuthTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.db = SimpleNamespace(
            users=FakeCollection([]),
            user_sessions=FakeCollection([]),
            otp_challenges=FakeCollection([]),
            notification_log=FakeCollection([]),
        )

    def _stack(self):
        stack = ExitStack()
        stack.enter_context(patch.object(auth_router, "db", self.db))
        stack.enter_context(patch("app.otp.db", self.db))
        stack.enter_context(patch("app.notifications.db", self.db))
        stack.enter_context(patch("app.otp.utcnow", return_value=NOW))
        stack.enter_context(patch("app.notifications.utcnow", return_value=NOW))
        stack.enter_context(patch("app.otp.settings.ENVIRONMENT", "test"))
        stack.enter_context(patch("app.otp.settings.OTP_AUTH_ENABLED", True))
        stack.enter_context(patch("app.otp.settings.OTP_DEV_FIXED_CODE", "123456"))
        stack.enter_context(patch("app.otp.settings.OTP_MAX_ATTEMPTS", 5))
        stack.enter_context(patch("app.otp.settings.OTP_REQUEST_PER_PHONE_PER_HOUR", 8))
        stack.enter_context(patch("app.otp.settings.SMS_PROVIDER", "stub"))
        stack.enter_context(patch("app.messaging.settings.SMS_PROVIDER", "stub"))
        return stack

    async def test_request_returns_dev_code(self):
        with self._stack():
            result = await auth_router.otp_request(
                OtpRequest(phone="9876543210", name="Riya"),
                request=FakeRequest(),
            )
            self.assertTrue(result["ok"])
            self.assertEqual(result.get("dev_code"), "123456")
            self.assertEqual(result.get("sms_provider"), "stub")
            self.assertEqual(len(self.db.otp_challenges.documents), 1)
            self.assertTrue(any(row.get("event") == "otp_sent" for row in self.db.notification_log.documents))

    async def test_verify_issues_token(self):
        with self._stack():
            await auth_router.otp_request(OtpRequest(phone="9876543210", name="Riya"), request=FakeRequest())
            verified = await auth_router.otp_verify(
                OtpVerify(phone="9876543210", code="123456", name="Riya Guest"),
            )
            self.assertTrue(verified.get("token"))
            self.assertEqual(len(self.db.users.documents), 1)
            self.assertEqual(self.db.user_sessions.documents[0]["auth_method"], "phone_otp")
            self.assertIsNotNone(self.db.users.documents[0].get("phone_verified_at"))

    async def test_bad_code(self):
        with self._stack():
            await auth_router.otp_request(OtpRequest(phone="9876543210"), request=FakeRequest())
            with self.assertRaises(HTTPException) as ctx:
                await auth_router.otp_verify(OtpVerify(phone="9876543210", code="000000", name="Riya"))
            self.assertEqual(ctx.exception.status_code, 400)
            self.assertEqual(self.db.otp_challenges.documents[0]["attempts"], 1)


if __name__ == "__main__":
    unittest.main()
