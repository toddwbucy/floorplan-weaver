// Helpers for the hub's tests: start a hub in a temp state folder, and run the page's add-ons in a stub page.
// Every hub, map server and temp folder started here is stopped and removed afterwards, also when a test fails.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { REPO, SKILL } from './helpers.mjs';

const HUB_SERVER = path.join(REPO, 'hub', 'server.mjs');
const UI = path.join(SKILL, 'assets', 'ui');

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Starts `node hub/server.mjs` on a random port with a fresh state folder holding `projects`
 * ([{ name, root, settings }], settings merged over the defaults), runs fn(hub), then stops everything.
 * hub: { url, token, pageKey, stateDir, env, out(), get(path, { headers }), post(path, body, { page, headers }) }.
 * get and post send the hub token and return fetch's Response; post sends the hub's own Origin, and with
 * page: true also the page key (a string is sent as given).
 */
export async function withHub(fn, { projects = [] } = {}) {
  const { defaultSettings, writeJsonAtomic, projectDir } = await import(path.join(REPO, 'hub', 'lib', 'state.mjs'));
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-test-state-'));
  const env = { FLOORPLAN_HUB_STATE: stateDir };
  for (const p of projects) {
    writeJsonAtomic(path.join(projectDir(p.name, env), 'hub.json'), { ...defaultSettings(p.name, p.root), ...(p.settings || {}) });
  }
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, [HUB_SERVER, '--port', String(port), '--no-open'], {
    env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise((resolve) => {
        const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 5000);
        child.once('exit', () => { clearTimeout(t); resolve(); });
        child.kill('SIGTERM');
      });
    }
    // a map server left behind (a hub that crashed) is stopped by the pid it recorded
    const maps = path.join(stateDir, 'maps');
    for (const f of fs.existsSync(maps) ? fs.readdirSync(maps) : []) {
      try {
        const { pid } = JSON.parse(fs.readFileSync(path.join(maps, f), 'utf8'));
        if (pid && alive(pid)) { process.kill(pid); for (let i = 0; i < 50 && alive(pid); i++) await pause(50); }
      } catch {}
    }
    fs.rmSync(stateDir, { recursive: true, force: true });
  };
  try {
    const url = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`the hub did not start: ${out}`)), 20000);
      const look = () => { const m = /Hub: (http:\/\/\S+)/.exec(out); if (m) { clearTimeout(timer); resolve(m[1]); } };
      child.stdout.on('data', look);
      child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`the hub exited (${code}): ${out}`)); });
      look();
    });
    const { token } = JSON.parse(fs.readFileSync(path.join(stateDir, 'server.json'), 'utf8'));
    const front = await (await fetch(url + '/')).text();
    const pageKey = /"pageKey":"([0-9a-f]+)"/.exec(front)?.[1];
    const get = (p, { headers = {} } = {}) => fetch(url + p, { headers: { 'x-hub-token': token, ...headers } });
    const post = (p, body = {}, { page = false, headers = {} } = {}) => fetch(url + p, {
      method: 'POST',
      headers: {
        'content-type': 'application/json', origin: url, 'x-hub-token': token,
        ...(page ? { 'x-hub-page': page === true ? pageKey : String(page) } : {}),
        ...headers,
      },
      body: JSON.stringify(body),
    });
    return await fn({ url, token, pageKey, stateDir, env, out: () => out, get, post });
  } finally {
    await stop();
  }
}

// ---------- the page's add-ons in a stub page ----------

/** An element stub: enough for add-ons that build their own markup and listen for events. */
function element(tag) {
  const classes = new Set();
  const listeners = {};
  const attrs = {};
  const el = {
    tagName: String(tag).toUpperCase(), children: [], style: {}, dataset: {}, textContent: '', innerHTML: '', value: '', hidden: false,
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)), remove: (...c) => c.forEach((x) => classes.delete(x)),
      toggle: (c, on) => { const want = on === undefined ? !classes.has(c) : !!on; if (want) classes.add(c); else classes.delete(c); return want; },
      contains: (c) => classes.has(c), get list() { return [...classes]; },
    },
    get className() { return [...classes].join(' '); },
    set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((x) => classes.add(x)); },
    append: (...kids) => { el.children.push(...kids); },
    appendChild: (kid) => { el.children.push(kid); return kid; },
    prepend: (...kids) => { el.children.unshift(...kids); },
    remove: () => {},
    replaceChildren: (...kids) => { el.children = kids; },
    setAttribute: (k, v) => { attrs[k] = String(v); },
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    removeAttribute: (k) => { delete attrs[k]; },
    addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
    removeEventListener: (type, fn) => { listeners[type] = (listeners[type] || []).filter((f) => f !== fn); },
    dispatch: (type, ev = {}) => { for (const f of listeners[type] || []) f({ type, target: el, preventDefault() {}, stopPropagation() {}, ...ev }); },
    querySelector: () => null, querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 }),
    focus: () => {}, closest: () => null, contains: () => false,
    attrs, listeners,
  };
  return el;
}

/**
 * Runs files from skills/floorplan/assets/ui/ in a node:vm context with a minimal window and document, and
 * window.Floorplan stubbed with the hooks the hub's add-ons use. `hub` becomes window.FLOORPLAN_HUB (null
 * leaves it out); `payload` is what a fetch of the project's payload answers; `floorplan` adds or replaces hooks;
 * `storage` ({ key: string }) is what localStorage holds when the page opens.
 * Returns window: window.__fetches records every fetch, window.__events every EventSource,
 * window.Floorplan.__listeners every on(event, fn).
 */
export function loadUi(files, { hub = null, payload = null, floorplan = {}, fetch: answer, storage = {} } = {}) {
  const store = new Map(Object.entries(storage).map(([k, v]) => ['ls:' + k, String(v)]));
  const fetches = [];
  const events = [];
  const listeners = {};
  const head = element('head');
  const body = element('body');
  const document = {
    head, body, documentElement: element('html'),
    createElement: element, createElementNS: (_ns, tag) => element(tag), createTextNode: (text) => ({ textContent: String(text) }),
    getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
    addEventListener: () => {}, removeEventListener: () => {},
    hidden: false, visibilityState: 'visible', readyState: 'complete',
  };
  const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const Floorplan = {
    version: 1, api: hub ? hub.mapBase : '/',
    graph: { nodes: [], files: [], routes: [], flows: [], meta: {} }, state: {},
    on(event, fn) { (listeners[event] ||= []).push(fn); },
    emit(event, ...args) { for (const fn of listeners[event] || []) fn(...args); },
    addPanelSection: () => {}, addHeaderButton: () => element('button'),
    setStageBox: () => {}, movePanel: () => {}, cardRect: () => null, markCards: () => {},
    render: () => {}, select: () => {}, toast: () => {},
    technical: () => false, h, md: (s) => h(s),
    store: { get: (k, d) => (store.has(k) ? store.get(k) : d), set: (k, v) => store.set(k, v) },
    __listeners: listeners,
    ...floorplan,
  };
  const respond = (url, opts) => {
    if (answer) return answer(url, opts);
    return { ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload) };
  };
  class EventSource {
    constructor(url) { this.url = url; this.listeners = {}; events.push(this); }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    emit(type, data) { for (const fn of this.listeners[type] || []) fn({ type, data: JSON.stringify(data) }); }
    close() { this.closed = true; }
  }
  const window = {
    document, Floorplan, FLOORPLAN_HUB: hub || undefined,
    localStorage: {
      getItem: (k) => (store.has('ls:' + k) ? store.get('ls:' + k) : null),
      setItem: (k, v) => store.set('ls:' + k, String(v)),
      removeItem: (k) => store.delete('ls:' + k),
    },
    fetch: async (url, opts = {}) => { fetches.push({ url: String(url), ...opts }); return respond(String(url), opts); },
    EventSource, innerWidth: 5120, innerHeight: 1440, devicePixelRatio: 1,
    addEventListener: () => {}, removeEventListener: () => {},
    matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
    requestAnimationFrame: (fn) => setTimeout(fn, 0), cancelAnimationFrame: (t) => clearTimeout(t),
    setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask, console, URL, URLSearchParams, JSON, Math, Date,
    __fetches: fetches, __events: events,
  };
  window.window = window;
  window.self = window;
  window.globalThis = window;
  const context = vm.createContext(window);
  for (const f of files) vm.runInContext(fs.readFileSync(path.join(UI, f), 'utf8'), context, { filename: f });
  return window;
}
