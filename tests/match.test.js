import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRng } from '../js/sudoku.js';
import {
  CODE_CHARS, makeCode, normalizeCode, peerId, DEFAULT_SETTINGS,
  sanitizeSettings, difficultyFor, parseMessage, decideFinish, decideTimeout,
} from '../js/match.js';

const grid = (v = 0) => Array(81).fill(v);
const progress = (o = {}) => ({ type: 'progress', mask: '0'.repeat(81), filled: 3, correct: 2, ...o });

test('makeCode', () => {
  assert.match(makeCode(makeRng(1)), /^[A-HJ-NP-Z2-9]{4}$/);
  assert.match(makeCode(() => 0.999999), /^[A-HJ-NP-Z2-9]{4}$/);
  assert.equal(CODE_CHARS.length, 32);
});

test('normalizeCode and peerId', () => {
  assert.equal(normalizeCode(' kx7p '), 'KX7P');
  for (const bad of ['KX0P', 'KX7', 'KX7PQ', null, 5]) assert.equal(normalizeCode(bad), null);
  assert.equal(peerId('KX7P'), 'sudokuduel-kx7p');
});

test('sanitizeSettings', () => {
  assert.equal(sanitizeSettings({ minutes: 0 }).minutes, 1);
  assert.equal(sanitizeSettings({ minutes: 99 }).minutes, 60);
  assert.equal(sanitizeSettings({ mode: 'x' }).mode, 'same');
  assert.equal(sanitizeSettings({ minutes: '7' }).minutes, 7);
  assert.equal(sanitizeSettings(null).minutes, 5);
  assert.equal(sanitizeSettings({ hostDifficulty: 'zzz' }).hostDifficulty, 'medium');
  assert.equal(sanitizeSettings({ minutes: 'abc' }).minutes, 5);
});

test('difficultyFor', () => {
  const s = { ...DEFAULT_SETTINGS, mode: 'same', hostDifficulty: 'hard', guestDifficulty: 'easy' };
  assert.equal(difficultyFor(s, 'guest'), 'hard');
  assert.equal(difficultyFor({ ...s, mode: 'different' }, 'guest'), 'easy');
  assert.equal(difficultyFor({ ...s, mode: 'different' }, 'host'), 'hard');
});

test('parseMessage progress', () => {
  assert.deepEqual(parseMessage(progress()), progress());
  assert.deepEqual(parseMessage(JSON.stringify(progress())), progress());
  for (const bad of [progress({ mask: '0'.repeat(80) }), progress({ filled: 82 }), progress({ correct: -1 }),
    progress({ mask: '2'.repeat(81) }), { type: 'nope' }, 5, null, undefined, '{bad json', '"str"', []]) {
    assert.equal(parseMessage(bad), null);
  }
});

test('parseMessage other types', () => {
  assert.ok(parseMessage({ type: 'hello', v: 1 }));
  assert.equal(parseMessage({ type: 'hello', v: 2 }), null);
  assert.ok(parseMessage({ type: 'rematch' }));
  assert.deepEqual(parseMessage({ type: 'forfeit' }), { type: 'forfeit' });
  assert.deepEqual(parseMessage({ type: 'ping' }), { type: 'ping' });
  assert.deepEqual(parseMessage('{"type":"ping"}'), { type: 'ping' });
  assert.ok(parseMessage({ type: 'finished', elapsedMs: 5 }));
  assert.equal(parseMessage({ type: 'finished', elapsedMs: -1 }), null);
  assert.equal(parseMessage({ type: 'finished', elapsedMs: Infinity }), null);
  assert.ok(parseMessage({ type: 'resume', remainingMs: 0 }));
  assert.equal(parseMessage({ type: 'resume' }), null);
  const s = parseMessage({ type: 'settings', settings: { minutes: 99, mode: 'x' } });
  assert.equal(s.settings.minutes, 60);
  assert.equal(s.settings.mode, 'same');
  const start = { type: 'start', puzzle: { givens: grid(), solution: grid(1), difficulty: 'easy' },
    oppDifficulty: 'hard', durationMs: 1000 };
  assert.ok(parseMessage(start));
  assert.equal(parseMessage({ ...start, puzzle: { ...start.puzzle, solution: grid(0) } }), null);
  assert.equal(parseMessage({ ...start, puzzle: { ...start.puzzle, givens: grid(10) } }), null);
  assert.equal(parseMessage({ ...start, puzzle: { ...start.puzzle, givens: [0.5, ...grid().slice(1)] } }), null);
  assert.equal(parseMessage({ ...start, oppDifficulty: 'x' }), null);
  assert.equal(parseMessage({ ...start, puzzle: null }), null);
  assert.ok(parseMessage({ type: 'result', result: { winner: 'draw', reason: 'time' } }));
  assert.equal(parseMessage({ type: 'result', result: { winner: 'me', reason: 'time' } }), null);
  assert.equal(parseMessage({ type: 'result', result: { winner: 'host', reason: 'x' } }), null);
  assert.equal(parseMessage({ type: 'result' }), null);
});

test('parseMessage result optional fields', () => {
  const res = (o) => ({ type: 'result', result: { winner: 'host', reason: 'time', ...o } });
  assert.ok(parseMessage(res({ hostCorrect: 0, guestCorrect: 81, elapsedMs: 0 })));
  for (const bad of [{ hostCorrect: 'abc' }, { guestCorrect: 82 }, { hostCorrect: -1 }, { guestCorrect: 1.5 },
    { elapsedMs: -1 }, { elapsedMs: 'x' }, { elapsedMs: NaN }, { hostCorrect: null }]) {
    assert.equal(parseMessage(res(bad)), null);
  }
});

test('decideFinish', () => {
  const r = decideFinish(null, 'guest', 61000);
  assert.deepEqual(r, { winner: 'guest', reason: 'solved', elapsedMs: 61000 });
  assert.equal(decideFinish(r, 'host', 62000), null);
});

test('decideTimeout', () => {
  assert.deepEqual(decideTimeout(60, 55), { winner: 'host', reason: 'time', hostCorrect: 60, guestCorrect: 55 });
  assert.equal(decideTimeout(50, 70).winner, 'guest');
  assert.equal(decideTimeout(70, 70).winner, 'draw');
});

test('sanitizeSettings showMistakes defaults to true', () => {
  assert.equal(DEFAULT_SETTINGS.showMistakes, true);
  assert.equal(sanitizeSettings({}).showMistakes, true);
  assert.equal(sanitizeSettings({ showMistakes: false }).showMistakes, false);
  assert.equal(sanitizeSettings({ showMistakes: 'no' }).showMistakes, true);
  const m = parseMessage({ type: 'settings', settings: { minutes: 5 } });
  assert.equal(m.settings.showMistakes, true);
});
