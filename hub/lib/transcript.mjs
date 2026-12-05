// @ts-check
// The history above the live screen: the project's conversation, read from Claude Code's own record of it,
// <CLAUDE_CONFIG_DIR or ~/.claude>/projects/<folder>/<sessionId>.jsonl. Only the file of the session the hub
// started is read, never written; nothing here starts a program or sends anything anywhere.
//
// The file's format is Claude Code's own and not documented: one JSON record per line, most of them bookkeeping.
// Shown are the person's messages and Claude Code's replies, as written, and one line per tool it used
// ("Used Bash: npm test", or "Tried Bash: ..." when its result was an error: refused, or it failed). Only the tool
// lines are masked, by pattern, so a secret the patterns do not know can still show. Thinking, tool output, helper agents' work, the program's own notes, record kinds
// not known here and lines that do not parse are skipped, so a format change leaves the history short, never broken.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { maskSecrets } from '../../skills/floorplan/scripts/lib/health.mjs';
/** @typedef {import('../types.js').Entry} Entry */
/** @typedef {import('./state.mjs').Env} Env */

const PAGE = 200;
const CHUNK = 64 * 1024;
const HIDDEN = '\u00abhidden\u00bb'; // the Health check's own mark for a hidden value
// a session id names a file; it never carries a path
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

/**
 * The folder Claude Code keeps its conversations in.
 * @param {Env} [env]
 * @returns {string}
 */
export const projectsDir = (env = process.env) => path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');

/**
 * findTranscript(sessionId, env) -> the path of <sessionId>.jsonl in a direct subfolder of the projects folder, or null.
 * @param {unknown} sessionId
 * @param {Env} [env]
 * @returns {string | null}
 */
export function findTranscript(sessionId, env = process.env) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) return null;
  const dir = projectsDir(env);
  let subs;
  try { subs = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  for (const sub of subs) {
    if (!sub.isDirectory()) continue;
    const file = path.join(dir, sub.name, sessionId + '.jsonl');
    try { if (fs.statSync(file).isFile()) return file; } catch { /* not in this folder */ }
  }
  return null;
}

// ---------- one record ----------

// The usual ways a secret shows up in a command, beyond what the Health check's maskSecrets hides in prose.
const SECRETISH = /(api_?key|apikey|secret|token|passw(?:or)?d|passwd|pwd|credential|private_?key|auth)/i;
/**
 * maskCommand(text) -> the text with every secret it can spot replaced by the Health check's hidden mark.
 * @param {unknown} text
 * @returns {string}
 */
export function maskCommand(text) {
  /** @type {string} */
  let out = maskSecrets(String(text));
  // a user and password in an address: scheme://user:password@host
  out = out.replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@"'`]+:)([^\s@"'`]+)(@)/gi, (m, a, pass, at) => (pass.includes(HIDDEN) ? m : `${a}${HIDDEN}${at}`));
  // curl's -u / --user user:password
  out = out.replace(/((?:^|\s)(?:-u|--user)(?:\s+|=))(["']?)([^\s:"'`]+):([^\s"'`]+)\2/g, (m, flag, q, user, pass) => (pass.includes(HIDDEN) ? m : `${flag}${q}${user}:${HIDDEN}${q}`));
  // mysql and its kin take the password glued to -p
  out = out.replace(/(\b(?:mysql|mysqldump|mysqladmin|mariadb|mariadb-dump)\b[^;&|\n]*?\s-p)([^\s"'`;&|]+)/g, (m, a, pass) => (pass.includes(HIDDEN) ? m : `${a}${HIDDEN}`));
  // docker login (and podman's, helm's registry login) -p <password>
  out = out.replace(/(\blogin\b[^;&|\n]*?\s-p(?:\s+|=))(?:(["'])(.*?)\2|([^\s"'`;&|-][^\s"'`;&|]*))/g, (m, a, q, quoted, bare) => {
    const pass = q ? quoted : bare;
    return pass.includes(HIDDEN) ? m : q ? `${a}${q}${HIDDEN}${q}` : `${a}${HIDDEN}`;
  });
  // a header that carries a key: x-api-key: ..., api_key: ...
  out = out.replace(/(\b[\w-]*api[-_]?key\s*:\s*)([^\s"'`;&|]+)/gi, (m, a, v) => (v.includes(HIDDEN) ? m : `${a}${HIDDEN}`));
  // an AWS secret access key: 40 characters of letters, digits, "/" and "+", mixing cases and digits
  out = out.replace(/(?<![A-Za-z0-9/+=])[A-Za-z0-9/+]{40}(?![A-Za-z0-9/+=])/g, (v) => (/\d.*\d/.test(v) && /[a-z]/.test(v) && /[A-Z]/.test(v) && !/^\/|\/\/|\/$/.test(v) && v.split('/').length <= 4 ? HIDDEN : v));
  // Authorization: Bearer <value>, Basic and Token too
  out = out.replace(/(authorization\s*[:=]\s*(?:bearer|basic|token)\s+)([^\s"'`]+)/gi, `$1${HIDDEN}`);
  out = out.replace(/(\bbearer\s+)([A-Za-z0-9._~+/=-]{12,})/gi, `$1${HIDDEN}`);
  // NAME=value and --name=value / --name value with a secret-like name
  out = out.replace(/(?<![\w-])([A-Za-z_][\w.-]*)(\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s"'`;&|]+)/g, (m, name, op, value) => (
    SECRETISH.test(name) && !value.includes(HIDDEN) ? `${name}${op}${/^["']/.test(value) ? value[0] + HIDDEN + value[0] : HIDDEN}` : m
  ));
  out = out.replace(/(--?[\w-]*(?:password|passwd|token|secret|api-?key)[\w-]*)(\s+|=)(?:(["'])(.*?)\3|([^\s"'`;&|-][^\s"'`;&|]*))/gi, (m, flag, sep, q, quoted, bare) => {
    const value = q ? quoted : bare;
    return value.includes(HIDDEN) ? m : q ? `${flag}${sep}${q}${HIDDEN}${q}` : `${flag}${sep}${HIDDEN}`;
  });
  // long token-like strings: letters and digits mixed, upper and lower case
  out = out.replace(/(?<![A-Za-z0-9_+=-])[A-Za-z0-9_+=-]{24,}(?![A-Za-z0-9_+=-])/g, (v) => (/\d/.test(v) && /[a-z]/.test(v) && /[A-Z]/.test(v) ? HIDDEN : v));
  return out;
}

/** @param {unknown} s */
const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim();
/**
 * toolName(name) -> a tool's name as one short line ("a tool" when it has none).
 * @param {unknown} name
 * @returns {string}
 */
export const toolName = (name) => (typeof name === 'string' && name.trim() ? oneLine(name).slice(0, 80) : 'a tool');
/**
 * toolSubject(input) -> what a tool was used on, masked: the first of these the tool was given ('' when none).
 * @param {unknown} input
 * @returns {string}
 */
export function toolSubject(input) {
  /** @type {Record<string, unknown>} */
  const given = input && typeof input === 'object' ? /** @type {Record<string, unknown>} */ (input) : {};
  for (const k of ['file_path', 'path', 'pattern', 'url']) {
    const v = given[k];
    if (typeof v === 'string' && v.trim()) return maskCommand(oneLine(v)).slice(0, 200);
  }
  for (const k of ['command', 'description']) {
    const v = given[k];
    if (typeof v === 'string' && v.trim()) return oneLine(maskCommand(v)).slice(0, 80);
  }
  return '';
}
/**
 * toolLine({ name, input }) -> "Used Bash: npm test", the history's line for one tool use.
 * @param {{ name?: unknown, input?: unknown }} block
 * @returns {string}
 */
export function toolLine(block) {
  const subject = toolSubject(block.input);
  return `Used ${toolName(block.name)}` + (subject ? `: ${subject}` : '');
}

/**
 * A message the person typed. A slash command is shown as they typed it; the program's own output is not shown.
 * @param {unknown} text
 * @returns {string}
 */
function userText(text) {
  const s = String(text);
  if (/^\s*<local-command-(stdout|stderr)>/.test(s)) return '';
  const cmd = /<command-name>([^<]*)<\/command-name>/.exec(s);
  if (cmd) {
    const args = /<command-args>([^<]*)<\/command-args>/.exec(s);
    return [cmd[1].trim(), args ? args[1].trim() : ''].filter(Boolean).join(' ');
  }
  return s;
}

/**
 * parseEntries(line) -> Entry[]: what one line of the file shows, Entry = { id, at, who: 'you'|'claude'|'tool', text }.
 * id is the record's uuid, with ":<block index>" added when one record gives several entries.
 * @param {string} line
 * @returns {Entry[]}
 */
export const parseEntries = (line) => readLine(line).entries.map(plainEntry);

/** @typedef {Entry & { tool?: string }} ToolEntry an entry, and for a tool line the id of its tool use */
/** @typedef {{ tool: string, error: boolean }} ToolResult the result of one tool use: an error when refused, or it failed */
/** @param {ToolEntry} e @returns {Entry} */
const plainEntry = ({ id, at, who, text }) => ({ id, at, who, text });
// a tool line whose result was an error: the tool was refused, or it failed, so it is not said to have been used
/** @param {ToolEntry} e @returns {ToolEntry} */
const tried = (e) => ({ ...e, text: e.text.replace(/^Used /, 'Tried ') });

/**
 * What one line shows, each tool line with its tool use's id, and the tool results the line carries.
 * @param {string} line
 * @returns {{ entries: ToolEntry[], results: ToolResult[] }}
 */
function readLine(line) {
  /** @type {{ entries: ToolEntry[], results: ToolResult[] }} */
  const none = { entries: [], results: [] };
  /**
   * One record of Claude Code's conversation file: every field is checked before it is used.
   * @type {{ type?: unknown, isSidechain?: unknown, isMeta?: unknown, uuid?: unknown, timestamp?: unknown, message?: { content?: unknown } | null } | null}
   */
  let r;
  try { r = JSON.parse(line); } catch { return none; }
  if (!r || typeof r !== 'object' || Array.isArray(r)) return none;
  if (r.type !== 'user' && r.type !== 'assistant') return none;
  if (r.isSidechain === true || r.isMeta === true || typeof r.uuid !== 'string' || !r.uuid) return none;
  const uuid = r.uuid;
  const content = r.message && typeof r.message === 'object' ? r.message.content : undefined;
  const at = typeof r.timestamp === 'string' ? r.timestamp : null;
  /** @type {Array<{ block: number, who: Entry['who'], text: string, tool?: string }>} */
  const out = [];
  /** @type {(b: unknown) => b is import('../types.js').ContentBlock} */
  const isBlock = (b) => !!b && typeof b === 'object';
  if (r.type === 'user') {
    let text = '';
    if (typeof content === 'string') text = content;
    else if (Array.isArray(content)) {
      // a record of tool output carries tool_result blocks: not a message, but it says how each tool use ended
      if (content.some((b) => isBlock(b) && b.type === 'tool_result')) {
        /** @type {ToolResult[]} */
        const results = [];
        for (const b of content) if (isBlock(b) && b.type === 'tool_result' && typeof b.tool_use_id === 'string') results.push({ tool: b.tool_use_id, error: b.is_error === true });
        return { entries: [], results };
      }
      text = content.filter((b) => isBlock(b) && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n\n');
    }
    text = userText(text);
    if (text.trim()) out.push({ block: 0, who: 'you', text });
  } else if (Array.isArray(content)) {
    content.forEach((/** @type {unknown} */ b, i) => {
      if (!isBlock(b)) return;
      if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) out.push({ block: i, who: 'claude', text: b.text });
      else if (b.type === 'tool_use') out.push({ block: i, who: 'tool', text: toolLine(b), ...(typeof b.id === 'string' && b.id ? { tool: b.id } : {}) });
    });
  } else if (typeof content === 'string' && content.trim()) out.push({ block: 0, who: 'claude', text: content });
  return { entries: out.map((e) => ({ id: out.length > 1 ? `${uuid}:${e.block}` : uuid, at, who: e.who, text: e.text, ...(e.tool ? { tool: e.tool } : {}) })), results: [] };
}

/**
 * parseEntry(line) -> the first entry the line shows, or null.
 * @param {string} line
 * @returns {Entry | null}
 */
export const parseEntry = (line) => parseEntries(line)[0] || null;

// a cheap look before parsing: only user and assistant records can show anything
const MAYBE = /"type"\s*:\s*"(user|assistant)"/;
/** @param {Buffer} buf @returns {{ entries: ToolEntry[], results: ToolResult[] }} */
const lineOf = (buf) => { const s = buf.toString('utf8'); return MAYBE.test(s) ? readLine(s) : { entries: [], results: [] }; };

/**
 * Reading backward, each tool result is met before its tool line: entriesBackward() keeps the failed tool uses it
 * has passed and gives each line's entries, a tool line whose result was an error as "Tried".
 * @returns {(buf: Buffer) => Entry[]}
 */
function entriesBackward() {
  /** @type {Set<string>} */
  const failed = new Set();
  return (buf) => {
    const { entries, results } = lineOf(buf);
    for (const r of results) if (r.error) failed.add(r.tool);
    return entries.map((e) => plainEntry(e.tool && failed.has(e.tool) ? tried(e) : e));
  };
}

// ---------- reading the file ----------

/**
 * The complete lines of fd before byte `end`, last first: yields { buf, start }.
 * @param {number} fd
 * @param {number} end
 * @returns {Generator<{ buf: Buffer, start: number }>}
 */
function* linesBackward(fd, end) {
  let pos = end;
  // the end of the line being read, earliest first, kept as pieces until its start is found, then joined once
  /** @type {Buffer[]} */
  let parts = [];
  while (pos > 0) {
    const size = Math.min(CHUNK, pos);
    pos -= size;
    const chunk = Buffer.alloc(size);
    fs.readSync(fd, chunk, 0, size, pos);
    let stop = size;
    let nl;
    while (stop > 0 && (nl = chunk.lastIndexOf(0x0a, stop - 1)) >= 0) {
      const piece = chunk.subarray(nl + 1, stop);
      const line = parts.length ? Buffer.concat([piece, ...parts]) : piece;
      parts = [];
      if (line.length) yield { buf: line, start: pos + nl + 1 };
      stop = nl;
    }
    if (stop > 0) parts.unshift(chunk.subarray(0, stop));
  }
  if (parts.length) yield { buf: Buffer.concat(parts), start: 0 };
}

/**
 * The end of the last complete line: everything before it has its newline.
 * @param {number} fd
 * @param {number} size
 * @returns {number}
 */
function completeEnd(fd, size) {
  if (!size) return 0;
  let pos = size;
  while (pos > 0) {
    const n = Math.min(CHUNK, pos);
    const chunk = Buffer.alloc(n);
    fs.readSync(fd, chunk, 0, n, pos - n);
    const nl = chunk.lastIndexOf(0x0a);
    if (nl >= 0) return pos - n + nl + 1;
    pos -= n;
  }
  return 0;
}

/**
 * The last `count` entries before byte `end`, oldest first, and whether earlier ones exist.
 * @param {number} fd
 * @param {number} end
 * @param {number} count
 * @returns {{ entries: Entry[], more: boolean }}
 */
function lastEntries(fd, end, count) {
  /** @type {Entry[]} */
  const got = [];
  let more = false;
  const entriesOf = entriesBackward();
  for (const { buf } of linesBackward(fd, end)) {
    const es = entriesOf(buf);
    if (!es.length) continue;
    if (got.length >= count) { more = true; break; }
    got.unshift(...es);
  }
  if (got.length > count) { more = true; return { entries: got.slice(-count), more }; }
  return { entries: got, more };
}

const HEAD = 256;
/**
 * @param {number} fd
 * @param {number} size
 */
function headOf(fd, size) {
  const n = Math.min(HEAD, size);
  const b = Buffer.alloc(n);
  if (n) fs.readSync(fd, b, 0, n, 0);
  return b;
}

/**
 * follow(file, onEntries, { last = 200, interval = 250 }) -> stop(): calls onEntries(entries, { reset, more }) first
 * with the last `last` entries (reset: true; more: earlier ones exist), then with each new entry as the file grows,
 * reading only what was appended. A last line without its newline waits for the next read. A file that got shorter,
 * was replaced (a new inode) or now starts differently is read again from the start (reset: true).
 * @param {string} file
 * @param {(entries: Entry[], info: { reset: boolean, more: boolean }) => void} onEntries
 * @param {{ last?: number, interval?: number }} [opts]
 * @returns {() => void}
 */
export function follow(file, onEntries, { last = PAGE, interval = 250 } = {}) {
  let offset = 0, stopped = false;
  /** @type {number | null} */
  let ino = null;
  /** @type {Buffer} */
  let head = Buffer.alloc(0);
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  /**
   * @param {Entry[]} entries
   * @param {{ reset: boolean, more: boolean }} info
   */
  const call = (entries, info) => { try { onEntries(entries, info); } catch { /* the listener's problem */ } };
  /**
   * @param {number} fd
   * @param {import('node:fs').Stats} st
   */
  function readAll(fd, st) {
    offset = completeEnd(fd, st.size);
    ino = st.ino;
    head = headOf(fd, st.size);
    const { entries, more } = lastEntries(fd, offset, last);
    call(entries, { reset: true, more });
  }
  function tick() {
    if (stopped) return;
    /** @type {number | undefined} */
    let fd;
    try {
      fd = fs.openSync(file, 'r');
      const st = fs.fstatSync(fd);
      if (ino === null || st.ino !== ino || st.size < offset) { readAll(fd, st); return; }
      if (st.size === offset) return;
      // the start of the file is the same as when it was first read, or it was rewritten
      const nowHead = headOf(fd, Math.min(st.size, head.length));
      if (!nowHead.equals(head.subarray(0, nowHead.length))) { readAll(fd, st); return; }
      if (head.length < HEAD) head = headOf(fd, st.size);
      const buf = Buffer.alloc(st.size - offset);
      fs.readSync(fd, buf, 0, buf.length, offset);
      const nl = buf.lastIndexOf(0x0a);
      if (nl < 0) return;
      offset += nl + 1;
      /** @type {ToolEntry[]} */
      const entries = [];
      /** @type {Set<string>} */
      const failed = new Set();
      let from = 0;
      for (let i = 0; i <= nl; i++) {
        if (buf[i] !== 0x0a) continue;
        if (i > from) {
          const got = lineOf(buf.subarray(from, i));
          entries.push(...got.entries);
          for (const r of got.results) if (r.error) failed.add(r.tool);
        }
        from = i + 1;
      }
      // a tool whose error result came in the same read is "Tried" too
      if (entries.length) call(entries.map((e) => plainEntry(e.tool && failed.has(e.tool) ? tried(e) : e)), { reset: false, more: false });
    } catch { /* not there yet, or gone: tried again on the next tick */ } finally {
      if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* closed */ } }
    }
  }
  const loop = () => { tick(); if (!stopped) timer = setTimeout(loop, interval); };
  loop();
  return () => { stopped = true; clearTimeout(timer); };
}

/**
 * before(file, id, count = 200) -> the `count` entries just before the entry `id`, oldest first ([] when none).
 * @param {string} file
 * @param {string} id
 * @param {number} [count]
 * @returns {Entry[]}
 */
export function before(file, id, count = PAGE) {
  /** @type {number} */
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch { return []; }
  try {
    const end = completeEnd(fd, fs.fstatSync(fd).size);
    /** @type {Entry[]} */
    const got = [];
    let found = false;
    const entriesOf = entriesBackward();
    for (const { buf } of linesBackward(fd, end)) {
      const es = entriesOf(buf);
      for (let i = es.length - 1; i >= 0; i--) {
        if (!found) { if (es[i].id === id) found = true; continue; }
        got.unshift(es[i]);
        if (got.length >= count) return got;
      }
    }
    return got;
  } catch { return []; } finally { try { fs.closeSync(fd); } catch { /* closed */ } }
}
