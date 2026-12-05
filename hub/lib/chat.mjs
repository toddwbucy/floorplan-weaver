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

const CLONE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
/** How long Stop waits for the turn to end before the process is ended, and then for SIGINT before SIGKILL. */
export const STOP_WAIT = 3000;
export const KILL_WAIT = 2000;
const MAX_REF = 400;
const MAX_REASON = 2000;
const KEEP_TURN = 200; // a turn's entries kept for a page that joins

const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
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
const lines = (prefix, text) => text.split('\n').map((l) => prefix + l);
const EDIT_KEYS = new Set(['old_string', 'new_string', 'replace_all']);
const plainEdit = (e) => e && typeof e === 'object' && !Array.isArray(e) && Object.keys(e).every((k) => EDIT_KEYS.has(k))
  && typeof e.old_string === 'string' && typeof e.new_string === 'string' && (e.replace_all === undefined || typeof e.replace_all === 'boolean');
function cardOf(tool, input) {
  const drawn = new Set();
  const take = (k) => { drawn.add(k); return input[k]; };
  const str = (k) => typeof input[k] === 'string';
  const card = {};
  if (tool === 'Bash' && str('command')) card.detail = { kind: 'command', field: 'command', text: take('command') };
  else if (tool === 'Write' && str('content')) card.detail = { kind: 'content', field: 'content', text: take('content') };
  else if (tool === 'Edit' && str('old_string') && str('new_string')) {
    card.detail = { kind: 'diff', field: 'old_string/new_string', text: [...lines('- ', take('old_string')), ...lines('+ ', take('new_string'))].join('\n') };
  } else if (tool === 'MultiEdit' && Array.isArray(input.edits) && input.edits.length && input.edits.every(plainEdit)) {
    const n = input.edits.length;
    card.detail = { kind: 'diff', field: 'edits', text: take('edits').flatMap((e, i) => [
      `@ change ${i + 1} of ${n}` + (e.replace_all !== undefined ? `, replace_all: ${e.replace_all}` : ''),
      ...lines('- ', e.old_string), ...lines('+ ', e.new_string),
    ]).join('\n') };
  } else if (tool === 'NotebookEdit' && str('new_source')) card.detail = { kind: 'content', field: 'new_source', text: take('new_source') };
  const where = PATH_KEYS.find((k) => str(k) && input[k]);
  if (where) { card.subject = take(where); card.subjectKey = where; }
  if (str('description')) card.said = take('description');
  const rest = Object.fromEntries(Object.entries(input).filter(([k]) => !drawn.has(k)));
  if (Object.keys(rest).length) {
    try { card.other = JSON.stringify(rest, null, 2); } catch { card.other = String(rest); }
  }
  return card;
}

// Claude Code's suggestion of a standing permission, in words that never say less than what it saves, or null
// for one the hub cannot put in words (an unknown kind, place, mode or behavior): that one gets no button.
const WHERE = { session: 'for this session', cliArg: 'for this session', localSettings: 'in this project', projectSettings: 'in this project, for everyone who works on it', userSettings: 'in all your projects' };
const MODES = { acceptEdits: 'Allow edits', bypassPermissions: 'Allow everything without asking', plan: 'Switch to planning only, changing nothing,', default: 'Go back to asking as usual' };
const BEHAVIOR = { allow: 'always allow', deny: 'always deny', ask: 'always ask before' };
function suggestionLabel(s) {
  if (!s || typeof s !== 'object' || !Object.hasOwn(WHERE, s.destination)) return null;
  const where = WHERE[s.destination];
  const capital = (t) => t[0].toUpperCase() + t.slice(1);
  if (s.type === 'setMode') return Object.hasOwn(MODES, s.mode) ? `${MODES[s.mode]} ${where}` : null;
  if (s.type === 'addRules' || s.type === 'replaceRules' || s.type === 'removeRules') {
    if (!Array.isArray(s.rules) || !s.rules.length || !Object.hasOwn(BEHAVIOR, s.behavior)) return null;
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
  constructor(project, env) {
    super();
    this.project = project;
    this.env = env;
    this.state = 'stopped';
    this.child = null;
    this.sessionId = null; // the id the running process was started with
    this.newId = null; // made the first time, until Claude Code has taken it and it is recorded
    this.questions = new Map(); // request id -> { event, input, suggestions }
    this.partial = new Map(); // streamed text id -> the text so far
    this.tools = new Map(); // tool_use id -> its "Used" event, held until it ran (or its question was allowed)
    this.turn = []; // this turn's events, for a page that joins
    this.messageId = null;
    this.interrupting = false;
    this.ending = false; // the hub is ending the process: its exit is no problem
    this.handOff = false; // "Continue in a terminal" waits for the turn to end
    this.timers = [];
    this.stderr = [];
    this.first = false; // the running process was started with a new session id, not yet recorded
    this.queue = Promise.resolve();
    this.count = 0;
  }

  get running() { return !!this.child && !this.child.exited; }

  emitEvent(e) { this.emit('event', e); }
  setState(state) {
    if (this.state === state) return;
    this.state = state;
    this.emitEvent({ kind: 'state', state });
  }
  problem(text) { this.emitEvent({ kind: 'problem', text: String(text) }); }
  keep(e) { this.turn.push(e); if (this.turn.length > KEEP_TURN) this.turn.shift(); this.emitEvent(e); }

  /** replay() -> the events a page that connects now needs: the state, this turn so far, its open questions. A text
   * event here has whole: true, its delta being all of the text so far. */
  replay() {
    return [
      { kind: 'state', state: this.state },
      ...this.turn,
      // the streamed text so far, whole: a page that had part of it (it reconnected) starts it again
      ...[...this.partial].map(([id, text]) => ({ kind: 'text', id, delta: text, whole: true })),
      ...[...this.questions.values()].map((q) => q.event),
    ];
  }

  write(obj) {
    if (!this.child || this.child.exited || !this.child.stdin.writable) return false;
    try { this.child.stdin.write(JSON.stringify(obj) + '\n'); return true; } catch { return false; }
  }

  clearTimers() { for (const t of this.timers) clearTimeout(t); this.timers = []; }

  // ---------- the process ----------

  async start() {
    const ready = readyToRun(this.project, this.env);
    if (ready.error) return { ok: false, error: ready.error };
    const { settings, engine, root } = ready;
    if (engine.program !== 'claude' || !PROGRAMS.claude) return { ok: false, error: `${engine.name} is not installed on this computer.` };
    const first = !isSessionId(settings.sessionId);
    const sessionId = first ? (this.newId ||= crypto.randomUUID()) : settings.sessionId;
    let child;
    try {
      child = spawn(PROGRAMS.claude, engine.args({ sessionId, first, clone: CLONE }), { cwd: root, stdio: ['pipe', 'pipe', 'pipe'], env: childEnv() });
    } catch (e) { return { ok: false, error: `Claude Code could not start: ${e.message}` }; }
    const failed = await new Promise((resolve) => {
      child.once('spawn', () => resolve(null));
      child.once('error', (e) => resolve(e));
    });
    if (failed) return { ok: false, error: `Claude Code could not start: ${failed.message}` };
    // turned off, or stopped, while it was starting: it does not stay running
    const still = readyToRun(this.project, this.env);
    if (still.error || this.stopping) {
      try { child.kill('SIGKILL'); } catch { /* gone */ }
      return { ok: false, error: still.error || 'Claude Code was stopped while it was starting.' };
    }
    this.child = child;
    this.sessionId = sessionId;
    this.first = first;
    this.stderr = [];
    child.stdin.on('error', () => { /* the process ended; its exit says so */ });
    createInterface({ input: child.stdout }).on('line', (line) => { if (this.child === child) this.onLine(line); });
    createInterface({ input: child.stderr }).on('line', (line) => { this.stderr.push(line); if (this.stderr.length > 5) this.stderr.shift(); });
    // the exit is taken a moment later, so the last lines it wrote on stderr are read first
    child.done = new Promise((resolve) => child.once('exit', (code, signal) => {
      child.exited = true;
      setTimeout(() => { this.onExit(child, code, signal); resolve(); }, 50);
    }));
    this.write({ type: 'control_request', request_id: `hub-init-${++this.count}`, request: { subtype: 'initialize' } });
    return { ok: true };
  }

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
  end() {
    const child = this.child;
    if (!child) return Promise.resolve();
    this.ending = true;
    if (child.exited) return child.done;
    try { child.stdin.end(); } catch { /* closed */ }
    try { child.kill('SIGINT'); } catch { /* gone */ }
    const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } }, KILL_WAIT);
    return child.done.then(() => clearTimeout(t));
  }

  // ---------- what Claude Code says ----------

  onLine(line) {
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

  onSystem(m) {
    if (m.subtype !== 'init' || !this.first || m.session_id !== this.sessionId) return;
    // Claude Code took the new id: from now on the conversation is resumed by it
    this.first = false;
    this.newId = null;
    setSessionId(this.project, this.sessionId, this.env).then((r) => { if (!r.ok) this.problem(r.error); }, (e) => this.problem(e.message));
  }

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

  onAssistant(m) {
    if (m.parent_tool_use_id) return; // a helper agent's work
    const msg = m.message && typeof m.message === 'object' ? m.message : {};
    const content = Array.isArray(msg.content) ? msg.content : [];
    const uuid = typeof m.uuid === 'string' && m.uuid ? m.uuid : `live-${++this.count}`;
    const at = new Date().toISOString();
    // the same id the conversation file gives the entry: the record's uuid, with the block's index when it has several
    const shown = content.filter((b) => b && (b.type === 'text' ? typeof b.text === 'string' && b.text.trim() : b.type === 'tool_use'));
    content.forEach((b, i) => {
      if (!shown.includes(b)) return;
      const id = shown.length > 1 ? `${uuid}:${i}` : uuid;
      if (b.type === 'tool_use') {
        // "Used <tool>" says it was used: it waits for the tool's result, or for Allow when it asked first
        const used = { kind: 'tool', id, name: toolName(b.name), subject: toolSubject(b.input) };
        if (typeof b.id === 'string' && b.id) this.tools.set(b.id, { event: used, asked: false });
        else this.keep(used);
        return;
      }
      // the streamed text this message finishes: the one of the same message with these words, else its oldest
      const mine = [...this.partial.keys()].filter((k) => typeof msg.id === 'string' && k.startsWith(msg.id + ':'));
      const replaces = mine.find((k) => this.partial.get(k).trim() === b.text.trim()) || mine[0];
      if (replaces) this.partial.delete(replaces);
      this.keep({ kind: 'message', entry: { id, at, who: 'claude', text: b.text }, ...(replaces ? { replaces } : {}) });
    });
  }

  onRequest(m) {
    const req = m.request && typeof m.request === 'object' ? m.request : {};
    const requestId = typeof m.request_id === 'string' ? m.request_id : null;
    if (!requestId) return;
    if (req.subtype !== 'can_use_tool') {
      this.write({ type: 'control_response', response: { subtype: 'error', request_id: requestId, error: 'The hub does not handle this request.' } });
      this.problem(`Claude Code asked the hub for something it does not know (${masked(req.subtype, 60) || 'unnamed'}), and the hub said no.`);
      return;
    }
    const input = req.input && typeof req.input === 'object' ? req.input : {};
    const suggestions = Array.isArray(req.permission_suggestions) ? req.permission_suggestions.filter((s) => s && typeof s === 'object') : [];
    const name = typeof req.tool_name === 'string' ? req.tool_name : '';
    const card = cardOf(name, input);
    const toolUseId = typeof req.tool_use_id === 'string' ? req.tool_use_id : null;
    const held = toolUseId ? this.tools.get(toolUseId) : null;
    if (held) held.asked = true;
    const event = {
      kind: 'question', requestId,
      tool: toolName(req.display_name || name),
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
      suggestions: suggestions.map((s, i) => ({ id: 's' + i, label: suggestionLabel(s) })).filter((s) => s.label),
    };
    this.questions.set(requestId, { event, input, suggestions, toolUseId });
    this.emitEvent(event);
    this.setState('asking');
  }

  onToolResult(m) {
    if (m.parent_tool_use_id) return;
    const content = m.message && Array.isArray(m.message.content) ? m.message.content : [];
    for (const b of content) {
      if (!b || b.type !== 'tool_result' || typeof b.tool_use_id !== 'string') continue;
      const held = this.tools.get(b.tool_use_id);
      if (!held) continue;
      this.tools.delete(b.tool_use_id);
      if (!held.asked) this.keep(held.event); // it ran without asking (the person's settings allow it)
    }
  }

  onCancel(m) {
    const requestId = m.request_id;
    if (typeof requestId !== 'string' || !this.questions.has(requestId)) return;
    const q = this.questions.get(requestId);
    if (q.toolUseId) this.tools.delete(q.toolUseId);
    this.questions.delete(requestId);
    this.emitEvent({ kind: 'answered', requestId, behavior: 'cancelled' });
    if (!this.questions.size && this.state === 'asking') this.setState('working');
  }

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

  /** send(text, refs = []) -> Promise<{ ok } | { ok: false, error, status? }>: the message, with the chips before it. */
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

  async sendNow(content) {
    if (this.state === 'terminal') return { ok: false, error: 'The conversation is open in a terminal window. It comes back here when Claude Code ends there.' };
    if (this.handOff) return { ok: false, error: 'The conversation is moving to a terminal window when this turn ends.' };
    if (this.state === 'working' || this.state === 'asking') return { ok: false, error: 'Claude Code is still working on the last message. Wait for it, or press Stop.' };
    if (this.child && this.child.exited) await this.child.done; // it just ended: its end is taken first
    if (!this.child) {
      const started = await this.start();
      if (!started.ok) return started;
    }
    const sent = this.write({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: this.sessionId });
    if (!sent) return { ok: false, error: 'Claude Code stopped before the message reached it. Send it again to start it.' };
    this.turn = [];
    this.setState('working');
    this.keep({ kind: 'message', entry: { id: `you-${++this.count}`, at: new Date().toISOString(), who: 'you', text: content } });
    return { ok: true };
  }

  /** answer(requestId, { behavior, message?, suggestion? }) -> { ok } | { ok: false, error, status }. */
  answer(requestId, { behavior, message, suggestion } = {}) {
    if (behavior !== 'allow' && behavior !== 'deny') return { ok: false, status: 400, error: 'Answer with allow or deny.' };
    if (message !== undefined && message !== null && (typeof message !== 'string' || message.length > MAX_REASON)) return { ok: false, status: 400, error: `A reason is text of at most ${MAX_REASON} characters.` };
    const q = typeof requestId === 'string' ? this.questions.get(requestId) : null;
    if (!q) return { ok: false, status: 409, error: 'That question is no longer open: it was answered, or Claude Code stopped.' };
    let chosen = null;
    if (suggestion !== undefined && suggestion !== null) {
      const i = typeof suggestion === 'string' && /^s\d+$/.test(suggestion) ? Number(suggestion.slice(1)) : -1;
      // only one the card offered: a suggestion the hub could not put in words has no button and is refused here
      if (behavior !== 'allow' || i < 0 || i >= q.suggestions.length || !q.event.suggestions.some((x) => x.id === suggestion)) return { ok: false, status: 400, error: 'That is not one of the choices Claude Code offered.' };
      chosen = q.suggestions[i];
    }
    const response = behavior === 'allow'
      ? { behavior: 'allow', updatedInput: q.input, ...(chosen ? { updatedPermissions: [chosen] } : {}) }
      : { behavior: 'deny', message: typeof message === 'string' && message.trim() ? message.trim() : 'The person declined this in the hub.' };
    if (!this.write({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response } })) {
      return { ok: false, status: 409, error: 'Claude Code stopped before the answer reached it.' };
    }
    this.questions.delete(requestId);
    this.emitEvent({ kind: 'answered', requestId, behavior });
    const held = q.toolUseId ? this.tools.get(q.toolUseId) : null;
    if (held) {
      this.tools.delete(q.toolUseId);
      if (behavior === 'allow') this.keep(held.event);
    }
    if (!this.questions.size && this.state === 'asking') this.setState('working');
    return { ok: true };
  }

  /**
   * interrupt() -> { ok } | { ok: false, error, status }: Stop. Asks Claude Code to end the turn; if it has not
   * within STOP_WAIT, the process is ended, and the next message resumes the conversation.
   */
  interrupt() {
    if (!this.child || (this.state !== 'working' && this.state !== 'asking')) return { ok: false, status: 409, error: 'Claude Code is not working on anything to stop.' };
    this.interrupting = true;
    this.write({ type: 'control_request', request_id: `hub-stop-${++this.count}`, request: { subtype: 'interrupt' } });
    this.clearTimers();
    this.timers.push(setTimeout(() => { this.end(); }, STOP_WAIT));
    return { ok: true };
  }

  /** stop() -> Promise<{ ok }>: ends the process, dropping open questions (Claude Code turned off, the hub stopping). */
  async stop() {
    this.handOff = false;
    this.stopping = (this.stopping || 0) + 1;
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
   */
  async continueInTerminal() {
    if (this.state === 'terminal') return { ok: false, error: 'The conversation is already open in a terminal window.' };
    const ready = readyToRun(this.project, this.env);
    if (ready.error) return { ok: false, error: ready.error };
    if (!isSessionId(ready.settings.sessionId)) return { ok: false, error: 'There is no conversation to continue yet. Send a first message here, then continue in a terminal.' };
    if (noWindow()) return { ok: false, error: noWindow() };
    if (this.child && (this.state === 'working' || this.state === 'asking')) {
      this.handOff = true;
      return { ok: true, waiting: true };
    }
    return this.toTerminal();
  }

  async toTerminal() {
    this.handOff = false;
    // terminal first: from now on a message is refused, and the process's end is not a stop
    this.setState('terminal');
    await this.end();
    const opened = await openWindow(this.project, this.env, { onExit: () => { if (this.state === 'terminal') this.setState('idle'); } });
    if (!opened.ok) this.setState('stopped');
    return opened;
  }
}

/**
 * openChat(project, settings, env) -> the project's Chat, made the first time; a second call returns the same one.
 * settings is the project's hub.json as the caller read it; the chat does not keep it, because hub.json is read
 * again before each start (Claude Code may have been turned off, or the session id recorded, since).
 */
export function openChat(project, settings, env = process.env) {
  let chat = chats.get(project);
  if (!chat) {
    chat = new Chat(project, env);
    chats.set(project, chat);
  }
  return chat;
}

/** chatFor(project) -> the project's Chat if one was opened, else null. */
export const chatFor = (project) => chats.get(project) || null;

/** stopAllChats() -> Promise: ends every chat's process (the hub is stopping). */
export const stopAllChats = () => Promise.all([...chats.values()].map((c) => c.stop()));

/** stopAllChatsNow(): kills every chat's process at once, for the moment the hub exits. */
export function stopAllChatsNow() {
  for (const c of chats.values()) { if (c.child && !c.child.exited) { try { c.child.kill('SIGKILL'); } catch { /* gone */ } } }
}
