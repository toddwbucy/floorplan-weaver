// Decisions inside a document on the page (ui/76-hub-documents.js with ui/78-hub-choices.js and 72-hub-goalrow.js):
// a document's decision block drawn by its state, the same card as the Choices column, the note box, Open in
// document and the "Your pick" chip, run in a stub page (tests/hub-helpers.mjs loadUi) on what the hub computed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanup, REPO, importFile, makeProject } from './helpers.mjs';
import { loadUi } from './hub-helpers.mjs';

const hubLib = (name) => importFile(path.join(REPO, 'hub', 'lib', name));
const { computeProject } = await hubLib('computed.mjs');
const { askQuestion, approve, offerDocument, readRecord } = await hubLib('record.mjs');
const { decisionViews } = await hubLib('decisions.mjs');
const { defaultSettings, writeJsonAtomic, projectDir } = await hubLib('state.mjs');

const FILES = ['70-hub.js', '71-hub-layout.js', '72-hub-goalrow.js', '73-hub-approvals.js', '74-hub-goals.js', '76-hub-documents.js', '78-hub-choices.js'];
const HUB = { base: '/hub/', token: 'tok', project: 'shop', pageKey: 'pk', mapBase: '/p/shop/' };
const HOSTILE = '<img src=x onerror=alert(1)>';
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const all = (el) => [el, ...(el.children || []).flatMap(all)];
const textOf = (el) => all(el).map((x) => x.textContent || '').join(' ');
const buttons = (el, word) => all(el).filter((x) => x.tagName === 'BUTTON' && x.textContent === word);

const F = '```';
const DOC = 'r:2026-12-08-note.md';
const block = (id, lines) => [`${F}decision ${id}`, ...lines, F].join('\n');
const D1 = ['question: May the agent batch its own requests?', 'options:', `- yes: lift the rule ${HOSTILE}`, '- no: keep the SPU serial', 'recommend: yes', 'about: s27'];
const D2 = ['question: One lane per adapter?', 'options:', '- one: one lane each', '- shared: one lane, switched'];
const markdownOf = (...blocks) => ['# The note', '', 'Reasoning first.', '', ...blocks.flatMap((b) => [b, '']), 'The end.'].join('\n');

let root, stateDir, env, texts, payload, ids;
const reader = { read: (id) => (texts.has(id) ? { text: texts.get(id), title: 'The note' } : null) };
const LISTED = { id: DOC, source: 'report', file: '2026-12-08-note.md', title: 'The note', date: '2026-12-08', about: [], summary: '', kind: 'md', key: 'k1', path: '/x/2026-12-08-note.md' };

/** The page on a payload computed now, with the document's answer as the hub would give it. */
async function compute() {
  const p = await computeProject('shop', { documents: [LISTED], docs: reader }, env);
  return { ...p, documents: [LISTED] };
}
async function docAnswer() {
  const { choices, plan } = await readRecord('shop', env);
  const text = texts.get(DOC);
  return { title: 'The note', markdown: text, decisions: decisionViews(text, DOC, choices, plan.rulings) };
}

before(async () => {
  root = makeProject({ 'README.md': '# shop\n' });
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-docdec-page-'));
  env = { FLOORPLAN_HUB_STATE: stateDir };
  writeJsonAtomic(path.join(projectDir('shop', env), 'hub.json'), defaultSettings('shop', root));
  const q = await askQuestion('shop', { question: 'Add g1 and s27?', changes: [
    { op: 'add', kind: 'goal', id: 'g1', value: { title: 'The SPU' } },
    { op: 'add', kind: 'step', id: 's27', value: { goal: 'g1', title: 'Batching' } },
  ] }, env);
  await approve('shop', { id: q.id }, undefined, env);
  texts = new Map([[DOC, markdownOf(block('d1', D1), block('d2', D2), block('d3', ['options:', '- a: x', '- b: y']))]]);
  const r = await offerDocument('shop', { document: DOC }, reader, env);
  ids = Object.fromEntries(r.lines.filter((l) => l.id).map((l) => [l.block, l.id]));
  // d4 is written after the offer: not offered yet
  texts.set(DOC, markdownOf(block('d1', D1), block('d2', D2), block('d3', ['options:', '- a: x', '- b: y']), block('d4', D2.map((l) => l.replace('One lane', 'Four lanes')))));
  payload = await compute();
});
after(() => { cleanup(root); fs.rmSync(stateDir, { recursive: true, force: true }); });

async function page({ data = payload, doc = null } = {}) {
  const posts = [];
  const answer = doc || (await docAnswer());
  const win = loadUi(FILES, {
    hub: HUB,
    floorplan: { addPanelSection: () => {}, markCards: () => {} },
    fetch: (url, opts = {}) => {
      const action = /\/projects\/shop\/(.+)$/.exec(url)?.[1];
      if (opts.method === 'POST') {
        posts.push({ action, body: JSON.parse(opts.body || '{}') });
        return { ok: true, status: 200, json: async () => ({ ok: true }), text: async () => '{"ok":true}' };
      }
      const out = /\/documents\//.test(url) ? answer : /\/documents$/.test(url) ? { documents: [] } : data;
      return { ok: true, status: 200, json: async () => out, text: async () => JSON.stringify(out) };
    },
  });
  await tick();
  const H = win.FloorplanHub;
  return { win, H, posts };
}
const docCol = (H) => H.slots.document;
const inDoc = (H, block) => all(docCol(H)).find((e) => e.dataset && e.dataset.block === block);
async function opened(opts) {
  const p = await page(opts);
  p.H.lib.openDocument(DOC);
  await tick(40);
  return p;
}

test('a document\'s open decision is drawn as the choice\'s card in place, with Pick', async () => {
  const { H } = await opened();
  const d1 = inDoc(H, 'd1');
  assert.ok(d1, 'the block has its place');
  const card = all(d1).find((e) => e.dataset && e.dataset.choice === ids.d1);
  assert.ok(card, 'the same card as the Choices column');
  assert.match(textOf(card), /May the agent batch its own requests\?/);
  assert.ok(textOf(card).includes(`lift the rule ${HOSTILE}`), 'as text');
  assert.ok(!all(card).some((e) => e.tagName === 'IMG'));
  assert.equal(buttons(card, 'Pick').length, 2);
  assert.equal(buttons(card, 'Open in document').length, 0, 'not in the document itself');
  const col = all(H.slots.choices).find((e) => e.dataset && e.dataset.choice === ids.d1);
  assert.match(textOf(col), /From The note/);
});

test('a settled decision shows its ruling, and one ruled against an earlier version says so', async () => {
  const doc = await docAnswer();
  doc.decisions = doc.decisions.map((v) => (v.block === 'd1' ? { block: 'd1', line: v.line, state: 'settled', ruling: { id: 'r-1', answer: 'Picked: yes', by: 'Todd', at: '2026-12-08T20:00:00.000Z', note: 'Only for the agent.' } }
    : v.block === 'd2' ? { block: 'd2', line: v.line, state: 'ruled-earlier', ruling: { id: 'r-2', answer: 'None of these', by: 'Todd', at: '2026-12-08T20:00:00.000Z' } } : v));
  const { H } = await opened({ doc });
  const d1 = textOf(inDoc(H, 'd1'));
  assert.match(d1, /Picked: yes/);
  assert.match(d1, /Todd/);
  assert.match(d1, /Only for the agent\./);
  assert.equal(buttons(inDoc(H, 'd1'), 'Pick').length, 0);
  assert.match(textOf(inDoc(H, 'd2')), /Ruled against an earlier version of this passage/);
});

test('a changed or gone document choice has no Pick and no None of these, in both columns', async () => {
  texts.set(DOC, markdownOf(block('d1', [...D1.slice(0, 3), '- no: changed']), block('d2', D2)));
  try {
    const data = await compute();
    assert.equal(data.choices.find((c) => c.id === ids.d1).source.state, 'changed');
    const { H } = await opened({ data });
    const col = all(H.slots.choices).find((e) => e.dataset && e.dataset.choice === ids.d1);
    assert.match(textOf(col), /This passage changed after it was offered/);
    assert.equal(buttons(col, 'Pick').length + buttons(col, 'None of these').length, 0);
    const d1 = inDoc(H, 'd1');
    assert.match(textOf(d1), /This passage changed after it was offered/);
    assert.equal(buttons(d1, 'Pick').length + buttons(d1, 'None of these').length, 0);
    texts.delete(DOC);
    const gone = await compute();
    const g = await page({ data: gone });
    const gcol = all(g.H.slots.choices).find((e) => e.dataset && e.dataset.choice === ids.d1);
    assert.match(textOf(gcol), /Its document or passage is gone/);
    assert.equal(buttons(gcol, 'Pick').length, 0);
  } finally {
    texts.set(DOC, markdownOf(block('d1', D1), block('d2', D2), block('d3', ['options:', '- a: x', '- b: y']), block('d4', D2.map((l) => l.replace('One lane', 'Four lanes')))));
  }
});

test('a not-offered or malformed block stays text with its note', async () => {
  const { H } = await opened();
  const d3 = inDoc(H, 'd3');
  assert.ok(all(d3).some((e) => e.tagName === 'PRE'), 'the block as text');
  assert.match(textOf(d3), /Not read as a decision: it has no question/);
  const d4 = inDoc(H, 'd4');
  assert.ok(all(d4).some((e) => e.tagName === 'PRE'));
  assert.match(textOf(d4), /waits for its session to offer it/);
});

test('a decision fence never closed is drawn as the hub reads it: the blocks after it keep their places and cards', async () => {
  // d9 has no closing fence: it runs to d8's closing fence, as the hub reads it; d2 after them is open
  const markdown = ['# The note', '', `${F}decision d9`, ...D2, '', block('d8', D1), '', 'Text between.', '', block('d2', D2), '', 'After.', '', `${F}decision`, ...D2, F].join('\n');
  const { choices, plan } = await readRecord('shop', env);
  const doc = { title: 'The note', markdown, decisions: decisionViews(markdown, DOC, choices, plan.rulings) };
  const { H } = await opened({ doc });
  const prose = all(docCol(H));
  const pres = prose.filter((e) => e.tagName === 'PRE').map((e) => e.textContent);
  assert.ok(!pres.some((t) => t.includes('Text between.') || t.includes('After.')), 'the text after stays text');
  const d2 = inDoc(H, 'd2');
  assert.ok(d2 && all(d2).some((e) => e.dataset && e.dataset.choice === ids.d2), 'd2 keeps its card');
  assert.match(textOf(inDoc(H, 'd9')), /Not read as a decision/);
  const noId = prose.filter((e) => e.dataset && e.dataset.block === '');
  assert.equal(noId.length, 1, 'a block with no id has its place too');
  assert.match(textOf(noId[0]), /Not read as a decision: it has no id/);
});

test('a pick sends the note', async () => {
  const { H, posts } = await opened();
  const card = all(inDoc(H, 'd1')).find((e) => e.dataset && e.dataset.choice === ids.d1);
  const box = all(card).find((e) => e.tagName === 'TEXTAREA');
  assert.ok(box, 'a note box');
  box.value = 'Only for the agent.';
  box.dispatch('input');
  buttons(card, 'Pick')[1].dispatch('click');
  await tick();
  const fresh = all(inDoc(H, 'd1')).find((e) => e.dataset && e.dataset.choice === ids.d1);
  buttons(fresh, 'Confirm')[0].dispatch('click');
  await tick();
  const sent = posts.find((p) => p.action === 'choices/pick');
  assert.deepEqual(sent.body, { id: ids.d1, option: 1, note: 'Only for the agent.' });
});

test('a pick in the Document column leaves the Choices column where it was', async () => {
  const { H } = await opened();
  const card = all(inDoc(H, 'd1')).find((e) => e.dataset && e.dataset.choice === ids.d1);
  buttons(card, 'Pick')[1].dispatch('click');
  await tick();
  const fresh = all(inDoc(H, 'd1')).find((e) => e.dataset && e.dataset.choice === ids.d1);
  buttons(fresh, 'Confirm')[0].dispatch('click');
  await tick();
  assert.deepEqual(H.lib.body('choices').children.filter((k) => k.scrolledTo), [], 'the owner ruled in the document, not in Choices');
});

test('the recommended option says Recommended and is not preselected', async () => {
  const { H } = await page();
  const card = all(H.slots.choices).find((e) => e.dataset && e.dataset.choice === ids.d1);
  const opts = all(card).filter((e) => e.dataset && e.dataset.option !== undefined);
  assert.match(textOf(opts[0]), /Recommended/);
  assert.doesNotMatch(textOf(opts[1]), /Recommended/);
  assert.equal(buttons(card, 'Confirm').length, 0, 'nothing picked until the owner picks');
});

test('Open in document opens the document at the block', async () => {
  const { H } = await page();
  const card = all(H.slots.choices).find((e) => e.dataset && e.dataset.choice === ids.d2);
  buttons(card, 'Open in document')[0].dispatch('click');
  await tick(40);
  assert.ok(inDoc(H, 'd2'), 'the document is open, with the block in it');
  assert.equal(inDoc(H, 'd2').scrolledTo, true, 'scrolled to the block');
});

test('a step in an open choice\'s about shows Your pick', async () => {
  const { H } = await page();
  const chips = H.lib.stepChips(payload.plan.steps.find((s) => s.id === 's27'), payload.blockers, payload);
  assert.ok(chips.includes('Your pick'), JSON.stringify(chips));
  const other = await page({ data: { ...payload, choices: [] } });
  assert.ok(!other.H.lib.stepChips(payload.plan.steps.find((s) => s.id === 's27'), payload.blockers, { ...payload, choices: [] }).includes('Your pick'));
});

test('a step shows Your pick when a choice about it arrives, and loses it when the choice is settled', async () => {
  const { H } = await page({ data: { ...payload, choices: [] } });
  const goals = H.slots.goals;
  // the goal opened, so its steps are drawn with their chips
  const show = all(goals).find((e) => e.tagName === 'BUTTON' && /^Show the step/.test(e.textContent || ''));
  assert.ok(show, 'the goal can show its step');
  show.dispatch('click');
  await tick();
  assert.doesNotMatch(textOf(goals), /Your pick/);
  H.payload = payload;
  H.emit('payload', payload);
  await tick();
  assert.match(textOf(goals), /Your pick/);
  const settled = { ...payload, choices: [] };
  H.payload = settled;
  H.emit('payload', settled);
  await tick();
  assert.doesNotMatch(textOf(goals), /Your pick/);
});

test('a block whose choice just closed does not say it is open', async () => {
  const doc = await docAnswer();
  const { H } = await opened({ doc, data: { ...payload, choices: payload.choices.filter((c) => c.id !== ids.d1) } });
  const d1 = textOf(inDoc(H, 'd1'));
  assert.doesNotMatch(d1, /open in Choices/);
  assert.match(d1, /no longer open/);
});

test('the open document is read again only for its own choices, and once more when they changed during a read', async () => {
  const fetched = [];
  let slow = null;
  const answer = await docAnswer();
  const win = loadUi(FILES, {
    hub: HUB,
    floorplan: { addPanelSection: () => {}, markCards: () => {} },
    fetch: (url, opts = {}) => {
      if (opts.method === 'POST') return { ok: true, status: 200, json: async () => ({ ok: true }), text: async () => '{}' };
      if (/\/documents\//.test(url)) {
        fetched.push(url);
        const hold = slow;
        return { ok: true, status: 200, json: async () => { if (hold) await hold; return answer; }, text: async () => '' };
      }
      const out = /\/documents$/.test(url) ? { documents: [] } : payload;
      return { ok: true, status: 200, json: async () => out, text: async () => JSON.stringify(out) };
    },
  });
  await tick();
  const H = win.FloorplanHub;
  H.lib.openDocument(DOC);
  await tick(40);
  assert.equal(fetched.length, 1);
  // a choice from no document arrives: the open document is not read again
  const other = { ...payload, choices: [...payload.choices, { ...payload.choices[0], id: 'c-other', source: undefined }] };
  H.payload = other;
  H.emit('payload', other);
  await tick(40);
  assert.equal(fetched.length, 1, 'not read again for another choice');
  // its own choices change while a read is on the way: read once more after it
  let release;
  slow = new Promise((r) => { release = r; });
  const fewer = { ...other, choices: other.choices.filter((c) => c.id !== ids.d2) };
  H.payload = fewer;
  H.emit('payload', fewer);
  await tick(10);
  assert.equal(fetched.length, 2, 'read again: d2 closed');
  const fewest = { ...fewer, choices: fewer.choices.filter((c) => c.id !== ids.d1) };
  H.payload = fewest;
  H.emit('payload', fewest);
  slow = null;
  release();
  await tick(60);
  assert.equal(fetched.length, 3, 'once more: d1 closed while the read was on the way');
});

test('the note box keeps its text across a payload redraw', async () => {
  const { H } = await page();
  const card = () => all(H.slots.choices).find((e) => e.dataset && e.dataset.choice === ids.d2);
  const box = all(card()).find((e) => e.tagName === 'TEXTAREA');
  box.value = 'Two lanes, maybe.';
  box.dispatch('input');
  // a payload that redraws the column: a goal's title changed
  const next = { ...payload, plan: { ...payload.plan, goals: payload.plan.goals.map((g) => ({ ...g, title: g.title + ' (renamed)' })) } };
  H.payload = next;
  H.emit('payload', next);
  await tick();
  assert.equal(all(card()).find((e) => e.tagName === 'TEXTAREA').value, 'Two lanes, maybe.');
});
