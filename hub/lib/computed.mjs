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

/**
 * computeProject(name, { map, prs, documents }, env) -> Promise<Payload>
 * Payload = { project: { name, root, person, timeZone, assistant }, today, plan, progress, approvals, blockers,
 *             outside, problems, prs, documents }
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
  };
}
