// Card references, conflicts between a draft and the ratified plan, and blockers (hub/lib/maplookup.mjs,
// conflicts.mjs and blockers.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeProject, shopApp, scanAndBuild, cleanup, importFile, mapPath } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const hubLib = (f) => importFile(path.join(here, '..', 'hub', 'lib', f));
const { loadMap } = await hubLib('maplookup.mjs');
const { findConflicts } = await hubLib('conflicts.mjs');
const { findBlockers } = await hubLib('blockers.mjs');

const TODAY = '2026-12-04';
const plan = (steps, goals = [{ id: 'g1', title: 'Goal one' }]) => ({ goals, steps, rulings: [] });
const step = (id, fields = {}) => ({ id, goal: 'g1', title: `Step ${id}`, waitsOn: [], touches: [], history: {}, ...fields });
const inWork = { '2026-12-03': 'in work' };
const kinds = (args) => findConflicts({ map: null, prs: {}, today: TODAY, otherQuestions: [], ...args }).map((c) => c.kind);
const blockKinds = (args) => findBlockers({ prs: {}, openQuestions: [], today: TODAY, stuckDays: 3, ...args }).map((b) => b.kind);

function shop() {
  const root = shopApp();
  scanAndBuild(root);
  return root;
}

test('a removed step that another waits on is a broken wait', () => {
  const ratified = plan([step('a'), step('b', { waitsOn: ['a'] })]);
  const draft = plan([step('b', { waitsOn: ['a'] })]);
  assert.deepEqual(kinds({ ratified, draft }), ['broken-wait']);
  // look-alike: the step is removed and nothing waits on it
  assert.deepEqual(kinds({ ratified: plan([step('a'), step('b')]), draft: plan([step('b')]) }), []);
});

test('changing or removing a step that has started is a conflict; a not-started step or a new one is not', () => {
  const ratified = plan([step('a', { history: inWork }), step('b'), step('c', { history: { '2026-12-01': 'done' } })]);
  const draft = plan([step('a', { history: inWork, title: 'New title' }), step('b', { title: 'New title' }), step('d')]);
  const found = findConflicts({ ratified, draft, map: null, prs: {}, today: TODAY, otherQuestions: [] }).filter((c) => c.kind === 'started');
  assert.deepEqual(found.map((c) => c.ids), [['a'], ['c']]);
  assert.match(found[0].message, /Step a/);
  // an open pull request counts as started
  const r2 = plan([step('b')]);
  const d2 = plan([step('b', { title: 'New' })]);
  assert.deepEqual(kinds({ ratified: r2, draft: d2, prs: { b: [{ open: true, checks: 'none' }] } }), ['started']);
  assert.deepEqual(kinds({ ratified: r2, draft: d2, prs: { b: [{ open: false, checks: 'passing' }] } }), []);
});

test('steps that wait on each other in a circle are a cycle', () => {
  const ratified = plan([step('a'), step('b'), step('c')]);
  const cyc = plan([step('a', { waitsOn: ['c'] }), step('b', { waitsOn: ['a'] }), step('c', { waitsOn: ['b'] })]);
  const found = findConflicts({ ratified, draft: cyc, map: null, prs: {}, today: TODAY, otherQuestions: [] }).filter((c) => c.kind === 'cycle');
  assert.equal(found.length, 1);
  assert.deepEqual([...found[0].ids].sort(), ['a', 'b', 'c']);
  // look-alike: a diamond has two paths but no circle
  const diamond = plan([step('a'), step('b', { waitsOn: ['a'] }), step('c', { waitsOn: ['a'] }), step('d', { waitsOn: ['b', 'c'] })]);
  assert.deepEqual(kinds({ ratified, draft: diamond }), []);
});

test('two steps in progress that touch the same module collide, only when they share one', () => {
  const root = shop();
  try {
    const map = loadMap(root);
    const one = 'shop-api/routes/orders.js', other = 'shop-api/routes/admin.js', far = 'shop-api/config.js';
    assert.ok(map.resolve(one) && map.resolve(other));
    const owner = (p) => map.ownerChain(map.resolve(p)).at(-1);
    const sibling = [one, other, far].find((p) => p !== one && owner(p) === owner(one));
    const stranger = [other, far, 'shop-web'].find((p) => map.resolve(p) && owner(p) !== owner(one));
    assert.ok(sibling, 'sample has two files in one module');
    assert.ok(stranger, 'sample has a file in another module');
    const mk = (b) => plan([step('a', { history: inWork, touches: [one] }), step('b', { history: b.history || inWork, touches: [b.touch] })]);
    const ratified = plan([]);
    const run = (p) => findConflicts({ ratified, draft: p, map, prs: {}, today: TODAY, otherQuestions: [] }).filter((c) => c.kind === 'collision');
    const hit = run(mk({ touch: sibling }));
    assert.equal(hit.length, 1);
    assert.deepEqual([...hit[0].ids].sort(), ['a', 'b']);
    // look-alikes: a different module, or the second step not started
    assert.deepEqual(run(mk({ touch: stranger })), []);
    assert.deepEqual(run(mk({ touch: sibling, history: {} })), []);
  } finally { cleanup(root); }
});

test('an endpoint written as METHOD /path still resolves after the map is rebuilt', () => {
  const root = shopApp();
  try {
    scanAndBuild(root);
    assert.equal(typeof loadMap(root).resolve('GET /api/orders'), 'string');
    const f = path.join(root, 'shop-api', 'routes', 'orders.js');
    const src = fs.readFileSync(f, 'utf8');
    fs.writeFileSync(f, src.replace("const router = Router();", "const router = Router();\nrouter.get('/earlier', (req, res) => res.json([]));"));
    scanAndBuild(root);
    const map = loadMap(root);
    assert.equal(typeof map.resolve('GET /api/orders'), 'string');
    assert.equal(map.resolve('GET /api/gone'), null);
    assert.equal(map.resolve('nothing/here.js'), null);
    assert.equal(typeof map.resolve('shop-api/auth.js'), 'string');
    assert.equal(typeof map.name(map.resolve('shop-api/auth.js')), 'string');
  } finally { cleanup(root); }
});

test('loadMap is null with no map, or a map that cannot be read', () => {
  const root = makeProject({ 'a.txt': 'x' });
  try {
    assert.equal(loadMap(root), null);
    fs.mkdirSync(mapPath(root));
    fs.writeFileSync(mapPath(root, 'graph.json'), '{ half');
    assert.equal(loadMap(root), null);
  } finally { cleanup(root); }
});

test('loadMap reads .floorplan_weaver/graph.json, never an old floorplan/ one', () => {
  const root = makeProject({ 'a.txt': 'x' });
  try {
    const graph = JSON.stringify({ nodes: [{ id: 'm' }], files: [{ p: 'a.txt', n: 'm' }], routes: [] });
    fs.mkdirSync(path.join(root, 'floorplan'));
    fs.writeFileSync(path.join(root, 'floorplan', 'graph.json'), graph);
    assert.equal(loadMap(root), null, 'an old floorplan/ map is not read');
    fs.mkdirSync(mapPath(root));
    fs.writeFileSync(mapPath(root, 'graph.json'), graph);
    assert.notEqual(loadMap(root), null);
  } finally { cleanup(root); }
});

test('loadMap is null for a map whose modules are their own parents, so a lookup cannot loop', () => {
  const root = makeProject({ 'a.txt': 'x' });
  try {
    fs.mkdirSync(mapPath(root));
    const graph = { nodes: [{ id: 'a', parent: 'b' }, { id: 'b', parent: 'a' }, { id: 'c' }], files: [{ p: 'x.js', n: 'a' }], routes: [] };
    fs.writeFileSync(mapPath(root, 'graph.json'), JSON.stringify(graph));
    assert.equal(loadMap(root), null);
    // look-alike: a chain that ends is a map
    graph.nodes = [{ id: 'a', parent: 'b' }, { id: 'b' }, { id: 'c', parent: 'c2' }];
    fs.writeFileSync(mapPath(root, 'graph.json'), JSON.stringify(graph));
    assert.notEqual(loadMap(root), null);
  } finally { cleanup(root); }
});

test('an unresolvable touch is off-map only when a map exists', () => {
  const root = shopApp();
  try {
    scanAndBuild(root);
    const draft = plan([step('a', { touches: ['GET /api/gone', 'GET /api/orders'] })]);
    const args = { ratified: plan([]), draft, prs: {}, today: TODAY, otherQuestions: [] };
    assert.deepEqual(findConflicts({ ...args, map: null }), []);
    const found = findConflicts({ ...args, map: loadMap(root) });
    assert.deepEqual(found.map((c) => c.kind), ['off-map']);
    assert.match(found[0].message, /GET \/api\/gone/);
    assert.doesNotMatch(found[0].message, /GET \/api\/orders/);
  } finally { cleanup(root); }
});

test('a goal\'s touch that names nothing on the map is off-map too', () => {
  const root = shopApp();
  try {
    scanAndBuild(root);
    const draft = plan([], [{ id: 'g1', title: 'Goal one', touches: ['GET /api/gone', 'GET /api/orders'] }]);
    const found = findConflicts({ ratified: plan([]), draft, map: loadMap(root), prs: {}, today: TODAY, otherQuestions: [] });
    assert.deepEqual(found.map((c) => c.kind), ['off-map']);
    assert.deepEqual(found[0].ids, ['g1']);
    assert.match(found[0].message, /Goal g1 points at "GET \/api\/gone"/);
  } finally { cleanup(root); }
});

test('loadMap of a graph.json with odd entries never throws', () => {
  const root = makeProject({ 'a.txt': 'x' });
  try {
    fs.mkdirSync(mapPath(root));
    fs.writeFileSync(mapPath(root, 'graph.json'), JSON.stringify({ nodes: [null, 7, { id: 'm' }], files: [null, { p: 3 }, { p: 'a.txt', n: 'm' }] }));
    const map = loadMap(root);
    assert.doesNotThrow(() => map && map.resolve('a.txt'));
    assert.doesNotThrow(() => map && map.ownerChain('f:a.txt'));
  } finally { cleanup(root); }
});

test('a goal whose steps are all dropped is a goal-left; a goal that keeps one is not', () => {
  const goals = [{ id: 'g1', title: 'Goal one' }, { id: 'g2', title: 'Goal two' }];
  const ratified = plan([step('a'), step('b', { goal: 'g2' })], goals);
  const found = findConflicts({ ratified, draft: plan([step('b', { goal: 'g2' })], goals), map: null, prs: {}, today: TODAY, otherQuestions: [] });
  assert.deepEqual(found.map((c) => [c.kind, c.ids]), [['goal-left', ['g1']]]);
  assert.match(found[0].message, /Goal one/);
  assert.deepEqual(kinds({ ratified, draft: ratified }), []);
});

test('another open question touching the same step or goal overlaps', () => {
  const ratified = plan([step('a'), step('b')]);
  const draft = plan([step('a', { title: 'New' }), step('b')]);
  const found = findConflicts({ ratified, draft, map: null, prs: {}, today: TODAY, otherQuestions: [{ id: 'q7', touchedIds: ['a', 'zzz'] }] });
  assert.deepEqual(found.map((c) => [c.kind, c.ids]), [['overlap', ['a']]]);
  assert.match(found[0].message, /q7/);
  assert.deepEqual(kinds({ ratified, draft, otherQuestions: [{ id: 'q8', touchedIds: ['b'] }] }), []);
});

test('a plan with no problems has no conflicts', () => {
  const p = plan([step('a'), step('b', { waitsOn: ['a'] })]);
  assert.deepEqual(kinds({ ratified: p, draft: p }), []);
});

test('a step waiting on you is not blocked: it waits on the owner, nothing holds it up', () => {
  const p = plan([step('a', { history: { '2026-12-02': 'waiting on you (PR 9 ready to merge)' } }), step('b', { history: inWork })]);
  assert.deepEqual(findBlockers({ plan: p, prs: {}, openQuestions: [], today: TODAY, stuckDays: 3 }), []);
  // a block set by hand still blocks it
  const held = plan([step('a', { history: { '2026-12-02': 'waiting on you (PR 9)' }, block: { reason: 'held', by: 'Todd', at: '2026-12-02T12:00:00.000Z' } })]);
  assert.deepEqual(findBlockers({ plan: held, prs: {}, openQuestions: [], today: TODAY, stuckDays: 3 }).map((b) => b.kind), ['hand']);
});

test('blocker: an open question names the step', () => {
  const p = plan([step('a'), step('b')]);
  const q = [{ id: 'q1', asked: '2026-12-03T10:00:00Z', changes: [{ op: 'update', kind: 'step', id: 'a', value: {} }, { op: 'update', kind: 'goal', id: 'b', value: {} }] }];
  assert.deepEqual(findBlockers({ plan: p, prs: {}, openQuestions: q, today: TODAY, stuckDays: 3 }).map((b) => [b.step, b.kind, b.since]), [['a', 'question', '2026-12-03']]);
});

test('blocker: a hand-marked block whose at is not words is undated, never an error', () => {
  const p = plan([step('a', { block: { reason: 'Key', by: 'Todd', at: { toString: 1 } } })]);
  const found = findBlockers({ plan: p, prs: {}, openQuestions: [], today: TODAY, stuckDays: 3 });
  assert.deepEqual(found.map((b) => [b.step, b.kind, b.since]), [['a', 'hand', null]]);
});

test('blocker: failing checks on a linked pull request', () => {
  const p = plan([step('a'), step('b')]);
  const prs = { a: [{ open: true, checks: 'failing' }], b: [{ open: true, checks: 'passing' }] };
  assert.deepEqual(findBlockers({ plan: p, prs, openQuestions: [], today: TODAY, stuckDays: 3 }).map((b) => [b.step, b.kind]), [['a', 'checks']]);
  // a merged or closed pull request's failing checks hold nothing up
  assert.deepEqual(findBlockers({ plan: p, prs: { a: [{ open: false, checks: 'failing' }] }, openQuestions: [], today: TODAY, stuckDays: 3 }), []);
});

test('blocker: in progress while a step it waits on is not done', () => {
  const p = plan([step('a', { history: { '2026-12-03': 'in review' } }), step('b', { waitsOn: ['a'], history: { '2026-12-04': 'in work' } }), step('c', { waitsOn: ['a'] })]);
  assert.deepEqual(blockKinds({ plan: p }), ['waits-on']);
  const done = plan([step('a', { history: { '2026-12-01': 'done' } }), step('b', { waitsOn: ['a'], history: { '2026-12-04': 'in work' } })]);
  assert.deepEqual(blockKinds({ plan: done }), []);
});

test('stuck counts days in the project time zone', () => {
  const p = plan([step('a', { history: { '2026-12-01': 'in work' } })]);
  assert.deepEqual(findBlockers({ plan: p, prs: {}, openQuestions: [], today: '2026-12-04', stuckDays: 3 }).map((b) => b.kind), ['stuck']);
  assert.deepEqual(findBlockers({ plan: p, prs: {}, openQuestions: [], today: '2026-12-03', stuckDays: 3 }), []);
  // look-alike: not started and done steps are never stuck
  const q = plan([step('a', { history: { '2026-11-01': 'done' } }), step('b')]);
  assert.deepEqual(blockKinds({ plan: q }), []);
});

test('blocker: a hand-marked block gives its reason and date', () => {
  const p = plan([step('a', { block: { reason: 'Waiting on the vendor', by: 'Todd', at: '2026-12-02T15:00:00Z' } }), step('b')]);
  const found = findBlockers({ plan: p, prs: {}, openQuestions: [], today: TODAY, stuckDays: 3 });
  assert.deepEqual(found.map((b) => [b.step, b.kind, b.reason, b.since]), [['a', 'hand', 'Waiting on the vendor', '2026-12-02']]);
});

test('a hand-marked block is dated in the project time zone, not UTC', () => {
  const p = plan([step('a', { block: { reason: 'Late', by: 'Todd', at: '2026-12-02T03:00:00Z' } })]);
  const since = (timeZone) => findBlockers({ plan: p, prs: {}, openQuestions: [], today: TODAY, stuckDays: 3, ...(timeZone ? { timeZone } : {}) })[0].since;
  assert.equal(since('America/Chicago'), '2026-12-01');
  assert.equal(since(), '2026-12-01');
  assert.equal(since('UTC'), '2026-12-02');
});

// ---------- step t67: a question's warnings are only about what it adds or changes ----------
test('off-map warnings name only what the question adds or changes', () => {
  const root = shopApp();
  try {
    scanAndBuild(root);
    const map = loadMap(root);
    const ratified = plan([step('a', { touches: ['GET /api/gone'] })], [{ id: 'g1', title: 'Goal one', touches: ['nothing/here.js'] }]);
    const run = (draft) => findConflicts({ ratified, draft, map, prs: {}, today: TODAY, otherQuestions: [] }).filter((c) => c.kind === 'off-map').map((c) => c.ids[0]);
    // a new step pointing off the map is said; the step and goal already in the plan are not
    assert.deepEqual(run(plan([...ratified.steps, step('b', { touches: ['also/gone.js'] })], ratified.goals)), ['b']);
    // a question with no plan changes has none
    assert.deepEqual(run(ratified), []);
    // a step it changes is said, even for a change that is not its touches
    assert.deepEqual(run(plan([step('a', { touches: ['GET /api/gone'], title: 'Renamed' })], ratified.goals)), ['a']);
    // and a goal it changes
    assert.deepEqual(run(plan(ratified.steps, [{ id: 'g1', title: 'Goal one, renamed', touches: ['nothing/here.js'] }])), ['g1']);
  } finally { cleanup(root); }
});

test('a collision is said only when the question adds or changes one of the two steps', () => {
  const root = shop();
  try {
    const map = loadMap(root);
    const owner = (p) => map.ownerChain(map.resolve(p)).at(-1);
    const one = 'shop-api/routes/orders.js';
    const sibling = ['shop-api/routes/admin.js', 'shop-api/config.js'].find((p) => map.resolve(p) && owner(p) === owner(one));
    assert.ok(sibling);
    const ratified = plan([step('a', { history: inWork, touches: [one] }), step('b', { history: inWork, touches: [sibling] })]);
    const run = (draft) => findConflicts({ ratified, draft, map, prs: {}, today: TODAY, otherQuestions: [] }).filter((c) => c.kind === 'collision');
    // two steps already under way together, and a question about something else: quiet
    assert.deepEqual(run(plan([...ratified.steps, step('c')])), []);
    assert.deepEqual(run(ratified), []);
    // the question changes one of them: said
    const hit = run(plan([{ ...ratified.steps[0], title: 'Renamed' }, ratified.steps[1]]));
    assert.equal(hit.length, 1);
    assert.deepEqual([...hit[0].ids].sort(), ['a', 'b']);
  } finally { cleanup(root); }
});

test('a circle is said only when the question adds or changes a step in it', () => {
  const ratified = plan([step('a', { waitsOn: ['b'] }), step('b', { waitsOn: ['a'] }), step('c')]);
  const cycleIds = (draft) => findConflicts({ ratified, draft, map: null, prs: {}, today: TODAY, otherQuestions: [] }).filter((c) => c.kind === 'cycle').map((c) => [...c.ids].sort());
  // a circle already in the plan, and a question about another step: quiet
  assert.deepEqual(cycleIds(plan([...ratified.steps.slice(0, 2), step('c', { title: 'Renamed' })])), []);
  assert.deepEqual(cycleIds(ratified), []);
  // the question changes a step in it: said
  assert.deepEqual(cycleIds(plan([step('a', { waitsOn: ['b'], title: 'Renamed' }), ...ratified.steps.slice(1)])), [['a', 'b']]);
  // a circle the question makes is said, as before
  const fresh = plan([step('a'), step('b'), step('c')]);
  assert.equal(findConflicts({ ratified: fresh, draft: plan([step('a', { waitsOn: ['b'] }), step('b', { waitsOn: ['a'] }), step('c')]), map: null, prs: {}, today: TODAY, otherQuestions: [] }).filter((c) => c.kind === 'cycle').length, 1);
});

test('offMapItems lists every step and goal that names something not on the map, with those names, not-done steps first (t67)', async () => {
  const { offMapItems } = await hubLib('conflicts.mjs');
  const root = shopApp();
  try {
    scanAndBuild(root);
    const map = loadMap(root);
    const p = plan([
      step('a', { touches: ['GET /api/gone', 'GET /api/orders'], history: { '2026-12-01': 'done' } }),
      step('b', { touches: ['GET /api/orders'] }),
      step('c', { touches: ['also/gone.js', 'still/gone.js'] }),
    ], [{ id: 'g1', title: 'Goal one', touches: ['nothing/here.js'] }]);
    assert.deepEqual(JSON.parse(JSON.stringify(offMapItems(p, map))), [
      { kind: 'step', id: 'c', title: 'Step c', names: ['also/gone.js', 'still/gone.js'] },
      { kind: 'step', id: 'a', title: 'Step a', names: ['GET /api/gone'] },
      { kind: 'goal', id: 'g1', title: 'Goal one', names: ['nothing/here.js'] },
    ]);
    // with no map nothing can be off it
    assert.deepEqual(offMapItems(p, null), []);
  } finally { cleanup(root); }
});

test('a new step that waits on a step in a circle is told of the circle, since it can never start (t67 review)', () => {
  const ratified = plan([step('a', { waitsOn: ['b'] }), step('b', { waitsOn: ['a'] })]);
  const draft = plan([...ratified.steps, step('c', { waitsOn: ['a'] })]);
  const cyc = findConflicts({ ratified, draft, map: null, prs: {}, today: TODAY, otherQuestions: [] }).filter((c) => c.kind === 'cycle');
  assert.equal(cyc.length, 1);
  assert.deepEqual([...cyc[0].ids].sort(), ['a', 'b']);
  // one that waits on nothing in it is not
  const other = plan([...ratified.steps, step('d')]);
  assert.equal(findConflicts({ ratified, draft: other, map: null, prs: {}, today: TODAY, otherQuestions: [] }).filter((c) => c.kind === 'cycle').length, 0);
});
