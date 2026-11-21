import unittest
from datetime import datetime, timedelta
from unittest.mock import patch

from fastapi import HTTPException

from app.routers.bookings import assert_bookable, assert_walk_in_bookable


class BookingWindowTests(unittest.TestCase):
    def test_booking_window_includes_thirty_days_ahead(self):
        now = datetime(2026, 11, 17, 0, 0)
        start = datetime(2026, 12, 17, 4, 30)

        with patch("app.routers.bookings.utcnow", return_value=now):
            assert_bookable(start, [start], {})

    def test_booking_window_rejects_dates_beyond_thirty_days(self):
        now = datetime(2026, 11, 17, 0, 0)
        start = datetime(2026, 12, 18, 4, 30)

        with patch("app.routers.bookings.utcnow", return_value=now):
            with self.assertRaises(HTTPException) as raised:
                assert_bookable(start, [start], {})

        self.assertEqual(raised.exception.status_code, 400)
        self.assertIn("30 days ahead", raised.exception.detail)

    def test_walk_in_allows_current_slot(self):
        now = datetime(2026, 11, 21, 6, 27)  # 11:57 IST
        start = datetime(2026, 11, 21, 6, 0)  # 11:30 IST current slot
        salon = {"open_time": "10:00", "close_time": "20:00"}

        with patch("app.routers.bookings.utcnow", return_value=now):
            assert_walk_in_bookable(start, [start], salon)

    def test_walk_in_rejects_old_slot(self):
        now = datetime(2026, 11, 21, 6, 27)
        start = datetime(2026, 11, 21, 5, 0)  # more than 30 minutes ago
        salon = {"open_time": "10:00", "close_time": "20:00"}

        with patch("app.routers.bookings.utcnow", return_value=now):
            with self.assertRaises(HTTPException) as raised:
                assert_walk_in_bookable(start, [start], salon)

        self.assertEqual(raised.exception.status_code, 400)
        self.assertIn("too far in the past", raised.exception.detail)

    def test_customer_booking_still_requires_thirty_minutes(self):
        now = datetime(2026, 11, 21, 6, 27)
        start = datetime(2026, 11, 21, 6, 0)

        with patch("app.routers.bookings.utcnow", return_value=now):
            with self.assertRaises(HTTPException) as raised:
                assert_bookable(start, [start], {"open_time": "10:00", "close_time": "20:00"})

        self.assertEqual(raised.exception.status_code, 400)
        self.assertIn("30 minutes", raised.exception.detail)


if __name__ == "__main__":
    unittest.main()
