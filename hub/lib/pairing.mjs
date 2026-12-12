// @ts-check
// The project's paired Claude Code session and its staging tray, in two files of the project's record folder:
//   session.json: the paired session, the sessions seen in the project's folder in the last day, and whether
//                 the owner picked the paired one by hand;
//   staged.json:  what the owner staged for Claude Code, which of it is armed for the next message, and a
//                 collect the hub has handed out and not yet heard confirmed.
// This is the hub's own memory, not a ruling. Only the hub's process calls these; each project's writes queue.
import crypto from 'node:crypto';
import path from 'node:path';
import { projectDir, readJson, writeJsonAtomic } from './state.mjs';

/** @typedef {import('./state.mjs').Env} Env */
/** @typedef {import('../types.js').SessionSeen} SessionSeen */
/** @typedef {import('../types.js').SessionFile} SessionFile */
/** @typedef {import('../types.js').SessionSource} SessionSource */
/** @typedef {import('../types.js').StagedKind} StagedKind */
/** @typedef {import('../types.js').StagedItem} StagedItem */
/** @typedef {import('../types.js').StagedFile} StagedFile */
/** @typedef {import('../types.js').StagedSelection} StagedSelection */
/** @typedef {import('../types.js').PairingView} PairingView */
/** @typedef {import('../types.js').CollectResult} CollectResult */
/** @template {object} [T={}] @typedef {import('../types.js').WriteResult<T>} WriteResult */
/** @typedef {import('../types.js').StageResult} StageResult */
/** @typedef {import('../types.js').DeclinedQuestion} DeclinedQuestion */
/** @typedef {import('../types.js').WaitedQuestion} WaitedQuestion */
/** @typedef {import('../types.js').Ruling} Ruling */

export const MAX_REF = 400; // the longest reference that goes to Claude Code
const LABEL = 200; // the most of a label a reference carries
const PASSAGE = 300; // the most of a passage a reference carries
const MAX_ITEMS = 100;
const MAX_RECENT = 10;
const MAX_DECLINED = 20;
const MAX_WAITED = 50;
const MAX_WITHDRAWN = 500; // only a runaway loop of ask and withdraw comes near it; a day still drops the older
const WAITED_DAYS = 7; // a waited note goes once heard passes its ruling; this only bounds one that never is
const DAY = 24 * 60 * 60 * 1000;
const SENT_WITH = 60; // the first characters of the message that took the items
/** @type {SessionSource[]} */
const SOURCES = ['startup', 'resume', 'clear', 'compact'];
/** @type {StagedKind[]} */
export const STAGED_KINDS = ['goal', 'step', 'card', 'pr', 'passage', 'file'];
// Claude Code's own commands: a message that is one of these was not typed for Claude
const BUILT_IN = new Set(['/clear', '/compact', '/exit', '/quit', '/resume', '/rewind', '/model', '/effort', '/fast', '/config', '/login', '/logout', '/plugin', '/status', '/cost', '/context', '/help']);

/**
 * One line, quotes made single, at most n characters.
 * @param {unknown} v
 * @param {number} n
 */
const words = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().replace(/"/g, "'").slice(0, n);

// a line break or other control character in an id would split its reference; spaces inside it are its own
const BREAKS = /[\u0000-\u001f\u007f\u2028\u2029]/;

/**
 * An id stays inside its reference: no double quote, and square brackets only in pairs, as in a route folder
 * (app/[slug]/page.tsx). A file path from a repository is not the owner's own text.
 * @param {string} id
 */
const fitsBrackets = (id) => {
  if (id.includes('"')) return false;
  let depth = 0;
  for (const ch of id) { if (ch === '[') depth++; else if (ch === ']' && --depth < 0) return false; }
  return depth === 0;
};

/**
 * The reference a staged thing goes to Claude Code as: [goal g2 "..."], [pr owner/name#4], [passage docs/x.md "..."],
 * [file src/a.js]. One line, at most MAX_REF characters; null for an unknown kind or one that cannot fit.
 * The page's ui/77 refOf gives the same strings (tests/hub-page.test.mjs runs both).
 * @param {Partial<StagedSelection> | null | undefined} sel
 * @returns {string | null}
 */
export function refOf(sel) {
  if (!sel || typeof sel !== 'object') return null;
  const id = String(sel.id ?? '').trim();
  if (!id || BREAKS.test(id) || !fitsBrackets(id)) return null;
  /** @type {string | null} */
  let ref = null;
  switch (sel.kind) {
    case 'goal': case 'step': case 'card': ref = `[${sel.kind} ${id} "${words(sel.label ?? id, LABEL)}"]`; break;
    case 'pr': ref = `[pr ${id}]`; break;
    case 'file': ref = `[file ${id}]`; break;
    case 'passage': {
      // as much of the passage as fits; a path too long to leave room for 40 characters of it is no reference
      const head = `[passage ${id} "`;
      if (head.length + 2 + 40 > MAX_REF) return null;
      ref = `${head}${words(sel.label, Math.min(PASSAGE, MAX_REF - head.length - 2))}"]`;
      break;
    }
    default: return null;
  }
  return ref.length <= MAX_REF ? ref : null;
}

/**
 * True for a message the owner typed: not a notice Claude Code wraps in a tag (an agent's report, a message from
 * another session) and not one of Claude Code's own commands. A /loop round cannot be told apart, and counts.
 * @param {string} prompt
 * @returns {boolean}
 */
export function isTyped(prompt) {
  const t = String(prompt ?? '').trim();
  if (t.startsWith('<')) return false;
  const first = t.split(/\s+/)[0];
  return !BUILT_IN.has(first);
}

// ---------- the two files ----------
/**
 * @param {string} name
 * @param {Env} [env]
 */
const files = (name, env) => ({ session: path.join(projectDir(name, env), 'session.json'), staged: path.join(projectDir(name, env), 'staged.json') });

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** @param {unknown} v @returns {string | null} */
const strOrNull = (v) => (typeof v === 'string' ? v : null);

/**
 * @param {unknown} v
 * @returns {SessionSeen | null}
 */
function seenOf(v) {
  if (!isObj(v) || typeof v.id !== 'string' || !v.id || typeof v.started !== 'string') return null;
  const source = SOURCES.includes(/** @type {SessionSource} */ (v.source)) ? /** @type {SessionSource} */ (v.source) : 'startup';
  return {
    id: v.id, pid: typeof v.pid === 'number' ? v.pid : null, started: v.started, source,
    lastPrompt: strOrNull(v.lastPrompt), remoteId: strOrNull(v.remoteId), heard: strOrNull(v.heard), orderHeard: strOrNull(v.orderHeard),
  };
}

/**
 * session.json as it is on disk; a missing or broken file reads as no session.
 * @param {string} name
 * @param {Env} [env]
 * @returns {SessionFile}
 */
function readSession(name, env) {
  /** @type {unknown} */
  let raw = null;
  try { raw = readJson(files(name, env).session); } catch { raw = null; }
  if (!isObj(raw)) return { paired: null, picked: false, recent: [], declined: [], waited: [], withdrawn: [] };
  const recent = Array.isArray(raw.recent) ? raw.recent.map(seenOf).filter((s) => s !== null) : [];
  /** @type {DeclinedQuestion[]} */
  const declined = [];
  const now = Date.now();
  // a decline is kept a day: an older one is never told or shown, even before a new decline trims the list
  for (const d of Array.isArray(raw.declined) ? raw.declined : []) {
    if (isObj(d) && typeof d.id === 'string' && typeof d.at === 'string' && now - Date.parse(d.at) < DAY) declined.push({ id: d.id, question: String(d.question ?? ''), at: d.at });
  }
  /** @type {WaitedQuestion[]} */
  const waited = [];
  for (const w of Array.isArray(raw.waited) ? raw.waited : []) {
    if (isObj(w) && typeof w.id === 'string' && typeof w.at === 'string' && now - Date.parse(w.at) < WAITED_DAYS * DAY) waited.push({ id: w.id, at: w.at });
  }
  /** @type {DeclinedQuestion[]} */
  const withdrawn = [];
  for (const d of Array.isArray(raw.withdrawn) ? raw.withdrawn : []) {
    if (isObj(d) && typeof d.id === 'string' && typeof d.at === 'string' && now - Date.parse(d.at) < DAY) withdrawn.push({ id: d.id, question: String(d.question ?? ''), at: d.at });
  }
  return { paired: seenOf(raw.paired), picked: raw.picked === true, recent: /** @type {SessionSeen[]} */ (recent), declined, waited, withdrawn };
}

/**
 * staged.json as it is on disk; a missing or broken file reads as an empty tray.
 * @param {string} name
 * @param {Env} [env]
 * @returns {StagedFile}
 */
function readStaged(name, env) {
  /** @type {unknown} */
  let raw = null;
  try { raw = readJson(files(name, env).staged); } catch { raw = null; }
  if (!isObj(raw)) return { items: [], armed: [], pending: null };
  /** @type {StagedItem[]} */
  const items = [];
  for (const v of Array.isArray(raw.items) ? raw.items : []) {
    if (!isObj(v) || typeof v.ref !== 'string' || !STAGED_KINDS.includes(/** @type {StagedKind} */ (v.kind))) continue;
    items.push({
      ref: v.ref, kind: /** @type {StagedKind} */ (v.kind), id: String(v.id ?? ''), label: String(v.label ?? ''),
      staged: String(v.staged ?? ''), sent: strOrNull(v.sent), sentWith: strOrNull(v.sentWith),
    });
  }
  const refs = new Set(items.map((i) => i.ref));
  const armed = (Array.isArray(raw.armed) ? raw.armed : []).filter((r) => typeof r === 'string' && refs.has(r));
  const p = raw.pending;
  const pending = isObj(p) && typeof p.ticket === 'string' && Array.isArray(p.refs)
    ? { ticket: p.ticket, refs: p.refs.filter((r) => typeof r === 'string'), at: String(p.at ?? '') }
    : null;
  return { items, armed, pending };
}

/**
 * What the page shows: the paired session, the others seen lately, the tray and what is armed.
 * @param {string} name
 * @param {Env} [env]
 * @returns {PairingView}
 */
export function readPairing(name, env = process.env) {
  const s = readSession(name, env);
  const t = readStaged(name, env);
  return { paired: s.paired, recent: s.recent, items: t.items, armed: t.armed };
}

// ---------- one queue per project ----------
/** @type {Map<string, Promise<unknown>>} */
const queues = new Map();
/**
 * Run fn after every earlier pairing write on this project; a failure does not stop the next one.
 * @template T
 * @param {string} name
 * @param {() => T} fn
 * @returns {Promise<T>}
 */
function queued(name, fn) {
  const tail = queues.get(name) || Promise.resolve();
  const run = tail.then(fn);
  const next = run.catch(() => {});
  queues.set(name, next);
  next.then(() => { if (queues.get(name) === next) queues.delete(name); });
  return run;
}

/**
 * Keeps the last day's sessions, newest first, at most MAX_RECENT, with `seen` first in place of any older copy.
 * @param {SessionSeen[]} recent
 * @param {SessionSeen} seen
 * @param {number} now
 */
function withRecent(recent, seen, now) {
  const alive = (/** @type {SessionSeen} */ s) => now - Date.parse(s.lastPrompt || s.started) < DAY;
  return [seen, ...recent.filter((s) => s.id !== seen.id && alive(s))].slice(0, MAX_RECENT);
}

/** @param {unknown} v */
const okId = (v) => typeof v === 'string' && v.length > 0 && v.length <= 200;

/**
 * A session started in the project's folder (Claude Code's SessionStart). A new start or a resume takes the
 * pairing; a clear or a compaction takes it only from the same terminal (pid), or when nothing is paired.
 * A session that takes the pairing is told, in its briefing, what was ruled since it last heard (or, for a new
 * session, since the session paired before it last heard): since and declined say from when, and the declines.
 * @param {string} name
 * @param {{ id: string, source: SessionSource, pid?: number | null, remoteId?: string | null, now?: Date }} seen
 * @param {Env} [env]
 * @returns {Promise<WriteResult<{ since: string | null, declined: DeclinedQuestion[] }>>}
 */
export function sessionStarted(name, { id, source, pid = null, remoteId = null, now = new Date() }, env = process.env) {
  return queued(name, () => {
    if (!okId(id) || !SOURCES.includes(source)) return { ok: false, problems: ['A session needs its id and how it started.'] };
    const s = readSession(name, env);
    const old = s.paired && s.paired.id === id ? s.paired : s.recent.find((x) => x.id === id);
    const prev = old || s.paired;
    const at = now.toISOString();
    /** @type {SessionSeen} */
    const seen = {
      id, pid: typeof pid === 'number' && Number.isInteger(pid) ? pid : null, started: now.toISOString(), source,
      lastPrompt: old ? old.lastPrompt : null, remoteId: typeof remoteId === 'string' && remoteId ? remoteId.slice(0, 200) : (old ? old.remoteId : null),
      heard: old ? old.heard : null,
    };
    const takes = source === 'startup' || source === 'resume' || !s.paired || (seen.pid !== null && seen.pid === s.paired.pid);
    // its briefing tells it what was ruled since it (or the session paired before it) last heard; then it has heard
    const since = takes && prev ? heardSince(prev) : null;
    const declined = since ? s.declined.filter((d) => d.at > since) : [];
    // heard moves on only when the hook says it printed what it was told (pair/heard → markHeard); a first session has nothing to hear
    if (takes) seen.heard = since || at;
    // its briefing gives the goals in the owner's order (step t53)
    if (takes) seen.orderHeard = at;
    s.recent = withRecent(s.recent, seen, now.getTime());
    if (takes) { s.paired = seen; if (source === 'startup' || source === 'resume') s.picked = false; }
    writeJsonAtomic(files(name, env).session, s);
    return { ok: true, since, declined };
  });
}

/**
 * The owner pairs a session seen lately by hand; it stays paired until he picks again or a new session starts.
 * @param {string} name
 * @param {{ id: string }} body
 * @param {Env} [env]
 * @returns {Promise<WriteResult>}
 */
export function pick(name, { id }, env = process.env) {
  return queued(name, () => {
    const s = readSession(name, env);
    const seen = s.recent.find((x) => x.id === id);
    if (!seen) return { ok: false, problems: ['That session has not been seen in this project lately.'] };
    s.paired = seen;
    s.picked = true;
    writeJsonAtomic(files(name, env).session, s);
    return { ok: true };
  });
}

/**
 * Adds a thing to the tray. Staging the same reference again does nothing.
 * @param {string} name
 * @param {StagedSelection} sel
 * @param {Env} [env]
 * @returns {Promise<StageResult>}
 */
export function stage(name, sel, env = process.env) {
  return queued(name, () => {
    const ref = sel && STAGED_KINDS.includes(sel.kind) ? refOf(sel) : null;
    if (!ref) return { ok: false, problems: ['That cannot be staged for Claude Code: it has no reference that fits.'] };
    const t = readStaged(name, env);
    if (t.items.some((i) => i.ref === ref)) return { ok: true, ref };
    if (t.items.length >= MAX_ITEMS) return { ok: false, problems: [`The tray holds at most ${MAX_ITEMS} things. Remove some first.`] };
    t.items.push({
      ref, kind: sel.kind, id: String(sel.id).slice(0, MAX_REF), label: words(sel.label ?? sel.id, LABEL),
      staged: new Date().toISOString(), sent: null, sentWith: null,
    });
    writeJsonAtomic(files(name, env).staged, t);
    return { ok: true, ref };
  });
}

/**
 * Applies fn to the tray and writes it back.
 * @param {string} name
 * @param {Env} env
 * @param {(t: StagedFile) => void} fn
 * @returns {Promise<WriteResult>}
 */
const change = (name, env, fn) => queued(name, () => {
  const t = readStaged(name, env);
  fn(t);
  writeJsonAtomic(files(name, env).staged, t);
  return /** @type {WriteResult} */ ({ ok: true });
});

/**
 * Takes a thing out of the tray, and out of what is armed.
 * @param {string} name
 * @param {{ ref: string }} body
 * @param {Env} [env]
 * @returns {Promise<WriteResult>}
 */
export function unstage(name, { ref }, env = process.env) {
  return change(name, env, (t) => {
    t.items = t.items.filter((i) => i.ref !== ref);
    t.armed = t.armed.filter((r) => r !== ref);
    // a collect in flight no longer counts it: its late confirm leaves it alone if it is staged again, and still
    // marks the rest, which the hook has already handed to Claude Code
    if (t.pending) t.pending.refs = t.pending.refs.filter((r) => r !== ref);
  });
}

/**
 * Arms the ticked things for the next message (only those in the tray), in place of what was armed.
 * @param {string} name
 * @param {{ refs: string[] }} body
 * @param {Env} [env]
 * @returns {Promise<WriteResult>}
 */
export function send(name, { refs }, env = process.env) {
  const want = new Set(Array.isArray(refs) ? refs.filter((r) => typeof r === 'string') : []);
  // a collect in flight keeps only what is not armed again: its late confirm marks what went and leaves the new
  // arming alone, so what is armed again goes with the next message
  return change(name, env, (t) => {
    t.armed = t.items.map((i) => i.ref).filter((r) => want.has(r));
    if (t.pending) t.pending.refs = t.pending.refs.filter((r) => !t.armed.includes(r));
  });
}

/**
 * Nothing goes with the next message after all.
 * @param {string} name
 * @param {Env} [env]
 * @returns {Promise<WriteResult>}
 */
export function cancel(name, env = process.env) {
  return change(name, env, (t) => { t.armed = []; t.pending = null; });
}

/**
 * Drops the things already sent, except any armed again.
 * @param {string} name
 * @param {Env} [env]
 * @returns {Promise<WriteResult>}
 */
export function clearSent(name, env = process.env) {
  return change(name, env, (t) => { t.items = t.items.filter((i) => !i.sent || t.armed.includes(i.ref)); });
}

/**
 * Whether a process is still running (signal 0 only asks). EPERM means it runs as someone else.
 * @param {number} pid
 */
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return /** @type {NodeJS.ErrnoException} */ (e).code === 'EPERM'; } };

/**
 * A session the hub did not see start (it started while the hub was down, or its SessionStart call failed) is
 * added to the sessions seen lately, as found running. It takes the pairing when nothing is paired, when the
 * paired session's terminal is known and gone, or when it runs in that same terminal; otherwise the owner can pick
 * it in the tray. Changes s in place.
 * @param {SessionFile} s
 * @param {{ id: string, pid: number | null, at: string, alive: (pid: number) => boolean }} found
 * @returns {boolean} whether s changed
 */
function recordFound(s, { id, pid, at, alive }) {
  if (!okId(id) || s.recent.some((x) => x.id === id)) return false;
  // the paired session itself, dropped from the last day's list while it sat idle: listed again, as it was
  if (s.paired && s.paired.id === id) { s.recent = withRecent(s.recent, s.paired, Date.parse(at)); return true; }
  /** @type {SessionSeen} */
  const seen = { id, pid, started: at, source: 'resume', lastPrompt: null, remoteId: null, heard: null };
  s.recent = withRecent(s.recent, seen, Date.parse(at));
  // the paired terminal gone, or this is that terminal (a clear made while the hub was down: same pid, new id)
  const gone = !!s.paired && s.paired.pid !== null && (pid === s.paired.pid || !alive(s.paired.pid));
  // it carries on from what the paired session had heard, as a start would
  if (gone && s.paired) { seen.heard = heardSince(s.paired); seen.orderHeard = s.paired.orderHeard || s.paired.started; }
  if (!s.paired || gone) { s.paired = seen; s.picked = false; }
  return true;
}

/** @param {unknown} v @returns {number | null} */
const pidOf = (v) => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null);

/**
 * The status line or a message showed a session in the project's folder: records it if the hub never saw it start.
 * Writes only then, so a status line asking every few seconds does not refresh every page.
 * @param {string} name
 * @param {{ id: string, pid?: number | null, now?: Date, alive?: (pid: number) => boolean }} body
 * @param {Env} [env]
 * @returns {Promise<WriteResult>}
 */
export function noteSeen(name, { id, pid = null, now = new Date(), alive = pidAlive }, env = process.env) {
  return queued(name, () => {
    const s = readSession(name, env);
    if (recordFound(s, { id, pid: pidOf(pid), at: now.toISOString(), alive })) writeJsonAtomic(files(name, env).session, s);
    return /** @type {WriteResult} */ ({ ok: true });
  });
}

/**
 * A message from a session in the project's folder (Claude Code's UserPromptSubmit). A session the hub never saw
 * start is recorded first (recordFound); any session seen lately is marked alive. The paired session's typed
 * message takes what is armed now, under a new ticket; it stays armed until confirm comes back with that ticket,
 * so a collect never confirmed goes again, and what the owner removed or unticked meanwhile does not.
 * @param {string} name
 * @param {{ id: string, prompt: string, pid?: number | null, now?: Date, alive?: (pid: number) => boolean }} body
 * @param {Env} [env]
 * @returns {Promise<CollectResult>}
 */
export function collect(name, { id, prompt, pid = null, now = new Date(), alive = pidAlive }, env = process.env) {
  return queued(name, () => {
    /** @type {CollectResult} */
    const none = { items: [], ticket: null, since: null, declined: [] };
    const s = readSession(name, env);
    const at = now.toISOString();
    recordFound(s, { id, pid: pidOf(pid), at, alive });
    const seen = s.recent.find((x) => x.id === id);
    const typed = !!s.paired && s.paired.id === id && isTyped(prompt);
    // the paired session's typed message hears what was ruled since it last heard; markHeard moves heard on
    const since = typed && s.paired ? heardSince(s.paired) : null;
    const declined = since ? s.declined.filter((d) => d.at > since) : [];
    // a reorder of the goals has its own mark, so a ruling wait printed never moves heard past one not told
    const orderSince = typed && s.paired ? (s.paired.orderHeard || s.paired.started) : null;
    if (seen) {
      seen.lastPrompt = at;
      if (s.paired && s.paired.id === id) s.paired.lastPrompt = at;
      writeJsonAtomic(files(name, env).session, s);
    }
    if (!typed) return none;
    const t = readStaged(name, env);
    const refs = t.armed;
    if (!refs.length) return { ...none, since, declined, orderSince };
    const ticket = crypto.randomUUID();
    t.pending = { ticket, refs: [...refs], at };
    writeJsonAtomic(files(name, env).staged, t);
    return { items: [...refs], ticket, since, declined, orderSince };
  });
}

/**
 * The hook printed what collect gave it: those things are sent, with the first words of the message.
 * @param {string} name
 * @param {{ ticket: string, prompt: string, now?: Date }} body
 * @param {Env} [env]
 * @returns {Promise<WriteResult>}
 */
export function confirm(name, { ticket, prompt, now = new Date() }, env = process.env) {
  return queued(name, () => {
    const t = readStaged(name, env);
    if (!t.pending || typeof ticket !== 'string' || t.pending.ticket !== ticket) return { ok: false, problems: ['That collect is not the one waiting.'] };
    const gone = new Set(t.pending.refs);
    const at = now.toISOString();
    const withWords = String(prompt ?? '').replace(/\s+/g, ' ').trim().slice(0, SENT_WITH);
    for (const i of t.items) if (gone.has(i.ref)) { i.sent = at; i.sentWith = withWords; }
    t.armed = t.armed.filter((r) => !gone.has(r));
    t.pending = null;
    writeJsonAtomic(files(name, env).staged, t);
    return { ok: true };
  });
}

/**
 * Records a session's Remote Control id (the status line and the hooks see it once Remote Control is on). Writes
 * only when it is new, so a status line asking every few seconds does not refresh every page.
 * @param {string} name
 * @param {{ id: string, remoteId: string }} body
 * @param {Env} [env]
 * @returns {Promise<WriteResult>}
 */
export function noteRemote(name, { id, remoteId }, env = process.env) {
  return queued(name, () => {
    if (typeof remoteId !== 'string' || !remoteId || remoteId.length > 200) return { ok: true };
    const s = readSession(name, env);
    const seen = s.recent.find((x) => x.id === id);
    if (!seen || seen.remoteId === remoteId) return { ok: true };
    seen.remoteId = remoteId;
    if (s.paired && s.paired.id === id) s.paired.remoteId = remoteId;
    writeJsonAtomic(files(name, env).session, s);
    return { ok: true };
  });
}

/**
 * The status line's words for a session: what goes with its next message, or whether it is paired at all, and a
 * ruling or decline the paired session has not heard yet.
 * @param {string} name
 * @param {{ id: string, rulings?: Ruling[] }} body
 * @param {Env} [env]
 * @returns {string}
 */
export function statusLine(name, { id, rulings = [] }, env = process.env) {
  const s = readSession(name, env);
  if (!s.paired) return 'Planner: not paired';
  if (s.paired.id !== id) return 'Planner: another session is paired';
  const n = readStaged(name, env).armed.length;
  const head = n ? `Planner: ${n} item${n === 1 ? '' : 's'} go${n === 1 ? 'es' : ''} with your next message` : 'Planner: paired';
  const since = heardSince(s.paired);
  const waited = new Set((s.waited || []).map((w) => w.id));
  /** @type {{ at: string, words: string, id: string }[]} */
  const unheard = [
    ...rulings.filter((r) => r.at > since && !(r.questionId && waited.has(r.questionId))).map((r) => ({ at: r.at, id: r.questionId || '', words: r.undoes ? 'undid an earlier ruling' : r.choice ? `picked ${r.choice.picked === null ? 'none of the options' : 'an option'} for ${r.questionId}` : r.questionId ? `approved ${r.questionId}` : 'made a ruling' })),
    ...s.declined.filter((d) => d.at > since && !waited.has(d.id)).map((d) => ({ at: d.at, id: d.id, words: `declined ${d.id}` })),
  ].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  if (!unheard.length) return head;
  if (unheard.length === 1) return `${head} · the owner ${unheard[0].words}`;
  // a question id the owner knows from the page; a ruling's own id never shows
  const named = unheard.find((u) => u.id);
  return `${head} · the owner ${named ? `ruled on ${named.id} and ${unheard.length - 1} more` : `made ${unheard.length} rulings`}`;
}

/**
 * The moment a session has heard rulings up to: its briefing, or the last message that carried them.
 * @param {SessionSeen} seen
 */
const heardSince = (seen) => seen.heard || seen.started;

/**
 * The questions the page declined after since, read now (a decline made a moment ago is in it).
 * @param {string} name
 * @param {string} since
 * @param {Env} [env]
 * @returns {DeclinedQuestion[]}
 */
export function declinedAfter(name, since, env = process.env) {
  return readSession(name, env).declined.filter((d) => d.at > since);
}

/**
 * A session withdrew a question: kept a day, so wait says Withdrawn, not Declined. Never told.
 * @param {string} name
 * @param {{ id: string, question: string, now?: Date }} body
 * @param {Env} [env]
 * @returns {Promise<WriteResult>}
 */
export function noteWithdrawn(name, { id, question, now: given }, env = process.env) {
  return queued(name, () => {
    const now = given || new Date();
    const s = readSession(name, env);
    // kept the whole day (readSession drops the older ones), so wait can say Withdrawn; MAX_WITHDRAWN bounds a runaway
    s.withdrawn = [{ id, question: String(question).slice(0, 500), at: now.toISOString() }, ...(s.withdrawn || []).filter((d) => d.id !== id)].slice(0, MAX_WITHDRAWN);
    writeJsonAtomic(files(name, env).session, s);
    return /** @type {WriteResult} */ ({ ok: true });
  });
}

/**
 * The note of a withdrawal that did not happen (the question was approved or declined meanwhile) goes again.
 * @param {string} name
 * @param {string} id
 * @param {Env} [env]
 * @returns {Promise<WriteResult>}
 */
export function forgetWithdrawn(name, id, env = process.env) {
  return queued(name, () => {
    const s = readSession(name, env);
    const left = (s.withdrawn || []).filter((d) => d.id !== id);
    if (left.length !== (s.withdrawn || []).length) { s.withdrawn = left; writeJsonAtomic(files(name, env).session, s); }
    return /** @type {WriteResult} */ ({ ok: true });
  });
}

/**
 * A question a session withdrew in the last day, or null.
 * @param {string} name
 * @param {string} id
 * @param {Env} [env]
 * @returns {DeclinedQuestion | null}
 */
export const withdrawnOf = (name, id, env = process.env) => (readSession(name, env).withdrawn || []).find((d) => d.id === id) || null;

/**
 * A question the page declined in the last day, or null.
 * @param {string} name
 * @param {string} id
 * @param {Env} [env]
 * @param {number} [now]
 * @returns {DeclinedQuestion | null}
 */
export function declinedOf(name, id, env = process.env, now = Date.now()) {
  return readSession(name, env).declined.find((d) => d.id === id && now - Date.parse(d.at) < DAY) || null;
}

/**
 * A session's hook printed the rulings and declines up to upTo (pair/heard): it has heard up to there; and the
 * reorder of the goals made at orderAt (step t53). Never moves either back.
 * @param {string} name
 * @param {{ id: string, upTo?: string | null, orderAt?: string | null }} body
 * @param {Env} [env]
 * @returns {Promise<WriteResult>}
 */
export function markHeard(name, { id, upTo, orderAt }, env = process.env) {
  return queued(name, () => {
    const s = readSession(name, env);
    let changed = false;
    for (const x of [s.paired, ...s.recent]) {
      if (x && x.id === id && upTo && heardSince(x) < upTo) { x.heard = upTo; changed = true; }
      if (x && x.id === id && orderAt && (x.orderHeard || x.started) < orderAt) { x.orderHeard = orderAt; changed = true; }
    }
    if (changed) writeJsonAtomic(files(name, env).session, s);
    return /** @type {WriteResult} */ ({ ok: true });
  });
}

/**
 * propose.mjs wait printed the ruling (or decline) of this question to the session: kept a day (at most MAX_WAITED),
 * so the hook and the status line leave it out. Only this question: any other ruling not heard is still told.
 * @param {string} name
 * @param {{ id: string, now?: Date }} body
 * @param {Env} [env]
 * @returns {Promise<WriteResult>}
 */
export function noteWaited(name, { id, now: given }, env = process.env) {
  return queued(name, () => {
    const now = given || new Date();
    const s = readSession(name, env);
    s.waited = [{ id, at: now.toISOString() }, ...(s.waited || []).filter((w) => w.id !== id)].slice(0, MAX_WAITED);
    writeJsonAtomic(files(name, env).session, s);
    return /** @type {WriteResult} */ ({ ok: true });
  });
}

/**
 * Moves the paired session's heard past the rulings and declines wait already printed, as far as nothing it has not
 * heard lies between, and drops the waited notes heard has passed (those are never told again, note or not). Called
 * when wait says it printed one, and when the hook says it printed what it was told.
 * @param {string} name
 * @param {{ id: string, at: string }[]} rulings the plan's rulings, as question id and moment
 * @param {Env} [env]
 * @returns {Promise<WriteResult>}
 */
export function skipWaited(name, rulings, env = process.env) {
  return queued(name, () => {
    const s = readSession(name, env);
    if (!s.paired) return /** @type {WriteResult} */ ({ ok: true });
    const waited = new Set((s.waited || []).map((w) => w.id));
    const before = heardSince(s.paired);
    let heard = before;
    const items = [...rulings, ...s.declined].filter((x) => x.at > before).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    // rulings at one moment move together: heard passes a moment only when every one there was waited
    for (let i = 0; i < items.length;) {
      let j = i;
      while (j < items.length && items[j].at === items[i].at) j++;
      if (!items.slice(i, j).every((x) => x.id && waited.has(x.id))) break;
      heard = items[i].at;
      i = j;
    }
    const at = new Map(items.map((x) => [x.id, x.at]));
    const keep = (s.waited || []).filter((w) => { const m = at.get(w.id); return m !== undefined && m > heard; });
    if (heard === before && keep.length === (s.waited || []).length) return /** @type {WriteResult} */ ({ ok: true });
    // the same session in the recent list moves too, as markHeard does: a resume reads heard from there
    s.paired.heard = heard;
    const pairedId = s.paired.id;
    for (const x of s.recent) if (x && x.id === pairedId && heardSince(x) < heard) x.heard = heard;
    s.waited = keep;
    writeJsonAtomic(files(name, env).session, s);
    return /** @type {WriteResult} */ ({ ok: true });
  });
}

/**
 * The question ids whose ruling wait printed and heard has not passed yet.
 * @param {string} name
 * @param {Env} [env]
 * @returns {Set<string>}
 */
export const waitedIds = (name, env = process.env) => new Set((readSession(name, env).waited || []).map((w) => w.id));

/**
 * The page declined a question: kept a day (at most MAX_DECLINED), so the paired session is told with its next
 * message. The plan records nothing for a decline; this is the pairing's own note.
 * @param {string} name
 * @param {{ id: string, question: string, now?: Date }} body
 * @param {Env} [env]
 * @returns {Promise<WriteResult>}
 */
export function noteDeclined(name, { id, question, now: given }, env = process.env) {
  return queued(name, () => {
    // the moment it is written, read and written in one go: a ruling told while it waited in the queue can move
    // heard past the moment it was asked for, and then it would never be told
    const now = given || new Date();
    const s = readSession(name, env);
    const at = now.toISOString();
    s.declined = [{ id, question: String(question).slice(0, 500), at }, ...s.declined.filter((d) => d.id !== id && now.getTime() - Date.parse(d.at) < DAY)].slice(0, MAX_DECLINED);
    writeJsonAtomic(files(name, env).session, s);
    return /** @type {WriteResult} */ ({ ok: true });
  });
}
