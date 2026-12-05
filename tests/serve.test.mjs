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
import { shopApp, scanAndBuild, cleanup, REPO } from './helpers.mjs';

let root, server, base, token;
before(async () => {
  root = shopApp();
  scanAndBuild(root);
  const port = 20000 + Math.floor(Math.random() * 20000);
    server = spawn(process.execPath, [path.join(root, 'floorplan', 'serve.mjs'), '--port', String(port), '--no-open'], {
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
  const child = spawn(process.execPath, [path.join(hubRoot, 'floorplan', 'serve.mjs'), '--map', path.join(hubRoot, 'floorplan'), '--state', stateFile, '--port', String(port), '--no-open', ...extra], {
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
    const { scriptBlocks } = await import(path.join(s.hubRoot, 'floorplan', 'page-safety.mjs'));
    const want = new Set(scriptBlocks(html).map((b) => `'sha256-${crypto.createHash('sha256').update(b.body.replace(/\r\n?/g, '\n')).digest('base64')}'`));
    const csp = /Content-Security-Policy" [^>]*content="([^"]*)"/.exec(html)[1];
    const got = new Set(/script-src ([^;]*)/.exec(csp)[1].split(/\s+/));
    assert.deepEqual(got, want);
    assert.ok(fs.existsSync(s.stateFile), 'the record is where --state said');
    assert.ok(!fs.existsSync(path.join(s.hubRoot, 'floorplan', '.cache', 'server.json')), 'nothing in the map folder');
  } finally { await s.stop(); }
});

test('behind the hub: a value with markup cannot break out of the script', async () => {
  const s = await startHubServer({ FLOORPLAN_HUB: JSON.stringify({ ...HUB, project: '</script><b>x' }) });
  try {
    const html = await (await fetch(s.url + '/')).text();
    assert.ok(!html.includes('</script><b>x'));
    assert.ok(html.includes('\\u003c/script\\u003e'));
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
  assert.ok(fs.existsSync(path.join(root, 'floorplan', '.cache', 'server.json')));
  const html = await (await fetch(base + '/')).text();
  assert.match(html, /data-floorplan-policy="local"/);
  assert.ok(!html.includes('window.FLOORPLAN_HUB='));
  assert.doesNotMatch(html, /frame-src/);
});

test('the viewer and its add-ons reach the server only through API, never a bare /api/ path', () => {
  const dir = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'skills', 'floorplan', 'assets');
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
