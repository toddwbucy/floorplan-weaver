// @ts-check
// What holds a step up. Pure: the plan, the pull requests, the open questions and the date come in as values.
import { statusOf, today as dateIn } from './plan.mjs';
/** @typedef {import('../types.js').Blocker} Blocker */
/** @typedef {import('../types.js').BlockerKind} BlockerKind */

const ACTIVE = new Set(['in work', 'in review']);
const DAY = 86400000;
/**
 * @param {string} date
 * @param {number} n
 */
const plusDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
/**
 * @param {string} from
 * @param {string} to
 */
const days = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

/**
 * findBlockers(...) -> [{ step, kind, reason, since, from }]. since: the date the reason dates from, or null.
 * from: the day it began to hold the step up (the strip turns Blocked there): for a stuck step the day its stuck
 * days ran out, else since, else today (failing checks and a step waited on carry no date of their own).
 * @param {{ plan: Partial<import('../types.js').Plan>, prs?: Record<string, Array<Pick<import('../types.js').LinkedPr, 'open' | 'checks'>>>,
 *   openQuestions?: import('../types.js').Question[], today: string, stuckDays: number, timeZone?: string }} input
 * @returns {Blocker[]}
 */
export function findBlockers({ plan, prs, openQuestions, today, stuckDays, timeZone = 'America/Chicago' }) {
  /** @type {Blocker[]} */
  const out = [];
  // a moment in time becomes a local date in the project's time zone
  /** @param {unknown} iso */
  const localDate = (iso) => { const t = new Date(/** @type {string} */ (iso)); return typeof iso === 'string' && !Number.isNaN(t.getTime()) ? dateIn(timeZone, t) : null; };
  const byId = new Map((plan.steps || []).map((s) => [s.id, s]));
  for (const s of plan.steps || []) {
    const { status, note, since } = statusOf(s);
    /**
     * @param {BlockerKind} kind
     * @param {string} reason
     * @param {string | null} [when]
     * @param {string} [from]
     */
    const add = (kind, reason, when = null, from = when || today) => out.push({ step: s.id, kind, reason, since: when, from });

    if (status === 'waiting on you') add('waiting', note || `Step ${s.id} is waiting for your approval.`, since);

    for (const q of openQuestions || []) {
      if ((q.changes || []).some((c) => c && c.kind === 'step' && c.id === s.id)) add('question', `Question ${q.id} proposes a change to step ${s.id} and is not decided yet.`, localDate(q.asked));
    }

    // prs: { [stepId]: [{ open, checks }] }, the step's linked pull requests; only an open one holds it up
    if (((prs || {})[s.id] || []).some((p) => p && p.open && p.checks === 'failing')) add('checks', `A pull request for step ${s.id} has failing checks.`);

    if (ACTIVE.has(status)) {
      const open = (s.waitsOn || []).filter((w) => byId.has(w) && statusOf(byId.get(w)).status !== 'done');
      if (open.length) add('waits-on', `Step ${s.id} waits on ${open.length > 1 ? 'steps' : 'step'} ${open.join(', ')}, not done yet.`);
      if (since && days(since, today) >= stuckDays) add('stuck', `Step ${s.id} has had the same status for ${days(since, today)} days.`, since, plusDays(since, stuckDays));
    }

    if (s.block) add('hand', s.block.reason || `Step ${s.id} was marked blocked by hand.`, localDate(s.block.at));
  }
  return out;
}
