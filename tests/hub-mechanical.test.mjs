// The status rules of Check the PRs (step t21): what a step's pull requests say, as a status, a note, a headline and
// the time of the event that gave it; and whether that moves the step (newest wins, judged by full times).
// Pure functions over pull requests already read: gh is never started here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prSignal, stepSignal, noteSeen, planMoves } from '../hub/lib/mechanical.mjs';

const TZ = 'America/Chicago';
const view = (o = {}) => ({ repo: 'o/shop', number: 12, state: 'open', draft: false, opened: '2026-12-09T15:00:00Z', closed: null, merged: false, head: 'b2', headAt: null, reviews: [], summary: null, ...o });
const review = (count, o = {}) => ({ at: '2026-12-10T16:00:00Z', commit: 'b2', state: 'COMMENTED', count, ...o });
const seenDraftOff = (at) => ({ 'o/shop#12': { draft: false, at } });
const step = (o = {}) => ({ id: 's1', goal: 'g1', title: 'Refunds', history: {}, prs: [{ repo: 'o/shop', number: 12 }], ...o });
const plan = (...steps) => ({ goals: [{ id: 'g1' }], steps, rulings: [] });

test('draft is in work, out of draft is in review, merged is done, closed unmerged leaves the step alone', () => {
  assert.deepEqual(prSignal(view({ draft: true }), {}), { status: 'in work', note: 'PR #12 open as a draft', headline: 'PR #12 open as a draft', at: '2026-12-09T15:00:00Z', pr: { repo: 'o/shop', number: 12 } });
  const out = prSignal(view(), seenDraftOff('2026-12-10T12:00:00Z'));
  assert.equal(out.status, 'in review');
  assert.equal(out.note, 'PR #12 out of draft');
  assert.equal(out.at, '2026-12-10T12:00:00Z');
  const merged = prSignal(view({ state: 'merged', merged: true, closed: '2026-12-11T09:00:00Z' }), {});
  assert.deepEqual([merged.status, merged.note, merged.at], ['done', 'PR #12 merged', '2026-12-11T09:00:00Z']);
  assert.equal(prSignal(view({ state: 'closed', closed: '2026-12-11T09:00:00Z' }), {}), null);
});

test('CodeRabbit comments put the step back in work, with how many', () => {
  const s = prSignal(view({ reviews: [review(3)] }), {});
  assert.deepEqual([s.status, s.note, s.at], ['in work', 'PR #12: CodeRabbit left 3 comments', '2026-12-10T16:00:00Z']);
  assert.equal(prSignal(view({ reviews: [review(1)] }), {}).note, 'PR #12: CodeRabbit left 1 comment');
  assert.equal(prSignal(view({ reviews: [review(null, { state: 'CHANGES_REQUESTED' })] }), {}).note, 'PR #12: CodeRabbit asked for changes');
});

test('ready to merge needs a clean verdict on the latest commit', () => {
  const ready = prSignal(view({ reviews: [review(0)] }), {});
  assert.deepEqual([ready.status, ready.headline, ready.note, ready.at], ['waiting on you', 'PR #12 ready to merge', 'CodeRabbit found nothing on b2', '2026-12-10T16:00:00Z']);
  // clean on an older commit: still in review
  const older = prSignal(view({ head: 'c3', reviews: [review(0)] }), seenDraftOff('2026-12-10T12:00:00Z'));
  assert.equal(older.status, 'in review');
  // a clean summary carries no time: it is timed by the earliest it could be, the later of its commit and a press
  // that saw that commit not yet clean (review of PR 33: a later read time would beat a hand status logged after it)
  const seen = { 'o/shop#12': { draft: false, at: '2026-12-09T15:00:00Z', look: { commit: 'b2', at: '2026-12-10T18:00:00Z' } } };
  const bySummary = prSignal(view({ summary: { commit: 'b2', clean: true }, headAt: '2026-12-10T08:00:00Z' }), seen);
  assert.deepEqual([bySummary.status, bySummary.at], ['waiting on you', '2026-12-10T18:00:00Z']);
  const later = prSignal(view({ summary: { commit: 'b2', clean: true }, headAt: '2026-12-10T08:00:00Z', reviews: [review(null, { at: '2026-12-10T19:00:00Z' })] }), seen);
  assert.equal(later.at, '2026-12-10T18:00:00Z', 'a review with no count is no verdict, and does not time one');
  const byCommit = prSignal(view({ summary: { commit: 'b2', clean: true }, headAt: '2026-12-10T08:00:00Z' }), {});
  assert.deepEqual([byCommit.status, byCommit.at], ['waiting on you', '2026-12-10T08:00:00Z'], 'never seen before: its commit\'s time');
  const lookOld = { 'o/shop#12': { draft: false, at: '2026-12-09T15:00:00Z', look: { commit: 'a1', at: '2026-12-10T18:00:00Z' } } };
  assert.equal(prSignal(view({ summary: { commit: 'b2', clean: true }, headAt: '2026-12-10T08:00:00Z' }), lookOld).at, '2026-12-10T08:00:00Z', 'a press on another commit does not count');
  // with no commit time either, the earliest it could be is when the pull request left draft
  assert.equal(prSignal(view({ summary: { commit: 'b2', clean: true } }), {}).at, '2026-12-09T15:00:00Z');
});

test('a clean summary first seen at a press never beats a hand status logged after its commit (review of PR 33)', () => {
  const s = step({ history: { '2026-12-10': 'in work (VM test first)' }, set: { at: '2026-12-10T15:00:00Z', by: 'hand' } });
  const v = view({ summary: { commit: 'b2', clean: true }, headAt: '2026-12-09T12:00:00Z' });
  const seen = noteSeen({}, [v], '2026-12-11T09:00:00Z');
  assert.deepEqual(planMoves({ plan: plan(s), views: [v], seen, timeZone: TZ }), []);
});

test('a push after "ready to merge" puts the step back in review, at the commit\'s time (review of PR 33)', () => {
  const s = step({ history: { '2026-12-10': 'waiting on you (CodeRabbit found nothing on b2)' }, headline: 'PR #12 ready to merge', set: { at: '2026-12-10T16:00:00Z', by: 'pr', pr: { repo: 'o/shop', number: 12 } } });
  const pushed = view({ head: 'c3', headAt: '2026-12-11T10:00:00Z', reviews: [review(0)] });
  const moves = planMoves({ plan: plan(s), views: [pushed], seen: seenDraftOff('2026-12-09T15:00:00Z'), timeZone: TZ });
  assert.deepEqual(moves.map((m) => [m.status, m.at]), [['in review', '2026-12-11T10:00:00Z']]);
});

test('a step with one pull request that could not be read is left alone, whatever its others say (review of PR 33)', () => {
  const two = step({ prs: [{ repo: 'o/shop', number: 12 }, { repo: 'o/shop', number: 13 }] });
  const merged = view({ state: 'merged', merged: true, closed: '2026-12-10T10:00:00Z' });
  assert.deepEqual(planMoves({ plan: plan(two), views: [merged], seen: {}, timeZone: TZ, unread: ['O/Shop#13'] }), []);
  // and one simply missing from what was read counts as unread
  assert.deepEqual(planMoves({ plan: plan(two), views: [merged], seen: {}, timeZone: TZ }), []);
  assert.equal(planMoves({ plan: plan(step()), views: [merged], seen: {}, timeZone: TZ }).length, 1);
});

test('a step with several pull requests takes in work first, then in review, waiting only when all are ready, done only when all merged', () => {
  const sig = (status, at, number) => ({ status, note: `PR #${number} x`, headline: `PR #${number} x`, at, pr: { repo: 'o/shop', number } });
  assert.equal(stepSignal([sig('done', '2026-12-10T10:00:00Z', 1), sig('in review', '2026-12-10T11:00:00Z', 2)]).status, 'in review');
  assert.equal(stepSignal([sig('waiting on you', '2026-12-10T10:00:00Z', 1), sig('in work', '2026-12-09T11:00:00Z', 2)]).status, 'in work');
  assert.equal(stepSignal([sig('waiting on you', '2026-12-10T10:00:00Z', 1), sig('done', '2026-12-09T11:00:00Z', 2)]).status, 'waiting on you');
  const two = stepSignal([sig('in review', '2026-12-10T10:00:00Z', 1), sig('in review', '2026-12-10T12:00:00Z', 2)]);
  assert.deepEqual([two.status, two.at, two.note, two.pr.number], ['in review', '2026-12-10T12:00:00Z', 'PR #2 x and 1 more', 2]);
  assert.equal(stepSignal([sig('done', '2026-12-10T10:00:00Z', 1), sig('done', '2026-12-11T10:00:00Z', 2)]).status, 'done');
  assert.equal(stepSignal([]), null);
});

test('a hand status after the event stays; a press for the same event again writes nothing', () => {
  const views = [view({ draft: true })];
  const handLater = step({ history: { '2026-12-10': 'in review' }, set: { at: '2026-12-10T12:00:00Z', by: 'hand' } });
  assert.deepEqual(planMoves({ plan: plan(handLater), views, seen: {}, timeZone: TZ }), []);
  const handEarlier = step({ history: { '2026-12-08': 'not started' }, set: { at: '2026-12-08T12:00:00Z', by: 'hand' } });
  const moves = planMoves({ plan: plan(handEarlier), views, seen: {}, timeZone: TZ });
  assert.deepEqual(moves, [{ step: 's1', status: 'in work', note: 'PR #12 open as a draft', headline: 'PR #12 open as a draft', at: '2026-12-09T15:00:00Z', day: '2026-12-09', pr: { repo: 'o/shop', number: 12 } }]);
  // after the press wrote it: the same event again changes nothing
  const written = step({ history: { '2026-12-09': 'in work (PR #12 open as a draft)' }, set: { at: '2026-12-09T15:00:00Z', by: 'pr', pr: { repo: 'o/shop', number: 12 } } });
  assert.deepEqual(planMoves({ plan: plan(written), views, seen: {}, timeZone: TZ }), []);
});

test('a step with no stamp counts as set by hand at 00:00 on its last day', () => {
  const s = step({ history: { '2026-12-07': 'in work' } });
  const at = (t) => planMoves({ plan: plan(s), views: [view({ draft: false, state: 'merged', merged: true, closed: t })], seen: {}, timeZone: TZ });
  assert.deepEqual(at('2026-12-07T05:59:00Z'), [], 'before midnight in Chicago (06:00 UTC)');
  assert.equal(at('2026-12-07T06:01:00Z').length, 1);
  // with no history at all, any event wins
  assert.equal(planMoves({ plan: plan(step({ history: {} })), views: [view({ draft: true, opened: '2020-01-01T00:00:00Z' })], seen: {}, timeZone: TZ }).length, 1);
});

test('a pull request never seen as a draft counts as opened out of draft', () => {
  const seen = noteSeen({}, [view()], '2026-12-11T10:00:00Z');
  assert.deepEqual([seen['o/shop#12'].draft, seen['o/shop#12'].at], [false, '2026-12-09T15:00:00Z']);
  // a hand status after it opened stays
  const s = step({ history: { '2026-12-10': 'in work' }, set: { at: '2026-12-10T09:00:00Z', by: 'hand' } });
  assert.deepEqual(planMoves({ plan: plan(s), views: [view()], seen, timeZone: TZ }), []);
});

test('a change of draft state is timed by the read before the one that saw it, the earliest it could be', () => {
  let seen = noteSeen({}, [view({ draft: true })], '2026-12-09T16:00:00Z');
  assert.deepEqual([seen['o/shop#12'].draft, seen['o/shop#12'].at, seen['o/shop#12'].checked], [true, '2026-12-09T15:00:00Z', '2026-12-09T16:00:00Z'], 'first seen as a draft: a draft since it opened');
  seen = noteSeen(seen, [view()], '2026-12-10T08:00:00Z');
  assert.deepEqual([seen['o/shop#12'].draft, seen['o/shop#12'].at], [false, '2026-12-09T16:00:00Z'], 'out of draft since the read before at the latest');
  const unchanged = noteSeen(seen, [view()], '2026-12-10T09:00:00Z');
  assert.equal(unchanged['o/shop#12'].at, '2026-12-09T16:00:00Z', 'no change, no new time');
  seen = noteSeen(unchanged, [view({ draft: true })], '2026-12-11T08:00:00Z');
  const s = step({ history: { '2026-12-09': 'in review (PR #12 out of draft)' }, set: { at: '2026-12-09T16:00:00Z', by: 'pr', pr: { repo: 'o/shop', number: 12 } } });
  const moves = planMoves({ plan: plan(s), views: [view({ draft: true })], seen, timeZone: TZ });
  assert.deepEqual([moves[0].status, moves[0].at], ['in work', '2026-12-10T09:00:00Z']);
  assert.equal(moves[0].note, 'PR #12 back to a draft');
});

test('a press that sees a commit not yet clean remembers it, so a clean summary later is timed after it', () => {
  let seen = noteSeen({}, [view({ summary: { commit: 'a1', clean: true } })], '2026-12-11T10:00:00Z');
  assert.deepEqual(seen['o/shop#12'].look, { commit: 'b2', at: '2026-12-11T10:00:00Z' }, 'clean on an older commit is not clean on b2');
  seen = noteSeen(seen, [view({ summary: { commit: 'b2', clean: true } })], '2026-12-11T12:00:00Z');
  assert.deepEqual(seen['o/shop#12'].look, { commit: 'b2', at: '2026-12-11T10:00:00Z' }, 'a clean read leaves the last look as it was');
  // a list read (no head) looks at nothing
  assert.equal(noteSeen({}, [{ repo: 'o/shop', number: 12, state: 'open', draft: false, opened: '2026-12-09T15:00:00Z' }], '2026-12-11T10:00:00Z')['o/shop#12'].look, undefined);
});

test('a merge seen late is written under the day it happened', () => {
  const moves = planMoves({ plan: plan(step({ history: {} })), views: [view({ state: 'merged', merged: true, closed: '2026-12-05T23:30:00Z' })], seen: {}, timeZone: TZ });
  assert.equal(moves[0].day, '2026-12-05');
});

test('a step whose pull requests were not read, or are all closed unmerged, is left alone', () => {
  assert.deepEqual(planMoves({ plan: plan(step()), views: [], seen: {}, timeZone: TZ }), []);
  assert.deepEqual(planMoves({ plan: plan(step()), views: [view({ state: 'closed', closed: '2026-12-10T10:00:00Z' })], seen: {}, timeZone: TZ }), []);
  // the same pull request named in another case is the same one
  const linked = step({ prs: [], links: [{ label: 'x', url: 'https://github.com/O/Shop/pull/12' }] });
  assert.equal(planMoves({ plan: plan(linked), views: [view({ draft: true })], seen: {}, timeZone: TZ }).length, 1);
});

test('a step already done is never re-noted by its merge: the note written by hand stays', () => {
  // done by hand on the day of the merge, before the merge's hour; no stamp (logged before step t21)
  const s = step({ history: { '2026-12-11': 'done (merged as PR 12 after review)' } });
  const merged = view({ state: 'merged', merged: true, closed: '2026-12-11T20:00:00Z' });
  assert.deepEqual(planMoves({ plan: plan(s), views: [merged], seen: {}, timeZone: TZ }), []);
});

test('a clean review from before a draft cycle counts from when the pull request left draft again (CodeRabbit, PR 33)', () => {
  // clean at 16:00 on the 10th; back to a draft, which set the step in work at 08:00 on the 11th; ready again by 09:00
  const s = step({ history: { '2026-12-11': 'in work (PR #12 back to a draft)' }, set: { at: '2026-12-11T08:00:00Z', by: 'pr', pr: { repo: 'o/shop', number: 12 } } });
  const moves = planMoves({ plan: plan(s), views: [view({ reviews: [review(0)] })], seen: seenDraftOff('2026-12-11T09:00:00Z'), timeZone: TZ });
  assert.deepEqual(moves.map((m) => [m.status, m.at]), [['waiting on you', '2026-12-11T09:00:00Z']]);
});

test('a merge that changes a step\'s status overall is timed by the merge, not the older event of the pull request left (CodeRabbit, PR 33)', () => {
  const s = step({ prs: [{ repo: 'o/shop', number: 12 }, { repo: 'o/shop', number: 13 }], history: { '2026-12-11': 'in work (PR #12: CodeRabbit left 2 comments)' }, set: { at: '2026-12-11T12:00:00Z', by: 'pr', pr: { repo: 'o/shop', number: 12 } } });
  const merged = view({ state: 'merged', merged: true, closed: '2026-12-11T13:00:00Z' });
  const inReview = view({ number: 13, opened: '2026-12-11T11:00:00Z' });
  const moves = planMoves({ plan: plan(s), views: [merged, inReview], seen: {}, timeZone: TZ });
  assert.deepEqual(moves.map((m) => [m.status, m.at, m.note]), [['in review', '2026-12-11T13:00:00Z', 'PR #13 out of draft']]);
  // a hand status after the merge still wins
  const hand = { ...s, set: { at: '2026-12-11T14:00:00Z', by: 'hand' } };
  assert.deepEqual(planMoves({ plan: plan(hand), views: [merged, inReview], seen: {}, timeZone: TZ }), []);
});

test('another pull request\'s newer event never times a move of a step set by hand (review of the CodeRabbit fixes)', () => {
  const both = { prs: [{ repo: 'o/shop', number: 12 }, { repo: 'o/shop', number: 13 }], set: { at: '2026-12-11T11:00:00Z', by: 'hand' } };
  const merged13 = view({ number: 13, state: 'merged', merged: true, closed: '2026-12-11T12:00:00Z' });
  // #12 got comments at 10:00, the step was set in review by hand at 11:00, #13 merged at 12:00: it stays
  const commented = view({ reviews: [review(2, { at: '2026-12-11T10:00:00Z' })] });
  assert.deepEqual(planMoves({ plan: plan(step({ ...both, history: { '2026-12-11': 'in review' } })), views: [commented, merged13], seen: {}, timeZone: TZ }), []);
  // #12 clean, the step set in work by hand at 11:00, #13 (already ready) merged at 12:00: it stays
  const clean = view({ reviews: [review(0, { at: '2026-12-11T09:00:00Z' })] });
  assert.deepEqual(planMoves({ plan: plan(step({ ...both, history: { '2026-12-11': 'in work' } })), views: [clean, merged13], seen: {}, timeZone: TZ }), []);
});

test('noteSeen leaves a pull request the hub noted after the read began as noted (CodeRabbit, PR 33)', () => {
  const seen = { 'o/shop#12': { draft: false, at: '2026-12-09T09:00:00Z', checked: '2026-12-11T12:00:05Z' } };
  const item = { repo: 'o/shop', number: 12, draft: true, opened: '2026-12-09T09:00:00Z', state: 'open' };
  assert.deepEqual(noteSeen(seen, [item], '2026-12-11T12:00:09Z', '2026-12-11T12:00:01Z'), seen, 'an older read');
  assert.equal(noteSeen(seen, [item], '2026-12-11T12:00:09Z', '2026-12-11T12:00:06Z')['o/shop#12'].draft, true, 'a newer read');
  assert.equal(noteSeen(seen, [item], '2026-12-11T12:00:09Z')['o/shop#12'].draft, true, 'no began: as before');
});
