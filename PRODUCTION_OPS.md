# Production ops checklist

Operator runbook for hosting Spalon without turning on public customer booking
until verified sign-in (OTP) is ready. OTP work stays deferred until product
explicitly starts it.

## Before first deploy

1. Set `ENVIRONMENT=production` and a remote MongoDB `MONGO_URL` / `DB_NAME`.
2. Set a unique strong `JWT_SECRET` (never reuse the example value).
3. Set `CORS_ORIGINS` to the exact app/web origins that will call the API.
4. Keep unsafe local flags off:
   - `USE_MEMORY_DB=0` / unset
   - `SHOW_DEMO_SALONS=false`
   - `ALLOW_UNVERIFIED_GUEST_AUTH=false`
   - `ALLOW_EMERGENT_GOOGLE_AUTH=false`
   - `ALLOW_SALON_SELF_SIGNUP=false` unless invite-only onboarding is intentional
   - no `DEV_ADMIN_*` credentials in production env
5. Set a monitored `SUPPORT_EMAIL` inbox and confirm someone answers it.
6. Keep `ENABLE_RAZORPAY_PAYMENTS=false` until Razorpay keys, webhook secret,
   delivery, reconciliation, and refunds are tested end to end. Pay-at-salon
   remains the default promise.
7. Serve the API only over HTTPS behind a reverse proxy or managed platform.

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

After deploy, with a real salon owner account:

1. Sign in → land on `/owner/desk` (Today).
2. Open Salon settings; save hours/prices; confirm success feedback.
3. Add a walk-in; mark Done; tap Got money.
4. Open Money tab; confirm Taken / Still due and past-day navigation.
5. Confirm the listing review state matches admin approval.

Public customer booking remains blocked in production until verified sign-in
is integrated. Do not enable unverified guest auth as a shortcut.

## Incident basics

1. Check `/health` and `/ready`.
2. Check Mongo connectivity and recent deploys.
3. Freeze salon self-signup / invites if abuse is suspected.
4. Contact the on-call owner listed in your hosting notes.
5. After recovery, re-run the owner desk smoke above.

## Still deferred (not part of this checklist)

- Verified customer OTP / phone sign-in
- Razorpay live payments and refunds
- Automated booking SMS/email/push
- App store builds and real-salon verification batch
- Admin audit trail and directory export
