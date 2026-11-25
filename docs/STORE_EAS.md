# Store and EAS prep

Fill this before `eas build` / store submission. **SMS OTP go-live is separate**
(see `PRODUCTION_OPS.md`).

## Identifiers (confirm once — hard to change later)

| Platform | Field | Current placeholder |
| --- | --- | --- |
| iOS | Bundle identifier | `app.spalon.strandlive` |
| Android | Application ID | `app.spalon.strandlive` |
| Expo | slug | `strandlive` |
| Display name | Spalon | Spalon |

Change placeholders in `frontend/app.json` and `frontend/eas.json` if you
prefer another permanent ID (for example a company domain reverse-DNS).

## EAS project

1. Install EAS CLI: `npm i -g eas-cli`
2. From `frontend/`: `eas login` then `eas init` (links Expo project id into `app.json`)
3. Profiles in `eas.json`:
   - `development` — Dev Client / internal
   - `preview` — internal distribution APK/IPA
   - `production` — store builds
4. Set production API URL for builds, for example:
   - EAS secret `EXPO_PUBLIC_API_URL=https://api.example.com`
   - Or `app.config` / eas env per profile

## Store listing checklist

### Both stores
- [ ] App name: Spalon
- [ ] Short + full description (EN; optional HI/GU store text later)
- [ ] Support URL or email (`SUPPORT_EMAIL`)
- [ ] Privacy policy URL (host `/legal/privacy` or a static mirror)
- [ ] Screenshots: Discover, salon detail, Today desk, Money
- [ ] Age rating / content questionnaire completed
- [ ] Pay-at-salon promise accurate; no claim of SMS reminders until SMS is live

### Apple
- [ ] Apple Developer account + App Store Connect app
- [ ] Bundle ID matches `ios.bundleIdentifier`
- [ ] Location permission string reviewed
- [ ] Account deletion path documented (in-app soft-delete exists)

### Google Play
- [ ] Play Console app + signing key
- [ ] Application ID matches `android.package`
- [ ] Data safety form (phone, location, support messages)
- [ ] Target API level per current Play policy

## Build commands (after `eas init`)

```bash
cd frontend
eas build --profile preview --platform android
eas build --profile production --platform all
eas submit --profile production --platform ios
eas submit --profile production --platform android
```

## Do not submit until

- Production API deployed with `EXPECT_PRODUCTION=1` smoke green
- Guest auth off; public booking off until MSG91 SMS is enabled
- Real-salon listing checklist done (`docs/E2E_SMOKE.md`)
- Policies + Support reviewed
