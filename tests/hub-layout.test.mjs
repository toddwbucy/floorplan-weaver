// The hub's cockpit layout (ui/70-hub.js, ui/71-hub-layout.js): six columns side by side on a wide screen, side
// columns that fold to rails and resize by dragging or with the keyboard, and the map and the session that never fold.
// Run in a stub page (tests/hub-helpers.mjs loadUi), not a real browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadUi } from './hub-helpers.mjs';

const FILES = ['70-hub.js', '71-hub-layout.js'];
const HUB = { base: '/hub/', token: 'tok', project: 'shop', pageKey: 'pk', mapBase: '/p/shop/' };
const PAYLOAD = {
  project: { name: 'shop' },
  plan: { goals: [{ id: 'G1', title: 'One' }, { id: 'G2', title: 'Two' }, { id: 'G3', title: 'Three' }], steps: [], rulings: [] },
  progress: { G1: { done: 2, total: 2 }, G2: { done: 0, total: 3 }, G3: { done: 0, total: 0 } },
  approvals: [{ kind: 'decision', id: 'q1' }, { kind: 'decision', id: 'q2' }],
  blockers: [], outside: [], prs: {}, documents: [], problems: [],
};

// objects made inside the stub page have that page's prototypes; compare their plain JSON instead
const plain = (x) => JSON.parse(JSON.stringify(x));
const tick = () => new Promise((r) => setTimeout(r, 20));
const all = (el) => [el, ...(el.children || []).flatMap(all)];
const textOf = (el) => all(el).map((x) => x.textContent || '').join(' ');

function page(opts = {}) {
  const calls = { stage: [], panel: [] };
  const win = loadUi(FILES, {
    hub: HUB, payload: PAYLOAD,
    floorplan: { setStageBox: (box) => calls.stage.push(box), movePanel: (into) => calls.panel.push(into) },
    ...opts,
  });
  return { win, calls, lib: win.FloorplanHub?.lib };
}
const lib = page().lib;
const s0 = { widths: {}, folded: {} };

test('at 5120 the columns match the design system', () => {
  const { mode, columns } = lib.layoutColumns(5120);
  assert.equal(mode, 'wide');
  assert.deepEqual(plain(columns.map((c) => [c.id, c.width])), [['goals', 660], ['approvals', 480], ['map', 1856], ['details', 360], ['session', 892], ['document', 760]]);
  assert.equal(columns[0].left, 16);
  for (let i = 1; i < columns.length; i++) assert.equal(columns[i].left, columns[i - 1].left + columns[i - 1].width + 16, `a 16px gap before ${columns[i].id}`);
  assert.equal(columns.at(-1).left + columns.at(-1).width + 16, 5120);
  assert.deepEqual(plain(lib.COLUMNS), [
    { id: 'goals', width: 660, floor: 360 }, { id: 'approvals', width: 480, floor: 360 }, { id: 'map', floor: 1200 },
    { id: 'details', width: 360, floor: 360 }, { id: 'session', width: 892, floor: 892, neverFolds: true }, { id: 'document', width: 760, floor: 360 },
  ]);
});

test('folding a column gives its width to the map', () => {
  const { columns } = lib.layoutColumns(5120, { widths: {}, folded: { goals: true } });
  const by = Object.fromEntries(columns.map((c) => [c.id, c]));
  assert.equal(by.goals.width, 44);
  assert.equal(by.goals.folded, true);
  assert.equal(by.map.width, 1856 + 660 - 44);
  assert.equal(columns.at(-1).left + columns.at(-1).width + 16, 5120);
  // the map and the session ignore a fold
  const never = lib.layoutColumns(5120, { widths: {}, folded: { map: true, session: true } }).columns;
  assert.equal(never.find((c) => c.id === 'map').folded, false);
  assert.equal(never.find((c) => c.id === 'session').width, 892);
});

test('resizing below the floor folds; the session and the map never fold', () => {
  assert.equal(lib.resizeColumn(s0, 'details', 300, 5120).folded.details, true);
  assert.equal(lib.resizeColumn(s0, 'session', 500, 5120).widths.session, 892);
  assert.notEqual(lib.resizeColumn(s0, 'session', 500, 5120).folded.session, true);
  assert.notEqual(lib.resizeColumn(s0, 'map', 100, 5120).folded.map, true);
  // widening the document by 1000 stops where the map would go under 1200
  const wide = lib.resizeColumn(s0, 'document', 760 + 1000, 5120);
  assert.equal(wide.widths.document, 760 + 1856 - 1200);
  assert.equal(lib.layoutColumns(5120, wide).columns.find((c) => c.id === 'map').width, 1200);
  // widening one column takes width from the map only
  const goals = lib.resizeColumn(s0, 'goals', 700, 5120);
  const cols = Object.fromEntries(lib.layoutColumns(5120, goals).columns.map((c) => [c.id, c.width]));
  assert.deepEqual(plain(cols), { goals: 700, approvals: 480, map: 1816, details: 360, session: 892, document: 760 });
  // the state given is not changed
  assert.deepEqual(plain(s0), { widths: {}, folded: {} });
});

test('the arrow keys move a gap 16px, and Home or a reset puts the column back to its default width', () => {
  // a left column's gap is on its right: ArrowRight widens it
  assert.equal(lib.nudgeColumn(s0, 'goals', 'ArrowRight', 5120).widths.goals, 676);
  assert.equal(lib.nudgeColumn(s0, 'goals', 'ArrowLeft', 5120).widths.goals, 644);
  // a right column's gap is on its left: ArrowLeft widens it
  assert.equal(lib.nudgeColumn(s0, 'details', 'ArrowLeft', 5120).widths.details, 376);
  assert.equal(lib.nudgeColumn(s0, 'details', 'ArrowRight', 5120).folded.details, true, 'details at its floor folds');
  // from a rail, the key that widens reopens the column at its floor
  const folded = { widths: {}, folded: { details: true } };
  const reopened = lib.nudgeColumn(folded, 'details', 'ArrowLeft', 5120);
  assert.equal(reopened.folded.details, false);
  assert.equal(reopened.widths.details, 360);
  // Home and resetColumn: the default width again
  const moved = lib.resizeColumn(s0, 'goals', 900, 5120);
  const home = lib.nudgeColumn(moved, 'goals', 'Home', 5120);
  assert.equal(lib.layoutColumns(5120, home).columns[0].width, 660);
  assert.equal(lib.layoutColumns(5120, lib.resetColumn(moved, 'goals')).columns[0].width, 660);
  // other keys change nothing
  assert.deepEqual(plain(lib.nudgeColumn(moved, 'goals', 'Enter', 5120)), plain(moved));
});

test('below the width where the map, the session and one side column fit, the page is in laptop mode', () => {
  // the map at 1200, the session at 892, one side column at its floor, the other three as rails, five gaps, two margins
  const WIDE = 16 + 1200 + 16 + 892 + 16 + 360 + 3 * (16 + 44) + 16;
  assert.equal(lib.WIDE, WIDE);
  const lay = lib.layoutColumns(1440);
  assert.equal(lay.mode, 'laptop');
  const by = Object.fromEntries(lay.columns.map((c) => [c.id, c]));
  assert.equal(by.session.width, Math.round(1440 * 0.4));
  assert.equal(by.map.left + by.map.width + 16, by.session.left);
  assert.equal(by.session.left + by.session.width + 16, 1440);
  assert.equal(lib.layoutColumns(WIDE - 1).mode, 'laptop');
  assert.equal(lib.layoutColumns(5120).mode, 'wide');
  // at the threshold one side column is open, at its floor, and the map has its 1200
  const at = lib.layoutColumns(WIDE);
  assert.equal(at.mode, 'wide');
  const open = at.columns.filter((c) => !['map', 'session'].includes(c.id) && !c.folded);
  assert.equal(open.length, 1);
  assert.equal(open[0].width, 360);
  assert.equal(at.columns.find((c) => c.id === 'map').width, 1200);
});

test('widening a column never narrows it, whatever the window width', () => {
  const shown = (w, st, id) => lib.layoutColumns(w, st).columns.find((c) => c.id === id);
  for (const w of [3440, 4000, 4400]) {
    for (const id of ['goals', 'approvals', 'details', 'document']) {
      const before = shown(w, s0, id);
      const map = shown(w, s0, 'map').width;
      const key = ['goals', 'approvals'].includes(id) ? 'ArrowRight' : 'ArrowLeft';
      const after = shown(w, lib.nudgeColumn(s0, id, key, w), id);
      assert.ok(!after.folded && after.width >= (before.folded ? 360 : before.width), `${w} ${id}: ${before.width} -> ${after.width}`);
      if (!before.folded && map - 1200 >= 16) assert.equal(after.width, before.width + 16, `${w} ${id}: the map had room for 16px`);
      const dragged = lib.resizeColumn(s0, id, (before.folded ? 360 : before.width) + 100, w);
      const d = shown(w, dragged, id);
      assert.ok(!d.folded && d.width >= (before.folded ? 360 : before.width), `${w} ${id}: drag ${before.width} -> ${d.width}`);
      for (const st of [lib.nudgeColumn(s0, id, key, w), dragged]) assert.ok(shown(w, st, 'map').width >= 1200, `${w} ${id}: the map keeps 1200`);
    }
  }
  // the measured cases: at 4000 dragging Goals to 760 gets Goals more room, not 360
  assert.ok(shown(4000, lib.resizeColumn(s0, 'goals', 760, 4000), 'goals').width > shown(4000, s0, 'goals').width);
});

test('a rail never ignores a click: the column opened gets its room, the others give way first', () => {
  const st = lib.openColumn(s0, 'goals');
  assert.deepEqual(plain(st.opened), ['goals']);
  const at2880 = Object.fromEntries(lib.layoutColumns(2880, st).columns.map((c) => [c.id, c]));
  assert.equal(at2880.goals.folded, false);
  assert.ok(at2880.map.width >= 1200);
  // at every wide width, opening any side column shows it
  for (let w = lib.WIDE; w <= 4480; w += 8) {
    for (const id of ['goals', 'approvals', 'details', 'document']) {
      const opened = lib.layoutColumns(w, lib.openColumn({ widths: {}, folded: { goals: true, approvals: true, details: true, document: true } }, id));
      const col = opened.columns.find((c) => c.id === id);
      assert.equal(col.folded, false, `${w}: ${id} opens`);
      assert.ok(opened.columns.find((c) => c.id === 'map').width >= 1200, `${w}: the map keeps 1200`);
    }
  }
  // the least recently opened folds first
  const both = lib.openColumn(lib.openColumn(s0, 'document'), 'goals');
  const lay = Object.fromEntries(lib.layoutColumns(2880, both).columns.map((c) => [c.id, c]));
  assert.equal(lay.goals.folded, false);
  assert.equal(lay.document.folded, true);
});

test('a session width saved on a wider window gives way first, and a wild one falls back', () => {
  const wideSession = lib.resizeColumn(s0, 'session', 1548, 5120);
  assert.equal(wideSession.widths.session, 1548);
  for (const w of [2560, 2696, 2800, 3200, 4400]) {
    const lay = lib.layoutColumns(w, wideSession);
    if (lay.mode !== 'wide') continue;
    const by = Object.fromEntries(lay.columns.map((c) => [c.id, c]));
    assert.ok(by.map.width >= 1200, `${w}: map ${by.map.width}`);
  }
  // the session goes back to 892 before any side column shrinks
  const at4400 = Object.fromEntries(lib.layoutColumns(4400, wideSession).columns.map((c) => [c.id, c.width]));
  assert.equal(at4400.session, 892);
  for (const w of [2800, 5120]) {
    const by = Object.fromEntries(lib.layoutColumns(w, { widths: { session: 9000 }, folded: {} }).columns.map((c) => [c.id, c.width]));
    assert.equal(by.session, 892, `${w}: session 9000 falls back`);
    assert.ok(by.map >= 1200);
  }
});

test('between the laptop width and 5120 the side columns give way so the map keeps 1200px', () => {
  for (const w of [lib.WIDE, 3000, 3840, 4400]) {
    const { columns } = lib.layoutColumns(w);
    const by = Object.fromEntries(columns.map((c) => [c.id, c]));
    assert.ok(by.map.width >= 1200, `${w}: map ${by.map.width}`);
    assert.equal(by.session.width, 892, `${w}: the session keeps its 80 characters`);
    for (const c of columns) assert.ok(c.folded ? c.width === 44 : c.width >= lib.COLUMNS.find((d) => d.id === c.id).floor, `${w}: ${c.id} ${c.width}`);
    assert.equal(columns.at(-1).left + columns.at(-1).width + 16, w);
  }
});

test('without FLOORPLAN_HUB the page is unchanged', () => {
  const calls = { stage: 0, panel: 0 };
  const win = loadUi(FILES, { hub: null, payload: PAYLOAD, floorplan: { setStageBox: () => calls.stage++, movePanel: () => calls.panel++ } });
  assert.equal(win.FloorplanHub, undefined);
  assert.equal(win.__fetches.length, 0);
  assert.equal(win.__events.length, 0);
  assert.equal(win.document.body.children.length, 0, 'no column elements');
  assert.equal(win.document.head.children.length, 0, 'no style added');
  assert.deepEqual(calls, { stage: 0, panel: 0 });
});

test('with the hub: the payload is fetched with the token, the events stream is opened, and rulings carry the page key', async () => {
  const { win } = page();
  await tick();
  assert.equal(win.__fetches[0].url, '/hub/api/projects/shop');
  assert.equal(win.__fetches[0].headers['x-hub-token'], 'tok');
  assert.equal(win.__events.length, 1);
  assert.equal(win.__events[0].url, '/hub/api/projects/shop/events?token=tok');
  assert.equal(win.FloorplanHub.payload.approvals.length, 2);
  // a fresh payload on the stream replaces the old one and is announced
  let seen = null;
  win.FloorplanHub.on('payload', (p) => { seen = p; });
  win.__events[0].emit('plan', { ...PAYLOAD, approvals: [] });
  assert.equal(seen.approvals.length, 0);
  assert.equal(win.FloorplanHub.payload.approvals.length, 0);
  // the selection is shared and announced
  let sel = null;
  win.FloorplanHub.on('select', (s) => { sel = s; });
  win.FloorplanHub.select({ kind: 'goal', id: 'G2', label: 'Two' });
  assert.equal(sel.id, 'G2');
  assert.equal(win.FloorplanHub.selection.kind, 'goal');
  await win.FloorplanHub.approve('q1', 'fine');
  const post = win.__fetches.at(-1);
  assert.equal(post.url, '/hub/api/projects/shop/approve');
  assert.equal(post.method, 'POST');
  assert.equal(post.headers['x-hub-page'], 'pk');
  assert.equal(post.headers['x-hub-token'], 'tok');
  assert.deepEqual(JSON.parse(post.body), { id: 'q1', note: 'fine' });
  await win.FloorplanHub.decline('q2');
  assert.deepEqual(JSON.parse(win.__fetches.at(-1).body), { id: 'q2' });
  await win.FloorplanHub.undo();
  assert.equal(win.__fetches.at(-1).url, '/hub/api/projects/shop/undo');
});

test('the page has one pane per column, the slots later parts fill, and the map placed in its column', async () => {
  const { win, calls } = page({ payload: { ...PAYLOAD, plan: { goals: [], steps: [], rulings: [] }, progress: {}, approvals: [] } });
  await tick();
  const slots = win.FloorplanHub.slots;
  assert.deepEqual(Object.keys(slots).sort(), ['approvals', 'details', 'document', 'goalRow', 'goals', 'session', 'strip']);
  const nodes = all(win.document.body);
  const panes = nodes.filter((n) => n.classList?.contains('hub-pane') || n.classList?.contains('hub-mapcol'));
  assert.deepEqual(plain(panes.map((n) => n.dataset.col)), ['goals', 'approvals', 'map', 'details', 'session', 'document']);
  // empty columns say what will appear there
  assert.match(textOf(slots.goals), /Goals will appear here when the plan has some\./);
  assert.match(textOf(slots.approvals), /Nothing waits for your approval\./);
  assert.match(textOf(slots.session), /The Claude Code session appears here when it is turned on for this project\./);
  assert.match(textOf(slots.document), /Open a report or document to read it here\./);
  // with goals and approvals in the plan, the line says how many until their column is drawn
  const full = page();
  await tick();
  assert.match(textOf(full.win.FloorplanHub.slots.goals), /The plan has 3 goals\./);
  assert.match(textOf(full.win.FloorplanHub.slots.approvals), /2 approvals wait for you\./);
  // the details column holds the viewer's own details panel
  assert.equal(calls.panel.at(-1), slots.details);
  // the map is placed in its column, between the goal row and the strip
  const box = calls.stage.at(-1);
  assert.equal(box.left, 16 + 660 + 16 + 480 + 16);
  assert.equal(box.width, 1856);
  assert.ok(box.top > 64 + 16 && box.height > 600 && box.top + box.height < 1440 - 16, JSON.stringify(box));
  // five gaps that resize, each a focusable separator named for its column
  const seps = nodes.filter((n) => n.getAttribute?.('role') === 'separator');
  assert.deepEqual(plain(seps.map((n) => n.getAttribute('aria-label'))), ['Resize Goals', 'Resize Approvals', 'Resize Details', 'Resize Claude Code', 'Resize Document']);
  for (const s of seps) assert.equal(s.getAttribute('tabindex'), '0');
  assert.ok(seps.every((s) => s.children.some((k) => k.textContent === s.getAttribute('aria-label'))), 'each gap carries its "Resize" mark');
});

test('a gap answers the keyboard and a double-click, and the layout is remembered per project', async () => {
  const { win, calls } = page();
  await tick();
  const sep = all(win.document.body).find((n) => n.getAttribute?.('aria-label') === 'Resize Details');
  const saved = () => JSON.parse(win.localStorage.getItem('floorplan-hub:layout:shop'));
  sep.dispatch('keydown', { key: 'ArrowLeft' });
  assert.equal(saved().widths.details, 376);
  assert.equal(calls.stage.at(-1).width, 1856 - 16, 'the map gave the 16px');
  sep.dispatch('keydown', { key: 'Home' });
  assert.equal(saved().widths.details, undefined);
  assert.equal(calls.stage.at(-1).width, 1856);
  sep.dispatch('keydown', { key: 'ArrowLeft' });
  sep.dispatch('dblclick');
  assert.equal(saved().widths.details, undefined);
  // at its floor, the key that narrows folds it
  sep.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(saved().folded.details, true);
});

test('a page opened again reads the saved layout, and ignores a saved layout it cannot read', async () => {
  const key = 'floorplan-hub:layout:shop';
  const again = page({ storage: { [key]: JSON.stringify({ widths: { goals: 800 }, folded: { approvals: true } }) } });
  await tick();
  assert.equal(again.calls.stage.at(-1).left, 16 + 800 + 16 + 44 + 16);
  for (const bad of ['{not json', '[1,2]', JSON.stringify({ widths: { goals: 'wide', nope: 5 }, folded: { goals: 'yes' } })]) {
    const p = page({ storage: { [key]: bad } });
    await tick();
    assert.equal(p.calls.stage.at(-1).width, 1856, bad);
  }
});

test('a folded column is a rail: "open", its count, its name; clicking it reopens the column', async () => {
  const { win, calls } = page();
  await tick();
  const nodes = () => all(win.document.body);
  const fold = nodes().find((n) => n.tagName === 'BUTTON' && n.textContent === 'Fold' && n.getAttribute('aria-label') === 'Fold Goals');
  assert.ok(fold, 'the goals header has a Fold button');
  fold.dispatch('click');
  const rail = nodes().find((n) => n.classList?.contains('hub-rail') && n.dataset.col === 'goals' && !n.hidden);
  assert.ok(rail, 'a rail for goals');
  const words = rail.children.map((k) => k.textContent);
  assert.equal(words[0], 'open');
  assert.equal(words[1], '2', 'two goals are not done');
  assert.equal(words[2], 'Goals');
  assert.equal(calls.stage.at(-1).left, 16 + 44 + 16 + 480 + 16);
  // the approvals rail counts the open approvals
  nodes().find((n) => n.getAttribute?.('aria-label') === 'Fold Approvals').dispatch('click');
  const arail = nodes().find((n) => n.classList?.contains('hub-rail') && n.dataset.col === 'approvals' && !n.hidden);
  assert.equal(arail.children[1].textContent, '2');
  assert.equal(calls.stage.at(-1).width, 1856 + 660 - 44 + 480 - 44);
  rail.dispatch('click');
  assert.equal(JSON.parse(win.localStorage.getItem('floorplan-hub:layout:shop')).folded.goals, false);
  assert.ok(rail.hidden, 'the rail is gone once the column is open');
  // the session and the map have no Fold button
  assert.equal(nodes().find((n) => n.getAttribute?.('aria-label') === 'Fold Claude Code'), undefined);
});

test('opening a rail records the order, so the column last opened is the last to give way', async () => {
  const { win } = page();
  await tick();
  const nodes = () => all(win.document.body);
  nodes().find((n) => n.getAttribute?.('aria-label') === 'Fold Goals').dispatch('click');
  nodes().find((n) => n.classList?.contains('hub-rail') && n.dataset.col === 'goals').dispatch('click');
  assert.deepEqual(JSON.parse(win.localStorage.getItem('floorplan-hub:layout:shop')).opened, ['goals']);
  // a saved order with strangers in it keeps only side columns, once each
  const again = page({ storage: { 'floorplan-hub:layout:shop': JSON.stringify({ widths: {}, folded: {}, opened: ['map', 'goals', 'nope', 'goals', 'session', 'document'] }) } });
  await tick();
  const sep = all(again.win.document.body).find((n) => n.getAttribute?.('aria-label') === 'Resize Details');
  sep.dispatch('keydown', { key: 'ArrowLeft' });
  assert.deepEqual(JSON.parse(again.win.localStorage.getItem('floorplan-hub:layout:shop')).opened, ['goals', 'document', 'details']);
});

test('a payload from the stream is not replaced by a slower first fetch', async () => {
  let release;
  const slow = new Promise((r) => { release = r; });
  const win = loadUi(FILES, {
    hub: HUB,
    floorplan: { setStageBox: () => {}, movePanel: () => {} },
    fetch: () => slow.then(() => ({ ok: true, status: 200, json: async () => ({ ...PAYLOAD, approvals: [{ id: 'old' }] }) })),
  });
  win.__events[0].emit('plan', { ...PAYLOAD, approvals: [] });
  release();
  await tick();
  assert.equal(win.FloorplanHub.payload.approvals.length, 0);
});

test('when the events stream closes, the page says so in plain words', async () => {
  const { win } = page();
  await tick();
  let said = null;
  win.FloorplanHub.on('problem', (m) => { said = m; });
  const es = win.__events[0];
  es.readyState = 0; // reconnecting: not a problem yet
  es.emit('error', {});
  assert.equal(said, null);
  es.readyState = 2;
  es.emit('error', {});
  assert.equal(said, 'Lost touch with the hub. Reload the page to reconnect.');
  const line = all(win.document.body).find((n) => n.classList?.contains('hub-problem'));
  assert.ok(line && !line.hidden);
  assert.equal(line.textContent, 'Lost touch with the hub. Reload the page to reconnect.');
  // a fresh payload clears it
  es.emit('plan', PAYLOAD);
  assert.ok(line.hidden);
});

test('on a laptop the Fold buttons that would do nothing are hidden; Details keeps its own', async () => {
  const folds = (win) => Object.fromEntries(all(win.document.body).filter((e) => e.tagName === 'BUTTON' && e.textContent === 'Fold').map((b) => [b.getAttribute('aria-label'), b.hidden]));
  const laptop = page({ width: 2000 });
  await tick();
  assert.ok(laptop.win.document.body.classList.contains('hub-laptop'));
  assert.deepEqual(folds(laptop.win), { 'Fold Goals': true, 'Fold Approvals': true, 'Fold Details': false, 'Fold Document': true });
  const wide = page();
  await tick();
  assert.deepEqual(folds(wide.win), { 'Fold Goals': false, 'Fold Approvals': false, 'Fold Details': false, 'Fold Document': false });
});

test('on a narrow laptop Details starts as its rail, so the map keeps its room; opened, it shows', async () => {
  const narrow = page({ width: 768 });
  await tick();
  assert.ok(narrow.win.document.body.classList.contains('hub-laptop'));
  const stage = narrow.calls.stage.at(-1);
  assert.ok(stage.width >= 300, `the map is ${stage.width}px wide (37px before)`);
  const rail = all(narrow.win.document.body).find((e) => e.classList && e.classList.contains('hub-rail') && /Details/.test(textOf(e)));
  assert.ok(rail && !rail.hidden, 'the Details rail is shown');
  rail.dispatch('click');
  await tick();
  const opened = all(narrow.win.document.body).find((e) => e.classList && e.classList.contains('hub-pane') && /Details/.test(textOf(e)));
  assert.ok(opened && !opened.hidden, 'clicked, the rail opens Details');
  // look-alike: a laptop wide enough keeps Details open beside the map
  const roomy = page({ width: 2000 });
  await tick();
  const pane = all(roomy.win.document.body).find((e) => e.classList && e.classList.contains('hub-pane') && /Details/.test(textOf(e)));
  assert.ok(pane && !pane.hidden, 'Details is open on a 2000px laptop');
});

test('a wide window too short for the wide layout uses the laptop layout, so the map has room', async () => {
  const short = page({ width: 3000, height: 500 });
  await tick();
  assert.ok(short.win.document.body.classList.contains('hub-laptop'), 'laptop mode');
  assert.ok(short.calls.stage.at(-1).height > 0, `the map is ${short.calls.stage.at(-1).height}px tall`);
  // look-alike: the same width with room to spare is wide
  const tall = page({ width: 3000, height: 1000 });
  await tick();
  assert.ok(tall.win.document.body.classList.contains('hub-wide'));
});
