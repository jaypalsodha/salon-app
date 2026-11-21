import hashlib
import unittest
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import patch

from bson import ObjectId
from fastapi import HTTPException
from pydantic import ValidationError
from starlette.requests import Request

from app.config import settings
from app import main
from app.routers import admin, auth, owner
from app.routers.admin import RefundCompletion, SalonInviteCreate, SalonReviewRequest
from app.timeutil import utcnow
from app.models import OwnerCreate


class FakeCollection:
    def __init__(self, documents=None):
        self.documents = list(documents or [])

    async def find_one(self, query):
        for document in self.documents:
            if self._matches(document, query):
                return dict(document)
        return None

    async def insert_one(self, document):
        stored = dict(document)
        stored.setdefault("_id", ObjectId())
        self.documents.append(stored)
        return SimpleNamespace(inserted_id=stored["_id"])

    def find(self, query):
        items = [dict(document) for document in self.documents if self._matches(document, query)]

        class Cursor:
            def sort(self, key, direction=1):
                self.items.sort(
                    key=lambda item: (item.get(key) is None, item.get(key)),
                    reverse=direction == -1,
                )
                return self

            def skip(self, count):
                self.items = self.items[count:]
                return self

            def limit(self, count):
                self.items = self.items[:count]
                return self

            async def to_list(self, limit=None):
                return self.items[:limit] if limit else self.items

            def __init__(self, documents):
                self.items = documents

        return Cursor(items)

    async def update_one(self, query, update):
        for document in self.documents:
            if self._matches(document, query):
                document.update(update.get("$set", {}))
                return SimpleNamespace(matched_count=1)
        return SimpleNamespace(matched_count=0)

    async def count_documents(self, query):
        return sum(self._matches(document, query) for document in self.documents)

    @classmethod
    def _matches(cls, document, query):
        for key, expected in query.items():
            if key == "$or":
                if not any(cls._matches(document, sub) for sub in expected):
                    return False
                continue
            if key == "$and":
                if not all(cls._matches(document, sub) for sub in expected):
                    return False
                continue
            actual = document.get(key)
            if isinstance(expected, dict):
                if key not in document and expected == {"$ne": None}:
                    return False
                for operator, value in expected.items():
                    if operator == "$gt" and not (actual is not None and actual > value):
                        return False
                    if operator == "$gte" and not (actual is not None and actual >= value):
                        return False
                    if operator == "$lt" and not (actual is not None and actual < value):
                        return False
                    if operator == "$ne" and actual == value:
                        return False
                    if operator == "$regex":
                        import re
                        flags = re.IGNORECASE if "i" in str(expected.get("$options", "")) else 0
                        text = "" if actual is None else str(actual)
                        if re.search(value, text, flags) is None:
                            return False
            elif actual != expected:
                return False
        return True


def fake_auth_db(invite):
    return SimpleNamespace(
        signup_attempts=FakeCollection(),
        owners=FakeCollection(),
        salon_invites=FakeCollection([invite] if invite else []),
    )


class SalonInviteTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.code = "one-time-salon-invite-code"
        self.invite_id = ObjectId()
        self.invite = {
            "_id": self.invite_id,
            "code_hash": hashlib.sha256(self.code.encode("utf-8")).hexdigest(),
            "email": "owner@example.com",
            "expires_at": utcnow() + timedelta(days=1),
            "used_at": None,
        }
        self.request = Request({"type": "http", "headers": [], "client": ("127.0.0.1", 1234)})
        self.data = OwnerCreate(
            name="Salon Owner",
            email="owner@example.com",
            password="password123",
            invite_code=self.code,
        )

    async def test_invalid_expired_used_and_email_mismatched_invites_are_rejected(self):
        cases = [
            ("invalid", None, self.data),
            ("expired", {**self.invite, "expires_at": utcnow() - timedelta(seconds=1)}, self.data),
            ("used", {**self.invite, "used_at": utcnow()}, self.data),
            ("email mismatch", self.invite, self.data.model_copy(update={"email": "other@example.com"})),
        ]
        for label, invite, data in cases:
            with self.subTest(label=label):
                used_at_before = invite.get("used_at") if invite else None
                fake_db = fake_auth_db(invite)
                with patch.object(auth, "db", fake_db):
                    with patch.object(settings, "ALLOW_SALON_SELF_SIGNUP", False):
                        with patch.object(settings, "SALON_INVITES_ENABLED", True):
                            with self.assertRaises(HTTPException) as raised:
                                await auth.owner_signup(data, self.request)
                self.assertEqual(raised.exception.status_code, 400)
                if invite:
                    self.assertEqual(invite.get("used_at"), used_at_before)

    async def test_valid_invite_is_consumed_and_bound_to_new_owner(self):
        fake_db = fake_auth_db(self.invite)
        with patch.object(auth, "db", fake_db):
            with patch.object(settings, "ALLOW_SALON_SELF_SIGNUP", False):
                with patch.object(settings, "SALON_INVITES_ENABLED", True):
                    with patch.object(auth, "hash_password", return_value="hashed-password"):
                        with patch.object(auth, "create_access_token", return_value="owner-token"):
                            result = await auth.owner_signup(self.data, self.request)

        self.assertEqual(result["token"], "owner-token")
        owner = fake_db.owners.documents[0]
        consumed_invite = fake_db.salon_invites.documents[0]
        self.assertTrue(owner["salon_invited"])
        self.assertEqual(consumed_invite["used_by_email"], "owner@example.com")
        self.assertEqual(consumed_invite["owner_id"], str(owner["_id"]))


class AdminActionTests(unittest.IsolatedAsyncioTestCase):
    async def test_non_admin_is_denied(self):
        with self.assertRaises(HTTPException) as raised:
            await admin.require_admin({"is_admin": False})
        self.assertEqual(raised.exception.status_code, 403)

    async def test_admin_can_approve_or_reject_pending_salons(self):
        for action, expected_status, expected_active, review_data in (
            (admin.approve_salon, "approved", True, None),
            (admin.reject_salon, "rejected", False, SalonReviewRequest(reason="Update opening hours")),
        ):
            with self.subTest(status=expected_status):
                salon_id = ObjectId()
                collection = FakeCollection([{
                    "_id": salon_id,
                    "review_status": "pending",
                    "is_active": False,
                }])
                audit = FakeCollection()
                with patch.object(admin, "db", SimpleNamespace(salons=collection, admin_audit=audit)):
                    if review_data:
                        await action(str(salon_id), review_data, {"_id": ObjectId(), "email": "admin@example.com"})
                    else:
                        await action(str(salon_id), {"_id": ObjectId(), "email": "admin@example.com"})
                self.assertEqual(collection.documents[0]["review_status"], expected_status)
                self.assertEqual(collection.documents[0]["is_active"], expected_active)
                if expected_status == "rejected":
                    self.assertEqual(collection.documents[0]["review_note"], "Update opening hours")
                self.assertEqual(len(audit.documents), 1)

    async def test_salon_change_request_requires_a_specific_reason(self):
        with self.assertRaises(ValidationError):
            SalonReviewRequest(reason="  ")

    async def test_invite_creation_stores_only_an_email_bound_code_hash(self):
        collection = FakeCollection()
        audit = FakeCollection()
        with patch.object(admin, "db", SimpleNamespace(salon_invites=collection, admin_audit=audit)):
            with patch.object(admin.secrets, "token_urlsafe", return_value="secret-invite-code"):
                result = await admin.create_salon_invite(
                    SalonInviteCreate(email="OWNER@example.com"),
                    {"_id": ObjectId(), "email": "admin@example.com"},
                )

        self.assertEqual(result["code"], "secret-invite-code")
        self.assertEqual(result["email"], "owner@example.com")
        stored = collection.documents[0]
        self.assertNotIn("code", stored)
        self.assertEqual(
            stored["code_hash"],
            hashlib.sha256(b"secret-invite-code").hexdigest(),
        )
        self.assertEqual(audit.documents[0]["action"], "invite.create")

    async def test_invite_list_and_revoke(self):
        now = utcnow()
        open_id = ObjectId()
        used_id = ObjectId()
        invites = FakeCollection([
            {
                "_id": open_id,
                "email": "open@example.com",
                "created_at": now,
                "expires_at": now + timedelta(days=7),
                "used_at": None,
                "revoked_at": None,
            },
            {
                "_id": used_id,
                "email": "used@example.com",
                "created_at": now,
                "expires_at": now + timedelta(days=7),
                "used_at": now,
                "revoked_at": None,
            },
        ])
        audit = FakeCollection()
        with patch.object(admin, "db", SimpleNamespace(salon_invites=invites, admin_audit=audit)):
            listed = await admin.list_salon_invites(status="open", offset=0, limit=20, _admin={"_id": ObjectId()})
            revoked = await admin.revoke_salon_invite(str(open_id), {"_id": ObjectId(), "email": "admin@example.com"})
            with self.assertRaises(HTTPException):
                await admin.revoke_salon_invite(str(used_id), {"_id": ObjectId(), "email": "admin@example.com"})

        self.assertEqual(listed["total"], 1)
        self.assertEqual(listed["items"][0]["email"], "open@example.com")
        self.assertTrue(revoked["ok"])
        self.assertIsNotNone(invites.documents[0]["revoked_at"])
        self.assertEqual(audit.documents[0]["action"], "invite.revoke")

    async def test_manual_refund_requires_a_nonblank_reference(self):
        with self.assertRaises(ValidationError):
            RefundCompletion(refund_reference="   ")

        booking_id = ObjectId()
        collection = FakeCollection([{
            "_id": booking_id,
            "payment_status": "refund_due",
            "reference": "SL-1",
            "price_snapshot": 250,
        }])
        audit = FakeCollection()
        with patch.object(admin, "db", SimpleNamespace(bookings=collection, admin_audit=audit)):
            result = await admin.complete_manual_refund(
                str(booking_id),
                RefundCompletion(refund_reference="  rfd_123  "),
                {"_id": ObjectId(), "email": "admin@example.com"},
            )
        self.assertTrue(result["ok"])
        self.assertEqual(collection.documents[0]["refund_reference"], "rfd_123")
        self.assertEqual(collection.documents[0]["payment_status"], "refunded")
        self.assertEqual(audit.documents[0]["action"], "refund.complete")


class AdminDashboardMetricTests(unittest.IsolatedAsyncioTestCase):
    async def test_dashboard_counts_real_salons_and_email_accounts(self):
        owner_id = ObjectId()
        now = utcnow()
        salons = FakeCollection([
            {
                "_id": ObjectId(), "is_demo": False, "is_active": True,
                "review_status": "approved", "created_at": now, "owner_id": str(owner_id),
            },
            {
                "_id": ObjectId(), "is_demo": False, "is_active": False,
                "review_status": "pending", "created_at": now, "owner_id": str(owner_id),
            },
            {
                "_id": ObjectId(), "is_demo": False, "is_active": False,
                "review_status": "rejected", "created_at": now, "owner_id": str(owner_id),
            },
            {
                "_id": ObjectId(), "is_demo": True, "is_active": True,
                "review_status": "approved", "created_at": now, "owner_id": str(owner_id),
            },
        ])
        owners = FakeCollection([
            {"email": "owner@example.com", "deleted_at": None, "is_demo": False},
            {"email": "admin@example.com", "deleted_at": None, "is_demo": False, "is_admin": True},
            {"email": "demo@example.com", "deleted_at": None, "is_demo": True},
        ])
        users = FakeCollection([
            {"email": "customer@example.com", "deleted_at": None},
            {"email": None, "deleted_at": None},
            {"deleted_at": None},
            {"email": "deleted@example.com", "deleted_at": now},
        ])
        fake_db = SimpleNamespace(
            salons=salons,
            bookings=FakeCollection(),
            owners=owners,
            users=users,
            support_requests=FakeCollection([
                {"_id": ObjectId(), "status": "open", "category": "booking", "name": "A", "email": "a@example.com", "message": "Need help with a booking time change request."},
            ]),
        )

        with patch.object(admin, "db", fake_db):
            result = await admin.admin_dashboard({"_id": ObjectId()})

        self.assertEqual(result["metrics"], {
            "salons_onboarded": 3,
            "salons_live": 1,
            "salons_pending_review": 1,
            "owner_emails": 2,
            "customer_emails": 1,
            "support_open": 1,
        })
        self.assertEqual(len(result["support_requests"]), 1)

    async def test_admin_directory_returns_paginated_salon_details_and_owner_contact(self):
        salon = {
            "_id": ObjectId(),
            "name": "Sample Salon",
            "area": "Indiranagar",
            "address": "12 Main Road",
            "is_demo": False,
            "is_active": True,
            "review_status": "approved",
            "owner_id": str(ObjectId()),
            "created_at": utcnow(),
        }
        owner = {
            "_id": ObjectId(salon["owner_id"]),
            "name": "Salon Owner",
            "email": "owner@example.com",
        }
        fake_db = SimpleNamespace(
            salons=FakeCollection([salon]),
            owners=FakeCollection([owner]),
        )

        with patch.object(admin, "db", fake_db):
            result = await admin.admin_directory("salons", offset=0, limit=1, _admin={"_id": ObjectId()})

        self.assertEqual(result["total"], 1)
        self.assertEqual(result["items"][0]["name"], "Sample Salon")
        self.assertEqual(result["items"][0]["owner_email"], "owner@example.com")
        self.assertEqual(result["items"][0]["status"], "live")

    async def test_admin_directory_search_filters_by_name(self):
        salons = FakeCollection([
            {
                "_id": ObjectId(),
                "name": "UI Test Salon",
                "area": "Gandhinagar",
                "address": "Sector 21",
                "is_demo": False,
                "is_active": True,
                "review_status": "approved",
                "owner_id": str(ObjectId()),
                "created_at": utcnow(),
            },
            {
                "_id": ObjectId(),
                "name": "Other Place",
                "area": "Ahmedabad",
                "address": "CG Road",
                "is_demo": False,
                "is_active": True,
                "review_status": "approved",
                "owner_id": str(ObjectId()),
                "created_at": utcnow(),
            },
        ])
        with patch.object(admin, "db", SimpleNamespace(salons=salons, owners=FakeCollection())):
            result = await admin.admin_directory(
                "salons",
                q="ui test",
                offset=0,
                limit=20,
                _admin={"_id": ObjectId()},
            )
        self.assertEqual(result["total"], 1)
        self.assertEqual(result["items"][0]["name"], "UI Test Salon")

    async def test_admin_salon_detail_and_reports(self):
        salon_id = ObjectId()
        owner_id = ObjectId()
        now = utcnow()
        salon = {
            "_id": salon_id,
            "name": "Report Salon",
            "area": "Sector 1",
            "address": "Main",
            "is_demo": False,
            "is_active": True,
            "review_status": "approved",
            "owner_id": str(owner_id),
            "created_at": now,
        }
        owner = {"_id": owner_id, "name": "Owner", "email": "owner@example.com"}
        booking = {
            "_id": ObjectId(),
            "salon_id": str(salon_id),
            "start_at": now,
            "status": "done",
            "payment_status": "collected",
            "price_snapshot": 250,
            "customer_name": "Neha",
            "customer_phone": "9999999999",
            "service_name_snapshot": "Haircut",
            "source": "walk_in",
        }
        fake_db = SimpleNamespace(
            salons=FakeCollection([salon]),
            owners=FakeCollection([owner]),
            bookings=FakeCollection([booking]),
        )
        with patch.object(admin, "db", fake_db):
            detail = await admin.admin_salon_detail(str(salon_id), _admin={"_id": ObjectId()})
            month = detail["month_key"]
            report = await admin.admin_reports(month=month, _admin={"_id": ObjectId()})

        self.assertEqual(detail["salon"]["name"], "Report Salon")
        self.assertEqual(detail["owner"]["email"], "owner@example.com")
        self.assertEqual(detail["month_summary"]["taken"], 250)
        self.assertEqual(report["summary"]["taken"], 250)
        self.assertEqual(report["salons"][0]["salon_name"], "Report Salon")
        self.assertEqual(len(report["bookings"]), 1)
        self.assertEqual(len(report["trend"]), 6)
        self.assertEqual(report["trend"][-1]["month"], month)
        self.assertEqual(report["trend"][-1]["taken"], 250)

    async def test_admin_reports_reject_invalid_month(self):
        with self.assertRaises(HTTPException) as raised:
            await admin.admin_reports(month="2026-13", _admin={"_id": ObjectId()})
        self.assertEqual(raised.exception.status_code, 400)

    async def test_admin_directory_excludes_accounts_without_email_and_deleted_accounts(self):
        now = utcnow()
        users = FakeCollection([
            {"_id": ObjectId(), "name": "New customer", "email": "new@example.com", "deleted_at": None, "created_at": now},
            {"_id": ObjectId(), "name": "Email customer", "email": "customer@example.com", "deleted_at": None, "created_at": now - timedelta(days=1)},
            {"_id": ObjectId(), "name": "Phone customer", "email": None, "deleted_at": None},
            {"_id": ObjectId(), "name": "Deleted customer", "email": "deleted@example.com", "deleted_at": now},
        ])
        with patch.object(admin, "db", SimpleNamespace(users=users)):
            result = await admin.admin_directory("customers", offset=1, limit=1, _admin={"_id": ObjectId()})

        self.assertEqual(result["total"], 2)
        self.assertEqual(result["offset"], 1)
        self.assertEqual(result["items"][0]["email"], "customer@example.com")


class OwnerReviewNoteTests(unittest.IsolatedAsyncioTestCase):
    async def test_owner_dashboard_receives_requested_changes(self):
        salon_id = ObjectId()
        collection = FakeCollection([{
            "_id": salon_id,
            "name": "Sample Salon",
            "review_status": "rejected",
            "review_note": "Please confirm Sunday opening hours.",
        }])
        with patch.object(owner, "db", SimpleNamespace(salons=collection)):
            result = await owner.owner_me({"salon_id": str(salon_id)})

        self.assertEqual(result["salon"]["review_note"], "Please confirm Sunday opening hours.")


class DevelopmentAdminBootstrapTests(unittest.IsolatedAsyncioTestCase):
    async def test_configured_local_admin_is_created_once(self):
        collection = FakeCollection()
        with patch.object(main, "db", SimpleNamespace(owners=collection)):
            with patch.object(settings, "DEV_ADMIN_EMAIL", "admin@example.com"):
                with patch.object(settings, "DEV_ADMIN_PASSWORD", "local-test-password"):
                    with patch("app.routers.auth.hash_password", return_value="hashed-password"):
                        await main.seed_development_admin()
                        await main.seed_development_admin()

        self.assertEqual(len(collection.documents), 1)
        self.assertEqual(collection.documents[0]["email"], "admin@example.com")
        self.assertEqual(collection.documents[0]["password_hash"], "hashed-password")
        self.assertTrue(collection.documents[0]["is_admin"])

    async def test_existing_owner_is_promoted_and_keeps_salon_data(self):
        collection = FakeCollection([{
            "_id": ObjectId(),
            "email": "admin@example.com",
            "is_admin": False,
            "salon_id": "existing-salon",
        }])
        with patch.object(main, "db", SimpleNamespace(owners=collection)):
            with patch.object(settings, "DEV_ADMIN_EMAIL", "admin@example.com"):
                with patch.object(settings, "DEV_ADMIN_PASSWORD", "local-test-password"):
                    with patch("app.routers.auth.hash_password", return_value="new-local-hash"):
                        await main.seed_development_admin()
        owner = collection.documents[0]
        self.assertTrue(owner["is_admin"])
        self.assertFalse(owner["is_demo"])
        self.assertEqual(owner["password_hash"], "new-local-hash")
        self.assertEqual(owner["salon_id"], "existing-salon")


if __name__ == "__main__":
    unittest.main()
