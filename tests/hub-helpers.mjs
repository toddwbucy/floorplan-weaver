// Helpers for the hub's tests: start a hub in a temp state folder, and run the page's add-ons in a stub page.
// Every hub, map server and temp folder started here is stopped and removed afterwards, also when a test fails.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { REPO, SKILL, importFile } from './helpers.mjs';

const HUB_SERVER = path.join(REPO, 'hub', 'server.mjs');
const UI = path.join(SKILL, 'assets', 'ui');

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Starts `node hub/server.mjs` on a random port with a fresh state folder holding `projects`
 * ([{ name, root, settings }], settings merged over the defaults) and, when given, the hub's own `settings`
 * (settings.json), runs fn(hub), then stops everything.
 * The hub's gh is always a stand-in in a temp folder: `programs` (from fakePrograms())
 * when given, else a fresh set made and removed here. A hub started here never runs the real ones.
 * Its CLAUDE_CONFIG_DIR is always a folder inside the temp state folder (hub.claudeDir), so it never reads ~/.claude.
 * hub: { url, token, pageKey, stateDir, claudeDir, env, programs, out(), get(path, { headers }), post(path, body, { page, headers }) }.
 * get and post send the hub token and return fetch's Response; post sends the hub's own Origin, and with
 * page: true also the page key (a string is sent as given).
 */
export async function withHub(fn, { projects = [], settings = null, programs = null, relativeState = false } = {}) {
  const { defaultSettings, writeJsonAtomic, projectDir } = await importFile(path.join(REPO, 'hub', 'lib', 'state.mjs'));
  // relativeState: under the temp folder's real path, so the hub's own working folder spells it the same way (macOS links it)
  const stateDir = fs.mkdtempSync(path.join(relativeState ? fs.realpathSync.native(os.tmpdir()) : os.tmpdir(), 'hub-test-state-'));
  const fakes = programs || fakePrograms();
  assertFakePrograms(fakes.env, fakes.dir);
  const claudeDir = path.join(stateDir, 'claude-config');
  fs.mkdirSync(claudeDir, { recursive: true });
  const env = { FLOORPLAN_HUB_STATE: stateDir, CLAUDE_CONFIG_DIR: claudeDir };
  for (const p of projects) {
    writeJsonAtomic(path.join(projectDir(p.name, env), 'hub.json'), { ...defaultSettings(p.name, p.root), ...(p.settings || {}) });
  }
  if (settings) writeJsonAtomic(path.join(stateDir, 'settings.json'), settings);
  const port = 20000 + Math.floor(Math.random() * 20000);
  // relativeState: the hub is started beside its state folder and told it by a relative name
  const childEnv = relativeState ? { ...env, FLOORPLAN_HUB_STATE: path.basename(stateDir) } : env;
  const child = spawn(process.execPath, [HUB_SERVER, '--port', String(port), '--no-open'], {
    env: { ...process.env, ...fakes.env, ...childEnv }, stdio: ['ignore', 'pipe', 'pipe'],
    ...(relativeState ? { cwd: path.dirname(stateDir) } : {}),
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const stop = async () => {
    try {
      // a child that never started (spawn failed: no pid) has nothing to wait for
      if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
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
    } finally {
      fs.rmSync(stateDir, { recursive: true, force: true });
      if (!programs) fakes.cleanup();
    }
  };
  // a hub that cannot be started at all fails the test with the reason, rather than waiting it out
  let failed = null;
  child.once('error', (e) => { failed = e; });
  try {
    const url = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`the hub did not start: ${out}`)), 20000);
      const look = () => { const m = /Hub: (http:\/\/\S+)/.exec(out); if (m) { clearTimeout(timer); resolve(m[1]); } };
      child.stdout.on('data', look);
      child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`the hub exited (${code}): ${out}`)); });
      child.once('error', (e) => { clearTimeout(timer); reject(new Error(`the hub could not be started: ${e.message}`)); });
      if (failed) { clearTimeout(timer); reject(new Error(`the hub could not be started: ${failed.message}`)); }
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
    return await fn({ url, token, pageKey, stateDir, claudeDir, env, programs: fakes, out: () => out, get, post });
  } finally {
    await stop();
  }
}

// ---------- stand-ins for the hub's programs ----------

/**
 * A test's skip option when it runs one of the stand-ins: they are /bin/sh scripts, which Windows cannot start.
 * false (the test runs) everywhere else.
 */
export const POSIX_ONLY = process.platform === 'win32' && 'the stand-in for gh is a /bin/sh script, which Windows cannot run';

// each program's FLOORPLAN_ setting and the stand-in that plays it
const FAKE = { gh: ['FLOORPLAN_GH', 'fake-gh.mjs'], chromium: ['FLOORPLAN_CHROMIUM', 'fake-chromium.mjs'] };
const shellQuote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/**
 * Makes a temp folder with executable stand-ins for gh and Chromium (tests/fixtures/fake-gh.mjs and fake-chromium.mjs,
 * run by Node), each recording what it
 * was given there. Returns { dir, env (the FLOORPLAN_ setting that points the hub at it), calls(program) -> [argv],
 * setPrs({ "owner/name": [gh's JSON items] }), setGhMode('ok'|'signed-out'|'fail'|'sleep'), cleanup() }.
 */
export function fakePrograms() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-fake-programs-'));
  const env = {};
  for (const [name, [setting, file]] of Object.entries(FAKE)) {
    const wrapper = path.join(dir, name);
    const fixture = path.join(REPO, 'tests', 'fixtures', file);
    fs.writeFileSync(wrapper, `#!/bin/sh\nFAKE_PROGRAMS_DIR=${shellQuote(dir)} exec ${shellQuote(process.execPath)} ${shellQuote(fixture)} "$@"\n`, { mode: 0o755 });
    env[setting] = wrapper;
  }
  const lines = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  const cleanup = () => fs.rmSync(dir, { recursive: true, force: true });
  return {
    dir, env,
    calls: (program) => lines(path.join(dir, `${program}.log`)),
    setPrs: (byRepo) => fs.writeFileSync(path.join(dir, 'gh-prs.json'), JSON.stringify(byRepo)),
    // gh pr view's answers, keyed "owner/name#12" (tests/fixtures/fake-gh.mjs)
    setViews: (byKey) => fs.writeFileSync(path.join(dir, 'gh-views.json'), JSON.stringify(byKey)),
    // repositories whose gh pr list fails
    setListFails: (repos) => fs.writeFileSync(path.join(dir, 'gh-list-fail.json'), JSON.stringify(repos)),
    // how long gh pr list waits before answering, in milliseconds, keyed by repository
    setListDelays: (byRepo) => fs.writeFileSync(path.join(dir, 'gh-list-delay.json'), JSON.stringify(byRepo)),
    // how long gh pr view waits before answering, in milliseconds, keyed as setViews
    setViewDelays: (byKey) => fs.writeFileSync(path.join(dir, 'gh-view-delay.json'), JSON.stringify(byKey)),
    // gh api's answers for a pull request's line comments, keyed "owner/name#12": [{ login, body, commit, inReplyTo, created }]
    setComments: (byKey) => fs.writeFileSync(path.join(dir, 'gh-comments.json'), JSON.stringify(byKey)),
    setGhMode: (mode) => fs.writeFileSync(path.join(dir, 'gh-mode'), String(mode)),
    // what the Chromium stand-in does: ok, slow, probe, fail, empty or sleep (tests/fixtures/fake-chromium.mjs)
    setChromiumMode: (mode) => fs.writeFileSync(path.join(dir, 'chromium-mode'), String(mode)),
    // the page the Chromium stand-in was given last, as it read it
    chromiumPage: () => { try { return fs.readFileSync(path.join(dir, 'chromium-page.html'), 'utf8'); } catch { return null; } },
    // the status and headers the page was served with, and what another path on its server answered (probe mode)
    chromiumHeaders: () => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'chromium-headers.json'), 'utf8')); } catch { return null; } },
    chromiumProbe: () => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'chromium-probe.json'), 'utf8')); } catch { return null; } },
    cleanup,
  };
}

/** Fails unless gh (in an env of FLOORPLAN_ settings, or PROGRAMS) points into dir, a temp folder. */
export function assertFakePrograms(given, dir) {
  const tmp = fs.realpathSync(os.tmpdir());
  const inside = (p, d) => { const r = path.relative(d, p); return !!r && r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r); };
  if (!inside(fs.realpathSync(dir), tmp)) throw new Error(`the stand-ins' folder ${dir} is not a temp folder`);
  for (const [name, [setting]] of Object.entries(FAKE)) {
    const p = given[setting] ?? given[name];
    if (typeof p !== 'string' || !inside(fs.realpathSync(p), fs.realpathSync(dir))) throw new Error(`${name} is not a stand-in in ${dir}: ${p}`);
  }
}

// ---------- the page's add-ons in a stub page ----------

// the viewer's own revealHidden (viewer.html), read from it so the stub page marks exactly what the page marks
const VIEWER = fs.readFileSync(path.join(SKILL, 'assets', 'viewer.html'), 'utf8');
const INVISIBLE_SRC = /^const INVISIBLE = (\/.*\/g);$/m.exec(VIEWER);
if (!INVISIBLE_SRC) throw new Error('viewer.html has no INVISIBLE pattern for revealHidden');
const INVISIBLE = new RegExp(INVISIBLE_SRC[1].slice(1, -2), 'g');
const revealHidden = (s) => String(s ?? '').replace(INVISIBLE, (c) => `[U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}]`);

/** The fake element focused last (document.activeElement); each loadUi starts with none. */
let focusedNow = null;

/** An element stub: enough for add-ons that build their own markup and listen for events. */
export function element(tag) {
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
    scrollIntoView: (how) => { el.scrolledTo = true; el.scrolledHow = how; },
    // a link's click (a download the page starts) is counted, never followed
    click: () => { el.clicks = (el.clicks || 0) + 1; },
    // the element focused last is document.activeElement; contains walks the children
    focus: () => { if (focusedNow) focusedNow.focused = false; el.focused = true; focusedNow = el; }, closest: () => null,
    contains: (node) => node === el || el.children.some((k) => k && typeof k.contains === 'function' && k.contains(node)),
    attrs, listeners,
  };
  return el;
}

/**
 * Runs files from skills/floorplan/assets/ui/ in a node:vm context with a minimal window and document, and
 * window.Floorplan stubbed with the hooks the hub's add-ons use. `hub` becomes window.FLOORPLAN_HUB (null
 * leaves it out); `payload` is what a fetch of the project's payload answers; `floorplan` adds or replaces hooks;
 * `storage` ({ key: string }) is what localStorage holds when the page opens; `width` is the window's (5120 unless given);
 * `elements` ({ id: element }) are what document.getElementById finds (nothing else is found); `session` (a Map) is
 * what sessionStorage keeps, so two pages given the same Map share it, as a page and its reload do.
 * `clock: true` gives the page a pretend clock for setTimeout and clearTimeout: no timer runs until
 * window.__clock.advance(ms) moves the clock on (window.__clock.pending() counts the timers waiting).
 * `visibility: 'hidden'` opens the tab hidden, before any script runs.
 * window.document.dispatch(type, ev) runs the page's own document listeners, and window.__show(false) hides
 * the tab (document.hidden and visibilityState, then visibilitychange), window.__show(true) shows it again.
 * Returns window: window.__fetches records every fetch, window.__events every EventSource (close() sets closed
 * and readyState 2, as a browser's does), window.__reloads counts location.reload(),
 * window.Floorplan.__listeners every on(event, fn).
 */
export function loadUi(files, { hub = null, payload = null, floorplan = {}, fetch: answer, storage = {}, width = 5120, height = 1440, elements = {}, session = new Map(), clock = false, visibility = 'visible' } = {}) {
  focusedNow = null;
  const store = new Map(Object.entries(storage).map(([k, v]) => ['ls:' + k, String(v)]));
  const fetches = [];
  const events = [];
  const listeners = {};
  const docListeners = {};
  const head = element('head');
  const body = element('body');
  const document = {
    head, body, documentElement: element('html'),
    get activeElement() { return focusedNow; },
    createElement: element, createElementNS: (_ns, tag) => element(tag), createTextNode: (text) => ({ textContent: String(text) }),
    getElementById: (id) => (Object.hasOwn(elements, id) ? elements[id] : null), querySelector: () => null, querySelectorAll: () => [],
    addEventListener: (type, fn) => { (docListeners[type] ||= []).push(fn); },
    removeEventListener: (type, fn) => { docListeners[type] = (docListeners[type] || []).filter((f) => f !== fn); },
    // a test's event on the page itself (a right-click, say): ev gives its target and anything else it carries
    dispatch: (type, ev = {}) => { for (const f of docListeners[type] || []) f({ type, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...ev }); },
    hidden: visibility === 'hidden', visibilityState: visibility, readyState: 'complete',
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
    technical: () => false, h, md: (s) => h(s), revealHidden,
    store: { get: (k, d) => (store.has(k) ? store.get(k) : d), set: (k, v) => store.set(k, v) },
    __listeners: listeners,
    ...floorplan,
  };
  const respond = (url, opts) => {
    if (answer) return answer(url, opts);
    return { ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload) };
  };
  class EventSource {
    constructor(url) { this.url = url; this.listeners = {}; this.readyState = 0; events.push(this); }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    emit(type, data) { for (const fn of this.listeners[type] || []) fn({ type, data: JSON.stringify(data) }); }
    close() { this.closed = true; this.readyState = 2; }
  }
  // the pretend clock: timers wait until advance moves the clock past their time, then run in time order
  let now = 0, nextId = 1;
  const waiting = new Map();
  const pretend = {
    setTimeout: (fn, ms = 0) => { const id = nextId++; waiting.set(id, { at: now + Math.max(0, Number(ms) || 0), fn }); return id; },
    clearTimeout: (id) => { waiting.delete(id); },
    advance(ms) {
      const until = now + ms;
      for (;;) {
        const due = [...waiting].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!due) break;
        waiting.delete(due[0]); now = due[1].at; due[1].fn();
      }
      now = until;
    },
    pending: () => waiting.size,
  };
  const window = {
    document, Floorplan, FLOORPLAN_HUB: hub || undefined,
    localStorage: {
      getItem: (k) => (store.has('ls:' + k) ? store.get('ls:' + k) : null),
      setItem: (k, v) => store.set('ls:' + k, String(v)),
      removeItem: (k) => store.delete('ls:' + k),
    },
    fetch: async (url, opts = {}) => { fetches.push({ url: String(url), ...opts }); return respond(String(url), opts); },
    EventSource, innerWidth: width, innerHeight: height, devicePixelRatio: 1,
    addEventListener: () => {}, removeEventListener: () => {},
    matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
    requestAnimationFrame: (fn) => setTimeout(fn, 0), cancelAnimationFrame: (t) => clearTimeout(t),
    setTimeout: clock ? pretend.setTimeout : setTimeout, clearTimeout: clock ? pretend.clearTimeout : clearTimeout,
    setInterval, clearInterval, queueMicrotask, console, URL, URLSearchParams, JSON, Math, Date,
    sessionStorage: {
      getItem: (k) => (session.has(k) ? session.get(k) : null),
      setItem: (k, v) => { session.set(k, String(v)); },
      removeItem: (k) => { session.delete(k); },
    },
    location: { reload: () => { window.__reloads++; } },
    __fetches: fetches, __events: events, __reloads: 0, __clock: clock ? pretend : null,
    __show: (visible) => {
      document.hidden = !visible; document.visibilityState = visible ? 'visible' : 'hidden';
      document.dispatch('visibilitychange');
    },
  };
  window.window = window;
  window.self = window;
  window.globalThis = window;
  const context = vm.createContext(window);
  for (const f of files) vm.runInContext(fs.readFileSync(path.join(UI, f), 'utf8'), context, { filename: f });
  return window;
}
