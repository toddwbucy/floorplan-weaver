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
    assert.doesNotMatch(out.summary, /g1/);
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
    assert.deepEqual(r.plan.goals.map((g) => g.id), ['g1', 'g2']);
    assert.notDeepEqual(r.plan, good);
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
    assert.match(last.question, /^Undo the ruling of /);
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

const hand = (dir, fn) => { const p = planOf(dir); fn(p); fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(p)); };
const seed = async (env, name) => { const q = await ask(env, name, [addGoal('g1'), addStep('s1')]); await rec.approve(name, { id: q.id }, undefined, env); };

test('a status entry keeps a pending hand edit flagged; the next ruling records it and clears it', async () => {
  await withProject(async (env, name, dir) => {
    await seed(env, name);
    hand(dir, (p) => p.goals.push({ id: 'g9', title: 'By hand' }));
    await rec.setStatus(name, { step: 's1', status: 'in work' }, env);
    const out = (await rec.readRecord(name, env)).outside;
    assert.match(out.summary, /g9/);
    assert.doesNotMatch(out.summary, /s1/);
    const q = await ask(env, name, [addGoal('g2')]);
    const r = await rec.approve(name, { id: q.id }, undefined, env);
    assert.match(r.ruling.outside, /g9/);
    assert.equal((await rec.readRecord(name, env)).outside, null);
    assert.equal(planOf(dir).goals.some((g) => g.id === 'g9'), true);
    const q2 = await ask(env, name, [addGoal('g3')]);
    assert.equal((await rec.approve(name, { id: q2.id }, undefined, env)).ruling.outside, null);
  });
});
test('undo keeps the daily log and a hand-set status', async () => {
  await withProject(async (env, name, dir) => {
    await seed(env, name);
    const q = await ask(env, name, [addGoal('g2')]);
    await rec.approve(name, { id: q.id }, undefined, env);
    await rec.setStatus(name, { step: 's1', status: 'in work', now: new Date('2026-12-05T05:30:00Z') }, env);
    assert.equal((await rec.undoLast(name, env)).ok, true);
    const plan = planOf(dir);
    assert.deepEqual(plan.goals.map((g) => g.id), ['g1']);
    assert.equal(plan.steps[0].history['2026-12-04'], 'in work');
    assert.equal((await rec.readRecord(name, env)).outside, null);
  });
});
test('undo after enabling Claude Code undoes the last plan ruling, not the switch', async () => {
  await withProject(async (env, name, dir) => {
    await seed(env, name);
    await rec.setAssistant(name, { enabled: true }, env);
    const u = await rec.undoLast(name, env);
    assert.equal(u.ok, true);
    const plan = planOf(dir);
    assert.deepEqual(plan.goals, []);
    assert.equal(plan.rulings.some((r) => r.answer === 'Enabled'), true);
    assert.equal(readJson(path.join(dir, 'hub.json')).assistant.enabled, true);
  });
});
test('undo twice undoes the next older ruling, then says there is nothing left', async () => {
  await withProject(async (env, name, dir) => {
    const a = await ask(env, name, [addGoal('g1')]);
    const ra = await rec.approve(name, { id: a.id }, undefined, env);
    const b = await ask(env, name, [addGoal('g2')]);
    const rb = await rec.approve(name, { id: b.id }, undefined, env);
    const u1 = await rec.undoLast(name, env);
    assert.equal(u1.ruling.undoes, rb.ruling.id);
    assert.match(u1.ruling.question, /^Undo the ruling of \d{4}-\d{2}-\d{2} \d{2}:\d{2}: Q\?$/);
    assert.deepEqual(planOf(dir).goals.map((g) => g.id), ['g1']);
    const u2 = await rec.undoLast(name, env);
    assert.equal(u2.ruling.undoes, ra.ruling.id);
    assert.deepEqual(planOf(dir).goals, []);
    assert.deepEqual(await rec.undoLast(name, env), { ok: false, error: 'There is no ruling to undo.' });
    assert.equal(planOf(dir).rulings.length, 4);
  });
});
test('a blank person stops every write, naming hub.json', async () => {
  await withProject(async (env, name, dir) => {
    const q = await ask(env, name, [addGoal('g1')]);
    assert.equal(q.ok, false);
    assert.match(q.problems.join(' '), /hub\.json/);
    const hub = readJson(path.join(dir, 'hub.json'));
    for (const person of ['', '   ']) {
      writeJsonAtomic(path.join(dir, 'hub.json'), { ...hub, person });
      const e = await rec.setAssistant(name, { enabled: true }, env);
      assert.equal(e.ok, false);
      assert.match(e.problems.join(' '), /hub\.json/);
      assert.equal((await rec.undoLast(name, env)).ok, false);
      assert.equal((await rec.setStatus(name, { step: 's1', status: 'done' }, env)).ok, false);
    }
    assert.equal(fs.existsSync(path.join(dir, 'plan.json')), false);
  }, '');
});
test('a missing plan.json after the hub wrote one is a problem, with the last written plan and no writes', async () => {
  await withProject(async (env, name, dir) => {
    await seed(env, name);
    fs.rmSync(path.join(dir, 'plan.json'));
    const r = await rec.readRecord(name, env);
    assert.match(r.problems[0], /plan\.json/);
    assert.deepEqual(r.plan.goals.map((g) => g.id), ['g1']);
    const q = await ask(env, name, [addGoal('g2')]);
    assert.equal(q.ok, false);
    assert.equal(fs.existsSync(path.join(dir, 'plan.json')), false);
  });
});
test('a ruling records the changes as written, with the block stamped', async () => {
  await withProject(async (env, name) => {
    const q = await ask(env, name, [addGoal('g1'), { op: 'add', kind: 'step', id: 's1', value: { goal: 'g1', title: 'S', block: { reason: 'Key', by: 'Mallory' } } }]);
    const r = await rec.approve(name, { id: q.id }, undefined, env);
    assert.equal(r.ruling.changes[1].value.block.by, 'Todd');
    assert.ok(r.ruling.changes[1].value.block.at);
    assert.equal(r.ruling.before.length > 0, true);
  });
});
test('undo naming a ruling that a newer one followed refuses and writes nothing', async () => {
  await withProject(async (env, name, dir) => {
    const ra = await rec.approve(name, { id: (await ask(env, name, [addGoal('g1')])).id }, undefined, env);
    await rec.approve(name, { id: (await ask(env, name, [addGoal('g2')])).id }, undefined, env);
    const before = fs.readFileSync(path.join(dir, 'plan.json'), 'utf8');
    const u = await rec.undoLast(name, { ruling: ra.ruling.id }, env);
    assert.deepEqual(u, { ok: false, error: 'A newer ruling came after this one, so it cannot be undone from here.' });
    assert.equal(fs.readFileSync(path.join(dir, 'plan.json'), 'utf8'), before);
    // a ruling id the plan never had is refused the same way
    assert.equal((await rec.undoLast(name, { ruling: 'r-nothing' }, env)).ok, false);
    assert.equal(fs.readFileSync(path.join(dir, 'plan.json'), 'utf8'), before);
  });
});
test('undo naming the newest undoable ruling undoes it; once undone, naming it again refuses', async () => {
  await withProject(async (env, name, dir) => {
    await rec.approve(name, { id: (await ask(env, name, [addGoal('g1')])).id }, undefined, env);
    const rb = await rec.approve(name, { id: (await ask(env, name, [addGoal('g2')])).id }, undefined, env);
    const u = await rec.undoLast(name, { ruling: rb.ruling.id }, env);
    assert.equal(u.ok, true);
    assert.equal(u.ruling.undoes, rb.ruling.id);
    assert.deepEqual(planOf(dir).goals.map((g) => g.id), ['g1']);
    const again = await rec.undoLast(name, { ruling: rb.ruling.id }, env);
    assert.equal(again.ok, false);
    assert.equal(planOf(dir).rulings.length, 3);
  });
});
test('undo with no ruling named undoes the newest, as before', async () => {
  await withProject(async (env, name, dir) => {
    await rec.approve(name, { id: (await ask(env, name, [addGoal('g1')])).id }, undefined, env);
    const rb = await rec.approve(name, { id: (await ask(env, name, [addGoal('g2')])).id }, undefined, env);
    const u = await rec.undoLast(name, {}, env);
    assert.equal(u.ok, true);
    assert.equal(u.ruling.undoes, rb.ruling.id);
  });
});
