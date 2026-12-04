// Each project's Claude Code session (hub/lib/sessions.mjs, hub/lib/engines.mjs): it runs inside tmux only when
// the person turned Claude Code on for the project, and new projects (hub/lib/projects.mjs) start with it off.
// Every program here is a stand-in from tests/fixtures that records its arguments; the real tmux, alacritty and
// claude are never started.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { REPO } from './helpers.mjs';
import { withHub, fakePrograms, assertFakePrograms, element } from './hub-helpers.mjs';

const fakes = fakePrograms();
const temps = [];
after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); fakes.cleanup(); });
Object.assign(process.env, fakes.env);
// the hub's modules read PROGRAMS when imported, so they come after the stand-ins are set; a module that fails
// to load ends the file before after() runs, so the stand-ins are removed here
const lib = (f) => import(path.join(REPO, 'hub', 'lib', f));
let mods;
try {
  mods = await Promise.all(['programs.mjs', 'sessions.mjs', 'engines.mjs', 'record.mjs', 'state.mjs', 'projects.mjs'].map(lib));
  assertFakePrograms(mods[0].PROGRAMS, fakes.dir);
} catch (e) { fakes.cleanup(); throw e; }
const [{ PROGRAMS }, { tmuxName, isRunning, openSession, openWindow, stopSession, checkTmuxArgs }, { ENGINES }, { setAssistant }, { defaultSettings, writeJsonAtomic, projectDir, readJson }, { newProject }] = mods;

const tempDir = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); temps.push(d); return d; };

const noTmux = process.platform === 'win32' && 'tmux and the stand-ins need a POSIX system';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SETTINGS = '{"enabledPlugins":{"floorplan@floorplan":false},"tui":"fullscreen"}';

/** A fresh state folder holding one project rooted at root. */
function project(name, root, settings = {}) {
  const env = { FLOORPLAN_HUB_STATE: tempDir('hub-sessions-state-') };
  writeJsonAtomic(path.join(projectDir(name, env), 'hub.json'), { ...defaultSettings(name, root), ...settings });
  return env;
}
/** Another project in the same state folder. */
const addProject = (env, name, root, settings = {}) => writeJsonAtomic(path.join(projectDir(name, env), 'hub.json'), { ...defaultSettings(name, root), ...settings });
const hubJson = (name, env) => readJson(path.join(projectDir(name, env), 'hub.json'));
/** The new-session call among the tmux calls from index n on, with the working directory it ran in. */
const startedFrom = (n) => {
  const calls = tmuxCalls(), cwds = fakes.cwds();
  for (let i = n; i < calls.length; i++) if (calls[i][0] === 'new-session') return { argv: calls[i], cwd: cwds[i] };
  return null;
};
const tmuxCalls = () => fakes.calls('tmux');
const notHas = (calls) => calls.filter((c) => c[0] !== 'has-session');
const until = async (check, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = check(); if (v) return v; await new Promise((r) => setTimeout(r, 25)); }
  return check();
};

test('a tmux name keeps only letters, digits, - and _', () => {
  assert.equal(tmuxName('my project.v2'), 'fw-my_project_v2');
  assert.equal(tmuxName('shop'), 'fw-shop');
  assert.equal(tmuxName('a;b:c=d'), 'fw-a_b_c_d');
});

test('Claude Code\'s arguments: a new session id the first time, resume after; the installed plugin off; the hub\'s instructions', () => {
  const engine = ENGINES['claude-code'];
  assert.equal(engine.name, 'Claude Code');
  assert.equal(engine.program, 'claude');
  const first = engine.args({ sessionId: 'id-1', first: true, clone: '/clone' });
  const again = engine.args({ sessionId: 'id-1', first: false, clone: '/clone' });
  assert.deepEqual(first.slice(0, 4), ['--session-id', 'id-1', '--settings', SETTINGS]);
  assert.deepEqual(again.slice(0, 4), ['--resume', 'id-1', '--settings', SETTINGS]);
  assert.equal(first[4], '--append-system-prompt');
  assert.equal(first.length, 6);
  const text = first[5];
  assert.match(text, /\/clone\/skills\/floorplan\/scripts\//);
  assert.match(text, /node \/clone\/hub\/propose\.mjs ask/);
  assert.match(text, /propose\.mjs status/);
  assert.match(text, /never write the plan file/i);
  assert.match(text, /\[goal g2 "/);
  assert.match(text, /\[pr <repo>#<n>\]/);
  assert.match(text, /blueprint/);
  assert.doesNotMatch(text, /[^\x20-\x7e\n]/, 'ASCII only');
});

test('with Claude Code off, nothing is started', { skip: noTmux }, async () => {
  const root = tempDir('hub-sessions-root-');
  const env = project('quiet', root);
  const before = tmuxCalls().length;
  assert.deepEqual(await openSession('quiet', env), { ok: false, error: 'Claude Code is not enabled for this project' });
  assert.deepEqual(await openWindow('quiet', env), { ok: false, error: 'Claude Code is not enabled for this project' });
  assert.equal(tmuxCalls().length, before, 'tmux was not called');
  assert.deepEqual(fakes.calls('alacritty'), []);
  assert.deepEqual(fakes.calls('claude'), []);
  assert.equal(isRunning('quiet'), false);
  assert.equal(hubJson('quiet', env).sessionId, null);
});

test('enabled: the first open starts claude in tmux with a new session id, again does nothing, after a restart it resumes', { skip: noTmux }, async () => {
  const root = tempDir('hub-sessions-root-');
  const env = project('demo', root);
  assert.equal((await setAssistant('demo', { enabled: true }, env)).ok, true);

  const n0 = tmuxCalls().length;
  assert.deepEqual(await openSession('demo', env), { ok: true });
  const first = notHas(tmuxCalls().slice(n0));
  assert.equal(first.length, 2, JSON.stringify(first));
  const [start, size] = first;
  const id = hubJson('demo', env).sessionId;
  assert.match(id, UUID, 'the session id is saved in hub.json');
  const clone = REPO;
  assert.deepEqual(start.slice(0, 9), ['new-session', '-d', '-s', 'fw-demo', '-x', '80', '-y', '50', '--']);
  assert.deepEqual(start.slice(9), [PROGRAMS.claude, ...ENGINES['claude-code'].args({ sessionId: id, first: true, clone })]);
  assert.deepEqual(start.slice(10, 14), ['--session-id', id, '--settings', SETTINGS]);
  assert.equal(startedFrom(n0).cwd, root, 'tmux runs in the project\'s folder');
  assert.deepEqual(size, ['set-option', '-w', '-t', '=fw-demo:', 'window-size', 'manual'], 'the window size is set right after new-session');
  assert.equal(isRunning('demo'), true);
  assert.deepEqual(tmuxCalls().at(-1), ['has-session', '-t', '=fw-demo']);

  // running: nothing new is started
  const n1 = tmuxCalls().length;
  assert.deepEqual(await openSession('demo', env), { ok: true });
  assert.deepEqual(notHas(tmuxCalls().slice(n1)), []);

  // the tmux session is gone (a restart): the same conversation is resumed
  fakes.setRunning(fakes.running().filter((n) => n !== 'fw-demo'));
  assert.equal(isRunning('demo'), false);
  const n2 = tmuxCalls().length;
  assert.deepEqual(await openSession('demo', env), { ok: true });
  const again = notHas(tmuxCalls().slice(n2));
  assert.equal(again.length, 2);
  assert.deepEqual(again[0].slice(9, 12), [PROGRAMS.claude, '--resume', id]);
  assert.ok(!again[0].includes('--session-id'));
  assert.deepEqual(again[1], ['set-option', '-w', '-t', '=fw-demo:', 'window-size', 'manual']);
  assert.equal(hubJson('demo', env).sessionId, id, 'the id is kept');
});

test('a folder named "-weird dir" reaches tmux as its working directory and alacritty as one argument', { skip: noTmux }, async () => {
  const root = path.join(tempDir('hub-sessions-root-'), '-weird dir');
  fs.mkdirSync(root);
  const env = project('weird.one', root);
  await setAssistant('weird.one', { enabled: true }, env);
  const n0 = tmuxCalls().length;
  assert.deepEqual(await openSession('weird.one', env), { ok: true });
  const { argv: start, cwd } = startedFrom(n0);
  assert.equal(start[3], 'fw-weird_one');
  assert.equal(cwd, root);
  assert.ok(!start.includes(root), 'the folder is not an argument');

  // a window attaches to the same session, and the hub does not wait for it
  const a0 = fakes.calls('alacritty').length;
  assert.deepEqual(await openWindow('weird.one', env), { ok: true });
  const win = await until(() => fakes.calls('alacritty')[a0]);
  assert.deepEqual(win, ['--working-directory', root, '--title', 'weird.one', '-e', PROGRAMS.tmux, 'attach-session', '-t', '=fw-weird_one']);
});

test('a folder whose name tmux would read as a format (#S, #(...)) reaches tmux only as its working directory', { skip: noTmux }, async () => {
  for (const [name, folder] of [['hash', 'a#S b'], ['shell', 'x#(y)']]) {
    const root = path.join(tempDir('hub-sessions-root-'), folder);
    fs.mkdirSync(root);
    const env = project(name, root);
    await setAssistant(name, { enabled: true }, env);
    const n0 = tmuxCalls().length;
    assert.deepEqual(await openSession(name, env), { ok: true });
    const { argv, cwd } = startedFrom(n0);
    assert.equal(cwd, root);
    for (const call of tmuxCalls().slice(n0)) {
      assert.ok(!call.includes('-c'), `no -c: ${JSON.stringify(call)}`);
      assert.ok(!call.some((a) => a.includes(folder)), `the folder's name is in no argument: ${JSON.stringify(call)}`);
    }
    assert.equal(argv[0], 'new-session');
  }
});

test('no argument given to tmux ends with ";", which tmux would read as the end of a command', { skip: noTmux }, () => {
  assert.throws(() => checkTmuxArgs(['send-keys', '-t', '=fw-x:', 'ls;']), /;/);
  assert.doesNotThrow(() => checkTmuxArgs(['has-session', '-t', '=fw-x']));
  assert.deepEqual(tmuxCalls().filter((c) => c.some((a) => a.endsWith(';'))), [], 'none of the calls so far');
});

test('two projects whose names would share one tmux session: the second is refused, in words', { skip: noTmux }, async () => {
  const env = project('my.app', tempDir('hub-sessions-root-'), { assistant: { engine: 'claude-code', enabled: true } });
  addProject(env, 'my_app', tempDir('hub-sessions-root-'), { assistant: { engine: 'claude-code', enabled: true } });
  const n0 = tmuxCalls().length;
  const r = await openSession('my_app', env);
  assert.equal(r.ok, false);
  assert.match(r.error, /my\.app/);
  assert.equal(tmuxCalls().length, n0, 'tmux was not called');
});

test('a new project never takes a name whose tmux session another project has', async () => {
  const root = tempDir('hub-projects-root-');
  fs.mkdirSync(path.join(root, 'my_app'));
  const env = { FLOORPLAN_HUB_STATE: tempDir('hub-sessions-state-') };
  writeJsonAtomic(path.join(env.FLOORPLAN_HUB_STATE, 'settings.json'), { projectsRoot: root });
  addProject(env, 'my.app', tempDir('hub-sessions-root-'));
  assert.deepEqual(await newProject(path.join(root, 'my_app'), env), { ok: true, name: 'my_app-2' });
});

test('turning Claude Code off stops its session; with none running, nothing is stopped', { skip: noTmux }, async () => {
  const env = project('stopme', tempDir('hub-sessions-root-'));
  await setAssistant('stopme', { enabled: true }, env);
  assert.deepEqual(await openSession('stopme', env), { ok: true });
  assert.equal(isRunning('stopme'), true);
  const n0 = tmuxCalls().length;
  assert.deepEqual(await stopSession('stopme', env), { ok: true });
  assert.deepEqual(notHas(tmuxCalls().slice(n0)), [['kill-session', '-t', '=fw-stopme']]);
  assert.equal(isRunning('stopme'), false);
  const n1 = tmuxCalls().length;
  assert.deepEqual(await stopSession('stopme', env), { ok: true });
  assert.deepEqual(notHas(tmuxCalls().slice(n1)), []);
});

test('an Alacritty that cannot start is reported', { skip: noTmux }, async () => {
  const env = project('nowindow', tempDir('hub-sessions-root-'));
  await setAssistant('nowindow', { enabled: true }, env);
  const wrapper = path.join(fakes.dir, 'alacritty');
  fs.chmodSync(wrapper, 0o644);
  try {
    const r = await openWindow('nowindow', env);
    assert.equal(r.ok, false);
    assert.match(r.error, /Alacritty could not start/);
  } finally { fs.chmodSync(wrapper, 0o755); }
});

test('a stopped session opened in a window is started first', { skip: noTmux }, async () => {
  const root = tempDir('hub-sessions-root-');
  const env = project('later', root);
  await setAssistant('later', { enabled: true }, env);
  const n0 = tmuxCalls().length;
  assert.deepEqual(await openWindow('later', env), { ok: true });
  assert.equal(notHas(tmuxCalls().slice(n0))[0][0], 'new-session');
  await until(() => fakes.calls('alacritty').some((c) => c.includes('=fw-later')));
});

test('a session id that is not a session id is replaced, never passed on', { skip: noTmux }, async () => {
  const root = tempDir('hub-sessions-root-');
  const env = project('odd', root, { sessionId: '--dangerously-skip-permissions' });
  await setAssistant('odd', { enabled: true }, env);
  const n0 = tmuxCalls().length;
  assert.deepEqual(await openSession('odd', env), { ok: true });
  const start = notHas(tmuxCalls().slice(n0))[0];
  assert.ok(!start.includes('--dangerously-skip-permissions'));
  assert.equal(start[10], '--session-id');
  assert.match(start[11], UUID);
  assert.equal(hubJson('odd', env).sessionId, start[11]);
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
    assert.equal(settings.sessionId, null);
    assert.deepEqual(settings.repos, [{ path: '.', github: 'acme/widgets' }, { path: 'api', github: 'acme/widgets-api' }]);
    assert.deepEqual(readJson(path.join(dir, 'plan.json')), { goals: [], steps: [], rulings: [] });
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
    assert.deepEqual(hub.programs.calls('tmux'), [], 'nothing asked tmux about projects with Claude Code off');
  }, { settings: { projectsRoot: root } });
});

test('the session through the hub: from the page only, refused while off, then started; the list says running', { skip: noTmux }, async () => {
  const root = tempDir('hub-sessions-root-');
  const programs = fakePrograms();
  try {
    await withHub(async (hub) => {
      const session = (page = true) => hub.post('/hub/api/projects/demo/session', {}, { page });
      assert.equal((await session(false)).status, 403);
      assert.equal((await hub.post('/hub/api/projects/demo/window', {}, {})).status, 403);
      const off = await session();
      assert.equal(off.status, 409);
      assert.deepEqual(await off.json(), { ok: false, error: 'Claude Code is not enabled for this project' });
      assert.deepEqual(programs.calls('tmux'), []);

      assert.equal((await hub.post('/hub/api/projects/demo/assistant', { enabled: true }, { page: true })).status, 200);
      const summary = async () => (await (await hub.get('/hub/api/projects')).json())[0].session;
      assert.equal(await summary(), 'stopped');
      const on = await session();
      assert.equal(on.status, 200);
      assert.deepEqual(await on.json(), { ok: true });
      const start = programs.calls('tmux').find((c) => c[0] === 'new-session');
      assert.deepEqual(start.slice(0, 4), ['new-session', '-d', '-s', 'fw-demo']);
      assert.equal(start[9], programs.env.FLOORPLAN_CLAUDE);
      assert.equal(await summary(), 'running');

      const win = await hub.post('/hub/api/projects/demo/window', {}, { page: true });
      assert.equal(win.status, 200);
      await until(() => programs.calls('alacritty').length);
      assert.equal(programs.calls('alacritty')[0][5], programs.env.FLOORPLAN_TMUX);

      // turning Claude Code off from the page stops the session
      const n0 = programs.calls('tmux').length;
      assert.equal((await hub.post('/hub/api/projects/demo/assistant', { enabled: false }, { page: true })).status, 200);
      assert.deepEqual(programs.calls('tmux').slice(n0).filter((c) => c[0] !== 'has-session'), [['kill-session', '-t', '=fw-demo']]);
      assert.equal(await summary(), 'off');
      // off again, with nothing running: nothing is stopped
      const n1 = programs.calls('tmux').length;
      assert.equal((await hub.post('/hub/api/projects/demo/assistant', { enabled: false }, { page: true })).status, 200);
      assert.deepEqual(programs.calls('tmux').slice(n1).filter((c) => c[0] !== 'has-session'), []);
    }, { projects: [{ name: 'demo', root }], programs });
  } finally { programs.cleanup(); }
});

// ---------- the front page ----------

/** Runs the front page's own script in a stub page whose fetch is answer(url, opts). Returns { byId, fetches, location }. */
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
    location, setInterval: () => 0, setTimeout, console, JSON, encodeURIComponent, String, Error,
  };
  window.window = window;
  const context = vm.createContext(window);
  for (const s of scripts) vm.runInContext(s, context);
  await new Promise((r) => setTimeout(r, 20));
  return { byId, fetches, location };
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
