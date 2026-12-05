#!/usr/bin/env node
// @ts-check
// Propose a change to a project's plan, log a step's status, or read the plan, from a terminal inside the
// project. It talks to the running hub with the hub's token; it has no page key, so it cannot approve anything.
//
// usage (run from anywhere inside the project's folder):
//   node <clone>/hub/propose.mjs ask --question <text> --recommendation <text> [--changes <json> | --changes-file <file>] [--by <name>]
//   node <clone>/hub/propose.mjs status <step id> "<status>" [--note <text>]
//   node <clone>/hub/propose.mjs show
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stateDir, projectDir, listProjects, readJson } from './lib/state.mjs';
import { STATUS_WORDS, STATUSES } from './lib/plan.mjs';
/** @typedef {import('./types.js').Payload} Payload */
/** @typedef {import('./types.js').ServerFile} ServerFile */
/** @typedef {import('./types.js').Settings} Settings */
/** @typedef {import('./types.js').WriteRefusal} WriteRefusal */
/** @typedef {import('./types.js').Change} Change */
/** @typedef {import('./types.js').Status} Status */

const clone = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
const USAGE = `Usage:
  node ${clone}/hub/propose.mjs ask --question <text> --recommendation <text> [--changes <json> | --changes-file <file>] [--by <name>]
  node ${clone}/hub/propose.mjs status <step id> "<status>" [--note <text>]
  node ${clone}/hub/propose.mjs show`;

/**
 * @param {string} words
 * @returns {never}
 */
function fail(words) { console.error(words); process.exit(1); }

// ---------- the words typed ----------
const args = process.argv.slice(2);
const command = args.shift();
/** @type {Record<string, string>} */
const flags = {};
/** @type {string[]} */
const rest = [];
// the flags each command takes: any other is refused, so a mistyped one never drops what it carried
/** @type {Record<string, string[]>} */
const FLAGS = { ask: ['question', 'recommendation', 'changes', 'changes-file', 'by'], status: ['note'], show: [] };
for (let i = 0; i < args.length; i++) {
  if (args[i].startsWith('--')) {
    const k = args[i].slice(2);
    if (command && Object.hasOwn(FLAGS, command) && !FLAGS[command].includes(k)) fail(`--${k} is not a flag of ${command}.\n${USAGE}`);
    if (i + 1 >= args.length) fail(`--${k} needs a value.\n${USAGE}`);
    flags[k] = args[++i];
  } else rest.push(args[i]);
}

// ---------- which project ----------
/** @param {string} p */
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
/** @returns {string | null} */
function findProject() {
  const here = real(process.cwd());
  /** @type {{ name: string, len: number } | null} */
  let best = null;
  for (const name of listProjects(env)) {
    /** @type {unknown} */
    let root;
    try { root = /** @type {Settings} */ (readJson(path.join(projectDir(name, env), 'hub.json'))).root; } catch { continue; }
    if (typeof root !== 'string' || !root) continue;
    const r = real(root);
    const rel = path.relative(r, here);
    // inside: not the parent (..) or a path through it; a folder named ..draft is inside
    if (rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel))) {
      if (!best || r.length > best.len) best = { name, len: r.length };
    }
  }
  return best && best.name;
}

// ---------- the hub ----------
/** @returns {ServerFile} */
function hubFile() {
  /** @type {Partial<ServerFile> | null} */
  let s;
  try { s = readJson(path.join(stateDir(env), 'server.json')); } catch { s = null; }
  if (!s || typeof s.url !== 'string' || typeof s.token !== 'string') {
    fail('The hub is not running: it has not recorded its address. Ask the person to start it (docs/hub.md says how).');
  }
  return /** @type {ServerFile} */ (s);
}

/**
 * @param {ServerFile} s
 * @param {'GET' | 'POST'} method
 * @param {string} apiPath
 * @param {object} [body]
 * @returns {Promise<{ ok: boolean, status: number, data: unknown }>}
 */
async function call(s, method, apiPath, body) {
  /** @type {Response} */
  let r;
  try {
    r = await fetch(s.url + apiPath, {
      method,
      headers: { 'x-hub-token': s.token, origin: s.url, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    // never a second hub: the one recorded may be restarting, and one hub runs per state folder
    return fail(`The hub is not answering at ${s.url}. Ask the person to check it (docs/hub.md says how to start it).`);
  }
  /** @type {unknown} */
  let data = null;
  try { data = await r.json(); } catch { /* no body */ }
  return { ok: r.ok, status: r.status, data };
}

/**
 * @param {unknown} data
 * @param {number} status
 */
const words = (data, status) => {
  if (!data) return `The hub answered ${status} with nothing readable.`;
  const refused = /** @type {WriteRefusal} */ (data);
  /** @type {string[]} */
  const list = refused.problems || (refused.error ? [refused.error] : []);
  return list.length ? list.join('\n') : `The hub answered ${status}.`;
};

// ---------- commands ----------
/** @param {Payload} p */
function show(p) {
  /** @type {string[]} */
  const out = [];
  out.push(`Project: ${p.project.name} (${p.project.root})`);
  out.push('');
  out.push('Goals');
  if (!p.plan.goals.length) out.push('  none yet');
  for (const g of p.plan.goals) {
    const pr = p.progress[g.id] || { done: 0, total: 0 };
    out.push(`  ${g.id}: ${g.title || g.id} (${pr.done} of ${pr.total} steps done)`);
    for (const s of p.plan.steps.filter((x) => x.goal === g.id)) {
      const last = Object.keys(s.history || {}).sort().pop();
      const entry = last ? String((s.history || {})[last]) : 'not started';
      const status = STATUSES.find((x) => entry === x || entry.startsWith(x + ' (')) || 'not started';
      const note = /\((.*)\)\s*$/.exec(entry);
      out.push(`    ${s.id}: ${s.title || s.id}: ${STATUS_WORDS[status]}${note && status !== entry ? ` (${note[1]})` : ''}`);
    }
  }
  out.push('');
  out.push('Waiting for approval');
  if (!p.approvals.length) out.push('  none');
  for (const a of p.approvals) {
    // a pull request ready to merge into main is named by its title
    if (a.kind === 'merge') { out.push(`  ${a.id}: ${a.title}`); continue; }
    out.push(`  ${a.id}: ${a.question}`);
    if (a.recommendation) out.push(`    Recommendation: ${a.recommendation}`);
    for (const c of a.conflicts || []) out.push(`    Conflict: ${c.message || JSON.stringify(c)}`);
    for (const x of a.problems || []) out.push(`    Problem: ${x}`);
  }
  out.push('');
  out.push('Blocked');
  if (!(p.blockers || []).length) out.push('  none');
  for (const b of p.blockers || []) out.push(`  ${[b.step, b.reason].filter(Boolean).join(': ') || JSON.stringify(b)}`);
  console.log(out.join('\n'));
}

if (command !== 'ask' && command !== 'status' && command !== 'show') fail(USAGE);
// a word outside the flags (a changes file named without --changes-file, say) would be dropped without a word
if (command !== 'status' && rest.length) fail(`${command} takes no words outside its flags: ${rest.join(' ')}\n${USAGE}`);

const name = findProject();
if (!name) fail(`No project found: ${process.cwd()} is not inside any project the hub knows. Run this from inside a project's folder.`);
const hub = hubFile();
const base = `/hub/api/projects/${encodeURIComponent(name)}`;

if (command === 'ask') {
  if (!flags.question || !flags.recommendation) fail(`ask needs --question and --recommendation.\n${USAGE}`);
  if (flags.changes !== undefined && flags['changes-file'] !== undefined) fail('Give --changes or --changes-file, not both.');
  /** @type {unknown} */
  let changes = [];
  const file = flags['changes-file'];
  const raw = file !== undefined ? (() => { try { return fs.readFileSync(file, 'utf8'); } catch { return fail(`Cannot read ${file}.`); } })() : flags.changes;
  if (raw !== undefined) {
    try { changes = JSON.parse(raw); } catch { fail('The changes are not valid JSON.'); }
    if (!Array.isArray(changes)) fail('The changes must be a JSON list.');
  }
  /** @type {import('./types.js').QuestionBody} */
  const body = { question: flags.question, recommendation: flags.recommendation, changes: /** @type {Change[]} */ (changes) };
  if (flags.by) body.by = flags.by;
  const r = await call(hub, 'POST', `${base}/questions`, body);
  if (!r.ok) fail(words(r.data, r.status));
  console.log(`Proposed as ${/** @type {{ id: string }} */ (r.data).id}. It now waits for approval on the hub page.`);
} else if (command === 'status') {
  if (rest.length !== 2) fail(`status needs a step id and a status.\n${USAGE}`);
  // the status is as typed: the hub checks it is one of the five
  /** @type {import('./types.js').StatusBody} */
  const body = { step: rest[0], status: /** @type {Status} */ (rest[1]) };
  if (flags.note) body.note = flags.note;
  const r = await call(hub, 'POST', `${base}/status`, body);
  if (!r.ok) fail(words(r.data, r.status));
  console.log(`Logged ${rest[0]}: ${rest[1]}.`);
} else {
  const r = await call(hub, 'GET', base);
  if (!r.ok) fail(words(r.data, r.status));
  show(/** @type {Payload} */ (r.data));
}
