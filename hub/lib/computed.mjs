// The payload a project's page receives: the record as read, plus what the hub works out from it
// (progress, each open question as a draft with its diff and conflicts, blockers, the pull requests grouped into
// stacks, a merge approval for each open one into main, and the dated events for the strip). Reads only.
import { readRecord } from './record.mjs';
import { applyChanges, diffPlans, progress as progressOf, today as dateIn } from './plan.mjs';
import { findConflicts } from './conflicts.mjs';
import { findBlockers } from './blockers.mjs';
import { repoNames, stacks as stacksOf, sameRepo, DEFAULT_BRANCH } from './github.mjs';

const DEFAULT_ZONE = 'America/Chicago';
const DEFAULT_STUCK = 3;
const prKey = (repo, number) => `${repo}#${number}`;
// repository names are matched whatever their capitals (a step's prs, hub.json's repos and gh's answers)
const linkKey = (repo, number) => `${String(repo).toLowerCase()}#${number}`;
/** The value under the key that names the same repository as repo, capitals aside. */
const byRepo = (obj, repo) => {
  if (!obj || typeof obj !== 'object') return null;
  if (Object.hasOwn(obj, repo)) return obj[repo];
  const k = Object.keys(obj).find((x) => sameRepo(x, repo));
  return k === undefined ? null : obj[k];
};

/**
 * pullRequests(settings, prs, plan, timeZone) -> { [repo]: { status, message?, items, stacks } }
 * One entry per repository in hub.json, in its order; a repository the hub has not read yet is { status: 'reading' }.
 * Each item gains openedOn and closedOn, its dates in the project's time zone, and steps, the plan's steps that name
 * it; each stack gains the steps that name one of its pull requests.
 */
export function pullRequests(settings, prs, plan, timeZone) {
  const localDate = (iso) => { const t = new Date(iso); return typeof iso === 'string' && !Number.isNaN(t.getTime()) ? dateIn(timeZone, t) : null; };
  const linked = new Map(); // "repo#n" -> [step ids]
  for (const s of (plan && plan.steps) || []) {
    for (const p of Array.isArray(s && s.prs) ? s.prs : []) {
      if (!p || typeof p.repo !== 'string' || !Number.isInteger(p.number)) continue;
      const k = linkKey(p.repo, p.number);
      if (!linked.has(k)) linked.set(k, []);
      if (!linked.get(k).includes(s.id)) linked.get(k).push(s.id);
    }
  }
  const out = Object.create(null); // a repository named like "__proto__" is a key like any other
  for (const repo of repoNames(settings)) {
    const found = byRepo(prs, repo);
    const got = found && typeof found === 'object' ? found : null;
    if (!got) { out[repo] = { status: 'reading', items: [], stacks: [] }; continue; }
    const items = (Array.isArray(got.items) ? got.items : []).map((p) => ({ ...p, openedOn: localDate(p.opened), closedOn: localDate(p.closed), steps: linked.get(linkKey(repo, p.number)) || [] }));
    const byNumber = new Map(items.map((p) => [p.number, p]));
    const stacks = stacksOf(items).map((st) => ({ ...st, steps: [...new Set(st.members.flatMap((n) => byNumber.get(n).steps))] }));
    out[repo] = { status: got.status, ...(got.message ? { message: got.message } : {}), items, stacks };
  }
  return out;
}

/** prsByStep(plan, pullRequests) -> { [stepId]: [{ ...pr, open }] }: each step's linked pull requests, for blockers and conflicts. */
export function prsByStep(plan, pulls) {
  const out = Object.create(null);
  for (const s of (plan && plan.steps) || []) {
    const mine = [];
    for (const p of Array.isArray(s && s.prs) ? s.prs : []) {
      const repo = p && typeof p.repo === 'string' ? byRepo(pulls, p.repo) : null;
      const pr = repo && Array.isArray(repo.items) ? repo.items.find((x) => x.number === p.number) : null;
      if (pr) mine.push({ ...pr, open: pr.state === 'open' });
    }
    if (mine.length) out[s.id] = mine;
  }
  return out;
}

// A merge approval for each stack whose root is open, not a draft, and based on main; the stack's other open
// pull requests ride inside it, since they merge into their base, not into main.
function mergeApprovals(pulls) {
  const out = [];
  for (const [repo, got] of Object.entries(pulls)) {
    const byNumber = new Map(got.items.map((p) => [p.number, p]));
    for (const st of got.stacks) {
      const root = byNumber.get(st.root);
      if (!root || root.state !== 'open' || root.draft || root.base !== DEFAULT_BRANCH) continue;
      const children = st.members.slice(1).map((n) => byNumber.get(n)).filter((p) => p && p.state === 'open');
      const parentOf = (p) => { const up = st.members.map((n) => byNumber.get(n)).find((x) => x && x.head && x.head === p.base && x.number !== p.number); return up ? up.number : null; };
      out.push({
        kind: 'merge', id: prKey(repo, root.number), repo, number: root.number, title: root.title, url: root.url,
        checks: root.checks, review: root.review, stackedOn: null, opened: root.opened, steps: st.steps,
        stacked: children.map((p) => ({
          number: p.number, title: p.title, url: p.url, checks: p.checks, review: p.review, draft: p.draft, stackedOn: parentOf(p),
          steps: p.steps,
        })),
      });
    }
  }
  return out;
}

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
 * prs (in): { [repo]: { status, message?, items: Pr[] } }, as the hub last read them from GitHub (github.mjs).
 * Payload = { project: { name, root, person, timeZone, assistant }, today, plan, progress, approvals, blockers,
 *             outside, problems, prs, events, documents, mapIds }
 * The rulings are plan.rulings. mapIds: { "<reference as the plan writes it>": "<map card id>" | null }.
 * prs (out): pullRequests() above. events: [{ kind: 'ruling', id, on: 'YYYY-MM-DD', label }], for the strip.
 * Approvals are first { kind: 'decision', ...question, draft, diff, conflicts, problems } (problems are the changes
 * that no longer apply to the current plan; Approve would refuse them), then { kind: 'merge', id: 'owner/name#12',
 * repo, number, title, url, checks, review, stackedOn: null, opened, steps, stacked: [{ number, title, url, checks,
 * review, draft, stackedOn, steps }] }.
 */
export async function computeProject(name, { map = null, prs = {}, documents = [] } = {}, env = process.env) {
  const { settings, plan, questions, problems, outside } = await readRecord(name, env);
  const timeZone = settings.timeZone || DEFAULT_ZONE;
  const stuckDays = Number.isFinite(settings.stuckDays) ? settings.stuckDays : DEFAULT_STUCK;
  const today = dateIn(timeZone);
  const at = new Date().toISOString();
  const pulls = pullRequests(settings, prs, plan, timeZone);
  const linked = prsByStep(plan, pulls);
  const localDate = (iso) => { const t = new Date(iso); return typeof iso === 'string' && !Number.isNaN(t.getTime()) ? dateIn(timeZone, t) : null; };

  const decisions = questions.map((q) => {
    const applied = applyChanges(plan, q.changes, { by: settings.person, at });
    const draft = applied.plan;
    const conflicts = findConflicts({
      ratified: plan, draft, map, prs: linked, today,
      otherQuestions: questions.filter((x) => x.id !== q.id).map((x) => ({ id: x.id, touchedIds: touchedBy(x) })),
    });
    return { kind: 'decision', ...q, draft, diff: diffPlans(plan, draft), conflicts, problems: applied.problems };
  });
  const approvals = [...decisions, ...mergeApprovals(pulls)];
  const events = (plan.rulings || []).filter((r) => r && localDate(r.at))
    .map((r) => ({ kind: 'ruling', id: r.id, on: localDate(r.at), label: String(r.question || '') }));

  return {
    project: { name, root: settings.root, person: settings.person, timeZone, assistant: settings.assistant },
    today,
    plan,
    progress: progressOf(plan),
    approvals,
    blockers: findBlockers({ plan, prs: linked, openQuestions: questions, today, stuckDays, timeZone }),
    outside,
    problems,
    prs: pulls,
    events,
    documents,
    mapIds: mapIdsOf([plan, ...decisions.map((a) => a.draft)], map),
  };
}
