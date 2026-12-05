// @ts-check
// Where the hub keeps each project's record: outside every repository, in one state folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SCHEMA_VERSION } from './plan.mjs';

/** @typedef {import('../types.js').Settings} Settings */
/** The environment the hub reads its folders from: process.env, or a test's own. @typedef {Record<string, string | undefined>} Env */

const KEEP_SNAPSHOTS = 50;

/**
 * messageOf(e) -> what a caught error says.
 * @param {unknown} e
 * @returns {string}
 */
export const messageOf = (e) => (e instanceof Error ? e.message : String(e));

/**
 * @param {Env} [env]
 * @returns {string}
 */
export function stateDir(env = process.env) {
  return env.FLOORPLAN_HUB_STATE || path.join(env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'), 'floorplan-weaver');
}

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/**
 * @param {string} name
 * @param {Env} [env]
 * @returns {string}
 */
export function projectDir(name, env = process.env) {
  if (typeof name !== 'string' || !NAME_RE.test(name) || name.includes('..')) throw new Error(`"${name}" is not a usable project name`);
  return path.join(stateDir(env), 'projects', name);
}

/**
 * Names of the projects that have a hub.json.
 * @param {Env} [env]
 * @returns {string[]}
 */
export function listProjects(env = process.env) {
  const dir = path.join(stateDir(env), 'projects');
  let names;
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names.filter((n) => fs.existsSync(path.join(dir, n, 'hub.json'))).sort();
}

/**
 * readJson(file) -> the file's JSON, as the type the caller names (the shape is trusted, as serde would parse it;
 * callers that cannot trust it check it, as validatePlan does).
 * @template [T=unknown]
 * @param {string} file
 * @returns {T}
 */
export function readJson(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { throw new Error(`Cannot read ${file}: ${messageOf(e)}`); }
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  try { return JSON.parse(text); } catch (e) { throw new Error(`${file} is not valid JSON: ${messageOf(e)}`); }
}

/**
 * settingsProblem(value) -> null, or why this hub must not use a hub.json written as another schemaVersion. A file
 * without schemaVersion is version 1.
 * @param {unknown} value
 * @returns {string | null}
 */
export function settingsProblem(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'hub.json is not an object';
  const v = /** @type {{ schemaVersion?: unknown }} */ (value).schemaVersion;
  if (v === undefined || v === SCHEMA_VERSION) return null;
  return `hub.json is written as schemaVersion ${JSON.stringify(v)}, and this hub reads schemaVersion ${SCHEMA_VERSION}`;
}

/**
 * readSettings(file) -> a project's hub.json. Throws when it cannot be read, or is written as another schemaVersion
 * (settingsProblem), so no caller uses or writes over a file of a version it does not know.
 * @param {string} file
 * @returns {Settings}
 */
export function readSettings(file) {
  /** @type {unknown} */
  const value = readJson(file);
  const problem = settingsProblem(value);
  if (problem) throw new Error(problem);
  return /** @type {Settings} */ (value);
}

/**
 * Write to <file>.tmp-<pid>, then rename, so a reader never sees half a file.
 * @param {string} file
 * @param {unknown} value
 * @returns {void}
 */
export function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* nothing to clean */ }
    throw e;
  }
}

/**
 * Copy plan.json to .history/<base36 time>-<nn>/plan.json and keep the newest 50. Returns the snapshot name.
 * Names sort by length, then by letters, oldest first: the two-digit count after the time keeps two snapshots of the
 * same millisecond apart and in order (names from before 2026-12-04 have no count, are shorter, and sort first).
 * @param {string} name
 * @param {Env} [env]
 * @returns {string}
 */
export function snapshot(name, env = process.env) {
  const dir = projectDir(name, env);
  const hist = path.join(dir, '.history');
  fs.mkdirSync(hist, { recursive: true, mode: 0o700 });
  const time = Date.now().toString(36);
  let snap = '';
  for (let n = 0; !snap; n++) {
    if (n > 99) throw new Error('More than 100 snapshots of the plan were taken in one millisecond.');
    const tryName = `${time}-${String(n).padStart(2, '0')}`;
    try { fs.mkdirSync(path.join(hist, tryName), { mode: 0o700 }); snap = tryName; } catch (e) {
      if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'EEXIST') throw e;
    }
  }
  const dest = path.join(hist, snap);
  fs.copyFileSync(path.join(dir, 'plan.json'), path.join(dest, 'plan.json'));
  fs.chmodSync(path.join(dest, 'plan.json'), 0o600);
  const all = fs.readdirSync(hist).sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
  for (const old of all.slice(0, Math.max(0, all.length - KEEP_SNAPSHOTS))) {
    fs.rmSync(path.join(hist, old), { recursive: true, force: true });
  }
  return snap;
}

/**
 * A new project's hub.json: Claude Code off, no conversation yet.
 * @param {string} name
 * @param {string} root
 * @returns {Settings}
 */
export function defaultSettings(name, root) {
  return {
    schemaVersion: 1,
    name,
    root,
    repos: [],
    person: 'Todd',
    timeZone: 'America/Chicago',
    stuckDays: 3,
    assistant: { engine: 'claude-code', enabled: false },
    sessionId: null,
  };
}
