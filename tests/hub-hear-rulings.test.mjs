// The paired session hears a ruling at once (step t25): propose.mjs wait, the hub's ruling read, rulings carried
// on the next typed message, and the status line. Every run has its own state folder: nothing reads ~/.claude.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { shopApp, cleanup, REPO, importFile } from './helpers.mjs';
import { withHub } from './hub-helpers.mjs';

const PROPOSE = path.join(REPO, 'hub', 'propose.mjs');
const { rulingLines } = await importFile(path.join(REPO, 'hub', 'lib', 'client.mjs'));

let root;
before(() => { root = shopApp(); });
after(() => { cleanup(root); });
const projects = () => [{ name: 'shop', root }];
const GOAL = [{ op: 'add', kind: 'goal', id: 'g1', value: { title: 'First' } }];
const FAST = { FLOORPLAN_HUB_WAIT_EVERY: '100' };

const propose = (hub, ...args) => spawnSync(process.execPath, [PROPOSE, ...args], { cwd: root, env: { ...process.env, ...hub.env, ...FAST }, encoding: 'utf8', timeout: 20000 });
// wait runs without blocking this process, whose event loop serves the hub
const waitFor = (hub, id, extra = {}) => {
  const child = spawn(process.execPath, [PROPOSE, 'wait', id], { cwd: root, env: { ...process.env, ...hub.env, ...FAST, ...extra } });
  let stdout = '', stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  const done = new Promise((resolve) => child.on('close', (status) => resolve({ status, stdout, stderr })));
  return { child, done };
};
const ask = (hub, changes = GOAL, question = 'Add the first goal?') => {
  const r = propose(hub, 'ask', '--question', question, '--recommendation', 'Yes', '--changes', JSON.stringify(changes));
  assert.equal(r.status, 0, r.stderr);
  return { id: /Proposed as (q-[a-z0-9]+)/.exec(r.stdout)[1], stdout: r.stdout };
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
// waits until the clock is past a moment, so what is made next is stamped after it (no fixed sleep)
const clockPast = async (at) => { const t = Date.parse(at); while (Date.now() <= t) await new Promise((r) => setImmediate(r)); };

test('ask says how to wait for the ruling', async () => {
  await withHub(async (hub) => {
    const { id, stdout } = ask(hub);
    assert.match(stdout, new RegExp(`To hear the ruling as soon as the owner makes it, run this in the background: node '[^']+[\\\\/]hub[\\\\/]propose\\.mjs' wait ${id}`));
  }, { projects: projects() });
});

test('wait ends when the page approves, with the owner\'s words and what changed', async () => {
  await withHub(async (hub) => {
    const { id } = ask(hub, [...GOAL, { op: 'add', kind: 'step', id: 's1', value: { goal: 'g1', title: 'Do it', touches: ['shop-api/server.js'] } }]);
    const w = waitFor(hub, id);
    await pause(400);
    assert.equal(w.child.exitCode, null, 'still waiting while the question is open');
    assert.equal((await hub.post('/hub/api/projects/shop/approve', { id, note: 'Yes, and keep it small' }, { page: true })).status, 200);
    const r = await w.done;
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`^Approved ${id} at .+: Add the first goal\\?`, 'm'));
    assert.match(r.stdout, /^The owner's words: Yes, and keep it small$/m);
    assert.match(r.stdout, /^Added goal g1 "First"$/m);
    assert.match(r.stdout, /^Added step s1 "Do it" under g1$/m);
  }, { projects: projects() });
});

test('wait ends when the page declines', async () => {
  await withHub(async (hub) => {
    const { id } = ask(hub);
    const w = waitFor(hub, id);
    await pause(300);
    assert.equal((await hub.post('/hub/api/projects/shop/decline', { id }, { page: true })).status, 200);
    const r = await w.done;
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`^Declined ${id} at .+: Add the first goal\\?\\. Nothing in the plan changed\\.$`, 'm'));
  }, { projects: projects() });
});

test('wait on a question that was never open fails and says so', async () => {
  await withHub(async (hub) => {
    const r = await waitFor(hub, 'q-nothere').done;
    assert.equal(r.status, 1);
    assert.match(r.stderr, /There is no open question or choice q-nothere/);
  }, { projects: projects() });
});

test('wait stops after its limit with the question still open', async () => {
  await withHub(async (hub) => {
    const { id } = ask(hub);
    const r = await waitFor(hub, id, { FLOORPLAN_HUB_WAIT_LIMIT: '500' }).done;
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`${id} is still open after .+\\. Run wait again to keep waiting\\.`));
  }, { projects: projects() });
});

test('the ruling read needs the token and says open, approved or gone', async () => {
  await withHub(async (hub) => {
    const { id } = ask(hub);
    const url = `/hub/api/projects/shop/ruling?question=${id}`;
    assert.equal((await fetch(hub.url + url, { headers: { origin: hub.url } })).status, 403);
    assert.deepEqual(await (await hub.get(url)).json(), { state: 'open' });
    await hub.post('/hub/api/projects/shop/approve', { id }, { page: true });
    const approved = await (await hub.get(url)).json();
    assert.equal(approved.state, 'approved');
    assert.equal(approved.ruling.questionId, id);
    assert.deepEqual(await (await hub.get('/hub/api/projects/shop/ruling?question=q-nothere')).json(), { state: 'gone' });
    assert.equal((await hub.get('/hub/api/projects/nope/ruling?question=q-1')).status, 404);
    assert.equal((await hub.post(url, {})).status, 405);
  }, { projects: projects() });
});

test('rulingLines words each kind of change', () => {
  const r = { id: 'r-1', at: '2026-12-07T19:00:00.000Z', question: 'Change things?', answer: 'Approved', questionId: 'q-1', changes: [
    { op: 'add', kind: 'step', id: 't9', value: { goal: 'm5', title: 'New step' } },
    { op: 'update', kind: 'step', id: 't3', value: { status: 'done', note: 'x' } },
    { op: 'remove', kind: 'goal', id: 'g2' },
  ] };
  const lines = rulingLines(r);
  assert.match(lines[0], /^Approved q-1 at .+: Change things\?$/);
  assert.ok(!lines.some((l) => l.startsWith("The owner's words")), 'plain Approved adds no words line');
  assert.deepEqual(lines.slice(1), ['Added step t9 "New step" under m5', 'Updated step t3: status, note', 'Removed goal g2']);
});

// ---------- rulings on the next typed message, and the status line ----------
const API = '/hub/api/projects/shop';
const start = (hub, id = 's-1') => hub.post(`${API}/pair/start`, { sessionId: id, source: 'startup', pid: process.pid });
// as the hook does: collect, then (once it printed) say what it told
const collectRaw = async (hub, prompt, id = 's-1') => (await hub.post(`${API}/pair/collect`, { sessionId: id, prompt })).json();
const collect = async (hub, prompt, id = 's-1') => {
  const c = await collectRaw(hub, prompt, id);
  if (c.heardUpTo || c.heardOrderAt) assert.equal((await hub.post(`${API}/pair/heard`, { sessionId: id, upTo: c.heardUpTo, orderAt: c.heardOrderAt })).status, 200);
  return c;
};
const line = async (hub, id = 's-1') => (await (await hub.post(`${API}/pair/line`, { sessionId: id })).json()).line;

test('the next typed message carries rulings made since the session last heard, once', async () => {
  await withHub(async (hub) => {
    const before = ask(hub, GOAL, 'Asked before the session started?');
    await hub.post(`${API}/approve`, { id: before.id }, { page: true });
    await pause(20);
    await start(hub);
    assert.deepEqual((await collect(hub, 'hello')).heard, [], 'the briefing already had what came before');
    const a = ask(hub, [{ op: 'add', kind: 'step', id: 's9', value: { goal: 'g1', title: 'Next', touches: ['shop-api/server.js'] } }], 'Add a step?');
    const d = ask(hub, [], 'Something to decline?');
    await hub.post(`${API}/approve`, { id: a.id, note: 'Go' }, { page: true });
    await hub.post(`${API}/decline`, { id: d.id }, { page: true });
    assert.equal(await line(hub), `Planner: paired · the owner ruled on ${a.id} and 1 more`);
    assert.deepEqual((await collect(hub, '/compact')).heard, [], 'a slash command hears nothing');
    assert.deepEqual((await collect(hub, 'hi', 's-other')).heard, [], 'a session that is not paired hears nothing');
    const told = await collect(hub, 'what now?');
    assert.equal(told.heard.length, 2);
    assert.match(told.heard[0], new RegExp(`^Approved ${a.id} at .+: Add a step\\?\\nThe owner's words: Go\\nAdded step s9 "Next" under g1$`));
    assert.match(told.heard[1], new RegExp(`^Declined ${d.id} at .+: Something to decline\\?\\. Nothing in the plan changed\\.$`));
    assert.equal(await line(hub), 'Planner: paired');
    assert.deepEqual((await collect(hub, 'and?')).heard, [], 'told once');
  }, { projects: projects() });
});

test('a ruling or decline wait already printed is not told again; the others still are', async () => {
  await withHub(async (hub) => {
    await start(hub);
    const early = ask(hub, GOAL, 'Ruled before, not waited on?');
    await hub.post(`${API}/approve`, { id: early.id }, { page: true });
    const a = ask(hub, [{ op: 'add', kind: 'step', id: 's8', value: { goal: 'g1', title: 'Waited', touches: ['shop-api/server.js'] } }], 'Waited on?');
    const d = ask(hub, [], 'Declined while waited on?');
    const wa = waitFor(hub, a.id);
    const wd = waitFor(hub, d.id);
    await pause(300);
    await hub.post(`${API}/approve`, { id: a.id }, { page: true });
    await hub.post(`${API}/decline`, { id: d.id }, { page: true });
    for (const w of [await wa.done, await wd.done]) assert.equal(w.status, 0, w.stderr);
    assert.equal(await line(hub), `Planner: paired · the owner approved ${early.id}`, 'the status line names only the one not heard');
    const told = await collect(hub, 'what now?');
    assert.equal(told.heard.length, 1, told.heard.join('\n---\n'));
    assert.match(told.heard[0], new RegExp(`^Approved ${early.id} at `));
    assert.deepEqual((await collect(hub, 'and?')).heard, [], 'told once');
    // heard moved past the waited ones too, so their notes are no longer needed: a day later they are not told
    const file = path.join(hub.stateDir, 'projects', 'shop', 'session.json');
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(s.waited, [], 'the notes go once heard has passed them');
    assert.equal(await line(hub), 'Planner: paired');
  }, { projects: projects() });
});

test('with nothing else unheard, a ruling wait printed moves heard past it, so it never comes back', async () => {
  await withHub(async (hub) => {
    await start(hub);
    const a = ask(hub, GOAL, 'Only this one?');
    const w = waitFor(hub, a.id);
    await pause(300);
    await hub.post(`${API}/approve`, { id: a.id }, { page: true });
    assert.equal((await w.done).status, 0);
    const file = path.join(hub.stateDir, 'projects', 'shop', 'session.json');
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.ok(s.paired.heard >= JSON.parse(fs.readFileSync(path.join(hub.stateDir, 'projects', 'shop', 'plan.json'), 'utf8')).rulings.at(-1).at, 'heard moved to the ruling');
    // even with its note gone (a day passed), it is not told
    fs.writeFileSync(file, JSON.stringify({ ...s, waited: [] }));
    assert.equal(await line(hub), 'Planner: paired');
    assert.deepEqual((await collect(hub, 'next day')).heard, []);
  }, { projects: projects() });
});

test('a session that waited, then lost the pairing and resumed, is not told the waited ruling again', async () => {
  await withHub(async (hub) => {
    await start(hub, 's-a');
    const a = ask(hub, GOAL, 'Waited by A?');
    const w = waitFor(hub, a.id);
    await pause(300);
    await hub.post(`${API}/approve`, { id: a.id }, { page: true });
    assert.equal((await w.done).status, 0);
    await start(hub, 's-b');
    assert.equal((await hub.post(`${API}/pair/start`, { sessionId: 's-a', source: 'resume', pid: process.pid })).status, 200);
    assert.deepEqual((await collect(hub, 'back again', 's-a')).heard, [], 'A heard it through wait');
  }, { projects: projects() });
});

test('wait that saw a question open and then finds it gone with no note says so plainly, not Declined', async () => {
  await withHub(async (hub) => {
    const a = ask(hub, GOAL, 'Taken away by hand?');
    // a preload in the wait process marks the moment it first sees the question open: removed only after that,
    // however slowly the process starts
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-wait-seen-'));
    const marker = path.join(tmpDir, 'seen-open');
    const preload = path.join(tmpDir, 'mark.cjs');
    fs.writeFileSync(preload, `const fs = require('fs'); const real = globalThis.fetch;
globalThis.fetch = async (...args) => { const r = await real(...args);
  if (String(args[0]).includes('/ruling?')) { try { const d = await r.clone().json(); if (d && d.state === 'open') fs.writeFileSync(${JSON.stringify(marker)}, '1'); } catch {} }
  return r; };`);
    // quoted as NODE_OPTIONS reads it: a path with a space or a backslash stays one path
    /** @type {ReturnType<typeof waitFor> | null} */
    let w = null;
    try {
      w = waitFor(hub, a.id, { NODE_OPTIONS: `--require ${JSON.stringify(preload)}` });
      for (let i = 0; i < 200 && !fs.existsSync(marker); i++) await pause(50);
      assert.ok(fs.existsSync(marker), 'wait saw the question open');
      // the question goes with no ruling, decline or withdrawal noted (a hand edit, say)
      fs.writeFileSync(path.join(hub.stateDir, 'projects', 'shop', 'questions.json'), '[]');
      const r = await w.done;
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, new RegExp(`^${a.id} is no longer open: it was declined or withdrawn\\. Nothing in the plan changed\\.$`, 'm'));
      assert.doesNotMatch(r.stdout, /^Declined/m);
    } finally {
      // a wait that never saw the question would poll for a day and hold the run open: stop it
      if (w && w.child.exitCode === null && w.child.signalCode === null) {
        w.child.kill();
        await Promise.race([w.done, pause(5000)]);
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, { projects: projects() });
});

test('a withdrawal stops when the record cannot be read, and the question stays to try again', async () => {
  await withHub(async (hub) => {
    const first = ask(hub, GOAL, 'A plan first?');
    await hub.post(`${API}/approve`, { id: first.id }, { page: true });
    const a = ask(hub, [{ op: 'add', kind: 'step', id: 's5', value: { goal: 'g1', title: 'Later', touches: ['shop-api/server.js'] } }], 'Withdrawn while the record is unreadable?');
    const written = path.join(hub.stateDir, 'projects', 'shop', '.written');
    fs.rmSync(written, { force: true, recursive: true });
    fs.mkdirSync(written);
    const r = await hub.post(`${API}/withdraw`, { id: a.id });
    assert.notEqual(r.status, 200);
    fs.rmSync(written, { recursive: true });
    assert.equal((await (await hub.get(`${API}/ruling?question=${a.id}`)).json()).state, 'open', 'still open');
    assert.equal((await hub.post(`${API}/withdraw`, { id: a.id })).status, 200);
    assert.equal((await (await hub.get(`${API}/ruling?question=${a.id}`)).json()).state, 'withdrawn');
  }, { projects: projects() });
});

test('pair/waited takes the ids the hub makes, -2 and all, and refuses anything else', async () => {
  await withHub(async (hub) => {
    await start(hub);
    for (const id of ['q-mxf25ey5', 'q-mxf25ey5-2']) assert.equal((await hub.post(`${API}/pair/waited`, { question: id })).status, 200, id);
    for (const id of ['', 'x', 'q-../../etc', 'q-ABC']) assert.equal((await hub.post(`${API}/pair/waited`, { question: id })).status, 400, id);
  }, { projects: projects() });
});

test('one unheard ruling names its question in the status line', async () => {
  await withHub(async (hub) => {
    await start(hub);
    const a = ask(hub);
    await hub.post(`${API}/approve`, { id: a.id }, { page: true });
    assert.equal(await line(hub), `Planner: paired · the owner approved ${a.id}`);
    const d = ask(hub, [], 'No?');
    await collect(hub, 'ok');
    await hub.post(`${API}/decline`, { id: d.id }, { page: true });
    assert.equal(await line(hub), `Planner: paired · the owner declined ${d.id}`);
  }, { projects: projects() });
});

test('the prompt hook prints rulings when nothing is armed, and with what is armed', async () => {
  const PAIR = path.join(REPO, 'hub', 'pair.mjs');
  const hook = (hub, input) => new Promise((resolve) => {
    const child = spawn(process.execPath, [PAIR, 'hook', 'prompt'], { cwd: root, env: { ...process.env, ...hub.env } });
    let stdout = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.on('close', (status) => resolve({ status, stdout }));
    child.stdin.end(JSON.stringify(input));
  });
  await withHub(async (hub) => {
    await start(hub);
    const a = ask(hub);
    await hub.post(`${API}/approve`, { id: a.id }, { page: true });
    const r = await hook(hub, { session_id: 's-1', cwd: root, prompt: 'next?' });
    assert.equal(r.status, 0);
    const out = JSON.parse(r.stdout);
    assert.match(out.hookSpecificOutput.additionalContext, new RegExp(`^Since the planner last told you, the owner ruled:\\nApproved ${a.id} at `));
    assert.equal(out.systemMessage, `The planner told this session: the owner ruled on ${a.id}.`);
    const b = ask(hub, [], 'Another?');
    await hub.post(`${API}/approve`, { id: b.id }, { page: true });
    const { ref } = await (await hub.post(`${API}/staged/add`, { kind: 'goal', id: 'g1', label: 'First' }, { page: true })).json();
    await hub.post(`${API}/staged/send`, { refs: [ref] }, { page: true });
    const both = JSON.parse((await hook(hub, { session_id: 's-1', cwd: root, prompt: 'and this' })).stdout);
    assert.match(both.hookSpecificOutput.additionalContext, new RegExp(`the owner ruled:\\nApproved ${b.id}[\\s\\S]*\\n\\nFrom the planner, the owner attached:\\n${ref.replace(/[[\]"]/g, '\\$&')}$`));
    assert.equal(both.systemMessage, `The planner told this session: the owner ruled on ${b.id}. Sent with this message from the planner: goal g1`);
  }, { projects: projects() });
});

test('the briefing tells the session to wait for each ruling in the background', async () => {
  await withHub(async (hub) => {
    const r = await (await start(hub)).json();
    assert.match(r.briefing, /Right after each ask, run node '[^']+\/hub\/propose\.mjs' wait <question id> in the background/);
    assert.match(r.briefing, /A ruling you were not waiting for comes with the owner's next message\./);
    // one open question per decision: change your own by withdrawing it, never by asking another beside it
    assert.match(r.briefing, /propose\.mjs' withdraw <question or choice id>/);
    assert.match(r.briefing, /propose\.mjs' choose --question <text> --options <json>/);
    // a document's decision blocks are offered as choices, one wait each
    assert.match(r.briefing, /propose\.mjs' choose --document <file>/);
    assert.match(r.briefing, /never ask a second question beside it/);
  }, { projects: projects() });
});

test('a session withdraws its open question: it leaves Approvals, the plan does not change, and wait says Withdrawn', async () => {
  await withHub(async (hub) => {
    await start(hub);
    const a = ask(hub, GOAL, 'Add the first goal?');
    const w = waitFor(hub, a.id);
    await pause(300);
    const r = propose(hub, 'withdraw', a.id);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`^Withdrew ${a.id}: Add the first goal\\?`, 'm'));
    const done = await w.done;
    assert.equal(done.status, 0, done.stderr);
    assert.match(done.stdout, new RegExp(`^Withdrawn ${a.id} at .+: Add the first goal\\?\\. Nothing in the plan changed\\.$`, 'm'));
    const p = await (await hub.get(API)).json();
    assert.deepEqual(p.approvals.filter((x) => x.id === a.id), [], 'gone from Approvals');
    assert.deepEqual(p.plan.goals, [], 'nothing in the plan changed');
    assert.equal((await (await hub.get(`${API}/ruling?question=${a.id}`)).json()).state, 'withdrawn');
    // a wait started after the withdrawal says so too
    const late = await waitFor(hub, a.id).done;
    assert.match(late.stdout, new RegExp(`^Withdrawn ${a.id} at `, 'm'));
    // the session did it itself: nothing to tell it
    assert.deepEqual((await collect(hub, 'next')).heard, []);
    assert.equal(await line(hub), 'Planner: paired');
    const again = propose(hub, 'withdraw', a.id);
    assert.notEqual(again.status, 0);
    assert.match(again.stderr, /no open question/);
    assert.equal((await hub.post(`${API}/withdraw`, { id: 'q-nope' })).status, 409);
  }, { projects: projects() });
});

test('a compaction is briefed with what was ruled since the session last heard', async () => {
  await withHub(async (hub) => {
    await start(hub);
    const a = ask(hub, GOAL, 'Before the compaction?');
    await hub.post(`${API}/approve`, { id: a.id }, { page: true });
    const d = ask(hub, [], 'Decline this?');
    await hub.post(`${API}/decline`, { id: d.id }, { page: true });
    const r = await (await hub.post(`${API}/pair/start`, { sessionId: 's-1', source: 'compact', pid: process.pid })).json();
    assert.equal(await line(hub), `Planner: paired · the owner ruled on ${a.id} and 1 more`, 'not heard until the hook says it printed');
    await hub.post(`${API}/pair/heard`, { sessionId: 's-1', upTo: r.heardUpTo });
    assert.match(r.briefing, new RegExp(`Since the planner last told this session, the owner ruled:\\nApproved ${a.id} at [^\\n]+: Before the compaction\\?\\n[\\s\\S]*Declined ${d.id} at `));
    assert.equal(await line(hub), 'Planner: paired');
    assert.deepEqual((await collect(hub, 'go on')).heard, [], 'told once');
  }, { projects: projects() });
});

test('wait keeps asking while the hub is down, and a decline made before wait started is still told', async () => {
  await withHub(async (hub) => {
    const { id } = ask(hub);
    const server = path.join(hub.env.FLOORPLAN_HUB_STATE, 'server.json');
    const away = server + '.away';
    fs.renameSync(server, away);
    const w = waitFor(hub, id);
    await pause(400);
    assert.equal(w.child.exitCode, null, 'still waiting with the hub down');
    fs.renameSync(away, server);
    await hub.post(`${API}/approve`, { id }, { page: true });
    const r = await w.done;
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`^Approved ${id}`));
    const d = ask(hub, [], 'Gone before wait?');
    await hub.post(`${API}/decline`, { id: d.id }, { page: true });
    const late = await waitFor(hub, d.id).done;
    assert.equal(late.status, 0, late.stderr);
    assert.match(late.stdout, new RegExp(`^Declined ${d.id} at .+: Gone before wait\\?\\. Nothing in the plan changed\\.$`, 'm'));
  }, { projects: projects() });
});

test('what a session is told is kept short: change lines per ruling, then rulings, and the rest come next time', async () => {
  const { toldLines, toldNote } = await importFile(path.join(REPO, 'hub', 'lib', 'client.mjs'));
  const many = Array.from({ length: 40 }, (_, i) => ({ op: 'add', kind: 'step', id: `s${i}`, value: { goal: 'g1', title: `Step number ${i} with a fairly long title` } }));
  const rulings = Array.from({ length: 30 }, (_, i) => ({ id: `r-${i}`, at: new Date(Date.UTC(2026, 11, 7, 12, i)).toISOString(), question: `Question ${i}?`, answer: 'Approved', questionId: `q-${i}`, changes: many }));
  const declined = [{ id: 'q-d', question: 'Declined one?', at: new Date(Date.UTC(2026, 11, 7, 11, 0)).toISOString() }];
  const t = toldLines(rulings, declined, '2026-12-07T00:00:00.000Z', 3000);
  const text = t.lines.join('\n\n');
  assert.ok(text.length <= 3000, `${text.length} characters`);
  assert.match(t.lines[0], /^Declined q-d at /, 'oldest first');
  assert.match(t.lines[1], /\nAdded step s9 [^\n]+\n… and 30 more changes$/, 'at most 10 change lines a ruling');
  assert.ok(t.more > 0);
  assert.equal(t.upTo, rulings[t.lines.length - 2].at, 'heard moves only to the last one told');
  assert.deepEqual(toldLines([], [], null, 3000), { lines: [], upTo: null, more: 0 });
  assert.equal(toldNote(['Approved q-1 at x: Q?', 'Declined q-2 at y: R?. Nothing in the plan changed.', 'Undid ruling r-5 at z: S?']), 'The planner told this session: the owner ruled on q-1 and q-2, and undid an earlier ruling.');
  assert.equal(toldNote(['Ruled at z: S?']), 'The planner told this session: the owner made a ruling.');
});

test('the ruling read answers open and approved even with an unrelated bad entry in the questions file', async () => {
  await withHub(async (hub) => {
    const { id } = ask(hub);
    const file = path.join(hub.env.FLOORPLAN_HUB_STATE, 'projects', 'shop', 'questions.json');
    const list = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, JSON.stringify([...list, { nonsense: true }]));
    assert.deepEqual(await (await hub.get(`${API}/ruling?question=${id}`)).json(), { state: 'open' });
    // a bad entry is not shown, so it cannot be the open question: gone is still said (see the test on questions.json below)
    assert.equal((await (await hub.get(`${API}/ruling?question=q-nothere`)).json()).state, 'gone');
  }, { projects: projects() });
});

test('a ruling longer than the whole budget is cut, never blocking the ones after it', async () => {
  const { toldLines } = await importFile(path.join(REPO, 'hub', 'lib', 'client.mjs'));
  const huge = { id: 'r-1', at: '2026-12-07T12:00:00.000Z', question: 'Q'.repeat(6000), answer: 'Approved', questionId: 'q-1', changes: [] };
  const next = { id: 'r-2', at: '2026-12-07T12:01:00.000Z', question: 'Small?', answer: 'Approved', questionId: 'q-2', changes: [] };
  const t = toldLines([huge, next], [], '2026-12-07T00:00:00.000Z', 3000);
  assert.equal(t.lines.length, 1);
  assert.ok(t.lines[0].length <= 3000);
  assert.match(t.lines[0], /^Approved q-1 at [\s\S]*… \(cut short here: propose\.mjs wait q-1 prints it whole\)$/);
  assert.equal(t.upTo, huge.at, 'heard moves past it');
  assert.equal(t.more, 1);
});

test('rulings count as heard only once the hook says it printed them', async () => {
  await withHub(async (hub) => {
    await start(hub);
    const a = ask(hub);
    await hub.post(`${API}/approve`, { id: a.id }, { page: true });
    const first = await collectRaw(hub, 'one');
    assert.equal(first.heard.length, 1);
    assert.equal(typeof first.heardUpTo, 'string');
    // the hook never confirmed (cut off, or the answer was lost): told again
    assert.equal(await line(hub), `Planner: paired · the owner approved ${a.id}`);
    const again = await collectRaw(hub, 'two');
    assert.equal(again.heard.length, 1);
    assert.equal((await hub.post(`${API}/pair/heard`, { sessionId: 's-1', upTo: again.heardUpTo })).status, 200);
    assert.equal(await line(hub), 'Planner: paired');
    assert.deepEqual((await collectRaw(hub, 'three')).heard, []);
    assert.equal((await hub.post(`${API}/pair/heard`, { sessionId: 's-1', upTo: 'soon' })).status, 400, 'a moment it can read');
  }, { projects: projects() });
});

test('a broken plan file tells nothing and moves nothing, and all is told once it reads again', async () => {
  await withHub(async (hub) => {
    await start(hub);
    const a = ask(hub);
    await hub.post(`${API}/approve`, { id: a.id }, { page: true });
    const plan = path.join(hub.env.FLOORPLAN_HUB_STATE, 'projects', 'shop', 'plan.json');
    const good = fs.readFileSync(plan, 'utf8');
    fs.writeFileSync(plan, '{ not json');
    const c = await collectRaw(hub, 'now?');
    assert.deepEqual(c.heard, []);
    assert.equal(c.heardUpTo, null);
    fs.writeFileSync(plan, good);
    assert.equal((await collect(hub, 'and now?')).heard.length, 1);
  }, { projects: projects() });
});

test('a question still listed beside its ruling (the hub stopped between the two writes) reads as approved', async () => {
  await withHub(async (hub) => {
    const { id } = ask(hub);
    const file = path.join(hub.env.FLOORPLAN_HUB_STATE, 'projects', 'shop', 'questions.json');
    const before = fs.readFileSync(file, 'utf8');
    await hub.post(`${API}/approve`, { id }, { page: true });
    fs.writeFileSync(file, before);
    assert.equal((await (await hub.get(`${API}/ruling?question=${id}`)).json()).state, 'approved');
  }, { projects: projects() });
});

test('the session-start hook says it printed the briefing\'s rulings; a moment in the future is taken as now', async () => {
  const PAIR = path.join(REPO, 'hub', 'pair.mjs');
  const hook = (hub, sub, input) => new Promise((resolve) => {
    const child = spawn(process.execPath, [PAIR, 'hook', sub], { cwd: root, env: { ...process.env, ...hub.env } });
    let stdout = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.on('close', (status) => resolve({ status, stdout }));
    child.stdin.end(JSON.stringify(input));
  });
  await withHub(async (hub) => {
    await start(hub);
    const a = ask(hub);
    await hub.post(`${API}/approve`, { id: a.id }, { page: true });
    const r = await hook(hub, 'session-start', { session_id: 's-1', cwd: root, source: 'resume' });
    assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, new RegExp(`the owner ruled:\\nApproved ${a.id}`));
    assert.equal(await line(hub), 'Planner: paired', 'the hook said it printed them');
    // a moment far ahead never mutes what comes later
    assert.equal((await hub.post(`${API}/pair/heard`, { sessionId: 's-1', upTo: '2099-01-01T00:00:00.000Z' })).status, 200);
    await pause(20);
    const b = ask(hub, [], 'Later?');
    await hub.post(`${API}/approve`, { id: b.id }, { page: true });
    assert.equal(await line(hub), `Planner: paired · the owner approved ${b.id}`);
  }, { projects: projects() });
});

test('declining a question that already has its ruling (left behind when the hub stopped) is not told as a decline', async () => {
  await withHub(async (hub) => {
    await start(hub);
    const { id } = ask(hub);
    const file = path.join(hub.env.FLOORPLAN_HUB_STATE, 'projects', 'shop', 'questions.json');
    const before = fs.readFileSync(file, 'utf8');
    await hub.post(`${API}/approve`, { id }, { page: true });
    fs.writeFileSync(file, before);
    assert.equal((await hub.post(`${API}/decline`, { id }, { page: true })).status, 200);
    const told = await collect(hub, 'so?');
    assert.equal(told.heard.length, 1);
    assert.match(told.heard[0], new RegExp(`^Approved ${id}`));
  }, { projects: projects() });
});

test('with the plan unreadable, a decline is refused and nothing is guessed; once it reads again the approval shows', async () => {
  await withHub(async (hub) => {
    await start(hub);
    const { id } = ask(hub);
    const dir = path.join(hub.env.FLOORPLAN_HUB_STATE, 'projects', 'shop');
    const questions = fs.readFileSync(path.join(dir, 'questions.json'), 'utf8');
    const writtenFile = path.join(dir, '.written.json');
    const written = fs.existsSync(writtenFile) ? fs.readFileSync(writtenFile, 'utf8') : null;
    await hub.post(`${API}/approve`, { id }, { page: true });
    const good = fs.readFileSync(path.join(dir, 'plan.json'), 'utf8');
    // the hub stopped after writing plan.json, before its own copy and the question's removal; then plan.json broke
    fs.writeFileSync(path.join(dir, 'questions.json'), questions);
    if (written === null) fs.rmSync(writtenFile, { force: true }); else fs.writeFileSync(writtenFile, written);
    fs.writeFileSync(path.join(dir, 'plan.json'), '{ broken');
    const refused = await hub.post(`${API}/decline`, { id }, { page: true });
    assert.equal(refused.status, 409, 'refused while the plan cannot be read');
    assert.ok((await refused.json()).problems.length);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'session.json'), 'utf8')).declined, [], 'no decline noted');
    assert.equal((await (await hub.get(`${API}/ruling?question=${id}`)).json()).state, 'open', 'still waiting, never declined');
    fs.writeFileSync(path.join(dir, 'plan.json'), good);
    assert.equal((await (await hub.get(`${API}/ruling?question=${id}`)).json()).state, 'approved');
  }, { projects: projects() });
});

test('rulings with the same moment are never split by the length limit', async () => {
  const { toldLines } = await importFile(path.join(REPO, 'hub', 'lib', 'client.mjs'));
  const at = (m) => new Date(Date.UTC(2026, 11, 7, 12, m)).toISOString();
  const r = (id, when, size) => ({ id: `r-${id}`, at: when, question: `${'Q'.repeat(size)}?`, answer: 'Approved', questionId: `q-${id}`, changes: [] });
  // the limit falls between two rulings of the same moment: stop before both, so the next round tells them together
  const a = toldLines([r(1, at(0), 400), r(2, at(1), 400), r(3, at(1), 400)], [], at(-1), 1000);
  assert.equal(a.lines.length, 1);
  assert.equal(a.upTo, at(0));
  assert.equal(a.more, 2);
  // the next round, from there: both go, even though they need more room
  const b = toldLines([r(1, at(0), 400), r(2, at(1), 400), r(3, at(1), 400)], [], a.upTo, 700);
  assert.equal(b.lines.length, 2, 'both of that moment, each cut to fit');
  assert.ok(b.lines.join('\n\n').length <= 700);
  assert.equal(b.upTo, at(1));
  assert.equal(b.more, 0);
  // a decline noted in the same moment as a ruling counts the same
  const c = toldLines([r(4, at(2), 900)], [{ id: 'q-5', question: 'No?', at: at(2) }], at(1), 600);
  assert.equal(c.lines.length, 2);
  assert.equal(c.upTo, at(2));
});

test('a bad entry left in questions.json does not keep the ruling read from saying gone; an unreadable file does', async () => {
  await withHub(async (hub) => {
    const { id } = ask(hub);
    const file = path.join(hub.env.FLOORPLAN_HUB_STATE, 'projects', 'shop', 'questions.json');
    const list = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, JSON.stringify([...list, { not: 'a question' }]));
    const gone = await hub.get(`${API}/ruling?question=q-nothere`);
    assert.equal(gone.status, 200, 'one bad entry is not a reason to be unsure');
    assert.equal((await gone.json()).state, 'gone');
    assert.equal((await (await hub.get(`${API}/ruling?question=${id}`)).json()).state, 'open');
    const r = await waitFor(hub, 'q-nothere').done;
    assert.equal(r.status, 1, 'a mistyped id still fails at once');
    fs.writeFileSync(file, '{ broken');
    assert.equal((await hub.get(`${API}/ruling?question=${id}`)).status, 500, 'with the questions unreadable it may still be open');
  }, { projects: projects() });
});

test('a running session hears the owner\'s new goal order once, on its next message (step t53)', async () => {
  await withHub(async (hub) => {
    const g = ask(hub, [...GOAL, { op: 'add', kind: 'goal', id: 'g2', value: { title: 'Second' } }], 'Two goals?');
    await hub.post(`${API}/approve`, { id: g.id }, { page: true });
    await pause(20);
    await start(hub);
    assert.deepEqual((await collect(hub, 'hello')).heard, []);
    assert.equal((await hub.post(`${API}/order`, { goals: ['g2', 'g1'] }, { page: true })).status, 200);
    const c = await collect(hub, 'next');
    assert.deepEqual(c.heard, ['The owner reordered the goals (the first comes first): g2 Second, g1 First']);
    assert.deepEqual((await collect(hub, 'again')).heard, [], 'told once');
    // a session that starts after the reorder has it in its briefing, and is not told again
    const b = await (await hub.post(`${API}/pair/start`, { sessionId: 's-2', source: 'startup', pid: process.pid })).json();
    assert.match(b.briefing, /g2: Second[\s\S]*g1: First/);
    assert.doesNotMatch(b.briefing, /reordered/);
    if (b.heardUpTo) await hub.post(`${API}/pair/heard`, { sessionId: 's-2', upTo: b.heardUpTo });
    assert.deepEqual((await collect(hub, 'hi', 's-2')).heard, []);
  }, { projects: projects() });
});

test('a ruling that wait printed never hides a reorder made before it (CodeRabbit, PR 36)', async () => {
  await withHub(async (hub) => {
    const g = ask(hub, [...GOAL, { op: 'add', kind: 'goal', id: 'g2', value: { title: 'Second' } }], 'Two goals?');
    await hub.post(`${API}/approve`, { id: g.id }, { page: true });
    await pause(20);
    await start(hub);
    assert.equal((await hub.post(`${API}/order`, { goals: ['g2', 'g1'] }, { page: true })).status, 200);
    await pause(20);
    // a question asked after the reorder, ruled while wait runs: wait prints it and moves heard past it
    const q = ask(hub, [{ op: 'add', kind: 'goal', id: 'g3', value: { title: 'Third' } }], 'A third goal?');
    const w = waitFor(hub, q.id);
    await pause(300);
    await hub.post(`${API}/approve`, { id: q.id }, { page: true });
    assert.equal((await w.done).status, 0);
    const c = await collect(hub, 'next');
    assert.ok(c.heard.some((l) => l.startsWith('The owner reordered the goals (the first comes first): g2 Second, g1 First')), JSON.stringify(c.heard));
    assert.ok(!c.heard.some((l) => l.includes('A third goal?')), 'the waited ruling is not told again');
    assert.deepEqual((await collect(hub, 'again')).heard, [], 'the reorder is told once');
  }, { projects: projects() });
});

test('the hook\'s note says the owner reordered the goals (step t53)', async () => {
  const { toldNote } = await importFile(path.join(REPO, 'hub', 'lib', 'client.mjs'));
  assert.equal(toldNote(['The owner reordered the goals (the first comes first): g2 B, g1 A']), 'The planner told this session: the owner reordered the goals.');
  assert.equal(toldNote(['Approved q-1 at x: Q?', 'The owner reordered the goals (the first comes first): g2 B']), 'The planner told this session: the owner ruled on q-1, and reordered the goals.');
});

test('a reorder stamped ahead of the clock is told once, not with every message (CodeRabbit, PR 36)', async () => {
  await withHub(async (hub) => {
    const g = ask(hub, [...GOAL, { op: 'add', kind: 'goal', id: 'g2', value: { title: 'Second' } }], 'Two goals?');
    await hub.post(`${API}/approve`, { id: g.id }, { page: true });
    await pause(20);
    await start(hub);
    assert.deepEqual((await collect(hub, 'hello')).heard, []);
    // the clock stepped back after the last reorder: its stamp is an hour ahead, and the next one goes after it
    fs.writeFileSync(path.join(hub.stateDir, 'projects', 'shop', '.order.json'), JSON.stringify({ at: new Date(Date.now() + 3600000).toISOString() }));
    assert.equal((await hub.post(`${API}/order`, { goals: ['g2', 'g1'] }, { page: true })).status, 200);
    const c = await collect(hub, 'next');
    assert.ok(c.heard.some((l) => l.startsWith('The owner reordered the goals')), JSON.stringify(c.heard));
    assert.deepEqual((await collect(hub, 'again')).heard, [], 'told once, though its stamp is ahead of the clock');
  }, { projects: projects() });
});

// ---------- a rename the owner undid (step t57) ----------
test('the paired session hears once that the owner undid its rename, even past a ruling wait printed', async () => {
  await withHub(async (hub) => {
    const first = ask(hub, [...GOAL, { op: 'add', kind: 'step', id: 's1', value: { goal: 'g1', title: 'Old words', touches: ['shop-api/server.js'] } }], 'Add a step to rename?');
    await hub.post(`${API}/approve`, { id: first.id }, { page: true });
    const dir = path.join(hub.stateDir, 'projects', 'shop');
    const planNow = () => JSON.parse(fs.readFileSync(path.join(dir, 'plan.json'), 'utf8'));
    await clockPast(planNow().rulings.at(-1).at);
    await start(hub);
    assert.equal((await hub.post(`${API}/rename`, { id: 's1', title: 'New words' })).status, 200);
    assert.deepEqual((await collect(hub, 'hello')).heard, [], 'its own rename is not told back');
    // a question it waits on, ruled after the undo: wait printing that ruling must not move heard past the undo
    const later = ask(hub, [{ op: 'add', kind: 'goal', id: 'g2', value: { title: 'Second' } }], 'Add a second goal?');
    await clockPast(planNow().steps.find((x) => x.id === 's1').renamed.at);
    assert.equal((await hub.post(`${API}/rename-undo`, { id: 's1' }, { page: true })).status, 200);
    await clockPast(JSON.parse(fs.readFileSync(path.join(dir, '.renames-undone.json'), 'utf8'))[0].at);
    await hub.post(`${API}/approve`, { id: later.id }, { page: true });
    assert.equal((await hub.post(`${API}/pair/waited`, { sessionId: 's-1', question: later.id })).status, 200);
    const told = await collect(hub, 'what now?');
    assert.deepEqual(told.heard, ['The owner undid the rename of s1: its title is "Old words" again (not "New words").'], told.heard.join('\n---\n'));
    assert.deepEqual((await collect(hub, 'and?')).heard, [], 'told once');
  }, { projects: projects() });
});

test('an undone rename is told in plain words, cut to a sane length, and the note says so', async () => {
  const { toldLines, toldNote } = await importFile(path.join(REPO, 'hub', 'lib', 'client.mjs'));
  const undone = [{ at: '2026-12-07T11:00:00.000Z', id: 's1', from: 'A'.repeat(200), to: 'B'.repeat(200) }];
  const t = toldLines([], [], '2026-12-07T00:00:00.000Z', 3000, undone);
  assert.equal(t.lines.length, 1);
  assert.match(t.lines[0], /^The owner undid the rename of s1: its title is "A+…" again \(not "B+…"\)\.$/);
  assert.ok(t.lines[0].length <= 300, `${t.lines[0].length} characters`);
  assert.equal(t.upTo, '2026-12-07T11:00:00.000Z');
  assert.deepEqual(toldLines([], [], '2026-12-07T11:00:00.000Z', 3000, undone).lines, [], 'only after since');
  assert.equal(toldNote([t.lines[0]]), 'The planner told this session: the owner undid a rename.');
});

test('a briefing cut at its full length still leaves the rulings room inside the hook\'s 10,000 characters', async () => {
  await withHub(async (hub) => {
    await start(hub);
    const steps = Array.from({ length: 150 }, (_, i) => ({ op: 'add', kind: 'step', id: `s${i + 1}`, value: { goal: 'g1', title: `Step ${i + 1}: a piece of the work, said in a sentence of ordinary length`, touches: ['shop-api/server.js'] } }));
    const a = ask(hub, [...GOAL, ...steps], `A long plan? ${'Words of the question. '.repeat(80)}`);
    await hub.post(`${API}/approve`, { id: a.id }, { page: true });
    const r = await (await hub.post(`${API}/pair/start`, { sessionId: 's-1', source: 'compact', pid: process.pid })).json();
    const { MAX_BRIEFING } = await importFile(path.join(REPO, 'hub', 'lib', 'briefing.mjs'));
    const cut = r.briefing.indexOf('\n\nSince the planner last told this session, the owner ruled:\n');
    assert.ok(cut > MAX_BRIEFING - 200, `the briefing is cut near its full length (${cut})`);
    assert.match(r.briefing.slice(cut), new RegExp(`Approved ${a.id} at `), 'the ruling is told');
    assert.ok(r.briefing.length <= 10000, `${r.briefing.length} characters in all`);
  }, { projects: projects() });
});
