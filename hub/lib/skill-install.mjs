// @ts-check
// The hub-report skill in Claude Code's skills folder: pair.mjs install copies the repository's skill
// (hub/skills/hub-report/) to <Claude config>/skills/hub-report/, status compares the two, remove takes out what
// install wrote. Each file install writes carries one line saying the hub installed it; a file without that line is
// the owner's and is never overwritten or deleted. A folder holding such a file is moved whole to
// hub-report.before-hub, once. local.md, the owner's own rules, is never written, moved apart or removed.
import fs from 'node:fs';
import path from 'node:path';
/** @typedef {import('../types.js').SkillState} SkillState */
/** @typedef {import('../types.js').SkillResult} SkillResult */

export const SKILL_NAME = 'hub-report';
/** The files install writes, in the order it writes them. */
export const SKILL_FILES = /** @type {const} */ (['SKILL.md', 'example-report.html', 'check-report.mjs']);
export const MARK = 'Installed by the floorplan-weaver hub';
const SAY = `${MARK} (pair.mjs install). The next install replaces this file: put your own rules in local.md in this folder.`;

/**
 * A file of the repository's skill as install writes it: the installed-by line goes after what must stay first
 * (a SKILL.md's front matter, an HTML doctype, a script's #! line), else on top.
 * @param {string} name
 * @param {string} text
 * @returns {string}
 */
export function rendered(name, text) {
  const line = name.endsWith('.mjs') ? `// ${SAY}` : `<!-- ${SAY} -->`;
  let at = 0;
  if (name.endsWith('.md') && text.startsWith('---\n')) {
    const end = text.indexOf('\n---\n', 3);
    if (end >= 0) at = end + 5;
  } else if ((name.endsWith('.html') && /^<!doctype[^\n]*\n/i.test(text)) || (name.endsWith('.mjs') && text.startsWith('#!'))) {
    at = text.indexOf('\n') + 1;
  }
  return text.slice(0, at) + line + '\n' + text.slice(at);
}

/**
 * The entry at a path, without following a link: null when there is nothing there.
 * @param {string} p
 * @returns {fs.Stats | null}
 */
function lstat(p) { try { return fs.lstatSync(p); } catch { return null; } }

/**
 * Whether a file is one install wrote: a plain file with the installed-by line in its first lines.
 * @param {string} file
 * @returns {boolean}
 */
function installedFile(file) {
  const st = lstat(file);
  if (!st || !st.isFile()) return false;
  try { return fs.readFileSync(file, 'utf8').split('\n', 12).some((l) => l.includes(MARK)); } catch { return false; }
}

/**
 * The skill folder for a Claude config folder, and the folder an owner's own skill is moved to.
 * @param {string} configDir
 * @returns {{ dir: string, before: string }}
 */
export function skillPlaces(configDir) {
  const dir = path.join(configDir, 'skills', SKILL_NAME);
  return { dir, before: `${dir}.before-hub` };
}

/**
 * How the installed skill stands against the repository's (srcDir):
 * missing (none of its files there), current, outdated (the hub's, but a file is missing or older), own (a file
 * install would write is there and is not the hub's), link or notdir (the skill folder is a link, or not a folder).
 * @param {string} configDir
 * @param {string} srcDir
 * @returns {SkillState}
 */
export function skillState(configDir, srcDir) {
  const { dir } = skillPlaces(configDir);
  const st = lstat(dir);
  if (!st) return 'missing';
  if (st.isSymbolicLink()) return 'link';
  if (!st.isDirectory()) return 'notdir';
  let present = 0, same = 0;
  for (const name of SKILL_FILES) {
    const file = path.join(dir, name);
    if (!lstat(file)) continue;
    present++;
    if (!installedFile(file)) return 'own';
    if (fs.readFileSync(file, 'utf8') === rendered(name, fs.readFileSync(path.join(srcDir, name), 'utf8'))) same++;
  }
  if (!present) return 'missing';
  return same === SKILL_FILES.length ? 'current' : 'outdated';
}

/**
 * Writes a file by a temporary file renamed over it, so a link there is replaced, never written through.
 * @param {string} file
 * @param {string} text
 */
function writeFresh(file, text) {
  const temp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  fs.writeFileSync(temp, text, { flag: 'w', mode: 0o644 });
  try { fs.renameSync(temp, file); } catch (e) { try { fs.unlinkSync(temp); } catch { /* gone */ } throw e; }
}

/**
 * install: the repository's skill into the config folder. An owner's own folder is moved to .before-hub first,
 * once; with .before-hub already there it refuses and changes nothing.
 * @param {string} configDir
 * @param {string} srcDir
 * @returns {SkillResult}
 */
export function installSkill(configDir, srcDir) {
  const { dir, before } = skillPlaces(configDir);
  const state = skillState(configDir, srcDir);
  if (state === 'link') return { ok: false, words: `${dir} is a link. Nothing was written: the hub-report skill was not installed. Make it a folder, or move it away, and run this again.` };
  if (state === 'notdir') return { ok: false, words: `${dir} is there and is not a folder. Nothing was written: move it away and run this again.` };
  if (state === 'current') return { ok: true, words: `hub-report skill: already current in ${dir}.` };
  const said = [];
  if (state === 'own') {
    if (lstat(before)) return { ok: false, words: `${dir} holds a hub-report skill the hub did not install, and ${before} is there already from an earlier install. Nothing was changed: move one of them away and run this again.` };
    fs.renameSync(dir, before);
    said.push(`Your own hub-report folder was moved to ${before}. Put the rules of yours to keep in ${path.join(dir, 'local.md')}: the skill reads them, and install never touches that file.`);
  }
  fs.mkdirSync(dir, { recursive: true });
  let had = false;
  for (const name of SKILL_FILES) {
    const file = path.join(dir, name);
    const want = rendered(name, fs.readFileSync(path.join(srcDir, name), 'utf8'));
    if (lstat(file)) { had = true; if (fs.readFileSync(file, 'utf8') === want) continue; }
    writeFresh(file, want);
  }
  said.unshift(`hub-report skill: ${had ? 'updated' : 'installed'} in ${dir}.`);
  return { ok: true, words: said.join('\n') };
}

/**
 * remove: deletes the files install wrote, and the folder when nothing else is left in it. local.md and any other
 * file of the owner's stay, and so does .before-hub.
 * @param {string} configDir
 * @returns {SkillResult}
 */
export function removeSkill(configDir) {
  const { dir } = skillPlaces(configDir);
  const st = lstat(dir);
  if (!st || !st.isDirectory()) return { ok: true, words: `hub-report skill: not installed${st ? ` (${dir} is not a folder, so it was left alone)` : ''}.` };
  let gone = 0;
  for (const name of SKILL_FILES) {
    const file = path.join(dir, name);
    if (installedFile(file)) { fs.unlinkSync(file); gone++; }
  }
  if (!gone) return { ok: true, words: 'hub-report skill: not installed.' };
  const left = fs.readdirSync(dir);
  if (!left.length) { fs.rmdirSync(dir); return { ok: true, words: `hub-report skill: removed from ${dir}.` }; }
  return { ok: true, words: `hub-report skill: removed from ${dir}.${left.includes('local.md') ? ' Your local.md stays.' : ''}${left.some((f) => f !== 'local.md') ? ' Files of your own there stay too.' : ''}` };
}
