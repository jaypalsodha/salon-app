# StrandLive – Production Ready

Clean, working version for Expo SDK 58 + FastAPI.

## Backend

```bash
cd backend
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
export USE_MEMORY_DB=1
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

Demo salons seed automatically. No MongoDB required for testing.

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
- Discover with location, chips, hearts, live free-chair counts
- Salon detail with 7-day date strip + Morning/Afternoon/Evening slots
- Booking bottom sheet (name + phone) → booking pass
- Owner login + dashboard (pull to refresh)
- Demo data seeds automatically

## Notes
- No missing asset errors
- Routes fixed
- JSON errors handled
- Compatible with Expo Go SDK 58

## Environment
Copy `backend/.env.example` if you want real MongoDB or Razorpay later.
