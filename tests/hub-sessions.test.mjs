// What each project's Claude Code session needs (hub/lib/sessions.mjs) and its "Continue in a terminal" window,
// and new projects (hub/lib/projects.mjs), which start with Claude Code off. The chat itself is tested in
// tests/hub-chat.test.mjs. Every program here is a stand-in from tests/fixtures that records its arguments; the
// real alacritty and claude are never started.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { REPO, importFile } from './helpers.mjs';
import { withHub, fakePrograms, assertFakePrograms, element, POSIX_ONLY } from './hub-helpers.mjs';

const fakes = fakePrograms();
const temps = [];
after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); fakes.cleanup(); });
Object.assign(process.env, fakes.env);
// the hub's modules read PROGRAMS when imported, so they come after the stand-ins are set; a module that fails
// to load ends the file before after() runs, so the stand-ins are removed here
const lib = (f) => importFile(path.join(REPO, 'hub', 'lib', f));
let mods;
try {
  mods = await Promise.all(['programs.mjs', 'sessions.mjs', 'record.mjs', 'state.mjs', 'engines.mjs'].map(lib));
  assertFakePrograms(mods[0].PROGRAMS, fakes.dir);
} catch (e) { fakes.cleanup(); throw e; }
const [{ PROGRAMS }, { openWindow, readyToRun, NOT_ENABLED }, { setAssistant }, { defaultSettings, writeJsonAtomic, projectDir, readJson }, { ENGINES }] = mods;

const tempDir = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); temps.push(d); return d; };

const POSIX = POSIX_ONLY;
const ID = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';

/** A fresh state folder holding one project rooted at root. */
function project(name, root, settings = {}) {
  const env = { FLOORPLAN_HUB_STATE: tempDir('hub-sessions-state-') };
  writeJsonAtomic(path.join(projectDir(name, env), 'hub.json'), { ...defaultSettings(name, root), ...settings });
  return env;
}
const until = async (check, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = check(); if (v) return v; await new Promise((r) => setTimeout(r, 25)); }
  return check();
};

test('ready to run: refused in words while Claude Code is off, the engine unknown or the folder gone', () => {
  const root = tempDir('hub-sessions-root-');
  assert.deepEqual(readyToRun('quiet', project('quiet', root)), { error: NOT_ENABLED });
  assert.match(readyToRun('odd', project('odd', root, { assistant: { engine: 'other', enabled: true } })).error, /does not know the assistant "other"/);
  assert.match(readyToRun('gone', project('gone', path.join(root, 'not-here'), { assistant: { engine: 'claude-code', enabled: true } })).error, /folder is not there/);
  const ok = readyToRun('fine', project('fine', root, { assistant: { engine: 'claude-code', enabled: true } }));
  assert.equal(ok.root, root);
  assert.equal(ok.engine.program, 'claude');
});

test('Continue in a terminal: Alacritty gets the folder as one argument and runs claude --resume; refused while off or before a conversation', { skip: POSIX }, async () => {
  const root = path.join(tempDir('hub-sessions-root-'), '-weird dir; #(x) "y"');
  fs.mkdirSync(root);
  const off = project('weird.off', root, { sessionId: ID });
  assert.deepEqual(await openWindow('weird.off', off), { ok: false, error: NOT_ENABLED });
  const fresh = project('weird.new', root, { assistant: { engine: 'claude-code', enabled: true } });
  const none = await openWindow('weird.new', fresh);
  assert.equal(none.ok, false);
  assert.match(none.error, /no conversation to continue yet/);
  assert.deepEqual(fakes.calls('alacritty'), [], 'nothing was started');

  const env = project('weird.one', root, { assistant: { engine: 'claude-code', enabled: true }, sessionId: ID });
  let closed = false;
  fakes.hold(true);
  try {
    assert.deepEqual(await openWindow('weird.one', env, { onExit: () => { closed = true; } }), { ok: true });
    const win = await until(() => fakes.calls('alacritty')[0]);
    // the same conversation, with the chat's settings and the hub's instructions, each one argument
    assert.deepEqual(win, ['--working-directory', root, '-e', PROGRAMS.claude, ...ENGINES['claude-code'].terminalArgs({ sessionId: ID, clone: REPO })]);
    assert.deepEqual(win.slice(4, 8), ['--resume', ID, '--settings', '{"enabledPlugins":{"floorplan@floorplan":false}}']);
    assert.equal(win[8], '--append-system-prompt');
    assert.equal(win.length, 10);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(closed, false, 'the window is still open');
  } finally { fakes.hold(false); }
  await until(() => closed);
  assert.equal(closed, true, 'onExit when the window closes');
  assert.deepEqual(fakes.calls('claude'), [], 'claude itself was not started');
});

test('a session id that is not a session id never reaches Alacritty', { skip: POSIX }, async () => {
  const env = project('odd', tempDir('hub-sessions-root-'), { assistant: { engine: 'claude-code', enabled: true }, sessionId: '--dangerously-skip-permissions' });
  const n0 = fakes.calls('alacritty').length;
  const r = await openWindow('odd', env);
  assert.equal(r.ok, false);
  assert.equal(fakes.calls('alacritty').length, n0);
});

test('an Alacritty that cannot start is reported', { skip: POSIX }, async () => {
  const env = project('nowindow', tempDir('hub-sessions-root-'), { sessionId: ID });
  await setAssistant('nowindow', { enabled: true }, env);
  const wrapper = path.join(fakes.dir, 'alacritty');
  fs.chmodSync(wrapper, 0o644);
  try {
    const r = await openWindow('nowindow', env);
    assert.equal(r.ok, false);
    assert.match(r.error, /Alacritty could not start/);
  } finally { fs.chmodSync(wrapper, 0o755); }
});

// ---------- through the hub ----------

/** A projects folder: widgets (a git repository from GitHub, with a child repository and one from elsewhere). */
function projectsFolder() {
  const root = tempDir('hub-projects-root-');
  const git = (...args) => execFileSync('git', args, { stdio: 'ignore' });
  const widgets = path.join(root, 'widgets');
  fs.mkdirSync(path.join(widgets, 'api'), { recursive: true });
  fs.mkdirSync(path.join(widgets, 'docs'));
  fs.mkdirSync(path.join(widgets, 'notes'));
  git('init', '-q', widgets);
  git('-C', widgets, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  git('init', '-q', path.join(widgets, 'api'));
  git('-C', path.join(widgets, 'api'), 'remote', 'add', 'origin', 'git@github.com:acme/widgets-api.git');
  git('init', '-q', path.join(widgets, 'docs'));
  git('-C', path.join(widgets, 'docs'), 'remote', 'add', 'origin', 'https://example.com/acme/docs.git');
  fs.mkdirSync(path.join(root, 'more', 'widgets'), { recursive: true });
  fs.mkdirSync(path.join(root, '.hidden'));
  fs.mkdirSync(path.join(root, 'empty thing'));
  fs.writeFileSync(path.join(root, 'a-file.txt'), 'not a folder');
  return root;
}

test('the folders under the projects folder: directories only, hidden ones left out, sorted; it needs the token', async () => {
  const root = projectsFolder();
  await withHub(async (hub) => {
    const r = await hub.get('/hub/api/folders');
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { root, folders: ['empty thing', 'more', 'widgets'] });
    assert.equal((await fetch(hub.url + '/hub/api/folders')).status, 403);
  }, { settings: { projectsRoot: root } });
});

test('a projects folder in settings.json that is not a full path is refused, in words', async () => {
  const root = projectsFolder();
  await withHub(async (hub) => {
    const folders = await (await hub.get('/hub/api/folders')).json();
    assert.deepEqual(folders.folders, []);
    assert.match(folders.error, /"Projects".*not a full path/);
    const r = await hub.post('/hub/api/projects', { dir: path.join(root, 'widgets') }, { page: true });
    assert.equal(r.status, 409);
    assert.match((await r.json()).error, /"Projects".*not a full path/);
  }, { settings: { projectsRoot: 'Projects' } });
});

test('a new project: only a folder inside the projects folder, from the page; Claude Code starts off; its GitHub repositories are found', async () => {
  const root = projectsFolder();
  const outside = tempDir('hub-outside-');
  fs.symlinkSync(outside, path.join(root, 'link-out'));
  await withHub(async (hub) => {
    const create = (dir, page = true) => hub.post('/hub/api/projects', { dir }, { page });
    assert.equal((await create(path.join(root, 'widgets'), false)).status, 403, 'only the page may create a project');
    for (const dir of ['/etc', root, outside, path.join(root, 'link-out'), path.join(root, 'nothing-here'), path.join(root, 'a-file.txt'), '', 42]) {
      const r = await create(dir);
      assert.equal(r.status, 409, `refused: ${dir}`);
      const body = await r.json();
      assert.equal(body.ok, false);
      assert.ok(body.error, `says why: ${dir}`);
    }
    const projectsDir = path.join(hub.stateDir, 'projects');
    assert.deepEqual(fs.existsSync(projectsDir) ? fs.readdirSync(projectsDir) : [], [], 'nothing was created');

    const made = await create(path.join(root, 'widgets'));
    assert.equal(made.status, 200);
    assert.deepEqual(await made.json(), { ok: true, name: 'widgets' });
    const dir = path.join(hub.stateDir, 'projects', 'widgets');
    const settings = readJson(path.join(dir, 'hub.json'));
    assert.equal(settings.root, fs.realpathSync(path.join(root, 'widgets')));
    assert.equal(settings.assistant.enabled, false);
    assert.equal(settings.person, 'Todd');
    assert.equal(settings.schemaVersion, 1);
    assert.equal(settings.sessionId, null);
    assert.deepEqual(settings.repos, [{ path: '.', github: 'acme/widgets' }, { path: 'api', github: 'acme/widgets-api' }]);
    assert.deepEqual(readJson(path.join(dir, 'plan.json')), { schemaVersion: 1, goals: [], steps: [], rulings: [] });
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
      assert.equal(fs.statSync(path.join(dir, 'hub.json')).mode & 0o777, 0o600);
    }

    // the same name again is made unique; a folder that is already a project is refused; a name typed relative to the projects folder works
    assert.deepEqual(await (await create(path.join(root, 'more', 'widgets'))).json(), { ok: true, name: 'widgets-2' });
    assert.equal((await create(path.join(root, 'widgets'))).status, 409);
    assert.deepEqual(await (await create('empty thing')).json(), { ok: true, name: 'empty-thing' });
    assert.deepEqual(readJson(path.join(hub.stateDir, 'projects', 'empty-thing', 'hub.json')).repos, []);

    const list = await (await hub.get('/hub/api/projects')).json();
    assert.deepEqual(list.map((p) => [p.name, p.session]), [['empty-thing', 'off'], ['widgets', 'off'], ['widgets-2', 'off']]);
    assert.deepEqual(hub.programs.calls('claude'), [], 'nothing started Claude Code for projects with it off');
  }, { settings: { projectsRoot: root } });
});

test('an ssh:// GitHub address names its repository', async () => {
  const { githubName } = await lib('projects.mjs');
  assert.equal(githubName('ssh://git@github.com/acme/widgets.git'), 'acme/widgets');
  assert.equal(githubName('ssh://git@github.com:22/acme/widgets'), 'acme/widgets');
  assert.equal(githubName('ssh://git@example.com/acme/widgets.git'), null, 'not GitHub');
});

test('a folder whose name ends in a space becomes that folder\'s project, not its look-alike\'s', { skip: process.platform === 'win32' && 'Windows has no folder names ending in a space' }, async () => {
  const root = projectsFolder();
  fs.mkdirSync(path.join(root, 'app'));
  fs.mkdirSync(path.join(root, 'app '));
  await withHub(async (hub) => {
    const made = await hub.post('/hub/api/projects', { dir: path.join(root, 'app ') }, { page: true });
    assert.equal(made.status, 200, JSON.stringify(await made.clone().json()));
    const { name } = await made.json();
    assert.equal(readJson(path.join(hub.stateDir, 'projects', name, 'hub.json')).root, fs.realpathSync(path.join(root, 'app ')));
  }, { settings: { projectsRoot: root } });
});

// ---------- the front page ----------

/** Runs the front page's own script in a stub page whose fetch is answer(url, opts). Returns { byId, fetches, location, poll() }. */
async function frontPage(html, answer) {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const byId = {};
  for (const m of html.matchAll(/\sid="([^"]+)"/g)) { byId[m[1]] = element('div'); byId[m[1]].id = m[1]; }
  byId.new.hidden = true;
  const fetches = [];
  const location = { href: '/' };
  const window = {
    document: { createElement: element, getElementById: (id) => byId[id] || null, hidden: false },
    fetch: async (url, opts = {}) => { fetches.push({ url, ...opts }); return answer(url, opts); },
    location, setInterval: (fn) => { polls.push(fn); return 0; }, setTimeout, console, JSON, encodeURIComponent, String, Error,
  };
  const polls = [];
  window.window = window;
  const context = vm.createContext(window);
  for (const s of scripts) vm.runInContext(s, context);
  await new Promise((r) => setTimeout(r, 20));
  const poll = async () => { for (const fn of polls) fn(); await new Promise((r) => setTimeout(r, 20)); };
  return { byId, fetches, location, poll };
}
const reply = (status, value) => ({ ok: status < 300, status, json: async () => value });

test('the front page: each project with its waiting count, session state and Open; New project lists the folders and makes one from the page', async () => {
  await withHub(async (hub) => {
    const html = await (await fetch(hub.url + '/')).text();
    assert.ok(html.includes('New project') && html.includes('/hub/api/folders'));
    const made = [];
    const page = await frontPage(html, (url, opts) => {
      if (url === '/hub/api/projects' && opts.method === 'POST') { made.push(opts); return reply(200, { ok: true, name: 'new thing' }); }
      if (url === '/hub/api/projects') return reply(200, [
        { name: 'shop', root: '/r/shop', waiting: 2, session: 'running', map: true },
        { name: 'quiet', root: '/r/quiet', waiting: 0, session: 'off', map: false },
        { name: '<b>odd</b>', root: '/r/odd', waiting: 0, session: 'stopped', map: true },
        { name: 'away', root: '/r/away', waiting: 0, session: 'terminal', map: true },
      ]);
      if (url === '/hub/api/folders') return reply(200, { root: '/r', folders: ['alpha', 'beta'] });
      return reply(404, {});
    });
    const rows = page.byId.projects.children;
    const texts = (li) => li.children.map((c) => c.textContent);
    assert.deepEqual(texts(rows[0]), ['shop', '/r/shop', '2 waiting', 'Session running', 'Open']);
    assert.deepEqual(texts(rows[1]), ['quiet', '/r/quiet', 'Nothing waiting', 'Claude Code off, no map yet', 'Open']);
    assert.equal(rows[2].children[0].textContent, '<b>odd</b>', 'a name is text, never markup');
    assert.equal(rows[2].children[0].innerHTML, '');
    assert.equal(rows[2].children[3].textContent, 'Session stopped');
    assert.equal(rows[3].children[3].textContent, 'Session in a terminal');
    assert.equal(rows[0].children[4].href, '/p/shop/');

    // New project: the folders, Make disabled with its reason until one is chosen
    page.byId['new-open'].dispatch('click');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(page.byId.new.hidden, false);
    assert.equal(page.byId['new-root'].textContent, '/r');
    assert.deepEqual(page.byId['new-folder'].children.map((o) => [o.textContent, o.value]), [['Choose a folder', ''], ['alpha', '/r/alpha'], ['beta', '/r/beta']]);
    assert.equal(page.byId['new-make'].disabled, true);
    assert.equal(page.byId['new-why'].textContent, 'Choose a folder or type its path.');
    page.byId['new-folder'].value = '/r/beta';
    page.byId['new-folder'].dispatch('change');
    assert.equal(page.byId['new-make'].disabled, false);
    assert.equal(page.byId['new-why'].textContent, '');
    page.byId['new-make'].dispatch('click');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(made.length, 1);
    assert.equal(made[0].headers['x-hub-page'], hub.pageKey, 'sent from the page, with its key');
    assert.equal(made[0].headers['x-hub-token'], hub.token);
    assert.deepEqual(JSON.parse(made[0].body), { dir: '/r/beta' });
    assert.equal(page.location.href, '/p/new%20thing/', 'it opens the new project\'s page');
  });
});

test('the front page says why a new project was refused', async () => {
  await withHub(async (hub) => {
    const html = await (await fetch(hub.url + '/')).text();
    const page = await frontPage(html, (url, opts) => {
      if (url === '/hub/api/projects' && opts.method === 'POST') return reply(409, { ok: false, error: 'Only a folder inside /r can become a project.' });
      if (url === '/hub/api/projects') return reply(200, []);
      return reply(200, { root: null, folders: [], error: 'settings.json names the projects folder as "Projects", which is not a full path.' });
    });
    page.byId['new-open'].dispatch('click');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(page.byId['new-problem'].textContent, 'settings.json names the projects folder as "Projects", which is not a full path.');
    assert.equal(page.byId['new-root'].textContent, 'the projects folder');
    page.byId['new-path'].value = '/etc';
    page.byId['new-path'].dispatch('input');
    page.byId['new-make'].dispatch('click');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(page.byId['new-problem'].hidden, false);
    assert.equal(page.byId['new-problem'].textContent, 'Only a folder inside /r can become a project.');
    assert.equal(page.location.href, '/');
    assert.equal(page.byId['new-make'].disabled, false);
  });
});

test('the front page\'s poll leaves the rows (and the keyboard\'s place in them) alone while nothing changed', async () => {
  await withHub(async (hub) => {
    const html = await (await fetch(hub.url + '/')).text();
    let waiting = 0;
    const page = await frontPage(html, (url) => (url === '/hub/api/projects' ? reply(200, [{ name: 'shop', root: '/r/shop', waiting, session: 'off', map: true }]) : reply(404, {})));
    const first = page.byId.projects.children[0];
    await page.poll();
    assert.equal(page.byId.projects.children[0], first, 'the same row, so a focused link keeps its focus');
    waiting = 1;
    await page.poll();
    assert.notEqual(page.byId.projects.children[0], first);
    assert.equal(page.byId.projects.children[0].children[2].textContent, '1 waiting');
  });
});
