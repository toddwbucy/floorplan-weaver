#!/usr/bin/env node
// @ts-check
// Propose a change to a project's plan, log a step's status, or read the plan, from a terminal inside the
// project. It talks to the running hub with the hub's token; it has no page key, so it cannot approve anything.
//
// usage (run from anywhere inside the project's folder):
//   node <clone>/hub/propose.mjs ask --question <text> --recommendation <text> [--changes <json> | --changes-file <file>] [--by <name>]
//   node <clone>/hub/propose.mjs choose --question <text> [--options <json> | --options-file <file>] [--by <name>]   (a choice between 2 to 4 options)
//   node <clone>/hub/propose.mjs choose --document <file> [--by <name>]   (a document's decision blocks, each a choice)
//   node <clone>/hub/propose.mjs status <step id> "<status>" [--note <text>]   (waiting on you needs --note)
//   node <clone>/hub/propose.mjs rename <goal or step id> "<new title>"   (corrects a title with no approval; the owner can undo it)
//   node <clone>/hub/propose.mjs hold <step id> --on <question or choice id> --reason <why>   (holds a step on a card it waits on; --off ends it)
//   node <clone>/hub/propose.mjs wait <question or choice id>
//   node <clone>/hub/propose.mjs withdraw <question or choice id>   (take back your own open question or choice, to ask a better one)
//   node <clone>/hub/propose.mjs share <file> --pr <number> [--step <id>] [--repo <owner/name>]   (a reading copy, until the PR settles)
//   node <clone>/hub/propose.mjs unshare <file> --pr <number> [--repo <owner/name>]   (or --source <path in its repository>)
//   node <clone>/hub/propose.mjs show
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findProject, readHubFile, callHub, planSummary, offMapLines, rulingLines, declinedLine, momentWords } from './lib/client.mjs';
import { CHANGE_FORMAT } from './lib/plan.mjs';
/** @typedef {import('./types.js').Payload} Payload */
/** @typedef {import('./types.js').ServerFile} ServerFile */
/** @typedef {import('./types.js').WriteRefusal} WriteRefusal */
/** @typedef {import('./types.js').Change} Change */
/** @typedef {import('./types.js').Status} Status */
/** @typedef {import('./types.js').Ruling} Ruling */
/** @typedef {import('./types.js').DeclinedQuestion} DeclinedQuestion */
/** @typedef {import('./types.js').ChoiceOption} ChoiceOption */
/** @typedef {import('./types.js').OfferLine} OfferLine */

const clone = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
const USAGE = `Usage:
  node ${clone}/hub/propose.mjs ask --question <text> --recommendation <text> [--changes <json> | --changes-file <file>] [--no-touches <why>] [--by <name>]
  node ${clone}/hub/propose.mjs choose --question <text> [--options <json> | --options-file <file>] [--no-touches <why>] [--by <name>]   (2 to 4 options, each { "name", "tradeoff", "changes" })
  node ${clone}/hub/propose.mjs choose --document <file> [--by <name>]   (each \`\`\`decision block in a report or docs/<path>, offered as a choice)
  node ${clone}/hub/propose.mjs status <step id> "<status>" [--headline <one line>] [--note <text>]   (waiting on you needs --note: what the owner is to do)
  node ${clone}/hub/propose.mjs rename <goal or step id> "<new title>"   (corrects a title, one line of at most 200 characters; no approval needed, and the owner can undo it)
  node ${clone}/hub/propose.mjs hold <step id> --on <question or choice id> --reason <one line>   (holds a step on an open approval or choice it waits on; no approval needed; it ends when the owner rules on that card)
  node ${clone}/hub/propose.mjs hold <step id> --off   (ends a step's hold by hand)
  node ${clone}/hub/propose.mjs link <step id> <address> [--label <text>]   (a pull request, report page or release on the step; no approval needed)
  node ${clone}/hub/propose.mjs unlink <step id> <address>
  node ${clone}/hub/propose.mjs share <file> --pr <number> [--step <id>] [--repo <owner/name>]   (a reading copy of a spec, PRD or report on a branch, under Proposed until the pull request is merged or closed)
  node ${clone}/hub/propose.mjs unshare <file> --pr <number> [--repo <owner/name>]   (or --source <path in its repository>, as Proposed shows it, when the checkout is gone)
  node ${clone}/hub/propose.mjs wait <question or choice id>
  node ${clone}/hub/propose.mjs withdraw <question or choice id>   (take back your own open question or choice, to ask a better one)
  node ${clone}/hub/propose.mjs show [--off-map]   (--off-map: every step and goal that names something not on the map)`;

/**
 * @param {string} words
 * @returns {never}
 */
function fail(words) { console.error(words); process.exit(1); }

// ---------- the words typed ----------
const args = process.argv.slice(2);
const command = args.shift();
// --help needs no project and no hub: ask and choose print the change format, the rest the usage
if (args[0] === '--help' || args[0] === '-h' || command === '--help' || command === '-h') {
  console.log(command === 'ask' || command === 'choose' ? `${USAGE}\n\n${CHANGE_FORMAT}` : USAGE);
  process.exit(0);
}
// each path in single quotes, as a shell reads it, like the briefing's
const selfQuoted = `'${path.join(clone, 'hub', 'propose.mjs').replace(/'/g, `'\\''`)}'`;
const FORMAT_HINT = `node ${selfQuoted} ask --help shows the change format, with an example of each kind.`;
/** @type {Record<string, string>} */
const flags = {};
/** @type {string[]} */
const rest = [];
// the flags each command takes: any other is refused, so a mistyped one never drops what it carried
/** @type {Record<string, string[]>} */
const FLAGS = { ask: ['question', 'recommendation', 'changes', 'changes-file', 'no-touches', 'by'], choose: ['question', 'options', 'options-file', 'no-touches', 'by', 'document'], status: ['note', 'headline'], rename: [], hold: ['on', 'reason', 'off'], link: ['label'], unlink: [], share: ['pr', 'step', 'repo'], unshare: ['pr', 'repo', 'source'], wait: [], withdraw: [], show: ['off-map'] };
for (let i = 0; i < args.length; i++) {
  if (args[i].startsWith('--')) {
    const k = args[i].slice(2);
    if (command && Object.hasOwn(FLAGS, command) && !FLAGS[command].includes(k)) fail(`--${k} is not a flag of ${command}.\n${USAGE}`);
    // --off (hold) is a switch: it takes no value
    if (command === 'hold' && k === 'off') { flags[k] = 'yes'; continue; }
    // and so is --off-map (show)
    if (command === 'show' && k === 'off-map') { flags[k] = 'yes'; continue; }
    if (i + 1 >= args.length) fail(`--${k} needs a value.\n${USAGE}`);
    flags[k] = args[++i];
  } else rest.push(args[i]);
}

const SHARE_CAP = 5 * 1024 * 1024; // as the hub serves and shares at most (hub/lib/documents.mjs SERVE_CAP)

/**
 * The top of the git repository or worktree holding dir: the nearest folder above with a .git folder or file.
 * @param {string} dir
 * @returns {string | null}
 */
function gitTop(dir) {
  for (let d = dir; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    if (path.dirname(d) === d) return null;
  }
}

// ---------- the hub ----------
/** @returns {ServerFile} */
function hubFile() {
  const s = readHubFile(env);
  if (!s) fail('The hub is not running: it has not recorded its address. Ask the person to start it (docs/hub.md says how).');
  return s;
}

/**
 * @param {ServerFile} s
 * @param {'GET' | 'POST'} method
 * @param {string} apiPath
 * @param {object} [body]
 * @returns {Promise<import('./types.js').HubAnswer>}
 */
async function call(s, method, apiPath, body) {
  const r = await callHub(s, method, apiPath, body);
  // never a second hub: the one recorded may be restarting, and one hub runs per state folder
  if (!r) fail(`The hub is not answering at ${s.url}. Ask the person to check it (docs/hub.md says how to start it).`);
  return r;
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
function show(p) { console.log((flags['off-map'] ? offMapLines(p) : planSummary(p, { links: true, notes: true, offMap: true })).join('\n')); }

/**
 * Waits for the owner's ruling on one question, asking the hub every few seconds; a hub that is down or restarting
 * is asked again, quietly. Prints the ruling and ends: Claude Code wakes a session when its background command ends.
 * @param {string} id
 */
async function wait(id) {
  const every = Math.max(50, Number(env.FLOORPLAN_HUB_WAIT_EVERY) || 2000);
  const limit = Math.max(100, Number(env.FLOORPLAN_HUB_WAIT_LIMIT) || 24 * 60 * 60 * 1000);
  const end = Date.now() + limit;
  let seenOpen = false;
  for (;;) {
    const s = readHubFile(env);
    const r = s ? await callHub(s, 'GET', `${base}/ruling?question=${encodeURIComponent(id)}`, undefined, { timeout: 10000 }) : null;
    const data = /** @type {{ state?: string, ruling?: Ruling, declined?: DeclinedQuestion, withdrawn?: DeclinedQuestion } | null} */ (r && r.ok ? r.data : null);
    if (data && (data.state === 'approved' || data.state === 'picked' || data.state === 'none') && data.ruling) { console.log(rulingLines(data.ruling).join('\n')); await heard(s, id); return; }
    if (data && data.state === 'declined' && data.declined) { console.log(declinedLine(data.declined)); await heard(s, id); return; }
    if (data && data.state === 'withdrawn' && data.withdrawn) { console.log(`Withdrawn ${id} at ${momentWords(data.withdrawn.at)}: ${data.withdrawn.question}. Nothing in the plan changed.`); return; }
    if (data && data.state === 'gone') {
      if (!seenOpen) fail(`There is no open question or choice ${id}: it was never asked in this project, or it was declined or withdrawn more than a day ago.`);
      // no note says which: the owner declined it, or a session withdrew it, more than a moment ago
      console.log(`${id} is no longer open: it was declined or withdrawn. Nothing in the plan changed.`);
      await heard(s, id);
      return;
    }
    if (data && data.state === 'open') seenOpen = true;
    if (Date.now() >= end) {
      const hours = limit >= 3600000 ? `${Math.round(limit / 3600000)} hours` : `${Math.round(limit / 1000)} seconds`;
      console.log(`${id} is still open after ${hours}. Run wait again to keep waiting.`);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, every));
  }
}
/**
 * Printed: the hub notes the session heard this ruling, so the hook does not tell it again. Best effort: if the hub
 * cannot be reached, the ruling is told once more with the next message, as before.
 * @param {ServerFile | null} s
 * @param {string} id
 */
async function heard(s, id) {
  if (s) await callHub(s, 'POST', `${base}/pair/waited`, { question: id }, { timeout: 5000 });
}

if (command !== 'ask' && command !== 'choose' && command !== 'status' && command !== 'rename' && command !== 'hold' && command !== 'link' && command !== 'unlink' && command !== 'share' && command !== 'unshare' && command !== 'wait' && command !== 'withdraw' && command !== 'show') fail(USAGE);
// a word outside the flags (a changes file named without --changes-file, say) would be dropped without a word
if (command !== 'status' && command !== 'rename' && command !== 'hold' && command !== 'link' && command !== 'unlink' && command !== 'share' && command !== 'unshare' && command !== 'wait' && command !== 'withdraw' && rest.length) fail(`${command} takes no words outside its flags: ${rest.join(' ')}\n${USAGE}`);
if (command === 'wait' && rest.length !== 1) fail(`wait needs one question or choice id.\n${USAGE}`);
if (command === 'withdraw' && rest.length !== 1) fail(`withdraw needs one question or choice id.\n${USAGE}`);
if (command === 'unshare' && flags.source !== undefined && rest.length) fail(`unshare takes a file or --source, not both.\n${USAGE}`);
if ((command === 'share' || (command === 'unshare' && flags.source === undefined)) && rest.length !== 1) fail(`${command} needs one file: the document on the branch${command === 'unshare' ? ' (or --source <its path in the repository>)' : ''}.\n${USAGE}`);
if ((command === 'share' || command === 'unshare') && !/^[1-9][0-9]{0,9}$/.test(flags.pr || '')) fail(`${command} needs --pr <number>: the pull request whose merge or close removes the copy.\n${USAGE}`);

const name = findProject(process.cwd(), env, { worktrees: true });
if (!name) fail(`No project found: ${process.cwd()} is not inside any project the hub knows. Run this from inside a project's folder.`);
// wait asks for the hub's address on every round, so it can start while the hub is down or restarting
const hub = command === 'wait' ? /** @type {ServerFile} */ (/** @type {unknown} */ (null)) : hubFile();
const base = `/hub/api/projects/${encodeURIComponent(name)}`;

/**
 * The steps a list of changes adds without naming what they touch: each new step names the files, folders or
 * endpoints it changes, so the map can show where its work is (t46).
 * @param {unknown} changes
 * @returns {string[]}
 */
const bareSteps = (changes) => {
  const list = Array.isArray(changes) ? changes : [];
  // each step the list adds, with the touches it ends with: a later update or remove in the same list counts
  /** @type {Map<string, unknown>} */
  const added = new Map();
  // a step the plan would refuse a change to: the hub's words for that come first, so it is not judged here
  const hubs = new Set();
  /** @param {Record<string, unknown>} c */
  const plain = (c) => Object.keys(c).every((k) => ['op', 'kind', 'id', 'value'].includes(k));
  for (const c of list) {
    if (!c || typeof c !== 'object' || c.kind !== 'step' || typeof c.id !== 'string') continue;
    const value = c.value && typeof c.value === 'object' && !Array.isArray(c.value) ? c.value : null;
    if (c.op === 'add') {
      if (added.has(c.id)) hubs.add(c.id); // added twice: "already exists"
      else if (value && c.id && typeof value.goal === 'string' && value.goal && plain(c)) added.set(c.id, value.touches);
      else hubs.add(c.id);
    } else if (c.op === 'update' && added.has(c.id)) {
      // no value at all is an empty patch, as the plan reads it
      const empty = c.value === undefined || c.value === null;
      const sound = plain(c) && (empty || (value && value.headline === undefined && value.history === undefined
        && (value.goal === undefined || (typeof value.goal === 'string' && value.goal))));
      if (!sound) hubs.add(c.id);
      else if (value && Object.hasOwn(value, 'touches')) added.set(c.id, value.touches);
    } else if (c.op === 'remove') added.delete(c.id);
  }
  // touches that are not a list of words are the hub's to refuse too
  for (const [id, t] of added) if (t !== undefined && !(Array.isArray(t) && t.every((x) => typeof x === 'string'))) hubs.add(id);
  // a list the plan cannot read in this way gets the hub's words first, for every step in it; the touches are checked
  // on the next try. Blank entries are no touches.
  if (hubs.size) return [];
  return [...added].filter(([, t]) => t === undefined || !(/** @type {string[]} */ (t)).some((x) => x.trim())).map(([id]) => id);
};
const TOUCHES_HINT = 'Each new step names what it touches, so the map can show where its work is: give it "touches", a list of the files or folders it changes (from the project root) or endpoints such as "GET /api/orders", for example "touches":["hub/server.mjs"]. A step that really touches no file (a decision, a hand check) can go with --no-touches "<why>".';
const noTouches = flags['no-touches'];
if (noTouches !== undefined && (!noTouches.trim() || /[\r\n]/.test(noTouches) || noTouches.length > 200)) fail('--no-touches is the reason, one line of at most 200 characters.');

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
  const bare = bareSteps(changes);
  if (bare.length && noTouches === undefined) fail(`Step${bare.length > 1 ? 's' : ''} ${bare.join(', ')} name${bare.length > 1 ? '' : 's'} no touches. ${TOUCHES_HINT}`);
  /** @type {import('./types.js').QuestionBody} */
  const body = { question: flags.question, recommendation: flags.recommendation, changes: /** @type {Change[]} */ (changes) };
  if (noTouches !== undefined) body.noTouches = noTouches;
  if (flags.by) body.by = flags.by;
  const r = await call(hub, 'POST', `${base}/questions`, body);
  if (!r.ok) fail(`${words(r.data, r.status)}${r.status === 400 || r.status === 409 ? `\n${FORMAT_HINT}` : ''}`);
  const id = /** @type {{ id: string }} */ (r.data).id;
  // each path in single quotes, as a shell reads it, like the briefing's
  const self = `'${path.join(clone, 'hub', 'propose.mjs').replace(/'/g, `'\\''`)}'`;
  console.log(`Proposed as ${id}. It now waits for approval on the hub page. To hear the ruling as soon as the owner makes it, run this in the background: node ${self} wait ${id}`);
} else if (command === 'choose' && flags.document !== undefined) {
  if (flags.question !== undefined || flags.options !== undefined || flags['options-file'] !== undefined || noTouches !== undefined) fail('Give --document alone, or --question with --options: not both. A document\'s decisions add no steps, so --no-touches is not needed.');
  /** @type {{ document: string, by?: string }} */
  const body = { document: flags.document };
  if (flags.by) body.by = flags.by;
  const r = await call(hub, 'POST', `${base}/choices`, body);
  if (!r.ok) fail(words(r.data, r.status));
  const self = `'${path.join(clone, 'hub', 'propose.mjs').replace(/'/g, `'\\''`)}'`;
  const lines = /** @type {OfferLine[]} */ ((/** @type {{ lines?: unknown }} */ (r.data)).lines || []);
  /** @type {string[]} */
  const fresh = [];
  for (const l of lines) {
    const b = l.block || '(a block with no id)';
    if (l.outcome === 'offered') { console.log(`Offered ${b} as ${l.id}`); fresh.push(String(l.id)); }
    else if (l.outcome === 'again') { console.log(`Offered ${b} again as ${l.id}: it changed`); fresh.push(String(l.id)); }
    else if (l.outcome === 'open') console.log(`${b} is open as ${l.id}`);
    else if (l.outcome === 'settled') console.log(`${b} was settled in ${l.ruling}`);
    else if (l.outcome === 'settled-changed') console.log(`${b} was settled in ${l.ruling}, and has changed since: to ask again, give it a new id`);
    else if (l.outcome === 'malformed') console.log(`${b} is not offered: ${l.problem}`);
    else if (l.outcome === 'withdrawn') console.log(`Withdrew ${l.id}: ${l.problem || `${b} is no longer in the document`}`);
    if (l.problem && (l.outcome === 'offered' || l.outcome === 'again')) console.log(`  Note: ${l.problem}`);
  }
  if (!lines.length) console.log('The document has no decision blocks.');
  for (const id of fresh) console.log(`To hear the pick as soon as the owner makes it, run this in the background: node ${self} wait ${id}`);
} else if (command === 'choose') {
  if (!flags.question) fail(`choose needs --question.\n${USAGE}`);
  if ((flags.options === undefined) === (flags['options-file'] === undefined)) fail('Give --options or --options-file (one of them).');
  const file = flags['options-file'];
  const raw = file !== undefined ? (() => { try { return fs.readFileSync(file, 'utf8'); } catch { return fail(`Cannot read ${file}.`); } })() : flags.options;
  /** @type {unknown} */
  let options = null;
  try { options = JSON.parse(raw); } catch { fail('The options are not valid JSON.'); }
  if (!Array.isArray(options)) fail('The options must be a JSON list of { "name", "tradeoff", "changes" }.');
  // only a choice the hub would take otherwise: two to four options, each named
  const sound = options.length >= 2 && options.length <= 4 && options.every((o) => o && typeof o === 'object'
    && typeof o.name === 'string' && o.name.trim() && typeof o.tradeoff === 'string' && o.tradeoff.trim() && (o.changes === undefined || o.changes === null || Array.isArray(o.changes)));
  const bare = sound ? options.map((o) => ({ name: o.name, ids: bareSteps(o.changes) })).filter((o) => o.ids.length) : [];
  if (bare.length && noTouches === undefined) fail(`${bare.map((o) => `"${String(o.name)}" adds ${o.ids.join(', ')}`).join('; ')}, naming no touches. ${TOUCHES_HINT}`);
  /** @type {import('./types.js').ChoiceBody} */
  const body = { question: flags.question, options: /** @type {ChoiceOption[]} */ (options) };
  if (noTouches !== undefined) body.noTouches = noTouches;
  if (flags.by) body.by = flags.by;
  const r = await call(hub, 'POST', `${base}/choices`, body);
  if (!r.ok) fail(`${words(r.data, r.status)}${r.status === 400 || r.status === 409 ? `\n${FORMAT_HINT}` : ''}`);
  const id = /** @type {{ id: string }} */ (r.data).id;
  const self = `'${path.join(clone, 'hub', 'propose.mjs').replace(/'/g, `'\\''`)}'`;
  console.log(`Proposed as ${id}. It now waits for the owner's pick on the hub page. To hear the pick as soon as the owner makes it, run this in the background: node ${self} wait ${id}`);
} else if (command === 'status') {
  if (rest.length !== 2) fail(`status needs a step id and a status.\n${USAGE}`);
  // the status is as typed: the hub checks it is one of the five
  /** @type {import('./types.js').StatusBody} */
  const body = { step: rest[0], status: /** @type {Status} */ (rest[1]) };
  if (flags.note) body.note = flags.note;
  if (flags.headline !== undefined) body.headline = flags.headline;
  const r = await call(hub, 'POST', `${base}/status`, body);
  if (!r.ok) fail(words(r.data, r.status));
  console.log(`Logged ${rest[0]}: ${rest[1]}.`);
} else if (command === 'rename') {
  if (rest.length !== 2) fail(`rename needs a goal or step id and the new title in quotes.\n${USAGE}`);
  /** @type {import('./types.js').RenameBody} */
  const body = { id: rest[0], title: rest[1] };
  const r = await call(hub, 'POST', `${base}/rename`, body);
  if (!r.ok) fail(words(r.data, r.status));
  console.log(`Renamed ${rest[0]} to "${/** @type {{ to: string }} */ (r.data).to}". The owner can undo it on the hub's page.`);
} else if (command === 'hold') {
  if (rest.length !== 1) fail(`hold needs one step id.\n${USAGE}`);
  const off = flags.off !== undefined;
  if (off === (flags.on !== undefined)) fail(`hold needs --on <question or choice id> with --reason, or --off.\n${USAGE}`);
  if (!off && flags.reason === undefined) fail(`hold --on needs --reason <why>, one line.\n${USAGE}`);
  /** @type {import('./types.js').HoldBody} */
  const body = off ? { step: rest[0], off: true } : { step: rest[0], on: flags.on, reason: flags.reason };
  const r = await call(hub, 'POST', `${base}/hold`, body);
  if (!r.ok) fail(words(r.data, r.status));
  console.log(off ? `Step ${rest[0]} is no longer held.` : `Held step ${rest[0]} on ${flags.on}. The hold ends when the owner rules on it; hold ${rest[0]} --off ends it before.`);
} else if (command === 'link' || command === 'unlink') {
  if (rest.length !== 2) fail(`${command} needs a step id and an address.\n${USAGE}`);
  /** @type {import('./types.js').LinkBody} */
  const body = { step: rest[0], url: rest[1] };
  if (command === 'unlink') body.remove = true;
  else if (flags.label !== undefined) body.label = flags.label;
  const r = await call(hub, 'POST', `${base}/links`, body);
  if (!r.ok) fail(words(r.data, r.status));
  const said = /** @type {{ label?: string }} */ (r.data).label || rest[1];
  console.log(`${command === 'link' ? 'Linked' : 'Unlinked'} ${rest[0]}: ${said}`);
} else if (command === 'share' || command === 'unshare') {
  const file = flags.source === undefined ? path.resolve(rest[0]) : '';
  const top = flags.source === undefined ? gitTop(path.dirname(file)) : '';
  if (top === null) fail(`${rest[0]} is not in a git repository: a shared copy is a file on a pull request's branch.`);
  // the copy is known by the file's path in its repository, the same from any worktree of it; --source names it so
  // when its checkout is gone (the hub checks the path)
  const source = flags.source !== undefined ? flags.source : path.relative(/** @type {string} */ (top), file).split(path.sep).join('/');
  const ext = path.posix.extname(source);
  if (ext !== '.md' && ext !== '.html') fail('A shared copy is a .md or .html file.');
  /** @type {import('./types.js').ShareBody} */
  const body = { source, number: Number(flags.pr) };
  if (flags.repo !== undefined) body.repo = flags.repo;
  if (command === 'unshare') body.remove = true;
  else {
    let size = 0;
    try { size = fs.statSync(file).size; } catch { fail(`Cannot read ${rest[0]}.`); }
    if (size > SHARE_CAP) fail(`${rest[0]} is larger than 5 MiB, the most the hub shares.`);
    try { body.text = fs.readFileSync(file, 'utf8'); } catch { fail(`Cannot read ${rest[0]}.`); }
    if (flags.step !== undefined) body.step = flags.step;
  }
  const r = await call(hub, 'POST', `${base}/shared`, body);
  if (!r.ok) fail(words(r.data, r.status));
  if (command === 'unshare') console.log(`Took away the shared copy of ${source} for pull request ${body.number}.`);
  else console.log(`Shared ${source} for pull request ${body.number}. It shows in the Document column under Proposed until the pull request is merged or closed; share it again after each change.`);
} else if (command === 'wait') {
  await wait(rest[0]);
} else if (command === 'withdraw') {
  const r = await call(hub, 'POST', `${base}/withdraw`, { id: rest[0] });
  if (!r.ok) fail(words(r.data, r.status));
  const q = r.data && typeof r.data === 'object' && 'question' in r.data ? String(r.data.question) : '';
  console.log(`Withdrew ${rest[0]}: ${q}. Nothing in the plan changed; ask again with what you want instead.`);
} else {
  const r = await call(hub, 'GET', base);
  if (!r.ok) fail(words(r.data, r.status));
  show(/** @type {Payload} */ (r.data));
}
