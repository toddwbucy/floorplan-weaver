// @ts-check
// What a draft would break in the ratified plan. Pure: plans, the map and the pull requests come in as values.
import { statusOf, diffPlans } from './plan.mjs';
/** @typedef {import('../types.js').Plan} Plan */
/** @typedef {import('../types.js').Step} Step */
/** @typedef {import('../types.js').Conflict} Conflict */
/** @typedef {import('../types.js').OffMapItem} OffMapItem */

const STARTED = new Set(['in work', 'in review', 'done']);
const ACTIVE = new Set(['in work', 'in review']);
/** @type {Record<string, string>} */
const STATUS_PHRASE = { 'in work': 'in progress', 'in review': 'in review', done: 'done' };

/** @type {(v: string | null | undefined) => v is string} */
const isId = (v) => !!v;

/** @param {string[]} ids */
const list = (ids) => (ids.length <= 2 ? ids.join(' and ') : `${ids.slice(0, -1).join(', ')} and ${ids.at(-1)}`);

/**
 * Groups of steps that wait on each other in a circle (strongly connected, or waiting on itself).
 * @param {Step[]} steps
 * @returns {string[][]}
 */
function cycles(steps) {
  const ids = new Set(steps.map((s) => s.id));
  /** @type {Map<string, string[]>} */
  const next = new Map(steps.map((s) => [s.id, (s.waitsOn || []).filter((w) => ids.has(w))]));
  let n = 0;
  /** @type {Map<string, number>} */
  const index = new Map(), low = new Map();
  /** @type {Set<string>} */
  const onStack = new Set();
  /** @type {string[]} */
  const stack = [];
  /** @type {string[][]} */
  const out = [];
  /** @param {string} v */
  const visit = (v) => {
    index.set(v, n); low.set(v, n); n++; stack.push(v); onStack.add(v);
    const num = (/** @type {Map<string, number>} */ m, /** @type {string} */ k) => /** @type {number} */ (m.get(k));
    for (const w of next.get(v) || []) {
      if (!index.has(w)) { visit(w); low.set(v, Math.min(num(low, v), num(low, w))); }
      else if (onStack.has(w)) low.set(v, Math.min(num(low, v), num(index, w)));
    }
    if (low.get(v) === index.get(v)) {
      /** @type {string[]} */
      const group = [];
      /** @type {string | undefined} */
      let w;
      do { w = /** @type {string} */ (stack.pop()); onStack.delete(w); group.push(w); } while (w !== v);
      if (group.length > 1 || (next.get(v) || []).includes(v)) out.push(group.reverse());
    }
  };
  for (const id of ids) if (!index.has(id)) visit(id);
  return out;
}

/**
 * Every step and goal of the plan that names something the map does not have, with those names: the plan-wide list
 * that has its own place (Details, show --off-map) since a card says only its own (step t67). Steps not done come
 * first, then done ones, then goals, each in the plan's order. With no map, nothing.
 * @param {Plan} plan
 * @param {import('../types.js').MapLookup | null | undefined} map
 * @returns {OffMapItem[]}
 */
export function offMapItems(plan, map) {
  if (!map) return [];
  /** @param {'step' | 'goal'} kind @param {{ id: string, title?: string, touches?: string[] }} it @returns {OffMapItem | null} */
  const one = (kind, it) => {
    const names = [...new Set((Array.isArray(it.touches) ? it.touches : []).filter((t) => typeof t === 'string' && !map.resolve(t)))];
    return names.length ? { kind, id: it.id, title: typeof it.title === 'string' && it.title ? it.title : it.id, names } : null;
  };
  const steps = plan.steps || [];
  const done = (/** @type {Step} */ s) => statusOf(s).status === 'done';
  return [
    ...steps.filter((s) => !done(s)).map((s) => one('step', s)),
    ...steps.filter(done).map((s) => one('step', s)),
    ...(plan.goals || []).map((g) => one('goal', g)),
  ].filter(/** @returns {x is OffMapItem} */ (x) => !!x);
}

/**
 * findConflicts(...) -> what the draft would break in the ratified plan: a started step changed or removed, a wait
 * on a removed step, steps waiting in a circle, a reference with nothing on the map, two steps under way in the same
 * part, a goal left with no steps, another open question on the same items. A circle, an off-map reference and a
 * collision are said only when the draft adds or changes an item in it (step t67).
 * @param {{ ratified: Plan, draft: Plan, map?: import('../types.js').MapLookup | null,
 *   prs?: Record<string, Array<Pick<import('../types.js').LinkedPr, 'open'>>>, today?: string,
 *   otherQuestions?: Array<{ id: string, touchedIds: string[] }> }} input
 * @returns {Conflict[]}
 */
export function findConflicts({ ratified, draft, map, prs, today, otherQuestions }) {
  /** @type {Conflict[]} */
  const out = [];
  const diff = diffPlans(ratified, draft);
  // what the question adds or changes: off-map, collision and circle warnings are only about these (step t67), so a
  // card does not carry every warning the plan already has
  const own = new Set([...diff.added, ...diff.changed].map((x) => x.id));
  const oldSteps = new Map((ratified.steps || []).map((s) => [s.id, s]));
  const newSteps = draft.steps || [];
  /**
   * @param {'goal' | 'step'} kind
   * @param {string} id
   * @param {Plan} plan
   */
  const title = (kind, id, plan) => {
    /** @type {Array<{ id: string, title?: string }>} */
    const items = plan[kind === 'goal' ? 'goals' : 'steps'] || [];
    const item = items.find((x) => x.id === id);
    return item && item.title ? `${kind === 'goal' ? 'Goal' : 'Step'} ${id} (${item.title})` : `${kind === 'goal' ? 'Goal' : 'Step'} ${id}`;
  };

  // started: a changed or removed step that has begun
  for (const c of [...diff.changed.map((x) => ({ ...x, removed: false })), ...diff.removed.map((r) => ({ ...r, removed: true }))]) {
    if (c.kind !== 'step') continue;
    const status = statusOf(oldSteps.get(c.id)).status;
    const openPr = ((prs || {})[c.id] || []).some((p) => p && p.open);
    if (!STARTED.has(status) && !openPr) continue;
    const why = STARTED.has(status) ? `is already ${STATUS_PHRASE[status]}` : 'has an open pull request';
    out.push({ kind: 'started', ids: [c.id], message: `${title('step', c.id, ratified)} ${why}, and this ${c.removed ? 'removes' : 'changes'} it.` });
  }

  // broken-wait: a step is removed while another still waits on it
  const removed = new Set(diff.removed.filter((r) => r.kind === 'step').map((r) => r.id));
  for (const s of newSteps) {
    for (const w of s.waitsOn || []) {
      if (removed.has(w)) out.push({ kind: 'broken-wait', ids: [s.id, w], message: `Step ${s.id} waits on step ${w}, which this removes.` });
    }
  }

  // cycle
  // a circle is said when the question adds or changes a step in it, or one that waits on it (that step can never start)
  const ownWaits = new Set(newSteps.filter((s) => own.has(s.id)).flatMap((s) => s.waitsOn || []));
  for (const group of cycles(newSteps).filter((g) => g.some((id) => own.has(id) || ownWaits.has(id)))) {
    out.push({ kind: 'cycle', ids: group, message: group.length === 1 ? `Step ${group[0]} waits on itself.` : `Steps ${list(group)} wait on each other in a circle, so none can start.` });
  }

  // off-map and collision need the map
  if (map) {
    for (const [noun, items] of /** @type {const} */ ([['Step', newSteps], ['Goal', draft.goals || []]])) {
      for (const it of items) {
        if (!own.has(it.id)) continue;
        for (const t of Array.isArray(it.touches) ? it.touches : []) {
          if (!map.resolve(t)) out.push({ kind: 'off-map', ids: [it.id], message: `${noun} ${it.id} points at "${t}", and there is nothing on the map by that name.` });
        }
      }
    }
    const active = newSteps.filter((s) => ACTIVE.has(statusOf(s).status));
    const m = map;
    /**
     * The outermost parts a step works in.
     * @param {Step} s
     * @returns {Set<string>}
     */
    const owners = (s) => new Set((s.touches || []).map((t) => m.resolve(t)).filter(isId).map((id) => m.ownerChain(id).at(-1)).filter(isId));
    /** @type {Array<[Step, Set<string>]>} */
    const held = active.map((s) => [s, owners(s)]);
    for (let i = 0; i < held.length; i++) {
      for (let j = i + 1; j < held.length; j++) {
        if (!own.has(held[i][0].id) && !own.has(held[j][0].id)) continue;
        const shared = [...held[i][1]].filter((o) => held[j][1].has(o));
        if (shared.length) out.push({ kind: 'collision', ids: [held[i][0].id, held[j][0].id], message: `Steps ${held[i][0].id} and ${held[j][0].id} are both under way and both work in ${map.name('n:' + shared[0])}.` });
      }
    }
  }

  // goal-left: a goal that had steps and would have none
  const draftGoals = new Map(((draft.goals) || []).map((g) => [g.id, g]));
  /**
   * @param {Step[]} steps
   * @param {string} id
   */
  const withSteps = (steps, id) => steps.some((s) => s.goal === id);
  for (const g of ratified.goals || []) {
    if (withSteps(ratified.steps || [], g.id) && !withSteps(newSteps, g.id)) {
      out.push({ kind: 'goal-left', ids: [g.id], message: `${title('goal', g.id, ratified)} would be left with no steps${draftGoals.has(g.id) ? '' : ' and is removed'}.` });
    }
  }

  // overlap: another open question touches the same goal or step
  const touched = new Set([...diff.added, ...diff.changed, ...diff.removed].map((x) => x.id));
  for (const q of otherQuestions || []) {
    const shared = (q.touchedIds || []).filter((id) => touched.has(id));
    if (shared.length) out.push({ kind: 'overlap', ids: shared, question: q.id, message: `Question ${q.id} also proposes changes to ${list(shared)}.` });
  }
  return out;
}
