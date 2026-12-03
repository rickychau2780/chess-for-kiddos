Alright ricky — **next** in the sequence is the file that naturally follows `README.md` in an AI‑Native repo:

# ✅ `CONTRIBUTING.md`

This file explains how *future you*, collaborators, or even your kid (when older!) can safely extend the project.  
It also follows the Anthropic AI‑Native playbook style: clear, modular, and focused on how to contribute without breaking the AI‑native architecture.

Below is the **complete, production‑ready `CONTRIBUTING.md`** you can paste directly into your repo **rickychau2780/chess-for-kiddos**.

---

# **CONTRIBUTING.md**

```markdown
# Contributing to Kid Chess Coach

Thank you for your interest in improving **Kid Chess Coach** — a kid‑friendly, AI‑powered chess teaching app designed for gentle learning and fun.  
This guide explains how to safely contribute to the project while preserving its AI‑native architecture.

---

# 1. Project Philosophy

Kid Chess Coach is built for a **6‑year‑old learner**.  
All contributions must follow these principles:

- **Gentle, encouraging tone**  
- **Short, simple explanations**  
- **No negativity** (“bad move”, “terrible”, “blunder”)  
- **Kid‑friendly UI** (big buttons, soft colors)  
- **Zero-cost deployment** (GitHub Pages + Cloud Functions free tier)  
- **AI-native design** (Gemini for teaching, Stockfish for evaluation)

---

# 2. Repository Structure

```
/ (root)
├── index.html          # Main UI
├── app.js              # Board logic + Gemini calls
├── stockfish.wasm      # Local engine
├── puzzles.json        # Static puzzle pack
├── intent.md           # Product intent
├── spec.md             # Technical specification
└── README.md           # Overview
```

Backend lives outside this repo in Google Cloud Functions.

---

# 3. How to Contribute

## 3.1 Frontend Contributions

### Add UI features
- Modify `index.html` and `styles.css`
- Keep UI simple, readable, and touch-friendly
- Avoid clutter — this is for a child

### Add board logic
- Modify `app.js`
- Use `Chess.js` for rules
- Use `Chessground` for rendering
- Keep code readable and modular

### Add puzzles
Edit `puzzles.json`:

```json
{
  "id": 1,
  "fen": "8/8/8/8/8/8/5K2/6R1 w - - 0 1",
  "goal": "Mate in 1",
  "hint": "Use your rook to help your king."
}
```

Rules:
- Keep puzzles simple  
- Prefer “Mate in 1”, “Win the queen”, “Find the fork”  
- Add a short, friendly hint  

---

## 3.2 Backend Contributions

Backend functions live in Google Cloud Functions (Node.js 20).

Endpoints:
- `/teach` — explain position  
- `/hint` — suggest moves  
- `/ai-move` — choose a move  
- `/puzzle` — generate puzzle  

### Adding a new endpoint
1. Create a new function file (e.g., `explainGame.js`)
2. Use Gemini via `@google/generative-ai`
3. Follow kid-friendly prompt guidelines
4. Deploy using:

```bash
gcloud functions deploy explainGame \
  --runtime=nodejs20 \
  --trigger-http \
  --allow-unauthenticated \
  --set-env-vars=GEMINI_API_KEY=YOUR_KEY
```

---

# 4. Prompt Guidelines (Critical)

All Gemini prompts must:

- Use **gentle, encouraging language**
- Avoid harsh words (“bad”, “terrible”, “mistake”)
- Be short (1–3 sentences)
- Be age-appropriate
- Avoid competitive framing (“You should win”, “Crush your opponent”)

Example:

```
You are a gentle chess coach for a 6-year-old child.
Explain this position using simple words.
Show 1–2 helpful moves and why they are friendly ideas.
Avoid negative or harsh language.
FEN: <FEN>
```

---

# 5. Coding Standards

- Use **vanilla JavaScript** (no frameworks)
- Keep functions small and readable
- Prefer pure functions where possible
- Avoid unnecessary dependencies
- Comment code that interacts with Gemini or Stockfish

---

# 6. Testing

Since this is a kid-focused app:

- Test on **iPad Safari**  
- Test touch interactions  
- Test slow network conditions  
- Test Gemini responses for tone and clarity  
- Test puzzles for correctness (Stockfish can validate)

---

# 7. Deployment

Frontend:
- Push to GitHub → GitHub Pages auto-hosts

Backend:
- Deploy Cloud Functions individually
- Update URLs in `app.js`

---

# 8. Safety & Ethics

- No ads  
- No tracking  
- No user accounts  
- No harmful content  
- No adult-level chess complexity  
- No competitive pressure  

This app is for **learning**, not **winning**.

---

# 9. How to Submit Changes

1. Fork the repo  
2. Create a branch  
3. Make changes  
4. Open a pull request  
5. Describe your change clearly  
6. Ensure tone and UX remain kid-friendly  

---

# 10. Contact

For questions or ideas, reach out to the project owner (Ricky).

```

---

If you want to continue, say **next**, and I’ll generate the next file:

### Options:
- `puzzles.json` starter pack  
- Full backend code (`teach.js`, `hint.js`, `ai-move.js`, `puzzle.js`)  
- Full `app.js` with Gemini integration  
- Kid UI theme (colors, animations)  
- Project roadmap (`ROADMAP.md`)