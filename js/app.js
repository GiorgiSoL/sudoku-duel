// Match flow and state. The host is the authority: it makes the puzzles,
// runs the deciding clock and decides the winner. Rendering lives in ui.js.
import { makePuzzle } from './sudoku.js';
import { findConflicts, findMistakes, countCorrect, filledMask, countFilled, isSolved } from './board.js';
import {
  makeCode, normalizeCode, DEFAULT_SETTINGS, sanitizeSettings, difficultyFor,
  decideFinish, decideTimeout,
} from './match.js';
import { createLink } from './net.js';
import { createEditor } from './editor.js';
import * as ui from './ui.js';

const $ = (id) => document.getElementById(id);
const now = () => performance.now();

const GRACE_MS = 20000;
const STEP_MS = 1000;
const PROGRESS_MS = 250;
const MAX_REGENERATE = 5;

const ERRORS = {
  'not-found': 'No match found with that code.',
  unreachable: "Couldn't reach the match. Make sure your friend has the page open, or try switching one of you to Wi-Fi.",
  network: "Couldn't connect — try switching one player to Wi-Fi.",
  unsupported: "This browser can't connect. Try Chrome or Safari.",
  'code-taken': "Couldn't create a match. Try again.",
};

// Which incoming message types each role accepts, and in which phases.
// Progress is also accepted during the countdown: the opponent's countdown can
// end a moment earlier, and its first progress defines the mini-map givens.
// A hello mid-match means the guest reloaded: the old match is abandoned.
const ACCEPT = {
  host: {
    hello: ['lobby', 'countdown', 'game', 'result'], progress: ['countdown', 'game'],
    finished: ['game'], forfeit: ['countdown', 'game'],
  },
  guest: {
    settings: ['lobby'], start: ['lobby'], progress: ['countdown', 'game'],
    result: ['countdown', 'game'], resume: ['game'], rematch: ['result'],
  },
};

const s = {
  phase: 'home', // home | connecting | lobby | countdown | game | result
  role: null, // 'host' | 'guest'
  link: null,
  code: null,
  connected: false,
  friendLeft: false,
  settings: { ...DEFAULT_SETTINGS },
  puzzle: null, // own {givens, solution, difficulty}
  oppDifficulty: null,
  durationMs: 0,
  editor: null,
  startedAt: 0,
  endAt: 0,
  result: null,
  lastResult: null, // host: survives Rematch until the next start, for a late-returning guest
  oppGivens: null, // inferred from the opponent's first progress
  oppMask: null,
  oppFilled: 0,
  guestCorrect: 0, // host only: latest progress.correct from the guest
  finishedMs: null, // guest only: own solve time, resent after a reconnect
  timedOut: false, // guest only: own clock hit zero, waiting for result
};
const timers = { countdown: null, tick: null, progress: null, grace: null, copied: null, lobbyDrop: null };
let lastProgressAt = -Infinity;

const send = (msg) => { if (s.link) s.link.send(msg); };
const isHost = () => s.role === 'host';

function setPhase(name) {
  s.phase = name;
  ui.showScreen(name);
}

function stopTimers(...names) {
  for (const n of names) {
    clearTimeout(timers[n]);
    clearInterval(timers[n]);
    timers[n] = null;
  }
}
const stopMatchTimers = () => stopTimers('countdown', 'tick', 'progress', 'grace', 'lobbyDrop');
const inMatch = () => s.phase === 'countdown' || s.phase === 'game';
// Did this player's own forfeit end the match (they were the one away)?
const lostByForfeit = () => !!s.result && s.result.reason === 'forfeit' && s.result.winner !== s.role;

function setBanner(on) {
  $('banner').hidden = !on;
}

function setDot() {
  const dot = $('opp-dot');
  dot.classList.toggle('off', !s.connected);
  dot.title = s.connected ? 'Connected' : 'Disconnected';
}

// ---------- Home ----------

function goHome(note = '', target = 'home-note') {
  stopMatchTimers();
  if (s.link) s.link.close();
  Object.assign(s, {
    role: null, link: null, code: null, connected: false, friendLeft: false,
    editor: null, result: null, lastResult: null, puzzle: null,
  });
  setBanner(false);
  $('home-note').textContent = '';
  $('join-error').textContent = '';
  $(target).textContent = note;
  setPhase('home');
}

function createMatch() {
  if (!window.Peer) return goHome(ERRORS.unsupported);
  s.role = 'host';
  s.settings = { ...DEFAULT_SETTINGS };
  $('connecting-text').textContent = 'Creating match…';
  setPhase('connecting');
  openHost(0);
}

function openHost(regenerated) {
  const code = makeCode();
  const link = createLink({ Peer: window.Peer, role: 'host', code });
  s.link = link;
  s.code = code;
  link.on('open', () => {
    if (s.link !== link || s.phase !== 'connecting') return;
    s.connected = false;
    enterLobby();
  });
  link.on('error', (err) => {
    if (s.link !== link || s.phase !== 'connecting') return;
    if (err === 'code-taken' && regenerated < MAX_REGENERATE) {
      link.close();
      openHost(regenerated + 1);
      return;
    }
    goHome(ERRORS[err] || ERRORS.network);
  });
  wire(link);
}

function joinMatch(e) {
  e.preventDefault();
  const code = normalizeCode($('join-code').value);
  if (!code) {
    $('join-error').textContent = 'Codes are 4 letters or numbers.';
    return;
  }
  if (!window.Peer) return goHome(ERRORS.unsupported, 'join-error');
  s.role = 'guest';
  s.code = code;
  s.settings = { ...DEFAULT_SETTINGS };
  $('connecting-text').textContent = `Joining ${code}…`;
  setPhase('connecting');
  const link = createLink({ Peer: window.Peer, role: 'guest', code });
  s.link = link;
  link.on('open', () => {
    if (s.link !== link || s.phase !== 'connecting') return;
    s.connected = true;
    send({ type: 'hello', v: 1 });
    enterLobby();
  });
  link.on('error', (err) => {
    if (s.link !== link || s.phase !== 'connecting') return;
    goHome(ERRORS[err] || ERRORS.network, 'join-error');
  });
  wire(link);
}

function wire(link) {
  link.on('connected', () => { if (s.link === link) onConnected(); });
  link.on('disconnected', () => { if (s.link === link) onDisconnected(); });
  link.on('message', (msg) => { if (s.link === link) onMessage(msg); });
}

// ---------- Connection ----------

function onConnected() {
  s.connected = true;
  s.friendLeft = false;
  setDot();
  stopTimers('lobbyDrop');
  if (s.phase === 'lobby') {
    if (isHost() && s.lastResult) {
      // A guest returning after we ended the match (e.g. forfeit, then Rematch)
      // may still be in the old game: carry it game → result → lobby. A guest
      // that already saw these drops them via its phase rules.
      send({ type: 'result', result: s.lastResult });
      send({ type: 'rematch' });
    }
    if (isHost()) send({ type: 'settings', settings: s.settings });
    renderLobbyScreen();
  } else if (s.phase === 'countdown' || s.phase === 'game') {
    stopTimers('grace');
    setBanner(false);
    if (s.phase === 'game') {
      if (isHost()) send({ type: 'resume', remainingMs: Math.max(0, s.endAt - now()) });
      sendProgressNow();
      if (!isHost() && s.finishedMs !== null) send({ type: 'finished', elapsedMs: s.finishedMs });
    }
  } else if (s.phase === 'result' && isHost() && s.result) {
    send({ type: 'result', result: s.result }); // the guest may have missed it
  } else if (s.phase === 'result' && lostByForfeit()) {
    send({ type: 'forfeit' }); // guest: the host may still be waiting in the game
  }
}

function onDisconnected() {
  s.connected = false;
  if (hiddenAt !== null) droppedWhileHidden = true;
  setDot();
  switch (s.phase) {
    case 'lobby':
      // The host keeps waiting; the guest's link retries for GRACE_MS, and
      // only then does the guest give up (e.g. a phone that switched apps).
      if (isHost()) s.friendLeft = true;
      else if (!timers.lobbyDrop) {
        timers.lobbyDrop = setTimeout(() => {
          timers.lobbyDrop = null;
          if (s.phase === 'lobby' && !s.connected) goHome('Friend left');
        }, GRACE_MS);
      }
      renderLobbyScreen();
      break;
    case 'countdown':
    case 'game':
      setBanner(true);
      if (!timers.grace) timers.grace = setTimeout(forfeitWin, GRACE_MS);
      break;
    case 'result':
      // Away too long ourselves: keep the link retrying so a waiting host can
      // still hear our forfeit and carry us to the next lobby.
      if (lostByForfeit()) break;
      s.friendLeft = true;
      $('result-note').textContent = 'Friend left';
      if (!isHost()) {
        $('rematch-wait').hidden = true;
        s.link.close();
        s.link = null;
      }
      break;
    default:
      break;
  }
}

function forfeitWin() {
  timers.grace = null;
  if (checkAway()) return; // we were the one away: our own loss, not a win
  if (s.connected || !inMatch()) return;
  if (!isHost() && s.link) {
    s.link.close(); // stops the guest's reconnect attempts
    s.link = null;
  }
  endMatch({ winner: s.role, reason: 'forfeit' });
}

// ---------- Away detection ----------
// A page whose timers stopped for the whole grace period (a phone that
// switched apps, a sleeping laptop), or that was hidden that long while its
// link was lost, has abandoned the match: the friend may already have won by
// forfeit, so this side records its own loss. The host broadcasts it; a guest
// tells the host with 'forfeit'. A hidden page with a healthy link plays on:
// the friend's grace timer only starts once it sees the link drop.

let hiddenAt = document.hidden ? Date.now() : null;
let droppedWhileHidden = false;
let aliveAt = Date.now();

function checkAway() {
  const t = Date.now();
  const frozen = t - aliveAt >= GRACE_MS;
  aliveAt = t;
  const hiddenLong = hiddenAt !== null && t - hiddenAt >= GRACE_MS;
  const linkLost = !s.connected || droppedWhileHidden;
  if (!(frozen || (hiddenLong && linkLost)) || !inMatch() || s.result) return false;
  forfeitSelf();
  return true;
}

function forfeitSelf() {
  if (!isHost()) send({ type: 'forfeit' });
  endMatch({ winner: isHost() ? 'guest' : 'host', reason: 'forfeit' });
}

function onVisibility() {
  if (document.hidden) {
    hiddenAt = Date.now();
    droppedWhileHidden = false;
  } else {
    checkAway();
    hiddenAt = null;
  }
}

// ---------- Messages ----------

function onMessage(m) {
  const phases = ACCEPT[s.role] && ACCEPT[s.role][m.type];
  if (!phases || !phases.includes(s.phase)) return;
  switch (m.type) {
    case 'hello':
      // A guest page reloaded mid-match: that guest abandoned the match. The
      // fresh guest lands in the lobby; the host sees its forfeit win.
      if (inMatch()) endMatch({ winner: 'host', reason: 'forfeit' });
      send({ type: 'settings', settings: s.settings });
      break;
    case 'forfeit':
      endMatch({ winner: 'host', reason: 'forfeit' });
      break;
    case 'settings':
      s.settings = m.settings;
      renderLobbyScreen();
      break;
    case 'start':
      s.puzzle = m.puzzle;
      s.oppDifficulty = m.oppDifficulty;
      s.durationMs = m.durationMs;
      beginCountdown();
      break;
    case 'progress':
      if (!s.oppGivens) s.oppGivens = m.mask;
      s.oppMask = m.mask;
      s.oppFilled = m.filled;
      if (isHost()) s.guestCorrect = m.correct;
      renderOpponent();
      break;
    case 'finished':
      arbitrate('guest', m.elapsedMs);
      break;
    case 'result':
      endMatch(m.result);
      break;
    case 'resume':
      resync(m.remainingMs);
      break;
    case 'rematch':
      enterLobby();
      break;
    default:
      break;
  }
}

// ---------- Lobby ----------

function enterLobby() {
  setPhase('lobby');
  $('invite-url').hidden = true;
  renderLobbyScreen();
  if (isHost() && s.connected) send({ type: 'settings', settings: s.settings });
}

function renderLobbyScreen() {
  const host = isHost();
  $('room-label').textContent = host ? 'Your match code' : 'Match code';
  $('room-code').textContent = s.code;
  $('copy-link').hidden = !host;
  let status = s.connected ? 'Connected' : 'Reconnecting…';
  if (host) {
    status = s.connected ? 'Friend connected'
      : s.friendLeft ? 'Friend disconnected — waiting…' : 'Waiting for your friend…';
  }
  $('lobby-status').textContent = status;
  $('lobby-keep').hidden = !host || s.connected;
  ui.renderLobby($('settings'), s.settings, s.role);
  $('start').hidden = !host;
  $('start').disabled = !s.connected;
  $('lobby-wait').hidden = host;
}

function updateSettings(patch) {
  if (!isHost() || s.phase !== 'lobby') return;
  s.settings = sanitizeSettings({ ...s.settings, ...patch });
  renderLobbyScreen();
  if (s.connected) send({ type: 'settings', settings: s.settings });
}

function copyInvite() {
  const url = location.origin + location.pathname + '#' + s.code;
  const btn = $('copy-link');
  const fallback = () => {
    $('invite-url').textContent = url;
    $('invite-url').hidden = false;
  };
  if (!navigator.clipboard || !navigator.clipboard.writeText) return fallback();
  navigator.clipboard.writeText(url).then(() => {
    btn.textContent = 'Copied';
    stopTimers('copied');
    timers.copied = setTimeout(() => { btn.textContent = 'Copy invite link'; }, 2000);
  }, fallback);
}

function startMatch() {
  if (!isHost() || s.phase !== 'lobby' || !s.connected) return;
  const st = s.settings;
  const hostPuzzle = makePuzzle(difficultyFor(st, 'host'));
  const guestPuzzle = st.mode === 'same' ? hostPuzzle : makePuzzle(difficultyFor(st, 'guest'));
  s.puzzle = hostPuzzle;
  s.oppDifficulty = guestPuzzle.difficulty;
  s.durationMs = st.minutes * 60000;
  send({ type: 'start', puzzle: guestPuzzle, oppDifficulty: hostPuzzle.difficulty, durationMs: s.durationMs });
  // Until the guest reports, score the guest from its untouched puzzle.
  s.guestCorrect = countCorrect(guestPuzzle.givens, guestPuzzle.solution);
  beginCountdown();
}

// ---------- Countdown and game ----------

function beginCountdown() {
  Object.assign(s, {
    result: null, lastResult: null, editor: null, oppGivens: null, oppMask: null, oppFilled: 0,
    finishedMs: null, timedOut: false,
  });
  if (!isHost()) s.guestCorrect = 0;
  if (hiddenAt !== null) { // time away counts from the start
    hiddenAt = Date.now();
    droppedWhileHidden = false;
  }
  $('game-status').textContent = '';
  $('result-note').textContent = '';
  $('opp-diff').hidden = s.settings.mode !== 'different';
  $('opp-diff').textContent = `${ui.DIFF_LABEL[s.oppDifficulty]} puzzle`;
  renderOpponent();
  setDot();
  setPhase('countdown');
  // 1 s per step for both players so the start stays in sync; reduced motion
  // only removes the animation (see style.css).
  let n = 3;
  const step = () => {
    if (n === 0) {
      timers.countdown = null;
      startGame();
      return;
    }
    ui.renderCountdown($('countdown-num'), n);
    n -= 1;
    timers.countdown = setTimeout(step, STEP_MS);
  };
  step();
}

function startGame() {
  s.editor = createEditor(s.puzzle.givens);
  s.startedAt = now();
  s.endAt = s.startedAt + s.durationMs;
  setPhase('game');
  renderGame();
  sendProgressNow(); // lets the opponent infer our givens
  timers.tick = setInterval(tick, 200);
  tick();
}

function tick() {
  if (checkAway()) return;
  const left = s.endAt - now();
  ui.renderClock($('clock'), left);
  if (left > 0 || s.result || s.phase !== 'game') return;
  if (isHost()) {
    const own = countCorrect(s.editor.board, s.puzzle.solution);
    endMatch(decideTimeout(own, s.guestCorrect));
  } else if (!s.timedOut) {
    s.timedOut = true;
    s.editor.locked = true;
    $('game-status').textContent = 'Time — waiting for result…';
    renderGame();
  }
}

// Guest: the host's clock is authoritative after a reconnect.
function resync(remainingMs) {
  stopTimers('grace');
  setBanner(false);
  s.endAt = now() + remainingMs;
  if (s.timedOut && remainingMs > 0 && s.finishedMs === null) {
    s.timedOut = false;
    s.editor.locked = false;
    $('game-status').textContent = '';
    renderGame();
  }
  tick();
}

function renderGame() {
  if (!s.editor) return;
  const { board } = s.editor;
  const red = findConflicts(board);
  if (s.settings.showMistakes) {
    for (const i of findMistakes(board, s.puzzle.givens, s.puzzle.solution)) red.add(i);
  }
  ui.renderBoard($('board'), s.editor, red, s.puzzle.givens);
  $('notes').setAttribute('aria-pressed', String(s.editor.notesMode));
}

function renderOpponent() {
  ui.renderMiniMap($('opp-map'), s.oppMask, s.oppGivens);
  ui.renderOppCount($('opp-count'), s.oppFilled);
}

/** Runs one editor action, then syncs progress and checks for a solve. */
function act(fn) {
  if (s.phase !== 'game' || !s.editor) return;
  fn(s.editor);
  if (s.editor.changed) {
    queueProgress();
    checkSolved();
  }
  renderGame();
}

function checkSolved() {
  if (!isSolved(s.editor.board, s.puzzle.solution)) return;
  s.editor.locked = true;
  const elapsed = Math.round(now() - s.startedAt);
  sendProgressNow();
  if (isHost()) {
    arbitrate('host', elapsed);
  } else {
    s.finishedMs = elapsed;
    send({ type: 'finished', elapsedMs: elapsed });
    $('game-status').textContent = 'Solved — waiting for result…';
  }
}

function arbitrate(who, elapsedMs) {
  const result = decideFinish(s.result, who, elapsedMs);
  if (result) endMatch(result);
}

// At most one progress per PROGRESS_MS, with a trailing send of the latest state.
function queueProgress() {
  if (timers.progress) return;
  const wait = PROGRESS_MS - (now() - lastProgressAt);
  if (wait <= 0) sendProgressNow();
  else timers.progress = setTimeout(sendProgressNow, wait);
}

function sendProgressNow() {
  stopTimers('progress');
  if (!s.editor) return;
  lastProgressAt = now();
  const b = s.editor.board;
  send({ type: 'progress', mask: filledMask(b), filled: countFilled(b), correct: countCorrect(b, s.puzzle.solution) });
}

// ---------- Result ----------

function endMatch(result) {
  s.result = result;
  s.lastResult = result;
  stopMatchTimers();
  setBanner(false);
  if (s.editor) s.editor.locked = true;
  if (isHost()) send({ type: 'result', result });
  $('result-note').textContent = '';
  setPhase('result');
  ui.renderResult($('result'), result, s.role);
}

function rematch() {
  if (!isHost() || s.phase !== 'result') return;
  send({ type: 'rematch' });
  enterLobby();
}

// ---------- Input ----------

const ARROWS = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

function onKey(e) {
  if (s.phase !== 'game' || !s.editor) return;
  if (e.target instanceof Element && e.target.closest('input, textarea, select')) return;
  const k = e.key;
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && k.toLowerCase() === 'z') {
    e.preventDefault();
    act((ed) => ed.undo());
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (/^[1-9]$/.test(k)) act((ed) => ed.input(Number(k)));
  else if (k === 'Backspace' || k === 'Delete') act((ed) => ed.erase());
  else if (k === 'n' || k === 'N') act((ed) => ed.toggleNotes());
  else if (ARROWS[k]) act((ed) => ed.move(...ARROWS[k]));
  else return;
  e.preventDefault();
}

function bind() {
  $('create').addEventListener('click', createMatch);
  $('join-form').addEventListener('submit', joinMatch);
  $('join-code').addEventListener('input', () => { $('join-error').textContent = ''; });
  $('cancel').addEventListener('click', () => goHome());
  $('lobby-leave').addEventListener('click', () => goHome());
  $('leave').addEventListener('click', () => goHome());
  $('copy-link').addEventListener('click', copyInvite);
  $('start').addEventListener('click', startMatch);
  $('rematch').addEventListener('click', rematch);

  $('settings').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-field]');
    if (!b) return;
    const { field, value } = b.dataset;
    updateSettings({ [field]: field === 'minutes' ? Number(value) : field === 'showMistakes' ? value === 'on' : value });
  });
  $('settings').addEventListener('change', (e) => {
    if (e.target.id !== 'custom-minutes' || e.target.value === '') return;
    updateSettings({ minutes: e.target.value });
    // Clamped back to the current value, the lobby isn't rebuilt: show the real value.
    const m = s.settings.minutes;
    e.target.value = ui.PRESETS.includes(m) ? '' : String(m);
  });

  $('board').addEventListener('click', (e) => {
    const cell = e.target.closest('[data-i]');
    if (cell) act((ed) => ed.select(Number(cell.dataset.i)));
  });
  $('pad').addEventListener('click', (e) => {
    const b = e.target.closest('[data-digit]');
    if (b) act((ed) => ed.input(Number(b.dataset.digit)));
  });
  $('erase').addEventListener('click', () => act((ed) => ed.erase()));
  $('notes').addEventListener('click', () => act((ed) => ed.toggleNotes()));
  $('undo').addEventListener('click', () => act((ed) => ed.undo()));
  document.addEventListener('keydown', onKey);
}

// Dev aid for manual testing: fill all but one empty cell from the solution.
if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
  window.__debugFill = () => {
    if (s.phase !== 'game' || !s.editor || s.editor.locked) return 'not in a game';
    const ed = s.editor;
    const empty = [];
    for (let i = 0; i < 81; i++) if (ed.board[i] === 0) empty.push(i);
    for (const i of empty.slice(0, -1)) {
      ed.board[i] = s.puzzle.solution[i];
      ed.notes[i].clear();
    }
    if (empty.length) ed.select(empty[empty.length - 1]);
    queueProgress();
    renderGame();
    return `left cell ${empty[empty.length - 1]} empty`;
  };
}

bind();
// Close the link on tab close so the friend sees the disconnect at once
// rather than after WebRTC's own timeout.
window.addEventListener('pagehide', () => { if (s.link) s.link.close(); });
// The link is gone after pagehide, so a page restored from the back/forward
// cache starts over.
window.addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });
document.addEventListener('visibilitychange', onVisibility);
setInterval(checkAway, 1000);
const hashCode = normalizeCode(location.hash.slice(1));
if (hashCode) {
  $('join-code').value = hashCode;
  $('join').focus();
}
