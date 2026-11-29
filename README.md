# Spalon

Clean, working version for Expo SDK 58 + FastAPI.

## Backend

```bash
cd backend
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

The local example configuration enables demo salons and the in-memory database.
Demo data is disabled by default in application settings; use the example
environment only for local development.

## Frontend (Expo SDK 58)

```bash
cd frontend
npm install --legacy-peer-deps
npx expo start --clear
```

### On iPhone (Expo Go)

1. Phone and computer on same Wi-Fi.
2. Find your computer IP: `ipconfig getifaddr en0`
3. Create `frontend/.env`:
   ```
   EXPO_PUBLIC_API_URL=http://YOUR_IP:8000
   ```
4. Restart Expo and scan the QR code with Expo Go.

## Features included
- Discover with location, category filters, favourites, availability, and salon specialties
- Salon detail with profile facts, service categories, and Morning/Afternoon/Evening slots
- Booking bottom sheet (name + phone) → booking pass
- Owner login + dashboard (pull to refresh)
- Team leave dates reduce new booking capacity, with existing assigned visits flagged for owner review
- Admin operations dashboard for email-bound salon invites, listing approval, and manual refund records
- Demo data is available only in the local development configuration

## Notes
- No missing asset errors
- Routes fixed
- JSON errors handled
- Compatible with Expo Go SDK 58

## Environment
Copy `backend/.env.example` to `backend/.env` for local development only.
Production must use a remote MongoDB database, a private JWT secret of at least
32 characters, explicit HTTPS CORS origins, and an HTTPS public base URL. The
backend rejects production configuration that enables demo salons, in-memory
storage, unverified customer sign-in, Emergent Google sign-in, open salon
registration, or automatic salon approval. Razorpay is disabled unless
explicitly enabled with API and webhook secrets.

### Salon onboarding and refunds
For local UI testing, put a unique admin email and password (12+ characters)
in your ignored `backend/.env`:

```env
DEV_ADMIN_EMAIL=admin@example.com
DEV_ADMIN_PASSWORD=use-a-unique-local-password
```

Restart the backend, then sign in at the owner login screen. The development
admin is created only for a development/test environment using a local or
in-memory database. If that email already belongs to an owner account, it is
promoted and its password is set from this file while salon data is preserved.
Never use these settings with production or commit the credentials.

For production, create the first administrator from the backend environment
configured for the production database. The command prompts for credentials
without echoing the password:

```bash
cd backend
ENVIRONMENT=production python -m app.admin_cli create-admin
```

Sign in to the owner portal with that administrator account. The operations
dashboard can
create a single-use invitation bound to an email address (14-day expiry by
default), approve submitted salons, and request listing changes with a note
that the owner can read in their dashboard. Admins can also list refunds due.
The admin overview shows non-demo salon totals, live and pending-review counts,
plus owner/admin and customer account counts with email on file. The two email
counts are separate account counts, not a deduplicated list of unique addresses.
Tap any overview card to open its paginated directory. Salon records show their
location, review status, and owner contact; account records show the name, email,
join date, and customer phone number when available.
Customers may cancel or reschedule any time before the appointment starts.
Salon owners may also cancel before the visit starts. Paid cancellations enter
the admin review queue; refunds are **manual**: process them in Razorpay or the
applicable payment provider first, then enter the provider's refund reference
in the operations dashboard. The app only records completion; it does not issue refunds.

## Support, policies, and account requests
The app exposes Privacy, Terms, and Cancellation screens, plus a Support screen
with the dedicated support email from `SUPPORT_EMAIL` (default
`support@spalon.app`). Customers can submit privacy or booking help requests in
the app; admins see open requests on the operations dashboard. Signed-in
customers can delete their account from My bookings. That cancels upcoming
visits and redacts the customer profile.

While OTP sign-in is still pending, local development can keep unverified guest
booking enabled. Production continues to block unverified customer sign-in.

Health checks: `GET /health` for liveness and `GET /ready` for database
readiness. Use these with uptime monitoring before relying on production traffic.

## Gandhinagar public-launch status
Verified phone OTP sign-in is still required before public customer bookings in
production. Online payments stay off until Razorpay credentials and webhook
settings are configured; the default customer promise is pay at salon. Salon
self-registration is invitation-only, with admin-managed invitations and
approval. Refunds require an operator to process them with the payment provider
and record the refund reference in the operations dashboard.

Before release, deploy and monitor the production API/database with backups and
the health/ready checks; complete iOS and Android store configuration
(including the permanent iOS bundle identifier, Android application ID, EAS
build profiles, and store assets); confirm every salon listing is accurate and
approved; and test booking, cancellation, payments, and accessibility on real
devices.

Launch helpers:

- `PRODUCTION_OPS.md` — production env, hosting sketch, monitoring, backups
- `docs/MSG91_SETUP.md` + `scripts/smoke_msg91.py` — real SMS OTP (MSG91) go-live
- `backend/.env.production.example` — closed auth defaults for production
- `docs/E2E_SMOKE.md` + `scripts/smoke_api.py` — API smoke + manual checklists
- `docs/STORE_EAS.md` + `frontend/eas.json` — store / EAS prep
  (`app.spalon.strandlive` bundle/package placeholders)
