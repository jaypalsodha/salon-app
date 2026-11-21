import unittest
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from starlette.requests import Request

from app.config import settings
from app.models import GuestCreate, GoogleSession, OwnerCreate
from app.routers import auth
from app.routers.auth import guest_session, get_current_user, google_session, owner_signup
from app.routers.payments import payments_enabled


class FakeCollection:
    def __init__(self, value):
        self.value = value

    async def find_one(self, _query):
        return self.value


class ProductionAuthGateTests(unittest.IsolatedAsyncioTestCase):
    async def test_unverified_guest_sessions_are_disabled(self):
        data = GuestCreate(name="Test Guest", phone="9876543210")
        with patch.object(settings, "ALLOW_UNVERIFIED_GUEST_AUTH", False):
            with self.assertRaises(HTTPException) as raised:
                await guest_session(data)
        self.assertEqual(raised.exception.status_code, 503)

    async def test_demo_google_sign_in_is_disabled(self):
        data = GoogleSession(session_id="test-session-id")
        with patch.object(settings, "ALLOW_EMERGENT_GOOGLE_AUTH", False):
            with self.assertRaises(HTTPException) as raised:
                await google_session(data)
        self.assertEqual(raised.exception.status_code, 503)

    async def test_salon_self_registration_is_disabled(self):
        data = OwnerCreate(name="Test Owner", email="owner@example.com", password="test-password")
        request = Request({"type": "http", "headers": []})
        with patch.object(settings, "ALLOW_SALON_SELF_SIGNUP", False):
            with patch.object(settings, "SALON_INVITES_ENABLED", False):
                with self.assertRaises(HTTPException) as raised:
                    await owner_signup(data, request)
        self.assertEqual(raised.exception.status_code, 403)

    async def test_existing_unverified_phone_sessions_are_revoked(self):
        fake_db = SimpleNamespace(
            user_sessions=FakeCollection({"user_id": "user-1", "expires_at": None}),
            users=FakeCollection({"phone": "9876543210", "google_sub": None}),
        )
        credentials = HTTPAuthorizationCredentials(scheme="Bearer", credentials="token")
        with patch.object(auth, "db", fake_db):
            with patch.object(settings, "ALLOW_UNVERIFIED_GUEST_AUTH", False):
                with self.assertRaises(HTTPException) as raised:
                    await get_current_user(credentials)
        self.assertEqual(raised.exception.status_code, 401)

    async def test_existing_demo_google_sessions_are_revoked(self):
        fake_db = SimpleNamespace(
            user_sessions=FakeCollection({
                "user_id": "user-1",
                "auth_method": "emergent_google",
                "expires_at": None,
            }),
            users=FakeCollection({"google_sub": "demo-subject"}),
        )
        credentials = HTTPAuthorizationCredentials(scheme="Bearer", credentials="token")
        with patch.object(auth, "db", fake_db):
            with patch.object(settings, "ALLOW_EMERGENT_GOOGLE_AUTH", False):
                with self.assertRaises(HTTPException) as raised:
                    await get_current_user(credentials)
        self.assertEqual(raised.exception.status_code, 401)

    def test_payments_are_off_until_explicitly_configured(self):
        with patch.object(settings, "ENABLE_RAZORPAY_PAYMENTS", False):
            self.assertFalse(payments_enabled())


if __name__ == "__main__":
    unittest.main()
