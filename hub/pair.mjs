#!/usr/bin/env node
// @ts-check
// Pairs the owner's own Claude Code sessions with the hub. `install` adds two hooks and a status line to Claude
// Code's user settings and copies the hub-report skill into its skills folder (lib/skill-install.mjs), `remove`
// takes out exactly those, `status` says what is there. The entries run this same
// file: `hook session-start` pairs a session and briefs it from the plan, `hook prompt` attaches what the page
// armed to the next typed message, `statusline` says what is armed.
//
// usage:
//   node <clone>/hub/pair.mjs install | remove | status
//   node <clone>/hub/pair.mjs hook session-start | hook prompt | statusline   (Claude Code runs these)
//
// The hooks never get in Claude Code's way: outside a hub project, with the hub not running, on input they cannot
// read, or when the hub is slow, they print nothing and exit 0, giving up on the hub well inside their timeout.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findProject, readHubFile, callHub, toldNote } from './lib/client.mjs';
import { writeJsonAtomic } from './lib/state.mjs';
import { installSkill, removeSkill, skillState, skillPlaces, strayBackup } from './lib/skill-install.mjs';
/** @typedef {import('./types.js').HookGroup} HookGroup */
/** @typedef {import('./types.js').HookEntry} HookEntry */
/** @typedef {import('./types.js').ClaudeSettings} ClaudeSettings */
/** @typedef {import('./types.js').HookInput} HookInput */

const env = process.env;
const clone = (() => { const c = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); try { return fs.realpathSync(c); } catch { return c; } })();
const SCRIPT = `${clone}/hub/pair.mjs`;
const CMD = `node "${SCRIPT}"`;
const HUB_WAIT = 2000; // the hooks give up on the hub after this; their entries' timeout is 5 seconds
const LINE_WAIT = 1000;
const ENTRIES = /** @type {const} */ ([['SessionStart', 'hook session-start'], ['UserPromptSubmit', 'hook prompt']]);
const USAGE = `Usage:
  node ${SCRIPT} install    add the hub's hooks and status line to Claude Code's settings, and its hub-report skill
  node ${SCRIPT} remove     take them out again (your local.md beside the skill stays)
  node ${SCRIPT} status     say what is installed`;

// ---------- Claude Code's settings file ----------
/** @returns {string} */
const configDir = () => env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
/** @returns {string} */
const settingsFile = () => path.join(configDir(), 'settings.json');
const SKILL_SRC = path.join(clone, 'hub', 'skills', 'hub-report');

/**
 * The settings as they are: {} when there is no file yet; null (with the reason) when it cannot be read as an object.
 * @param {string} file
 * @returns {{ settings: ClaudeSettings | null, raw: string | null, problem?: string }}
 */
function readClaudeSettings(file) {
  /** @type {string} */
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT') return { settings: {}, raw: null };
    return { settings: null, raw: null, problem: `${file} cannot be read.` };
  }
  /** @type {unknown} */
  let v;
  try { v = raw.trim() ? JSON.parse(raw) : {}; } catch { return { settings: null, raw, problem: `${file} is not valid JSON. Nothing was changed: fix it and run this again.` }; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { settings: null, raw, problem: `${file} does not hold a settings object. Nothing was changed.` };
  if ('hooks' in v && !hooksReadable(v.hooks)) return { settings: null, raw, problem: `The "hooks" entry in ${file} is not in the shape Claude Code reads (events, each a list of groups, each with a list of hooks). Nothing was changed: fix it and run this again.` };
  return { settings: /** @type {ClaudeSettings} */ (v), raw };
}

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isPlain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/**
 * Whether a settings file's hooks are the shape this file reads and writes: an object of events, each a list of
 * groups, each group an object whose hooks (if any) are a list of objects.
 * @param {unknown} hooks
 */
const hooksReadable = (hooks) => isPlain(hooks) && Object.values(hooks).every((groups) => Array.isArray(groups)
  && groups.every((g) => isPlain(g) && (g.hooks === undefined || (Array.isArray(g.hooks) && g.hooks.every(isPlain)))));

/** @param {unknown} cmd */
const ours = (cmd) => typeof cmd === 'string' && cmd.includes(`"${SCRIPT}"`);
const LINE = `${CMD} statusline`;
/**
 * A status line of the owner's that carries the planner's command. It may run it, or only quote it: nothing here can
 * tell, so it stays his and every word about it is hedged. Only install's own line (exactly LINE) reads as installed.
 * @param {unknown} cmd
 */
const carriesLine = (cmd) => typeof cmd === 'string' && cmd !== LINE && cmd.includes(LINE);
/**
 * A group as install writes it: no matcher key, so on SessionStart it runs for every source (startup, resume, /clear,
 * compaction). A group with any matcher, even an empty one, is the owner's, even when it runs the planner's command.
 * @param {HookGroup} g
 */
const plainGroup = (g) => g.matcher === undefined;
/**
 * @param {ClaudeSettings} s
 * @param {string} event
 * @param {string} words
 */
const hasHook = (s, event, words) => (s.hooks?.[event] || []).some((g) => plainGroup(g) && (g.hooks || []).some((h) => h.command === `${CMD} ${words}`));

/**
 * The line to show when a Floorplan plugin is switched on: the hub's sessions follow this clone's skill.
 * @param {ClaudeSettings} s
 * @returns {string | null}
 */
function pluginWarning(s) {
  const on = Object.entries(s.enabledPlugins || {}).filter(([k, v]) => /^floorplan@/.test(k) && v === true).map(([k]) => k);
  return on.length ? `A Floorplan plugin is switched on in Claude Code. If it is upstream Floorplan, which draws maps in its old folder, uninstall it (claude plugin uninstall ${on[0]}), or it may draw maps where the hub does not look; this fork's own plugin, installed from your clone, can stay.` : null;
}

/**
 * @param {string} words
 * @returns {never}
 */
function fail(words) { console.error(words); process.exit(1); }

function install() {
  const file = settingsFile();
  const { settings, raw, problem } = readClaudeSettings(file);
  if (!settings) return fail(problem || `${file} cannot be read.`);
  const s = settings;
  const copy = file + '.before-hub';
  /** @type {fs.Stats | null} */
  let copyStat = null;
  try { copyStat = fs.lstatSync(copy); } catch { copyStat = null; }
  if (copyStat && !copyStat.isFile() && !copyStat.isSymbolicLink()) return fail(`${copy} is there and is not a file. Nothing was changed: move it away and run this again.`);
  // a repair (the hub's entries are partly there) keeps the copy from before the hub; a first install, or one
  // after remove, makes a fresh copy of the file as it is now
  // (a status line the owner composed around the planner's line is his, not one of the hub's entries)
  const repair = ENTRIES.some(([event, words]) => hasHook(s, event, words)) || (!!s.statusLine && s.statusLine.command === LINE);
  const said = [];
  let changed = false;
  for (const [event, words] of ENTRIES) {
    if (hasHook(s, event, words)) { said.push(`${event} hook: already installed.`); continue; }
    s.hooks = s.hooks || {};
    // a group of its own, after the owner's: never merged into or put before another group
    (s.hooks[event] = s.hooks[event] || []).push({ hooks: [{ type: 'command', command: `${CMD} ${words}`, timeout: 5 }] });
    said.push(`${event} hook: installed.`);
    changed = true;
  }
  if (!s.statusLine) {
    s.statusLine = { type: 'command', command: LINE, refreshInterval: 5 };
    said.push('Status line: installed.');
    changed = true;
  } else if (s.statusLine.command === LINE) said.push('Status line: already installed.');
  else if (carriesLine(s.statusLine.command)) said.push(`Status line: you have your own, and it seems to run the planner's line already, so it was left alone. If it does not, have it run ${LINE} with the same input and print what that prints.`);
  else said.push(`Status line: you have your own, so it was left alone. To show the planner's line in it too, have it run ${LINE} with the same input and print what that prints.`);
  if (changed) {
    const keep = repair && !!copyStat && copyStat.isFile();
    if (raw !== null && !keep) {
      if (copyStat && copyStat.isSymbolicLink()) fs.unlinkSync(copy); // never written through a link
      fs.writeFileSync(copy, raw, { mode: 0o600 });
    }
    writeJsonAtomic(file, s);
    said.push(`Written to ${file}${keep ? ` (the file as it was before the hub is still in ${copy})` : raw !== null ? ` (the file as it was is in ${copy})` : ''}.`);
  }
  const skill = installSkill(configDir(), SKILL_SRC);
  if (!skill.ok) { console.log(said.join('\n')); return fail(skill.words); }
  said.push(skill.words);
  const warn = pluginWarning(s);
  if (warn) said.push(warn);
  said.push('Start Claude Code in a project\'s folder and it pairs with the hub\'s page for that project.');
  console.log(said.join('\n'));
}

function remove() {
  const file = settingsFile();
  const { settings, raw, problem } = readClaudeSettings(file);
  if (!settings) {
    const skill = removeSkill(configDir(), SKILL_SRC);
    (skill.ok ? console.log : console.error)(skill.words);
    return fail(problem || `${file} cannot be read.`);
  }
  if (raw === null) {
    const skill = removeSkill(configDir(), SKILL_SRC);
    if (!skill.ok) { console.log('Nothing to remove: there is no settings file.'); return fail(skill.words); }
    console.log(`Nothing to remove: there is no settings file.\n${skill.words}`);
    return;
  }
  const s = settings;
  let changed = false;
  /** @type {Set<string>} */
  const ownHooks = new Set();
  for (const event of Object.keys(s.hooks || {})) {
    const hooks = /** @type {Record<string, HookGroup[]>} */ (s.hooks);
    const groups = hooks[event];
    if (!Array.isArray(groups)) continue;
    /** @type {HookGroup[]} */
    const kept = [];
    // only the exact entry install writes for this event; a hook of the owner's that names or wraps the script is his
    const entry = ENTRIES.find(([e]) => e === event);
    /** @param {unknown} cmd */
    const installed = (cmd) => !!entry && cmd === `${CMD} ${entry[1]}`;
    for (const g of groups) {
      const list = Array.isArray(g.hooks) ? g.hooks : null;
      const plain = plainGroup(g);
      if (list) for (const h of list) if (ours(h.command) && !(plain && installed(h.command))) ownHooks.add(event);
      if (!plain || !list || !list.some((h) => installed(h.command))) { kept.push(g); continue; }
      changed = true;
      const left = list.filter((h) => !installed(h.command));
      if (left.length) kept.push({ ...g, hooks: left });
    }
    if (kept.length) hooks[event] = kept; else delete hooks[event];
  }
  if (s.hooks && !Object.keys(s.hooks).length) delete s.hooks;
  // only the status line install set; one the owner composed around the planner's line is his to change
  const composed = !!s.statusLine && carriesLine(s.statusLine.command);
  const note = (composed ? `\nYour own status line seems to run ${LINE} too; it was left as it is. If it does, take that part out of it yourself.` : '')
    + (ownHooks.size ? `\nA hook of your own on ${[...ownHooks].join(' and ')} names this clone's pair.mjs (one install did not write, or one with a matcher); it was left as it is. Edit it yourself if it runs the planner.` : '');
  if (s.statusLine && s.statusLine.command === LINE) { delete s.statusLine; changed = true; }
  const skill = removeSkill(configDir(), SKILL_SRC);
  if (changed) writeJsonAtomic(file, s);
  const said = changed ? `The hub's hooks and status line are out of ${file}.${note}` : 'Nothing to remove: the hub\'s hooks and status line are not in ' + file + '.' + note;
  // the settings are cleaned up either way; a skill that could not be removed makes the command fail
  if (!skill.ok) { console.log(said); return fail(skill.words); }
  console.log(`${said}\n${skill.words}`);
}

/**
 * The skill's state as status says it.
 * @param {import('./types.js').SkillState} state
 * @returns {string}
 */
function skillWords(state) {
  const { dir, before } = skillPlaces(configDir());
  return {
    missing: 'not installed (install puts it in ' + dir + ')',
    current: 'installed and current in ' + dir,
    outdated: 'out of date in ' + dir + ' (run install to update it)',
    edited: `you edited a file the hub installed, in ${dir} (remove leaves your edits; install moves the folder to ${before} once, keeping local.md in place)`,
    own: `your own folder is there, in ${dir} (install moves it to ${before} once, keeping local.md in place)`,
    link: `${dir} is a link, so install leaves it alone`,
    notdir: `${dir} is not a folder, so install leaves it alone`,
  }[state];
}

async function status() {
  const file = settingsFile();
  const { settings, problem } = readClaudeSettings(file);
  if (!settings) return fail(problem || `${file} cannot be read.`);
  const out = [`Settings: ${file}`];
  for (const [event, words] of ENTRIES) out.push(`${event} hook: ${hasHook(settings, event, words) ? 'installed' : 'not installed'}`);
  out.push(`Status line: ${settings.statusLine && settings.statusLine.command === LINE ? 'installed' : settings.statusLine && carriesLine(settings.statusLine.command) ? 'your own (it seems to run the planner\'s line)' : settings.statusLine ? 'your own (the planner\'s line is not in it unless you added it)' : 'not installed'}`);
  /** @type {string} */
  let skillLine;
  /** @type {import('./types.js').SkillState | null} the skill's state, or null when it cannot be read */
  let state = null;
  try { state = skillState(configDir(), SKILL_SRC); skillLine = skillWords(state); } catch (e) { skillLine = `cannot be read (${e instanceof Error ? e.message : String(e)})`; }
  out.push(`hub-report skill: ${skillLine}`);
  let stray = null;
  try { stray = strayBackup(configDir()); } catch { stray = null; }
  if (stray) {
    // the same checks install makes before it moves a stray: something at the backup's place (a link counts, followed
    // or not), or a skill folder install stops at (files of the owner's, a link, not a folder, or unreadable), and
    // install moves nothing
    const { before } = skillPlaces(configDir());
    let taken = true;
    try { fs.lstatSync(before); } catch (e) { taken = !(e && typeof e === 'object' && 'code' in e && e.code === 'ENOENT'); }
    const stops = state === null || ['own', 'edited', 'link', 'notdir'].includes(state);
    const reason = state === null ? 'the skill cannot be read' : state === 'own' || state === 'edited' ? "the skill's own folder holds files of yours" : 'install leaves the skill\'s folder alone';
    const second = `  ${stray} is inside the skills folder, so Claude Code loads it as a second skill`;
    out.push(taken
      ? `${second}, and ${before} is there too: keep what you need from it in ${before}, then move it out of the skills folder.`
      : stops
        ? `${second}, and ${reason}, so install will not move it: move it to ${before} yourself, then run install.`
        : `${second}: run install to move it to ${before}.`);
  }
  const hub = readHubFile(env);
  const answer = hub ? await callHub(hub, 'GET', '/hub/api/projects', undefined, { timeout: HUB_WAIT }) : null;
  out.push(`Hub: ${answer && answer.ok ? `running at ${hub && hub.url}` : 'not running'}`);
  const name = findProject(process.cwd(), env);
  out.push(`This folder: ${name ? `in the project "${name}"` : 'not in any hub project'}`);
  const warn = pluginWarning(settings);
  if (warn) out.push(warn);
  console.log(out.join('\n'));
}

// ---------- what Claude Code runs ----------
/**
 * Everything on stdin as JSON; null when it is not an object or does not come within a second.
 * @returns {Promise<HookInput | null>}
 */
function readInput() {
  return new Promise((resolve) => {
    /** @type {Buffer[]} */
    const chunks = [];
    let size = 0;
    const done = (/** @type {HookInput | null} */ v) => { clearTimeout(timer); resolve(v); };
    const timer = setTimeout(() => done(null), 1000);
    process.stdin.on('data', (c) => { size += c.length; if (size <= 1024 * 1024) chunks.push(c); });
    process.stdin.on('error', () => done(null));
    process.stdin.on('end', () => {
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        done(v && typeof v === 'object' && !Array.isArray(v) ? v : null);
      } catch { done(null); }
    });
  });
}

/**
 * The terminal's Claude Code process: on Linux, the first parent named claude, at most 10 steps up. A /clear or
 * a compaction from the same terminal keeps the pairing. Null elsewhere or when not found.
 * @returns {number | null}
 */
function terminalPid() {
  if (process.platform !== 'linux') return null;
  let pid = process.ppid;
  for (let i = 0; i < 10 && pid > 1; i++) {
    try {
      if (fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim() === 'claude') return pid;
      // the parent is the field after the command's closing bracket (a name may hold spaces and brackets)
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const parent = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
      if (!Number.isInteger(parent)) return null;
      pid = parent;
    } catch { return null; }
  }
  return null;
}

/**
 * The project and hub a hook talks to, from the folder Claude Code says it is in; null when either is missing.
 * @param {HookInput} input
 */
function where(input) {
  const dir = typeof input.workspace?.current_dir === 'string' ? input.workspace.current_dir : typeof input.cwd === 'string' ? input.cwd : null;
  if (!dir) return null;
  const name = findProject(dir, env);
  const hub = name ? readHubFile(env) : null;
  if (!name || !hub || typeof input.session_id !== 'string') return null;
  return { hub, base: `/hub/api/projects/${encodeURIComponent(name)}`, id: input.session_id };
}

/** The Remote Control id Claude Code gives its hooks and status line while Remote Control is on. */
const remoteId = () => env.CLAUDE_CODE_BRIDGE_SESSION_ID || undefined;

/**
 * Short names for the note in the terminal: step t21, PR owner/name#4, docs/hub.md.
 * @param {string} ref
 */
function shortName(ref) {
  const m = /^\[(\w+) (.*)\]$/.exec(ref);
  if (!m) return ref;
  const [, kind, rest] = m;
  const head = rest.replace(/ ".*$/, '');
  if (kind === 'pr') return `PR ${head}`;
  if (kind === 'file') return head;
  if (kind === 'passage') return head.startsWith('hub report ') ? head.split(' ')[2] || head : head;
  return `${kind} ${head}`;
}

/** @param {string} s @returns {Promise<void>} */
const print = (s) => new Promise((resolve) => { process.stdout.write(s + '\n', () => resolve()); });

/** @param {HookInput} input */
async function sessionStart(input) {
  const w = where(input);
  if (!w) return;
  const source = ['startup', 'resume', 'clear', 'compact'].includes(String(input.source)) ? input.source : 'startup';
  const r = await callHub(w.hub, 'POST', `${w.base}/pair/start`, { sessionId: w.id, source, pid: terminalPid(), remoteId: remoteId() }, { timeout: HUB_WAIT });
  const data = /** @type {{ briefing?: unknown, heardUpTo?: unknown } | null} */ (r && r.ok ? r.data : null);
  if (!data || typeof data.briefing !== 'string') return;
  await print(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: data.briefing } }));
  // printed first, and only then told to the hub: rulings in a briefing that never printed are told again
  if (typeof data.heardUpTo === 'string') await callHub(w.hub, 'POST', `${w.base}/pair/heard`, { sessionId: w.id, upTo: data.heardUpTo }, { timeout: HUB_WAIT });
}

/** @param {HookInput} input */
async function prompt(input) {
  const w = where(input);
  if (!w || typeof input.prompt !== 'string') return;
  const r = await callHub(w.hub, 'POST', `${w.base}/pair/collect`, { sessionId: w.id, pid: terminalPid(), prompt: input.prompt }, { timeout: HUB_WAIT });
  const data = /** @type {{ items?: unknown, ticket?: unknown, heard?: unknown, heardUpTo?: unknown, heardOrderAt?: unknown } | null} */ (r && r.ok ? r.data : null);
  if (!data) return;
  const items = Array.isArray(data.items) && typeof data.ticket === 'string' ? data.items.map(String) : [];
  const heard = Array.isArray(data.heard) ? data.heard.map(String) : [];
  if (!items.length && !heard.length) return;
  /** @type {string[]} */
  const context = [];
  /** @type {string[]} */
  const said = [];
  if (heard.length) {
    context.push('Since the planner last told you, the owner ruled:\n' + heard.join('\n\n'));
    const blocks = heard.filter((h) => !h.startsWith('('));
    if (blocks.length) said.push(toldNote(blocks));
  }
  if (items.length) {
    context.push('From the planner, the owner attached:\n' + items.join('\n'));
    said.push('Sent with this message from the planner: ' + items.map(shortName).join(', '));
  }
  // printed first, and only then told to the hub: if Claude Code cuts the hook off in between, they go again
  await print(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: context.join('\n\n') },
    systemMessage: said.join(' '),
  }));
  // both at once, so one slow answer does not cut the other off
  await Promise.all([
    items.length ? callHub(w.hub, 'POST', `${w.base}/pair/confirm`, { ticket: data.ticket, prompt: input.prompt }, { timeout: HUB_WAIT }) : null,
    heard.length && (typeof data.heardUpTo === 'string' || typeof data.heardOrderAt === 'string')
      ? callHub(w.hub, 'POST', `${w.base}/pair/heard`, { sessionId: w.id, upTo: typeof data.heardUpTo === 'string' ? data.heardUpTo : null, orderAt: typeof data.heardOrderAt === 'string' ? data.heardOrderAt : null }, { timeout: HUB_WAIT })
      : null,
  ]);
}

/** @param {HookInput} input */
async function statusline(input) {
  const w = where(input);
  if (!w) return;
  const r = await callHub(w.hub, 'POST', `${w.base}/pair/line`, { sessionId: w.id, pid: terminalPid(), remoteId: remoteId() }, { timeout: LINE_WAIT });
  const data = /** @type {{ line?: unknown } | null} */ (r && r.ok ? r.data : null);
  if (data && typeof data.line === 'string') await print(data.line);
}

// ---------- the words typed ----------
const [command, sub] = process.argv.slice(2);
if (command === 'install') install();
else if (command === 'remove') remove();
else if (command === 'status') await status();
else if (command === 'hook' || command === 'statusline') {
  // whatever happens, Claude Code gets an answer in time and never an error
  setTimeout(() => process.exit(0), HUB_WAIT * 2).unref();
  try {
    const input = await readInput();
    if (input) {
      if (command === 'statusline') await statusline(input);
      else if (sub === 'session-start') await sessionStart(input);
      else if (sub === 'prompt') await prompt(input);
    }
  } catch { /* silent: a hook never breaks Claude Code */ }
  process.exitCode = 0;
} else fail(USAGE);
