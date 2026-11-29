# Production ops checklist

Operator runbook for hosting Spalon without turning on public customer booking
until verified sign-in (OTP / MSG91) is ready. **SMS go-live is deferred until
you explicitly ask for it.** Until then keep `OTP_AUTH_ENABLED=false` in
production and run owner-only / invite-only flows.

Related docs: `docs/PILOT_LAUNCH.md` (sequenced pilot → public),
`docs/MSG91_SETUP.md` (SMS OTP account → DLT → template → smoke),
`docs/E2E_SMOKE.md`, `docs/STORE_EAS.md`, `docs/marketing/`,
`backend/.env.production.example`.

## Hosting sketch (pick one)

Any host that can run uvicorn + MongoDB works. Typical shapes:

| Piece | Options |
| --- | --- |
| API | Fly.io, Railway, Render, a VPS with Docker/systemd + Caddy/nginx |
| MongoDB | Atlas (preferred), or managed Mongo on the same cloud |
| App web | Expo web static export or Expo hosting; CORS must list the exact HTTPS origin |
| Secrets | Host env / secret manager — never commit `.env` |

Minimum:

1. HTTPS only for `PUBLIC_BASE_URL` and CORS origins.
2. Process manager with restart on crash; logs retained ≥ 14 days.
3. Uptime probes on `/health` and `/ready` (below).
4. Mongo backups + one restore drill recorded.

Record here when chosen: **host=** _TBD_ · **Mongo=** _TBD_ · **on-call=** _TBD_.

## Before first deploy

1. Start from `backend/.env.production.example` (not the local `.env.example`).
2. Set `ENVIRONMENT=production` and a remote MongoDB `MONGO_URL` / `DB_NAME`.
3. Set a unique strong `JWT_SECRET` (never reuse the example value).
4. Set `CORS_ORIGINS` to the exact app/web origins that will call the API.
5. Keep unsafe local flags off:
   - `USE_MEMORY_DB=0` / unset
   - `SHOW_DEMO_SALONS=false`
   - `ALLOW_UNVERIFIED_GUEST_AUTH=false`
   - `ALLOW_EMERGENT_GOOGLE_AUTH=false`
   - `ALLOW_SALON_SELF_SIGNUP=false` unless invite-only onboarding is intentional
   - `OTP_AUTH_ENABLED=false` until MSG91 is live
   - `OTP_DEV_FIXED_CODE=` empty
   - `SMS_PROVIDER=stub` while OTP is off
   - no `DEV_ADMIN_*` credentials in production env
6. Set a monitored `SUPPORT_EMAIL` inbox and confirm someone answers it.
7. Keep `ENABLE_RAZORPAY_PAYMENTS=false` until Razorpay keys, webhook secret,
   delivery, reconciliation, and refunds are tested end to end. Pay-at-salon
   remains the default promise.
8. Serve the API only over HTTPS behind a reverse proxy or managed platform.
9. Validate config loads: with production env set,
   `cd backend && python -c "from app.config import settings; print(settings.ENVIRONMENT)"`.

## First admin

Create the first admin against the production database only:

```bash
ENVIRONMENT=production python -m app.admin_cli create-admin
```

Do not bootstrap production admins with `DEV_ADMIN_EMAIL` / `DEV_ADMIN_PASSWORD`.

## Health and readiness

Probe these endpoints from uptime monitoring:

| Endpoint | Meaning | Healthy response |
| --- | --- | --- |
| `GET /health` | Process is up | `200` with `"status":"ok"` |
| `GET /ready` | API can reach the database | `200` with `"status":"ready"`; `503` if Mongo is down |

Suggested checks:

- Hit `/health` every 30–60s.
- Hit `/ready` every 1–5 minutes; page on repeated `503`.
- Alert if either endpoint fails from more than one region/probe.

Example:

```bash
curl -fsS https://api.example.com/health
curl -fsS https://api.example.com/ready
```

## Backups and restore

1. Enable automated MongoDB backups (provider snapshot or `mongodump` schedule).
2. Store backups off the primary host with retention that matches your risk.
3. Run a restore drill into a throwaway database before launch and after major
   schema/data changes.
4. Record who can restore, where backups live, and the last successful drill.

## Support and data requests

- In-app Support / privacy form posts to the support API; admins resolve from
  the operations dashboard.
- Signed-in customers can soft-delete their account from My bookings.
- Watch `SUPPORT_EMAIL` for anything that does not come through the form.
- Keep privacy, terms, and cancellation copy reviewed before store submission.

## Owner desk smoke (no OTP)

Automated:

```bash
EXPECT_PRODUCTION=1 \
OWNER_EMAIL='...' OWNER_PASSWORD='...' \
BASE_URL='https://api.example.com' \
python3 scripts/smoke_api.py
```

Manual (also in `docs/E2E_SMOKE.md`):

1. Sign in → land on `/owner/desk` (Today).
2. Open Salon settings; save hours/prices/Queue; confirm success feedback.
3. Add a walk-in; mark Done; tap Got money.
4. Open Money tab; confirm Taken / Still due and past-day navigation.
5. Confirm the listing review state matches admin approval.

Public customer booking remains blocked in production until verified sign-in
(MSG91) is integrated. Do not enable unverified guest auth as a shortcut.

## Incident basics

1. Check `/health` and `/ready`.
2. Check Mongo connectivity and recent deploys.
3. Freeze salon self-signup / invites if abuse is suspected.
4. Contact the on-call owner listed in your hosting notes.
5. After recovery, re-run the owner desk smoke above.

## SMS OTP (MSG91) when enabling public booking

**Full founder steps:** `docs/MSG91_SETUP.md` (account → India DLT → `##OTP##`
template → env → `scripts/smoke_msg91.py` → in-app verify).

Customer phone OTP is stubbed locally (`SMS_PROVIDER=stub`). Before turning on
public verified join/book in production:

1. Create an MSG91 account; complete India **DLT** + sender header; create an
   **OTP template** that includes `##OTP##` and wait for approval.
2. Set production env (host secrets — never commit):
   - `OTP_AUTH_ENABLED=true`
   - `OTP_DEV_FIXED_CODE=` (empty)
   - `SMS_PROVIDER=msg91`
   - `MSG91_AUTH_KEY=...`
   - `MSG91_OTP_TEMPLATE_ID=...`
   - `SMS_COUNTRY_CODE=91` (India)
3. Keep `ALLOW_UNVERIFIED_GUEST_AUTH=false`.
4. Smoke: `python3 scripts/smoke_msg91.py --phone 98XXXXXXXX`, then in-app
   Send code → SMS → verify → join queue / book.
5. Confirm `GET /api/config` shows `sms_provider=msg91`, `sms_ready=true`,
   `otp_auth_enabled=true`, `guest_booking_enabled=false`.
6. Owner forgot-password still uses `EMAIL_PROVIDER=stub` (notification_log only)
   until an ESP/SMTP sender is implemented; do not rely on it for production
   owner recovery without a monitored process.

Production config rejects stub SMS when OTP is enabled, and rejects a fixed
dev OTP code. Development/test with `SMS_PROVIDER=msg91` also requires both keys.

## Still deferred (wait for explicit ask)

- Live MSG91 credentials + real-handset OTP verification batch (wiring + docs
  ready; needs your approved template + auth key — see `docs/MSG91_SETUP.md`)
- Owner password-reset email ESP/SMTP
- Leave-now / your-turn push or WhatsApp
- Razorpay live payments and refunds
- Actual EAS store submission (prep docs are ready in `docs/STORE_EAS.md`)
- Filling the hosting host/Mongo/on-call blanks above for the chosen provider
