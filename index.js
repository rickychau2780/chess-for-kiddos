// index.js as ES module
import { Chess, SQUARES } from './vendor/chess.mjs';
import { Chessground } from './vendor/chessground.mjs';

const isLocal = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
const API_BASE = isLocal
  ? (window.location.port === "8000" ? "http://localhost:8080" : window.location.origin)
  : "https://us-central1-chess-for-kiddos.cloudfunctions.net";
const TEACH_URL = `${API_BASE}/teach`;
const HINT_URL = `${API_BASE}/hint`;
const AI_MOVE_URL = `${API_BASE}/ai-move`;
const PUZZLE_URL = `${API_BASE}/puzzle`;

// Credentials are verified exclusively on the backend via APP_AUTH_HASH.
// Neither passwords nor auth hashes are stored in client code or committed to Git.
// Run `node backend/set-auth.js <username> <password>` to update APP_AUTH_HASH in .env.
const AUTH_SALT = "chess-for-kiddos-v1";
const STORAGE_KEY = "chess_kiddos_auth_token";

// Pure-JS SHA-256 fallback (works even on non-HTTPS LAN IPs / old iOS Safari)
function sha256Hex(ascii) {
  function rightRotate(value, amount) {
    return (value >>> amount) | (value << (32 - amount));
  }
  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  let result = '';
  const words = [];
  const asciiBitLength = ascii.length * 8;
  let hash = [];
  const k = [];
  let primeCounter = 0;
  const isComposite = {};
  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) {
        isComposite[i] = candidate;
      }
      hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
    }
  }
  ascii += '\x80';
  while ((ascii.length % 64) - 56) ascii += '\x00';
  for (let i = 0; i < ascii.length; i++) {
    const j = ascii.charCodeAt(i);
    words[i >> 2] |= j << ((3 - (i % 4)) * 8);
  }
  words[words.length] = (asciiBitLength / maxWord) | 0;
  words[words.length] = asciiBitLength;
  for (let j = 0; j < words.length;) {
    const w = words.slice(j, (j += 16));
    const oldHash = hash.slice(0);
    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15], w2 = w[i - 2];
      const a = hash[0], e = hash[4];
      const temp1 =
        hash[7] +
        (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
        ((e & hash[5]) ^ (~e & hash[6])) +
        k[i] +
        (w[i] =
          i < 16
            ? w[i]
            : (w[i - 16] +
                (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
                w[i - 7] +
                (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
              0);
      const temp2 =
        (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
        ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
      hash = [(temp1 + temp2) | 0].concat(hash);
      hash[4] = (hash[4] + temp1) | 0;
      hash.pop();
    }
    for (let i = 0; i < 8; i++) {
      hash[i] = (hash[i] + oldHash[i]) | 0;
    }
  }
  for (let i = 0; i < 8; i++) {
    for (let j = 3; j + 1; j--) {
      const b = (hash[i] >> (j * 8)) & 255;
      result += (b < 16 ? '0' : '') + b.toString(16);
    }
  }
  return result;
}

async function computeAuthHash(username, password) {
  const input = `${AUTH_SALT}:${username.trim().toLowerCase()}:${password}`;
  if (window.crypto && window.crypto.subtle) {
    const bytes = new TextEncoder().encode(input);
    const digest = await window.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return sha256Hex(unescape(encodeURIComponent(input)));
}

function getStoredToken() {
  return localStorage.getItem(STORAGE_KEY) || sessionStorage.getItem(STORAGE_KEY) || '';
}

const POKEMON_PIECE_NAMES = {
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

function getPokemonPieceName(color, pieceType) {
  return POKEMON_PIECE_NAMES[color]?.[pieceType] || 'Chess Piece';
}

const GAME_MODE_STORAGE_KEY = 'chess_kiddos_game_mode';
const BOT_LEVEL_STORAGE_KEY = 'chess_kiddos_bot_level';
const BOT_LEVEL_LABELS = {
  beginner: '🐣 Gentle',
  easy: '🐢 Easy',
  medium: '🦊 Medium',
  hard: '🐉 Hard',
};

function loadSavedGameMode() {
  try {
    const saved = localStorage.getItem(GAME_MODE_STORAGE_KEY);
    if (saved === 'bot' || saved === 'pvp') return saved;
  } catch {
    // Ignore storage access errors
  }
  return 'bot';
}

function saveGameMode(mode) {
  try {
    localStorage.setItem(GAME_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage access errors
  }
}

function loadSavedBotLevel() {
  try {
    const saved = localStorage.getItem(BOT_LEVEL_STORAGE_KEY);
    if (saved && BOT_LEVEL_LABELS[saved]) return saved;
  } catch {
    // Ignore storage access errors
  }
  return 'beginner';
}

function saveBotLevel(level) {
  try {
    localStorage.setItem(BOT_LEVEL_STORAGE_KEY, level);
  } catch {
    // Ignore storage access errors
  }
}

const PUZZLE_LEVEL_STORAGE_KEY = 'chess_kiddos_puzzle_level';
const SOLVED_PUZZLES_STORAGE_KEY = 'chess_kiddos_solved_puzzles';
const TOTAL_PUZZLE_COUNT = 36;

const PUZZLE_LEVEL_META = {
  easy: { label: 'Easy', desc: 'Easy: 1-Move Checkmates & Free Pieces' },
  medium: { label: 'Medium', desc: 'Medium: Tricky Mates & 2-Move Forks' },
  challenging: { label: 'Challenging', desc: 'Challenging: Pins, Skewers & Discovered Checks' },
  hard: { label: 'Hard', desc: 'Hard: Classic Mate in 2 (Age 8 Master)' },
};

function loadSavedPuzzleLevel() {
  try {
    const saved = localStorage.getItem(PUZZLE_LEVEL_STORAGE_KEY);
    if (saved && PUZZLE_LEVEL_META[saved]) return saved;
  } catch {
    // Ignore storage access errors in restricted browsers
  }
  return 'easy';
}

function savePuzzleLevel(level) {
  try {
    localStorage.setItem(PUZZLE_LEVEL_STORAGE_KEY, level);
  } catch {
    // Ignore storage access errors
  }
}

function loadSolvedPuzzleIds() {
  try {
    const raw = localStorage.getItem(SOLVED_PUZZLES_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) {
      return new Set(parsed.map(String));
    }
  } catch {
    // Ignore storage access errors
  }
  return new Set();
}

function markPuzzleSolved(puzzleId) {
  const solved = loadSolvedPuzzleIds();
  if (puzzleId) {
    solved.add(String(puzzleId));
    try {
      localStorage.setItem(SOLVED_PUZZLES_STORAGE_KEY, JSON.stringify(Array.from(solved)));
    } catch {
      // Ignore storage access errors
    }
  }
  return solved.size;
}

const game = new Chess();
let board = null;
const PLAYER_COLOR = 'w';
const AI_COLOR = 'b';
let gameMode = loadSavedGameMode();
let selectedBotLevel = loadSavedBotLevel();
let isAiThinking = false;
let gameEpoch = 0;
let autoMoveTimer = null;
let puzzleRetryTimer = null;
let lastMove = undefined;
let celebrationFadeTimer = null;
let celebrationHideTimer = null;

const BOARD_THEME_STORAGE_KEY = 'chess_kiddos_board_theme';
const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const MOUNTAIN_SQUARES = new Set([
  'a8', 'b8', 'c8', 'd8', 'e8', 'f8',
  'a7', 'b7', 'c7', 'd7', 'e7',
  'a6', 'b6', 'c6', 'd6',
  'a5', 'b5', 'c5',
  'a4',
]);
const OCEAN_SQUARES = new Set([
  'g8', 'h8',
  'f7', 'g7', 'h7',
  'f6', 'g6', 'h6',
  'g5', 'h5',
  'g4', 'h4',
  'f3', 'g3', 'h3',
  'f2', 'g2', 'h2',
  'f1', 'g1', 'h1',
]);
const SCENERY_DECALS = {
  a8: 'snowpeak', c8: 'mountain', e8: 'snowpeak',
  b7: 'mountain', d7: 'snowpeak',
  a6: 'mountain', c6: 'snowpeak', b5: 'mountain',
  e6: 'pine', d5: 'oak', f5: 'meadow',
  c4: 'pine', e4: 'oak',
  b3: 'meadow', d3: 'pine',
  a2: 'oak', c2: 'meadow', d1: 'pine',
  h8: 'waves', g7: 'island', f6: 'waves',
  h5: 'shell', g4: 'waves', f3: 'island',
  h2: 'waves', g1: 'shell',
};
const SCENERY_SVGS = {
  mountain: '<svg class="terrain-decal" viewBox="0 0 64 64" aria-hidden="true"><path d="M8 52L26 20l12 18 8-10 10 24z" fill="#6b5b95"/><path d="M26 20l-6 11 6-3 5 4z" fill="#e9e4f5"/></svg>',
  snowpeak: '<svg class="terrain-decal" viewBox="0 0 64 64" aria-hidden="true"><path d="M6 52L22 24l9 12 11-20 16 36z" fill="#5e4b8b"/><path d="M42 16l-6 12 6-3 6 4z" fill="#ffffff"/><path d="M22 24l-4 8 4-2 4 3z" fill="#f3effa"/></svg>',
  pine: '<svg class="terrain-decal" viewBox="0 0 64 64" aria-hidden="true"><rect x="29" y="44" width="6" height="10" rx="2" fill="#7c5338"/><polygon points="32,12 16,32 48,32" fill="#2f7d44"/><polygon points="32,22 14,45 50,45" fill="#256d3a"/></svg>',
  oak: '<svg class="terrain-decal" viewBox="0 0 64 64" aria-hidden="true"><rect x="29" y="40" width="6" height="14" rx="2" fill="#7c5338"/><circle cx="32" cy="27" r="14" fill="#3b8d52"/><circle cx="22" cy="31" r="9" fill="#2f7d44"/><circle cx="42" cy="31" r="9" fill="#2f7d44"/></svg>',
  meadow: '<svg class="terrain-decal" viewBox="0 0 64 64" aria-hidden="true"><path d="M18 46c0-7 4-12 6-14M32 48c0-9 1-14 0-18M45 46c0-6-3-11-5-13" stroke="#3c8d4d" stroke-width="3" stroke-linecap="round" fill="none"/><circle cx="24" cy="30" r="3.5" fill="#facc15"/><circle cx="40" cy="32" r="3" fill="#f472b6"/></svg>',
  waves: '<svg class="terrain-decal" viewBox="0 0 64 64" aria-hidden="true"><path d="M10 26q7-6 14 0t14 0 16 0M10 40q7-6 14 0t14 0 16 0" stroke="#1d74a8" stroke-width="3.5" stroke-linecap="round" fill="none"/></svg>',
  island: '<svg class="terrain-decal" viewBox="0 0 64 64" aria-hidden="true"><ellipse cx="32" cy="46" rx="18" ry="6" fill="#e6b85c"/><path d="M32 44c0-10 3-17 7-20" stroke="#7c5338" stroke-width="3.5" stroke-linecap="round" fill="none"/><path d="M39 24c-7-4-12-1-14 3M39 24c7-4 11-1 13 4M39 24c0-7-5-10-9-9" stroke="#2f855a" stroke-width="3" stroke-linecap="round" fill="none"/></svg>',
  shell: '<svg class="terrain-decal" viewBox="0 0 64 64" aria-hidden="true"><path d="M18 42c0-11 6-18 14-18s14 7 14 18l-14 5z" fill="#f59e8b"/><path d="M32 24v23M24 27l8 20M40 27l-8 20" stroke="#c0564b" stroke-width="2" fill="none"/></svg>',
};

function getSquareBiome(sq) {
  if (MOUNTAIN_SQUARES.has(sq)) return 'mountain';
  if (OCEAN_SQUARES.has(sq)) return 'ocean';
  return 'forest';
}

function loadSavedBoardTheme() {
  try {
    const saved = localStorage.getItem(BOARD_THEME_STORAGE_KEY);
    if (saved === 'classic' || saved === 'map') return saved;
  } catch {
    // Ignore storage access errors
  }
  return 'map';
}

function saveBoardTheme(theme) {
  try {
    localStorage.setItem(BOARD_THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage access errors
  }
}

let boardTheme = loadSavedBoardTheme();

function initBoardScenery() {
  const container = document.getElementById('boardScenery');
  if (!container || container.childElementCount > 0) return;

  for (let r = 0; r < 8; r++) {
    const rank = 8 - r;
    for (let c = 0; c < 8; c++) {
      const sq = `${FILES[c]}${rank}`;
      const cell = document.createElement('div');
      const parity = (r + c) % 2 === 0 ? 'light' : 'dark';
      const biome = getSquareBiome(sq);
      cell.className = `terrain-sq biome-${biome} ${parity}`;
      cell.dataset.sq = sq;
      const decal = SCENERY_DECALS[sq];
      if (decal && SCENERY_SVGS[decal]) {
        cell.dataset.hasDecal = 'true';
        cell.innerHTML = SCENERY_SVGS[decal];
      }
      container.appendChild(cell);
    }
  }
}

function syncBoardScenery() {
  const container = document.getElementById('boardScenery');
  if (!container) return;
  container.querySelectorAll('.terrain-sq[data-has-decal="true"]').forEach((cell) => {
    const sq = cell.dataset.sq;
    cell.classList.toggle('has-piece', Boolean(sq && game.get(sq)));
  });
}

function applyBoardTheme(theme) {
  boardTheme = theme === 'classic' ? 'classic' : 'map';
  saveBoardTheme(boardTheme);
  const stage = document.getElementById('boardStage');
  if (stage) {
    stage.classList.toggle('map-theme', boardTheme === 'map');
  }
  const btn = document.getElementById('boardThemeBtn');
  if (btn) {
    btn.innerText = boardTheme === 'map' ? '🗺️ Map Board' : '♟️ Classic Board';
    btn.setAttribute('aria-pressed', boardTheme === 'map' ? 'true' : 'false');
  }
  syncBoardScenery();
}

let selectedPuzzleLevel = loadSavedPuzzleLevel();
let activePuzzle = null;
let activePuzzleLines = [];
let puzzleStep = 0;
let puzzleHintStage = 0;
const seenPuzzlesByLevel = { easy: [], medium: [], challenging: [], hard: [] };
let staticPuzzleBankCache = null;

let puzzleCatalogPromise = null;

async function ensurePuzzleCatalog() {
  if (staticPuzzleBankCache) return staticPuzzleBankCache;
  if (!puzzleCatalogPromise) {
    puzzleCatalogPromise = fetch('./puzzle.json')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((parsed) => {
        if (!Array.isArray(parsed)) throw new Error('Invalid puzzle bank');
        staticPuzzleBankCache = parsed;
        return staticPuzzleBankCache;
      })
      .catch((err) => {
        console.warn('Could not load puzzle catalog:', err);
        puzzleCatalogPromise = null;
        return null;
      });
  }
  return puzzleCatalogPromise;
}

function getPuzzlesForLevel(level) {
  if (!Array.isArray(staticPuzzleBankCache)) return [];
  return staticPuzzleBankCache
    .filter(p => p.level === level)
    .sort((a, b) => (a.rating || 0) - (b.rating || 0));
}

function updateModeUi() {
  document.querySelectorAll('.mode-btn').forEach((btn) => {
    const isActive = btn.dataset.mode === gameMode;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
  });
  const botGroup = document.getElementById('botLevelGroup');
  if (botGroup) {
    botGroup.classList.toggle('hidden', gameMode !== 'bot');
  }
  document.querySelectorAll('.bot-level-btn').forEach((btn) => {
    const isActive = btn.dataset.botLevel === selectedBotLevel;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
  });
}

function renderChapterIndex() {
  const listEl = document.getElementById('puzzleChapterList');
  const headingEl = document.getElementById('chapterHeading');
  const meta = PUZZLE_LEVEL_META[selectedPuzzleLevel] || PUZZLE_LEVEL_META.easy;
  const pool = getPuzzlesForLevel(selectedPuzzleLevel);
  const solvedIds = loadSolvedPuzzleIds();
  const solvedInLevel = pool.filter(p => solvedIds.has(String(p.id))).length;
  const totalInLevel = pool.length || 9;

  if (headingEl) {
    headingEl.textContent = `📖 ${meta.label} Chapters (${solvedInLevel}/${totalInLevel} ⭐)`;
  }
  if (!listEl) return;
  listEl.textContent = '';

  pool.forEach((p, idx) => {
    const isSolved = solvedIds.has(String(p.id));
    const isCurrent = Boolean(activePuzzle && activePuzzle.id === p.id);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chapter-btn';
    if (isSolved) btn.classList.add('solved');
    if (isCurrent) btn.classList.add('current');
    btn.dataset.puzzleId = p.id;
    btn.title = `${idx + 1}. ${p.storyTitle || p.theme || p.id} (${p.goal || 'Puzzle'}) — ${isSolved ? 'Completed' : 'Not finished yet'}`;

    const star = document.createElement('span');
    star.className = 'chapter-star';
    star.textContent = isSolved ? '⭐' : '☆';

    const label = document.createElement('span');
    label.className = 'chapter-label';
    label.textContent = `${idx + 1}. ${p.storyTitle || p.theme || p.id}`;

    btn.appendChild(star);
    btn.appendChild(label);
    btn.addEventListener('click', () => {
      loadPuzzle(selectedPuzzleLevel, p.id);
    });
    listEl.appendChild(btn);
  });
}

function clearPuzzleState() {
  activePuzzle = null;
  activePuzzleLines = [];
  puzzleStep = 0;
  puzzleHintStage = 0;
  if (puzzleRetryTimer) {
    clearTimeout(puzzleRetryTimer);
    puzzleRetryTimer = null;
  }
}

function renderPuzzleStory(puzzle, extraClueText = null) {
  const box = document.getElementById('messageBox');
  if (!box || !puzzle) return;
  box.textContent = '';

  const card = document.createElement('div');
  card.className = 'story-card';

  const header = document.createElement('div');
  header.className = 'story-header';
  const titleText = puzzle.storyTitle || puzzle.theme || 'Pokémon Mission';
  const goalText = puzzle.goal ? ` • ${puzzle.goal}` : '';
  header.textContent = `📖 ${titleText}${goalText}`;
  card.appendChild(header);

  const body = document.createElement('div');
  body.className = 'story-body';
  body.textContent = puzzle.story || puzzle.hint || 'Solve this puzzle!';
  card.appendChild(body);

  if (extraClueText) {
    const clue = document.createElement('div');
    clue.className = 'story-clue';
    clue.textContent = `💡 Story Clue: ${extraClueText} (Tap Hint again for the green arrow!)`;
    card.appendChild(clue);
  }

  box.appendChild(card);
}

function updatePuzzleUi() {
  const solvedIds = loadSolvedPuzzleIds();
  document.querySelectorAll('.level-btn').forEach((btn) => {
    const lvl = btn.dataset.level;
    const isActive = lvl === selectedPuzzleLevel;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');

    const pool = getPuzzlesForLevel(lvl);
    const total = pool.length || 9;
    const lvlSolved = pool.filter(p => solvedIds.has(String(p.id))).length;
    const badge = btn.querySelector(`[data-level-progress="${lvl}"]`);
    if (badge) {
      badge.textContent = `${lvlSolved}/${total}`;
    }
    btn.classList.toggle('all-solved', pool.length > 0 && lvlSolved === pool.length);
  });
  const starsEl = document.getElementById('puzzleStars');
  if (starsEl) {
    starsEl.innerText = `⭐ ${solvedIds.size} / ${TOTAL_PUZZLE_COUNT} solved`;
  }
  const descEl = document.getElementById('puzzleLevelDesc');
  if (descEl) {
    const meta = PUZZLE_LEVEL_META[selectedPuzzleLevel] || PUZZLE_LEVEL_META.easy;
    if (activePuzzle) {
      const idxText = activePuzzle.indexInLevel && activePuzzle.totalInLevel
        ? ` #${activePuzzle.indexInLevel}/${activePuzzle.totalInLevel}`
        : '';
      const themeText = activePuzzle.theme ? ` • ${activePuzzle.theme}` : '';
      const doneText = activePuzzle.solved ? ' ✓' : '';
      descEl.innerText = `${meta.label}${idxText}${themeText}${doneText}`;
    } else {
      descEl.innerText = meta.desc;
    }
  }
  renderChapterIndex();
}

function computeDests() {
  const dests = new Map();
  for (const sq of SQUARES) {
    const moves = game.moves({ square: sq, verbose: true });
    if (moves.length) {
      dests.set(sq, moves.map(m => m.to));
    }
  }
  return dests;
}

function getTurnColor() {
  return game.turn() === 'w' ? 'white' : 'black';
}

function updateControls() {
  for (const id of ['aiMoveBtn', 'hintBtn', 'teachBtn']) {
    const btn = document.getElementById(id);
    if (btn) {
      btn.disabled = isAiThinking;
    }
  }
}

function clearHintArrows() {
  if (board) {
    board.setAutoShapes([]);
  }
}

function cancelPendingAi() {
  gameEpoch++;
  if (autoMoveTimer) {
    clearTimeout(autoMoveTimer);
    autoMoveTimer = null;
  }
  if (puzzleRetryTimer) {
    clearTimeout(puzzleRetryTimer);
    puzzleRetryTimer = null;
  }
  isAiThinking = false;
  updateControls();
}

function getGameOverMessage() {
  if (game.isCheckmate()) {
    if (gameMode === 'pvp' && !activePuzzle) {
      return game.turn() === AI_COLOR
        ? 'Checkmate! White (Team Raichu) wins!'
        : 'Checkmate! Black (Team Gengar) wins!';
    }
    return game.turn() === AI_COLOR
      ? 'Checkmate! You win!'
      : 'Checkmate! Robot wins this round. Try New Game!';
  }
  if (game.isDraw()) {
    return "It's a draw! Great game!";
  }
  return null;
}

function playVictoryChime(isPlayerWin) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = isPlayerWin ? [523.25, 659.25, 783.99, 1046.5] : [440, 523.25];
    const now = ctx.currentTime;
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.24);
    });
  } catch {
    // Ignore AudioContext blocks in restricted browsers
  }
}

function hideCelebration() {
  if (celebrationFadeTimer) {
    clearTimeout(celebrationFadeTimer);
    celebrationFadeTimer = null;
  }
  if (celebrationHideTimer) {
    clearTimeout(celebrationHideTimer);
    celebrationHideTimer = null;
  }
  const overlay = document.getElementById('celebrationOverlay');
  const confetti = document.getElementById('celebrationConfetti');
  if (overlay) {
    overlay.classList.add('hidden');
    overlay.classList.remove('show', 'fading');
  }
  if (confetti) {
    confetti.innerHTML = '';
  }
}

function showCelebration(type) {
  hideCelebration();
  const overlay = document.getElementById('celebrationOverlay');
  const card = document.getElementById('celebrationCard');
  const title = document.getElementById('celebrationTitle');
  const subtitle = document.getElementById('celebrationSubtitle');
  const avatar = document.getElementById('celebrationAvatar');
  const confetti = document.getElementById('celebrationConfetti');
  if (!overlay || !card || !title || !subtitle || !avatar || !confetti) return;

  card.classList.remove('celebration-win', 'celebration-robot', 'celebration-draw', 'celebration-puzzle', 'celebration-pvp-black');
  if (type === 'win') {
    card.classList.add('celebration-win');
    title.innerText = 'CHECKMATE! YOU WIN!';
    subtitle.innerText = 'Awesome job, Chess Master! ⭐';
    avatar.src = './assets/king-white.png';
  } else if (type === 'pvp-black-win') {
    card.classList.add('celebration-pvp-black');
    title.innerText = 'CHECKMATE! BLACK WINS!';
    subtitle.innerText = 'Awesome game, Team Gengar! ⭐';
    avatar.src = './assets/king-black.png';
  } else if (type === 'puzzle-win') {
    card.classList.add('celebration-puzzle');
    title.innerText = 'PUZZLE SOLVED! ⭐';
    subtitle.innerText = 'Awesome tactic, Pokémon Master!';
    avatar.src = './assets/queen-white.png';
  } else if (type === 'robot-win') {
    card.classList.add('celebration-robot');
    title.innerText = 'CHECKMATE!';
    subtitle.innerText = 'Great try! Let’s play again! 💪';
    avatar.src = './assets/king-black.png';
  } else {
    card.classList.add('celebration-draw');
    title.innerText = 'GREAT GAME!';
    subtitle.innerText = "It's a tie! Both teams did great! 🤝";
    avatar.src = './assets/queen-white.png';
  }

  const colors = ['#facc15', '#ef4444', '#38bdf8', '#4ade80', '#f472b6', '#a855f7'];
  for (let i = 0; i < 26; i++) {
    const piece = document.createElement('span');
    const isStar = i % 3 === 0;
    piece.className = isStar ? 'confetti-piece star' : 'confetti-piece';
    if (isStar) {
      piece.textContent = '★';
    }
    const angle = (Math.PI * 2 * i) / 26 + (Math.random() * 0.22 - 0.11);
    const dist = 140 + Math.random() * 120;
    const tx = Math.round(Math.cos(angle) * dist);
    const ty = Math.round(Math.sin(angle) * dist);
    const rot = Math.round((Math.random() > 0.5 ? 1 : -1) * (180 + Math.random() * 360));
    const delay = (Math.random() * 0.14).toFixed(2);
    piece.style.setProperty('--tx', `${tx}px`);
    piece.style.setProperty('--ty', `${ty}px`);
    piece.style.setProperty('--rot', `${rot}deg`);
    piece.style.setProperty('--delay', `${delay}s`);
    piece.style.setProperty('--color', colors[i % colors.length]);
    confetti.appendChild(piece);
  }

  overlay.classList.remove('hidden', 'fading');
  void overlay.offsetWidth;
  overlay.classList.add('show');

  playVictoryChime(type === 'win' || type === 'puzzle-win' || type === 'pvp-black-win');

  celebrationFadeTimer = setTimeout(() => {
    celebrationFadeTimer = null;
    overlay.classList.remove('show');
    overlay.classList.add('fading');
  }, 1500);

  celebrationHideTimer = setTimeout(() => {
    celebrationHideTimer = null;
    hideCelebration();
  }, 1850);
}

function triggerGameOverCelebration() {
  if (game.isCheckmate()) {
    if (gameMode === 'pvp' && !activePuzzle) {
      showCelebration(game.turn() === AI_COLOR ? 'win' : 'pvp-black-win');
    } else {
      showCelebration(game.turn() === AI_COLOR ? 'win' : 'robot-win');
    }
  } else if (game.isDraw()) {
    showCelebration('draw');
  }
}

function matchesPuzzleMove(playedUci, expectedUci) {
  if (!expectedUci) return false;
  if (playedUci === expectedUci) return true;
  return expectedUci.length === 4 && playedUci.slice(0, 4) === expectedUci;
}

function refreshBoard() {
  if (!board) return;
  const canHumanMove =
    !isAiThinking &&
    !game.isGameOver() &&
    !(activePuzzle && activePuzzle.solved) &&
    (activePuzzle ? game.turn() === PLAYER_COLOR : (gameMode === 'pvp' || game.turn() === PLAYER_COLOR));
  const movableColor = canHumanMove
    ? (gameMode === 'pvp' && !activePuzzle ? getTurnColor() : 'white')
    : 'none';
  board.set({
    fen: game.fen(),
    turnColor: getTurnColor(),
    lastMove,
    check: game.inCheck(),
    movable: {
      color: movableColor,
      dests: canHumanMove ? computeDests() : new Map()
    }
  });
  updateControls();
  syncBoardScenery();
}

function scheduleAutoAiMove() {
  if (autoMoveTimer) {
    clearTimeout(autoMoveTimer);
  }
  const myEpoch = gameEpoch;
  autoMoveTimer = setTimeout(() => {
    autoMoveTimer = null;
    if (myEpoch === gameEpoch) {
      playAiMove();
    }
  }, 250);
}

function initBoard() {
  if (board) {
    refreshBoard();
    return;
  }
  const boardEl = document.getElementById('board');
  board = Chessground(boardEl, {
    fen: game.fen(),
    orientation: 'white',
    turnColor: 'white',
    drawable: {
      enabled: true,
      visible: true
    },
    movable: {
      color: 'white',
      free: false,
      dests: computeDests(),
      events: {
        after: (from, to) => {
          const allowTurn = activePuzzle
            ? game.turn() === PLAYER_COLOR
            : (gameMode === 'pvp' || game.turn() === PLAYER_COLOR);
          if (isAiThinking || !allowTurn) {
            refreshBoard();
            return;
          }
          try {
            const prevLastMove = lastMove;
            const move = game.move({ from, to, promotion: 'q' });
            if (!move) {
              refreshBoard();
              return;
            }
            lastMove = [from, to];
            clearHintArrows();
            if (autoMoveTimer) {
              clearTimeout(autoMoveTimer);
              autoMoveTimer = null;
            }
            if (puzzleRetryTimer) {
              clearTimeout(puzzleRetryTimer);
              puzzleRetryTimer = null;
            }
            gameEpoch++;
            refreshBoard();

            if (activePuzzle && !activePuzzle.solved) {
              const playedUci = `${move.from}${move.to}${move.promotion || ''}`;
              const isMateGoal = String(activePuzzle.goal || '').toLowerCase().includes('mate');
              const matchingLines = activePuzzleLines.filter(line =>
                matchesPuzzleMove(playedUci, line[puzzleStep])
              );

              if (
                (isMateGoal && game.isCheckmate()) ||
                (matchingLines.length > 0 && puzzleStep === matchingLines[0].length - 1)
              ) {
                activePuzzle.solved = true;
                markPuzzleSolved(activePuzzle.id);
                refreshBoard();
                updatePuzzleUi();
                if (game.isCheckmate()) {
                  document.getElementById('messageBox').innerText =
                    activePuzzle.solvedMessage || 'Checkmate! You win!';
                  showCelebration('win');
                } else {
                  document.getElementById('messageBox').innerText =
                    `⭐ ${activePuzzle.solvedMessage || 'Puzzle solved!'} Tap Puzzle for the next one!`;
                  showCelebration('puzzle-win');
                }
                return;
              }

              if (matchingLines.length > 0) {
                activePuzzleLines = matchingLines;
                puzzleStep += 1;
                const replyUci = activePuzzleLines[0][puzzleStep];
                const myEpoch = gameEpoch;
                isAiThinking = true;
                refreshBoard();
                document.getElementById('messageBox').innerText =
                  'Great move! Watch how Black replies...';
                autoMoveTimer = setTimeout(() => {
                  autoMoveTimer = null;
                  if (myEpoch !== gameEpoch || !activePuzzle || activePuzzle.solved) return;
                  const rFrom = replyUci.slice(0, 2);
                  const rTo = replyUci.slice(2, 4);
                  const rPromo = replyUci.slice(4, 5) || 'q';
                  const replyMove = game.move({ from: rFrom, to: rTo, promotion: rPromo });
                  if (replyMove) {
                    lastMove = [rFrom, rTo];
                  }
                  puzzleStep += 1;
                  puzzleHintStage = 0;
                  isAiThinking = false;
                  refreshBoard();
                  document.getElementById('messageBox').innerText =
                    'Awesome! Now make the finishing move!';
                }, 450);
                return;
              }

              const myEpoch = gameEpoch;
              isAiThinking = true;
              refreshBoard();
              document.getElementById('messageBox').innerText =
                'Good try! That move lets Black escape — try another move, or tap Hint for a clue!';
              puzzleRetryTimer = setTimeout(() => {
                puzzleRetryTimer = null;
                if (myEpoch !== gameEpoch) return;
                game.undo();
                lastMove = prevLastMove;
                isAiThinking = false;
                refreshBoard();
              }, 550);
              return;
            }

            const gameOverMsg = getGameOverMessage();
            if (gameOverMsg) {
              document.getElementById('messageBox').innerText = gameOverMsg;
              triggerGameOverCelebration();
              return;
            }
            if (gameMode === 'pvp') {
              if (game.inCheck()) {
                document.getElementById('messageBox').innerText =
                  game.turn() === 'b'
                    ? "Check! Black's king (Gengar) needs help!"
                    : "Check! White's king (Raichu) needs help!";
              } else {
                document.getElementById('messageBox').innerText =
                  game.turn() === 'b'
                    ? "Black's turn! (Team Gengar)"
                    : "White's turn! (Team Raichu)";
              }
              return;
            }
            document.getElementById('messageBox').innerText = 'Nice move! Robot is thinking...';
            scheduleAutoAiMove();
          } catch (e) {
            refreshBoard();
          }
        }
      }
    }
  });
  const clearBoardBounds = () => {
    if (board && board.state && board.state.dom && board.state.dom.bounds) {
      board.state.dom.bounds.clear();
    }
  };
  boardEl.addEventListener('mousedown', clearBoardBounds, { capture: true });
  boardEl.addEventListener('touchstart', clearBoardBounds, { capture: true, passive: true });
  refreshBoard();
}

function showGameScreen() {
  document.getElementById('loginOverlay').classList.add('hidden');
  document.getElementById('gameContainer').classList.remove('hidden');
  initBoardScenery();
  applyBoardTheme(loadSavedBoardTheme());
  updateModeUi();
  updatePuzzleUi();
  initBoard();
  ensurePuzzleCatalog().then(() => {
    updatePuzzleUi();
  });
}

function showLoginScreen(errorMsg = '') {
  document.getElementById('gameContainer').classList.add('hidden');
  document.getElementById('loginOverlay').classList.remove('hidden');
  document.getElementById('loginError').innerText = errorMsg;
  document.getElementById('passwordInput').value = '';
}

async function verifyAuthToken(token) {
  const res = await fetch(AI_MOVE_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Auth-Token': token
    },
    body: JSON.stringify({ authCheck: true })
  });
  return { ok: res.ok, status: res.status };
}

async function initAuth() {
  const stored = getStoredToken();
  if (!stored) {
    showLoginScreen();
    return;
  }
  try {
    const result = await verifyAuthToken(stored);
    if (result.ok) {
      showGameScreen();
    } else if (result.status === 503) {
      showLoginScreen('Server authentication is not configured yet.');
    } else if (result.status === 429) {
      showLoginScreen('Too many failed attempts. Please wait a few minutes and try again.');
    } else {
      localStorage.removeItem(STORAGE_KEY);
      sessionStorage.removeItem(STORAGE_KEY);
      showLoginScreen('Session expired. Please log in again.');
    }
  } catch (err) {
    console.error('Auth verification failed:', err);
    showLoginScreen('Could not reach the server. Please try again.');
  }
}

initAuth();

document.getElementById('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = document.getElementById('usernameInput').value;
  const password = document.getElementById('passwordInput').value;
  const remember = document.getElementById('rememberInput').checked;
  const loginBtn = document.getElementById('loginBtn');
  const loginError = document.getElementById('loginError');

  loginBtn.disabled = true;
  loginError.innerText = '';
  try {
    const hash = await computeAuthHash(username, password);
    const result = await verifyAuthToken(hash);
    if (result.ok) {
      localStorage.removeItem(STORAGE_KEY);
      sessionStorage.removeItem(STORAGE_KEY);
      if (remember) {
        localStorage.setItem(STORAGE_KEY, hash);
      } else {
        sessionStorage.setItem(STORAGE_KEY, hash);
      }
      showGameScreen();
    } else if (result.status === 503) {
      loginError.innerText = 'Server authentication is not configured yet.';
    } else if (result.status === 429) {
      loginError.innerText = 'Too many failed attempts. Please wait a few minutes and try again.';
    } else {
      loginError.innerText = 'Oops! Wrong username or password.';
    }
  } catch (err) {
    console.error('Login request failed:', err);
    loginError.innerText = 'Could not reach the server. Please try again.';
  } finally {
    loginBtn.disabled = false;
  }
});

document.getElementById('logoutBtn').addEventListener('click', () => {
  cancelPendingAi();
  clearPuzzleState();
  hideCelebration();
  clearHintArrows();
  lastMove = undefined;
  localStorage.removeItem(STORAGE_KEY);
  sessionStorage.removeItem(STORAGE_KEY);
  updatePuzzleUi();
  showLoginScreen();
});

async function postJson(url, body) {
  const token = getStoredToken();
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Auth-Token': token
    },
    body: JSON.stringify(body)
  });
  if (res.status === 401) {
    localStorage.removeItem(STORAGE_KEY);
    sessionStorage.removeItem(STORAGE_KEY);
    showLoginScreen('Session expired. Please log in again.');
    throw new Error('Unauthorized');
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function renderHintList(validMoves) {
  const box = document.getElementById('messageBox');
  box.textContent = '';

  const list = document.createElement('div');
  list.className = 'hint-list';

  validMoves.forEach((m) => {
    const item = document.createElement('div');
    item.className = 'hint-item';

    const dot = document.createElement('span');
    dot.className = `hint-dot ${m.brush || 'green'}`;

    const content = document.createElement('div');

    const moveLine = document.createElement('div');
    moveLine.className = 'hint-move';
    moveLine.textContent = `Move ${m.piece}: ${m.from} \u2192 ${m.to}`;

    const reasonLine = document.createElement('div');
    reasonLine.className = 'hint-reason';
    reasonLine.textContent = m.reason || 'Looks like a helpful move!';

    content.appendChild(moveLine);
    content.appendChild(reasonLine);
    item.appendChild(dot);
    item.appendChild(content);

    item.addEventListener('click', () => {
      list.querySelectorAll('.hint-item').forEach(el => el.classList.remove('active'));
      item.classList.add('active');
      if (board) {
        board.setAutoShapes([{ orig: m.from, dest: m.to, brush: m.brush || 'green' }]);
      }
    });

    list.appendChild(item);
  });

  box.appendChild(list);
}

document.getElementById('teachBtn').addEventListener('click', async () => {
  const gameOverMsg = getGameOverMessage();
  if (gameOverMsg) {
    document.getElementById('messageBox').innerText = gameOverMsg;
    return;
  }
  if (isAiThinking) {
    document.getElementById('messageBox').innerText = 'Wait for Robot to finish its move, then tap Teach Me!';
    return;
  }
  const myEpoch = gameEpoch;
  const expectedFen = game.fen();
  document.getElementById('messageBox').innerText = 'Thinking...';
  try {
    const data = await postJson(TEACH_URL, { fen: expectedFen });
    if (myEpoch !== gameEpoch || game.fen() !== expectedFen) return;
    document.getElementById('messageBox').innerText = data.explanation || data.text || 'Here is a tip!';
  } catch (e) {
    if (myEpoch !== gameEpoch) return;
    console.error(e);
    document.getElementById('messageBox').innerText = 'Coach is sleeping. Try again.';
  }
});

document.getElementById('hintBtn').addEventListener('click', async () => {
  if (activePuzzle && activePuzzle.solved) {
    document.getElementById('messageBox').innerText =
      'You already solved this puzzle! Tap Puzzle for the next one!';
    return;
  }
  const gameOverMsg = getGameOverMessage();
  if (gameOverMsg) {
    document.getElementById('messageBox').innerText = gameOverMsg;
    return;
  }
  if (isAiThinking || ((activePuzzle || gameMode === 'bot') && game.turn() !== PLAYER_COLOR)) {
    document.getElementById('messageBox').innerText = 'Wait for Robot to finish its move, then tap Hint!';
    return;
  }
  if (activePuzzle && activePuzzleLines.length > 0 && activePuzzleLines[0][puzzleStep]) {
    const expectedUci = activePuzzleLines[0][puzzleStep];
    const from = expectedUci.slice(0, 2);
    const to = expectedUci.slice(2, 4);
    const piece = game.get(from);
    const pieceName = piece ? getPokemonPieceName(piece.color, piece.type) : 'Your piece';

    if (puzzleHintStage === 0) {
      puzzleHintStage = 1;
      clearHintArrows();
      const clueText = puzzleStep === 0
        ? (activePuzzle.hint || 'Look closely at how your Pokémon can work together!')
        : `Your ${pieceName} has the winning follow-up move!`;
      renderPuzzleStory(activePuzzle, clueText);
      return;
    }

    puzzleHintStage = 2;
    const reason = puzzleStep === 0
      ? (activePuzzle.hint || 'Follow the green arrow for the winning idea!')
      : 'Follow the green arrow to finish the puzzle!';
    if (board) {
      board.setAutoShapes([{ orig: from, dest: to, brush: 'green' }]);
    }
    renderHintList([{ from, to, brush: 'green', piece: pieceName, reason }]);
    return;
  }
  const myEpoch = gameEpoch;
  const expectedFen = game.fen();
  clearHintArrows();
  document.getElementById('messageBox').innerText = 'Looking for a hint...';
  try {
    const data = await postJson(HINT_URL, { fen: expectedFen });
    if (myEpoch !== gameEpoch || game.fen() !== expectedFen) return;

    const validMoves = Array.isArray(data.moves)
      ? data.moves.filter(m =>
          m &&
          typeof m.from === 'string' &&
          typeof m.to === 'string' &&
          game.moves({ square: m.from, verbose: true }).some(lm => lm.to === m.to)
        )
      : [];

    if (validMoves.length > 0) {
      if (board) {
        board.setAutoShapes(
          validMoves.map(m => ({ orig: m.from, dest: m.to, brush: m.brush || 'green' }))
        );
      }
      renderHintList(validMoves);
    } else {
      document.getElementById('messageBox').innerText = data.hints || data.text || 'Try a safe move.';
    }
  } catch (e) {
    if (myEpoch !== gameEpoch) return;
    console.error(e);
    document.getElementById('messageBox').innerText = 'No hints right now.';
  }
});

async function playAiMove() {
  if (isAiThinking) return;
  const gameOverMsg = getGameOverMessage();
  if (gameOverMsg) {
    document.getElementById('messageBox').innerText = gameOverMsg;
    refreshBoard();
    return;
  }
  if (game.turn() !== AI_COLOR) {
    document.getElementById('messageBox').innerText = "It's your turn! Move a white piece.";
    return;
  }

  const myEpoch = gameEpoch;
  const expectedFen = game.fen();
  isAiThinking = true;
  refreshBoard();
  document.getElementById('messageBox').innerText = 'Robot is thinking...';

  try {
    const data = await postJson(AI_MOVE_URL, { fen: expectedFen, level: selectedBotLevel });
    if (myEpoch !== gameEpoch || game.fen() !== expectedFen || game.turn() !== AI_COLOR) {
      return;
    }
    const moveUci = data.move || data.text;
    if (!moveUci) throw new Error('No move');
    const from = moveUci.slice(0, 2);
    const to = moveUci.slice(2, 4);
    const promotion = moveUci.slice(4, 5) || 'q';

    const piece = game.get(from);
    if (!piece || piece.color !== AI_COLOR) {
      throw new Error('Invalid AI color move');
    }

    const move = game.move({ from, to, promotion });
    if (!move) throw new Error('Illegal move');

    lastMove = [from, to];
    clearHintArrows();
    isAiThinking = false;
    refreshBoard();

    const afterMsg = getGameOverMessage();
    if (afterMsg) {
      document.getElementById('messageBox').innerText = afterMsg;
      triggerGameOverCelebration();
    } else if (game.inCheck()) {
      document.getElementById('messageBox').innerText = 'Check! Your king needs help!';
    } else {
      document.getElementById('messageBox').innerText = 'I played a move. Your turn!';
    }
  } catch (e) {
    if (myEpoch !== gameEpoch) return;
    console.error(e);
    isAiThinking = false;
    refreshBoard();
    document.getElementById('messageBox').innerText = 'Could not get a move. Tap AI Move to retry.';
  }
}

document.getElementById('aiMoveBtn').addEventListener('click', () => {
  if (activePuzzle) {
    document.getElementById('messageBox').innerText = activePuzzle.solved
      ? 'Puzzle solved! Tap Puzzle for the next one or New Game to play.'
      : "You're solving a puzzle! Try a move or tap Hint for a clue.";
    return;
  }
  if (gameMode === 'pvp') {
    document.getElementById('messageBox').innerText =
      "You're in 2 Players mode! Take turns moving White and Black, or switch to vs Robot.";
    return;
  }
  playAiMove();
});

document.getElementById('newGameBtn').addEventListener('click', () => {
  cancelPendingAi();
  clearPuzzleState();
  hideCelebration();
  clearHintArrows();
  lastMove = undefined;
  game.reset();
  refreshBoard();
  updatePuzzleUi();
  document.getElementById('messageBox').innerText = gameMode === 'pvp'
    ? "New 2-Player game! White's turn (Team Raichu)."
    : 'New game! Good luck.';
});

async function loadStaticPuzzleFallback(level, excludeIds, puzzleId = null) {
  await ensurePuzzleCatalog();
  if (!staticPuzzleBankCache) return null;
  if (puzzleId) {
    const requested = staticPuzzleBankCache.find(p => p.id === String(puzzleId).trim());
    if (requested) {
      const levelPool = getPuzzlesForLevel(requested.level);
      const idx = levelPool.findIndex(p => p.id === requested.id);
      const meta = PUZZLE_LEVEL_META[requested.level] || PUZZLE_LEVEL_META.easy;
      return {
        ...requested,
        levelLabel: meta.label,
        indexInLevel: idx >= 0 ? idx + 1 : 1,
        totalInLevel: levelPool.length || 1,
        totalPuzzles: staticPuzzleBankCache.length,
      };
    }
  }
  const pool = getPuzzlesForLevel(level);
  const candidates = pool.length > 0 ? pool : staticPuzzleBankCache;
  const excluded = new Set(Array.isArray(excludeIds) ? excludeIds.map(String) : []);
  let idx = candidates.findIndex(p => !excluded.has(p.id));
  if (idx === -1) idx = 0;
  const chosen = candidates[idx];
  const meta = PUZZLE_LEVEL_META[chosen?.level] || PUZZLE_LEVEL_META.easy;
  return chosen
    ? {
        ...chosen,
        levelLabel: meta.label,
        indexInLevel: idx + 1,
        totalInLevel: candidates.length,
        totalPuzzles: staticPuzzleBankCache.length,
      }
    : null;
}

async function loadPuzzle(level, puzzleId = null) {
  const targetLevel = PUZZLE_LEVEL_META[level] ? level : selectedPuzzleLevel;
  selectedPuzzleLevel = targetLevel;
  savePuzzleLevel(selectedPuzzleLevel);

  cancelPendingAi();
  clearPuzzleState();
  hideCelebration();
  clearHintArrows();
  lastMove = undefined;
  updatePuzzleUi();

  const myEpoch = gameEpoch;
  const excludeIds = seenPuzzlesByLevel[selectedPuzzleLevel] || [];
  const requestBody = puzzleId
    ? { level: selectedPuzzleLevel, puzzleId }
    : { level: selectedPuzzleLevel, excludeIds };
  document.getElementById('messageBox').innerText = 'Loading puzzle...';

  let data = null;
  try {
    data = await postJson(PUZZLE_URL, requestBody);
  } catch (e) {
    if (e && e.message === 'Unauthorized') return;
    console.warn('Puzzle API failed, falling back to static puzzle.json:', e);
    try {
      data = await loadStaticPuzzleFallback(selectedPuzzleLevel, excludeIds, puzzleId);
    } catch (fallbackErr) {
      console.error(fallbackErr);
    }
  }

  if (myEpoch !== gameEpoch) return;

  if (!data) {
    document.getElementById('messageBox').innerText = 'Puzzle service unavailable.';
    return;
  }
  if (!data.fen) {
    document.getElementById('messageBox').innerText = 'No puzzle returned.';
    return;
  }

  try {
    game.load(data.fen);
  } catch (loadErr) {
    console.error('Failed to load puzzle FEN:', loadErr);
    document.getElementById('messageBox').innerText = 'Puzzle service unavailable.';
    return;
  }

  if (Array.isArray(data.solution) && data.solution.length > 0) {
    activePuzzle = { ...data, solved: false };
    activePuzzleLines = [
      data.solution,
      ...(Array.isArray(data.altSolutions) ? data.altSolutions : []),
    ];
    puzzleStep = 0;
    puzzleHintStage = 0;

    const lvlKey = PUZZLE_LEVEL_META[data.level] ? data.level : selectedPuzzleLevel;
    const seen = seenPuzzlesByLevel[lvlKey];
    if (data.id) {
      if (seen.includes(data.id)) {
        seenPuzzlesByLevel[lvlKey] = [data.id];
      } else {
        seen.push(data.id);
      }
    }

    refreshBoard();
    updatePuzzleUi();
    renderPuzzleStory(data);
    if (!staticPuzzleBankCache) {
      ensurePuzzleCatalog().then(() => updatePuzzleUi());
    }
  } else {
    clearPuzzleState();
    refreshBoard();
    updatePuzzleUi();
    document.getElementById('messageBox').innerText = data.hint || 'Solve this puzzle!';
  }
}

async function stepChapter(delta) {
  await ensurePuzzleCatalog();
  const pool = getPuzzlesForLevel(selectedPuzzleLevel);
  if (pool.length === 0) {
    loadPuzzle(selectedPuzzleLevel);
    return;
  }
  const currIdx = activePuzzle ? pool.findIndex(p => p.id === activePuzzle.id) : -1;
  const nextIdx = currIdx === -1
    ? (delta > 0 ? 0 : pool.length - 1)
    : (currIdx + delta + pool.length) % pool.length;
  loadPuzzle(selectedPuzzleLevel, pool[nextIdx].id);
}

async function jumpToNextUnsolved() {
  await ensurePuzzleCatalog();
  const pool = getPuzzlesForLevel(selectedPuzzleLevel);
  if (pool.length === 0) {
    loadPuzzle(selectedPuzzleLevel);
    return;
  }
  const solvedIds = loadSolvedPuzzleIds();
  const startIdx = activePuzzle ? pool.findIndex(p => p.id === activePuzzle.id) : -1;
  let target = null;
  for (let offset = 1; offset <= pool.length; offset++) {
    const idx = (startIdx + offset + pool.length) % pool.length;
    if (!solvedIds.has(String(pool[idx].id))) {
      target = pool[idx];
      break;
    }
  }
  if (!target) {
    const meta = PUZZLE_LEVEL_META[selectedPuzzleLevel] || PUZZLE_LEVEL_META.easy;
    document.getElementById('messageBox').innerText =
      `🎉 You earned all ${pool.length} stars in ${meta.label}! Try the next difficulty level!`;
    return;
  }
  loadPuzzle(selectedPuzzleLevel, target.id);
}

function setGameMode(mode) {
  const nextMode = mode === 'pvp' ? 'pvp' : 'bot';
  gameMode = nextMode;
  saveGameMode(gameMode);
  cancelPendingAi();
  updateModeUi();
  refreshBoard();

  if (activePuzzle) {
    return;
  }
  const overMsg = getGameOverMessage();
  if (overMsg) {
    document.getElementById('messageBox').innerText = overMsg;
    return;
  }
  if (gameMode === 'pvp') {
    document.getElementById('messageBox').innerText = game.turn() === 'b'
      ? "👥 2 Players mode! Black's turn (Team Gengar)."
      : "👥 2 Players mode! White's turn (Team Raichu).";
  } else if (game.turn() === AI_COLOR) {
    document.getElementById('messageBox').innerText =
      `🤖 vs Robot (${BOT_LEVEL_LABELS[selectedBotLevel] || '🐣 Gentle'}) mode! Robot is thinking...`;
    scheduleAutoAiMove();
  } else {
    document.getElementById('messageBox').innerText =
      `🤖 vs Robot (${BOT_LEVEL_LABELS[selectedBotLevel] || '🐣 Gentle'}) mode! Your turn (White).`;
  }
}

function setBotLevel(level) {
  if (!BOT_LEVEL_LABELS[level]) return;
  selectedBotLevel = level;
  saveBotLevel(selectedBotLevel);
  updateModeUi();
  if (!activePuzzle && gameMode === 'bot') {
    document.getElementById('messageBox').innerText =
      `Robot level set to ${BOT_LEVEL_LABELS[selectedBotLevel]}!`;
  }
}

document.querySelectorAll('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    setGameMode(btn.dataset.mode);
  });
});

document.querySelectorAll('.bot-level-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    setBotLevel(btn.dataset.botLevel);
  });
});

document.querySelectorAll('.level-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    loadPuzzle(btn.dataset.level);
  });
});

document.getElementById('puzzleBtn').addEventListener('click', () => {
  loadPuzzle(selectedPuzzleLevel);
});

const prevPuzzleBtn = document.getElementById('prevPuzzleBtn');
if (prevPuzzleBtn) {
  prevPuzzleBtn.addEventListener('click', () => {
    stepChapter(-1);
  });
}

const nextPuzzleBtn = document.getElementById('nextPuzzleBtn');
if (nextPuzzleBtn) {
  nextPuzzleBtn.addEventListener('click', () => {
    stepChapter(1);
  });
}

const nextUnsolvedBtn = document.getElementById('nextUnsolvedBtn');
if (nextUnsolvedBtn) {
  nextUnsolvedBtn.addEventListener('click', () => {
    jumpToNextUnsolved();
  });
}

const boardThemeBtn = document.getElementById('boardThemeBtn');
if (boardThemeBtn) {
  boardThemeBtn.addEventListener('click', () => {
    applyBoardTheme(boardTheme === 'map' ? 'classic' : 'map');
  });
}
