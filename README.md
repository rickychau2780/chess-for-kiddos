# ♟️ Kid Chess Coach  
A kid‑friendly, AI‑powered chess teaching web app designed for a 6‑year‑old learner.  
Runs entirely in the browser — perfect for an old iPad (iOS 16) with **no App Store**, **no subscriptions**, and **no installation**.

---

## 🌈 What This App Does

Kid Chess Coach helps young children learn chess through:

- **Gentle, simple explanations** powered by Gemini  
- **Hints** that suggest 1–3 moves with kid‑friendly reasons  
- **AI Move** suggestions  
- **Puzzles** (static + AI‑generated)  
- **Colorful, friendly UI** using Chessground  
- **Local Stockfish WASM** for strong evaluation  
- **Zero‑cost hosting** via GitHub Pages  
- **Zero‑cost backend** via Google Cloud Functions (free tier)

The app feels like a native iPad app when added to the Home Screen.

---

## 🏗️ Architecture

### Frontend (GitHub Pages)
- `index.html` — main UI  
- `app.js` — board logic, Gemini calls, Stockfish integration  
- `chessground` — board rendering  
- `chess.js` — rules engine  
- `stockfish.wasm` — local evaluation  
- `puzzles.json` — optional puzzle pack  

### Backend (Google Cloud Functions)
Generate `APP_AUTH_HASH` into `.env` with `node backend/set-auth.js <username> <password>`, then load env vars (`set -a; source .env; set +a`) before deploying:
cd backend/ai-move;gcloud functions deploy ai-move   --runtime=nodejs22   --trigger-http   --allow-unauthenticated --max-instances=2   --set-env-vars=GEMINI_API_KEY=$GEMINI_API_KEY,APP_AUTH_HASH=$APP_AUTH_HASH; cd ../..
cd backend/hint;gcloud functions deploy hint   --runtime=nodejs22   --trigger-http   --allow-unauthenticated --max-instances=2   --set-env-vars=GEMINI_API_KEY=$GEMINI_API_KEY,APP_AUTH_HASH=$APP_AUTH_HASH; cd ../..      
cd backend/puzzle;gcloud functions deploy puzzle   --runtime=nodejs22   --trigger-http   --allow-unauthenticated --max-instances=2   --set-env-vars=GEMINI_API_KEY=$GEMINI_API_KEY,APP_AUTH_HASH=$APP_AUTH_HASH; cd ../.. 
cd backend/teach;gcloud functions deploy teach   --runtime=nodejs22   --trigger-http   --allow-unauthenticated --max-instances=2   --set-env-vars=GEMINI_API_KEY=$GEMINI_API_KEY,APP_AUTH_HASH=$APP_AUTH_HASH; cd ../.. 

Endpoints:
- `POST /teach` — explain position  
- `POST /hint` — suggest moves  
- `POST /ai-move` — choose a move  
- `POST /puzzle` — generate a puzzle  

Powered by:
- `@google/generative-ai`  
- Gemini (Google AI Pro)

---

## 🚀 Getting Started

### 1. Clone the repo
```bash
git clone https://github.com/rickychau2780/chess-for-kiddos
cd chess-for-kiddos
```

### 2. Enable GitHub Pages
GitHub → Settings → Pages →  
Source: `main` branch → `/root`

Your app is now live.

### 3. Add to iPad Home Screen
Safari → Share → **Add to Home Screen**

---

## 🧠 Backend Setup (Google Cloud Functions)

### Install dependencies
```bash
npm install @google/generative-ai
```

### Deploy an endpoint
```bash
gcloud functions deploy teach \
  --runtime=nodejs20 \
  --trigger-http \
  --allow-unauthenticated --max-instances=2 \
  --set-env-vars=GEMINI_API_KEY=YOUR_KEY,APP_AUTH_HASH=YOUR_AUTH_HASH
```

Repeat for:
- `/hint`
- `/ai-move`
- `/puzzle`

---

## 🎨 Kid-Friendly Design Principles

- Short, gentle explanations  
- No negative phrasing (“bad move”, “terrible”)  
- Big buttons, soft colors  
- Simple animations  
- Stars and rewards for puzzles  

---

## 📁 Project Documents

- `[Looks like the result wasn't safe to show. Let's switch things up and try something else!]` — product intent  
- `[Looks like the result wasn't safe to show. Let's switch things up and try something else!]` — technical specification  

---

## 🧩 Future Extensions

- PGN upload → “Explain my whole game”  
- Themed puzzle packs  
- Level progression (stars, badges)  
- Voice teaching mode (Gemini → TTS)  

---

## ❤️ Credits

Built by Ricky for his kiddo.  
Powered by Chessground, Stockfish, and Gemini.