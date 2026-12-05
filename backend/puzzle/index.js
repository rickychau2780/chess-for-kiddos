const crypto = require('crypto');
const functions = require('@google-cloud/functions-framework');
const PUZZLES = require('./puzzles.json');

const LEVEL_ALIASES = {
  easy: 'easy',
  beginner: 'easy',
  medium: 'medium',
  challenging: 'challenging',
  intermediate: 'challenging',
  hard: 'hard',
  difficult: 'hard',
};

const LEVEL_LABELS = {
  easy: 'Easy',
  medium: 'Medium',
  challenging: 'Challenging',
  hard: 'Hard',
};

const PUZZLES_BY_LEVEL = {
  easy: [],
  medium: [],
  challenging: [],
  hard: [],
};

for (const puzzle of PUZZLES) {
  if (PUZZLES_BY_LEVEL[puzzle.level]) {
    PUZZLES_BY_LEVEL[puzzle.level].push(puzzle);
  }
}

for (const level of Object.keys(PUZZLES_BY_LEVEL)) {
  PUZZLES_BY_LEVEL[level].sort((a, b) => (a.rating || 0) - (b.rating || 0));
}

function normalizeLevel(rawLevel) {
  const key = String(rawLevel || 'easy').trim().toLowerCase();
  return LEVEL_ALIASES[key] || 'easy';
}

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

function selectPuzzle({ level, excludeIds, puzzleId }) {
  if (puzzleId) {
    const requested = PUZZLES.find(p => p.id === String(puzzleId).trim());
    if (requested) {
      const levelList = PUZZLES_BY_LEVEL[requested.level] || PUZZLES;
      const idx = levelList.findIndex(p => p.id === requested.id);
      return {
        puzzle: requested,
        indexInLevel: idx >= 0 ? idx + 1 : 1,
        totalInLevel: levelList.length,
      };
    }
  }

  const normalizedLevel = normalizeLevel(level);
  const pool = PUZZLES_BY_LEVEL[normalizedLevel] || PUZZLES_BY_LEVEL.easy;
  const excluded = new Set(Array.isArray(excludeIds) ? excludeIds.map(String) : []);

  let idx = pool.findIndex(p => !excluded.has(p.id));
  if (idx === -1) {
    idx = 0;
  }

  return {
    puzzle: pool[idx],
    indexInLevel: idx + 1,
    totalInLevel: pool.length,
  };
}

functions.http('puzzle', async (req, res) => {
  if ((await enforceRequestSecurity(req, res)) !== 'ok') {
    return;
  }

  try {
    const level = normalizeLevel(req.body?.level);
    const excludeIds = req.body?.excludeIds;
    const puzzleId = req.body?.puzzleId;

    const { puzzle, indexInLevel, totalInLevel } = selectPuzzle({
      level,
      excludeIds,
      puzzleId,
    });

    res.json({
      ...puzzle,
      levelLabel: LEVEL_LABELS[puzzle.level] || 'Easy',
      indexInLevel,
      totalInLevel,
      totalPuzzles: PUZZLES.length,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});
