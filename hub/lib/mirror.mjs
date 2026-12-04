// The live screen of a project's Claude Code session, for the session column of its page. While at least one page
// watches, the screen of the project's tmux pane is read four times a second (capture-pane, the visible screen
// only: Claude Code's fullscreen renderer leaves tmux no scrollback) and passed on when it changed. What the page
// types goes back with send-keys: text as one literal argument after "--", keys only from a fixed list.
// Every tmux call goes through sessions.mjs, with exact targets (=<name>:) and never an argument ending in ";".
// Nothing here starts a session, and nothing is read or typed for a project whose Claude Code is off.
import path from 'node:path';
import { tmuxName, isRunning, sharesTmuxName, runTmux, readTmux, NOT_ENABLED } from './sessions.mjs';
import { projectDir, readJson } from './state.mjs';

/** The named keys the page may send. Anything else is one printable character, or refused. */
export const KEYS = Object.freeze(['Enter', 'Escape', 'Up', 'Down', 'Left', 'Right', 'Tab', 'BTab', 'BSpace', 'PageUp', 'PageDown', 'Home', 'End', 'Space', 'WheelUp', 'WheelDown']);
// the wheel, as the mouse events Claude Code reads to scroll its own transcript (SGR mouse mode)
const WHEEL = { WheelUp: '\x1b[<64;1;1M', WheelDown: '\x1b[<65;1;1M' };
const FORMAT = '#{cursor_x} #{cursor_y} #{cursor_flag} #{pane_width} #{pane_height} #{mouse_sgr_flag}';
const POLL = 250, IDLE = 1000;
const MAX_TEXT = 100000;
const NOT_RUNNING = 'The session is not running. Start it first.';
const target = (project) => `=${tmuxName(project)}:`;

const enabled = (project, env) => {
  try { return readJson(path.join(projectDir(project, env), 'hub.json')).assistant?.enabled === true; } catch { return false; }
};
const sharedWords = (other) => `This project and "${other}" would share one session, so the hub does not type into it.`;

// The session the page may type into, or what stops it.
function ready(project, env) {
  if (!enabled(project, env)) return { error: NOT_ENABLED };
  const other = sharesTmuxName(project, env);
  if (other) return { error: sharedWords(other) };
  if (!isRunning(project)) return { error: NOT_RUNNING };
  return { t: target(project) };
}
const refused = (error) => ({ ok: false, status: 400, error });
function run(calls) {
  try { for (const args of calls) runTmux(args); } catch (e) {
    return { ok: false, error: `tmux could not send it: ${String(e.stderr || '').trim() || e.message}` };
  }
  return { ok: true };
}
// a run of ";" goes as key codes: tmux reads an argument that ends with ";" as the end of its command
const semicolons = (t, n) => {
  const calls = [];
  for (let i = 0; i < n; i += 500) calls.push(['send-keys', '-t', t, '-H', ...Array(Math.min(500, n - i)).fill('3b')]);
  return calls;
};
// tmux refuses a command longer than its message limit ("command too long": a 15,000-character send-keys passed
// and a 17,000-character one failed on tmux 3.8), so a long paste goes in pieces of at most this many bytes
export const PIECE = 8192;
const PASTE_START = '\x1b[200~', PASTE_END = '\x1b[201~';

/**
 * pieces(text) -> [string]: the text cut into pieces of at most PIECE bytes of UTF-8, between characters. A piece
 * that would end with ";" gives its last run of ";" to the next piece; a piece that is nothing but ";" is returned
 * as { semicolons: n }, typed as key codes.
 */
export function pieces(text) {
  const out = [];
  let cur = '', size = 0;
  const flush = () => {
    if (!cur) return;
    const tail = /;+$/.exec(cur);
    if (tail && tail[0].length === cur.length) { out.push({ semicolons: cur.length }); cur = ''; size = 0; return; }
    if (tail) { out.push(cur.slice(0, -tail[0].length)); cur = tail[0]; size = tail[0].length; return; }
    out.push(cur); cur = ''; size = 0;
  };
  for (const ch of text) {
    const n = Buffer.byteLength(ch, 'utf8');
    if (size + n > PIECE) flush();
    // a run of ";" handed on may itself fill a piece
    while (size + n > PIECE) flush();
    cur += ch; size += n;
  }
  flush();
  if (cur) out.push(/^;+$/.test(cur) ? { semicolons: cur.length } : cur);
  return out;
}

/**
 * sendText(project, text, env) -> { ok, error?, status? }: types the text into the session and presses Enter.
 * Control characters other than newlines and tabs are left out. Text with a newline, or too long for one tmux
 * command, goes as one bracketed paste (in pieces when long), so Claude Code takes it as one message.
 */
export function sendText(project, text, env = process.env) {
  if (typeof text !== 'string') return refused('Send the text as a string.');
  const clean = text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
  if (!clean.trim()) return refused('There is nothing to send.');
  if (clean.length > MAX_TEXT) return refused(`That is too long to type (the limit is ${MAX_TEXT} characters).`);
  const r = ready(project, env);
  if (r.error) return { ok: false, error: r.error };
  const calls = [];
  const paste = clean.includes('\n') || Buffer.byteLength(clean, 'utf8') > PIECE;
  // nothing inside a paste can end it early: with ESC taken out above, no "ESC [201~" is left in it
  for (const piece of pieces(paste ? PASTE_START + clean + PASTE_END : clean)) {
    if (typeof piece === 'string') calls.push(['send-keys', '-l', '-t', r.t, '--', piece]);
    else calls.push(...semicolons(r.t, piece.semicolons));
  }
  calls.push(['send-keys', '-t', r.t, 'Enter']);
  return run(calls);
}

const printable = (k) => typeof k === 'string' && [...k].length === 1 && /^\P{C}$/u.test(k);

/**
 * sendKey(project, key, env) -> { ok, error?, status? }: one of KEYS, or one printable character typed as it is.
 * The wheel is sent only while the pane takes mouse events.
 */
export function sendKey(project, key, env = process.env) {
  if (!KEYS.includes(key) && !printable(key)) return refused(`The hub does not send the key ${JSON.stringify(String(key)).slice(0, 40)}.`);
  const r = ready(project, env);
  if (r.error) return { ok: false, error: r.error };
  if (Object.hasOwn(WHEEL, key)) {
    let sgr = '0';
    try { sgr = String(runTmux(['display', '-p', '-t', r.t, FORMAT])).trim().split(/\s+/)[5]; } catch { /* treated as no */ }
    if (sgr !== '1') return { ok: false, error: 'The screen does not take the wheel right now.' };
    return run([['send-keys', '-l', '-t', r.t, '--', WHEEL[key]]]);
  }
  if (KEYS.includes(key)) return run([['send-keys', '-t', r.t, key]]);
  if (key === ';') return run(semicolons(r.t, 1));
  return run([['send-keys', '-l', '-t', r.t, '--', key]]);
}

/** resize(project, cols, rows, env) -> { ok, error?, status? }: the pane's size, kept to 40..400 columns and 10..200 rows. */
export function resize(project, cols, rows, env = process.env) {
  if (typeof cols !== 'number' || typeof rows !== 'number' || !Number.isFinite(cols) || !Number.isFinite(rows)) return refused('Send cols and rows as numbers.');
  const c = Math.min(400, Math.max(40, Math.floor(cols)));
  const h = Math.min(200, Math.max(10, Math.floor(rows)));
  const r = ready(project, env);
  if (r.error) return { ok: false, error: r.error };
  return run([['resize-window', '-t', r.t, '-x', String(c), '-y', String(h)]]);
}

// ---------- watching the screen ----------

function toScreen(text, info) {
  const [x, y, flag, cols, rows, sgr] = String(info).trim().split(/\s+/).map(Number);
  const n = (v) => (Number.isFinite(v) ? v : 0);
  return {
    text: String(text).replace(/\n$/, ''),
    cursor: { x: n(x), y: n(y), shown: flag === 1 },
    cols: n(cols), rows: n(rows), wheel: sgr === 1,
  };
}

const watchers = new Map(); // project -> { subs: Set, screen, key, session, timer, env }

async function poll(project, w) {
  let state, screen = null;
  if (!enabled(project, w.env)) state = 'off';
  else if (sharesTmuxName(project, w.env)) state = 'stopped';
  else {
    try {
      const t = target(project);
      const [text, info] = await Promise.all([readTmux(['capture-pane', '-p', '-e', '-t', t]), readTmux(['display', '-p', '-t', t, FORMAT])]);
      screen = toScreen(text, info);
      state = 'running';
    } catch { state = 'stopped'; }
  }
  if (watchers.get(project) !== w) return; // the last page left while tmux answered
  if (state !== w.session) {
    w.session = state;
    if (state !== 'running') { w.screen = null; w.key = null; }
    for (const s of w.subs) s.onSession(state);
  }
  if (screen) {
    const key = JSON.stringify(screen);
    if (key !== w.key) {
      w.key = key;
      w.screen = screen;
      for (const s of w.subs) s.onScreen(screen);
    }
  }
  w.timer = setTimeout(() => poll(project, w), state === 'running' ? POLL : IDLE);
}

/**
 * watch(project, onScreen, { env, onSession }) -> stop(): calls onScreen({ text, cursor: { x, y, shown }, cols, rows,
 * wheel }) whenever the screen or the cursor changed, and onSession('running'|'stopped'|'off') whenever that changed.
 * One poll per project however many pages watch; a page that joins gets the current screen at once. When the last
 * one stops, tmux is no longer asked.
 */
export function watch(project, onScreen, { env = process.env, onSession = () => {} } = {}) {
  const quiet = (fn) => (v) => { try { fn(v); } catch { /* the listener's problem */ } };
  const sub = { onScreen: quiet(onScreen), onSession: quiet(onSession) };
  let w = watchers.get(project);
  if (!w) {
    w = { subs: new Set(), screen: null, key: null, session: null, timer: null, env };
    watchers.set(project, w);
    w.subs.add(sub);
    poll(project, w);
  } else {
    w.subs.add(sub);
    if (w.session) sub.onSession(w.session);
    if (w.screen) sub.onScreen(w.screen);
  }
  return () => {
    w.subs.delete(sub);
    if (!w.subs.size && watchers.get(project) === w) { clearTimeout(w.timer); watchers.delete(project); }
  };
}
