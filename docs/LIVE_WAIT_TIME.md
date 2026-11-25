# Live wait-time queue

Spalon is extending from time-slot booking to a **live wait-time** model while keeping appointments.

## Locked decisions

- Customer identity: guest name + phone for early phases; phone OTP before public production join.
- Owner desk: evolve **Today** into the live queue; keep **Money**.
- Real-time v1: HTTP polling ~12s.
- Wait math lives in `backend/app/wait_time.py` (pure, unit-tested).

## Phase status

| Phase | Status |
| --- | --- |
| 1 Design | Done |
| 2 Engine + indexes + models | Done |
| 3 Owner live queue UI | Done |
| 4 Customer join + tracking | Done |
| 5 OTP, notifications, stale/no-show automation | Done |
| 6 i18n (EN/HI/GU), a11y, polish | Done |

## Engine

See `backend/app/wait_time.py` and `backend/tests/test_wait_time.py`.

Run:

```bash
cd backend && python -m pytest tests/test_wait_time.py -q
```

## Data

Additive Mongo collections/indexes created on startup:

- `queue_entries`
- `service_duration_stats`
- `notification_log` (Phase 5)

Salon fields: `live_status`, `grace_no_show_min`, `leave_ahead_min` (optional override of `NOTIFY_LEAVE_AHEAD_MIN`), `wait_cache`, `default_service_id`. Owner edits grace / leave-now / default service on Salon settings → Queue tab (`PUT /api/owner/salon`).

## Phase 3 — Owner live queue

**APIs** (`backend/app/routers/queue.py` + `queue_service.py`):

- `GET /api/owner/queue`
- `PATCH /api/owner/salon/live-status` (`open` | `busy` | `closed`)
- `POST /api/owner/queue/walk-in`
- `POST /api/owner/queue/{id}/start|done|extend|no-show|undo-no-show|collect`

**UI:** `frontend/app/owner/desk/index.tsx` — Open/Busy/Closed, large queue cards (Start / Done), Walk-in FAB, Collect money, 12s poll. Money tab unchanged.

**Test:**

```bash
cd backend && python -m unittest tests.test_owner_queue tests.test_wait_time -q
```

Owner desk: Open → Walk-in → Start → Done → Got money.

## Phase 4 — Customer join + wait badges

**APIs**

- `GET /api/salons` / `GET /api/salons/{id}` — include `wait` badge payload from `wait_cache`
- `GET /api/salons/{id}/queue` — public counts + wait
- `POST /api/queue/join` — guest name/phone (local until OTP)
- `GET /api/queue/mine` — tracking payload with position
- `POST /api/queue/{id}/cancel` — leave while waiting

**UI**

- Discover wait badges + sort (accepting joins → distance → wait)
- Salon detail: Join Queue / Book for later
- Live tracking: `frontend/app/queue/[id].tsx` (~12s poll)
- Bookings tab shows active queue card

**Test**

```bash
cd backend && python -m unittest tests.test_customer_queue tests.test_owner_queue tests.test_wait_time -q
```

Customer: Discover badge → salon → Join Queue → tracking #N → Leave queue / owner Start→Done.

## Phase 5 — OTP + stubs + automation

**Auth**

- `POST /api/auth/otp/request` · `POST /api/auth/otp/verify`
- Dev/test: fixed `OTP_DEV_FIXED_CODE` (default `123456`); response may include `dev_code`
- Sessions use `auth_method: phone_otp` (works even when guest auth is off)

**Notifications**

- `notification_log` events: `otp_sent`, `queue_joined`, `leave_now`, `your_turn`, `no_show_warning`, `no_show`, `queue_cancelled`, `owner_password_reset`
- Delivery: `app/messaging.py` — `SMS_PROVIDER=stub` (local) or `msg91` (SendOTP with Spalon-generated code). Leave-now / WhatsApp / push still log-only.

**Automation**

- On owner queue / customer track refresh: auto no-show after grace from `estimated_start_at`; leave-now logged once within `NOTIFY_LEAVE_AHEAD_MIN`
- Tracking shows stale + “Head out soon” when applicable

**Test**

```bash
cd backend && python -m unittest tests.test_otp_auth tests.test_queue_automation tests.test_customer_queue tests.test_owner_queue tests.test_wait_time -q
```

Join with OTP → tracking; owner Start logs `your_turn`; past-grace waiting becomes no-show.

## Phase 6 — Live-queue i18n + a11y

**Scope:** Discover wait badges, salon Join Queue / Book for later + join sheet, tracking, owner LIVE QUEUE desk. Money / admin / settings stay English.

**Frontend**

- `frontend/lib/i18n/` — lightweight catalogs (`en` / `hi` / `gu`), `t(key, vars?)`, `useLocale()`, AsyncStorage `spalon_locale`
- `frontend/components/LanguageSwitcher.tsx` — EN · हि · ગુ chips (`radiogroup`)
- Wait floats/pills built from badge + `wait_min` / `people_ahead` via `waitBadge.ts` (API `label` stays English)

**A11y**

- LanguageSwitcher selected state; Discover card labels include wait text; Join / Send code / Verify & join / Leave queue / Open·Busy·Closed / Start·Done·Walk-in use locale labels

### Ship checklist (manual smoke)

1. Discover: switch HI / GU — lede, Near me, float wait, Explore update without full reload
2. Salon: Join queue / Book for later chips + Join sheet (Send code → `123456` local) → tracking in same locale
3. Tracking: status, “You are #N”, Leave queue, stale / head-out banners translated
4. Owner desk: Open / Busy / Closed, Start / Done / Walk-in / Got money / Didn’t come translated; Money tab still English
5. Demo: `SHOW_DEMO_SALONS` + owner.ui account; OTP fixed `123456` + `dev_code` in development
6. `cd frontend && npx tsc --noEmit`; prior backend queue/OTP tests still green

**Out of scope:** app-wide translation, real SMS, offline owner sync
