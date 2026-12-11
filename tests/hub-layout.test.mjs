// The hub's cockpit layout (ui/70-hub.js, ui/71-hub-layout.js): six columns side by side on a wide screen, side
// columns that fold to rails and resize by dragging or with the keyboard, and the map that never folds. What is staged
// for Claude Code is in the header's Staged menu (step t50), not a column.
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
  // Choices is its rail until a choice waits
  assert.deepEqual(plain(columns.map((c) => [c.id, c.width])), [['goals', 660], ['choices', 44], ['approvals', 480], ['map', 2704], ['details', 360], ['document', 760]]);
  assert.equal(columns[1].folded, true);
  assert.equal(columns[0].left, 16);
  for (let i = 1; i < columns.length; i++) assert.equal(columns[i].left, columns[i - 1].left + columns[i - 1].width + 16, `a 16px gap before ${columns[i].id}`);
  assert.equal(columns.at(-1).left + columns.at(-1).width + 16, 5120);
  assert.deepEqual(plain(lib.COLUMNS), [
    { id: 'goals', width: 660, floor: 360 }, { id: 'choices', width: 480, floor: 360 }, { id: 'approvals', width: 480, floor: 360 }, { id: 'map', floor: 1200 },
    { id: 'details', width: 360, floor: 360 }, { id: 'document', width: 760, floor: 360 },
  ]);
  // opened (a choice waits), Choices sits between Goals and Approvals at its 480px
  const open = plain(lib.layoutColumns(5120, { widths: {}, folded: { choices: false } }).columns.map((c) => [c.id, c.width]));
  assert.deepEqual(open.slice(0, 4), [['goals', 660], ['choices', 480], ['approvals', 480], ['map', 2704 - 480 + 44]]);
  assert.equal(lib.openColumn(s0, 'choices').folded.choices, false);
});

test('folding a column gives its width to the map', () => {
  const { columns } = lib.layoutColumns(5120, { widths: {}, folded: { goals: true } });
  const by = Object.fromEntries(columns.map((c) => [c.id, c]));
  assert.equal(by.goals.width, 44);
  assert.equal(by.goals.folded, true);
  assert.equal(by.map.width, 2704 + 660 - 44);
  assert.equal(columns.at(-1).left + columns.at(-1).width + 16, 5120);
  // the map ignores a fold; a fold saved for the old Claude Code column is ignored too, and it has no column
  const never = lib.layoutColumns(5120, { widths: {}, folded: { map: true, tray: true } }).columns;
  assert.equal(never.find((c) => c.id === 'map').folded, false);
  assert.equal(never.find((c) => c.id === 'tray'), undefined);
  assert.equal(never.find((c) => c.id === 'map').width, 2704);
});

test('resizing below the floor folds; the map never folds', () => {
  assert.equal(lib.resizeColumn(s0, 'details', 300, 5120).folded.details, true);
  assert.notEqual(lib.resizeColumn(s0, 'map', 100, 5120).folded.map, true);
  // widening the document by 2000 stops where the map would go under 1200
  const wide = lib.resizeColumn(s0, 'document', 760 + 2000, 5120);
  assert.equal(wide.widths.document, 760 + 2704 - 1200);
  assert.equal(lib.layoutColumns(5120, wide).columns.find((c) => c.id === 'map').width, 1200);
  // widening one column takes width from the map only
  const goals = lib.resizeColumn(s0, 'goals', 700, 5120);
  const cols = Object.fromEntries(lib.layoutColumns(5120, goals).columns.map((c) => [c.id, c.width]));
  assert.deepEqual(plain(cols), { goals: 700, choices: 44, approvals: 480, map: 2664, details: 360, document: 760 });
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

test('below the width where the map and one side column fit, the page is in laptop mode', () => {
  // the map at 1200, one side column at its floor, the other four as rails, five gaps, two margins
  const WIDE = 16 + 1200 + 16 + 360 + 4 * (16 + 44) + 16;
  assert.equal(lib.WIDE, WIDE);
  assert.equal(WIDE, 1848);
  const lay = lib.layoutColumns(1440);
  assert.equal(lay.mode, 'laptop');
  // the map's area across the page: no Claude Code column beside it
  assert.deepEqual(plain(lay.columns), [{ id: 'map', left: 16, width: 1440 - 32, folded: false }]);
  assert.equal(lib.layoutColumns(WIDE - 1).mode, 'laptop');
  assert.equal(lib.layoutColumns(5120).mode, 'wide');
  // at the threshold one side column is open, at its floor, and the map has its 1200
  const at = lib.layoutColumns(WIDE);
  assert.equal(at.mode, 'wide');
  const open = at.columns.filter((c) => c.id !== 'map' && !c.folded);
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
  // the measured case, where Goals has given way: at 2960 dragging Goals to 760 gets Goals more room, not 360
  assert.ok(shown(2960, s0, 'goals').width < 660, 'Goals gave way at 2960');
  assert.ok(shown(2960, lib.resizeColumn(s0, 'goals', 760, 2960), 'goals').width > shown(2960, s0, 'goals').width);
});

test('a rail never ignores a click: the column opened gets its room, the others give way first', () => {
  const st = lib.openColumn(s0, 'goals');
  assert.deepEqual(plain(st.opened), ['goals']);
  const at2880 = Object.fromEntries(lib.layoutColumns(2880, st).columns.map((c) => [c.id, c]));
  assert.equal(at2880.goals.folded, false);
  assert.ok(at2880.map.width >= 1200);
  // at every wide width, opening any side column shows it
  for (let w = lib.WIDE; w <= 4480; w += 8) {
    for (const id of ['goals', 'choices', 'approvals', 'details', 'document']) {
      const opened = lib.layoutColumns(w, lib.openColumn({ widths: {}, folded: { goals: true, choices: true, approvals: true, details: true, document: true } }, id));
      const col = opened.columns.find((c) => c.id === id);
      assert.equal(col.folded, false, `${w}: ${id} opens`);
      assert.ok(opened.columns.find((c) => c.id === 'map').width >= 1200, `${w}: the map keeps 1200`);
    }
  }
  // the least recently opened folds first
  const both = lib.openColumn(lib.openColumn(s0, 'document'), 'goals');
  const lay = Object.fromEntries(lib.layoutColumns(lib.WIDE, both).columns.map((c) => [c.id, c]));
  assert.equal(lay.goals.folded, false);
  assert.equal(lay.document.folded, true);
});

test('Choices gives way after Document and Details, before Goals and Approvals', () => {
  // Choices open (a choice waits), nothing opened by hand: Document folds first, then Details, then Choices
  const folded = (w) => lib.layoutColumns(w, { widths: {}, folded: { choices: false } }).columns.filter((c) => c.folded).map((c) => c.id);
  const order = [];
  for (let w = 5120; w >= lib.WIDE; w -= 8) for (const id of folded(w)) if (!order.includes(id)) order.push(id);
  assert.deepEqual(order.slice(0, 3), ['document', 'details', 'choices']);
  // opened last, it keeps its room longest
  const st = lib.openColumn(s0, 'choices');
  const at = Object.fromEntries(lib.layoutColumns(lib.WIDE, st).columns.map((c) => [c.id, c]));
  assert.equal(at.choices.folded, false);
  assert.ok(at.map.width >= 1200);
});

test('between the laptop width and 5120 the side columns give way so the map keeps 1200px', () => {
  for (const w of [lib.WIDE, 3000, 3840, 4400]) {
    const { columns } = lib.layoutColumns(w);
    const by = Object.fromEntries(columns.map((c) => [c.id, c]));
    assert.ok(by.map.width >= 1200, `${w}: map ${by.map.width}`);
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
  assert.deepEqual(Object.keys(slots).sort(), ['approvals', 'choices', 'details', 'document', 'goalRow', 'goals', 'strip']);
  const nodes = all(win.document.body);
  const panes = nodes.filter((n) => n.classList?.contains('hub-pane') || n.classList?.contains('hub-mapcol'));
  assert.deepEqual(plain(panes.map((n) => n.dataset.col)), ['goals', 'choices', 'approvals', 'map', 'details', 'document']);
  // empty columns say what will appear there
  assert.match(textOf(slots.goals), /Goals will appear here when the plan has some\./);
  assert.match(textOf(slots.approvals), /Nothing waits for your approval\./);
  assert.match(textOf(slots.choices), /No choice is open\. When Claude Code asks you to pick between options, they show here\./);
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
  assert.equal(box.left, 16 + 660 + 16 + 44 + 16 + 480 + 16, 'Goals, the Choices rail, Approvals');
  assert.equal(box.width, 2704);
  assert.ok(box.top > 64 + 16 && box.height > 600 && box.top + box.height < 1440 - 16, JSON.stringify(box));
  // five gaps that resize, each a focusable separator named for its column, then the map column's two bands, top first
  const seps = nodes.filter((n) => n.getAttribute?.('role') === 'separator');
  assert.deepEqual(plain(seps.map((n) => n.getAttribute('aria-label'))), ['Resize Goals', 'Resize Choices', 'Resize Approvals', 'Resize Details', 'Resize Document', 'Resize the goal row', 'Resize the timeline']);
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
  assert.equal(calls.stage.at(-1).width, 2704 - 16, 'the map gave the 16px');
  sep.dispatch('keydown', { key: 'Home' });
  assert.equal(saved().widths.details, undefined);
  assert.equal(calls.stage.at(-1).width, 2704);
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
  assert.equal(again.calls.stage.at(-1).left, 16 + 800 + 16 + 44 + 16 + 44 + 16);
  for (const bad of ['{not json', '[1,2]', JSON.stringify({ widths: { goals: 'wide', nope: 5 }, folded: { goals: 'yes' } })]) {
    const p = page({ storage: { [key]: bad } });
    await tick();
    assert.equal(p.calls.stage.at(-1).width, 2704, bad);
  }
  // widths and folds saved for the old chat column and the old Claude Code column are ignored: neither is a column
  const old = page({ storage: { [key]: JSON.stringify({ widths: { session: 1548, tray: 600, goals: 800 }, folded: { tray: false }, opened: ['tray', 'goals'] }) } });
  await tick();
  assert.equal(old.calls.stage.at(-1).width, 2704 - 140, 'Goals keeps its saved 800px; the old widths are ignored');
  assert.ok(!all(old.win.document.body).some((n) => n.dataset?.col === 'tray'), 'no pane or rail for the old Claude Code column');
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
  assert.equal(calls.stage.at(-1).left, 16 + 44 + 16 + 44 + 16 + 480 + 16);
  // the approvals rail counts the open approvals
  nodes().find((n) => n.getAttribute?.('aria-label') === 'Fold Approvals').dispatch('click');
  const arail = nodes().find((n) => n.classList?.contains('hub-rail') && n.dataset.col === 'approvals' && !n.hidden);
  assert.equal(arail.children[1].textContent, '2');
  assert.equal(calls.stage.at(-1).width, 2704 + 660 - 44 + 480 - 44);
  rail.dispatch('click');
  assert.equal(JSON.parse(win.localStorage.getItem('floorplan-hub:layout:shop')).folded.goals, false);
  assert.ok(rail.hidden, 'the rail is gone once the column is open');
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
  const laptop = page({ width: 1800 });
  await tick();
  assert.ok(laptop.win.document.body.classList.contains('hub-laptop'));
  assert.deepEqual(folds(laptop.win), { 'Fold Goals': true, 'Fold Choices': true, 'Fold Approvals': true, 'Fold Details': false, 'Fold Document': true });
  const wide = page();
  await tick();
  assert.deepEqual(folds(wide.win), { 'Fold Goals': false, 'Fold Choices': false, 'Fold Approvals': false, 'Fold Details': false, 'Fold Document': false });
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
  const roomy = page({ width: 1800 });
  await tick();
  const pane = all(roomy.win.document.body).find((e) => e.classList && e.classList.contains('hub-pane') && /Details/.test(textOf(e)));
  assert.ok(pane && !pane.hidden, 'Details is open on a 1800px laptop');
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

// ---------- the timeline strip resizes (t29) ----------
// the stub window is 5120 x 1440: the columns start 64 + 16 down and end 16 above the bottom, so 1344 tall
const COLUMN_H = 1440 - (64 + 16) - 16;
const stageH = (strip) => COLUMN_H - 116 - strip - 2 * 16;
const stripOf = (win) => all(win.document.body).find((n) => n.classList?.contains('hub-strip'));
const stripGap = (win) => all(win.document.body).find((n) => n.getAttribute?.('aria-label') === 'Resize the timeline');

test('the timeline strip grows taller and shorter by its top edge, with the keyboard, and Home puts it back', async () => {
  const { win, calls } = page();
  await tick();
  const sep = stripGap(win);
  assert.ok(sep, 'a separator above the strip');
  assert.equal(sep.getAttribute('role'), 'separator');
  assert.equal(sep.getAttribute('aria-orientation'), 'horizontal');
  assert.equal(calls.stage.at(-1).height, stageH(296));
  sep.dispatch('keydown', { key: 'ArrowUp' });
  assert.equal(calls.stage.at(-1).height, stageH(312), 'ArrowUp: the strip 16px taller, the map 16px shorter');
  assert.equal(stripOf(win).style.height, '312px');
  assert.equal(JSON.parse(win.localStorage.getItem('floorplan-hub:layout:shop')).strip, 312, 'remembered');
  sep.dispatch('keydown', { key: 'ArrowDown' });
  sep.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(stripOf(win).style.height, '280px');
  sep.dispatch('keydown', { key: 'Home' });
  assert.equal(stripOf(win).style.height, '296px');
  assert.equal(JSON.parse(win.localStorage.getItem('floorplan-hub:layout:shop')).strip, undefined);
});

test('the strip stays between its 160px and a map at least 240px tall, and a saved height is read back', async () => {
  const { win, calls } = page();
  await tick();
  const sep = stripGap(win);
  for (let i = 0; i < 100; i++) sep.dispatch('keydown', { key: 'ArrowUp' });
  assert.equal(calls.stage.at(-1).height, 240, 'the map keeps 240px');
  for (let i = 0; i < 100; i++) sep.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(stripOf(win).style.height, '160px');
  const key = 'floorplan-hub:layout:shop';
  const saved = page({ storage: { [key]: JSON.stringify({ widths: {}, folded: {}, strip: 500 }) } });
  await tick();
  assert.equal(saved.calls.stage.at(-1).height, stageH(500));
  for (const bad of ['tall', -5, 99999]) {
    const p = page({ storage: { [key]: JSON.stringify({ widths: {}, folded: {}, strip: bad }) } });
    await tick();
    assert.equal(p.calls.stage.at(-1).height, stageH(296), String(bad));
  }
});

test('dragging the top edge of the strip resizes it', async () => {
  const { win } = page();
  await tick();
  const sep = stripGap(win);
  sep.dispatch('pointerdown', { button: 0, clientY: 1000, pointerId: 1 });
  sep.dispatch('pointermove', { clientY: 900 });
  sep.dispatch('pointerup', {});
  await tick();
  assert.equal(stripOf(win).style.height, '396px', 'dragged 100px up');
  assert.equal(JSON.parse(win.localStorage.getItem('floorplan-hub:layout:shop')).strip, 396);
});

test('on a short window, an upward drag that cannot make the strip taller keeps the taller saved height', async () => {
  const key = 'floorplan-hub:layout:shop';
  const short = page({ height: 700, storage: { [key]: JSON.stringify({ widths: {}, folded: {}, strip: 500 }) } });
  await tick();
  const sep = stripGap(short.win);
  const shown = stripOf(short.win).style.height;
  sep.dispatch('pointerdown', { button: 0, clientY: 600, pointerId: 1 });
  sep.dispatch('pointermove', { clientY: 500 });
  sep.dispatch('pointerup', {});
  await tick();
  assert.equal(stripOf(short.win).style.height, shown, 'the strip was already as tall as this window allows');
  assert.equal(JSON.parse(short.win.localStorage.getItem(key)).strip, 500, 'the taller saved height stays');
});

test('a key that cannot change the strip keeps the saved height', async () => {
  const key = 'floorplan-hub:layout:shop';
  // 642px tall: the window leaves less than the 160px floor, so the strip is at its floor and ArrowDown changes nothing
  const low = page({ height: 642, storage: { [key]: JSON.stringify({ widths: {}, folded: {}, strip: 500 }) } });
  await tick();
  stripGap(low.win).dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(stripOf(low.win).style.height, '160px');
  assert.equal(JSON.parse(low.win.localStorage.getItem(key)).strip, 500, 'the taller saved height stays');
});

test('the strip spans the map, so folding a column makes the timeline longer', async () => {
  const { win, calls } = page();
  await tick();
  assert.equal(stripOf(win).style.width, '2704px');
  all(win.document.body).find((n) => n.getAttribute?.('aria-label') === 'Fold Goals').dispatch('click');
  assert.equal(calls.stage.at(-1).width, 2704 + 660 - 44);
  assert.equal(stripOf(win).style.width, `${2704 + 660 - 44}px`);
  assert.equal(stripOf(win).style.left, `${calls.stage.at(-1).left}px`);
});

test('on a short window, ArrowUp at the limit keeps a taller saved height, and what a key saves shows on a tall window', async () => {
  const key = 'floorplan-hub:layout:shop';
  const short = page({ height: 700, storage: { [key]: JSON.stringify({ widths: {}, folded: {}, strip: 500 }) } });
  await tick();
  stripGap(short.win).dispatch('keydown', { key: 'ArrowDown' });
  const kept = JSON.parse(short.win.localStorage.getItem(key)).strip;
  // the window only had room for a shorter strip, so the press is from what was shown; the window is not saved
  assert.ok(kept >= 160, `saved ${kept}`);
  const tall = page({ storage: { [key]: short.win.localStorage.getItem(key) } });
  await tick();
  assert.equal(stripOf(tall.win).style.height, `${kept}px`, 'a tall window shows what was saved');
  // ArrowUp on a short window at its limit keeps a saved taller height
  const up = page({ height: 700, storage: { [key]: JSON.stringify({ widths: {}, folded: {}, strip: 500 }) } });
  await tick();
  stripGap(up.win).dispatch('keydown', { key: 'ArrowUp' });
  assert.ok(JSON.parse(up.win.localStorage.getItem(key)).strip >= 500, 'taller is never saved as shorter');
});

// ---------- the goal row resizes by its bottom edge (t52) ----------
const rowOf = (win) => all(win.document.body).find((n) => n.classList?.contains('hub-goalrow'));
const rowGap = (win) => all(win.document.body).find((n) => n.getAttribute?.('aria-label') === 'Resize the goal row');

test('the goal row grows taller by its bottom edge, with the keyboard, and Home puts it back', async () => {
  const { win, calls } = page();
  await tick();
  const sep = rowGap(win);
  assert.ok(sep, 'a separator under the goal row');
  assert.equal(sep.getAttribute('role'), 'separator');
  assert.equal(sep.getAttribute('aria-orientation'), 'horizontal');
  assert.equal(sep.getAttribute('tabindex'), '0');
  assert.equal(rowOf(win).style.height, '116px');
  assert.equal(sep.style.top, `${64 + 16 + 116}px`, 'between the row and the map');
  // the row's edge is at its bottom: ArrowDown makes it taller, and the map shorter by as much
  sep.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(rowOf(win).style.height, '132px');
  assert.equal(calls.stage.at(-1).top, 64 + 16 + 132 + 16);
  assert.equal(calls.stage.at(-1).height, COLUMN_H - 132 - 296 - 2 * 16);
  assert.equal(JSON.parse(win.localStorage.getItem('floorplan-hub:layout:shop')).goalRow, 132, 'remembered');
  sep.dispatch('keydown', { key: 'ArrowUp' });
  assert.equal(rowOf(win).style.height, '116px');
  sep.dispatch('keydown', { key: 'ArrowUp' });
  assert.equal(rowOf(win).style.height, '116px', 'never under one line of cards');
  sep.dispatch('keydown', { key: 'ArrowDown' });
  sep.dispatch('keydown', { key: 'Home' });
  assert.equal(rowOf(win).style.height, '116px');
  assert.equal(JSON.parse(win.localStorage.getItem('floorplan-hub:layout:shop')).goalRow, undefined);
});

test('dragging the goal row\'s edge down makes it taller; the map keeps 240px, and a saved height is read back', async () => {
  const { win, calls } = page();
  await tick();
  const sep = rowGap(win);
  sep.dispatch('pointerdown', { button: 0, clientY: 200, pointerId: 1 });
  sep.dispatch('pointermove', { clientY: 300 });
  sep.dispatch('pointerup', {});
  await tick();
  assert.equal(rowOf(win).style.height, '216px', 'dragged 100px down');
  assert.equal(JSON.parse(win.localStorage.getItem('floorplan-hub:layout:shop')).goalRow, 216);
  for (let i = 0; i < 100; i++) sep.dispatch('keydown', { key: 'ArrowDown' });
  assert.ok(calls.stage.at(-1).height >= 240, 'the map keeps 240px');
  const key = 'floorplan-hub:layout:shop';
  const saved = page({ storage: { [key]: JSON.stringify({ widths: {}, folded: {}, goalRow: 300 }) } });
  await tick();
  assert.equal(rowOf(saved.win).style.height, '300px');
  assert.equal(saved.calls.stage.at(-1).height, COLUMN_H - 300 - 296 - 2 * 16);
  for (const bad of ['tall', -5, 99999]) {
    const p = page({ storage: { [key]: JSON.stringify({ widths: {}, folded: {}, goalRow: bad }) } });
    await tick();
    assert.equal(rowOf(p.win).style.height, '116px', String(bad));
  }
});

test('the goal row and the strip share the column: the map never goes under 240px with both tall', async () => {
  const key = 'floorplan-hub:layout:shop';
  const both = page({ storage: { [key]: JSON.stringify({ widths: {}, folded: {}, goalRow: 600, strip: 600 }) } });
  await tick();
  assert.ok(both.calls.stage.at(-1).height >= 240, `the map: ${both.calls.stage.at(-1).height}`);
  const row = parseInt(rowOf(both.win).style.height, 10), strip = parseInt(stripOf(both.win).style.height, 10);
  assert.ok(row >= 116 && strip >= 160);
  assert.equal(row + strip + 2 * 16 + both.calls.stage.at(-1).height, COLUMN_H);
});

test('on a laptop the goal row keeps its height and has no handle', async () => {
  const key = 'floorplan-hub:layout:shop';
  const laptop = page({ width: 1440, storage: { [key]: JSON.stringify({ widths: {}, folded: {}, goalRow: 300 }) } });
  await tick();
  assert.equal(rowGap(laptop.win).hidden, true);
  assert.equal(rowOf(laptop.win).style.height, '96px', 'the saved height is for a wide screen');
});
