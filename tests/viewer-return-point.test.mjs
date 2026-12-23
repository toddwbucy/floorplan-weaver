// t63: Back to where you were. A board (Show on map in Health, a task in Recent work, a screen in Screens) remembers
// one place, the place you were: the map level, the selection, the pan and zoom and the scroll of Details. The board's
// button, the Up arrow, Backspace and the browser's own Back put it back. The viewer's functions run in a small
// context with stand-ins for the drawing, as in hub-map-follows.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { REPO } from './helpers.mjs';

const VIEWER = fs.readFileSync(path.join(REPO, 'skills', 'floorplan', 'assets', 'viewer.html'), 'utf8');

/** One top-level function of the viewer, from its first line to the closing brace at the start of a line. */
function piece(from) {
  const a = VIEWER.indexOf(from);
  assert.ok(a > 0, `the viewer has: ${from}`);
  const b = VIEWER.indexOf('\n}\n', a);
  return VIEWER.slice(a, b + 2);
}
// objects made in the viewer's context have its prototypes: compared by value
const plain = (x) => JSON.parse(JSON.stringify(x));
const PARENTS = { 'n:a': 'root', 'n:a1': 'n:a', 'f:x': 'n:a1', 'f:y': 'n:a1' };

function viewer({ container = 'n:a1', selected = 'f:x', pushThrows = false } = {}) {
  const ctx = {
    parentOf: new Map(Object.entries(PARENTS)),
    state: { container, selected, t: { x: 40, y: 50, k: 0.7 }, layout: {}, layoutOf: container, answer: null, back: null, flow: null },
    Q: { exists: () => true },
    toasts: [],
    toast(msg) { ctx.toasts.push(msg); },
    panel: { scrollTop: 640 },
    hashes: [],
    setHash(c, s) { ctx.hashes.push([c, s]); },
    timers: [],
    delays: [],
    setTimeout(f, ms) { ctx.timers.push(f); ctx.delays.push(ms); return ctx.timers.length; },
    /** Runs the timers set for this many milliseconds, and only those. */
    runTimers(ms) { for (let i = 0; i < ctx.timers.length; i++) if (ctx.delays[i] === ms && ctx.timers[i]) { const f = ctx.timers[i]; ctx.timers[i] = null; f(); } },
    requestAnimationFrame: (f) => f(),
    vp: { classList: { add() {}, remove() {} }, style: {} },
    custom: {},
    hideTip() {}, closeSheet() {}, applySelection() {},
    // the real renderPanel draws Details from the top
    renderPanel() { ctx.panel.scrollTop = 0; },
    stageRect: () => ({ width: 1000, height: 500 }),
    setT(t) { ctx.state.t = t; },
    // the real render lays out the board, fits it, then runs after
    // the real render lays out the board, fits it, then runs after; with slow set, it waits for finish()
    slow: false,
    pending: [],
    async render(opts = {}) {
      const done = () => { ctx.state.layoutOf = ctx.state.container; ctx.state.t = { x: 0, y: 0, k: 1 }; if (opts.after) opts.after(); };
      if (ctx.slow) ctx.pending.push(done); else done();
    },
    finish() { for (const f of ctx.pending.splice(0)) f(); },
    history: {
      state: null, entries: 0, backs: 0,
      pushState(s) { if (pushThrows) throw new Error('sandboxed'); ctx.history.entries++; ctx.history.state = s; },
      back() { ctx.history.backs++; },
    },
    location: { href: 'http://127.0.0.1/map#v=n%3Aa1&s=f%3Ax', hash: '#v=n%3Aa1&s=f%3Ax', pathname: '/map', search: '' },
  };
  vm.createContext(ctx);
  for (const f of ['async function go(', 'function up(', 'function showBoard(', 'function backLabel(', 'function goBack(', 'function restoreBack(', 'function onPopState(']) vm.runInContext(piece(f), ctx);
  // readHash: the address is the place before the board, as the browser keeps it
  ctx.readHash = () => ({ v: container, s: selected });
  return ctx;
}
const settle = () => new Promise((r) => setImmediate(r));
const BOARD = { title: '2 files are very large', items: ['f:x', 'f:y'], kind: 'Health' };

test('a board remembers the level, the selection, the pan and zoom and the Details scroll; Back puts each one back', async () => {
  const v = viewer();
  v.showBoard(BOARD);
  await settle();
  assert.equal(v.state.container, 'q:answer');
  assert.deepEqual(plain(v.state.back && { container: v.state.back.container, selected: v.state.back.selected, t: v.state.back.t, scroll: v.state.back.scroll }),
    { container: 'n:a1', selected: 'f:x', t: { x: 40, y: 50, k: 0.7 }, scroll: 640 });
  assert.equal(v.backLabel(), 'Back to where you were');
  v.restoreBack();
  await settle();
  assert.equal(v.state.container, 'n:a1');
  assert.equal(v.state.selected, 'f:x');
  assert.deepEqual(plain(v.state.t), { x: 40, y: 50, k: 0.7 });
  assert.equal(v.panel.scrollTop, 640, 'Details is scrolled back to where it was');
  assert.equal(v.state.back, null, 'the return point is used once');
  assert.equal(v.backLabel(), 'Back to map');
});

test('a board opened from a board keeps the place before the first board, and adds no second history step', async () => {
  const v = viewer();
  v.showBoard(BOARD);
  await settle();
  v.state.t = { x: 1, y: 2, k: 3 }; v.panel.scrollTop = 5;
  v.showBoard({ title: 'Screens', items: ['f:y'] });
  await settle();
  assert.equal(v.state.answer.title, 'Screens');
  assert.equal(v.state.back.container, 'n:a1');
  assert.deepEqual(plain(v.state.back.t), { x: 40, y: 50, k: 0.7 });
  assert.equal(v.history.entries, 1, 'one step in the browser\'s history for the boards');
  v.restoreBack();
  await settle();
  assert.equal(v.state.container, 'n:a1');
  assert.equal(v.panel.scrollTop, 640);
});

test('leaving the board another way forgets the return point', async () => {
  for (const leave of [(v) => v.go('n:a'), (v) => v.go('root'), (v) => v.go('n:a1', { select: 'f:y' })]) {
    const v = viewer();
    v.showBoard(BOARD);
    await settle();
    leave(v);
    await settle();
    assert.equal(v.state.back, null);
    assert.equal(v.backLabel(), 'Back to map');
  }
  // a board redrawn in place (the hub putting it back) keeps it
  const w = viewer();
  w.showBoard(BOARD);
  await settle();
  w.go('q:answer', { push: false, force: true });
  await settle();
  assert.ok(w.state.back, 'still on the board, the place is kept');
});

test('a place that is gone goes to the top of the map, with a note', async () => {
  const v = viewer();
  v.showBoard(BOARD);
  await settle();
  // the map was rebuilt without that level
  v.parentOf.delete('n:a1');
  v.restoreBack();
  await settle();
  assert.equal(v.state.container, 'root');
  assert.equal(v.state.back, null);
  assert.match(v.toasts.at(-1), /no longer on the map/);
  // a selection that is gone is dropped, the level kept
  const w = viewer();
  w.showBoard(BOARD);
  await settle();
  w.parentOf.delete('f:x');
  w.restoreBack();
  await settle();
  assert.equal(w.state.container, 'n:a1');
  assert.equal(w.state.selected, null);
});

test('the Up arrow and Backspace on a board do as the button does; with nothing remembered they go to the top', async () => {
  const v = viewer();
  v.showBoard(BOARD);
  await settle();
  v.up();
  await settle();
  // the board's own step in history is taken back, and the browser's popstate puts the place back
  assert.equal(v.history.backs, 1);
  v.onPopState();
  await settle();
  assert.equal(v.state.container, 'n:a1');
  assert.deepEqual(plain(v.state.t), { x: 40, y: 50, k: 0.7 });
  assert.equal(v.panel.scrollTop, 640);
  // a board with no return point (the hub drew it back after it was used): the top, as before
  const w = viewer();
  w.state.answer = { title: 'Board', items: [] };
  w.go('q:answer', { force: true });
  await settle();
  w.up();
  await settle();
  assert.equal(w.state.container, 'root');
  assert.equal(w.history.backs, 0);
  assert.match(VIEWER, /else if \(ev\.key === 'Backspace'\) \{ ev\.preventDefault\(\); up\(\); \}/, 'Backspace still goes through up');
});

test('the browser\'s Back from a board returns to the place; elsewhere it reads the address as before', async () => {
  const v = viewer();
  v.showBoard(BOARD);
  await settle();
  assert.equal(v.history.entries, 1, 'opening a board adds one step to the browser\'s history');
  assert.equal(v.history.state && v.history.state.board, true);
  v.onPopState();
  await settle();
  assert.equal(v.state.container, 'n:a1');
  assert.equal(v.panel.scrollTop, 640);
  // not on a board: the address decides, as before
  v.readHash = () => ({ v: 'n:a', s: null });
  v.onPopState();
  await settle();
  assert.equal(v.state.container, 'n:a');
  assert.match(VIEWER, /window\.addEventListener\('popstate', onPopState\);/);
});

test('the board\'s button: Back to where you were takes back its history step, and goes back itself if no popstate comes', async () => {
  const v = viewer();
  v.showBoard(BOARD);
  await settle();
  v.goBack();
  assert.equal(v.history.backs, 1);
  assert.equal(v.state.container, 'q:answer', 'the browser\'s popstate is to put the place back');
  // no popstate came (the browser kept the step): the button goes back by itself
  for (const f of v.timers.splice(0)) if (f) f();
  await settle();
  assert.equal(v.state.container, 'n:a1');
  assert.equal(v.panel.scrollTop, 640);
  // where the browser refuses a history step (a sandboxed page), the button goes back at once
  const w = viewer({ pushThrows: true });
  w.showBoard(BOARD);
  await settle();
  w.goBack();
  await settle();
  assert.equal(w.history.backs, 0);
  assert.equal(w.state.container, 'n:a1');
  assert.match(VIEWER, /\[data-goroot\]'\)\?\.addEventListener\('click', \(\) => \(state\.returning \? null : state\.back \? goBack\(\) : go\('root'\)\)\)/);
  assert.match(VIEWER, /data-goroot>\$\{backLabel\(\)\}<\/button>/);
});

test('reloading a board shows the place: the board\'s history step has the place\'s own address', async () => {
  const v = viewer();
  /** @type {unknown[]} */
  const urls = [];
  v.history.pushState = (s, _t, u) => { v.history.entries++; v.history.state = s; urls.push(u); };
  v.showBoard(BOARD);
  await settle();
  assert.deepEqual(urls, [v.location.href]);
});

test('a board opened from a list in Details (Health) reopens that list, scrolled to where it was', async () => {
  const v = viewer();
  // Health's list is open in Details, scrolled down to the issue
  v.panel.scrollTop = 900;
  let reopened = 0;
  v.showBoard({ ...BOARD, reopen: () => { reopened++; v.panel.scrollTop = 0; } });
  await settle();
  assert.equal(v.state.back.scroll, 900);
  v.restoreBack();
  await settle();
  assert.equal(reopened, 1, 'the list is opened again');
  assert.equal(v.panel.scrollTop, 900, 'and scrolled to where it was, after it is drawn');
  // a board from the overview (Recent work, Screens) has no list to reopen
  const w = viewer();
  w.showBoard(BOARD);
  await settle();
  assert.equal(w.state.back.reopen, null);
});

test('Health hands its list to the board before closing it, so the list and its scroll are what is remembered', () => {
  const health = fs.readFileSync(path.join(REPO, 'skills', 'floorplan', 'assets', 'ui', '20-health.js'), 'utf8');
  const a = health.indexOf('function showOnMap(');
  const body = health.slice(a, health.indexOf('\n  }\n', a));
  assert.match(body, /SC\.showBoard\(\{ title: issue\.title, question: issue\.detail, items, reopen: wasOpen \? openList : null \}\);/);
  assert.ok(body.indexOf('SC.showBoard(') < body.indexOf('isOpen = false'), 'the board first, then the list is closed');
  assert.doesNotMatch(body, /if \(isOpen\) closeList\(\);\n\s*SC\.showBoard/, 'not closed before the board remembers it');
});

test('a hub pick made on a board sets the return point aside, and the hub putting the board back gives it back', async () => {
  const v = viewer();
  v.showBoard(BOARD);
  await settle();
  // the hub's showCards: a move of its own, with no history
  v.go('n:a', { push: false });
  await settle();
  assert.equal(v.state.back, null);
  // the hub's restoreView: the board again
  v.go('q:answer', { push: false, force: true });
  await settle();
  assert.equal(v.backLabel(), 'Back to where you were');
  assert.equal(v.state.back.container, 'n:a1');
  // a move of the owner's own in between forgets it
  const w = viewer();
  w.showBoard(BOARD);
  await settle();
  w.go('n:a', { push: false });
  await settle();
  w.go('root');
  await settle();
  w.go('q:answer', { push: false, force: true });
  await settle();
  assert.equal(w.state.back, null);
  // and so does the browser's Back
  const x = viewer();
  x.showBoard(BOARD);
  await settle();
  x.go('n:a', { push: false });
  await settle();
  x.onPopState();
  await settle();
  x.go('q:answer', { push: false, force: true });
  await settle();
  assert.equal(x.state.back, null);
});

test('a second press while going back does nothing: no second history step, no trip to the top', async () => {
  const v = viewer();
  v.showBoard(BOARD);
  await settle();
  v.slow = true;
  v.up();
  v.onPopState();
  assert.equal(v.state.back, null, 'on its way back');
  // the board's button and Backspace again, before the place is drawn
  v.up();
  v.goBack();
  await settle();
  assert.equal(v.history.backs, 1);
  assert.notEqual(v.state.container, 'root');
  v.finish();
  await settle();
  assert.equal(v.state.container, 'n:a1');
  assert.equal(v.panel.scrollTop, 640);
  assert.equal(v.state.returning, null, 'once there, the button works again');
});

test('Health\'s list is opened again before the pan and zoom are put back, so its opening fits nothing over them', async () => {
  const v = viewer();
  v.showBoard({ ...BOARD, reopen: () => { v.state.t = { x: 0, y: 0, k: 1 }; v.panel.scrollTop = 0; } });
  await settle();
  v.restoreBack();
  await settle();
  assert.deepEqual(plain(v.state.t), { x: 40, y: 50, k: 0.7 });
});

test('a board opened while a list shows in Details, with nothing to reopen it, keeps no scroll of that list', async () => {
  const v = viewer();
  v.custom.panel = { html: '<p>Health</p>' };
  v.panel.scrollTop = 500;
  v.showBoard(BOARD);
  await settle();
  assert.equal(v.state.back.scroll, 0);
});

test('a move away while the browser is still taking the step back cancels the return, and the next board\'s Back works (CodeRabbit, PR 45)', async () => {
  const v = viewer();
  v.showBoard(BOARD);
  await settle();
  v.goBack();
  // a breadcrumb before the browser's popstate comes in
  v.go('n:a');
  await settle();
  assert.equal(v.state.returning, null, 'the return is cancelled');
  // the popstate, late: the address is the place's own (the step before the board), and the move made since wins
  v.onPopState();
  await settle();
  assert.equal(v.state.container, 'n:a', 'the breadcrumb is not undone by the cancelled return\'s step back');
  // the cancelled return's fallback does nothing
  v.runTimers(400);
  await settle();
  assert.equal(v.state.container, 'n:a');
  // a new board: its Back works
  v.showBoard(BOARD);
  await settle();
  v.goBack();
  assert.equal(v.history.backs, 2, 'the second board takes back its own history step');
  v.onPopState();
  await settle();
  assert.equal(v.state.container, 'n:a');
  // a move of the hub's own (no history) cancels it too, and the board put back keeps its place for a new press
  const w = viewer();
  w.showBoard(BOARD);
  await settle();
  w.goBack();
  w.go('n:a', { push: false });
  await settle();
  w.go('q:answer', { push: false, force: true });
  await settle();
  w.onPopState();
  w.runTimers(400);
  await settle();
  assert.equal(w.state.container, 'q:answer', 'no return without a press');
  assert.equal(w.backLabel(), 'Back to where you were');
  w.goBack();
  assert.equal(w.history.backs, 2);
  // a second board opened while the return is on its way stays, its step back dropped
  const x = viewer();
  x.showBoard(BOARD);
  await settle();
  x.goBack();
  x.showBoard({ title: 'Screens', items: ['f:y'] });
  await settle();
  x.onPopState();
  x.runTimers(400);
  await settle();
  assert.equal(x.state.container, 'q:answer');
  assert.equal(x.state.answer.title, 'Screens', 'the board just opened stays');
  assert.equal(x.backLabel(), 'Back to where you were', 'and keeps the place to go back to');
});

test('the step back arriving after the button already put the place back changes nothing (CodeRabbit, PR 45)', async () => {
  const v = viewer();
  let reopened = 0;
  v.showBoard({ ...BOARD, reopen: () => { reopened++; v.custom.panel = { html: '<p>Health</p>' }; v.panel.scrollTop = 0; } });
  await settle();
  v.panel.scrollTop = 0;
  v.goBack();
  // no popstate within 400 ms: the button puts the place back itself
  v.runTimers(400);
  await settle();
  assert.equal(v.state.container, 'n:a1');
  assert.equal(reopened, 1);
  assert.equal(v.panel.scrollTop, 640);
  // then the browser's popstate for that step comes in
  v.onPopState();
  await settle();
  assert.equal(v.state.container, 'n:a1');
  assert.ok(v.custom.panel, 'Health\'s list is still open');
  assert.equal(v.panel.scrollTop, 640, 'and still scrolled to where it was');
  // a Back of the owner's own after it goes by the address, as before
  v.readHash = () => ({ v: 'n:a', s: null });
  v.onPopState();
  await settle();
  assert.equal(v.state.container, 'n:a');
});

test('a step back that never comes is forgotten after a while, so a later Back of the owner\'s own still goes by the address', async () => {
  const v = viewer();
  v.showBoard(BOARD);
  await settle();
  v.goBack();
  v.runTimers(400);
  await settle();
  assert.equal(v.state.container, 'n:a1');
  // no popstate ever came; the wait for it ends
  for (const ms of new Set(v.delays)) if (ms !== 400) v.runTimers(ms);
  assert.ok(v.delays.some((ms) => ms > 400), 'the wait for the step back has its own, longer end');
  v.readHash = () => ({ v: 'n:a', s: null });
  v.onPopState();
  await settle();
  assert.equal(v.state.container, 'n:a');
});
