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

function normalizeBotLevel(rawLevel) {
  const key = String(rawLevel || 'medium').trim().toLowerCase();
  if (key === 'beginner' || key === 'gentle') return 'beginner';
  if (key === 'easy') return 'easy';
  if (key === 'hard' || key === 'master') return 'hard';
  return 'medium';
}

function getPieceValue(type) {
  return PIECE_VALUES[type] || 0;
}

/**
 * Gentle (~400 Elo) level for young kids: avoids immediate checkmate when possible
 * and mostly plays quiet non-capturing moves from lower/mid scores.
 */
function pickBeginnerMove(chess) {
  const aiColor = chess.turn();
  const candidates = [];

  for (const m of chess.moves({ verbose: true })) {
    chess.move(m);
    const givesMate = chess.isCheckmate();
    const score = givesMate ? 1000 : evalBoard(chess, aiColor);
    chess.undo();
    candidates.push({
      uci: `${m.from}${m.to}${m.promotion || ''}`,
      isQuiet: !m.captured && !m.promotion && !givesMate,
      givesMate,
      score,
    });
  }

  const nonMates = candidates.filter(c => !c.givesMate);
  const pool = nonMates.length > 0 ? nonMates : candidates;
  const quietMoves = pool.filter(c => c.isQuiet);
  if (quietMoves.length > 0 && Math.random() < 0.75) {
    quietMoves.sort((a, b) => a.score - b.score);
    const sliceLimit = Math.max(1, Math.ceil(quietMoves.length * 0.7));
    const lowerMid = quietMoves.slice(0, sliceLimit);
    return lowerMid[Math.floor(Math.random() * lowerMid.length)].uci;
  }

  return pool[Math.floor(Math.random() * pool.length)].uci;
}

/**
 * Easy (~650 Elo) level: shallow 1-ply scoring with high randomness so kids can win tactics.
 */
function pickEasyMove(chess) {
  const aiColor = chess.turn();
  const scored = [];

  for (const m of chess.moves({ verbose: true })) {
    chess.move(m);
    let score;
    if (chess.isCheckmate()) {
      score = 1000;
    } else if (chess.isDraw()) {
      score = 0;
    } else {
      const capBonus = m.captured ? 0.5 * getPieceValue(m.captured) : 0;
      score = 0.5 * evalBoard(chess, aiColor) + capBonus;
      if (CENTER_SQUARES.has(m.to)) score += 0.25;
      if (m.piece === 'n' || m.piece === 'b') score += 0.1;
      score += Math.random() * 4.0;
    }
    chess.undo();
    scored.push({ uci: `${m.from}${m.to}${m.promotion || ''}`, score });
  }

  scored.sort((a, b) => b.score - a.score);
  const topN = Math.min(4, scored.length);
  return scored[Math.floor(Math.random() * topN)].uci;
}

function scoreTwoPlyMoves(chess, randomSpread) {
  const aiColor = chess.turn();
  const scored = [];

  for (const m of chess.moves({ verbose: true })) {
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
      score += Math.random() * randomSpread;
    }
    chess.undo();
    scored.push({ uci: `${m.from}${m.to}${m.promotion || ''}`, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored;
}

/**
 * Medium (~1000 Elo) level: 2-ply tactical check with occasional human-like inaccuracy.
 */
function pickMediumMove(chess) {
  const scored = scoreTwoPlyMoves(chess, 1.4);
  const topN = Math.min(3, scored.length);
  if (Math.random() < 0.65 || topN === 1) {
    return scored[0].uci;
  }
  return scored[Math.floor(Math.random() * topN)].uci;
}

/**
 * Hard local fallback: full-strength 2-ply minimax check.
 */
function pickStrongFallbackMove(chess) {
  const scored = scoreTwoPlyMoves(chess, 0.2);
  return scored[0].uci;
}

async function pickMoveForLevel(chess, level, fen, legalMoves) {
  if (level === 'beginner') {
    return { move: pickBeginnerMove(chess), model: 'bot-beginner' };
  }
  if (level === 'easy') {
    return { move: pickEasyMove(chess), model: 'bot-easy' };
  }
  if (level === 'medium') {
    return { move: pickMediumMove(chess), model: 'bot-medium' };
  }

  let selectedMove = pickStrongFallbackMove(chess);
  let usedModel = 'bot-hard';
  if (process.env.GEMINI_API_KEY) {
    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    const prompt = `FEN: ${fen}\nLegal UCI: ${legalMoves.join(' ')}\nPick the strongest legal UCI move only:`;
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
      console.warn("Gemini AI-move failed, using hard fallback move:", geminiErr.message);
    }
  }
  return { move: selectedMove, model: usedModel };
}

functions.http('ai-move', async (req, res) => {
  if ((await enforceRequestSecurity(req, res)) !== 'ok') {
    return;
  }

  try {
    const fen = req.body?.fen;
    const level = normalizeBotLevel(req.body?.level);

    if (!fen) {
      return res.status(400).json({ error: "Missing FEN" });
    }

    const chess = new Chess(fen);
    const legalMoves = chess.moves({ verbose: true }).map(m => `${m.from}${m.to}${m.promotion || ''}`);
    if (legalMoves.length === 0) {
      return res.status(400).json({ error: "Game over / no legal moves" });
    }

    const { move: selectedMove, model: usedModel } = await pickMoveForLevel(chess, level, fen, legalMoves);

    console.log(`[ai-move] turn=${chess.turn()} level=${level} move=${selectedMove} model=${usedModel}`);
    res.json({ move: selectedMove, model: usedModel, level });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});
