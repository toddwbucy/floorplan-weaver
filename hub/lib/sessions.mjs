// Each project's Claude Code session. It runs inside a tmux session named for the project, so it keeps running
// when the page or a window is closed, and an Alacritty window can attach to it. Nothing here starts a program for
// a project unless the person turned Claude Code on for it from the page (assistant.enabled in its hub.json).
// The programs are the fixed ones in programs.mjs, each started with an argument array, never through a shell;
// tmux targets are always exact (=<name>). The project's folder reaches tmux only as the working directory it is
// started in, never as an argument: tmux reads -c as a format, where #(...) runs a shell command.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PROGRAMS } from './programs.mjs';
import { ENGINES } from './engines.mjs';
import { projectDir, readJson, listProjects } from './state.mjs';
import { setSessionId, isSessionId } from './record.mjs';

const CLONE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// each engine's program, named here so the programs this module can start stay a fixed list
const ENGINE_PROGRAM = { claude: PROGRAMS.claude };
export const NOT_ENABLED = 'Claude Code is not enabled for this project';

/** The tmux session's name: 'fw-' and the project's name, with anything but letters, digits, - and _ as _. */
export const tmuxName = (project) => 'fw-' + String(project).replace(/[^A-Za-z0-9_-]/g, '_');

// The programs started here get the hub's environment without the marks of a Claude Code session the hub itself
// may have been started from, which would make the project's Claude Code refuse to start.
function childEnv() {
  const out = { ...process.env };
  for (const k of Object.keys(out)) if (k === 'CLAUDECODE' || k.startsWith('CLAUDE_CODE_')) delete out[k];
  return out;
}

/** checkTmuxArgs(args): throws when an argument ends with ";", which tmux reads as the end of a command. */
export function checkTmuxArgs(args) {
  const bad = args.find((a) => String(a).endsWith(';'));
  if (bad !== undefined) throw new Error(`The hub does not give tmux an argument that ends with ";" (${JSON.stringify(bad)}).`);
}

function tmux(args, { cwd } = {}) {
  checkTmuxArgs(args);
  return execFileSync(PROGRAMS.tmux, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 10000, env: childEnv(), ...(cwd ? { cwd } : {}) });
}

/** runTmux(args) -> what tmux printed; throws when it fails. The page's mirror (mirror.mjs) types and resizes with it. */
export const runTmux = (args) => tmux(args);

/**
 * readTmux(args) -> Promise<string>: runs tmux without holding up the hub, for the mirror's polls of the screen.
 * Rejects when tmux is missing, fails or takes more than 5 seconds.
 */
export function readTmux(args) {
  try { checkTmuxArgs(args); } catch (e) { return Promise.reject(e); }
  if (!PROGRAMS.tmux) return Promise.reject(new Error('tmux is not installed on this computer.'));
  return new Promise((resolve, reject) => {
    let out = '', err = '';
    const child = spawn(PROGRAMS.tmux, args, { stdio: ['ignore', 'pipe', 'pipe'], env: childEnv() });
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } }, 5000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.once('error', (e) => { clearTimeout(timer); reject(e); });
    child.once('close', (code) => { clearTimeout(timer); if (code === 0) resolve(out); else reject(new Error(String(err).trim() || `tmux ended with ${code}`)); });
  });
}

/** The other project whose tmux session name is the same as this one's (my.app and my_app), or null. */
export function sharesTmuxName(project, env = process.env) {
  const name = tmuxName(project);
  return listProjects(env).find((other) => other !== project && tmuxName(other) === name) || null;
}

/** isRunning(project): whether the project's tmux session is there. */
export function isRunning(project) {
  if (!PROGRAMS.tmux) return false;
  try { tmux(['has-session', '-t', `=${tmuxName(project)}`]); return true; } catch { return false; }
}

// One open at a time per project, so two clicks never start two sessions.
const busy = new Map();
function oneAtATime(project, fn) {
  const run = (busy.get(project) || Promise.resolve()).then(fn);
  const next = run.catch(() => {});
  busy.set(project, next);
  next.then(() => { if (busy.get(project) === next) busy.delete(project); });
  return run;
}

// The project's settings, and what stops its session from running, as words for the person.
function readyToRun(project, env) {
  let settings;
  try { settings = readJson(path.join(projectDir(project, env), 'hub.json')); } catch (e) { return { error: e.message }; }
  const assistant = settings.assistant || {};
  if (assistant.enabled !== true) return { error: NOT_ENABLED };
  const engine = Object.hasOwn(ENGINES, assistant.engine || 'claude-code') ? ENGINES[assistant.engine || 'claude-code'] : null;
  if (!engine) return { error: `The hub does not know the assistant "${assistant.engine}".` };
  if (!PROGRAMS.tmux) return { error: 'tmux is not installed on this computer, so the session cannot run.' };
  const program = Object.hasOwn(ENGINE_PROGRAM, engine.program) ? ENGINE_PROGRAM[engine.program] : null;
  if (!program) return { error: `${engine.name} is not installed on this computer (the hub looks for the ${engine.program} program).` };
  const root = settings.root;
  let isDir = false;
  try { isDir = typeof root === 'string' && path.isAbsolute(root) && fs.statSync(root).isDirectory(); } catch { /* not there */ }
  if (!isDir) return { error: `The project's folder is not there: ${root}` };
  const other = sharesTmuxName(project, env);
  if (other) return { error: `Claude Code cannot start for this project: its name and the project "${other}" differ only in characters a session name cannot hold, so the two would share one session.` };
  return { settings, engine, program, root };
}

/**
 * openSession(project, env) -> Promise<{ ok, error? }>: starts the project's session in tmux unless it is running.
 * The first time it makes a session id, saved in hub.json once tmux has started; after that it resumes it.
 */
export function openSession(project, env = process.env) {
  return oneAtATime(project, async () => {
    const ready = readyToRun(project, env);
    if (ready.error) return { ok: false, error: ready.error };
    if (isRunning(project)) return { ok: true };
    const { settings, engine, program, root } = ready;
    const first = !isSessionId(settings.sessionId);
    const sessionId = first ? crypto.randomUUID() : settings.sessionId;
    const name = tmuxName(project);
    try {
      tmux(['new-session', '-d', '-s', name, '-x', '80', '-y', '50', '--', program, ...engine.args({ sessionId, first, clone: CLONE })], { cwd: root });
    } catch (e) {
      return { ok: false, error: `tmux could not start the session: ${String(e.stderr || '').trim() || e.message}` };
    }
    // the page sets the size; an Alacritty window attached later must not take it over
    try { tmux(['set-option', '-w', '-t', `=${name}:`, 'window-size', 'manual']); } catch { /* the session already ended; the page shows it stopped */ }
    if (first) {
      const saved = await setSessionId(project, sessionId, env);
      if (!saved.ok) return { ok: false, error: saved.error };
    }
    return { ok: true };
  });
}

/**
 * openWindow(project, env) -> Promise<{ ok, error? }>: opens an Alacritty window attached to the project's session,
 * starting the session first if it is stopped. The hub does not wait for the window.
 */
export async function openWindow(project, env = process.env) {
  const opened = await openSession(project, env);
  if (!opened.ok) return opened;
  if (!PROGRAMS.alacritty) return { ok: false, error: 'Alacritty is not installed on this computer, so the session cannot open in a window.' };
  const ready = readyToRun(project, env);
  if (ready.error) return { ok: false, error: ready.error };
  const { root } = ready;
  let failed;
  try {
    const child = spawn(PROGRAMS.alacritty, ['--working-directory', root, '--title', project, '-e', PROGRAMS.tmux, 'attach-session', '-t', `=${tmuxName(project)}`], { detached: true, stdio: 'ignore', env: childEnv() });
    // the answer waits only until Alacritty has started (or failed to), never for the window to close
    failed = await new Promise((resolve) => {
      child.once('spawn', () => resolve(null));
      child.once('error', (e) => resolve(e));
    });
    child.unref();
  } catch (e) { failed = e; }
  return failed ? { ok: false, error: `Alacritty could not start, so the window did not open: ${failed.message}` } : { ok: true };
}

/**
 * stopSession(project, env) -> Promise<{ ok, error? }>: stops the project's tmux session, and with it Claude Code,
 * when it is running. The conversation stays in Claude Code's own record, so turning it on again resumes it.
 * A session another project shares by name is left alone.
 */
export function stopSession(project, env = process.env) {
  return oneAtATime(project, async () => {
    if (!isRunning(project) || sharesTmuxName(project, env)) return { ok: true };
    try { tmux(['kill-session', '-t', `=${tmuxName(project)}`]); } catch (e) {
      return { ok: false, error: `The session could not be stopped: ${String(e.stderr || '').trim() || e.message}` };
    }
    return { ok: true };
  });
}
