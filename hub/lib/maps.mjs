// Each project's map is served by the map's own server (skills/floorplan/assets/serve.mjs from this clone),
// started by the hub as a child on its own port, and reached only through the hub under /p/<project>/.
// The hub checks the browser's Host and Origin against its own address first; the child then sees requests
// as if from its own page (Host and Origin rewritten to its address), and still wants its own token.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stateDir, projectDir, readJson } from './state.mjs';

const CLONE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SERVE = path.join(CLONE, 'skills', 'floorplan', 'assets', 'serve.mjs');
const FIRST_PORT = 4400;
const LAST_PORT = 4599;
const START_WAIT = 20000;

// name -> { child, ready: Promise<{ port, token }>, port }
const running = new Map();
// ports handed to a child that may not be listening yet
const handedOut = new Set();

/** The hub's settings for the map page; set once by the server before any map starts. */
let hubSettings = null;
export function configureMaps({ token, pageKey }) {
  hubSettings = { token, pageKey };
}

const rootOf = (name, env) => readJson(path.join(projectDir(name, env), 'hub.json')).root;
export const graphFile = (root) => path.join(root, 'floorplan', 'graph.json');
export const hasMap = (root) => typeof root === 'string' && fs.existsSync(graphFile(root));

// A port nothing on 127.0.0.1 is listening on, from FIRST_PORT up.
function freePort(port = FIRST_PORT) {
  if (port > LAST_PORT) return Promise.reject(new Error(`no free port between ${FIRST_PORT} and ${LAST_PORT}`));
  if (handedOut.has(port)) return freePort(port + 1);
  return new Promise((resolve) => {
    const probe = http.createServer();
    probe.once('error', () => resolve(freePort(port + 1)));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(port)));
  });
}

/** Starts the project's map server, or returns the one already running: Promise<{ port, token }>. */
export function startMap(name, env = process.env) {
  const have = running.get(name);
  if (have) return have.ready;
  if (!hubSettings) return Promise.reject(new Error('the hub has not given the map its settings'));
  const entry = { child: null, port: null };
  entry.ready = (async () => {
    const root = rootOf(name, env);
    if (!hasMap(root)) throw new Error('This project has no map yet.');
    const port = await freePort();
    handedOut.add(port);
    const mapsDir = path.join(stateDir(env), 'maps');
    fs.mkdirSync(mapsDir, { recursive: true, mode: 0o700 });
    const state = path.join(mapsDir, `${name}.json`);
    const hub = { base: '/hub/', token: hubSettings.token, project: name, pageKey: hubSettings.pageKey, mapBase: `/p/${name}/` };
    const child = spawn(process.execPath, [SERVE, '--map', path.join(root, 'floorplan'), '--state', state, '--no-open', '--port', String(port)], {
      cwd: root, env: { ...process.env, FLOORPLAN_HUB: JSON.stringify(hub) }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    entry.child = child;
    child.on('exit', () => { if (running.get(name) === entry) running.delete(name); handedOut.delete(port); });
    const started = await new Promise((resolve, reject) => {
      let out = '';
      const timer = setTimeout(() => { child.kill(); reject(new Error(`the map server did not start in time. ${out.trim()}`)); }, START_WAIT);
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (d) => {
        if (out.length < 20000) out += d;
        const m = /Floorplan: http:\/\/127\.0\.0\.1:(\d+)/.exec(out);
        if (m) { clearTimeout(timer); resolve(Number(m[1])); }
      });
      child.stderr.on('data', (d) => { if (out.length < 20000) out += d; });
      child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`the map server stopped (${code}). ${out.trim()}`)); });
      child.once('error', (e) => { clearTimeout(timer); reject(e); });
    });
    entry.port = started;
    let token = null;
    try { const s = readJson(state); if (s.pid === child.pid) token = s.token; } catch { /* the map server could not record itself */ }
    return { port: started, token };
  })();
  running.set(name, entry);
  entry.ready.catch(() => { if (running.get(name) === entry) running.delete(name); });
  return entry.ready;
}

/** Stops the project's map server; resolves when it has exited. */
export function stopMap(name) {
  const entry = running.get(name);
  running.delete(name);
  const child = entry && entry.child;
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const force = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } }, 3000);
    child.once('exit', () => { clearTimeout(force); resolve(); });
    try { child.kill('SIGTERM'); } catch { clearTimeout(force); resolve(); }
  });
}

/** Stops every map server: on the hub's way out. stopAllNow sends the signal and does not wait. */
export const stopAll = () => Promise.all([...running.keys()].map(stopMap));
export function stopAllNow() {
  for (const { child } of running.values()) { try { if (child) child.kill('SIGTERM'); } catch { /* gone */ } }
}

// Headers that belong to one connection and are never passed on.
const HOP = ['connection', 'keep-alive', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade'];
const plain = (res, status, text) => {
  if (res.headersSent) { res.destroy(); return; }
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(text);
};

/** Passes the request on to the project's map server at subpath (with the query), streaming both ways. */
export async function forward(req, res, name, subpath, env = process.env) {
  let port;
  try {
    ({ port } = await startMap(name, env));
  } catch (e) {
    return plain(res, 502, `The map for ${name} could not be started: ${e.message}`);
  }
  const u = new URL(req.url, 'http://hub');
  const headers = { ...req.headers };
  for (const h of HOP) delete headers[h];
  headers.host = `127.0.0.1:${port}`;
  if (headers.origin !== undefined) headers.origin = `http://127.0.0.1:${port}`;
  delete headers.referer;
  const up = http.request({ host: '127.0.0.1', port, method: req.method, path: subpath + u.search, headers }, (answer) => {
    const out = { ...answer.headers };
    for (const h of HOP) delete out[h];
    res.writeHead(answer.statusCode, out);
    answer.pipe(res);
  });
  up.on('error', () => plain(res, 502, `The map for ${name} did not answer.`));
  res.on('close', () => up.destroy());
  req.pipe(up);
}
