#!/usr/bin/env python3
"""Send one real MSG91 OTP SMS (handset smoke).

Does not print auth keys. Spalon generates a random code; MSG91 delivers it.
Use after the OTP template is approved and before flipping public booking.

Env (required):
  MSG91_AUTH_KEY
  MSG91_OTP_TEMPLATE_ID

Env (optional):
  SMS_COUNTRY_CODE   default 91
  OTP_CODE_TTL_SEC   default 300 (drives otp_expiry minutes)

Usage:
  python3 scripts/smoke_msg91.py --phone 98XXXXXXXX

Exit 0 on MSG91 success response.
"""

from __future__ import annotations

import argparse
import json
import os
import random
import sys
import urllib.error
import urllib.parse
import urllib.request


def env(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


def india_e164(phone: str, country: str) -> str:
    digits = "".join(ch for ch in phone if ch.isdigit())
    if digits.startswith(country) and len(digits) == len(country) + 10:
        return digits
    if len(digits) == 10:
        return f"{country}{digits}"
    return digits


def main() -> None:
    parser = argparse.ArgumentParser(description="MSG91 SendOTP smoke (one SMS)")
    parser.add_argument("--phone", required=True, help="10-digit Indian mobile or 91…")
    parser.add_argument(
        "--code",
        default="",
        help="Optional fixed 4–9 digit code (default: random 6-digit)",
    )
    args = parser.parse_args()

    authkey = env("MSG91_AUTH_KEY")
    template_id = env("MSG91_OTP_TEMPLATE_ID")
    country = env("SMS_COUNTRY_CODE", "91") or "91"
    if not authkey or not template_id:
        print(
            "FAIL: set MSG91_AUTH_KEY and MSG91_OTP_TEMPLATE_ID in the environment",
            file=sys.stderr,
        )
        raise SystemExit(2)

    code = (args.code or "").strip() or f"{random.randint(100000, 999999)}"
    if not code.isdigit() or not (4 <= len(code) <= 9):
        print("FAIL: --code must be 4–9 digits", file=sys.stderr)
        raise SystemExit(2)

    mobile = india_e164(args.phone, country)
    if len(mobile) < 11:
        print(f"FAIL: bad mobile after country code: {mobile!r}", file=sys.stderr)
        raise SystemExit(2)

    ttl_sec = max(60, int(env("OTP_CODE_TTL_SEC", "300") or "300"))
    otp_expiry_min = max(1, min(10080, (ttl_sec + 59) // 60))

    params = urllib.parse.urlencode(
        {
            "template_id": template_id,
            "mobile": mobile,
            "otp": code,
            "otp_length": str(len(code)),
            "otp_expiry": str(otp_expiry_min),
            "realTimeResponse": "1",
        }
    )
    url = f"https://control.msg91.com/api/v5/otp?{params}"
    req = urllib.request.Request(
        url,
        data=b"{}",
        headers={
            "authkey": authkey,
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=20) as res:
            status = res.status
            raw = res.read().decode("utf-8") or "{}"
    except urllib.error.HTTPError as exc:
        status = exc.code
        raw = exc.read().decode("utf-8") or "{}"
    except urllib.error.URLError as exc:
        print(f"FAIL: network {exc}", file=sys.stderr)
        raise SystemExit(1)

    try:
        body = json.loads(raw)
    except json.JSONDecodeError:
        body = {"raw": raw[:300]}

    type_val = str(body.get("type") or "").lower() if isinstance(body, dict) else ""
    ok = status < 400 and type_val in {"success", "ok"}
    if not ok and status < 400 and isinstance(body, dict) and body.get("request_id"):
        ok = True
    if type_val == "error":
        ok = False

    # Never print the auth key or the OTP in success output (operator already knows phone).
    ref = None
    if isinstance(body, dict):
        ref = body.get("request_id") or body.get("message")
    if ok:
        print(f"OK: MSG91 accepted send to …{mobile[-4:]} ref={ref}")
        print("Check the handset for the SMS, then verify the same code in the app.")
        raise SystemExit(0)

    print(f"FAIL: HTTP {status} type={type_val!r} body={body}", file=sys.stderr)
    raise SystemExit(1)


if __name__ == "__main__":
    main()
