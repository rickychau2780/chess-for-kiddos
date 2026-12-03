// --- Config: Cloud Function URLs ---
const TEACH_URL = "https://us-central1-chess-for-kiddos.cloudfunctions.net/teach";
const HINT_URL = "https://us-central1-chess-for-kiddos.cloudfunctions.net/hint";
const AI_MOVE_URL = "https://us-central1-chess-for-kiddos.cloudfunctions.net/ai-move";
const PUZZLE_URL = "https://us-central1-chess-for-kiddos.cloudfunctions.net/puzzle";

// --- Chess engine setup ---
const game = new Chess();

const board = Chessground(document.getElementById("board"), {
  fen: game.fen(),
  orientation: "white",
  movable: {
    free: false,
    color: "white",
    dests: computeDests(),
    events: {
      after: onMove
    }
  }
});

// --- Helpers ---

function computeDests() {
  const dests = new Map();
  const squares = game.SQUARES || Object.keys(game.board());
  squares.forEach(sq => {
    const moves = game.moves({ square: sq, verbose: true });
    if (moves.length) {
      dests.set(sq, moves.map(m => m.to));
    }
  });
  return dests;
}

function refreshBoard() {
  board.set({
    fen: game.fen(),
    movable: {
      dests: computeDests()
    }
  });
}

function showMessage(text) {
  const box = document.getElementById("messageBox");
  box.innerText = text;
}

// --- Move