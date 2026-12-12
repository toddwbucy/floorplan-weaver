// The hub's pairing and tray endpoints (hub/server.mjs) and the briefing a paired session gets
// (hub/lib/briefing.mjs). Only the page stages, arms and picks; the hooks (with the token) start, collect,
// confirm and read the status line.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanup, REPO, importFile } from './helpers.mjs';
import { withHub } from './hub-helpers.mjs';

const stateLib = await importFile(path.join(REPO, 'hub', 'lib', 'state.mjs'));
const { MAX_BRIEFING } = await importFile(path.join(REPO, 'hub', 'lib', 'briefing.mjs'));

let root;
before(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-pair-root-')); });
after(() => cleanup(root));

const projects = () => [{ name: 'shop', root }];
const API = '/hub/api/projects/shop';
const body = async (r) => ({ status: r.status, data: await r.json() });
const payload = async (hub) => (await hub.get(API)).json();

test('staged writes need the page key', async () => {
  await withHub(async (hub) => {
    const refused = await body(await hub.post(`${API}/staged/add`, { kind: 'goal', id: 'g1', label: 'One' }));
    assert.equal(refused.status, 403);
    assert.equal(refused.data.error, "Only the hub's own page can do this.");
    for (const action of ['staged/remove', 'staged/send', 'staged/cancel', 'staged/clear', 'pair/pick']) {
      assert.equal((await hub.post(`${API}/${action}`, {})).status, 403, action);
    }
    const ok = await body(await hub.post(`${API}/staged/add`, { kind: 'goal', id: 'g1', label: 'One' }, { page: true }));
    assert.equal(ok.status, 200);
    assert.equal(ok.data.ref, '[goal g1 "One"]');
  }, { projects: projects() });
});

test('pair/start pairs and returns the briefing', async () => {
  await withHub(async (hub) => {
    const r = await body(await hub.post(`${API}/pair/start`, { sessionId: 's-1', source: 'startup', pid: 4242 }));
    assert.equal(r.status, 200);
    assert.match(r.data.briefing, /propose\.mjs/);
    assert.match(r.data.briefing, /Where the plan stands now:/);
    assert.ok(r.data.briefing.length <= MAX_BRIEFING);
    const p = await payload(hub);
    assert.equal(p.pairing.paired.id, 's-1');
    assert.equal(p.pairing.paired.pid, 4242);
  }, { projects: projects() });
});

test('the briefing names the reports folder by its full path, even when the hub was given a relative one', async () => {
  for (const relativeState of [false, true]) {
    await withHub(async (hub) => {
      const r = await body(await hub.post(`${API}/pair/start`, { sessionId: 's-1', source: 'startup', pid: 4242 }));
      const folder = path.join(hub.stateDir, 'projects', 'shop', 'reports');
      // quoted as the briefing quotes it for a shell: an apostrophe in the temp folder's name is written '\''
      const shown = `'${folder.replace(/'/g, "'\\''")}'`;
      assert.ok(r.data.briefing.includes(`Reports for the owner go in ${shown}`), `relativeState ${relativeState}: ${r.data.briefing.split('\n').find((l) => l.startsWith('Reports')) || 'no line'}`);
      // a report's path, which a staged passage hands the session to read, is the same full path
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, '2026-12-09-refunds.md'), '# Refunds\n\nThe list shipped.\n');
      const doc = (await payload(hub)).documents.find((d) => d.id === 'r:2026-12-09-refunds.md');
      assert.equal(doc && doc.path, path.join(folder, '2026-12-09-refunds.md'), `relativeState ${relativeState}: the report's path`);
    }, { projects: projects(), relativeState });
  }
});

test('the full round: stage, send, collect, confirm', async () => {
  await withHub(async (hub) => {
    await hub.post(`${API}/pair/start`, { sessionId: 's-1', source: 'startup', pid: null });
    const a = (await body(await hub.post(`${API}/staged/add`, { kind: 'step', id: 't1', label: 'Do it' }, { page: true }))).data.ref;
    await hub.post(`${API}/staged/add`, { kind: 'file', id: 'src/a.js', label: 'a.js' }, { page: true });
    assert.equal((await hub.post(`${API}/staged/send`, { refs: [a] }, { page: true })).status, 200);
    const c = await body(await hub.post(`${API}/pair/collect`, { sessionId: 's-1', pid: null, prompt: 'what next?' }));
    assert.equal(c.status, 200);
    assert.deepEqual(c.data.items, [a]);
    const ok = await body(await hub.post(`${API}/pair/confirm`, { ticket: c.data.ticket, prompt: 'what next?' }));
    assert.equal(ok.status, 200);
    const p = await payload(hub);
    const sent = p.pairing.items.find((i) => i.ref === a);
    assert.ok(sent.sent);
    assert.equal(sent.sentWith, 'what next?');
    assert.deepEqual(p.pairing.armed, []);
  }, { projects: projects() });
});

test('pair/line counts armed items', async () => {
  await withHub(async (hub) => {
    await hub.post(`${API}/pair/start`, { sessionId: 's-1', source: 'startup' });
    const refs = [];
    for (const id of ['g1', 'g2']) refs.push((await body(await hub.post(`${API}/staged/add`, { kind: 'goal', id, label: id }, { page: true }))).data.ref);
    await hub.post(`${API}/staged/send`, { refs }, { page: true });
    const line = async () => (await body(await hub.post(`${API}/pair/line`, { sessionId: 's-1' }))).data.line;
    assert.equal(await line(), 'Planner: 2 items go with your next message');
    const c = (await body(await hub.post(`${API}/pair/collect`, { sessionId: 's-1', prompt: 'go' }))).data;
    await hub.post(`${API}/pair/confirm`, { ticket: c.ticket, prompt: 'go' });
    assert.equal(await line(), 'Planner: paired');
  }, { projects: projects() });
});

test("pair/line records the session's Remote Control id once", async () => {
  await withHub(async (hub) => {
    await hub.post(`${API}/pair/start`, { sessionId: 's-1', source: 'startup' });
    const file = path.join(hub.stateDir, 'projects', 'shop', 'session.json');
    await hub.post(`${API}/pair/line`, { sessionId: 's-1', remoteId: 'session_abc' });
    assert.equal((await payload(hub)).pairing.paired.remoteId, 'session_abc');
    const before = fs.statSync(file).mtimeMs;
    await new Promise((r) => setTimeout(r, 30));
    await hub.post(`${API}/pair/line`, { sessionId: 's-1', remoteId: 'session_abc' });
    assert.equal(fs.statSync(file).mtimeMs, before);
  }, { projects: projects() });
});

test("a long plan's briefing is cut with the show pointer", async () => {
  const steps = Array.from({ length: 300 }, (_, i) => ({ id: `t${i}`, goal: 'g1', title: `A step with a long enough title number ${i}` }));
  await withHub(async (hub) => {
    stateLib.writeJsonAtomic(path.join(hub.stateDir, 'projects', 'shop', 'plan.json'), { schemaVersion: 1, goals: [{ id: 'g1', title: 'Big' }], steps, rulings: [] });
    const r = await body(await hub.post(`${API}/pair/start`, { sessionId: 's-1', source: 'startup' }));
    assert.ok(r.data.briefing.length <= MAX_BRIEFING);
    assert.match(r.data.briefing, /propose\.mjs'? show\)$/);
  }, { projects: projects() });
});

test('a session the hub never saw start pairs through its status line, and its message collects', async () => {
  await withHub(async (hub) => {
    const { data: { ref } } = await body(await hub.post(`${API}/staged/add`, { kind: 'step', id: 't1', label: 'Do it' }, { page: true }));
    await hub.post(`${API}/staged/send`, { refs: [ref] }, { page: true });
    const line = await body(await hub.post(`${API}/pair/line`, { sessionId: 'late', pid: process.pid }));
    assert.equal(line.data.line, 'Planner: 1 item goes with your next message');
    const p = await payload(hub);
    assert.equal(p.pairing.paired.id, 'late');
    assert.equal(p.pairing.paired.pid, process.pid);
    const c = await body(await hub.post(`${API}/pair/collect`, { sessionId: 'late', pid: process.pid, prompt: 'go' }));
    assert.deepEqual(c.data.items, [ref]);
  }, { projects: projects() });
});
