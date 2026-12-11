// A project's page carries the page code it was built with. The hub makes it again from its graph.json before it
// serves it, when that code is not the hub's own (t35): no program runs, and only index.html changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { shopApp, scanAndBuild, cleanup, REPO, importFile, mapPath, readGraph } from './helpers.mjs';
import { withHub } from './hub-helpers.mjs';

const maps = await importFile(path.join(REPO, 'hub', 'lib', 'maps.mjs'));
const { renderPage, pageStamp } = await importFile(path.join(REPO, 'skills', 'floorplan', 'scripts', 'lib', 'page.mjs'));
const { withPolicy } = await importFile(path.join(REPO, 'skills', 'floorplan', 'assets', 'page-safety.mjs'));

const STAMP = /<meta name="floorplan-page" content="[0-9a-f]{64}">\n?/;
/** The project's page as an older build left it: no stamp, or another one. */
function age(root, stamp) {
  const file = mapPath(root, 'index.html');
  const html = fs.readFileSync(file, 'utf8');
  assert.match(html, STAMP);
  fs.writeFileSync(file, html.replace(STAMP, stamp ? `<meta name="floorplan-page" content="${stamp}">\n` : '').replace('</body>', '<!-- old page code --></body>'));
}
const expected = (root) => { const g = readGraph(root); return withPolicy(renderPage(g, { title: `${g.project.name} map` }), 'local'); };

test('a page with no stamp, or another, is made again from graph.json: exactly what the build writes', () => {
  const root = shopApp();
  try {
    scanAndBuild(root);
    const graph = fs.readFileSync(mapPath(root, 'graph.json'), 'utf8');
    for (const stamp of [null, 'a'.repeat(64)]) {
      age(root, stamp);
      assert.equal(maps.freshenPage(root), 'rebuilt');
      const html = fs.readFileSync(mapPath(root, 'index.html'), 'utf8');
      assert.ok(html === expected(root), 'the page is what renderPage makes');
      assert.ok(html.includes(`<meta name="floorplan-page" content="${pageStamp()}">`));
      assert.equal(fs.readFileSync(mapPath(root, 'graph.json'), 'utf8'), graph, 'the graph is left as it was');
    }
  } finally { cleanup(root); }
});

test('a page with the current stamp is left alone', () => {
  const root = shopApp();
  try {
    scanAndBuild(root);
    const file = mapPath(root, 'index.html');
    fs.appendFileSync(file, '<!-- mine -->');
    const before = fs.statSync(file);
    assert.equal(maps.freshenPage(root), 'current');
    assert.ok(fs.readFileSync(file, 'utf8').endsWith('<!-- mine -->'));
    assert.equal(fs.statSync(file).mtimeMs, before.mtimeMs);
  } finally { cleanup(root); }
});

test('a graph.json that cannot be read leaves the old page, and says why', () => {
  const root = shopApp();
  try {
    scanAndBuild(root);
    age(root, null);
    const old = fs.readFileSync(mapPath(root, 'index.html'), 'utf8');
    fs.writeFileSync(mapPath(root, 'graph.json'), '{ not json');
    const notes = [];
    assert.equal(maps.freshenPage(root, (l) => notes.push(l)), 'failed');
    assert.equal(fs.readFileSync(mapPath(root, 'index.html'), 'utf8'), old);
    assert.equal(notes.length, 1);
    assert.match(notes[0], /could not be made again/);
  } finally { cleanup(root); }
});

test('a map folder that is a link is never written through', { skip: process.platform === 'win32' && 'links need extra rights on Windows' }, () => {
  const root = shopApp();
  const elsewhere = fs.mkdtempSync(path.join(path.dirname(root), 'hub-elsewhere-'));
  try {
    scanAndBuild(root);
    age(root, null);
    const dir = mapPath(root, '');
    for (const f of ['graph.json', 'index.html']) fs.copyFileSync(path.join(dir, f), path.join(elsewhere, f));
    fs.rmSync(dir, { recursive: true, force: true });
    fs.symlinkSync(elsewhere, dir.replace(/[\\/]$/, ''), 'dir');
    const old = fs.readFileSync(path.join(elsewhere, 'index.html'), 'utf8');
    const notes = [];
    assert.equal(maps.freshenPage(root, (l) => notes.push(l)), 'failed');
    assert.equal(fs.readFileSync(path.join(elsewhere, 'index.html'), 'utf8'), old, 'the link\'s target is untouched');
    assert.match(notes[0], /link/);
  } finally { cleanup(root); cleanup(elsewhere); }
});

test('the hub serves a project page made again with its own page code', async () => {
  const root = shopApp();
  try {
    scanAndBuild(root);
    age(root, null);
    await withHub(async (hub) => {
      const page = await (await fetch(hub.url + '/p/shop/')).text();
      assert.ok(page.includes(`<meta name="floorplan-page" content="${pageStamp()}">`), 'served with the current stamp');
      assert.doesNotMatch(page, /old page code/);
    }, { projects: [{ name: 'shop', root }] });
  } finally { cleanup(root); }
});

test('a graph.json without the parts the viewer reads leaves the old page', () => {
  const root = shopApp();
  try {
    scanAndBuild(root);
    age(root, null);
    const old = fs.readFileSync(mapPath(root, 'index.html'), 'utf8');
    for (const bad of ['{}', '[]', '{"meta":{},"nodes":"x","files":[]}']) {
      fs.writeFileSync(mapPath(root, 'graph.json'), bad);
      const notes = [];
      assert.equal(maps.freshenPage(root, (l) => notes.push(l)), 'failed', bad);
      assert.equal(fs.readFileSync(mapPath(root, 'index.html'), 'utf8'), old, bad);
      assert.match(notes.join('\n'), /graph\.json is not a map/);
    }
  } finally { cleanup(root); }
});

test('a page whose map is not graph.json\'s (a refresh that lost a race with a build) is made again', () => {
  const root = shopApp();
  try {
    scanAndBuild(root);
    // the page carries this hub's code, but the graph beside it has moved on since it was made
    const g = readGraph(root);
    g.project.summary = 'A newer build said this.';
    fs.writeFileSync(mapPath(root, 'graph.json'), JSON.stringify(g, null, 2));
    assert.equal(maps.freshenPage(root), 'rebuilt');
    assert.ok(fs.readFileSync(mapPath(root, 'index.html'), 'utf8').includes('A newer build said this.'));
    assert.equal(maps.freshenPage(root), 'current', 'and then it is current');
  } finally { cleanup(root); }
});

test('a page written before a retry fails is reported as made again, not as the old page kept', () => {
  const root = shopApp();
  const rename = fs.renameSync;
  try {
    scanAndBuild(root);
    age(root, null);
    // a build replaces graph.json right after the hub writes the page, and its file is not readable yet
    fs.renameSync = (from, to) => { rename(from, to); if (String(to).endsWith('index.html')) fs.writeFileSync(mapPath(root, 'graph.json'), '{ half'); };
    const notes = [];
    const r = maps.freshenPage(root, (l) => notes.push(l));
    fs.renameSync = rename;
    assert.equal(r, 'rebuilt');
    assert.match(notes.join('\n'), /was made again from an earlier graph\.json, then/);
    assert.ok(!/old one/.test(notes.join('\n')));
  } finally { fs.renameSync = rename; cleanup(root); }
});

test('a retry compares against the page the hub just wrote, not the one it first read', () => {
  const root = shopApp();
  const rename = fs.renameSync;
  try {
    scanAndBuild(root);
    // the page shows G0; graph.json moves to G1, and goes back to G0 right after the hub writes a page from G1
    const g0 = fs.readFileSync(mapPath(root, 'graph.json'), 'utf8');
    const g1 = readGraph(root); g1.project.summary = 'Only G1 says this.';
    fs.writeFileSync(mapPath(root, 'graph.json'), JSON.stringify(g1));
    let once = true;
    fs.renameSync = (from, to) => { rename(from, to); if (once && String(to).endsWith('index.html')) { once = false; fs.writeFileSync(mapPath(root, 'graph.json'), g0); } };
    const r = maps.freshenPage(root, () => {});
    fs.renameSync = rename;
    assert.equal(r, 'rebuilt');
    assert.ok(!fs.readFileSync(mapPath(root, 'index.html'), 'utf8').includes('Only G1 says this.'), 'the page shows G0 again, as graph.json does');
    assert.equal(maps.freshenPage(root, () => {}), 'current');
  } finally { fs.renameSync = rename; cleanup(root); }
});
