// One function makes the map page (scripts/lib/page.mjs): the build writes what it returns, and the hub can make
// the same page from an empty map for a project that has none yet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SKILL, shopApp, scanAndBuild, readGraph, readJson, mapPath, cleanup } from './helpers.mjs';
import { renderPage, emptyGraph, pageStamp } from '../skills/floorplan/scripts/lib/page.mjs';
import { withPolicy } from '../skills/floorplan/assets/page-safety.mjs';

test("the build's map page is exactly what renderPage makes from its graph", () => {
  const root = shopApp();
  try {
    scanAndBuild(root);
    const graph = readGraph(root);
    const name = readJson(mapPath(root, 'architecture.json')).project.name;
    const written = fs.readFileSync(mapPath(root, 'index.html'), 'utf8');
    assert.ok(written === withPolicy(renderPage(graph, { title: `${name} map` }), 'local'), 'index.html differs from renderPage');
  } finally { cleanup(root); }
});

test('every page carries the stamp of the page code it was made with', () => {
  const stamp = pageStamp();
  assert.match(stamp, /^[0-9a-f]{64}$/);
  const tag = `<meta name="floorplan-page" content="${stamp}">`;
  assert.ok(renderPage(emptyGraph('Shop', '/x'), { title: 'Shop' }).includes(tag), 'the empty page');
  const root = shopApp();
  try {
    scanAndBuild(root);
    assert.ok(fs.readFileSync(mapPath(root, 'index.html'), 'utf8').includes(tag), "the build's page");
  } finally { cleanup(root); }
});

test('the empty map page has every ui file, the empty mark, and no placeholder left', () => {
  const html = renderPage(emptyGraph('Shop', '/x'), { title: 'Shop' });
  const ui = fs.readdirSync(path.join(SKILL, 'assets', 'ui')).filter((n) => n.endsWith('.js'));
  assert.ok(ui.length > 0);
  for (const n of ui) assert.ok(html.includes(`/* ui/${n} */`), n);
  assert.ok(html.includes('"empty":true'));
  assert.ok(!html.includes('__FLOORPLAN_'), 'a placeholder is left');
  assert.ok(html.includes('<title>Shop</title>'));
  // the viewer sets the tab's title as it starts: an empty map keeps saying there is no map yet
  assert.match(html, /document\.title = revealHidden\(G\.meta\.empty \? `\$\{G\.project\.name\}: no map yet` : `\$\{G\.project\.name\} map`\)/);
});

test('the empty graph has nothing on it, and names the project and its folder', () => {
  const g = emptyGraph('Shop', '/x');
  assert.equal(g.project.name, 'Shop');
  assert.equal(g.meta.root, '/x');
  assert.equal(g.meta.empty, true);
  for (const k of ['nodes', 'files', 'routes', 'links', 'flows', 'tour', 'screens']) assert.deepEqual(g[k], [], k);
  assert.equal(g.health, undefined);
});

test("an add-on's menu items appear in a card's right-click menu, after Show details", async () => {
  const vm = await import('node:vm');
  const viewer = fs.readFileSync(path.join(SKILL, 'assets', 'viewer.html'), 'utf8');
  const itemMenu = /^function itemMenu\(id\) \{[\s\S]*?^\}$/m.exec(viewer);
  assert.ok(itemMenu, 'viewer.html has itemMenu');
  assert.match(viewer, /addMenuItem\(build\) \{ if \(typeof build === 'function'\) ext\.menu\.push\(build\); \},/, 'window.Floorplan.addMenuItem keeps what it is given');
  const seen = [];
  const ext = { menu: [
    (id, info) => { seen.push([id, info.type]); return { label: 'Stage for Claude Code', icon: 'spark', run() {} }; },
    () => null,
    () => { throw new Error('a broken add-on'); },
  ] };
  const ctx = {
    ext, console: { error() {} }, state: { container: null }, HOST_ASK: false,
    info: () => ({ type: 'file', name: 'a.js', path: 'src/a.js', f: { p: 'src/a.js' } }),
    connEntity: (x) => x, drillable: () => false, editorUrl: () => null,
  };
  const items = vm.runInNewContext(`${itemMenu[0]}; itemMenu('f:src/a.js')`, ctx);
  const labels = JSON.parse(JSON.stringify(items.filter(Boolean).map((x) => (x === '-' ? '-' : x.title || x.label))));
  assert.deepEqual(labels.slice(0, 4), ['a.js', 'Show details', 'Stage for Claude Code', '-']);
  assert.deepEqual(seen, [['f:src/a.js', 'file']]);
});
