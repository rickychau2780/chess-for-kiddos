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

function rankTopMoves(chess, limit = 2) {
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
    }
    chess.undo();
    scored.push({ move: m, score, givesMate, givesCheck });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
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

functions.http('teach', async (req, res) => {
  if ((await enforceRequestSecurity(req, res)) !== 'ok') {
    return;
  }

  try {
    const fen = req.body?.fen;

    if (!fen) {
      return res.status(400).json({ error: "Missing FEN" });
    }

    const chess = new Chess(fen);
    if (chess.moves().length === 0) {
      return res.json({
        explanation: "This game is already finished! Tap New Game to play another fun round!"
      });
    }

    const side = chess.turn();
    const turnLabel = side === 'w' ? 'White' : 'Black';
    const ownMap = POKEMON_NAMES[side];
    const oppMap = POKEMON_NAMES[side === 'w' ? 'b' : 'w'];
    const inCheck = chess.inCheck();
    const topMoves = rankTopMoves(chess, 2);

    const moveIdeas = topMoves.map((entry, idx) => {
      const m = entry.move;
      const pieceName = ownMap[m.piece] || 'Chess Piece';
      const tags = [
        entry.givesMate ? 'checkmate!' : null,
        entry.givesCheck ? 'gives check' : null,
        m.captured ? `captures ${oppMap[m.captured]}` : null,
      ].filter(Boolean).join(', ');
      return `${idx + 1}. Move ${pieceName} from ${m.from} to ${m.to}${tags ? ` (${tags})` : ''}`;
    });

    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    const prompt = `
You are a gentle, warm chess coach for a 6-year-old playing with Pokémon chess pieces.
It is ${turnLabel}'s turn.${inCheck ? ` ${ownMap.k} is currently in check.` : ''}
Verified helpful legal moves on this exact board:
${moveIdeas.join('\n')}

Explain what is happening right now in 2-3 very short, encouraging sentences, and mention 1-2 of those verified moves using their Pokémon names and exact squares (like "from ${topMoves[0].move.from} to ${topMoves[0].move.to}").
NEVER use cryptic algebraic notation like Re8, Nf3, or Kd7.
Avoid harsh or negative language.
    `;

    const first = topMoves[0].move;
    const firstPiece = ownMap[first.piece] || 'your piece';
    let text = `It's ${turnLabel}'s turn! Try moving ${firstPiece} from ${first.from} to ${first.to} to keep your team strong and safe!`;
    try {
      const result = await generateWithFallback(genAI, prompt);
      const candidate = result.response.text().trim();
      const hasCrypticSan = /\b[KQRBN][a-h]?[1-8]?x?[a-h][1-8][+#]?\b/.test(candidate);
      if (candidate && !hasCrypticSan) {
        text = candidate;
      }
    } catch (geminiErr) {
      console.warn("Gemini teach failed, using grounded fallback:", geminiErr.message);
    }

    res.json({ explanation: text });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});
