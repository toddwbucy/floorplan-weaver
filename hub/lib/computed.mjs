// The payload a project's page receives: the record as read, plus what the hub works out from it
// (progress, each open question as a draft with its diff and conflicts, blockers, the pull requests grouped into
// stacks, a merge approval for each open one into main, the dated events, and the strip under the map for any range
// of days). Reads only.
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
 * pullRequests(settings, prs, plan, timeZone) -> { [repo]: { status, message?, limited?, limit?, items, stacks } }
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
    out[repo] = { status: got.status, ...(got.message ? { message: got.message } : {}), ...(got.limited === true ? { limited: true, limit: got.limit } : {}), items, stacks };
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

// ---------- the strip: days across, a bar per stack of pull requests, the rulings on their days ----------
/** The strip's default range is the 14 days ending today; a range is 1 to 182 days. */
export const STRIP_DAYS = 14;
export const STRIP_MAX_DAYS = 182;
const DAY = 86400000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const dayAt = (d) => Date.parse(d + 'T00:00:00Z');
/** isDay(d): a real calendar date written YYYY-MM-DD (not 2026-02-30). */
export const isDay = (d) => typeof d === 'string' && DATE_RE.test(d) && !Number.isNaN(dayAt(d)) && new Date(dayAt(d)).toISOString().slice(0, 10) === d;
/** addDays('YYYY-MM-DD', n) -> the date n days later (earlier when n < 0). */
export const addDays = (d, n) => new Date(dayAt(d) + n * DAY).toISOString().slice(0, 10);
const daysFrom = (first, d) => Math.round((dayAt(d) - dayAt(first)) / DAY);
// a pull request's day in the project's time zone (openedOn, closedOn); a bare moment is cut to its day
const dayOf = (local, iso) => (isDay(local) ? local : typeof iso === 'string' && isDay(iso.slice(0, 10)) ? iso.slice(0, 10) : null);

/** defaultRange(today) -> { from, to }: the 14 days ending today. */
export const defaultRange = (today) => ({ from: addDays(today, -(STRIP_DAYS - 1)), to: today });

/**
 * rangeProblem(from, to, today) -> null, or what is wrong with the range in plain words: both days written
 * YYYY-MM-DD, the first on or before the last, the last at most today, 1 to 182 days.
 */
export function rangeProblem(from, to, today) {
  if (!isDay(from)) return 'The first day is not a date written YYYY-MM-DD.';
  if (!isDay(to)) return 'The last day is not a date written YYYY-MM-DD.';
  if (from > to) return 'The first day comes after the last day.';
  if (isDay(today) && to > today) return `The last day is after today, ${today}.`;
  const days = daysFrom(from, to) + 1;
  if (days > STRIP_MAX_DAYS) return `A range can be at most ${STRIP_MAX_DAYS} days; this one is ${days} days.`;
  return null;
}

/** stripDays(from, to) -> every date YYYY-MM-DD from the first to the last, both in. */
export function stripDays(from, to) {
  if (!isDay(from) || !isDay(to) || from > to) return [];
  return Array.from({ length: daysFrom(from, to) + 1 }, (_, i) => addDays(from, i));
}

/**
 * stripBars(payload, from, to) -> [{ lane, root, startDay, endDay, blockedFrom, steps }]
 * One bar per stack of pull requests that shows in the range, lane by lane in the hub's order, from its first one's
 * opening to its last one's merge or close (to payload.today while one is open), cut at the range's ends. Days
 * count from 0, the range's first day. blockedFrom: for a stack still open, the day the first blocker on one of
 * its steps began to hold it up (the blocker's from, else since, else today), when that is inside the bar; or null.
 */
export function stripBars(payload, from, to) {
  const days = stripDays(from, to);
  if (!days.length) return [];
  const last = days.length - 1;
  const today = isDay(payload && payload.today) ? payload.today : to;
  const list = (v) => (Array.isArray(v) ? v : []);
  const blockers = list(payload && payload.blockers);
  const prs = payload && payload.prs && typeof payload.prs === 'object' ? payload.prs : {};
  const out = [];
  for (const repo of Object.keys(prs)) {
    const got = prs[repo];
    if (!got || typeof got !== 'object') continue;
    const byNumber = new Map(list(got.items).filter((p) => p && typeof p === 'object').map((p) => [p.number, p]));
    for (const st of list(got.stacks)) {
      const members = list(st && st.members).map((n) => byNumber.get(n)).filter(Boolean);
      const opens = members.map((p) => dayOf(p.openedOn, p.opened)).filter(Boolean).sort();
      if (!opens.length) continue;
      const open = members.some((p) => p.state === 'open');
      const closes = members.map((p) => dayOf(p.closedOn, p.closed)).filter(Boolean).sort();
      const end = open || !closes.length ? today : closes[closes.length - 1];
      const endDay = Math.min(last, daysFrom(from, end));
      let startDay = Math.max(0, daysFrom(from, opens[0]));
      if (endDay < 0 || startDay > last) continue;
      startDay = Math.min(startDay, endDay);
      const steps = list(st.steps).map(String);
      let blockedFrom = null;
      if (open) {
        const mine = blockers.filter((b) => b && steps.includes(b.step));
        if (mine.length) {
          const began = Math.min(...mine.map((b) => daysFrom(from, isDay(b.from) ? b.from : isDay(b.since) ? b.since : today)));
          if (began <= endDay) blockedFrom = Math.max(startDay, began);
        }
      }
      out.push({ lane: repo, root: st.root, startDay, endDay, blockedFrom, steps });
    }
  }
  return out;
}

/**
 * stripRange(payload, from, to) -> { from, to, days, bars, rulings }: the strip for a range, from a payload
 * (its prs, blockers, events and today). rulings are the payload's events on the range's days.
 */
export function stripRange(payload, from, to) {
  const days = stripDays(from, to);
  const rulings = (Array.isArray(payload && payload.events) ? payload.events : []).filter((e) => e && isDay(e.on) && e.on >= from && e.on <= to);
  return { from, to, days, bars: stripBars(payload, from, to), rulings };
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
 *             outside, problems, prs, events, strip, documents, mapIds }
 * The rulings are plan.rulings. mapIds: { "<reference as the plan writes it>": "<map card id>" | null }.
 * prs (out): pullRequests() above. events: [{ kind: 'ruling', id, on: 'YYYY-MM-DD', label }], for the strip.
 * strip: stripRange() for the default range, the 14 days ending today (other ranges come from the hub's strip route).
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

  const payload = {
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
    strip: null,
    documents,
    mapIds: mapIdsOf([plan, ...decisions.map((a) => a.draft)], map),
  };
  const { from, to } = defaultRange(today);
  payload.strip = stripRange(payload, from, to);
  return payload;
}
