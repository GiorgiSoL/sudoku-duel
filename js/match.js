// Match logic: room codes, settings, wire-message validation, result arbitration.
// Pure functions only; runs in the browser and in Node.

export const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DIFFICULTIES = ['easy', 'medium', 'hard'];
const MODES = ['same', 'different'];

export const DEFAULT_SETTINGS = { minutes: 5, mode: 'same', hostDifficulty: 'medium', guestDifficulty: 'medium', showMistakes: true };

export function makeCode(rng = Math.random) {
  let code = '';
  for (let i = 0; i < 4; i++) {
    const idx = Math.min(CODE_CHARS.length - 1, Math.floor(rng() * CODE_CHARS.length));
    code += CODE_CHARS[idx];
  }
  return code;
}

export function normalizeCode(input) {
  if (typeof input !== 'string') return null;
  const code = input.trim().toUpperCase();
  if (code.length !== 4) return null;
  for (const ch of code) if (!CODE_CHARS.includes(ch)) return null;
  return code;
}

export function peerId(code) {
  return 'sudokuduel-' + code.toLowerCase();
}

export function sanitizeSettings(s) {
  const src = s && typeof s === 'object' ? s : {};
  const n = Number(src.minutes);
  const minutes = Number.isFinite(n) && src.minutes !== null && src.minutes !== ''
    ? Math.min(60, Math.max(1, Math.round(n)))
    : DEFAULT_SETTINGS.minutes;
  const diff = (d, fallback) => (DIFFICULTIES.includes(d) ? d : fallback);
  return {
    minutes,
    mode: MODES.includes(src.mode) ? src.mode : DEFAULT_SETTINGS.mode,
    hostDifficulty: diff(src.hostDifficulty, DEFAULT_SETTINGS.hostDifficulty),
    guestDifficulty: diff(src.guestDifficulty, DEFAULT_SETTINGS.guestDifficulty),
    showMistakes: typeof src.showMistakes === 'boolean' ? src.showMistakes : DEFAULT_SETTINGS.showMistakes,
  };
}

export function difficultyFor(settings, role) {
  if (settings.mode === 'same' || role === 'host') return settings.hostDifficulty;
  return settings.guestDifficulty;
}

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const isNum = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0;
const isIntIn = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
const isGrid = (g, lo) => Array.isArray(g) && g.length === 81 && g.every((v) => isIntIn(v, lo, 9));

function validResult(r) {
  return isObj(r)
    && ['host', 'guest', 'draw'].includes(r.winner)
    && ['solved', 'time', 'forfeit'].includes(r.reason)
    && (r.elapsedMs === undefined || isNum(r.elapsedMs))
    && (r.hostCorrect === undefined || isIntIn(r.hostCorrect, 0, 81))
    && (r.guestCorrect === undefined || isIntIn(r.guestCorrect, 0, 81));
}

export function parseMessage(raw) {
  try {
    let m = raw;
    if (typeof m === 'string') m = JSON.parse(m);
    if (!isObj(m)) return null;
    switch (m.type) {
      case 'hello':
        return m.v === 1 ? m : null;
      case 'settings':
        return isObj(m.settings) ? { ...m, settings: sanitizeSettings(m.settings) } : null;
      case 'start': {
        const p = m.puzzle;
        if (!isObj(p) || !isGrid(p.givens, 0) || !isGrid(p.solution, 1)) return null;
        if (!DIFFICULTIES.includes(p.difficulty) || !DIFFICULTIES.includes(m.oppDifficulty)) return null;
        return isNum(m.durationMs) ? m : null;
      }
      case 'progress':
        return typeof m.mask === 'string' && /^[01]{81}$/.test(m.mask)
          && isIntIn(m.filled, 0, 81) && isIntIn(m.correct, 0, 81) ? m : null;
      case 'finished':
        return isNum(m.elapsedMs) ? m : null;
      case 'result':
        return validResult(m.result) ? m : null;
      case 'rematch':
        return m;
      case 'forfeit':
        return { type: 'forfeit' };
      case 'ping':
        return { type: 'ping' };
      case 'resume':
        return isNum(m.remainingMs) ? m : null;
      default:
        return null;
    }
  } catch {
    return null;
  }
}

export function decideFinish(result, who, elapsedMs) {
  if (result) return null;
  return { winner: who, reason: 'solved', elapsedMs };
}

export function decideTimeout(hostCorrect, guestCorrect) {
  const winner = hostCorrect > guestCorrect ? 'host' : guestCorrect > hostCorrect ? 'guest' : 'draw';
  return { winner, reason: 'time', hostCorrect, guestCorrect };
}
