// The focus filter on the goal row (step t51): Open (the default), Finished or All puts that work first and at full
// strength across the goal row, its lines, the map's marks and the Goals column; the rest steps aside, dimmed, and
// never goes. Settings picks the focus a page opens in (tests/hub-settings.test.mjs covers that preference).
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

async function page({ data = PAYLOAD, rowH = 116 } = {}) {
  const marks = [];
  // the map's area and the goal row have a size, so the lines are drawn
  const stage = element('div');
  stage.getBoundingClientRect = () => ({ left: 0, top: 200, width: 2000, height: 800, right: 2000, bottom: 1000 });
  const win = loadUi(FILES, {
    hub: HUB,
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

test('the control counts each focus, and the page opens on Open', async () => {
  const { control, lib } = await page();
  assert.deepEqual(control().map((b) => b.textContent), ['Open 3', 'Finished 2', 'All 5'], 'a goal with no steps is open');
  assert.deepEqual(control().map((b) => b.getAttribute('aria-pressed')), ['true', 'false', 'false']);
  assert.equal(lib.focus(), 'open');
  assert.equal(lib.inFocus('g1'), true);
  assert.equal(lib.inFocus('g2'), false);
});

test('on Open the goal row shows only the open goals; the finished ones leave it (t52)', async () => {
  const { order, aside, lines, row } = await page();
  assert.deepEqual(order(), ['g1', 'g4', 'g5']);
  assert.deepEqual(aside(), []);
  assert.ok(!all(row).some((x) => x.classList?.contains('hub-aside-gap')), 'no divider');
  assert.equal(lines().length, 3, 'one line from each open goal');
});

test('on Finished the finished goals come first, and the blocked marks of open work step aside; the selection stays lit', async () => {
  const { press, order, aside, lines, marks, control, H } = await page();
  assert.ok(Object.values(marks.at(-1)).some((c) => c.includes('hub-blocked')), 'on Open, blocked work is marked');
  press('Finished');
  await tick();
  assert.deepEqual(order(), ['g2', 'g3']);
  assert.deepEqual(aside(), []);
  assert.deepEqual(control().map((b) => b.getAttribute('aria-pressed')), ['false', 'true', 'false']);
  assert.equal(lines().length, 2);
  assert.ok(!Object.values(marks.at(-1)).some((c) => c.includes('hub-blocked')), 'no blocked marks on Finished');
  H.select({ kind: 'goal', id: 'g5', label: 'Invoices' });
  await tick();
  assert.ok((marks.at(-1)['f:e'] || []).includes('hub-lit'), 'the picked goal is still lit');
  assert.deepEqual(order(), ['g2', 'g3', 'g5'], 'and has its card at the end of the row while picked');
});

test('on All nothing is aside, every goal draws its lines, and the plan order holds', async () => {
  const { press, order, aside, lines } = await page();
  press('All');
  await tick();
  assert.deepEqual(order(), ['g1', 'g2', 'g3', 'g4', 'g5']);
  assert.deepEqual(aside(), []);
  assert.equal(lines().length, 5);
});

test('a goal out of focus, picked elsewhere, shows at the end of the row with its lines until the pick is cleared', async () => {
  const { H, cards, lines, lib, order } = await page();
  H.select({ kind: 'goal', id: 'g2', label: 'Notes' });
  await tick();
  assert.deepEqual(order(), ['g1', 'g4', 'g5', 'g2']);
  const g2 = cards().find((c) => c.dataset.goal === 'g2');
  assert.ok(g2.classList.contains('hub-sel'));
  assert.equal(lines().length, 4, 'the three open goals and the picked one');
  assert.equal(lib.focus(), 'open');
  H.select(null);
  await tick();
  assert.deepEqual(order(), ['g1', 'g4', 'g5'], 'gone again once the pick is cleared');
});

test('the Goals column lists the focus first, then the rest under a heading, one dimmed line each', async () => {
  const { column, press, H } = await page();
  assert.deepEqual(column().map((c) => c.dataset.goal), ['g1', 'g4', 'g5', 'g2', 'g3']);
  assert.deepEqual(column().filter((c) => c.classList.contains('hub-aside')).map((c) => c.dataset.goal), ['g2', 'g3']);
  assert.match(textOf(H.slots.goals), /Finished, 2/);
  press('Finished');
  await tick();
  assert.deepEqual(column().map((c) => c.dataset.goal), ['g2', 'g3', 'g1', 'g4', 'g5']);
  assert.match(textOf(H.slots.goals), /Open, 3/);
  const g5 = column().find((c) => c.dataset.goal === 'g5');
  assert.ok(g5.classList.contains('hub-one'), 'an aside goal is one line, even blocked');
  press('All');
  await tick();
  assert.equal(column().filter((c) => c.classList.contains('hub-aside')).length, 0);
  assert.doesNotMatch(textOf(H.slots.goals), /Open, 3|Finished, 2/);
});

test('the row shows the goals in focus; the Goals column keeps every goal on every focus', async () => {
  const { press, order, column } = await page();
  for (const [word, row] of [['Open', ['g1', 'g4', 'g5']], ['Finished', ['g2', 'g3']], ['All', ['g1', 'g2', 'g3', 'g4', 'g5']]]) {
    press(word);
    await tick();
    assert.deepEqual(order(), row, `${word}: the row`);
    assert.deepEqual(column().map((c) => c.dataset.goal).sort(), ['g1', 'g2', 'g3', 'g4', 'g5'], `${word}: the column`);
  }
});

test('the page opens on the focus Settings saved, follows a new one until the row is used, then keeps its own', async () => {
  const { lib, win, press, order } = await page({ data: { ...PAYLOAD, preferences: { follow: 'every', focus: 'finished', version: 2 } } });
  assert.equal(lib.focus(), 'finished');
  assert.deepEqual(order().slice(0, 2), ['g2', 'g3']);
  win.__events[0].emit('plan', { ...PAYLOAD, preferences: { follow: 'every', focus: 'all', version: 3 } });
  await tick();
  assert.equal(lib.focus(), 'all', 'a change in Settings, before the row is used');
  press('Open');
  win.__events[0].emit('plan', { ...PAYLOAD, preferences: { follow: 'every', focus: 'finished', version: 4 } });
  await tick();
  assert.equal(lib.focus(), 'open', 'this page keeps the focus chosen on it');
  // an unknown saved focus opens on Open
  const odd = await page({ data: { ...PAYLOAD, preferences: { follow: 'every', focus: 'nope', version: 1 } } });
  assert.equal(odd.lib.focus(), 'open');
});

test('with nothing in focus the row has no divider, and the column still says what follows', async () => {
  const open = { ...PAYLOAD, plan: { ...PLAN, goals: PLAN.goals.filter((g) => ['g1', 'g4'].includes(g.id)), steps: PLAN.steps.filter((x) => x.goal === 'g1') }, blockers: [] };
  const { press, row, aside, H, control } = await page({ data: open });
  press('Finished');
  await tick();
  assert.deepEqual(control().map((b) => b.textContent), ['Open 2', 'Finished 0', 'All 2'], 'the control stays, to switch back');
  assert.deepEqual(aside(), []);
  assert.deepEqual(all(row).filter((x) => x.classList?.contains('hub-goal')).length, 0);
  assert.match(textOf(row), /No finished goals yet/);
  assert.match(textOf(H.slots.goals), /Open, 2/);
});

test('a goal row too wide for the map keeps its cards\' titles: they never shrink, and the scrollbar is thin', () => {
  const src = fs.readFileSync(new URL('../skills/floorplan/assets/ui/72-hub-goalrow.js', import.meta.url), 'utf8');
  assert.match(src, /\.hub-goal > \* \{ flex: none; \}/);
  assert.match(src, /\.hub-goals-row \{[^}]*scrollbar-width: thin;/);
});

test('a goal whose steps are all done but which is still blocked, or has an approval waiting, stays open', async () => {
  const plan = { ...PLAN, goals: PLAN.goals.map((g) => (g.id === 'g2' ? { ...g, block: { reason: 'Waiting on the bank' } } : g)) };
  const approvals = [{ id: 'q-1', question: 'Add a step to Exports?', changes: [{ op: 'add', kind: 'step', id: 's9', value: { goal: 'g3', title: 'Zip the file' } }] }];
  const { control, aside, lib, column } = await page({ data: { ...PAYLOAD, plan, approvals } });
  assert.equal(lib.inFocus('g2'), true, 'blocked by hand: open work');
  assert.equal(lib.inFocus('g3'), true, 'an approval waits on it: open work');
  assert.deepEqual(control().map((b) => b.textContent), ['Open 5', 'Finished 0', 'All 5']);
  assert.deepEqual(aside(), []);
  const g2 = column().find((c) => textOf(c).includes('Notes'));
  assert.ok(!g2.classList.contains('hub-aside'));
});

test('picking a pull request of a goal aside lights its card, draws its lines and opens it in Goals', async () => {
  const prs = { 'o/shop': { pulls: [], stacks: [{ root: 7, members: [7], steps: ['s2'] }] } };
  const { H, cards, lines, column } = await page({ data: { ...PAYLOAD, prs } });
  H.select({ kind: 'pr', id: 'o/shop#7' });
  await tick();
  const g2 = cards().find((c) => c.dataset.goal === 'g2');
  assert.ok(g2.classList.contains('hub-sel'), 'its card lights');
  assert.equal(lines().length, 4, 'the three open goals and the one the pull request is for');
  const col = column().find((c) => textOf(c).includes('Notes'));
  assert.ok(textOf(col).includes('Save a note'), 'its steps show, so the lit one is seen');
});

test('the focus buttons fit the laptop goal band: each is 28px high, not the 36px of a plain button', () => {
  const src = fs.readFileSync(new URL('../skills/floorplan/assets/ui/72-hub-goalrow.js', import.meta.url), 'utf8');
  assert.match(src, /\.hub-fx \{[^}]*[{;] height: 28px;/);
});

test('a new payload counts the finished goals again: the set kept for one payload never goes stale', async () => {
  const { win, lib, control } = await page();
  assert.equal(lib.inFocus('g1'), true);
  const plan = { ...PLAN, steps: PLAN.steps.map((s) => (s.id === 's1' ? { ...s, history: { ...s.history, '2026-12-05': 'done' } } : s)) };
  win.__events[0].emit('plan', { ...PAYLOAD, plan });
  await tick();
  assert.equal(lib.inFocus('g1'), false, 'g1 finished in the new payload');
  assert.deepEqual(control().map((b) => b.textContent), ['Open 2', 'Finished 3', 'All 5']);
});

// ---------- a taller goal row shows more goals (step t52) ----------
test('a goal row with room for one line of cards scrolls sideways; with room for two the cards wrap, open work first', async () => {
  const one = await page();
  assert.ok(!one.row.classList.contains('hub-wrap'), '116px: one line');
  const two = await page({ rowH: 240 });
  assert.ok(two.row.classList.contains('hub-wrap'), '240px: room for two lines');
  assert.equal(two.lines().length, 3, 'the open goals still draw their lines');
});

// card positions in a wrapped row 240px tall from y 80: the open goals on the first line, the rest on the second
const placeCards = (cards, at) => cards().forEach((c, i) => {
  const [top, left] = at(c.dataset.goal, i);
  c.getBoundingClientRect = () => ({ left, top, width: 340, height: 96, right: left + 340, bottom: top + 96 });
});
const redrawLines = async (row) => { all(row).find((x) => x.classList?.contains('hub-goals-row')).dispatch('scroll'); await tick(); };

test('in a wrapped goal row each line starts at its own card\'s bottom, so none seems to leave the card under it', async () => {
  const { row, cards, lines } = await page({ rowH: 240 });
  placeCards(cards, (id, i) => (i < 3 ? [82, i * 356] : [194, (i - 3) * 356]));
  await redrawLines(row);
  // the lines are drawn from the row's top (80): a first-line card's bottom is 98 below it
  assert.equal(lines().length, 3);
  for (const l of lines()) assert.match(l.getAttribute('d'), /^M[\d.]+ 98\.0 /, l.getAttribute('d'));
});

test('in a wrapped goal row a card scrolled out of sight draws no lines, unless it is picked: then from the row\'s edge', async () => {
  const { H, row, cards, lines } = await page({ rowH: 240 });
  // scrolled down: the first line is above the row's top
  placeCards(cards, (id, i) => (i < 3 ? [-60, i * 356] : [90, (i - 3) * 356]));
  await redrawLines(row);
  assert.equal(lines().length, 0, 'the open goals are out of sight');
  H.select({ kind: 'goal', id: 'g1' });
  await tick();
  placeCards(cards, (id, i) => (i < 3 ? [-60, i * 356] : [90, (i - 3) * 356]));
  await redrawLines(row);
  assert.equal(lines().length, 1, 'the picked goal keeps its line');
  assert.match(lines()[0].getAttribute('d'), /^M[\d.]+ 0\.0 /, 'from the row\'s top edge, where its card went');
});

test('a goal row taller than one line of cards but short of two keeps its cards a card\'s height, centred', () => {
  const src = fs.readFileSync(new URL('../skills/floorplan/assets/ui/72-hub-goalrow.js', import.meta.url), 'utf8');
  assert.match(src, /\.hub-goalrow\.hub-has-goals:not\(\.hub-wrap\) \.hub-goals-row \{ max-height: 120px; align-self: center; \}/);
});

// a proposal reviewed on the map keeps the cards of the goals it changes, in focus or not (review of PR 35)
const withStep = (plan, step) => ({ ...plan, steps: [...plan.steps, step] });
const withGoal = (plan, goal) => ({ ...plan, goals: [...plan.goals, goal] });

test('on Open, a choice\'s option that adds a step to a finished goal keeps that goal\'s card while it is shown', async () => {
  const draft = withStep(PLAN, { id: 's9', goal: 'g2', title: 'Tag a note' });
  const data = { ...PAYLOAD, choices: [{ id: 'c-1', question: 'Which?', asked: '2026-12-10T10:00:00Z', by: 'Claude Code', options: [{ name: 'Tags', tradeoff: 'More work', changes: [{ op: 'add', kind: 'step', id: 's9', value: { goal: 'g2', title: 'Tag a note' } }], draft, diff: [], conflicts: [], problems: [] }] }] };
  const { H, order, row, lines } = await page({ data });
  H.select({ kind: 'option', id: 'c-1/0', label: 'Tags' });
  await tick();
  assert.deepEqual(order(), ['g1', 'g4', 'g5', 'g2']);
  assert.match(textOf(row), /1\/1 -> 1\/2/);
  assert.equal(lines().length, 4, 'and its lines');
  H.select(null);
  await tick();
  assert.deepEqual(order(), ['g1', 'g4', 'g5']);
});

test('on Finished, an approval reviewed on the map shows the goals it changes and the goal it adds', async () => {
  const draft = withStep(withGoal(PLAN, { id: 'g9', title: 'Labels' }), { id: 's9', goal: 'g1', title: 'Undo a refund' });
  const data = { ...PAYLOAD, approvals: [{ kind: 'decision', id: 'q7', asked: '2026-12-10T10:00:00Z', by: 'Claude Code', question: 'Add?', recommendation: 'Yes', changes: [], draft, diff: [], conflicts: [], problems: [] }] };
  const { H, order, press } = await page({ data });
  press('Finished');
  await tick();
  H.select({ kind: 'approval', id: 'q7' });
  await tick();
  assert.deepEqual(order(), ['g2', 'g3', 'g1', 'g9']);
});

test('in a wrapped row a goal a reviewed proposal changes keeps its lines when its card scrolls out of sight (CodeRabbit, PR 35)', async () => {
  const draft = withStep(PLAN, { id: 's9', goal: 'g2', title: 'Tag a note' });
  const data = { ...PAYLOAD, choices: [{ id: 'c-1', question: 'Which?', asked: '2026-12-10T10:00:00Z', by: 'Claude Code', options: [{ name: 'Tags', tradeoff: 'More work', changes: [], draft, diff: [], conflicts: [], problems: [] }] }] };
  const { H, row, cards, lines, order } = await page({ data, rowH: 240 });
  H.select({ kind: 'option', id: 'c-1/0', label: 'Tags' });
  await tick();
  assert.deepEqual(order(), ['g1', 'g4', 'g5', 'g2']);
  // scrolled down: every card above the row's top
  placeCards(cards, (id, i) => [-60 - 112 * Math.floor(i / 3), (i % 3) * 356]);
  await redrawLines(row);
  assert.equal(lines().length, 1, 'the reviewed goal keeps its line, from the row\'s edge');
  assert.match(lines()[0].getAttribute('d'), /^M[\d.]+ 0\.0 /);
});

test('with nothing in focus, a card kept by a pick still sits beside the line that says so (CodeRabbit, PR 35)', async () => {
  const open = { ...PAYLOAD, plan: { ...PLAN, goals: PLAN.goals.filter((g) => ['g1', 'g4'].includes(g.id)), steps: PLAN.steps.filter((x) => x.goal === 'g1') }, blockers: [] };
  const { press, row, order, H } = await page({ data: open });
  press('Finished');
  await tick();
  H.select({ kind: 'goal', id: 'g1', label: 'Refunds' });
  await tick();
  assert.deepEqual(order(), ['g1']);
  assert.match(textOf(row), /No finished goals yet/);
});
