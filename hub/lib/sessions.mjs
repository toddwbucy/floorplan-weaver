// @ts-check
// What each project's Claude Code session needs before anything runs, and its "Continue in a terminal" window.
// The session itself is the chat (chat.mjs): Claude Code without a terminal, talking to the page through the hub.
// Nothing here starts a program for a project unless the person turned Claude Code on for it from the page
// (assistant.enabled in its hub.json). The programs are the fixed ones in programs.mjs, each started with an
// argument array, never through a shell.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PROGRAMS } from './programs.mjs';
import { ENGINES } from './engines.mjs';
import { projectDir, readSettings } from './state.mjs';
import { isSessionId } from './record.mjs';
/** @typedef {import('../types.js').Settings} Settings */
/** @typedef {import('./engines.mjs').Engine} Engine */
/** @typedef {import('./state.mjs').Env} Env */

const CLONE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// each engine's program, named here so the programs the hub can start stay a fixed list
/** @type {Record<string, string | null>} */
const ENGINE_PROGRAM = { claude: PROGRAMS.claude };
export const NOT_ENABLED = 'Claude Code is not enabled for this project';

/**
 * childEnv() -> the hub's environment without the marks of a Claude Code session the hub itself may have been
 * started from, which would make the project's Claude Code refuse to start.
 * @returns {NodeJS.ProcessEnv}
 */
export function childEnv() {
  const out = { ...process.env };
  for (const k of Object.keys(out)) if (k === 'CLAUDECODE' || k.startsWith('CLAUDE_CODE_')) delete out[k];
  return out;
}

/**
 * readyToRun(project, env) -> { settings, engine, root } when the project's session may run now, or { error } in
 * words for the person: Claude Code off, an engine the hub does not know, its program missing, the folder gone.
 * hub.json is read each time, so a change made since counts.
 * @param {string} project
 * @param {Env} [env]
 * @returns {{ settings: Settings, engine: Readonly<Engine>, root: string } | { error: string }}
 */
export function readyToRun(project, env = process.env) {
  /** @type {Settings} */
  let settings;
  try { settings = readSettings(path.join(projectDir(project, env), 'hub.json')); } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
  const assistant = settings.assistant || {};
  if (assistant.enabled !== true) return { error: NOT_ENABLED };
  const engine = Object.hasOwn(ENGINES, assistant.engine || 'claude-code') ? ENGINES[assistant.engine || 'claude-code'] : null;
  if (!engine) return { error: `The hub does not know the assistant "${assistant.engine}".` };
  const program = Object.hasOwn(ENGINE_PROGRAM, engine.program) ? ENGINE_PROGRAM[engine.program] : null;
  if (!program) return { error: `${engine.name} is not installed on this computer (the hub looks for the ${engine.program} program).` };
  const root = settings.root;
  let isDir = false;
  try { isDir = typeof root === 'string' && path.isAbsolute(root) && fs.statSync(root).isDirectory(); } catch { /* not there */ }
  if (!isDir) return { error: `The project's folder is not there: ${root}` };
  return { settings, engine, root };
}

const NO_ALACRITTY = 'Alacritty is not installed on this computer, so the conversation cannot open in a terminal.';
/**
 * noWindow() -> why "Continue in a terminal" cannot work on this computer, or null when it can.
 * @returns {string | null}
 */
export const noWindow = () => (PROGRAMS.alacritty ? null : NO_ALACRITTY);

/**
 * openWindow(project, env, { onExit }) -> Promise<{ ok, error? }>: opens an Alacritty window running
 * `claude --resume <session id>` (with the chat's settings and the hub's instructions, engines.mjs terminalArgs)
 * in the project's folder, to go on with the same conversation in a terminal.
 * The answer waits only until Alacritty has started (or failed to); onExit(code, ms) is called when the window
 * closes, with Alacritty's exit code (0, or null after a signal, for a window closed as usual) and how long after it
 * started.
 * The caller (chat.mjs) ends its own process first: only one side drives a conversation at a time.
 * @param {string} project
 * @param {Env} [env]
 * @param {{ onExit?: (code: number | null, ms: number) => void }} [opts]
 * @returns {Promise<import('../types.js').WriteResult>}
 */
export async function openWindow(project, env = process.env, { onExit } = {}) {
  const ready = readyToRun(project, env);
  if ('error' in ready) return { ok: false, error: ready.error };
  if (!PROGRAMS.alacritty) return { ok: false, error: NO_ALACRITTY };
  // readyToRun found the engine's program; said again here for the type check
  if (!PROGRAMS.claude) return { ok: false, error: 'Claude Code is not installed on this computer.' };
  const { root, settings, engine } = ready;
  const sessionId = settings.sessionId;
  if (!isSessionId(sessionId)) return { ok: false, error: 'There is no conversation to continue yet. Send a first message here, then continue in a terminal.' };
  /** @type {Error | null | undefined} */
  let failed;
  try {
    // the folder is one argument, never part of a format or a command line
    const child = spawn(PROGRAMS.alacritty, ['--working-directory', root, '-e', PROGRAMS.claude, ...engine.terminalArgs({ sessionId, clone: CLONE })], { detached: true, stdio: 'ignore', env: childEnv() });
    failed = await /** @type {Promise<Error | null>} */ (new Promise((resolve) => {
      child.once('spawn', () => resolve(null));
      child.once('error', (e) => resolve(e));
    }));
    if (!failed) {
      const started = Date.now();
      child.once('exit', (code) => { if (onExit) onExit(code, Date.now() - started); });
      child.unref();
    }
  } catch (e) { failed = e instanceof Error ? e : new Error(String(e)); }
  return failed ? { ok: false, error: `Alacritty could not start, so the terminal did not open: ${failed.message}` } : { ok: true };
}
