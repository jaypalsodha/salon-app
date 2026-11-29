import unittest

from pydantic import ValidationError

from app.config import Settings


class ProductionSettingsTests(unittest.TestCase):
    def production_settings(self, **overrides):
        values = {
            "ENVIRONMENT": "production",
            "MONGO_URL": "mongodb://db.example:27017/strandlive",
            "JWT_SECRET": "test-secret-" + ("x" * 32),
            "PUBLIC_BASE_URL": "https://api.strandlive.example",
            "CORS_ORIGINS": "https://app.strandlive.example",
            # Keep local .env DEV_ADMIN_* from leaking into production Settings tests.
            "DEV_ADMIN_EMAIL": None,
            "DEV_ADMIN_PASSWORD": None,
            "USE_MEMORY_DB": False,
            "SHOW_DEMO_SALONS": False,
            "ALLOW_UNVERIFIED_GUEST_AUTH": False,
            "ALLOW_EMERGENT_GOOGLE_AUTH": False,
            "ALLOW_SALON_SELF_SIGNUP": False,
            "SALON_AUTO_APPROVE": False,
            # OTP deferred until MSG91 is configured.
            "OTP_AUTH_ENABLED": False,
            "OTP_DEV_FIXED_CODE": "",
            "SMS_PROVIDER": "stub",
            "EMAIL_PROVIDER": "stub",
        }
        values.update(overrides)
        return Settings(**values)

    def test_accepts_secure_production_settings(self):
        settings = self.production_settings()
        self.assertFalse(settings.USE_MEMORY_DB)
        self.assertFalse(settings.SHOW_DEMO_SALONS)

    def test_rejects_demo_and_memory_database(self):
        with self.assertRaises(ValidationError):
            self.production_settings(USE_MEMORY_DB=True)
        with self.assertRaises(ValidationError):
            self.production_settings(SHOW_DEMO_SALONS=True)

    def test_demo_salons_require_an_explicit_password(self):
        with self.assertRaises(ValidationError):
            Settings(SHOW_DEMO_SALONS=True, DEMO_OWNER_PASSWORD="")

    def test_rejects_unverified_auth_and_open_salon_signup(self):
        with self.assertRaises(ValidationError):
            self.production_settings(ALLOW_UNVERIFIED_GUEST_AUTH=True)
        with self.assertRaises(ValidationError):
            self.production_settings(ALLOW_SALON_SELF_SIGNUP=True)
        with self.assertRaises(ValidationError):
            self.production_settings(SALON_AUTO_APPROVE=True)

    def test_rejects_insecure_origins_and_local_database(self):
        with self.assertRaises(ValidationError):
            self.production_settings(CORS_ORIGINS="*")
        with self.assertRaises(ValidationError):
            self.production_settings(MONGO_URL="mongodb://localhost:27017")

    def test_requires_webhook_secret_when_enabling_payments(self):
        with self.assertRaises(ValidationError):
            self.production_settings(
                ENABLE_RAZORPAY_PAYMENTS=True,
                RAZORPAY_KEY_ID="test-key",
                RAZORPAY_KEY_SECRET="test-secret",
            )

    def test_production_otp_requires_msg91_and_forbids_dev_code(self):
        with self.assertRaises(ValidationError):
            self.production_settings(OTP_AUTH_ENABLED=True, SMS_PROVIDER="stub", OTP_DEV_FIXED_CODE="")
        with self.assertRaises(ValidationError):
            self.production_settings(
                OTP_AUTH_ENABLED=True,
                SMS_PROVIDER="msg91",
                MSG91_AUTH_KEY="key",
                MSG91_OTP_TEMPLATE_ID="tmpl",
                OTP_DEV_FIXED_CODE="123456",
            )
        settings = self.production_settings(
            OTP_AUTH_ENABLED=True,
            SMS_PROVIDER="msg91",
            MSG91_AUTH_KEY="key",
            MSG91_OTP_TEMPLATE_ID="tmpl",
            OTP_DEV_FIXED_CODE="",
        )
        self.assertEqual(settings.SMS_PROVIDER, "msg91")

    def test_production_allows_otp_off_with_stub_sms(self):
        settings = self.production_settings(OTP_AUTH_ENABLED=False, SMS_PROVIDER="stub", OTP_DEV_FIXED_CODE="")
        self.assertFalse(settings.OTP_AUTH_ENABLED)

    def test_development_msg91_requires_credentials(self):
        with self.assertRaises(ValidationError):
            Settings(ENVIRONMENT="development", SMS_PROVIDER="msg91")
        with self.assertRaises(ValidationError):
            Settings(
                ENVIRONMENT="development",
                SMS_PROVIDER="msg91",
                MSG91_AUTH_KEY="key",
            )
        settings = Settings(
            ENVIRONMENT="development",
            SMS_PROVIDER="msg91",
            MSG91_AUTH_KEY="key",
            MSG91_OTP_TEMPLATE_ID="tmpl",
        )
        self.assertEqual(settings.SMS_PROVIDER, "msg91")

    def test_rejects_unknown_sms_provider(self):
        with self.assertRaises(ValidationError):
            Settings(ENVIRONMENT="development", SMS_PROVIDER="twilio")

    def test_development_admin_requires_local_database_and_long_password(self):
        Settings(
            DEV_ADMIN_EMAIL="admin@example.com",
            DEV_ADMIN_PASSWORD="local-test-password",
        )
        with self.assertRaises(ValidationError):
            Settings(
                DEV_ADMIN_EMAIL="admin@example.com",
                DEV_ADMIN_PASSWORD="short",
            )
        with self.assertRaises(ValidationError):
            self.production_settings(
                DEV_ADMIN_EMAIL="admin@example.com",
                DEV_ADMIN_PASSWORD="local-test-password",
            )
        with self.assertRaises(ValidationError):
            Settings(
                USE_MEMORY_DB=False,
                MONGO_URL="mongodb://remote.example:27017",
                DEV_ADMIN_EMAIL="admin@example.com",
                DEV_ADMIN_PASSWORD="local-test-password",
            )


if __name__ == "__main__":
    unittest.main()
