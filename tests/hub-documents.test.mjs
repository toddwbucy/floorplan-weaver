// The document column: the project's reports (in its state folder) and its own Markdown docs (docs/**/*.md),
// indexed by hub/lib/documents.mjs, served one at a time by the hub, and listed, searched and shown beside the
// session by ui/76-hub-documents.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanup, REPO } from './helpers.mjs';
import { withHub, loadUi } from './hub-helpers.mjs';

const { indexDocuments, resolveDocument, TEXT_CAP } = await import(path.join(REPO, 'hub', 'lib', 'documents.mjs'));

// text that would be markup if anything put it in as HTML
const HOSTILE = '<img src=x onerror=alert(1)>';
const MD_REPORT = [
  '---',
  'title: Refunds, first week',
  'date: 2026-12-03',
  'about: g1, s1, GET /api/orders',
  '---',
  '# A heading the header outranks',
  '',
  'Customers asked for refunds on the orders page. This week the list of refunds shipped.',
  '',
  `- a point with ${HOSTILE}`,
].join('\n');
const HTML_REPORT = `<!doctype html>
<html><head><meta charset="utf-8"><title>Morning review, 2 December</title>
<style>body { color: red }</style><script>window.chart = 1;</script></head>
<body><h1>Morning</h1><p>Two pull requests landed overnight and one review waits.</p></body></html>
`;

let reportsDir, root, outside;
before(() => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-docs-'));
  reportsDir = path.join(base, 'reports');
  root = path.join(base, 'project');
  outside = path.join(base, 'outside');
  fs.mkdirSync(reportsDir, { recursive: true });
  fs.mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(reportsDir, '2026-12-03-refunds.md'), MD_REPORT);
  fs.writeFileSync(path.join(reportsDir, '2026-12-02-morning-review.html'), HTML_REPORT);
  fs.writeFileSync(path.join(reportsDir, 'notes.txt'), 'not a report');
  fs.writeFileSync(path.join(root, 'docs', 'guide.md'), '# The guide\n\nHow to use it.\n');
  fs.writeFileSync(path.join(root, 'docs', 'plans', '2026-11-30-the-plan.md'), '# The plan\n\nWhat comes first.\n' + 'long words '.repeat(5000));
  fs.writeFileSync(path.join(outside, 'secret.md'), '# Not yours\n\nA file outside the docs folder.\n');
  fs.symlinkSync(path.join(outside, 'secret.md'), path.join(root, 'docs', 'escape.md'));
  fs.symlinkSync(path.join(outside, 'secret.md'), path.join(reportsDir, 'escape.md'));
});
after(() => cleanup(path.dirname(reportsDir)));

const byId = (docs) => Object.fromEntries(docs.map((d) => [d.id, d]));

// ---------- the index ----------

test('a Markdown report with a header is indexed with its title, date and about list', () => {
  const doc = byId(indexDocuments({ reportsDir, root }))['r:2026-12-03-refunds.md'];
  assert.ok(doc, 'the report is listed');
  assert.equal(doc.source, 'report');
  assert.equal(doc.kind, 'md');
  assert.equal(doc.file, '2026-12-03-refunds.md');
  assert.equal(doc.title, 'Refunds, first week');
  assert.equal(doc.date, '2026-12-03');
  assert.deepEqual(doc.about, ['g1', 's1', 'GET /api/orders']);
  assert.match(doc.summary, /^Customers asked for refunds/);
  assert.match(doc.text, /list of refunds shipped/);
  assert.doesNotMatch(doc.text, /^---|about:/, 'the header is not part of the text');
});

test('an HTML report with no header is listed by its <title> and the date in its file name', () => {
  const doc = byId(indexDocuments({ reportsDir, root }))['r:2026-12-02-morning-review.html'];
  assert.ok(doc, 'the report is listed');
  assert.equal(doc.source, 'report');
  assert.equal(doc.kind, 'html');
  assert.equal(doc.title, 'Morning review, 2 December');
  assert.equal(doc.date, '2026-12-02');
  assert.deepEqual(doc.about, []);
  assert.match(doc.text, /Two pull requests landed overnight/);
  assert.doesNotMatch(doc.text, /window\.chart|color: red|<p>/, 'scripts, styles and tags are not text');
});

test('an HTML report\'s header (hub:about, hub:date) is read', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-docs-head-'));
  try {
    fs.writeFileSync(path.join(dir, 'weekly.html'), '<html><head><meta content="g2, s3" name="hub:about"><meta name="hub:date" content="2026-12-01"><title>Weekly &amp; more</title></head><body><p>Hi.</p></body></html>');
    const [doc] = indexDocuments({ reportsDir: dir, root: null });
    assert.equal(doc.title, 'Weekly & more');
    assert.equal(doc.date, '2026-12-01');
    assert.deepEqual(doc.about, ['g2', 's3']);
  } finally { cleanup(dir); }
});

test('this clone\'s spec under docs/superpowers/specs/ is listed as source docs', () => {
  const docs = indexDocuments({ reportsDir: path.join(os.tmpdir(), 'no-such-reports-folder'), root: REPO });
  const spec = byId(docs)['d:superpowers/specs/2026-12-04-hub-stage-one-design.md'];
  assert.ok(spec, 'the spec is listed');
  assert.equal(spec.source, 'docs');
  assert.equal(spec.kind, 'md');
  assert.equal(spec.file, 'docs/superpowers/specs/2026-12-04-hub-stage-one-design.md');
  assert.equal(spec.date, '2026-12-04');
  assert.ok(spec.title.length > 0);
  assert.ok(docs.some((d) => d.id === 'd:development.md'), 'a doc at the top of docs/ is listed too');
});

test('the list is newest first, text is capped, and only reports and Markdown docs inside their folders count', () => {
  const docs = indexDocuments({ reportsDir, root });
  const ids = docs.map((d) => d.id);
  assert.deepEqual(ids, ['r:2026-12-03-refunds.md', 'r:2026-12-02-morning-review.html', 'd:plans/2026-11-30-the-plan.md', 'd:guide.md']);
  assert.ok(docs.every((d) => d.text.length <= TEXT_CAP), 'no text is longer than the cap');
  assert.equal(TEXT_CAP, 20000);
  assert.equal(byId(docs)['d:guide.md'].date, null, 'a doc with no date in its header or name has none');
  assert.ok(!ids.includes('d:escape.md') && !ids.includes('r:escape.md'), 'a link to a file outside is not listed');
});

test('resolveDocument refuses names outside the folders', () => {
  assert.equal(resolveDocument({ reportsDir, root }, 'r:../../etc/passwd'), null);
  assert.equal(resolveDocument({ reportsDir, root }, 'r:notes.txt'), null);
  assert.equal(resolveDocument({ reportsDir, root }, 'd:escape.md'), null);
  assert.equal(resolveDocument({ reportsDir, root }, 'd:../outside/secret.md'), null);
  assert.equal(resolveDocument({ reportsDir, root }, 'x:guide.md'), null);
  assert.equal(resolveDocument({ reportsDir, root }, 'd:guide.md')?.kind, 'md');
});

// ---------- the hub's routes ----------

/** A hub with project "shop" rooted at the temp project, its reports copied into the project's state folder. */
async function hubWithDocs(fn) {
  await withHub(async (hub) => {
    const into = path.join(hub.stateDir, 'projects', 'shop', 'reports');
    fs.mkdirSync(into, { recursive: true });
    for (const f of ['2026-12-03-refunds.md', '2026-12-02-morning-review.html']) fs.copyFileSync(path.join(reportsDir, f), path.join(into, f));
    await fn(hub);
  }, { projects: [{ name: 'shop', root }] });
}
const docUrl = (id) => '/hub/api/projects/shop/documents/' + encodeURIComponent(id);

test('the hub serves a Markdown document as { title, markdown } and refuses paths outside the folders', async () => {
  await hubWithDocs(async (hub) => {
    const r = await hub.get(docUrl('r:2026-12-03-refunds.md'));
    assert.equal(r.status, 200);
    const got = await r.json();
    assert.equal(got.title, 'Refunds, first week');
    assert.match(got.markdown, /^# A heading the header outranks/, 'the header is left out');
    const doc = await (await hub.get(docUrl('d:guide.md'))).json();
    assert.equal(doc.title, 'The guide');

    assert.equal((await hub.get('/hub/api/projects/shop/documents/r:..%2F..%2Fetc%2Fpasswd')).status, 404);
    assert.equal((await hub.get(docUrl('d:escape.md'))).status, 404, 'a link in docs/ to a file outside');
    assert.equal((await hub.get(docUrl('r:escape.md'))).status, 404, 'a link in reports/ to a file outside');
    assert.equal((await hub.get(docUrl('d:../outside/secret.md'))).status, 404);
    assert.equal((await hub.get('/hub/api/projects/shop/documents/%E0%A4%A')).status, 404, 'an id that does not decode');
    assert.equal((await fetch(hub.url + docUrl('d:guide.md'))).status, 403, 'it needs the token');
  });
});

test('an HTML report is served as its own page with connect-src \'none\', the token in its address', async () => {
  await hubWithDocs(async (hub) => {
    const r = await fetch(hub.url + docUrl('r:2026-12-02-morning-review.html') + '?token=' + hub.token);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /^text\/html/);
    const header = r.headers.get('content-security-policy');
    assert.match(header, /connect-src 'none'/, 'the policy as a header covers the whole page');
    assert.match(header, /frame-ancestors 'self'/);
    const html = await r.text();
    const meta = /<meta http-equiv="Content-Security-Policy" [^>]*content="([^"]*)">/.exec(html);
    assert.ok(meta, 'the page carries its policy');
    assert.match(meta[1], /connect-src 'none'/);
    assert.match(meta[1], /script-src 'sha256-/, 'its own inline scripts may run');
    assert.match(html, /Two pull requests landed overnight/);
    assert.equal((await fetch(hub.url + docUrl('r:2026-12-02-morning-review.html') + '?token=wrong')).status, 403);
  });
});

test('the payload lists the documents without their text; the documents route has the text for search', async () => {
  await hubWithDocs(async (hub) => {
    const p = await (await hub.get('/hub/api/projects/shop')).json();
    const ids = p.documents.map((d) => d.id);
    assert.deepEqual(ids, ['r:2026-12-03-refunds.md', 'r:2026-12-02-morning-review.html', 'd:plans/2026-11-30-the-plan.md', 'd:guide.md']);
    for (const d of p.documents) assert.deepEqual(Object.keys(d).sort(), ['about', 'date', 'file', 'id', 'kind', 'source', 'summary', 'title']);
    assert.ok(p.events.some((e) => e.kind === 'report' && e.id === 'r:2026-12-03-refunds.md' && e.on === '2026-12-03'), 'a dated report is a dot on the strip');
    assert.ok(!p.events.some((e) => e.id === 'd:guide.md'), 'the project\'s own docs are not');
    const all = await (await hub.get('/hub/api/projects/shop/documents')).json();
    assert.deepEqual(all.documents.map((d) => d.id), ids);
    assert.ok(all.documents.every((d) => typeof d.text === 'string' && d.text.length <= 20000));
    assert.match(all.documents.find((d) => d.id === 'd:plans/2026-11-30-the-plan.md').text, /long words/);
  });
});

// ---------- the column ----------

const FILES = ['70-hub.js', '71-hub-layout.js', '72-hub-goalrow.js', '76-hub-documents.js', '77-hub-chat.js'];
const HUB = { base: '/hub/', token: 'tok', project: 'shop', pageKey: 'pk', mapBase: '/p/shop/' };
const pause = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const all = (el) => [el, ...(el.children || []).flatMap(all)];
const textOf = (el) => all(el).map((x) => x.textContent || '').join(' ');
const buttons = (el, word) => all(el).filter((x) => x.tagName === 'BUTTON' && x.textContent === word);

const DOCS = [
  { id: 'd:guide.md', source: 'docs', file: 'docs/guide.md', title: 'The guide', date: null, about: [], summary: 'How to use it.', kind: 'md' },
  { id: 'r:2026-12-02-morning-review.html', source: 'report', file: '2026-12-02-morning-review.html', title: 'Morning review, 2 December', date: '2026-12-02', about: [], summary: 'Two pull requests landed.', kind: 'html' },
  { id: 'r:2026-12-03-refunds.md', source: 'report', file: '2026-12-03-refunds.md', title: `Refunds ${HOSTILE}`, date: '2026-12-03', about: ['g1', 's1', 'GET /api/orders'], summary: 'Customers asked.', kind: 'md' },
];
const TEXTS = { 'd:guide.md': 'How to use it. A morning walk.', 'r:2026-12-02-morning-review.html': 'Morning. Two pull requests landed overnight.', 'r:2026-12-03-refunds.md': 'Customers asked for a review of refunds.' };
const PAYLOAD = {
  project: { name: 'shop', timeZone: 'America/Chicago', person: 'Todd', assistant: { engine: 'claude-code', enabled: true } },
  today: '2026-12-04',
  plan: { goals: [{ id: 'g1', title: 'Customers see their refunds' }], steps: [{ id: 's1', goal: 'g1', title: 'List refunds' }], rulings: [] },
  approvals: [], blockers: [], progress: {}, events: [], prs: {},
  documents: DOCS, mapIds: { 'GET /api/orders': 'r:GET /api/orders' },
};

async function column() {
  const sections = { overview: [], item: [] };
  const revealed = [];
  const win = loadUi(FILES, {
    hub: HUB, payload: PAYLOAD,
    floorplan: { addPanelSection: (where, fn) => sections[where].push(fn), reveal: (id) => revealed.push(id) },
    fetch: (url) => {
      let out = PAYLOAD;
      if (/\/documents$/.test(url)) out = { documents: DOCS.map((d) => ({ ...d, text: TEXTS[d.id] })) };
      else if (/\/documents\//.test(url)) out = { title: 'Refunds', markdown: `# Refunds\n\nThe list of refunds shipped.\n\n${HOSTILE}\n\n\`\`\`\n<b>code</b>\n\`\`\`` };
      return { ok: true, status: 200, json: async () => out, text: async () => JSON.stringify(out) };
    },
  });
  await pause();
  return { win, H: win.FloorplanHub, col: win.FloorplanHub.slots.document, sections, revealed };
}

test('FloorplanHub.lib.searchDocs matches only documents with every word, in title, summary or text', async () => {
  const { H } = await column();
  const docs = DOCS.map((d) => ({ ...d, text: TEXTS[d.id] }));
  assert.deepEqual(H.lib.searchDocs(docs, 'morning review').map((d) => d.id), ['r:2026-12-02-morning-review.html']);
  assert.deepEqual(H.lib.searchDocs(docs, 'MORNING').map((d) => d.id).sort(), ['d:guide.md', 'r:2026-12-02-morning-review.html'], 'case does not matter; text counts');
  assert.deepEqual(H.lib.searchDocs(docs, 'customers asked').map((d) => d.id), ['r:2026-12-03-refunds.md'], 'the summary counts');
  assert.equal(H.lib.searchDocs(docs, '  ').length, 3, 'no words: every document');
  assert.equal(H.lib.searchDocs(docs, 'nothing-like-this').length, 0);
});

test('the column lists documents newest first, reports and docs marked apart, every word as text', async () => {
  const { col } = await column();
  const items = all(col).filter((x) => x.dataset && x.dataset.doc);
  assert.deepEqual(items.map((x) => x.dataset.doc), ['r:2026-12-03-refunds.md', 'r:2026-12-02-morning-review.html', 'd:guide.md']);
  const words = textOf(col);
  assert.match(words, /Report/);
  assert.match(words, /Project document/);
  assert.ok(words.includes(`Refunds ${HOSTILE}`), 'a title goes in as text');
  assert.ok(!all(col).some((x) => /<img/.test(x.innerHTML || '')), 'nothing from the list is put in as HTML');
});

test('a Markdown document opens in the column at 18px through the viewer\'s md; selecting text offers Add to message', async () => {
  const { win, H, col } = await column();
  const item = all(col).find((x) => x.dataset && x.dataset.doc === 'r:2026-12-03-refunds.md');
  item.dispatch('click');
  await pause();
  assert.ok(win.__fetches.some((f) => /\/api\/projects\/shop\/documents\/r%3A2026-12-03-refunds\.md$/.test(f.url) && f.headers['x-hub-token'] === 'tok'), 'the document is read with the token');
  const prose = all(col).find((x) => x.classList.contains('hub-prose'));
  assert.ok(prose, 'the document is drawn');
  assert.ok(all(prose).some((x) => x.innerHTML.includes('&lt;img')), 'its paragraphs go through md, which escapes');
  assert.ok(all(prose).some((x) => x.tagName === 'PRE' && x.textContent === '<b>code</b>'), 'code is text');
  assert.ok(!all(prose).some((x) => /<img|<b>/.test(x.innerHTML || '')), 'no markup from the document');
  // its links to goals, steps and cards
  const goal = buttons(col, 'Goal: Customers see their refunds')[0];
  assert.ok(goal, 'a link to the goal it is about');
  assert.ok(buttons(col, 'Step: List refunds')[0], 'a link to the step');
  assert.ok(buttons(col, 'Card: GET /api/orders')[0], 'a link to the card');
  goal.dispatch('click');
  assert.deepEqual({ ...H.selection }, { kind: 'goal', id: 'g1', label: 'Customers see their refunds' });

  const add = buttons(col, 'Add to message')[0];
  assert.ok(add, 'Add to message is offered');
  assert.equal(add.disabled, true, 'disabled with nothing selected');
  assert.match(textOf(col), /Select some text in the document first/);
  win.getSelection = () => ({ toString: () => 'The list of refunds shipped.', rangeCount: 1, anchorNode: prose, focusNode: prose });
  prose.contains = () => true;
  prose.dispatch('mouseup'); // as a selection made with the mouse ends
  assert.equal(add.disabled, false, 'a selection in the document enables it');
  add.dispatch('click');
  assert.deepEqual({ ...H.selection }, { kind: 'passage', id: 'r:2026-12-03-refunds.md', label: 'The list of refunds shipped.' });
  assert.equal(H.lib.chipText(H.selection), '[passage r:2026-12-03-refunds.md "The list of refunds shipped."]', 'the chat can send it');
});

test('an HTML report opens in a sandboxed frame without same-origin; Add to message says why it is off', async () => {
  const { col } = await column();
  all(col).find((x) => x.dataset && x.dataset.doc === 'r:2026-12-02-morning-review.html').dispatch('click');
  await pause();
  const frame = all(col).find((x) => x.tagName === 'IFRAME');
  assert.ok(frame, 'the report is in a frame');
  assert.equal(frame.getAttribute('sandbox'), 'allow-scripts');
  assert.equal(frame.src, '/hub/api/projects/shop/documents/r%3A2026-12-02-morning-review.html?token=tok');
  const add = buttons(col, 'Add to message')[0];
  assert.equal(add.disabled, true);
  assert.match(textOf(col), /Passages can be added from Markdown documents only/);
});

test('Details lists the documents about the selected goal, step or card', async () => {
  const { H, sections } = await column();
  H.select({ kind: 'goal', id: 'g1', label: 'Customers see their refunds' });
  const drawn = sections.overview.map((fn) => fn()).filter(Boolean);
  assert.equal(drawn.length, 1, 'one section for the selected goal');
  const holder = { children: [], appendChild(k) { this.children.push(k); return k; } };
  drawn[0].bind(holder);
  assert.match(textOf(holder.children[0]), /Documents/);
  assert.ok(textOf(holder.children[0]).includes(`Refunds ${HOSTILE}`));
  H.select(null);
  assert.deepEqual(sections.overview.map((fn) => fn()).filter(Boolean), [], 'nothing selected: no section');
  const card = sections.item.map((fn) => fn('r:GET /api/orders')).filter(Boolean);
  assert.equal(card.length, 1, 'a card a document is about lists it');
  assert.deepEqual(sections.item.map((fn) => fn('n:something-else')).filter(Boolean), []);
});
