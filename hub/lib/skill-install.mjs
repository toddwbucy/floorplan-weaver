// @ts-check
// The hub-report skill in Claude Code's skills folder: pair.mjs install copies the repository's skill
// (hub/skills/hub-report/) to <Claude config>/skills/hub-report/, status compares the two, remove takes out what
// install wrote. Install records the sha256 of each file it writes in .hub-installed.json beside them: a file is the
// hub's while it matches that record, or (to status, install and remove, which know the repository's skill) while its
// text is exactly what install would write, which a stop between writing a file and recording it leaves. Any other file, one the owner wrote or edited (even with the installed-by
// line still in it), is never overwritten or deleted: a folder holding one is moved whole to hub-report.before-hub
// beside the skills folder (inside it, Claude Code would load it as a second skill), once, and the owner's local.md is brought back beside the new skill. local.md is never written or removed.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
/** @typedef {import('../types.js').SkillState} SkillState */
/** @typedef {import('../types.js').SkillResult} SkillResult */

export const SKILL_NAME = 'hub-report';
/** The files install writes, in the order it writes them. */
export const SKILL_FILES = /** @type {const} */ (['SKILL.md', 'example-report.html', 'check-report.mjs']);
export const MARK = 'Installed by the floorplan-weaver hub';
/** The record of what install wrote: { files: { <name>: <sha256 of the file as written> } }. */
export const MANIFEST = '.hub-installed.json';
const LOCAL = 'local.md';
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
 * The entry at a path, without following a link: null when there is nothing there. Any other failure (a folder that
 * cannot be searched) is thrown, so it is never taken for a missing skill.
 * @param {string} p
 * @returns {fs.Stats | null}
 */
function lstat(p) {
  try { return fs.lstatSync(p); } catch (e) {
    const code = /** @type {NodeJS.ErrnoException} */ (e).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw e;
  }
}

/** @param {string | Buffer} data */
const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');

/**
 * What install recorded in a skill folder: name -> sha256. Empty when there is no record or it cannot be read.
 * @param {string} dir
 * @returns {Record<string, string>}
 */
function record(dir) {
  const file = path.join(dir, MANIFEST);
  const st = lstat(file);
  if (!st || !st.isFile()) return {};
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8'));
    /** @type {Record<string, string>} */
    const out = {};
    if (v && typeof v.files === 'object' && v.files) for (const name of SKILL_FILES) if (typeof v.files[name] === 'string') out[name] = v.files[name];
    return out;
  } catch { return {}; }
}

/**
 * Whether a file is one install wrote and nobody changed since: a plain file matching the record.
 * @param {string} dir
 * @param {string} name
 * @param {Record<string, string>} rec
 * @returns {boolean}
 */
function untouched(dir, name, rec) {
  const st = lstat(path.join(dir, name));
  if (!st || !st.isFile() || !rec[name]) return false;
  try { return sha(fs.readFileSync(path.join(dir, name))) === rec[name]; } catch { return false; }
}

/**
 * Whether a skill file is the hub's as it would write it from srcDir, recorded or not (a stop between writing a file
 * and recording it leaves one unrecorded): nothing of the owner's is in it.
 * @param {string} dir
 * @param {string} name
 * @param {string} [srcDir]
 */
function asHub(dir, name, srcDir) {
  if (!srcDir) return false;
  const file = path.join(dir, name);
  try { return fs.lstatSync(file).isFile() && fs.readFileSync(file, 'utf8') === rendered(name, fs.readFileSync(path.join(srcDir, name), 'utf8')); } catch { return false; }
}

/**
 * The skill folder for a Claude config folder; the folder an owner's own skill is moved to, outside the skills folder
 * (Claude Code loads every folder in skills/ that holds a SKILL.md, so a moved skill there is a second skill); and
 * where installs before this one moved it, inside the skills folder.
 * @param {string} configDir
 * @returns {{ dir: string, before: string, stray: string }}
 */
export function skillPlaces(configDir) {
  const dir = path.join(configDir, 'skills', SKILL_NAME);
  return { dir, before: path.join(configDir, `${SKILL_NAME}.before-hub`), stray: `${dir}.before-hub` };
}

/**
 * A moved folder an earlier install left inside the skills folder, which Claude Code loads as a second skill, or null.
 * @param {string} configDir
 * @returns {string | null}
 */
export function strayBackup(configDir) {
  const { stray } = skillPlaces(configDir);
  return lstat(stray)?.isDirectory() ? stray : null;
}

/** @param {string} p the path with its links followed, as the system reads them, or the path itself */
const realOf = (p) => { try { return fs.realpathSync.native(p); } catch { return p; } };

/**
 * Where the owner's local.md link reaches, asked of the system before their folder is moved: the file, or null when
 * it reaches none, and the folder's own real place. Null when local.md is not a link.
 * @param {string} dir
 * @returns {{ real: string | null, dirReal: string } | null}
 */
function linkTarget(dir) {
  const f = path.join(dir, LOCAL);
  if (!lstat(f)?.isSymbolicLink()) return null;
  let real = null;
  try { if (fs.statSync(f).isFile()) real = fs.realpathSync.native(f); } catch { real = null; }
  return { real, dirReal: realOf(dir) };
}

/** @param {string} f the file a path reaches, as the system reads it (Node's own realpath, before Node 24 or so,
 * tidies a link's text, losing "alias/.."), or null when it reaches no file */
const fileAt = (f) => { try { return fs.statSync(f).isFile() ? fs.realpathSync.native(f) : null; } catch { return null; } };

/**
 * Where a file under `fromReal` (a folder's real place before it moved to `toReal`) is now. A file outside it stays.
 * @param {string} file @param {string} fromReal @param {string} toReal
 */
function movedWith(file, fromReal, toReal) {
  const rel = path.relative(fromReal, file);
  const inside = rel !== '' && !path.isAbsolute(rel) && rel.split(path.sep)[0] !== '..';
  return inside ? path.join(toReal, rel) : file;
}

/**
 * Makes `to` a relative link that reaches the file `want`, by a link under a temporary name that is checked and then
 * renamed over `to`, so `to` is never left broken or missing. False when it cannot be made or does not reach `want`.
 * @param {string} to @param {string} want
 */
function linkTo(to, want) {
  const temp = path.join(path.dirname(to), `.${path.basename(to)}.${process.pid}.link`);
  try {
    fs.symlinkSync(path.relative(realOf(path.dirname(to)), want), temp);
    if (fileAt(temp) !== want) { fs.unlinkSync(temp); return false; }
    fs.renameSync(temp, to);
    return true;
  } catch {
    try { fs.unlinkSync(temp); } catch { /* none made */ }
    return false;
  }
}

/**
 * The skill's files that are there and are not the hub's as it wrote them, each with whether it carries the
 * installed-by line (an installed file the owner edited).
 * @param {string} dir
 * @param {string} [srcDir] the repository's skill, when known: a file matching it is the hub's
 * @returns {Array<{ name: string, edited: boolean }>}
 */
function ownFiles(dir, srcDir) {
  const rec = record(dir);
  /** @type {Array<{ name: string, edited: boolean }>} */
  const out = [];
  for (const name of SKILL_FILES) {
    const file = path.join(dir, name);
    const st = lstat(file);
    if (!st || untouched(dir, name, rec) || asHub(dir, name, srcDir)) continue;
    let edited = false;
    if (st.isFile() && rec[name]) { try { edited = fs.readFileSync(file, 'utf8').includes(MARK); } catch { edited = false; } }
    out.push({ name, edited });
  }
  return out;
}

/**
 * How the installed skill stands against the repository's (srcDir): missing (none of its files there), current,
 * outdated (the hub's, but a file is missing or from an older version), edited (an installed file the owner changed),
 * own (a file install would write is there and is not the hub's), link or notdir (the skill folder is a link, or not
 * a folder).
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
  const own = ownFiles(dir, srcDir);
  if (own.length) return own.some((f) => f.edited) ? 'edited' : 'own';
  const present = SKILL_FILES.filter((name) => lstat(path.join(dir, name)));
  if (!present.length) return 'missing';
  // current only with every file recorded too: one known by its text alone is outdated, so install records it
  const rec = record(dir);
  const current = SKILL_FILES.every((name) => {
    if (!present.includes(name)) return false;
    const want = rendered(name, fs.readFileSync(path.join(srcDir, name), 'utf8'));
    return fs.readFileSync(path.join(dir, name), 'utf8') === want && rec[name] === sha(want);
  });
  return current ? 'current' : 'outdated';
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

/** @param {unknown} e */
const why = (e) => (e instanceof Error ? e.message : String(e));

/**
 * Brings the owner's local.md from .before-hub into the skill folder. A link moves as the link itself, never through
 * it. A relative one is made again to reach the same file, which the system named before the move (pre): one in the
 * moved folder is now in .before-hub, one outside stays where it was. Without pre (an install that stopped partway),
 * its text is tried from the skill folder, then read from .before-hub. If it cannot be made again, the link is moved
 * as it is, and the words say where its rules are.
 * @param {string} dir
 * @param {string} before
 * @param {string[]} said
 * @param {string[]} warnings where a link's words go too, so a run that then fails still says them
 * @param {{ real: string | null, dirReal: string } | null} [pre] where the link reached before the move
 */
function bringLocalBack(dir, before, said, warnings, pre = null) {
  const from = path.join(before, LOCAL), to = path.join(dir, LOCAL);
  const local = lstat(from);
  if (!local || !(local.isFile() || local.isSymbolicLink())) return;
  const linkText = local.isSymbolicLink() ? fs.readlinkSync(from) : null;
  if (linkText !== null && !path.isAbsolute(linkText)) {
    /** @type {string | null} the file the link reached, in its place now */
    let was = null;
    if (pre) {
      was = pre.real && movedWith(pre.real, pre.dirReal, realOf(before));
    } else {
      // an install that stopped partway: the text was written for the skill folder's place, so it is tried there
      // first (a file outside), then read from .before-hub (a file in the moved folder)
      try { fs.symlinkSync(linkText, to); } catch { /* tried below */ }
      if (fileAt(to)) { fs.unlinkSync(from); said.push(`Your ${LOCAL} stays beside the skill, in ${dir}.`); return; }
      try { if (lstat(to)?.isSymbolicLink()) fs.unlinkSync(to); } catch { /* none made */ }
      was = fileAt(from);
    }
    if (was && linkTo(to, was)) { fs.unlinkSync(from); said.push(`Your ${LOCAL} stays beside the skill, in ${dir}.`); return; }
    fs.renameSync(from, to);
    const tell = (/** @type {string} */ w) => { said.push(w); warnings.push(w); };
    if (was && fileAt(to) === was) { tell(`Your ${LOCAL} link was moved into ${dir} as it is, and still reaches ${was}.`); return; }
    tell(`Your ${LOCAL} link was moved into ${dir} as it is, and could not be made again from there, so it no longer reaches your rules`
      + (was ? `, which are in ${was}` : `; it reached no file before the move either (${linkText})`)
      + `. Delete the link at ${to} and put a file there holding your rules: replace the link, never write through it.`);
    return;
  }
  fs.renameSync(from, to);
  said.push(`Your ${LOCAL} stays beside the skill, in ${dir}.`);
}

/**
 * install: the repository's skill into the config folder. A folder holding a file of the owner's is moved to
 * .before-hub first, once, with its local.md brought back; with .before-hub already there it refuses and changes
 * nothing. A failure comes back as words, never as a thrown error.
 * @param {string} configDir
 * @param {string} srcDir
 * @returns {SkillResult}
 */
export function installSkill(configDir, srcDir) {
  const { dir, before, stray } = skillPlaces(configDir);
  // set once the owner's folder is moved aside, so a failure after that says where their files went
  let movedAside = false;
  /** @type {string[]} what this run has to tell, kept when it fails partway */
  const said = [];
  /** @type {string[]} the warnings among them, said again if the run then fails */
  const warnings = [];
  try {
    const state = skillState(configDir, srcDir);
    if (state === 'link') return { ok: false, words: `${dir} is a link. Nothing was written: the hub-report skill was not installed. Make it a folder, or move it away, and run this again.` };
    if (state === 'notdir') return { ok: false, words: `${dir} is there and is not a folder. Nothing was written: move it away and run this again.` };
    // a moved folder an earlier install left inside the skills folder goes out of it, where Claude Code does not load it
    let strayMoved = false;
    if (strayBackup(configDir)) {
      if (state === 'own' || state === 'edited') return { ok: false, words: `${dir} holds ${state === 'edited' ? 'a file the hub installed that you edited' : 'a hub-report skill the hub did not install'}, and ${stray} is there from an earlier install, inside the skills folder, where Claude Code loads it as a second skill. Nothing was changed: move ${stray} out of the skills folder${lstat(before) ? '' : ` (to ${before})`} and run this again.` };
      if (lstat(before)) {
        const w = `${stray} is inside the skills folder, so Claude Code loads it as a second skill. ${before} is there too, so it was not moved: keep what you need from it in ${before}, then move it out of the skills folder.`;
        said.push(w); warnings.push(w);
      } else {
        const pre = linkTarget(dir), strayReal = realOf(stray);
        try { fs.renameSync(stray, before); strayMoved = true; } catch (e) {
          const w = `${stray} is inside the skills folder, where Claude Code loads it as a second skill, and could not be moved out (${why(e)}): move it to ${before}.`;
          said.push(w); warnings.push(w);
        }
        if (strayMoved) {
          const w = `Your earlier hub-report folder was moved out of the skills folder to ${before}: inside it, Claude Code loaded it as a second skill.`;
          said.push(w); warnings.push(w);
          // a local.md link an earlier install made through that folder is made again to reach the same file
          const want = pre && pre.real && movedWith(pre.real, strayReal, realOf(before));
          if (want && fileAt(path.join(dir, LOCAL)) !== want) {
            const ok = linkTo(path.join(dir, LOCAL), want);
            const lw = ok ? `Your ${LOCAL} link led through it, so it was made again to reach the same file, ${want}.` : `Your ${LOCAL} link led through it and could not be made again: your rules are in ${want}. Put a file holding them at ${path.join(dir, LOCAL)} in place of the link.`;
            said.push(lw); warnings.push(lw);
          }
        }
      }
    }
    if (state === 'current') return { ok: true, words: [`hub-report skill: already current in ${dir}.`, ...said].join('\n') };
    if (state === 'own' || state === 'edited') {
      if (lstat(before)) return { ok: false, words: `${dir} holds ${state === 'edited' ? 'a file the hub installed that you edited' : 'a hub-report skill the hub did not install'}, and ${before} is there already from an earlier install. Nothing was changed: move one of them away and run this again.` };
      const pre = linkTarget(dir);
      fs.renameSync(dir, before);
      movedAside = true;
      const moved = state === 'edited' ? 'The hub-report folder, with the files you edited,' : 'Your own hub-report folder';
      said.push(`${moved} was moved to ${before}, so nothing of yours was overwritten. Put the rules of yours to keep in ${path.join(dir, LOCAL)}: the skill reads them, and install never touches that file.`);
      fs.mkdirSync(dir, { recursive: true });
      bringLocalBack(dir, before, said, warnings, pre);
    }
    fs.mkdirSync(dir, { recursive: true });
    // an install that stopped after the move may have left local.md in .before-hub: this one finishes the move
    if (!movedAside && lstat(before)?.isDirectory() && lstat(path.join(before, LOCAL)) && !lstat(path.join(dir, LOCAL))) bringLocalBack(dir, before, said, warnings);
    const rec = record(dir);
    let had = false;
    for (const name of SKILL_FILES) {
      const file = path.join(dir, name);
      const want = rendered(name, fs.readFileSync(path.join(srcDir, name), 'utf8'));
      if (lstat(file)) { had = true; if (fs.readFileSync(file, 'utf8') === want && rec[name] === sha(want)) continue; }
      writeFresh(file, want);
      rec[name] = sha(want);
      // recorded after each file, so a stop partway leaves at most one file of the hub's unrecorded, which ownFiles
      // still knows by its text
      writeFresh(path.join(dir, MANIFEST), JSON.stringify({ files: rec }, null, 2) + '\n');
    }
    // a skill folder made new beside the owner's moved one (an install that stopped partway, finished now): say
    // where their folder is again
    if (!movedAside && !strayMoved && state === 'missing' && lstat(before)?.isDirectory()) said.push(`Your earlier hub-report folder is still in ${before}.`);
    said.unshift(`hub-report skill: ${had ? 'updated' : 'installed'} in ${dir}.`);
    return { ok: true, words: said.join('\n') };
  } catch (e) {
    // what the run had to tell before it stopped (a link that no longer reaches its rules) is said too
    const told = warnings.map((w) => `\n${w}`).join('');
    if (!movedAside) return { ok: false, words: `The hub-report skill could not be installed in ${dir}: ${why(e)}. Files of yours there were not touched.${told}` };
    let local = null;
    try { local = lstat(path.join(dir, LOCAL)) ? path.join(dir, LOCAL) : lstat(path.join(before, LOCAL)) ? path.join(before, LOCAL) : null; } catch { local = null; }
    return {
      ok: false,
      words: `The hub-report skill could not be installed in ${dir}: ${why(e)}. Your folder had already been moved to ${before}, where your files are`
        + (local ? `; your ${LOCAL} is at ${local}.` : '.')
        + ` Leave ${local ? 'them' : 'it'} where ${local ? 'they are' : 'it is'}, fix the cause and run this again: it carries on in ${dir}`
        + (local === path.join(before, LOCAL) ? `, and brings your ${LOCAL} back beside the skill.` : '.')
        + told,
    };
  }
}

/**
 * remove: deletes the files install wrote and nobody changed (recorded, or the hub's text exactly when srcDir is
 * given), the record, and the folder when nothing else is left in it. local.md, files the owner wrote or edited, and
 * .before-hub stay.
 * @param {string} configDir
 * @param {string} [srcDir] the repository's skill
 * @returns {SkillResult}
 */
export function removeSkill(configDir, srcDir) {
  const { dir } = skillPlaces(configDir);
  try {
    const st = lstat(dir);
    if (!st || !st.isDirectory()) return { ok: true, words: `hub-report skill: not installed${st ? ` (${dir} is not a folder, so it was left alone)` : ''}.` };
    const rec = record(dir);
    const gone = SKILL_FILES.filter((name) => untouched(dir, name, rec) || asHub(dir, name, srcDir));
    const edited = ownFiles(dir, srcDir).filter((f) => f.edited).map((f) => f.name);
    if (!gone.length && !edited.length) return { ok: true, words: 'hub-report skill: not installed.' };
    for (const name of gone) fs.unlinkSync(path.join(dir, name));
    if (!edited.length && lstat(path.join(dir, MANIFEST))) fs.unlinkSync(path.join(dir, MANIFEST));
    const left = fs.readdirSync(dir);
    if (!left.length) { fs.rmdirSync(dir); return { ok: true, words: `hub-report skill: removed from ${dir}.` }; }
    const kept = left.filter((f) => f !== LOCAL && f !== MANIFEST && !edited.includes(f));
    return {
      ok: true,
      words: `hub-report skill: removed from ${dir}.`
        + (edited.length ? ` ${edited.join(', ')}, which you edited, ${edited.length > 1 ? 'stay' : 'stays'}.` : '')
        + (left.includes(LOCAL) ? ` Your ${LOCAL} stays.` : '')
        + (kept.length ? ' Files of your own there stay too.' : ''),
    };
  } catch (e) {
    return { ok: false, words: `The hub-report skill could not be removed from ${dir}: ${why(e)}.` };
  }
}
