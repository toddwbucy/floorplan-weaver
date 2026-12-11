// A step's pull requests (step t21): its "prs" and every GitHub pull request linked to it with propose.mjs link,
// through one helper the strip, the blockers and the conflicts all use; and the "set" stamp that says who set a
// step's status.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepPrs, validatePlan, applyChanges } from '../hub/lib/plan.mjs';
import { pullRequests, prsByStep } from '../hub/lib/computed.mjs';

const link = (url) => ({ label: 'x', url });
const plan = (step) => ({ schemaVersion: 1, goals: [{ id: 'g1', title: 'Shop' }], steps: [{ id: 's1', goal: 'g1', title: 'Refunds', history: {}, ...step }], rulings: [] });

test('stepPrs gives the prs and the GitHub pull request links, once each', () => {
  const s = {
    id: 's1', goal: 'g1',
    prs: [{ repo: 'o/shop', number: 7 }],
    links: [
      link('https://github.com/O/Shop/pull/7'),
      link('https://github.com/o/shop/pull/9/files'),
      link('https://github.com/o/shop/issues/3'),
      link('https://example.com/o/shop/pull/4'),
    ],
  };
  assert.deepEqual(stepPrs(s), [{ repo: 'o/shop', number: 7 }, { repo: 'o/shop', number: 9 }]);
  assert.deepEqual(stepPrs(null), []);
  assert.deepEqual(stepPrs({ id: 's2', goal: 'g1' }), []);
});

test('a pull request linked with propose.mjs link shows on the strip, the blockers and the conflicts', () => {
  const p = plan({ links: [link('https://github.com/o/shop/pull/9')] });
  const held = { 'o/shop': { status: 'ok', items: [{ repo: 'o/shop', number: 9, title: 'Refunds', url: '', state: 'open', draft: false, opened: '2026-12-01T10:00:00Z', closed: null, merged: false, head: 'b', base: 'main', checks: 'failing', review: 'none', cross: false }] } };
  const pulls = pullRequests({ repos: ['o/shop'] }, held, p, 'America/Chicago');
  assert.deepEqual(pulls['o/shop'].items[0].steps, ['s1']);
  assert.equal(prsByStep(p, pulls).s1[0].number, 9);
});

test('the plan accepts a set stamp and names a bad one', () => {
  const at = '2026-12-07T20:32:05.000Z';
  assert.deepEqual(validatePlan(plan({ set: { at, by: 'hand' } })), []);
  assert.deepEqual(validatePlan(plan({ set: { at, by: 'pr', pr: { repo: 'o/shop', number: 12 } } })), []);
  for (const bad of [{ by: 'hand' }, { at: 'yesterday', by: 'hand' }, { at, by: 'pr' }, { at, by: 'robot' }, { at, by: 'pr', pr: { repo: 'nope', number: 1 } }]) {
    assert.ok(validatePlan(plan({ set: bad })).some((x) => /Step s1: "set"/.test(x)), JSON.stringify(bad));
  }
});

test('a question cannot set a step\'s set stamp', () => {
  const set = { at: '2026-12-07T20:32:05.000Z', by: 'hand' };
  const up = applyChanges(plan({}), [{ op: 'update', kind: 'step', id: 's1', value: { set } }]);
  assert.ok(up.problems.some((x) => /set by the hub/.test(x)), JSON.stringify(up.problems));
  const add = applyChanges(plan({}), [{ op: 'add', kind: 'step', id: 's2', value: { goal: 'g1', set } }]);
  assert.ok(add.problems.some((x) => /set by the hub/.test(x)), JSON.stringify(add.problems));
});
