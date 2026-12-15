import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRng, solve, countSolutions, generateSolved, makePuzzle, CLUES } from '../js/sudoku.js';

const units = () => {
  const u = [];
  for (let i = 0; i < 9; i++) {
    u.push(Array.from({ length: 9 }, (_, k) => i * 9 + k));
    u.push(Array.from({ length: 9 }, (_, k) => k * 9 + i));
    const r = 3 * Math.floor(i / 3), c = 3 * (i % 3);
    u.push(Array.from({ length: 9 }, (_, k) => (r + Math.floor(k / 3)) * 9 + c + (k % 3)));
  }
  return u;
};

test('generateSolved returns a valid full grid', () => {
  const g = generateSolved(makeRng(7));
  assert.equal(g.length, 81);
  for (const u of units()) {
    assert.deepEqual(u.map(i => g[i]).sort(), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  }
});

test('countSolutions on empty and solved grids', () => {
  assert.equal(countSolutions(new Array(81).fill(0), 2), 2);
  assert.equal(countSolutions(generateSolved(makeRng(3)), 2), 1);
});

test('makeRng is deterministic and in [0,1)', () => {
  const a = makeRng(42), b = makeRng(42);
  for (let i = 0; i < 20; i++) {
    const x = a();
    assert.equal(x, b());
    assert.ok(x >= 0 && x < 1);
  }
});

for (const d of ['easy', 'medium', 'hard']) {
  for (let seed = 1; seed <= 5; seed++) {
    test(`makePuzzle ${d} seed ${seed}: exact clues, unique, consistent`, () => {
      const p = makePuzzle(d, makeRng(seed));
      assert.equal(p.difficulty, d);
      assert.equal(p.givens.filter(v => v !== 0).length, CLUES[d]);
      assert.equal(countSolutions(p.givens), 1);
      p.givens.forEach((v, i) => { if (v !== 0) assert.equal(v, p.solution[i]); });
      assert.deepEqual(solve(p.givens), p.solution);
    });
  }
}

test('same seed gives same puzzle', () => {
  assert.deepEqual(makePuzzle('medium', makeRng(9)), makePuzzle('medium', makeRng(9)));
});

test('hard generation is fast', () => {
  const t = performance.now();
  for (let s = 1; s <= 5; s++) makePuzzle('hard', makeRng(s));
  assert.ok(performance.now() - t < 5000);
});
