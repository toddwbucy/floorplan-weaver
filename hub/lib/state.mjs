// Where the hub keeps each project's record: outside every repository, in one state folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KEEP_SNAPSHOTS = 50;

export function stateDir(env = process.env) {
  return env.FLOORPLAN_HUB_STATE || path.join(env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'), 'floorplan-weaver');
}

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function projectDir(name, env = process.env) {
  if (typeof name !== 'string' || !NAME_RE.test(name) || name.includes('..')) throw new Error(`"${name}" is not a usable project name`);
  return path.join(stateDir(env), 'projects', name);
}

// Names of the projects that have a hub.json.
export function listProjects(env = process.env) {
  const dir = path.join(stateDir(env), 'projects');
  let names;
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names.filter((n) => fs.existsSync(path.join(dir, n, 'hub.json'))).sort();
}

export function readJson(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { throw new Error(`Cannot read ${file}: ${e.message}`); }
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  try { return JSON.parse(text); } catch (e) { throw new Error(`${file} is not valid JSON: ${e.message}`); }
}

// Write to <file>.tmp-<pid>, then rename, so a reader never sees half a file.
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

// Copy plan.json to .history/<base36 time>/plan.json and keep the newest 50. Returns the snapshot name.
export function snapshot(name, env = process.env) {
  const dir = projectDir(name, env);
  const hist = path.join(dir, '.history');
  const snap = Date.now().toString(36);
  const dest = path.join(hist, snap);
  fs.mkdirSync(dest, { recursive: true, mode: 0o700 });
  fs.copyFileSync(path.join(dir, 'plan.json'), path.join(dest, 'plan.json'));
  fs.chmodSync(path.join(dest, 'plan.json'), 0o600);
  const all = fs.readdirSync(hist).sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
  for (const old of all.slice(0, Math.max(0, all.length - KEEP_SNAPSHOTS))) {
    fs.rmSync(path.join(hist, old), { recursive: true, force: true });
  }
  return snap;
}

export function defaultSettings(name, root) {
  return {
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
