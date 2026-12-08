// The hub's state folder and the plan's shape (hub/lib/state.mjs and hub/lib/plan.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importFile } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const hubLib = (f) => importFile(path.join(here, '..', 'hub', 'lib', f));
const { today, statusOf, validatePlan, applyChanges, progress, diffPlans, emptyPlan, STATUSES, STATUS_WORDS } = await hubLib('plan.mjs');
const { stateDir, projectDir, listProjects, readJson, writeJsonAtomic, snapshot, defaultSettings } = await hubLib('state.mjs');

const posix = process.platform !== 'win32';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hub-state-'));

test('today follows the project time zone across midnight UTC', () => {
  const now = new Date('2026-12-05T05:30:00Z'); // 23:30 on 4 December in Chicago
  assert.equal(today('America/Chicago', now), '2026-12-04');
  assert.equal(today('UTC', now), '2026-12-05');
});
test('statusOf reads the latest entry, its note and since when', () => {
  const s = { history: { '2026-12-01': 'in work', '2026-12-02': 'in work (waiting on CI)', '2026-12-03': 'in review' } };
  assert.deepEqual(statusOf(s), { status: 'in review', note: '', since: '2026-12-03' });
  assert.deepEqual(statusOf({ history: { '2026-12-01': 'in work', '2026-12-02': 'in work (waiting on CI)' } }), { status: 'in work', note: 'waiting on CI', since: '2026-12-01' });
  assert.deepEqual(statusOf({ history: {} }), { status: 'not started', note: '', since: null });
});
test('validatePlan names duplicate ids, unknown goals, bad statuses and an empty by', () => {
  const p = { goals: [{ id: 'g1', title: 'G' }], steps: [{ id: 's1', goal: 'g9', title: 'S', history: { '2026-12-01': 'finished' } }, { id: 's1', goal: 'g1', title: 'T', history: {} }], rulings: [{ id: 'r1', by: '' }] };
  const problems = validatePlan(p).join('\n');
  for (const re of [/s1.*more than once/, /g9/, /finished/, /r1.*who decided/]) assert.match(problems, re);
});
test('validatePlan refuses a step with the same id as a goal', () => {
  const p = { goals: [{ id: 'x', title: 'G' }], steps: [{ id: 'x', goal: 'x', title: 'S', history: {} }], rulings: [] };
  assert.match(validatePlan(p).join('\n'), /Step x has the same id as a goal/);
});
test('validatePlan accepts a good plan and names a bad id, date, waitsOn, touches and block', () => {
  assert.deepEqual(validatePlan(emptyPlan()), []);
  const good = { goals: [{ id: 'g1', title: 'G' }], steps: [{ id: 's1', goal: 'g1', title: 'S', waitsOn: [], touches: ['a.js'], history: { '2026-12-01': 'done' } }], rulings: [{ id: 'r1', by: 'Todd' }] };
  assert.deepEqual(validatePlan(good), []);
  const bad = { goals: [{ id: '-x' }], steps: [{ id: 's1', goal: '-x', waitsOn: ['s7'], touches: [3], history: { 'yesterday': 'done' }, block: { reason: 'r' } }], rulings: [] };
  const problems = validatePlan(bad).join('\n');
  for (const re of [/-x/, /s7/, /touches/, /yesterday/, /who decided/]) assert.match(problems, re);
  assert.match(validatePlan({}).join('\n'), /goals/);
});
test('applyChanges adds, updates and removes without touching its input', () => {
  const p = { goals: [{ id: 'g1', title: 'G' }], steps: [], rulings: [] };
  const r = applyChanges(p, [{ op: 'add', kind: 'step', id: 's1', value: { goal: 'g1', title: 'S' } }, { op: 'update', kind: 'goal', id: 'g1', value: { title: 'G2' } }]);
  assert.deepEqual(r.problems, []);
  assert.equal(r.plan.goals[0].title, 'G2');
  assert.deepEqual(r.plan.steps[0].history, {});
  assert.equal(p.goals[0].title, 'G');
  assert.match(applyChanges(p, [{ op: 'remove', kind: 'step', id: 'nope' }]).problems[0], /nope/);
  assert.match(applyChanges(p, [{ op: 'update', kind: 'goal', id: 'g1', value: { history: {} } }]).problems[0], /status/);
  assert.match(applyChanges(p, [{ op: 'add', kind: 'goal', id: 'g1', value: {} }]).problems[0], /g1/);
});
test('applyChanges stamps a block with who and when only when told', () => {
  const p = { goals: [{ id: 'g1', title: 'G' }], steps: [{ id: 's1', goal: 'g1', title: 'S', history: {} }], rulings: [] };
  const change = [{ op: 'update', kind: 'step', id: 's1', value: { block: { reason: 'waiting on design' } } }];
  const stamped = applyChanges(p, change, { by: 'Todd', at: '2026-12-04T10:00:00Z' });
  assert.deepEqual(stamped.plan.steps[0].block, { reason: 'waiting on design', by: 'Todd', at: '2026-12-04T10:00:00Z' });
  assert.deepEqual(validatePlan(stamped.plan), []);
  const plain = applyChanges(p, change);
  assert.match(validatePlan(plain.plan).join('\n'), /who decided/);
});
test('applyChanges: add keeps the change\'s own id, whatever id the value carries', () => {
  const base = { goals: [{ id: 'g1' }], steps: [{ id: 's1', goal: 'g1', history: {} }], rulings: [] };
  const { plan, problems } = applyChanges(base, [{ op: 'add', kind: 'step', id: 's2', value: { id: 's1', goal: 'g1', title: 'Two' } }]);
  assert.deepEqual(problems, []);
  assert.deepEqual(plan.steps.map((s) => s.id), ['s1', 's2']);
  assert.equal(plan.steps[1].title, 'Two');
});
test('applyChanges: block null in an update clears the block and stamps nothing; a value that is not an object is refused', () => {
  const base = { goals: [{ id: 'g1', block: { reason: 'Waiting', by: 'Todd', at: '2026-12-01T00:00:00Z' } }], steps: [{ id: 's1', goal: 'g1', history: {}, block: { by: 'Todd', at: '2026-12-01T00:00:00Z' } }], rulings: [] };
  const { plan, problems } = applyChanges(base, [
    { op: 'update', kind: 'step', id: 's1', value: { block: null } },
    { op: 'update', kind: 'goal', id: 'g1', value: { block: null, title: 'Kept' } },
  ], { by: 'Todd', at: '2026-12-04T00:00:00Z' });
  assert.deepEqual(problems, []);
  assert.ok(!Object.hasOwn(plan.steps[0], 'block'), 'no block key left');
  assert.deepEqual(plan.goals[0], { id: 'g1', title: 'Kept' });
  assert.deepEqual(validatePlan(plan), []);
  assert.ok(base.steps[0].block, 'the input is untouched');
  // an add with block null is an add with no block
  const added = applyChanges(base, [{ op: 'add', kind: 'step', id: 's2', value: { goal: 'g1', block: null } }]);
  assert.ok(!Object.hasOwn(added.plan.steps[1], 'block'));
  for (const value of ['words', 7, ['x']]) {
    const r = applyChanges(base, [{ op: 'add', kind: 'goal', id: 'g2', value }]);
    assert.equal(r.problems.length, 1, JSON.stringify(value));
    assert.match(r.problems[0], /Goal g2: the value must be a set of fields/);
    assert.equal(r.plan.goals.length, 1);
  }
});
test('validatePlan checks goals\' and steps\' titles, summaries, touches and repos', () => {
  const good = { goals: [{ id: 'g1', title: 'G', summary: 'S', touches: ['a.js'] }], steps: [{ id: 's1', goal: 'g1', title: 'T', repos: ['o/r'], history: {} }], rulings: [] };
  assert.deepEqual(validatePlan(good), []);
  const bad = { goals: [{ id: 'g1', title: {}, summary: 7, touches: 'abc' }, { id: 'g2', touches: [1] }], steps: [{ id: 's1', goal: 'g1', title: 5, repos: 'o/r', history: {} }], rulings: [] };
  const problems = validatePlan(bad).join('\n');
  assert.match(problems, /Goal g1: "title" must be words/);
  assert.match(problems, /Goal g1: "summary" must be words/);
  assert.match(problems, /Goal g1: "touches" must be a list/);
  assert.match(problems, /Goal g2: "touches" must be a list/);
  assert.match(problems, /Step s1: "title" must be words/);
  assert.match(problems, /Step s1: "repos" must be a list/);
  assert.match(validatePlan({ goals: [{ id: 'g1' }], steps: [{ id: 's1', goal: 'g1', waitsOn: 's0' }], rulings: [] }).join('\n'), /"waitsOn" must be a list/);
});
test('progress counts done steps per goal', () => {
  const p = { goals: [{ id: 'g1' }], steps: [{ id: 'a', goal: 'g1', history: { '2026-12-01': 'done' } }, { id: 'b', goal: 'g1', history: {} }], rulings: [] };
  assert.deepEqual(progress(p), { g1: { done: 1, total: 2 } });
});
test('diffPlans lists added, changed and removed items', () => {
  const a = { goals: [{ id: 'g1', title: 'G' }], steps: [{ id: 's1', goal: 'g1', title: 'S', history: {} }], rulings: [] };
  const b = { goals: [{ id: 'g1', title: 'G2' }, { id: 'g2', title: 'New' }], steps: [], rulings: [] };
  assert.deepEqual(diffPlans(a, b), {
    added: [{ kind: 'goal', id: 'g2', title: 'New' }],
    changed: [{ kind: 'goal', id: 'g1', fields: ['title'] }],
    removed: [{ kind: 'step', id: 's1', title: 'S' }],
  });
});
test('the status words cover every status', () => {
  assert.deepEqual(Object.keys(STATUS_WORDS), STATUSES);
  // waiting on you is said as it is: most such steps wait on a merge or a walk, not an approval
  assert.equal(STATUS_WORDS['waiting on you'], 'Waiting on you');
  assert.ok(!Object.values(STATUS_WORDS).includes('Waiting for approval'));
});
test('state paths, project listing and default settings', () => {
  const dir = tmp();
  const env = { FLOORPLAN_HUB_STATE: dir };
  assert.equal(stateDir(env), dir);
  assert.equal(projectDir('demo', env), path.join(dir, 'projects', 'demo'));
  assert.deepEqual(listProjects(env), []);
  writeJsonAtomic(path.join(projectDir('demo', env), 'hub.json'), defaultSettings('demo', '/x'));
  fs.mkdirSync(path.join(projectDir('empty', env)), { recursive: true });
  assert.deepEqual(listProjects(env), ['demo']);
  assert.deepEqual(defaultSettings('demo', '/x'), { schemaVersion: 1, name: 'demo', root: '/x', repos: [], person: 'Todd', timeZone: 'America/Chicago', stuckDays: 3 });
});
test('readJson tolerates a byte order mark and names the file in its error', () => {
  const dir = tmp();
  const f = path.join(dir, 'a.json');
  fs.writeFileSync(f, '\uFEFF{"a":1}');
  assert.deepEqual(readJson(f), { a: 1 });
  fs.writeFileSync(f, '{nope');
  assert.throws(() => readJson(f), (e) => e instanceof Error && e.message.includes(f));
});
test('snapshot keeps the newest 50', () => {
  const dir = tmp();
  const env = { FLOORPLAN_HUB_STATE: dir };
  writeJsonAtomic(path.join(projectDir('demo', env), 'plan.json'), emptyPlan());
  const hist = path.join(projectDir('demo', env), '.history');
  fs.mkdirSync(hist, { recursive: true });
  for (let i = 0; i < 55; i++) fs.mkdirSync(path.join(hist, 'a' + String(i).padStart(3, '0')));
  const name = snapshot('demo', env);
  assert.ok(fs.existsSync(path.join(hist, name, 'plan.json')));
  const left = fs.readdirSync(hist);
  assert.equal(left.length, 50);
  assert.ok(left.includes(name));
});
test('snapshots taken in the same millisecond get names of their own, in the order taken', () => {
  const root = tmp();
  try {
    const env = { FLOORPLAN_HUB_STATE: root };
    const dir = projectDir('p', env);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'plan.json'), '{}');
    const names = Array.from({ length: 5 }, () => snapshot('p', env));
    assert.equal(new Set(names).size, 5, names.join(' '));
    const sorted = [...names].sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
    assert.deepEqual(sorted, names, 'oldest first by length, then by letters');
    for (const n of names) assert.ok(fs.existsSync(path.join(dir, '.history', n, 'plan.json')), n);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
test('writeJsonAtomic leaves no temporary file and makes 0700 folders and 0600 files', () => {
  const dir = tmp();
  process.env.FLOORPLAN_HUB_STATE = dir;
  try {
    const folder = path.join(stateDir(), 'projects', 'fresh');
    const file = path.join(folder, 'plan.json');
    writeJsonAtomic(file, { ok: true });
    assert.deepEqual(readJson(file), { ok: true });
    if (posix) {
      assert.equal(fs.statSync(folder).mode & 0o777, 0o700);
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    }
    assert.deepEqual(fs.readdirSync(folder).filter((n) => n.includes('.tmp-')), []);
  } finally { delete process.env.FLOORPLAN_HUB_STATE; }
});
test('the default state folder follows XDG and FLOORPLAN_HUB_STATE overrides both', () => {
  assert.equal(stateDir({ FLOORPLAN_HUB_STATE: '/x/s', XDG_STATE_HOME: '/y' }), '/x/s');
  assert.equal(stateDir({ XDG_STATE_HOME: '/y' }), path.join('/y', 'floorplan-weaver'));
  assert.equal(stateDir({}), path.join(os.homedir(), '.local', 'state', 'floorplan-weaver'));
});
test('a proposed block cannot carry its own who decided', () => {
  const p = { goals: [{ id: 'g1', title: 'G' }], steps: [{ id: 's1', goal: 'g1', title: 'S', history: {} }], rulings: [] };
  const change = [{ op: 'update', kind: 'step', id: 's1', value: { block: { reason: 'r', by: 'Mallory', at: 'x' } } }];
  const trusted = applyChanges(p, change, { by: 'Todd', at: '2026-12-04T10:00:00Z' });
  assert.deepEqual(trusted.plan.steps[0].block, { reason: 'r', by: 'Todd', at: '2026-12-04T10:00:00Z' });
  const noAt = applyChanges(p, change, { by: 'Todd' });
  assert.equal(noAt.plan.steps[0].block.by, 'Todd');
  assert.match(noAt.plan.steps[0].block.at, /^\d{4}-\d{2}-\d{2}T/);
  const plain = applyChanges(p, change);
  assert.deepEqual(plain.plan.steps[0].block, { reason: 'r' });
  assert.match(validatePlan(plain.plan).join('\n'), /who decided/);
  assert.equal(change[0].value.block.by, 'Mallory', 'the input change is not modified');
});
test('projectDir refuses names that could leave the projects folder', () => {
  const env = { FLOORPLAN_HUB_STATE: '/x/s' };
  for (const bad of ['../etc', 'a/b', '..', '', 'a..b/c', '-x']) assert.throws(() => projectDir(bad, env), (e) => e instanceof Error && e.message.includes(bad));
  assert.equal(projectDir('floorplan-weaver', env), path.join('/x/s', 'projects', 'floorplan-weaver'));
});
