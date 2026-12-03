const crypto = require('crypto');
const functions = require('@google-cloud/functions-framework');
const { GoogleGenerativeAI } = require("@google/generative-ai");
const { Chess } = require("chess.js");

const AUTH_SALT = "chess-for-kiddos-v1";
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

async function generateWithFallback(genAI, prompt) {
  const deadline = Date.now() + 3000;
  const attempts = [
    {
      model: "gemini-flash-lite-latest",
      generationConfig: { maxOutputTokens: 16, temperature: 0.2 },
      timeout: 2500
    },
    {
      model: "gemini-2.5-flash",
      generationConfig: {
        maxOutputTokens: 16,
        temperature: 0.2,
        thinkingConfig: { thinkingBudget: 0 }
      },
      timeout: 0
    }
  ];

  for (let i = 0; i < attempts.length; i++) {
    const remaining = deadline - Date.now();
    if (i > 0 && remaining < 1200) {
      throw new Error("Deadline exceeded before fallback model");
    }
    const { model: modelName, generationConfig } = attempts[i];
    const timeout = i === 0 ? Math.min(attempts[i].timeout, remaining) : remaining;
    const t0 = Date.now();
    try {
      const model = genAI.getGenerativeModel(
        { model: modelName, generationConfig },
        { timeout }
      );
      const res = await model.generateContent(prompt);
      console.log(`[gemini] ${modelName} succeeded in ${Date.now() - t0}ms`);
      return { res, modelName };
    } catch (err) {
      console.warn(`[gemini] ${modelName} failed in ${Date.now() - t0}ms: ${err.message}`);
      if (i === attempts.length - 1) {
        throw err;
      }
    }
  }
}

const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const CENTER_SQUARES = new Set(['d4', 'd5', 'e4', 'e5']);

/**
 * Evaluate material balance on the board from `color`'s perspective.
 * @param {Chess} chess
 * @param {'w'|'b'} color
 * @returns {number}
 */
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
 * Pick a local 2-ply heuristic UCI move when remote models fail or time out.
 * @param {Chess} chess
 * @returns {string}
 */
function pickFallbackMove(chess) {
  const aiColor = chess.turn();
  const verboseMoves = chess.moves({ verbose: true });

  let bestMove = verboseMoves[0];
  let bestScore = -Infinity;

  for (const m of verboseMoves) {
    chess.move(m);
    let score;
    if (chess.isCheckmate()) {
      score = 1000;
    } else if (chess.isDraw()) {
      score = 0;
    } else {
      const oppMoves = chess.moves({ verbose: true });
      let worstReply = Infinity;
      for (const om of oppMoves) {
        if (!om.captured && !om.promotion && !om.san.includes('#')) continue;
        chess.move(om);
        const s = chess.isCheckmate() ? -1000 : evalBoard(chess, aiColor);
        chess.undo();
        if (s < worstReply) worstReply = s;
      }
      const base = evalBoard(chess, aiColor);
      score = Math.min(base, worstReply);
      if (CENTER_SQUARES.has(m.to)) score += 0.35;
      if (m.san.includes('+')) score += 0.2;
      if (m.piece === 'n' || m.piece === 'b') score += 0.15;
      score += Math.random() * 0.25;
    }
    chess.undo();

    if (score > bestScore) {
      bestScore = score;
      bestMove = m;
    }
  }

  return `${bestMove.from}${bestMove.to}${bestMove.promotion || ''}`;
}

functions.http('ai-move', async (req, res) => {
  if ((await enforceRequestSecurity(req, res)) !== 'ok') {
    return;
  }

  try {
    const fen = req.body?.fen;

    if (!fen) {
      return res.status(400).json({ error: "Missing FEN" });
    }

    const chess = new Chess(fen);
    const legalMoves = chess.moves({ verbose: true }).map(m => `${m.from}${m.to}${m.promotion || ''}`);
    if (legalMoves.length === 0) {
      return res.status(400).json({ error: "Game over / no legal moves" });
    }

    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

    const prompt = `FEN: ${fen}\nLegal UCI: ${legalMoves.join(' ')}\nPick one good legal UCI move only:`;

    let selectedMove = pickFallbackMove(chess);
    let usedModel = "local-fallback";
    try {
      const { res: result, modelName } = await generateWithFallback(genAI, prompt);
      const raw = result.response.text().trim();
      const uciMatch = raw.match(/[a-h][1-8][a-h][1-8][qrbn]?/);
      const candidate = uciMatch ? uciMatch[0] : raw;
      if (legalMoves.includes(candidate)) {
        selectedMove = candidate;
        usedModel = modelName;
      }
    } catch (geminiErr) {
      console.warn("Gemini AI-move failed, using local fallback move:", geminiErr.message);
    }

    console.log(`[ai-move] turn=${chess.turn()} move=${selectedMove} model=${usedModel}`);
    res.json({ move: selectedMove, model: usedModel });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});
