// @ts-check
// What a terminal command needs to talk to the running hub: which project a folder is in, the hub's address
// and token, a call that never hangs, and the plan summary `propose.mjs show` prints. Shared by propose.mjs
// and pair.mjs. Nothing here exits or prints: a caller turns a null into its own words (or into silence).
import fs from 'node:fs';
import path from 'node:path';
import { stateDir, projectDir, listProjects, readJson } from './state.mjs';
import { STATUS_WORDS, STATUSES, statusOf } from './plan.mjs';
/** @typedef {import('../types.js').Payload} Payload */
/** @typedef {import('../types.js').Status} Status */
/** @typedef {import('../types.js').ServerFile} ServerFile */
/** @typedef {import('../types.js').Settings} Settings */
/** @typedef {import('../types.js').HubAnswer} HubAnswer */
/** @typedef {import('../types.js').Ruling} Ruling */
/** @typedef {import('../types.js').Change} Change */

/** @param {string} p */
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

/**
 * The project whose root is `dir` or holds it, the deepest root if several do; links are followed on both sides.
 * With worktrees (propose.mjs only), a git worktree of a project outside its folder counts too. The pairing hooks
 * leave it out: a session started in such a worktree (an executor's) must not take the owner's pairing.
 * @param {string} dir
 * @param {NodeJS.ProcessEnv} [env]
 * @param {{ worktrees?: boolean }} [opts]
 * @returns {string | null}
 */
export function findProject(dir, env = process.env, { worktrees = false } = {}) {
  const here = projectAt(real(dir), env);
  if (here || !worktrees) return here;
  const top = worktreeRoot(real(dir));
  return top ? projectAt(real(top), env) : null;
}

/**
 * The folder a git worktree belongs to, read from its .git file (no program started): the nearest .git above dir,
 * when it is a file saying "gitdir: <root>/.git/worktrees/<name>". Null for anything else.
 * @param {string} dir
 * @returns {string | null}
 */
export function worktreeRoot(dir) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    const dotGit = path.join(d, '.git');
    let st = null;
    try { st = fs.lstatSync(dotGit); } catch { st = null; }
    if (st && st.isDirectory()) return null; // a repository's own folder: findProject has looked there already
    if (st && st.isFile()) {
      let text = '';
      try { text = fs.readFileSync(dotGit, 'utf8').slice(0, 4096); } catch { return null; }
      const m = /^gitdir:[ \t]*(.+?)[ \t]*$/m.exec(text);
      if (!m) return null;
      const gitdir = path.resolve(d, m[1]);
      const worktrees = path.dirname(gitdir);
      if (path.basename(worktrees) !== 'worktrees' || path.basename(path.dirname(worktrees)) !== '.git') return null;
      return path.dirname(path.dirname(worktrees));
    }
    if (path.dirname(d) === d) return null;
  }
}

/**
 * The project whose root holds `here` (a real path), the deepest root winning; null when none does.
 * @param {string} here
 * @param {NodeJS.ProcessEnv} env
 * @returns {string | null}
 */
function projectAt(here, env) {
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

/**
 * The running hub's address and token, from server.json in the state folder; null when it is missing or incomplete.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {ServerFile | null}
 */
export function readHubFile(env = process.env) {
  /** @type {Partial<ServerFile> | null} */
  let s;
  try { s = readJson(path.join(stateDir(env), 'server.json')); } catch { s = null; }
  if (!s || typeof s.url !== 'string' || typeof s.token !== 'string') return null;
  return /** @type {ServerFile} */ (s);
}

/**
 * Calls the hub with its token. Null when the hub does not answer, or not within `timeout` ms when one is given.
 * @param {ServerFile} s
 * @param {'GET' | 'POST'} method
 * @param {string} apiPath
 * @param {object} [body]
 * @param {{ timeout?: number }} [opts]
 * @returns {Promise<HubAnswer | null>}
 */
export async function callHub(s, method, apiPath, body, { timeout } = {}) {
  const ctl = timeout ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeout) : null;
  try {
    const r = await fetch(s.url + apiPath, {
      method,
      headers: { 'x-hub-token': s.token, origin: s.url, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl ? ctl.signal : undefined,
    });
    /** @type {unknown} */
    let data = null;
    // no body, or one that is not JSON, is data null; a body cut off by the timeout is no answer at all
    try { data = await r.json(); } catch { if (ctl && ctl.signal.aborted) return null; }
    return { ok: r.ok, status: r.status, data };
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * The plan in lines: goals with their steps and statuses, what waits for approval, what is blocked. With links,
 * each step's links under it (show prints them; the briefing leaves them out, for room).
 * @param {Payload} p
 * A step with a headline gives it in place of its note; with notes, the note follows on a line of its own (show prints
 * it; the briefing leaves it out, for room).
 * With offMap, one line saying how many steps and goals point at something not on the map, when any do (show prints
 * it; the briefing leaves it out, for room): a card says only its own warnings (step t67).
 * @param {{ links?: boolean, notes?: boolean, ownerFirst?: boolean, offMap?: boolean }} [opts]
 * @returns {string[]}
 */
export function planSummary(p, opts = {}) {
  /** @type {string[]} */
  const out = [];
  out.push(`Project: ${p.project.name} (${p.project.root})`);
  out.push('');
  const goalsAt = out.length;
  // the approvals and choices open now: a step's hold is printed only while its card is one of them (step t58)
  const openCards = new Set([
    ...(Array.isArray(p.approvals) ? p.approvals : []).filter((a) => a && a.kind === 'decision').map((a) => a.id),
    ...(Array.isArray(p.choices) ? p.choices : []).map((c) => c && c.id),
  ]);
  out.push("Goals, in the owner's order of priority (the first comes first)");
  if (!p.plan.goals.length) out.push('  none yet');
  for (const g of p.plan.goals) {
    const pr = p.progress[g.id] || { done: 0, total: 0 };
    out.push(`  ${g.id}: ${g.title || g.id} (${pr.done} of ${pr.total} steps done)`);
    for (const s of p.plan.steps.filter((x) => x.goal === g.id)) {
      // read as the page reads it (hub/lib/plan.mjs statusOf); an entry it cannot read shows as To do
      const st = statusOf(s);
      const known = /** @type {Status} */ (st.status);
      const word = STATUSES.includes(known) ? STATUS_WORDS[known] : STATUS_WORDS['not started'];
      const head = typeof s.headline === 'string' && s.headline ? s.headline : '';
      out.push(`    ${s.id}: ${s.title || s.id}: ${word}${head ? `: ${head}` : st.note ? ` (${st.note})` : ''}`);
      if (head && st.note && opts.notes) out.push(`      ${st.note}`);
      // a hold shows only while its card is open, as on the page (a crash between writes can leave one behind)
      if (s.held && typeof s.held.on === 'string' && known !== 'done' && openCards.has(s.held.on)) out.push(`      held on ${s.held.on}: ${s.held.reason}`);
      if (opts.links && Array.isArray(s.links)) for (const l of s.links) out.push(`      ${l.label}: ${l.url}`);
    }
  }
  const goalsEnd = out.length;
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
  // open choices, while there are any: each option with its trade-off
  const choices = Array.isArray(p.choices) ? p.choices : [];
  if (choices.length) {
    out.push('');
    out.push('Waiting for your pick');
    for (const c of choices) {
      out.push(`  ${c.id}: ${c.question}${c.source ? ` (decision ${c.source.block} in ${docName(c.source.document)})` : ''}`);
      for (const o of c.options || []) out.push(`    Option: ${o.name}: ${o.tradeoff}`);
    }
  }
  out.push('');
  // steps waiting on the owner: not held up, so not under Blocked; each says what it waits on
  out.push('Waiting on you');
  const waiting = [];
  for (const s of p.plan.steps) {
    // read as the page reads it, a note over several lines and all
    const st = statusOf(s);
    if (st.status === 'waiting on you') waiting.push(`  ${s.id}: ${s.title || s.id}: ${st.note || 'no note'}`);
  }
  // a step an open choice is about waits on the owner's pick
  for (const s of p.plan.steps) {
    for (const c of choices) if (Array.isArray(c.about) && c.about.includes(s.id)) waiting.push(`  ${s.id}: ${s.title || s.id}: your pick on ${c.id}: ${c.question}`);
  }
  out.push(...(waiting.length ? waiting : ['  none']));
  out.push('');
  out.push('Blocked');
  if (!(p.blockers || []).length) out.push('  none');
  for (const b of p.blockers || []) out.push(`  ${[b.step, b.reason].filter(Boolean).join(': ') || JSON.stringify(b)}`);
  const offMap = Array.isArray(p.offMap) ? p.offMap : [];
  if (opts.offMap && offMap.length) {
    out.push('', 'Not on the map', `  ${offMap.length} ${offMap.length === 1 ? 'step or goal names' : 'steps and goals name'} something the map does not have: propose.mjs show --off-map lists them.`);
  }
  // what waits on the owner before the goals: a summary cut for length (the briefing) then loses goals, not approvals
  if (opts.ownerFirst) return [...out.slice(0, goalsAt), ...out.slice(goalsEnd + 1), '', ...out.slice(goalsAt, goalsEnd)];
  return out;
}

/**
 * The plan-wide list of steps and goals that name something not on the map, with those names (show --off-map).
 * @param {Payload} p
 * @returns {string[]}
 */
export function offMapLines(p) {
  const offMap = Array.isArray(p.offMap) ? p.offMap : [];
  if (!offMap.length) return ['Not on the map', '  none'];
  return ['Not on the map', ...offMap.map((x) => `  ${x.kind} ${x.id}: ${x.title}: names ${x.names.map((n) => `"${n}"`).join(', ')}`)];
}

/**
 * A moment in words, in this machine's time: "Dec 7, 2026, 7:00 PM".
 * @param {string} at
 * @returns {string}
 */
export const momentWords = (at) => {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? String(at) : d.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
};

/**
 * One change a ruling made, in a line: Added step t9 "New step" under m5, Updated step t3: status, note, Removed goal g2.
 * @param {Change} c
 */
function changeLine(c) {
  const kind = c.kind === 'goal' ? 'goal' : 'step';
  const v = /** @type {Record<string, unknown>} */ (c.value && typeof c.value === 'object' ? c.value : {});
  if (c.op === 'add') {
    const title = typeof v.title === 'string' && v.title ? ` "${v.title}"` : '';
    const under = kind === 'step' && typeof v.goal === 'string' && v.goal ? ` under ${v.goal}` : '';
    return `Added ${kind} ${c.id}${title}${under}`;
  }
  if (c.op === 'remove') return `Removed ${kind} ${c.id}`;
  const fields = Array.isArray(c.fields) && c.fields.length ? c.fields.map(String) : Object.keys(v);
  return `Updated ${kind} ${c.id}${fields.length ? `: ${fields.join(', ')}` : ''}`;
}

/**
 * A question the page declined, in a line, as the paired session is told it.
 * @param {{ id: string, question: string, at: string }} d
 * @returns {string}
 */
export const declinedLine = (d) => `Declined ${d.id} at ${momentWords(d.at)}: ${d.question}. Nothing in the plan changed.`;

/**
 * One title in a told line: one line, at most n characters, cut with an ellipsis.
 * @param {string} t
 * @param {number} n
 */
const cutTitle = (t, n) => { const one = String(t).replace(/\s+/g, ' ').trim(); return one.length > n ? `${one.slice(0, n - 1)}…` : one; };

/**
 * A rename the owner undid, as the paired session is told it (step t57), so it does not rename it again.
 * @param {import('../types.js').RenameUndone} u
 * @returns {string}
 */
export const undoneRenameLine = (u) => `The owner undid the rename of ${u.id}: its title is "${cutTitle(u.from, 100)}" again (not "${cutTitle(u.to, 100)}").`;

/**
 * A document's name as a session knows it, from its id: a report's file name (r:<file>), or docs/<path> (d:<path>).
 * @param {unknown} id
 * @returns {string}
 */
export function docName(id) {
  const s = String(id || '');
  return s.startsWith('r:') ? s.slice(2) : s.startsWith('d:') ? `docs/${s.slice(2)}` : s;
}

/**
 * A ruling in lines, as the paired session is told it: what was decided and when, the owner's own words when they
 * are more than "Approved", then one line per change (at most maxChanges, then how many more).
 * @param {Ruling} r
 * @param {number} [maxChanges]
 * @returns {string[]}
 */
export function rulingLines(r, maxChanges = Infinity) {
  const when = momentWords(r.at);
  // a choice settled: the option picked and the approval it became, or none of them; it changes nothing itself
  if (r.choice && typeof r.choice === 'object') {
    const ch = r.choice;
    const picked = typeof ch.picked === 'number' && Array.isArray(ch.options) ? ch.options[ch.picked] : null;
    // a document's decision names its block and document; the owner's note comes verbatim
    const from = ch.source && typeof ch.source === 'object' ? ` (decision ${ch.source.block} in ${docName(ch.source.document)})` : '';
    const note = typeof r.note === 'string' && r.note ? [`The owner's note: ${r.note}`] : [];
    if (!picked) return [`No option picked for ${r.questionId} at ${when}: ${r.question}${from}`, 'The owner picked none of these. Nothing in the plan changed.', ...note];
    const name = `The owner picked "${String(picked.name)}".`;
    return [`Picked ${r.questionId} at ${when}: ${r.question}${from}`, ch.approval
      ? name : `${name} It changes nothing in the plan.`, ...(ch.approval ? [`It became approval ${ch.approval}, waiting in Approvals: wait on ${ch.approval} to hear its ruling.`] : []), ...note];
  }
  const head = r.undoes ? `Undid ruling ${r.undoes} at ${when}: ${r.question}`
    : r.questionId ? `Approved ${r.questionId} at ${when}: ${r.question}`
    : `Ruled at ${when}: ${r.question}`;
  const out = [head];
  if (typeof r.answer === 'string' && r.answer && r.answer !== 'Approved' && !r.undoes) out.push(`The owner's words: ${r.answer}`);
  const changes = Array.isArray(r.changes) ? r.changes : [];
  for (const c of changes.slice(0, maxChanges)) out.push(changeLine(c));
  if (changes.length > maxChanges) out.push(`… and ${changes.length - maxChanges} more changes`);
  return out;
}

const TOLD_CHANGES = 10; // the most change lines a ruling carries when a session is told it

/**
 * What a session is told: the rulings and declines after since, oldest first, a block of lines each, while they fit
 * in budget characters. upTo is the moment of the last one told (the session has heard up to there; the rest come
 * next time), more how many did not fit.
 * @param {Ruling[]} rulings
 * @param {{ id: string, question: string, at: string }[]} declined
 * @param {string | null} since
 * @param {number} budget
 * @param {import('../types.js').RenameUndone[]} [undone] the renames the owner undid (step t57), told among them
 * @returns {{ lines: string[], upTo: string | null, more: number }}
 */
export function toldLines(rulings, declined, since, budget, undone = []) {
  if (!since) return { lines: [], upTo: null, more: 0 };
  const all = [
    ...rulings.filter((r) => r.at > since).map((r) => ({ at: r.at, text: rulingLines(r, TOLD_CHANGES).join('\n'), id: r.questionId || '' })),
    ...declined.filter((d) => d.at > since).map((d) => ({ at: d.at, text: declinedLine(d), id: d.id })),
    ...undone.filter((u) => u.at > since).map((u) => ({ at: u.at, text: undoneRenameLine(u), id: '' })),
  ].sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0));
  // taken a moment at a time, so the limit never falls between two of the same moment: heard moves to a moment,
  // and one left out of it would never be told
  /** @type {{ at: string, text: string, id: string }[][]} */
  const moments = [];
  for (const x of all) {
    const last = moments.at(-1);
    if (last && last[0].at === x.at) last.push(x); else moments.push([x]);
  }
  /** @type {string[]} */
  const lines = [];
  let used = 0;
  let upTo = null;
  for (const group of moments) {
    const cost = group.reduce((n, x) => n + x.text.length + 2, 0) - (lines.length ? 0 : 2);
    if (used + cost <= budget) { for (const x of group) lines.push(x.text); used += cost; upTo = group[0].at; continue; }
    // the first moment always goes, each of its blocks cut to fit: one long ruling never holds up the rest
    if (!lines.length) {
      const each = Math.max(1, Math.floor((budget - 2 * (group.length - 1)) / group.length));
      // a block cut short says how to hear it whole (wait prints a ruling or a decline in full), so nothing is lost
      for (const x of group) {
        if (x.text.length <= each) { lines.push(x.text); continue; }
        const long = `… (cut short here: propose.mjs wait ${x.id} prints it whole)`;
        // too little room for the pointer (many blocks of one moment): a bare ellipsis, so the budget holds
        const tail = x.id && each > long.length + 10 ? long : '…';
        lines.push(x.text.slice(0, Math.max(0, each - tail.length)) + tail);
      }
      upTo = group[0].at;
    }
    break;
  }
  return { lines, upTo, more: all.length - lines.length };
}

/**
 * The note the owner sees in the terminal when a message carried rulings: the questions they answered, from each
 * block's first line; a ruling's own id never shows.
 * @param {string[]} lines
 * @returns {string}
 */
export function toldNote(lines) {
  const ids = lines.map((l) => (/^(?:Approved|Declined) (q-\S+)/.exec(l) || /^(?:Picked|No option picked for) (c-\S+)/.exec(l) || [])[1]).filter(Boolean);
  const undos = lines.filter((l) => l.startsWith('Undid ruling ')).length;
  const reorders = lines.filter((l) => l.startsWith('The owner reordered the goals')).length;
  const renames = lines.filter((l) => l.startsWith('The owner undid the rename of ')).length;
  const others = lines.length - ids.length - undos - reorders - renames;
  /** @type {string[]} */
  const parts = [];
  if (ids.length) parts.push(`ruled on ${ids.length > 1 ? `${ids.slice(0, -1).join(', ')} and ${ids.at(-1)}` : ids[0]}`);
  if (undos) parts.push(undos === 1 ? 'undid an earlier ruling' : `undid ${undos} earlier rulings`);
  if (others) parts.push(others === 1 ? 'made a ruling' : `made ${others} rulings`);
  if (renames) parts.push(renames === 1 ? 'undid a rename' : `undid ${renames} renames`);
  if (reorders) parts.push('reordered the goals');
  return `The planner told this session: the owner ${parts.join(', and ')}.`;
}

