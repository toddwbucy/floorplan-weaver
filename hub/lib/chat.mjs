// @ts-check
// Each project's Claude Code session as a chat: one `claude` process per project, run without a terminal in its
// stream-json mode (the arguments come from the engine table, engines.mjs), in the project's folder. Messages go in
// on its stdin and replies, tool use and permission questions come back on its stdout, one JSON object per line.
// It uses the person's own Claude Code login, as `claude` in a terminal does; the hub adds no account or key.
//
// This channel is the one Anthropic's Agent SDK uses and is not documented as a public interface. What the hub
// relies on was measured on 2026-12-04 with Claude Code 2.1.337: a `control_request` "initialize" first; replies as
// `stream_event` text deltas and finished `assistant` messages; tool results as `user` messages (not shown);
// permission questions as `control_request` "can_use_tool", answered with a `control_response`; `result` at the
// end of a turn. A request it does not know is refused and shown as a plain problem line.
//
// The process starts with the first message the column sends and stays between messages; if it ends, the next
// message starts it again with --resume, so the conversation goes on. Nothing starts it for a project whose
// hub.json does not have Claude Code turned on. It is spawned with an argument array, never through a shell.
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createInterface } from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PROGRAMS } from './programs.mjs';
import { readyToRun, openWindow, noWindow, childEnv } from './sessions.mjs';
import { setSessionId, isSessionId } from './record.mjs';
import { maskCommand, toolName, toolSubject } from './transcript.mjs';
import { messageOf } from './state.mjs';
/** @typedef {import('./state.mjs').Env} Env */
/** @typedef {import('../types.js').ChatState} ChatState */
/** @typedef {import('../types.js').ChatEvent} ChatEvent */
/** @typedef {import('../types.js').ChatText} ChatText */
/** @typedef {import('../types.js').ChatTool} ChatTool */
/** @typedef {import('../types.js').ChatQuestion} ChatQuestion */
/** @typedef {import('../types.js').QuestionDetail} QuestionDetail */
/** @typedef {import('../types.js').Suggestion} Suggestion */
/** @typedef {import('../types.js').ContentBlock} ContentBlock */
/** @typedef {import('../types.js').StreamLine} StreamLine */
/** @typedef {import('../types.js').HubLine} HubLine */
/** @typedef {import('../types.js').PermissionUpdate} PermissionUpdate */
/** @typedef {import('../types.js').PermissionResult} PermissionResult */
/** @typedef {import('../types.js').WriteResult} WriteResult */
/** @typedef {import('../types.js').WindowResult} WindowResult */
/** The chat's claude process: exited and done are set when it is started. @typedef {import('node:child_process').ChildProcessWithoutNullStreams & { exited?: boolean, done?: Promise<void> }} ClaudeChild */
/** @typedef {{ event: ChatQuestion, input: Record<string, unknown>, suggestions: PermissionUpdate[], toolUseId: string | null }} OpenQuestion */
/** @typedef {{ old_string: string, new_string: string, replace_all?: boolean }} PlainEdit */

const CLONE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
/**
 * How long Stop waits for the turn to end before the process is ended, and then for SIGINT before SIGKILL.
 * @type {number}
 */
export const STOP_WAIT = 3000;
/** @type {number} */
export const KILL_WAIT = 2000;
// how long a message may take to reach Claude Code's input before the hub gives up and ends the process
export const WRITE_WAIT = 5000;
// a terminal window that ends with an error sooner than this after it opened never showed the conversation
const QUICK_EXIT = 5000;

/**
 * windowEndNote(code, ms) -> what the chat says when its terminal window ended with exit code `code`, `ms` after it
 * opened: null for a usual close (0, or a signal), the likely cause for an error within the first seconds, and the
 * plain exit code after that.
 * @param {number | null} code
 * @param {number} ms
 * @returns {string | null}
 */
export function windowEndNote(code, ms) {
  if (!code) return null;
  if (ms < QUICK_EXIT) return `The terminal window closed at once (exit code ${code}). Check that the hub's service can open windows (DISPLAY or WAYLAND_DISPLAY).`;
  return `Claude Code in the terminal window ended with exit code ${code}.`;
}
const MAX_REF = 400;
const MAX_REASON = 2000;
const KEEP_TURN = 200; // a turn's entries kept for a page that joins

/** @param {unknown} s */
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
/**
 * @param {unknown} s
 * @param {number} n
 */
const masked = (s, n) => oneLine(maskCommand(oneLine(s))).slice(0, n);
const PATH_KEYS = ['file_path', 'notebook_path', 'path', 'url', 'pattern'];

// What a permission question shows: exactly the input Allow sends, every key and value, masked nothing. The card
// is a live view for the person approving, never stored, as Claude Code's own terminal prompt shows it; masking
// stays on the history and the "Used" lines. A few fields are drawn their own way:
//   subject    the file, folder or address (one of PATH_KEYS), with subjectKey naming it
//   detail     { kind: 'command' | 'content' | 'diff', field, text }: Bash's command, Write's content, Edit's
//              old_string and new_string (or MultiEdit's edits) as lines starting "- " and "+ " (and "@ " notes),
//              NotebookEdit's new_source
//   said       the input's own description, whole
//   other      every other key, as formatted JSON ("Other settings")
// Nothing is cut; the page folds a long block behind "Show all <n> lines".
/**
 * @param {string} prefix
 * @param {string} text
 */
const lines = (prefix, text) => text.split('\n').map((l) => prefix + l);
const EDIT_KEYS = new Set(['old_string', 'new_string', 'replace_all']);
/** @type {(v: unknown) => v is Record<string, unknown>} */
const isRecord = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** @type {(e: unknown) => e is PlainEdit} */
const plainEdit = (e) => isRecord(e) && Object.keys(e).every((k) => EDIT_KEYS.has(k))
  && typeof e.old_string === 'string' && typeof e.new_string === 'string' && (e.replace_all === undefined || typeof e.replace_all === 'boolean');
/**
 * @param {string} tool
 * @param {Record<string, unknown>} input
 * @returns {{ detail?: QuestionDetail, subject?: string, subjectKey?: string, said?: string, other?: string }}
 */
function cardOf(tool, input) {
  /** @type {Set<string>} */
  const drawn = new Set();
  /** @param {string} k */
  const take = (k) => { drawn.add(k); return input[k]; };
  // the text of a key str() found to be a string
  /** @param {string} k */
  const text = (k) => String(take(k));
  /** @param {string} k */
  const str = (k) => typeof input[k] === 'string';
  /** @type {ReturnType<typeof cardOf>} */
  const card = {};
  const edits = input.edits;
  if (tool === 'Bash' && str('command')) card.detail = { kind: 'command', field: 'command', text: text('command') };
  else if (tool === 'Write' && str('content')) card.detail = { kind: 'content', field: 'content', text: text('content') };
  else if (tool === 'Edit' && str('old_string') && str('new_string')) {
    card.detail = { kind: 'diff', field: 'old_string/new_string', text: [...lines('- ', text('old_string')), ...lines('+ ', text('new_string'))].join('\n') };
  } else if (tool === 'MultiEdit' && Array.isArray(edits) && edits.length && edits.every(plainEdit)) {
    const n = edits.length;
    take('edits');
    card.detail = { kind: 'diff', field: 'edits', text: edits.flatMap((e, i) => [
      `@ change ${i + 1} of ${n}` + (e.replace_all !== undefined ? `, replace_all: ${e.replace_all}` : ''),
      ...lines('- ', e.old_string), ...lines('+ ', e.new_string),
    ]).join('\n') };
  } else if (tool === 'NotebookEdit' && str('new_source')) card.detail = { kind: 'content', field: 'new_source', text: text('new_source') };
  const where = PATH_KEYS.find((k) => str(k) && input[k]);
  if (where) { card.subject = text(where); card.subjectKey = where; }
  if (str('description')) card.said = text('description');
  const rest = Object.fromEntries(Object.entries(input).filter(([k]) => !drawn.has(k)));
  if (Object.keys(rest).length) {
    try { card.other = JSON.stringify(rest, null, 2); } catch { card.other = String(rest); }
  }
  return card;
}

// Claude Code's suggestion of a standing permission, in words that never say less than what it saves, or null
// for one the hub cannot put in words (an unknown kind, place, mode or behavior): that one gets no button.
/** @type {Record<string, string>} */
const WHERE = { session: 'for this session', cliArg: 'for this session', localSettings: 'in this project', projectSettings: 'in this project, for everyone who works on it', userSettings: 'in all your projects' };
/** @type {Record<string, string>} */
const MODES = { acceptEdits: 'Allow edits', bypassPermissions: 'Allow everything without asking', plan: 'Switch to planning only, changing nothing,', default: 'Go back to asking as usual' };
/** @type {Record<string, string>} */
const BEHAVIOR = { allow: 'always allow', deny: 'always deny', ask: 'always ask before' };
/**
 * @param {PermissionUpdate} s
 * @returns {string | null}
 */
function suggestionLabel(s) {
  if (!s || typeof s !== 'object' || typeof s.destination !== 'string' || !Object.hasOwn(WHERE, s.destination)) return null;
  const where = WHERE[s.destination];
  /** @param {string} t */
  const capital = (t) => t[0].toUpperCase() + t.slice(1);
  if (s.type === 'setMode') return typeof s.mode === 'string' && Object.hasOwn(MODES, s.mode) ? `${MODES[s.mode]} ${where}` : null;
  if (s.type === 'addRules' || s.type === 'replaceRules' || s.type === 'removeRules') {
    if (!Array.isArray(s.rules) || !s.rules.length || typeof s.behavior !== 'string' || !Object.hasOwn(BEHAVIOR, s.behavior)) return null;
    if (s.rules.some((r) => !r || typeof r !== 'object' || typeof r.toolName !== 'string' || !r.toolName.trim())) return null;
    const rules = s.rules.map((r) => (typeof r.ruleContent === 'string' && r.ruleContent ? `${r.toolName}(${r.ruleContent})` : r.toolName)).join(', ');
    if (s.type === 'addRules') return `${capital(BEHAVIOR[s.behavior])} ${rules} ${where}`;
    if (s.type === 'replaceRules') return `Replace the saved rules ${where}, with: ${BEHAVIOR[s.behavior]} ${rules}`;
    return `Remove the saved rules ${where}: ${BEHAVIOR[s.behavior]} ${rules}`;
  }
  if (s.type === 'addDirectories' || s.type === 'removeDirectories') {
    if (!Array.isArray(s.directories) || !s.directories.length || s.directories.some((d) => typeof d !== 'string')) return null;
    return `${s.type === 'addDirectories' ? 'Allow the folders' : 'Take away the folders'} ${s.directories.join(', ')} ${where}`;
  }
  return null;
}

/** @type {Map<string, Chat>} */
const chats = new Map(); // project -> Chat

/**
 * A project's chat. Chat.state is 'idle' | 'working' | 'asking' | 'terminal' | 'stopped' ('stopped': no process,
 * the next message starts one). Events, from Chat.on('event', fn), are the page's chat events:
 * { kind: 'text', id, delta, whole? }, { kind: 'message', entry, replaces? }, { kind: 'tool', id, name, subject },
 * { kind: 'question', requestId, tool, subject, description, suggestions: [{ id, label }] },
 * { kind: 'answered', requestId, behavior }, { kind: 'state', state }, { kind: 'problem', text }.
 * entry is the history's Entry ({ id, at, who: 'you'|'claude', text }); replaces names the streamed text it ends.
 */
class Chat extends EventEmitter {
  /**
   * @param {string} project
   * @param {Env} env
   */
  constructor(project, env) {
    super();
    this.project = project;
    this.env = env;
    /** @type {ChatState} */
    this.state = 'stopped';
    /** @type {ClaudeChild | null} */
    this.child = null;
    /** @type {string | null} */
    this.sessionId = null; // the id the running process was started with
    /** @type {string | null} */
    this.newId = null; // made the first time, until Claude Code has taken it and it is recorded
    /** @type {Map<string, OpenQuestion>} */
    this.questions = new Map(); // request id -> { event, input, suggestions }
    /** @type {Map<string, string>} */
    this.partial = new Map(); // streamed text id -> the text so far
    /** @type {Map<string, { event: ChatTool, asked: boolean }>} */
    this.tools = new Map(); // tool_use id -> its "Used" event, held until it ran (or its question was allowed)
    /** @type {ChatEvent[]} */
    this.turn = []; // this turn's events, for a page that joins
    /** @type {string | null} */
    this.messageId = null;
    this.interrupting = false;
    this.ending = false; // the hub is ending the process: its exit is no problem
    this.handOff = false; // "Continue in a terminal" waits for the turn to end
    this.sending = false; // a message is on its way to Claude Code's input
    /** @type {((how: 'sent' | 'failed' | 'slow' | 'stopped') => void) | null} */
    this.pendingWrite = null; // ends that wait early (Stop)
    /** @type {ReturnType<typeof setTimeout>[]} */
    this.timers = [];
    /** @type {string[]} */
    this.stderr = [];
    this.first = false; // the running process was started with a new session id, not yet recorded
    /** @type {Promise<unknown>} */
    this.queue = Promise.resolve();
    this.count = 0;
    this.stopping = 0; // stop() calls waiting for a start to finish
    this.stops = 0; // stop() calls so far: a hand-off kept across an await goes ahead only if none came meanwhile
  }

  get running() { return !!this.child && !this.child.exited; }

  /** @param {ChatEvent} e */
  emitEvent(e) { this.emit('event', e); }
  /** @param {ChatState} state */
  setState(state) {
    if (this.state === state) return;
    this.state = state;
    this.emitEvent({ kind: 'state', state });
  }
  /** @param {unknown} text */
  problem(text) { this.emitEvent({ kind: 'problem', text: String(text) }); }
  /** @param {ChatEvent} e */
  keep(e) { this.turn.push(e); if (this.turn.length > KEEP_TURN) this.turn.shift(); this.emitEvent(e); }

  /** replay() -> the events a page that connects now needs: the state, this turn so far, its open questions. A text
   * event here has whole: true, its delta being all of the text so far.
   * @returns {ChatEvent[]} */
  replay() {
    return [
      { kind: 'state', state: this.state },
      ...this.turn,
      // the streamed text so far, whole: a page that had part of it (it reconnected) starts it again
      ...[...this.partial].map(([id, text]) => /** @type {ChatText} */ ({ kind: 'text', id, delta: text, whole: true })),
      ...[...this.questions.values()].map((q) => q.event),
    ];
  }

  /**
   * @param {HubLine} obj
   * @returns {boolean}
   */
  write(obj) {
    if (!this.child || this.child.exited || !this.child.stdin.writable) return false;
    try { this.child.stdin.write(JSON.stringify(obj) + '\n'); return true; } catch { return false; }
  }

  /**
   * writeConfirmed(obj) -> Promise<'sent' | 'failed' | 'slow' | 'stopped'>: as write, and 'sent' only once the line
   * is in the pipe, so a process that closed its input (the write fails a moment later) is told apart from one that
   * took the line. 'slow': not in the pipe within WRITE_WAIT (the process stopped reading). 'stopped': Stop came first.
   * @param {HubLine} obj
   * @returns {Promise<'sent' | 'failed' | 'slow' | 'stopped'>}
   */
  writeConfirmed(obj) {
    const child = this.child;
    if (!child || child.exited || !child.stdin.writable) return Promise.resolve('failed');
    return new Promise((resolve) => {
      let done = false;
      /** @param {'sent' | 'failed' | 'slow' | 'stopped'} how */
      const finish = (how) => { if (done) return; done = true; clearTimeout(timer); this.pendingWrite = null; resolve(how); };
      const timer = setTimeout(() => finish('slow'), WRITE_WAIT);
      this.pendingWrite = finish;
      try { child.stdin.write(JSON.stringify(obj) + '\n', (e) => finish(e ? 'failed' : 'sent')); } catch { finish('failed'); }
    });
  }

  clearTimers() { for (const t of this.timers) clearTimeout(t); this.timers = []; }

  // ---------- the process ----------

  /** @returns {Promise<WriteResult>} */
  async start() {
    const ready = readyToRun(this.project, this.env);
    if ('error' in ready) return { ok: false, error: ready.error };
    const { settings, engine, root } = ready;
    if (engine.program !== 'claude' || !PROGRAMS.claude) return { ok: false, error: `${engine.name} is not installed on this computer.` };
    const first = !isSessionId(settings.sessionId);
    const sessionId = isSessionId(settings.sessionId) ? settings.sessionId : (this.newId ||= crypto.randomUUID());
    /** @type {ClaudeChild} */
    let child;
    try {
      child = spawn(PROGRAMS.claude, engine.args({ sessionId, first, clone: CLONE }), { cwd: root, stdio: ['pipe', 'pipe', 'pipe'], env: childEnv() });
    } catch (e) { return { ok: false, error: `Claude Code could not start: ${messageOf(e)}` }; }
    /** @type {Error | null} */
    const failed = await new Promise((resolve) => {
      child.once('spawn', () => resolve(null));
      child.once('error', (e) => resolve(e));
    });
    if (failed) return { ok: false, error: `Claude Code could not start: ${failed.message}` };
    // turned off, or stopped, while it was starting: it does not stay running
    const still = readyToRun(this.project, this.env);
    if ('error' in still || this.stopping) {
      try { child.kill('SIGKILL'); } catch { /* gone */ }
      return { ok: false, error: ('error' in still && still.error) || 'Claude Code was stopped while it was starting.' };
    }
    this.child = child;
    this.sessionId = sessionId;
    this.first = first;
    this.stderr = [];
    child.stdin.on('error', () => { /* the process ended; its exit says so */ });
    createInterface({ input: child.stdout }).on('line', (line) => { if (this.child === child) this.onLine(line); });
    createInterface({ input: child.stderr }).on('line', (line) => { this.stderr.push(line); if (this.stderr.length > 5) this.stderr.shift(); });
    // the exit is taken a moment later, so the last lines it wrote on stderr are read first
    child.done = new Promise(/** @param {(value?: void) => void} resolve */ (resolve) => child.once('exit', (code, signal) => {
      child.exited = true;
      setTimeout(() => { this.onExit(child, code, signal); resolve(); }, 50);
    }));
    this.write({ type: 'control_request', request_id: `hub-init-${++this.count}`, request: { subtype: 'initialize' } });
    return { ok: true };
  }

  /**
   * @param {ClaudeChild} child
   * @param {number | null} code
   * @param {NodeJS.Signals | null} signal
   */
  onExit(child, code, signal) {
    if (this.child !== child) return;
    this.child = null;
    this.clearTimers();
    const wanted = this.ending;
    this.ending = false;
    this.interrupting = false;
    this.handOff = false; // a hand-off waiting on a turn that ended in a crash does not happen
    this.questions.clear();
    this.partial.clear();
    this.tools.clear();
    // it ended before saying it had started: the id it was given may be half used, so the next start makes a new one
    if (this.first) this.newId = null;
    if (!wanted) {
      const said = this.stderr.length ? `: ${masked(this.stderr.at(-1), 300)}` : '';
      this.problem(`Claude Code stopped (${signal ? `signal ${signal}` : `exit code ${code}`})${said}. The next message starts it again.`);
    }
    if (this.state !== 'terminal') this.setState('stopped');
  }

  /** end() -> Promise: ends the process (stdin closed and SIGINT, SIGKILL after KILL_WAIT); its exit is no problem. */
  /** @returns {Promise<void>} */
  end() {
    const child = this.child;
    if (!child) return Promise.resolve();
    this.ending = true;
    const done = child.done || Promise.resolve();
    if (child.exited) return done;
    try { child.stdin.end(); } catch { /* closed */ }
    try { child.kill('SIGINT'); } catch { /* gone */ }
    const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } }, KILL_WAIT);
    return done.then(() => clearTimeout(t));
  }

  // ---------- what Claude Code says ----------

  /**
   * @param {string} line
   * @returns {void}
   */
  onLine(line) {
    /** @type {StreamLine | null} */
    let m;
    try { m = JSON.parse(line); } catch { return; }
    if (!m || typeof m !== 'object') return;
    switch (m.type) {
      case 'system': return this.onSystem(m);
      case 'stream_event': return this.onStream(m);
      case 'assistant': return this.onAssistant(m);
      case 'control_request': return this.onRequest(m);
      case 'control_cancel_request': return this.onCancel(m);
      case 'result': return this.onResult(m);
      case 'user': return this.onToolResult(m);
      default: return undefined; // its answers to the hub's requests, rate limits, hooks: not shown
    }
  }

  /** @param {import('../types.js').SystemLine} m */
  onSystem(m) {
    if (m.subtype !== 'init' || !this.first || m.session_id !== this.sessionId) return;
    // Claude Code took the new id: from now on the conversation is resumed by it
    this.first = false;
    this.newId = null;
    setSessionId(this.project, this.sessionId, this.env).then((r) => { if (!r.ok) this.problem(r.error); }, (e) => this.problem(messageOf(e)));
  }

  /** @param {import('../types.js').StreamEventLine} m */
  onStream(m) {
    if (m.parent_tool_use_id) return; // a helper agent's work
    const ev = m.event;
    if (!ev || typeof ev !== 'object') return;
    if (ev.type === 'message_start' && ev.message && typeof ev.message.id === 'string') { this.messageId = ev.message.id; return; }
    if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta' && typeof ev.delta.text === 'string') {
      const id = `${this.messageId || 'reply'}:${Number.isInteger(ev.index) ? ev.index : 0}`;
      this.partial.set(id, (this.partial.get(id) || '') + ev.delta.text);
      this.emitEvent({ kind: 'text', id, delta: ev.delta.text });
    }
  }

  /** @param {import('../types.js').AssistantLine} m */
  onAssistant(m) {
    if (m.parent_tool_use_id) return; // a helper agent's work
    /** @type {{ id?: unknown, content?: unknown }} */
    const msg = m.message && typeof m.message === 'object' ? m.message : {};
    // each block is checked before it is used
    /** @type {Array<ContentBlock | null | undefined>} */
    const content = Array.isArray(msg.content) ? msg.content : [];
    const uuid = typeof m.uuid === 'string' && m.uuid ? m.uuid : `live-${++this.count}`;
    const at = new Date().toISOString();
    // the same id the conversation file gives the entry: the record's uuid, with the block's index when it has several
    const shown = content.filter((b) => b && (b.type === 'text' ? typeof b.text === 'string' && b.text.trim() : b.type === 'tool_use'));
    content.forEach((b, i) => {
      if (!b || !shown.includes(b)) return;
      const id = shown.length > 1 ? `${uuid}:${i}` : uuid;
      if (b.type === 'tool_use') {
        // "Used <tool>" says it was used: it waits for the tool's result, or for Allow when it asked first
        /** @type {ChatTool} */
        const used = { kind: 'tool', id, name: toolName(b.name), subject: toolSubject(b.input) };
        if (typeof b.id === 'string' && b.id) this.tools.set(b.id, { event: used, asked: false });
        else this.keep(used);
        return;
      }
      // the streamed text this message finishes: the one of the same message with these words, else its oldest
      const mine = [...this.partial.keys()].filter((k) => typeof msg.id === 'string' && k.startsWith(msg.id + ':'));
      const text = String(b.text); // a text block shown has text (the filter above)
      const replaces = mine.find((k) => (this.partial.get(k) || '').trim() === text.trim()) || mine[0];
      if (replaces) this.partial.delete(replaces);
      this.keep({ kind: 'message', entry: { id, at, who: 'claude', text }, ...(replaces ? { replaces } : {}) });
    });
  }

  /** @param {import('../types.js').ControlRequestLine} m */
  onRequest(m) {
    /** @type {import('../types.js').CanUseTool} */
    const req = m.request && typeof m.request === 'object' ? m.request : {};
    const requestId = typeof m.request_id === 'string' ? m.request_id : null;
    if (!requestId) return;
    if (req.subtype !== 'can_use_tool') {
      this.write({ type: 'control_response', response: { subtype: 'error', request_id: requestId, error: 'The hub does not handle this request.' } });
      this.problem(`Claude Code asked the hub for something it does not know (${masked(req.subtype, 60) || 'unnamed'}), and the hub said no.`);
      return;
    }
    // a second question under the id of one still open would put other input behind the card the page shows:
    // refused, and the open one closed with it, so Allow can only ever send what a card showed
    const open = this.questions.get(requestId);
    if (open) {
      this.write({ type: 'control_response', response: { subtype: 'error', request_id: requestId, error: 'The hub already has an open question under this id.' } });
      if (open.toolUseId) this.tools.delete(open.toolUseId);
      this.questions.delete(requestId);
      this.emitEvent({ kind: 'answered', requestId, behavior: 'cancelled' });
      this.problem('Claude Code sent a second permission question under the id of one still open. The hub refused it and closed the card, so nothing runs that the card did not show.');
      if (!this.questions.size && this.state === 'asking') this.setState('working');
      return;
    }
    /** @type {Record<string, unknown>} */
    const input = req.input && typeof req.input === 'object' ? /** @type {Record<string, unknown>} */ (req.input) : {};
    /** @type {PermissionUpdate[]} */
    const suggestions = Array.isArray(req.permission_suggestions) ? req.permission_suggestions.filter((s) => s && typeof s === 'object') : [];
    const name = typeof req.tool_name === 'string' ? req.tool_name : '';
    const card = cardOf(name, input);
    const toolUseId = typeof req.tool_use_id === 'string' ? req.tool_use_id : null;
    const held = toolUseId ? this.tools.get(toolUseId) : null;
    if (held) held.asked = true;
    /** @type {ChatQuestion} */
    const event = {
      kind: 'question', requestId,
      tool: toolName(req.display_name || name),
      // the tool's own name: a tool may show itself under another name, so the card says both when they differ
      toolName: toolName(name),
      // all of the input, as Allow sends it (cardOf); Claude Code's own words for the request, whole
      subject: card.subject || '',
      ...(card.subjectKey ? { subjectKey: card.subjectKey } : {}),
      description: typeof req.description === 'string' ? req.description : '',
      ...(card.detail ? { detail: card.detail } : {}),
      ...(card.said !== undefined ? { said: card.said } : {}),
      ...(card.other !== undefined ? { other: card.other } : {}),
      // the id of its tool line in the conversation file: the page holds that line back until Allow
      ...(held ? { toolEntry: held.event.id } : {}),
      // only the suggestions the hub can put in words; their ids stay those of Claude Code's list
      suggestions: suggestions.map((s, i) => ({ id: 's' + i, label: suggestionLabel(s) })).filter(/** @returns {s is Suggestion} */ (s) => !!s.label),
    };
    this.questions.set(requestId, { event, input, suggestions, toolUseId });
    this.emitEvent(event);
    this.setState('asking');
  }

  /** @param {import('../types.js').UserLine} m */
  onToolResult(m) {
    if (m.parent_tool_use_id) return;
    /** @type {Array<ContentBlock | null | undefined>} */
    const content = m.message && Array.isArray(m.message.content) ? m.message.content : [];
    for (const b of content) {
      if (!b || b.type !== 'tool_result' || typeof b.tool_use_id !== 'string') continue;
      const held = this.tools.get(b.tool_use_id);
      if (!held) continue;
      this.tools.delete(b.tool_use_id);
      if (!held.asked) this.keep(held.event); // it ran without asking (the person's settings allow it)
    }
  }

  /** @param {import('../types.js').ControlCancelLine} m */
  onCancel(m) {
    const requestId = m.request_id;
    const q = typeof requestId === 'string' ? this.questions.get(requestId) : undefined;
    if (typeof requestId !== 'string' || !q) return;
    if (q.toolUseId) this.tools.delete(q.toolUseId);
    this.questions.delete(requestId);
    this.emitEvent({ kind: 'answered', requestId, behavior: 'cancelled' });
    if (!this.questions.size && this.state === 'asking') this.setState('working');
  }

  /** @param {import('../types.js').ResultLine} m */
  onResult(m) {
    this.clearTimers();
    for (const requestId of this.questions.keys()) this.emitEvent({ kind: 'answered', requestId, behavior: 'cancelled' });
    this.questions.clear();
    this.partial.clear();
    this.tools.clear();
    if (m.is_error === true && !this.interrupting) {
      const why = typeof m.result === 'string' && m.result.trim() ? m.result : (Array.isArray(m.errors) && m.errors.length ? m.errors.join(' ') : m.subtype);
      this.problem(`Claude Code could not finish: ${masked(why, 300)}`);
    }
    this.interrupting = false;
    this.setState('idle');
    if (this.handOff) this.toTerminal().then((r) => { if (!r.ok) this.problem(r.error); });
  }

  // ---------- what the page asks ----------

  /**
   * send(text, refs = []) -> Promise<{ ok } | { ok: false, error, status? }>: the message, with the chips before it.
   * @param {unknown} text
   * @param {unknown} [refs]
   * @returns {Promise<WriteResult>}
   */
  send(text, refs = []) {
    if (typeof text !== 'string') return Promise.resolve({ ok: false, status: 400, error: 'Send the message as text.' });
    if (refs === undefined || refs === null) refs = [];
    if (!Array.isArray(refs) || refs.some((r) => typeof r !== 'string' || !/^\[[^\n\r]*\]$/.test(r) || r.length > MAX_REF)) {
      return Promise.resolve({ ok: false, status: 400, error: 'Each reference must be one chip, such as [goal g2 "Plan on the map"].' });
    }
    const content = [...refs, text.trim() ? text : ''].filter(Boolean).join(' ');
    if (!content.trim()) return Promise.resolve({ ok: false, status: 400, error: 'Write a message first.' });
    // one at a time, so two quick sends never start two processes
    const run = this.queue.then(() => this.sendNow(content));
    this.queue = run.catch(() => {});
    return run;
  }

  /**
   * @param {string} content
   * @returns {Promise<WriteResult>}
   */
  async sendNow(content) {
    if (this.state === 'terminal') return { ok: false, error: 'The conversation is open in a terminal window. It comes back here when Claude Code ends there.' };
    if (this.handOff) return { ok: false, error: 'The conversation is moving to a terminal window when this turn ends.' };
    if (this.state === 'working' || this.state === 'asking') return { ok: false, error: 'Claude Code is still working on the last message. Wait for it, or press Stop.' };
    if (this.child && this.child.exited) {
      await this.child.done; // it just ended: its end is taken first
      // Continue in a terminal may have taken the conversation while the end was taken: it is not started here too
      // (the state is read again: the await let other calls change it)
      if (/** @type {ChatState} */ (this.state) === 'terminal') return { ok: false, error: 'The conversation is open in a terminal window. It comes back here when Claude Code ends there.' };
      if (this.handOff) return { ok: false, error: 'The conversation is moving to a terminal window when this turn ends.' };
    }
    if (!this.child) {
      const started = await this.start();
      if (!started.ok) return started;
    }
    // while the message is on its way, Continue in a terminal waits for its turn (handOff), as during a turn
    this.sending = true;
    let sent;
    try {
      sent = await this.writeConfirmed({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: this.sessionId });
    } finally { this.sending = false; }
    if (sent !== 'sent') {
      // a process that cannot hear, or stopped reading, is ended, so the next message starts Claude Code again; a
      // hand-off asked meanwhile goes ahead, since nothing is left to wait for
      const moving = this.handOff && sent !== 'stopped';
      const stops = this.stops;
      if (sent === 'slow') this.problem(`Claude Code did not take the message within ${WRITE_WAIT / 1000} seconds, so the hub ended it. Send the message again to start it.`);
      await this.end();
      // Stop (Claude Code turned off, the hub stopping) while the process ended cancels the hand-off, as does a
      // window opened meanwhile
      if (moving && this.stops === stops && /** @type {ChatState} */ (this.state) !== 'terminal') this.toTerminal().then((r) => { if (!r.ok) this.problem(r.error); });
      if (sent === 'stopped') return { ok: false, error: 'The chat was stopped before the message reached Claude Code.' };
      return { ok: false, error: 'Claude Code stopped before the message reached it. Send it again to start it.' };
    }
    this.turn = [];
    this.setState('working');
    this.keep({ kind: 'message', entry: { id: `you-${++this.count}`, at: new Date().toISOString(), who: 'you', text: content } });
    return { ok: true };
  }

  /**
   * answer(requestId, { behavior, message?, suggestion? }) -> { ok } | { ok: false, error, status }.
   * @param {unknown} requestId
   * @param {{ behavior?: unknown, message?: unknown, suggestion?: unknown }} [body]
   * @returns {WriteResult}
   */
  answer(requestId, { behavior, message, suggestion } = {}) {
    if (behavior !== 'allow' && behavior !== 'deny') return { ok: false, status: 400, error: 'Answer with allow or deny.' };
    if (message !== undefined && message !== null && (typeof message !== 'string' || message.length > MAX_REASON)) return { ok: false, status: 400, error: `A reason is text of at most ${MAX_REASON} characters.` };
    const q = typeof requestId === 'string' ? this.questions.get(requestId) : null;
    if (!q || typeof requestId !== 'string') return { ok: false, status: 409, error: 'That question is no longer open: it was answered, or Claude Code stopped.' };
    /** @type {PermissionUpdate | null} */
    let chosen = null;
    if (suggestion !== undefined && suggestion !== null) {
      const i = typeof suggestion === 'string' && /^s\d+$/.test(suggestion) ? Number(suggestion.slice(1)) : -1;
      // only one the card offered: a suggestion the hub could not put in words has no button and is refused here
      if (behavior !== 'allow' || i < 0 || i >= q.suggestions.length || !q.event.suggestions.some((x) => x.id === suggestion)) return { ok: false, status: 400, error: 'That is not one of the choices Claude Code offered.' };
      chosen = q.suggestions[i];
    }
    /** @type {PermissionResult} */
    const response = behavior === 'allow'
      ? { behavior: 'allow', updatedInput: q.input, ...(chosen ? { updatedPermissions: [chosen] } : {}) }
      : { behavior: 'deny', message: typeof message === 'string' && message.trim() ? message.trim() : 'The person declined this in the hub.' };
    if (!this.write({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response } })) {
      return { ok: false, status: 409, error: 'Claude Code stopped before the answer reached it.' };
    }
    this.questions.delete(requestId);
    this.emitEvent({ kind: 'answered', requestId, behavior });
    const toolUseId = q.toolUseId;
    const held = toolUseId ? this.tools.get(toolUseId) : null;
    if (held && toolUseId) {
      this.tools.delete(toolUseId);
      if (behavior === 'allow') this.keep(held.event);
    }
    if (!this.questions.size && this.state === 'asking') this.setState('working');
    return { ok: true };
  }

  /**
   * interrupt() -> { ok } | { ok: false, error, status }: Stop. Asks Claude Code to end the turn; if it has not
   * within STOP_WAIT, the process is ended, and the next message resumes the conversation.
   * @returns {WriteResult}
   */
  interrupt() {
    if (!this.child || (this.state !== 'working' && this.state !== 'asking')) return { ok: false, status: 409, error: 'Claude Code is not working on anything to stop.' };
    this.interrupting = true;
    this.write({ type: 'control_request', request_id: `hub-stop-${++this.count}`, request: { subtype: 'interrupt' } });
    this.clearTimers();
    this.timers.push(setTimeout(() => { this.end(); }, STOP_WAIT));
    return { ok: true };
  }

  /**
   * stop() -> Promise<{ ok }>: ends the process, dropping open questions (Claude Code turned off, the hub stopping).
   * @returns {Promise<WriteResult>}
   */
  async stop() {
    this.handOff = false;
    this.stops += 1;
    // a message waiting to reach a process that stopped reading would hold the queue: it gives up now
    if (this.pendingWrite) this.pendingWrite('stopped');
    this.stopping += 1;
    try {
      await this.queue; // a send that is starting Claude Code finishes first, so the process it starts is ended too
    } finally { this.stopping -= 1; }
    this.handOff = false;
    await this.end();
    if (this.state !== 'terminal') this.setState('stopped');
    return { ok: true };
  }

  /**
   * continueInTerminal() -> Promise<{ ok, waiting? } | { ok: false, error, status? }>: hands the conversation to an
   * Alacritty window running claude --resume in the project's folder. A turn in progress ends first (waiting: true);
   * then the hub's process ends, the state is 'terminal', and when the window's claude ends it is 'idle' again.
   * @returns {Promise<WindowResult>}
   */
  async continueInTerminal() {
    if (this.state === 'terminal') return { ok: false, error: 'The conversation is already open in a terminal window.' };
    const ready = readyToRun(this.project, this.env);
    if ('error' in ready) return { ok: false, error: ready.error };
    if (!isSessionId(ready.settings.sessionId)) return { ok: false, error: 'There is no conversation to continue yet. Send a first message here, then continue in a terminal.' };
    const why = noWindow();
    if (why) return { ok: false, error: why };
    if (this.child && (this.state === 'working' || this.state === 'asking' || this.sending)) {
      this.handOff = true;
      return { ok: true, waiting: true };
    }
    return this.toTerminal();
  }

  /** @returns {Promise<WriteResult>} */
  async toTerminal() {
    this.handOff = false;
    // terminal first: from now on a message is refused, and the process's end is not a stop
    this.setState('terminal');
    await this.end();
    const opened = await openWindow(this.project, this.env, {
      onExit: (code, ms) => {
        // a window that closes at once with an error never showed the conversation: most often the hub's service
        // has no display to open a window on. A later error exit is only reported
        const note = windowEndNote(code, ms);
        if (note) this.problem(note);
        if (this.state === 'terminal') this.setState('idle');
      },
    });
    if (!opened.ok) this.setState('stopped');
    return opened;
  }
}

/**
 * openChat(project, settings, env) -> the project's Chat, made the first time; a second call returns the same one.
 * settings is the project's hub.json as the caller read it; the chat does not keep it, because hub.json is read
 * again before each start (Claude Code may have been turned off, or the session id recorded, since).
 * @param {string} project
 * @param {unknown} settings
 * @param {Env} [env]
 * @returns {Chat}
 */
export function openChat(project, settings, env = process.env) {
  let chat = chats.get(project);
  if (!chat) {
    chat = new Chat(project, env);
    chats.set(project, chat);
  }
  return chat;
}

/**
 * chatFor(project) -> the project's Chat if one was opened, else null.
 * @param {string} project
 * @returns {Chat | null}
 */
export const chatFor = (project) => chats.get(project) || null;

/**
 * stopAllChats() -> Promise: ends every chat's process (the hub is stopping).
 * @returns {Promise<WriteResult[]>}
 */
export const stopAllChats = () => Promise.all([...chats.values()].map((c) => c.stop()));

/**
 * stopAllChatsNow(): kills every chat's process at once, for the moment the hub exits.
 * @returns {void}
 */
export function stopAllChatsNow() {
  for (const c of chats.values()) { if (c.child && !c.child.exited) { try { c.child.kill('SIGKILL'); } catch { /* gone */ } } }
}
