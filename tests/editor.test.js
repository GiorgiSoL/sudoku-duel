import test from 'node:test';
import assert from 'node:assert/strict';
import { createEditor } from '../js/editor.js';

const givens = () => { const g = new Array(81).fill(0); g[0] = 7; return g; };

test('input on a given cell does nothing', () => {
  const ed = createEditor(givens());
  ed.select(0); ed.input(5);
  assert.equal(ed.board[0], 7);
  assert.equal(ed.changed, false);
});

test('givens array is copied, not mutated', () => {
  const g = givens();
  const ed = createEditor(g);
  ed.select(1); ed.input(4);
  assert.equal(g[1], 0);
});

test('input(5) sets the digit, clears notes, and flags changed', () => {
  const ed = createEditor(givens());
  ed.select(1); ed.toggleNotes(); ed.input(2); ed.input(3); ed.toggleNotes();
  assert.equal(ed.changed, false);
  ed.input(5);
  assert.equal(ed.board[1], 5);
  assert.equal(ed.notes[1].size, 0);
  assert.equal(ed.changed, true);
});

test('notes mode toggles a note and leaves the digit at 0', () => {
  const ed = createEditor(givens());
  ed.select(1); ed.toggleNotes();
  ed.input(3);
  assert.ok(ed.notes[1].has(3));
  assert.equal(ed.board[1], 0);
  assert.equal(ed.changed, false);
  ed.input(3);
  assert.ok(!ed.notes[1].has(3));
  assert.equal(ed.board[1], 0);
});

test('same digit again is a no-op and pushes no history', () => {
  const ed = createEditor(givens());
  ed.select(1); ed.input(5); ed.input(5);
  assert.equal(ed.changed, false);
  ed.undo();
  assert.equal(ed.board[1], 0);
  ed.undo();
  assert.equal(ed.board[1], 0);
});

test('undo after input restores 0 and flags changed', () => {
  const ed = createEditor(givens());
  ed.select(1); ed.input(5); ed.undo();
  assert.equal(ed.board[1], 0);
  assert.equal(ed.changed, true);
});

test('undo restores notes; notes-only undo leaves changed false', () => {
  const ed = createEditor(givens());
  ed.select(1); ed.toggleNotes(); ed.input(3); ed.undo();
  assert.equal(ed.notes[1].size, 0);
  assert.equal(ed.changed, false);
});

test('undo with empty history is a no-op', () => {
  const ed = createEditor(givens());
  ed.undo();
  assert.equal(ed.changed, false);
  assert.equal(ed.board[0], 7);
});

test('undo history is capped at 200 steps', () => {
  const ed = createEditor(new Array(81).fill(0));
  for (let n = 0; n < 250; n++) ed.input(n % 2 === 0 ? 1 : 2);
  for (let n = 0; n < 300; n++) ed.undo();
  // 200 undos back from 250 changes leaves the state after change 50
  assert.equal(ed.board[0], 2);
});

test('erase clears a digit, or notes, and ignores givens', () => {
  const ed = createEditor(givens());
  ed.select(1); ed.input(5); ed.erase();
  assert.equal(ed.board[1], 0);
  assert.equal(ed.changed, true);
  ed.toggleNotes(); ed.input(4); ed.erase();
  assert.equal(ed.notes[1].size, 0);
  assert.equal(ed.changed, false);
  ed.erase(); // nothing to erase
  ed.select(0); ed.erase();
  assert.equal(ed.board[0], 7);
});

test('move(-1, 0) at row 0 stays at row 0; moves clamp and step', () => {
  const ed = createEditor(givens());
  ed.select(3); ed.move(-1, 0);
  assert.equal(ed.selected, 3);
  ed.move(1, 1);
  assert.equal(ed.selected, 13);
  ed.select(80); ed.move(1, 1);
  assert.equal(ed.selected, 80);
  ed.select(9); ed.move(0, -1);
  assert.equal(ed.selected, 9);
});

test('select ignores out-of-range indices', () => {
  const ed = createEditor(givens());
  ed.select(5); ed.select(81); ed.select(-1);
  assert.equal(ed.selected, 5);
});

test('select, move and toggleNotes reset changed', () => {
  for (const act of [(e) => e.select(2), (e) => e.move(1, 0), (e) => e.toggleNotes()]) {
    const ed = createEditor(givens());
    ed.select(1); ed.input(5);
    assert.equal(ed.changed, true);
    act(ed);
    assert.equal(ed.changed, false);
  }
});

test('after locked = true, input, erase and undo change nothing', () => {
  const ed = createEditor(givens());
  ed.select(1); ed.input(5);
  ed.locked = true;
  ed.input(6); ed.erase(); ed.undo();
  assert.equal(ed.board[1], 5);
  assert.equal(ed.changed, false);
  ed.toggleNotes(); ed.select(2); ed.input(3);
  assert.equal(ed.notes[2].size, 0);
  assert.equal(ed.board[2], 0);
  ed.select(4); ed.move(1, 0);
  assert.equal(ed.selected, 13);
});
