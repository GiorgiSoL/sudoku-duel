// Rendering only: takes state, writes DOM. No game decisions live here.
import { peers } from './board.js';

export const DIFF_LABEL = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
export const PRESETS = [3, 5, 10, 15];
const DIFFS = ['easy', 'medium', 'hard'];

/** Whole seconds → "m:ss". */
export function formatTime(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function showScreen(name) {
  for (const sec of document.querySelectorAll('[data-screen]')) {
    if (sec !== document.body) sec.hidden = sec.dataset.screen !== name;
  }
  document.body.dataset.screen = name;
}

// Builds 9 boxes of 9 children once; returns the 81 children in row-major order.
function grid(el, tag, className) {
  if (el._cells) return el._cells;
  const cells = new Array(81);
  for (let b = 0; b < 9; b++) {
    const box = document.createElement('div');
    box.className = 'box';
    for (let k = 0; k < 9; k++) {
      const r = Math.floor(b / 3) * 3 + Math.floor(k / 3);
      const c = (b % 3) * 3 + (k % 3);
      const i = r * 9 + c;
      const cell = document.createElement(tag);
      cell.className = className;
      if (tag === 'button') {
        cell.type = 'button';
        cell.dataset.i = i;
      }
      box.append(cell);
      cells[i] = cell;
    }
    el.append(box);
  }
  el._cells = cells;
  return cells;
}

/** `givens` marks the fixed cells (the editor keeps its copy private). */
export function renderBoard(el, editor, conflicts, givens) {
  const cells = grid(el, 'button', 'cell');
  const { board, notes, selected } = editor;
  const near = new Set(peers(selected));
  const selDigit = board[selected];
  const focusInside = el.contains(document.activeElement);

  for (let i = 0; i < 81; i++) {
    const cell = cells[i];
    const v = board[i];
    const given = givens[i] !== 0;
    let cls = 'cell';
    if (given) cls += ' given';
    else if (v) cls += ' entry';
    if (i === selected) cls += ' selected';
    else if (selDigit && v === selDigit) cls += ' same';
    else if (near.has(i)) cls += ' peer';
    if (conflicts.has(i) && !given) cls += ' conflict';
    if (cell.className !== cls) cell.className = cls;

    if (v) {
      if (cell.textContent !== String(v) || cell.firstElementChild) cell.textContent = v;
    } else if (notes[i].size) {
      let html = '<span class="notes" aria-hidden="true">';
      for (let d = 1; d <= 9; d++) html += `<span>${notes[i].has(d) ? d : ''}</span>`;
      cell.innerHTML = html + '</span>';
    } else if (cell.firstChild) {
      cell.textContent = '';
    }

    const r = Math.floor(i / 9) + 1, c = (i % 9) + 1;
    const what = v ? `${v}${given ? ', given' : ''}${conflicts.has(i) ? ', conflict' : ''}`
      : notes[i].size ? `notes ${[...notes[i]].sort().join(' ')}` : 'empty';
    cell.setAttribute('aria-label', `Row ${r}, column ${c}: ${what}`);
    cell.tabIndex = i === selected ? 0 : -1;
  }
  el.classList.toggle('locked', editor.locked);
  if (focusInside && document.activeElement !== cells[selected]) cells[selected].focus();
}

/** Opponent positions only: givens grey, their entries yellow, empties blank. */
export function renderMiniMap(el, mask, givensMask) {
  const cells = grid(el, 'span', 'mini');
  for (let i = 0; i < 81; i++) {
    const filled = !!mask && mask[i] === '1';
    const given = filled && !!givensMask && givensMask[i] === '1';
    const cls = 'mini' + (given ? ' g' : filled ? ' f' : '');
    if (cells[i].className !== cls) cells[i].className = cls;
  }
}

export function renderOppCount(el, filled) {
  el.textContent = `${filled}/81 · ${Math.round((filled / 81) * 100)}%`;
}

/** Countdown display: rounds up so it reads 5:00 at the start and 0:00 at the end. */
export function renderClock(el, ms) {
  const text = formatTime(Math.ceil(Math.max(0, ms) / 1000));
  if (el.textContent !== text) el.textContent = text;
}

export function renderCountdown(el, n) {
  el.textContent = n;
  el.classList.remove('pop');
  void el.offsetWidth; // restart the animation (disabled under reduced motion)
  el.classList.add('pop');
}

function seg(field, options, current, labelId, extra = '') {
  const buttons = options.map(([value, label]) =>
    `<button type="button" data-field="${field}" data-value="${value}" data-key="${field}-${value}"`
    + ` aria-pressed="${String(value) === String(current)}">${label}</button>`).join('');
  return `<div class="seg" role="group" aria-labelledby="${labelId}">${buttons}${extra}</div>`;
}

function field(id, label, body) {
  return `<div class="field"><p class="label" id="${id}">${label}</p>${body}</div>`;
}

const diffOptions = DIFFS.map((d) => [d, DIFF_LABEL[d]]);

/** Host: editable controls. Guest: read-only summary, from the guest's point of view. */
export function renderLobby(el, settings, role) {
  // Unchanged settings: keep the DOM, so a half-typed custom value survives
  // re-renders such as the friend connecting.
  const key = role + JSON.stringify(settings);
  if (el._renderedKey === key) return;
  el._renderedKey = key;
  if (role !== 'host') {
    const rows = [['Timer', `${settings.minutes} min`],
      ['Puzzle', settings.mode === 'same' ? 'Same puzzle' : 'Different puzzles']];
    if (settings.mode === 'same') rows.push(['Difficulty', DIFF_LABEL[settings.hostDifficulty]]);
    else {
      rows.push(['Your difficulty', DIFF_LABEL[settings.guestDifficulty]]);
      rows.push(["Friend's difficulty", DIFF_LABEL[settings.hostDifficulty]]);
    }
    rows.push(['Show mistakes', settings.showMistakes ? 'On' : 'Off']);
    el.innerHTML = `<dl class="summary">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
    return;
  }

  const focusKey = el.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  const isPreset = PRESETS.includes(settings.minutes);
  const custom = `<label class="custom${isPreset ? '' : ' active'}"><span>Custom</span>`
    + `<input id="custom-minutes" data-key="custom" type="number" inputmode="numeric" min="1" max="60"`
    + ` value="${isPreset ? '' : settings.minutes}" placeholder="min" aria-label="Custom minutes"></label>`;
  const timer = seg('minutes', PRESETS.map((m) => [m, `${m} min`]), settings.minutes, 'lbl-timer', custom);
  let html = field('lbl-timer', 'Timer', timer)
    + field('lbl-mode', 'Puzzle', seg('mode', [['same', 'Same puzzle'], ['different', 'Different puzzles']], settings.mode, 'lbl-mode'));
  if (settings.mode === 'same') {
    html += field('lbl-diff', 'Difficulty', seg('hostDifficulty', diffOptions, settings.hostDifficulty, 'lbl-diff'));
  } else {
    html += field('lbl-hdiff', 'Your difficulty', seg('hostDifficulty', diffOptions, settings.hostDifficulty, 'lbl-hdiff'))
      + field('lbl-gdiff', "Friend's difficulty", seg('guestDifficulty', diffOptions, settings.guestDifficulty, 'lbl-gdiff'));
  }
  html += field('lbl-mistakes', 'Show mistakes',
    seg('showMistakes', [['on', 'On'], ['off', 'Off']], settings.showMistakes ? 'on' : 'off', 'lbl-mistakes'));
  el.innerHTML = html;
  if (focusKey) el.querySelector(`[data-key="${focusKey}"]`)?.focus();
}

function reasonText(result, role) {
  if (result.reason === 'solved') {
    const who = result.winner === role ? 'Solved' : 'Friend solved';
    return `${who} in ${formatTime((result.elapsedMs || 0) / 1000)}`;
  }
  if (result.reason === 'forfeit') return result.winner === role ? 'Friend disconnected' : 'You disconnected';
  const mine = role === 'host' ? result.hostCorrect : result.guestCorrect;
  const theirs = role === 'host' ? result.guestCorrect : result.hostCorrect;
  return `Time's up — ${mine} vs ${theirs} correct`;
}

export function renderResult(el, result, role) {
  const outcome = result.winner === 'draw' ? 'draw' : result.winner === role ? 'win' : 'lose';
  el.dataset.outcome = outcome;
  el.querySelector('#result-title').textContent = { win: 'You win', lose: 'You lose', draw: 'Draw' }[outcome];
  el.querySelector('#result-reason').textContent = reasonText(result, role);
  el.querySelector('#rematch').hidden = role !== 'host';
  el.querySelector('#rematch-wait').hidden = role === 'host' || result.reason === 'forfeit';
}
