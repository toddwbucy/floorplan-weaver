// @ts-check
// Each project's map is served by the map's own server (skills/floorplan/assets/serve.mjs from this clone),
// started by the hub as a child on its own port, and reached only through the hub under /p/<project>/.
// The hub checks the browser's Host and Origin against its own address first; the child then sees requests
// as if from its own page (Host and Origin rewritten to its address), and still wants its own token.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MAP_DIR, writeMapFile, mapDirProblem } from '../../skills/floorplan/scripts/lib/common.mjs';
import { renderPage, pageStamp, graphStamp } from '../../skills/floorplan/scripts/lib/page.mjs';
import { withPolicy } from '../../skills/floorplan/assets/page-safety.mjs';
import { stateDir, projectDir, readJson, readSettings } from './state.mjs';
/** @typedef {import('./state.mjs').Env} Env */
/** @typedef {import('../types.js').Settings} Settings */
/** @typedef {import('node:http').IncomingMessage} IncomingMessage */
/** @typedef {import('node:http').ServerResponse} ServerResponse */
/** @typedef {{ child: import('node:child_process').ChildProcess | null, port: number | null, ready?: Promise<{ port: number, token: string | null }> }} MapEntry */

const CLONE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SERVE = path.join(CLONE, 'skills', 'floorplan', 'assets', 'serve.mjs');
const FIRST_PORT = 4400;
const LAST_PORT = 4599;
const START_WAIT = 20000;
/** Sent as a header with every HTML page the hub serves, the map page included: only the hub may frame it. */
export const FRAME_POLICY = "frame-ancestors 'self'";

// name -> { child, ready: Promise<{ port, token }>, port }
/** @type {Map<string, MapEntry>} */
const running = new Map();
// ports handed to a child that may not be listening yet
/** @type {Set<number>} */
const handedOut = new Set();
/** Each project's map token, made once for as long as the hub runs: a map server started again takes the same one,
 * so a map page opened before it stopped still saves its flows and dismissals. @type {Map<string, string>} */
const mapTokens = new Map();

/**
 * heldPorts() -> the ports handed to a map server that is starting or running (for the tests).
 * @returns {number[]}
 */
export const heldPorts = () => [...handedOut];

/**
 * bannerPort(out) -> the port in the map server's "Floorplan: http://127.0.0.1:<port>" line, read only once the
 * line is whole (a banner that arrives in two pieces would otherwise give a port cut short), or null.
 * @param {string} out
 * @returns {number | null}
 */
export function bannerPort(out) {
  const m = /Floorplan: http:\/\/127\.0\.0\.1:(\d+)\r?\n/.exec(out);
  return m ? Number(m[1]) : null;
}

/**
 * relay(answer, res): the map server's answer streamed on to the browser. An answer cut off before its end (the
 * map server stopped) cuts the browser's response off too, so it never waits for the rest.
 * @param {IncomingMessage} answer
 * @param {ServerResponse} res
 * @returns {void}
 */
export function relay(answer, res) {
  answer.on('error', () => res.destroy());
  answer.on('close', () => { if (!answer.complete) res.destroy(); });
  answer.pipe(res);
}

/**
 * The hub's settings for the map page; set once by the server before any map starts.
 * @type {{ token: string, pageKey: string } | null}
 */
let hubSettings = null;
/**
 * @param {{ token: string, pageKey: string }} settings
 * @returns {void}
 */
export function configureMaps({ token, pageKey }) {
  hubSettings = { token, pageKey };
}

/**
 * @param {string} name
 * @param {Env} env
 * @returns {string}
 */
const rootOf = (name, env) => readSettings(path.join(projectDir(name, env), 'hub.json')).root;
/**
 * graphFile(root) -> the map's graph.json in the project's map folder (.floorplan_weaver/). An older map in a
 * floorplan/ folder is not read: the project shows the page with an empty map until its map is built again.
 * @param {string} root
 * @returns {string}
 */
export const graphFile = (root) => path.join(root, MAP_DIR, 'graph.json');
/**
 * hasMap(root): whether the project's map has been drawn: its graph.json and its page. Only the page the build
 * writes counts: the old-map line says to copy an old map's architecture.json and descriptions/, never its page,
 * and a graph.json alone (from a build that stopped, or copied by hand) is not a map the server can show.
 * @param {unknown} root
 * @returns {boolean}
 */
export const hasMap = (root) => typeof root === 'string' && fs.existsSync(graphFile(root)) && fs.existsSync(path.join(root, MAP_DIR, 'index.html'));
/**
 * mapStamp(root): the map page's stamp, new with every write of its index.html (a build renames a new file over
 * it, so its file number changes even when its time does not), or null when the project has no map. A page that
 * kept another stamp was made from an older map (step t65).
 * @param {unknown} root
 * @returns {string | null}
 */
export function mapStamp(root) {
  if (!hasMap(root)) return null;
  try {
    const st = fs.statSync(path.join(/** @type {string} */ (root), MAP_DIR, 'index.html'));
    return `${st.mtimeMs}-${st.ino}-${st.size}`;
  } catch { return null; }
}

/**
 * freshenPage(root, say) -> 'current' | 'rebuilt' | 'failed'. The project's page carries the stamp of the page code
 * it was made with and the stamp of its map; when the first is not this hub's own, or the second is not the
 * graph.json beside it (or it has none), the page is made again from graph.json, exactly as the build writes it,
 * and written in place. No program runs, and nothing but index.html
 * changes. A page that cannot be made again is left as it is, and say() is told why.
 * @param {string} root
 * @param {(line: string) => void} [say]
 * @returns {'current' | 'rebuilt' | 'failed'}
 */
export function freshenPage(root, say = (line) => console.error(line)) {
  const dir = path.join(root, MAP_DIR);
  const file = path.join(dir, 'index.html');
  let wrote = false;
  try {
    // never through a linked map folder, nor one with a file where its folders go: the scripts refuse those too
    const problem = mapDirProblem(dir);
    if (problem) throw new Error(problem);
    const graphPath = path.join(dir, 'graph.json');
    const head = fs.readFileSync(file, 'utf8').slice(0, 200000);
    // the stamps of the page on disk: as first read, then as the hub itself last wrote it
    let code = (/<meta name="floorplan-page" content="([0-9a-f]{64})">/.exec(head) || [])[1];
    let made = (/<meta name="floorplan-graph" content="([0-9a-f]{64})">/.exec(head) || [])[1];
    // a build may write graph.json while the page is being made: made again from what it wrote, at most twice more
    for (let tries = 0; tries < 3; tries++) {
      const text = fs.readFileSync(graphPath, 'utf8');
      /** @type {{ project?: { name?: unknown }, meta?: unknown, nodes?: unknown, files?: unknown }} */
      const graph = JSON.parse(text);
      // the parts the viewer reads as it starts: without them the new page would not show, and the old one may
      if (!graph || typeof graph !== 'object' || Array.isArray(graph) || !graph.meta || typeof graph.meta !== 'object' || !Array.isArray(graph.nodes) || !Array.isArray(graph.files)) throw new Error('graph.json is not a map');
      // current: this hub's page code, over the map in graph.json (a page a newer build's graph moved past is not)
      if (code === pageStamp() && made === graphStamp(graph)) return wrote ? 'rebuilt' : 'current';
      const name = graph.project && typeof graph.project.name === 'string' && graph.project.name ? graph.project.name : path.basename(root);
      writeMapFile(dir, file, withPolicy(renderPage(graph, { title: `${name} map` }), 'local'));
      wrote = true;
      code = pageStamp();
      made = graphStamp(graph);
      if (fs.readFileSync(graphPath, 'utf8') === text) {
        say(`The page of ${root} was made again with this hub's page code.`);
        return 'rebuilt';
      }
    }
    // a page was written, from a graph a build has since replaced: it carries that graph's stamp, so the next start
    // makes it again
    say(`The page of ${root} was made again, but graph.json kept changing meanwhile; it is checked again at the next start.`);
    return 'rebuilt';
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    // a retry that failed after a page was written: that page stands, made from the graph.json read first, and its
    // graph stamp sends the next start to make it again
    if (wrote) { say(`The page of ${root} was made again from an earlier graph.json, then: ${why}; it is checked again at the next start.`); return 'rebuilt'; }
    say(`The page of ${root} could not be made again, so the old one is kept: ${why}`);
    return 'failed';
  }
}

/**
 * A port nothing on 127.0.0.1 is listening on, from FIRST_PORT up.
 * @param {number} [port]
 * @returns {Promise<number>}
 */
function freePort(port = FIRST_PORT) {
  if (port > LAST_PORT) return Promise.reject(new Error(`no free port between ${FIRST_PORT} and ${LAST_PORT}`));
  if (handedOut.has(port)) return freePort(port + 1);
  return new Promise((resolve) => {
    const probe = http.createServer();
    probe.once('error', () => resolve(freePort(port + 1)));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(port)));
  });
}

/**
 * The project's map token for this run of the hub, made the first time it is asked for.
 * @param {string} name
 * @returns {string}
 */
function mapTokenFor(name) {
  let t = mapTokens.get(name);
  if (!t) { t = crypto.randomBytes(16).toString('hex'); mapTokens.set(name, t); }
  return t;
}

/**
 * Starts the project's map server, or returns the one already running: Promise<{ port, token }>.
 * @param {string} name
 * @param {Env} [env]
 * @returns {Promise<{ port: number, token: string | null }>}
 */
export function startMap(name, env = process.env) {
  const have = running.get(name);
  if (have && have.ready) return have.ready;
  if (!hubSettings) return Promise.reject(new Error('the hub has not given the map its settings'));
  const settings = hubSettings;
  /** @type {MapEntry} */
  const entry = { child: null, port: null };
  const ready = (async () => {
    const root = rootOf(name, env);
    if (!hasMap(root)) throw new Error('This project has no map yet.');
    // the page brought up to this hub's page code before it is served
    freshenPage(root);
    const port = await freePort();
    // stopped while the port was being found: nothing is started, so nothing is left running untracked
    if (running.get(name) !== entry) throw new Error('the map server was stopped before it started');
    const mapsDir = path.join(stateDir(env), 'maps');
    fs.mkdirSync(mapsDir, { recursive: true, mode: 0o700 });
    const state = path.join(mapsDir, `${name}.json`);
    /** @type {import('../types.js').HubPageConfig} */
    const hub = { base: '/hub/', token: settings.token, project: name, pageKey: settings.pageKey, mapBase: `/p/${name}/` };
    // the port is held from here until the child is gone (no await in between, so no other start can take it); if
    // the map server has to take another, that one is held instead
    let held = port;
    handedOut.add(held);
    /** @type {import('node:child_process').ChildProcessByStdio<null, import('node:stream').Readable, import('node:stream').Readable>} */
    let child;
    try {
      child = spawn(process.execPath, [SERVE, '--map', path.join(root, MAP_DIR), '--state', state, '--no-open', '--port', String(port)], {
        cwd: root, env: { ...process.env, FLOORPLAN_HUB: JSON.stringify(hub), FLOORPLAN_MAP_TOKEN: mapTokenFor(name) }, stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) { handedOut.delete(held); throw e; }
    entry.child = child;
    child.on('exit', () => { if (running.get(name) === entry) running.delete(name); handedOut.delete(held); });
    child.on('error', () => { if (child.exitCode === null && child.pid === undefined) handedOut.delete(held); });
    /** @type {number} */
    const started = await new Promise((resolve, reject) => {
      let out = '';
      const timer = setTimeout(() => { child.kill(); reject(new Error(`the map server did not start in time. ${out.trim()}`)); }, START_WAIT);
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (d) => {
        if (out.length < 20000) out += d;
        const found = bannerPort(out);
        if (found !== null) { clearTimeout(timer); resolve(found); }
      });
      child.stderr.on('data', (d) => { if (out.length < 20000) out += d; });
      child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`the map server stopped (${code}). ${out.trim()}`)); });
      child.once('error', (e) => { clearTimeout(timer); reject(e); });
    });
    entry.port = started;
    if (started !== held && child.exitCode === null) { handedOut.delete(held); handedOut.add(started); held = started; }
    let token = null;
    try {
      /** @type {{ pid?: number, token?: string }} */
      const s = readJson(state);
      if (s.pid === child.pid && typeof s.token === 'string') token = s.token;
    } catch { /* the map server could not record itself */ }
    return { port: started, token };
  })();
  entry.ready = ready;
  running.set(name, entry);
  ready.catch(() => { if (running.get(name) === entry) running.delete(name); });
  return ready;
}

/**
 * Stops the project's map server; resolves when it has exited.
 * @param {string} name
 * @returns {Promise<void>}
 */
export function stopMap(name) {
  const entry = running.get(name);
  running.delete(name);
  const child = entry && entry.child;
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise(/** @param {(value?: void) => void} resolve */ (resolve) => {
    const force = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } }, 3000);
    child.once('exit', () => { clearTimeout(force); resolve(); });
    try { child.kill('SIGTERM'); } catch { clearTimeout(force); resolve(); }
  });
}

/**
 * Stops every map server: on the hub's way out. stopAllNow sends the signal and does not wait.
 * @returns {Promise<void[]>}
 */
export const stopAll = () => Promise.all([...running.keys()].map(stopMap));
/** @returns {void} */
export function stopAllNow() {
  for (const { child } of running.values()) { try { if (child) child.kill('SIGTERM'); } catch { /* gone */ } }
}

// Headers that belong to one connection and are never passed on.
const HOP = ['connection', 'keep-alive', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade'];
/**
 * @param {ServerResponse} res
 * @param {number} status
 * @param {string} text
 */
const plain = (res, status, text) => {
  if (res.headersSent) { res.destroy(); return; }
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(text);
};

/**
 * Passes the request on to the project's map server at subpath (with the query), streaming both ways.
 * @param {IncomingMessage} req
 * @param {ServerResponse} res
 * @param {string} name
 * @param {string} subpath
 * @param {Env} [env]
 * @returns {Promise<void>}
 */
export async function forward(req, res, name, subpath, env = process.env) {
  /** @type {number} */
  let port;
  try {
    ({ port } = await startMap(name, env));
  } catch (e) {
    return plain(res, 502, `The map for ${name} could not be started: ${e instanceof Error ? e.message : String(e)}`);
  }
  const u = new URL(req.url || '/', 'http://hub');
  const headers = { ...req.headers };
  for (const h of HOP) delete headers[h];
  headers.host = `127.0.0.1:${port}`;
  if (headers.origin !== undefined) headers.origin = `http://127.0.0.1:${port}`;
  delete headers.referer;
  const up = http.request({ host: '127.0.0.1', port, method: req.method, path: subpath + u.search, headers }, (answer) => {
    const out = { ...answer.headers };
    for (const h of HOP) delete out[h];
    // an HTML page from the map server (the map, an export) may be framed by the hub only
    if (/^text\/html/i.test(String(out['content-type'] || ''))) {
      const have = typeof out['content-security-policy'] === 'string' ? out['content-security-policy'] : '';
      if (!/frame-ancestors/i.test(have)) out['content-security-policy'] = have ? `${have}; ${FRAME_POLICY}` : FRAME_POLICY;
    }
    res.writeHead(answer.statusCode || 502, out);
    relay(answer, res);
  });
  up.on('error', () => plain(res, 502, `The map for ${name} did not answer.`));
  res.on('close', () => up.destroy());
  req.pipe(up);
}
