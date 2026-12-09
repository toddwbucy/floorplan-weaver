// @ts-check
// Decision blocks in a Markdown document: a fenced block opened with "decision <id>", holding a question, two to
// four options and, optionally, the option recommended and the goals or steps it is about. Read by the hub only (the
// page is told each block's state), so a session can offer a document's decisions as choices
// (docs/superpowers/specs/2026-12-08-document-decisions-design.md).
import { createHash } from 'node:crypto';

/** @typedef {import('../types.js').DecisionBlock} DecisionBlock */
/** @typedef {import('../types.js').DecisionProblem} DecisionProblem */
/** @typedef {import('../types.js').DocDecisionView} DocDecisionView */
/** @typedef {import('../types.js').Choice} Choice */
/** @typedef {import('../types.js').Ruling} Ruling */

/** The longest note the owner may give with a pick. */
export const MAX_NOTE = 2000;
const MIN_OPTIONS = 2;
const MAX_OPTIONS = 4;
const MAX_KEY = 40;
const ID = /^[a-z0-9-]{1,32}$/;
const FIELDS = new Set(['question', 'options', 'recommend', 'about']);
// a fence: up to three spaces, then three or more backticks or tildes, then its info string
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/**
 * blockDigest(lines) -> the hex sha256 of a block's inner lines, each without its carriage return or the spaces at
 * its end, joined with newlines: line endings and trailing spaces never change it; any other edit inside the block does.
 * @param {string[]} lines
 * @returns {string}
 */
export function blockDigest(lines) {
  return createHash('sha256').update(lines.map((l) => l.replace(/\r$/, '').replace(/[ \t]+$/, '')).join('\n')).digest('hex');
}

/**
 * Reads one block's inner lines, or says what is wrong with them (the first thing found).
 * @param {string} id
 * @param {string[]} inner
 * @param {number} line the line of its fence, from 1
 * @returns {{ block: DecisionBlock } | { problem: string }}
 */
function readBlock(id, inner, line) {
  /** @type {Map<string, string>} */
  const fields = new Map();
  /** @type {{ key: string, meaning: string }[]} */
  const options = [];
  let inOptions = false;
  for (const raw of inner) {
    const line = raw.trim();
    if (!line) continue;
    const opt = /^-\s+(.*)$/.exec(line);
    if (opt) {
      if (!inOptions) return { problem: `the line "${line}" is an option outside options:` };
      const at = opt[1].indexOf(':');
      const key = (at < 0 ? '' : opt[1].slice(0, at)).trim();
      const meaning = (at < 0 ? '' : opt[1].slice(at + 1)).trim();
      if (!key || !meaning) return { problem: `the option "${opt[1]}" needs a key, a colon, then what choosing it means` };
      if (key.length > MAX_KEY) return { problem: `the option key "${key}" is longer than ${MAX_KEY} characters` };
      if (options.some((o) => o.key.toLowerCase() === key.toLowerCase())) return { problem: `two options have the same key "${key}"` };
      options.push({ key, meaning });
      continue;
    }
    const field = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (!field) return { problem: `the line "${line}" is not a field` };
    const name = field[1];
    if (!FIELDS.has(name)) return { problem: `"${name}" is not a field of a decision (question, options, recommend, about)` };
    if (fields.has(name)) return { problem: `${name}: is given twice` };
    if (name === 'options' && field[2].trim()) return { problem: 'options: takes its options on the lines after it, one "- key: meaning" each' };
    fields.set(name, field[2].trim());
    inOptions = name === 'options';
  }
  const question = fields.get('question') || '';
  if (!question) return { problem: 'it has no question:' };
  if (options.length < MIN_OPTIONS || options.length > MAX_OPTIONS) return { problem: `a decision has two to four options; this one has ${options.length}` };
  const rec = fields.get('recommend');
  let recommend = null;
  if (rec !== undefined) {
    const found = options.find((o) => o.key.toLowerCase() === rec.toLowerCase());
    if (!found) return { problem: `recommend: names "${rec}", which is not one of its option keys` };
    recommend = found.key;
  }
  const about = (fields.get('about') || '').split(',').map((s) => s.trim()).filter(Boolean);
  return { block: { id, question, options, recommend, about, digest: blockDigest(inner), line } };
}

/**
 * parseDecisions(markdown) -> { blocks, bad }: every well-formed decision block, and each malformed one with its
 * reason and the line of its fence (counted from 1). A decision fence inside another fenced block is text. An id
 * used twice makes both blocks malformed.
 * @param {string} markdown
 * @returns {{ blocks: DecisionBlock[], bad: DecisionProblem[] }}
 */
export function parseDecisions(markdown) {
  const lines = String(markdown).replace(/\r\n?/g, '\n').split('\n');
  /** @type {{ id: string | null, line: number, read: { block: DecisionBlock } | { problem: string } }[]} */
  const found = [];
  for (let i = 0; i < lines.length; i++) {
    const open = FENCE.exec(lines[i]);
    if (!open) continue;
    const mark = open[1];
    const info = open[2].trim();
    // the matching closing fence: the same character, at least as many, nothing after but spaces
    const closes = (/** @type {string} */ l) => { const m = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(l); return !!m && m[1][0] === mark[0] && m[1].length >= mark.length; };
    let end = i + 1;
    while (end < lines.length && !closes(lines[end])) end++;
    const dm = /^decision(?:\s+(.*))?$/.exec(info);
    if (dm) {
      const id = (dm[1] || '').trim();
      const line = i + 1;
      if (end >= lines.length) found.push({ id: id || null, line, read: { problem: 'its fence is never closed' } });
      else if (!id) found.push({ id: null, line, read: { problem: 'it has no id: open it with "decision <id>"' } });
      else if (!ID.test(id)) found.push({ id, line, read: { problem: `its id "${id}" must be 1 to 32 lower-case letters, digits or hyphens` } });
      else found.push({ id, line, read: readBlock(id, lines.slice(i + 1, end), line) });
    }
    i = end;
  }
  /** @type {Map<string, number>} */
  const uses = new Map();
  for (const f of found) if (f.id) uses.set(f.id, (uses.get(f.id) || 0) + 1);
  /** @type {DecisionBlock[]} */
  const blocks = [];
  /** @type {DecisionProblem[]} */
  const bad = [];
  for (const f of found) {
    if (f.id && (uses.get(f.id) || 0) > 1) bad.push({ id: f.id, line: f.line, problem: `the id "${f.id}" is used more than once in this document` });
    else if ('problem' in f.read) bad.push({ id: f.id, line: f.line, problem: f.read.problem });
    else blocks.push(f.read.block);
  }
  return { blocks, bad };
}

/**
 * decisionViews(text, document, choices, rulings) -> each decision block's state in one document, for the page:
 * open (offered, unchanged), changed (offered, then changed or made malformed), settled, ruled-earlier (settled, then
 * changed), not-offered, or malformed (never offered), each with the line of its fence in text. The page finds a
 * block by that line (so it reads fences as the hub does) and never parses one.
 * @param {string} text
 * @param {string} document
 * @param {Choice[]} choices
 * @param {Ruling[]} rulings
 * @returns {DocDecisionView[]}
 */
export function decisionViews(text, document, choices, rulings) {
  const { blocks, bad } = parseDecisions(text);
  /** @param {string} block */
  const openOf = (block) => choices.find((c) => c.source && c.source.document === document && c.source.block === block);
  /** @param {string} block */
  const settledOf = (block) => rulings.filter((r) => r && r.choice && r.choice.source && r.choice.source.document === document && r.choice.source.block === block).at(-1);
  /** @type {DocDecisionView[]} */
  const out = [];
  for (const b of blocks) {
    const open = openOf(b.id);
    if (open && open.source) { out.push({ block: b.id, line: b.line, state: open.source.digest === b.digest ? 'open' : 'changed', choiceId: open.id, offered: open.source.offered }); continue; }
    const r = settledOf(b.id);
    if (r && r.choice && r.choice.source) {
      /** @type {DocDecisionView} */
      const v = { block: b.id, line: b.line, state: r.choice.source.digest === b.digest ? 'settled' : 'ruled-earlier', ruling: { id: r.id, answer: r.answer, by: r.by, at: r.at } };
      if (r.note && v.ruling) v.ruling.note = r.note;
      out.push(v);
      continue;
    }
    out.push({ block: b.id, line: b.line, state: 'not-offered' });
  }
  for (const p of bad) {
    const open = p.id ? openOf(p.id) : undefined;
    out.push(open && open.source ? { block: p.id || '', line: p.line, state: 'changed', choiceId: open.id, offered: open.source.offered, problem: p.problem } : { block: p.id || '', line: p.line, state: 'malformed', problem: p.problem });
  }
  return out;
}
