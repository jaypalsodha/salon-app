# Spalon pilot launch checklist

Owner/operator runbook to go from **local polish** → **neighbourhood pilot** → **public Discover / stores**.

Related: `PRODUCTION_OPS.md`, `docs/MSG91_SETUP.md`, `docs/E2E_SMOKE.md`,
`docs/STORE_EAS.md`, `docs/marketing/OWNER_ONE_PAGER.md`,
`docs/marketing/CUSTOMER_LANDING.md`.

**Rule:** Do not flip production public booking until real OTP is live and
`ALLOW_UNVERIFIED_GUEST_AUTH=false`. Soft pilot = owners + QR + invite / area only.

---

## Status board (update as you go)

| # | Phase | Status | Owner |
| --- | --- | --- | --- |
| 0 | Ship UX polish to `main` | **Done** (`01b4471`) | Dev |
| 1 | Local API + UI smoke | **Done** 2026-11-29 (API smoke passed; desk + Discover UI checked) | Dev |
| 2 | Pilot checklists + marketing copy in repo | **Done** (this doc + `docs/marketing/`) | Dev |
| 3 | Recruit 5–10 salons in one pocket | **Needs you** | Founder |
| 4 | Soft landing / QR / Instagram for that pocket | **Kit ready** (`docs/marketing/INSTAGRAM_KIT.md` + 4 Reels); claim `@spalon.app`; **host URL TBD** | Founder + Dev |
| 5 | Production host + Mongo + probes | **Needs your host choice** | Founder + Dev |
| 6 | Real OTP (MSG91) + guest auth off | **Wiring + docs ready; needs your MSG91 keys / DLT** (`docs/MSG91_SETUP.md`) | Founder + Dev |
| 7 | EAS / store submit | After pilot weeks | Founder + Dev |
| 8 | Optional first-visit credit promo | After density + OTP | Product |

---

## Phase 0 — Code ship (done)

- [x] Distinct salon photos
- [x] Discover iPhone header above sticky search
- [x] Bookings spacing + signed-out card
- [x] Remove Today “This week” money strip
- [x] Push to `origin/main`

---

## Phase 1 — Smoke before inviting salons

### API

```bash
cd backend && # API already on :8000
OWNER_EMAIL='…' OWNER_PASSWORD='…' BASE_URL='http://127.0.0.1:8000' \
  python3 ../scripts/smoke_api.py
```

- [x] `/health` and `/ready` OK
- [x] Owner login → open → walk-in (`scripts/smoke_api.py` SMOKE PASSED)
- [x] Config flags match local intent (`guest=True otp=True sms=stub`)

### Owner UI (Expo Go or web)

- [x] Today desk loads LIVE QUEUE; Open/Busy/Closed visible; **no “This week” strip**
- [ ] Full chair path on device: Walk-in → Start → Done → Got money (run once on Expo Go)
- [ ] Money: Day Taken/Due + Month calendar on device
- [ ] Salon settings save on device

### Customer UI (local stub OTP only)

- [x] Discover shows For salons + distinct salon photos (web)
- [ ] Join Queue → tracking on Expo Go (`123456` stub)
- [ ] Book for later → Bookings on Expo Go
- [ ] Support / Privacy / Terms open

Record date + who ran it: **smoke=2026-11-29 API+web desk/Discover; device E2E still open**

---

## Phase 2 — Neighbourhood supply (founder)

Target: **one pocket** (e.g. Sargasan / Kudasan), not whole Gandhinagar.

For each salon:

- [ ] Owner account created (invite or admin)
- [ ] Listing: name, address, pin, hours, services, photo
- [ ] Trained: Open / Busy / Closed, Walk-in, Done, Got money
- [ ] Printed QR → salon Spalon page (or Expo link)
- [ ] Uses desk for at least 3 real days

Goal before open Discover marketing: **5–10 live** in that pocket (minimum **3** strong shops).

Use `docs/marketing/OWNER_ONE_PAGER.md` when pitching.

---

## Phase 3 — Soft customer launch (no store required)

- [ ] Publish short landing using `docs/marketing/CUSTOMER_LANDING.md` (Carrd / Notion / simple static host)
- [ ] Instagram / WhatsApp: “Spalon in [area] — see the wait, join the queue”
- [ ] QR at each pilot salon counter
- [ ] Collect waitlist phones for the pocket
- [ ] Keep production OTP off or stub-only until MSG91; prefer owner walk-ins + invite customers

---

## Phase 4 — Production ops

Follow `PRODUCTION_OPS.md`. Fill:

- **host=** _TBD_
- **Mongo=** _TBD_
- **on-call=** _TBD_
- **SUPPORT_EMAIL=** monitored inbox

- [ ] HTTPS API + CORS
- [ ] `SHOW_DEMO_SALONS=false`
- [ ] `ALLOW_UNVERIFIED_GUEST_AUTH=false`
- [ ] Uptime on `/health` + `/ready`
- [ ] Backup + one restore drill
- [ ] First admin via `admin_cli` (no DEV_ADMIN in prod)

---

## Phase 5 — OTP go-live

Adapter + setup guide are in the repo. Follow **`docs/MSG91_SETUP.md`**.

- [ ] MSG91 account + India DLT + sender approved
- [ ] OTP template with `##OTP##` approved; Template ID copied
- [ ] `SMS_PROVIDER=msg91`, secrets in host env (not git / not chat if avoidable)
- [ ] `OTP_AUTH_ENABLED=true`, `OTP_DEV_FIXED_CODE` empty
- [ ] Guest auth stays **false**
- [ ] `python3 scripts/smoke_msg91.py --phone 98XXXXXXXX` OK
- [ ] In-app: Send code → SMS → verify → join / book
- [ ] `/api/config`: `sms_provider=msg91`, `sms_ready=true`

Until keys are live: pilot with stub locally; production customer booking stays invite/owner-assisted.

---

## Phase 6 — Stores

See `docs/STORE_EAS.md`.

- [ ] EAS project + credentials
- [ ] Privacy / support URLs live
- [ ] Screenshots from real pilot salons
- [ ] Submit after ≥1–2 weeks of pilot visits

---

## Phase 7 — Optional promo (later)

First **finished** visit (owner Done) → small next-visit credit. Cap per phone.
Do not launch a cashback wallet before OTP + density.

---

## What we need from you (blocker list)

Reply with these when ready (do not paste live secrets into chat if avoidable — put them in host env):

1. **Pilot pocket name** (e.g. Sargasan) and first 3–5 salon contacts  
2. **Landing host** preference (Carrd / Cloudflare Pages / your domain)  
3. **Production host + Mongo** choice (Fly/Railway/Render/VPS + Atlas)  
4. **Monitored SUPPORT_EMAIL** inbox  
5. For SMS: follow `docs/MSG91_SETUP.md`; put **MSG91** auth key + OTP template ID in host env, then tell us to smoke on a test phone  

6. Apple / Google developer accounts when ready for EAS  

## Decision log

| Date | Decision |
| --- | --- |
| 2026-11-29 | Ship UX polish `01b4471`; pilot = density first, OTP before open public booking; no week strip on Today |
| 2026-11-29 | Added pilot checklist + marketing one-pagers + static `landing.html`; API smoke passed locally |
