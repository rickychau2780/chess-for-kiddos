const crypto = require('crypto');
const functions = require('@google-cloud/functions-framework');
const { GoogleGenerativeAI } = require("@google/generative-ai");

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

functions.http('puzzle', async (req, res) => {
  if ((await enforceRequestSecurity(req, res)) !== 'ok') {
    return;
  }

  try {
    const level = req.body?.level || "easy";

    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

    const prompt = `
Create a simple chess puzzle appropriate for a 6-year-old.
Level: ${level}

Return valid JSON only (no markdown code fences) with:
- fen
- goal
- hint

Keep the language gentle and encouraging.
    `;

    let puzzle = {
      fen: "6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1",
      goal: "Mate in 1",
      hint: "Your rook can jump to the top row to checkmate the king!"
    };
    try {
      const result = await generateWithFallback(genAI, prompt);
      const rawText = result.response.text().trim();
      const cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
      puzzle = JSON.parse(cleaned);
    } catch (geminiErr) {
      console.warn("Gemini puzzle failed, using local fallback:", geminiErr.message);
    }

    res.json(puzzle);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});
