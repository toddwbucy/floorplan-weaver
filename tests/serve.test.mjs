// The map's local server: it listens only on this machine, and its API answers only the map page it
// served (a per-start token, from the same origin), so other websites can't use it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { MAP_DIR, shopApp, scanAndBuild, cleanup, REPO, importFile } from './helpers.mjs';

let root, server, base, token;
before(async () => {
  root = shopApp();
  scanAndBuild(root);
  const port = 20000 + Math.floor(Math.random() * 20000);
    server = spawn(process.execPath, [path.join(root, MAP_DIR, 'serve.mjs'), '--port', String(port), '--no-open'], {
    cwd: root, env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  base = await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`server didn't start: ${out}`)), 20000);
    server.stdout.on('data', (d) => { out += d; const m = /Floorplan: (http:\/\/\S+)/.exec(out); if (m) { clearTimeout(timer); resolve(m[1]); } });
    server.on('exit', (code) => reject(new Error(`server exited (${code}): ${out}`)));
  });
  token = /"token":"([0-9a-f]+)"/.exec(await (await fetch(base + '/')).text())?.[1];
});
after(async () => {
  // wait for the server to exit first: on Windows its working folder can't be removed while it runs
  if (server && server.exitCode === null) await new Promise((resolve) => { server.once('exit', resolve); server.kill(); });
  cleanup(root);
});

const api = (p, { headers = {}, ...opts } = {}) => fetch(base + p, { ...opts, headers: { 'content-type': 'application/json', ...headers } });

test('it listens on 127.0.0.1 only', () => {
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
});

test('the page it serves carries a fresh token', () => {
  assert.match(token || '', /^[0-9a-f]{32}$/);
});

test('API calls without the token are refused', async () => {
  assert.equal((await api('/api/flows')).status, 403);
  assert.equal((await api('/api/flows', { method: 'POST', body: '{}' })).status, 403);
  assert.equal((await api('/api/flows', { headers: { 'x-floorplan-token': 'wrong' } })).status, 403);
});

test('API calls with the token from another website are refused', async () => {
  const r = await api('/api/flows', { headers: { 'x-floorplan-token': token, origin: 'https://evil.example' } });
  assert.equal(r.status, 403);
});

/** A request to the server under another host name, as a site that rebinds its domain to 127.0.0.1 would send. */
const asHost = (host, p) => new Promise((resolve, reject) => {
  const u = new URL(base + p);
  http.get({ hostname: u.hostname, port: u.port, path: u.pathname, headers: { host, 'x-floorplan-token': token } }, (r) => { r.resume(); resolve(r.statusCode); }).on('error', reject);
});

test('requests under any other host name are refused, page included (DNS rebinding)', async () => {
  const port = new URL(base).port;
  assert.equal(await asHost(`evil.example:${port}`, '/'), 403);
  assert.equal(await asHost(`evil.example:${port}`, '/api/flows'), 403);
  assert.equal(await asHost('127.0.0.1:1', '/'), 403);
  assert.equal(await asHost(`localhost:${port}`, '/'), 200);
  assert.equal(await asHost(`127.0.0.1:${port}`, '/api/flows'), 200);
});

test('API calls with the token from the map itself work', async () => {
  const r = await api('/api/flows', { headers: { 'x-floorplan-token': token } });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { flows: [] });
});

test('files outside the map folder are never served', async () => {
  // including a neighbouring folder whose name starts with "floorplan"
  fs.mkdirSync(path.join(root, 'floorplan-old'));
  fs.writeFileSync(path.join(root, 'floorplan-old', 'notes.txt'), 'private notes');
  for (const p of ['/../shop-api/config.js', '/%2e%2e/shop-api/config.js', '/..%2fshop-api%2fconfig.js', '/..%2ffloorplan-old%2fnotes.txt']) {
    const r = await fetch(base + p);
    const body = await r.text();
    assert.ok(!body.includes('DB_PASSWORD') && !body.includes('private notes'), `${p} -> ${r.status}`);
  }
});

test('a malformed address gets an error, and the server keeps running', async () => {
  assert.equal((await fetch(base + '/%E0%A4%A')).status, 400);
  assert.equal((await fetch(base + '/')).status, 200);
});

// ---------- behind the hub ----------
// The hub starts this server with FLOORPLAN_HUB set and forwards /p/<project>/ to it.
const HUB = { base: '/hub/', token: 't', project: 'x', pageKey: 'k', mapBase: '/p/x/' };
async function startHubServer(env, extra = []) {
  const hubRoot = shopApp();
  scanAndBuild(hubRoot);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-hub-'));
  const stateFile = path.join(tmp, 's.json');
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, [path.join(hubRoot, MAP_DIR, 'serve.mjs'), '--map', path.join(hubRoot, MAP_DIR), '--state', stateFile, '--port', String(port), '--no-open', ...extra], {
    cwd: hubRoot, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const result = await new Promise((resolve) => {
    let out = '';
    const timer = setTimeout(() => resolve({ out: `timeout: ${out}` }), 20000);
    child.stdout.on('data', (d) => { out += d; const m = /Floorplan: (http:\/\/\S+)/.exec(out); if (m) { clearTimeout(timer); resolve({ url: m[1], out }); } });
    child.stderr.on('data', (d) => { out += d; });
    child.on('exit', (code) => { clearTimeout(timer); resolve({ exited: code, out }); });
  });
  const stop = async () => {
    if (child.exitCode === null) await new Promise((resolve) => { child.once('exit', resolve); child.kill(); });
    cleanup(hubRoot); fs.rmSync(tmp, { recursive: true, force: true });
  };
  return { ...result, hubRoot, tmp, stateFile, stop };
}

test('behind the hub: the page carries FLOORPLAN_HUB, a same-origin frame policy, and the record goes where it is told', async () => {
  const s = await startHubServer({ FLOORPLAN_HUB: JSON.stringify(HUB) });
  try {
    assert.ok(s.url, `started: ${s.out}`);
    const html = await (await fetch(s.url + '/')).text();
    assert.ok(html.includes('window.FLOORPLAN_HUB='), 'the hub settings are in the page');
    assert.match(html, /data-floorplan-policy="hub"/);
    assert.match(html, /frame-src 'self'/);
    assert.match(html, /connect-src 'self'/);
    // every inline script is allowed by hash, and nothing else is
    const { scriptBlocks } = await importFile(path.join(s.hubRoot, MAP_DIR, 'page-safety.mjs'));
    const want = new Set(scriptBlocks(html).map((b) => `'sha256-${crypto.createHash('sha256').update(b.body.replace(/\r\n?/g, '\n')).digest('base64')}'`));
    const csp = /Content-Security-Policy" [^>]*content="([^"]*)"/.exec(html)[1];
    const got = new Set(/script-src ([^;]*)/.exec(csp)[1].split(/\s+/));
    assert.deepEqual(got, want);
    assert.ok(fs.existsSync(s.stateFile), 'the record is where --state said');
    assert.ok(!fs.existsSync(path.join(s.hubRoot, MAP_DIR, '.cache', 'server.json')), 'nothing in the map folder');
  } finally { await s.stop(); }
});

test('behind the hub: the map server takes the token the hub gives it; on its own, or given something else, it makes its own', async () => {
  const T = 'ab'.repeat(16);
  const tokenOf = (s) => JSON.parse(fs.readFileSync(s.stateFile, 'utf8')).token;
  const s = await startHubServer({ FLOORPLAN_HUB: JSON.stringify(HUB), FLOORPLAN_MAP_TOKEN: T });
  try {
    assert.ok(s.url, `started: ${s.out}`);
    assert.equal(tokenOf(s), T);
    assert.ok((await (await fetch(s.url + '/')).text()).includes(T), 'the page carries it');
  } finally { await s.stop(); }
  // not behind the hub: the setting is not read
  const own = await startHubServer({ FLOORPLAN_MAP_TOKEN: T });
  try { assert.ok(own.url, `started: ${own.out}`); assert.notEqual(tokenOf(own), T); assert.match(tokenOf(own), /^[0-9a-f]{32}$/); } finally { await own.stop(); }
  // behind the hub, a value that is not a token is not used
  const odd = await startHubServer({ FLOORPLAN_HUB: JSON.stringify(HUB), FLOORPLAN_MAP_TOKEN: 'short' });
  try { assert.ok(odd.url, `started: ${odd.out}`); assert.match(tokenOf(odd), /^[0-9a-f]{32}$/); } finally { await odd.stop(); }
});

test('behind the hub: a value with markup cannot break out of the script', async () => {
  const s = await startHubServer({ FLOORPLAN_HUB: JSON.stringify({ ...HUB, project: '</script><b>x' }) });
  try {
    const html = await (await fetch(s.url + '/')).text();
    assert.ok(!html.includes('</script><b>x'));
    assert.ok(html.includes('\\u003c/script\\u003e'));
  } finally { await s.stop(); }
});

// The hub's stream says the map was rebuilt within a second of the write (step t65), sooner than this server's own
// watch reads the new page, so the page asked for then must already be the new one.
test('behind the hub: the page asked for right after a rebuild is the new one, and a half-written map keeps the old', async () => {
  const s = await startHubServer({ FLOORPLAN_HUB: JSON.stringify(HUB) });
  const index = path.join(s.hubRoot, MAP_DIR, 'index.html'), graph = path.join(s.hubRoot, MAP_DIR, 'graph.json');
  try {
    assert.ok(s.url, `started: ${s.out}`);
    const html = fs.readFileSync(index, 'utf8');
    const marked = html.replace('</title>', ' rebuilt-at-once</title>');
    assert.notEqual(marked, html);
    fs.writeFileSync(index + '.tmp', marked);
    fs.renameSync(index + '.tmp', index);
    assert.match(await (await fetch(s.url + '/')).text(), /rebuilt-at-once/, 'the new page, at once');
    // a graph.json that does not parse: the page served is the one before, and the server keeps running
    const text = fs.readFileSync(graph, 'utf8');
    fs.writeFileSync(graph, '{ half');
    fs.writeFileSync(index, marked.replace('rebuilt-at-once', 'half-built'));
    const got = await (await fetch(s.url + '/')).text();
    assert.match(got, /rebuilt-at-once/);
    assert.doesNotMatch(got, /half-built/);
    // the map whole again: the next page is the new one
    fs.writeFileSync(graph, text);
    assert.match(await (await fetch(s.url + '/')).text(), /half-built/);
    // a build renames a new file over the page: told apart by its file number too, also with the same time and size
    const second = 1_700_000_000; // a whole second, so both files can carry exactly the same time
    fs.utimesSync(index, second, second);
    assert.match(await (await fetch(s.url + '/')).text(), /half-built/);
    const was = fs.statSync(index);
    fs.writeFileSync(index + '.tmp', marked.replace('rebuilt-at-once', 'renamed-ok'));
    fs.utimesSync(index + '.tmp', second, second);
    fs.renameSync(index + '.tmp', index);
    assert.equal(fs.statSync(index).mtimeMs, was.mtimeMs, 'the same time');
    assert.equal(fs.statSync(index).size, was.size, 'and size');
    assert.match(await (await fetch(s.url + '/')).text(), /renamed-ok/, 'the new page');
  } finally { await s.stop(); }
});

test('behind the hub: settings that do not parse, or lack a part, stop it with a plain message', async () => {
  for (const bad of ['not json', JSON.stringify({ base: '/hub/', token: 't' }), JSON.stringify({ ...HUB, mapBase: 5 })]) {
    const s = await startHubServer({ FLOORPLAN_HUB: bad });
    try {
      assert.ok(s.exited, `refused ${bad}: ${s.out}`);
      assert.match(s.out, /hub/i);
      assert.doesNotMatch(s.out, /\bat .*\.mjs:\d+/, 'no stack trace');
    } finally { await s.stop(); }
  }
});

test('a standalone map still keeps its record in its own .cache and uses the local policy', async () => {
  assert.ok(fs.existsSync(path.join(root, MAP_DIR, '.cache', 'server.json')));
  const html = await (await fetch(base + '/')).text();
  assert.match(html, /data-floorplan-policy="local"/);
  assert.ok(!html.includes('window.FLOORPLAN_HUB='));
  assert.doesNotMatch(html, /frame-src/);
});

test('the viewer and its add-ons reach the server only through API, never a bare /api/ path', () => {
  const dir = path.join(REPO, 'skills', 'floorplan', 'assets');
  const files = [path.join(dir, 'viewer.html'), ...fs.readdirSync(path.join(dir, 'ui')).filter((n) => n.endsWith('.js')).map((n) => path.join(dir, 'ui', n))];
  for (const f of files) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /['"`]\/api\/|fetch\(\s*['"`]\/['"`]/, f);
});

test('a served map with no flows says so in the Flows menu, as an exported copy does', () => {
  const html = fs.readFileSync(path.join(REPO, 'skills', 'floorplan', 'assets', 'viewer.html'), 'utf8');
  const src = /^function renderFlowMenu\(\) \{[\s\S]*?^\}$/m.exec(html)?.[0];
  assert.ok(src, 'viewer.html has renderFlowMenu');
  const menu = (exported, flows) => {
    const fm = { innerHTML: '', querySelectorAll: () => [] };
    const esc = (s) => String(s);
    new Function('fm', 'G', 'EXPORTED', 'h', 'hk', 'iconI', `${src}; renderFlowMenu();`)(fm, { flows }, exported, esc, esc, () => '');
    return fm.innerHTML;
  };
  assert.match(menu(false, []), /No flows yet\./);
  assert.match(menu(true, []), /No flows in this copy\./);
  const one = [{ id: 'f1', title: 'Refund', steps: [{}, {}], description: '' }];
  assert.doesNotMatch(menu(false, one), /No flows/);
  assert.match(menu(false, one), /Refund/);
});

// ---------- saving: never through a link, keeping private files private, and never stopping the server ----------
const POSIX_PERMS = process.platform === 'win32' || process.getuid?.() === 0 ? 'POSIX permissions (not Windows, not root)' : false;
const mode = (f) => fs.statSync(f).mode & 0o777;

test('a saved dismissal keeps a private file private, and a new flows file is made private', { skip: POSIX_PERMS }, async () => {
  const dismissed = path.join(root, MAP_DIR, 'health-dismissed.json');
  fs.writeFileSync(dismissed, JSON.stringify({ dismissed: [] }));
  fs.chmodSync(dismissed, 0o600);
  const d = await api('/api/health/dismissed', { method: 'POST', headers: { 'x-floorplan-token': token }, body: JSON.stringify({ id: 'x1', reason: 'a private note' }) });
  assert.equal(d.status, 200);
  assert.equal(mode(dismissed), 0o600, 'the replaced file keeps its mode');
  const flows = path.join(root, MAP_DIR, 'custom-flows.json');
  fs.rmSync(flows, { force: true });
  const f = await api('/api/flows', { method: 'POST', headers: { 'x-floorplan-token': token }, body: JSON.stringify({ flow: { id: 'f1', title: 'T', steps: [{ ref: 'a' }, { ref: 'b' }] } }) });
  assert.equal(f.status, 200);
  assert.equal(mode(flows), 0o600, 'a new file is private to its owner');
});

test('a save the map folder refuses gets a 500 with a plain message, and the server keeps running', { skip: POSIX_PERMS }, async () => {
  const dir = path.join(root, MAP_DIR);
  fs.chmodSync(dir, 0o555);
  try {
    const r = await api('/api/flows', { method: 'POST', headers: { 'x-floorplan-token': token }, body: JSON.stringify({ flow: { id: 'f2', title: 'T', steps: [{ ref: 'a' }, { ref: 'b' }] } }) });
    assert.equal(r.status, 500);
    assert.match((await r.json()).error, /^Couldn't save the flow: the map folder could not be written/);
    const d = await api('/api/health/dismissed', { method: 'POST', headers: { 'x-floorplan-token': token }, body: JSON.stringify({ id: 'x2' }) });
    assert.equal(d.status, 500);
  } finally { fs.chmodSync(dir, 0o755); }
  assert.equal(server.exitCode, null, 'still running');
  assert.equal((await fetch(base + '/')).status, 200);
  assert.equal((await api('/api/flows', { headers: { 'x-floorplan-token': token } })).status, 200);
});

test('removing a flow the map folder does not hold works when the folder can\'t be written; removing one it holds gets a 500', { skip: POSIX_PERMS }, async () => {
  const dir = path.join(root, MAP_DIR);
  const held = await api('/api/flows', { method: 'POST', headers: { 'x-floorplan-token': token }, body: JSON.stringify({ flow: { id: 'held', title: 'T', steps: [{ ref: 'a' }, { ref: 'b' }] } }) });
  assert.equal(held.status, 200);
  fs.chmodSync(dir, 0o555);
  try {
    // a flow kept only in a browser: nothing to write, so the answer is ok
    const r = await api('/api/flows', { method: 'DELETE', headers: { 'x-floorplan-token': token }, body: JSON.stringify({ id: 'browser-only' }) });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).held, false);
    const h = await api('/api/flows', { method: 'DELETE', headers: { 'x-floorplan-token': token }, body: JSON.stringify({ id: 'held' }) });
    assert.equal(h.status, 500);
    assert.match((await h.json()).error, /^Couldn't remove the flow: the map folder could not be written/);
  } finally { fs.chmodSync(dir, 0o755); }
  assert.equal((await api('/api/flows', { method: 'DELETE', headers: { 'x-floorplan-token': token }, body: JSON.stringify({ id: 'held' }) })).status, 200);
});

test('an export named inside the map folder replaces a link standing there, and never writes through it', { skip: process.platform === 'win32' && 'making symlinks needs extra rights on Windows' }, async () => {
  const { execFileSync } = await import('node:child_process');
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-export-outside-'));
  const target = path.join(outside, 'keep.html');
  fs.writeFileSync(target, 'mine');
  const dest = path.join(root, MAP_DIR, 'named-map.html');
  fs.symlinkSync(target, dest);
  try {
    execFileSync(process.execPath, [path.join(root, MAP_DIR, 'serve.mjs'), '--export', dest], { cwd: root, encoding: 'utf8' });
    assert.equal(fs.readFileSync(target, 'utf8'), 'mine', 'what the link pointed at is unchanged');
    assert.ok(fs.lstatSync(dest).isFile(), 'the export is a file of its own');
  } finally { fs.rmSync(dest, { force: true }); fs.rmSync(outside, { recursive: true, force: true }); }
});

test('an export inside the map folder whose name starts with two dots is inside, and never written through a link', { skip: process.platform === 'win32' && 'making symlinks needs extra rights on Windows' }, async () => {
  const { execFileSync } = await import('node:child_process');
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-export-dots-'));
  const target = path.join(outside, 'keep.html');
  fs.writeFileSync(target, 'mine');
  // ..shared.html is a file name in the map folder, not a way out of it
  const dest = path.join(root, MAP_DIR, '..shared.html');
  fs.symlinkSync(target, dest);
  try {
    execFileSync(process.execPath, [path.join(root, MAP_DIR, 'serve.mjs'), '--export', dest], { cwd: root, encoding: 'utf8' });
    assert.equal(fs.readFileSync(target, 'utf8'), 'mine', 'what the link pointed at is unchanged');
    assert.ok(fs.lstatSync(dest).isFile(), 'the export is a file of its own');
  } finally { fs.rmSync(dest, { force: true }); fs.rmSync(outside, { recursive: true, force: true }); }
});

test('the page removes a flow only when the map\'s server says so, and keeps it with the reason otherwise', async () => {
  const vm = await import('node:vm');
  const html = fs.readFileSync(path.join(REPO, 'skills', 'floorplan', 'assets', 'viewer.html'), 'utf8');
  const code = /const serverApi = [\s\S]*?\n(?=async function loadCustomFlows)/.exec(html)?.[0];
  assert.ok(code, 'the page removes flows through serverApi and deleteCustomFlow');
  const toasts = [], saved = {};
  const error = 'Couldn\'t remove the flow: the map folder could not be written (EACCES).';
  let answer = { ok: false, status: 500, json: async () => ({ error }) };
  const ctx = {
    API: '/', FLOWS_KEY: 'flows', window: { FLOORPLAN_SERVER: { token: 't' } },
    G: { flows: [{ id: 'f1', title: 'Checkout', custom: true }] }, state: {},
    store: { get: (k, d) => saved[k] ?? d, set: (k, v) => { saved[k] = v; } },
    stopFlow() {}, renderFlowMenu() {}, toast: (t) => toasts.push(t),
    fetch: async () => answer,
  };
  vm.runInNewContext(code + '\nthis.deleteCustomFlow = deleteCustomFlow;', ctx);
  const ids = () => JSON.stringify(ctx.G.flows.map((f) => f.id));
  // the server's 500: the flow stays on the page and in this browser, with the server's words
  saved.flows = [{ id: 'f1', title: 'Checkout' }];
  await ctx.deleteCustomFlow('f1');
  assert.equal(ids(), '["f1"]', 'the flow stays on the page');
  assert.equal(saved.flows.length, 1, 'and in this browser');
  assert.equal(toasts.at(-1), error);
  // an error status without words says "remove", not "save"
  answer = { ok: false, status: 502, json: async () => { throw new Error('not JSON'); } };
  await ctx.deleteCustomFlow('f1');
  assert.equal(toasts.at(-1), 'The map server could not remove this (status 502).');
  // a server restarted since the page opened (403): reload
  answer = { ok: false, status: 403, json: async () => ({}) };
  await ctx.deleteCustomFlow('f1');
  assert.equal(toasts.at(-1), 'The map\'s server has restarted since this page opened. Reload the page and try again.');
  // a server not reached, for a flow the page never saw on the server (another tab may have saved it): it stays
  ctx.G.flows.push({ id: 'b1', title: 'Mine', custom: true });
  ctx.fetch = async () => { throw new TypeError('Failed to fetch'); };
  await ctx.deleteCustomFlow('b1');
  assert.equal(ids(), '["f1","b1"]');
  assert.equal(toasts.at(-1), 'Couldn\'t reach the map server, so the flow was not removed.');
  // the server answers ok (it held the flow or not): it goes from the page and from this browser
  ctx.fetch = async () => ({ ok: true, status: 200, json: async () => ({ flows: [], held: false }) });
  await ctx.deleteCustomFlow('b1');
  await ctx.deleteCustomFlow('f1');
  assert.equal(ctx.G.flows.length, 0);
  assert.equal(saved.flows.length, 0);
  // a map opened as a file has no server: the flow goes from this browser only, and nothing is fetched
  ctx.window.FLOORPLAN_SERVER = undefined;
  ctx.fetch = async () => assert.fail('no server to ask');
  ctx.G.flows.push({ id: 'b2', title: 'Offline', custom: true });
  saved.flows = [{ id: 'b2', title: 'Offline' }];
  await ctx.deleteCustomFlow('b2');
  assert.equal(ctx.G.flows.length, 0);
  assert.equal(saved.flows.length, 0);
});
