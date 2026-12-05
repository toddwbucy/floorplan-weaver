// @ts-check
// The programs the hub may start, fixed here and found once when the hub starts. Every spawn or
// execFileSync in the hub names one of these (or process.execPath, Node itself), with an argument array.
// FLOORPLAN_<NAME> points one at another file (the tests use stand-ins); a program not found is null.
import { execFileSync } from 'node:child_process';

const SETTINGS = {
  claude: 'FLOORPLAN_CLAUDE',
  alacritty: 'FLOORPLAN_ALACRITTY',
  gh: 'FLOORPLAN_GH',
  git: 'FLOORPLAN_GIT',
};

/**
 * The program's path, from its FLOORPLAN_ setting or the PATH, or null.
 * @param {keyof typeof SETTINGS} name
 * @returns {string | null}
 */
function find(name) {
  const given = process.env[SETTINGS[name]];
  if (given) return given;
  try {
    const out = execFileSync(process.platform === 'win32' ? 'where' : 'which', [name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || null;
  } catch {
    return null;
  }
}

/**
 * Each program's path, or null when it is not found.
 * @type {Readonly<Record<keyof typeof SETTINGS, string | null>>}
 */
export const PROGRAMS = Object.freeze(/** @type {Record<keyof typeof SETTINGS, string | null>} */ (Object.fromEntries(Object.keys(SETTINGS).map((name) => [name, find(/** @type {keyof typeof SETTINGS} */ (name))]))));
