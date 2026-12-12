// @ts-check
// The plan file's shape and the pure functions on it. Nothing here touches the disk.
/** @typedef {import('../types.js').Plan} Plan */
/** @typedef {import('../types.js').Goal} Goal */
/** @typedef {import('../types.js').Step} Step */
/** @typedef {import('../types.js').PrLink} PrLink */
/** @typedef {import('../types.js').StepLink} StepLink */
/** @typedef {import('../types.js').Change} Change */
/** @typedef {import('../types.js').GoalValue} GoalValue */
/** @typedef {import('../types.js').StepValue} StepValue */
/** @typedef {import('../types.js').Status} Status */
/** @typedef {import('../types.js').StatusWord} StatusWord */
/** @typedef {import('../types.js').Diff} Diff */
/** @typedef {import('../types.js').Progress} Progress */

/** The version of plan.json and hub.json; a file without one is version 1. @type {1} */
export const SCHEMA_VERSION = 1;

/** @type {Status[]} */
export const STATUSES = ['not started', 'in work', 'in review', 'waiting on you', 'done'];
/** @type {Record<Status, StatusWord>} */
export const STATUS_WORDS = {
  'not started': 'To do',
  'in work': 'In progress',
  'in review': 'In review',
  'waiting on you': 'Waiting on you',
  done: 'Done',
};

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
/** @type {{ goal: 'goals', step: 'steps' }} */
const KINDS = { goal: 'goals', step: 'steps' };

/**
 * A plan with nothing in it (the version is added when it is written).
 * @returns {Plan}
 */
export function emptyPlan() {
  return { goals: [], steps: [], rulings: [] };
}

/**
 * @param {unknown} v
 * @returns {v is Record<string, unknown>}
 */
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** @param {unknown} kind */
const noun = (kind) => (kind === 'goal' ? 'Goal' : 'Step');

/**
 * A history value is a status, optionally followed by a note in brackets: "in work (waiting on CI)".
 * @param {unknown} text
 * @returns {{ status: Status, note: string } | null}
 */
function parseEntry(text) {
  const s = String(text);
  for (const status of STATUSES) {
    if (s === status) return { status, note: '' };
    if (s.startsWith(status + ' (') && s.endsWith(')')) return { status, note: s.slice(status.length + 2, -1) };
  }
  return null;
}

/** A step carries at most this many links. */
export const MAX_LINKS = 20;
const LINK_SHAPE = `"links" must be a list of up to ${MAX_LINKS} links, each {"label": "…", "url": "https://…"}`;
/**
 * webAddress(url): whether url is an http or https address the page may open (at most 2000 characters).
 * @param {unknown} url
 * @returns {boolean}
 */
export function webAddress(url) {
  // as the page reads it too: the address itself starts http:// or https://, with nothing before it
  if (typeof url !== 'string' || url.length > 2000 || !/^https?:\/\/[^\s]+$/i.test(url)) return false;
  try { const u = new URL(url); return u.protocol === 'http:' || u.protocol === 'https:'; } catch { return false; }
}
/** The longest a title may be once renamed (step t57). */
export const MAX_TITLE = 200;
/**
 * The mark a rename leaves on a goal or step: { from, to, at, by }.
 * @param {unknown} v
 * @returns {boolean}
 */
const goodRenamed = (v) => isObj(v) && typeof v.from === 'string' && typeof v.to === 'string' && v.by === 'Claude Code'
  && typeof v.at === 'string' && !Number.isNaN(Date.parse(v.at));
/** The longest a hold's reason may be (step t58), as a title. */
export const MAX_REASON = 200;
/**
 * The mark a hold leaves on a step (step t58): { on, reason, at, by }, on the approval or choice it waits on.
 * @param {unknown} v
 * @returns {boolean}
 */
export const goodHeld = (v) => isObj(v) && typeof v.on === 'string' && !!v.on && typeof v.reason === 'string'
  && !!v.reason.trim() && v.reason.length <= MAX_REASON && !/[\r\n\u2028\u2029]/.test(v.reason) && v.by === 'Claude Code'
  && typeof v.at === 'string' && !Number.isNaN(Date.parse(v.at));
/**
 * Whether a rename's mark is still shown: no ruling was made after it. A ruling whose moment is missing or does not
 * parse counts as made after it (the safe side: the line hides and Undo is refused), with no rule in validatePlan,
 * so an older plan stays valid.
 * @param {Pick<Plan, 'rulings'>} plan
 * @param {{ at: string }} mark
 * @returns {boolean}
 */
export const renameShown = (plan, mark) => {
  const at = Date.parse(mark.at);
  return !plan.rulings.some((r) => { const t = typeof r.at === 'string' ? Date.parse(r.at) : NaN; return !(t <= at); });
};
/**
 * @param {unknown} v
 * @returns {boolean}
 */
const goodSet = (v) => isObj(v) && typeof v.at === 'string' && !Number.isNaN(Date.parse(v.at))
  && (v.by === 'hand' || (v.by === 'pr' && isObj(v.pr) && typeof v.pr.repo === 'string' && REPO_RE.test(v.pr.repo) && Number.isInteger(v.pr.number) && Number(v.pr.number) > 0));
/**
 * @param {unknown} l
 * @returns {boolean}
 */
const goodLink = (l) => isObj(l) && typeof l.label === 'string' && !!l.label.trim() && l.label.length <= 120 && webAddress(l.url);
const PULL_URL = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/(\d+)(?:[/?#].*)?$/;
/**
 * stepPrs(step) -> the pull requests a step names: its "prs", then every link to a GitHub pull request (how
 * propose.mjs link puts one on a step), once each (a repository's name in any case is the same repository). The
 * button, the strip, the blockers and the conflicts all read a step's pull requests through this.
 * @param {Partial<Step> | null | undefined} step
 * @returns {PrLink[]}
 */
export function stepPrs(step) {
  /** @type {PrLink[]} */
  const out = [];
  /** @param {string} repo @param {number} number */
  const add = (repo, number) => {
    if (!REPO_RE.test(repo) || !Number.isInteger(number) || number < 1) return;
    if (!out.some((p) => p.number === number && p.repo.toLowerCase() === repo.toLowerCase())) out.push({ repo, number });
  };
  for (const p of Array.isArray(step && step.prs) ? /** @type {PrLink[]} */ (step && step.prs) : []) if (isObj(p) && typeof p.repo === 'string') add(p.repo, p.number);
  for (const l of Array.isArray(step && step.links) ? /** @type {StepLink[]} */ (step && step.links) : []) {
    const m = isObj(l) && typeof l.url === 'string' ? PULL_URL.exec(l.url) : null;
    if (m) add(m[1], Number(m[2]));
  }
  return out;
}

/**
 * linkLabel(url) -> a short label for an address given none: "shop #384" for a GitHub pull request or issue, else the
 * host and the path's last part.
 * @param {string} url
 * @returns {string}
 */
export function linkLabel(url) {
  const u = new URL(url);
  const gh = /^\/[^/]+\/([^/]+)\/(?:pull|issues)\/(\d+)/.exec(u.pathname);
  if (u.hostname === 'github.com' && gh) return `${gh[1]} #${gh[2]}`;
  const last = u.pathname.split('/').filter(Boolean).at(-1);
  /** @type {string | undefined} */
  let shown = last;
  try { if (last) shown = decodeURIComponent(last); } catch { /* a stray % is shown as it is */ }
  return (shown ? `${u.hostname}: ${shown}` : u.hostname).slice(0, 120);
}

/**
 * validatePlan(input) -> what is wrong with a plan read from a file, in words ([] when nothing). Checked here, as
 * serde would check it: the plan read is then used as a Plan.
 * @param {unknown} input
 * @returns {string[]}
 */
export function validatePlan(input) {
  /** @type {string[]} */
  const problems = [];
  if (!isObj(input)) return ['The plan is not an object'];
  if (input.schemaVersion !== undefined && input.schemaVersion !== SCHEMA_VERSION) {
    return [`The plan is written as schemaVersion ${JSON.stringify(input.schemaVersion)}, and this hub reads schemaVersion ${SCHEMA_VERSION}`];
  }
  for (const key of ['goals', 'steps', 'rulings']) {
    if (!Array.isArray(input[key])) problems.push(`The plan has no list of ${key}`);
  }
  const plan = /** @type {Partial<Plan>} */ (input);
  const goals = Array.isArray(plan.goals) ? plan.goals : [];
  const steps = Array.isArray(plan.steps) ? plan.steps : [];
  const rulings = Array.isArray(plan.rulings) ? plan.rulings : [];

  /**
   * @param {Array<Goal | Step>} items
   * @param {'goal' | 'step'} kind
   */
  const checkIds = (items, kind) => {
    const seen = new Set();
    for (const it of items) {
      const id = it && it.id;
      if (typeof id !== 'string' || !ID_RE.test(id)) {
        problems.push(`${noun(kind)} id "${id}" is not allowed: use letters, digits, dots, dashes and underscores, starting with a letter or digit`);
        continue;
      }
      if (seen.has(id)) problems.push(`${noun(kind)} ${id} appears more than once`);
      seen.add(id);
    }
    return seen;
  };
  const goalIds = checkIds(goals, 'goal');
  const stepIds = checkIds(steps, 'step');
  // one id names one item: rulings, approvals and conflicts match by bare id, so a step may not share a goal's
  for (const id of stepIds) if (goalIds.has(id)) problems.push(`Step ${id} has the same id as a goal`);

  // the fields both kinds share: words where words go, lists of names where lists go
  /**
   * @param {Record<string, unknown>} it
   * @param {'goal' | 'step'} kind
   * @param {string[]} wordFields
   * @param {string[]} listFields
   */
  const checkFields = (it, kind, wordFields, listFields) => {
    for (const k of wordFields) if (it[k] !== undefined && typeof it[k] !== 'string') problems.push(`${noun(kind)} ${it.id}: "${k}" must be words`);
    for (const k of listFields) {
      const v = it[k];
      if (v !== undefined && (!Array.isArray(v) || v.some((t) => typeof t !== 'string'))) {
        problems.push(`${noun(kind)} ${it.id}: "${k}" must be a list of ${k === 'repos' ? 'repository names' : 'file or folder names'}`);
      }
    }
  };
  for (const g of goals) if (isObj(g) && typeof g.id === 'string') checkFields(g, 'goal', ['title', 'summary'], ['touches']);
  for (const s of steps) if (isObj(s) && typeof s.id === 'string') checkFields(s, 'step', ['title'], ['repos']);

  for (const s of steps) {
    if (!s || typeof s.id !== 'string') continue;
    if (!goalIds.has(s.goal)) problems.push(`Step ${s.id}: there is no goal ${String(s.goal)} (${goalIds.size ? `the goals are ${[...goalIds].join(', ')}` : 'the plan has no goals yet: add one, in the same list'})`);
    if (s.waitsOn !== undefined) {
      if (!Array.isArray(s.waitsOn)) problems.push(`Step ${s.id}: "waitsOn" must be a list of steps`);
      else for (const w of s.waitsOn) if (!stepIds.has(w)) problems.push(`Step ${s.id} waits on ${w}, which is not a step`);
    }
    if (s.touches !== undefined) {
      if (!Array.isArray(s.touches) || s.touches.some((t) => typeof t !== 'string')) problems.push(`Step ${s.id}: "touches" must be a list of file or folder names`);
    }
    if (s.prs !== undefined) {
      const ok = Array.isArray(s.prs) && s.prs.every((p) => isObj(p) && typeof p.repo === 'string' && REPO_RE.test(p.repo) && Number.isInteger(p.number) && p.number > 0);
      if (!ok) problems.push(`Step ${s.id}: "prs" must be a list of pull requests, each { "repo": "owner/name", "number": 12 }`);
    }
    if (s.headline !== undefined && !(typeof s.headline === 'string' && s.headline.length <= 120 && !/[\r\n]/.test(s.headline))) problems.push(`Step ${s.id}: "headline" is one line of words, at most 120 characters`);
    if (s.set !== undefined && !goodSet(s.set)) problems.push(`Step ${s.id}: "set" says when and by what its status was set: {"at": "<moment>", "by": "hand"} or {"at": "<moment>", "by": "pr", "pr": {"repo": "owner/name", "number": 12}}`);
    if (s.links !== undefined && (!Array.isArray(s.links) || s.links.length > MAX_LINKS || !s.links.every(goodLink))) problems.push(`Step ${s.id}: ${LINK_SHAPE}`);
    if (s.history !== undefined) {
      if (!isObj(s.history)) problems.push(`Step ${s.id}: the history must be a set of dates and statuses`);
      else for (const [d, v] of Object.entries(s.history)) {
        if (!DATE_RE.test(d)) problems.push(`Step ${s.id}: "${d}" is not a date written YYYY-MM-DD`);
        if (!parseEntry(v)) problems.push(`Step ${s.id}: "${v}" on ${d} is not a status (use ${STATUSES.join(', ')})`);
      }
    }
  }
  for (const g of goals) if (isObj(g) && /** @type {Record<string, unknown>} */ (g).held !== undefined) problems.push(`${g.id}: only a step can be held, not a goal`);
  for (const s of steps) if (isObj(s) && s.held !== undefined && !goodHeld(s.held)) problems.push(`${s.id}: "held" says what the step waits on and why: {"on": "<question or choice id>", "reason": "<one line>", "at": "<moment>", "by": "Claude Code"} (only the hub writes it)`);
  for (const it of [...goals, ...steps]) {
    if (isObj(it) && it.renamed !== undefined && !goodRenamed(it.renamed)) problems.push(`${it.id}: "renamed" says what the title was, is, and when and by whom it changed: {"from": "<title>", "to": "<title>", "at": "<moment>", "by": "Claude Code"} (only the hub writes it)`);
  }
  for (const it of [...goals, ...steps]) {
    if (it && it.block !== undefined && !(isObj(it.block) && typeof it.block.by === 'string' && it.block.by.trim())) {
      problems.push(`The block on ${it.id} does not say who decided it`);
    }
  }
  for (const r of rulings) {
    if (!r || typeof r.by !== 'string' || !r.by.trim()) problems.push(`Ruling ${r && r.id} does not say who decided it`);
    else if (r.byPrincipal !== undefined && !isPrincipal(r.byPrincipal)) problems.push(`Ruling ${r.id}: "byPrincipal" is not a person or the server`);
  }
  return problems;
}

/**
 * A principal as a ruling stores it: { kind: 'person', personId, name } or { kind: 'server' }.
 * @param {unknown} p
 * @returns {boolean}
 */
const isPrincipal = (p) => isObj(p) && (p.kind === 'server' || (p.kind === 'person' && typeof p.personId === 'string' && !!p.personId && typeof p.name === 'string'));

/**
 * today(timeZone, now) -> the date in the time zone, YYYY-MM-DD.
 * @param {string | undefined} timeZone
 * @param {Date} [now]
 * @returns {string}
 */
export function today(timeZone, now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/**
 * The latest history entry; since is the first date of the unbroken run of the same status ending there.
 * @param {Step | null | undefined} step
 * @returns {{ status: string, note: string, since: string | null }}
 */
export function statusOf(step) {
  const hist = (step && step.history) || {};
  const dates = Object.keys(hist).sort();
  if (!dates.length) return { status: 'not started', note: '', since: null };
  const entries = dates.map((d) => ({ d, ...(parseEntry(hist[d]) || { status: String(hist[d]), note: '' }) }));
  const last = entries[entries.length - 1];
  let since = last.d;
  for (let i = entries.length - 2; i >= 0 && entries[i].status === last.status; i--) since = entries[i].d;
  return { status: last.status, note: last.note, since };
}

/**
 * progress(plan) -> each goal's steps done and in all.
 * @param {Partial<Plan>} plan
 * @returns {Record<string, Progress>}
 */
export function progress(plan) {
  /** @type {Record<string, Progress>} */
  const out = {};
  for (const g of plan.goals || []) out[g.id] = { done: 0, total: 0 };
  for (const s of plan.steps || []) {
    const p = out[s.goal];
    if (!p) continue;
    p.total++;
    if (statusOf(s).status === 'done') p.done++;
  }
  return out;
}

/**
 * A proposed block never carries its own who decided: by and at are dropped, then set from the trusted stamp.
 * @template {GoalValue | StepValue | undefined} V
 * @param {V} value
 * @param {{ by?: string, at?: string }} [who]
 * @returns {V}
 */
export const stampBlock = (value, { by, at } = {}) => {
  if (!isObj(value) || !isObj(value.block)) return value;
  const { by: _by, at: _at, ...rest } = value.block;
  const block = by ? { ...rest, by, at: at || new Date().toISOString() } : rest;
  return { ...value, block };
};

/**
 * The change format, with an example of each kind: printed by propose.mjs ask --help (and choose --help, whose
 * options carry the same changes). Each example is one line, and they apply in order to a plan with goal g1 and step s1.
 */
export const CHANGE_FORMAT = `The changes are a JSON list. Each change is
  {"op": "add" | "update" | "remove", "kind": "goal" | "step", "id": "<its id>", "value": { <its fields> }}
The id is the goal's or step's own id: letters, digits, dots, dashes and underscores, starting with a letter or digit.
Everything about the goal or step goes inside "value", a step's goal too:
  a goal: "title", "summary", "touches" (map references), "block"
  a step: "goal" (needed when it is added), "title", "waitsOn" (step ids), "touches" (the files or folders it changes, from the project root, or endpoints such as "GET /api/orders"), "repos", "prs" ([{"repo": "owner/name", "number": 12}]), "links" ([{"label": "…", "url": "https://…"}]), "block"
Every new step names its touches, so the map can show where its work is: propose.mjs refuses one without them, unless --no-touches "<why>" says why (a decision, a hand check).
A status is never changed here: log it with propose.mjs status. A link can be added without a question: propose.mjs link.

Add a goal:
  [{"op":"add","kind":"goal","id":"g2","value":{"title":"Reports for the team"}}]
Add a step to it:
  [{"op":"add","kind":"step","id":"s4","value":{"goal":"g2","title":"Send the weekly report","waitsOn":["s1"],"touches":["src/report.mjs","POST /api/reports"]}}]
Update a step (rename it, move it, change what it waits on):
  [{"op":"update","kind":"step","id":"s4","value":{"title":"Send the weekly report by email"}}]
Block a step (the hub records who decided and when):
  [{"op":"update","kind":"step","id":"s4","value":{"block":{"reason":"Waits on the mail server"}}}]
Clear a block:
  [{"op":"update","kind":"step","id":"s4","value":{"block":null}}]
Remove a step:
  [{"op":"remove","kind":"step","id":"s4"}]
Several changes go in one list, applied in order: a goal added first can take steps after it.`;

const CHANGE_KEYS = ['op', 'kind', 'id', 'value'];

/**
 * Pure: returns a new plan and the problems found. A change that has a problem is skipped. The changes come from
 * a proposal, so each is checked before it is used.
 * @param {Plan} plan
 * @param {Change[] | undefined} changes
 * @param {{ by?: string, at?: string }} [who]
 * @returns {{ plan: Plan, problems: string[] }}
 */
export function applyChanges(plan, changes, { by, at } = {}) {
  const next = structuredClone(plan);
  /** @type {string[]} */
  const problems = [];
  // a goal for the examples in the words below: the one the change names, or the plan's first
  /** @param {unknown} given */
  const goalFor = (given) => (typeof given === 'string' && given ? given : (next.goals[0] && next.goals[0].id) || 'g1');
  for (const c0 of changes || []) {
    // each wrong shape is named with the shape expected (CHANGE_FORMAT has an example of each kind)
    if (!isObj(c0)) { problems.push('A change is an object, such as {"op":"update","kind":"step","id":"s1","value":{"title":"…"}}'); continue; }
    const c = /** @type {Change & Record<string, unknown>} */ (c0);
    if (!Object.hasOwn(KINDS, c.kind)) { problems.push(`A change's "kind" is "goal" or "step"; this one has ${JSON.stringify(c.kind)}`); continue; }
    if (!['add', 'update', 'remove'].includes(c.op)) { problems.push(`A change's "op" is "add", "update" or "remove"; this one has ${JSON.stringify(c.op)}`); continue; }
    const asked = isObj(c.value) ? /** @type {Record<string, unknown>} */ (c.value) : {};
    if (typeof c.id !== 'string' || !c.id) {
      const like = c.kind === 'step' ? `{"op":"${c.op}","kind":"step","id":"s4"${c.op === 'remove' ? '' : `,"value":{"goal":"${goalFor(c.goal ?? asked.goal)}","title":"…"}`}}` : `{"op":"${c.op}","kind":"goal","id":"g2"${c.op === 'remove' ? '' : ',"value":{"title":"…"}'}}`;
      problems.push(`A change needs the "id" of the goal or step it adds, changes or removes, such as ${like}`);
      continue;
    }
    // goals and steps alike: an item of either kind goes into the list of its kind
    const list = /** @type {Array<Goal | Step>} */ (next[KINDS[c.kind]]);
    const label = `${noun(c.kind)} ${c.id}`;
    const stray = Object.keys(c).find((k) => !CHANGE_KEYS.includes(k));
    if (stray !== undefined) { problems.push(`${label}: "${stray}" is not a field of a change: a goal's or step's own fields, such as "goal" and "title", go inside "value"`); continue; }
    const at0 = list.findIndex((x) => x.id === c.id);
    if (c.op !== 'remove' && c.value !== undefined && c.value !== null && !isObj(c.value)) { problems.push(`${label}: "value" is a set of fields, such as {"title":"…"}`); continue; }
    // whether the goal exists is checked on the whole list's plan (validatePlan): a goal may be added after its steps
    if (c.kind === 'step' && c.op !== 'remove' && asked.goal !== undefined && (typeof asked.goal !== 'string' || !asked.goal)) {
      problems.push(`${label}: "goal" is a goal's id, such as "${goalFor(null)}"`);
      continue;
    }
    // block: null clears a block: the key goes, and nothing is stamped
    const clear = isObj(c.value) && c.value.block === null;
    const stamped = stampBlock(c.value, { by, at });
    /** @type {Record<string, unknown>} */
    const value = {};
    // the change's own id is the item's id: an id inside the value is not taken
    for (const [k, v] of Object.entries(stamped || {})) if (k !== 'id' && !(k === 'block' && clear)) value[k] = v;
    if (c.op === 'add') {
      if (at0 >= 0) { problems.push(`${label} already exists`); continue; }
      if (c.kind === 'step' && asked.goal === undefined) {
        problems.push(`${label} needs its goal inside "value", such as {"op":"add","kind":"step","id":"${c.id}","value":{"goal":"${goalFor(null)}","title":"…"}}`);
        continue;
      }
      if (value.history !== undefined && c.kind === 'goal') { problems.push(`${label}: a goal has no status history`); continue; }
      if (value.headline !== undefined) { problems.push(`${label}: the headline belongs to a status: log it with propose.mjs status --headline`); continue; }
      if (value.set !== undefined) { problems.push(`${label}: "set" is written by the hub when a status changes, set by the hub alone`); continue; }
      if (value.renamed !== undefined) { problems.push(`${label}: "renamed" is written by the hub when a title is corrected with propose.mjs rename, set by the hub alone`); continue; }
      if (value.held !== undefined) { problems.push(`${label}: "held" is written by the hub when a session holds a step with propose.mjs hold, set by the hub alone`); continue; }
      const item = /** @type {Goal | Step} */ ({ id: c.id, ...value });
      if (c.kind === 'step' && /** @type {Step} */ (item).history === undefined) /** @type {Step} */ (item).history = {};
      list.push(item);
    } else if (c.op === 'update') {
      if (at0 < 0) { problems.push(`${label} does not exist`); continue; }
      if (value.history !== undefined) { problems.push(`${label}: the status history cannot be changed here; change the status through its own action`); continue; }
      if (value.headline !== undefined) { problems.push(`${label}: the headline belongs to a status: log it with propose.mjs status --headline`); continue; }
      if (value.set !== undefined) { problems.push(`${label}: "set" is written by the hub when a status changes, set by the hub alone`); continue; }
      if (value.renamed !== undefined) { problems.push(`${label}: "renamed" is written by the hub when a title is corrected with propose.mjs rename, set by the hub alone`); continue; }
      if (value.held !== undefined) { problems.push(`${label}: "held" is written by the hub when a session holds a step with propose.mjs hold, set by the hub alone`); continue; }
      /** @type {Goal | Step} */
      const item = { ...list[at0], ...value, id: c.id };
      if (clear) delete item.block;
      list[at0] = item;
    } else {
      if (at0 < 0) { problems.push(`${label} does not exist`); continue; }
      list.splice(at0, 1);
    }
  }
  return { plan: next, problems };
}

/**
 * diffPlans(before, after) -> the goals and steps added, changed (with the fields) and removed.
 * @param {Partial<Plan> | null | undefined} before
 * @param {Partial<Plan> | null | undefined} after
 * @returns {Diff}
 */
export function diffPlans(before, after) {
  /** @type {Diff} */
  const out = { added: [], changed: [], removed: [] };
  for (const kind of /** @type {const} */ (['goal', 'step'])) {
    /** @type {Map<string, Record<string, unknown>>} */
    const a = new Map(((before && before[KINDS[kind]]) || []).map((x) => [x.id, x]));
    /** @type {Map<string, Record<string, unknown>>} */
    const b = new Map(((after && after[KINDS[kind]]) || []).map((x) => [x.id, x]));
    for (const [id, item] of b) {
      const old = a.get(id);
      if (!old) { out.added.push({ kind, id, title: /** @type {string | undefined} */ (item.title) }); continue; }
      const fields = [...new Set([...Object.keys(old), ...Object.keys(item)])].filter((k) => JSON.stringify(old[k]) !== JSON.stringify(item[k]));
      if (fields.length) out.changed.push({ kind, id, fields });
    }
    for (const [id, item] of a) if (!b.has(id)) out.removed.push({ kind, id, title: /** @type {string | undefined} */ (item.title) });
  }
  return out;
}
