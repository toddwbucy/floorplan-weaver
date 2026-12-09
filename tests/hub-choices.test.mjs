// Choices (hub/lib/record.mjs choose, pick, noneOfThese, withdrawChoice): a decision between options, where a pick
// is a ruling and a picked option with changes becomes an approval.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { importFile, shopApp, cleanup, REPO } from './helpers.mjs';
import { withHub } from './hub-helpers.mjs';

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

test('an approval left by a pick that stopped goes when the choice is settled another way or withdrawn', async () => {
  for (const settleIt of [
    (env, name, id) => rec.pick(name, { id, option: 2 }, env),
    (env, name, id) => rec.noneOfThese(name, { id }, env),
    (env, name, id) => rec.withdrawChoice(name, { id }, env),
  ]) {
    await withProject(async (env, name, dir) => {
      const c = await choose(env, name);
      const other = await rec.askQuestion(name, { question: 'Another question?', changes: [addGoal('g9')] }, env);
      // the hub stopped after writing option 0's approval, before the ruling
      writeJsonAtomic(path.join(dir, 'questions.json'), [...questionsOf(dir), { id: 'q-left', asked: new Date().toISOString(), by: 'Claude Code', question: 'Where does the audit go? Picked: Its own goal', changes: OPTIONS[0].changes, fromChoice: c.id }]);
      assert.equal((await settleIt(env, name, c.id)).ok, true);
      assert.deepEqual(questionsOf(dir).map((q) => q.id), [other.id], 'the left approval is gone; the other question stays');
    });
  }
});

test('a choice left beside its ruling is not shown, and is cleared by the next try to settle it', async () => {
  await withProject(async (env, name, dir) => {
    const c = await choose(env, name);
    const kept = choicesOf(dir);
    await rec.pick(name, { id: c.id, option: 2 }, env);
    // the hub stopped between the ruling and dropping the choice
    writeJsonAtomic(path.join(dir, 'choices.json'), kept);
    assert.deepEqual((await rec.readRecord(name, env)).choices, [], 'settled: not open');
    const again = await rec.noneOfThese(name, { id: c.id }, env);
    assert.equal(again.ok, false);
    assert.match(again.problems.join(' '), /settled already/);
    assert.deepEqual(choicesOf(dir), [], 'the stale entry is cleared');
  });
});

test('an approval left by a stopped pick waits for its choice: it cannot be approved, and a retry checks it still applies', async () => {
  await withProject(async (env, name, dir) => {
    const c = await choose(env, name);
    writeJsonAtomic(path.join(dir, 'questions.json'), [{ id: 'q-left', asked: new Date().toISOString(), by: 'Claude Code', question: 'Where does the audit go? Picked: Its own goal', changes: OPTIONS[0].changes, fromChoice: c.id }]);
    const early = await rec.approve(name, { id: 'q-left' }, undefined, env);
    assert.equal(early.ok, false);
    assert.match(early.problems.join(' '), /waits for its choice/);
    // the plan moves: m6 is added by another approval, so the left one no longer applies
    const q = await rec.askQuestion(name, { question: 'Add m6 first?', changes: [addGoal('m6', 'Code upkeep')] }, env);
    assert.equal((await rec.approve(name, { id: q.id }, undefined, env)).ok, true);
    const r = await rec.pick(name, { id: c.id, option: 0 }, env);
    assert.equal(r.ok, false);
    assert.match(r.problems.join(' '), /no longer applies/);
    assert.equal(choicesOf(dir).length, 1, 'the choice stays open');
  });
});

test('the page shows an approval waiting for its choice with the reason, so Approve waits too', async () => {
  await withProject(async (env, name, dir) => {
    const c = await choose(env, name);
    writeJsonAtomic(path.join(dir, 'questions.json'), [{ id: 'q-left', asked: new Date().toISOString(), by: 'Claude Code', question: 'Where does the audit go? Picked: Its own goal', changes: OPTIONS[0].changes, fromChoice: c.id }]);
    const { computeProject } = await hubLib('computed.mjs');
    const p = await computeProject(name, {}, env);
    assert.match(p.approvals.find((a) => a.id === 'q-left').problems.join(' '), /waits for its choice/);
    // once the pick takes it, it is an approval like any other
    await rec.pick(name, { id: c.id, option: 0 }, env);
    const after = await computeProject(name, {}, env);
    assert.deepEqual(after.approvals.find((a) => a.id === 'q-left').problems, []);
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

// ---------- the hub and the session: routes, propose.mjs choose, wait and what the session is told ----------
const { toldNote } = await importFile(path.join(REPO, 'hub', 'lib', 'client.mjs'));
const PROPOSE = path.join(REPO, 'hub', 'propose.mjs');
const API = '/hub/api/projects/shop';
const FAST = { FLOORPLAN_HUB_WAIT_EVERY: '100' };
let shop;
const projects = () => { shop ||= shopApp(); return [{ name: 'shop', root: shop }]; };
process.on('exit', () => { if (shop) cleanup(shop); });
const propose = (hub, ...args) => spawnSync(process.execPath, [PROPOSE, ...args], { cwd: shop, env: { ...process.env, ...hub.env, ...FAST }, encoding: 'utf8', timeout: 20000 });
const waitFor = (hub, id) => {
  // a wait that is never answered (a test that failed) stops by itself, so it never holds the run open
  const child = spawn(process.execPath, [PROPOSE, 'wait', id], { cwd: shop, env: { ...process.env, ...hub.env, ...FAST, FLOORPLAN_HUB_WAIT_LIMIT: '20000' } });
  let stdout = '', stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  return new Promise((resolve) => child.on('close', (status) => resolve({ status, stdout, stderr })));
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOP_OPTIONS = [
  { name: 'Its own goal', tradeoff: 'Kept apart from this week\'s work.', changes: [addGoal('m6', 'Code upkeep')] },
  { name: 'Not now', tradeoff: 'Nothing changes yet.', changes: [] },
];
const chooseCmd = (hub, options = SHOP_OPTIONS, question = 'Where does the audit go?') => {
  const r = propose(hub, 'choose', '--question', question, '--options', JSON.stringify(options));
  assert.equal(r.status, 0, r.stderr);
  return /Proposed as (c-[a-z0-9-]+)/.exec(r.stdout)[1];
};
const payloadOf = async (hub) => (await hub.get(API)).json();
const rulingOf = async (hub, id) => (await hub.get(`${API}/ruling?question=${id}`)).json();

test('propose.mjs choose puts a choice in the payload, each option drawn on the plan, and refuses a bad one', async () => {
  await withHub(async (hub) => {
    const r = propose(hub, 'choose', '--question', 'Where does the audit go?', '--options', JSON.stringify(SHOP_OPTIONS));
    assert.equal(r.status, 0, r.stderr);
    const id = /Proposed as (c-[a-z0-9-]+)\. It now waits for the owner's pick on the hub page\./.exec(r.stdout)[1];
    assert.match(r.stdout, new RegExp(`run this in the background: node '.+propose\\.mjs' wait ${id}$`, 'm'));
    const p = await payloadOf(hub);
    assert.equal(p.choices.length, 1);
    const c = p.choices[0];
    assert.equal(c.id, id);
    assert.equal(c.options[0].diff.added[0].id, 'm6');
    assert.deepEqual(c.options[0].draft.goals.map((g) => g.id), ['m6']);
    assert.deepEqual(c.options[1].diff, { added: [], changed: [], removed: [] });
    assert.deepEqual(c.options[0].problems, []);
    assert.deepEqual(p.approvals.filter((a) => a.kind === 'decision'), [], 'a choice is not an approval');
    assert.equal((await rulingOf(hub, id)).state, 'open');
    // the front page counts it as waiting
    const list = await (await hub.get('/hub/api/projects')).json();
    assert.equal(list.find((x) => x.name === 'shop').waiting, 1);
    const bad = propose(hub, 'choose', '--question', 'Q?', '--options', JSON.stringify(SHOP_OPTIONS.slice(0, 1)));
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /two to four options/);
    const notJson = propose(hub, 'choose', '--question', 'Q?', '--options', '[nope');
    assert.equal(notJson.status, 1);
    assert.match(notJson.stderr, /not valid JSON/);
    const options = path.join(hub.stateDir, 'options.json');
    fs.writeFileSync(options, JSON.stringify(SHOP_OPTIONS));
    const fromFile = propose(hub, 'choose', '--question', 'From a file?', '--options-file', options);
    assert.equal(fromFile.status, 0, fromFile.stderr);
  }, { projects: projects() });
});

test('only the page picks; wait prints the pick and the approval it became, and the approval is waited on next', async () => {
  await withHub(async (hub) => {
    const id = chooseCmd(hub);
    const w = waitFor(hub, id);
    assert.equal((await hub.post(`${API}/choices/pick`, { id, option: 0 })).status, 403, 'the token alone cannot pick');
    assert.equal((await hub.post(`${API}/choices/none`, { id })).status, 403);
    assert.equal((await hub.post(`${API}/choices/pick`, { id, option: 'x' }, { page: true })).status, 400);
    await pause(300);
    const r = await hub.post(`${API}/choices/pick`, { id, option: 0 }, { page: true });
    assert.equal(r.status, 200);
    const { approval } = await r.json();
    assert.match(approval, /^q-/);
    const done = await w;
    assert.equal(done.status, 0, done.stderr);
    assert.match(done.stdout, new RegExp(`^Picked ${id} at .+: Where does the audit go\\?$`, 'm'));
    assert.match(done.stdout, /^The owner picked "Its own goal"\.$/m);
    assert.match(done.stdout, new RegExp(`^It became approval ${approval}, waiting in Approvals: wait on ${approval} to hear its ruling\\.$`, 'm'));
    const read = await rulingOf(hub, id);
    assert.equal(read.state, 'picked');
    assert.equal(read.ruling.choice.approval, approval);
    const p = await payloadOf(hub);
    assert.deepEqual(p.choices, []);
    const a = p.approvals.find((x) => x.id === approval);
    assert.equal(a.fromChoice, id);
    assert.equal(a.question, 'Where does the audit go? Picked: Its own goal');
    assert.equal((await hub.post(`${API}/choices/pick`, { id, option: 1 }, { page: true })).status, 409, 'settled once');
  }, { projects: projects() });
});

test('None of these and a pick with no changes are told plainly; the ruling read says which', async () => {
  await withHub(async (hub) => {
    const none = chooseCmd(hub, SHOP_OPTIONS, 'Neither?');
    const w = waitFor(hub, none);
    await pause(300);
    assert.equal((await hub.post(`${API}/choices/none`, { id: none }, { page: true })).status, 200);
    const out = await w;
    assert.match(out.stdout, new RegExp(`^No option picked for ${none} at .+: Neither\\?$`, 'm'));
    assert.match(out.stdout, /^The owner picked none of these\. Nothing in the plan changed\.$/m);
    assert.equal((await rulingOf(hub, none)).state, 'none');
    const plain = chooseCmd(hub, SHOP_OPTIONS, 'How, not what?');
    assert.equal((await hub.post(`${API}/choices/pick`, { id: plain, option: 1 }, { page: true })).status, 200);
    const late = await waitFor(hub, plain);
    assert.match(late.stdout, /^The owner picked "Not now"\. It changes nothing in the plan\.$/m);
    assert.equal((await rulingOf(hub, plain)).state, 'picked');
  }, { projects: projects() });
});

test('the paired session is told a pick with its next message, and the terminal note counts it', async () => {
  await withHub(async (hub) => {
    await hub.post(`${API}/pair/start`, { sessionId: 's-1', source: 'startup', pid: process.pid });
    await pause(20);
    const id = chooseCmd(hub);
    await hub.post(`${API}/choices/pick`, { id, option: 1 }, { page: true });
    const c = await (await hub.post(`${API}/pair/collect`, { sessionId: 's-1', prompt: 'next?' })).json();
    const told = c.heard.join('\n');
    assert.match(told, new RegExp(`Picked ${id} at [^\\n]+: Where does the audit go\\?\\nThe owner picked "Not now"\\.`));
    assert.equal(toldNote(c.heard), `The planner told this session: the owner ruled on ${id}.`);
    assert.equal(toldNote(['No option picked for c-2 at x: Q?']), 'The planner told this session: the owner ruled on c-2.');
    // pair/waited takes a choice's id
    assert.equal((await hub.post(`${API}/pair/waited`, { question: id })).status, 200);
  }, { projects: projects() });
});

test('a session withdraws its own choice with propose.mjs withdraw, and wait says so', async () => {
  await withHub(async (hub) => {
    const id = chooseCmd(hub);
    const r = propose(hub, 'withdraw', id);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`^Withdrew ${id}: Where does the audit go\\?\\. Nothing in the plan changed`, 'm'));
    assert.equal((await rulingOf(hub, id)).state, 'withdrawn');
    assert.deepEqual((await payloadOf(hub)).choices, []);
    const w = await waitFor(hub, id);
    assert.match(w.stdout, new RegExp(`^Withdrawn ${id} at `, 'm'));
  }, { projects: projects() });
});

test('a choice and a question that change the same goal name each other', async () => {
  await withHub(async (hub) => {
    const id = chooseCmd(hub);
    const ask = propose(hub, 'ask', '--question', 'Add m6 now?', '--recommendation', 'Yes', '--changes', JSON.stringify([addGoal('m6', 'Upkeep')]));
    assert.equal(ask.status, 0, ask.stderr);
    const qid = /Proposed as (q-[a-z0-9-]+)/.exec(ask.stdout)[1];
    const p = await payloadOf(hub);
    const a = p.approvals.find((x) => x.id === qid);
    assert.deepEqual(a.conflicts.filter((x) => x.kind === 'overlap').map((x) => [x.question, x.ids]), [[id, ['m6']]]);
    assert.deepEqual(p.choices[0].overlaps, [{ question: qid, ids: ['m6'] }]);
  }, { projects: projects() });
});

test('show and the briefing list open choices; the status line says the owner picked, not approved', async () => {
  await withHub(async (hub) => {
    await hub.post(`${API}/pair/start`, { sessionId: 's-1', source: 'startup', pid: process.pid });
    const id = chooseCmd(hub);
    const shown = propose(hub, 'show');
    assert.match(shown.stdout, new RegExp(`\\nWaiting for your pick\\n  ${id}: Where does the audit go\\?\\n    Option: Its own goal: Kept apart from this week's work\\.\\n    Option: Not now: Nothing changes yet\\.\\n`));
    await pause(20);
    await hub.post(`${API}/choices/pick`, { id, option: 1 }, { page: true });
    const line = (await (await hub.post(`${API}/pair/line`, { sessionId: 's-1' })).json()).line;
    assert.equal(line, `Planner: paired · the owner picked an option for ${id}`);
    const gone = propose(hub, 'wait', 'c-never');
    assert.match(gone.stderr, /There is no open question or choice c-never/);
  }, { projects: projects() });
});
