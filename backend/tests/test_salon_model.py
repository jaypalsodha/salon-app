import unittest
from unittest.mock import patch

from app.models import SalonCreate
from app.queue_service import leave_ahead_for_salon


def sample_salon(**extra):
    payload = {
        "name": "Sample Salon",
        "address": "10 Example Road",
        "area": "Central",
        "lat": 12.9,
        "lng": 77.6,
        "chairs": 3,
        "open_time": "10:00",
        "close_time": "20:00",
        "services": [
            {
                "id": "haircut",
                "name": "Haircut",
                "category": "Hair",
                "price_inr": 300,
                "duration_min": 30,
            },
            {
                "id": "beard",
                "name": "Beard",
                "category": "Beard",
                "price_inr": 150,
                "duration_min": 20,
            },
        ],
    }
    payload.update(extra)
    return SalonCreate(**payload)


class SalonCreateTests(unittest.TestCase):
    def test_tagline_is_optional(self):
        salon = sample_salon()
        self.assertEqual(salon.tagline, "")
        self.assertIsNone(salon.grace_no_show_min)
        self.assertIsNone(salon.leave_ahead_min)
        self.assertIsNone(salon.default_service_id)

    def test_queue_settings_accept_valid_values(self):
        salon = sample_salon(
            grace_no_show_min=15,
            leave_ahead_min=30,
            default_service_id="beard",
        )
        self.assertEqual(salon.grace_no_show_min, 15)
        self.assertEqual(salon.leave_ahead_min, 30)
        self.assertEqual(salon.default_service_id, "beard")

    def test_default_service_must_exist(self):
        with self.assertRaises(Exception):
            sample_salon(default_service_id="missing")


class LeaveAheadHelperTests(unittest.TestCase):
    def test_uses_salon_override_then_env_default(self):
        self.assertEqual(leave_ahead_for_salon({"leave_ahead_min": 30}), 30)
        with patch("app.queue_service.settings.NOTIFY_LEAVE_AHEAD_MIN", 20):
            self.assertEqual(leave_ahead_for_salon({}), 20)
            self.assertEqual(leave_ahead_for_salon(None), 20)


if __name__ == "__main__":
    unittest.main()
