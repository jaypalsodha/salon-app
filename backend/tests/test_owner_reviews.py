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

from app.routers import owner
from app.timeutil import utcnow


class FakeCollection:
    def __init__(self, docs=None):
        self.documents = list(docs or [])

    async def find_one(self, query):
        for doc in self.documents:
            if all(doc.get(key) == value for key, value in query.items()):
                return dict(doc)
        return None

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
        self.salons = FakeCollection()
        self.reviews = FakeCollection()


class OwnerReviewsTests(unittest.TestCase):
    def setUp(self):
        self.db = FakeDB()
        self.salon_id = ObjectId()
        self.owner = {"_id": ObjectId(), "salon_id": str(self.salon_id), "email": "owner@example.com"}
        self.db.salons.documents.append({
            "_id": self.salon_id,
            "name": "UI Test Salon",
            "is_active": True,
            "rating_sum": 9,
            "rating_count": 2,
        })
        now = utcnow()
        self.db.reviews.documents.extend([
            {
                "_id": ObjectId(),
                "salon_id": str(self.salon_id),
                "rating": 5,
                "comment": "Great cut",
                "author_name": "Meera",
                "service_name": "Haircut",
                "created_at": now,
            },
            {
                "_id": ObjectId(),
                "salon_id": str(self.salon_id),
                "rating": 4,
                "comment": None,
                "author_name": "Rohan",
                "service_name": "Beard",
                "created_at": now - timedelta(hours=1),
            },
        ])

    def test_owner_reviews_lists_newest_first(self):
        with patch.object(owner, "db", self.db):
            result = asyncio.run(owner.owner_reviews(limit=50, owner=self.owner))
        self.assertEqual(result["rating"], 4.5)
        self.assertEqual(result["review_count"], 2)
        self.assertEqual(len(result["reviews"]), 2)
        self.assertEqual(result["reviews"][0]["author_name"], "Meera")
        self.assertEqual(result["reviews"][0]["comment"], "Great cut")
        self.assertEqual(result["reviews"][1]["author_name"], "Rohan")

    def test_owner_reviews_requires_salon(self):
        with patch.object(owner, "db", self.db):
            with self.assertRaises(Exception) as raised:
                asyncio.run(owner.owner_reviews(limit=20, owner={"_id": ObjectId()}))
        self.assertEqual(raised.exception.status_code, 404)


if __name__ == "__main__":
    unittest.main()
