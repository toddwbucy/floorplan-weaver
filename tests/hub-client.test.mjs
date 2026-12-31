// The hub client shared by propose.mjs and pair.mjs (hub/lib/client.mjs): which project a folder is in, the
// hub's address file, calling the hub without ever hanging, and the plan summary `propose.mjs show` prints.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REPO, importFile, cleanup } from './helpers.mjs';

const { findProject, readHubFile, callHub, planSummary } = await importFile(path.join(REPO, 'hub', 'lib', 'client.mjs'));
const { defaultSettings, writeJsonAtomic, projectDir } = await importFile(path.join(REPO, 'hub', 'lib', 'state.mjs'));

test('findProject finds the project of a git worktree outside its folder, by the worktree\'s .git file', (t) => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-client-state-'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-client-root-'));
  const away = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-client-away-'));
  t.after(() => { cleanup(state); cleanup(root); cleanup(away); });
  const env = { FLOORPLAN_HUB_STATE: state };
  writeJsonAtomic(path.join(projectDir('shop', env), 'hub.json'), defaultSettings('shop', root));
  fs.mkdirSync(path.join(root, '.git', 'worktrees', 'wt'), { recursive: true });
  const wt = path.join(away, 'wt');
  fs.mkdirSync(path.join(wt, 'docs', 'specs'), { recursive: true });
  fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${path.join(root, '.git', 'worktrees', 'wt')}\n`);
  assert.equal(findProject(path.join(wt, 'docs', 'specs'), env, { worktrees: true }), 'shop', 'from deep inside the worktree');
  // the pairing hooks ask without worktrees: a session started in a worktree outside the folder is not the project's
  assert.equal(findProject(path.join(wt, 'docs', 'specs'), env), null, 'not for the hooks');
  // a relative gitdir (git's worktree.useRelativePaths), read from the .git file's own real folder
  const rel = path.join(away, 'rel');
  fs.mkdirSync(rel);
  fs.mkdirSync(path.join(root, '.git', 'worktrees', 'rel'), { recursive: true });
  fs.writeFileSync(path.join(rel, '.git'), `gitdir: ${path.relative(rel, path.join(root, '.git', 'worktrees', 'rel'))}\n`);
  assert.equal(findProject(rel, env, { worktrees: true }), 'shop', 'a relative gitdir');
  // a worktree of some other repository, and a .git file that names no worktree, find nothing
  const other = path.join(away, 'other');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, '.git'), `gitdir: ${path.join(away, 'elsewhere', '.git', 'worktrees', 'x')}\n`);
  assert.equal(findProject(other, env, { worktrees: true }), null);
  const odd = path.join(away, 'odd');
  fs.mkdirSync(odd);
  fs.writeFileSync(path.join(odd, '.git'), `gitdir: ${root}\n`);
  assert.equal(findProject(odd, env, { worktrees: true }), null, 'only a gitdir under <root>/.git/worktrees/ counts');
});

test('findProject resolves links and picks the deepest root', (t) => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-client-state-'));
  const a = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-client-root-'));
  const links = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-client-links-'));
  t.after(() => { cleanup(state); cleanup(a); cleanup(links); });
  const env = { FLOORPLAN_HUB_STATE: state };
  fs.mkdirSync(path.join(a, 'sub', 'x'), { recursive: true });
  writeJsonAtomic(path.join(projectDir('outer', env), 'hub.json'), defaultSettings('outer', a));
  writeJsonAtomic(path.join(projectDir('inner', env), 'hub.json'), defaultSettings('inner', path.join(a, 'sub')));
  const link = path.join(links, 'L');
  try { fs.symlinkSync(path.join(a, 'sub', 'x'), link, 'dir'); } catch { t.skip('links cannot be made here'); return; }
  assert.equal(findProject(link, env), 'inner');
  assert.equal(findProject(a, env), 'outer');
  assert.equal(findProject(os.tmpdir(), env), null);
});

test('readHubFile is null without a server file', () => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-client-state-'));
  try {
    assert.equal(readHubFile({ FLOORPLAN_HUB_STATE: state }), null);
    // a file without a token is no use either
    fs.writeFileSync(path.join(state, 'server.json'), JSON.stringify({ url: 'http://127.0.0.1:1' }));
    assert.equal(readHubFile({ FLOORPLAN_HUB_STATE: state }), null);
  } finally { cleanup(state); }
});

test('callHub gives null when nothing listens', async () => {
  const started = Date.now();
  const r = await callHub({ url: 'http://127.0.0.1:1', token: 'x' }, 'GET', '/hub/api/projects', undefined, { timeout: 200 });
  assert.equal(r, null);
  assert.ok(Date.now() - started < 5000);
});

test('planSummary prints goals, steps and approvals as show does', () => {
  const p = {
    project: { name: 'shop', root: '/tmp/shop' },
    plan: {
      goals: [{ id: 'g1', title: 'First' }],
      steps: [{ id: 't1', goal: 'g1', title: 'Do it', history: { '2026-12-01': 'in work (started)' } }],
    },
    progress: { g1: { done: 0, total: 1 } },
    approvals: [{ id: 'q1', kind: 'question', question: 'Should we stop?', recommendation: 'Keep going' }],
    blockers: [],
  };
  const lines = planSummary(p);
  assert.ok(Array.isArray(lines));
  const text = lines.join('\n');
  assert.match(text, /^Project: shop \(\/tmp\/shop\)/);
  assert.match(text, /\nGoals, in the owner's order of priority \(the first comes first\)\n/, 'the order is the priority (step t53)');
  assert.match(text, /g1: First \(0 of 1 steps done\)/);
  assert.match(text, /t1: Do it: In progress \(started\)/);
  assert.match(text, /q1: Should we stop\?\n {4}Recommendation: Keep going/);
  assert.match(text, /Blocked\n {2}none/);
});

test('show says how many steps and goals point off the map, and offMapLines lists them (t67)', async () => {
  const { offMapLines } = await importFile(path.join(REPO, 'hub', 'lib', 'client.mjs'));
  const p = {
    project: { name: 'shop', root: '/tmp/shop' },
    plan: { goals: [{ id: 'g1', title: 'First' }], steps: [{ id: 't1', goal: 'g1', title: 'Do it', history: {} }] },
    progress: { g1: { done: 0, total: 1 } }, approvals: [], blockers: [],
    offMap: [{ kind: 'step', id: 't1', title: 'Do it', names: ['gone.js', 'GET /api/gone'] }, { kind: 'goal', id: 'g1', title: 'First', names: ['old/'] }],
  };
  const text = planSummary(p, { offMap: true }).join('\n');
  assert.match(text, /Blocked\n {2}none\n\nNot on the map\n {2}2 steps and goals name something the map does not have: propose\.mjs show --off-map lists them\./);
  // the briefing leaves it out, for room; and with nothing off the map there is no such line
  assert.doesNotMatch(planSummary(p).join('\n'), /Not on the map/);
  assert.doesNotMatch(planSummary({ ...p, offMap: [] }, { offMap: true }).join('\n'), /Not on the map/);
  assert.deepEqual(offMapLines(p), ['Not on the map', '  step t1: Do it: names "gone.js", "GET /api/gone"', '  goal g1: First: names "old/"']);
  assert.deepEqual(offMapLines({ ...p, offMap: [] }), ['Not on the map', '  none']);
});

test('planSummary lists the steps waiting on you before Blocked, in the status\'s own words', () => {
  const p = {
    project: { name: 'shop', root: '/tmp/shop' },
    plan: {
      goals: [{ id: 'g1', title: 'First' }],
      steps: [
        { id: 't1', goal: 'g1', title: 'Merge it', history: { '2026-12-01': 'waiting on you (PR 9 ready to merge)' } },
        { id: 't2', goal: 'g1', title: 'Held', history: { '2026-12-01': 'in work' } },
      ],
    },
    progress: { g1: { done: 0, total: 2 } },
    approvals: [],
    blockers: [{ step: 't2', kind: 'hand', reason: 'Held for a decision', since: '2026-12-01', from: '2026-12-01' }],
  };
  const text = planSummary(p).join('\n');
  assert.match(text, /t1: Merge it: Waiting on you \(PR 9 ready to merge\)/);
  assert.match(text, /Waiting on you\n {2}t1: Merge it: PR 9 ready to merge\n\nBlocked\n {2}t2: Held for a decision/);
  assert.doesNotMatch(text, /Waiting for approval\n {2}t1/);
  // a note over two lines is read as the page reads it
  const two = { ...p, plan: { ...p.plan, steps: [{ id: 't1', goal: 'g1', title: 'Merge it', history: { '2026-12-01': 'waiting on you (Merge PR 9\nthen deploy)' } }] }, blockers: [] };
  assert.match(planSummary(two).join('\n'), /Waiting on you\n {2}t1: Merge it: Merge PR 9\nthen deploy/);
  assert.match(planSummary(two).join('\n'), /t1: Merge it: Waiting on you \(Merge PR 9\nthen deploy\)/);
});

test('callHub gives null when the answer starts but its body does not finish in time', async (t) => {
  const http = await import('node:http');
  const server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.write('{"ok":'); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}`;
  const r = await callHub({ url, token: 't' }, 'GET', '/hub/api/x', undefined, { timeout: 300 });
  assert.equal(r, null);
});

test('planSummary prints a hold only while its card is open, and never on a done step (t58 review)', () => {
  const held = (on) => ({ on, reason: 'Waits on the pick', at: '2026-12-11T12:00:00.000Z', by: 'Claude Code' });
  const p = {
    project: { name: 'shop', root: '/tmp/shop' },
    plan: {
      goals: [{ id: 'g1', title: 'First' }],
      steps: [
        { id: 't1', goal: 'g1', title: 'Open q', history: { '2026-12-01': 'in work' }, held: held('q-open') },
        { id: 't2', goal: 'g1', title: 'Open c', history: { '2026-12-01': 'in work' }, held: held('c-open') },
        { id: 't3', goal: 'g1', title: 'Closed', history: { '2026-12-01': 'in work' }, held: held('q-gone') },
        { id: 't4', goal: 'g1', title: 'Done', history: { '2026-12-01': 'done' }, held: held('q-open') },
      ],
    },
    progress: { g1: { done: 1, total: 4 } },
    approvals: [{ id: 'q-open', kind: 'decision', question: 'Which?', recommendation: 'A' }],
    choices: [{ id: 'c-open', question: 'Pick?', options: [] }],
    blockers: [],
  };
  const text = planSummary(p).join('\n');
  assert.match(text, /held on q-open: Waits on the pick/);
  assert.match(text, /held on c-open: Waits on the pick/);
  assert.doesNotMatch(text, /q-gone/);
  assert.equal(text.match(/held on q-open/g).length, 1, 'not on the done step');
});
