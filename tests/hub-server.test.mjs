// The hub server (hub/server.mjs): one address on this machine for every project, each project's map
// forwarded under /p/<project>/, its plan as live events, and a page key that never reaches the disk.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { shopApp, scanAndBuild, cleanup, REPO, importFile, MAP_DIR, mapPath } from './helpers.mjs';
import { withHub, loadUi, fakePrograms, POSIX_ONLY } from './hub-helpers.mjs';

const { askQuestion } = await importFile(path.join(REPO, 'hub', 'lib', 'record.mjs'));
const maps = await importFile(path.join(REPO, 'hub', 'lib', 'maps.mjs'));
const stateLib = await importFile(path.join(REPO, 'hub', 'lib', 'state.mjs'));
const { scriptHash, scriptBlocks } = await importFile(path.join(REPO, 'skills', 'floorplan', 'assets', 'page-safety.mjs'));

let root, empty;
before(() => {
  root = shopApp();
  scanAndBuild(root);
  empty = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-empty-'));
});
after(() => { cleanup(root); cleanup(empty); });

const projects = () => [{ name: 'shop', root }, { name: 'blank', root: empty }];

/** A request with a Host header of our choosing, as a site that rebinds its domain to 127.0.0.1 would send. */
const asHost = (url, host, p, headers = {}) => new Promise((resolve, reject) => {
  const u = new URL(url + p);
  http.get({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, headers: { host, ...headers } }, (r) => { r.resume(); resolve(r.statusCode); }).on('error', reject);
});

/** Opens an events stream. next(want, ms) resolves with the data of the next event, after the call, for which want(event, data) is true. */
function openEvents(url) {
  const seen = [];
  let waiter = null, failed = null, buf = '';
  const check = () => {
    if (!waiter) return;
    if (failed) { waiter.reject(failed); waiter = null; return; }
    const i = seen.findIndex((x) => waiter.want(x.event, x.data));
    if (i >= 0) { const { data } = seen[i]; seen.splice(0, i + 1); clearTimeout(waiter.timer); waiter.resolve(data); waiter = null; }
  };
  const req = http.get(url, (res) => {
    if (res.statusCode !== 200) { res.resume(); failed = new Error(`events answered ${res.statusCode}`); check(); return; }
    res.setEncoding('utf8');
    res.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const event = /^event: (.*)$/m.exec(block)?.[1];
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (event && data) seen.push({ event, data: JSON.parse(data) });
      }
      check();
    });
  });
  req.on('error', () => {});
  return {
    next(want, ms) {
      seen.length = 0;
      return new Promise((resolve, reject) => {
        waiter = { want, resolve, reject, timer: setTimeout(() => { waiter = null; reject(new Error(`no matching event within ${ms} ms`)); }, ms) };
        check();
      });
    },
    // the first event, sent when the stream opens
    first(ms) {
      return new Promise((resolve, reject) => {
        waiter = { want: () => true, resolve, reject, timer: setTimeout(() => { waiter = null; reject(new Error(`no event within ${ms} ms`)); }, ms) };
        check();
      });
    },
    close: () => req.destroy(),
  };
}

test('it listens on 127.0.0.1 and records itself in server.json (0600)', async () => {
  await withHub(async (hub) => {
    assert.match(hub.url, /^http:\/\/127\.0\.0\.1:\d+$/);
    const file = path.join(hub.stateDir, 'server.json');
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(Object.keys(s).sort(), ['pid', 'port', 'startedAt', 'token', 'url']);
    assert.equal(s.url, hub.url);
    assert.match(s.token, /^[0-9a-f]{32}$/);
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  }, { projects: projects() });
});

test('the project list needs the hub token, and shows each project', async () => {
  await withHub(async (hub) => {
    assert.equal((await fetch(hub.url + '/hub/api/projects')).status, 403);
    assert.equal((await hub.get('/hub/api/projects', { headers: { 'x-hub-token': 'wrong' } })).status, 403);
    assert.equal((await hub.get('/hub/api/projects', { headers: { origin: 'https://evil.example' } })).status, 403);
    const r = await hub.get('/hub/api/projects');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /application\/json/);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const list = await r.json();
    const shop = list.find((p) => p.name === 'shop');
    assert.deepEqual(shop, { name: 'shop', root, waiting: 0, paired: false, map: true });
    assert.equal(list.find((p) => p.name === 'blank').map, false);
  }, { projects: projects() });
});

test('the front page lists projects with the hub token and the page key, under its own policy', async () => {
  await withHub(async (hub) => {
    const r = await fetch(hub.url + '/');
    assert.equal(r.status, 200);
    const html = await r.text();
    assert.match(html, /data-floorplan-policy="local"/);
    assert.ok(html.includes(`"token":"${hub.token}"`));
    assert.match(hub.pageKey || '', /^[0-9a-f]{32}$/);
    assert.ok(html.includes('/hub/api/projects'));
  }, { projects: projects() });
});

test('a project\'s map is served through the hub, with FLOORPLAN_HUB and the page key', async () => {
  await withHub(async (hub) => {
    const redirect = await fetch(hub.url + '/p/shop', { redirect: 'manual' });
    assert.ok([301, 302, 307, 308].includes(redirect.status));
    assert.equal(redirect.headers.get('location'), '/p/shop/');
    const page = await (await fetch(hub.url + '/p/shop/')).text();
    assert.ok(page.includes('window.FLOORPLAN_HUB='), 'the hub settings are in the map page');
    assert.ok(page.includes(`"pageKey":"${hub.pageKey}"`));
    assert.ok(page.includes('"mapBase":"/p/shop/"'));
    assert.match(page, /data-floorplan-policy="hub"/);
    // the map's own token, from the map page, works through the hub
    const mapToken = /window\.FLOORPLAN_SERVER=\{"token":"([0-9a-f]+)"/.exec(page)?.[1];
    assert.ok(mapToken, 'the map page carries its token');
    assert.notEqual(mapToken, hub.token);
    const flows = await fetch(hub.url + '/p/shop/api/flows', { headers: { 'x-floorplan-token': mapToken } });
    assert.equal(flows.status, 200);
    assert.deepEqual(await flows.json(), { flows: [] });
    assert.equal((await fetch(hub.url + '/p/shop/api/flows')).status, 403, 'the map still wants its token');
    // a write from the page itself: the hub checks the browser's origin, the map server sees its own
    const flow = { id: 'f1', title: 'Refund', steps: [{ ref: 'GET /api/orders' }, { ref: 'POST /api/orders/:id/refund' }] };
    const save = (origin) => fetch(hub.url + '/p/shop/api/flows', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-floorplan-token': mapToken, origin }, body: JSON.stringify({ flow }),
    });
    assert.equal((await save('https://evil.example')).status, 403);
    const saved = await save(hub.url);
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).flows.length, 1);
  }, { projects: projects() });
});

/** The settings the hub injected into a page (window.FLOORPLAN_HUB), and the injected script's text. */
function hubSettings(html) {
  const m = /<script>(window\.FLOORPLAN_HUB=(.*?);)<\/script>/.exec(html);
  assert.ok(m, 'the page carries the hub settings');
  return { settings: JSON.parse(m[2]), script: m[1] };
}

test('a project with no map gets the whole page with an empty map; unknown projects are not found', async () => {
  await withHub(async (hub) => {
    const r = await fetch(hub.url + '/p/blank/');
    assert.equal(r.status, 200);
    const html = await r.text();
    assert.ok(html.includes('/* ui/70-hub.js */'), 'the hub panels\' scripts are there');
    assert.ok(html.includes('/* ui/77-hub-tray.js */'), 'and the Claude Code tray');
    const { settings, script } = hubSettings(html);
    assert.equal(settings.empty, true);
    assert.equal(settings.root, empty);
    assert.equal(settings.oldMap, null);
    assert.equal(settings.project, 'blank');
    assert.equal(settings.mapBase, '/p/blank/');
    assert.equal(settings.token, hub.token);
    assert.equal(settings.clone, REPO, 'the hub\'s own clone, for the steps by hand');
    // the tab says there is no map yet, also once the viewer has set its own title
    assert.match(html, /<title>blank: no map yet<\/title>/);
    // the policy hashes the injected script, computed after the injection
    const policy = /<meta http-equiv="Content-Security-Policy" data-floorplan-policy="hub" content="([^"]*)">/.exec(html);
    assert.ok(policy, 'the page has the hub policy');
    assert.ok(policy[1].includes(scriptHash(script)), 'the policy covers the injected settings');
    assert.doesNotMatch(html, /<h2>The plan<\/h2>/, 'not the old plain page');
    // anything else under the project is not there yet
    const other = await fetch(hub.url + '/p/blank/graph.json');
    assert.equal(other.status, 404);
    assert.equal(await other.text(), 'This project has no map yet.');
    assert.equal((await fetch(hub.url + '/p/blank/index.html')).status, 200);
    assert.equal((await fetch(hub.url + '/p/nobody/')).status, 404);
    assert.equal((await fetch(hub.url + '/p/..%2f..%2fetc/')).status, 404);
    assert.equal((await hub.get('/hub/api/projects/nobody')).status, 404);
  }, { projects: projects() });
});

test('a folder name with quotes, $ patterns and a script end reaches the empty page exactly, and safely', { skip: process.platform === 'win32' && 'Windows does not allow these characters in a folder name' }, async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-hostile-'));
  const hostile = path.join(base, `a $& "q" 'x' a</script>`);
  fs.mkdirSync(hostile, { recursive: true });
  try {
    await withHub(async (hub) => {
      const r = await fetch(hub.url + '/p/odd/');
      assert.equal(r.status, 200);
      const html = await r.text();
      const blocks = scriptBlocks(html).filter((b) => !/\ssrc\s*=/i.test(b.attrs));
      const set = blocks.find((b) => b.body.startsWith('window.FLOORPLAN_HUB='));
      assert.ok(set, 'the settings script is one whole script');
      assert.equal(JSON.parse(set.body.slice('window.FLOORPLAN_HUB='.length, -1)).root, hostile);
      const policy = /data-floorplan-policy="hub" content="([^"]*)"/.exec(html)[1];
      for (const b of blocks) {
        assert.ok(policy.includes(scriptHash(b.body)), 'every inline script is in the policy');
        assert.doesNotMatch(b.body, /<\/script/i, 'no script end inside a script');
      }
    }, { projects: [...projects(), { name: 'odd', root: hostile }] });
  } finally { cleanup(base); }
});

test('the payload says whether the project has a map', async () => {
  const fresh = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-fresh-'));
  try {
    await withHub(async (hub) => {
      assert.equal((await (await hub.get('/hub/api/projects/shop')).json()).map, true);
      assert.equal((await (await hub.get('/hub/api/projects/fresh')).json()).map, false);
      fs.mkdirSync(mapPath(fresh), { recursive: true });
      fs.writeFileSync(mapPath(fresh, 'graph.json'), JSON.stringify({ nodes: [], files: [] }));
      assert.equal((await (await hub.get('/hub/api/projects/fresh')).json()).map, false, 'graph.json alone is not a map');
      fs.writeFileSync(mapPath(fresh, 'index.html'), '<!doctype html><title>map</title>');
      assert.equal((await (await hub.get('/hub/api/projects/fresh')).json()).map, true);
    }, { projects: [...projects(), { name: 'fresh', root: fresh }] });
  } finally { cleanup(fresh); }
});

test('with the stream open, the plan says the map is there only after index.html is written too', async () => {
  const fresh = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-fresh-'));
  try {
    await withHub(async (hub) => {
      const events = openEvents(`${hub.url}/hub/api/projects/fresh/events?token=${hub.token}`);
      try {
        assert.equal((await events.first(3000)).map, false);
        fs.mkdirSync(mapPath(fresh), { recursive: true });
        fs.writeFileSync(mapPath(fresh, 'graph.json'), JSON.stringify({ nodes: [], files: [] }));
        // no plan with the map in the 300 ms before the page is written
        await assert.rejects(events.next((e, d) => e === 'plan' && d.map === true, 300), /no matching event/);
        const got = events.next((e, d) => e === 'plan' && d.map === true, 5000);
        fs.writeFileSync(mapPath(fresh, 'index.html'), '<!doctype html><title>map</title>');
        assert.equal((await got).map, true);
      } finally { events.close(); }
    }, { projects: [...projects(), { name: 'fresh', root: fresh }] });
  } finally { cleanup(fresh); }
});

test('the empty page still loads when the project\'s record cannot be read, and the page gets the problem', async () => {
  await withHub(async (hub) => {
    fs.writeFileSync(path.join(hub.stateDir, 'projects', 'blank', 'plan.json'), '{ this is not json');
    const r = await fetch(hub.url + '/p/blank/');
    assert.equal(r.status, 200);
    assert.equal(hubSettings(await r.text()).settings.empty, true);
    // the page draws what the payload says: its problems show over the map
    const payload = await (await hub.get('/hub/api/projects/blank')).json();
    assert.equal(payload.map, false);
    assert.ok(payload.problems.length > 0, 'the problem is in the payload');
    assert.match(payload.problems.join(' '), /plan\.json/);
  }, { projects: projects() });
});

test('the map the hub serves is the one in .floorplan_weaver/', async () => {
  assert.equal(MAP_DIR, '.floorplan_weaver');
  assert.ok(fs.existsSync(mapPath(root, 'index.html')), 'the build wrote .floorplan_weaver/index.html');
  assert.ok(!fs.existsSync(path.join(root, 'floorplan')), 'and no floorplan/ folder');
  assert.equal(maps.graphFile(root), mapPath(root, 'graph.json'));
  // the map server reads its page when it starts: a marker written first shows which folder it was started on
  const file = mapPath(root, 'index.html');
  const before = fs.readFileSync(file, 'utf8');
  const marker = 'served from the map folder ' + Date.now();
  fs.writeFileSync(file, before.replace('</body>', `<p>${marker}</p></body>`));
  try {
    await withHub(async (hub) => {
      const page = await (await fetch(hub.url + '/p/shop/')).text();
      assert.ok(page.includes('window.FLOORPLAN_HUB='), 'the map page is served');
      assert.ok(page.includes(marker), 'the page comes from .floorplan_weaver/index.html');
    }, { projects: projects() });
  } finally { fs.writeFileSync(file, before); }
});

test('a project whose map is only in an old floorplan/ folder gets the empty page, which knows of the old map', async () => {
  const old = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-oldmap-'));
  try {
    fs.mkdirSync(path.join(old, 'floorplan', 'descriptions'), { recursive: true });
    fs.writeFileSync(path.join(old, 'floorplan', 'graph.json'), JSON.stringify({ nodes: [{ id: 'm' }], files: [] }));
    fs.writeFileSync(path.join(old, 'floorplan', 'architecture.json'), JSON.stringify({ project: { name: 'Old' }, nodes: [] }));
    fs.writeFileSync(path.join(old, 'floorplan', 'index.html'), '<!doctype html><title>the original page</title>');
    assert.equal(maps.hasMap(old), false, 'the old folder is not the map');
    await withHub(async (hub) => {
      const list = await (await hub.get('/hub/api/projects')).json();
      assert.equal(list.find((p) => p.name === 'legacy').map, false);
      const r = await fetch(hub.url + '/p/legacy/');
      assert.equal(r.status, 200);
      const html = await r.text();
      assert.doesNotMatch(html, /the original page/, 'the old page is not served');
      const { settings } = hubSettings(html);
      assert.equal(settings.empty, true);
      assert.equal(settings.oldMap, 'floorplan');
      assert.equal(settings.oldMapLine, 'An older Floorplan map may be in floorplan/. Floorplan Weaver does not copy it. To keep its descriptions, copy its architecture.json and descriptions/ (and custom-flows.json, if it has one) into .floorplan_weaver/ yourself before the first build.');
      assert.ok(!('oldMapIsLink' in settings) && !('oldMapMissing' in settings));
      // once .floorplan_weaver/ holds an architecture.json (not built yet), the second form: never copy over it
      fs.mkdirSync(path.join(old, '.floorplan_weaver'), { recursive: true });
      fs.writeFileSync(path.join(old, '.floorplan_weaver', 'architecture.json'), JSON.stringify({ project: { name: 'New' }, nodes: [] }));
      const started = hubSettings(await (await fetch(hub.url + '/p/legacy/')).text()).settings;
      assert.equal(started.empty, true);
      assert.equal(started.oldMapLine, 'An older Floorplan map may still be in floorplan/. Floorplan Weaver never reads or copies it. Compare it with .floorplan_weaver/ and copy by hand anything you still need, without replacing newer files, then build; otherwise delete or move it.');
      fs.rmSync(path.join(old, '.floorplan_weaver'), { recursive: true });
      assert.equal((await fetch(hub.url + '/p/legacy/index.html')).status, 200);
      assert.equal((await fetch(hub.url + '/p/legacy/graph.json')).status, 404, 'nothing from the old folder is served');
      // a project with no map at all has no old map
      assert.equal(hubSettings(await (await fetch(hub.url + '/p/blank/')).text()).settings.oldMap, null);
    }, { projects: [...projects(), { name: 'legacy', root: old }] });
  } finally { cleanup(old); }
});

test('the empty page gives the same line for a linked old folder, and never says it is copied', { skip: process.platform === 'win32' && 'links need extra rights on Windows' }, async () => {
  const linked = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-oldlink-'));
  const real = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-oldreal-'));
  try {
    fs.writeFileSync(path.join(real, 'architecture.json'), JSON.stringify({ project: { name: 'Old' }, nodes: [] }));
    fs.symlinkSync(real, path.join(linked, 'floorplan'), 'dir');
    await withHub(async (hub) => {
      const link = hubSettings(await (await fetch(hub.url + '/p/linked/')).text()).settings;
      assert.equal(link.oldMap, 'floorplan');
      assert.match(link.oldMapLine, /^An older Floorplan map may be in floorplan\/\. Floorplan Weaver does not copy it\./);
    }, { projects: [...projects(), { name: 'linked', root: linked }] });
  } finally { cleanup(linked); cleanup(real); }
});

test('an unreadable .floorplan_weaver/ beside an old map still gives the empty page', { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'needs file modes and a non-root user' }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-unreadable-'));
  try {
    fs.mkdirSync(path.join(root, 'floorplan'));
    fs.writeFileSync(path.join(root, 'floorplan', 'architecture.json'), JSON.stringify({ project: { name: 'Old' }, nodes: [] }));
    fs.mkdirSync(path.join(root, '.floorplan_weaver'));
    fs.chmodSync(path.join(root, '.floorplan_weaver'), 0o000);
    await withHub(async (hub) => {
      const res = await fetch(hub.url + '/p/locked/');
      assert.equal(res.status, 200);
      const { settings } = hubSettings(await res.text());
      assert.equal(settings.empty, true);
      assert.equal(settings.oldMap, 'floorplan');
    }, { projects: [...projects(), { name: 'locked', root }] });
  } finally { fs.chmodSync(path.join(root, '.floorplan_weaver'), 0o700); cleanup(root); }
});

test('a project with graph.json but no page yet gets the empty page, not a map server that cannot start', async () => {
  const half = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-halfmap-'));
  try {
    // a graph.json alone (copied by hand, or from a build that stopped) before the first build wrote index.html
    fs.mkdirSync(mapPath(half), { recursive: true });
    fs.writeFileSync(mapPath(half, 'graph.json'), JSON.stringify({ nodes: [{ id: 'm' }], files: [] }));
    assert.equal(maps.hasMap(half), false);
    await withHub(async (hub) => {
      const list = await (await hub.get('/hub/api/projects')).json();
      assert.equal(list.find((p) => p.name === 'half').map, false);
      const r = await fetch(hub.url + '/p/half/');
      assert.equal(r.status, 200);
      const html = await r.text();
      assert.equal(hubSettings(html).settings.empty, true);
      assert.doesNotMatch(html, /could not be started/);
    }, { projects: [...projects(), { name: 'half', root: half }] });
  } finally { cleanup(half); }
});

test('plan references do not resolve against a graph.json without its page, which the hub does not count as a map', async () => {
  const half = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-halfrefs-'));
  try {
    // an old map's graph.json, copied in before the first build wrote index.html
    fs.mkdirSync(mapPath(half), { recursive: true });
    fs.copyFileSync(mapPath(root, 'graph.json'), mapPath(half, 'graph.json'));
    const id = JSON.parse(fs.readFileSync(mapPath(root, 'graph.json'), 'utf8')).nodes.find((n) => n.kind !== 'external').id;
    const plan = { schemaVersion: 1, goals: [{ id: 'g1', title: 'G', touches: [id] }], steps: [], rulings: [] };
    await withHub(async (hub) => {
      for (const name of ['half', 'shop']) stateLib.writeJsonAtomic(path.join(hub.stateDir, 'projects', name, 'plan.json'), plan);
      const p = await (await hub.get('/hub/api/projects/half')).json();
      assert.equal(p.map, false);
      assert.equal(p.mapIds[id], null, '"Review on map" has no card to point at');
      // the same reference resolves on a project whose map is there
      const full = await (await hub.get('/hub/api/projects/shop')).json();
      assert.equal(full.mapIds[id], `n:${id}`);
    }, { projects: [...projects(), { name: 'half', root: half }] });
  } finally { cleanup(half); }
});

test('no page the hub sends can be framed by another site (frame-ancestors as a header)', async () => {
  await withHub(async (hub) => {
    for (const p of ['/', '/p/shop/', '/p/blank/']) {
      const r = await fetch(hub.url + p);
      assert.equal(r.status, 200, p);
      assert.match(r.headers.get('content-type'), /text\/html/, p);
      assert.match(r.headers.get('content-security-policy') || '', /frame-ancestors 'self'/, p);
    }
  }, { projects: projects() });
});

test('requests under any other host name are refused (DNS rebinding)', async () => {
  await withHub(async (hub) => {
    const port = new URL(hub.url).port;
    assert.equal(await asHost(hub.url, 'evil.example', '/'), 403);
    assert.equal(await asHost(hub.url, `evil.example:${port}`, '/'), 403);
    assert.equal(await asHost(hub.url, `evil.example:${port}`, '/p/shop/'), 403);
    assert.equal(await asHost(hub.url, `evil.example:${port}`, '/hub/api/projects', { 'x-hub-token': hub.token }), 403);
    assert.equal(await asHost(hub.url, `localhost:${port}`, '/'), 200);
  }, { projects: projects() });
});

test('the payload, and a question reaching the events stream within 3 seconds', async () => {
  await withHub(async (hub) => {
    const r = await hub.get('/hub/api/projects/shop');
    assert.equal(r.status, 200);
    const payload = await r.json();
    for (const k of ['project', 'today', 'plan', 'progress', 'approvals', 'blockers', 'outside', 'problems', 'prs', 'documents']) assert.ok(k in payload, k);
    assert.deepEqual(payload.project, { name: 'shop', root, person: 'Todd', timeZone: 'America/Chicago' });
    assert.match(payload.today, /^\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual(payload.approvals, []);

    const stream = `${hub.url}/hub/api/projects/shop/events?token=${hub.token}`;
    assert.equal((await fetch(`${hub.url}/hub/api/projects/shop/events`)).status, 403);
    // the stream sends the payload when it opens; once it has, the watch is armed
    const events = openEvents(stream);
    try {
      assert.equal((await events.first(3000)).approvals.length, 0);
      const got = events.next((e, d) => e === 'plan' && d.approvals.length === 1, 3000);
      const q = await askQuestion('shop', { question: 'Add a goal?', recommendation: 'Yes', changes: [{ op: 'add', kind: 'goal', id: 'g1', value: { title: 'First' } }] }, hub.env);
      assert.equal(q.ok, true);
      const a = (await got).approvals[0];
      assert.equal(a.kind, 'decision');
      assert.equal(a.id, q.id);
      assert.deepEqual(a.diff.added, [{ kind: 'goal', id: 'g1', title: 'First' }]);
      assert.equal(a.draft.goals.length, 1);
      assert.ok(Array.isArray(a.conflicts));
    } finally { events.close(); }
    const list = await (await hub.get('/hub/api/projects')).json();
    assert.equal(list.find((p) => p.name === 'shop').waiting, 1);
  }, { projects: projects() });
});

test('a rebuilt map sends the plan again, also after graph.json is replaced', async () => {
  await withHub(async (hub) => {
    const events = openEvents(`${hub.url}/hub/api/projects/shop/events?token=${hub.token}`);
    const graph = mapPath(root, 'graph.json');
    const text = fs.readFileSync(graph, 'utf8');
    // each rebuild adds a module the plan touches, so the plan sent after it is told apart from any other update
    const withNodes = (...ids) => { const g = JSON.parse(text); const top = g.nodes.find((n) => !n.parent); for (const id of ids) g.nodes.push({ ...top, id, label: id }); return JSON.stringify(g); };
    const onMap = (id) => (e, d) => e === 'plan' && d.mapIds && d.mapIds[id] === `n:${id}`;
    try {
      await events.first(3000);
      let got = events.next((e, d) => e === 'plan' && d.mapIds && 'extra-b' in d.mapIds, 3000);
      stateLib.writeJsonAtomic(path.join(hub.stateDir, 'projects', 'shop', 'plan.json'), { schemaVersion: 1, goals: [{ id: 'g1', title: 'G', touches: ['extra-a', 'extra-b'] }], steps: [], rulings: [] });
      await got;
      // replaced, as a build that writes a new file and renames it over the old one
      got = events.next(onMap('extra-a'), 3000);
      fs.writeFileSync(graph + '.tmp', withNodes('extra-a'));
      fs.renameSync(graph + '.tmp', graph);
      await got;
      // written in place: the watch was set again on the new file
      await new Promise((r) => setTimeout(r, 400));
      got = events.next(onMap('extra-b'), 3000);
      fs.writeFileSync(graph, withNodes('extra-a', 'extra-b'));
      await got;
    } finally { events.close(); fs.writeFileSync(graph, text); }
  }, { projects: projects() });
});

// The map page holds one stream (step t65): the hub's stream says when the map is rebuilt, in place of the map
// server's live reload.
test('the stream sends map when graph.json or index.html is written, and not for a change in the record alone', async () => {
  await withHub(async (hub) => {
    const events = openEvents(`${hub.url}/hub/api/projects/shop/events?token=${hub.token}`);
    const graph = mapPath(root, 'graph.json'), page = mapPath(root, 'index.html');
    const text = fs.readFileSync(graph, 'utf8'), html = fs.readFileSync(page, 'utf8');
    const quiet = 800; // past the stream's wait for more changes (300 ms)
    try {
      await events.first(3000);
      // the record alone: a fresh plan, and no map. Heard from before the write, so a map sent with the plan counts
      // (CodeRabbit, PR 46)
      const heard = new Set();
      const noMap = events.next((e) => { heard.add(e); return e === 'map'; }, 3000); // time for the plan to come, too
      stateLib.writeJsonAtomic(path.join(hub.stateDir, 'projects', 'shop', 'plan.json'), { schemaVersion: 1, goals: [{ id: 'g1', title: 'G' }], steps: [], rulings: [] });
      await assert.rejects(noMap, /no matching event/, 'a change in the record alone is no map');
      assert.ok(heard.has('plan'), 'the record change sent a plan');
      // graph.json replaced, as a build writes it: map, after the plan
      let map = events.next((e) => e === 'map', 3000);
      fs.writeFileSync(graph + '.tmp', text);
      fs.renameSync(graph + '.tmp', graph);
      assert.deepEqual(await map, { files: ['graph.json'] });
      // index.html written in place: map again (the watch was set again after the change)
      await new Promise((r) => setTimeout(r, 400));
      map = events.next((e) => e === 'map', 3000);
      fs.writeFileSync(page, html);
      assert.deepEqual(await map, { files: ['index.html'] });
      // both in one rebuild: one map event, naming both; every map is heard, however close together they come
      await new Promise((r) => setTimeout(r, 400));
      const maps = new Set();
      const oneRebuild = events.next((e, d) => { if (e === 'map') maps.add(d); return false; }, 300 + 2 * quiet);
      fs.writeFileSync(graph, text);
      fs.writeFileSync(page, html);
      await assert.rejects(oneRebuild, /no matching event/);
      assert.equal(maps.size, 1, 'one rebuild, one map event');
      assert.deepEqual([...maps][0].files.sort(), ['graph.json', 'index.html']);
      // a file the build does not make the page from is no map
      fs.writeFileSync(mapPath(root, 'custom-flows.json'), '{"flows":[]}');
      await assert.rejects(events.next((e) => e === 'map', quiet), /no matching event/);
    } finally { events.close(); fs.writeFileSync(graph, text); fs.writeFileSync(page, html); fs.rmSync(mapPath(root, 'custom-flows.json'), { force: true }); }
  }, { projects: projects() });
});

// A tab hidden long enough has no stream, so it hears no map event: the plan it gets on return carries the
// map page's stamp, which changes with every rebuild of index.html and with nothing else.
test('the payload carries the map page\'s stamp: new when index.html is written, the same otherwise', async () => {
  const fresh = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-fresh-'));
  const page = mapPath(root, 'index.html'), graph = mapPath(root, 'graph.json');
  const html = fs.readFileSync(page, 'utf8'), text = fs.readFileSync(graph, 'utf8');
  try {
    await withHub(async (hub) => {
      const stamp = async (name = 'shop') => (await (await hub.get('/hub/api/projects/' + name)).json()).mapStamp;
      const first = await stamp();
      assert.equal(typeof first, 'string');
      assert.ok(first.length > 0);
      assert.equal(await stamp(), first, 'the same map, the same stamp');
      // the record and graph.json alone leave it
      stateLib.writeJsonAtomic(path.join(hub.stateDir, 'projects', 'shop', 'plan.json'), { schemaVersion: 1, goals: [{ id: 'g1', title: 'G' }], steps: [], rulings: [] });
      fs.writeFileSync(graph + '.tmp', text);
      fs.renameSync(graph + '.tmp', graph);
      assert.equal(await stamp(), first);
      // the page renamed over, as a build writes it, with the very same time: a new stamp
      const was = fs.statSync(page);
      fs.writeFileSync(page + '.tmp', html);
      fs.utimesSync(page + '.tmp', was.atime, was.mtime);
      fs.renameSync(page + '.tmp', page);
      const second = await stamp();
      assert.notEqual(second, first, 'a rebuilt page');
      // written in place, later
      await new Promise((r) => setTimeout(r, 20));
      fs.writeFileSync(page, html);
      assert.notEqual(await stamp(), second);
      // a project with no map has none
      assert.equal(await stamp('fresh'), null);
    }, { projects: [...projects(), { name: 'fresh', root: fresh }] });
  } finally { cleanup(fresh); fs.writeFileSync(page, html); fs.writeFileSync(graph, text); }
});

test('the page key is never written to disk', async () => {
  await withHub(async (hub) => {
    assert.match(hub.pageKey || '', /^[0-9a-f]{32}$/);
    await fetch(hub.url + '/p/shop/'); // starts the map server, which records itself in the state folder
    // every file under the state folder (readdirSync's recursive option needs Node 18.17)
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.isFile() ? [path.join(d, e.name)] : []));
    const files = walk(hub.stateDir);
    assert.ok(files.some((f) => f.endsWith(path.join('maps', 'shop.json'))), 'the map server is recorded');
    for (const f of files) assert.ok(!fs.readFileSync(f, 'utf8').includes(hub.pageKey), f);
    assert.ok(!fs.readFileSync(path.join(hub.stateDir, 'server.json'), 'utf8').includes(hub.pageKey));
  }, { projects: projects() });
});

test('stopping the hub stops its map servers and removes server.json', { skip: process.platform === 'win32' && 'Windows ends a program at once on SIGTERM, without its clean-up' }, async () => {
  let stateDir, pid;
  await withHub(async (hub) => {
    stateDir = hub.stateDir;
    await fetch(hub.url + '/p/shop/');
    pid = JSON.parse(fs.readFileSync(path.join(hub.stateDir, 'maps', 'shop.json'), 'utf8')).pid;
    const { pid: hubPid } = JSON.parse(fs.readFileSync(path.join(hub.stateDir, 'server.json'), 'utf8'));
    process.kill(hubPid, 'SIGTERM');
    for (let i = 0; i < 100 && fs.existsSync(path.join(hub.stateDir, 'server.json')); i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(!fs.existsSync(path.join(hub.stateDir, 'server.json')));
    let alive = true;
    for (let i = 0; i < 100 && alive; i++) { try { process.kill(pid, 0); await new Promise((r) => setTimeout(r, 50)); } catch { alive = false; } }
    assert.equal(alive, false, 'the map server stopped');
  }, { projects: projects() });
  assert.ok(!fs.existsSync(stateDir), 'the temp state folder is gone');
});

/**
 * Starts hub/server.mjs on its own with env (stand-ins for its programs always). Resolves { url, child, out } once it
 * says where it listens, or { code, out } when it exits first.
 */
function runHub(env, port = 20000 + Math.floor(Math.random() * 20000)) {
  const child = spawn(process.execPath, [path.join(REPO, 'hub', 'server.mjs'), '--port', String(port), '--no-open'], {
    env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`the hub neither started nor stopped: ${out}`)); }, 20000);
    const look = (d) => { out += d; const m = /Hub: (http:\/\/\S+)/.exec(out); if (m) { clearTimeout(timer); resolve({ url: m[1], child, out }); } };
    child.stdout.on('data', look);
    child.stderr.on('data', (d) => { out += d; });
    child.once('exit', (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}
const stopChild = (child) => new Promise((resolve) => {
  if (child.exitCode !== null || child.signalCode !== null) return resolve();
  child.once('exit', () => resolve());
  child.kill('SIGTERM');
});

test('a second hub on the same state folder says where the first one is and stops; server.json still names the first', { skip: POSIX_ONLY }, async () => {
  await withHub(async (hub) => {
    const lockFile = path.join(hub.stateDir, 'hub.lock');
    const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    assert.equal(lock.url, hub.url, 'the lock names the hub\'s address');
    assert.equal(lock.pid, JSON.parse(fs.readFileSync(path.join(hub.stateDir, 'server.json'), 'utf8')).pid);
    assert.equal(fs.statSync(lockFile).mode & 0o777, 0o600);
    const server = fs.readFileSync(path.join(hub.stateDir, 'server.json'), 'utf8');
    const second = await runHub({ ...hub.programs.env, ...hub.env });
    if (second.child) await stopChild(second.child);
    assert.ok(!second.child, `a second hub started: ${second.out}`);
    assert.equal(second.code, 3, 'exit code 3: the service does not restart it');
    assert.ok(second.out.includes(`The hub is already running at ${hub.url}`), second.out);
    assert.equal(fs.readFileSync(path.join(hub.stateDir, 'server.json'), 'utf8'), server, 'server.json untouched');
    assert.equal(fs.readFileSync(lockFile, 'utf8'), JSON.stringify(lock, null, 2) + '\n', 'the lock untouched');
    assert.equal((await hub.get('/hub/api/projects')).status, 200, 'the first hub still answers');
  }, { projects: projects() });
});

test('a lock left by a hub that is gone, or whose address does not answer, is taken over; a hub that stops removes its lock', { skip: POSIX_ONLY }, async () => {
  const fakes = fakePrograms();
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  try {
    for (const left of [{ pid: gone, url: 'http://127.0.0.1:1' }, { pid: process.pid, url: 'http://127.0.0.1:1' }, { pid: process.pid, url: null }]) {
      const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-lock-'));
      try {
        const lockFile = path.join(state, 'hub.lock');
        fs.writeFileSync(lockFile, JSON.stringify(left));
        const r = await runHub({ ...fakes.env, FLOORPLAN_HUB_STATE: state, CLAUDE_CONFIG_DIR: path.join(state, 'claude') });
        try {
          assert.ok(r.child, `the hub did not start over ${JSON.stringify(left)}: ${r.out}`);
          const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
          assert.equal(lock.pid, r.child.pid);
          assert.equal(lock.url, r.url);
        } finally { if (r.child) await stopChild(r.child); }
        assert.ok(!fs.existsSync(lockFile), 'the lock goes with the hub');
      } finally { fs.rmSync(state, { recursive: true, force: true }); }
    }
  } finally { fakes.cleanup(); }
});

test('a lock held by a live hub whose address is slow to answer is not taken over', { skip: POSIX_ONLY }, async () => {
  const fakes = fakePrograms();
  // takes the connection and never answers: a live hub that is busy
  const quiet = net.createServer(() => {});
  await new Promise((r) => quiet.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${quiet.address().port}`;
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-lock-'));
  try {
    const lockFile = path.join(state, 'hub.lock');
    const left = JSON.stringify({ pid: process.pid, url, startedAt: new Date().toISOString() });
    fs.writeFileSync(lockFile, left);
    const r = await runHub({ ...fakes.env, FLOORPLAN_HUB_STATE: state, CLAUDE_CONFIG_DIR: path.join(state, 'claude') });
    if (r.child) await stopChild(r.child);
    assert.ok(!r.child, `a second hub started beside a slow one: ${r.out}`);
    assert.equal(r.code, 3);
    assert.ok(r.out.includes(`The hub is already running at ${url}`), r.out);
    assert.equal(fs.readFileSync(lockFile, 'utf8'), left, 'the lock untouched');
  } finally {
    quiet.close();
    fs.rmSync(state, { recursive: true, force: true });
    fakes.cleanup();
  }
});

// ---------- the map servers (hub/lib/maps.mjs), called directly ----------
/** A state folder holding the shop project; fn(env); the folder and any map server it started are removed. */
async function withMapState(fn) {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-maps-'));
  const env = { FLOORPLAN_HUB_STATE: state };
  stateLib.writeJsonAtomic(path.join(stateLib.projectDir('shop', env), 'hub.json'), stateLib.defaultSettings('shop', root));
  maps.configureMaps({ token: 't'.repeat(32), pageKey: 'k'.repeat(32) });
  try { await fn(env, state); } finally {
    await maps.stopAll();
    const f = path.join(state, 'maps', 'shop.json');
    try { const { pid } = JSON.parse(fs.readFileSync(f, 'utf8')); process.kill(pid); } catch {}
    fs.rmSync(state, { recursive: true, force: true });
  }
}

test('a map server stopped while it is still starting never runs on untracked', async () => {
  await withMapState(async (env, state) => {
    const ready = maps.startMap('shop', env);
    const stopped = maps.stopMap('shop');
    await assert.rejects(ready, /stopped before it started/);
    await stopped;
    await new Promise((r) => setTimeout(r, 800));
    assert.ok(!fs.existsSync(path.join(state, 'maps', 'shop.json')), 'no map server started after the stop');
    assert.deepEqual(maps.heldPorts(), [], 'its port is not held');
  });
});

test('a map server that fails before it is started does not keep its port', async () => {
  await withMapState(async (env, state) => {
    fs.writeFileSync(path.join(state, 'maps'), 'not a folder');
    await assert.rejects(maps.startMap('shop', env));
    assert.deepEqual(maps.heldPorts(), []);
  });
});

test('a map server that had to take another port holds the port it bound, and frees it when it stops', async () => {
  await withMapState(async (env) => {
    const ready = maps.startMap('shop', env);
    // the port is handed out just before the map server starts: taken here first, the map server moves up one
    let want;
    for (let i = 0; i < 100000 && !(want = maps.heldPorts()[0]); i++) await new Promise((r) => setImmediate(r));
    assert.ok(want, 'a port was handed out');
    const squatter = http.createServer();
    await new Promise((r) => squatter.listen(want, '127.0.0.1', r));
    try {
      const { port } = await ready;
      assert.notEqual(port, want, 'the map server bound another port');
      assert.deepEqual(maps.heldPorts(), [port], 'the port held is the one bound');
      await maps.stopMap('shop');
      assert.deepEqual(maps.heldPorts(), []);
    } finally { squatter.close(); }
  });
});

test('a map server the hub starts again keeps the token the open page holds, so the page can still save (CodeRabbit, PR 46)', async () => {
  await withMapState(async (env) => {
    const first = await maps.startMap('shop', env);
    assert.match(String(first.token), /^[0-9a-f]{32}$/);
    await maps.stopMap('shop');
    const again = await maps.startMap('shop', env);
    assert.notEqual(again.port, undefined);
    assert.equal(again.token, first.token, 'the same token as the page opened before');
    const html = await (await fetch(`http://127.0.0.1:${again.port}/`)).text();
    assert.ok(html.includes(first.token), 'and the page it serves carries it');
  });
});

test('the map server\'s address is read only from a whole line', () => {
  assert.equal(maps.bannerPort('Floorplan: http://127.0.0.1:44'), null, 'half a line');
  assert.equal(maps.bannerPort('Floorplan: http://127.0.0.1:4400\n'), 4400);
  assert.equal(maps.bannerPort('starting\r\nFloorplan: http://127.0.0.1:4401\r\n'), 4401);
});

test('a map page cut off mid-body is cut off for the browser too, not left hanging', async () => {
  // the map server: headers and half a page, then its connection drops
  const upstream = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html', 'content-length': '100000' });
    res.write('x'.repeat(1000));
    setTimeout(() => res.socket.destroy(), 50);
  });
  const front = http.createServer((req, res) => {
    http.get({ host: '127.0.0.1', port: upstream.address().port, path: '/' }, (answer) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      maps.relay(answer, res);
    });
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  await new Promise((r) => front.listen(0, '127.0.0.1', r));
  try {
    const outcome = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve('hung'), 3000);
      http.get({ host: '127.0.0.1', port: front.address().port, path: '/' }, (r) => {
        // cut: headers and part of the page came, then the connection ended before the rest
        let bytes = 0;
        const cut = () => { clearTimeout(timer); resolve(bytes > 0 ? 'cut' : 'no-body'); };
        r.on('data', (d) => { bytes += d.length; });
        r.on('end', () => { if (r.complete) { clearTimeout(timer); resolve('ended'); } else cut(); });
        r.on('error', cut);
        r.on('aborted', cut);
      }).on('error', () => { clearTimeout(timer); resolve('no-answer'); });
    });
    assert.equal(outcome, 'cut');
  } finally {
    front.closeAllConnections?.(); upstream.closeAllConnections?.();
    await new Promise((r) => front.close(r));
    await new Promise((r) => upstream.close(r));
  }
});

test('programs: each found once, and the FLOORPLAN_* settings override them', () => {
  const code = `import(${JSON.stringify(pathToFileURL(path.join(REPO, 'hub', 'lib', 'programs.mjs')).href)}).then((m) => console.log(JSON.stringify(m.PROGRAMS)))`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], {
    encoding: 'utf8', env: { ...process.env, FLOORPLAN_TMUX: '/x/fake-tmux', FLOORPLAN_GH: '/x/fake-gh', FLOORPLAN_CLAUDE: '/x/fake-claude', FLOORPLAN_ALACRITTY: '/x/fake-alacritty', FLOORPLAN_GIT: '/x/fake-git', FLOORPLAN_CHROMIUM: '/x/fake-chromium' },
  });
  // tmux, claude and alacritty are not the hub's programs any more: their settings are not read
  assert.deepEqual(JSON.parse(out), { gh: '/x/fake-gh', git: '/x/fake-git', chromium: '/x/fake-chromium' });
});

test('loadUi runs a page add-on against the stubbed window.Floorplan', () => {
  const win = loadUi(['10-glossary.js'], { hub: { base: '/hub/', token: 't', project: 'x', pageKey: 'k', mapBase: '/p/x/' } });
  assert.ok(Object.keys(win.Floorplan.__listeners).length > 0, 'the add-on registered its listeners');
  assert.equal(win.FLOORPLAN_HUB.mapBase, '/p/x/');
});

test('the chat and assistant writes are gone', async () => {
  await withHub(async (hub) => {
    for (const action of ['chat/send', 'chat/answer', 'chat/stop', 'assistant', 'window']) {
      assert.equal((await hub.post(`/hub/api/projects/shop/${action}`, {}, { page: true })).status, 404, action);
    }
    assert.equal((await hub.get('/hub/api/projects/shop/history?before=x')).status, 404);
  }, { projects: projects() });
});

test('an old hub.json with assistant and sessionId still loads', async () => {
  await withHub(async (hub) => {
    const r = await hub.get('/hub/api/projects/shop');
    assert.equal(r.status, 200);
    const p = await r.json();
    assert.equal(p.project.name, 'shop');
    assert.equal(p.project.assistant, undefined);
  }, { projects: [{ name: 'shop', root, settings: { assistant: { engine: 'claude-code', enabled: true, enabledBy: 'Todd' }, sessionId: '0f9e8d7c-1111-4222-8333-444455556666' } }] });
});

// ---------- Check the PRs (step t21) ----------
const recordLib = await importFile(path.join(REPO, 'hub', 'lib', 'record.mjs'));
const crReview = (body, at) => ({ author: { login: 'coderabbitai' }, state: 'COMMENTED', body, submittedAt: at, commit: { oid: 'a1' } });
const prView = (n, o = {}) => ({ number: n, state: 'OPEN', isDraft: false, createdAt: '2026-12-09T09:00:00Z', mergedAt: null, closedAt: null, headRefOid: 'a1', reviews: [], comments: [], ...o });
const prItem = (n) => ({ number: n, title: `PR ${n}`, url: `https://github.com/acme/shop/pull/${n}`, state: 'OPEN', isDraft: false, createdAt: '2026-12-09T09:00:00Z', mergedAt: null, closedAt: null, headRefName: `b${n}`, baseRefName: 'main', statusCheckRollup: [], reviewDecision: '' });
/** A hub with project "shop" (acme/shop) whose step s1 was set by hand on 1 December and is linked to the given pull requests. */
async function withCheckHub(numbers, fn) {
  const programs = fakePrograms();
  programs.setPrs({ 'acme/shop': numbers.map(prItem) });
  const shopRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-check-root-'));
  try {
    await withHub(async (hub) => {
      const q = await recordLib.askQuestion('shop', { question: 'Q?', recommendation: 'Yes', changes: [{ op: 'add', kind: 'goal', id: 'g1', value: { title: 'Refunds' } }, { op: 'add', kind: 'step', id: 's1', value: { goal: 'g1', title: 'List refunds' } }] }, hub.env);
      await recordLib.approve('shop', { id: q.id }, undefined, hub.env);
      await recordLib.setStatus('shop', { step: 's1', status: 'not started', now: new Date('2026-12-01T12:00:00Z') }, hub.env);
      for (const n of numbers) await recordLib.setLink('shop', { step: 's1', url: `https://github.com/acme/shop/pull/${n}` }, hub.env);
      await fn(hub, programs);
    }, { programs, projects: [{ name: 'shop', root: shopRoot, settings: { repos: ['acme/shop'] } }] });
  } finally { programs.cleanup(); fs.rmSync(shopRoot, { recursive: true, force: true }); }
}
const planOfHub = (hub) => JSON.parse(fs.readFileSync(path.join(stateLib.projectDir('shop', hub.env), 'plan.json'), 'utf8'));

test('Check the PRs moves a step whose pull request left draft, and says so', { skip: POSIX_ONLY }, async () => {
  await withCheckHub([12], async (hub, programs) => {
    programs.setViews({ 'acme/shop#12': prView(12, { reviews: [crReview('Actionable comments posted: 2', '2026-12-10T10:00:00Z')] }) });
    const r = await hub.post('/hub/api/projects/shop/check', {}, { page: true });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true, moved: [{ step: 's1', status: 'in work' }], unread: [] });
    const s1 = planOfHub(hub).steps.find((s) => s.id === 's1');
    assert.match(Object.values(s1.history).at(-1), /^in work \(PR #12: CodeRabbit left 2 comments\)$/);
    assert.deepEqual(s1.set, { at: '2026-12-10T10:00:00Z', by: 'pr', pr: { repo: 'acme/shop', number: 12 } });
    // a second press finds nothing new
    assert.deepEqual(await (await hub.post('/hub/api/projects/shop/check', {}, { page: true })).json(), { ok: true, moved: [], unread: [] });
    // what the hub saw is kept
    assert.ok(fs.existsSync(path.join(stateLib.projectDir('shop', hub.env), '.seen.json')));
  });
});

test('a pull request that cannot be read leaves its step alone and is named', { skip: POSIX_ONLY }, async () => {
  await withCheckHub([13], async (hub, programs) => {
    programs.setViews({});
    const got = await (await hub.post('/hub/api/projects/shop/check', {}, { page: true })).json();
    assert.deepEqual(got, { ok: true, moved: [], unread: ['acme/shop#13'] });
    assert.equal(Object.values(planOfHub(hub).steps[0].history).at(-1), 'not started');
  });
});

test('GitHub signed out moves nothing and says why', { skip: POSIX_ONLY }, async () => {
  await withCheckHub([12], async (hub, programs) => {
    programs.setViews({ 'acme/shop#12': prView(12, { reviews: [crReview('Actionable comments posted: 2', '2026-12-10T10:00:00Z')] }) });
    programs.setGhMode('signed-out');
    const got = await (await hub.post('/hub/api/projects/shop/check', {}, { page: true })).json();
    assert.equal(got.ok, false);
    assert.match(got.error, /gh auth login|signed in/i);
    assert.equal(Object.values(planOfHub(hub).steps[0].history).at(-1), 'not started');
  });
});

test('the hub still reads GitHub when it starts and every 15 minutes, beside Check the PRs (q-mxj9518j)', { skip: POSIX_ONLY }, async () => {
  const src = fs.readFileSync(path.join(REPO, 'hub', 'server.mjs'), 'utf8');
  assert.match(src, /const PR_EVERY = 15 \* 60 \* 1000;/);
  assert.match(src, /setInterval\(refreshAll, PR_EVERY\)\.unref\(\);/);
  await withCheckHub([12], async (hub, programs) => {
    for (let i = 0; i < 100 && !programs.calls('gh').some((c) => c.includes('list')); i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(programs.calls('gh').some((c) => c.includes('list')), 'read when the hub started');
  });
});

test('the check action needs the page\'s key', { skip: POSIX_ONLY }, async () => {
  await withCheckHub([12], async (hub) => {
    assert.equal((await hub.post('/hub/api/projects/shop/check', {})).status, 403);
    assert.equal((await hub.post('/hub/api/projects/nobody/check', {}, { page: true })).status, 404);
  });
});

test('a pull request read before a refresh noted it newer is left out of that check (CodeRabbit, PR 33)', { skip: POSIX_ONLY }, async () => {
  await withCheckHub([12, 13], async (hub, programs) => {
    // the check reads #12 as a draft, then waits on #13; meanwhile a refresh lists #12 as ready
    programs.setViews({ 'acme/shop#12': prView(12, { isDraft: true }), 'acme/shop#13': prView(13) });
    programs.setViewDelays({ 'acme/shop#13': 3000 });
    const seenOf = () => JSON.parse(fs.readFileSync(path.join(stateLib.projectDir('shop', hub.env), '.seen.json'), 'utf8'));
    const press = hub.post('/hub/api/projects/shop/check', {}, { page: true });
    // once the check has read #12, the refresh lands while it waits on #13
    for (let i = 0; i < 100 && !programs.calls('gh').some((c) => c[1] === 'view' && c[2] === '12'); i++) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 50));
    programs.setViews({ 'acme/shop#12': prView(12), 'acme/shop#13': prView(13) });
    assert.equal((await hub.post('/hub/api/projects/shop/refresh', {}, { page: true })).status, 200);
    programs.setViewDelays({});
    const got = await (await press).json();
    // the older draft read is read once more, and what GitHub says now moves the step: both out of draft
    assert.deepEqual(got, { ok: true, moved: [{ step: 's1', status: 'in review' }], unread: [] });
    assert.equal(programs.calls('gh').filter((c) => c[1] === 'view' && c[2] === '12').length, 2, '#12 was read again');
    assert.equal(seenOf()['acme/shop#12'].draft, false, 'the older read does not undo what the refresh noted');
    assert.equal(Object.values(planOfHub(hub).steps[0].history).at(-1), 'in review (PR #12 out of draft and 1 more)');
  });
});

test('a closed state from a list read older than the hub\'s latest note does not move the step (CodeRabbit, PR 33)', { skip: POSIX_ONLY }, async () => {
  await withCheckHub([12, 13], async (hub, programs) => {
    const seenOf = () => JSON.parse(fs.readFileSync(path.join(stateLib.projectDir('shop', hub.env), '.seen.json'), 'utf8'));
    // the hub has seen #12 open
    assert.equal((await hub.post('/hub/api/projects/shop/refresh', {}, { page: true })).status, 200);
    assert.equal(seenOf()['acme/shop#12'].draft, false);
    // the check's list says #12 closed; #13 (open in the list) is read on its own, slowly, and has merged
    programs.setPrs({ 'acme/shop': [{ ...prItem(12), state: 'CLOSED', closedAt: '2026-12-10T11:00:00Z' }, prItem(13)] });
    programs.setViews({ 'acme/shop#13': prView(13, { state: 'MERGED', mergedAt: '2026-12-10T12:00:00Z', closedAt: '2026-12-10T12:00:00Z' }) });
    programs.setViewDelays({ 'acme/shop#13': 3000 });
    const press = hub.post('/hub/api/projects/shop/check', {}, { page: true });
    for (let i = 0; i < 100 && !programs.calls('gh').some((c) => c[1] === 'view' && c[2] === '13'); i++) await new Promise((r) => setTimeout(r, 20));
    // meanwhile #12 is reopened, and a refresh notes it (its list leaves out #13, so only #12's note is newer)
    programs.setPrs({ 'acme/shop': [prItem(12)] });
    programs.setViews({ 'acme/shop#12': prView(12), 'acme/shop#13': prView(13, { state: 'MERGED', mergedAt: '2026-12-10T12:00:00Z', closedAt: '2026-12-10T12:00:00Z' }) });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal((await hub.post('/hub/api/projects/shop/refresh', {}, { page: true })).status, 200);
    // #12 is read again on its own, open: the step is in review, not Done
    assert.deepEqual(await (await press).json(), { ok: true, moved: [{ step: 's1', status: 'in review' }], unread: [] }, 'not Done while #12 is open again');
  });
});

test('when every listed repository fails, a linked pull request elsewhere is still read and moves its step (CodeRabbit, PR 33)', { skip: POSIX_ONLY }, async () => {
  await withCheckHub([], async (hub, programs) => {
    programs.setListFails(['acme/shop']);
    await recordLib.setLink('shop', { step: 's1', url: 'https://github.com/acme/other/pull/5' }, hub.env);
    programs.setViews({ 'acme/other#5': { ...prView(5, { reviews: [crReview('Actionable comments posted: 2', '2026-12-10T10:00:00Z')] }) } });
    const got = await (await hub.post('/hub/api/projects/shop/check', {}, { page: true })).json();
    assert.deepEqual(got, { ok: true, moved: [{ step: 's1', status: 'in work' }], unread: [] });
    // with nothing readable at all, it still says GitHub could not be read
    programs.setViews({});
    const none = await (await hub.post('/hub/api/projects/shop/check', {}, { page: true })).json();
    assert.equal(none.ok, false);
    assert.match(none.error, /Could not resolve to a Repository/);
  });
});

test('a list read that began before a newer note does not overwrite it (CodeRabbit, PR 33)', { skip: POSIX_ONLY }, async () => {
  await withCheckHub([12], async (hub, programs) => {
    const seenOf = () => JSON.parse(fs.readFileSync(path.join(stateLib.projectDir('shop', hub.env), '.seen.json'), 'utf8'));
    // a check reads the list (#12 a draft), then reads #12 on its own, slowly: it is out of draft by then
    programs.setPrs({ 'acme/shop': [{ ...prItem(12), isDraft: true }] });
    programs.setViews({ 'acme/shop#12': prView(12) });
    programs.setViewDelays({ 'acme/shop#12': 2000 });
    const press = hub.post('/hub/api/projects/shop/check', {}, { page: true });
    for (let i = 0; i < 100 && !programs.calls('gh').some((c) => c[1] === 'view' && c[2] === '12'); i++) await new Promise((r) => setTimeout(r, 20));
    // a refresh starts reading the list, slowly, before the check notes #12 out of draft; its list is older
    programs.setListDelays({ 'acme/shop': 4000 });
    const refresh = hub.post('/hub/api/projects/shop/refresh', {}, { page: true });
    await press;
    assert.equal(seenOf()['acme/shop#12'].draft, false, 'the check noted it out of draft');
    await refresh;
    assert.equal(seenOf()['acme/shop#12'].draft, false, 'the older list does not put the draft back');
  });
});

test('two presses at once share one check: each pull request is read once, and both get the same answer (CodeRabbit, PR 33)', { skip: POSIX_ONLY }, async () => {
  await withCheckHub([12], async (hub, programs) => {
    programs.setViews({ 'acme/shop#12': prView(12, { reviews: [crReview('Actionable comments posted: 2', '2026-12-10T10:00:00Z')] }) });
    const before = programs.calls('gh').filter((c) => c[1] === 'view').length;
    const [a, b] = await Promise.all([1, 2].map(async () => (await hub.post('/hub/api/projects/shop/check', {}, { page: true })).json()));
    assert.deepEqual(a, b);
    assert.deepEqual(a.moved, [{ step: 's1', status: 'in work' }]);
    assert.equal(programs.calls('gh').filter((c) => c[1] === 'view').length - before, 1);
  });
});

test('the page sets the goals\' order; a session cannot, and a wrong order is refused (step t53)', async () => {
  await withHub(async (hub) => {
    const q = await recordLib.askQuestion('shop', { question: 'Q?', recommendation: 'Yes', changes: [{ op: 'add', kind: 'goal', id: 'g1', value: { title: 'A' } }, { op: 'add', kind: 'goal', id: 'g2', value: { title: 'B' } }] }, hub.env);
    await recordLib.approve('shop', { id: q.id }, undefined, hub.env);
    const ids = () => JSON.parse(fs.readFileSync(path.join(stateLib.projectDir('shop', hub.env), 'plan.json'), 'utf8')).goals.map((g) => g.id);
    assert.notEqual((await hub.post('/hub/api/projects/shop/order', { goals: ['g2', 'g1'] })).status, 200, 'a session has no page key');
    assert.deepEqual(ids(), ['g1', 'g2']);
    const bad = await hub.post('/hub/api/projects/shop/order', { goals: ['g2'] }, { page: true });
    assert.equal(bad.status, 409, 'refused as the hub refuses any write');
    assert.match(JSON.stringify(await bad.json()), /every goal/);
    const before = (await (await hub.get('/hub/api/projects/shop')).json()).orderAt;
    assert.equal(before, null, 'never set yet');
    const r = await hub.post('/hub/api/projects/shop/order', { goals: ['g2', 'g1'] }, { page: true });
    assert.equal(r.status, 200);
    assert.deepEqual(ids(), ['g2', 'g1']);
    // the answer says when the order was set, and every payload says when it last was: a page knows a plan has its write
    const at = (await r.json()).at;
    assert.match(at, /^\d{4}-\d{2}-\d{2}T/);
    assert.equal((await (await hub.get('/hub/api/projects/shop')).json()).orderAt, at);
  }, { projects: [{ name: 'shop', root: fs.mkdtempSync(path.join(os.tmpdir(), 'hub-order-root-')), settings: {} }] });
});

test('a session renames a goal or step with no page key; only the page undoes it (step t57)', async () => {
  await withHub(async (hub) => {
    const q = await recordLib.askQuestion('shop', { question: 'Q?', recommendation: 'Yes', changes: [{ op: 'add', kind: 'goal', id: 'g1', value: { title: 'Old' } }] }, hub.env);
    await recordLib.approve('shop', { id: q.id }, undefined, hub.env);
    const title = () => JSON.parse(fs.readFileSync(path.join(stateLib.projectDir('shop', hub.env), 'plan.json'), 'utf8')).goals[0].title;
    const r = await hub.post('/hub/api/projects/shop/rename', { id: 'g1', title: 'New' });
    assert.equal(r.status, 200);
    assert.equal(title(), 'New');
    assert.equal((await hub.post('/hub/api/projects/shop/rename', { id: 'g9', title: 'New' })).status, 409);
    assert.equal((await hub.post('/hub/api/projects/shop/rename-undo', { id: 'g1' })).status, 403, 'a session has no page key');
    assert.equal(title(), 'New');
    const u = await hub.post('/hub/api/projects/shop/rename-undo', { id: 'g1' }, { page: true });
    assert.equal(u.status, 200);
    assert.equal(title(), 'Old');
  }, { projects: [{ name: 'shop', root: fs.mkdtempSync(path.join(os.tmpdir(), 'hub-rename-root-')), settings: {} }] });
});

test('a session holds a step with no page key; a refusal answers with the problems (step t58)', async () => {
  await withHub(async (hub) => {
    const q = await recordLib.askQuestion('shop', { question: 'Q?', recommendation: 'Yes', changes: [{ op: 'add', kind: 'goal', id: 'g1', value: { title: 'G' } }, { op: 'add', kind: 'step', id: 's1', value: { goal: 'g1', title: 'S', touches: ['a.mjs'] } }] }, hub.env);
    await recordLib.approve('shop', { id: q.id }, undefined, hub.env);
    const open = await recordLib.askQuestion('shop', { question: 'Which layout?', recommendation: 'Yes', changes: [{ op: 'add', kind: 'goal', id: 'g2', value: { title: 'H' } }] }, hub.env);
    const held = () => JSON.parse(fs.readFileSync(path.join(stateLib.projectDir('shop', hub.env), 'plan.json'), 'utf8')).steps[0].held;
    const r = await hub.post('/hub/api/projects/shop/hold', { step: 's1', on: open.id, reason: 'Waits on the layout pick' });
    assert.equal(r.status, 200);
    assert.equal(held().on, open.id);
    const bad = await hub.post('/hub/api/projects/shop/hold', { step: 's1', on: 'q-nothing', reason: 'r' });
    assert.ok(bad.status >= 400 && bad.status < 500, String(bad.status));
    assert.match(JSON.stringify(await bad.json()), /q-nothing/);
    assert.equal((await hub.post('/hub/api/projects/shop/hold', { step: 's1', off: true })).status, 200);
    assert.equal(held(), undefined);
  }, { projects: [{ name: 'shop', root: fs.mkdtempSync(path.join(os.tmpdir(), 'hub-hold-root-')), settings: {} }] });
});
