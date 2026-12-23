// @ts-check
// The programs the hub may start (gh, git, and Chromium for a report's PDF), fixed here and found once when the hub
// starts. Every spawn or execFileSync in the hub names one of these (or process.execPath, Node itself), with an argument array.
// FLOORPLAN_<NAME> points one at another file (the tests use stand-ins); a program not found is null.
import { execFileSync } from 'node:child_process';

const SETTINGS = {
  gh: 'FLOORPLAN_GH',
  git: 'FLOORPLAN_GIT',
  chromium: 'FLOORPLAN_CHROMIUM',
};
// the names a program goes by, tried in order when its setting is not given (Chrome serves as Chromium)
/** @type {Partial<Record<keyof typeof SETTINGS, string[]>>} */
const NAMES = { chromium: ['chromium', 'chromium-browser', 'google-chrome-stable', 'google-chrome'] };

/**
 * The program's path, from its FLOORPLAN_ setting or the PATH, or null.
 * @param {keyof typeof SETTINGS} name
 * @returns {string | null}
 */
function find(name) {
  const given = process.env[SETTINGS[name]];
  if (given) return given;
  for (const each of NAMES[name] || [name]) {
    try {
      const out = execFileSync(process.platform === 'win32' ? 'where' : 'which', [each], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      const found = out.split(/\r?\n/).map((l) => l.trim()).find(Boolean);
      if (found) return found;
    } catch { /* not this name */ }
  }
  return null;
}

/**
 * Each program's path, or null when it is not found.
 * @type {Readonly<Record<keyof typeof SETTINGS, string | null>>}
 */
export const PROGRAMS = Object.freeze(/** @type {Record<keyof typeof SETTINGS, string | null>} */ (Object.fromEntries(Object.keys(SETTINGS).map((name) => [name, find(/** @type {keyof typeof SETTINGS} */ (name))]))));
