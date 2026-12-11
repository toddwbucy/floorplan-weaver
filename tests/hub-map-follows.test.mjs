// A selection takes the map to its work (t47): the viewer's showCards opens the deepest board holding every card and
// fits them; the hub moves the map on a selection, puts it back when the selection clears (unless you moved it), and
// after a pan Review on map / Show on map reads "Back to the work" and moves the map again instead of clearing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { shopApp, cleanup, REPO, importFile } from './helpers.mjs';
import { loadUi } from './hub-helpers.mjs';

const VIEWER = fs.readFileSync(path.join(REPO, 'skills', 'floorplan', 'assets', 'viewer.html'), 'utf8');
/** One top-level function of the viewer, from its first line to the closing brace at the start of a line. */
function piece(from) {
  const a = VIEWER.indexOf(from);
  assert.ok(a > 0, `the viewer has: ${from}`);
  const b = VIEWER.indexOf('\n}\n', a);
  return VIEWER.slice(a, b + 2);
}

// the tree: root > n:a > n:a1 > f:x, f:y; n:a > n:a2 > f:z; root > n:b > f:w
const PARENTS = { 'n:a': 'root', 'n:b': 'root', 'n:a1': 'n:a', 'n:a2': 'n:a', 'f:x': 'n:a1', 'f:y': 'n:a1', 'f:z': 'n:a2', 'f:w': 'n:b' };
const KIDS = {};
for (const [k, p] of Object.entries(PARENTS)) (KIDS[p] ||= []).push(k);
// each board lays its cards out in a row, 200 wide and 100 high, 300 apart
const layoutOf = (board) => ({ children: (KIDS[board] || []).map((id, i) => ({ id, x: i * 300, y: 0, width: 200, height: 100 })) });
const AREA = { x: 0, y: 0, w: 1000, h: 500 };
// objects made in the viewer's context have its prototypes: compared by value
const plain = (x) => JSON.parse(JSON.stringify(x));

function viewer(container = 'root') {
  const ctx = {
    parentOf: new Map(Object.entries(PARENTS)),
    state: { container, selected: null, t: { x: 5, y: 6, k: 0.5 }, layout: layoutOf(container) },
    gone: [],
    pushed: [],
    freeArea: () => AREA,
    setT(t) { ctx.state.t = t; },
    go(board, { select = null, after, push = true } = {}) { ctx.gone.push(board); ctx.pushed.push(push); ctx.state.container = board; ctx.state.selected = select; ctx.state.layout = layoutOf(board); if (after) after(); },
  };
  vm.createContext(ctx);
  for (const f of ['function boardFor(', 'function cardsHere(', 'function fitCards(', 'function showCards(', 'function mapView(', 'function restoreView(']) vm.runInContext(piece(f), ctx);
  return ctx;
}
const inView = (ctx, ids) => {
  const { k, x, y } = ctx.state.t;
  for (const c of ctx.state.layout.children.filter((c) => ids.includes(c.id))) {
    assert.ok(c.x * k + x >= AREA.x - 0.01 && (c.x + c.width) * k + x <= AREA.x + AREA.w + 0.01, `${c.id} fits across`);
    assert.ok(c.y * k + y >= AREA.y - 0.01 && (c.y + c.height) * k + y <= AREA.y + AREA.h + 0.01, `${c.id} fits down`);
  }
};

test('showCards opens the deepest board holding every card, and fits them', () => {
  const v = viewer();
  assert.equal(v.showCards(['f:x', 'f:y']), true);
  assert.deepEqual(plain(v.gone), ['n:a1']);
  inView(v, ['f:x', 'f:y']);
  assert.ok(v.state.t.k <= 1.1, 'no closer than a whole-board fit');
  // cards under different parents: the board where their paths meet, fitting the cards that hold them
  const w = viewer();
  w.showCards(['f:x', 'f:z']);
  assert.deepEqual(plain(w.gone), ['n:a']);
  inView(w, ['n:a1', 'n:a2']);
  const r = viewer('n:a1');
  r.showCards(['f:x', 'f:w']);
  assert.deepEqual(plain(r.gone), ['root']);
  // a card and one inside it: the card itself must show, so its parent's board
  const c = viewer();
  c.showCards(['n:a1', 'f:x']);
  assert.deepEqual(plain(c.gone), ['n:a']);
});

test('showCards leaves the map alone when no card is on it', () => {
  const v = viewer();
  assert.equal(v.showCards(['f:nope', 7, null]), false);
  assert.equal(v.showCards([]), false);
  assert.equal(v.showCards('f:x'), false);
  assert.deepEqual(plain(v.gone), []);
  assert.deepEqual(plain(v.state.t), { x: 5, y: 6, k: 0.5 });
});

test('mapView and restoreView put the map back where it was', () => {
  const v = viewer('n:b');
  const was = v.mapView();
  assert.deepEqual(plain(was), { container: 'n:b', t: { x: 5, y: 6, k: 0.5 } });
  was.t.k = 9; // a copy, not the viewer's own
  assert.equal(v.state.t.k, 0.5);
  v.showCards(['f:x']);
  v.restoreView({ container: 'n:b', t: { x: 5, y: 6, k: 0.5 } });
  assert.equal(v.state.container, 'n:b');
  assert.deepEqual(plain(v.state.t), { x: 5, y: 6, k: 0.5 });
  // a board that is gone falls back to the top
  v.restoreView({ container: 'n:gone', t: { x: 1, y: 2, k: 1 } });
  assert.equal(v.state.container, 'root');
  v.restoreView(null);
  assert.equal(v.state.container, 'root');
});

test('the viewer offers showCards, mapView and restoreView on window.Floorplan', () => {
  const api = /window\.Floorplan = Object\.freeze\(\{[\s\S]*?\n\}\);/.exec(VIEWER)[0];
  for (const name of ['showCards', 'mapView', 'restoreView']) assert.match(api, new RegExp(`\\b${name}\\b`));
});

// ---- the hub's page ----
const hubLib = (name) => importFile(path.join(REPO, 'hub', 'lib', name));
const rec = await hubLib('record.mjs');
const { defaultSettings, writeJsonAtomic, projectDir } = await hubLib('state.mjs');
const { computeProject } = await hubLib('computed.mjs');
const PLAN = {
  goals: [{ id: 'g1', title: 'G' }],
  steps: [
    { id: 's1', goal: 'g1', title: 'Deep', touches: ['src/x.mjs', 'src/y.mjs'], history: {} },
    { id: 's2', goal: 'g1', title: 'Nowhere', history: {} },
    { id: 's3', goal: 'g1', title: 'Off the map', touches: ['src/gone.mjs'], history: {} },
  ],
  rulings: [],
};
const MAP_IDS = { 'src/x.mjs': 'f:x', 'src/y.mjs': 'f:y', 'src/z.mjs': 'f:z', 'src/w.mjs': 'f:w' };
let root;
before(() => { root = shopApp(); });
after(() => { cleanup(root); });

async function page({ questions = [], late = null } = {}) {
  const env = { FLOORPLAN_HUB_STATE: fs.mkdtempSync(path.join(os.tmpdir(), 'hub-follows-')) };
  const dir = projectDir('shop', env);
  writeJsonAtomic(path.join(dir, 'hub.json'), defaultSettings('shop', root));
  writeJsonAtomic(path.join(dir, 'plan.json'), PLAN);
  for (const q of questions) assert.equal((await rec.askQuestion('shop', q, env)).ok, true);
  const payload = await computeProject('shop', {}, env);
  payload.mapIds = MAP_IDS;
  const map = { view: { container: 'root', t: { x: 0, y: 0, k: 1 } }, shown: [], restored: [] };
  const win = loadUi(['70-hub.js', '71-hub-layout.js', '72-hub-goalrow.js', '73-hub-approvals.js', '74-hub-goals.js'], {
    hub: { base: '/hub/', token: 'tok', project: 'shop', pageKey: 'pk', mapBase: '/p/shop/' },
    floorplan: {
      addPanelSection: () => {}, markCards: () => {},
      parentOf: (id) => PARENTS[id],
      // the fake map moves at once: the board the cards share and a zoom of 2
      showCards(ids, { after: done } = {}) {
        const known = ids.filter((id) => PARENTS[id]);
        if (!known.length) return false;
        map.shown.push(ids);
        const land = () => { map.view = { container: PARENTS[known[0]], t: { x: 10 + map.shown.length, y: 20, k: 2 } }; if (done) done(); };
        // late 'soon': the move lands a moment later, as a board change renders; 'never': it is overtaken
        if (late === 'soon') setTimeout(land, 10);
        else if (late !== 'never') land();
        return true;
      },
      mapView: () => structuredClone(map.view),
      restoreView(v, { after: done } = {}) { map.restored.push(v); map.view = structuredClone(v); if (done) done(); },
    },
    fetch: () => ({ ok: true, status: 200, json: async () => payload }),
  });
  await tick();
  // you pan: the view changes and the map says so
  const pan = () => { map.view = { ...map.view, t: { ...map.view.t, x: map.view.t.x + 300 } }; win.Floorplan.emit('transform', map.view.t); };
  return { win, H: win.FloorplanHub, map, pan, payload };
}
const tick = () => new Promise((r) => setTimeout(r, 30));
const all = (el) => [el, ...(el.children || []).flatMap(all)];

test('selecting a step takes the map to its cards; clearing puts it back', async () => {
  const { H, map } = await page();
  H.select({ kind: 'step', id: 's1', label: 'Deep' });
  assert.deepEqual(plain(map.shown), [['f:x', 'f:y']]);
  assert.equal(map.view.container, 'n:a1');
  H.select(null);
  assert.deepEqual(plain(map.restored), [{ container: 'root', t: { x: 0, y: 0, k: 1 } }]);
  assert.deepEqual(plain(map.view), { container: 'root', t: { x: 0, y: 0, k: 1 } });
});

test('a goal takes the map to its steps\' cards', async () => {
  const { H, map } = await page();
  H.select({ kind: 'goal', id: 'g1', label: 'G' });
  assert.deepEqual(plain(map.shown), [['f:x', 'f:y']]);
});

test('a step with no touches, or touches with no card, leaves the map where it is', async () => {
  const { H, map } = await page();
  H.select({ kind: 'step', id: 's2', label: 'Nowhere' });
  H.select({ kind: 'step', id: 's3', label: 'Off the map' });
  assert.deepEqual(plain(map.shown), []);
  H.select(null);
  assert.deepEqual(plain(map.restored), [], 'nothing to put back');
});

test('after a pan, clearing leaves the map where you put it', async () => {
  const { H, map, pan } = await page();
  H.select({ kind: 'step', id: 's1', label: 'Deep' });
  pan();
  const there = structuredClone(map.view);
  H.select(null);
  assert.deepEqual(plain(map.restored), []);
  assert.deepEqual(plain(map.view), there);
});

test('a second pick moves the map again, and clearing goes back to before the first', async () => {
  const { H, map } = await page({ questions: [{ question: 'Add z?', recommendation: 'R', changes: [{ op: 'add', kind: 'step', id: 's9', value: { goal: 'g1', title: 'Z', touches: ['src/z.mjs'] } }] }] });
  H.select({ kind: 'step', id: 's1', label: 'Deep' });
  const id = H.payload.approvals.find((a) => a.kind === 'decision').id;
  H.select({ kind: 'approval', id, label: 'Add z?' });
  assert.deepEqual(plain(map.shown), [['f:x', 'f:y'], ['f:z']], 'an approval goes to the cards it adds');
  H.select(null);
  assert.deepEqual(plain(map.restored), [{ container: 'root', t: { x: 0, y: 0, k: 1 } }]);
});

test('after a pan, Review on map reads "Back to the work" and moves the map; without one it clears', async () => {
  const { H, map, pan } = await page({ questions: [{ question: 'Add z?', recommendation: 'R', changes: [{ op: 'add', kind: 'step', id: 's9', value: { goal: 'g1', title: 'Z', touches: ['src/z.mjs'] } }] }] });
  const review = () => all(H.lib.body('approvals') || H.slots.approvals).find((e) => e.tagName === 'BUTTON' && /^(Review on map|Back to the work)$/.test(e.textContent || ''));
  review().dispatch('click');
  await tick();
  assert.equal(map.shown.length, 1);
  assert.equal(review().textContent, 'Review on map');
  pan();
  await tick();
  assert.equal(review().textContent, 'Back to the work');
  review().dispatch('click');
  await tick();
  assert.equal(map.shown.length, 2, 'moved back to the work');
  assert.ok(H.selection, 'still selected');
  assert.equal(review().textContent, 'Review on map');
  review().dispatch('click');
  await tick();
  assert.equal(H.selection, null, 'cleared');
  assert.equal(map.restored.length, 1);
});

test('with follow off, a selection does not move the map, and Review on map still does', async () => {
  const { H, map } = await page({ questions: [{ question: 'Add z?', recommendation: 'R', changes: [{ op: 'add', kind: 'step', id: 's9', value: { goal: 'g1', title: 'Z', touches: ['src/z.mjs'] } }] }] });
  H.lib.follow = false;
  H.select({ kind: 'step', id: 's1', label: 'Deep' });
  assert.deepEqual(plain(map.shown), []);
  H.select(null);
  const review = all(H.lib.body('approvals') || H.slots.approvals).find((e) => e.tagName === 'BUTTON' && e.textContent === 'Review on map');
  review.dispatch('click');
  await tick();
  assert.deepEqual(plain(map.shown), [['f:z']]);
});

test('a map page without showCards (an older viewer) keeps selections working', async () => {
  const env = { FLOORPLAN_HUB_STATE: fs.mkdtempSync(path.join(os.tmpdir(), 'hub-follows-')) };
  const dir = projectDir('shop', env);
  writeJsonAtomic(path.join(dir, 'hub.json'), defaultSettings('shop', root));
  writeJsonAtomic(path.join(dir, 'plan.json'), PLAN);
  const payload = await computeProject('shop', {}, env);
  payload.mapIds = MAP_IDS;
  const win = loadUi(['70-hub.js', '71-hub-layout.js', '72-hub-goalrow.js', '73-hub-approvals.js', '74-hub-goals.js'], {
    hub: { base: '/hub/', token: 'tok', project: 'shop', pageKey: 'pk', mapBase: '/p/shop/' },
    floorplan: { addPanelSection: () => {}, markCards: () => {}, parentOf: (id) => PARENTS[id] },
    fetch: () => ({ ok: true, status: 200, json: async () => payload }),
  });
  await tick();
  win.FloorplanHub.select({ kind: 'step', id: 's1', label: 'Deep' });
  win.FloorplanHub.select(null);
  assert.equal(win.FloorplanHub.selection, null);
});

test('the viewer\'s own moves for the hub add no browser history', () => {
  const v = viewer();
  v.showCards(['f:x']);
  v.restoreView({ container: 'root', t: { x: 0, y: 0, k: 1 } });
  assert.deepEqual(plain(v.pushed), [false, false]);
});

test('clearing puts back an answer board (Health, Recent, Screens)', () => {
  const v = viewer();
  v.state.answer = { title: 'Screens', items: [] };
  v.restoreView({ container: 'q:answer', t: { x: 1, y: 2, k: 1 } });
  assert.equal(v.state.container, 'q:answer');
  // with no answer kept, the top
  const w = viewer();
  w.restoreView({ container: 'q:answer', t: { x: 1, y: 2, k: 1 } });
  assert.equal(w.state.container, 'root');
});

test('a lone card is fitted no closer than its own size', () => {
  const v = viewer();
  v.showCards(['f:w']);
  assert.ok(v.state.t.k <= 1, String(v.state.t.k));
});

test('after a pick with no cards on the map, its button does not claim "Back to the work"', async () => {
  const { H, map, pan } = await page({ questions: [{ question: 'Add new?', recommendation: 'R', changes: [{ op: 'add', kind: 'step', id: 's9', value: { goal: 'g1', title: 'New', touches: ['src/new.mjs'] } }] }] });
  H.select({ kind: 'step', id: 's1', label: 'Deep' });
  const review = () => all(H.lib.body('approvals') || H.slots.approvals).find((e) => e.tagName === 'BUTTON' && /^(Review on map|Back to the work)$/.test(e.textContent || ''));
  review().dispatch('click');
  await tick();
  assert.equal(map.shown.length, 1, 'its cards are not on the map: nothing moved');
  pan();
  await tick();
  assert.equal(review().textContent, 'Review on map');
  review().dispatch('click');
  await tick();
  assert.equal(H.selection, null, 'the press clears');
});

test('a pick cleared before its move lands puts the map back', async () => {
  const { H, map } = await page({ late: 'soon' });
  H.select({ kind: 'step', id: 's1', label: 'Deep' });
  H.select(null);
  await tick();
  assert.deepEqual(plain(map.view), { container: 'root', t: { x: 0, y: 0, k: 1 } });
  assert.equal(H.lib.awayFromWork(), false);
});

test('a move the viewer never finishes does not jam the labels', async () => {
  const { H, pan } = await page({ late: 'never' });
  H.select({ kind: 'step', id: 's1', label: 'Deep' });
  await new Promise((r) => setTimeout(r, 1100));
  pan();
  assert.equal(H.lib.awayFromWork(), true, 'after the wait, a pan counts as moving the map');
});

test('clicking a goal while one of its steps is picked clears, as before', async () => {
  const { H, win } = await page();
  H.select({ kind: 'step', id: 's1', label: 'Deep' });
  const goal = all(H.slots.goalRow || win.document.body).find((e) => e.dataset && e.dataset.goal === 'g1') || all(win.document.body).find((e) => /\bhub-goal\b/.test(e.className || ''));
  assert.ok(goal, 'the goal card');
  goal.dispatch('click');
  assert.equal(H.selection, null);
});
