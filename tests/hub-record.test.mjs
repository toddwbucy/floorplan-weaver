// The record's operations (hub/lib/record.mjs): questions, Approve, Undo, status and the assistant switch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const hubLib = (f) => import(path.join(here, '..', 'hub', 'lib', f));
const rec = await hubLib('record.mjs');
const { defaultSettings, writeJsonAtomic, projectDir, readJson } = await hubLib('state.mjs');

// A fresh state folder with one project; run fn(env, name, dir); always clean up.
async function withProject(fn, person = 'Todd') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-record-'));
  const env = { FLOORPLAN_HUB_STATE: root };
  const name = 'demo';
  const dir = projectDir(name, env);
  fs.mkdirSync(dir, { recursive: true });
  writeJsonAtomic(path.join(dir, 'hub.json'), { ...defaultSettings(name, '/x'), person });
  try { await fn(env, name, dir); } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
const addGoal = (id, title = 'Goal ' + id) => ({ op: 'add', kind: 'goal', id, value: { title } });
const addStep = (id, goal = 'g1') => ({ op: 'add', kind: 'step', id, value: { goal, title: 'Step ' + id } });
const planOf = (dir) => readJson(path.join(dir, 'plan.json'));
const ask = (env, name, changes, question = 'Q?') => rec.askQuestion(name, { question, recommendation: 'Yes', changes }, env);

test('approve writes the plan and one ruling decided by the person in hub.json', async () => {
  await withProject(async (env, name, dir) => {
    const q = await ask(env, name, [addGoal('g1'), addStep('s1')]);
    assert.equal(q.ok, true);
    const r = await rec.approve(name, { id: q.id, note: ' Yes, do it ' }, undefined, env);
    assert.equal(r.ok, true);
    const plan = planOf(dir);
    assert.equal(plan.goals.length, 1);
    assert.equal(plan.rulings.length, 1);
    assert.equal(plan.rulings[0].answer, 'Yes, do it');
    assert.equal(plan.rulings[0].by, 'Todd');
    assert.deepEqual(readJson(path.join(dir, 'questions.json')), []);
    assert.equal((await rec.readRecord(name, env)).outside, null);
  });
});
test('approve with no note records Approved', async () => {
  await withProject(async (env, name, dir) => {
    const q = await ask(env, name, [addGoal('g1')]);
    await rec.approve(name, { id: q.id }, undefined, env);
    assert.equal(planOf(dir).rulings[0].answer, 'Approved');
  });
});
test('the person comes from hub.json, never from the request', async () => {
  await withProject(async (env, name, dir) => {
    const q = await ask(env, name, [addGoal('g1')]);
    const r = await rec.approve(name, { id: q.id, by: 'Mallory' }, undefined, env);
    assert.equal(r.ruling.by, 'Ana');
    assert.equal(planOf(dir).rulings[0].by, 'Ana');
  }, 'Ana');
});
test('a block in an approved question is stamped with the person, not the proposal', async () => {
  await withProject(async (env, name, dir) => {
    const q = await ask(env, name, [addGoal('g1'), { op: 'add', kind: 'step', id: 's1', value: { goal: 'g1', title: 'S', block: { reason: 'Waiting for a key', by: 'Mallory' } } }]);
    assert.equal(q.ok, true);
    await rec.approve(name, { id: q.id }, undefined, env);
    const b = planOf(dir).steps[0].block;
    assert.equal(b.by, 'Todd');
    assert.ok(b.at);
  });
});
test('approve refuses when a change no longer applies, and writes nothing', async () => {
  await withProject(async (env, name, dir) => {
    const base = await ask(env, name, [addGoal('g1'), addStep('s1')]);
    await rec.approve(name, { id: base.id }, undefined, env);
    const q1 = await ask(env, name, [{ op: 'update', kind: 'step', id: 's1', value: { title: 'New' } }]);
    const q2 = await ask(env, name, [{ op: 'remove', kind: 'step', id: 's1' }]);
    assert.equal((await rec.approve(name, { id: q2.id }, undefined, env)).ok, true);
    const bytes = fs.readFileSync(path.join(dir, 'plan.json'));
    const r = await rec.approve(name, { id: q1.id }, undefined, env);
    assert.equal(r.ok, false);
    assert.match(r.problems.join('\n'), /s1/);
    assert.deepEqual(fs.readFileSync(path.join(dir, 'plan.json')), bytes);
    assert.equal(readJson(path.join(dir, 'questions.json')).length, 1);
  });
});
test('two approves at once are serialized', async () => {
  await withProject(async (env, name, dir) => {
    const a = await ask(env, name, [addGoal('g1')]);
    const b = await ask(env, name, [addGoal('g2')]);
    const [ra, rb] = await Promise.all([rec.approve(name, { id: a.id }, undefined, env), rec.approve(name, { id: b.id }, undefined, env)]);
    assert.equal(ra.ok && rb.ok, true);
    const plan = planOf(dir);
    assert.equal(plan.goals.length, 2);
    assert.equal(plan.rulings.length, 2);
    assert.notEqual(plan.rulings[0].id, plan.rulings[1].id);
    assert.equal((await rec.readRecord(name, env)).problems.length, 0);
  });
});
test('a question whose changes have a problem is not stored', async () => {
  await withProject(async (env, name, dir) => {
    const q = await ask(env, name, [{ op: 'update', kind: 'step', id: 'nope', value: {} }]);
    assert.equal(q.ok, false);
    assert.match(q.problems.join('\n'), /nope/);
    assert.equal(fs.existsSync(path.join(dir, 'questions.json')), false);
  });
});
test('decline removes the question and records nothing', async () => {
  await withProject(async (env, name, dir) => {
    const q = await ask(env, name, [addGoal('g1')]);
    assert.deepEqual(await rec.decline(name, { id: q.id }, env), { ok: true });
    assert.deepEqual((await rec.readRecord(name, env)).questions, []);
    assert.equal(fs.existsSync(path.join(dir, 'plan.json')), false);
    assert.equal((await rec.decline(name, { id: q.id }, env)).ok, false);
  });
});
test('a hand edit shows as a change outside a ruling', async () => {
  await withProject(async (env, name, dir) => {
    const q = await ask(env, name, [addGoal('g1')]);
    await rec.approve(name, { id: q.id }, undefined, env);
    const plan = planOf(dir);
    plan.goals.push({ id: 'g9', title: 'Added by hand' });
    fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(plan));
    const out = (await rec.readRecord(name, env)).outside;
    assert.ok(out);
    assert.match(out.summary, /Added by hand/);
  });
});
test('a half-written plan keeps the last good one and says why', async () => {
  await withProject(async (env, name, dir) => {
    const q = await ask(env, name, [addGoal('g1')]);
    await rec.approve(name, { id: q.id }, undefined, env);
    const good = (await rec.readRecord(name, env)).plan;
    const q2 = await ask(env, name, [addGoal('g2')]);
    await rec.approve(name, { id: q2.id }, undefined, env);
    fs.writeFileSync(path.join(dir, 'plan.json'), '{"goals": [');
    const r = await rec.readRecord(name, env);
    assert.deepEqual(r.plan, good);
    assert.match(r.problems[0], /plan\.json/);
    // nothing is written over the bad file
    assert.equal(fs.readFileSync(path.join(dir, 'plan.json'), 'utf8'), '{"goals": [');
    const q3 = await ask(env, name, [addGoal('g3')]);
    const bad = await rec.approve(name, { id: q3.id }, undefined, env);
    assert.equal(bad.ok, false);
    assert.equal(fs.readFileSync(path.join(dir, 'plan.json'), 'utf8'), '{"goals": [');
  });
});
test('a missing plan reads as empty without a problem', async () => {
  await withProject(async (env, name) => {
    const r = await rec.readRecord(name, env);
    assert.deepEqual(r.plan, { goals: [], steps: [], rulings: [] });
    assert.deepEqual(r.problems, []);
    assert.deepEqual(r.questions, []);
    assert.equal(r.settings.person, 'Todd');
  });
});
test('undo restores the previous plan and records a ruling of its own', async () => {
  await withProject(async (env, name, dir) => {
    const a = await ask(env, name, [addGoal('g1')]);
    await rec.approve(name, { id: a.id }, undefined, env);
    const b = await ask(env, name, [addGoal('g2')]);
    await rec.approve(name, { id: b.id }, undefined, env);
    const u = await rec.undoLast(name, env);
    assert.equal(u.ok, true);
    const plan = planOf(dir);
    assert.deepEqual(plan.goals.map((g) => g.id), ['g1']);
    assert.equal(plan.rulings.length, 3);
    const last = plan.rulings.at(-1);
    assert.equal(last.question, 'Undo the last ruling');
    assert.equal(last.answer, 'Undone');
    assert.equal(last.by, 'Todd');
    assert.equal((await rec.readRecord(name, env)).outside, null);
  });
});
test('undo after the first approve restores the empty plan', async () => {
  await withProject(async (env, name, dir) => {
    const a = await ask(env, name, [addGoal('g1')]);
    await rec.approve(name, { id: a.id }, undefined, env);
    assert.equal((await rec.undoLast(name, env)).ok, true);
    const plan = planOf(dir);
    assert.deepEqual(plan.goals, []);
    assert.equal(plan.rulings.length, 2);
  });
});
test('undo with nothing to undo says so', async () => {
  await withProject(async (env, name) => {
    const u = await rec.undoLast(name, env);
    assert.equal(u.ok, false);
    assert.ok(u.error);
  });
});
test('setStatus writes the Chicago date and no ruling', async () => {
  await withProject(async (env, name, dir) => {
    const q = await ask(env, name, [addGoal('g1'), addStep('s1')]);
    await rec.approve(name, { id: q.id }, undefined, env);
    const r = await rec.setStatus(name, { step: 's1', status: 'in work', now: new Date('2026-12-05T05:30:00Z') }, env);
    assert.equal(r.ok, true);
    const plan = planOf(dir);
    assert.equal(plan.steps[0].history['2026-12-04'], 'in work');
    assert.equal(plan.rulings.length, 1);
    await rec.setStatus(name, { step: 's1', status: 'in review', note: 'CI', now: new Date('2026-12-05T05:30:00Z') }, env);
    assert.equal(planOf(dir).steps[0].history['2026-12-04'], 'in review (CI)');
    assert.equal((await rec.readRecord(name, env)).outside, null);
    assert.equal((await rec.setStatus(name, { step: 'zz', status: 'done' }, env)).ok, false);
    assert.equal((await rec.setStatus(name, { step: 's1', status: 'blocked' }, env)).ok, false);
  });
});
test('enabling Claude Code is recorded as a ruling', async () => {
  await withProject(async (env, name, dir) => {
    const r = await rec.setAssistant(name, { enabled: true }, env);
    assert.equal(r.ok, true);
    const hub = readJson(path.join(dir, 'hub.json'));
    assert.equal(hub.assistant.enabled, true);
    assert.equal(hub.assistant.enabledBy, 'Todd');
    assert.ok(hub.assistant.enabledAt);
    assert.equal(planOf(dir).rulings.at(-1).answer, 'Enabled');
    await rec.setAssistant(name, { enabled: false }, env);
    const last = planOf(dir).rulings.at(-1);
    assert.equal(last.question, 'Turn Claude Code off for this project');
    assert.equal(last.answer, 'Turned off');
    assert.equal(readJson(path.join(dir, 'hub.json')).assistant.enabled, false);
  });
});
