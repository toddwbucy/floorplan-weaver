// @ts-check
// What a terminal command needs to talk to the running hub: which project a folder is in, the hub's address
// and token, a call that never hangs, and the plan summary `propose.mjs show` prints. Shared by propose.mjs
// and pair.mjs. Nothing here exits or prints: a caller turns a null into its own words (or into silence).
import fs from 'node:fs';
import path from 'node:path';
import { stateDir, projectDir, listProjects, readJson } from './state.mjs';
import { STATUS_WORDS, STATUSES } from './plan.mjs';
/** @typedef {import('../types.js').Payload} Payload */
/** @typedef {import('../types.js').ServerFile} ServerFile */
/** @typedef {import('../types.js').Settings} Settings */
/** @typedef {import('../types.js').HubAnswer} HubAnswer */

/** @param {string} p */
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

/**
 * The project whose root is `dir` or holds it, the deepest root if several do; links are followed on both sides.
 * @param {string} dir
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string | null}
 */
export function findProject(dir, env = process.env) {
  const here = real(dir);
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
 * The plan in lines: goals with their steps and statuses, what waits for approval, what is blocked.
 * @param {Payload} p
 * @returns {string[]}
 */
export function planSummary(p) {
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
  return out;
}
