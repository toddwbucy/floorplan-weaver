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
  assert.equal(lines().length, 1, 'a pick follows its goal (t68): the picked one alone draws');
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
  assert.equal(lines().length, 1, 'a pick follows its goals (t68): the one the pull request is for alone draws');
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

// ---------- the goals' order (step t53): drag a goal by its grip, or Alt+Arrow keys ----------
const ORDER_PAYLOAD = PAYLOAD;
async function orderPage({ answer = { ok: true, at: '2026-12-11T12:00:00.000Z' }, answers = null } = {}) {
  const sent = [];
  const stage = element('div');
  stage.getBoundingClientRect = () => ({ left: 0, top: 200, width: 2000, height: 800, right: 2000, bottom: 1000 });
  const win = loadUi(FILES, {
    hub: HUB,
    elements: { stage },
    floorplan: { markCards: () => {}, cardRect: () => null },
    fetch: (url, opts) => {
      if (/\/order$/.test(url)) {
        sent.push(JSON.parse(opts.body).goals);
        // answers: one per write, each a value or a promise the test settles
        const got = answers ? answers.shift() : answer;
        return Promise.resolve(got).then((v) => ({ ok: v.ok !== false, status: v.ok === false ? 409 : 200, json: async () => v }));
      }
      return { ok: true, status: 200, json: async () => ORDER_PAYLOAD, text: async () => JSON.stringify(ORDER_PAYLOAD) };
    },
  });
  await tick();
  const H = win.FloorplanHub;
  win.__events[0].emit('plan', ORDER_PAYLOAD);
  await tick();
  const column = () => all(H.slots.goals).filter((x) => x.classList?.contains('hub-gcard'));
  const card = (id) => column().find((c) => c.dataset.goal === id);
  const grip = (id) => all(card(id)).find((x) => x.classList?.contains('hub-grip'));
  const note = () => all(H.slots.goals).find((x) => x.classList?.contains('hub-order-note'));
  return { win, H, lib: H.lib, sent, column, card, grip, note };
}

test('moveGoal moves a goal before or after another, keeping every goal once', async () => {
  const { lib } = await orderPage();
  const plainList = (x) => JSON.parse(JSON.stringify(x));
  assert.deepEqual(plainList(lib.moveGoal(['a', 'b', 'c'], 'a', 'c', 'after')), ['b', 'c', 'a']);
  assert.deepEqual(plainList(lib.moveGoal(['a', 'b', 'c'], 'c', 'a', 'before')), ['c', 'a', 'b']);
  assert.deepEqual(plainList(lib.moveGoal(['a', 'b', 'c'], 'b', 'a', 'after')), ['a', 'b', 'c']);
  assert.deepEqual(plainList(lib.moveGoal(['a', 'b', 'c'], 'zz', 'a', 'before')), ['a', 'b', 'c'], 'an unknown goal: unchanged');
  assert.deepEqual(plainList(lib.moveGoal(['a', 'b', 'c'], 'a', 'a', 'after')), ['a', 'b', 'c'], 'onto itself: unchanged');
});

test('each goal in Goals has a grip; Alt+ArrowDown and Alt+ArrowUp send the new order and say where it went', async () => {
  const { win, H, sent, grip, note } = await orderPage();
  // the column shows the open goals first, in the plan's order: g1, g4, g5; then g2, g3
  const g = grip('g1');
  assert.ok(g, 'a grip on each goal');
  assert.equal(g.tagName, 'BUTTON');
  assert.match(g.getAttribute('aria-label'), /^Move Refunds/);
  assert.equal(g.getAttribute('draggable'), 'true');
  assert.equal(note().getAttribute('role'), 'status');
  g.dispatch('keydown', { key: 'ArrowDown', altKey: true });
  await tick();
  // after g4 in the whole order
  assert.deepEqual(sent, [['g2', 'g3', 'g4', 'g1', 'g5']]);
  assert.equal(note().textContent, 'Moved Refunds to place 2 of 5.');
  // the new order comes back on the stream; the grip of the goal moved has the focus again
  win.__events[0].emit('plan', { ...ORDER_PAYLOAD, plan: { ...PLAN, goals: ['g2', 'g3', 'g4', 'g1', 'g5'].map((id) => PLAN.goals.find((x) => x.id === id)) } });
  await tick();
  assert.equal(win.document.activeElement, grip('g1'));
  grip('g1').dispatch('keydown', { key: 'ArrowUp', altKey: true });
  await tick();
  assert.deepEqual(sent[1], ['g2', 'g3', 'g1', 'g4', 'g5']);
  // an arrow without Alt moves nothing
  grip('g4').dispatch('keydown', { key: 'ArrowDown' });
  await tick();
  assert.equal(sent.length, 2);
  void H;
});

test('a move keeps to its focus group: the first and last of a group go no further', async () => {
  const { sent, grip } = await orderPage();
  grip('g1').dispatch('keydown', { key: 'ArrowUp', altKey: true });
  grip('g5').dispatch('keydown', { key: 'ArrowDown', altKey: true }, 'the last open goal');
  grip('g2').dispatch('keydown', { key: 'ArrowUp', altKey: true }, 'the first finished goal');
  await tick();
  assert.deepEqual(sent, []);
  grip('g2').dispatch('keydown', { key: 'ArrowDown', altKey: true });
  await tick();
  assert.deepEqual(sent, [['g1', 'g3', 'g2', 'g4', 'g5']]);
});

test('dragging a goal\'s grip onto another goal of its group sends the order; onto the other group, nothing', async () => {
  const { sent, grip, card } = await orderPage();
  const dt = { data: {}, setData(k, v) { this.data[k] = v; }, getData(k) { return this.data[k] || ''; }, effectAllowed: '', dropEffect: '' };
  for (const id of ['g1', 'g2', 'g4', 'g5']) card(id).getBoundingClientRect = () => ({ left: 0, top: 0, width: 700, height: 100, right: 700, bottom: 100 });
  grip('g5').dispatch('dragstart', { dataTransfer: dt });
  let prevented = false;
  card('g1').dispatch('dragover', { dataTransfer: dt, clientY: 80, preventDefault() { prevented = true; } });
  assert.ok(prevented, 'a goal of the same group takes the drop');
  assert.ok(card('g1').classList.contains('hub-drop-after'), 'the line shows it lands after');
  card('g1').dispatch('drop', { dataTransfer: dt, clientY: 80 });
  await tick();
  assert.deepEqual(sent, [['g1', 'g5', 'g2', 'g3', 'g4']]);
  assert.ok(!card('g1').classList.contains('hub-drop-after'), 'the line goes');
  // a finished goal dragged onto an open one: no drop
  grip('g2').dispatch('dragstart', { dataTransfer: dt });
  prevented = false;
  card('g1').dispatch('dragover', { dataTransfer: dt, clientY: 20, preventDefault() { prevented = true; } });
  assert.ok(!prevented);
  card('g1').dispatch('drop', { dataTransfer: dt, clientY: 20 });
  await tick();
  assert.equal(sent.length, 1);
});

test('two quick presses move the goal two places, before the new order comes back (review of t53)', async () => {
  const { sent, grip, note } = await orderPage();
  grip('g1').dispatch('keydown', { key: 'ArrowDown', altKey: true });
  grip('g1').dispatch('keydown', { key: 'ArrowDown', altKey: true });
  await tick();
  assert.deepEqual(sent, [['g2', 'g3', 'g4', 'g1', 'g5'], ['g2', 'g3', 'g4', 'g5', 'g1']]);
  assert.equal(note().textContent, 'Moved Refunds to place 3 of 5.');
});

test('a refused order says so in plain words, and later draws leave the focus where it is (review of t53)', async () => {
  const { win, sent, grip, note } = await orderPage({ answer: { ok: false, problems: ['The order names every goal once: g1, g2'] } });
  grip('g1').dispatch('keydown', { key: 'ArrowDown', altKey: true });
  await tick();
  assert.equal(sent.length, 1);
  assert.equal(note().textContent, 'The order could not be saved: the goals changed while you moved this one. Try again.');
  // the owner goes on to type somewhere else; a plan change redraws Goals
  const box = element('textarea');
  box.focus();
  win.__events[0].emit('plan', { ...ORDER_PAYLOAD, plan: { ...PLAN, steps: PLAN.steps.map((x) => (x.id === 's1' ? { ...x, history: { '2026-12-01': 'in review' } } : x)) } });
  await tick();
  assert.equal(win.document.activeElement, box, 'the focus stays in the box');
  // and the next move works from the plan's order again
  grip('g1').dispatch('keydown', { key: 'ArrowDown', altKey: true });
  await tick();
  assert.deepEqual(sent[1], ['g2', 'g3', 'g4', 'g1', 'g5']);
});

test('a drag carries the hub\'s own kind of data, never plain text; a drop without it moves nothing (review of t53)', async () => {
  const { sent, grip, card } = await orderPage();
  const dt = { data: {}, types: [], setData(k, v) { this.data[k] = v; this.types.push(k); }, getData(k) { return this.data[k] || ''; }, effectAllowed: '', dropEffect: '' };
  for (const id of ['g1', 'g4', 'g5']) card(id).getBoundingClientRect = () => ({ left: 0, top: 0, width: 700, height: 100, right: 700, bottom: 100 });
  grip('g5').dispatch('dragstart', { dataTransfer: dt });
  assert.deepEqual(Object.keys(dt.data), ['application/x-hub-goal'], 'a text box would type plain text in');
  assert.equal(dt.data['application/x-hub-goal'], 'g5');
  // something else dragged over a goal (a file, some text) while the hub still thinks a goal is dragged
  const other = { data: { 'text/plain': 'hello' }, types: ['text/plain'], getData(k) { return this.data[k] || ''; }, dropEffect: '' };
  let prevented = false;
  card('g1').dispatch('dragover', { dataTransfer: other, clientY: 80, preventDefault() { prevented = true; } });
  assert.ok(!prevented, 'not a goal: no drop');
  card('g1').dispatch('drop', { dataTransfer: other, clientY: 80 });
  await tick();
  assert.deepEqual(sent, []);
});

test('order writes go one at a time, the latest order last, so the last move is the one saved (CodeRabbit, PR 36)', async () => {
  let settle;
  const first = new Promise((r) => { settle = r; });
  const { sent, grip } = await orderPage({ answers: [first, { ok: true }, { ok: true }] });
  grip('g1').dispatch('keydown', { key: 'ArrowDown', altKey: true });
  grip('g1').dispatch('keydown', { key: 'ArrowDown', altKey: true });
  grip('g5').dispatch('keydown', { key: 'ArrowUp', altKey: true });
  await tick();
  assert.equal(sent.length, 1, 'the next waits for the first answer');
  settle({ ok: true });
  await tick();
  // only the latest order goes next: the moves made meanwhile are in it
  assert.deepEqual(sent, [['g2', 'g3', 'g4', 'g1', 'g5'], ['g2', 'g3', 'g5', 'g4', 'g1']]);
});

test('a refusal of an older move leaves the newer move\'s words and focus (CodeRabbit, PR 36)', async () => {
  let settle;
  const first = new Promise((r) => { settle = r; });
  const { win, sent, grip, note } = await orderPage({ answers: [first, { ok: true }] });
  grip('g1').dispatch('keydown', { key: 'ArrowDown', altKey: true });
  grip('g1').dispatch('keydown', { key: 'ArrowDown', altKey: true });
  settle({ ok: false, problems: ['The order names every goal once: g1, g2, g3, g4, g5'] });
  await tick();
  assert.equal(sent.length, 2, 'the newer order still goes');
  assert.equal(note().textContent, 'Moved Refunds to place 3 of 5.');
  win.__events[0].emit('plan', { ...ORDER_PAYLOAD, plan: { ...PLAN, goals: ['g2', 'g3', 'g4', 'g5', 'g1'].map((id) => PLAN.goals.find((x) => x.id === id)) } });
  await tick();
  assert.equal(win.document.activeElement, grip('g1'));
});

test('a refusal for another reason says the hub\'s reason (CodeRabbit, PR 36)', async () => {
  const { grip, note } = await orderPage({ answer: { ok: false, problems: ['plan.json could not be read'] } });
  grip('g1').dispatch('keydown', { key: 'ArrowDown', altKey: true });
  await tick();
  assert.equal(note().textContent, 'The order could not be saved: plan.json could not be read');
});

test('a redraw while a move is being written keeps the newest move as the base for the next (CodeRabbit, PR 36)', async () => {
  let settle1, settle2;
  const first = new Promise((r) => { settle1 = r; });
  const second = new Promise((r) => { settle2 = r; });
  const { win, sent, grip } = await orderPage({ answers: [first, second, { ok: true }] });
  const O = PLAN.goals.map((g) => g.id);
  grip('g4').focus();
  grip('g4').dispatch('keydown', { key: 'ArrowDown', altKey: true });
  const X = sent[0];
  assert.deepEqual(X, ['g1', 'g2', 'g3', 'g5', 'g4']);
  grip('g4').dispatch('keydown', { key: 'ArrowUp', altKey: true }); // back where it was: queued behind X
  // a redraw that still shows the old order (a status changed, say)
  win.__events[0].emit('plan', { ...ORDER_PAYLOAD, plan: { ...PLAN, steps: PLAN.steps.map((x) => (x.id === 's1' ? { ...x, history: { '2026-12-01': 'in review' } } : x)) } });
  await tick();
  settle1({ ok: true });
  await tick();
  assert.deepEqual(sent[1], O, 'the move back is written next');
  // X's plan arrives while the move back is still being written
  win.__events[0].emit('plan', { ...ORDER_PAYLOAD, plan: { ...PLAN, goals: X.map((id) => PLAN.goals.find((g) => g.id === id)) } });
  await tick();
  assert.equal(win.document.activeElement, grip('g4'), 'the focus follows the moved goal through each redraw');
  grip('g4').dispatch('keydown', { key: 'ArrowDown', altKey: true });
  settle2({ ok: true });
  await tick();
  assert.deepEqual(sent[2], X, 'moved from the order last asked for, not from the plan in between');
});

test('a move and its reverse, both saved before their plans come back, keep the focus through the plan in between (CodeRabbit, PR 36)', async () => {
  const { win, sent, grip } = await orderPage();
  const O = PLAN.goals.map((g) => g.id);
  grip('g4').focus();
  grip('g4').dispatch('keydown', { key: 'ArrowDown', altKey: true });
  grip('g4').dispatch('keydown', { key: 'ArrowUp', altKey: true });
  await tick(); await tick();
  assert.deepEqual(sent, [['g1', 'g2', 'g3', 'g5', 'g4'], O], 'both written; the page still shows the old order');
  // each plan says when the order was last set: the first write's plan is older than the answer this page last got
  const drawn = (ids, orderAt = '2026-12-11T12:00:00.000Z') => ({ ...ORDER_PAYLOAD, orderAt, plan: { ...PLAN, goals: ids.map((id) => PLAN.goals.find((g) => g.id === id)) } });
  // the first write's plan comes back late, then the second's
  win.__events[0].emit('plan', drawn(sent[0], '2026-12-11T11:59:59.000Z'));
  await tick();
  assert.equal(win.document.activeElement, grip('g4'), 'the focus follows the goal through the plan in between');
  win.__events[0].emit('plan', drawn(O));
  await tick();
  assert.equal(win.document.activeElement, grip('g4'));
  // done: an unrelated redraw with the focus gone to the page leaves it there
  win.document.body.focus();
  win.__events[0].emit('plan', { ...drawn(O), plan: { ...drawn(O).plan, steps: PLAN.steps.map((x) => (x.id === 's1' ? { ...x, history: { '2026-12-01': 'in review' } } : x)) } });
  await tick();
  assert.notEqual(win.document.activeElement, grip('g4'), 'the move is over: no grip takes the focus');
});

test('a move and its reverse whose plans come back as one, unchanged, are let go of (review of PR 36)', async () => {
  const { win, sent, grip } = await orderPage();
  grip('g4').focus();
  grip('g4').dispatch('keydown', { key: 'ArrowDown', altKey: true });
  grip('g4').dispatch('keydown', { key: 'ArrowUp', altKey: true });
  await tick(); await tick();
  assert.equal(sent.length, 2);
  // the hub's debounce sends one plan for both writes: the order as it was, so nothing is redrawn
  win.__events[0].emit('plan', { ...ORDER_PAYLOAD, orderAt: '2026-12-11T12:00:00.000Z' });
  await tick();
  // the order then changes from outside (g5 first); the next move starts from it, not from the move let go of
  const outside = ['g5', 'g1', 'g2', 'g3', 'g4'];
  win.document.body.focus();
  win.__events[0].emit('plan', { ...ORDER_PAYLOAD, orderAt: '2026-12-11T12:00:09.000Z', plan: { ...PLAN, goals: outside.map((id) => PLAN.goals.find((g) => g.id === id)) } });
  await tick();
  assert.notEqual(win.document.activeElement, grip('g4'), 'no grip takes the focus from the page');
  grip('g4').dispatch('keydown', { key: 'ArrowUp', altKey: true });
  await tick();
  assert.deepEqual(sent[2], ['g5', 'g4', 'g1', 'g2', 'g3'], 'moved within the outside order (g4 above g1, its neighbour in focus)');
});

const AT = '2026-12-11T12:00:00.000Z';
const withOrder = (ids, orderAt) => ({ ...ORDER_PAYLOAD, orderAt, plan: { ...PLAN, goals: ids.map((id) => PLAN.goals.find((g) => g.id === id)) } });

test('a redraw from the old plan never lets go of a move the hub has not shown yet (CodeRabbit, PR 36)', async () => {
  const { win, H, sent, grip } = await orderPage({ answers: [{ ok: true, at: AT }, { ok: true, at: AT }] });
  const O = PLAN.goals.map((g) => g.id);
  grip('g4').focus();
  grip('g4').dispatch('keydown', { key: 'ArrowDown', altKey: true });
  grip('g4').dispatch('keydown', { key: 'ArrowUp', altKey: true });
  await tick(); await tick();
  assert.equal(sent.length, 2);
  // a redraw of Goals from the plan the page has (Show steps, say): it matches the move by chance, and is older
  H.emit('focus', 'all');
  await tick();
  // the first write's plan, then the second's
  win.__events[0].emit('plan', withOrder(sent[0], '2026-12-11T11:59:59.000Z'));
  await tick();
  assert.equal(win.document.activeElement, grip('g4'), 'still held: the focus follows the goal');
  win.__events[0].emit('plan', withOrder(O, AT));
  await tick();
  win.document.body.focus();
  win.__events[0].emit('plan', { ...withOrder(O, AT), blockers: [] });
  await tick();
  assert.notEqual(win.document.activeElement, grip('g4'), 'let go once the hub showed it');
});

test('another page\'s order, shown after this page\'s write, is where the next move starts (CodeRabbit, PR 36)', async () => {
  const { win, sent, grip } = await orderPage({ answers: [{ ok: true, at: AT }, { ok: true, at: '2026-12-11T12:00:05.000Z' }] });
  grip('g4').dispatch('keydown', { key: 'ArrowDown', altKey: true });
  await tick(); await tick();
  assert.deepEqual(sent[0], ['g1', 'g2', 'g3', 'g5', 'g4']);
  // another page put g5 first after this write: the hub's debounce sends only that
  const B = ['g5', 'g1', 'g2', 'g3', 'g4'];
  win.__events[0].emit('plan', withOrder(B, '2026-12-11T12:00:02.000Z'));
  await tick();
  grip('g1').dispatch('keydown', { key: 'ArrowDown', altKey: true });
  await tick();
  assert.equal(sent[1][0], 'g5', 'the other page\'s move stays');
});

// ---------- a rename shows under the title, with Undo (step t57) ----------
const AFTER = '2026-12-11T12:00:00.000Z';
const mark = (from, to, at = AFTER) => ({ from, to, at, by: 'Claude Code' });
function renamedPayload({ rulings = [] } = {}) {
  return {
    ...PAYLOAD,
    plan: {
      ...PLAN,
      goals: PLAN.goals.map((g) => (g.id === 'g1' ? { ...g, title: 'Refunds', renamed: mark('Old <i>goal</i>', 'Refunds') } : g)),
      steps: PLAN.steps.map((s) => (s.id === 's5' ? { ...s, renamed: mark('Old <b>', 'Send invoices') } : s)),
      rulings,
    },
  };
}
async function renamePage({ data = renamedPayload(), answer = { ok: true, title: 'x' } } = {}) {
  const sent = [];
  const stage = element('div');
  stage.getBoundingClientRect = () => ({ left: 0, top: 200, width: 2000, height: 800, right: 2000, bottom: 1000 });
  let release;
  const win = loadUi(FILES, {
    hub: HUB,
    elements: { stage },
    floorplan: { markCards: () => {}, cardRect: () => null },
    fetch: (url, opts) => {
      if (/\/rename-undo$/.test(url)) {
        sent.push(JSON.parse(opts.body));
        return new Promise((r) => { release = () => r({ ok: answer.ok !== false, status: answer.ok === false ? 409 : 200, json: async () => answer }); });
      }
      return { ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) };
    },
  });
  await tick();
  win.__events[0].emit('plan', data);
  await tick();
  const lines = () => all(win.FloorplanHub.slots.goals).filter((x) => x.classList?.contains('hub-renamed'));
  const lineIn = (id) => lines().find((l) => l.dataset.hubFor === id);
  return { win, sent, lines, lineIn, release: () => release() };
}

test('a renamed step says so under its title, with Undo that asks the hub (t57)', async () => {
  const { lineIn, sent, release } = await renamePage();
  const line = lineIn('s5');
  assert.ok(line, 'a line for the step');
  assert.equal(line.children.find((x) => x.tagName !== 'BUTTON')?.textContent ?? line.textContent.replace('Undo', '').trim(), 'renamed by Claude Code from "Old <b>"');
  assert.ok(!all(line).some((x) => x.tagName === 'B'), 'the title is text, never an element');
  const undo = all(line).find((x) => x.tagName === 'BUTTON');
  assert.equal(undo.textContent, 'Undo');
  undo.dispatch('click');
  assert.deepEqual(sent, [{ id: 's5' }]);
  assert.equal(undo.disabled, true, 'disabled while the write runs');
  release();
});

test('a renamed goal says so under its title, with Undo (t57)', async () => {
  const { lineIn, sent } = await renamePage();
  const line = lineIn('g1');
  assert.ok(line);
  assert.ok(textOf(line).includes('renamed by Claude Code from "Old <i>goal</i>"'));
  all(line).find((x) => x.tagName === 'BUTTON').dispatch('click');
  assert.deepEqual(sent, [{ id: 'g1' }]);
});

test('a refused Undo shows the hub\'s reason in the line\'s place (t57)', async () => {
  const { lineIn, release, win } = await renamePage({ answer: { ok: false, problems: ['The title changed since.'] } });
  all(lineIn('s5')).find((x) => x.tagName === 'BUTTON').dispatch('click');
  release();
  await tick();
  const line = lineIn('s5');
  assert.ok(textOf(line).includes('The title changed since.'));
  assert.ok(!textOf(line).includes('renamed by'));
  assert.ok(win);
});

test('a ruling made after the rename ends its line (t57)', async () => {
  const ruled = renamedPayload({ rulings: [{ id: 'r1', at: '2026-12-11T13:00:00.000Z' }] });
  const { lines } = await renamePage({ data: ruled });
  assert.equal(lines().length, 0);
  const before = renamedPayload({ rulings: [{ id: 'r0', at: '2026-12-11T11:00:00.000Z' }] });
  assert.equal((await renamePage({ data: before })).lines().length, 2, 'a ruling before the rename leaves the line');
});

test('a ruling with no date, or one that does not parse, ends a rename\'s line, as the hub refuses its Undo (t57)', async () => {
  for (const at of ['nope', undefined]) {
    const { lines } = await renamePage({ data: renamedPayload({ rulings: [{ id: 'r0', at: '2026-12-11T11:00:00.000Z' }, { id: 'r1', at }] }) });
    assert.equal(lines().length, 0, JSON.stringify(at));
  }
});

// ---------- a held step: Held, and what it waits on (step t58) ----------
const HOLD = { on: 'q-1', reason: 'Needs <b>the</b> pick', at: AFTER, by: 'Claude Code' };
function heldPayload({ on = 'q-1', open = true, status = 'in work', choice = false } = {}) {
  return {
    ...PAYLOAD,
    plan: { ...PLAN, steps: PLAN.steps.map((s) => (s.id === 's1' ? { ...s, history: { '2026-12-01': status }, held: { ...HOLD, on } } : s)) },
    approvals: open && !choice ? [{ kind: 'decision', id: 'q-1', asked: AFTER, by: 'Claude Code', question: 'Which layout?', recommendation: 'A', changes: [], diff: [], conflicts: [], problems: [] }] : [],
    choices: open && choice ? [{ id: 'c-1', question: 'Which pick?', options: [], overlaps: [], about: [] }] : [],
  };
}
async function heldPage(data, { width = 5120, storage = {} } = {}) {
  const sections = { overview: [], item: [] };
  const stage = element('div');
  stage.getBoundingClientRect = () => ({ left: 0, top: 200, width: 2000, height: 800, right: 2000, bottom: 1000 });
  const win = loadUi(FILES, {
    hub: HUB,
    width,
    storage,
    elements: { stage },
    floorplan: { markCards: () => {}, cardRect: () => null, addPanelSection: (where, fn) => sections[where].push(fn) },
    fetch: () => ({ ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) }),
  });
  await tick();
  win.__events[0].emit('plan', data);
  await tick();
  const H = win.FloorplanHub;
  // the Refunds goal's steps shown (its card may start folded), so the step's row is drawn
  const show = all(H.slots.goals).find((x) => x.tagName === 'BUTTON' && x.textContent === 'Show the step');
  if (show) { show.dispatch('click'); await tick(); }
  const line = () => all(H.slots.goals).find((x) => x.classList?.contains('hub-held'));
  const detailsLine = () => {
    H.select({ kind: 'step', id: 's1', label: 'List refunds' });
    const s = sections.item.map((fn) => fn()).find((x) => x && x.bind);
    if (!s) return null;
    const holder = element('div');
    s.bind(holder);
    return all(holder).find((x) => x.classList?.contains('hub-held')) || null;
  };
  return { win, H, line, detailsLine };
}

test('a held step shows Held and what it waits on, while that card is open (t58)', async () => {
  const data = heldPayload();
  const { win, H, line, detailsLine } = await heldPage(data);
  const step = data.plan.steps.find((s) => s.id === 's1');
  assert.deepEqual([...H.lib.stepChips(step, data.blockers, data)], ['In progress', 'Held']);
  const l = line();
  assert.ok(l, 'a line under the step');
  assert.equal(textOf(l).replace(/\s+/g, " ").replace(/ :/g, ":").trim(), 'held on "Which layout?": Needs <b>the</b> pick');
  assert.ok(!all(l).some((x) => x.tagName === 'B'), 'the reason is text, never an element');
  const link = all(l).find((x) => x.tagName === 'BUTTON');
  assert.equal(link.textContent, '"Which layout?"');
  const card = all(H.slots.approvals).find((x) => x.dataset?.approval === 'q-1');
  assert.ok(card, 'the approval card is drawn');
  link.dispatch('click');
  assert.equal(card.scrolledTo, true, 'the card is brought into view');
  assert.ok(card.classList.contains('hub-flash'), 'and marked');
  const d = detailsLine();
  assert.ok(d, 'the step\'s Details show the hold');
  assert.ok(textOf(d).includes('Needs <b>the</b> pick'));
  assert.ok(win);
});

test('a hold on a card that is no longer open shows nothing; a done step shows no hold (t58)', async () => {
  for (const data of [heldPayload({ open: false }), heldPayload({ status: 'done' })]) {
    const { H, line } = await heldPage(data);
    const step = data.plan.steps.find((s) => s.id === 's1');
    assert.ok(!H.lib.stepChips(step, data.blockers, data).includes('Held'));
    assert.equal(line(), undefined);
  }
});

test('a hold on an open choice works the same (t58)', async () => {
  const data = heldPayload({ on: 'c-1', choice: true });
  const { H, line } = await heldPage(data);
  const step = data.plan.steps.find((s) => s.id === 's1');
  assert.ok(H.lib.stepChips(step, data.blockers, data).includes('Held'));
  assert.equal(textOf(line()).replace(/\s+/g, " ").replace(/ :/g, ":").trim(), 'held on "Which pick?": Needs <b>the</b> pick');
});

test('on a laptop, the held link in Details brings up the Work view, where the card is (t58, CodeRabbit)', async () => {
  const key = 'floorplan-hub:layout:shop';
  const { win, H, detailsLine } = await heldPage(heldPayload(), { width: 1800, storage: { [key]: JSON.stringify({ widths: {}, folded: {}, view: 'map' }) } });
  const pane = () => all(win.document.body).find((e) => e.classList?.contains('hub-pane') && e.dataset.col === 'approvals');
  assert.ok(pane().hidden, 'the map view hides Approvals');
  H.lib.showColumn('approvals');
  await tick();
  assert.ok(pane().hidden, 'an arrival with no reveal leaves the view as it is');
  const d = detailsLine();
  all(d).find((x) => x.tagName === 'BUTTON').dispatch('click');
  await tick();
  assert.ok(!pane().hidden, 'the Work view shows Approvals');
});
