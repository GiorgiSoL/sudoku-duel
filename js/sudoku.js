// Pure sudoku logic: solver, uniqueness check, puzzle generator.
// Grid: number[81], row-major, 0 = empty.

export const CLUES = { easy: 40, medium: 32, hard: 26 };
const MAX_ATTEMPTS = 20;
const ALL = 0x1ff;

export function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const boxOf = i => Math.floor(i / 27) * 3 + Math.floor((i % 9) / 3);

function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// Backtracking search. Calls onSolution(grid) for each solution found;
// stops when onSolution returns true. `rng` (optional) shuffles candidate order.
function search(grid, onSolution, rng) {
  const g = grid.slice();
  const rows = new Array(9).fill(0), cols = new Array(9).fill(0), boxes = new Array(9).fill(0);
  for (let i = 0; i < 81; i++) {
    const v = g[i];
    if (v === 0) continue;
    const bit = 1 << (v - 1), r = Math.floor(i / 9), c = i % 9, b = boxOf(i);
    if ((rows[r] | cols[c] | boxes[b]) & bit) return; // contradictory givens
    rows[r] |= bit; cols[c] |= bit; boxes[b] |= bit;
  }

  const rec = () => {
    let best = -1, bestMask = 0, bestCount = 10;
    for (let i = 0; i < 81; i++) {
      if (g[i] !== 0) continue;
      const mask = ALL & ~(rows[Math.floor(i / 9)] | cols[i % 9] | boxes[boxOf(i)]);
      let n = 0;
      for (let m = mask; m; m &= m - 1) n++;
      if (n < bestCount) {
        best = i; bestMask = mask; bestCount = n;
        if (n <= 1) break;
      }
    }
    if (best === -1) return onSolution(g);
    if (bestCount === 0) return false;
    const digits = [];
    for (let d = 1; d <= 9; d++) if (bestMask & (1 << (d - 1))) digits.push(d);
    if (rng) shuffle(digits, rng);
    const r = Math.floor(best / 9), c = best % 9, b = boxOf(best);
    for (const d of digits) {
      const bit = 1 << (d - 1);
      g[best] = d; rows[r] |= bit; cols[c] |= bit; boxes[b] |= bit;
      if (rec()) return true;
      g[best] = 0; rows[r] &= ~bit; cols[c] &= ~bit; boxes[b] &= ~bit;
    }
    return false;
  };
  rec();
}

export function solve(grid) {
  let result = null;
  search(grid, g => { result = g.slice(); return true; });
  return result;
}

export function countSolutions(grid, limit = 2) {
  let count = 0;
  search(grid, () => ++count >= limit);
  return count;
}

export function generateSolved(rng) {
  let result = null;
  search(new Array(81).fill(0), g => { result = g.slice(); return true; }, rng);
  return result;
}

function carve(solution, target, rng) {
  const givens = solution.slice();
  let count = 81;
  for (const i of shuffle(Array.from({ length: 81 }, (_, k) => k), rng)) {
    if (count <= target) break;
    const v = givens[i];
    givens[i] = 0;
    if (countSolutions(givens, 2) > 1) givens[i] = v;
    else count--;
  }
  return { givens, solution, count };
}

export function makePuzzle(difficulty, rng = Math.random) {
  const target = CLUES[difficulty];
  let best = null;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const p = carve(generateSolved(rng), target, rng);
    if (!best || p.count < best.count) best = p;
    if (p.count === target) break;
  }
  // If no attempt reaches the target (hard 26 can miss), the best attempt
  // (fewest givens) is returned. Tests use seeds that reach the exact count.
  return { givens: best.givens, solution: best.solution, difficulty };
}
