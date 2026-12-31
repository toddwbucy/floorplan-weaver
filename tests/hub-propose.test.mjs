// The record API and the propose command (hub/propose.mjs): anyone with the token proposes and logs statuses,
// only the page (the page key) approves, declines and undoes.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { shopApp, cleanup, REPO, importFile } from './helpers.mjs';
import { withHub } from './hub-helpers.mjs';

const PROPOSE = path.join(REPO, 'hub', 'propose.mjs');
const { projectDir } = await importFile(path.join(REPO, 'hub', 'lib', 'state.mjs'));

let root, outside;
before(() => { root = shopApp(); outside = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-outside-')); });
after(() => { cleanup(root); cleanup(outside); });

const projects = () => [{ name: 'shop', root }];
const GOAL = [{ op: 'add', kind: 'goal', id: 'g1', value: { title: 'First' } }];
const propose = (hub, cwd, ...args) => spawnSync(process.execPath, [PROPOSE, ...args], {
  cwd, env: { ...process.env, ...hub.env }, encoding: 'utf8', timeout: 20000,
});
const planOf = (hub) => JSON.parse(fs.readFileSync(path.join(projectDir('shop', hub.env), 'plan.json'), 'utf8'));

test('ask from a subfolder proposes one approval; the page approves it and the ruling is by Todd', async () => {
  await withHub(async (hub) => {
    const r = propose(hub, path.join(root, 'shop-api'), 'ask', '--question', 'Add the first goal?', '--recommendation', 'Yes', '--changes', JSON.stringify(GOAL));
    assert.equal(r.status, 0, r.stderr);
    const payload = await (await hub.get('/hub/api/projects/shop')).json();
    assert.equal(payload.approvals.length, 1);
    assert.equal(payload.approvals[0].by, 'Claude Code');
    const id = payload.approvals[0].id;

    const noPage = await hub.post('/hub/api/projects/shop/approve', { id });
    assert.equal(noPage.status, 403);
    assert.equal((await hub.post('/hub/api/projects/shop/approve', { id }, { page: 'wrong' })).status, 403);
    assert.equal((await fetch(hub.url + '/hub/api/projects/shop/approve', { method: 'POST', headers: { 'content-type': 'application/json', origin: hub.url, 'x-hub-page': hub.pageKey }, body: '{}' })).status, 403, 'the token is still required');

    const ok = await hub.post('/hub/api/projects/shop/approve', { id, note: '', by: 'Mallory' }, { page: true });
    assert.equal(ok.status, 200);
    const plan = planOf(hub);
    assert.ok(plan.goals.some((g) => g.id === 'g1'));
    assert.equal(plan.rulings.at(-1).by, 'Todd');
    assert.equal(plan.rulings.at(-1).answer, 'Approved');
  }, { projects: projects() });
});

test('--changes-file and --by are passed through', async () => {
  await withHub(async (hub) => {
    const file = path.join(outside, 'changes.json');
    fs.writeFileSync(file, JSON.stringify(GOAL));
    const r = propose(hub, root, 'ask', '--question', 'Q', '--recommendation', 'R', '--changes-file', file, '--by', 'Codex');
    assert.equal(r.status, 0, r.stderr);
    const payload = await (await hub.get('/hub/api/projects/shop')).json();
    assert.equal(payload.approvals[0].by, 'Codex');
    assert.equal(payload.approvals[0].changes[0].id, 'g1');
    const bad = propose(hub, root, 'ask', '--question', 'Q', '--recommendation', 'R', '--changes', '{nope');
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /not valid JSON/);
  }, { projects: projects() });
});

test('status logs a step; an unknown step fails and names it', async () => {
  await withHub(async (hub) => {
    assert.equal(propose(hub, root, 'ask', '--question', 'Q', '--recommendation', 'R', '--changes', JSON.stringify([
      { op: 'add', kind: 'goal', id: 'g1', value: { title: 'First' } }, { op: 'add', kind: 'step', id: 's1', value: { goal: 'g1', title: 'Do it', touches: ['shop-api/server.js'] } },
    ])).status, 0);
    const id = (await (await hub.get('/hub/api/projects/shop')).json()).approvals[0].id;
    assert.equal((await hub.post('/hub/api/projects/shop/approve', { id }, { page: true })).status, 200);

    const ok = propose(hub, root, 'status', 's1', 'in work', '--note', 'started');
    assert.equal(ok.status, 0, ok.stderr);
    const bad = propose(hub, root, 'status', 's9', 'in work');
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /s9/);

    const shown = propose(hub, root, 'show');
    assert.equal(shown.status, 0, shown.stderr);
    assert.match(shown.stdout, /First/);
    assert.match(shown.stdout, /Do it: In progress/);
    assert.match(shown.stdout, /0 of 1 steps done/);
    // an open approval shows its words
    assert.equal(propose(hub, root, 'ask', '--question', 'Should we stop?', '--recommendation', 'Keep going').status, 0);
    assert.match(propose(hub, root, 'show').stdout, /Should we stop\?[\s\S]*Recommendation: Keep going/);
    // show --off-map: the plan-wide list of what points off the map (t67), a switch with no value
    const off = propose(hub, root, 'show', '--off-map');
    assert.equal(off.status, 0, off.stderr);
    assert.match(off.stdout, /^Not on the map\n/);
  }, { projects: projects() });
});

test('problems come back as 409 with the words; bad bodies are 400; unknown places are 404 or 405', async () => {
  await withHub(async (hub) => {
    const r = await hub.post('/hub/api/projects/shop/status', { step: 'nope', status: 'in work' });
    assert.equal(r.status, 409);
    const body = await r.json();
    assert.equal(body.ok, false);
    assert.match(body.problems.join(' '), /nope/);
    assert.equal((await hub.post('/hub/api/projects/shop/status', { step: 'x', status: 'in work' }, { headers: { 'content-type': 'text/plain' } })).status, 400);
    assert.equal((await fetch(hub.url + '/hub/api/projects/shop/status', { method: 'POST', headers: { 'content-type': 'application/json', origin: hub.url, 'x-hub-token': hub.token }, body: '{not json' })).status, 400);
    assert.equal((await fetch(hub.url + '/hub/api/projects/shop/status', { method: 'POST', headers: { 'content-type': 'application/json', origin: hub.url, 'x-hub-token': hub.token }, body: JSON.stringify({ pad: 'x'.repeat(1100000) }) })).status, 413);
    assert.equal((await hub.post('/hub/api/projects/none/status', {})).status, 404);
    assert.equal((await hub.post('/hub/api/projects/shop/bogus', {})).status, 404);
    assert.equal((await hub.get('/hub/api/projects/shop/status')).status, 405);
  }, { projects: projects() });
});

test('decline and undo are page-only', async () => {
  await withHub(async (hub) => {
    for (const a of ['decline', 'undo']) assert.equal((await hub.post(`/hub/api/projects/shop/${a}`, {})).status, 403, a);
    assert.equal(propose(hub, root, 'ask', '--question', 'Q', '--recommendation', 'R', '--changes', JSON.stringify(GOAL)).status, 0);
    const id = (await (await hub.get('/hub/api/projects/shop')).json()).approvals[0].id;
    assert.equal((await hub.post('/hub/api/projects/shop/decline', { id }, { page: true })).status, 200);
    // nothing approved yet: undo has nothing to undo and says so
    const none = await hub.post('/hub/api/projects/shop/undo', {}, { page: true });
    assert.equal(none.status, 409);
    assert.match((await none.json()).error, /no ruling to undo/);
    assert.equal(propose(hub, root, 'ask', '--question', 'Q2', '--recommendation', 'R', '--changes', JSON.stringify(GOAL)).status, 0);
    const id2 = (await (await hub.get('/hub/api/projects/shop')).json()).approvals[0].id;
    assert.equal((await hub.post('/hub/api/projects/shop/approve', { id: id2 }, { page: true })).status, 200);
    assert.equal((await hub.post('/hub/api/projects/shop/undo', {}, { page: true })).status, 200);
    assert.ok(!planOf(hub).goals.some((g) => g.id === 'g1'));
  }, { projects: projects() });
});

test('undo passes the ruling it names: an older one is refused, the newest is undone', async () => {
  await withHub(async (hub) => {
    const approveOne = async (goal) => {
      const changes = [{ op: 'add', kind: 'goal', id: goal, value: { title: goal } }];
      assert.equal(propose(hub, root, 'ask', '--question', 'Add ' + goal, '--recommendation', 'R', '--changes', JSON.stringify(changes)).status, 0);
      const id = (await (await hub.get('/hub/api/projects/shop')).json()).approvals[0].id;
      return (await (await hub.post('/hub/api/projects/shop/approve', { id }, { page: true })).json()).ruling;
    };
    const a = await approveOne('ga');
    const b = await approveOne('gb');
    const stale = await hub.post('/hub/api/projects/shop/undo', { ruling: a.id }, { page: true });
    assert.equal(stale.status, 409);
    assert.match((await stale.json()).error, /newer ruling came after this one/);
    assert.ok(planOf(hub).goals.some((g) => g.id === 'gb'), 'nothing was undone');
    const ok = await hub.post('/hub/api/projects/shop/undo', { ruling: b.id }, { page: true });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).ruling.undoes, b.id);
  }, { projects: projects() });
});

test('propose.mjs outside every project says no project was found; with no hub it says so and never offers to start one', async () => {
  await withHub(async (hub) => {
    const r = propose(hub, outside, 'show');
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /No project found/);
  }, { projects: projects() });
  // the hub is not running: a state folder with the project but no server.json
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-nohub-'));
  try {
    const { defaultSettings, writeJsonAtomic } = await importFile(path.join(REPO, 'hub', 'lib', 'state.mjs'));
    const env = { FLOORPLAN_HUB_STATE: state };
    writeJsonAtomic(path.join(projectDir('shop', env), 'hub.json'), defaultSettings('shop', root));
    const r = spawnSync(process.execPath, [PROPOSE, 'show'], { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 20000 });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /hub is not running/);
    assert.doesNotMatch(r.stderr, /server\.mjs|Start it/, 'a second hub is never suggested');
    // a hub that recorded itself but does not answer: its address is named
    writeJsonAtomic(path.join(state, 'server.json'), { pid: 1, port: 1, url: 'http://127.0.0.1:1', token: 'x', startedAt: '2026-12-04T00:00:00Z' });
    const r2 = spawnSync(process.execPath, [PROPOSE, 'show'], { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 20000 });
    assert.notEqual(r2.status, 0);
    assert.match(r2.stderr, /The hub is not answering at http:\/\/127\.0\.0\.1:1\b/);
    assert.doesNotMatch(r2.stderr, /server\.mjs|Start it/);
  } finally { fs.rmSync(state, { recursive: true, force: true }); }
});

test('the deepest project root wins', async () => {
  await withHub(async (hub) => {
    const r = propose(hub, path.join(root, 'shop-api'), 'show');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Project: inner/);
  }, { projects: [{ name: 'outer', root }, { name: 'inner', root: path.join(root, 'shop-api') }] });
});

test('a flag the command does not take is refused with the usage, and nothing is proposed', async () => {
  await withHub(async (hub) => {
    for (const args of [
      ['ask', '--question', 'Q', '--recommendation', 'R', '--changesfile', 'x.json'],
      ['status', 's1', 'in work', '--question', 'Q'],
      ['show', '--note', 'x'],
    ]) {
      const r = propose(hub, root, ...args);
      assert.notEqual(r.status, 0, args.join(' '));
      assert.match(r.stderr, /is not a flag/, args.join(' '));
      assert.match(r.stderr, /Usage:/);
    }
    const payload = await (await hub.get('/hub/api/projects/shop')).json();
    assert.equal(payload.approvals.length, 0, 'nothing was proposed');
  }, { projects: projects() });
});

test('ask and show refuse words outside their flags, such as a changes file named without --changes-file', async () => {
  await withHub(async (hub) => {
    for (const args of [['ask', '--question', 'Q', '--recommendation', 'R', 'changes.json'], ['show', 'extra']]) {
      const r = propose(hub, root, ...args);
      assert.equal(r.status, 1, args.join(' '));
      assert.match(r.stderr, /takes no words outside its flags: (changes\.json|extra)/, r.stderr);
      assert.match(r.stderr, /Usage:/);
    }
    const payload = await (await hub.get('/hub/api/projects/shop')).json();
    assert.equal(payload.approvals.length, 0, 'nothing was proposed');
  }, { projects: projects() });
});

test('a folder whose name starts with two dots is inside the project', async () => {
  const inner = path.join(root, '..draft');
  fs.mkdirSync(inner, { recursive: true });
  try {
    await withHub(async (hub) => {
      const r = propose(hub, inner, 'show');
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /Project: shop/);
    }, { projects: projects() });
  } finally { fs.rmSync(inner, { recursive: true, force: true }); }
});

test('rename corrects a title with no approval; a bad id fails with the reason; one word fails with usage (step t57)', async () => {
  await withHub(async (hub) => {
    assert.equal(propose(hub, root, 'ask', '--question', 'Q', '--recommendation', 'R', '--changes', JSON.stringify(GOAL)).status, 0);
    const id = (await (await hub.get('/hub/api/projects/shop')).json()).approvals[0].id;
    assert.equal((await hub.post('/hub/api/projects/shop/approve', { id }, { page: true })).status, 200);
    const ok = propose(hub, root, 'rename', 'g1', 'New title');
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /g1/);
    assert.match(ok.stdout, /New title/);
    assert.equal(planOf(hub).goals[0].title, 'New title');
    assert.equal(planOf(hub).rulings.length, 1, 'no ruling');
    const bad = propose(hub, root, 'rename', 'g9', 'Fine');
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /g9/);
    const one = propose(hub, root, 'rename', 'g1');
    assert.notEqual(one.status, 0);
    assert.match(one.stderr, /Usage/);
    assert.equal(planOf(hub).goals[0].title, 'New title');
  }, { projects: projects() });
});

test('hold holds a step on an open approval; show prints it; off ends it; a bad card fails with the reason; no --on or --off fails with usage (step t58)', async () => {
  await withHub(async (hub) => {
    const STEP = [...GOAL, { op: 'add', kind: 'step', id: 't1', value: { goal: 'g1', title: 'A step', touches: ['a.mjs'] } }];
    assert.equal(propose(hub, root, 'ask', '--question', 'Q', '--recommendation', 'R', '--changes', JSON.stringify(STEP)).status, 0);
    const id = (await (await hub.get('/hub/api/projects/shop')).json()).approvals[0].id;
    assert.equal((await hub.post('/hub/api/projects/shop/approve', { id }, { page: true })).status, 200);
    assert.equal(propose(hub, root, 'ask', '--question', 'Which layout?', '--recommendation', 'R', '--changes', JSON.stringify([{ op: 'add', kind: 'goal', id: 'g2', value: { title: 'Other' } }])).status, 0);
    const open = (await (await hub.get('/hub/api/projects/shop')).json()).approvals[0].id;
    const ok = propose(hub, root, 'hold', 't1', '--on', open, '--reason', 'Waits on the layout pick');
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /t1/);
    assert.match(ok.stdout, new RegExp(open));
    assert.equal(planOf(hub).steps[0].held.on, open);
    const show = propose(hub, root, 'show');
    assert.match(show.stdout, new RegExp(`held on ${open}: Waits on the layout pick`));
    const offed = propose(hub, root, 'hold', 't1', '--off');
    assert.equal(offed.status, 0, offed.stderr);
    assert.match(offed.stdout, /t1/);
    assert.equal(planOf(hub).steps[0].held, undefined);
    const bad = propose(hub, root, 'hold', 't1', '--on', 'q-nothing', '--reason', 'r');
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /q-nothing/);
    const neither = propose(hub, root, 'hold', 't1');
    assert.notEqual(neither.status, 0);
    assert.match(neither.stderr, /Usage/);
  }, { projects: projects() });
});
