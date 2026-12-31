// Following goals on the goal row (step t68): a click on a goal card follows it, a second click lets it go; while any
// goal is followed only the followed goals draw lines and mark the map, the others dimmed; Show all clears.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadUi, element } from './hub-helpers.mjs';

const FILES = ['70-hub.js', '71-hub-layout.js', '72-hub-goalrow.js', '73-hub-approvals.js', '74-hub-goals.js'];
const HUB = { base: '/hub/', token: 'tok', project: 'shop', pageKey: 'pk', mapBase: '/p/shop/' };
const tick = () => new Promise((r) => setTimeout(r, 20));
const all = (el) => [el, ...(el.children || []).flatMap(all)];
const textOf = (el) => all(el).map((x) => x.textContent || '').join(' ');

// open: g1 (a step in work), g4 (no steps yet), g5 (blocked); finished: g2, g3 (every step done)
const PLAN = {
  goals: [
    { id: 'g1', title: 'Refunds', touches: ['A'] },
    { id: 'g2', title: 'Notes', touches: ['B'] },
    { id: 'g3', title: 'Exports', touches: ['C'] },
    { id: 'g4', title: 'Search', touches: ['D'] },
    { id: 'g5', title: 'Invoices', touches: ['E'] },
  ],
  steps: [
    { id: 's1', goal: 'g1', title: 'List refunds', history: { '2026-12-01': 'in work' } },
    { id: 's2', goal: 'g2', title: 'Save a note', history: { '2026-12-02': 'done' } },
    { id: 's3', goal: 'g3', title: 'Export a file', history: { '2026-12-02': 'done' } },
    { id: 's4', goal: 'g3', title: 'Name the file', history: { '2026-12-03': 'done' } },
    { id: 's5', goal: 'g5', title: 'Send invoices', touches: ['E'], history: { '2026-12-01': 'in work' } },
  ],
  rulings: [],
};
const PAYLOAD = {
  project: { name: 'shop', root: '/tmp/shop' },
  plan: PLAN,
  progress: {},
  approvals: [], choices: [], prs: {}, documents: [], problems: [], outside: [],
  blockers: [{ step: 's5', kind: 'stuck', text: 'Step s5 has had the same status for 9 days.' }],
  mapIds: { A: 'f:a', B: 'f:b', C: 'f:c', D: 'f:d', E: 'f:e' },
  preferences: { follow: 'every', focus: 'open', version: 1 },
};

async function page({ data = PAYLOAD, rowH = 116, session = new Map() } = {}) {
  const marks = [];
  // the map's area and the goal row have a size, so the lines are drawn
  const stage = element('div');
  stage.getBoundingClientRect = () => ({ left: 0, top: 200, width: 2000, height: 800, right: 2000, bottom: 1000 });
  const win = loadUi(FILES, {
    hub: HUB, session,
    elements: { stage },
    floorplan: {
      markCards: (m) => marks.push(m),
      cardRect: () => ({ left: 10, top: 300, width: 100, height: 50, right: 110, bottom: 350 }),
    },
    fetch: () => ({ ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) }),
  });
  await tick();
  const H = win.FloorplanHub;
  const row = H.slots.goalRow;
  row.getBoundingClientRect = () => ({ left: 0, top: 80, width: 2000, height: rowH, right: 2000, bottom: 80 + rowH });
  win.__events[0].emit('plan', data);
  await tick();
  const cards = () => all(row).filter((x) => x.classList?.contains('hub-goal'));
  const order = () => cards().map((c) => c.dataset.goal);
  const aside = () => cards().filter((c) => c.classList.contains('hub-aside')).map((c) => c.dataset.goal);
  const control = () => all(row).filter((x) => x.tagName === 'BUTTON' && x.classList?.contains('hub-fx'));
  const press = (word) => { control().find((b) => b.textContent.startsWith(word)).dispatch('click'); };
  const lines = () => all(win.document.body).filter((x) => x.tagName === 'PATH');
  const column = () => all(H.slots.goals).filter((x) => x.classList?.contains('hub-gcard'));
  return { win, H, lib: H.lib, row, cards, order, aside, control, press, lines, column, marks };
}

const card = (cards, id) => cards().find((c) => c.dataset.goal === id);
const dimmed = (cards) => cards().filter((c) => c.classList.contains('hub-unfollowed')).map((c) => c.dataset.goal);
const blockedMarks = (marks) => Object.keys(marks.at(-1) || {}).filter((id) => marks.at(-1)[id].includes('hub-blocked'));
const showAll = (row) => all(row).find((x) => x.tagName === 'BUTTON' && x.textContent === 'Show all' && !x.hidden);
const click = async (cards, id) => { card(cards, id).dispatch('click'); await tick(); };

test('a click on a goal card follows it: only its lines are drawn, the other cards dim and their blocked marks go (t68)', async () => {
  const { cards, lines, marks, H } = await page();
  assert.equal(lines().length, 3, 'every open goal draws its line at first');
  assert.deepEqual(blockedMarks(marks), ['f:e'], 'and the blocked goal marks its card');
  await click(cards, 'g1');
  assert.equal(lines().length, 1);
  assert.deepEqual(dimmed(cards), ['g4', 'g5']);
  assert.deepEqual(blockedMarks(marks), [], 'a goal not followed marks nothing');
  assert.deepEqual({ ...H.selection }, { kind: 'goal', id: 'g1', label: 'Refunds' }, 'and it is picked, as a click did before');
  assert.equal(card(cards, 'g1').getAttribute('aria-pressed'), 'true');
});

test('a second goal adds its lines, in the ring colour even when blocked; its blocked marks come back (t68)', async () => {
  const { cards, lines, marks, H } = await page();
  await click(cards, 'g1');
  await click(cards, 'g5');
  assert.equal(lines().length, 2);
  assert.ok(lines().every((l) => l.getAttribute('class') === 'hub-sel'), 'one clear colour, the blocked goal too');
  assert.deepEqual(dimmed(cards), ['g4']);
  assert.deepEqual(blockedMarks(marks), ['f:e']);
  assert.equal(H.lib.followedGoals().size, 2);
});

test('a click on a followed goal lets it go; the pick stays on the other (t68)', async () => {
  const { cards, lines, H } = await page();
  await click(cards, 'g1');
  await click(cards, 'g5');
  await click(cards, 'g1');
  assert.equal(lines().length, 1);
  assert.deepEqual(dimmed(cards), ['g1', 'g4']);
  assert.equal(H.selection && H.selection.id, 'g5');
  assert.equal(card(cards, 'g1').getAttribute('aria-pressed'), 'false');
  // letting the picked one go clears the pick, and with none followed every goal is back
  await click(cards, 'g5');
  assert.equal(H.selection, null);
  assert.equal(lines().length, 3);
  assert.deepEqual(dimmed(cards), []);
});

test('Show all is there only while a goal is followed, and clears the goals and the pick (t68)', async () => {
  const { cards, lines, row, H } = await page();
  assert.equal(showAll(row), undefined);
  await click(cards, 'g1');
  await click(cards, 'g4');
  const b = showAll(row);
  assert.ok(b, 'beside the focus control');
  b.dispatch('click');
  await tick();
  assert.equal(lines().length, 3);
  assert.deepEqual(dimmed(cards), []);
  assert.equal(H.selection, null);
  assert.equal(showAll(row), undefined);
});

test('a step picked follows its goal while it is picked (t68)', async () => {
  const { cards, lines, row, H } = await page();
  H.select({ kind: 'step', id: 's1', label: 'List refunds' });
  await tick();
  assert.equal(lines().length, 1);
  assert.deepEqual(dimmed(cards), ['g4', 'g5']);
  assert.ok(showAll(row));
  H.select(null);
  await tick();
  assert.equal(lines().length, 3);
});

test('the followed goals are kept for the tab: a reload keeps them (t68)', async () => {
  const session = new Map();
  const first = await page({ session });
  await click(first.cards, 'g1');
  await click(first.cards, 'g5');
  const again = await page({ session });
  assert.equal(again.lines().length, 2);
  assert.deepEqual(dimmed(again.cards), ['g4']);
  // a new tab starts with every goal
  const fresh = await page();
  assert.equal(fresh.lines().length, 3);
});

test('a followed goal out of focus keeps its card and its lines (t68)', async () => {
  const { cards, lines, press, order, H } = await page();
  await click(cards, 'g1');
  H.select(null);
  await tick();
  press('Finished');
  await tick();
  assert.deepEqual(order(), ['g2', 'g3', 'g1']);
  assert.equal(lines().length, 1, 'only the followed goal draws');
  assert.deepEqual(dimmed(cards), ['g2', 'g3']);
});

// ---------- the review of PR 49 ----------
test('Show all sits beside the focus control, outside the cards that scroll (t68 review)', async () => {
  const { cards, row } = await page();
  await click(cards, 'g1');
  const b = showAll(row);
  assert.ok(row.children.includes(b), 'a child of the row itself');
  const scroller = row.children.find((x) => x.classList?.contains('hub-goals-row'));
  assert.ok(!all(scroller).includes(b), 'not in the scrolling list of cards');
});

test('a card pressed from the keyboard keeps the focus after the row is drawn again; Show all hands it to the first card (t68 review)', async () => {
  const { cards, row, win } = await page();
  card(cards, 'g4').focus();
  await click(cards, 'g4');
  assert.equal(win.document.activeElement && win.document.activeElement.dataset.goal, 'g4');
  const b = showAll(row);
  b.focus();
  b.dispatch('click');
  await tick();
  assert.equal(win.document.activeElement && win.document.activeElement.dataset.goal, 'g1');
});

test('a followed goal out of focus marks its blocked cards too, and a followed card shows it is followed (t68 review)', async () => {
  const { cards, press, marks, H } = await page();
  await click(cards, 'g5');
  assert.ok(card(cards, 'g5').classList.contains('hub-followed'));
  H.select(null);
  await tick();
  assert.ok(card(cards, 'g5').classList.contains('hub-followed'), 'still marked once the pick is cleared');
  press('Finished');
  await tick();
  assert.deepEqual(blockedMarks(marks), ['f:e']);
});

test('a click on a goal whose step is picked clears the pick and follows nothing (t68 review)', async () => {
  const { cards, lines, H } = await page();
  H.select({ kind: 'step', id: 's1', label: 'List refunds' });
  await tick();
  await click(cards, 'g1');
  assert.equal(H.selection, null);
  assert.equal(H.lib.followedGoals().size, 0);
  assert.equal(lines().length, 3);
});
