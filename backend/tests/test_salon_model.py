import unittest

from app.models import SalonCreate


class SalonCreateTests(unittest.TestCase):
    def test_tagline_is_optional(self):
        salon = SalonCreate(
            name="Sample Salon",
            address="10 Example Road",
            area="Central",
            lat=12.9,
            lng=77.6,
            chairs=3,
            open_time="10:00",
            close_time="20:00",
            services=[
                {
                    "id": "haircut",
                    "name": "Haircut",
                    "category": "Hair",
                    "price_inr": 300,
                    "duration_min": 30,
                }
            ],
        )

        self.assertEqual(salon.tagline, "")


if __name__ == "__main__":
    unittest.main()
