// The change format for propose.mjs ask (t32): an example of each kind in ask --help and the briefing, and a
// change the plan cannot use is refused with words that name the shape it expected.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { shopApp, cleanup, REPO, importFile } from './helpers.mjs';
import { withHub } from './hub-helpers.mjs';

const PROPOSE = path.join(REPO, 'hub', 'propose.mjs');
const plan = await importFile(path.join(REPO, 'hub', 'lib', 'plan.mjs'));
const { briefing, MAX_BRIEFING } = await importFile(path.join(REPO, 'hub', 'lib', 'briefing.mjs'));

let root, outside;
before(() => { root = shopApp(); outside = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-outside-')); });
after(() => { cleanup(root); cleanup(outside); });

const base = () => ({ ...plan.emptyPlan(), goals: [{ id: 'g1', title: 'G' }], steps: [{ id: 's1', goal: 'g1', title: 'S', history: {} }] });
const problemOf = (change) => {
  const r = plan.applyChanges(base(), [change]);
  return r.problems.length ? r.problems : plan.validatePlan(r.plan);
};

test("the planner's three tries each get words that name what was expected", () => {
  // the goal beside the change, and no id
  const [a] = problemOf({ op: 'add', kind: 'step', goal: 'g1', value: { title: 'New' } });
  assert.match(a, /needs the "id" of the goal or step/);
  assert.match(a, /"value":\{"goal":"g1"/);
  // an id, the goal still beside it
  const [b] = problemOf({ op: 'add', kind: 'step', id: 's22', goal: 'g1', value: { title: 'New' } });
  assert.match(b, /"goal" is not a field of a change: a goal's or step's own fields, such as "goal" and "title", go inside "value"/);
  // no goal at all
  const [c] = problemOf({ op: 'add', kind: 'step', id: 's22', value: { title: 'New' } });
  assert.match(c, /Step s22 needs its goal inside "value", such as \{"op":"add","kind":"step","id":"s22","value":\{"goal":"g1","title":"…"\}\}/);
});

test('each other wrong shape is named', () => {
  assert.match(problemOf({ op: 'add', kind: 'step', id: 's22', value: { goal: 'g9', title: 'N' } })[0], /Step s22: there is no goal g9 \(the goals are g1\)/);
  assert.match(problemOf({ op: 'add', kind: 'task', id: 'x' })[0], /"kind" is "goal" or "step"; this one has "task"/);
  assert.match(problemOf({ op: 'create', kind: 'step', id: 's2' })[0], /"op" is "add", "update" or "remove"; this one has "create"/);
  assert.match(problemOf('add a step')[0], /A change is an object, such as \{"op":"update"/);
  assert.match(problemOf({ op: 'update', kind: 'step', id: 's1', value: 'Done' })[0], /Step s1: "value" is a set of fields, such as \{"title":"…"\}/);
  // a goal added earlier in the same list counts
  const r = plan.applyChanges(base(), [{ op: 'add', kind: 'goal', id: 'g2', value: { title: 'Two' } }, { op: 'add', kind: 'step', id: 's2', value: { goal: 'g2', title: 'N' } }]);
  assert.deepEqual(r.problems, []);
  // and one added later in the list: the list is checked whole, as the plan it makes
  for (const later of [
    [{ op: 'add', kind: 'step', id: 's2', value: { goal: 'g2', title: 'N' } }, { op: 'add', kind: 'goal', id: 'g2', value: { title: 'Two' } }],
    [{ op: 'update', kind: 'step', id: 's1', value: { goal: 'g2' } }, { op: 'add', kind: 'goal', id: 'g2', value: { title: 'Two' } }],
  ]) {
    const x = plan.applyChanges(base(), later);
    assert.deepEqual([...x.problems, ...plan.validatePlan(x.plan)], [], JSON.stringify(later));
  }
  // the step's own problem is named first
  assert.match(problemOf({ op: 'add', kind: 'step', id: 's1', value: { goal: 'g9' } })[0], /Step s1 already exists/);
  assert.match(problemOf({ op: 'update', kind: 'step', id: 'nope', value: { goal: 'g9' } })[0], /Step nope does not exist/);
  assert.match(problemOf({ op: 'add', kind: 'step', id: 's5', value: { goal: 7 } })[0], /Step s5: "goal" is a goal's id, such as "g1"/);
});

test('-h or --help as the value of a flag is words, not a call for help', async () => {
  await withHub(async (hub) => {
    const r = spawnSync(process.execPath, [PROPOSE, 'ask', '--question', '-h', '--recommendation', '--help'], { cwd: root, env: { ...process.env, ...hub.env }, encoding: 'utf8', timeout: 20000 });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Proposed as q-/);
  }, { projects: [{ name: 'shop', root }] });
});

test('every example in the change format applies, in order, to a plan with g1 and s1', () => {
  const text = plan.CHANGE_FORMAT;
  for (const kind of ['add a goal', 'add a step', 'update a step', 'block a step', 'clear a block', 'remove a step']) assert.match(text, new RegExp(kind, 'i'), kind);
  const examples = [...text.matchAll(/^\s+(\[\{.*\}\])$/gm)].map((m) => JSON.parse(m[1]));
  assert.ok(examples.length >= 6, String(examples.length));
  let p = base();
  for (const ex of examples) {
    const r = plan.applyChanges(p, ex, { by: 'Todd' });
    assert.deepEqual(r.problems, [], JSON.stringify(ex));
    assert.deepEqual(plan.validatePlan(r.plan), [], JSON.stringify(ex));
    p = r.plan;
  }
});

test('ask --help prints the change format, even outside a project and with no hub', () => {
  for (const cmd of ['ask', 'choose']) {
    const r = spawnSync(process.execPath, [PROPOSE, cmd, '--help'], { cwd: outside, encoding: 'utf8', env: { ...process.env, FLOORPLAN_HUB_STATE: path.join(outside, 'none') } });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes(plan.CHANGE_FORMAT), cmd);
  }
});

test('a refused change says where the format is', async () => {
  await withHub(async (hub) => {
    const r = spawnSync(process.execPath, [PROPOSE, 'ask', '--question', 'Q', '--recommendation', 'R', '--changes', JSON.stringify([{ op: 'add', kind: 'step', goal: 'g1', value: { title: 'N' } }])], {
      cwd: root, env: { ...process.env, ...hub.env }, encoding: 'utf8', timeout: 20000,
    });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /needs the "id"/);
    assert.match(r.stderr, /propose\.mjs' ask --help shows the change format, with an example of each kind/);
  }, { projects: [{ name: 'shop', root }] });
});

test('the briefing gives the change shape and points to ask --help', () => {
  const b = briefing({ project: { name: 'shop', root: '/x' }, plan: base(), progress: { g1: { done: 0, total: 1 } }, approvals: [], blockers: [], choices: [], prs: [], strip: null }, REPO);
  assert.match(b, /a step's goal goes inside "value": \[\{"op":"add","kind":"step","id":"s4","value":\{"goal":"g1","title":"…","touches":\["src\/file.mjs"\]\}\}\]/);
  assert.match(b, /ask --help shows an example of each kind/);
});

test('the briefing\'s fixed head leaves the plan room, even from a long clone path', () => {
  // CI's clone path is 51 characters, and the head names the clone many times: the plan must not be cut to nothing
  const clone = '/home/' + 'c'.repeat(70 - '/home/'.length);
  const reports = '/home/' + 'r'.repeat(80 - '/home/'.length);
  assert.equal(clone.length, 70);
  assert.equal(reports.length, 80);
  const p = { project: { name: 'shop', root: '/home/someone/git/shop' }, plan: base(), progress: { g1: { done: 0, total: 1 } }, approvals: [], blockers: [], choices: [], prs: [], strip: null };
  const b = briefing(p, clone, { reports });
  const mark = 'Where the plan stands now:';
  const at = b.indexOf(mark);
  assert.ok(at >= 0, `the head was cut before "${mark}" (${b.length} characters in all)`);
  const head = b.slice(0, at + mark.length);
  assert.ok(MAX_BRIEFING - head.length >= 2000, `the head is ${head.length} characters, leaving ${MAX_BRIEFING - head.length} for the plan`);
  assert.ok(MAX_BRIEFING <= 10000, 'Claude Code takes at most 10,000 characters of a hook\'s context');
});

test('a briefing cut for length keeps what waits on the owner: it comes before the goals', () => {
  const goals = ['g1', 'g2', 'g3'].map((id) => ({ id, title: `The ${id} goal, said in a few plain words` }));
  const steps = Array.from({ length: 30 }, (_, i) => ({ id: `s${i + 1}`, goal: goals[i % 3].id, title: `Step ${i + 1}: a piece of the work, said in a sentence of ordinary length`, history: { '2026-12-01': 'in work (Under way; the tests come next)' } }));
  steps[29].history = { '2026-12-01': 'waiting on you (PR 9 ready to merge)' };
  const p = {
    project: { name: 'shop', root: '/home/someone/git/shop' },
    plan: { goals, steps, rulings: [] },
    progress: Object.fromEntries(goals.map((g) => [g.id, { done: 0, total: 10 }])),
    approvals: [{ id: 'q-open1', question: 'Add a step for the checkout?', recommendation: 'Yes' }],
    blockers: [{ step: 's2', reason: 'waits on the payment keys' }],
    choices: [], prs: [], strip: null,
  };
  const b = briefing(p, REPO);
  assert.ok(b.length <= MAX_BRIEFING, `${b.length}`);
  assert.ok(b.includes('… (more:'), 'the sample is long enough to be cut');
  assert.match(b, /q-open1: Add a step for the checkout\?/);
  assert.match(b, /s30: .*: PR 9 ready to merge/);
  assert.match(b, /s2: waits on the payment keys/);
  assert.ok(b.indexOf('Waiting for approval') < b.indexOf('Goals'), 'what waits on the owner comes first');
});

test('a proposal cannot carry "fields", which only an undo records', () => {
  // an undo reads "fields" to know what a ruling set; a proposal carrying it would make that undo wipe later links
  const [a] = problemOf({ op: 'update', kind: 'step', id: 's1', value: { title: 'T' }, fields: ['links'] });
  assert.match(a || '', /"fields" is not a field of a change/);
});
