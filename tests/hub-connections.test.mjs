// A hub page's live connections (step t65): a browser opens at most 6 at a time to one address, so each hub page
// holds one stream, not two, and a tab that is hidden lets go of it. Inside the hub the map page opens no live
// reload of its own (viewer.html's liveReload): the hub's stream (ui/70-hub.js) sends `map` when the map is rebuilt,
// and the page reloads as liveReload does. A tab hidden for HIDDEN_CLOSE_MS closes its stream; shown again, it opens
// it at once and asks for the plan once, as on its first load. The server half (the `map` event) is in
// hub-server.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { REPO } from './helpers.mjs';
import { loadUi } from './hub-helpers.mjs';

const VIEWER = fs.readFileSync(path.join(REPO, 'skills', 'floorplan', 'assets', 'viewer.html'), 'utf8');
const HUB_JS = fs.readFileSync(path.join(REPO, 'skills', 'floorplan', 'assets', 'ui', '70-hub.js'), 'utf8');
const HUB = { base: '/hub/', token: 'tok', project: 'shop', pageKey: 'pk', mapBase: '/p/shop/' };
const PAYLOAD = { project: { name: 'shop' }, map: true, mapStamp: 'built-1', plan: { goals: [], steps: [] }, approvals: [], problems: [] };
const tick = () => new Promise((r) => setTimeout(r, 20));
const HIDDEN_CLOSE_MS = Number(/const HIDDEN_CLOSE_MS = (\d[\d_]*);/.exec(HUB_JS)?.[1].replace(/_/g, ''));

// ---------- viewer.html: liveReload and mapUpdated ----------

/** The viewer's mapUpdated and liveReload, run on their own with a stub window. */
function liveReload(win) {
  const a = VIEWER.indexOf('function mapUpdated(');
  assert.ok(a > 0, 'the viewer has mapUpdated');
  const b = VIEWER.indexOf('\n})();\n', VIEWER.indexOf('(function liveReload()', a));
  assert.ok(b > a, 'the viewer has liveReload after it');
  const streams = [], toasts = [], timers = [];
  let reloads = 0;
  class EventSource {
    constructor(url) { this.url = url; this.listeners = {}; streams.push(this); }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  }
  EventSource.CLOSED = 2;
  const ctx = {
    window: win, API: win.FLOORPLAN_HUB ? win.FLOORPLAN_HUB.mapBase : '/', EventSource,
    toast: (t) => toasts.push(t), setTimeout: (fn, ms) => { timers.push({ fn, ms }); },
    location: { reload: () => { reloads++; } }, fetch: async () => ({ ok: true }), Date,
  };
  vm.runInNewContext(VIEWER.slice(a, b + 6) + '\nthis.mapUpdated = mapUpdated;', ctx);
  return { ctx, streams, toasts, timers, reloads: () => reloads };
}

test('inside the hub, the map page opens no live reload of its own', () => {
  const page = liveReload({ FLOORPLAN_SERVER: { token: 'map-token' }, FLOORPLAN_HUB: HUB });
  assert.equal(page.streams.length, 0, 'the hub\'s stream says when the map is rebuilt');
});

test('a map opened on its own keeps its live reload', () => {
  const page = liveReload({ FLOORPLAN_SERVER: { token: 'map-token' } });
  assert.equal(page.streams.length, 1);
  assert.equal(page.streams[0].url, '/api/events?token=map-token');
  // its reload event says so and reloads, as before
  for (const fn of page.streams[0].listeners.reload) fn({});
  assert.deepEqual(page.toasts, ['Map updated']);
  assert.equal(page.timers.length, 1);
  assert.equal(page.timers[0].ms, 500);
  page.timers[0].fn();
  assert.equal(page.reloads(), 1);
  // a map opened as a file has no server, and no stream
  assert.equal(liveReload({}).streams.length, 0);
});

test('mapUpdated is the one reload: it says the map was updated and reloads in place, and the page hands it on', () => {
  const page = liveReload({ FLOORPLAN_SERVER: { token: 't' }, FLOORPLAN_HUB: HUB });
  page.ctx.mapUpdated();
  assert.deepEqual(page.toasts, ['Map updated']);
  page.timers[0].fn();
  assert.equal(page.reloads(), 1);
  // window.Floorplan carries it, so the hub's part can call it
  const exposed = VIEWER.slice(VIEWER.indexOf('window.Floorplan = Object.freeze({'));
  assert.match(exposed.slice(0, exposed.indexOf('\n});')), /\bmapUpdated\b/);
});

// ---------- ui/70-hub.js: the map event ----------

/**
 * The hub's part alone, on a pretend clock, with mapUpdated counted. `hidden` opens the tab hidden, before any
 * script runs. calls.payload is what the project's address answers (change it to change the next answer).
 */
function hubPage({ hub = HUB, hidden = false, payload = PAYLOAD } = {}) {
  const calls = { mapUpdated: 0, payload };
  const win = loadUi(['70-hub.js'], {
    hub, clock: true, visibility: hidden ? 'hidden' : 'visible',
    floorplan: { mapUpdated: () => { calls.mapUpdated++; } },
    // a write is answered as the hub answers one it took; the project's address with its payload
    fetch: async (url) => {
      const body = url.endsWith('/approve') ? { ok: true } : calls.payload;
      return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
    },
  });
  return { win, calls };
}

test('the hub\'s map event reloads the map page through mapUpdated, once', async () => {
  const { win, calls } = hubPage();
  await tick();
  const left = [];
  win.FloorplanHub.on('leaving', () => left.push(true));
  win.__events[0].emit('map', { files: ['index.html'] });
  assert.equal(calls.mapUpdated, 1);
  assert.equal(left.length, 1, 'the parts keep what would be lost first');
  win.__events[0].emit('map', { files: ['graph.json'] });
  assert.equal(calls.mapUpdated, 1, 'a second event while it reloads changes nothing');
});

test('the map event reloads only when the page itself, index.html, was written', async () => {
  const { win, calls } = hubPage();
  await tick();
  // build.mjs writes graph.json first and the page last: graph.json alone is not the page yet
  win.__events[0].emit('map', { files: ['graph.json'] });
  assert.equal(calls.mapUpdated, 0, 'graph.json alone does not reload');
  win.__events[0].emit('map', { files: ['graph.json', 'index.html'] });
  assert.equal(calls.mapUpdated, 1, 'index.html does');
  // a map event that names nothing it knows changes nothing either
  const other = hubPage();
  await tick();
  other.win.__events[0].emit('map', {});
  other.win.__events[0].emit('map', { files: 'index.html' });
  assert.equal(other.calls.mapUpdated, 0);
});

test('a map rebuilt while the tab was hidden reloads the page when it is shown, from the plan\'s map stamp', async () => {
  const { win, calls } = hubPage();
  await tick();
  win.__show(false);
  win.__clock.advance(HIDDEN_CLOSE_MS);
  assert.equal(win.__events[0].closed, true);
  // rebuilt meanwhile: no stream heard it, but the plan on return carries the new stamp
  calls.payload = { ...PAYLOAD, mapStamp: 'built-2' };
  win.__show(true);
  await tick();
  assert.equal(calls.mapUpdated, 1, 'the plan asked for on return says the map changed');
  win.__events[1].emit('plan', { ...PAYLOAD, mapStamp: 'built-2' });
  assert.equal(calls.mapUpdated, 1, 'once');
  // and from the stream, when its plan comes first
  const b = hubPage();
  await tick();
  b.win.__show(false);
  b.win.__clock.advance(HIDDEN_CLOSE_MS);
  b.win.__show(true);
  b.win.__events[1].emit('plan', { ...PAYLOAD, mapStamp: 'built-2' });
  assert.equal(b.calls.mapUpdated, 1);
});

test('a plan with the same map stamp, or none, does not reload', async () => {
  const { win, calls } = hubPage();
  await tick();
  win.__events[0].emit('plan', { ...PAYLOAD });
  win.__events[0].emit('plan', { ...PAYLOAD, approvals: [{ id: 'q1' }] });
  win.__events[0].emit('plan', { ...PAYLOAD, mapStamp: undefined });
  win.__events[0].emit('plan', { ...PAYLOAD, mapStamp: null });
  assert.equal(calls.mapUpdated, 0);
  // the first stamp is the one kept: a payload without one in between does not reset it
  win.__events[0].emit('plan', { ...PAYLOAD, mapStamp: 'built-1' });
  assert.equal(calls.mapUpdated, 0);
});

test('a page with no map yet waits for the plan that says the map is there, not the map event', async () => {
  const { win, calls } = hubPage({ hub: { ...HUB, empty: true }, payload: { ...PAYLOAD, map: false, mapStamp: null } });
  await tick();
  win.__events[0].emit('map', { files: ['graph.json'] });
  assert.equal(calls.mapUpdated, 0);
  assert.equal(win.__reloads, 0);
  win.__events[0].emit('plan', { ...PAYLOAD, map: false, mapStamp: null });
  win.__events[0].emit('plan', { ...PAYLOAD, map: false, mapStamp: 'half' });
  assert.equal(calls.mapUpdated, 0, 'its stamp is not the map page\'s');
  assert.equal(win.__reloads, 0);
  win.__events[0].emit('plan', { ...PAYLOAD, map: true });
  assert.equal(win.__reloads, 1);
  assert.equal(calls.mapUpdated, 0);
});

// ---------- ui/70-hub.js: a hidden tab lets go ----------

test('the wait before a hidden tab lets go is 30 seconds, named once', () => {
  assert.equal(HIDDEN_CLOSE_MS, 30000);
});

test('a tab hidden for 30 seconds closes its stream', async () => {
  const { win } = hubPage();
  await tick();
  assert.equal(win.__events.length, 1);
  win.__show(false);
  win.__clock.advance(HIDDEN_CLOSE_MS - 1);
  assert.ok(!win.__events[0].closed, 'not before the 30 seconds are up');
  win.__clock.advance(1);
  assert.equal(win.__events[0].closed, true);
  assert.equal(win.__events.length, 1, 'and opens none while hidden');
  assert.equal(win.FloorplanHub.problem, null, 'letting go is not a problem to show');
});

test('a tab shown again opens its stream at once and asks for the plan once', async () => {
  const { win } = hubPage();
  await tick();
  const asked = () => win.__fetches.filter((f) => f.url === '/hub/api/projects/shop').length;
  assert.equal(asked(), 1, 'the first load asks once');
  win.__show(false);
  win.__clock.advance(HIDDEN_CLOSE_MS);
  win.__show(true);
  assert.equal(win.__events.length, 2, 'a fresh stream');
  assert.equal(win.__events[1].url, '/hub/api/projects/shop/events?token=tok');
  assert.ok(!win.__events[1].closed);
  await tick();
  assert.equal(asked(), 2, 'and the plan once');
  // what it hears is taken, as on the first stream
  const got = [];
  win.FloorplanHub.on('payload', (p) => got.push(p));
  win.__events[1].emit('plan', { ...PAYLOAD, approvals: [{ id: 'q1' }] });
  assert.equal(got.length, 1);
  assert.equal(win.FloorplanHub.payload.approvals[0].id, 'q1');
  // a fetch that answers after the stream spoke is not taken over it
  win.__show(false);
  win.__clock.advance(HIDDEN_CLOSE_MS);
  win.__show(true);
  win.__events[2].emit('plan', { ...PAYLOAD, approvals: [{ id: 'q2' }] });
  await tick();
  assert.equal(win.FloorplanHub.payload.approvals[0].id, 'q2', 'the stream\'s plan stands');
  // shown again while shown changes nothing
  win.__show(true);
  assert.equal(win.__events.length, 3);
});

test('a tab hidden and shown again within 30 seconds keeps its stream', async () => {
  const { win } = hubPage();
  await tick();
  win.__show(false);
  win.__clock.advance(HIDDEN_CLOSE_MS - 1000);
  win.__show(true);
  win.__clock.advance(HIDDEN_CLOSE_MS * 2);
  assert.equal(win.__events.length, 1, 'no new stream');
  assert.ok(!win.__events[0].closed, 'the stream stays open');
  assert.equal(win.__clock.pending(), 0, 'no timer left waiting');
  assert.equal(win.__fetches.filter((f) => f.url === '/hub/api/projects/shop').length, 1, 'and no extra ask for the plan');
  // hidden again: the 30 seconds start over, not from the first time it was hidden
  win.__show(false);
  win.__clock.advance(HIDDEN_CLOSE_MS - 1000);
  win.__show(true);
  win.__show(false);
  win.__clock.advance(2000);
  assert.ok(!win.__events[0].closed, 'the wait counts from the latest hiding');
  win.__clock.advance(HIDDEN_CLOSE_MS);
  assert.equal(win.__events[0].closed, true);
});

test('a tab that opens hidden lets go after 30 seconds too', async () => {
  const { win } = hubPage({ hidden: true });
  await tick();
  win.__clock.advance(HIDDEN_CLOSE_MS);
  assert.equal(win.__events[0].closed, true);
});

test('a hidden tab\'s buttons still work, and so do a shown one\'s', async () => {
  const { win } = hubPage();
  await tick();
  win.__show(false);
  win.__clock.advance(HIDDEN_CLOSE_MS);
  assert.equal(win.__events[0].closed, true);
  const answer = await win.FloorplanHub.approve('q1', 'fine');
  assert.equal(answer.ok, true);
  const sent = win.__fetches.filter((f) => f.url === '/hub/api/projects/shop/approve');
  assert.equal(sent.length, 1, 'an approve from a hidden tab is an ordinary request');
  assert.equal(sent[0].method, 'POST');
  assert.equal(sent[0].headers['x-hub-page'], 'pk');
  win.__show(true);
  await win.FloorplanHub.approve('q2');
  assert.equal(win.__fetches.filter((f) => f.url === '/hub/api/projects/shop/approve').length, 2);
});
