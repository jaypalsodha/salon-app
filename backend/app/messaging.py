"""Outbound SMS/email delivery.

Local/default: stub (notification_log only).
Production OTP: MSG91 SendOTP when SMS_PROVIDER=msg91 and credentials are set.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Optional

import httpx

from app.config import settings
from app.notifications import log_event


@dataclass
class DeliveryResult:
    ok: bool
    channel: str
    status: str
    provider_ref: Optional[str] = None
    detail: Optional[str] = None


def sms_provider() -> str:
    return (settings.SMS_PROVIDER or "stub").strip().lower()


def email_provider() -> str:
    return (settings.EMAIL_PROVIDER or "stub").strip().lower()


def india_e164(phone: str) -> str:
    digits = "".join(ch for ch in phone if ch.isdigit())
    if digits.startswith("91") and len(digits) == 12:
        return digits
    if len(digits) == 10:
        return f"{settings.SMS_COUNTRY_CODE}{digits}"
    return digits


async def deliver_otp_sms(*, phone: str, code: str, purpose: str = "otp") -> DeliveryResult:
    """Send a one-time code by SMS. Always writes notification_log."""
    provider = sms_provider()
    if provider == "msg91":
        result = await _msg91_send_otp(phone=phone, code=code)
    else:
        result = DeliveryResult(ok=True, channel="stub", status="stubbed")

    await log_event(
        "otp_sent" if purpose == "otp" else f"{purpose}_sms",
        channel=result.channel,
        phone=phone,
        payload={
            "purpose": purpose,
            "provider_ref": result.provider_ref,
            "detail": result.detail,
            "provider": provider,
        },
        status=result.status if result.ok else "failed",
    )
    if not result.ok:
        raise RuntimeError(result.detail or "SMS delivery failed")
    return result


async def deliver_email(
    *,
    to_email: str,
    subject: str,
    body: str,
    purpose: str,
    payload: dict | None = None,
) -> DeliveryResult:
    """Email delivery. Stub logs only until EMAIL_PROVIDER is configured."""
    provider = email_provider()
    result = DeliveryResult(ok=True, channel="stub", status="stubbed")
    if provider not in {"", "stub"}:
        # Reserved for SMTP/ESP later; keep failing closed rather than half-sending.
        result = DeliveryResult(
            ok=False,
            channel=provider,
            status="unsupported",
            detail=f"EMAIL_PROVIDER={provider} is not implemented yet; use stub",
        )

    meta: dict[str, Any] = {
        "purpose": purpose,
        "to": to_email,
        "subject": subject,
        "provider": provider or "stub",
    }
    if payload:
        meta.update(payload)
    await log_event(
        purpose,
        channel=result.channel,
        payload=meta,
        status=result.status if result.ok else "failed",
    )
    if not result.ok:
        raise RuntimeError(result.detail or "Email delivery failed")
    return result


def msg91_configured() -> bool:
    return bool((settings.MSG91_AUTH_KEY or "").strip() and (settings.MSG91_OTP_TEMPLATE_ID or "").strip())


async def _msg91_send_otp(*, phone: str, code: str) -> DeliveryResult:
    authkey = (settings.MSG91_AUTH_KEY or "").strip()
    template_id = (settings.MSG91_OTP_TEMPLATE_ID or "").strip()
    if not authkey or not template_id:
        return DeliveryResult(
            ok=False,
            channel="msg91",
            status="misconfigured",
            detail="MSG91_AUTH_KEY and MSG91_OTP_TEMPLATE_ID are required",
        )

    mobile = india_e164(phone)
    # Pass our OTP so Spalon remains source of truth for hash/verify.
    # Align expiry with OTP_CODE_TTL_SEC (MSG91 wants minutes, min 1).
    ttl_sec = max(60, int(settings.OTP_CODE_TTL_SEC or 300))
    otp_expiry_min = max(1, min(10080, (ttl_sec + 59) // 60))
    url = "https://control.msg91.com/api/v5/otp"
    params = {
        "template_id": template_id,
        "mobile": mobile,
        "otp": code,
        "otp_length": str(len(code) if 4 <= len(code) <= 9 else 6),
        "otp_expiry": str(otp_expiry_min),
        "realTimeResponse": "1",
    }
    headers = {
        "authkey": authkey,
        "content-type": "application/json",
        "Content-Type": "application/json",
    }
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            response = await client.post(url, params=params, headers=headers, json={})
    except httpx.HTTPError as exc:
        return DeliveryResult(
            ok=False,
            channel="msg91",
            status="network_error",
            detail=str(exc),
        )

    body: Any
    try:
        body = response.json()
    except Exception:
        body = {"raw": response.text[:300]}

    # MSG91 typically returns {"type":"success","message":"..."}.
    type_val = ""
    if isinstance(body, dict):
        type_val = str(body.get("type") or "").lower()
    ok = response.status_code < 400 and type_val in {"success", "ok"}
    if not ok and response.status_code < 400 and isinstance(body, dict) and body.get("request_id"):
        ok = True
    if type_val == "error":
        ok = False

    ref = None
    if isinstance(body, dict):
        ref = body.get("request_id") or body.get("message")
        if isinstance(ref, (dict, list)):
            ref = str(ref)[:120]
        elif ref is not None:
            ref = str(ref)[:120]

    if not ok:
        return DeliveryResult(
            ok=False,
            channel="msg91",
            status="provider_error",
            provider_ref=ref,
            detail=f"MSG91 HTTP {response.status_code}: {body}",
        )
    return DeliveryResult(ok=True, channel="msg91", status="sent", provider_ref=ref)
