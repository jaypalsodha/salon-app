import unittest
from unittest.mock import AsyncMock, patch

import httpx

from app.messaging import DeliveryResult, deliver_otp_sms, india_e164, _msg91_send_otp


class MessagingHelperTests(unittest.TestCase):
    def test_india_e164(self):
        with patch("app.messaging.settings.SMS_COUNTRY_CODE", "91"):
            self.assertEqual(india_e164("9876543210"), "919876543210")
            self.assertEqual(india_e164("919876543210"), "919876543210")


class Msg91SendTests(unittest.IsolatedAsyncioTestCase):
    async def test_msg91_success(self):
        response = httpx.Response(
            200,
            json={"type": "success", "message": "SMS sent successfully", "request_id": "req-1"},
            request=httpx.Request("POST", "https://control.msg91.com/api/v5/otp"),
        )
        mock_client = AsyncMock()
        mock_client.__aenter__.return_value = mock_client
        mock_client.__aexit__.return_value = None
        mock_client.post = AsyncMock(return_value=response)

        with (
            patch("app.messaging.settings.MSG91_AUTH_KEY", "key"),
            patch("app.messaging.settings.MSG91_OTP_TEMPLATE_ID", "tmpl"),
            patch("app.messaging.settings.SMS_COUNTRY_CODE", "91"),
            patch("app.messaging.httpx.AsyncClient", return_value=mock_client),
        ):
            result = await _msg91_send_otp(phone="9876543210", code="123456")

        self.assertTrue(result.ok)
        self.assertEqual(result.channel, "msg91")
        self.assertEqual(result.status, "sent")
        kwargs = mock_client.post.await_args.kwargs
        self.assertEqual(kwargs["params"]["otp"], "123456")
        self.assertEqual(kwargs["params"]["mobile"], "919876543210")
        self.assertEqual(kwargs["params"]["otp_length"], "6")
        self.assertEqual(kwargs["params"]["realTimeResponse"], "1")
        self.assertIn("otp_expiry", kwargs["params"])

    async def test_msg91_misconfigured(self):
        with (
            patch("app.messaging.settings.MSG91_AUTH_KEY", ""),
            patch("app.messaging.settings.MSG91_OTP_TEMPLATE_ID", ""),
        ):
            result = await _msg91_send_otp(phone="9876543210", code="123456")
        self.assertFalse(result.ok)
        self.assertEqual(result.status, "misconfigured")

    async def test_msg91_provider_error(self):
        response = httpx.Response(
            200,
            json={"type": "error", "message": "Invalid template"},
            request=httpx.Request("POST", "https://control.msg91.com/api/v5/otp"),
        )
        mock_client = AsyncMock()
        mock_client.__aenter__.return_value = mock_client
        mock_client.__aexit__.return_value = None
        mock_client.post = AsyncMock(return_value=response)

        with (
            patch("app.messaging.settings.MSG91_AUTH_KEY", "key"),
            patch("app.messaging.settings.MSG91_OTP_TEMPLATE_ID", "tmpl"),
            patch("app.messaging.settings.SMS_COUNTRY_CODE", "91"),
            patch("app.messaging.httpx.AsyncClient", return_value=mock_client),
        ):
            result = await _msg91_send_otp(phone="9876543210", code="123456")
        self.assertFalse(result.ok)
        self.assertEqual(result.status, "provider_error")

    async def test_stub_deliver_logs(self):
        logged = AsyncMock()
        with (
            patch("app.messaging.settings.SMS_PROVIDER", "stub"),
            patch("app.messaging.log_event", logged),
        ):
            result = await deliver_otp_sms(phone="9876543210", code="123456")
        self.assertEqual(result, DeliveryResult(ok=True, channel="stub", status="stubbed"))
        logged.assert_awaited()

    def test_msg91_configured_helper(self):
        from app.messaging import msg91_configured

        with (
            patch("app.messaging.settings.MSG91_AUTH_KEY", "key"),
            patch("app.messaging.settings.MSG91_OTP_TEMPLATE_ID", "tmpl"),
        ):
            self.assertTrue(msg91_configured())
        with (
            patch("app.messaging.settings.MSG91_AUTH_KEY", ""),
            patch("app.messaging.settings.MSG91_OTP_TEMPLATE_ID", "tmpl"),
        ):
            self.assertFalse(msg91_configured())


if __name__ == "__main__":
    unittest.main()
