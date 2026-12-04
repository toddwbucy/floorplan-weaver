// The payload a project's page receives: the record as read, plus what the hub works out from it
// (progress, each open question as a draft with its diff and conflicts, blockers). Reads only.
import { readRecord } from './record.mjs';
import { applyChanges, diffPlans, progress as progressOf, today as dateIn } from './plan.mjs';
import { findConflicts } from './conflicts.mjs';
import { findBlockers } from './blockers.mjs';

const DEFAULT_ZONE = 'America/Chicago';
const DEFAULT_STUCK = 3;

// The goal and step ids a question's changes name.
const touchedBy = (q) => [...new Set((q.changes || []).filter((c) => c && (c.kind === 'goal' || c.kind === 'step') && typeof c.id === 'string').map((c) => c.id))];

// Each reference a goal or step touches, in the plan and in every draft, as the map's card id (null when there is
// nothing on the map by that name, or no map yet). The page draws from these ids and never reads map paths itself.
function mapIdsOf(plans, map) {
  const out = Object.create(null); // a reference named "__proto__" is a key like any other
  for (const plan of plans) {
    for (const item of [...((plan && plan.goals) || []), ...((plan && plan.steps) || [])]) {
      for (const ref of Array.isArray(item && item.touches) ? item.touches : []) {
        if (typeof ref !== 'string' || Object.hasOwn(out, ref)) continue;
        let id = null;
        try { id = map ? map.resolve(ref) : null; } catch { id = null; }
        out[ref] = typeof id === 'string' ? id : null;
      }
    }
  }
  return out;
}

/**
 * computeProject(name, { map, prs, documents }, env) -> Promise<Payload>
 * Payload = { project: { name, root, person, timeZone, assistant }, today, plan, progress, approvals, blockers,
 *             outside, problems, prs, documents, mapIds }
 * The rulings are plan.rulings. mapIds: { "<reference as the plan writes it>": "<map card id>" | null }.
 * Each approval is { kind: 'decision', ...question, draft, diff, conflicts, problems }: problems are the changes
 * that no longer apply to the current plan (Approve would refuse them).
 */
export async function computeProject(name, { map = null, prs = {}, documents = [] } = {}, env = process.env) {
  const { settings, plan, questions, problems, outside } = await readRecord(name, env);
  const timeZone = settings.timeZone || DEFAULT_ZONE;
  const stuckDays = Number.isFinite(settings.stuckDays) ? settings.stuckDays : DEFAULT_STUCK;
  const today = dateIn(timeZone);
  const at = new Date().toISOString();

  const approvals = questions.map((q) => {
    const applied = applyChanges(plan, q.changes, { by: settings.person, at });
    const draft = applied.plan;
    const conflicts = findConflicts({
      ratified: plan, draft, map, prs, today,
      otherQuestions: questions.filter((x) => x.id !== q.id).map((x) => ({ id: x.id, touchedIds: touchedBy(x) })),
    });
    return { kind: 'decision', ...q, draft, diff: diffPlans(plan, draft), conflicts, problems: applied.problems };
  });

  return {
    project: { name, root: settings.root, person: settings.person, timeZone, assistant: settings.assistant },
    today,
    plan,
    progress: progressOf(plan),
    approvals,
    blockers: findBlockers({ plan, prs, openQuestions: questions, today, stuckDays, timeZone }),
    outside,
    problems,
    prs,
    documents,
    mapIds: mapIdsOf([plan, ...approvals.map((a) => a.draft)], map),
  };
}
