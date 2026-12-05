const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { Chess } = require('chess.js');

const ROOT_DIR = path.resolve(__dirname, '..');
const ROOT_PUZZLES_PATH = path.join(ROOT_DIR, 'puzzle.json');
const BACKEND_PUZZLES_PATH = path.join(ROOT_DIR, 'backend', 'puzzle', 'puzzles.json');

const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const EXPECTED_LEVELS = ['easy', 'medium', 'challenging', 'hard'];
const CRYPTIC_SAN_RE = /\b[KQRBN][a-h]?[1-8]?x?[a-h][1-8][+#]?\b/;
const COORD_RE = /\b[a-h][1-8]\b/;

function materialForWhite(chess) {
  let score = 0;
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq) continue;
      const val = PIECE_VALUES[sq.type] || 0;
      score += sq.color === 'w' ? val : -val;
    }
  }
  return score;
}

function worstWhiteMaterialAfterReply(chess) {
  if (chess.isCheckmate()) {
    return chess.turn() === 'b' ? 999 : -999;
  }
  const oppMoves = chess.moves({ verbose: true });
  if (oppMoves.length === 0) return materialForWhite(chess);
  let worst = Infinity;
  for (const m of oppMoves) {
    chess.move(m);
    const val = chess.isCheckmate() ? -999 : materialForWhite(chess);
    chess.undo();
    if (val < worst) worst = val;
  }
  return worst;
}

function findMateIn1(chess) {
  for (const m of chess.moves({ verbose: true })) {
    chess.move(m);
    const mate = chess.isCheckmate();
    chess.undo();
    if (mate) return `${m.from}${m.to}${m.promotion || ''}`;
  }
  return null;
}

function parseUci(uci) {
  assert(/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci), `Invalid UCI format: ${uci}`);
  return {
    from: uci.slice(0, 2),
    to: uci.slice(2, 4),
    promotion: uci.slice(4, 5) || 'q',
  };
}

function verifyForcedMateIn2(fen, firstMoveUci, label) {
  const c = new Chess(fen);
  const first = c.move(parseUci(firstMoveUci));
  assert(first, `${label}: first move ${firstMoveUci} must be legal`);
  assert(!c.isCheckmate(), `${label}: first move ${firstMoveUci} must not already be Mate in 1`);
  const replies = c.moves({ verbose: true });
  assert(replies.length > 0, `${label}: first move ${firstMoveUci} must not stalemate`);
  for (const r of replies) {
    c.move(r);
    const mate = findMateIn1(c);
    c.undo();
    assert(mate, `${label}: no Mate in 1 after Black reply ${r.san} following ${firstMoveUci}`);
  }
}

function verifyPuzzleData() {
  const rawRoot = fs.readFileSync(ROOT_PUZZLES_PATH, 'utf8');
  const rawBackend = fs.readFileSync(BACKEND_PUZZLES_PATH, 'utf8');
  assert.strictEqual(rawRoot, rawBackend, 'puzzle.json and backend/puzzle/puzzles.json must be identical');

  const puzzles = JSON.parse(rawRoot);
  assert(Array.isArray(puzzles), 'Puzzle bank must be a JSON array');
  assert.strictEqual(puzzles.length, 36, `Expected 36 puzzles, got ${puzzles.length}`);

  const ids = new Set();
  const countsByLevel = { easy: 0, medium: 0, challenging: 0, hard: 0 };

  for (const p of puzzles) {
    assert(p.id && typeof p.id === 'string', 'Every puzzle must have string id');
    assert(!ids.has(p.id), `Duplicate puzzle id: ${p.id}`);
    ids.add(p.id);

    assert(EXPECTED_LEVELS.includes(p.level), `${p.id}: invalid level ${p.level}`);
    countsByLevel[p.level] += 1;

    assert(
      typeof p.rating === 'number' && p.rating >= 600 && p.rating <= 1350,
      `${p.id}: rating ${p.rating} outside 600..1350`
    );
    assert(p.theme && typeof p.theme === 'string', `${p.id}: missing theme`);
    assert(p.goal && typeof p.goal === 'string', `${p.id}: missing goal`);
    assert(p.storyTitle && typeof p.storyTitle === 'string', `${p.id}: missing storyTitle`);
    assert(p.story && typeof p.story === 'string', `${p.id}: missing story`);
    assert(p.hint && typeof p.hint === 'string', `${p.id}: missing hint`);
    assert(p.solvedMessage && typeof p.solvedMessage === 'string', `${p.id}: missing solvedMessage`);
    assert(
      !CRYPTIC_SAN_RE.test(p.storyTitle),
      `${p.id}: storyTitle contains cryptic algebraic notation: ${p.storyTitle}`
    );
    assert(
      !CRYPTIC_SAN_RE.test(p.story),
      `${p.id}: story contains cryptic algebraic notation: ${p.story}`
    );
    assert(
      !COORD_RE.test(p.story),
      `${p.id}: story spoils coordinates: ${p.story}`
    );
    assert(
      !CRYPTIC_SAN_RE.test(p.hint),
      `${p.id}: hint contains cryptic algebraic notation: ${p.hint}`
    );
    assert(
      !CRYPTIC_SAN_RE.test(p.solvedMessage),
      `${p.id}: solvedMessage contains cryptic algebraic notation: ${p.solvedMessage}`
    );

    assert(Array.isArray(p.solution), `${p.id}: solution must be an array`);
    assert(
      p.solution.length === 1 || p.solution.length === 3,
      `${p.id}: expected 1 or 3 plies (max 2 White moves), got ${p.solution.length}`
    );
    assert(Array.isArray(p.altSolutions), `${p.id}: altSolutions must be an array`);

    const chess = new Chess(p.fen);
    assert.strictEqual(chess.turn(), 'w', `${p.id}: must be White to move`);
    assert(!chess.isGameOver(), `${p.id}: position must not already be game over`);

    const lines = [p.solution, ...p.altSolutions];
    if (p.goal === 'Mate in 1') {
      for (const line of lines) {
        assert.strictEqual(line.length, 1, `${p.id}: Mate in 1 line must have 1 move`);
        const c = new Chess(p.fen);
        const mv = c.move(parseUci(line[0]));
        assert(mv && c.isCheckmate(), `${p.id}: ${line[0]} does not deliver Mate in 1`);
      }
    } else if (p.goal === 'Mate in 2') {
      assert.strictEqual(findMateIn1(chess), null, `${p.id}: Mate in 2 must not have a Mate in 1`);
      for (const line of lines) {
        assert.strictEqual(line.length, 3, `${p.id}: Mate in 2 line must have 3 plies`);
        verifyForcedMateIn2(p.fen, line[0], p.id);
        const c = new Chess(p.fen);
        for (const uci of line) {
          assert(c.move(parseUci(uci)), `${p.id}: illegal scripted move ${uci}`);
        }
        assert(c.isCheckmate(), `${p.id}: scripted Mate in 2 line must end in checkmate`);
      }
    } else {
      assert.strictEqual(findMateIn1(chess), null, `${p.id}: tactical puzzle must not have Mate in 1`);
      const startMat = materialForWhite(chess);
      for (const line of lines) {
        const c = new Chess(p.fen);
        for (const uci of line) {
          assert(c.move(parseUci(uci)), `${p.id}: illegal tactical move ${uci}`);
        }
        const endMat = worstWhiteMaterialAfterReply(c);
        const gain = endMat - startMat;
        assert(gain >= 3, `${p.id}: expected net material gain >= +3, got ${gain}`);
      }
    }
  }

  for (const lvl of EXPECTED_LEVELS) {
    assert.strictEqual(countsByLevel[lvl], 9, `Expected 9 puzzles in ${lvl}, got ${countsByLevel[lvl]}`);
  }
}

async function verifyBackendHandler() {
  process.env.APP_USERNAME = 'verify-user';
  process.env.APP_PASSWORD = 'verify-password-123';

  const { computeAuthHash } = require(path.join(ROOT_DIR, 'backend', 'set-auth.js'));
  const validToken = computeAuthHash('verify-user', 'verify-password-123');

  const handlers = {};
  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === '@google-cloud/functions-framework') {
      return {
        http(name, fn) {
          handlers[`/${name}`] = fn;
        },
      };
    }
    return origLoad.apply(this, arguments);
  };
  try {
    delete require.cache[require.resolve(path.join(ROOT_DIR, 'backend', 'puzzle', 'index.js'))];
    require(path.join(ROOT_DIR, 'backend', 'puzzle', 'index.js'));
  } finally {
    Module._load = origLoad;
  }

  const handler = handlers['/puzzle'];
  assert(typeof handler === 'function', 'Puzzle handler was not registered');

  async function invoke(body, token = validToken) {
    return new Promise((resolve) => {
      const req = {
        method: 'POST',
        url: '/puzzle',
        headers: {
          origin: 'http://localhost:8100',
          'content-type': 'application/json',
          'x-auth-token': token,
        },
        body,
        socket: { remoteAddress: '127.0.0.1' },
      };
      const res = {
        statusCode: 200,
        headers: {},
        set(k, v) { this.headers[k] = v; return this; },
        status(code) { this.statusCode = code; return this; },
        send(b) { resolve({ status: this.statusCode, body: b }); return this; },
        json(obj) { resolve({ status: this.statusCode, body: obj }); return this; },
      };
      handler(req, res);
    });
  }

  // Bad token -> 401
  const badRes = await invoke({ level: 'easy' }, '0'.repeat(64));
  assert.strictEqual(badRes.status, 401, 'Invalid token must return 401');

  // All 4 levels rotate through 9 unique puzzles and wrap cleanly on 10th
  for (const level of EXPECTED_LEVELS) {
    const seen = [];
    for (let i = 0; i < 9; i++) {
      const r = await invoke({ level, excludeIds: seen });
      assert.strictEqual(r.status, 200, `${level} request ${i + 1} failed`);
      assert.strictEqual(r.body.level, level);
      assert.strictEqual(r.body.totalInLevel, 9);
      assert.strictEqual(r.body.totalPuzzles, 36);
      assert(!seen.includes(r.body.id), `Duplicate puzzle ${r.body.id} returned for ${level}`);
      seen.push(r.body.id);
    }
    assert.strictEqual(seen.length, 9);
    const wrapped = await invoke({ level, excludeIds: seen });
    assert.strictEqual(wrapped.status, 200);
    assert.strictEqual(wrapped.body.id, seen[0], `${level} did not wrap back to first puzzle`);
  }

  // Aliases & puzzleId
  const aliases = {
    beginner: 'easy',
    intermediate: 'challenging',
    difficult: 'hard',
  };
  for (const [alias, expected] of Object.entries(aliases)) {
    const r = await invoke({ level: alias });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.level, expected, `Alias ${alias} should map to ${expected}`);
  }

  const byId = await invoke({ puzzleId: 'hard-9' });
  assert.strictEqual(byId.status, 200);
  assert.strictEqual(byId.body.id, 'hard-9');
  assert.strictEqual(byId.body.levelLabel, 'Hard');
  assert(byId.body.storyTitle && typeof byId.body.storyTitle === 'string', 'Missing storyTitle in handler response');
  assert(byId.body.story && typeof byId.body.story === 'string', 'Missing story in handler response');
}

(async () => {
  verifyPuzzleData();
  await verifyBackendHandler();
  console.log('ALL 36 PUZZLES & HANDLER CHECKS PASSED');
})();
