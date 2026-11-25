#!/usr/bin/env python3
"""API smoke for launch / staging.

Does not send real SMS. Uses owner login + optional local OTP stub.

Env:
  BASE_URL           default http://127.0.0.1:8000
  OWNER_EMAIL        required for owner desk steps
  OWNER_PASSWORD     required for owner desk steps
  SKIP_OWNER=1       health/config only
  EXPECT_PRODUCTION=1  fail if guest auth or demo flags are on

Exit 0 on success.
"""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request
from typing import Any


def env(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


def request(method: str, url: str, *, token: str | None = None, body: dict | None = None) -> tuple[int, Any]:
    data = None
    headers = {"Accept": "application/json"}
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            raw = res.read().decode("utf-8") or "{}"
            return res.status, json.loads(raw)
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8") or "{}"
        try:
            payload = json.loads(raw)
        except json.JSONDecodeError:
            payload = {"detail": raw[:300]}
        return exc.code, payload


def fail(message: str) -> None:
    print(f"FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)


def ok(message: str) -> None:
    print(f"OK: {message}")


def main() -> None:
    base = env("BASE_URL", "http://127.0.0.1:8000").rstrip("/")
    expect_production = env("EXPECT_PRODUCTION") in {"1", "true", "yes"}
    skip_owner = env("SKIP_OWNER") in {"1", "true", "yes"}

    status, health = request("GET", f"{base}/health")
    if status != 200 or health.get("status") != "ok":
        fail(f"/health -> {status} {health}")
    ok("/health")

    status, ready = request("GET", f"{base}/ready")
    if status != 200 or ready.get("status") != "ready":
        fail(f"/ready -> {status} {ready}")
    ok("/ready")

    status, config = request("GET", f"{base}/api/config")
    if status != 200:
        fail(f"/api/config -> {status} {config}")
    ok(f"/api/config guest={config.get('guest_booking_enabled')} otp={config.get('otp_auth_enabled')} sms={config.get('sms_provider')}")

    if expect_production:
        if config.get("guest_booking_enabled"):
            fail("EXPECT_PRODUCTION: guest_booking_enabled must be false")
        if config.get("google_auth_enabled"):
            fail("EXPECT_PRODUCTION: google_auth_enabled must be false")
        if config.get("otp_auth_enabled") and config.get("sms_provider") == "stub":
            fail("EXPECT_PRODUCTION: OTP on with SMS stub is not allowed for launch")
        ok("production auth flags")

    if skip_owner:
        ok("SKIP_OWNER set — done")
        return

    email = env("OWNER_EMAIL")
    password = env("OWNER_PASSWORD")
    if not email or not password:
        fail("Set OWNER_EMAIL and OWNER_PASSWORD (or SKIP_OWNER=1)")

    status, login = request("POST", f"{base}/api/owner/login", body={"email": email, "password": password})
    if status != 200 or not login.get("token"):
        fail(f"owner login -> {status} {login}")
    token = login["token"]
    ok("owner login")

    status, queue = request("GET", f"{base}/api/owner/queue", token=token)
    if status != 200 or not isinstance(queue.get("salon"), dict):
        fail(f"owner queue -> {status}")
    salon = queue["salon"]
    salon_id = salon.get("id")
    ok(f"owner queue salon={salon.get('name')} live={salon.get('live_status')} chairs={salon.get('chairs')}")

    if salon.get("live_status") != "open":
        status, opened = request(
            "PATCH",
            f"{base}/api/owner/salon/live-status",
            token=token,
            body={"live_status": "open"},
        )
        if status != 200:
            fail(f"open salon -> {status} {opened}")
        ok("salon set open")

    services = salon.get("services") or []
    if not services:
        fail("salon has no services")
    service_id = salon.get("default_service_id") or services[0].get("id")
    status, walk = request(
        "POST",
        f"{base}/api/owner/queue/walk-in",
        token=token,
        body={"service_id": service_id, "customer_name": "Smoke Walk-in"},
    )
    if status != 200 or not walk.get("id"):
        fail(f"walk-in -> {status} {walk}")
    entry_id = walk["id"]
    ok(f"walk-in {entry_id}")

    # Optional OTP stub check (local only). Never asserts a real SMS send.
    if config.get("otp_auth_enabled") and config.get("sms_provider") == "stub":
        status, otp = request(
            "POST",
            f"{base}/api/auth/otp/request",
            body={"phone": "9876500001", "name": "Smoke Guest"},
        )
        if status != 200 or not otp.get("ok"):
            fail(f"otp stub request -> {status} {otp}")
        if not otp.get("dev_code"):
            fail("otp stub request missing dev_code in local stub mode")
        ok("otp stub request")

    # Support form (uses a throwaway address)
    status, support = request(
        "POST",
        f"{base}/api/support/requests",
        body={
            "category": "other",
            "name": "Smoke Tester",
            "email": "smoke@example.com",
            "booking_reference": None,
            "message": "Automated smoke_api.py support check — safe to resolve.",
        },
    )
    if status != 200:
        fail(f"support request -> {status} {support}")
    ok("support request")

    print("SMOKE PASSED")
    if salon_id:
        print(f"salon_id={salon_id}")


if __name__ == "__main__":
    main()
