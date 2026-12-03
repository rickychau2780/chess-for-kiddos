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

const game = new Chess();
let board = null;
const PLAYER_COLOR = 'w';
const AI_COLOR = 'b';
let isAiThinking = false;
let gameEpoch = 0;
let autoMoveTimer = null;
let lastMove = undefined;
let celebrationFadeTimer = null;
let celebrationHideTimer = null;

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
  isAiThinking = false;
  updateControls();
}

function getGameOverMessage() {
  if (game.isCheckmate()) {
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

  card.classList.remove('celebration-win', 'celebration-robot', 'celebration-draw');
  if (type === 'win') {
    card.classList.add('celebration-win');
    title.innerText = 'CHECKMATE! YOU WIN!';
    subtitle.innerText = 'Awesome job, Chess Master! ⭐';
    avatar.src = './assets/king-white.png';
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

  playVictoryChime(type === 'win');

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
    showCelebration(game.turn() === AI_COLOR ? 'win' : 'robot-win');
  } else if (game.isDraw()) {
    showCelebration('draw');
  }
}

function refreshBoard() {
  if (!board) return;
  const canHumanMove = !isAiThinking && !game.isGameOver() && game.turn() === PLAYER_COLOR;
  board.set({
    fen: game.fen(),
    turnColor: getTurnColor(),
    lastMove,
    check: game.inCheck(),
    movable: {
      color: canHumanMove ? 'white' : 'none',
      dests: canHumanMove ? computeDests() : new Map()
    }
  });
  updateControls();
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
  board = Chessground(document.getElementById('board'), {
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
          if (isAiThinking || game.turn() !== PLAYER_COLOR) {
            refreshBoard();
            return;
          }
          try {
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
            gameEpoch++;
            refreshBoard();

            const gameOverMsg = getGameOverMessage();
            if (gameOverMsg) {
              document.getElementById('messageBox').innerText = gameOverMsg;
              triggerGameOverCelebration();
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
  refreshBoard();
}

function showGameScreen() {
  document.getElementById('loginOverlay').classList.add('hidden');
  document.getElementById('gameContainer').classList.remove('hidden');
  initBoard();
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
  hideCelebration();
  clearHintArrows();
  lastMove = undefined;
  localStorage.removeItem(STORAGE_KEY);
  sessionStorage.removeItem(STORAGE_KEY);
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
  const gameOverMsg = getGameOverMessage();
  if (gameOverMsg) {
    document.getElementById('messageBox').innerText = gameOverMsg;
    return;
  }
  if (isAiThinking || game.turn() !== PLAYER_COLOR) {
    document.getElementById('messageBox').innerText = 'Wait for Robot to finish its move, then tap Hint!';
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
    const data = await postJson(AI_MOVE_URL, { fen: expectedFen });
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
  playAiMove();
});

document.getElementById('newGameBtn').addEventListener('click', () => {
  cancelPendingAi();
  hideCelebration();
  clearHintArrows();
  lastMove = undefined;
  game.reset();
  refreshBoard();
  document.getElementById('messageBox').innerText = 'New game! Good luck.';
});

document.getElementById('puzzleBtn').addEventListener('click', async () => {
  cancelPendingAi();
  hideCelebration();
  clearHintArrows();
  lastMove = undefined;
  document.getElementById('messageBox').innerText = 'Loading puzzle...';
  try {
    const data = await postJson(PUZZLE_URL, { level: 'easy' });
    if (data.fen) {
      game.load(data.fen);
      refreshBoard();
      document.getElementById('messageBox').innerText = data.hint || 'Solve this puzzle!';
    } else {
      document.getElementById('messageBox').innerText = 'No puzzle returned.';
    }
  } catch (e) {
    console.error(e);
    document.getElementById('messageBox').innerText = 'Puzzle service unavailable.';
  }
});
