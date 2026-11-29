# MSG91 OTP setup (Spalon)

Founder guide to turn on **real SMS OTP** for customer Join Queue / Book for later / Bookings sign-in.

Related code: `backend/app/messaging.py`, `backend/app/otp.py`, `backend/app/config.py`.  
Ops: `PRODUCTION_OPS.md` · Pilot: `docs/PILOT_LAUNCH.md` · Smoke: `scripts/smoke_msg91.py`.

**Rule:** Keep `ALLOW_UNVERIFIED_GUEST_AUTH=false` in production. Never use stub `123456` or unverified guest auth as a public-booking shortcut.

---

## What Spalon already does

- Spalon **generates and verifies** the OTP (hashed challenge in Mongo).
- MSG91 only **delivers** the same code via SendOTP (`POST https://control.msg91.com/api/v5/otp` with `otp=`).
- Local default: `SMS_PROVIDER=stub` + `OTP_DEV_FIXED_CODE=123456` (no SMS).
- Production with `OTP_AUTH_ENABLED=true` **requires** `SMS_PROVIDER=msg91` + keys and an empty `OTP_DEV_FIXED_CODE`.

---

## 1. Create an MSG91 account

1. Sign up at [msg91.com](https://msg91.com) (India business details).
2. Complete KYC / company verification if prompted.
3. Open **Dashboard → Authkey** (or Settings → API) and copy the **auth key**.  
   Store it in your host secrets manager — do not commit it or paste it into chat if avoidable.

---

## 2. India DLT + sender (required for India SMS)

Indian SMS needs **DLT** (Distributed Ledger Technology) registration:

1. Register as an enterprise on a DLT portal (Jio / Airtel / Vi / BSNL — pick one your operator supports).
2. Register a **Header / Sender ID** (6 alphabetic chars, e.g. `SPALON`).
3. Register a **content template** that matches the SMS body you will use in MSG91.  
   On DLT, variables look like `{#var#}`. On MSG91 OTP templates, the OTP placeholder is `##OTP##`.
4. Wait for DLT approval (often hours to a few days).
5. In MSG91, attach the approved **DLT Template ID** / header to your OTP template when the dashboard asks for it.

Without an approved DLT template + header, SendOTP may accept the API call but phones will not receive the SMS.

---

## 3. Create the OTP template in MSG91

1. MSG91 Dashboard → **OTP** (or **Templates**) → **Add template**.
2. Body must include the exact placeholder **`##OTP##`**. Example:

   ```
   Your Spalon code is ##OTP##. Valid for 5 minutes. Do not share.
   ```

3. Choose route / sender linked to your approved DLT header.
4. Submit for approval; wait until status is **Approved**.
5. Copy the **Template ID** shown after create/approve — that is `MSG91_OTP_TEMPLATE_ID`.

Docs: [Create OTP template](https://msg91.com/help/sendotp/where-to-find-the-sendotp-api-how-to-get-template-id).

---

## 4. Put credentials in env (never commit)

### Local try (optional)

In ignored `backend/.env` (not `.env.example`):

```bash
SMS_PROVIDER=msg91
MSG91_AUTH_KEY=your-auth-key
MSG91_OTP_TEMPLATE_ID=your-template-id
SMS_COUNTRY_CODE=91
OTP_AUTH_ENABLED=true
OTP_DEV_FIXED_CODE=
```

Restart uvicorn. Config validation fails fast if `SMS_PROVIDER=msg91` without both keys.

### Production / staging host

```bash
OTP_AUTH_ENABLED=true
OTP_DEV_FIXED_CODE=
SMS_PROVIDER=msg91
MSG91_AUTH_KEY=...
MSG91_OTP_TEMPLATE_ID=...
SMS_COUNTRY_CODE=91
ALLOW_UNVERIFIED_GUEST_AUTH=false
```

Validate without starting the server:

```bash
cd backend
ENVIRONMENT=production \
  MONGO_URL='mongodb+srv://…' \
  JWT_SECRET='…32+ chars…' \
  PUBLIC_BASE_URL='https://api.example.com' \
  CORS_ORIGINS='https://app.example.com' \
  OTP_AUTH_ENABLED=true OTP_DEV_FIXED_CODE= \
  SMS_PROVIDER=msg91 \
  MSG91_AUTH_KEY='…' MSG91_OTP_TEMPLATE_ID='…' \
  python -c "from app.config import settings; print('ok', settings.SMS_PROVIDER)"
```

---

## 5. Smoke before flipping public booking

### A. Provider-only smoke (sends one real SMS)

```bash
cd backend
export MSG91_AUTH_KEY='…'
export MSG91_OTP_TEMPLATE_ID='…'
export SMS_COUNTRY_CODE=91
# Phone: 10-digit Indian mobile
python3 ../scripts/smoke_msg91.py --phone 98XXXXXXXX
```

Exit 0 means MSG91 accepted the send. Check the handset for the code.  
The script does **not** print your auth key.

### B. App path smoke

1. Confirm `GET /api/config` shows `otp_auth_enabled: true`, `sms_provider: "msg91"`, `sms_ready: true`, `guest_booking_enabled: false`.
2. On a real phone (Expo Go or build): Discover → salon → **Send code** → enter SMS → Join Queue / Book.
3. Repeat from Bookings tab sign-in.
4. Wrong code / expired code should fail; a second request should send a new SMS.

---

## 6. Go-live checklist

- [ ] MSG91 account + KYC done  
- [ ] DLT entity + sender header approved  
- [ ] MSG91 OTP template with `##OTP##` approved; Template ID copied  
- [ ] Auth key + template ID in **host secrets** (not git)  
- [ ] `SMS_PROVIDER=msg91`, `OTP_AUTH_ENABLED=true`, `OTP_DEV_FIXED_CODE` empty  
- [ ] `ALLOW_UNVERIFIED_GUEST_AUTH=false`  
- [ ] `scripts/smoke_msg91.py` OK on a founder handset  
- [ ] In-app Send code → SMS → verify on Join and Bookings  
- [ ] Wallet / balance alerts set in MSG91 so OTP does not silently fail  

---

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| API 503 on OTP request | MSG91 error or missing keys; check API logs / `notification_log` status |
| Config ValidationError on boot | `msg91` without keys, or production OTP with stub / fixed code |
| HTTP 200 but no SMS | DLT template / header mismatch; sender not approved; low MSG91 balance |
| `type: error` from MSG91 | Invalid template_id, authkey, or mobile format (need `91` + 10 digits) |
| Code works in stub, fails live | Left `OTP_DEV_FIXED_CODE` set; must be empty when using real SMS |

---

## What to send the developer (when ready)

Reply with (prefer host secret store over chat):

1. Confirmation that DLT + OTP template are **Approved**  
2. That `MSG91_AUTH_KEY` and `MSG91_OTP_TEMPLATE_ID` are set on the API host  
3. A test phone number for one verification round  

Do not commit secrets. Rotate the auth key if it was ever pasted into chat or a ticket.
