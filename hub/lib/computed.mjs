// @ts-check
// The payload a project's page receives: the record as read, plus what the hub works out from it
// (progress, each open question as a draft with its diff and conflicts, blockers, the pull requests grouped into
// stacks, a merge approval for each open one into main, the dated events, and the strip under the map for any range
// of days). Reads only.
import { readRecord, waitsForChoice, blockState } from './record.mjs';
import { applyChanges, diffPlans, validatePlan, progress as progressOf, today as dateIn } from './plan.mjs';
import { findConflicts } from './conflicts.mjs';
import { findBlockers } from './blockers.mjs';
import { repoNames, stacks as stacksOf, sameRepo, DEFAULT_BRANCH } from './github.mjs';
import { readPairing } from './pairing.mjs';
import { readPreferences } from './preferences.mjs';
/** @typedef {import('../types.js').DocReader} DocReader */
/** @typedef {import('./state.mjs').Env} Env */
/** @typedef {import('../types.js').Settings} Settings */
/** @typedef {import('../types.js').Plan} Plan */
/** @typedef {import('../types.js').Payload} Payload */
/** @typedef {import('../types.js').PrsHeld} PrsHeld */
/** @typedef {import('../types.js').RepoPrs} RepoPrs */
/** @typedef {import('../types.js').PrItem} PrItem */
/** @typedef {import('../types.js').LinkedPr} LinkedPr */
/** @typedef {import('../types.js').MergeApproval} MergeApproval */
/** @typedef {import('../types.js').DecisionApproval} DecisionApproval */
/** @typedef {import('../types.js').Strip} Strip */
/** @typedef {import('../types.js').StripBar} StripBar */
/** @typedef {import('../types.js').StripEvent} StripEvent */
/** @typedef {import('../types.js').Question} Question */
/** @typedef {import('../types.js').Choice} Choice */
/** @typedef {import('../types.js').ChoiceCard} ChoiceCard */
/** @typedef {import('../types.js').OptionCard} OptionCard */
/** @typedef {import('../types.js').MapLookup} MapLookup */
/** @typedef {import('../types.js').DocListed} DocListed */
/** What the strip is drawn from: a payload's pull requests, blockers, events and today. @typedef {Partial<Pick<Payload, 'today' | 'prs' | 'blockers' | 'events'>>} StripSource */

const DEFAULT_ZONE = 'America/Chicago';
const DEFAULT_STUCK = 3;
/**
 * @param {string} repo
 * @param {number} number
 */
const prKey = (repo, number) => `${repo}#${number}`;
// repository names are matched whatever their capitals (a step's prs, hub.json's repos and gh's answers)
/**
 * @param {string} repo
 * @param {number} number
 */
const linkKey = (repo, number) => `${String(repo).toLowerCase()}#${number}`;
/**
 * The value under the key that names the same repository as repo, capitals aside.
 * @template V
 * @param {Record<string, V> | null | undefined} obj
 * @param {string} repo
 * @returns {V | null}
 */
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
 * @param {Partial<Pick<Settings, 'repos'>>} settings
 * @param {PrsHeld | null | undefined} prs
 * @param {Partial<Plan> | null | undefined} plan
 * @param {string} timeZone
 * @returns {Record<string, RepoPrs>}
 */
export function pullRequests(settings, prs, plan, timeZone) {
  /** @param {unknown} iso */
  const localDate = (iso) => { if (typeof iso !== 'string') return null; const t = new Date(iso); return Number.isNaN(t.getTime()) ? null : dateIn(timeZone, t); };
  /** @type {Map<string, string[]>} */
  const linked = new Map(); // "repo#n" -> [step ids]
  for (const s of (plan && plan.steps) || []) {
    for (const p of Array.isArray(s && s.prs) ? s.prs || [] : []) {
      if (!p || typeof p.repo !== 'string' || !Number.isInteger(p.number)) continue;
      const k = linkKey(p.repo, p.number);
      const ids = linked.get(k) || [];
      linked.set(k, ids);
      if (!ids.includes(s.id)) ids.push(s.id);
    }
  }
  /** @type {Record<string, RepoPrs>} */
  const out = Object.create(null); // a repository named like "__proto__" is a key like any other
  for (const repo of repoNames(settings)) {
    const found = byRepo(prs, repo);
    const got = found && typeof found === 'object' ? found : null;
    if (!got) { out[repo] = { status: 'reading', items: [], stacks: [] }; continue; }
    /** @type {PrItem[]} */
    const items = (Array.isArray(got.items) ? got.items : []).map((p) => ({ ...p, openedOn: localDate(p.opened), closedOn: localDate(p.closed), steps: linked.get(linkKey(repo, p.number)) || [] }));
    const byNumber = new Map(items.map((p) => [p.number, p]));
    const stacks = stacksOf(items).map((st) => ({ ...st, steps: [...new Set(st.members.flatMap((n) => (byNumber.get(n) || { steps: [] }).steps))] }));
    out[repo] = { status: got.status, ...(got.message ? { message: got.message } : {}), ...(got.limited === true ? { limited: true, limit: got.limit } : {}), items, stacks };
  }
  return out;
}

/**
 * prsByStep(plan, pullRequests) -> { [stepId]: [{ ...pr, open }] }: each step's linked pull requests, for blockers and conflicts.
 * @param {Partial<Plan> | null | undefined} plan
 * @param {Record<string, RepoPrs>} pulls
 * @returns {Record<string, LinkedPr[]>}
 */
export function prsByStep(plan, pulls) {
  /** @type {Record<string, LinkedPr[]>} */
  const out = Object.create(null);
  for (const s of (plan && plan.steps) || []) {
    /** @type {LinkedPr[]} */
    const mine = [];
    for (const p of Array.isArray(s && s.prs) ? s.prs || [] : []) {
      const repo = p && typeof p.repo === 'string' ? byRepo(pulls, p.repo) : null;
      const pr = repo && Array.isArray(repo.items) ? repo.items.find((x) => x.number === p.number) : null;
      if (pr) mine.push({ ...pr, open: pr.state === 'open' });
    }
    if (mine.length) out[s.id] = mine;
  }
  return out;
}

/**
 * A merge approval for each stack whose root is open, not a draft, and based on main; the stack's other open
 * pull requests ride inside it, since they merge into their base, not into main.
 * @param {Record<string, RepoPrs>} pulls
 * @returns {MergeApproval[]}
 */
function mergeApprovals(pulls) {
  /** @type {MergeApproval[]} */
  const out = [];
  for (const [repo, got] of Object.entries(pulls)) {
    const byNumber = new Map(got.items.map((p) => [p.number, p]));
    for (const st of got.stacks) {
      const root = byNumber.get(st.root);
      if (!root || root.state !== 'open' || root.draft || root.base !== DEFAULT_BRANCH) continue;
      const children = st.members.slice(1).map((n) => byNumber.get(n)).filter(/** @returns {p is PrItem} */ (p) => !!p && p.state === 'open');
      /** @param {PrItem} p */
      // among the members on its base branch, the open one, else the newest, as stacks() picks; as there, a fork's
      // branch, or main, is never a base
      const parentOf = (p) => {
        const ups = st.members.map((n) => byNumber.get(n)).filter(/** @returns {x is PrItem} */ (x) => !!x && !!x.head && x.head !== DEFAULT_BRANCH && !x.cross && x.head === p.base && x.number !== p.number);
        const up = ups.reduce(/** @param {PrItem | null} a @param {PrItem} b */ (a, b) => (!a || (b.state === 'open') > (a.state === 'open') || ((b.state === 'open') === (a.state === 'open') && b.number > a.number) ? b : a), null);
        return up ? up.number : null;
      };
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
/** @type {(v: string | null) => v is string} */
const isSome = (v) => !!v;
/** @param {string} d */
const dayAt = (d) => Date.parse(d + 'T00:00:00Z');
/**
 * isDay(d): a real calendar date written YYYY-MM-DD (not 2026-02-30).
 * @param {unknown} d
 * @returns {d is string}
 */
export const isDay = (d) => typeof d === 'string' && DATE_RE.test(d) && !Number.isNaN(dayAt(d)) && new Date(dayAt(d)).toISOString().slice(0, 10) === d;
/**
 * addDays('YYYY-MM-DD', n) -> the date n days later (earlier when n < 0).
 * @param {string} d
 * @param {number} n
 * @returns {string}
 */
export const addDays = (d, n) => new Date(dayAt(d) + n * DAY).toISOString().slice(0, 10);
/**
 * @param {string} first
 * @param {string} d
 */
const daysFrom = (first, d) => Math.round((dayAt(d) - dayAt(first)) / DAY);
/**
 * a pull request's day in the project's time zone (openedOn, closedOn); a bare moment is cut to its day
 * @param {unknown} local
 * @param {unknown} iso
 * @returns {string | null}
 */
const dayOf = (local, iso) => (isDay(local) ? local : typeof iso === 'string' && isDay(iso.slice(0, 10)) ? iso.slice(0, 10) : null);

/**
 * defaultRange(today) -> { from, to }: the 14 days ending today.
 * @param {string} today
 * @returns {{ from: string, to: string }}
 */
export const defaultRange = (today) => ({ from: addDays(today, -(STRIP_DAYS - 1)), to: today });

/**
 * rangeProblem(from, to, today) -> null, or what is wrong with the range in plain words: both days written
 * YYYY-MM-DD, the first on or before the last, the last at most today, 1 to 182 days.
 * @param {unknown} from
 * @param {unknown} to
 * @param {unknown} today
 * @returns {string | null}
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

/**
 * stripDays(from, to) -> every date YYYY-MM-DD from the first to the last, both in.
 * @param {unknown} from
 * @param {unknown} to
 * @returns {string[]}
 */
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
 * @param {StripSource | null | undefined} payload
 * @param {string} from
 * @param {string} to
 * @returns {StripBar[]}
 */
export function stripBars(payload, from, to) {
  const days = stripDays(from, to);
  if (!days.length) return [];
  const last = days.length - 1;
  const today = payload && isDay(payload.today) ? payload.today : to;
  /**
   * @template T
   * @param {T[] | null | undefined} v
   * @returns {T[]}
   */
  const list = (v) => (Array.isArray(v) ? v : []);
  const blockers = list(payload && payload.blockers);
  /** @type {Record<string, RepoPrs>} */
  const prs = payload && payload.prs && typeof payload.prs === 'object' ? payload.prs : {};
  /** @type {StripBar[]} */
  const out = [];
  for (const repo of Object.keys(prs)) {
    const got = prs[repo];
    if (!got || typeof got !== 'object') continue;
    const byNumber = new Map(list(got.items).filter((p) => p && typeof p === 'object').map((p) => [p.number, p]));
    for (const st of list(got.stacks)) {
      const members = list(st && st.members).map((n) => byNumber.get(n)).filter(/** @returns {p is PrItem} */ (p) => !!p);
      const opens = members.map((p) => dayOf(p.openedOn, p.opened)).filter(isSome).sort();
      if (!opens.length) continue;
      const open = members.some((p) => p.state === 'open');
      const closes = members.map((p) => dayOf(p.closedOn, p.closed)).filter(isSome).sort();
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
 * @param {StripSource | null | undefined} payload
 * @param {string} from
 * @param {string} to
 * @returns {Strip}
 */
export function stripRange(payload, from, to) {
  const days = stripDays(from, to);
  const events = payload && payload.events;
  const rulings = (Array.isArray(events) ? events : []).filter((e) => e && isDay(e.on) && e.on >= from && e.on <= to);
  return { from, to, days, bars: stripBars(payload, from, to), rulings };
}

/**
 * The goal and step ids a question's changes name.
 * @param {Question} q
 * @returns {string[]}
 */
const touchedBy = (q) => [...new Set((q.changes || []).filter((c) => c && (c.kind === 'goal' || c.kind === 'step') && typeof c.id === 'string').map((c) => c.id))];
/**
 * The goal and step ids a choice's options name, any of them.
 * @param {Choice} c
 * @returns {string[]}
 */
const touchedByChoice = (c) => [...new Set((c.options || []).flatMap((o) => touchedBy(/** @type {Question} */ ({ changes: o.changes }))))];

// Each reference a goal or step touches, in the plan and in every draft, as the map's card id (null when there is
// nothing on the map by that name, or no map yet). The page draws from these ids and never reads map paths itself.
/**
 * @param {Plan[]} plans
 * @param {MapLookup | null} map
 * @param {string[]} [more] other references to look up (what documents are about), goal and step ids left out
 * @returns {Record<string, string | null>}
 */
function mapIdsOf(plans, map, more = []) {
  /** @type {Record<string, string | null>} */
  const out = Object.create(null); // a reference named "__proto__" is a key like any other
  /** @param {unknown} ref */
  const look = (ref) => {
    if (typeof ref !== 'string' || Object.hasOwn(out, ref)) return;
    let id = null;
    try { id = map ? map.resolve(ref) : null; } catch { id = null; }
    out[ref] = typeof id === 'string' ? id : null;
  };
  /** @type {Set<string>} */
  const itemIds = new Set();
  for (const plan of plans) {
    for (const item of [...((plan && plan.goals) || []), ...((plan && plan.steps) || [])]) {
      if (item && typeof item.id === 'string') itemIds.add(item.id);
      const touches = item && item.touches;
      for (const ref of Array.isArray(touches) ? touches : []) look(ref);
    }
  }
  for (const ref of more) if (!itemIds.has(ref)) look(ref);
  return out;
}

/**
 * computeProject(name, { map, prs, documents }, env) -> Promise<Payload> without map (the hub adds whether there is one)
 * prs (in): { [repo]: { status, message?, items: Pr[] } }, as the hub last read them from GitHub (github.mjs).
 * Payload = { project: { name, root, person, timeZone, assistant }, today, plan, progress, approvals, blockers,
 *             outside, problems, prs, events, strip, documents, mapIds }
 * The rulings are plan.rulings. mapIds: { "<reference as the plan writes it>": "<map card id>" | null }.
 * prs (out): pullRequests() above. events: [{ kind: 'ruling'|'report', id, on: 'YYYY-MM-DD', label }], for the strip:
 * each ruling on its local day, and each report (not the project's own docs) on its date.
 * documents (in and out): the project's documents as listed (documents.mjs metaOf, with each one's key and path), newest first; what they are
 * about is looked up on the map too, in mapIds.
 * strip: stripRange() for the default range, the 14 days ending today (other ranges come from the hub's strip route).
 * Approvals are first { kind: 'decision', ...question, draft, diff, conflicts, problems } (problems are the changes
 * that no longer apply to the current plan, or what they would break in it, or why the question cannot be drawn;
 * Approve would refuse them), then { kind: 'merge', id: 'owner/name#12',
 * repo, number, title, url, checks, review, stackedOn: null, opened, steps, stacked: [{ number, title, url, checks,
 * review, draft, stackedOn, steps }] }.
 * @param {string} name
 * @param {{ map?: MapLookup | null, prs?: PrsHeld, documents?: DocListed[], docs?: DocReader | null }} [inputs] docs reads a document's choice's passage again, to say whether it changed
 * @param {Env} [env]
 * @returns {Promise<Omit<Payload, 'map'>>}
 */
export async function computeProject(name, { map = null, prs = {}, documents = [], docs = null } = {}, env = process.env) {
  const { settings, plan, questions, choices, problems, outside } = await readRecord(name, env);
  const timeZone = settings.timeZone || DEFAULT_ZONE;
  const stuckDays = Number.isFinite(settings.stuckDays) ? settings.stuckDays : DEFAULT_STUCK;
  const today = dateIn(timeZone);
  const at = new Date().toISOString();
  const pulls = pullRequests(settings, prs, plan, timeZone);
  const linked = prsByStep(plan, pulls);
  /** @param {unknown} iso */
  const localDate = (iso) => { if (typeof iso !== 'string') return null; const t = new Date(iso); return Number.isNaN(t.getTime()) ? null : dateIn(timeZone, t); };

  // every open question and choice, with the goals and steps it changes: two that change the same one overlap
  const open = [...questions.map((x) => ({ id: x.id, touchedIds: touchedBy(x) })), ...choices.map((x) => ({ id: x.id, touchedIds: touchedByChoice(x) }))];
  /** @param {string} id */
  const othersThan = (id) => open.filter((x) => x.id !== id);
  /** @type {DecisionApproval[]} */
  const decisions = questions.map((q) => {
    // one question that cannot be drawn (written past askQuestion) is a card with a problem, and Decline still works
    try {
      const applied = applyChanges(plan, q.changes, { by: settings.person, at });
      const draft = applied.plan;
      const conflicts = findConflicts({ ratified: plan, draft, map, prs: linked, today, otherQuestions: othersThan(q.id) });
      const waits = waitsForChoice(q, plan);
      return /** @type {DecisionApproval} */ ({ kind: 'decision', ...q, draft, diff: diffPlans(plan, draft), conflicts, problems: [...(waits ? [waits] : []), ...applied.problems, ...validatePlan(draft)] });
    } catch (e) {
      return /** @type {DecisionApproval} */ ({ kind: 'decision', ...q, draft: plan, diff: { added: [], changed: [], removed: [] }, conflicts: [], problems: [`This question cannot be shown on the plan: ${e instanceof Error ? e.message : String(e)}`] });
    }
  });
  const approvals = [...decisions, ...mergeApprovals(pulls)];
  /** @type {ChoiceCard[]} */
  const choiceCards = choices.map((c) => {
    const others = othersThan(c.id);
    const mine = new Set(touchedByChoice(c));
    const overlaps = others.map((x) => ({ question: x.id, ids: x.touchedIds.filter((t) => mine.has(t)) })).filter((x) => x.ids.length);
    const options = c.options.map((o) => {
      // an option that cannot be drawn is shown with its problem; Pick refuses it then
      try {
        const applied = applyChanges(plan, o.changes, { by: settings.person, at });
        const draft = applied.plan;
        // its overlaps are said once, at the top of the choice, not again under each option
        const conflicts = findConflicts({ ratified: plan, draft, map, prs: linked, today, otherQuestions: [] });
        return /** @type {OptionCard} */ ({ ...o, draft, diff: diffPlans(plan, draft), conflicts, problems: [...applied.problems, ...validatePlan(draft)] });
      } catch (e) {
        return /** @type {OptionCard} */ ({ ...o, draft: plan, diff: { added: [], changed: [], removed: [] }, conflicts: [], problems: [`This option cannot be shown on the plan: ${e instanceof Error ? e.message : String(e)}`] });
      }
    });
    const { source, ...rest } = c;
    if (!source) return { ...rest, options, overlaps };
    // a document's choice: its title as listed, and whether its passage still reads as offered (no reader: as offered)
    const listed = documents.find((d) => d && d.id === source.document);
    const read = docs ? docs.read(source.document) : null;
    const title = (listed && listed.title) || (read && read.title) || source.document;
    return { ...rest, options, overlaps, source: { document: source.document, block: source.block, title, state: docs ? blockState(c, docs) : 'same' } };
  });
  /** @type {StripEvent[]} */
  const events = [];
  for (const r of plan.rulings || []) {
    const on = r ? localDate(r.at) : null;
    if (on) events.push({ kind: 'ruling', id: r.id, on, label: String(r.question || '') });
  }
  for (const d of documents) if (d && d.source === 'report' && d.date) events.push({ kind: 'report', id: d.id, on: d.date, label: d.title });

  const base = {
    project: { name, root: settings.root, person: settings.person, timeZone },
    today,
    plan,
    progress: progressOf(plan),
    approvals,
    choices: choiceCards,
    blockers: findBlockers({ plan, prs: linked, openQuestions: questions, today, stuckDays, timeZone }),
    outside,
    problems,
    prs: pulls,
    events,
  };
  const { from, to } = defaultRange(today);
  // the strip is the default range's, drawn from the payload's own pull requests, blockers and events
  return { ...base, strip: stripRange(base, from, to), documents, pairing: readPairing(name, env), preferences: readPreferences(env), mapIds: mapIdsOf([plan, ...decisions.map((a) => a.draft), ...choiceCards.flatMap((c) => c.options.map((o) => o.draft))], map, documents.flatMap((d) => (d && Array.isArray(d.about) ? d.about : []))) };
}
