#!/usr/bin/env node
// @ts-check
// The hub: one server on this machine for every project. It serves the list of projects, each project's map
// under /p/<project>/ (the map's own server, started as a child and reached only through here), and each
// project's plan as live events. Run it from this clone.
//
// usage: node hub/server.mjs [--port 4370] [--no-open]
//
// One hub runs per state folder (hub.lock); a second one says where the first is and stops.
// It listens on 127.0.0.1 only and answers only requests addressed to its own name. The API wants the token
// written to <state folder>/server.json; the page key is made fresh at each start, kept in memory and in the
// pages it serves, and never written to disk.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scriptJson, withPolicy, policyFor } from '../skills/floorplan/assets/page-safety.mjs';
import { MAP_DIR, oldMapState } from '../skills/floorplan/scripts/lib/common.mjs';
import { stateDir, projectDir, listProjects, readJson, readSettings, writeJsonAtomic, messageOf } from './lib/state.mjs';
import { readRecord, askQuestion, approve, decline, undoLast, setStatus, setAssistant } from './lib/record.mjs';
import { statusOf, STATUS_WORDS, today as dateIn } from './lib/plan.mjs';
import { loadMap } from './lib/maplookup.mjs';
import { computeProject, pullRequests, prsByStep, stripRange, rangeProblem, addDays, STRIP_MAX_DAYS } from './lib/computed.mjs';
import { fetchPrs, repoNames, stopGh, DEFAULT_LIMIT, MAX_LIMIT } from './lib/github.mjs';
import { configureMaps, forward, hasMap, graphFile, stopAll, stopAllNow, FRAME_POLICY } from './lib/maps.mjs';
import { newProject, listFolders } from './lib/projects.mjs';
import { openChat, chatFor, stopAllChats, stopAllChatsNow } from './lib/chat.mjs';
import { findTranscript, follow, before } from './lib/transcript.mjs';
import { indexDocuments, resolveDocument, openMarkdown, readDocument, metaOf } from './lib/documents.mjs';
/** @typedef {import('node:http').IncomingMessage} IncomingMessage */
/** @typedef {import('node:http').ServerResponse} ServerResponse */
/** A page's event stream: chatReady once it has had the chat as it is. @typedef {ServerResponse & { chatReady?: boolean }} SseResponse */
/** @typedef {import('./types.js').Settings} Settings */
/** @typedef {import('./types.js').Payload} Payload */
/** @typedef {import('./types.js').PrsHeld} PrsHeld */
/** @typedef {import('./types.js').PrFetch} PrFetch */
/** @typedef {import('./types.js').Entry} Entry */
/** @typedef {import('./types.js').ChatEvent} ChatEvent */
/** @typedef {import('./types.js').StreamEvents} StreamEvents */
/** @typedef {import('./types.js').WriteResult} WriteResult */
/** @typedef {import('./types.js').MapLookup} MapLookup */
/** @typedef {import('./types.js').StatusBody} StatusBody */
/** @typedef {import('./types.js').ApproveBody} ApproveBody */
/** @typedef {import('./types.js').DeclineBody} DeclineBody */
/** @typedef {import('./types.js').AssistantBody} AssistantBody */
/** @typedef {import('./types.js').ServerFile} ServerFile */
/** @typedef {import('./types.js').HubLock} HubLock */
/** @typedef {import('./types.js').DocumentsAnswer} DocumentsAnswer */
/** @typedef {import('./types.js').MarkdownDocAnswer} MarkdownDocAnswer */
/** @typedef {import('./types.js').DocListed} DocListed */
/**
 * A project's pull requests as last read, and the read under way.
 * @typedef {{ repos: PrsHeld, running: Promise<WriteResult> | null, at: number, since: string | null, runningSince: string | null,
 *   again: boolean, wishes: Array<{ from: string, at: number }> }} PrEntry
 */
/**
 * The watches and history of a project with a page open.
 * @typedef {{ clients: Set<SseResponse>, dir: fs.FSWatcher | null, reports: fs.FSWatcher | null, graph: fs.FSWatcher | null, timer: ReturnType<typeof setTimeout> | null,
 *   stopFollow: (() => void) | null, finder: ReturnType<typeof setTimeout> | null, entries: Entry[] | null, more: boolean }} Stream
 */
/**
 * A request body as sent: unchecked JSON, like a serde parse; each record function checks every field it reads.
 * @typedef {Record<string, unknown>} Body
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
/**
 * @param {string} name
 * @param {string | number} dflt
 */
const opt = (name, dflt) => { const i = argv.indexOf('--' + name); return i < 0 ? dflt : argv[i + 1]; };
/** @param {string} name */
const has = (name) => argv.includes('--' + name);

const env = process.env;
const STATE = stateDir(env);
const SERVER_FILE = path.join(STATE, 'server.json');
const wantPort = Number(opt('port', 4370));
if (!Number.isInteger(wantPort) || wantPort < 1 || wantPort > 65535) { console.error('The port must be a whole number from 1 to 65535.'); process.exit(1); }
const DEBOUNCE = 300;
const PR_EVERY = 15 * 60 * 1000; // GitHub is read for every project this often, and when the page asks
const PR_DAYS = 14; // the strip's two weeks
const PR_FRESH = 60 * 1000; // a page that connects within this long of the last read does not read again
const PR_WISH = 60 * 60 * 1000; // pull requests are read back to the earliest day a page's strip asked for in this long

const token = crypto.randomBytes(16).toString('hex');
const pageKey = crypto.randomBytes(16).toString('hex');
// opens one HTML report in the page's frame, and nothing else: each listed document's key is made from it
// (docKeyOf), so a report that sends its own address somewhere gives away only the way back to itself
const docKey = crypto.randomBytes(32);
configureMaps({ token, pageKey });

// ---------- pages ----------
/**
 * @param {string} html
 * @param {import('./types.js').FrontPageConfig} value
 */
const inject = (html, value) => html.replace('</head>', `<script>window.FLOORPLAN_HUB=${scriptJson(value)};</script></head>`);
const frontPage = withPolicy(inject(fs.readFileSync(path.join(here, 'front.html'), 'utf8'), { base: '/hub/', token, pageKey }), 'local');

/** @type {Record<string, string>} */
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** @param {unknown} s */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);
const PAGE_STYLE = `body{margin:0;background:#0f0f0f;color:#ececec;font-family:"Atkinson Hyperlegible Next",system-ui,-apple-system,"Segoe UI",sans-serif;font-size:17px;line-height:1.5}
main{padding:24px;max-width:760px}h1{font-size:24px;margin:0 0 4px}h2{font-size:19px;margin:24px 0 8px}a{color:#8ab4ff}
.dim{color:#a8a8a8}.goal{background:#191919;border:1px solid #2a2a2a;border-radius:8px;padding:12px 16px;margin:8px 0}ul{margin:4px 0 0;padding-left:20px}`;

/**
 * What the page without a map says about an older map (floorplan/ or show-code/), under the same conditions as
 * the build's OLD MAP line: copied on the first scan, build or refresh that finds no map in MAP_DIR (a .cache/
 * counts), never from a linked old folder.
 * @param {{ name: string, isLink: boolean, copied: boolean, copyBlocked: boolean, notCopied: Array<{ path: string, why: string }> }} old
 * @returns {string}
 */
function oldMapWords(old) {
  const n = `${old.name}/`;
  const build = 'open a terminal in the project\'s folder and ask an agent session there, such as Claude Code, for a Floorplan map, built with the scripts in the hub\'s own clone.';
  const byHand = `To keep its descriptions, copy its architecture.json, descriptions/ and other files into ${MAP_DIR}/ by hand first.`;
  const start = `This project has no map yet in ${MAP_DIR}/. It has an older map in its ${n} folder, which the hub does not show.`;
  const end = 'The old folder is left as it is. This page shows the map once it is written.';
  if (old.isLink) return `${start} That folder is a link, so its files are not copied into ${MAP_DIR}/: the copy never follows a link. ${byHand} Then build the map again: ${build} ${end}`;
  if (old.copyBlocked) return `${start} ${MAP_DIR}/ already holds a .cache/ or other map files, so the old folder's files are not copied. ${byHand} Then build the map again: ${build} ${end}`;
  if (old.copied) {
    const missing = old.notCopied.length ? ` Some could not be copied (${old.notCopied.slice(0, 5).map((x) => x.path).join(', ')}): copy those by hand to keep them.` : '';
    return `${start} Its own files, its descriptions among them, were already copied into ${MAP_DIR}/.${missing} Build the map again: ${build} ${end}`;
  }
  return `${start} Build the map again: ${build} The first scan, build or refresh copies the old folder's own files, its descriptions among them, into ${MAP_DIR}/, keeping any file already there. ${end}`;
}

// A project without a map yet: its plan as plain text, and no script at all.
/**
 * @param {string} name
 * @returns {Promise<string>}
 */
async function noMapPage(name) {
  /** @type {Record<string, string>} */
  const words = STATUS_WORDS;
  let body;
  try {
    const { settings, plan, problems } = await readRecord(name, env);
    const goals = plan.goals.map((g) => {
      const steps = plan.steps.filter((s) => s.goal === g.id)
        .map((s) => `<li>${esc(s.title || s.id)}: ${esc(words[statusOf(s).status] || statusOf(s).status)}</li>`).join('');
      return `<div class="goal"><strong>${esc(g.title || g.id)}</strong>${steps ? `<ul>${steps}</ul>` : '<p class="dim">No steps yet.</p>'}</div>`;
    }).join('');
    // a map an older Floorplan wrote (floorplan/ or show-code/) is not shown: the hub reads only MAP_DIR
    const old = typeof settings.root === 'string' ? oldMapState(settings.root) : null;
    const how = old
      ? oldMapWords(old)
      : 'This project has no map yet. To make one, open a terminal in the project\'s folder and ask an agent session there, such as Claude Code, for a Floorplan map, or for a blueprint if the folder is still empty. Build it with the scripts in the hub\'s own clone, so the map carries the hub\'s columns. This page shows the map once it is written.';
    body = `<p class="dim">${esc(settings.root)}</p>
<p>${esc(how)}</p>
${problems.length ? `<p>${problems.map(esc).join('<br>')}</p>` : ''}
<h2>The plan</h2>${goals || '<p class="dim">No goals yet.</p>'}`;
  } catch (e) {
    body = `<p>This project has no map yet, and its record could not be read: ${esc(messageOf(e))}</p>`;
  }
  const html = `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(name)}: no map yet</title>\n<style>${PAGE_STYLE}</style>\n</head>\n<body><main><p><a href="/">All projects</a></p><h1>${esc(name)}</h1>${body}</main></body>\n</html>\n`;
  return withPolicy(html, 'local');
}

// ---------- projects ----------
/** @param {string} name */
const projectExists = (name) => {
  try { return fs.existsSync(path.join(projectDir(name, env), 'hub.json')); } catch { return false; }
};
/**
 * The project's hub.json as written (unchecked, as a serde parse would take it). Throws for a file of another
 * schemaVersion, as for one that cannot be read.
 * @param {string} name
 * @returns {Settings}
 */
const settingsOf = (name) => readSettings(path.join(projectDir(name, env), 'hub.json'));

/**
 * @param {string} name
 * @returns {import('./types.js').ProjectSummary}
 */
function summary(name) {
  try {
    const settings = settingsOf(name);
    const qFile = path.join(projectDir(name, env), 'questions.json');
    let waiting = 0;
    try { const q = fs.existsSync(qFile) ? readJson(qFile) : []; waiting = Array.isArray(q) ? q.length : 0; } catch { /* counted as none */ }
    const chat = chatFor(name);
    const session = settings.assistant && settings.assistant.enabled === true
      ? (chat && chat.state === 'terminal' ? 'terminal' : chat && chat.running ? 'running' : 'stopped') : 'off';
    return { name, root: settings.root, waiting, session, map: hasMap(settings.root) };
  } catch (e) {
    return { name, root: null, waiting: 0, session: 'off', map: false, problem: messageOf(e) };
  }
}

// The map lookup for a root, read again only when graph.json changes.
/** @type {Map<string, { key: string, map: MapLookup | null }>} */
const mapCache = new Map();
/**
 * @param {string} root
 * @returns {MapLookup | null}
 */
function mapFor(root) {
  let st;
  try { st = fs.statSync(graphFile(root)); } catch { mapCache.delete(root); return null; }
  const key = `${st.mtimeMs}:${st.size}`;
  const have = mapCache.get(root);
  if (have && have.key === key) return have.map;
  const map = loadMap(root);
  mapCache.set(root, { key, map });
  return map;
}

// ---------- pull requests: read from GitHub with gh, kept in memory, one read at a time per project ----------
// name -> { repos: { [repo]: { status, message?, items, limit?, limited? } }, running: Promise|null, at: ms,
//           since: the first day the last read went back to, runningSince: the same for the read under way,
//           again: read once more when the one under way ends (a page asked for further back meanwhile),
//           wishes: [{ from, at: ms }], the first days pages' strips asked for }
/** @type {Map<string, PrEntry>} */
const pulls = new Map();
/**
 * @param {string} name
 * @returns {PrsHeld}
 */
const prsOf = (name) => { const e = pulls.get(name); return (e && e.repos) || {}; };
/**
 * @param {string} name
 * @returns {PrEntry}
 */
const entryOf = (name) => {
  let entry = pulls.get(name);
  if (!entry) { entry = { repos: Object.create(null), running: null, at: 0, since: null, runningSince: null, again: false, wishes: [] }; pulls.set(name, entry); }
  return entry;
};
/** @param {Settings} settings */
const todayOf = (settings) => dateIn(settings.timeZone || 'America/Chicago');
// GitHub's updated:>= is read from the day before a range's first day, as the default two weeks always were
// (14 days before today for the 14 days ending today), and never further back than 182 days before today
/**
 * @param {string} from
 * @param {string} today
 */
const sinceForFrom = (from, today) => { const s = addDays(from, -1), floor = addDays(today, -STRIP_MAX_DAYS); return s < floor ? floor : s; };

/**
 * The first day to read from: the day before the strip's two weeks, or before the earliest first day a page asked for in the last hour.
 * @param {Settings} settings
 * @param {PrEntry} entry
 * @returns {string}
 */
function sinceFor(settings, entry) {
  const today = todayOf(settings);
  let since = addDays(today, -PR_DAYS);
  const now = Date.now();
  for (const w of (entry && entry.wishes) || []) {
    if (now - w.at >= PR_WISH) continue;
    const s = sinceForFrom(w.from, today);
    if (s < since) since = s;
  }
  return since;
}
/**
 * How many pull requests to ask for: 200 for every 30 days read, at most 1000.
 * @param {string} since
 * @param {string} today
 */
const limitFor = (since, today) => Math.min(MAX_LIMIT, DEFAULT_LIMIT * Math.max(1, Math.ceil((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${since}T00:00:00Z`)) / (30 * 86400000))));

/**
 * refreshPrs(name) -> Promise<{ ok, error? }>: reads each of the project's repositories again. A read that fails
 * keeps the last good list with the new status. Open pages get a fresh payload afterwards.
 * @param {string} name
 * @returns {Promise<WriteResult>}
 */
function refreshPrs(name) {
  const entry = entryOf(name);
  if (entry.running) return entry.running;
  entry.again = false;
  const running = (/** @returns {Promise<WriteResult>} */ async () => {
    /** @type {Settings} */
    let settings;
    try { settings = settingsOf(name); } catch (e) {
      if (!projectExists(name)) pulls.delete(name);
      return { ok: false, error: messageOf(e) };
    }
    const now = Date.now();
    entry.wishes = entry.wishes.filter((w) => now - w.at < PR_WISH);
    const since = sinceFor(settings, entry);
    const limit = limitFor(since, todayOf(settings));
    entry.runningSince = since;
    const names = repoNames(settings);
    const read = await Promise.all(names.map((repo) => fetchPrs(repo, { since, limit }).catch(/** @returns {PrFetch} */ (e) => ({ status: 'error', message: messageOf(e), items: [] }))));
    /** @type {PrsHeld} */
    const next = Object.create(null); // a repository named "__proto__" is a key like any other
    names.forEach((repo, i) => {
      const got = read[i];
      const last = entry.repos[repo];
      next[repo] = got.status === 'ok' ? got : { ...got, items: last ? last.items : [] };
    });
    entry.repos = next;
    entry.at = Date.now();
    // a read that failed counts too, so a page asking again does not start read after read; its status says why
    entry.since = since;
    return { ok: true };
  })().finally(() => {
    entry.running = null;
    entry.runningSince = null;
    if (entry.again && pulls.get(name) === entry) refreshPrs(name).catch(() => {});
    const s = streams.get(name);
    if (s) changed(s, name);
  });
  entry.running = running;
  return running;
}

/**
 * wantStrip(name, from, settings) -> whether pull requests are still being read back to from: notes that a page's
 * strip asked for it, and starts one read when what was read does not go back that far (or, when a read is
 * under way that does not either, one more read after it).
 * @param {string} name
 * @param {string} from
 * @param {Settings} settings
 * @returns {boolean}
 */
function wantStrip(name, from, settings) {
  const entry = entryOf(name);
  const now = Date.now();
  entry.wishes = entry.wishes.filter((w) => now - w.at < PR_WISH && w.from !== from);
  entry.wishes.push({ from, at: now });
  if (entry.wishes.length > 50) entry.wishes.splice(0, entry.wishes.length - 50); // the newest 50 are plenty
  const need = sinceForFrom(from, todayOf(settings));
  const covered = !!entry.since && entry.since <= need;
  if (entry.running) {
    // the read under way would replace what was read with less: read again after it
    if (!(entry.runningSince && entry.runningSince <= need)) entry.again = true;
  } else if (!covered) refreshPrs(name).catch(() => {});
  return !covered;
}

// The strip for a range of days: { from, to, today, days, bars, rulings, reading, partial }. reading: pull requests
// are still being read back to from; partial: from is further back than the hub reads (182 days).
/**
 * @param {ServerResponse} res
 * @param {string} name
 * @param {URL} url
 * @returns {Promise<void>}
 */
async function stripRoute(res, name, url) {
  const from = url.searchParams.get('from'), to = url.searchParams.get('to');
  /** @type {Settings} */
  let settings;
  /** @type {Payload} */
  let payload;
  try { settings = settingsOf(name); payload = await payloadFor(name); } catch (e) { return json(res, 500, { error: messageOf(e) }); }
  const problem = rangeProblem(from, to, payload.today);
  // a missing day is a problem rangeProblem names; said again here for the type check
  if (problem || from === null || to === null) return json(res, 400, { error: problem || 'Say the first and the last day.' });
  const reading = wantStrip(name, from, settings);
  const partial = addDays(from, -1) < addDays(payload.today, -STRIP_MAX_DAYS);
  /** @type {import('./types.js').StripAnswer} */
  const answer = { ...stripRange(payload, from, to), today: payload.today, reading, partial };
  return json(res, 200, answer);
}

/** @returns {void} */
function refreshAll() {
  // a project removed since the last read is forgotten
  for (const name of [...pulls.keys()]) if (!projectExists(name)) pulls.delete(name);
  for (const name of listProjects(env)) {
    if (projectExists(name)) refreshPrs(name).catch((e) => console.error(`Pull requests for ${name} could not be read: ${messageOf(e)}`));
  }
}

/**
 * @param {string} name
 * @returns {Promise<Payload>}
 */
const payloadFor = (name) => {
  const settings = settingsOf(name);
  return computeProject(name, { map: mapFor(settings.root), prs: prsOf(name), documents: listDocuments(name, settings) }, env);
};

// ---------- documents: the project's reports (in its state folder) and its own docs (<root>/docs/**/*.md) ----------
/**
 * Where a project's documents are: its reports folder, <project state>/reports/ (hub.json names no other), and its root.
 * @param {string} name
 * @param {Settings} settings
 * @returns {{ reportsDir: string, root: string | null }}
 */
const docPlaces = (name, settings) => ({ reportsDir: path.join(projectDir(name, env), 'reports'), root: typeof settings.root === 'string' ? settings.root : null });

/**
 * A document's key: HMAC-SHA256 of the project and the id under docKey, as hex.
 * @param {string} name
 * @param {string} id
 * @returns {string}
 */
const docKeyOf = (name, id) => crypto.createHmac('sha256', docKey).update(name + '\n' + id).digest('hex');
/**
 * Whether a key given in an address is the document's own, compared in constant time.
 * @param {string} name
 * @param {string} id
 * @param {string} given
 * @returns {boolean}
 */
const keyFits = (name, id, given) => {
  const want = Buffer.from(docKeyOf(name, id)), got = Buffer.from(given);
  return got.length === want.length && crypto.timingSafeEqual(got, want);
};
/**
 * The project's documents as the payload lists them: no text, and each with its key and the path the session
 * opens (docs/<path> in the project, or a report's full path).
 * @param {string} name
 * @param {Settings} settings
 * @returns {DocListed[]}
 */
function listDocuments(name, settings) {
  const where = docPlaces(name, settings);
  return indexDocuments(where).map((d) => ({ ...metaOf(d), key: docKeyOf(name, d.id), path: d.source === 'report' ? path.join(where.reportsDir, d.file) : d.file }));
}

/**
 * An HTML report as its own page, under the policy of an exported map: its own inline scripts run, it talks to
 * nothing. A page with no <head> to put the policy in is put inside one.
 * @param {string} html
 * @returns {string}
 */
function reportPage(html) {
  try { return withPolicy(html, 'export'); } catch {
    return withPolicy(`<!doctype html>\n<html><head><meta charset="utf-8"></head><body>\n${html}\n</body></html>\n`, 'export');
  }
}

// GET .../documents: every document with its text, for the page's search. GET .../documents/<id>: one document,
// Markdown as { title, markdown } (its header left out), an HTML report as its own page. An id that names nothing
// inside the reports folder or <root>/docs/ is a 404.
/**
 * @param {ServerResponse} res
 * @param {string} name
 * @param {string | undefined} rawId
 * @param {string | null} key the document's key from the address, when the request had no token in its header
 * @returns {void}
 */
function documentsRoute(res, name, rawId, key) {
  /** @type {Settings} */
  let settings;
  try { settings = settingsOf(name); } catch (e) { return json(res, 500, { error: messageOf(e) }); }
  const where = docPlaces(name, settings);
  if (rawId === undefined) {
    /** @type {DocumentsAnswer} */
    const answer = { documents: indexDocuments(where) };
    return json(res, 200, answer);
  }
  let id = null;
  try { id = decodeURIComponent(rawId); } catch { id = null; }
  if (key !== null && (id === null || !keyFits(name, id, key))) return json(res, 403, { error: 'That key does not open this document.' });
  const found = id === null ? null : resolveDocument(where, id);
  const missing = 'There is no document by that name here, or it is too large to show.';
  if (!found) return json(res, 404, { error: missing });
  if (found.kind === 'md') {
    // the title and the header's end as the index found them (cached), not parsed again here
    /** @type {MarkdownDocAnswer | null} */
    const answer = openMarkdown(where, id);
    return answer ? json(res, 200, answer) : json(res, 404, { error: missing });
  }
  const content = readDocument(found.file);
  if (content === null) return json(res, 404, { error: missing });
  const html = reportPage(content);
  // the policy as a header too, so it covers anything the report put before the place the page's own policy goes,
  // and seals the page (scripts, but no same-origin) even when it is opened outside the frame
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': `${policyFor(html, 'export')}; frame-ancestors 'self'; sandbox allow-scripts`,
    'Referrer-Policy': 'no-referrer',
  });
  res.end(html);
}

// ---------- live events: one set of watches per project with an open stream ----------
// The same stream carries the plan, the session's chat (chat.mjs) and the conversation's history (read from
// Claude Code's own conversation file, only while Claude Code is on for the project).
/** @type {Map<string, Stream>} */
const streams = new Map(); // name -> { clients: Set<res>, dir, graph, timer, stopFollow, finder, entries, more }

/** @param {fs.FSWatcher | null} w */
const closeQuiet = (w) => { try { if (w) w.close(); } catch { /* already closed */ } };
/**
 * One event on a page's stream: its name says the shape of its data (StreamEvents).
 * @template {keyof StreamEvents} K
 * @param {ServerResponse} res
 * @param {K} event
 * @param {StreamEvents[K]} data
 */
const send = (res, event, data) => { try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch { /* gone */ } };

/**
 * @param {Stream} s
 * @param {string} name
 */
function changed(s, name) {
  clearTimeout(s.timer ?? undefined);
  s.timer = setTimeout(() => flush(s, name), DEBOUNCE);
}

// A watch that fails or ends is put back on the next change; a watch error never stops the server.
/**
 * @param {string} target
 * @param {fs.WatchListener<string>} onEvent
 * @returns {fs.FSWatcher | null}
 */
function watch(target, onEvent) {
  try {
    const w = fs.watch(target, onEvent);
    w.on('error', () => closeQuiet(w));
    return w;
  } catch { return null; }
}

/**
 * @param {Stream} s
 * @param {string} name
 */
function armDir(s, name) {
  closeQuiet(s.dir);
  closeQuiet(s.reports);
  s.dir = watch(projectDir(name, env), () => changed(s, name));
  // the reports folder too, once it is there (its making is a change in the project's folder)
  const reports = path.join(projectDir(name, env), 'reports');
  s.reports = fs.existsSync(reports) ? watch(reports, () => changed(s, name)) : null;
}

// graph.json itself, or (while it does not exist) the nearest folder it will appear in. The build may replace
// the file, which ends a watch on it, so the watch is set again after every change.
/**
 * @param {Stream} s
 * @param {string} name
 */
function armGraph(s, name) {
  closeQuiet(s.graph);
  s.graph = null;
  /** @type {unknown} */
  let root;
  try { root = settingsOf(name).root; } catch { return; }
  if (typeof root !== 'string') return;
  const file = graphFile(root);
  /** @type {Array<[string, string | null]>} */
  const chain = [[file, null], [path.dirname(file), 'graph.json'], [root, MAP_DIR]];
  for (const [target, child] of chain) {
    if (!fs.existsSync(target)) continue;
    s.graph = watch(target, (_ev, f) => { if (!child || !f || String(f) === child) changed(s, name); });
    if (s.graph) return;
  }
}

/**
 * @param {Stream} s
 * @param {string} name
 */
async function flush(s, name) {
  if (!s.clients.size) return;
  armDir(s, name);
  armGraph(s, name);
  historyFor(s, name);
  // Claude Code turned off by hand in hub.json: its chat stops as it does when turned off from the page
  const chat = chatFor(name);
  if (chat && chat.running) { let on = true; try { on = settingsOf(name).assistant?.enabled === true; } catch { /* unreadable for now: left as it is */ } if (!on) chat.stop(); }
  let payload;
  try { payload = await payloadFor(name); } catch (e) {
    for (const res of s.clients) send(res, 'problem', { error: messageOf(e) });
    return;
  }
  for (const res of s.clients) send(res, 'plan', payload);
}

/**
 * @param {IncomingMessage} req
 * @param {SseResponse} res
 * @param {string} name
 * @returns {Promise<void>}
 */
async function openStream(req, res, name) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
  res.write('retry: 1000\n\n');
  const have = streams.get(name);
  const joining = !!have;
  /** @type {Stream} */
  const s = have || { clients: new Set(), dir: null, reports: null, graph: null, timer: null, stopFollow: null, finder: null, entries: null, more: false };
  if (!have) {
    streams.set(name, s);
    armDir(s, name);
    armGraph(s, name);
    // the first page of a project reads its pull requests, unless they were read a moment ago
    const entry = pulls.get(name);
    if (!entry || (!entry.running && Date.now() - entry.at > PR_FRESH)) refreshPrs(name).catch(() => {});
  }
  s.clients.add(res);
  res.chatReady = false; // the chat's events reach this page once it has had the chat as it is (below)
  req.on('close', () => {
    s.clients.delete(res);
    if (!s.clients.size && streams.get(name) === s) {
      clearTimeout(s.timer ?? undefined); closeQuiet(s.dir); closeQuiet(s.reports); closeQuiet(s.graph); historyFor(s, name, false); streams.delete(name);
    }
  });
  try { send(res, 'plan', await payloadFor(name)); } catch (e) { send(res, 'problem', { error: messageOf(e) }); }
  // the chat as it is now (its state, the turn so far, its open questions), and the history already read
  const chat = chatFor(name);
  /** @type {ChatEvent[]} */
  const now = chat ? chat.replay() : [{ kind: 'state', state: 'stopped' }];
  for (const e of now) send(res, 'chat', e);
  res.chatReady = true;
  // what was read is sent only while Claude Code is still on (turning it off forgets it a moment later)
  if (joining && s.entries && enabledOf(name)) send(res, 'history', { entries: s.entries.slice(-HISTORY), reset: true, more: s.more || s.entries.length > HISTORY });
  historyFor(s, name);
}

/**
 * tellChat(name, event): a chat event to every page with the project's stream open and the chat replayed.
 * @param {string} name
 * @param {ChatEvent} event
 */
function tellChat(name, event) {
  const s = streams.get(name);
  if (s) for (const res of s.clients) if (res.chatReady) send(res, 'chat', event);
}

// The project's chat, its events going to the project's pages. chat.mjs keeps one per project; the hub listens once.
/**
 * @param {string} name
 * @returns {ReturnType<typeof openChat>}
 */
function chatOf(name) {
  let chat = chatFor(name);
  if (!chat) {
    chat = openChat(name, settingsOf(name), env);
    chat.on('event', (e) => tellChat(name, e));
  }
  return chat;
}

// ---------- the conversation's history, one watcher per project with an open stream ----------
const KEEP = 1000; // entries kept for a page that joins; it is sent the last HISTORY of them
const HISTORY = 200;
/**
 * @param {string} name
 * @returns {string | null}
 */
const sessionIdOf = (name) => { try { return settingsOf(name).sessionId; } catch { return null; } };

// Claude Code writes the conversation file once the conversation has started: look for it until it is there.
/**
 * @param {Stream} s
 * @param {string} name
 */
function findHistory(s, name) {
  const file = findTranscript(sessionIdOf(name), env);
  if (!file) { s.finder = setTimeout(() => findHistory(s, name), 2000); return; }
  s.finder = null;
  s.stopFollow = follow(file, (entries, { reset, more }) => {
    if (reset) { s.entries = entries.slice(); s.more = more; } else if (s.entries) s.entries.push(...entries); else return; // not reached: the first call is a reset
    if (s.entries.length > KEEP) { s.entries.splice(0, s.entries.length - KEEP); s.more = true; }
    for (const res of s.clients) send(res, 'history', { entries, reset, more: reset ? more : s.more });
  });
}

// The conversation file is read only while Claude Code is on for the project: off stops following it (and forgets
// what was read); on again starts afresh. It is asked again whenever the project's folder changes (hub.json is in
// it), so this is safe to repeat. on: true or false, or read from hub.json when not given.
/**
 * @param {Stream} s
 * @param {string} name
 * @param {boolean} [on]
 */
function historyFor(s, name, on) {
  if (on === undefined) on = enabledOf(name);
  if (!on) {
    clearTimeout(s.finder ?? undefined);
    s.finder = null;
    if (s.stopFollow) s.stopFollow();
    s.stopFollow = null;
    s.entries = null;
    s.more = false;
    return;
  }
  if (!s.stopFollow && !s.finder && streams.get(name) === s) findHistory(s, name);
}

/**
 * Whether Claude Code is on for the project, read from its hub.json now (false when it cannot be read).
 * @param {string} name
 */
function enabledOf(name) {
  try { return settingsOf(name).assistant?.enabled === true; } catch { return false; }
}

// The entries before one the page has: { entries, more }. With Claude Code off the conversation file is not read.
/**
 * @param {ServerResponse} res
 * @param {string} name
 * @param {URL} url
 */
function historyRoute(res, name, url) {
  const id = url.searchParams.get('before');
  if (typeof id !== 'string' || !id || id.length > 200) return json(res, 400, { error: 'Say which entry the history should end before (?before=<entry id>).' });
  /** @type {import('./types.js').HistoryAnswer} */
  const none = { entries: [], more: false };
  if (!enabledOf(name)) return json(res, 200, none);
  const file = findTranscript(sessionIdOf(name), env);
  const entries = file ? before(file, id, HISTORY) : [];
  /** @type {import('./types.js').HistoryAnswer} */
  const answer = { entries, more: entries.length === HISTORY };
  return json(res, 200, answer);
}

// keeps idle streams open through anything that drops quiet connections
setInterval(() => {
  for (const s of streams.values()) for (const res of s.clients) { try { res.write(': still here\n\n'); } catch { /* gone */ } }
}, 30000).unref();

// ---------- http ----------
const JSON_HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
/**
 * @param {ServerResponse} res
 * @param {number} status
 * @param {unknown} value
 * @returns {void}
 */
const json = (res, status, value) => { res.writeHead(status, JSON_HEADERS); res.end(JSON.stringify(value)); };
/**
 * @param {ServerResponse} res
 * @param {number} status
 * @param {string} words
 * @returns {void}
 */
const text = (res, status, words) => { res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(words); };
/**
 * @param {ServerResponse} res
 * @param {string} html
 * @returns {void}
 */
// the page's own policy is a <meta> tag, where browsers ignore frame-ancestors: sent as a header too, so no other
// site can show the hub in a frame and line its own buttons up over Allow or Approve
const page = (res, html) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': FRAME_POLICY }); res.end(html); };
/** @param {string} name */
const noProject = (name) => `There is no project named "${name}".`;

// ---------- writes ----------
const MAX_BODY = 1024 * 1024;
// Anyone with the token may propose and log a status. Only the page (it holds the page key) may rule.
// Each record function checks every field of the body it is given; the casts below say which body each one takes.
/** @type {Record<string, { page: boolean, run: (name: string, b: Body, settings: Settings) => Promise<WriteResult> | WriteResult }>} */
const WRITES = {
  questions: { page: false, run: (name, b) => askQuestion(name, { question: b.question, recommendation: b.recommendation, changes: b.changes, by: b.by }, env) },
  status: { page: false, run: (name, b) => setStatus(name, /** @type {Partial<StatusBody>} */ ({ step: b.step, status: b.status, note: b.note }), env) },
  approve: { page: true, run: async (name, b, settings) => {
    const { plan } = await readRecord(name, env);
    const prs = prsByStep(plan, pullRequests(settings, prsOf(name), plan, settings.timeZone || 'America/Chicago'));
    return approve(name, /** @type {Partial<ApproveBody>} */ ({ id: b.id, note: b.note }), { map: loadMap(settings.root), prs }, env);
  } },
  decline: { page: true, run: (name, b) => decline(name, /** @type {Partial<DeclineBody>} */ ({ id: b.id }), env) },
  undo: { page: true, run: (name, b) => undoLast(name, { ruling: typeof b.ruling === 'string' ? b.ruling : undefined }, env) },
  // off means nothing runs Claude Code for the project: its chat process is stopped too, and its open questions dropped
  assistant: { page: true, run: async (name, b) => {
    const result = await setAssistant(name, /** @type {Partial<AssistantBody>} */ ({ enabled: b.enabled }), env);
    if (!result.ok || b.enabled === true) return result;
    const chat = chatFor(name);
    if (chat) await chat.stop();
    return result;
  } },
  // the session's chat: only the page sends messages and answers questions, so the session cannot answer its own
  'chat/send': { page: true, run: (name, b) => chatOf(name).send(b.text, b.refs) },
  'chat/answer': { page: true, run: (name, b) => chatOf(name).answer(b.requestId, { behavior: b.behavior, message: b.message, suggestion: b.suggestion }) },
  'chat/stop': { page: true, run: (name) => chatOf(name).interrupt() },
  // read the project's pull requests from GitHub now; the answer comes once they are read
  refresh: { page: true, run: (name) => refreshPrs(name) },
  // Continue in a terminal
  window: { page: true, run: (name) => chatOf(name).continueInTerminal() },
};

/**
 * @param {IncomingMessage} req
 * @returns {Promise<string>}
 */
function readBody(req) {
  return new Promise((resolve, reject) => {
    /** @type {Buffer[]} */
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { if (size - c.length <= MAX_BODY) reject(Object.assign(new Error('That request is too large (the limit is 1 MB).'), { status: 413 })); chunks.length = 0; return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// The request's JSON object, or null after answering with what is wrong.
/**
 * @param {IncomingMessage} req
 * @param {ServerResponse} res
 * @returns {Promise<Body | null>}
 */
async function jsonBody(req, res) {
  if (!/^application\/json\s*(;|$)/i.test(String(req.headers['content-type'] || ''))) { json(res, 400, { error: 'Send the request as JSON (Content-Type: application/json).' }); return null; }
  let body;
  try {
    const raw = await readBody(req);
    body = raw.trim() ? JSON.parse(raw) : {};
  } catch (caught) {
    // readBody's own refusal (too large) carries its status; anything else is JSON that does not parse
    const e = /** @type {Error & { status?: number }} */ (caught);
    if (e.status) json(res, e.status, { error: e.message });
    else json(res, 400, { error: 'The request is not valid JSON.' });
    return null;
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) { json(res, 400, { error: 'The request must be a JSON object.' }); return null; }
  return body;
}

/**
 * @param {IncomingMessage} req
 * @returns {boolean}
 */
const fromPage = (req) => req.headers['x-hub-page'] === pageKey;
const PAGE_ONLY = 'Only the hub\'s own page can do this.';

/**
 * @param {IncomingMessage} req
 * @param {ServerResponse} res
 * @param {string} name
 * @param {string} action
 * @returns {Promise<void>}
 */
async function writeRoute(req, res, name, action) {
  const w = Object.prototype.hasOwnProperty.call(WRITES, action) ? WRITES[action] : null;
  if (!w) return json(res, 404, { error: 'The hub has nothing at this address.' });
  if (req.method !== 'POST') return json(res, 405, { error: 'This address takes a POST.' });
  if (w.page && !fromPage(req)) return json(res, 403, { error: PAGE_ONLY });
  if (!projectExists(name)) return json(res, 404, { error: noProject(name) });
  const body = await jsonBody(req, res);
  if (!body) return;
  /** @type {WriteResult} */
  let result;
  try { result = await w.run(name, body, settingsOf(name)); } catch (e) { return json(res, 500, { error: messageOf(e) }); }
  // a request the hub cannot act on as sent is a 400; one refused in the project's present state, a 409
  if (result && !result.ok && result.status === 400) { const { status, ...rest } = result; return json(res, 400, rest); }
  return json(res, result && result.ok ? 200 : 409, result);
}

// A new project from a folder the page names: { dir } -> { ok, name }.
/**
 * @param {IncomingMessage} req
 * @param {ServerResponse} res
 * @returns {Promise<void>}
 */
async function createRoute(req, res) {
  if (!fromPage(req)) return json(res, 403, { error: PAGE_ONLY });
  const body = await jsonBody(req, res);
  if (!body) return;
  let result;
  try { result = await newProject(body.dir, env); } catch (e) { return json(res, 500, { error: messageOf(e) }); }
  return json(res, result.ok ? 200 : 409, result);
}

/**
 * @param {IncomingMessage} req
 * @param {ServerResponse} res
 * @returns {Promise<void>}
 */
async function handle(req, res) {
  // only this machine's own names: a website that points its domain at 127.0.0.1 (DNS rebinding) would
  // otherwise count as the same origin as the hub, and could read its token from the page
  const host = String(req.headers.host || '').toLowerCase();
  if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(host)) return text(res, 403, 'This address is not the hub\'s.');
  // a request a browser sends from another site carries that site's Origin
  if (req.headers.origin !== undefined && req.headers.origin !== `http://${host}`) return text(res, 403, 'Requests from other websites are refused.');
  let url;
  try { url = new URL(String(req.url), 'http://hub'); } catch { return text(res, 400, 'That address cannot be read.'); }
  const p = url.pathname;

  if (p.startsWith('/hub/api/')) {
    const m = /^\/hub\/api\/projects(?:\/([^/]+)(?:\/([a-z]+(?:\/[a-z]+)?))?)?$/.exec(p);
    const dm = /^\/hub\/api\/projects\/([^/]+)\/documents(?:\/([^/]+))?$/.exec(p);
    // the page's event stream (EventSource sends no headers) carries the token in the address. One document
    // (an HTML report in the page's frame) is opened by its own key in the address instead, and never by the token
    // there; a key opens nothing else.
    const events = !!(m && m[2] === 'events');
    const oneDoc = !!(dm && dm[2] !== undefined);
    const inKey = url.searchParams.get('key'), inToken = url.searchParams.get('token');
    const header = req.headers['x-hub-token'];
    if (oneDoc) {
      if (inToken !== null) return json(res, 403, { error: 'A document opens with its own key, never the hub\'s token in the address.' });
      if (header !== token && inKey === null) return json(res, 403, { error: 'This needs the hub\'s token.' });
    } else {
      if (inKey !== null) return json(res, 403, { error: 'A document\'s key opens only that document.' });
      const given = header || (events ? inToken : null);
      if (given !== token) return json(res, 403, { error: 'This needs the hub\'s token.' });
    }
    if (dm) {
      if (req.method !== 'GET') return json(res, 405, { error: 'Only reading is possible at this address.' });
      if (!projectExists(dm[1])) return json(res, 404, { error: noProject(dm[1]) });
      return documentsRoute(res, dm[1], dm[2], oneDoc && header !== token ? inKey : null);
    }
    if (p === '/hub/api/folders') {
      if (req.method !== 'GET') return json(res, 405, { error: 'Only reading is possible at this address.' });
      return json(res, 200, listFolders(env));
    }
    if (!m) return json(res, 404, { error: 'The hub has nothing at this address.' });
    if (m[2] === 'history' && m[1]) {
      if (req.method !== 'GET') return json(res, 405, { error: 'Only reading is possible at this address.' });
      if (!projectExists(m[1])) return json(res, 404, { error: noProject(m[1]) });
      return historyRoute(res, m[1], url);
    }
    if (m[2] === 'strip' && m[1]) {
      if (req.method !== 'GET') return json(res, 405, { error: 'Only reading is possible at this address.' });
      if (!projectExists(m[1])) return json(res, 404, { error: noProject(m[1]) });
      return stripRoute(res, m[1], url);
    }
    if (m[2] && !events) return writeRoute(req, res, m[1], m[2]);
    if (!m[1] && req.method === 'POST') return createRoute(req, res);
    if (req.method !== 'GET') return json(res, 405, { error: 'Only reading is possible at this address.' });
    const name = m[1];
    if (!name) return json(res, 200, listProjects(env).map(summary));
    if (!projectExists(name)) return json(res, 404, { error: noProject(name) });
    if (events) return openStream(req, res, name);
    try { return json(res, 200, await payloadFor(name)); } catch (e) { return json(res, 500, { error: messageOf(e) }); }
  }

  const pm = /^\/p\/([^/]+)(\/.*)?$/.exec(p);
  if (pm) {
    const name = pm[1];
    if (!projectExists(name)) return text(res, 404, noProject(name));
    if (pm[2] === undefined) { res.writeHead(302, { Location: `/p/${name}/${url.search}`, 'Cache-Control': 'no-store' }); res.end(); return; }
    let root;
    try { root = settingsOf(name).root; } catch (e) { return text(res, 500, messageOf(e)); }
    if (hasMap(root)) return forward(req, res, name, pm[2], env);
    if (pm[2] === '/' || pm[2] === '/index.html') return page(res, await noMapPage(name));
    return text(res, 404, 'This project has no map yet.');
  }

  if (p === '/' || p === '/index.html') return page(res, frontPage);
  return text(res, 404, 'The hub has nothing at this address.');
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    console.error(`A request failed: ${messageOf(e)}`);
    if (!res.headersSent) text(res, 500, 'The hub could not answer that.');
    else res.destroy();
  });
});

// ---------- one hub per state folder ----------
// Two hubs on one record would each keep their own write queue, chats and page key. The first takes hub.lock (made
// with O_EXCL, naming its pid and, once it listens, its address); a later one finds it and stops. A lock whose pid
// is gone, or where nothing listens at its address, was left by a hub that stopped without removing it, and is taken
// over. A live hub that is only slow to answer keeps its lock.
// the exit code of a second hub: the service unit treats it as done, not as a failure to restart
const ALREADY_RUNNING = 3;
const LOCK_FILE = path.join(STATE, 'hub.lock');
const LOCK_WAIT = 5000; // how long a lock with no address yet (a hub still starting) is waited on
/** @param {number} pid */
const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (e) { return /** @type {NodeJS.ErrnoException} */ (e).code === 'EPERM'; }
};
/**
 * How a hub's address (http://127.0.0.1:<port>) answers: 'answers'; 'slow' when nothing came back within 2 seconds
 * (a live hub that is busy); 'refused' when nothing listens there, or the address is not a hub's.
 * @param {string} url
 * @returns {Promise<'answers' | 'slow' | 'refused'>}
 */
const answers = (url) => new Promise((resolve) => {
  /** @type {URL} */
  let u;
  try { u = new URL(url); } catch { resolve('refused'); return; }
  if (u.protocol !== 'http:' || u.hostname !== '127.0.0.1' || !u.port) { resolve('refused'); return; }
  const req = http.get({ host: '127.0.0.1', port: Number(u.port), path: '/hub/api/projects', headers: { host: u.host }, timeout: 2000 }, (r) => { r.resume(); resolve('answers'); });
  req.on('timeout', () => { req.destroy(); resolve('slow'); });
  req.on('error', () => resolve('refused'));
});
/**
 * The address of the running hub that holds the lock, or null when the lock is stale. Waits a moment for a hub that
 * is still starting to write its address.
 * @returns {Promise<{ url: string | null, text: string }>}
 */
async function holder() {
  const end = Date.now() + LOCK_WAIT;
  let text = '';
  for (;;) {
    /** @type {Partial<Record<keyof HubLock, unknown>> | null} */
    let lock = null;
    try { text = fs.readFileSync(LOCK_FILE, 'utf8'); lock = JSON.parse(text); } catch { lock = null; }
    const pid = lock && Number.isInteger(lock.pid) ? Number(lock.pid) : null;
    if (lock && (pid === null || pid === process.pid || !alive(pid))) return { url: null, text };
    // the pid is alive: its hub holds the lock unless nothing listens at its address (a slow answer is a busy hub)
    if (lock && typeof lock.url === 'string') return { url: (await answers(lock.url)) === 'refused' ? null : lock.url, text };
    // no address yet, or written half way: a hub starting up
    if (Date.now() >= end) return { url: null, text };
    await new Promise((r) => setTimeout(r, 100));
  }
}
/** @returns {Promise<void>} */
async function takeLock() {
  fs.mkdirSync(STATE, { recursive: true, mode: 0o700 });
  for (let tries = 0; tries < 5; tries++) {
    try {
      const fd = fs.openSync(LOCK_FILE, 'wx', 0o600);
      /** @type {HubLock} */
      const mine = { pid: process.pid, url: null, startedAt: new Date().toISOString() };
      try { fs.writeSync(fd, JSON.stringify(mine)); } finally { fs.closeSync(fd); }
      return;
    } catch (e) { if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'EEXIST') throw e; }
    const held = await holder();
    if (held.url) { console.error(`The hub is already running at ${held.url}.`); process.exit(ALREADY_RUNNING); }
    // stale: removed only if it is still the lock that was judged, not one another hub has just taken
    try { if (fs.readFileSync(LOCK_FILE, 'utf8') === held.text) fs.unlinkSync(LOCK_FILE); } catch { /* gone already */ }
  }
  console.error('The hub could not start: another hub keeps taking its lock.');
  process.exit(1);
}
const releaseLock = () => {
  try { if (/** @type {Partial<HubLock>} */ (readJson(LOCK_FILE)).pid === process.pid) fs.unlinkSync(LOCK_FILE); } catch { /* not ours, or gone */ }
};
await takeLock();
process.on('exit', releaseLock);

// something else on the port: take the next free one, up to 20 higher and never past 65535
let port = wantPort;
server.on('error', (e) => {
  if (/** @type {NodeJS.ErrnoException} */ (e).code === 'EADDRINUSE' && port < Math.min(65535, wantPort + 20)) { port++; server.listen(port, '127.0.0.1'); return; }
  console.error(`The hub could not start: ${e.message}`);
  process.exit(1);
});
server.listen(port, '127.0.0.1');

const forget = () => {
  try { if (/** @type {Partial<ServerFile>} */ (readJson(SERVER_FILE)).pid === process.pid) fs.unlinkSync(SERVER_FILE); } catch { /* not ours, or gone */ }
};
let leaving = false;
async function leave() {
  if (leaving) return;
  leaving = true;
  forget();
  stopGh();
  setTimeout(() => process.exit(0), 4000).unref();
  await Promise.all([stopAll(), stopAllChats()]);
  process.exit(0);
}

server.on('listening', () => {
  const u = `http://127.0.0.1:${port}`;
  const startedAt = new Date().toISOString();
  /** @type {HubLock} */
  const lock = { pid: process.pid, url: u, startedAt };
  writeJsonAtomic(LOCK_FILE, lock);
  writeJsonAtomic(SERVER_FILE, { pid: process.pid, port, url: u, token, startedAt });
  process.on('exit', () => { stopGh(); stopAllNow(); stopAllChatsNow(); forget(); });
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, leave);
  console.log(`Hub: ${u}`);
  // pull requests: read once now, without holding up the start, then every 15 minutes
  setTimeout(refreshAll, 0);
  setInterval(refreshAll, PR_EVERY).unref();
  if (!has('no-open')) {
    /** @type {[string, string[]]} */
    const opener = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', u]] : process.platform === 'darwin' ? ['open', [u]] : ['xdg-open', [u]];
    try { const c = spawn(opener[0], opener[1], { stdio: 'ignore', detached: true }); c.on('error', () => {}); c.unref(); } catch { /* no browser to open */ }
  }
});
