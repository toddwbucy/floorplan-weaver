// @ts-check
// New projects: a folder chosen from the page becomes a project in the hub. Only folders inside the projects
// folder (projectsRoot in <state folder>/settings.json, ~/Projects when not set) can be chosen, so the page
// cannot reach the rest of the disk. A new project starts with Claude Code off.
// The only program started here is git, to read each repository's GitHub name: git -C <repo> remote get-url origin.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PROGRAMS } from './programs.mjs';
import { stateDir, projectDir, listProjects, readJson, defaultSettings } from './state.mjs';
import { createRecord } from './record.mjs';
/** @typedef {import('./state.mjs').Env} Env */
/** @typedef {import('../types.js').RepoLink} RepoLink */
/** @typedef {import('../types.js').Settings} Settings */
/** @typedef {import('../types.js').HubSettingsFile} HubSettingsFile */

/** @param {string} p */
const home = (p) => (p === '~' ? os.homedir() : p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p);

/**
 * projectsRoot(env) -> { root } | { error }: the folder new projects are chosen from. A setting that is not a full path is refused, never replaced.
 * @param {Env} [env]
 * @returns {{ root: string, error?: undefined } | { root?: undefined, error: string }}
 */
export function projectsRoot(env = process.env) {
  const file = path.join(stateDir(env), 'settings.json');
  /** @type {unknown} */
  let given;
  if (fs.existsSync(file)) {
    try { given = /** @type {HubSettingsFile} */ (readJson(file)).projectsRoot; } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
  }
  if (given === undefined || given === null) return { root: path.join(os.homedir(), 'Projects') };
  const p = typeof given === 'string' ? home(given.trim()) : '';
  if (!path.isAbsolute(p)) return { error: `settings.json names the projects folder as ${JSON.stringify(given)}, which is not a full path. Give it as a full path, starting with / or ~/.` };
  return { root: p };
}

/**
 * listFolders(env) -> { root, folders, error? }: the folders directly inside the projects folder, hidden ones left out, sorted.
 * @param {Env} [env]
 * @returns {import('../types.js').FolderList}
 */
export function listFolders(env = process.env) {
  const { root, error } = projectsRoot(env);
  if (root === undefined) return { root: null, folders: [], error };
  /** @type {fs.Dirent[]} */
  let entries = [];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { /* not there */ }
  /** @param {fs.Dirent} e */
  const isDir = (e) => {
    if (e.isDirectory()) return true;
    if (!e.isSymbolicLink()) return false;
    try { return fs.statSync(path.join(root, e.name)).isDirectory(); } catch { return false; }
  };
  const folders = entries.filter((e) => !e.name.startsWith('.') && isDir(e)).map((e) => e.name).sort();
  return { root, folders };
}

// GitHub's owner/name from a remote address, or null for anything else.
const GITHUB = [
  /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/,
  /^git@github\.com:([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/,
  /^ssh:\/\/git@github\.com(?::\d+)?\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/,
];
/**
 * githubName(url) -> "owner/name" for a GitHub remote address, or null.
 * @param {unknown} url
 * @returns {string | null}
 */
export function githubName(url) {
  for (const re of GITHUB) {
    const m = re.exec(String(url).trim());
    if (m) return `${m[1]}/${m[2]}`;
  }
  return null;
}

/**
 * The repository's origin address, read with git, or null.
 * @param {string} repo
 * @returns {string | null}
 */
function originOf(repo) {
  if (!PROGRAMS.git) return null;
  try {
    return execFileSync(PROGRAMS.git, ['-C', repo, 'remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
  } catch { return null; }
}

/**
 * readRepos(dir) -> [{ path, github }]: the folder itself and each folder directly inside it that is a git repository with a GitHub origin.
 * @param {string} dir
 * @returns {RepoLink[]}
 */
export function readRepos(dir) {
  /** @type {string[]} */
  const candidates = [];
  if (fs.existsSync(path.join(dir, '.git'))) candidates.push('.');
  /** @type {fs.Dirent[]} */
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { /* unreadable */ }
  for (const e of entries.filter((x) => x.isDirectory() && !x.name.startsWith('.')).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    if (fs.existsSync(path.join(dir, e.name, '.git'))) candidates.push(e.name);
  }
  /** @type {RepoLink[]} */
  const repos = [];
  for (const rel of candidates) {
    const url = originOf(rel === '.' ? dir : path.join(dir, rel));
    const github = url && githubName(url);
    if (github) repos.push({ path: rel, github });
  }
  return repos;
}

/** @param {string} p */
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };

/**
 * A project name from a folder's name: anything outside the name rule becomes -, starting with a letter or digit.
 * @param {string} dir
 */
function baseName(dir) {
  const n = path.basename(dir).replace(/[^A-Za-z0-9._-]/g, '-').replace(/\.{2,}/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 56);
  return n || 'project';
}

/**
 * newProject(dir, env) -> Promise<{ ok: true, name } | { ok: false, error }>: makes the folder dir (absolute, or
 * relative to the projects folder) a project: its state folder, hub.json (Claude Code off, its GitHub
 * repositories) and an empty plan.
 * @param {unknown} dir
 * @param {Env} [env]
 * @returns {Promise<import('../types.js').CreateResult>}
 */
export async function newProject(dir, env = process.env) {
  if (typeof dir !== 'string' || !dir.trim()) return { ok: false, error: 'Choose a folder for the project.' };
  const { root, error } = projectsRoot(env);
  if (root === undefined) return { ok: false, error };
  const rootReal = real(root);
  if (!rootReal) return { ok: false, error: `The projects folder is not there: ${root}` };
  // as given: the page trims what is typed, and a folder's name may end in a space
  const typed = home(dir);
  const full = path.resolve(rootReal, typed);
  const where = real(full);
  if (!where) return { ok: false, error: `There is no folder at ${full}` };
  if (!fs.statSync(where).isDirectory()) return { ok: false, error: `${full} is not a folder.` };
  const rel = path.relative(rootReal, where);
  if (!rel) return { ok: false, error: `Choose a folder inside ${root}, not the projects folder itself.` };
  if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return { ok: false, error: `Only a folder inside ${root} can become a project.` };
  for (const other of listProjects(env)) {
    let r = null;
    try { r = /** @type {Settings} */ (readJson(path.join(projectDir(other, env), 'hub.json'))).root; } catch { /* unreadable: not this folder */ }
    if (typeof r === 'string' && real(r) === where) return { ok: false, error: `This folder is already the project "${other}".` };
  }
  // claim a name by making its folder: a name already taken, even by a folder left half-made, is skipped
  const base = baseName(where);
  const projects = path.join(stateDir(env), 'projects');
  fs.mkdirSync(projects, { recursive: true, mode: 0o700 });
  /** @type {string | null} */
  let name = null;
  for (let n = 1; n < 1000 && !name; n++) {
    const candidate = n === 1 ? base : `${base}-${n}`;
    let folder;
    try { folder = projectDir(candidate, env); } catch { continue; }
    try { fs.mkdirSync(folder, { mode: 0o700 }); name = candidate; } catch (e) { if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'EEXIST') throw e; }
  }
  if (!name) return { ok: false, error: `No free project name starting with "${base}".` };
  const settings = { ...defaultSettings(name, where), repos: readRepos(where) };
  const made = await createRecord(name, settings, env);
  return made.ok ? { ok: true, name } : made;
}
