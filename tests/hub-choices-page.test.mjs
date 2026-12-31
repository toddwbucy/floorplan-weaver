// The Choices column on the page (ui/78-hub-choices.js, with ui/71-hub-layout.js, 72-hub-goalrow.js and
// 73-hub-approvals.js): a card per open choice, Show on map and Pick per option, None of these, the column opening
// when a choice arrives, run in a stub page (tests/hub-helpers.mjs loadUi) on a payload the hub computed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanup, REPO, importFile, makeProject } from './helpers.mjs';
import { loadUi } from './hub-helpers.mjs';

const hubLib = (name) => importFile(path.join(REPO, 'hub', 'lib', name));
const { computeProject } = await hubLib('computed.mjs');
const { askQuestion, approve, choose } = await hubLib('record.mjs');
const { defaultSettings, writeJsonAtomic, projectDir } = await hubLib('state.mjs');

const FILES = ['70-hub.js', '71-hub-layout.js', '72-hub-goalrow.js', '73-hub-approvals.js', '74-hub-goals.js', '78-hub-choices.js'];
const HUB = { base: '/hub/', token: 'tok', project: 'shop', pageKey: 'pk', mapBase: '/p/shop/' };
const HOSTILE = '<img src=x onerror=alert(1)>';
const plain = (x) => JSON.parse(JSON.stringify(x));
const tick = () => new Promise((r) => setTimeout(r, 20));
const all = (el) => [el, ...(el.children || []).flatMap(all)];
const textOf = (el) => all(el).map((x) => x.textContent || '').join(' ');
const buttons = (el, word) => all(el).filter((x) => x.tagName === 'BUTTON' && x.textContent === word);
const addGoal = (id, title) => ({ op: 'add', kind: 'goal', id, value: { title } });

let root, stateDir, env, payload, choiceId, questionId;
before(async () => {
  root = makeProject({ 'README.md': '# shop\n' });
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-choices-page-'));
  env = { FLOORPLAN_HUB_STATE: stateDir };
  writeJsonAtomic(path.join(projectDir('shop', env), 'hub.json'), defaultSettings('shop', root));
  const first = await askQuestion('shop', { question: 'A first goal?', changes: [addGoal('g1', 'Refunds')] }, env);
  await approve('shop', { id: first.id }, undefined, env);
  const c = await choose('shop', { question: `Where does the audit go? ${HOSTILE}`, options: [
    { name: 'Its own goal', tradeoff: `Kept apart from this week's work. ${HOSTILE}`, changes: [addGoal('m6', 'Code upkeep')] },
    { name: 'Not now', tradeoff: 'Nothing changes yet.', changes: [] },
  ] }, env);
  assert.equal(c.ok, true);
  choiceId = c.id;
  const q = await askQuestion('shop', { question: 'Add the upkeep goal now?', changes: [addGoal('m6', 'Upkeep')] }, env);
  questionId = q.id;
  payload = await computeProject('shop', {}, env);
});
after(() => { cleanup(root); fs.rmSync(stateDir, { recursive: true, force: true }); });

/** The page with the payload; answers maps a write (choices/pick, choices/none) to the hub's JSON answer. */
async function page({ answers = {}, data = payload, width } = {}) {
  const posts = [];
  const win = loadUi(FILES, {
    hub: HUB,
    width,
    floorplan: { addPanelSection: () => {}, markCards: () => {} },
    fetch: (url, opts = {}) => {
      const action = /\/projects\/shop\/(.+)$/.exec(url)?.[1];
      if (opts.method === 'POST') {
        posts.push({ action, body: JSON.parse(opts.body || '{}'), headers: opts.headers || {} });
        return { ok: true, status: 200, json: async () => answers[action] || { ok: true } };
      }
      return { ok: true, status: 200, json: async () => data };
    },
  });
  await tick();
  return { win, H: win.FloorplanHub, lib: win.FloorplanHub.lib, posts };
}
const choiceCard = (H) => all(H.slots.choices).find((e) => e.dataset && e.dataset.choice === choiceId);
const optionOf = (H, i) => all(choiceCard(H)).find((e) => e.dataset && e.dataset.option === String(i));

test('a choice card says the question and each option: its trade-off, what it changes, Pick and Show on map', async () => {
  const { H } = await page();
  const card = choiceCard(H);
  assert.ok(card, 'a card for the choice');
  const text = textOf(card);
  assert.ok(text.includes(`Where does the audit go? ${HOSTILE}`), 'the question, as text');
  assert.ok(!all(card).some((e) => e.tagName === 'IMG'), 'no markup from the words');
  assert.match(text, /Its own goal/);
  assert.ok(text.includes(`Kept apart from this week's work. ${HOSTILE}`));
  assert.match(textOf(optionOf(H, 0)), /1 goal added/);
  assert.match(textOf(optionOf(H, 1)), /no change to the plan/);
  assert.equal(buttons(card, 'Pick').length, 2);
  assert.equal(buttons(card, 'Show on map').length, 2);
  assert.equal(buttons(card, 'None of these').length, 1);
  assert.match(text, /A pick records a ruling: Decided by/);
  // it overlaps the open question that adds the same goal, and says so by the goal's title
  assert.match(text, /"Add the upkeep goal now\?" changes the same goal \("Code upkeep"\): picking here can change what it does\. Read them together\./);
  // the approval names the choice by its words
  const appr = all(H.slots.approvals).find((e) => e.dataset && e.dataset.approval === questionId);
  assert.match(textOf(appr), /"Where does the audit go\? <img[^"]*" changes the same goal/);
});

test('Pick asks to confirm, then sends the pick with the page key and says where the approval went', async () => {
  const { H, posts } = await page({ answers: { 'choices/pick': { ok: true, approval: 'q-new', ruling: { id: 'r9' } } } });
  buttons(optionOf(H, 0), 'Pick')[0].dispatch('click');
  await tick();
  assert.equal(posts.length, 0, 'nothing sent before Confirm');
  assert.match(textOf(choiceCard(H)), /Pick "Its own goal"\? It is recorded as a ruling, and its changes go to Approvals to approve\./);
  buttons(choiceCard(H), 'Cancel')[0].dispatch('click');
  await tick();
  assert.equal(buttons(choiceCard(H), 'Confirm').length, 0, 'Cancel goes back');
  buttons(optionOf(H, 0), 'Pick')[0].dispatch('click');
  await tick();
  buttons(choiceCard(H), 'Confirm')[0].dispatch('click');
  await tick();
  assert.deepEqual(plain(posts.map((p) => [p.action, p.body])), [['choices/pick', { id: choiceId, option: 0 }]]);
  assert.equal(posts[0].headers['x-hub-page'], 'pk');
  assert.match(textOf(H.slots.choices), /Picked "Its own goal"\. It waits in Approvals, to approve or decline\./);
  assert.ok(!choiceCard(H), 'the card gives way to the note');
});

// t62: after a ruling the owner reads the next card from its top
const twoChoices = () => {
  const c = payload.choices[0];
  return { ...payload, choices: [c, { ...c, id: 'c-second', question: 'The second choice' }] };
};
const landed = (el) => el.scrolledTo === true && el.scrolledHow && el.scrolledHow.block === 'start';

test('after a Pick, its note takes the card\'s place and comes to the top, with the next choice right under it', async () => {
  const { H } = await page({ answers: { 'choices/pick': { ok: true, ruling: { id: 'r9' } } }, data: twoChoices() });
  // the first card stays above: the owner settles the second
  const second = all(H.slots.choices).find((e) => e.dataset && e.dataset.choice === 'c-second');
  buttons(all(second).find((e) => e.dataset && e.dataset.option === '1'), 'Pick')[0].dispatch('click');
  await tick();
  buttons(all(H.slots.choices).find((e) => e.dataset && e.dataset.choice === 'c-second'), 'Confirm')[0].dispatch('click');
  await tick();
  const kids = H.lib.body('choices').children;
  assert.equal(kids[0].dataset.choice, choiceId, 'the choice above stays where it was');
  assert.match(textOf(kids[1]), /The second choice/);
  assert.match(textOf(kids[1]), /Picked "Not now"/);
  assert.ok(landed(kids[1]), 'the note is brought to the top of the column');
  assert.ok(!kids[0].scrolledTo);
});

test('a Pick whose fresh plan arrives before its answer keeps its note in its place and lands (CodeRabbit, PR 43)', async () => {
  const data = twoChoices();
  let release;
  const win = loadUi(FILES, {
    hub: HUB,
    floorplan: { addPanelSection: () => {}, markCards: () => {} },
    fetch: (url, opts = {}) => {
      if (opts.method === 'POST') return new Promise((r) => { release = r; }).then(() => ({ ok: true, status: 200, json: async () => ({ ok: true, ruling: { id: 'r9' } }) }));
      return { ok: true, status: 200, json: async () => data };
    },
  });
  await tick();
  const H = win.FloorplanHub;
  const second = () => all(H.slots.choices).find((e) => e.dataset && e.dataset.choice === 'c-second');
  buttons(all(second()).find((e) => e.dataset && e.dataset.option === '1'), 'Pick')[0].dispatch('click');
  await tick();
  buttons(second(), 'Confirm')[0].dispatch('click');
  await tick();
  // the hub writes the pick, and its stream's fresh plan, without the choice, comes before the answer
  win.__events[0].emit('plan', { ...data, choices: [data.choices[0]] });
  await tick();
  release();
  await tick();
  const kids = H.lib.body('choices').children;
  assert.equal(kids[0].dataset.choice, choiceId, 'the choice above stays where it was');
  assert.match(textOf(kids[1]), /Picked "Not now"/, 'the note is in the picked card\'s place, not at the top');
  assert.ok(landed(kids[1]), 'and is brought to the top of the column');
});

test('two picks on their way at once each leave their note in their own card\'s place', async () => {
  const c = payload.choices[0];
  const data = { ...payload, choices: ['a', 'b', 'c', 'd'].map((x) => ({ ...c, id: `c-${x}`, question: `Choice ${x}` })) };
  /** @type {Record<string, () => void>} */
  const release = {};
  const win = loadUi(FILES, {
    hub: HUB,
    floorplan: { addPanelSection: () => {}, markCards: () => {} },
    fetch: (url, opts = {}) => {
      if (opts.method === 'POST') {
        const id = JSON.parse(opts.body || '{}').id;
        return new Promise((r) => { release[id] = r; }).then(() => ({ ok: true, status: 200, json: async () => ({ ok: true }) }));
      }
      return { ok: true, status: 200, json: async () => data };
    },
  });
  await tick();
  const H = win.FloorplanHub;
  const cardOf = (id) => all(H.slots.choices).find((e) => e.dataset && e.dataset.choice === id);
  for (const id of ['c-a', 'c-c']) {
    buttons(cardOf(id), 'None of these')[0].dispatch('click');
    await tick();
    buttons(cardOf(id), 'Confirm')[0].dispatch('click');
    await tick();
  }
  release['c-a']();
  await tick();
  for (const k of H.lib.body('choices').children) k.scrolledTo = false;
  release['c-c']();
  await tick();
  const kids = H.lib.body('choices').children;
  assert.equal(kids[0].dataset.choice, 'c-b');
  assert.match(textOf(kids[1]), /Choice c/, 'c\'s note stands where c was, after b');
  assert.equal(kids[2].dataset.choice, 'c-d');
  assert.ok(landed(kids[1]));
});

test('after None of these, the note comes to the top with the next choice right under it', async () => {
  const { H } = await page({ data: twoChoices() });
  buttons(choiceCard(H), 'None of these')[0].dispatch('click');
  await tick();
  buttons(choiceCard(H), 'Confirm')[0].dispatch('click');
  await tick();
  const kids = H.lib.body('choices').children;
  assert.match(textOf(kids[0]), /None of these: recorded/);
  assert.equal(kids[1].dataset.choice, 'c-second');
  assert.ok(landed(kids[0]));
});

test('the confirmation takes the keyboard focus, and Cancel gives it back to the button pressed', async () => {
  const { H } = await page();
  buttons(optionOf(H, 0), 'Pick')[0].dispatch('click');
  await tick();
  assert.equal(buttons(choiceCard(H), 'Confirm')[0].focused, true, 'Confirm has the focus');
  buttons(choiceCard(H), 'Cancel')[0].dispatch('click');
  await tick();
  assert.equal(buttons(optionOf(H, 0), 'Pick')[0].focused, true, 'back on Pick');
  buttons(choiceCard(H), 'None of these')[0].dispatch('click');
  await tick();
  assert.equal(buttons(choiceCard(H), 'Confirm')[0].focused, true);
  buttons(choiceCard(H), 'Cancel')[0].dispatch('click');
  await tick();
  assert.equal(buttons(choiceCard(H), 'None of these')[0].focused, true);
});

test('Show on map and Cancel keep the keyboard focus when the column is drawn again', async () => {
  const { H } = await page();
  const show = buttons(optionOf(H, 0), 'Show on map')[0];
  show.focus();
  show.dispatch('click');
  await tick();
  assert.equal(buttons(optionOf(H, 0), 'Show on map')[0].focused, true, 'still on Show on map after the selection redraw');
  buttons(optionOf(H, 1), 'Pick')[0].dispatch('click');
  await tick();
  buttons(choiceCard(H), 'Cancel')[0].focus();
  H.select(null);
  await tick();
  assert.equal(buttons(choiceCard(H), 'Cancel')[0].focused, true, 'still on Cancel after a redraw');
});

test('a pick with no changes says it is recorded only; a refusal is shown on the card', async () => {
  const ok = await page({ answers: { 'choices/pick': { ok: true, approval: null, ruling: { id: 'r9' } } } });
  buttons(optionOf(ok.H, 1), 'Pick')[0].dispatch('click');
  await tick();
  assert.match(textOf(choiceCard(ok.H)), /Pick "Not now"\? It is recorded as a ruling; it changes nothing in the plan\./);
  buttons(choiceCard(ok.H), 'Confirm')[0].dispatch('click');
  await tick();
  assert.match(textOf(ok.H.slots.choices), /Picked "Not now"\. It is recorded; nothing in the plan changes\./);
  const no = await page({ answers: { 'choices/pick': { ok: false, problems: ['"Its own goal" no longer applies to the plan.'] } } });
  buttons(optionOf(no.H, 0), 'Pick')[0].dispatch('click');
  await tick();
  buttons(choiceCard(no.H), 'Confirm')[0].dispatch('click');
  await tick();
  assert.match(textOf(choiceCard(no.H)), /"Its own goal" no longer applies to the plan\./);
});

test('None of these asks to confirm and settles the choice with nothing picked', async () => {
  const { H, posts } = await page();
  buttons(choiceCard(H), 'None of these')[0].dispatch('click');
  await tick();
  assert.match(textOf(choiceCard(H)), /Settle this with none of these\? It is recorded as a ruling; nothing in the plan changes\./);
  buttons(choiceCard(H), 'Confirm')[0].dispatch('click');
  await tick();
  assert.deepEqual(plain(posts.map((p) => [p.action, p.body])), [['choices/none', { id: choiceId }]]);
  assert.match(textOf(H.slots.choices), /None of these: recorded, and nothing in the plan changes\./);
});

test('Show on map selects the option, and the map, the goal row and the banner show it as a proposal', async () => {
  const { H, lib, win } = await page();
  buttons(optionOf(H, 0), 'Show on map')[0].dispatch('click');
  await tick();
  assert.deepEqual(plain(H.selection), { kind: 'option', id: `${choiceId}/0`, label: 'Its own goal' });
  const shown = lib.reviewed(H.payload, H.selection);
  assert.deepEqual(plain(shown.diff.added.map((x) => x.id)), ['m6']);
  assert.deepEqual(plain(shown.draft.goals.map((g) => g.id)), ['g1', 'm6']);
  const banner = all(win.document.body).find((e) => e.getAttribute && e.getAttribute('aria-label') === 'Option on the map');
  assert.ok(banner, 'the banner names it an option');
  assert.match(textOf(banner), /Option.*Its own goal/);
  assert.equal(buttons(optionOf(H, 0), 'Show on map')[0].getAttribute('aria-pressed'), 'true');
  // a selection of an option that is gone shows nothing
  assert.equal(lib.reviewed(H.payload, { kind: 'option', id: `${choiceId}/7`, label: 'x' }), null);
  assert.equal(lib.reviewed(H.payload, { kind: 'option', id: 'c-gone/0', label: 'x' }), null);
});

test('a page opened while a choice is open shows it, unless the owner folded Choices by hand; a laptop Work view shows it too', async () => {
  const col = (win) => all(win.document.body).find((e) => e.classList && e.classList.contains('hub-pane') && e.dataset.col === 'choices');
  const opened = await page({ width: 5120 });
  assert.ok(!col(opened.win).hidden, 'open on load: a choice waits');
  const key = 'floorplan-hub:layout:shop';
  const folded = await (async () => {
    const posts = [];
    const win = loadUi(FILES, { hub: HUB, width: 5120, storage: { [key]: JSON.stringify({ widths: {}, folded: { choices: true } }) }, floorplan: { addPanelSection: () => {}, markCards: () => {} }, fetch: () => ({ ok: true, status: 200, json: async () => payload }) });
    await tick();
    return { win, posts };
  })();
  assert.ok(col(folded.win).hidden, 'folded by hand: it stays a rail on load');
  const laptop = loadUi(FILES, { hub: HUB, width: 1800, storage: { [key]: JSON.stringify({ widths: {}, folded: {}, view: 'work' }) }, floorplan: { addPanelSection: () => {}, markCards: () => {} }, fetch: () => ({ ok: true, status: 200, json: async () => payload }) });
  await tick();
  assert.ok(!col(laptop).hidden, 'the Work view shows the open choice above Approvals');
});

test('the Choices column opens when a choice arrives where there is room, and folds when none is left', async () => {
  const empty = { ...plain(payload), choices: [] };
  const { H, win } = await page({ data: empty, width: 5120 });
  const col = () => all(win.document.body).find((e) => e.classList && e.classList.contains('hub-pane') && e.dataset.col === 'choices');
  const rail = () => all(win.document.body).find((e) => e.classList && e.classList.contains('hub-rail') && e.dataset.col === 'choices');
  assert.ok(col().hidden && !rail().hidden, 'a rail while no choice is open');
  H.payload = plain(payload);
  H.emit('payload', H.payload);
  await tick();
  assert.ok(!col().hidden, 'a choice arrived: the column opened');
  H.payload = empty;
  H.emit('payload', H.payload);
  await tick();
  assert.ok(col().hidden && !rail().hidden, 'none left: a rail again');
  assert.equal(rail().children[1].textContent, '', 'its count is empty');
});

test('an option\'s warnings are one closed line after its buttons, that opens on a click (t67)', async () => {
  const data = plain(payload);
  const c = data.choices.find((x) => x.id === choiceId);
  c.options[0].conflicts = [
    { kind: 'cycle', ids: ['s9'], message: 'Step s9 waits on itself.' },
    { kind: 'off-map', ids: ['s9'], message: 'Step s9 points at "gone.js", and there is nothing on the map by that name.' },
  ];
  const { H } = await page({ data });
  const opt = optionOf(H, 0);
  assert.doesNotMatch(textOf(opt), /waits on itself/, 'closed at first');
  const fold = buttons(opt, '2 warnings')[0];
  assert.ok(fold, 'one line: 2 warnings');
  const order = all(opt);
  assert.ok(order.findIndex((x) => x.tagName === 'BUTTON' && x.textContent === 'Pick') < order.indexOf(fold), 'the buttons before the warnings');
  fold.dispatch('click');
  assert.match(textOf(optionOf(H, 0)), /Step s9 waits on itself\./);
  // an option with none has no line
  assert.equal(all(optionOf(H, 1)).filter((x) => x.tagName === 'BUTTON' && /warning/.test(x.textContent)).length, 0);
});
