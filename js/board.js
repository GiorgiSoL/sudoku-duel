// Board analysis helpers. Grid = number[81], row-major, 0 = empty.

const PEERS = Array.from({ length: 81 }, (_, i) => {
  const r = Math.floor(i / 9), c = i % 9;
  const br = r - (r % 3), bc = c - (c % 3);
  const set = new Set();
  for (let k = 0; k < 9; k++) {
    set.add(r * 9 + k);
    set.add(k * 9 + c);
    set.add((br + Math.floor(k / 3)) * 9 + bc + (k % 3));
  }
  set.delete(i);
  return [...set];
});

/** The 20 indices sharing a row, column or box with i. */
export function peers(i) {
  return PEERS[i].slice();
}

/** Indices whose non-zero digit is duplicated among its peers. */
export function findConflicts(board) {
  const out = new Set();
  for (let i = 0; i < 81; i++) {
    if (board[i] === 0) continue;
    for (const p of PEERS[i]) {
      if (board[p] === board[i]) { out.add(i); break; }
    }
  }
  return out;
}

/** Number of cells (givens included) matching the solution. */
export function countCorrect(board, solution) {
  let n = 0;
  for (let i = 0; i < 81; i++) if (board[i] === solution[i]) n++;
  return n;
}

export function isSolved(board, solution) {
  return countCorrect(board, solution) === 81;
}

/** 81 chars: '1' for filled cells, '0' for empty. */
export function filledMask(board) {
  return board.map((v) => (v !== 0 ? '1' : '0')).join('');
}

export function countFilled(board) {
  return board.reduce((n, v) => n + (v !== 0 ? 1 : 0), 0);
}

/** Player-entered digits that differ from the solution (givens never count). */
export function findMistakes(board, givens, solution) {
  const out = new Set();
  for (let i = 0; i < 81; i++) {
    if (givens[i] === 0 && board[i] !== 0 && board[i] !== solution[i]) out.add(i);
  }
  return out;
}
