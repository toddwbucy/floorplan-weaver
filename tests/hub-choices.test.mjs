// Choices (hub/lib/record.mjs choose, pick, noneOfThese, withdrawChoice): a decision between options, where a pick
// is a ruling and a picked option with changes becomes an approval.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importFile } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const hubLib = (f) => importFile(path.join(here, '..', 'hub', 'lib', f));
const rec = await hubLib('record.mjs');
const { defaultSettings, writeJsonAtomic, projectDir, readJson } = await hubLib('state.mjs');

// A fresh state folder with one project; run fn(env, name, dir); always clean up.
async function withProject(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-choices-'));
  const env = { FLOORPLAN_HUB_STATE: root };
  const name = 'demo';
  const dir = projectDir(name, env);
  fs.mkdirSync(dir, { recursive: true });
  writeJsonAtomic(path.join(dir, 'hub.json'), { ...defaultSettings(name, '/x'), person: 'Todd' });
  try { await fn(env, name, dir); } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
const addGoal = (id, title = 'Goal ' + id) => ({ op: 'add', kind: 'goal', id, value: { title } });
const addStep = (id, goal = 'g1') => ({ op: 'add', kind: 'step', id, value: { goal, title: 'Step ' + id } });
const planOf = (dir) => readJson(path.join(dir, 'plan.json'));
const choicesOf = (dir) => (fs.existsSync(path.join(dir, 'choices.json')) ? readJson(path.join(dir, 'choices.json')) : []);
const questionsOf = (dir) => (fs.existsSync(path.join(dir, 'questions.json')) ? readJson(path.join(dir, 'questions.json')) : []);
const OPTIONS = [
  { name: 'Its own goal', tradeoff: 'Kept apart from this week\'s work.', changes: [addGoal('m6', 'Code upkeep')] },
  { name: 'Under g1', tradeoff: 'Sooner, but holds up g1.', changes: [addGoal('g1'), addStep('t30')] },
  { name: 'Not now', tradeoff: 'Nothing changes yet.', changes: [] },
];
const choose = (env, name, options = OPTIONS, question = 'Where does the audit go?') => rec.choose(name, { question, options }, env);

test('a choice is kept with its options, under an id of its own', async () => {
  await withProject(async (env, name, dir) => {
    const c = await choose(env, name);
    assert.equal(c.ok, true, JSON.stringify(c));
    assert.match(c.id, /^c-[a-z0-9]+$/);
    const kept = choicesOf(dir);
    assert.equal(kept.length, 1);
    assert.equal(kept[0].question, 'Where does the audit go?');
    assert.deepEqual(kept[0].options.map((o) => o.name), ['Its own goal', 'Under g1', 'Not now']);
    assert.equal(kept[0].by, 'Claude Code');
    assert.deepEqual(questionsOf(dir), [], 'not a question');
    const read = await rec.readRecord(name, env);
    assert.deepEqual(read.choices.map((x) => x.id), [c.id]);
  });
});

test('a choice needs two to four options with distinct names, words and changes that apply', async () => {
  await withProject(async (env, name) => {
    const one = await choose(env, name, OPTIONS.slice(0, 1));
    assert.equal(one.ok, false);
    assert.match(one.problems.join(' '), /two to four options/);
    const five = await choose(env, name, [...OPTIONS, ...OPTIONS.slice(0, 2)].map((o, i) => ({ ...o, name: o.name + i })));
    assert.equal(five.ok, false);
    assert.match(five.problems.join(' '), /two to four options/);
    const same = await choose(env, name, [OPTIONS[0], { ...OPTIONS[2], name: 'its own goal ' }]);
    assert.equal(same.ok, false);
    assert.match(same.problems.join(' '), /same name/);
    const noName = await choose(env, name, [OPTIONS[0], { ...OPTIONS[2], name: ' ' }]);
    assert.equal(noName.ok, false);
    assert.match(noName.problems.join(' '), /option 2 has no name/i);
    const noWords = await choose(env, name, [OPTIONS[0], { ...OPTIONS[2], tradeoff: '' }]);
    assert.equal(noWords.ok, false);
    assert.match(noWords.problems.join(' '), /trade-off/);
    const bad = await choose(env, name, [OPTIONS[0], { ...OPTIONS[2], changes: [addStep('s9', 'nope')] }]);
    assert.equal(bad.ok, false);
    assert.match(bad.problems.join(' '), /Option 2 \("Not now"\)/);
    const noQ = await choose(env, name, OPTIONS, '  ');
    assert.equal(noQ.ok, false);
    assert.match(noQ.problems.join(' '), /no words/);
  });
});

test('picking an option with changes records the pick as a ruling and makes the approval, and the plan waits for it', async () => {
  await withProject(async (env, name, dir) => {
    const c = await choose(env, name);
    const r = await rec.pick(name, { id: c.id, option: 0 }, env);
    assert.equal(r.ok, true, JSON.stringify(r));
    const plan = planOf(dir);
    assert.deepEqual(plan.goals, [], 'the plan changes only once the approval is approved');
    assert.equal(plan.rulings.length, 1);
    const ruling = plan.rulings[0];
    assert.equal(ruling.questionId, c.id);
    assert.equal(ruling.question, 'Where does the audit go?');
    assert.equal(ruling.answer, 'Picked: Its own goal');
    assert.equal(ruling.by, 'Todd');
    assert.deepEqual(ruling.changes, []);
    assert.equal(ruling.before, undefined, 'nothing to undo');
    assert.equal(ruling.choice.picked, 0);
    assert.deepEqual(ruling.choice.options.map((o) => o.name), ['Its own goal', 'Under g1', 'Not now']);
    assert.equal(ruling.choice.approval, r.approval);
    const qs = questionsOf(dir);
    assert.equal(qs.length, 1);
    assert.equal(qs[0].id, r.approval);
    assert.match(qs[0].id, /^q-/);
    assert.equal(qs[0].fromChoice, c.id);
    assert.equal(qs[0].question, 'Where does the audit go? Picked: Its own goal');
    assert.equal(qs[0].recommendation, 'Kept apart from this week\'s work.');
    assert.deepEqual(qs[0].changes, OPTIONS[0].changes);
    assert.deepEqual(choicesOf(dir), [], 'the choice is settled');
    // the approval is approved like any other
    const a = await rec.approve(name, { id: r.approval }, undefined, env);
    assert.equal(a.ok, true);
    assert.deepEqual(planOf(dir).goals.map((g) => g.id), ['m6']);
  });
});

test('picking an option with no changes is kept in the record only', async () => {
  await withProject(async (env, name, dir) => {
    const c = await choose(env, name);
    const r = await rec.pick(name, { id: c.id, option: 2 }, env);
    assert.equal(r.ok, true);
    assert.equal(r.approval, null);
    assert.deepEqual(questionsOf(dir), []);
    const ruling = planOf(dir).rulings[0];
    assert.equal(ruling.answer, 'Picked: Not now');
    assert.equal(ruling.choice.approval, null);
    assert.deepEqual(choicesOf(dir), []);
  });
});

test('None of these settles the choice with nothing picked, and it is recorded', async () => {
  await withProject(async (env, name, dir) => {
    const c = await choose(env, name);
    const r = await rec.noneOfThese(name, { id: c.id }, env);
    assert.equal(r.ok, true);
    const ruling = planOf(dir).rulings[0];
    assert.equal(ruling.questionId, c.id);
    assert.equal(ruling.answer, 'None of these');
    assert.equal(ruling.choice.picked, null);
    assert.equal(ruling.choice.approval, null);
    assert.deepEqual(choicesOf(dir), []);
    assert.deepEqual(questionsOf(dir), []);
  });
});

test('a choice is settled once: a second pick, a pick of no option, or an unknown choice is refused', async () => {
  await withProject(async (env, name) => {
    const c = await choose(env, name);
    for (const option of [-1, 3, 1.5, '0', null]) {
      const r = await rec.pick(name, { id: c.id, option }, env);
      assert.equal(r.ok, false, `option ${option}`);
    }
    assert.equal((await rec.pick(name, { id: c.id, option: 1 }, env)).ok, true);
    const again = await rec.pick(name, { id: c.id, option: 0 }, env);
    assert.equal(again.ok, false);
    assert.equal((await rec.noneOfThese(name, { id: c.id }, env)).ok, false);
    assert.equal((await rec.pick(name, { id: 'c-nope', option: 0 }, env)).ok, false);
  });
});

test('a pick that stopped after its approval was written finds that approval instead of making a second', async () => {
  await withProject(async (env, name, dir) => {
    const c = await choose(env, name);
    // the hub stopped after writing the approval: it is there, the choice still open, no ruling yet
    writeJsonAtomic(path.join(dir, 'questions.json'), [{ id: 'q-left', asked: new Date().toISOString(), by: 'Claude Code', question: 'Where does the audit go? Picked: Its own goal', changes: OPTIONS[0].changes, fromChoice: c.id }]);
    const r = await rec.pick(name, { id: c.id, option: 0 }, env);
    assert.equal(r.ok, true);
    assert.equal(r.approval, 'q-left');
    assert.equal(questionsOf(dir).length, 1);
    // a ruling left beside its open choice (stopped before the choice was dropped) is picked already
    writeJsonAtomic(path.join(dir, 'choices.json'), [{ id: c.id, asked: new Date().toISOString(), by: 'Claude Code', question: 'Where does the audit go?', options: OPTIONS }]);
    const again = await rec.pick(name, { id: c.id, option: 1 }, env);
    assert.equal(again.ok, false);
    assert.match(again.problems.join(' '), /already/);
  });
});

test('a pick whose changes no longer apply is refused with the reason, and None of these still works', async () => {
  await withProject(async (env, name) => {
    const c = await choose(env, name);
    // the plan moved: m6 now exists, so adding it again cannot apply
    const q = await rec.askQuestion(name, { question: 'Add m6 first?', changes: [addGoal('m6', 'Code upkeep')] }, env);
    await rec.approve(name, { id: q.id }, undefined, env);
    const r = await rec.pick(name, { id: c.id, option: 0 }, env);
    assert.equal(r.ok, false);
    assert.match(r.problems.join(' '), /no longer applies/);
    assert.equal((await rec.noneOfThese(name, { id: c.id }, env)).ok, true);
  });
});

test('Undo passes over a pick: it changed nothing in the plan', async () => {
  await withProject(async (env, name, dir) => {
    const q = await rec.askQuestion(name, { question: 'A goal?', changes: [addGoal('g1')] }, env);
    await rec.approve(name, { id: q.id }, undefined, env);
    const c = await choose(env, name);
    await rec.pick(name, { id: c.id, option: 2 }, env);
    const u = await rec.undoLast(name, {}, env);
    assert.equal(u.ok, true);
    assert.equal(u.ruling.undoes, planOf(dir).rulings[0].id, 'the goal ruling is undone, not the pick');
  });
});

test('a session withdraws its own open choice; nothing is recorded', async () => {
  await withProject(async (env, name, dir) => {
    const c = await choose(env, name);
    const w = await rec.withdrawChoice(name, { id: c.id }, env);
    assert.equal(w.ok, true);
    assert.equal(w.question, 'Where does the audit go?');
    assert.deepEqual(choicesOf(dir), []);
    assert.deepEqual(fs.existsSync(path.join(dir, 'plan.json')) ? planOf(dir).rulings : [], []);
    assert.equal((await rec.withdrawChoice(name, { id: c.id }, env)).ok, false);
  });
});
