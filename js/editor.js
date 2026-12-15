// Editor state for the player's board. The UI calls these methods on every
// tap/keypress and re-renders from the public fields.

const HISTORY_LIMIT = 200;

export function createEditor(givens) {
  const fixed = givens.slice();
  const history = [];

  const ed = {
    board: fixed.slice(),
    notes: Array.from({ length: 81 }, () => new Set()),
    selected: 0,
    notesMode: false,
    locked: false,
    changed: false,

    select(i) {
      ed.changed = false;
      if (Number.isInteger(i) && i >= 0 && i < 81) ed.selected = i;
    },

    move(dRow, dCol) {
      ed.changed = false;
      const row = Math.min(8, Math.max(0, Math.floor(ed.selected / 9) + dRow));
      const col = Math.min(8, Math.max(0, (ed.selected % 9) + dCol));
      ed.selected = row * 9 + col;
    },

    toggleNotes() {
      ed.changed = false;
      ed.notesMode = !ed.notesMode;
    },

    input(d) {
      ed.changed = false;
      const i = ed.selected;
      if (ed.locked || fixed[i] !== 0) return;
      if (ed.notesMode) {
        if (ed.board[i] !== 0) return;
        pushHistory();
        const n = ed.notes[i];
        if (!n.delete(d)) n.add(d);
      } else {
        if (ed.board[i] === d) return;
        pushHistory();
        ed.board[i] = d;
        ed.notes[i].clear();
        ed.changed = true;
      }
    },

    erase() {
      ed.changed = false;
      const i = ed.selected;
      if (ed.locked || fixed[i] !== 0) return;
      if (ed.board[i] === 0 && ed.notes[i].size === 0) return;
      pushHistory();
      if (ed.board[i] !== 0) {
        ed.board[i] = 0;
        ed.changed = true;
      }
      ed.notes[i].clear();
    },

    undo() {
      ed.changed = false;
      if (ed.locked || history.length === 0) return;
      const snap = history.pop();
      ed.changed = snap.board.some((v, i) => v !== ed.board[i]);
      ed.board = snap.board;
      ed.notes = snap.notes.map((a) => new Set(a));
    },
  };

  function pushHistory() {
    history.push({ board: ed.board.slice(), notes: ed.notes.map((s) => [...s]) });
    if (history.length > HISTORY_LIMIT) history.shift();
  }

  return ed;
}
