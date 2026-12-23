// The document column: the project's reports (in its state folder) and its own Markdown docs (docs/**/*.md),
// indexed by hub/lib/documents.mjs, served one at a time by the hub, and listed, searched and shown beside the
// session by ui/76-hub-documents.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanup, REPO, importFile } from './helpers.mjs';
import { withHub, loadUi } from './hub-helpers.mjs';

const { indexDocuments, resolveDocument, parseDocument, splitHeader, openMarkdown, metaOf, TEXT_CAP, readCounts } = await importFile(path.join(REPO, 'hub', 'lib', 'documents.mjs'));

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

test('a > inside a quoted attribute does not end an HTML report\'s tag', () => {
  const html = '<!doctype html><html><head><title>Retries</title><meta name="hub:about" content="GET /orders > retry, s1"></head><body><p>x</p></body></html>';
  assert.deepEqual(parseDocument(html, 'html', '2026-12-01-retries.html').about, ['GET /orders > retry', 's1']);
});

test('an underscore inside a word, as in user_id, stays in the searchable text', () => {
  const md = '# Ids\n\nThe `user_id` column and __bold__ and _lean_ words.\n';
  const text = parseDocument(md, 'md', 'ids.md').text;
  assert.match(text, /user_id/);
  assert.doesNotMatch(text, /__bold__|_lean_/, 'markers at a word\'s edge still go');
});

test('with more reports than are listed, the newest are kept', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-many-'));
  try {
    const day = (i) => new Date(Date.UTC(2025, 0, 1) + i * 86400000).toISOString().slice(0, 10);
    for (let i = 0; i < 501; i++) fs.writeFileSync(path.join(dir, `${day(i)}-r.md`), `# Report ${i}\n`);
    const docs = indexDocuments({ reportsDir: dir, root: null });
    assert.equal(docs.length, 500);
    assert.equal(docs[0].id, `r:${day(500)}-r.md`, 'the newest is listed');
    assert.ok(!docs.some((d) => d.id === `r:${day(0)}-r.md`), 'the oldest is the one left out');
  } finally { cleanup(dir); }
});

test('a report changed further down gets a new revision in the list, and opens with the new text', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-rev-'));
  try {
    const f = path.join(dir, '2026-12-01-notes.md');
    const head = '---\ntitle: Notes\n---\n# Notes\n\nFirst paragraph.\n\n';
    fs.writeFileSync(f, head + 'Old ending.\n');
    const where = { reportsDir: dir, root: null };
    const before = metaOf(indexDocuments(where)[0]);
    fs.writeFileSync(f, head + 'A new and longer ending.\n');
    const t = new Date(Date.now() + 5000);
    fs.utimesSync(f, t, t);
    const after = metaOf(indexDocuments(where)[0]);
    assert.equal(after.title, before.title);
    assert.equal(after.summary, before.summary);
    assert.notEqual(after.rev, before.rev, 'the listed entry changes');
    assert.match(openMarkdown(where, after.id).markdown, /A new and longer ending/);
  } finally { cleanup(dir); }
});

test('a long run of underscores inside a word is read in one pass (1 MB within 500 ms)', () => {
  const md = '# Runs\n\n' + 'a' + '_'.repeat(59000) + 'b ' + 'more words '.repeat(86000);
  assert.ok(md.length > 1000000);
  const t = Date.now();
  const text = parseDocument(md, 'md', 'runs.md').text;
  assert.ok(Date.now() - t < 500, `took ${Date.now() - t} ms`);
  assert.ok(text.startsWith('Runs a___'), 'the run inside the word is kept');
});

test('with more reports than are listed, the newest by their own dates are kept, header dates included', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-many-dated-'));
  try {
    for (let i = 0; i < 500; i++) fs.writeFileSync(path.join(dir, `z${String(i).padStart(3, '0')}.md`), `---\ntitle: Old ${i}\ndate: 2025-01-01\n---\n# Old\n`);
    fs.writeFileSync(path.join(dir, 'a.md'), '---\ntitle: Recent\ndate: 2026-12-01\n---\n# Recent\n');
    const docs = indexDocuments({ reportsDir: dir, root: null });
    assert.equal(docs.length, 500);
    assert.equal(docs[0].id, 'r:a.md', 'the report dated in its header is listed first');
  } finally { cleanup(dir); }
});

test('a second look at more than 2000 unchanged reports reads none of them again', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-many-same-'));
  try {
    for (let i = 0; i < 2100; i++) fs.writeFileSync(path.join(dir, `2026-11-01-r${String(i).padStart(4, '0')}.md`), `# Report ${i}\n`);
    const at0 = readCounts().parsed;
    assert.equal(indexDocuments({ reportsDir: dir, root: null }).length, 500);
    assert.equal(readCounts().parsed - at0, 2100, 'each report is read once the first time');
    const at1 = readCounts().parsed;
    const again = indexDocuments({ reportsDir: dir, root: null });
    assert.equal(again.length, 500);
    assert.equal(readCounts().parsed - at1, 0, 'nothing is read again');
    fs.writeFileSync(path.join(dir, '2026-11-01-r0005.md'), '---\ndate: 2026-12-01\n---\n# Changed report\n');
    const at2 = readCounts().parsed;
    const third = indexDocuments({ reportsDir: dir, root: null });
    assert.equal(readCounts().parsed - at2, 1, 'only the changed one is read');
    assert.equal(third[0].title, 'Changed report');
  } finally { cleanup(dir); }
});

test('resolveDocument refuses names outside the folders', () => {
  assert.equal(resolveDocument({ reportsDir, root }, 'r:../../etc/passwd'), null);
  assert.equal(resolveDocument({ reportsDir, root }, 'r:notes.txt'), null);
  assert.equal(resolveDocument({ reportsDir, root }, 'd:escape.md'), null);
  assert.equal(resolveDocument({ reportsDir, root }, 'd:../outside/secret.md'), null);
  assert.equal(resolveDocument({ reportsDir, root }, 'x:guide.md'), null);
  assert.equal(resolveDocument({ reportsDir, root }, 'd:guide.md')?.kind, 'md');
});

test('a docs/ folder whose real path lies outside the project counts as no docs', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-docs-away-'));
  try {
    const proj = path.join(base, 'proj'), away = path.join(base, 'away');
    fs.mkdirSync(proj, { recursive: true });
    fs.mkdirSync(away, { recursive: true });
    fs.writeFileSync(path.join(away, 'a.md'), '# Somewhere else\n');
    fs.symlinkSync(away, path.join(proj, 'docs'));
    assert.deepEqual(indexDocuments({ reportsDir: null, root: proj }), []);
    assert.equal(resolveDocument({ reportsDir: null, root: proj }, 'd:a.md'), null);
  } finally { cleanup(base); }
});

test('the docs walk looks at no more than 5000 entries a pass', () => {
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-docs-many-'));
  try {
    fs.mkdirSync(path.join(proj, 'docs'));
    for (let i = 0; i < 5100; i++) fs.writeFileSync(path.join(proj, 'docs', `a${String(i).padStart(5, '0')}.txt`), '');
    fs.writeFileSync(path.join(proj, 'docs', 'early.md'), '# Early\n');
    fs.writeFileSync(path.join(proj, 'docs', 'zz-late.md'), '# Late\n');
    const ids = indexDocuments({ reportsDir: null, root: proj }).map((d) => d.id);
    assert.ok(!ids.includes('d:zz-late.md'), 'an entry past the first 5000 is not reached');
  } finally { cleanup(proj); }
});

test('the docs walk skips a map folder inside docs/', () => {
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-docs-map-'));
  try {
    fs.mkdirSync(path.join(proj, 'docs', '.floorplan_weaver', '.cache', 'worksheets'), { recursive: true });
    fs.writeFileSync(path.join(proj, 'docs', '.floorplan_weaver', '.cache', 'worksheets', 'api.md'), '# Worksheet\n');
    fs.writeFileSync(path.join(proj, 'docs', 'guide.md'), '# Guide\n');
    const ids = indexDocuments({ reportsDir: null, root: proj }).map((d) => d.id);
    assert.deepEqual(ids, ['d:guide.md']);
  } finally { cleanup(proj); }
});

test('no pattern stalls on a hostile 1 MB document (each parses within 500 ms)', () => {
  const MB = 1024 * 1024;
  const fill = (unit) => unit.repeat(Math.ceil(MB / unit.length)).slice(0, MB);
  const cases = [
    ['md', 'a heading with a long run of spaces', '# a' + ' '.repeat(MB) + 'b'],
    ['md', 'unclosed links', fill('[')],
    ['md', 'unclosed images', fill('![')],
    ['html', 'unclosed meta tags', fill('<meta')],
    ['html', 'unclosed script tags', fill('<script')],
    ['html', 'unclosed comments', fill('<!--')],
    ['html', 'unclosed tags', fill('<')],
    ['html', 'unclosed titles', fill('<title')],
  ];
  for (const [kind, what, text] of cases) {
    const t = process.hrtime.bigint();
    const doc = parseDocument(text, kind, 'x.' + kind);
    const ms = Number(process.hrtime.bigint() - t) / 1e6;
    assert.ok(ms < 500, `${what}: ${ms.toFixed(0)} ms`);
    assert.ok(doc.text.length <= TEXT_CAP && doc.title.length > 0, what);
  }
});

test('a header line ending in a lone carriage return or line separator is read in one pass (within 500 ms)', () => {
  const MB = 1024 * 1024;
  for (const end of ['\r', String.fromCharCode(0x2028)]) {
    for (const len of [MB, 60000]) {
      const text = '---\ntitle:' + ' '.repeat(len) + end + 'x\n---\n# Body\n';
      const t = process.hrtime.bigint();
      splitHeader(text);
      parseDocument(text, 'md', 'x.md');
      const ms = Number(process.hrtime.bigint() - t) / 1e6;
      assert.ok(ms < 500, `${len} spaces then ${end === '\r' ? 'CR' : 'U+2028'}: ${ms.toFixed(0)} ms`);
    }
  }
  const { fields, body } = splitHeader('---\ntitle:   A title  \ndate: 2026-12-01\n---\nThe body.\n');
  assert.equal(fields.title, 'A title', 'the value is trimmed');
  assert.equal(fields.date, '2026-12-01');
  assert.equal(body, 'The body.\n');
});

test('an HTML report\'s title, hub:date and hub:about are found past a long <style>', () => {
  const html = '<!doctype html><html><head><meta charset="utf-8"><style>' + 'b{}'.repeat(24000)
    + '</style><title>Late title</title><meta name="hub:date" content="2026-11-29"><meta name="hub:about" content="g1, s2"></head><body><p>Hi.</p></body></html>';
  assert.ok(html.indexOf('<title>') > 70 * 1024, 'the title comes after 70 KB');
  const doc = parseDocument(html, 'html', 'late.html');
  assert.equal(doc.title, 'Late title');
  assert.equal(doc.date, '2026-11-29');
  assert.deepEqual(doc.about, ['g1', 's2']);
  assert.equal(doc.summary, 'Hi.');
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

test('opening a Markdown report with a hostile header line answers at once', async () => {
  await hubWithDocs(async (hub) => {
    const file = path.join(hub.stateDir, 'projects', 'shop', 'reports', 'slow.md');
    fs.writeFileSync(file, '---\ntitle:' + ' '.repeat(60000) + '\rx\n---\n# Slow\n\nBody.\n');
    const t = Date.now();
    const r = await hub.get(docUrl('r:slow.md'));
    const ms = Date.now() - t;
    assert.equal(r.status, 200);
    assert.match((await r.json()).markdown, /^# Slow/);
    assert.ok(ms < 1000, `answered in ${ms} ms`);
  });
});

/** The listed documents of project "shop", by id, as the payload has them (each with its key). */
const listed = async (hub) => Object.fromEntries((await (await hub.get('/hub/api/projects/shop')).json()).documents.map((d) => [d.id, d]));

test('an HTML report is served as its own page with connect-src \'none\', opened by its own key, never the token', async () => {
  await hubWithDocs(async (hub) => {
    const docs = await listed(hub);
    const html = 'r:2026-12-02-morning-review.html', md = 'r:2026-12-03-refunds.md';
    assert.match(docs[html].key, /^[0-9a-f]{32,}$/, 'each listed document has a key');
    assert.notEqual(docs[html].key, docs[md].key);
    const r = await fetch(hub.url + docUrl(html) + '?key=' + docs[html].key);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /^text\/html/);
    const header = r.headers.get('content-security-policy');
    assert.match(header, /connect-src 'none'/, 'the policy as a header covers the whole page');
    assert.match(header, /frame-ancestors 'self'/);
    assert.match(header, /sandbox allow-scripts/, 'the page is sealed even when opened outside the frame');
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
    const page = await r.text();
    const meta = /<meta http-equiv="Content-Security-Policy" [^>]*content="([^"]*)">/.exec(page);
    assert.ok(meta, 'the page carries its policy');
    assert.match(meta[1], /connect-src 'none'/);
    assert.match(meta[1], /script-src 'sha256-/, 'its own inline scripts may run');
    assert.match(page, /Two pull requests landed overnight/);
    assert.equal((await fetch(hub.url + docUrl(html) + '?token=wrong')).status, 403);
    assert.equal((await fetch(hub.url + docUrl(html) + '?token=' + hub.token)).status, 403, 'the token in the address does not open a document');
    assert.equal((await fetch(hub.url + docUrl(html) + '?key=' + docs[html].key + '&token=' + hub.token)).status, 403, 'nor with a key beside it');
    assert.equal((await fetch(hub.url + docUrl(html) + '?key=' + docs[md].key)).status, 403, 'a key for one document does not open another');
    assert.equal((await fetch(hub.url + docUrl(html) + '?key=' + '0'.repeat(docs[html].key.length))).status, 403, 'a wrong key');
    assert.equal((await fetch(hub.url + docUrl(html))).status, 403, 'no key, no token');
    assert.equal((await hub.get(docUrl(md))).status, 200, 'the page reads a Markdown document with the token in its header');
  });
});

test('a document key opens nothing else: every other route refuses ?key=', async () => {
  await hubWithDocs(async (hub) => {
    const { key } = (await listed(hub))['r:2026-12-02-morning-review.html'];
    assert.equal((await hub.get('/hub/api/projects/shop?key=' + key)).status, 403);
    assert.equal((await hub.get('/hub/api/projects/shop/documents?key=' + key)).status, 403);
    assert.equal((await hub.get('/hub/api/projects?key=' + key)).status, 403);
    assert.equal((await fetch(hub.url + '/hub/api/projects/shop/events?token=' + hub.token + '&key=' + key)).status, 403, 'the events stream');
    assert.equal((await fetch(hub.url + '/hub/api/projects/shop/history?before=x&key=' + key)).status, 403);
  });
});

test('the payload lists the documents without their text; the documents route has the text for search', async () => {
  await hubWithDocs(async (hub) => {
    const p = await (await hub.get('/hub/api/projects/shop')).json();
    const ids = p.documents.map((d) => d.id);
    assert.deepEqual(ids, ['r:2026-12-03-refunds.md', 'r:2026-12-02-morning-review.html', 'd:plans/2026-11-30-the-plan.md', 'd:guide.md']);
    for (const d of p.documents) assert.deepEqual(Object.keys(d).sort(), ['about', 'added', 'date', 'file', 'id', 'key', 'kind', 'path', 'rev', 'source', 'summary', 'title']);
    const byIdP = Object.fromEntries(p.documents.map((d) => [d.id, d]));
    assert.equal(byIdP['d:guide.md'].path, 'docs/guide.md', 'a project doc names its path in the project');
    assert.equal(byIdP['r:2026-12-03-refunds.md'].path, path.join(hub.stateDir, 'projects', 'shop', 'reports', '2026-12-03-refunds.md'), 'a report names its full path');
    assert.ok(p.events.some((e) => e.kind === 'report' && e.id === 'r:2026-12-03-refunds.md' && e.on === '2026-12-03'), 'a dated report is a dot on the strip');
    assert.ok(!p.events.some((e) => e.id === 'd:guide.md'), 'the project\'s own docs are not');
    const all = await (await hub.get('/hub/api/projects/shop/documents')).json();
    assert.deepEqual(all.documents.map((d) => d.id), ids);
    assert.ok(all.documents.every((d) => typeof d.text === 'string' && d.text.length <= 20000));
    assert.match(all.documents.find((d) => d.id === 'd:plans/2026-11-30-the-plan.md').text, /long words/);
  });
});

// ---------- the column ----------

const FILES = ['70-hub.js', '71-hub-layout.js', '72-hub-goalrow.js', '76-hub-documents.js', '77-hub-tray.js', '79-hub-report-sheet.js'];
const HUB = { base: '/hub/', token: 'tok', project: 'shop', pageKey: 'pk', mapBase: '/p/shop/' };
const pause = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const all = (el) => [el, ...(el.children || []).flatMap(all)];
const textOf = (el) => all(el).map((x) => x.textContent || '').join(' ');
const buttons = (el, word) => all(el).filter((x) => x.tagName === 'BUTTON' && x.textContent === word);

const DOCS = [
  { id: 'd:guide.md', source: 'docs', file: 'docs/guide.md', path: 'docs/guide.md', key: 'k1', title: 'The guide', date: null, about: [], summary: 'How to use it.', kind: 'md' },
  { id: 'r:2026-12-02-morning-review.html', source: 'report', file: '2026-12-02-morning-review.html', path: '/state/projects/shop/reports/2026-12-02-morning-review.html', key: 'abc123', title: 'Morning review, 2 December', date: '2026-12-02', about: [], summary: 'Two pull requests landed.', kind: 'html' },
  { id: 'r:2026-12-03-refunds.md', source: 'report', file: '2026-12-03-refunds.md', path: '/state/projects/shop/reports/2026-12-03-refunds.md', key: 'k3', title: `Refunds ${HOSTILE}`, date: '2026-12-03', about: ['g1', 's1', 'GET /api/orders'], summary: 'Customers asked.', kind: 'md' },
];
const TEXTS = { 'd:guide.md': 'How to use it. A morning walk.', 'r:2026-12-02-morning-review.html': 'Morning. Two pull requests landed overnight.', 'r:2026-12-03-refunds.md': 'Customers asked for a review of refunds.' };
const PAYLOAD = {
  project: { name: 'shop', timeZone: 'America/Chicago', person: 'Todd' },
  today: '2026-12-04',
  plan: { goals: [{ id: 'g1', title: 'Customers see their refunds' }], steps: [{ id: 's1', goal: 'g1', title: 'List refunds' }], rulings: [] },
  approvals: [], blockers: [], progress: {}, events: [], prs: {},
  documents: DOCS, mapIds: { 'GET /api/orders': 'r:GET /api/orders' },
};

async function column({ docs = DOCS, failTexts = false, width, pdf = null } = {}) {
  const sections = { overview: [], item: [] };
  const revealed = [];
  const asked = [];
  const posts = [];
  const payload = { ...PAYLOAD, documents: docs };
  const win = loadUi(FILES, {
    hub: HUB, payload, ...(width ? { width } : {}),
    floorplan: { addPanelSection: (where, fn) => sections[where].push(fn), reveal: (id) => revealed.push(id) },
    fetch: (url, opts = {}) => {
      asked.push(url);
      if (opts.method === 'POST') { posts.push({ url, body: JSON.parse(opts.body) }); const ok = { ok: true }; return { ok: true, status: 200, json: async () => ok, text: async () => '{"ok":true}' }; }
      let out = payload;
      // a PDF: what the hub answers (pdf), or else a small one named after the report
      if (/[?&]as=pdf$/.test(url)) {
        return pdf || { ok: true, status: 200, headers: { get: (h) => (h.toLowerCase() === 'content-disposition' ? 'attachment; filename="2026-12-02-morning-review.pdf"' : 'application/pdf') }, blob: async () => new Blob(['%PDF-1.4'], { type: 'application/pdf' }) };
      }
      if (/\/documents$/.test(url) && failTexts) return { ok: false, status: 500, json: async () => ({ error: 'no' }), text: async () => '' };
      if (/\/documents$/.test(url)) out = { documents: docs.map((d) => ({ ...d, text: TEXTS[d.id] || '' })) };
      else if (/\/documents\//.test(url)) out = { title: 'Refunds', markdown: `# Refunds\n\nThe list of refunds shipped.\n\n${HOSTILE}\n\n\`\`\`\n<b>code</b>\n\`\`\`` };
      return { ok: true, status: 200, json: async () => out, text: async () => JSON.stringify(out) };
    },
  });
  await pause();
  return { win, H: win.FloorplanHub, col: win.FloorplanHub.slots.document, sections, revealed, asked, posts };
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

test('a full-text load that fails is tried again after a pause, not at once, and the column says titles still match', async () => {
  const { col, asked } = await column({ failTexts: true });
  const input = all(col).find((x) => x.tagName === 'INPUT');
  input.value = 'morning';
  input.dispatch('input');
  await pause(1000);
  const tries = asked.filter((u) => /\/documents$/.test(u)).length;
  assert.ok(tries >= 1 && tries <= 2, `${tries} loads in a second`);
  assert.match(textOf(col), /Full-text search could not load; titles and summaries still match/);
  // typing more does not ask again at once
  input.value = 'morning walk';
  input.dispatch('input');
  await pause(50);
  assert.equal(asked.filter((u) => /\/documents$/.test(u)).length, tries);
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

test('a Markdown document opens in the column at 18px through the viewer\'s md; selecting text offers Stage for Claude Code', async () => {
  const { win, H, col, posts } = await column();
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

  const add = buttons(col, 'Stage for Claude Code')[0];
  assert.ok(add, 'Stage for Claude Code is offered');
  assert.equal(add.disabled, true, 'disabled with nothing selected');
  assert.match(textOf(col), /Select some text in the document first/);
  win.getSelection = () => ({ toString: () => 'The list of refunds shipped.', rangeCount: 1, anchorNode: prose, focusNode: prose });
  prose.contains = () => true;
  prose.dispatch('mouseup'); // as a selection made with the mouse ends
  assert.equal(add.disabled, false, 'a selection in the document enables it');
  add.dispatch('click');
  await pause();
  const staged = posts.filter((x) => /\/staged\/add$/.test(x.url)).map((x) => x.body);
  assert.deepEqual(staged, [{ kind: 'passage', id: 'hub report 2026-12-03-refunds.md /state/projects/shop/reports/2026-12-03-refunds.md', label: 'The list of refunds shipped.' }], 'staged by the path Claude Code reads it at');
  const refOf = (docId, label) => H.lib.refOf({ kind: 'passage', id: H.lib.docRef(docId), label });
  assert.equal(refOf('r:2026-12-03-refunds.md', 'The list of refunds shipped.'), '[passage hub report 2026-12-03-refunds.md /state/projects/shop/reports/2026-12-03-refunds.md "The list of refunds shipped."]', 'a report passage names the report and its full path');
  const long = 'word '.repeat(100);
  assert.equal(refOf('d:guide.md', long), `[passage docs/guide.md "${long.trim().slice(0, 300)}"]`, 'a doc passage names its path in the project and carries up to 300 characters');
  assert.ok(refOf('r:2026-12-03-refunds.md', long).length <= 400, 'within what goes to Claude Code as one reference');
});

test('an HTML report opens in a sandboxed frame without same-origin; Stage for Claude Code says why it is off', async () => {
  const { col } = await column();
  all(col).find((x) => x.dataset && x.dataset.doc === 'r:2026-12-02-morning-review.html').dispatch('click');
  await pause();
  const frame = all(col).find((x) => x.tagName === 'IFRAME');
  assert.ok(frame, 'the report is in a frame');
  assert.equal(frame.getAttribute('sandbox'), 'allow-scripts');
  assert.equal(frame.src, '/hub/api/projects/shop/documents/r%3A2026-12-02-morning-review.html?key=abc123', 'opened by its own key, never the token');
  assert.match(textOf(col), /This report runs in a sealed frame: it cannot reach the hub, and a link it follows opens inside the frame\./);
  const add = buttons(col, 'Stage for Claude Code')[0];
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

test('the session is told both passage forms: a project doc by its path, a hub report by its full path', async () => {
  const { briefing } = await importFile(path.join(REPO, 'hub', 'lib', 'briefing.mjs'));
  const words = briefing({ ...PAYLOAD, project: { name: 'shop', root: '/shop' }, plan: { goals: [], steps: [], rulings: [] }, progress: {}, approvals: [], blockers: [] }, '/clone');
  assert.match(words, /\[passage docs\/<path> "\.\.\."\]/);
  assert.match(words, /\[passage hub report <file> <full path> "\.\.\."\]/);
});

test('a passage whose path cannot fit in one reference is not offered: Stage for Claude Code says why', async () => {
  const long = { id: 'd:' + 'a'.repeat(390) + '.md', source: 'docs', file: 'docs/' + 'a'.repeat(390) + '.md', path: 'docs/' + 'a'.repeat(390) + '.md', key: 'k9', title: 'Long name', date: '2026-12-04', about: [], summary: '', kind: 'md' };
  const { win, H, col } = await column({ docs: [...DOCS, long] });
  assert.equal(H.lib.refOf({ kind: 'passage', id: H.lib.docRef(long.id), label: 'some words' }), null, 'never cut short');
  all(col).find((x) => x.dataset && x.dataset.doc === long.id).dispatch('click');
  await pause();
  const prose = all(col).find((x) => x.classList.contains('hub-prose'));
  win.getSelection = () => ({ toString: () => 'The list of refunds shipped.', rangeCount: 1, anchorNode: prose, focusNode: prose });
  prose.contains = () => true;
  prose.dispatch('mouseup');
  const add = buttons(col, 'Stage for Claude Code')[0];
  assert.equal(add.disabled, true);
  assert.match(textOf(col), /This file's path is too long to send as a passage/);
});

// ---------- reports go in the hub (t39) ----------

test('each document says when its file was last written, as added', () => {
  const docs = byId(indexDocuments({ reportsDir, root }));
  const st = fs.statSync(path.join(reportsDir, '2026-12-03-refunds.md'));
  assert.equal(docs['r:2026-12-03-refunds.md'].added, new Date(st.mtimeMs).toISOString());
});

test('the briefing names the project\'s reports folder, and the tags a report carries', async () => {
  const { briefing } = await importFile(path.join(REPO, 'hub', 'lib', 'briefing.mjs'));
  const p = { ...PAYLOAD, project: { name: 'shop', root: '/shop' }, plan: { goals: [], steps: [], rulings: [] }, progress: {}, approvals: [], blockers: [] };
  const words = briefing(p, '/clone', { reports: "/state/projects/it's shop/reports" });
  assert.match(words, /Reports for the owner go in '\/state\/projects\/it'\\''s shop\/reports'/);
  assert.match(words, /hub:about/);
  assert.match(words, /hub:date/);
  assert.match(words, /hub:summary/);
  assert.match(words, /and nowhere else/);
  assert.ok(words.split('\n').find((l) => l.startsWith('Reports for the owner')).length < 260, 'the line is short: the plan needs the room');
  assert.ok(!/Reports for the owner/.test(briefing(p, '/clone')), 'no folder given, no line');
});

test('the column lists the five newest reports at the top, by when they were added', async () => {
  const reports = Array.from({ length: 7 }, (_, i) => ({ id: `r:2026-12-0${i + 1}-r${i}.md`, source: 'report', file: `2026-12-0${i + 1}-r${i}.md`, path: `/state/r${i}.md`, key: `k${i}`, title: `Report ${i}`, date: `2026-12-0${i + 1}`, about: [], summary: '', kind: 'md', added: `2026-12-09T0${i}:00:00.000Z` }));
  // r1 was written last, though its own date is older
  reports[1].added = '2026-12-09T12:00:00.000Z';
  const docs = [...reports, { ...DOCS[0], added: '2026-12-09T23:00:00.000Z' }];
  const { col, asked } = await column({ docs });
  const latest = all(col).find((x) => x.className === 'hub-latest');
  assert.ok(latest && !latest.hidden, 'the list is there');
  assert.match(textOf(latest), /Latest reports/);
  const rows = all(latest).filter((x) => x.tagName === 'BUTTON');
  assert.deepEqual(rows.map((x) => x.dataset.latest), ['r:2026-12-02-r1.md', 'r:2026-12-07-r6.md', 'r:2026-12-06-r5.md', 'r:2026-12-05-r4.md', 'r:2026-12-04-r3.md'], 'reports only, newest added first, five of them');
  assert.match(textOf(rows[0]), /Written 9 Dec 2026/, 'a row says when its file was written');
  assert.equal(rows[0].dataset.hubKind, 'file', 'a row can be staged, as in the list');
  rows[0].dispatch('click');
  await pause();
  assert.ok(asked.some((u) => u.endsWith('/documents/' + encodeURIComponent('r:2026-12-02-r1.md'))), 'a click opens the report');
});

test('with no reports the latest list is hidden', async () => {
  const { col } = await column({ docs: [DOCS[0]] });
  const latest = all(col).find((x) => x.className === 'hub-latest');
  assert.ok(!latest || latest.hidden);
});

// ---------- the report sheet over the map (t40) ----------

const HTML_ID = 'r:2026-12-02-morning-review.html';
const sheetOf = (win) => all(win.document.body).find((x) => String(x.className || '').split(' ').includes('hub-sheet'));
const barOf = (win) => all(win.document.body).find((x) => String(x.className || '').split(' ').includes('hub-sheetbar'));
const openIn = async (col, id) => { all(col).find((x) => x.dataset && x.dataset.doc === id).dispatch('click'); await pause(); };
async function sheetOpen() {
  const c = await column();
  await openIn(c.col, HTML_ID);
  buttons(c.col, 'Open over the map')[0].dispatch('click');
  await pause();
  return { ...c, sheet: sheetOf(c.win), bar: barOf(c.win) };
}

test('Open over the map is offered for an HTML report, not for a Markdown one', async () => {
  const { col } = await column();
  await openIn(col, 'r:2026-12-03-refunds.md');
  assert.equal(buttons(col, 'Open over the map').length, 0, 'a Markdown document stays in the column');
  await openIn(col, HTML_ID);
  assert.equal(buttons(col, 'Open over the map').length, 1);
});

// ---------- a report as a PDF (t64) ----------

test('Download PDF is offered beside an HTML report in the column, over the map and in Details, never for Markdown', async () => {
  const docs = DOCS.map((d) => (d.id === HTML_ID ? { ...d, about: ['g1'] } : { ...d, about: ['g1'] }));
  const { col, win, sections } = await column({ docs });
  await openIn(col, 'r:2026-12-03-refunds.md');
  assert.equal(buttons(col, 'Download PDF').length, 0, 'not for a Markdown document');
  await openIn(col, HTML_ID);
  assert.equal(buttons(col, 'Download PDF').length, 1, 'in the column\'s header');
  buttons(col, 'Open over the map')[0].dispatch('click');
  await pause();
  assert.equal(buttons(sheetOf(win), 'Download PDF').length, 1, 'in the sheet over the map');
  win.FloorplanHub.selection = { kind: 'goal', id: 'g1' };
  const box = win.document.createElement('div');
  sections.item[0](null).bind(box);
  assert.equal(buttons(box, 'Download PDF').length, 1, 'in Details, beside the HTML report only');
});

test('Download PDF asks the hub with its token and saves the file under the name the hub gives', async () => {
  const { col, win } = await column();
  await openIn(col, HTML_ID);
  const before = win.__fetches.length;
  const btn = buttons(col, 'Download PDF')[0];
  btn.dispatch('click');
  btn.dispatch('click');
  await pause();
  const asked = win.__fetches.slice(before).filter((f) => /as=pdf/.test(f.url));
  assert.equal(asked.length, 1, 'one request for a double click');
  assert.equal(asked[0].url, '/hub/api/projects/shop/documents/' + encodeURIComponent(HTML_ID) + '?as=pdf');
  assert.equal(asked[0].headers['x-hub-token'], 'tok', 'the token goes in the header, never the address');
  const link = all(win.document.body).find((x) => x.tagName === 'A' && x.download);
  assert.ok(link, 'a download link');
  assert.equal(link.download, '2026-12-02-morning-review.pdf');
  assert.match(String(link.href), /^blob:/);
  assert.equal(link.clicks, 1, 'the download starts');
  assert.equal(buttons(col, 'Download PDF')[0].getAttribute('aria-disabled'), 'false', 'ready again');
});

test('a second Download PDF for the same report, while one is being made, says so and asks nothing', async () => {
  let release;
  const held = new Promise((r) => { release = r; });
  const pdf = { ok: true, status: 200, headers: { get: () => 'attachment; filename="x.pdf"' }, blob: async () => { await held; return new Blob(['%PDF-1.4'], { type: 'application/pdf' }); } };
  const docs = DOCS.map((d) => ({ ...d, about: ['g1'] }));
  const { col, win, sections } = await column({ docs, pdf });
  await openIn(col, HTML_ID);
  const first = buttons(col, 'Download PDF')[0];
  first.dispatch('click');
  await pause();
  // the keyboard stays on the button: it says it is busy without being disabled
  assert.equal(first.getAttribute('aria-disabled'), 'true');
  assert.notEqual(first.disabled, true);
  win.FloorplanHub.selection = { kind: 'goal', id: 'g1' };
  const box = win.document.createElement('div');
  sections.item[0](null).bind(box);
  const before = win.__fetches.filter((f) => /as=pdf/.test(f.url)).length;
  buttons(box, 'Download PDF')[0].dispatch('click');
  await pause();
  assert.equal(win.__fetches.filter((f) => /as=pdf/.test(f.url)).length, before, 'no second request');
  assert.match(textOf(box), /Already making this PDF/);
  release();
  await pause();
  assert.equal(first.getAttribute('aria-disabled'), 'false');
});

test('a PDF the hub cannot make says why beside the button', async () => {
  const words = 'The hub found no Chromium or Chrome on this computer, so it cannot make a PDF.';
  const { col } = await column({ pdf: { ok: false, status: 501, headers: { get: () => 'application/json' }, json: async () => ({ error: words }) } });
  await openIn(col, HTML_ID);
  buttons(col, 'Download PDF')[0].dispatch('click');
  await pause();
  assert.ok(textOf(col).includes(words), 'the hub\'s words are shown');
});

test('the sheet shows the report centred over the map, in the sealed frame opened by its own key', async () => {
  const { sheet, H } = await sheetOpen();
  assert.ok(sheet && !sheet.hidden, 'the sheet is open');
  const frames = all(sheet).filter((x) => x.tagName === 'IFRAME');
  assert.equal(frames.length, 1);
  assert.equal(frames[0].getAttribute('sandbox'), 'allow-scripts', 'scripts but no same-origin');
  assert.equal(frames[0].src, '/hub/api/projects/shop/documents/' + encodeURIComponent(HTML_ID) + '?key=abc123');
  assert.ok(!frames[0].src.includes('tok'), 'never the hub\'s token');
  assert.match(textOf(sheet), /Morning review, 2 December/);
  const m = H.lib.lastLayout().columns.find((c) => c.id === 'map');
  const w = Math.min(1600, Math.round(m.width * 0.9));
  assert.equal(sheet.style.width, w + 'px', 'about 90% of the map, at most 1600 px');
  assert.equal(sheet.style.left, Math.round(m.left + (m.width - w) / 2) + 'px', 'centred over the map');
  assert.equal(sheet.style.height, Math.round(1440 * 0.88) + 'px', '88% of the window');
});

test('Minimise keeps the report and shows a bar; the bar brings it back; Close removes it', async () => {
  const { sheet, bar } = await sheetOpen();
  const frame = all(sheet).find((x) => x.tagName === 'IFRAME');
  buttons(sheet, 'Minimise')[0].dispatch('click');
  assert.ok(sheet.classList.contains('hub-min'), 'minimised');
  assert.ok(bar && !bar.hidden, 'the bar shows');
  assert.match(textOf(bar), /Morning review, 2 December/);
  assert.ok(all(sheet).includes(frame), 'the frame is kept, not reloaded');
  bar.dispatch('click');
  assert.ok(!sheet.classList.contains('hub-min') && bar.hidden, 'back where it was');
  assert.ok(all(sheet).includes(frame), 'the same frame');
  buttons(sheet, 'Close')[0].dispatch('click');
  assert.ok(sheet.hidden && bar.hidden, 'closed');
  assert.ok(!all(sheet).some((x) => x.tagName === 'IFRAME'), 'the frame is gone');
});

test('a changed report is read again in the sheet; a report that goes away closes it', async () => {
  const { win, sheet } = await sheetOpen();
  const first = all(sheet).find((x) => x.tagName === 'IFRAME');
  const changed = DOCS.map((d) => (d.id === HTML_ID ? { ...d, rev: 'r2', key: 'def456' } : d));
  win.__events[0].emit('plan', { ...PAYLOAD, documents: changed });
  await pause();
  const now = all(sheet).find((x) => x.tagName === 'IFRAME');
  assert.ok(now && now !== first, 'a new frame');
  assert.match(now.src, /\?key=def456$/);
  win.__events[0].emit('plan', { ...PAYLOAD, documents: DOCS.filter((d) => d.id !== HTML_ID) });
  await pause();
  assert.ok(sheet.hidden, 'the sheet closes when its report is gone');
});

test('Details offers Open over the map beside an HTML report about the selected goal', async () => {
  const docs = DOCS.map((d) => (d.id === HTML_ID ? { ...d, about: ['g1'] } : d));
  const { win, sections } = await column({ docs });
  win.FloorplanHub.selection = { kind: 'goal', id: 'g1' };
  const box = win.document.createElement('div');
  sections.item[0](null).bind(box);
  const open = buttons(box, 'Open over the map');
  assert.equal(open.length, 1, 'beside the HTML report only, not the Markdown one');
  open[0].dispatch('click');
  await pause();
  assert.ok(sheetOf(win) && !sheetOf(win).hidden, 'the sheet opens');
});

test('the sheet and its bar stay hidden until a report is opened, under the palette and above the panes', async () => {
  const { win } = await column();
  // the fake page applies no CSS: the rules themselves are checked
  const css = all(win.document.head).filter((x) => x.tagName === 'STYLE').map((x) => x.textContent).join('\n');
  assert.match(css, /\.hub-sheet\[hidden\][^{]*\.hub-sheetbar\[hidden\]\s*\{\s*display:\s*none/, 'a hidden sheet or bar is not shown (its own display: flex would win over the browser\'s rule)');
  const z = [...css.matchAll(/\.hub-sheet(?:bar)?\s*\{[^}]*z-index:\s*(\d+)/g)].map((m) => Number(m[1]));
  assert.equal(z.length, 2);
  assert.ok(z.every((n) => n > 10 && n < 30), `z-index ${z}: above the panes and header (10), under menus (30) and the palette (40)`);
  assert.ok(sheetOf(win).hidden && barOf(win).hidden);
});

test('opening the report already in the sheet keeps it; Close gives focus back to the button that opened it', async () => {
  const { col, sheet } = await sheetOpen();
  const frame = all(sheet).find((x) => x.tagName === 'IFRAME');
  buttons(sheet, 'Minimise')[0].dispatch('click');
  const again = buttons(col, 'Open over the map')[0];
  again.focus();
  again.dispatch('click');
  assert.ok(!sheet.classList.contains('hub-min'), 'brought back');
  assert.equal(all(sheet).find((x) => x.tagName === 'IFRAME'), frame, 'not read again: its place is kept');
  buttons(sheet, 'Close')[0].dispatch('click');
  assert.ok(again.focused, 'focus goes back where it came from');
});

test('the sheet is named by its report, and the bar sits above the timeline', async () => {
  const { win, sheet, bar, H } = await sheetOpen();
  const title = all(sheet).find((x) => x.tagName === 'H2');
  assert.ok(title.id, 'the title has an id');
  assert.equal(sheet.getAttribute('aria-labelledby'), title.id);
  const st = H.lib.lastLayout().stage;
  assert.equal(bar.style.bottom, Math.round(win.innerHeight - (st.top + st.height) + 12) + 'px', 'over the map, clear of the strip below it');
});

test('Close gives focus to the column\'s Open button even after the header was drawn again', async () => {
  const { win, col } = await column();
  await openIn(col, HTML_ID);
  const first = buttons(col, 'Open over the map')[0];
  first.focus();
  first.dispatch('click');
  await pause();
  // an update draws the open report's header again: a new button takes the old one's place
  win.__events[0].emit('plan', { ...PAYLOAD, today: '2026-12-05' });
  await pause();
  const now = buttons(col, 'Open over the map')[0];
  assert.notEqual(now, first, 'the header was drawn again');
  buttons(sheetOf(win), 'Close')[0].dispatch('click');
  assert.ok(now.focused, 'focus goes to the button that is there now');
});

test('a report that goes away closes the sheet without moving focus from where the owner is typing', async () => {
  const docs = DOCS.map((d) => (d.id === HTML_ID ? { ...d, about: ['g1'] } : d));
  const { win, col, sections } = await column({ docs });
  win.FloorplanHub.selection = { kind: 'goal', id: 'g1' };
  const box = win.document.createElement('div');
  sections.item[0](null).bind(box);
  const fromDetails = buttons(box, 'Open over the map')[0];
  fromDetails.focus();
  fromDetails.dispatch('click');
  await pause();
  buttons(sheetOf(win), 'Minimise')[0].dispatch('click');
  const search = all(col).find((x) => x.tagName === 'INPUT');
  search.focus();
  win.__events[0].emit('plan', { ...PAYLOAD, documents: docs.filter((d) => d.id !== HTML_ID) });
  await pause();
  assert.ok(sheetOf(win).hidden, 'closed');
  assert.ok(search.focused && !fromDetails.focused, 'the search keeps the focus');
});

test('with the column\'s report closed, Close in the sheet gives focus to the search', async () => {
  const { col, sheet } = await sheetOpen();
  const old = buttons(col, 'Open over the map')[0];
  buttons(col, 'Close')[0].dispatch('click'); // the column's own Close
  buttons(sheet, 'Close')[0].dispatch('click');
  const search = all(col).find((x) => x.tagName === 'INPUT');
  assert.ok(search.focused && !old.focused, 'the search, not a button in a hidden view');
});

test('with the Document column folded, Close in the sheet gives focus to its rail', async () => {
  const { win, col, sheet } = await sheetOpen();
  const page = all(win.document.body);
  page.find((x) => x.tagName === 'BUTTON' && x.getAttribute('aria-label') === 'Fold Document').dispatch('click');
  buttons(sheet, 'Close')[0].dispatch('click');
  const rail = all(win.document.body).find((x) => x.tagName === 'BUTTON' && x.getAttribute('aria-label') === 'Open Document');
  assert.ok(rail && !rail.hidden, 'the column is folded to its rail');
  assert.ok(rail.focused, 'focus goes to the rail, the visible way back to the column');
  assert.ok(!buttons(col, 'Open over the map')[0].focused);
});

test('opened from Details, with Details folded, Close in the sheet gives focus to its rail', async () => {
  const docs = DOCS.map((d) => (d.id === HTML_ID ? { ...d, about: ['g1'] } : d));
  const { win, sections } = await column({ docs });
  win.FloorplanHub.selection = { kind: 'goal', id: 'g1' };
  const box = win.document.createElement('div');
  sections.item[0](null).bind(box);
  const fromDetails = buttons(box, 'Open over the map')[0];
  fromDetails.focus();
  fromDetails.dispatch('click');
  await pause();
  all(win.document.body).find((x) => x.tagName === 'BUTTON' && x.getAttribute('aria-label') === 'Fold Details').dispatch('click');
  buttons(sheetOf(win), 'Close')[0].dispatch('click');
  const rail = all(win.document.body).find((x) => x.tagName === 'BUTTON' && x.getAttribute('aria-label') === 'Open Details');
  assert.ok(rail && !rail.hidden && rail.focused, 'the rail, the visible way back');
});

test('on a laptop, after switching away from Documents, Close in the sheet gives focus to the Documents switch', async () => {
  const { win, col } = await column({ width: 1280 });
  const page = () => all(win.document.body);
  const view = (word) => page().find((x) => x.tagName === 'BUTTON' && x.textContent === word && x.getAttribute('aria-pressed') !== null);
  assert.ok(view('Documents'), 'the laptop layout has its switch');
  view('Documents').dispatch('click');
  await openIn(col, HTML_ID);
  buttons(col, 'Open over the map')[0].dispatch('click');
  await pause();
  view('Map').dispatch('click');
  buttons(sheetOf(win), 'Close')[0].dispatch('click');
  assert.ok(view('Documents').focused, 'the visible way back to the report');
});

test('opened from Details, Close in the sheet gives focus to the Details button drawn since', async () => {
  const docs = DOCS.map((d) => (d.id === HTML_ID ? { ...d, about: ['g1'] } : d));
  const { win, sections } = await column({ docs });
  win.FloorplanHub.selection = { kind: 'goal', id: 'g1' };
  const box = win.document.createElement('div');
  sections.item[0](null).bind(box);
  const first = buttons(box, 'Open over the map')[0];
  first.focus();
  first.dispatch('click');
  await pause();
  // an update draws Details again
  const again = win.document.createElement('div');
  sections.item[0](null).bind(again);
  const now = buttons(again, 'Open over the map')[0];
  buttons(sheetOf(win), 'Close')[0].dispatch('click');
  assert.ok(now.focused && !first.focused, 'the button there now');
});

test('opened from Details, with the report gone from Details since, Close gives focus to the Details column', async () => {
  const docs = DOCS.map((d) => (d.id === HTML_ID ? { ...d, about: ['g1'] } : d));
  const { win, sections, H } = await column({ docs });
  win.FloorplanHub.selection = { kind: 'goal', id: 'g1' };
  const box = win.document.createElement('div');
  sections.item[0](null).bind(box);
  buttons(box, 'Open over the map')[0].dispatch('click');
  await pause();
  // another goal is selected: Details no longer lists the report
  win.FloorplanHub.selection = { kind: 'goal', id: 'g2' };
  const again = win.document.createElement('div');
  sections.item[0](null).bind(again);
  assert.equal(buttons(again, 'Open over the map').length, 0);
  buttons(sheetOf(win), 'Close')[0].dispatch('click');
  const pane = H.lib.body('details');
  assert.ok(pane && pane.focused, 'the Details column itself, still on the page');
  assert.equal(pane.getAttribute('tabindex'), '-1', 'focusable without joining the tab order');
});

const COPY = { id: 's:x-design-0123abcd.md', source: 'shared', file: 'x-design-0123abcd.md', path: '/state/projects/shop/shared/x-design-0123abcd.md', key: 'k9', title: 'X design', date: '2026-12-09', about: [], summary: 'The design.', kind: 'md', added: '2026-12-09T20:00:00.000Z', share: { source: 'docs/specs/x-design.md', repo: 'acme/shop', number: 7, step: 't4', at: '2026-12-09T20:00:00.000Z' } };
const proposedOf = (col) => all(col).find((x) => x.tagName === 'SECTION' && x.getAttribute('aria-label') === 'Proposed');

test('shared copies show under Proposed at the top, naming the pull request, step and source; none, no group', async () => {
  const plain = await column();
  assert.ok(!proposedOf(plain.col) || proposedOf(plain.col).hidden, 'no copies, no Proposed');
  const { col } = await column({ docs: [...DOCS, COPY] });
  const group = proposedOf(col);
  assert.ok(group && !group.hidden);
  assert.ok(all(col).indexOf(group) < all(col).findIndex((x) => x.getAttribute && x.getAttribute('aria-label') === 'Latest reports'), 'above Latest reports');
  const row = all(group).find((x) => x.tagName === 'BUTTON');
  assert.match(textOf(row), /X design/);
  assert.match(textOf(row), /PR 7 · t4 · docs\/specs\/x-design\.md/);
  assert.match(textOf(row), /docs\/specs\/x-design\.md · shared \S/, 'when it was shared');
  assert.ok(!all(col).filter((x) => x.dataset && x.dataset.latest).some((x) => x.dataset.latest === COPY.id), 'a copy is not a latest report');
  const item = all(col).find((x) => x.dataset && x.dataset.doc === COPY.id);
  assert.match(textOf(item), /Proposed/, 'marked in the list');
});

test('an open shared copy says it is a reading copy of a file on a branch, with its pull request linked', async () => {
  const { col } = await column({ docs: [...DOCS, COPY] });
  await openIn(col, COPY.id);
  const link = all(col).find((x) => x.tagName === 'A' && /pull request 7/.test(x.textContent));
  assert.ok(link, 'the pull request is linked');
  assert.equal(link.getAttribute('href'), 'https://github.com/acme/shop/pull/7');
  assert.equal(link.getAttribute('rel'), 'noopener noreferrer');
  const line = all(col).find((x) => x.tagName === 'P' && x.children.includes(link));
  assert.match(textOf(line), /reading copy of docs\/specs\/x-design\.md/);
  assert.match(textOf(line), /merged or closed/);
});

// step t60: Details and Document read as large as Goals (the owner reads in large type on a wide screen)
const UI_DIR = path.join(REPO, 'skills', 'floorplan', 'assets', 'ui');
const sizesIn = (text) => [...text.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]));

test('the Document column sets no text under 16px (step t60)', () => {
  const sizes = sizesIn(fs.readFileSync(path.join(UI_DIR, '76-hub-documents.js'), 'utf8'));
  assert.ok(sizes.length > 10, 'the column has its sizes');
  assert.deepEqual(sizes.filter((s) => s < 16), [], 'every size is 16px or more');
});

test('in the hub, Details reads at 16px or more: the moved panel is zoomed past the map\'s smallest text (step t60)', () => {
  const layout = fs.readFileSync(path.join(UI_DIR, '71-hub-layout.js'), 'utf8');
  const rule = /body\.panel-moved #panel\s*\{[^}]*zoom:\s*(\d+(?:\.\d+)?)/.exec(layout);
  assert.ok(rule, 'the hub zooms the map\'s panel where it moved into Details');
  const zoom = Number(rule[1]);
  // the map's own text: the viewer and its extensions (ui files before the hub's 7x); the standalone map is unchanged
  const mapCss = [fs.readFileSync(path.join(REPO, 'skills', 'floorplan', 'assets', 'viewer.html'), 'utf8'),
    ...fs.readdirSync(UI_DIR).filter((f) => /^[0-6]\d-.*\.js$/.test(f)).map((f) => fs.readFileSync(path.join(UI_DIR, f), 'utf8'))].join('\n');
  const smallest = Math.min(...sizesIn(mapCss));
  assert.ok(smallest * zoom >= 16, `the smallest map text, ${smallest}px, reads at ${(smallest * zoom).toFixed(1)}px`);
  // the hub's own details (a goal, a step, a document) are drawn into the same panel
  const goals = fs.readFileSync(path.join(UI_DIR, '74-hub-goals.js'), 'utf8');
  const detailSizes = [...goals.matchAll(/\.hub-details[^{]*\{[^}]*font-size:\s*(\d+)px/g)].map((m) => Number(m[1]));
  assert.ok(detailSizes.length > 0 && Math.min(...detailSizes) * zoom >= 16, `the hub's details read at 16px or more: ${detailSizes.join(', ')}`);
  assert.ok(!/\bzoom:/.test(fs.readFileSync(path.join(REPO, 'skills', 'floorplan', 'assets', 'viewer.html'), 'utf8').match(/#panel[^{]*\{[^}]*/g).join('')), 'the standalone map\'s panel is not zoomed');
});
