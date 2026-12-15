import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRng, makePuzzle } from '../js/sudoku.js';
import { peers, findConflicts, findMistakes, isSolved, countCorrect, filledMask, countFilled } from '../js/board.js';

const solution = makePuzzle('easy', makeRng(1)).solution;
const empty = () => new Array(81).fill(0);

test('peers(0) has 20 indices in row, column and box', () => {
  const p = peers(0);
  assert.equal(p.length, 20);
  assert.equal(new Set(p).size, 20);
  assert.ok(p.includes(8));
  assert.ok(p.includes(72));
  assert.ok(p.includes(20));
  assert.ok(!p.includes(0));
});

test('findConflicts: same row', () => {
  const b = empty(); b[0] = 5; b[8] = 5;
  assert.deepEqual(findConflicts(b), new Set([0, 8]));
});

test('findConflicts: same box', () => {
  const b = empty(); b[0] = 5; b[10] = 5;
  assert.deepEqual(findConflicts(b), new Set([0, 10]));
});

test('findConflicts: same column', () => {
  const b = empty(); b[0] = 5; b[72] = 5;
  assert.deepEqual(findConflicts(b), new Set([0, 72]));
});

test('findConflicts: solved grid and empty cells have none', () => {
  assert.equal(findConflicts(solution).size, 0);
  assert.equal(findConflicts(empty()).size, 0);
});

test('countCorrect and isSolved', () => {
  assert.equal(countCorrect(solution, solution), 81);
  assert.equal(isSolved(solution, solution), true);
  const b = solution.slice();
  for (const i of [0, 1, 2]) b[i] = (solution[i] % 9) + 1;
  for (const i of [10, 20, 30, 40, 50]) b[i] = 0;
  assert.equal(countCorrect(b, solution), 73);
  assert.equal(isSolved(b, solution), false);
  const e = solution.slice(); e[5] = 0;
  assert.equal(isSolved(e, solution), false);
  const w = solution.slice(); w[5] = (w[5] % 9) + 1;
  assert.equal(isSolved(w, solution), false);
});

test('filledMask and countFilled', () => {
  const b = empty(); b[0] = 3; b[40] = 7; b[80] = 1;
  const m = filledMask(b);
  assert.equal(m.length, 81);
  assert.equal(m[0], '1'); assert.equal(m[40], '1'); assert.equal(m[80], '1'); assert.equal(m[1], '0');
  assert.equal(countFilled(b), 3);
  assert.equal(countFilled(b), [...m].filter((c) => c === '1').length);
});

test('findMistakes marks only wrong player entries', () => {
  const { givens, solution } = makePuzzle('easy', makeRng(3));
  const empties = givens.map((g, i) => (g === 0 ? i : -1)).filter((i) => i >= 0);
  const [wrong, right, blank] = empties;
  const givenIdx = givens.findIndex((g) => g !== 0);
  const board = givens.slice();
  board[wrong] = (solution[wrong] % 9) + 1; // always differs from the answer
  board[right] = solution[right];
  const odd = givens.slice();
  odd[givenIdx] = (solution[givenIdx] % 9) + 1; // a given that differs is still never marked
  const boardWithOddGiven = board.slice();
  boardWithOddGiven[givenIdx] = odd[givenIdx];
  assert.deepEqual([...findMistakes(board, givens, solution)], [wrong]);
  assert.ok(!findMistakes(board, givens, solution).has(blank));
  assert.ok(!findMistakes(boardWithOddGiven, odd, solution).has(givenIdx));
});
