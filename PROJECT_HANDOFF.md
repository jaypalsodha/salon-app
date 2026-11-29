# Spalon: Project Handoff and First-Release Plan

This file is the working handoff for another developer or AI. It records what
exists, what is still a release blocker, and a practical order for continuing.
Treat the code and current production configuration as authoritative if they
change after this file is updated.

## Product at a glance

Spalon is a salon discovery and appointment-booking app, initially aimed at
Gandhinagar, Gujarat. Customers find salons and book a service; salon owners
manage their schedule and listing; the developer/admin onboards salons and
handles exceptional operational work such as refunds.

The visual direction is warm, salon-focused, and mobile-first. CRED/Zomato were
inspiration for polish and information hierarchy, not branding to copy.

## Current state

### Customer app

- Discover supports salon listings, location, categories, favourites, and
  availability, with specialties surfaced on salon cards. Salon profiles show
  service categories and profile facts; booking-pass screens are implemented.
- Customers can view bookings, cancel or reschedule before the appointment
  starts, and rate completed visits.
- Booking records require a customer's name and 10-digit Indian mobile number.
- The latest UI work tightened the Discover header, upgraded empty states, and
  refreshed salon, booking, owner, and admin screens with a shared salon mark.
- A short branded in-app splash is enabled for Expo Go after fonts load. The
  native splash configuration in `frontend/app.json` applies to standalone
  builds; Expo Go does not use that native splash configuration.

### Salon-owner portal

- Owners can edit salon details, location, opening hours, chair count, services
  and prices, photos, team members, and team leave dates. Leave reduces new
  booking capacity; existing assigned visits stay booked and are flagged for
  owner review. Settings use four top tabs: Salon (name/place/chairs/photo),
  Hours, Prices, and Team, with one sticky Save.
- The owner desk is split into **Today** (next-customer chair work) and
  **Money** (`/owner/desk/day-close`: taken, still due, who brought money, past
  days). Today is a calmer chair board: date header, status strip (queue · due /
  Money), one large current visit with Done / Got money / Call, secondary
  actions under More actions, a quieter Later list, and a secondary Walk-in.
  Unpaid finished visits stay on Today until Got money. Empty states and
  successful actions show short feedback. Walk-ins, stylist assignment,
  rescheduling, cancellation, and payment collection remain available.
- Owners can see customer contact details for their bookings. Treat that
  access as sensitive and use it only to fulfil the appointment.
- Owner account closure deactivates the salon, cancels eligible upcoming
  bookings, and places paid cancellations into the manual refund queue.

### Admin portal and backend

- Admins can create email-bound, single-use salon invitations; approve or
  request changes to submitted salons with an owner-visible reason; and record
  completion of manual refunds. The admin overview counts non-demo salon
  profiles, live/pending salons, and owner/admin and customer accounts with
  email on file. Tapping an overview metric opens a paginated, admin-only
  directory with salon locations/status/owner contacts or account names,
  emails, join dates, and available customer phone numbers.
- Online payments are optional and disabled by default. A paid cancellation
  changes to `refund_due`; an operator processes the refund with the provider,
  then records its reference in the operations dashboard. The app does not issue refunds.
- Production configuration rejects demo data, in-memory storage, unverified
  customer sign-in, Emergent Google sign-in, public salon self-registration,
  automatic salon approval, wildcard CORS, insecure public URLs, and weak
  secrets.
- Local development uses a memory database and demo configuration from
  `backend/.env.example`. The ignored `backend/.env` is local-only and must
  never be copied into documentation, committed, or used in production.

### Known gaps from the implementation review

- Public customer sign-in is not ready: production blocks the current
  unverified phone and Emergent Google flows. Until a verified OTP (or other)
  sign-in method is integrated and configured, production customers cannot
  book. Local development may still enable unverified guest booking.
- Pay-at-salon is the default payment promise when Razorpay is disabled. Booking
  confirmation and the booking pass state this clearly, and note that SMS/email
  reminders are not sent yet.
- Privacy, terms, cancellation, and support screens are in the app. Support uses
  a dedicated email from `SUPPORT_EMAIL`. Customers can submit in-app support or
  privacy requests; admins can resolve them from the operations dashboard.
  Signed-in customers can soft-delete their account from My bookings.
- `GET /health` and `GET /ready` are available for monitoring. Operator steps
  for hosting, secrets, backups/restore, and monitoring live in
  `PRODUCTION_OPS.md`. Store builds and real-salon verification remain open.
- There is no automated booking notification sender, full admin action/audit
  history, invite-management screen, directory search/export, or trend/revenue
  analytics. Email counts are account counts, split between owners/admins and
  customers; they are not a deduplicated count of unique addresses.
- The owner dashboard provides useful daily operations, but not password reset
  or owner-facing performance reports beyond daily totals.
- Current backend tests cover configuration/auth gates, admin workflow, support
  requests, and customer account deletion. Add more focused booking and
  retention tests as those flows change.
- The working tree may contain uncommitted UI, backend, and admin workflow work.
  Check `git status --short` before editing; preserve those changes.

## First-release scope

### Must be true before accepting public bookings

1. **Verified customer sign-in.** MSG91 adapter is wired (`SMS_PROVIDER=msg91`);
   founder steps are in `docs/MSG91_SETUP.md`. Live credentials, DLT-approved
   `##OTP##` template, and handset smoke (`scripts/smoke_msg91.py`) are still
   required before public booking. Do not turn on unverified guest sessions in
   production as a shortcut.
2. **Choose the payment promise.** A limited launch can use "pay at salon" if
   that is clearly shown before confirmation and in the booking details. Keep
   online payments off until Razorpay keys, webhook secret, webhook delivery,
   reconciliation, and refund handling have been tested end to end.
3. **Publish customer-facing policies and support contact.** Provide reviewed
   privacy, terms, cancellation/refund, and support information. Choose a
   dedicated support email and/or business phone/WhatsApp channel; do not
   publish a developer's personal number by default.
4. **Support account/data requests.** Define how customers can request access,
   correction, or deletion of their personal data, and implement an in-app
   deletion/request path appropriate for the chosen sign-in method and app
   store requirements. The owner soft-delete flow is not a substitute for
   customer account deletion.
5. **Production operations.** Deploy the API and MongoDB with HTTPS, production
   secrets, explicit CORS origins, database backups and a tested restore,
   error/uptime monitoring, and an incident contact. Add a health/readiness
   check before relying on uptime monitoring. Never deploy with demo seeding
   or local credentials enabled.
6. **Real-salon verification and end-to-end testing.** Verify every launch
   listing, prices, hours, location, and owner contact. Test booking,
   cancellations, rescheduling, sold-out slots, owner walk-ins, account
   closure, and payment/refund cases on real devices and the production-like
   environment.
7. **Reliable booking communication.** Customers must be able to confirm the
   booking reference, time, salon, payment expectation, and cancellation
   instructions. Until automated email/SMS/push is ready, explicitly define
   the manual fallback and do not imply that reminders are sent.

### Strongly recommended for a small v1

- Add a minimal, searchable admin workflow for booking reference, refund
  state, salon review status, and outstanding support cases. Restrict access
  and log sensitive admin actions.
- Provide an operational export with a date range and only necessary fields
  (for example, booking reference, appointment time, salon, status, amount,
  payment/refund state). Avoid unrestricted database dumps and unnecessary
  customer phone exports.
- Establish an owner onboarding and invitation-delivery process, including
  what to do if an invite expires or an owner cannot sign in.
- Provide a way to contact support from a booking and from the owner portal.

### Can wait until after launch

- A full ticketing/CRM platform, automated refunds, loyalty/rewards,
  promotional campaigns, advanced business intelligence, and complex
  multi-role staff accounts.
- Rich customer profiles or broad analytics that are not needed to complete
  bookings and resolve support cases.
- Automated reminders can follow a small pilot if the manual fallback is
  documented and operationally manageable.

Keep v1 deliberately small: discovery, verified booking, clear payment terms,
owner schedule operations, salon approval, a real support contact, and a safe
way to resolve refunds and data requests.

## Support and operating procedure

Start with one monitored support channel (dedicated email is simplest) and,
optionally, a dedicated business messaging/phone channel. Publish the channel,
operating hours, and an honest response-time expectation in the app and on the
public website.

For each case, record only a case ID, booking reference, category, owner,
status, and timestamps in an access-controlled tracker. Ask for the booking
reference first; verify identity before discussing booking details. Do not ask
customers to send OTPs, passwords, or full payment credentials. Keep customer
names and phone numbers out of public issue trackers and routine logs.

Suggested v1 categories:

- Booking not found, wrong time, or salon cannot honour the booking
- Cancellation, payment, or refund follow-up
- Incorrect salon listing, price, or hours
- Sign-in/account or privacy/deletion request
- Salon owner onboarding or dashboard access

Escalate safety, suspected account takeover, exposed personal data, and payment
disputes directly to the developer/operator. For a refund, verify the booking
and payment, process it in the payment provider, record the provider reference
in Spalon, then tell the customer through the verified support channel.

## Data to operate the service

The app handles account identifiers and contact data, booking details, salon
and service information, and payment/refund state. Salon owners see customer
contact information for their bookings; admins see customer information in
refund operations. Apply least-privilege access, use HTTPS, protect database
backups, avoid logging phone numbers/tokens, and define retention before public
launch.

Start with only the operational measures needed to run v1:

- Number of bookings created, completed, cancelled, and marked no-show
- Active/approved salons and listing corrections outstanding
- Payment collection and refunds due/completed
- Support cases by category, age, and resolution time
- Authentication, API error, and availability trends

These are operational metrics, not a reason to collect more customer data.
Define who can see each report and how long source records are retained.

## Architecture and useful files

- `frontend/`: Expo SDK 58, React Native, Expo Router. Customer tabs are under
  `frontend/app/(tabs)/`; booking and salon screens are under `frontend/app/`;
  owner/admin screens are under `frontend/app/owner/`.
- `backend/`: FastAPI API with MongoDB/Motor; local development can use the
  in-memory database. Routers are in `backend/app/routers/`.
- `backend/app/config.py`: feature gates and production validation.
- `backend/app/routers/auth.py`: customer and owner authentication gates.
- `backend/app/routers/bookings.py`: customer booking, cancellation,
  rescheduling, and rating flows.
- `backend/app/routers/owner.py`: owner profile, salon, bookings, and account
  operations.
- `backend/app/routers/admin.py`: salon invites/review and manual refunds.
- `backend/app/admin_cli.py`: production admin provisioning.
- `backend/tests/`: current configuration, auth-gate, and admin-workflow tests.
- `README.md`: setup and current operational notes. Read it alongside this
  handoff; keep shared setup instructions in sync.
- `PRODUCTION_OPS.md`: production deploy, `/health`/`/ready` monitoring,
  backups, support inbox, and owner-desk smoke (OTP still deferred).

## Local development and validation

### Backend

```bash
cd backend
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

In the local-only `backend/.env`, use unique development credentials and
development settings. Do not reuse those values in a deployed environment.
The local example enables demo data and insecure development-only auth
conveniences; that is intentional for local testing only.

Run the current backend tests:

```bash
cd backend
source venv/bin/activate
python -m unittest discover -s tests -v
```

### Expo Go

```bash
cd frontend
npm install --legacy-peer-deps
npx expo start --clear
```

For a physical iPhone, put it and the computer on the same Wi-Fi, set
`EXPO_PUBLIC_API_URL` in the ignored `frontend/.env` to the computer's LAN
address (for example, `http://<computer-lan-ip>:8000`), restart Expo, and scan
the QR code with Expo Go. Reload the project after frontend changes. If Metro
is disconnected, restart the Expo command above.

Type-check the frontend with:

```bash
cd frontend
npx tsc --noEmit
```

The current development machine did not have Xcode or Android SDK/ADB
configured, so local native builds were unavailable. Expo Go testing does not
require a local native build; store builds still need configured EAS profiles,
bundle/application identifiers, signing, and store assets.

## Production setup reminders

- Set `ENVIRONMENT=production`, a remote MongoDB URL/database, a unique private
  JWT secret of at least 32 characters, explicit HTTPS CORS origins, and an
  HTTPS public API URL.
- Keep demo salons, in-memory storage, unverified guest auth, Emergent Google
  auth, open salon signup, and automatic approval disabled.
- Keep Razorpay disabled unless all required credentials and the webhook
  secret are configured and tested.
- Provision the first admin only against the production database:

  ```bash
  cd backend
  ENVIRONMENT=production python -m app.admin_cli create-admin
  ```

  The command prompts for credentials without echoing the password.
- Never paste secrets into this file, tickets, chats, screenshots, or commits.

## Ordered next actions

1. Preserve and inspect the current worktree; run the backend tests and
   frontend type-check before making further changes.
2. Choose and integrate the verified customer sign-in provider (OTP deferred
   from the latest handoff work). Keep public booking disabled in production
   until that is live.
3. Point `SUPPORT_EMAIL` at a monitored mailbox and review the in-app policy
   copy with a lawyer or trusted reviewer before public launch.
4. Add an auditable admin action trail and stronger support-case search.
5. Follow `PRODUCTION_OPS.md` for hosting, secrets, backups/restore, monitoring
   against `/health` and `/ready`, and an incident procedure.
6. Onboard and verify a small set of real salons; run the full customer,
   owner, admin, refund, and support scenarios before widening access.
7. Only then prepare store builds and invite the public.

When handing this project to another tool or developer, start by reading this
file and `README.md`, then inspect `git status --short`. Do not reset or discard
the existing worktree changes.
