const crypto = require('crypto');
const functions = require('@google-cloud/functions-framework');
const { GoogleGenerativeAI } = require("@google/generative-ai");
const { Chess } = require("chess.js");

const AUTH_SALT = "chess-for-kiddos-v1";

const POKEMON_NAMES = {
  w: {
    p: 'Pichu (Pawn)',
    r: 'Gyarados (Rook)',
    n: 'Rapidash (Knight)',
    b: 'Ralts (Bishop)',
    q: 'Pikachu (Queen)',
    k: 'Raichu (King)',
  },
  b: {
    p: 'Gastly (Pawn)',
    r: 'Onix (Rook)',
    n: 'Zebstrika (Knight)',
    b: 'Mismagius (Bishop)',
    q: 'Haunter (Queen)',
    k: 'Gengar (King)',
  },
};

const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const CENTER_SQUARES = new Set(['d4', 'd5', 'e4', 'e5']);
const ARROW_STYLES = [
  { brush: 'green', label: 'Green' },
  { brush: 'blue', label: 'Blue' },
  { brush: 'yellow', label: 'Yellow' },
];

const PROD_ALLOWED_ORIGINS = ['https://rickychau2780.github.io'];
const LOCAL_ALLOWED_ORIGINS = [
  'http://localhost:8000',
  'http://127.0.0.1:8000',
  'http://localhost:8100',
  'http://127.0.0.1:8100',
];
const AUTH_FAIL_WINDOW_MS = 15 * 60 * 1000;
const AUTH_MAX_FAILURES = 5;
const AUTH_FAIL_DELAY_MS = 400;
const failedAuthByIp = new Map();

function getAllowedOrigins() {
  if (process.env.ALLOWED_ORIGINS) {
    return process.env.ALLOWED_ORIGINS.split(',').map(s => s.trim()).filter(Boolean);
  }
  const isCloud = Boolean(process.env.K_SERVICE || process.env.FUNCTION_TARGET);
  return isCloud ? PROD_ALLOWED_ORIGINS : [...PROD_ALLOWED_ORIGINS, ...LOCAL_ALLOWED_ORIGINS];
}

function applyCors(req, res) {
  const origin = String(req.headers?.origin || '');
  const allowed = getAllowedOrigins();
  if (origin && allowed.includes(origin)) {
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Vary', 'Origin');
  }
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.set('Access-Control-Allow-Headers', 'Content-Type, X-Auth-Token');
  return !origin || allowed.includes(origin);
}

function getClientIp(req) {
  const forwarded = String(req.headers?.['x-forwarded-for'] || '');
  if (forwarded) return forwarded.split(',')[0].trim();
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function getRateLimitRetryAfterSec(ip) {
  const now = Date.now();
  const entry = failedAuthByIp.get(ip);
  if (!entry) return 0;
  if (now - entry.firstFailAt >= AUTH_FAIL_WINDOW_MS) {
    failedAuthByIp.delete(ip);
    return 0;
  }
  if (entry.count >= AUTH_MAX_FAILURES) {
    return Math.max(1, Math.ceil((entry.firstFailAt + AUTH_FAIL_WINDOW_MS - now) / 1000));
  }
  return 0;
}

function recordAuthFailure(ip) {
  const now = Date.now();
  if (failedAuthByIp.size >= 1000) {
    for (const [k, v] of failedAuthByIp.entries()) {
      if (now - v.firstFailAt >= AUTH_FAIL_WINDOW_MS) failedAuthByIp.delete(k);
    }
    if (failedAuthByIp.size >= 1000) failedAuthByIp.clear();
  }
  const entry = failedAuthByIp.get(ip);
  if (!entry || now - entry.firstFailAt >= AUTH_FAIL_WINDOW_MS) {
    failedAuthByIp.set(ip, { count: 1, firstFailAt: now });
  } else {
    entry.count += 1;
  }
}

function getExpectedAuthHash() {
  if (process.env.APP_USERNAME && process.env.APP_PASSWORD) {
    return crypto
      .createHash('sha256')
      .update(`${AUTH_SALT}:${process.env.APP_USERNAME.trim().toLowerCase()}:${process.env.APP_PASSWORD}`)
      .digest('hex');
  }
  return (process.env.APP_AUTH_HASH || '').trim();
}

function isAuthorized(req) {
  const expected = getExpectedAuthHash();
  if (!expected) return false;
  const token = String(req.headers?.['x-auth-token'] || '').trim();
  if (token.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected));
}

async function enforceRequestSecurity(req, res) {
  const originAllowed = applyCors(req, res);
  if (req.method === 'OPTIONS') {
    res.status(originAllowed ? 204 : 403).send('');
    return 'handled';
  }
  if (!originAllowed) {
    res.status(403).json({ error: "Origin not allowed" });
    return 'handled';
  }
  if (req.method !== 'POST') {
    res.status(405).json({ error: "Method not allowed" });
    return 'handled';
  }
  if (!getExpectedAuthHash()) {
    res.status(503).json({ error: "Server auth is not configured" });
    return 'handled';
  }

  const clientIp = getClientIp(req);
  const retryAfter = getRateLimitRetryAfterSec(clientIp);
  if (retryAfter > 0) {
    res.set('Retry-After', String(retryAfter));
    res.status(429).json({ error: "Too many failed attempts. Please try again later." });
    return 'handled';
  }

  if (!isAuthorized(req)) {
    recordAuthFailure(clientIp);
    await new Promise(r => setTimeout(r, AUTH_FAIL_DELAY_MS));
    res.status(401).json({ error: "Unauthorized" });
    return 'handled';
  }

  failedAuthByIp.delete(clientIp);
  if (req.body?.authCheck) {
    res.json({ ok: true });
    return 'handled';
  }
  return 'ok';
}

function evalBoard(chess, color) {
  let score = 0;
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq) continue;
      const val = PIECE_VALUES[sq.type] || 0;
      score += sq.color === color ? val : -val;
    }
  }
  return score;
}

/**
 * Score all legal moves via fast 2-ply evaluation and return the top `limit` moves.
 * @param {Chess} chess
 * @param {number} limit
 */
function rankTopMoves(chess, limit = 3) {
  const side = chess.turn();
  const verboseMoves = chess.moves({ verbose: true });
  const scored = [];

  for (const m of verboseMoves) {
    chess.move(m);
    const givesMate = chess.isCheckmate();
    const givesCheck = !givesMate && chess.inCheck();
    let score;
    if (givesMate) {
      score = 1000;
    } else if (chess.isDraw()) {
      score = 0;
    } else {
      const oppMoves = chess.moves({ verbose: true });
      let worstReply = Infinity;
      for (const om of oppMoves) {
        if (!om.captured && !om.promotion && !om.san.includes('#')) continue;
        chess.move(om);
        const s = chess.isCheckmate() ? -1000 : evalBoard(chess, side);
        chess.undo();
        if (s < worstReply) worstReply = s;
      }
      const base = evalBoard(chess, side);
      score = Math.min(base, worstReply);
      if (CENTER_SQUARES.has(m.to)) score += 0.35;
      if (givesCheck) score += 0.2;
      if (m.piece === 'n' || m.piece === 'b') score += 0.15;
      if (m.flags.includes('k') || m.flags.includes('q')) score += 0.25;
    }
    chess.undo();

    scored.push({ move: m, score, givesMate, givesCheck });
  }

  scored.sort((a, b) => b.score - a.score);
  if (scored.length <= limit) return scored;

  // Prefer variety from distinct pieces when scores are close, while always keeping top tactical moves
  const chosen = [scored[0]];
  const usedFrom = new Set([scored[0].move.from]);

  for (const item of scored.slice(1)) {
    if (chosen.length >= limit) break;
    if (!usedFrom.has(item.move.from) && scored[0].score - item.score <= 2.5) {
      chosen.push(item);
      usedFrom.add(item.move.from);
    }
  }
  for (const item of scored.slice(1)) {
    if (chosen.length >= limit) break;
    if (!chosen.includes(item)) {
      chosen.push(item);
    }
  }
  return chosen;
}

/**
 * Build a deterministic, kid-friendly hint reason using Pokémon names and board squares.
 */
function buildFallbackReason(entry, side) {
  const { move: m, givesMate, givesCheck } = entry;
  const ownMap = POKEMON_NAMES[side];
  const oppMap = POKEMON_NAMES[side === 'w' ? 'b' : 'w'];
  const pieceName = ownMap[m.piece] || 'helper';
  const enemyKing = oppMap.k;

  if (givesMate) {
    return `Move ${pieceName} to ${m.to} for a winning checkmate!`;
  }
  if (m.captured) {
    const capName = oppMap[m.captured] || 'piece';
    return `Jump ${pieceName} to ${m.to} to catch ${capName}!`;
  }
  if (givesCheck) {
    return `Slide ${pieceName} to ${m.to} to put ${enemyKing} in check!`;
  }
  if (m.flags.includes('k') || m.flags.includes('q')) {
    return `Tuck ${pieceName} safely into its cozy corner castle!`;
  }
  if (CENTER_SQUARES.has(m.to)) {
    return `Hop ${pieceName} into the center square ${m.to} to take charge of the board!`;
  }
  if (m.piece === 'n' || m.piece === 'b') {
    return `Bring ${pieceName} out to ${m.to} to join the adventure!`;
  }
  return `Move ${pieceName} from ${m.from} to ${m.to} to stay safe and active!`;
}

async function generateWithFallback(genAI, prompt) {
  const attempts = [
    {
      model: "gemini-flash-lite-latest",
      generationConfig: {},
      timeout: 5000
    },
    {
      model: "gemini-2.5-flash",
      generationConfig: { thinkingConfig: { thinkingBudget: 0 } },
      timeout: 4000
    }
  ];

  for (let i = 0; i < attempts.length; i++) {
    const { model: modelName, generationConfig, timeout } = attempts[i];
    const t0 = Date.now();
    try {
      const model = genAI.getGenerativeModel(
        { model: modelName, generationConfig },
        { timeout }
      );
      const res = await model.generateContent(prompt);
      console.log(`[gemini] ${modelName} succeeded in ${Date.now() - t0}ms`);
      return res;
    } catch (err) {
      console.warn(`[gemini] ${modelName} failed in ${Date.now() - t0}ms: ${err.message}`);
      if (i === attempts.length - 1) {
        throw err;
      }
    }
  }
}

functions.http('hint', async (req, res) => {
  if ((await enforceRequestSecurity(req, res)) !== 'ok') {
    return;
  }

  try {
    const fen = req.body?.fen;

    if (!fen) {
      return res.status(400).json({ error: "Missing FEN" });
    }

    const chess = new Chess(fen);
    const side = chess.turn();
    const ownMap = POKEMON_NAMES[side];
    const oppMap = POKEMON_NAMES[side === 'w' ? 'b' : 'w'];

    if (chess.moves().length === 0) {
      return res.json({
        hints: "This game is already over! Tap New Game to play again.",
        moves: []
      });
    }

    const topEntries = rankTopMoves(chess, 3);
    const structured = topEntries.map((entry, idx) => {
      const style = ARROW_STYLES[idx] || ARROW_STYLES[0];
      return {
        from: entry.move.from,
        to: entry.move.to,
        brush: style.brush,
        colorLabel: style.label,
        piece: ownMap[entry.move.piece] || 'Chess Piece',
        reason: buildFallbackReason(entry, side),
        givesMate: entry.givesMate,
        givesCheck: entry.givesCheck,
        capturedName: entry.move.captured ? oppMap[entry.move.captured] : null,
      };
    });

    const moveSummary = structured
      .map((m, idx) => {
        const tags = [
          m.givesMate ? 'checkmate!' : null,
          m.givesCheck ? 'gives check' : null,
          m.capturedName ? `captures ${m.capturedName}` : null,
        ].filter(Boolean).join(', ');
        return `${idx + 1}. ${m.colorLabel} arrow: Move ${m.piece} from ${m.from} to ${m.to}${tags ? ` (${tags})` : ''}`;
      })
      .join('\n');

    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    const prompt = `
You are a gentle, fun chess coach for a 6-year-old playing with Pokémon chess pieces.
The side to move is ${side === 'w' ? 'White' : 'Black'}.
Here are the ONLY verified legal moves to explain (already picked for this exact board):
${moveSummary}

Return valid JSON ONLY (no markdown fences) with:
{ "reasons": ["short encouraging sentence for move 1", ...] }

Rules:
- Provide exactly ${structured.length} sentence(s) matching the move order above.
- Refer to pieces by their Pokémon names and the exact squares (e.g. "${structured[0].from} to ${structured[0].to}").
- NEVER use cryptic chess notation like Re8, Nf3, Kd7, or Qxf7.
- Keep each sentence short, gentle, and encouraging for a 6-year-old.
    `;

    try {
      const result = await generateWithFallback(genAI, prompt);
      const rawText = result.response.text().trim();
      const cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
      const parsed = JSON.parse(cleaned);
      if (Array.isArray(parsed?.reasons)) {
        structured.forEach((item, idx) => {
          const candidate = typeof parsed.reasons[idx] === 'string' ? parsed.reasons[idx].trim() : '';
          const hasCrypticSan = /\b[KQRBN][a-h]?[1-8]?x?[a-h][1-8][+#]?\b/.test(candidate);
          if (candidate && !hasCrypticSan) {
            item.reason = candidate;
          }
        });
      }
    } catch (geminiErr) {
      console.warn("Gemini hint failed or invalid JSON, using deterministic reasons:", geminiErr.message);
    }

    const movesPayload = structured.map(({ from, to, brush, colorLabel, piece, reason }) => ({
      from,
      to,
      brush,
      colorLabel,
      piece,
      reason,
    }));

    const hintsText = movesPayload
      .map(m => `${m.colorLabel} arrow: Move ${m.piece} from ${m.from} to ${m.to} — ${m.reason}`)
      .join('\n');

    res.json({ hints: hintsText, moves: movesPayload });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});
