import os
import unittest

os.environ.setdefault("USE_MEMORY_DB", "1")
os.environ.setdefault("ENVIRONMENT", "test")
os.environ.setdefault("SHOW_DEMO_SALONS", "false")
os.environ.setdefault("ALLOW_UNVERIFIED_GUEST_AUTH", "true")

from app.routers.salons import discover_sort_key


def card(name, *, rating=None, review_count=0, distance_km=0, accept_joins=True, wait_min=0):
    return {
        "name": name,
        "rating": rating,
        "review_count": review_count,
        "distance_km": distance_km,
        "wait": {"accept_joins": accept_joins, "wait_min": wait_min},
    }


class DiscoverSortTests(unittest.TestCase):
    def test_nearest_orders_by_distance_first(self):
        rows = [
            card("Far open", rating=4.0, review_count=6, distance_km=3.9, accept_joins=True),
            card("Near closed", rating=None, distance_km=0.0, accept_joins=False),
            card("Near open", rating=5.0, review_count=3, distance_km=0.0, accept_joins=True),
            card("Mid closed", rating=None, distance_km=3.3, accept_joins=False),
        ]
        ordered = sorted(rows, key=lambda item: discover_sort_key(item, "near"))
        self.assertEqual(
            [row["name"] for row in ordered],
            ["Near open", "Near closed", "Mid closed", "Far open"],
        )

    def test_best_rated_orders_by_stars_then_reviews(self):
        rows = [
            card("Far open", rating=4.0, review_count=6, distance_km=3.9, accept_joins=True),
            card("Near closed", rating=None, distance_km=0.0, accept_joins=False),
            card("Near open", rating=5.0, review_count=3, distance_km=0.0, accept_joins=True),
            card("Mid closed", rating=None, distance_km=3.3, accept_joins=False),
        ]
        ordered = sorted(rows, key=lambda item: discover_sort_key(item, "rating"))
        self.assertEqual(
            [row["name"] for row in ordered],
            ["Near open", "Far open", "Near closed", "Mid closed"],
        )

    def test_nearest_and_rated_orders_differ(self):
        rows = [
            card("Far open", rating=4.0, review_count=6, distance_km=3.9, accept_joins=True),
            card("Near closed", rating=None, distance_km=0.0, accept_joins=False),
            card("Near open", rating=5.0, review_count=3, distance_km=0.0, accept_joins=True),
            card("Mid closed", rating=None, distance_km=3.3, accept_joins=False),
        ]
        near = [row["name"] for row in sorted(rows, key=lambda item: discover_sort_key(item, "near"))]
        rated = [row["name"] for row in sorted(rows, key=lambda item: discover_sort_key(item, "rated"))]
        self.assertNotEqual(near, rated)
        self.assertEqual(rated[1], "Far open")
        self.assertEqual(near[-1], "Far open")


if __name__ == "__main__":
    unittest.main()
