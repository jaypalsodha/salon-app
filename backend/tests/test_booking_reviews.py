import asyncio
import os
import unittest
from datetime import timedelta
from unittest.mock import patch

os.environ.setdefault("USE_MEMORY_DB", "1")
os.environ.setdefault("ENVIRONMENT", "test")
os.environ.setdefault("SHOW_DEMO_SALONS", "false")
os.environ.setdefault("ALLOW_UNVERIFIED_GUEST_AUTH", "true")

from bson import ObjectId
from fastapi import HTTPException
from pydantic import ValidationError

from app.models import RatingCreate
from app.routers import bookings, salons
from app.timeutil import utcnow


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

    async def update_one(self, query, update):
        for doc in self.documents:
            if all(doc.get(key) == value for key, value in query.items()):
                if "$set" in update:
                    doc.update(update["$set"])
                if "$inc" in update:
                    for key, value in update["$inc"].items():
                        doc[key] = doc.get(key, 0) + value
                return type("R", (), {"matched_count": 1, "modified_count": 1})()
        return type("R", (), {"matched_count": 0, "modified_count": 0})()

    def find(self, query):
        matched = [
            dict(doc)
            for doc in self.documents
            if all(doc.get(key) == value for key, value in query.items())
        ]

        class Cursor:
            def __init__(self, items):
                self.items = items

            def sort(self, key, direction=1):
                reverse = direction == -1
                self.items.sort(key=lambda item: (item.get(key) is None, item.get(key)), reverse=reverse)
                return self

            async def to_list(self, n=None):
                if n is None:
                    return list(self.items)
                return list(self.items[:n])

        return Cursor(matched)


class FakeDB:
    def __init__(self):
        self.bookings = FakeCollection()
        self.salons = FakeCollection()
        self.reviews = FakeCollection()


class BookingReviewsTests(unittest.TestCase):
    def setUp(self):
        self.db = FakeDB()
        self.user = {"_id": ObjectId(), "name": "Priya Shah", "phone": "9876543210"}
        self.salon_id = ObjectId()
        self.booking_id = ObjectId()
        self.db.salons.documents.append({
            "_id": self.salon_id,
            "name": "Cut & Co",
            "area": "Sector 21",
            "is_active": True,
            "chairs": 2,
            "services": [{"id": "haircut", "name": "Haircut", "price_inr": 300, "duration_min": 30, "category": "Hair"}],
            "rating_sum": 0,
            "rating_count": 0,
            "lat": 23.2,
            "lng": 72.6,
            "open_time": "10:00",
            "close_time": "20:00",
        })
        self.db.bookings.documents.append({
            "_id": self.booking_id,
            "user_id": self.user["_id"],
            "salon_id": str(self.salon_id),
            "status": "done",
            "rating": None,
            "customer_name": "Priya Shah",
            "service_name_snapshot": "Haircut",
            "start_at": utcnow() - timedelta(hours=2),
            "price_snapshot": 300,
            "reference": "SL-RATE01",
        })

    def test_rating_create_accepts_comment(self):
        payload = RatingCreate(rating=5, comment="  Great cut  ")
        self.assertEqual(payload.rating, 5)
        self.assertEqual(payload.comment, "  Great cut  ")
        with self.assertRaises(ValidationError):
            RatingCreate(rating=5, comment="x" * 281)

    def test_rate_booking_stores_review_and_updates_salon(self):
        with patch.object(bookings, "db", self.db), patch.object(salons, "db", self.db):
            result = asyncio.run(bookings.rate_booking(
                str(self.booking_id),
                RatingCreate(rating=5, comment="Neat and quick"),
                self.user,
            ))
            self.assertTrue(result["ok"])
            self.assertEqual(result["rating"], 5)
            self.assertEqual(result["comment"], "Neat and quick")

            booking = self.db.bookings.documents[0]
            self.assertEqual(booking["rating"], 5)
            self.assertEqual(booking["rating_comment"], "Neat and quick")

            salon = self.db.salons.documents[0]
            self.assertEqual(salon["rating_sum"], 5)
            self.assertEqual(salon["rating_count"], 1)

            self.assertEqual(len(self.db.reviews.documents), 1)
            review = self.db.reviews.documents[0]
            self.assertEqual(review["salon_id"], str(self.salon_id))
            self.assertEqual(review["author_name"], "Priya")
            self.assertEqual(review["comment"], "Neat and quick")

            listed = asyncio.run(salons.list_salon_reviews(str(self.salon_id), limit=20))
            self.assertEqual(listed["review_count"], 1)
            self.assertEqual(listed["rating"], 5.0)
            self.assertEqual(listed["reviews"][0]["comment"], "Neat and quick")
            self.assertEqual(listed["reviews"][0]["author_name"], "Priya")

    def test_rate_booking_once_only(self):
        with patch.object(bookings, "db", self.db):
            asyncio.run(bookings.rate_booking(
                str(self.booking_id),
                RatingCreate(rating=4),
                self.user,
            ))
            with self.assertRaises(HTTPException) as raised:
                asyncio.run(bookings.rate_booking(
                    str(self.booking_id),
                    RatingCreate(rating=5, comment="Again"),
                    self.user,
                ))
            self.assertEqual(raised.exception.status_code, 409)
            self.assertEqual(len(self.db.reviews.documents), 1)

    def test_blank_comment_stored_as_none(self):
        with patch.object(bookings, "db", self.db):
            result = asyncio.run(bookings.rate_booking(
                str(self.booking_id),
                RatingCreate(rating=3, comment="   "),
                self.user,
            ))
            self.assertIsNone(result["comment"])
            self.assertIsNone(self.db.bookings.documents[0]["rating_comment"])
            self.assertIsNone(self.db.reviews.documents[0]["comment"])


if __name__ == "__main__":
    unittest.main()
