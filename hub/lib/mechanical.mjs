// @ts-check
// The status rules of Check the PRs (step t21): what a step's pull requests say becomes its status, a note, a
// headline and the time of the event that gave it, and a step moves only when that event is newer than whatever set
// its status last (newest wins, judged by full times). Pure: the pull requests come already read (github.mjs), and
// what the hub saw of them before comes from its record (.seen.json, record.mjs).
import { stepPrs, statusOf, today } from './plan.mjs';
import { verdictOf } from './github.mjs';
/** @typedef {import('../types.js').PrView} PrView */
/** @typedef {import('../types.js').Seen} Seen */
/** @typedef {import('../types.js').SeenEntry} SeenEntry */
/** @typedef {import('../types.js').SeenInput} SeenInput */
/** @typedef {import('../types.js').Signal} Signal */
/** @typedef {import('../types.js').Move} Move */
/** @typedef {import('../types.js').Plan} Plan */
/** @typedef {import('../types.js').Status} Status */

/**
 * The key a pull request has in Seen: "owner/name#12", the repository in lower case.
 * @param {{ repo: string, number: number }} p
 * @returns {string}
 */
export const seenKey = (p) => `${p.repo.toLowerCase()}#${p.number}`;
/** @param {Moment | null | undefined} a @param {Moment | null | undefined} b */
const later = (a, b) => (!a ? b || null : !b ? a : Date.parse(a) >= Date.parse(b) ? a : b);
/** @typedef {import('../types.js').Moment} Moment */

/**
 * noteSeen(seen, prs, now) -> a new Seen: what the hub saw of each open pull request. Every time is the earliest the
 * event could have been, so an unknown time never beats a status set by hand after it: a pull request seen for the
 * first time is in its draft state since it opened; a change of draft state happened after the read before this
 * one (checked); and a press that reads its latest commit not yet clean (look) bounds when CodeRabbit's clean
 * summary of that commit came. With began (when the read that gave prs began), a pull request the hub noted after
 * that is left as noted: the read is older than what the hub knows.
 * @param {Seen} seen
 * @param {SeenInput[]} prs
 * @param {Moment} now
 * @param {Moment} [began]
 * @returns {Seen}
 */
export function noteSeen(seen, prs, now, began) {
  /** @type {Seen} */
  const out = { ...seen };
  for (const p of prs) {
    if (p.state !== 'open') continue;
    const key = seenKey(p);
    const had = out[key];
    if (began && isNewer(had, began)) continue;
    /** @type {SeenEntry} */
    const next = !had ? { draft: p.draft, at: p.opened || now } : had.draft !== p.draft ? { ...had, draft: p.draft, at: had.checked || had.at } : { ...had };
    delete next.clean; // kept by builds before the review of PR 33; never read
    next.checked = now;
    const s = p.summary;
    if (p.head && !(s && s.clean && s.commit === p.head)) next.look = { commit: p.head, at: now };
    out[key] = next;
  }
  return out;
}

/**
 * isNewer(entry, began) -> whether the hub noted a pull request after a read that began then.
 * @param {SeenEntry | undefined} entry
 * @param {Moment} began
 * @returns {boolean}
 */
export function isNewer(entry, began) {
  return !!(entry && entry.checked && Date.parse(entry.checked) > Date.parse(began));
}

/**
 * prSignal(view, seen) -> what one pull request says, or null for one closed without merging.
 * @param {PrView} view
 * @param {Seen} seen
 * @returns {Signal | null}
 */
export function prSignal(view, seen) {
  const pr = { repo: view.repo, number: view.number };
  const n = `PR #${view.number}`;
  /** @param {Status} status @param {string} note @param {Moment} at @param {string} [headline] */
  const say = (status, note, at, headline = note) => ({ status, note, headline, at, pr });
  if (view.merged) return view.closed ? say('done', `${n} merged`, view.closed) : null;
  if (view.state !== 'open') return null;
  const had = seen[seenKey(view)];
  const opened = view.opened || '';
  if (view.draft) {
    const back = had && had.draft && had.at !== opened;
    return say('in work', back ? `${n} back to a draft` : `${n} open as a draft`, back ? had.at : opened);
  }
  const v = verdictOf(view);
  if (v.kind === 'comments') return say('in work', v.count === null ? `${n}: CodeRabbit asked for changes` : `${n}: CodeRabbit left ${v.count} comment${v.count === 1 ? '' : 's'}`, v.at);
  // out of draft since then, at the earliest; a newer commit counts from when it was made
  const out = later(had && !had.draft ? had.at : opened, view.headAt) || opened;
  if (v.kind === 'clean' && v.commit === view.head) {
    // a clean summary has no time of its own: the earliest it could be is the later of its commit and a press that
    // saw that commit not yet clean
    // and never before it left draft last: a clean review from before a draft cycle counts from then
    const at = later(v.at || later(view.headAt, had && had.look && had.look.commit === view.head ? had.look.at : null), out) || out;
    return say('waiting on you', `CodeRabbit found nothing on ${view.head.slice(0, 7)}`, at, `${n} ready to merge`);
  }
  return say('in review', `${n} out of draft`, out);
}

/** In the order a step takes them: work still to do first. */
const ORDER = /** @type {const} */ (['in work', 'in review']);
/**
 * stepSignal(signals) -> what a step's pull requests say together: in work if any is, else in review if any is,
 * else waiting on you if any is (every open one is ready), else done (all merged). The newest event among those
 * giving it; its note names that pull request, and "and N more" the others.
 * @param {Array<Signal | null>} signals
 * @returns {Signal | null}
 */
export function stepSignal(signals) {
  const got = /** @type {Signal[]} */ (signals.filter(Boolean));
  if (!got.length) return null;
  const status = ORDER.find((s) => got.some((g) => g.status === s)) || (got.some((g) => g.status === 'waiting on you') ? 'waiting on you' : 'done');
  const same = got.filter((g) => g.status === status);
  const top = same.reduce((a, b) => (Date.parse(b.at) > Date.parse(a.at) ? b : a));
  const more = same.length > 1 ? ` and ${same.length - 1} more` : '';
  return { ...top, note: top.note + more, headline: (top.headline + more).slice(0, 120) };
}

/**
 * The moment 00:00 starts on day in the time zone.
 * @param {string} day
 * @param {string} timeZone
 * @returns {number}
 */
function midnight(day, timeZone) {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  /** @param {number} t the zone's offset at t, in milliseconds */
  const offset = (t) => {
    const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second)) - t;
  };
  const guess = Date.parse(`${day}T00:00:00Z`);
  return guess - offset(guess - offset(guess));
}

/**
 * planMoves({ plan, views, seen, timeZone, unread }) -> the steps the press moves: those with pull requests whose
 * status and note differ from what they say, and whose event is strictly later than what set the step's status last
 * (a step with no stamp counts as set by hand at 00:00 on the day of its last entry; one with no history, never
 * set). A step with a pull request that was not read (in unread, or simply missing from views) is left alone.
 * @param {{ plan: Partial<Plan>, views: PrView[], seen: Seen, timeZone: string, unread?: string[] }} input
 * @returns {Move[]}
 */
export function planMoves({ plan, views, seen, timeZone, unread = [] }) {
  const byKey = new Map(views.map((v) => [seenKey(v), v]));
  const notRead = new Set(unread.map((k) => k.toLowerCase()));
  /** @type {Move[]} */
  const out = [];
  for (const s of plan.steps || []) {
    const keys = stepPrs(s).map(seenKey);
    if (keys.some((k) => notRead.has(k) || !byKey.has(k))) continue;
    const mine = keys.map((k) => /** @type {PrView} */ (byKey.get(k)));
    const signals = mine.map((v) => prSignal(v, seen));
    let sig = stepSignal(signals);
    if (!sig) continue;
    // a step the hub set from one pull request moves when that pull request does something newer, even when another
    // now gives the step its status (it merged, say): that newer event is the move's time. A step set by hand is
    // timed only by the pull requests giving its new status, so another's event never beats the hand status.
    const by = s.set && s.set.by === 'pr' && s.set.pr ? seenKey(s.set.pr) : '';
    const from = by ? signals.find((g) => g && seenKey(g.pr) === by) : null;
    if (from && Date.parse(from.at) > Date.parse(sig.at)) sig = { ...sig, at: from.at };
    const now = statusOf(s);
    if (now.status === sig.status && now.note === sig.note) continue;
    // a step already done says all a merge would: its own note stays (a status logged before the hub stamped
    // statuses would otherwise be re-noted on the first press)
    if (now.status === 'done' && sig.status === 'done') continue;
    const days = Object.keys(s.history || {}).sort();
    const since = s.set ? Date.parse(s.set.at) : days.length ? midnight(/** @type {string} */ (days.at(-1)), timeZone) : -Infinity;
    if (!(Date.parse(sig.at) > since)) continue;
    out.push({ step: s.id, status: sig.status, note: sig.note, headline: sig.headline, at: sig.at, day: today(timeZone, new Date(sig.at)), pr: sig.pr });
  }
  return out;
}
