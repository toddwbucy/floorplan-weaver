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
import { MAP_DIR, oldMapDir, oldMapLineFor } from '../skills/floorplan/scripts/lib/common.mjs';
import { renderPage, emptyGraph, pageStamp } from '../skills/floorplan/scripts/lib/page.mjs';
import { stateDir, projectDir, listProjects, readJson, readSettings, writeJsonAtomic, messageOf } from './lib/state.mjs';
import { readRecord, askQuestion, approve, decline, undoLast, setStatus, setLink, setOrder, renameItem, undoRename, holdStep, renamesUndoneAfter, orderSetAt, withdraw as withdrawQuestion, choose, pick, noneOfThese, withdrawChoice, offerDocument, applyMoves, readSeen, writeSeen } from './lib/record.mjs';
import { isNewer, noteSeen, planMoves, seenKey } from './lib/mechanical.mjs';
import { decisionViews } from './lib/decisions.mjs';
import { today as dateIn, stepPrs } from './lib/plan.mjs';
import { loadMap } from './lib/maplookup.mjs';
import { computeProject, pullRequests, prsByStep, stripRange, rangeProblem, addDays, STRIP_MAX_DAYS } from './lib/computed.mjs';
import { fetchPrs, fetchPrView, fetchCrComments, crVerdict, repoNames, stopGh, DEFAULT_LIMIT, MAX_LIMIT } from './lib/github.mjs';
import { configureMaps, forward, hasMap, mapStamp, graphFile, stopAll, stopAllNow, FRAME_POLICY } from './lib/maps.mjs';
import { newProject, listFolders } from './lib/projects.mjs';
import { indexDocuments, resolveDocument, openMarkdown, readDocument, metaOf, SERVE_CAP } from './lib/documents.mjs';
import { makePdf, pdfName } from './lib/pdf.mjs';
import { putShare, dropShare, settleShares, readShares } from './lib/shared.mjs';
import * as pairing from './lib/pairing.mjs';
import { writePreferences } from './lib/preferences.mjs';
import { briefing } from './lib/briefing.mjs';
import { toldLines } from './lib/client.mjs';
/** @typedef {import('node:http').IncomingMessage} IncomingMessage */
/** @typedef {import('node:http').ServerResponse} ServerResponse */
/** @typedef {import('./types.js').Settings} Settings */
/** @typedef {import('./types.js').Share} Share */
/** @typedef {import('./types.js').DocPlaces} DocPlaces */
/** @typedef {import('./types.js').PdfResult} PdfResult */
/** @typedef {import('./types.js').Payload} Payload */
/** @typedef {import('./types.js').PrsHeld} PrsHeld */
/** @typedef {import('./types.js').MergeApproval} MergeApproval */
/** @typedef {import('./types.js').WatchedPr} WatchedPr */
/** @typedef {import('./types.js').PrFetch} PrFetch */
/** @typedef {import('./types.js').StreamEvents} StreamEvents */
/** @typedef {import('./types.js').WriteResult} WriteResult */
/** @typedef {import('./types.js').WriteRefusal} WriteRefusal */
/** @typedef {import('./types.js').MapLookup} MapLookup */
/** @typedef {import('./types.js').LinkBody} LinkBody */
/** @typedef {import('./types.js').OrderBody} OrderBody */
/** @typedef {import('./types.js').RenameBody} RenameBody */
/** @typedef {import('./types.js').HoldBody} HoldBody */
/** @typedef {import('./types.js').RenameUndoBody} RenameUndoBody */
/** @typedef {import('./types.js').StatusBody} StatusBody */
/** @typedef {import('./types.js').DocReader} DocReader */
/** @typedef {import('./types.js').OfferResult} OfferResult */
/** @typedef {import('./types.js').ApproveBody} ApproveBody */
/** @typedef {import('./types.js').DeclineBody} DeclineBody */
/** @typedef {import('./types.js').PairStartBody} PairStartBody */
/** @typedef {import('./types.js').StagedSelection} StagedSelection */
/** @typedef {import('./types.js').ServerFile} ServerFile */
/** @typedef {import('./types.js').HubLock} HubLock */
/** @typedef {import('./types.js').DocumentsAnswer} DocumentsAnswer */
/** @typedef {import('./types.js').MarkdownDocAnswer} MarkdownDocAnswer */
/** @typedef {import('./types.js').DocListed} DocListed */
/**
 * A project's pull requests as last read, and the read under way.
 * @typedef {{ repos: PrsHeld, began: string, running: Promise<WriteResult> | null, at: number, since: string | null,
 *   runningSince: string | null, again: boolean, wishes: Array<{ from: string, at: number }> }} PrEntry
 */
/**
 * The watches of a project with a page open.
 * @typedef {{ clients: Set<ServerResponse>, dir: fs.FSWatcher | null, reports: fs.FSWatcher | null, graph: fs.FSWatcher | null, timer: ReturnType<typeof setTimeout> | null, mapFiles: Set<string> }} Stream
 */
/**
 * A request body as sent: unchecked JSON, like a serde parse; each record function checks every field it reads.
 * @typedef {Record<string, unknown>} Body
 */

const here = path.dirname(fileURLToPath(import.meta.url));
// this clone, whose scripts the empty page's steps by hand run
const CLONE = path.resolve(here, '..');
const argv = process.argv.slice(2);
/**
 * @param {string} name
 * @param {string | number} dflt
 */
const opt = (name, dflt) => { const i = argv.indexOf('--' + name); return i < 0 ? dflt : argv[i + 1]; };
/** @param {string} name */
const has = (name) => argv.includes('--' + name);

// a state folder given by a relative name is made absolute once, here: every path the hub hands a session or a
// browser (the briefing's reports folder, a report's path) then names the folder the hub reads, from anywhere
const env = process.env.FLOORPLAN_HUB_STATE ? { ...process.env, FLOORPLAN_HUB_STATE: path.resolve(process.env.FLOORPLAN_HUB_STATE) } : process.env;
const STATE = stateDir(env);
const SERVER_FILE = path.join(STATE, 'server.json');
const wantPort = Number(opt('port', 4370));
if (!Number.isInteger(wantPort) || wantPort < 1 || wantPort > 65535) { console.error('The port must be a whole number from 1 to 65535.'); process.exit(1); }
const DEBOUNCE = 300;
const PR_DAYS = 14; // the strip's two weeks
const PR_EVERY = 15 * 60 * 1000; // GitHub is read for every project this often, and when the page asks (kept, q-mxj9518j)
// each pull request card of a project with an open page is read this often (step t55, q-mxj9518j); a test may set
// FLOORPLAN_HUB_WATCH_EVERY (milliseconds, at least 200)
const WATCH_EVERY = Math.max(200, Number(process.env.FLOORPLAN_HUB_WATCH_EVERY) || 60 * 1000);
const PR_FRESH = 60 * 1000; // a page that connects within this long of the last read does not read again
const PR_WISH = 60 * 60 * 1000; // pull requests are read back to the earliest day a page's strip asked for in this long

const token = crypto.randomBytes(16).toString('hex');
const pageKey = crypto.randomBytes(16).toString('hex');
// opens one HTML report in the page's frame, and nothing else: each listed document's key is made from it
// (docKeyOf), so a report that sends its own address somewhere gives away only the way back to itself
const docKey = crypto.randomBytes(32);
configureMaps({ token, pageKey });
// the page code is read now, once: every page the hub makes matches the code it runs, even after a pull
pageStamp();

// ---------- pages ----------
/**
 * @param {string} html
 * @param {import('./types.js').FrontPageConfig | import('./types.js').HubPageConfig} value
 */
// (a function, so a $ in a value, such as a folder's name, is never read as a replacement pattern)
const inject = (html, value) => html.replace('</head>', () => `<script>window.FLOORPLAN_HUB=${scriptJson(value)};</script></head>`);
const frontPage = withPolicy(inject(fs.readFileSync(path.join(here, 'front.html'), 'utf8'), { base: '/hub/', token, pageKey }), 'local');

// A project without a map yet gets the map page itself, made from an empty map by this clone, so its goals,
// approvals, strip, documents and tray are the full page's. Made once per project and folder at
// each start; the settings go in and the policy is added for each request, as the map's own server does.
/** @type {Map<string, { root: string, html: string }>} */
const emptyPages = new Map();
/**
 * @param {string} name
 * @param {unknown} rootIn
 * @returns {string}
 */
function emptyPage(name, rootIn) {
  const root = typeof rootIn === 'string' ? rootIn : '';
  let have = emptyPages.get(name);
  if (!have || have.root !== root) {
    have = { root, html: renderPage(emptyGraph(name, root), { title: `${name}: no map yet` }) };
    emptyPages.set(name, have);
  }
  // an older map (floorplan/ or show-code/, known by name only) is never shown or copied: the hub reads only
  // MAP_DIR. The page gets the old-map line word for word, in the form status and the scan give (oldMapLineFor):
  // the second once .floorplan_weaver/ holds an architecture.json or a graph.json.
  const old = root ? oldMapDir(root) : null;
  /** @type {import('./types.js').HubPageConfig} */
  const settings = {
    base: '/hub/', token, project: name, pageKey, mapBase: `/p/${name}/`, empty: true, root, clone: CLONE,
    oldMap: old, oldMapLine: old ? oldMapLineFor(root, old) : null,
  };
  return withPolicy(inject(have.html, settings), 'hub');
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
    // what waits for the owner: the open questions and the open choices
    let waiting = 0;
    /** @param {string} file */
    const entries = (file) => { const at = path.join(projectDir(name, env), file); try { const q = fs.existsSync(at) ? readJson(at) : []; return Array.isArray(q) ? q : []; } catch { return []; } };
    // a choice left beside its ruling (the hub stopped between the two writes) is settled, not waiting
    /** @type {Set<unknown>} */
    let settled = new Set();
    try { const plan = /** @type {{ rulings?: unknown }} */ (readJson(path.join(projectDir(name, env), 'plan.json')) || {}); settled = new Set((Array.isArray(plan.rulings) ? plan.rulings : []).map((/** @type {{ questionId?: unknown }} */ r) => r && r.questionId)); } catch { /* none settled */ }
    waiting = entries('questions.json').length + entries('choices.json').filter((c) => !(c && settled.has(c.id))).length;
    return { name, root: settings.root, waiting, paired: !!pairing.readPairing(name, env).paired, map: hasMap(settings.root) };
  } catch (e) {
    return { name, root: null, waiting: 0, paired: false, map: false, problem: messageOf(e) };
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
  // a graph.json without its page (from a build that stopped, or copied by hand) is no map yet: references
  // resolve against it only once hasMap agrees, so "Review on map" never points at cards that are not there
  if (!hasMap(root)) { mapCache.delete(root); return null; }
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
// name -> { repos: { [repo]: { status, message?, items, limit?, limited? } }, began: when the read that gave the
//           repositories read "ok" began (an ISO time), running: Promise|null, at: ms,
//           since: the first day the last read went back to, runningSince: the same for the read under way,
//           again: read once more when the one under way ends (a page asked for further back meanwhile),
//           wishes: [{ from, at: ms }], the first days pages' strips asked for }
/** @type {Map<string, PrEntry>} */
const pulls = new Map();
/**
 * @param {string} name
 * @returns {PrsHeld}
 */
const prsOf = (name) => {
  const e = pulls.get(name);
  const repos = (e && e.repos) || {};
  const w = watched.get(name);
  if (!w || !w.size) return repos;
  // what the minute read saw of a card (step t55): its state, checks and review when that read began after the
  // read its repository's list came from did; CodeRabbit's verdict always, since only the minute read gives it
  /** @type {PrsHeld} */
  const out = Object.create(null);
  for (const [repo, got] of Object.entries(repos)) {
    const listBegan = got.read ? Date.parse(got.read) : 0;
    out[repo] = { ...got, items: got.items.map((p) => {
      const x = w.get(seenKey(p));
      if (!x) return p;
      const newer = x.at > listBegan ? { state: x.state, draft: x.draft, closed: x.closed, merged: x.merged, checks: x.checks, review: x.review } : {};
      return { ...p, ...newer, cr: x.cr };
    }) };
  }
  return out;
};
/** @type {Map<string, Map<string, WatchedPr>>} what the minute read last saw of each card, by project and "repo#n" */
const watched = new Map();
/** @type {Map<string, Promise<void>>} */
const watching = new Map();
/**
 * watchOnce(name): reads each pull request card in the project's Approvals once (step t55): its view and CodeRabbit's
 * line comments. One read of a project at a time. The page gets a new payload when a card changed; a card read
 * merged or closed leaves Approvals, so it is not read again.
 * @param {string} name
 * @returns {Promise<void>}
 */
function watchOnce(name) {
  const running = watching.get(name);
  if (running) return running;
  // only while a page of the project is open: the last one may close while the list read before the first watch runs
  const open = () => { const s = streams.get(name); return !!s && s.clients.size > 0; };
  const p = (async () => {
    if (!projectExists(name)) { watched.delete(name); return; }
    if (!open()) return;
    const cards = (await payloadFor(name)).approvals.filter(/** @returns {a is MergeApproval} */ (a) => a.kind === 'merge');
    if (!open()) return;
    // the page hears when what it would see changes: a card read differently, or a read that is again the newest word
    // on a card (a list read in between had won) though it saw the same as last time
    const before = JSON.stringify(prsOf(name));
    const w = watched.get(name) || new Map();
    await Promise.all(cards.map(async (c) => {
      const at = Date.now();
      /** @param {unknown} e */
      const failed = (e) => ({ ok: /** @type {const} */ (false), message: messageOf(e) });
      const [v, cm] = await Promise.all([fetchPrView(c.repo, c.number).catch(failed), fetchCrComments(c.repo, c.number).catch(failed)]);
      // a card that could not be read stays as it was
      if (!v.ok) return;
      const view = v.view;
      /** @type {WatchedPr} */
      const next = { at, state: view.state, draft: view.draft, closed: view.closed, merged: view.merged, checks: view.checks, review: view.review, cr: crVerdict(view, cm.ok ? cm.comments : null) };
      w.set(seenKey(c), next);
    }));
    // a card no longer in Approvals is forgotten, unless the minute read is why: it saw it merged, closed or a draft,
    // which the list read may not say yet (forgotten, the older list would bring the card back)
    const shown = new Set(cards.map((c) => seenKey(c)));
    for (const [key, x] of w) if (!shown.has(key) && x.state === 'open' && !x.draft) w.delete(key);
    watched.set(name, w);
    if (JSON.stringify(prsOf(name)) !== before) { const s = streams.get(name); if (s) changed(s, name); }
  })().catch((e) => { console.error(`The pull request cards of ${name} could not be read: ${messageOf(e)}`); })
    .finally(() => { watching.delete(name); });
  watching.set(name, p);
  return p;
}
/**
 * @param {string} name
 * @returns {PrEntry}
 */
const entryOf = (name) => {
  let entry = pulls.get(name);
  if (!entry) { entry = { repos: Object.create(null), began: '', running: null, at: 0, since: null, runningSince: null, again: false, wishes: [] }; pulls.set(name, entry); }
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
    const began = new Date(now).toISOString();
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
      // a read that fails keeps the last good items, and when they were read: they are no newer than that
      next[repo] = got.status === 'ok' ? { ...got, read: began } : { ...got, items: last ? last.items : [], read: last ? last.read : undefined };
    });
    entry.repos = next;
    entry.began = began;
    entry.at = Date.now();
    noteDrafts(name, next, began);
    // shared copies whose pull request now reads merged or closed go; the payload sent below no longer lists them
    try {
      const gone = settleShares(path.join(projectDir(name, env), 'shared'), next);
      if (gone.length) console.log(`Removed ${gone.length} shared ${gone.length === 1 ? 'copy' : 'copies'} of ${name}: ${gone.length === 1 ? 'its pull request was' : 'their pull requests were'} merged or closed.`);
    } catch (e) { console.error(`Shared copies of ${name} could not be settled: ${messageOf(e)}`); }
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
 * noteDrafts(name, held, began): what a read of the strip saw of each open pull request's draft state, kept in .seen.json
 * (step t21), so Check the PRs can time a change of draft state by the read that first saw it.
 * @param {string} name
 * @param {PrsHeld} held
 * @param {string} began when the read began
 * @returns {void}
 */
function noteDrafts(name, held, began) {
  try {
    const items = Object.values(held).filter((r) => r.status === 'ok').flatMap((r) => r.items)
      .map((p) => ({ repo: p.repo, number: p.number, draft: p.draft, opened: p.opened, state: p.state }));
    const had = readSeen(name, env);
    // a pull request a press noted after this list read began keeps that note
    const seen = noteSeen(had, items, new Date().toISOString(), began);
    if (JSON.stringify(seen) !== JSON.stringify(had)) writeSeen(name, seen, env);
  } catch (e) { console.error(`What the hub saw of ${name}'s pull requests could not be kept: ${messageOf(e)}`); }
}

/**
 * checkPrs(name) -> the press of Check the PRs (step t21): reads the repositories again, then each pull request of a
 * step that is open or missing from that read, and moves the steps whose pull requests say something newer than
 * what set their status. { ok: true, moved, unread } or { ok: false, error } when GitHub could not be read at all.
 * @param {string} name
 * @returns {Promise<{ ok: true, moved: Array<{ step: string, status: string }>, unread: string[] } | { ok: false, error: string }>}
 */
function checkPrs(name) {
  // one check of a project at a time: a press while one runs gets that check's answer
  const running = checking.get(name);
  if (running) return running;
  const p = checkOnce(name).finally(() => { checking.delete(name); });
  checking.set(name, p);
  return p;
}
/** @type {Map<string, ReturnType<typeof checkOnce>>} */
const checking = new Map();
/**
 * @param {string} name
 * @returns {Promise<{ ok: true, moved: Array<{ step: string, status: string }>, unread: string[] } | { ok: false, error: string }>}
 */
async function checkOnce(name) {
  const read = await refreshPrs(name);
  if (!read.ok) return { ok: false, error: read.error || 'The pull requests could not be read.' };
  const settings = settingsOf(name);
  const held = prsOf(name);
  const listBegan = entryOf(name).began;
  const repos = Object.values(held);
  const noList = repos.length > 0 && repos.every((r) => r.status !== 'ok');
  const { plan } = await readRecord(name, env);
  /** @type {Map<string, import('./types.js').Pr>} */
  const listed = new Map();
  for (const r of repos) if (r.status === 'ok') for (const p of r.items) listed.set(seenKey(p), p);
  /** @type {Map<string, { repo: string, number: number }>} */
  const wanted = new Map();
  for (const st of plan.steps) for (const p of stepPrs(st)) if (!wanted.has(seenKey(p))) wanted.set(seenKey(p), p);
  /** @type {import('./types.js').PrView[]} */
  const views = [];
  /** @type {string[]} */
  const unread = [];
  /** @type {Map<string, string>} when each pull request's own read began */
  const readAt = new Map();
  /** reads one pull request on its own, noting when the read began; null when it could not be read
   * @param {{ repo: string, number: number }} p
   * @returns {Promise<import('./types.js').PrView | null>} */
  const readOne = async (p) => {
    const began = new Date().toISOString();
    const got = await fetchPrView(p.repo, p.number).catch((e) => ({ ok: /** @type {const} */ (false), message: messageOf(e) }));
    if (!got.ok) return null;
    readAt.set(seenKey(p), began);
    return got.view;
  };
  await Promise.all([...wanted].map(async ([key, p]) => {
    const item = listed.get(key);
    // one the read lists as merged or closed needs no more: its state and time are in the list
    if (item && item.state !== 'open') {
      views.push({ repo: p.repo, number: p.number, state: item.state, draft: item.draft, opened: item.opened, closed: item.closed, merged: item.merged, head: '', headAt: null, reviews: [], summary: null, checks: item.checks, review: item.review });
      if (listBegan) readAt.set(key, listBegan);
      return;
    }
    const got = await readOne(p);
    if (got) views.push(got); else unread.push(`${p.repo}#${p.number}`);
  }));
  // GitHub could not be read at all (signed out, gh missing): nothing moves, and the answer says why. A pull request
  // read on its own (one in a repository the project does not list, say) still counts
  if (noList && !views.length) return { ok: false, error: repos.find((r) => r.message)?.message || 'GitHub could not be read.' };
  // a pull request read before the hub last noted it (a refresh landed while this check read GitHub) is older than
  // what the hub knows: it is read once more on its own. One merged or closed in the list is timed by when that list
  // read began. Still older after that, it is left out and named, and its step waits for the next press
  /** @param {import('./types.js').PrView} v @param {import('./types.js').Seen} had */
  const stale = (v, had) => { const b = readAt.get(seenKey(v)); return !!b && isNewer(had[seenKey(v)], b); };
  let had = readSeen(name, env);
  const again = views.filter((v) => stale(v, had));
  if (again.length) {
    const reread = await Promise.all(again.map(async (v) => {
      const got = await readOne({ repo: v.repo, number: v.number });
      if (!got) unread.push(`${v.repo}#${v.number}`);
      return got;
    }));
    const done = new Set(again);
    views.splice(0, views.length, ...views.filter((v) => !done.has(v)), ...reread.filter((v) => v !== null));
    had = readSeen(name, env);
  }
  /** @type {import('./types.js').PrView[]} */
  const fresh = [];
  for (const v of views) if (stale(v, had)) unread.push(`${v.repo}#${v.number}`); else fresh.push(v);
  unread.sort();
  const seen = noteSeen(had, fresh, new Date().toISOString());
  writeSeen(name, seen, env);
  // worked out on the plan as it is at the write, so a status logged while GitHub was being read is weighed too
  const r = await applyMoves(name, (now) => planMoves({ plan: now, views: fresh, seen, timeZone: settings.timeZone || 'America/Chicago', unread }), env);
  if (!r.ok) return { ok: false, error: r.problems.join(' ') };
  const moved = r.moved.map((m) => ({ step: m.step, status: m.status }));
  if (moved.length) { const st = streams.get(name); if (st) changed(st, name); }
  return { ok: true, moved, unread };
}

/**
 * @param {string} name
 * @returns {Promise<Payload>}
 */
const payloadFor = async (name) => {
  const settings = settingsOf(name);
  // read before the plan: a reorder between the two reads makes it older than the plan, never newer (step t53)
  const orderAt = orderSetAt(name, env);
  const computed = await computeProject(name, { map: mapFor(settings.root), prs: prsOf(name), documents: listDocuments(name, settings), docs: docReader(name, settings) }, env);
  // whether the map is there: the empty page reloads into the map page once it is; and its page's stamp: the map
  // page reloads when it changes (a tab hidden long enough has no stream to hear the map event on)
  return { ...computed, map: hasMap(settings.root), mapStamp: mapStamp(settings.root), orderAt };
};

// ---------- documents: the project's reports (in its state folder) and its own docs (<root>/docs/**/*.md) ----------
/**
 * Where a project's documents are: its reports folder, <project state>/reports/ (hub.json names no other), its shared
 * copies, <project state>/shared/, and its root.
 * @param {string} name
 * @param {Settings} settings
 * @returns {DocPlaces}
 */
const docPlaces = (name, settings) => ({ reportsDir: path.join(projectDir(name, env), 'reports'), root: typeof settings.root === 'string' ? settings.root : null, sharedDir: path.join(projectDir(name, env), 'shared') });

/**
 * Reads a project's Markdown documents for the record (offering a document's decisions, a pick on one): the whole
 * text and its title, or null for an id that names no Markdown document there, or one larger than the hub serves.
 * @param {string} name
 * @param {Settings} settings
 * @returns {DocReader}
 */
const docReader = (name, settings) => {
  const where = docPlaces(name, settings);
  return {
    read: (id) => {
      const found = resolveDocument(where, id);
      if (!found || found.kind !== 'md') return null;
      const text = readDocument(found.file);
      if (text === null) return null;
      const open = openMarkdown(where, id);
      return { text, title: open ? open.title : found.name };
    },
  };
};

/**
 * The document id a session names: an id as the Document column has it (r:<file>, d:<path>; a shared copy is for reading,
 * so s:<file> is not one), docs/<path> for one
 * of the project's own documents, a report's file name, or a report's full path inside the reports folder.
 * @param {DocPlaces} where
 * @param {unknown} given
 * @returns {unknown}
 */
const docIdFor = (where, given) => {
  if (typeof given !== 'string' || !given) return given;
  if (given.startsWith('r:') || given.startsWith('d:')) return given;
  if (given.startsWith('docs/')) return 'd:' + given.slice(5);
  if (path.isAbsolute(given)) return path.dirname(given) === where.reportsDir ? 'r:' + path.basename(given) : given;
  return 'r:' + given;
};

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
 * opens (docs/<path> in the project, or a report's or shared copy's full path).
 * @param {string} name
 * @param {Settings} settings
 * @returns {DocListed[]}
 */
function listDocuments(name, settings) {
  const where = docPlaces(name, settings);
  return indexDocuments(where).map((d) => ({ ...metaOf(d), key: docKeyOf(name, d.id), path: d.source === 'report' ? path.join(where.reportsDir, d.file) : d.source === 'shared' ? path.join(where.sharedDir, d.file) : d.file }));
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

/** Prints on their way, by project and document, so two asks for the same report share one. @type {Map<string, Promise<PdfResult>>} */
const printing = new Map();

// GET .../documents: every document with its text, for the page's search. GET .../documents/<id>: one document,
// Markdown as { title, markdown } (its header left out), an HTML report as its own page, or with as=pdf as a PDF to
// download (hub/lib/pdf.mjs). An id that names nothing inside the reports folder or <root>/docs/ is a 404.
/**
 * @param {ServerResponse} res
 * @param {string} name
 * @param {string | undefined} rawId
 * @param {string | null} key the document's key from the address, when the request had no token in its header
 * @param {string | null} [as] 'pdf' for an HTML report printed as a PDF to download (as=pdf in the address)
 * @returns {Promise<void>}
 */
async function documentsRoute(res, name, rawId, key, as = null) {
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
  if (as !== null) {
    if (as !== 'pdf') return json(res, 400, { error: 'A report can be had as its page or as a PDF (as=pdf), nothing else.' });
    if (found.kind !== 'html' || id === null) return json(res, 400, { error: 'Only an HTML report can be downloaded as a PDF.' });
  }
  if (found.kind === 'md') {
    // the title and the header's end as the index found them (cached), not parsed again here
    /** @type {MarkdownDocAnswer | null} */
    const answer = openMarkdown(where, id);
    if (!answer || id === null) return json(res, 404, { error: missing });
    // each decision block's state, so the page draws it without reading it (open, settled, changed, …)
    // read from the Markdown answered, so each view's line is the line the page draws
    if (/^ {0,3}(`{3,}|~{3,})[ \t]*decision\b/m.test(answer.markdown)) {
      try {
        const { choices, plan } = await readRecord(name, env);
        answer.decisions = decisionViews(answer.markdown, id, choices, plan.rulings);
      } catch { /* drawn as text, as a document with no record is */ }
    }
    return json(res, 200, answer);
  }
  const content = readDocument(found.file);
  if (content === null) return json(res, 404, { error: missing });
  const html = reportPage(content);
  if (as === 'pdf' && id !== null) {
    // printed under the same policy and sandbox as the page in the hub's frame (hub/lib/pdf.mjs); two asks for the
    // same report at once share one print
    const at = name + '\0' + id;
    let making = printing.get(at);
    if (!making) {
      making = makePdf(html, { policy: `${policyFor(html, 'export')}; sandbox allow-scripts` });
      printing.set(at, making);
      const mine = making;
      // makePdf never rejects; the catch keeps a surprise from ever ending the hub
      making.finally(() => { if (printing.get(at) === mine) printing.delete(at); }).catch(() => {});
    }
    const made = await making;
    if (!made.ok) return json(res, made.status, { error: made.error });
    res.writeHead(200, {
      'Content-Type': 'application/pdf', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `attachment; filename="${pdfName(id)}"`, 'Content-Length': made.pdf.length,
    });
    res.end(made.pdf);
    return;
  }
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
// The stream carries the plan: a fresh payload whenever the project's record or map changes. When the map's
// graph.json or index.html was written, a map event follows the plan, and the map page reloads (in place of the
// map server's own live reload, so each page holds one stream: a browser opens only a few connections at a time
// to one address).
/** @type {Map<string, Stream>} */
const streams = new Map(); // name -> { clients: Set<res>, dir, reports, graph, timer, mapFiles }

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

// The map folder, for graph.json and index.html (a map is there once both are: the page is written last), or
// (while the folder does not exist) the project's folder, for the map folder's making. The build may replace
// the files, so the watch is set again after every change.
const MAP_FILES = ['graph.json', 'index.html'];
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
  const dir = path.dirname(graphFile(root));
  /** @type {Array<[string, string[]]>} */
  const chain = [[dir, MAP_FILES], [root, [MAP_DIR]]];
  for (const [target, children] of chain) {
    if (!fs.existsSync(target)) continue;
    const inMap = target === dir;
    s.graph = watch(target, (_ev, f) => {
      if (f && !children.includes(String(f))) return;
      // a change named in the map folder is a rebuilt map (one with no name could be anything: the plan only)
      if (inMap && f) s.mapFiles.add(String(f));
      changed(s, name);
    });
    if (s.graph) return;
  }
}

/**
 * @param {Stream} s
 * @param {string} name
 */
async function flush(s, name) {
  const files = [...s.mapFiles].sort();
  s.mapFiles.clear();
  if (!s.clients.size) return;
  armDir(s, name);
  armGraph(s, name);
  let payload;
  try { payload = await payloadFor(name); } catch (e) {
    for (const res of s.clients) send(res, 'problem', { error: messageOf(e) });
    payload = null;
  }
  if (payload) for (const res of s.clients) send(res, 'plan', payload);
  if (files.length) for (const res of s.clients) send(res, 'map', { files });
}

/**
 * @param {IncomingMessage} req
 * @param {ServerResponse} res
 * @param {string} name
 * @returns {Promise<void>}
 */
async function openStream(req, res, name) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
  res.write('retry: 1000\n\n');
  const have = streams.get(name);
  /** @type {Stream} */
  const s = have || { clients: new Set(), dir: null, reports: null, graph: null, timer: null, mapFiles: new Set() };
  if (!have) {
    streams.set(name, s);
    armDir(s, name);
    armGraph(s, name);
    // the first page of a project reads its pull requests, unless they were read a moment ago
    const entry = pulls.get(name);
    const read = !entry || (!entry.running && Date.now() - entry.at > PR_FRESH) ? refreshPrs(name) : entry.running || Promise.resolve();
    // and its cards at once, after that read, then every minute while a page is open (step t55)
    read.catch(() => {}).then(() => watchOnce(name));
  }
  s.clients.add(res);
  req.on('close', () => {
    s.clients.delete(res);
    if (!s.clients.size && streams.get(name) === s) {
      clearTimeout(s.timer ?? undefined); closeQuiet(s.dir); closeQuiet(s.reports); closeQuiet(s.graph); streams.delete(name);
    }
  });
  try { send(res, 'plan', await payloadFor(name)); } catch (e) { send(res, 'problem', { error: messageOf(e) }); }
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
// a shared copy's body: its text (at most SERVE_CAP bytes) as JSON, room for quotes, backslashes and line ends escaped
// (a text mostly of control characters, six bytes each when escaped, can go past it and is refused with 413)
const SHARE_BODY = 2 * SERVE_CAP + 64 * 1024;

/**
 * Keeps or takes away a shared copy (POST .../shared). Its repository must be one of the project's: the one there
 * is when it has one, else the one named. A project with none cannot share: nothing would ever remove the copy.
 * @param {string} name
 * @param {Body} b
 * @param {Settings} settings
 * @returns {import('./types.js').ShareResult}
 */
function shareWrite(name, b, settings) {
  /** @param {string} words @returns {WriteRefusal} */
  const bad = (words) => ({ ok: false, status: 400, problems: [words] });
  /** @param {string} words @returns {WriteRefusal} */
  const refused = (words) => ({ ok: false, problems: [words] });
  const source = b.source;
  if (typeof source !== 'string' || !source || source.length > 1024 || /[\u0000-\u001f\\]/.test(source) || source.startsWith('/') || /^[A-Za-z]:/.test(source)
    || source.split('/').some((x) => !x || x === '.' || x === '..')) return bad('The source must be the file\'s path in its repository, such as docs/specs/2026-12-09-thing-design.md.');
  // by the name's own extension: docs/.md has none
  const ext = path.posix.extname(source);
  if (ext !== '.md' && ext !== '.html') return bad('A shared copy is a .md or .html file.');
  if (!Number.isInteger(b.number) || /** @type {number} */ (b.number) < 1) return bad('Give the pull request\'s number: the copy goes when that pull request is merged or closed.');
  if (b.step !== undefined && (typeof b.step !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(b.step))) return bad('The step must be a step id, such as t4.');
  if (b.repo !== undefined && typeof b.repo !== 'string') return bad('The repository must be owner/name.');
  if (b.remove !== true && typeof b.text !== 'string') return bad('Send the document\'s text.');
  if (typeof b.text === 'string' && Buffer.byteLength(b.text, 'utf8') > SERVE_CAP) return bad('A shared copy may be at most 5 MiB.');
  const dir = path.join(projectDir(name, env), 'shared');
  const number = /** @type {number} */ (b.number);
  if (b.remove === true) {
    // found by what was shared, so a copy of a repository no longer the project's can still be taken away
    const given = typeof b.repo === 'string' ? b.repo.toLowerCase() : null;
    const found = readShares(dir).filter((x) => x.source === source && x.number === number && (given === null || x.repo.toLowerCase() === given));
    if (!found.length) return refused(`There is no shared copy of ${source} for pull request ${number}.`);
    if (found.length > 1) return refused(`${source} is shared for pull request ${number} of more than one repository: say which with --repo (one of ${found.map((x) => x.repo).join(', ')}).`);
    dropShare(dir, found[0]);
    notify(name);
    return { ok: true };
  }
  const names = repoNames(settings);
  if (!names.length) return refused('This project has no repository, so nothing would ever remove a shared copy: add its repository in the project\'s settings first.');
  let repo = names[0];
  if (typeof b.repo === 'string') {
    const given = b.repo.toLowerCase();
    const named = names.find((n) => n.toLowerCase() === given);
    if (!named) return refused(`${b.repo} is not one of the project's repositories (${names.join(', ')}).`);
    repo = named;
  } else if (names.length > 1) return refused(`The project has more than one repository: say which with --repo (one of ${names.join(', ')}).`);
  // a pull request already read merged or closed would have its copy removed at the next read, without a word
  const held = prsOf(name)[repo];
  const settled = held && held.status === 'ok' ? held.items.find((p) => p.number === number && (p.state === 'merged' || p.state === 'closed')) : null;
  if (settled) return refused(`Pull request ${number} is already ${settled.state}, so its copy would be removed at once: share a document of an open pull request.`);
  const share = putShare(dir, { source, repo, number, step: typeof b.step === 'string' ? b.step : null, text: /** @type {string} */ (b.text) });
  notify(name);
  return { ok: true, share, id: 's:' + share.file };
}

/**
 * Open pages of the project get a fresh payload (the shared folder is not watched).
 * @param {string} name
 */
const notify = (name) => { const s = streams.get(name); if (s) changed(s, name); };
// Anyone with the token may propose and log a status. Only the page (it holds the page key) may rule.
// Each record function checks every field of the body it is given; the casts below say which body each one takes.
/** @type {Record<string, { page: boolean, limit?: number, run: (name: string, b: Body, settings: Settings) => Promise<WriteResult> | WriteResult }>} */
const WRITES = {
  questions: { page: false, run: (name, b) => askQuestion(name, { question: b.question, recommendation: b.recommendation, changes: b.changes, by: b.by, noTouches: b.noTouches }, env) },
  // a decision between options: the page picks one (or none), and a picked option with changes becomes an approval
  // a document's decision blocks are offered as choices ({ document }), each its own
  choices: { page: false, run: (name, b, settings) => (b.document === undefined
    ? choose(name, { question: b.question, options: b.options, by: b.by, noTouches: b.noTouches }, env)
    : offerFrom(name, b, settings)) },
  'choices/pick': { page: true, run: (name, b, settings) => pick(name, { id: b.id, option: b.option, note: b.note }, env, docReader(name, settings)) },
  'choices/none': { page: true, run: (name, b, settings) => noneOfThese(name, { id: b.id, note: b.note }, env, docReader(name, settings)) },
  status: { page: false, run: (name, b) => setStatus(name, /** @type {Partial<StatusBody>} */ ({ step: b.step, status: b.status, note: b.note, headline: b.headline }), env) },
  // a reading copy of a document on a branch, until its pull request is merged or closed (or taken away: remove)
  shared: { page: false, limit: SHARE_BODY, run: (name, b, settings) => shareWrite(name, b, settings) },
  // the goals' order (step t53): the owner's, so only the page sets it
  order: { page: true, run: (name, b) => setOrder(name, /** @type {Partial<OrderBody>} */ ({ goals: b.goals }), env) },
  // a title corrected with no approval (step t57); the owner's Undo is the page's alone
  rename: { page: false, run: (name, b) => renameItem(name, /** @type {Partial<RenameBody>} */ ({ id: b.id, title: b.title }), env) },
  hold: { page: false, run: (name, b) => holdStep(name, /** @type {Partial<HoldBody>} */ ({ step: b.step, on: b.on, reason: b.reason, off: b.off === true }), env) },
  'rename-undo': { page: true, run: (name, b) => undoRename(name, /** @type {Partial<RenameUndoBody>} */ ({ id: b.id }), env) },
  links: { page: false, run: (name, b) => setLink(name, /** @type {Partial<LinkBody>} */ ({ step: b.step, url: b.url, label: b.label, remove: b.remove === true }), env) },
  approve: { page: true, run: async (name, b, settings) => {
    const { plan } = await readRecord(name, env);
    const prs = prsByStep(plan, pullRequests(settings, prsOf(name), plan, settings.timeZone || 'America/Chicago'));
    return approve(name, /** @type {Partial<ApproveBody>} */ ({ id: b.id, note: b.note }), { map: loadMap(settings.root), prs }, env);
  } },
  decline: { page: true, run: async (name, b) => {
    // the question's words first: a decline drops it and records nothing in the plan
    let question = '';
    // whether it is truly declined: not when it already has its ruling (a question left beside it when the hub
    // stopped between the two writes, so declining only clears it). A decline is refused while the plan cannot be
    // read whole (record.mjs), and nothing is noted then either.
    let noted = false;
    try {
      const rec = await readRecord(name, env);
      const q = rec.questions.find((x) => x.id === b.id);
      question = q ? q.question : '';
      noted = !rec.planBad && !rec.plan.rulings.some((r) => r.questionId === b.id);
    } catch { noted = false; }
    const result = await decline(name, /** @type {Partial<DeclineBody>} */ ({ id: b.id }), env);
    // the paired session is told with its next message
    // the decline went through whatever happens to its note: a note that cannot be written (the disk refuses) leaves
    // the paired session to hear it from wait, which sees the question go
    if (result.ok && noted && typeof b.id === 'string') { try { await pairing.noteDeclined(name, { id: b.id, question }, env); } catch (e) { console.error(`The decline of ${b.id} in ${name} could not be noted for the paired session: ${messageOf(e)}`); } }
    return result;
  } },
  // a session takes back its own open question or choice, to ask a better one; nothing in the plan changes
  withdraw: { page: false, run: async (name, b) => {
    const id = typeof b.id === 'string' ? b.id : '';
    if (id.startsWith('c-')) return withdrawOpenChoice(name, id);
    // the note first, while the question is still open (the ruling read checks a ruling and the open question
    // before it): a wait that looks in between says Withdrawn, never Declined. Only a page decline at the same
    // moment can be read as Withdrawn for those milliseconds; nothing in the plan changes either way
    /** @type {import('./types.js').Question | undefined} */
    let q;
    // a record that cannot be read stops it: the question stays, to withdraw once it reads again
    try { q = (await readRecord(name, env)).questions.find((x) => x.id === id); } catch (e) { return { ok: false, problems: [`The record cannot be read, so nothing was withdrawn: ${messageOf(e)}`] }; }
    if (q) await pairing.noteWithdrawn(name, { id, question: String(q.question || '') }, env);
    /** @type {Awaited<ReturnType<typeof withdrawQuestion>>} */
    let r;
    // a withdrawal that fails (refused, or a write that throws) takes its note back
    try { r = await withdrawQuestion(name, { id }, env); } catch (e) {
      if (q) { try { await pairing.forgetWithdrawn(name, id, env); } catch (f) { console.error(`The note of the failed withdrawal of ${id} in ${name} could not be taken back: ${messageOf(f)}`); } }
      throw e;
    }
    if (!r.ok && q) await pairing.forgetWithdrawn(name, id, env);
    return r;
  } },
  undo: { page: true, run: (name, b) => undoLast(name, { ruling: typeof b.ruling === 'string' ? b.ruling : undefined }, env) },
  // read the project's pull requests from GitHub now; the answer comes once they are read
  refresh: { page: true, run: (name) => refreshPrs(name) },
  check: { page: true, run: (name) => checkPrs(name) },
  // the owner's own Claude Code session, through hub/pair.mjs's hooks (the token): it is paired when it starts (or,
  // started while the hub was down, when its status line or a message first shows it) and gets the briefing, its next typed message collects what the page armed, and the status line says what is armed
  'pair/start': { page: false, run: async (name, b) => {
    const started = await pairing.sessionStarted(name, /** @type {PairStartBody} */ ({ id: b.sessionId, source: b.source, pid: b.pid, remoteId: b.remoteId }), env);
    if (!started.ok) return { ...started, status: 400 };
    const brief = briefing(await payloadFor(name), CLONE, { reports: path.join(projectDir(name, env), 'reports') });
    const said = '\n\nSince the planner last told this session, the owner ruled:\n';
    // kept short: Claude Code shows a hook's context whole only up to 10,000 characters, and the briefing is up to
    // 9,000 (MAX_BRIEFING), so the rulings get what is left, at most 3,000; those left out come with the next message
    // the briefing gives the goals in the owner's order, so a reorder before it is not told again
    const told = await toldSince(name, started.since, Math.min(3000, 9900 - brief.length - said.length));
    const heard = told.lines.length ? `${said}${told.lines.join('\n\n')}` : '';
    // heard moves once the hook says it printed this (pair/heard)
    return { ok: true, briefing: brief + heard, heardUpTo: told.upTo };
  } },
  'pair/collect': { page: false, run: async (name, b) => {
    const c = await pairing.collect(name, { id: String(b.sessionId ?? ''), prompt: String(b.prompt ?? ''), pid: typeof b.pid === 'number' ? b.pid : null }, env);
    // the armed items share the hook's 10,000 characters with the rulings
    const room = 6000 - c.items.join('\n').length;
    const told = room > 500 ? await toldSince(name, c.since, room, c.orderSince || null) : { lines: [], upTo: null, orderAt: null };
    return { ok: true, items: c.items, ticket: c.ticket, heard: told.lines, heardUpTo: told.upTo, heardOrderAt: told.orderAt };
  } },
  // the hook printed the rulings it was given: the session has heard up to there (never later than now)
  'pair/heard': { page: false, run: async (name, b) => {
    /** a moment the hub gave, never later than cap (now); null when not given
     * @param {unknown} v @param {number} [cap] */
    const moment = (v, cap = Date.now()) => {
      if (typeof v !== 'string') return null;
      const t = Date.parse(v);
      return Number.isNaN(t) || new Date(t).toISOString() !== v ? undefined : new Date(Math.min(t, cap)).toISOString();
    };
    const upTo = moment(b.upTo);
    // a reorder's stamp always moves forward, so after the clock steps back it can be ahead of now: the stamp the hub
    // issued is the cap, never later
    const issued = orderSetAt(name, env);
    const orderAt = moment(b.orderAt, Math.max(Date.now(), issued ? Date.parse(issued) : 0));
    if (upTo === undefined || orderAt === undefined || (!upTo && !orderAt)) return { ok: false, status: 400, problems: ['pair/heard needs the moment it was given (heardUpTo, or heardOrderAt).'] };
    const r = await pairing.markHeard(name, { id: String(b.sessionId ?? ''), upTo, orderAt }, env);
    if (r.ok) await skipWaitedIn(name);
    return r;
  } },
  // propose.mjs wait printed this question's ruling or decline: the hook leaves it out of what it tells
  'pair/waited': { page: false, run: async (name, b) => {
    const id = typeof b.question === 'string' ? b.question : '';
    if (!/^[qc]-[a-z0-9]{1,40}(?:-[0-9]{1,6})?$/.test(id)) return { ok: false, status: 400, problems: ['pair/waited needs the question or choice id wait printed.'] };
    const noted = await pairing.noteWaited(name, { id }, env);
    if (noted.ok) await skipWaitedIn(name);
    return noted;
  } },
  'pair/confirm': { page: false, run: (name, b) => pairing.confirm(name, { ticket: String(b.ticket ?? ''), prompt: String(b.prompt ?? '') }, env) },
  'pair/line': { page: false, run: async (name, b) => {
    const id = String(b.sessionId ?? '');
    await pairing.noteSeen(name, { id, pid: typeof b.pid === 'number' ? b.pid : null }, env);
    if (typeof b.remoteId === 'string') await pairing.noteRemote(name, { id, remoteId: b.remoteId }, env);
    /** @type {import('./types.js').Ruling[]} */
    let rulings = [];
    // the record is read only for the paired session, whose line names a ruling it has not heard
    const v = pairing.readPairing(name, env);
    if (v.paired && v.paired.id === id) { try { rulings = (await readRecord(name, env)).plan.rulings; } catch { rulings = []; } }
    return { ok: true, line: pairing.statusLine(name, { id, rulings }, env) };
  } },
  // only the page stages, arms and picks: the session can never arm what goes with its own next message
  'pair/pick': { page: true, run: (name, b) => pairing.pick(name, { id: String(b.sessionId ?? '') }, env) },
  'staged/add': { page: true, run: (name, b) => pairing.stage(name, /** @type {StagedSelection} */ ({ kind: b.kind, id: String(b.id ?? ''), label: typeof b.label === 'string' ? b.label : undefined }), env) },
  'staged/remove': { page: true, run: (name, b) => pairing.unstage(name, { ref: String(b.ref ?? '') }, env) },
  'staged/send': { page: true, run: (name, b) => pairing.send(name, { refs: Array.isArray(b.refs) ? b.refs.map(String) : [] }, env) },
  'staged/cancel': { page: true, run: (name) => pairing.cancel(name, env) },
  'staged/clear': { page: true, run: (name) => pairing.clearSent(name, env) },
  // the hub's own preferences, the same on every project: changed through any project's page, sent to every open one
  preferences: { page: true, run: (_name, b) => {
    const r = writePreferences(b, env);
    if (r.ok) for (const [n, s] of streams) changed(s, n);
    return r;
  } },
};

/**
 * @param {IncomingMessage} req
 * @param {number} [limit] bytes
 * @returns {Promise<string>}
 */
function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    /** @type {Buffer[]} */
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { if (size - c.length <= limit) reject(Object.assign(new Error(`That request is too large (the limit is ${Math.round(limit / (1024 * 1024))} MB).`), { status: 413 })); chunks.length = 0; return; }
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
 * @param {number} [limit] bytes
 * @returns {Promise<Body | null>}
 */
async function jsonBody(req, res, limit = MAX_BODY) {
  if (!/^application\/json\s*(;|$)/i.test(String(req.headers['content-type'] || ''))) { json(res, 400, { error: 'Send the request as JSON (Content-Type: application/json).' }); return null; }
  let body;
  try {
    const raw = await readBody(req, limit);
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
 * Offers a document's decisions, and notes each choice the offer withdrew (a changed block offered again, a block
 * gone), so a session waiting on one hears it was withdrawn.
 * @param {string} name
 * @param {Body} b
 * @param {Settings} settings
 * @returns {Promise<OfferResult>}
 */
async function offerFrom(name, b, settings) {
  if (b.options !== undefined || b.question !== undefined) return { ok: false, status: 400, problems: ['Offer a --document, or give a --question and --options: not both.'] };
  const before = (await readRecord(name, env)).choices;
  const r = await offerDocument(name, { document: docIdFor(docPlaces(name, settings), b.document), by: b.by }, docReader(name, settings), env);
  if (!r.ok) return r;
  for (const l of r.lines) {
    const gone = l.outcome === 'withdrawn' ? l.id : l.outcome === 'again' ? l.replaced : undefined;
    const c = gone ? before.find((x) => x.id === gone) : undefined;
    if (gone && c) await pairing.noteWithdrawn(name, { id: gone, question: String(c.question || '') }, env);
  }
  return r;
}

/**
 * A session withdraws its own open choice: the note first, as for a question, so wait says Withdrawn.
 * @param {string} name
 * @param {string} id
 * @returns {Promise<WriteResult>}
 */
async function withdrawOpenChoice(name, id) {
  /** @type {import('./types.js').Choice | undefined} */
  let c;
  try { c = (await readRecord(name, env)).choices.find((x) => x.id === id); } catch (e) { return { ok: false, problems: [`The record cannot be read, so nothing was withdrawn: ${messageOf(e)}`] }; }
  if (c) await pairing.noteWithdrawn(name, { id, question: String(c.question || '') }, env);
  /** @type {Awaited<ReturnType<typeof withdrawChoice>>} */
  let r;
  try { r = await withdrawChoice(name, { id }, env); } catch (e) {
    if (c) { try { await pairing.forgetWithdrawn(name, id, env); } catch (f) { console.error(`The note of the failed withdrawal of ${id} in ${name} could not be taken back: ${messageOf(f)}`); } }
    throw e;
  }
  if (!r.ok && c) await pairing.forgetWithdrawn(name, id, env);
  return r;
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
  const body = await jsonBody(req, res, w.limit || MAX_BODY);
  if (!body) return;
  /** @type {WriteResult} */
  let result;
  try { result = await w.run(name, body, settingsOf(name)); } catch (e) { return json(res, 500, { error: messageOf(e) }); }
  // a request the hub cannot act on as sent is a 400; one refused in the project's present state, a 409
  if (result && !result.ok && result.status === 400) { const { status, ...rest } = result; return json(res, 400, rest); }
  return json(res, result && result.ok ? 200 : 409, result);
}

// GET .../ruling?question=<id>, for propose.mjs wait: { state: 'open' } while the question waits, { state: 'approved',
// ruling } once the page approved it, { state: 'declined', declined } for a decline in the last day (the pairing's
// note; the plan records nothing for a decline), { state: 'withdrawn', withdrawn } for a question a session took
// back in the last day, { state: 'gone' } otherwise. For a choice (c-…): open, then { state: 'picked', ruling } or
// { state: 'none', ruling } once the page settled it, or withdrawn. A 500 when the record cannot be read
// whole and none of those is certain: wait asks again.
/**
 * @param {ServerResponse} res
 * @param {string} name
 * @param {string} id
 * @returns {Promise<void>}
 */
async function rulingRoute(res, name, id) {
  let rec;
  try { rec = await readRecord(name, env); } catch (e) { return json(res, 500, { error: messageOf(e) }); }
  // a ruling first: a question still listed beside it (the hub stopped between the two writes) is approved
  const ruling = id ? rec.plan.rulings.find((r) => r.questionId === id) : undefined;
  // a choice's ruling is its pick, or None of these
  if (ruling) return json(res, 200, { state: ruling.choice ? (ruling.choice.picked === null ? 'none' : 'picked') : 'approved', ruling });
  if (id && (rec.questions.some((q) => q.id === id) || rec.choices.some((c) => c.id === id))) return json(res, 200, { state: 'open' });
  const declined = id ? pairing.declinedOf(name, id, env) : null;
  if (declined) return json(res, 200, { state: 'declined', declined });
  const withdrawn = id ? pairing.withdrawnOf(name, id, env) : null;
  if (withdrawn) return json(res, 200, { state: 'withdrawn', withdrawn });
  // unsure only when a ruling or the open question could be there unseen: the plan or the question file cannot be
  // read whole. Then it says so, never "gone", which wait would take for a decline. A bad entry beside the
  // questions is not that: it stays, and would keep wait asking all day
  if (rec.planBad || rec.questionsBad || rec.choicesBad) return json(res, 500, { error: rec.problems.join(' ') });
  return json(res, 200, { state: 'gone' });
}

/**
 * What was ruled since a session last heard (since), with the declines since then: oldest first, a block of lines
 * each, kept within budget characters, and upTo, the moment of the last one told. The session has heard up to
 * there only once its hook says it printed them (pair/heard): one not told yet (still being written, past the
 * budget, or in an answer that was lost) comes next time. Nothing when since is null, or when the plan cannot be
 * read whole (then nothing moves, and it is all told once it can).
 * @param {string} name
 * @param {string | null} since
 * @param {number} budget
 * @param {string | null} [orderSince] a reorder of the goals after this is told too (null for the briefing, which gives the order itself)
 * @returns {Promise<{ lines: string[], upTo: string | null, orderAt: string | null }>}
 */
async function toldSince(name, since, budget, orderSince = null) {
  const none = { lines: [], upTo: null, orderAt: null };
  if (!since) return none;
  // the order's stamp is read before the plan: a reorder between the two reads makes it older than the goals listed,
  // so the new order is told next time, never marked told with the old goals
  const at = orderSetAt(name, env);
  /** @type {import('./types.js').RecordRead} */
  let rec;
  try { rec = await readRecord(name, env); } catch { return none; }
  if (rec.planBad) return none;
  // the declines read after the record, so a decline made meanwhile is told too, never skipped
  // a ruling or decline wait already printed to the session is left out; the others are told
  const waited = pairing.waitedIds(name, env);
  const rulings = rec.plan.rulings.filter((r) => !(r.questionId && waited.has(r.questionId)));
  // the renames the owner undid (step t57) are told with them, read after the record as the declines are
  const t = toldLines(rulings, pairing.declinedAfter(name, since, env).filter((d) => !waited.has(d.id)), since, budget - 80, renamesUndoneAfter(name, since, env));
  const more = t.more ? [`(${t.more} more ${t.more === 1 ? 'ruling comes' : 'rulings come'} with the owner's next message.)`] : [];
  // the owner set the goals' order since the session was last told it (step t53): one line with the order as it is
  // now, marked apart from the rulings (orderAt), so neither can move the other past what was not told
  const told = !!(orderSince && at && at > orderSince);
  const reorder = told ? [`The owner reordered the goals (the first comes first): ${rec.plan.goals.map((g) => `${g.id} ${String(g.title || g.id).slice(0, 60)}`).join(', ')}`.slice(0, 800)] : [];
  return { lines: [...t.lines, ...more, ...reorder], upTo: t.upTo, orderAt: told ? at : null };
}

/**
 * Heard moves past the rulings wait printed (pairing.skipWaited). Nothing moves when the plan cannot be read whole.
 * @param {string} name
 */
async function skipWaitedIn(name) {
  /** @type {import('./types.js').RecordRead} */
  let rec;
  try { rec = await readRecord(name, env); } catch { return; }
  if (rec.planBad) return;
  // an undone rename (step t57) is never waited on: heard stops before one not told yet
  await pairing.skipWaited(name, [...rec.plan.rulings.map((r) => ({ id: r.questionId || '', at: r.at })), ...renamesUndoneAfter(name, '', env).map((u) => ({ id: '', at: u.at }))], env);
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
    const m = /^\/hub\/api\/projects(?:\/([^/]+)(?:\/([a-z-]+(?:\/[a-z-]+)?))?)?$/.exec(p);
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
      // a PDF by a key alone comes from a link followed by hand or from the hub's own page, never from another page
      // (a report in its sealed frame knows its own key and could ask for print after print)
      const site = String(req.headers['sec-fetch-site'] || '');
      if (header !== token && url.searchParams.get('as') === 'pdf' && site && site !== 'none' && site !== 'same-origin') {
        return json(res, 403, { error: 'A report\'s PDF opens by its key only from a link you follow yourself.' });
      }
    } else {
      if (inKey !== null) return json(res, 403, { error: 'A document\'s key opens only that document.' });
      const given = header || (events ? inToken : null);
      if (given !== token) return json(res, 403, { error: 'This needs the hub\'s token.' });
    }
    if (dm) {
      if (req.method !== 'GET') return json(res, 405, { error: 'Only reading is possible at this address.' });
      if (!projectExists(dm[1])) return json(res, 404, { error: noProject(dm[1]) });
      return documentsRoute(res, dm[1], dm[2], oneDoc && header !== token ? inKey : null, oneDoc ? url.searchParams.get('as') : null);
    }
    if (p === '/hub/api/folders') {
      if (req.method !== 'GET') return json(res, 405, { error: 'Only reading is possible at this address.' });
      return json(res, 200, listFolders(env));
    }
    if (!m) return json(res, 404, { error: 'The hub has nothing at this address.' });
    if (m[2] === 'strip' && m[1]) {
      if (req.method !== 'GET') return json(res, 405, { error: 'Only reading is possible at this address.' });
      if (!projectExists(m[1])) return json(res, 404, { error: noProject(m[1]) });
      return stripRoute(res, m[1], url);
    }
    if (m[2] === 'ruling' && m[1]) {
      if (req.method !== 'GET') return json(res, 405, { error: 'Only reading is possible at this address.' });
      if (!projectExists(m[1])) return json(res, 404, { error: noProject(m[1]) });
      return rulingRoute(res, m[1], String(url.searchParams.get('question') || ''));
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
    if (pm[2] === '/' || pm[2] === '/index.html') return page(res, emptyPage(name, root));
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
// Two hubs on one record would each keep their own write queue and page key. The first takes hub.lock (made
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
  await stopAll();
  process.exit(0);
}

server.on('listening', () => {
  const u = `http://127.0.0.1:${port}`;
  const startedAt = new Date().toISOString();
  /** @type {HubLock} */
  const lock = { pid: process.pid, url: u, startedAt };
  writeJsonAtomic(LOCK_FILE, lock);
  writeJsonAtomic(SERVER_FILE, { pid: process.pid, port, url: u, token, startedAt });
  process.on('exit', () => { stopGh(); stopAllNow(); forget(); });
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, leave);
  console.log(`Hub: ${u}`);
  // pull requests: read once now, without holding up the start, then every 15 minutes; steps move only when the
  // page's Check the PRs asks (step t21)
  setTimeout(refreshAll, 0);
  setInterval(refreshAll, PR_EVERY).unref();
  setInterval(() => { for (const [name, s] of streams) if (s.clients.size) watchOnce(name); }, WATCH_EVERY).unref();
  if (!has('no-open')) {
    /** @type {[string, string[]]} */
    const opener = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', u]] : process.platform === 'darwin' ? ['open', [u]] : ['xdg-open', [u]];
    try { const c = spawn(opener[0], opener[1], { stdio: 'ignore', detached: true }); c.on('error', () => {}); c.unref(); } catch { /* no browser to open */ }
  }
});
