// hub/pair.mjs: installs the hub's two hooks and its status line into Claude Code's settings and takes out exactly
// those again, and is what those entries run. Every run here has its own CLAUDE_CONFIG_DIR and state folder:
// nothing here reads or writes ~/.claude.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { REPO, cleanup } from './helpers.mjs';
import { withHub } from './hub-helpers.mjs';

const PAIR = path.join(REPO, 'hub', 'pair.mjs');
const CMD = `node "${fs.realpathSync(REPO)}/hub/pair.mjs"`;

/** A fresh Claude Code config folder and state folder, removed after the test. */
function folders(t) {
  const config = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-pair-config-'));
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-pair-state-'));
  t.after(() => { cleanup(config); cleanup(state); });
  const settings = path.join(config, 'settings.json');
  const env = { ...process.env, CLAUDE_CONFIG_DIR: config, FLOORPLAN_HUB_STATE: state };
  return { config, state, settings, env };
}
const pair = (env, args, { input = '', cwd = os.tmpdir() } = {}) => spawnSync(process.execPath, [PAIR, ...args], { env, input, cwd, encoding: 'utf8', timeout: 20000 });
// the same, without blocking this process: a test that also runs a hub in this process needs its event loop free
const pairAsync = (env, args, { input = '', cwd = os.tmpdir() } = {}) => new Promise((resolve) => {
  const child = spawn(process.execPath, [PAIR, ...args], { env, cwd });
  let stdout = '', stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  child.on('close', (status) => resolve({ status, stdout, stderr }));
  child.stdin.end(input);
});
const readSettings = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const write = (f, v) => fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2));
const commands = (s, event) => (s.hooks?.[event] || []).flatMap((g) => g.hooks || []).map((h) => h.command);

test('install adds the three entries and a copy', (t) => {
  const { settings, env } = folders(t);
  write(settings, { model: 'opus' });
  const original = fs.readFileSync(settings, 'utf8');
  const r = pair(env, ['install']);
  assert.equal(r.status, 0, r.stderr);
  const s = readSettings(settings);
  assert.equal(s.model, 'opus');
  assert.deepEqual(commands(s, 'SessionStart'), [`${CMD} hook session-start`]);
  assert.deepEqual(commands(s, 'UserPromptSubmit'), [`${CMD} hook prompt`]);
  assert.equal(s.hooks.SessionStart[0].hooks[0].timeout, 5);
  assert.equal(s.statusLine.command, `${CMD} statusline`);
  assert.equal(s.statusLine.refreshInterval, 5);
  assert.equal(fs.readFileSync(settings + '.before-hub', 'utf8'), original);
});

test('install keeps other hooks on the same event', (t) => {
  const { settings, env } = folders(t);
  const mine = { matcher: 'startup', hooks: [{ type: 'command', command: 'echo hi' }] };
  const original = { hooks: { SessionStart: [mine] }, permissions: { allow: ['Bash(ls)'] } };
  write(settings, original);
  assert.equal(pair(env, ['install']).status, 0);
  const s = readSettings(settings);
  assert.deepEqual(s.hooks.SessionStart[0], mine);
  assert.equal(s.hooks.SessionStart.length, 2);
  const r = pair(env, ['remove']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readSettings(settings), original);
});

test("install twice adds nothing; remove leaves another clone's entries", (t) => {
  const { settings, env } = folders(t);
  const other = { hooks: [{ type: 'command', command: 'node "/elsewhere/hub/pair.mjs" hook prompt', timeout: 5 }] };
  write(settings, { hooks: { UserPromptSubmit: [other] } });
  pair(env, ['install']);
  pair(env, ['install']);
  const s = readSettings(settings);
  assert.equal(commands(s, 'SessionStart').length, 1);
  assert.equal(commands(s, 'UserPromptSubmit').length, 2);
  pair(env, ['remove']);
  const after = readSettings(settings);
  assert.deepEqual(after, { hooks: { UserPromptSubmit: [other] } });
});

test('install refuses a file that does not parse', (t) => {
  const { settings, env } = folders(t);
  write(settings, '{ "model": "opus", ');
  const r = pair(env, ['install']);
  assert.equal(r.status, 1);
  assert.equal(fs.readFileSync(settings, 'utf8'), '{ "model": "opus", ');
  assert.ok(!fs.existsSync(settings + '.before-hub'));
});

test('install makes the settings file when there is none', (t) => {
  const { settings, env } = folders(t);
  assert.equal(pair(env, ['install']).status, 0);
  assert.equal(commands(readSettings(settings), 'UserPromptSubmit').length, 1);
  assert.equal(pair(env, ['remove']).status, 0);
  assert.deepEqual(readSettings(settings), {});
});

test('a status line already set is left alone', (t) => {
  const { settings, env } = folders(t);
  write(settings, { statusLine: { type: 'command', command: 'my-line' } });
  const r = pair(env, ['install']);
  assert.equal(r.status, 0);
  assert.equal(readSettings(settings).statusLine.command, 'my-line');
  assert.match(r.stdout, /statusline/);
  pair(env, ['remove']);
  assert.equal(readSettings(settings).statusLine.command, 'my-line');
});

test('hooks print nothing and exit 0 with the hub down, outside a project, and on bad input', (t) => {
  const { state, env } = folders(t);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-pair-root-'));
  t.after(() => cleanup(root));
  // a project the folder is in, and a hub recorded at an address where nothing answers
  fs.mkdirSync(path.join(state, 'projects', 'shop'), { recursive: true });
  write(path.join(state, 'projects', 'shop', 'hub.json'), { name: 'shop', root, person: 'Todd', timeZone: 'America/Chicago' });
  write(path.join(state, 'server.json'), { pid: 1, port: 1, url: 'http://127.0.0.1:1', token: 'x', startedAt: new Date().toISOString() });
  const start = JSON.stringify({ session_id: 's', cwd: root, source: 'startup', hook_event_name: 'SessionStart' });
  const runs = [
    pair(env, ['hook', 'session-start'], { input: start, cwd: root }),
    pair(env, ['hook', 'prompt'], { input: JSON.stringify({ session_id: 's', cwd: os.tmpdir(), prompt: 'hi' }) }),
    pair(env, ['hook', 'prompt'], { input: 'not json at all' }),
    pair(env, ['statusline'], { input: JSON.stringify({ session_id: 's', workspace: { current_dir: root } }), cwd: root }),
  ];
  for (const r of runs) { assert.equal(r.status, 0, r.stderr); assert.equal(r.stdout, ''); }
});

test('the plugin warning shows', (t) => {
  const { settings, env } = folders(t);
  write(settings, { enabledPlugins: { 'floorplan@floorplan': true } });
  for (const command of ['install', 'status']) {
    const out = pair(env, [command]).stdout;
    assert.match(out, /If it is upstream Floorplan, which draws maps in its old folder, uninstall it \(claude plugin uninstall floorplan@floorplan\)/);
    assert.match(out, /this fork's own plugin, installed from your clone, can stay/);
  }
});

test('status says what is installed', (t) => {
  const { env } = folders(t);
  assert.match(pair(env, ['status']).stdout, /SessionStart hook: not installed/);
  pair(env, ['install']);
  const r = pair(env, ['status']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /SessionStart hook: installed/);
  assert.match(r.stdout, /UserPromptSubmit hook: installed/);
  assert.match(r.stdout, /Status line: installed/);
});

test('hook round trip', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-pair-root-'));
  t.after(() => cleanup(root));
  await withHub(async (hub) => {
    const env = { ...process.env, ...hub.env };
    const API = '/hub/api/projects/shop';
    const s1 = await pairAsync(env, ['hook', 'session-start'], { input: JSON.stringify({ session_id: 's-1', cwd: root, source: 'startup' }), cwd: root });
    assert.equal(s1.status, 0, s1.stderr);
    const out = JSON.parse(s1.stdout);
    assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart');
    assert.match(out.hookSpecificOutput.additionalContext, /Where the plan stands now:/);
    const { ref } = await (await hub.post(`${API}/staged/add`, { kind: 'step', id: 't1', label: 'Do it' }, { page: true })).json();
    await hub.post(`${API}/staged/send`, { refs: [ref] }, { page: true });
    const line = await pairAsync(env, ['statusline'], { input: JSON.stringify({ session_id: 's-1', workspace: { current_dir: root } }), cwd: root });
    assert.equal(line.stdout.trim(), 'Planner: 1 item goes with your next message');
    const p1 = await pairAsync(env, ['hook', 'prompt'], { input: JSON.stringify({ session_id: 's-1', cwd: root, prompt: 'look at this' }), cwd: root });
    assert.equal(p1.status, 0, p1.stderr);
    const said = JSON.parse(p1.stdout);
    assert.equal(said.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
    assert.equal(said.hookSpecificOutput.additionalContext, `From the planner, the owner attached:\n${ref}`);
    assert.equal(said.systemMessage, 'Sent with this message from the planner: step t1');
    const p = await (await hub.get(API)).json();
    assert.ok(p.pairing.items[0].sent);
    assert.equal(p.pairing.items[0].sentWith, 'look at this');
    // the next message carries nothing
    const p2 = await pairAsync(env, ['hook', 'prompt'], { input: JSON.stringify({ session_id: 's-1', cwd: root, prompt: 'and?' }), cwd: root });
    assert.equal(p2.stdout, '');
  }, { projects: [{ name: 'shop', root }] });
});

test('install, status and remove refuse settings whose hooks are not the shape Claude Code reads', (t) => {
  const { settings, env } = folders(t);
  for (const hooks of [[], 'x', { SessionStart: {} }, { SessionStart: [null] }, { SessionStart: [{ hooks: 'x' }] }]) {
    const text = JSON.stringify({ model: 'opus', hooks });
    write(settings, text);
    for (const command of ['install', 'status', 'remove']) {
      const r = pair(env, [command]);
      assert.equal(r.status, 1, `${command} ${text}: ${r.stdout}`);
      assert.match(r.stderr, /Nothing was changed/, `${command} ${text}`);
      assert.doesNotMatch(r.stderr, /TypeError|at /, `${command} ${text}: no stack trace`);
      assert.equal(fs.readFileSync(settings, 'utf8'), text, `${command} left the file`);
    }
    assert.ok(!fs.existsSync(settings + '.before-hub'));
  }
});

test('a second install keeps the first copy, and remove leaves a status line the owner composed', (t) => {
  const { settings, env } = folders(t);
  write(settings, { model: 'opus' });
  const original = fs.readFileSync(settings, 'utf8');
  pair(env, ['install']);
  // one hub hook taken out by hand, then install again to repair it
  const s = readSettings(settings);
  delete s.hooks.SessionStart;
  write(settings, s);
  assert.equal(pair(env, ['install']).status, 0);
  assert.equal(fs.readFileSync(settings + '.before-hub', 'utf8'), original, 'the copy is still the file from before the hub');
  // the owner folds the planner's line into a status line of his own
  const mine = readSettings(settings);
  mine.statusLine = { type: 'command', command: `my-line; ${CMD} statusline` };
  write(settings, mine);
  const r = pair(env, ['remove']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readSettings(settings).statusLine.command, `my-line; ${CMD} statusline`);
  assert.match(r.stdout, /left as it is/);
});

test('an install after remove makes a fresh copy of the file as it then is', (t) => {
  const { settings, env } = folders(t);
  write(settings, { model: 'opus' });
  pair(env, ['install']);
  pair(env, ['remove']);
  // weeks of the owner's own edits, then the hub's entries again
  write(settings, { model: 'sonnet', permissions: { allow: ['Bash(ls)'] } });
  const now = fs.readFileSync(settings, 'utf8');
  assert.equal(pair(env, ['install']).status, 0);
  assert.equal(fs.readFileSync(settings + '.before-hub', 'utf8'), now);
});

test('a status line the owner composed does not make a reinstall a repair', (t) => {
  const { settings, env } = folders(t);
  write(settings, { model: 'opus' });
  pair(env, ['install']);
  const s = readSettings(settings);
  s.statusLine = { type: 'command', command: `my-line; ${CMD} statusline` };
  write(settings, s);
  pair(env, ['remove']);
  // later edits, then install again: the copy is of the file as it is now
  const later = { ...readSettings(settings), model: 'sonnet' };
  write(settings, later);
  const now = fs.readFileSync(settings, 'utf8');
  assert.equal(pair(env, ['install']).status, 0);
  assert.equal(fs.readFileSync(settings + '.before-hub', 'utf8'), now);
});

test('remove takes out only the entries install wrote, not hooks that mention or wrap the script', (t) => {
  const { settings, env } = folders(t);
  const script = `"${fs.realpathSync(REPO)}/hub/pair.mjs"`;
  const mention = { hooks: [{ type: 'command', command: `echo ${script}` }] };
  const wrapped = { hooks: [{ type: 'command', command: `${CMD} hook prompt; my-other-step` }] };
  write(settings, { hooks: { SessionStart: [mention], UserPromptSubmit: [wrapped] } });
  pair(env, ['install']);
  const r = pair(env, ['remove']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readSettings(settings), { hooks: { SessionStart: [mention], UserPromptSubmit: [wrapped] } });
  assert.match(r.stdout, /left as it is/, 'it says a hook of his still runs the planner');
});

test("an owner's group with a matcher that runs the planner is his: install adds its own, remove leaves his", (t) => {
  const { settings, env } = folders(t);
  const his = { matcher: 'startup', hooks: [{ type: 'command', command: `${CMD} hook session-start` }] };
  write(settings, { hooks: { SessionStart: [his] } });
  const first = pair(env, ['install']);
  assert.match(first.stdout, /SessionStart hook: installed\./, 'his matcher can leave out /clear, so the hub needs its own group');
  let s = readSettings(settings);
  assert.equal(s.hooks.SessionStart.length, 2);
  assert.deepEqual(s.hooks.SessionStart[0], his);
  assert.equal(s.hooks.SessionStart[1].matcher, undefined);
  assert.match(pair(env, ['status']).stdout, /SessionStart hook: installed/);
  const r = pair(env, ['remove']);
  assert.equal(r.status, 0, r.stderr);
  s = readSettings(settings);
  assert.deepEqual(s.hooks, { SessionStart: [his] });
  assert.match(r.stdout, /A hook of your own on SessionStart/);
});

test('a status line that only names the script is the owner\'s, not the planner\'s', (t) => {
  const { settings, env } = folders(t);
  const line = { type: 'command', command: `echo "${fs.realpathSync(REPO)}/hub/pair.mjs"` };
  write(settings, { statusLine: line });
  const first = pair(env, ['install']);
  assert.match(first.stdout, /Status line: you have your own/);
  assert.doesNotMatch(first.stdout, /Status line: already installed|seems to run/);
  const st = pair(env, ['status']).stdout;
  assert.match(st, /Status line: your own/);
  assert.doesNotMatch(st, /seems to run/);
  const r = pair(env, ['remove']);
  assert.doesNotMatch(r.stdout, /seems to run/);
  assert.deepEqual(readSettings(settings).statusLine, line);
});

test("only install's own status line reads as installed; one that carries the command is the owner's, hedged", (t) => {
  const { settings, env } = folders(t);
  const line = { type: 'command', command: `echo '${CMD} statusline'` };
  write(settings, { statusLine: line });
  const first = pair(env, ['install']);
  assert.doesNotMatch(first.stdout, /Status line: already installed/);
  assert.match(first.stdout, /Status line: you have your own, and it seems to run the planner's line already/);
  assert.match(first.stdout, /If it does not, have it run/);
  assert.match(pair(env, ['status']).stdout, /Status line: your own \(it seems to run the planner's line\)/);
  const r = pair(env, ['remove']);
  assert.match(r.stdout, /seems to run/);
  assert.deepEqual(readSettings(settings).statusLine, line);
});

test("an owner's group with an empty matcher is his too", (t) => {
  const { settings, env } = folders(t);
  const his = { matcher: '', hooks: [{ type: 'command', command: `${CMD} hook prompt` }] };
  write(settings, { hooks: { UserPromptSubmit: [his] } });
  assert.match(pair(env, ['install']).stdout, /UserPromptSubmit hook: installed\./);
  const r = pair(env, ['remove']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readSettings(settings).hooks, { UserPromptSubmit: [his] });
  assert.match(r.stdout, /A hook of your own on UserPromptSubmit/);
});
