# **spec.md**

```markdown
# Kid Chess Coach – Technical Specification
Version: v1.0  
Owner: Ricky  
Repo: rickychau2780/chess-for-kiddos  
Architecture: AI‑Native Web App + Serverless Backend

---

# 1. System Overview

Kid Chess Coach is a **web‑based chess teaching app** designed for a **6‑year‑old learner**, running smoothly on an **old iPad (iOS 16)** with **no App Store deployment** and **no subscription fees**.

The system combines:

- **Chessground** – high‑quality board UI  
- **Chess.js** – rules engine  
- **Stockfish WASM** – local evaluation  
- **Gemini (Google AI Pro)** – teaching, hints, puzzle generation  
- **Google Cloud Functions** – serverless backend  
- **GitHub Pages** – free static hosting  

The app behaves like a native iPad app via **Safari → Add to Home Screen**.

---

# 2. Goals & Non‑Goals

## 2.1 Goals
- Provide **kid‑friendly chess teaching** using Gemini.
- Support **puzzles**, **hints**, **AI move suggestions**, and **explanations**.
- Run entirely in the browser with **no installation**.
- Use **free-tier backend** and **free static hosting**.
- Keep architecture simple, maintainable, and extensible.

## 2.2 Non‑Goals
- No App Store distribution.
- No multiplayer or accounts.
- No heavy backend infrastructure.
- No adult‑level analysis or long explanations.

---

# 3. Architecture Diagram (Text)

```
+---------------------------+
|        iPad Safari        |
|  (Kid Chess Web App)      |
|                           |
|  - Chessground UI         |
|  - Chess.js rules         |
|  - Stockfish WASM         |
|  - Gemini API calls       |
+-------------+-------------+
              |
              | HTTPS (JSON)
              v
+---------------------------+
| Google Cloud Functions    |
| (Serverless Backend)      |
|                           |
|  /teach   -> Gemini       |
|  /hint    -> Gemini       |
|  /ai-move -> Gemini       |
|  /puzzle  -> Gemini       |
+-------------+-------------+
              |
              v
+---------------------------+
|   Google AI Pro (Gemini)  |
+---------------------------+

Static hosting:
GitHub Pages → index.html, app.js, stockfish.wasm, puzzles.json
```

---

# 4. Frontend Specification

## 4.1 Technologies
- **HTML/CSS/JS**
- **Chessground** (board rendering)
- **Chess.js** (rules + FEN)
- **Stockfish WASM** (local engine)
- **Fetch API** (Gemini backend calls)

## 4.2 File Structure

```
/ (root)
├── index.html
├── app.js
├── stockfish.wasm
├── puzzles.json
└── styles.css (optional)
```

## 4.3 Core Components

### 4.3.1 Board
- Rendered via Chessground.
- Orientation toggle.
- Legal moves computed via Chess.js.
- Highlights: last move, check, selected piece.

### 4.3.2 Game Logic
- `Chess()` instance manages:
  - legality
  - check/checkmate
  - FEN
  - move history

### 4.3.3 Stockfish WASM
- Loaded asynchronously.
- Used for:
  - evaluation
  - validating AI moves (optional)
  - puzzle difficulty scoring (optional)

### 4.3.4 Teaching UI
Buttons:
- **New Game**
- **Flip Board**
- **Hint**
- **Teach Me**
- **AI Move**

Displays:
- `#status` – whose turn, check, game over
- `#teachOutput` – explanations, hints, puzzle instructions

---

# 5. Backend Specification (Google Cloud Functions)

## 5.1 Runtime
- Node.js 20  
- HTTP-triggered functions  
- `@google/generative-ai` SDK  

## 5.2 Environment Variables
```
GEMINI_API_KEY=<your key>
```

## 5.3 Endpoints

### 5.3.1 POST /teach
**Purpose:** Explain the position in kid-friendly language.

**Request:**
```json
{ "fen": "<FEN>" }
```

**Prompt:**
```
You are a gentle chess coach for a 6-year-old child.
Explain the position using simple words.
Show 1–2 good moves and why they help.
Avoid harsh or negative language.
FEN: <FEN>
```

**Response:**
```json
{ "explanation": "..." }
```

---

### 5.3.2 POST /hint
**Purpose:** Provide 1–3 possible moves with simple reasons.

**Request:**
```json
{ "fen": "<FEN>" }
```

**Prompt:**
```
From this position (FEN: <FEN>), give 3 possible moves for the side to move.
Explain each move in one short sentence suitable for a 6-year-old.
Keep it simple and encouraging.
```

**Response:**
```json
{ "hints": "..." }
```

---

### 5.3.3 POST /ai-move
**Purpose:** Choose a move for the AI.

**Request:**
```json
{ "fen": "<FEN>" }
```

**Prompt:**
```
From this position (FEN: <FEN>), choose one good move for the side to move.
Return ONLY the move in UCI format (e.g., "e2e4").
No explanation.
```

**Response:**
```json
{ "move": "e2e4" }
```

---

### 5.3.4 POST /puzzle (optional)
**Purpose:** Generate a kid-friendly puzzle.

**Request:**
```json
{ "level": "easy" }
```

**Prompt:**
```
Create a simple chess puzzle appropriate for a 6-year-old.
Return JSON with:
- fen
- goal
- hint
```

**Response:**
```json
{
  "fen": "...",
  "goal": "Mate in 1",
  "hint": "Use your rook to help your king."
}
```

---

# 6. Hosting & Deployment

## 6.1 Frontend – GitHub Pages
- Push repo to GitHub.
- Enable Pages → main branch → root.
- URL becomes your app link.
- iPad: Safari → Add to Home Screen.

## 6.2 Backend – Google Cloud Functions
Deploy example:

```bash
gcloud functions deploy teach \
  --runtime=nodejs20 \
  --trigger-http \
  --allow-unauthenticated \
  --set-env-vars=GEMINI_API_KEY=YOUR_KEY
```

Repeat for `/hint`, `/ai-move`, `/puzzle`.

---

# 7. Safety & Kid Experience

- Explanations must be:
  - gentle  
  - encouraging  
  - short  
  - non-competitive  
- No ads, no tracking, no accounts.
- No negative phrasing (“bad move”, “terrible”).

---

# 8. Future Extensions

- “Explain my whole game” (PGN upload)
- Themed puzzle packs (Knight Adventures, Rook Helpers)
- Level progression (stars, badges)
- Offline puzzle packs
- Voice teaching mode (Gemini → TTS)

---

# 9. Status

- **Frontend:** v1 ready  
- **Backend:** ready for deployment  
- **Repo:** [https://github.com/rickychau2780/chess-for-kiddos](https://github.com/rickychau2780/chess-for-kiddos)  
- **Next step:** integrate Cloud Functions URLs into `app.js`
```
