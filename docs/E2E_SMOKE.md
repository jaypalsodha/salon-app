# End-to-end smoke (pre-launch)

Use this before inviting real salons or enabling public booking.
**SMS / MSG91 is out of scope here** — run that only when you ask for SMS go-live.

## Automated API smoke

From the repo root, with the API running:

```bash
# Local / staging (owner desk + stub OTP if enabled)
OWNER_EMAIL='owner@example.com' \
OWNER_PASSWORD='your-password' \
BASE_URL='http://127.0.0.1:8000' \
python3 scripts/smoke_api.py

# Production-like gate: fails if guest auth or Google continue is on
EXPECT_PRODUCTION=1 \
OWNER_EMAIL='...' OWNER_PASSWORD='...' \
BASE_URL='https://api.example.com' \
python3 scripts/smoke_api.py

# Health only
SKIP_OWNER=1 BASE_URL='https://api.example.com' python3 scripts/smoke_api.py
```

What it covers:

- `/health` and `/ready`
- `/api/config` flags
- Owner login → queue → open salon → walk-in
- Local OTP stub request when `sms_provider=stub`
- Support request create

What it does **not** cover: Expo UI, native builds, real SMS, Razorpay, store review.

## Manual owner desk (UI)

1. Sign in → Today (`/owner/desk`).
2. Account → Salon settings → Queue: confirm grace / leave-now / default service save.
3. Open → Walk-in (Usual service) → Start → Done → Got money (edit amount).
4. Booked waiting guest: Change time → Cancel visit (or use API-seeded appointment).
5. Money tab: Day totals + Month calendar Taken.
6. Account → Support → submit a test request; resolve in admin.
7. Sign out → Forgot password (local stub code) → sign in again (use a throwaway owner if needed).

## Manual customer (UI) — local stub OTP only

1. Discover → salon → Join Queue: Send code → `123456` (local) → tracking.
2. Book for later → confirm → Bookings list.
3. Leave queue / cancel booking.
4. Support + Privacy / Terms / Cancellation screens.
5. Soft-delete account from Bookings (use a throwaway phone).

## Real-salon listing checklist

For each launch salon:

- [ ] Name, address, area, map pin correct
- [ ] Hours + weekly offs match the floor
- [ ] Prices and durations match the menu board
- [ ] Chairs count correct; team names if multi-stylist
- [ ] Photo acceptable; listing `approved` / active
- [ ] Owner can sign in and run Today + Money
- [ ] Support email monitored

## Pass criteria for “ready except SMS”

- `smoke_api.py` green against staging with `EXPECT_PRODUCTION=1` and `OTP_AUTH_ENABLED=false`
- Owner + customer manual paths above on web or Expo Go
- `PRODUCTION_OPS.md` hosting/backups/monitoring filled for the chosen host
- Store/EAS prep in `docs/STORE_EAS.md` filled (bundle IDs confirmed)
