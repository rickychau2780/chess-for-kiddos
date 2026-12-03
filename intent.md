# Kid Chess Coach – Intent

## 1. Vision

Build a **kid‑friendly chess coach** that runs as a **free web app** on an old iPad (iOS 16), using:

- **Chessground + Chess.js** for the board and rules
- **Stockfish WASM** for strong, local evaluation
- **Gemini (via Google AI Pro + Antigravity)** for teaching, hints, and puzzle generation
- **Google Cloud Functions (free tier)** for AI endpoints
- **GitHub Pages** for static hosting

The app should feel like a gentle coach for a **6‑year‑old**, focusing on learning, fun, and confidence—not just winning.

---

## 2. Primary User Intents

### 2.1 Child (6‑year‑old)

- **Learn basic chess ideas** in simple language  
- **Play around with the board** without fear of “doing it wrong”  
- **Solve small puzzles** and feel proud (stars, badges)  
- **Ask for help** (“Teach Me”, “Hint”) and get friendly guidance  
- **See fun visuals** (colors, animations, simple icons)  

### 2.2 Parent (you, ricky)

- **Run the app on an old iPad** with no App Store, no subscriptions  
- **Trust the explanations** to be age‑appropriate and safe  
- **Use puzzles and teaching mode** as a structured learning tool  
- **Avoid complex setup**—just open Safari and add to Home Screen  
- **Extend the app over time** (more puzzles, more teaching modes)  

---

## 3. Product Goals

1. **Kid‑first experience**  
   - Simple UI, big buttons, gentle colors  
   - Short, encouraging messages  
   - No ads, no dark patterns  

2. **Teaching & analysis**  
   - Explain positions in kid language  
   - Offer 1–3 suggested moves with reasons  
   - Use Stockfish for evaluation, Gemini for explanation  

3. **Puzzle mode**  
   - Predefined puzzles (JSON)  
   - AI‑generated puzzles (Gemini)  
   - Progress tracking (stars, levels)  

4. **Zero‑cost, low‑friction deployment**  
   - Frontend on GitHub Pages  
   - Backend on Google Cloud Functions (free tier)  
   - No Apple developer account, no App Store  

5. **Extensibility**  
   - Easy to add new endpoints (e.g., “Explain my game”)  
   - Easy to add new puzzle sets  
   - Easy to tweak prompts and teaching style  

---

## 4. Constraints

- **Device:** Old iPad, iOS 16, Safari  
- **No native app store deployment**  
- **No paid hosting** beyond existing Google AI Pro  
- **Latency:** Teaching calls should feel responsive (<2–3s ideal)  
- **Safety:** Explanations must be kid‑appropriate, non‑toxic, non‑competitive in a harsh way  

---

## 5. Success Criteria

- Child can:
  - Make moves easily on the board  
  - Tap “Teach Me” and understand the explanation  
  - Solve simple puzzles and earn stars  

- Parent can:
  - Open the app via Safari and Add to Home Screen  
  - See teaching and hints powered by Gemini  
  - Add or adjust puzzles without touching backend  

- System:
  - Runs smoothly on iPad  
  - Uses free tiers (GitHub Pages + Cloud Functions)  
  - Keeps architecture simple and maintainable  
