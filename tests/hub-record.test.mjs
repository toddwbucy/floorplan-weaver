// The record's operations (hub/lib/record.mjs): questions, Approve, Undo and status.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importFile } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const hubLib = (f) => importFile(path.join(here, '..', 'hub', 'lib', f));
const rec = await hubLib('record.mjs');
const { defaultSettings, writeJsonAtomic, projectDir, readJson } = await hubLib('state.mjs');
const { computeProject } = await hubLib('computed.mjs');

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
    const u = await rec.undoLast(name, {}, env);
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
    assert.equal((await rec.undoLast(name, {}, env)).ok, true);
    const plan = planOf(dir);
    assert.deepEqual(plan.goals, []);
    assert.equal(plan.rulings.length, 2);
  });
});
test('undo with nothing to undo says so', async () => {
  await withProject(async (env, name) => {
    const u = await rec.undoLast(name, {}, env);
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

test('waiting on you needs a note that says what it waits on', async () => {
  await withProject(async (env, name, dir) => {
    const q = await ask(env, name, [addGoal('g1'), addStep('s1')]);
    await rec.approve(name, { id: q.id }, undefined, env);
    for (const note of [undefined, '', '   ']) {
      const r = await rec.setStatus(name, { step: 's1', status: 'waiting on you', note }, env);
      assert.equal(r.ok, false);
      assert.match(r.problems.join(' '), /what it waits on/);
      assert.match(r.problems.join(' '), /--note/);
    }
    assert.equal((await rec.setStatus(name, { step: 's1', status: 'waiting on you', note: 'PR 9 ready to merge', now: new Date('2026-12-05T18:00:00Z') }, env)).ok, true);
    assert.equal(planOf(dir).steps[0].history['2026-12-05'], 'waiting on you (PR 9 ready to merge)');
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
    assert.equal((await rec.undoLast(name, {}, env)).ok, true);
    const plan = planOf(dir);
    assert.deepEqual(plan.goals.map((g) => g.id), ['g1']);
    assert.equal(plan.steps[0].history['2026-12-04'], 'in work');
    assert.equal((await rec.readRecord(name, env)).outside, null);
  });
});
test('undo twice undoes the next older ruling, then says there is nothing left', async () => {
  await withProject(async (env, name, dir) => {
    const a = await ask(env, name, [addGoal('g1')]);
    const ra = await rec.approve(name, { id: a.id }, undefined, env);
    const b = await ask(env, name, [addGoal('g2')]);
    const rb = await rec.approve(name, { id: b.id }, undefined, env);
    const u1 = await rec.undoLast(name, {}, env);
    assert.equal(u1.ruling.undoes, rb.ruling.id);
    assert.match(u1.ruling.question, /^Undo the ruling of \d{4}-\d{2}-\d{2} \d{2}:\d{2}: Q\?$/);
    assert.deepEqual(planOf(dir).goals.map((g) => g.id), ['g1']);
    const u2 = await rec.undoLast(name, {}, env);
    assert.equal(u2.ruling.undoes, ra.ruling.id);
    assert.deepEqual(planOf(dir).goals, []);
    assert.deepEqual(await rec.undoLast(name, {}, env), { ok: false, error: 'There is no ruling to undo.' });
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
      const e = await ask(env, name, [addGoal('g1')]);
      assert.equal(e.ok, false);
      assert.match(e.problems.join(' '), /hub\.json/);
      assert.equal((await rec.undoLast(name, {}, env)).ok, false);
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

test('a block set through a question can be cleared through a question; the ruling records the clearing', async () => {
  await withProject(async (env, name, dir) => {
    const q1 = await ask(env, name, [addGoal('g1'), { op: 'add', kind: 'step', id: 's1', value: { goal: 'g1', title: 'S', block: { reason: 'Waiting on a key' } } }]);
    assert.equal((await rec.approve(name, { id: q1.id }, undefined, env)).ok, true);
    assert.equal(planOf(dir).steps[0].block.by, 'Todd');
    const q2 = await ask(env, name, [{ op: 'update', kind: 'step', id: 's1', value: { block: null } }]);
    assert.equal(q2.ok, true, JSON.stringify(q2));
    const r = await rec.approve(name, { id: q2.id }, undefined, env);
    assert.equal(r.ok, true, JSON.stringify(r));
    const plan = planOf(dir);
    assert.ok(!Object.hasOwn(plan.steps[0], 'block'), 'no block key left');
    assert.deepEqual(plan.rulings.at(-1).changes, [{ op: 'update', kind: 'step', id: 's1', value: { block: null } }]);
  });
});

test('a question approve could never write is refused when it is asked, and nothing is stored', async () => {
  await withProject(async (env, name, dir) => {
    const q = await ask(env, name, [addGoal('g1'), addStep('s1')]);
    await rec.approve(name, { id: q.id }, undefined, env);
    for (const [changes, words] of [
      [[{ op: 'update', kind: 'step', id: 's1', value: { waitsOn: 5 } }], /"waitsOn" must be a list/],
      [[{ op: 'update', kind: 'goal', id: 'g1', value: { touches: 'shop-api' } }], /"touches" must be a list/],
      [[{ op: 'update', kind: 'goal', id: 'g1', value: { title: {} } }], /"title" must be words/],
    ]) {
      const r = await ask(env, name, changes);
      assert.equal(r.ok, false, JSON.stringify(changes));
      assert.match(r.problems.join('\n'), words);
    }
    assert.deepEqual(readJson(path.join(dir, 'questions.json')), []);
  });
});

test('a question that adds a step with a goal\'s id is refused when it is asked', async () => {
  await withProject(async (env, name, dir) => {
    await rec.approve(name, { id: (await ask(env, name, [addGoal('x')])).id }, undefined, env);
    const r = await ask(env, name, [addStep('x', 'x')]);
    assert.equal(r.ok, false);
    assert.match(r.problems.join('\n'), /Step x has the same id as a goal/);
    assert.deepEqual(readJson(path.join(dir, 'questions.json')), []);
  });
});

test('a question that sets a block and then clears it records the person in the ruling, not the proposal', async () => {
  await withProject(async (env, name) => {
    await rec.approve(name, { id: (await ask(env, name, [addGoal('g1'), addStep('s1')])).id }, undefined, env);
    const q = await ask(env, name, [
      { op: 'update', kind: 'step', id: 's1', value: { block: { reason: 'Key', by: 'Mallory', at: '2020-01-01T00:00:00Z' } } },
      { op: 'update', kind: 'step', id: 's1', value: { block: null } },
    ]);
    assert.equal(q.ok, true, JSON.stringify(q));
    const r = await rec.approve(name, { id: q.id }, undefined, env);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.ruling.changes[0].value.block.by, 'Todd');
    assert.notEqual(r.ruling.changes[0].value.block.at, '2020-01-01T00:00:00Z');
    assert.equal(r.ruling.changes[1].value.block, null);
  });
});

test('a ruling whose at is not words gives no dot on the strip and no error', async () => {
  await withProject(async (env, name, dir) => {
    await rec.approve(name, { id: (await ask(env, name, [addGoal('g1')])).id }, undefined, env);
    const plan = planOf(dir);
    plan.rulings[0].at = { toString: 1 };
    writeJsonAtomic(path.join(dir, 'plan.json'), plan);
    const payload = await computeProject(name, {}, env);
    assert.deepEqual(payload.events.filter((e) => e.kind === 'ruling'), []);
  });
});

test('a question carries at most 200 changes', async () => {
  await withProject(async (env, name, dir) => {
    const many = Array.from({ length: 201 }, (_, i) => addGoal('g' + i));
    const r = await ask(env, name, many);
    assert.equal(r.ok, false);
    assert.match(r.problems[0], /at most 200 changes/);
    assert.ok(!fs.existsSync(path.join(dir, 'questions.json')));
    assert.equal((await ask(env, name, many.slice(0, 200))).ok, true);
  });
});

test('one bad questions.json, or one bad question in it, never takes the payload down', async () => {
  await withProject(async (env, name, dir) => {
    const qFile = path.join(dir, 'questions.json');
    fs.writeFileSync(qFile, '{}');
    let p = await computeProject(name, {}, env);
    assert.deepEqual(p.approvals, []);
    assert.match(p.problems.join('\n'), /questions\.json is not a list/);
    const refused = await ask(env, name, [addGoal('g1')]);
    assert.equal(refused.ok, false, 'nothing is written over a questions.json that is not a list');
    assert.equal(fs.readFileSync(qFile, 'utf8'), '{}');

    // one entry with bad changes beside a good one: the good one is a card, the bad one a problem, and stays in the file
    const bad = { id: 'q-bad', asked: '2026-12-04T00:00:00Z', by: 'Claude Code', question: 'Bad?', changes: 7 };
    fs.writeFileSync(qFile, JSON.stringify([bad]));
    const good = await ask(env, name, [addGoal('g1')]);
    assert.equal(good.ok, true, JSON.stringify(good));
    p = await computeProject(name, {}, env);
    assert.deepEqual(p.approvals.map((a) => a.id), [good.id]);
    assert.match(p.problems.join('\n'), /questions\.json: entry 1 is not a question/);
    assert.equal((await rec.decline(name, { id: good.id }, env)).ok, true);
    assert.deepEqual(readJson(qFile), [bad], 'the bad entry is kept as it was');
  });
});

test('a written question whose draft cannot be checked is a card with a problem, and can be declined', async () => {
  await withProject(async (env, name, dir) => {
    const q = await ask(env, name, [addGoal('g1'), addStep('s1')]);
    await rec.approve(name, { id: q.id }, undefined, env);
    // written past askQuestion: a step that waits on a number
    const odd = { id: 'q-odd', asked: '2026-12-04T00:00:00Z', by: 'Claude Code', question: 'Wait on 7?', changes: [{ op: 'update', kind: 'step', id: 's1', value: { waitsOn: 7 } }] };
    fs.writeFileSync(path.join(dir, 'questions.json'), JSON.stringify([odd]));
    const p = await computeProject(name, {}, env);
    assert.equal(p.approvals.length, 1);
    assert.equal(p.approvals[0].kind, 'decision');
    assert.ok(p.approvals[0].problems.length > 0, 'the card names a problem');
    assert.equal((await rec.approve(name, { id: 'q-odd' }, undefined, env)).ok, false, 'Approve refuses it');
    assert.equal((await rec.decline(name, { id: 'q-odd' }, env)).ok, true);
  });
});

test('a ruling names its question, and a question a ruling already answered is not approved twice', async () => {
  await withProject(async (env, name, dir) => {
    const q = await ask(env, name, [addGoal('g1')]);
    const r = await rec.approve(name, { id: q.id }, undefined, env);
    assert.equal(r.ruling.questionId, q.id);
    assert.equal(planOf(dir).rulings[0].questionId, q.id);
    // as if the hub stopped after writing the plan and before removing the question
    const update = await ask(env, name, [{ op: 'update', kind: 'goal', id: 'g1', value: { title: 'Renamed' } }]);
    const kept = readJson(path.join(dir, 'questions.json'));
    assert.equal((await rec.approve(name, { id: update.id }, undefined, env)).ok, true);
    writeJsonAtomic(path.join(dir, 'questions.json'), kept);
    const again = await rec.approve(name, { id: update.id }, undefined, env);
    assert.equal(again.ok, false);
    assert.match(again.problems[0], /already approved/);
    assert.equal(planOf(dir).rulings.length, 2, 'no second ruling');
  });
});

test('decline of a question that is not open says so in words', async () => {
  await withProject(async (env, name) => {
    const r = await rec.decline(name, { id: 'q-nothing' }, env);
    assert.equal(r.ok, false);
    assert.match(r.error, /no open question q-nothing/);
  });
});

test('undo naming an empty ruling id refuses, and writes nothing', async () => {
  await withProject(async (env, name, dir) => {
    const q = await ask(env, name, [addGoal('g1')]);
    await rec.approve(name, { id: q.id }, undefined, env);
    const before = fs.readFileSync(path.join(dir, 'plan.json'), 'utf8');
    const r = await rec.undoLast(name, { ruling: '' }, env);
    assert.equal(r.ok, false);
    assert.equal(fs.readFileSync(path.join(dir, 'plan.json'), 'utf8'), before);
  });
});

test('an old assistant ruling still reads and renders', async () => {
  await withProject(async (env, name, dir) => {
    await seed(env, name);
    const p = planOf(dir);
    p.rulings.push({ id: 'r-old', at: '2026-12-03T15:00:00.000Z', by: 'Todd', question: 'Enable Claude Code for this project', answer: 'Enabled', changes: [], warnings: [], outside: null });
    writeJsonAtomic(path.join(dir, 'plan.json'), p);
    const read = await rec.readRecord(name, env);
    assert.deepEqual(read.problems, []);
    assert.equal(read.plan.rulings.at(-1).answer, 'Enabled');
    const computed = await computeProject(name, {}, env);
    assert.ok(computed.events.some((e) => e.kind === 'ruling' && e.id === 'r-old'));
    assert.equal(rec.setAssistant, undefined, 'the switch itself is gone');
  });
});

// ---------- the moves of Check the PRs, and what the hub saw (step t21) ----------
const move = (o = {}) => ({ step: 's1', status: 'in review', note: 'PR #12 out of draft', headline: 'PR #12 out of draft', at: '2026-12-10T18:00:00.000Z', day: '2026-12-10', pr: { repo: 'o/shop', number: 12 }, ...o });

test('the moves are written in one go, under each event\'s day, set by the pull request', async () => {
  await withProject(async (env, name, dir) => {
    await seed(env, name);
    const r = await rec.applyMoves(name, [move()], env);
    assert.equal(r.ok, true);
    assert.deepEqual(r.moved.map((m) => m.step), ['s1']);
    const s = planOf(dir).steps[0];
    assert.equal(s.history['2026-12-10'], 'in review (PR #12 out of draft)');
    assert.equal(s.headline, 'PR #12 out of draft');
    assert.deepEqual(s.set, { at: '2026-12-10T18:00:00.000Z', by: 'pr', pr: { repo: 'o/shop', number: 12 } });
    // statuses are not rulings
    assert.equal(planOf(dir).rulings.length, 1);
  });
});

test('a move for a step removed meanwhile is skipped', async () => {
  await withProject(async (env, name) => {
    await seed(env, name);
    const r = await rec.applyMoves(name, [move({ step: 's9' }), move()], env);
    assert.deepEqual(r.moved.map((m) => m.step), ['s1']);
  });
});

test('a press while a hand edit waits keeps the hand edit flagged', async () => {
  await withProject(async (env, name, dir) => {
    await seed(env, name);
    hand(dir, (p) => p.goals.push({ id: 'g9', title: 'By hand' }));
    await rec.applyMoves(name, [move()], env);
    const out = (await rec.readRecord(name, env)).outside;
    assert.match(out.summary, /g9/);
    assert.doesNotMatch(out.summary, /s1/);
  });
});

test('what the hub saw survives a restart', async () => {
  await withProject(async (env, name, dir) => {
    await seed(env, name);
    assert.deepEqual(rec.readSeen(name, env), {});
    const seen = { 'o/shop#12': { draft: false, at: '2026-12-10T08:00:00Z', clean: { commit: 'b2', at: '2026-12-10T09:00:00Z' } } };
    rec.writeSeen(name, seen, env);
    assert.deepEqual(rec.readSeen(name, env), seen);
    fs.writeFileSync(path.join(dir, '.seen.json'), '{ not json');
    assert.deepEqual(rec.readSeen(name, env), {});
  });
});

test('undo keeps who set a step\'s status, and does not count it as a change (review of PR 33)', async () => {
  await withProject(async (env, name, dir) => {
    await seed(env, name);
    const q = await ask(env, name, [addGoal('g2')]);
    await rec.approve(name, { id: q.id }, undefined, env);
    await rec.setStatus(name, { step: 's1', status: 'in work', now: new Date('2026-12-05T15:30:00Z') }, env);
    const r = await rec.undoLast(name, {}, env);
    assert.equal(r.ok, true);
    assert.deepEqual(planOf(dir).steps[0].set, { at: '2026-12-05T15:30:00.000Z', by: 'hand' });
    assert.ok(!JSON.stringify(r.ruling.changes).includes('"set"'), JSON.stringify(r.ruling.changes));
  });
});

test('the moves are worked out on the plan as it is when they are written, so a hand status logged meanwhile wins (review of PR 33)', async () => {
  await withProject(async (env, name, dir) => {
    await seed(env, name);
    // while the press reads GitHub, a hand status is logged after the pull request's event
    await rec.setStatus(name, { step: 's1', status: 'in work', note: 'VM test first', now: new Date('2026-12-10T20:00:00Z') }, env);
    let given = null;
    const r = await rec.applyMoves(name, (plan) => {
      given = plan;
      const s = plan.steps.find((x) => x.id === 's1');
      return Date.parse(s.set.at) < Date.parse(move().at) ? [move()] : [];
    }, env);
    assert.equal(r.ok, true);
    assert.deepEqual(r.moved, []);
    assert.equal(given.steps[0].set.by, 'hand');
    assert.match(Object.values(planOf(dir).steps[0].history).at(-1), /^in work \(VM test first\)$/);
  });
});

// ---------- the goals' order (step t53) ----------
const goalIds = (dir) => planOf(dir).goals.map((g) => g.id);
const threeGoals = async (env, name) => { const q = await ask(env, name, [addGoal('g1'), addGoal('g2'), addGoal('g3')]); await rec.approve(name, { id: q.id }, undefined, env); };

test('setOrder rewrites the goals in the order given, with no ruling', async () => {
  await withProject(async (env, name, dir) => {
    await threeGoals(env, name);
    const rulings = planOf(dir).rulings.length;
    const set = await rec.setOrder(name, { goals: ['g3', 'g1', 'g2'] }, env);
    assert.equal(set.ok, true);
    assert.equal(set.at, rec.orderSetAt(name, env), 'it says when the order was set');
    // the clock stepped back (or two writes in one millisecond): the time still moves forward, so a page never
    // takes an older plan for one that has its write
    const ahead = new Date(Date.now() + 3600000).toISOString();
    fs.writeFileSync(path.join(dir, '.order.json'), JSON.stringify({ at: ahead }));
    const again = await rec.setOrder(name, { goals: ['g3', 'g1', 'g2'] }, env);
    assert.ok(again.at > ahead, `${again.at} after ${ahead}`);
    assert.deepEqual(goalIds(dir), ['g3', 'g1', 'g2']);
    assert.equal(planOf(dir).rulings.length, rulings);
    assert.equal((await rec.readRecord(name, env)).outside, null);
  });
});

test('setOrder refuses an order that is not every goal once, and leaves the plan as it was', async () => {
  await withProject(async (env, name, dir) => {
    await threeGoals(env, name);
    for (const goals of [['g1', 'g1', 'g2'], ['g1', 'g2'], ['g1', 'g2', 'g3', 'g9'], ['g1', 'g2', 'zz'], 'g1,g2,g3', [1, 2, 3], undefined]) {
      const r = await rec.setOrder(name, { goals }, env);
      assert.equal(r.ok, false, JSON.stringify(goals));
      assert.match(r.problems.join(' '), /every goal/);
      assert.deepEqual(goalIds(dir), ['g1', 'g2', 'g3']);
    }
  });
});

test('setOrder keeps a hand edit waiting for a ruling flagged', async () => {
  await withProject(async (env, name, dir) => {
    await threeGoals(env, name);
    hand(dir, (p) => p.goals.push({ id: 'g9', title: 'By hand' }));
    assert.equal((await rec.setOrder(name, { goals: ['g9', 'g3', 'g2', 'g1'] }, env)).ok, true);
    assert.deepEqual(goalIds(dir), ['g9', 'g3', 'g2', 'g1']);
    const out = (await rec.readRecord(name, env)).outside;
    assert.match(out.summary, /g9/);
    assert.doesNotMatch(out.summary, /g[123]/, 'the reorder itself is not a hand edit');
  });
});

test('a goal added after a reorder goes to the end, and Undo keeps the owner\'s order', async () => {
  await withProject(async (env, name, dir) => {
    await threeGoals(env, name);
    await rec.setOrder(name, { goals: ['g3', 'g1', 'g2'] }, env);
    const q = await ask(env, name, [addGoal('g4')]);
    await rec.approve(name, { id: q.id }, undefined, env);
    assert.deepEqual(goalIds(dir), ['g3', 'g1', 'g2', 'g4']);
    await rec.setOrder(name, { goals: ['g4', 'g2', 'g3', 'g1'] }, env);
    // undoing the ruling that added g4 takes g4 away and keeps the rest in the owner's order
    assert.equal((await rec.undoLast(name, {}, env)).ok, true);
    assert.deepEqual(goalIds(dir), ['g2', 'g3', 'g1']);
    // a goal the undone ruling removed comes back at the end
    const q2 = await ask(env, name, [{ op: 'remove', kind: 'goal', id: 'g3' }]);
    await rec.approve(name, { id: q2.id }, undefined, env);
    await rec.setOrder(name, { goals: ['g1', 'g2'] }, env);
    assert.equal((await rec.undoLast(name, {}, env)).ok, true);
    assert.deepEqual(goalIds(dir), ['g1', 'g2', 'g3']);
  });
});

// ---------- a title corrected with no approval (step t57) ----------
const titled = async (env, name) => { const q = await ask(env, name, [addGoal('g1', 'Plan on the map'), addStep('s1')]); await rec.approve(name, { id: q.id }, undefined, env); };
const NOW = new Date(Date.now() + 3600000); // after any ruling the tests make
// waits until the clock is past a moment, so what is made next is stamped after it (no fixed sleep: timers are
// coarse on some systems)
const clockPast = async (at) => { const t = Date.parse(at); while (Date.now() <= t) await new Promise((r) => setImmediate(r)); };

test('renameItem corrects a step\'s or goal\'s title with no ruling, and keeps a mark', async () => {
  await withProject(async (env, name, dir) => {
    await titled(env, name);
    const rulings = planOf(dir).rulings.length;
    const r = await rec.renameItem(name, { id: 's1', title: '  Step one, fixed ', now: NOW }, env);
    assert.deepEqual(r, { ok: true, kind: 'step', from: 'Step s1', to: 'Step one, fixed' });
    const s = planOf(dir).steps[0];
    assert.equal(s.title, 'Step one, fixed');
    assert.deepEqual(s.renamed, { from: 'Step s1', to: 'Step one, fixed', at: NOW.toISOString(), by: 'Claude Code' });
    assert.equal(planOf(dir).rulings.length, rulings);
    const g = await rec.renameItem(name, { id: 'g1', title: 'Plan on the page', now: NOW }, env);
    assert.deepEqual(g, { ok: true, kind: 'goal', from: 'Plan on the map', to: 'Plan on the page' });
    assert.deepEqual(planOf(dir).goals[0].renamed, { from: 'Plan on the map', to: 'Plan on the page', at: NOW.toISOString(), by: 'Claude Code' });
    assert.equal(planOf(dir).rulings.length, rulings);
  });
});

test('a second rename keeps the first from; renaming back to it removes the mark', async () => {
  await withProject(async (env, name, dir) => {
    await titled(env, name);
    await rec.renameItem(name, { id: 's1', title: 'One', now: NOW }, env);
    const later = new Date(NOW.getTime() + 1000);
    await rec.renameItem(name, { id: 's1', title: 'Two', now: later }, env);
    assert.deepEqual(planOf(dir).steps[0].renamed, { from: 'Step s1', to: 'Two', at: later.toISOString(), by: 'Claude Code' });
    const r = await rec.renameItem(name, { id: 's1', title: 'Step s1', now: later }, env);
    assert.equal(r.ok, true);
    assert.equal(planOf(dir).steps[0].renamed, undefined);
    assert.equal(planOf(dir).steps[0].title, 'Step s1');
  });
});

test('a ruling after a rename ends the mark: the next rename starts from the new title', async () => {
  await withProject(async (env, name, dir) => {
    await titled(env, name);
    await rec.renameItem(name, { id: 's1', title: 'One' }, env);
    await clockPast(planOf(dir).steps[0].renamed.at);
    const q = await ask(env, name, [addGoal('g2')]);
    await rec.approve(name, { id: q.id }, undefined, env);
    await rec.renameItem(name, { id: 's1', title: 'Two' }, env);
    assert.equal(planOf(dir).steps[0].renamed.from, 'One');
  });
});

test('a rename is refused with the reason and writes nothing', async () => {
  await withProject(async (env, name, dir) => {
    await titled(env, name);
    const before = fs.readFileSync(path.join(dir, 'plan.json'), 'utf8');
    const cases = [['x9', 'Fine', /There is no goal or step x9/], ['s1', '', /title/], ['s1', '   ', /title/], ['s1', 'x'.repeat(201), /200/], ['s1', 'two\nlines', /one line/], ['s1', 5, /title/]];
    for (const [id, title, re] of cases) {
      const r = await rec.renameItem(name, { id, title }, env);
      assert.equal(r.ok, false, String(id) + String(title));
      assert.match(r.problems.join(' '), re);
    }
    assert.equal(fs.readFileSync(path.join(dir, 'plan.json'), 'utf8'), before);
    assert.equal((await rec.renameItem(name, { id: 's1', title: 'x'.repeat(200) }, env)).ok, true, '200 is allowed');
  });
});

test('undoRename puts the old title back and removes the mark; refused once the title changed since', async () => {
  await withProject(async (env, name, dir) => {
    await titled(env, name);
    await rec.renameItem(name, { id: 's1', title: 'One' }, env);
    const u = await rec.undoRename(name, { id: 's1' }, env);
    assert.deepEqual(u, { ok: true, title: 'Step s1' });
    assert.equal(planOf(dir).steps[0].title, 'Step s1');
    assert.equal(planOf(dir).steps[0].renamed, undefined);
    assert.equal((await rec.undoRename(name, { id: 's1' }, env)).ok, false, 'no mark, nothing to undo');
    await rec.renameItem(name, { id: 's1', title: 'One' }, env);
    const q = await ask(env, name, [{ op: 'update', kind: 'step', id: 's1', value: { title: 'Approved title' } }]);
    await rec.approve(name, { id: q.id }, undefined, env);
    const r = await rec.undoRename(name, { id: 's1' }, env);
    assert.equal(r.ok, false);
    assert.match(r.problems.join(' '), /changed since/);
    assert.equal(planOf(dir).steps[0].title, 'Approved title');
    assert.equal((await rec.undoRename(name, { id: 'zz' }, env)).ok, false);
  });
});

test('a rename made while a hand edit waits for a ruling keeps the hand edit flagged', async () => {
  await withProject(async (env, name, dir) => {
    await titled(env, name);
    hand(dir, (p) => p.goals.push({ id: 'g9', title: 'By hand' }));
    assert.equal((await rec.renameItem(name, { id: 's1', title: 'One' }, env)).ok, true);
    assert.equal((await rec.undoRename(name, { id: 's1' }, env)).ok, true);
    await rec.renameItem(name, { id: 's1', title: 'Again' }, env);
    const out = (await rec.readRecord(name, env)).outside;
    assert.match(out.summary, /g9/);
    assert.doesNotMatch(out.summary, /s1|Again/, 'the rename itself is not a hand edit');
  });
});

test('validatePlan refuses a renamed that is not the mark\'s shape', async () => {
  const { validatePlan } = await hubLib('plan.mjs');
  const plan = (renamed) => ({ goals: [{ id: 'g1', title: 'A', renamed }], steps: [], rulings: [] });
  assert.deepEqual(validatePlan(plan(undefined)), []);
  assert.deepEqual(validatePlan(plan({ from: 'A', to: 'B', at: '2026-12-11T10:00:00.000Z', by: 'Claude Code' })), []);
  for (const bad of [{ from: 'A' }, 'x', { from: 'A', to: 'B', at: 'nope', by: 'Claude Code' }, { from: 1, to: 'B', at: '2026-12-11T10:00:00.000Z', by: 'x' }]) {
    assert.match(validatePlan(plan(bad)).join(' '), /renamed/);
  }
});

test('a rename is refused over a title edited by hand and waiting for a ruling; another item may still be renamed', async () => {
  await withProject(async (env, name, dir) => {
    await titled(env, name);
    hand(dir, (p) => { p.goals[0].title = 'Hand title'; });
    const before = fs.readFileSync(path.join(dir, 'plan.json'), 'utf8');
    const r = await rec.renameItem(name, { id: 'g1', title: 'Fixed' }, env);
    assert.equal(r.ok, false);
    assert.match(r.problems.join(' '), /g1.*changed by hand.*ruling/);
    assert.equal(fs.readFileSync(path.join(dir, 'plan.json'), 'utf8'), before);
    assert.match((await rec.readRecord(name, env)).outside.summary, /g1/, 'the flag stays');
    assert.equal((await rec.renameItem(name, { id: 's1', title: 'Other' }, env)).ok, true);
  });
});

test('undoRename is refused once a ruling was made after the rename', async () => {
  await withProject(async (env, name, dir) => {
    await titled(env, name);
    await rec.renameItem(name, { id: 's1', title: 'One' }, env);
    await clockPast(planOf(dir).steps[0].renamed.at);
    const q = await ask(env, name, [addGoal('g2')]);
    await rec.approve(name, { id: q.id }, undefined, env);
    const r = await rec.undoRename(name, { id: 's1' }, env);
    assert.equal(r.ok, false);
    assert.match(r.problems.join(' '), /ruling/);
    assert.equal(planOf(dir).steps[0].title, 'One');
  });
});

test('a question cannot set a renamed mark, and a mark must be by Claude Code', async () => {
  const { applyChanges, validatePlan } = await hubLib('plan.mjs');
  const mark = { from: 'A', to: 'B', at: '2026-12-11T10:00:00.000Z', by: 'Claude Code' };
  const p = { goals: [{ id: 'g1', title: 'A' }], steps: [], rulings: [] };
  const up = applyChanges(p, [{ op: 'update', kind: 'goal', id: 'g1', value: { renamed: mark } }]);
  assert.match(up.problems.join(' '), /renamed.*by the hub/);
  const add = applyChanges(p, [{ op: 'add', kind: 'goal', id: 'g2', value: { title: 'X', renamed: mark } }]);
  assert.match(add.problems.join(' '), /renamed.*by the hub/);
  assert.match(validatePlan({ ...p, goals: [{ id: 'g1', title: 'B', renamed: { ...mark, by: 'Mallory' } }] }).join(' '), /renamed/);
});

// ---------- the whole-branch review of step t57 ----------
// the plan as the hub writes it (plan, baseline and hash), so nothing reads as a hand edit
const asHub = (dir, fn) => {
  const p = planOf(dir);
  fn(p);
  const text = JSON.stringify(p, null, 2) + '\n';
  fs.writeFileSync(path.join(dir, 'plan.json'), text);
  fs.writeFileSync(path.join(dir, '.written.json'), text);
  fs.writeFileSync(path.join(dir, '.written'), crypto.createHash('sha256').update(text).digest('hex') + '\n');
};

test('an undo of another ruling keeps a rename made since', async () => {
  await withProject(async (env, name, dir) => {
    await titled(env, name);
    const q = await ask(env, name, [addGoal('g9')]);
    await rec.approve(name, { id: q.id }, undefined, env);
    await clockPast(planOf(dir).rulings.at(-1).at);
    await rec.renameItem(name, { id: 's1', title: 'Fixed' }, env);
    await rec.renameItem(name, { id: 'g1', title: 'Goal fixed' }, env);
    const marks = { s1: planOf(dir).steps[0].renamed, g1: planOf(dir).goals[0].renamed };
    assert.equal((await rec.undoLast(name, {}, env)).ok, true);
    const p = planOf(dir);
    assert.deepEqual(p.goals.map((g) => g.id), ['g1'], 'the ruling undone is undone');
    assert.equal(p.steps[0].title, 'Fixed');
    assert.deepEqual(p.steps[0].renamed, marks.s1);
    assert.equal(p.goals[0].title, 'Goal fixed');
    assert.deepEqual(p.goals[0].renamed, marks.g1);
  });
});

test('an undo of a ruling that set the title itself takes the rename away too', async () => {
  await withProject(async (env, name, dir) => {
    await titled(env, name);
    const q = await ask(env, name, [{ op: 'update', kind: 'step', id: 's1', value: { title: 'Ruled' } }, { op: 'update', kind: 'goal', id: 'g1', value: { title: 'Goal ruled' } }]);
    await rec.approve(name, { id: q.id }, undefined, env);
    await clockPast(planOf(dir).rulings.at(-1).at);
    await rec.renameItem(name, { id: 's1', title: 'Fixed' }, env);
    await rec.renameItem(name, { id: 'g1', title: 'Goal fixed' }, env);
    assert.equal((await rec.undoLast(name, {}, env)).ok, true);
    const p = planOf(dir);
    assert.equal(p.steps[0].title, 'Step s1');
    assert.equal(p.steps[0].renamed, undefined);
    assert.equal(p.goals[0].title, 'Plan on the map');
    assert.equal(p.goals[0].renamed, undefined);
  });
});

test('a rename is stamped after the latest ruling, even when the clock stepped back', async () => {
  await withProject(async (env, name, dir) => {
    await titled(env, name);
    const ahead = new Date(Date.now() + 3600000).toISOString();
    asHub(dir, (p) => { p.rulings[p.rulings.length - 1].at = ahead; });
    assert.equal((await rec.renameItem(name, { id: 's1', title: 'Fixed' }, env)).ok, true);
    const mark = planOf(dir).steps[0].renamed;
    assert.ok(mark.at > ahead, `${mark.at} after ${ahead}`);
    assert.deepEqual(await rec.undoRename(name, { id: 's1' }, env), { ok: true, title: 'Step s1' }, 'the mark is still shown, so Undo works');
  });
});

test('a title with a line or paragraph separator is refused as more than one line', async () => {
  await withProject(async (env, name, dir) => {
    await titled(env, name);
    for (const title of ['one\u2028two', 'one\u2029two']) {
      const r = await rec.renameItem(name, { id: 's1', title }, env);
      assert.equal(r.ok, false, JSON.stringify(title));
      assert.match(r.problems.join(' '), /one line/);
    }
    assert.equal(planOf(dir).steps[0].title, 'Step s1');
  });
});

test('undoRename keeps a note of the undo, for the paired session to hear', async () => {
  await withProject(async (env, name, dir) => {
    await titled(env, name);
    const before = new Date(Date.now() - 1000).toISOString();
    assert.deepEqual(rec.renamesUndoneAfter(name, before, env), []);
    await rec.renameItem(name, { id: 's1', title: 'Fixed' }, env);
    assert.equal((await rec.undoRename(name, { id: 's1' }, env)).ok, true);
    const undone = rec.renamesUndoneAfter(name, before, env);
    assert.equal(undone.length, 1);
    assert.deepEqual({ ...undone[0], at: 'x' }, { id: 's1', from: 'Step s1', to: 'Fixed', at: 'x' });
    assert.deepEqual(rec.renamesUndoneAfter(name, undone[0].at, env), [], 'only those after the moment given');
    assert.equal((await rec.undoRename(name, { id: 's1' }, env)).ok, false);
    assert.equal(rec.renamesUndoneAfter(name, before, env).length, 1, 'a refused undo notes nothing');
  });
});

// ---------- CodeRabbit round 1 on step t57 ----------
test('two undos after a ruling stamped ahead of the clock are each told: the second note is later than the first', async () => {
  await withProject(async (env, name, dir) => {
    await titled(env, name);
    const ahead = new Date(Date.now() + 3600000).toISOString();
    asHub(dir, (p) => { p.rulings[p.rulings.length - 1].at = ahead; });
    await rec.renameItem(name, { id: 's1', title: 'Fixed' }, env);
    assert.equal((await rec.undoRename(name, { id: 's1' }, env)).ok, true);
    const [first] = rec.renamesUndoneAfter(name, '', env);
    assert.ok(first.at > ahead, `${first.at} after ${ahead}`);
    // the session hears the first: heard moves to its moment
    await rec.renameItem(name, { id: 's1', title: 'Fixed again' }, env);
    assert.equal((await rec.undoRename(name, { id: 's1' }, env)).ok, true);
    const after = rec.renamesUndoneAfter(name, first.at, env);
    assert.deepEqual(after.map((u) => u.to), ['Fixed again'], 'the second undo is still told');
    assert.ok(after[0].at > first.at, `${after[0].at} after ${first.at}`);
  });
});

test('a ruling with no date, or one that does not parse, counts as made after a rename: the line hides and Undo is refused', async () => {
  const { renameShown } = await hubLib('plan.mjs');
  const mark = { at: '2026-12-11T10:00:00.000Z' };
  assert.equal(renameShown({ rulings: [{ at: '2026-12-11T09:00:00.000Z' }] }, mark), true, 'a ruling before it leaves it shown');
  assert.equal(renameShown({ rulings: [{ at: '2026-12-11T11:00:00.000Z' }] }, mark), false);
  for (const at of ['nope', undefined, '', 5]) {
    assert.equal(renameShown({ rulings: [{ at: '2026-12-11T09:00:00.000Z' }, { at }] }, mark), false, JSON.stringify(at));
  }
  await withProject(async (env, name, dir) => {
    await titled(env, name);
    await rec.renameItem(name, { id: 's1', title: 'Fixed' }, env);
    asHub(dir, (p) => { p.rulings[0].at = 'not a date'; });
    const r = await rec.undoRename(name, { id: 's1' }, env);
    assert.equal(r.ok, false);
    assert.match(r.problems.join(' '), /A ruling was made after s1 was renamed/);
    assert.equal(planOf(dir).steps[0].title, 'Fixed');
  });
});

// ---------- step t58: hold a step on an approval or choice ----------
const twoSteps = async (env, name) => { const q = await ask(env, name, [addGoal('g1', 'Plan on the map'), addStep('s1'), addStep('s2'), addStep('s3')]); await rec.approve(name, { id: q.id }, undefined, env); };
const OPTS = [{ name: 'A', tradeoff: 'first' }, { name: 'B', tradeoff: 'second' }];

test('holdStep holds a step on an open question or choice, with no ruling', async () => {
  await withProject(async (env, name, dir) => {
    await twoSteps(env, name);
    const rulings = planOf(dir).rulings.length;
    const q = await ask(env, name, [addGoal('g7')], 'Which layout?');
    const r = await rec.holdStep(name, { step: 's1', on: q.id, reason: '  Waits on the layout pick ', now: NOW }, env);
    const held = { on: q.id, reason: 'Waits on the layout pick', at: NOW.toISOString(), by: 'Claude Code' };
    assert.deepEqual(r, { ok: true, held });
    assert.deepEqual(planOf(dir).steps[0].held, held);
    const c = await rec.choose(name, { question: 'Which?', options: OPTS }, env);
    assert.equal((await rec.holdStep(name, { step: 's2', on: c.id, reason: 'Needs the pick', now: NOW }, env)).ok, true);
    assert.equal(planOf(dir).steps[1].held.on, c.id);
    assert.equal(planOf(dir).rulings.length, rulings);
  });
});

test('a new hold replaces the old; off removes it; off with none is refused', async () => {
  await withProject(async (env, name, dir) => {
    await twoSteps(env, name);
    const a = await ask(env, name, [addGoal('g7')], 'A?');
    const b = await ask(env, name, [addGoal('g8')], 'B?');
    await rec.holdStep(name, { step: 's1', on: a.id, reason: 'one' }, env);
    await rec.holdStep(name, { step: 's1', on: b.id, reason: 'two' }, env);
    assert.equal(planOf(dir).steps[0].held.on, b.id);
    assert.equal(planOf(dir).steps[0].held.reason, 'two');
    assert.deepEqual(await rec.holdStep(name, { step: 's1', off: true }, env), { ok: true, held: null });
    assert.equal(planOf(dir).steps[0].held, undefined);
    const again = await rec.holdStep(name, { step: 's1', off: true }, env);
    assert.equal(again.ok, false);
    assert.match(again.problems.join(' '), /s1 is not held/);
  });
});

test('a hold is refused with the reason and writes nothing', async () => {
  await withProject(async (env, name, dir) => {
    await twoSteps(env, name);
    const q = await ask(env, name, [addGoal('g7')], 'A?');
    await rec.setStatus(name, { step: 's3', status: 'done' }, env);
    const decided = await ask(env, name, [addGoal('g8')], 'B?');
    await rec.approve(name, { id: decided.id }, undefined, env);
    const before = fs.readFileSync(path.join(dir, 'plan.json'), 'utf8');
    const cases = [
      [{ step: 'x9', on: q.id, reason: 'r' }, /There is no step x9/],
      [{ step: 'g1', on: q.id, reason: 'r' }, /g1 is a goal: only a step can be held/],
      [{ step: 's3', on: q.id, reason: 'r' }, /s3 is done/],
      [{ step: 's1', on: 'q-nothing', reason: 'r' }, /no open approval or choice q-nothing/],
      [{ step: 's1', on: decided.id, reason: 'r' }, new RegExp(`no open approval or choice ${decided.id}`)],
      [{ step: 's1', on: q.id, reason: '   ' }, /1 to 200 characters/],
      [{ step: 's1', on: q.id, reason: 'x'.repeat(201) }, /1 to 200 characters/],
      [{ step: 's1', on: q.id, reason: 'one\ntwo' }, /one line/],
      [{ step: 's1', on: q.id, reason: 'one two' }, /one line/],
      [{ step: 's1', reason: 'r' }, /names the approval or choice/],
    ];
    for (const [body, why] of cases) {
      const r = await rec.holdStep(name, body, env);
      assert.equal(r.ok, false, JSON.stringify(body));
      assert.match(r.problems.join(' '), why);
    }
    assert.equal(fs.readFileSync(path.join(dir, 'plan.json'), 'utf8'), before);
  });
});

test('approving, declining, picking or none of these drops every hold on that card in the same write', async () => {
  await withProject(async (env, name, dir) => {
    await twoSteps(env, name);
    const held = (id) => planOf(dir).steps.find((s) => s.id === id).held;
    // approve: two steps on one card, a third on another keeps its hold
    const a = await ask(env, name, [addGoal('g7')], 'A?');
    const other = await ask(env, name, [addGoal('g8')], 'B?');
    await rec.holdStep(name, { step: 's1', on: a.id, reason: 'r' }, env);
    await rec.holdStep(name, { step: 's2', on: a.id, reason: 'r' }, env);
    await rec.holdStep(name, { step: 's3', on: other.id, reason: 'r' }, env);
    assert.equal((await rec.approve(name, { id: a.id }, undefined, env)).ok, true);
    assert.equal(held('s1'), undefined);
    assert.equal(held('s2'), undefined);
    assert.equal(held('s3').on, other.id);
    // decline
    assert.equal((await rec.decline(name, { id: other.id }, env)).ok, true);
    assert.equal(held('s3'), undefined);
    // pick, and none of these
    const c1 = await rec.choose(name, { question: 'One?', options: OPTS }, env);
    const c2 = await rec.choose(name, { question: 'Two?', options: OPTS }, env);
    await rec.holdStep(name, { step: 's1', on: c1.id, reason: 'r' }, env);
    await rec.holdStep(name, { step: 's2', on: c2.id, reason: 'r' }, env);
    assert.equal((await rec.pick(name, { id: c1.id, option: 0 }, env)).ok, true);
    assert.equal(held('s1'), undefined);
    assert.equal(held('s2').on, c2.id);
    assert.equal((await rec.noneOfThese(name, { id: c2.id }, env)).ok, true);
    assert.equal(held('s2'), undefined);
  });
});

test('a withdrawn question or choice drops its holds', async () => {
  await withProject(async (env, name, dir) => {
    await twoSteps(env, name);
    const q = await ask(env, name, [addGoal('g7')], 'A?');
    const c = await rec.choose(name, { question: 'One?', options: OPTS }, env);
    await rec.holdStep(name, { step: 's1', on: q.id, reason: 'r' }, env);
    await rec.holdStep(name, { step: 's2', on: c.id, reason: 'r' }, env);
    assert.equal((await rec.withdraw(name, { id: q.id }, env)).ok, true);
    assert.equal((await rec.withdrawChoice(name, { id: c.id }, env)).ok, true);
    assert.equal(planOf(dir).steps[0].held, undefined);
    assert.equal(planOf(dir).steps[1].held, undefined);
  });
});

test('a question\'s change cannot set held', async () => {
  const { applyChanges } = await hubLib('plan.mjs');
  const plan = { goals: [{ id: 'g1', title: 'G' }], steps: [{ id: 's1', goal: 'g1', title: 'S', history: {} }], rulings: [] };
  const mark = { on: 'q-1', reason: 'r', at: NOW.toISOString(), by: 'Claude Code' };
  for (const c of [{ op: 'update', kind: 'step', id: 's1', value: { held: mark } }, { op: 'add', kind: 'step', id: 's2', value: { goal: 'g1', title: 'T', held: mark } }]) {
    const r = applyChanges(plan, [c], { by: 'Todd', at: NOW.toISOString() });
    assert.match(r.problems.join(' '), /"held" is written by the hub/);
  }
});

test('validatePlan refuses a held that is not the mark\'s shape, or on a goal', async () => {
  const { validatePlan } = await hubLib('plan.mjs');
  const plan = (held, onGoal = false) => ({ goals: [{ id: 'g1', title: 'A', ...(onGoal ? { held } : {}) }], steps: [{ id: 's1', goal: 'g1', title: 'S', ...(onGoal ? {} : { held }) }], rulings: [] });
  const good = { on: 'q-1', reason: 'Waits', at: NOW.toISOString(), by: 'Claude Code' };
  assert.deepEqual(validatePlan(plan(good)), []);
  for (const bad of [{ ...good, by: 'Todd' }, { ...good, on: '' }, { ...good, reason: '' }, { ...good, reason: 'a\nb' }, { ...good, at: 'nope' }, 'held']) {
    assert.ok(validatePlan(plan(bad)).length, JSON.stringify(bad));
  }
  assert.ok(validatePlan(plan(good, true)).length, 'a goal cannot be held');
});

test('a hold made while a hand edit waits for a ruling keeps the hand edit flagged', async () => {
  await withProject(async (env, name, dir) => {
    await twoSteps(env, name);
    const q = await ask(env, name, [addGoal('g7')], 'A?');
    hand(dir, (p) => p.goals.push({ id: 'g9', title: 'By hand' }));
    assert.equal((await rec.holdStep(name, { step: 's1', on: q.id, reason: 'r' }, env)).ok, true);
    const out = (await rec.readRecord(name, env)).outside;
    assert.match(out.summary, /g9/);
    assert.doesNotMatch(out.summary, /s1/, 'the hold itself is not a hand edit');
  });
});

test('undo keeps the holds as they are now: it neither ends a live hold nor brings back one whose card was settled (t58 review)', async () => {
  await withProject(async (env, name, dir) => {
    await twoSteps(env, name);
    const qa = await ask(env, name, [addGoal('g7')], 'First?');
    await rec.holdStep(name, { step: 's1', on: qa.id, reason: 'Waits on A', now: NOW }, env);
    await rec.approve(name, { id: qa.id }, undefined, env);
    const qc = await ask(env, name, [addGoal('g8')], 'Second?');
    await rec.holdStep(name, { step: 's3', on: qc.id, reason: 'Waits on C', now: NOW }, env);
    const u = await rec.undoLast(name, {}, env);
    assert.equal(u.ok, true);
    const steps = planOf(dir).steps;
    assert.equal(steps.find((s) => s.id === 's1').held, undefined, 'the settled card\'s hold stays gone');
    assert.equal(steps.find((s) => s.id === 's3').held?.on, qc.id, 'the live hold stays');
    const undo = planOf(dir).rulings.at(-1);
    assert.ok(!undo.changes.some((c) => (c.fields || []).includes('held')), 'a hold is not part of the undo ruling');
  });
});

test('a pick drops the choice\'s holds in the ruling\'s own write, so a stop before the choice file is written leaves none (t58, CodeRabbit)', async () => {
  await withProject(async (env, name, dir) => {
    await twoSteps(env, name);
    const c = await rec.choose(name, { question: 'Which?', options: OPTS }, env);
    await rec.holdStep(name, { step: 's1', on: c.id, reason: 'Needs the pick', now: NOW }, env);
    const jam = path.join(dir, `choices.json.tmp-${process.pid}`);
    fs.mkdirSync(jam);
    let stopped = false;
    try { const r = await rec.pick(name, { id: c.id, option: 0 }, env); stopped = !r || r.ok === false; } catch { stopped = true; }
    fs.rmSync(jam, { recursive: true, force: true });
    assert.ok(stopped, 'the jam stopped the choice file\'s write');
    assert.ok(readJson(path.join(dir, 'choices.json')).some((x) => x.id === c.id), 'the choice is still listed');
    assert.ok(planOf(dir).rulings.some((r) => r.questionId === c.id), 'the ruling was written');
    assert.equal(planOf(dir).steps[0].held, undefined, 'and the hold went with it');
    // the choice is still listed beside its ruling: a new hold on it is refused
    const again = await rec.holdStep(name, { step: 's2', on: c.id, reason: 'Late', now: NOW }, env);
    assert.equal(again.ok, false);
    assert.equal(planOf(dir).steps[1].held, undefined);
  });
});

test('undo brings back a step an approval removed without the hold that approval ended (t58, CodeRabbit)', async () => {
  await withProject(async (env, name, dir) => {
    await twoSteps(env, name);
    const q = await ask(env, name, [{ op: 'remove', kind: 'step', id: 's1' }], 'Drop s1?');
    await rec.holdStep(name, { step: 's1', on: q.id, reason: 'Waits on the drop', now: NOW }, env);
    await rec.approve(name, { id: q.id }, undefined, env);
    assert.equal(planOf(dir).steps.some((s) => s.id === 's1'), false);
    assert.equal((await rec.undoLast(name, {}, env)).ok, true);
    const s1 = planOf(dir).steps.find((s) => s.id === 's1');
    assert.ok(s1, 'the step is back');
    assert.equal(s1.held, undefined, 'without its old hold');
  });
});

test('None of these after a stopped pick drops holds on the approval that pick left, and keeps holds on other cards (t58, CodeRabbit)', async () => {
  await withProject(async (env, name, dir) => {
    await twoSteps(env, name);
    const c = await rec.choose(name, { question: 'Which?', options: [{ name: 'A', tradeoff: 'first', changes: [addGoal('g9')] }, { name: 'B', tradeoff: 'second' }] }, env);
    const other = await ask(env, name, [addGoal('g8')], 'Other?');
    const jam = path.join(dir, `plan.json.tmp-${process.pid}`);
    fs.mkdirSync(jam);
    let stopped = false;
    try { const r = await rec.pick(name, { id: c.id, option: 0 }, env); stopped = !r || r.ok === false; } catch { stopped = true; }
    fs.rmSync(jam, { recursive: true, force: true });
    assert.ok(stopped, 'the jam stopped the ruling\'s write');
    const left = readJson(path.join(dir, 'questions.json')).find((q) => q.fromChoice === c.id);
    assert.ok(left, 'the stopped pick left its approval');
    assert.equal((await rec.holdStep(name, { step: 's1', on: left.id, reason: 'Waits on the pick', now: NOW }, env)).ok, true);
    assert.equal((await rec.holdStep(name, { step: 's2', on: other.id, reason: 'Waits on other', now: NOW }, env)).ok, true);
    assert.equal((await rec.noneOfThese(name, { id: c.id }, env)).ok, true);
    assert.equal(readJson(path.join(dir, 'questions.json')).some((q) => q.id === left.id), false, 'the left approval is gone');
    assert.equal(planOf(dir).steps[0].held, undefined, 'and so is the hold on it');
    assert.equal(planOf(dir).steps[1].held?.on, other.id, 'a hold on another card stays');
  });
});
