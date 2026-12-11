// @ts-check
// Pull requests from GitHub, through GitHub's own command line tool (gh) and only to read: gh is started for
// `pr list`, `pr view` or `auth status`, never anything that writes. gh is the program in programs.mjs, started
// with spawn and an argument array, never through a shell; a repository reaches it only after it is checked to
// be a plain owner/name. Nothing here throws for gh's sake: a missing, signed-out, failing or slow gh is a status.
import { spawn } from 'node:child_process';
import { PROGRAMS } from './programs.mjs';
/** @typedef {import('../types.js').Pr} Pr */
/** @typedef {import('../types.js').PrFetch} PrFetch */
/** @typedef {import('../types.js').Stack} Stack */
/** @typedef {import('../types.js').GhResult} GhResult */
/** @typedef {import('../types.js').Checks} Checks */
/** @typedef {import('../types.js').Review} Review */
/** @typedef {import('../types.js').PrView} PrView */
/** @typedef {import('../types.js').PrViewFetch} PrViewFetch */
/** @typedef {import('../types.js').CrReview} CrReview */
/** @typedef {import('../types.js').CrSummary} CrSummary */
/** @typedef {import('../types.js').CrComment} CrComment */
/** @typedef {import('../types.js').CrSeverity} CrSeverity */
/** @typedef {import('../types.js').CrVerdict} CrVerdict */
/** @typedef {import('../types.js').CrCommentsFetch} CrCommentsFetch */
/** @typedef {import('../types.js').Verdict} Verdict */

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const FIELDS = 'number,title,url,state,isDraft,createdAt,mergedAt,closedAt,headRefName,baseRefName,statusCheckRollup,reviewDecision,isCrossRepository,updatedAt';
const TIMEOUT = 30000;
/** How many pull requests one read asks for: 200 unless told, never more than 1000. */
export const DEFAULT_LIMIT = 200;
export const MAX_LIMIT = 1000;
const MAX_OUTPUT = 32 * 1024 * 1024;
/** The branch pull requests merge into to reach main (spec: main; the hub asks GitHub nothing more). Never a stack's base. */
export const DEFAULT_BRANCH = 'main';
// the gh commands that only read; anything else is refused before gh starts
const READ_ONLY = [['pr', 'list'], ['pr', 'view'], ['auth', 'status']];
/**
 * The one gh api call the hub makes (step t55, the owner's pick c-mxjgbgyo): a pull request's line comments, a GET
 * with no fields, through this filter only. Each comment comes as one JSON line; the body is cut to its first lines.
 */
export const CR_COMMENTS_JQ = '.[] | {login: .user.login, body: ((.body // "")[0:400]), commit: .original_commit_id, inReplyTo: .in_reply_to_id, created: .created_at} | @json';
/** @param {string[]} args @returns {boolean} exactly gh api repos/<owner>/<name>/pulls/<n>/comments --paginate --jq CR_COMMENTS_JQ */
function isCommentsRead(args) {
  if (args.length !== 5 || args[0] !== 'api' || args[2] !== '--paginate' || args[3] !== '--jq' || args[4] !== CR_COMMENTS_JQ) return false;
  const m = /^repos\/([^/]+\/[^/]+)\/pulls\/([1-9]\d{0,9})\/comments$/.exec(args[1]);
  return !!m && isRepoName(m[1]);
}

/**
 * isRepoName(repo): a GitHub owner/name, with neither part starting with "-" (gh would read it as an option).
 * @param {unknown} repo
 * @returns {repo is string}
 */
export const isRepoName = (repo) => typeof repo === 'string' && REPO_RE.test(repo) && !repo.split('/').some((part) => part.startsWith('-') || part === '.' || part === '..');

/**
 * sameRepo(a, b): GitHub names repositories whatever their capitals.
 * @param {unknown} a
 * @param {unknown} b
 * @returns {boolean}
 */
export const sameRepo = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();

/**
 * repoNames(settings) -> ['owner/name']: hub.json's repos, given as "owner/name" or as { path, github }, once each (capitals aside), as first written.
 * @param {Partial<Pick<import('../types.js').Settings, 'repos'>> | null | undefined} settings
 * @returns {string[]}
 */
export function repoNames(settings) {
  /** @type {string[]} */
  const out = [];
  const repos = settings && settings.repos;
  for (const r of Array.isArray(repos) ? repos : []) {
    const name = typeof r === 'string' ? r : r && typeof r === 'object' && typeof r.github === 'string' ? r.github : null;
    if (name && !out.some((x) => sameRepo(x, name))) out.push(name);
  }
  return out;
}

// the gh programs still running, so the hub can stop them when it stops
/** @type {Set<import('node:child_process').ChildProcess>} */
const running = new Set();
/**
 * stopGh(): stops every gh still running (when the hub stops).
 * @returns {void}
 */
export function stopGh() {
  for (const child of running) { try { child.kill('SIGKILL'); } catch { /* gone */ } }
  running.clear();
}

/**
 * runGh(args, { timeout }) -> Promise<{ ok: true, stdout, stderr } | { ok: false, missing?, timedOut?, code?, stderr?, error }>
 * Starts gh with args when they begin with one of the read-only commands. A timeout stops gh (SIGKILL).
 * @param {string[]} args
 * @param {{ timeout?: number }} [opts]
 * @returns {Promise<GhResult>}
 */
export function runGh(args, { timeout = TIMEOUT } = {}) {
  if (!Array.isArray(args) || args.some((x) => typeof x !== 'string') || !(READ_ONLY.some(([a, b]) => args[0] === a && args[1] === b) || isCommentsRead(args))) {
    return Promise.resolve({ ok: false, error: 'The hub only reads from GitHub (gh pr list, gh pr view, gh auth status, and a pull request\'s line comments).' });
  }
  if (!PROGRAMS.gh) return Promise.resolve({ ok: false, missing: true, error: 'gh is not installed' });
  let child;
  try {
    child = spawn(PROGRAMS.gh, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1', CLICOLOR: '0' },
    });
  } catch (e) {
    return Promise.resolve(spawnFailed(e));
  }
  return new Promise((resolve) => {
    running.add(child);
    /** @type {Buffer[]} */
    const out = [];
    /** @type {Buffer[]} */
    const err = [];
    let size = 0, done = false, timedOut = false;
    /** @param {GhResult} value */
    const finish = (value) => { running.delete(child); if (done) return; done = true; clearTimeout(timer); resolve(value); };
    const timer = setTimeout(() => { timedOut = true; try { child.kill('SIGKILL'); } catch { /* gone */ } }, timeout);
    child.stdout.on('data', (d) => { size += d.length; if (size <= MAX_OUTPUT) out.push(d); else { try { child.kill('SIGKILL'); } catch { /* gone */ } } });
    child.stderr.on('data', (d) => { if (err.length < 64) err.push(d); });
    child.on('error', (e) => finish(spawnFailed(e)));
    child.on('close', (code) => {
      const stdout = Buffer.concat(out).toString('utf8'), stderr = Buffer.concat(err).toString('utf8');
      if (timedOut) return finish({ ok: false, timedOut: true, stderr, error: `gh did not answer within ${Math.round(timeout / 1000)} seconds` });
      if (size > MAX_OUTPUT) return finish({ ok: false, stderr, error: 'gh answered with more than the hub reads' });
      if (code !== 0) return finish({ ok: false, code, stderr, error: firstLine(stderr) || `gh stopped with code ${code}` });
      finish({ ok: true, stdout, stderr });
    });
  });
}

/**
 * gh could not be started: missing when there is no such program.
 * @param {unknown} e
 * @returns {GhResult}
 */
function spawnFailed(e) {
  const err = /** @type {NodeJS.ErrnoException | null | undefined} */ (e);
  return err && err.code === 'ENOENT' ? { ok: false, missing: true, error: 'gh is not installed' } : { ok: false, error: String((err && err.message) || e) };
}

/** @param {unknown} text */
const firstLine = (text) => String(text || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
/** @param {unknown} stderr */
const signedOut = (stderr) => /gh auth login|not logged in|no oauth token|authentication required/i.test(String(stderr || ''));

// statusCheckRollup holds check runs (status, conclusion) and commit statuses (state)
const FAILING = new Set(['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE']);
const PASSING = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);
/**
 * One word for all of a pull request's checks.
 * @param {unknown} rollup
 * @returns {Checks}
 */
function checksOf(rollup) {
  /** @type {Array<{ state?: unknown, status?: unknown, conclusion?: unknown }>} */
  const list = Array.isArray(rollup) ? rollup.filter((c) => c && typeof c === 'object') : [];
  if (!list.length) return 'none';
  const results = list.map((c) => {
    if (typeof c.state === 'string' && c.conclusion === undefined) return c.state.toUpperCase();
    if (typeof c.status === 'string' && c.status.toUpperCase() !== 'COMPLETED') return 'PENDING';
    return typeof c.conclusion === 'string' && c.conclusion ? c.conclusion.toUpperCase() : 'PENDING';
  });
  if (results.some((r) => FAILING.has(r))) return 'failing';
  if (results.every((r) => PASSING.has(r))) return 'passing';
  return 'pending';
}
/** @type {Record<string, Review>} */
const REVIEW = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes requested', REVIEW_REQUIRED: 'waiting' };
/**
 * @param {unknown} decision
 * @returns {Review}
 */
const reviewOf = (decision) => (typeof decision === 'string' && Object.hasOwn(REVIEW, decision) ? REVIEW[decision] : 'none');
/** @param {unknown} v */
const str = (v) => (typeof v === 'string' ? v : '');
/**
 * @param {unknown} v
 * @returns {string | null}
 */
const when = (v) => (typeof v === 'string' && v && !Number.isNaN(Date.parse(v)) ? v : null);

/**
 * One item of gh's answer as a Pr.
 * @param {string} repo
 * @param {Record<string, unknown> & { number: number }} x
 * @returns {Pr}
 */
function toPr(repo, x) {
  const state = str(x.state).toUpperCase();
  const merged = state === 'MERGED' || !!when(x.mergedAt);
  return {
    repo,
    number: x.number,
    title: str(x.title),
    url: str(x.url),
    state: merged ? 'merged' : state === 'OPEN' ? 'open' : 'closed',
    draft: x.isDraft === true,
    opened: when(x.createdAt),
    closed: when(x.mergedAt) || when(x.closedAt),
    merged,
    head: str(x.headRefName),
    base: str(x.baseRefName),
    checks: checksOf(x.statusCheckRollup),
    review: reviewOf(x.reviewDecision),
    cross: x.isCrossRepository === true,
  };
}

/**
 * fetchPrs(repo, { since, limit, timeout }) -> Promise<{ status: 'ok'|'missing'|'signed-out'|'error', message?, items: Pr[], limit?, limited? }>
 * The repository's open pull requests, however long ago they were last touched, and the others updated on or after
 * since (YYYY-MM-DD): two reads of gh, each up to limit (200 unless told, at most 1000), joined by number (the later
 * sight of a pull request both read wins; at the same moment, closed or merged wins over open). An answer
 * that is ok carries the limit, and limited: true when either read gave that many (there may be more).
 * Pr = { repo, number, title, url, state: 'open'|'closed'|'merged', draft, opened, closed: string|null, merged,
 *        head, base, checks: 'passing'|'failing'|'pending'|'none', review: 'approved'|'changes requested'|'waiting'|'none',
 *        cross: whether its branch is in another repository (a fork) }
 * @param {unknown} repo
 * @param {{ since?: string, limit?: number, timeout?: number }} [opts]
 * @returns {Promise<PrFetch>}
 */
export async function fetchPrs(repo, { since, limit = DEFAULT_LIMIT, timeout = TIMEOUT } = {}) {
  if (!isRepoName(repo)) return { status: 'error', message: `"${String(repo)}" is not a GitHub repository name written as owner/name.`, items: [] };
  if (typeof since !== 'string' || !DATE_RE.test(since)) return { status: 'error', message: 'The first day to read from is not a date written YYYY-MM-DD.', items: [] };
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) return { status: 'error', message: `The hub reads 1 to ${MAX_LIMIT} pull requests at once.`, items: [] };
  // an open pull request stays however quiet it is; closed and merged ones are read from the window only
  const [open, windowed] = await Promise.all([
    readList(repo, ['--state', 'open', '--limit', String(limit)], timeout),
    readList(repo, ['--state', 'all', '--limit', String(limit), '--search', `updated:>=${since}`], timeout),
  ]);
  if (!open.ok) return open.answer;
  if (!windowed.ok) return windowed.answer;
  // the two reads can see one pull request at different moments: the later sight wins, and at the same moment (or
  // with no time) a closed or merged one wins over open, so a merge seen is never undone by an older open
  /** @type {Map<number, Seen>} */
  const byNumber = new Map();
  for (const s of [...windowed.items, ...open.items]) {
    const have = byNumber.get(s.pr.number);
    const later = !have || s.updated > have.updated || (s.updated === have.updated && have.pr.state === 'open' && s.pr.state !== 'open');
    if (later) byNumber.set(s.pr.number, s);
  }
  return { status: 'ok', items: [...byNumber.values()].map((s) => s.pr), limit, limited: open.count >= limit || windowed.count >= limit };
}

/** @typedef {{ pr: Pr, updated: string }} Seen a pull request as one read saw it, and when it was last updated ('' unknown) */
// ---------- one pull request, and CodeRabbit's verdict on it (step t21) ----------
const VIEW_FIELDS = 'number,state,isDraft,createdAt,mergedAt,closedAt,headRefOid,reviews,comments,commits,statusCheckRollup,reviewDecision';
/** The reviewer whose verdict moves a step; GitHub names it with or without "[bot]". */
export const REVIEWER = 'coderabbitai';
/** @param {unknown} author */
const byReviewer = (author) => !!author && typeof author === 'object' && String(/** @type {{ login?: unknown }} */ (author).login || '').replace(/\[bot\]$/, '') === REVIEWER;
/**
 * The number of comments a CodeRabbit review says it left, in either of its summary forms
 * ("Actionable comments posted: 3", or "**1 actionable comment inline**"), or null when it names none.
 * @param {string} body
 * @returns {number | null}
 */
function countIn(body) {
  const m = /Actionable comments posted:\s*(\d+)/i.exec(body) || /\*\*(\d+) actionable comments? inline\*\*/i.exec(body);
  return m ? Number(m[1]) : null;
}

/**
 * fetchPrView(repo, number, { timeout }) -> one pull request as gh pr view gives it, with CodeRabbit's reviews and
 * summary comment; { ok: false, message } when it cannot be read (gone, no access, gh failing or signed out).
 * @param {unknown} repo
 * @param {unknown} number
 * @param {{ timeout?: number }} [opts]
 * @returns {Promise<PrViewFetch>}
 */
export async function fetchPrView(repo, number, { timeout = TIMEOUT } = {}) {
  if (!isRepoName(repo)) return { ok: false, message: `"${String(repo)}" is not a GitHub repository name written as owner/name.` };
  if (!Number.isInteger(number) || Number(number) < 1) return { ok: false, message: `"${String(number)}" is not a pull request number.` };
  const name = /** @type {string} */ (repo), n = /** @type {number} */ (number);
  const r = await runGh(['pr', 'view', String(n), '-R', name, '--json', VIEW_FIELDS], { timeout });
  if (!r.ok) {
    if (r.missing) return { ok: false, message: 'GitHub\'s command line tool (gh) is not installed on this computer.' };
    if (signedOut(r.stderr)) return { ok: false, message: 'GitHub is not signed in on this computer: run gh auth login' };
    return { ok: false, message: `${name}#${n} could not be read: ${r.error}` };
  }
  /** @type {Record<string, unknown>} */
  let x;
  try { x = JSON.parse(r.stdout); } catch { return { ok: false, message: `GitHub's answer for ${name}#${n} could not be read.` }; }
  if (!x || typeof x !== 'object') return { ok: false, message: `GitHub's answer for ${name}#${n} was not a pull request.` };
  const pr = toPr(name, { ...x, number: n });
  /** @type {CrReview[]} */
  const reviews = [];
  for (const v of Array.isArray(x.reviews) ? x.reviews : []) {
    if (!v || typeof v !== 'object' || !byReviewer(v.author)) continue;
    const at = when(v.submittedAt);
    if (!at) continue;
    const commit = v.commit && typeof v.commit === 'object' ? str(v.commit.oid) : '';
    reviews.push({ at, commit, state: str(v.state).toUpperCase(), count: countIn(str(v.body)) });
  }
  /** @type {CrSummary | null} */
  let summary = null;
  for (const c of Array.isArray(x.comments) ? x.comments : []) {
    if (!c || typeof c !== 'object' || !byReviewer(c.author)) continue;
    const body = str(c.body);
    const covered = /"coveredCommitId"\s*:\s*"([^"\s]{1,64})"/.exec(body);
    if (covered) summary = { commit: covered[1], clean: /No actionable comments were generated/i.test(body) };
  }
  // when its latest commit was made: a lower bound for anything CodeRabbit said of it
  const head = str(x.headRefOid);
  const commits = Array.isArray(x.commits) ? x.commits : [];
  const top = commits.find((c) => c && typeof c === 'object' && head && str(c.oid) === head);
  const headAt = top ? when(top.committedDate) : null;
  return { ok: true, view: { repo: name, number: n, state: pr.state, draft: pr.draft, opened: pr.opened, closed: pr.closed, merged: pr.merged, head, headAt, reviews, summary, checks: pr.checks, review: pr.review } };
}

/** The severities CodeRabbit gives a line comment, in the order the card names them. */
export const SEVERITIES = /** @type {const} */ (['critical', 'major', 'minor', 'trivial', 'other']);
/**
 * severityOf(body) -> the severity a CodeRabbit line comment gives itself in its first lines ("Major", "🔴 Critical",
 * "Nitpick" as trivial), or 'other' when it names none there.
 * @param {string} body
 * @returns {CrSeverity}
 */
export function severityOf(body) {
  const head = String(body || '').slice(0, 400).replace(/<[^>]*>/g, ' ');
  // a word on its own: "_🟠 Major_" (markdown underscores) counts, "Majority" does not
  const m = /(?<![A-Za-z])(Critical|Major|Minor|Trivial|Nitpick)(?![A-Za-z])/i.exec(head);
  if (!m) return 'other';
  const w = m[1].toLowerCase();
  return w === 'nitpick' ? 'trivial' : /** @type {CrSeverity} */ (w);
}

/**
 * fetchCrComments(repo, number, { timeout }) -> CodeRabbit's line comments on a pull request (step t55): each one that
 * starts a thread (a reply is not counted), with the commit it was made on and its severity; { ok: false, message }
 * when they cannot be read.
 * @param {unknown} repo
 * @param {unknown} number
 * @param {{ timeout?: number }} [opts]
 * @returns {Promise<CrCommentsFetch>}
 */
export async function fetchCrComments(repo, number, { timeout = TIMEOUT } = {}) {
  if (!isRepoName(repo)) return { ok: false, message: `"${String(repo)}" is not a GitHub repository name written as owner/name.` };
  if (!Number.isInteger(number) || Number(number) < 1) return { ok: false, message: `"${String(number)}" is not a pull request number.` };
  const name = /** @type {string} */ (repo), n = /** @type {number} */ (number);
  const r = await runGh(['api', `repos/${name}/pulls/${n}/comments`, '--paginate', '--jq', CR_COMMENTS_JQ], { timeout });
  if (!r.ok) {
    if (r.missing) return { ok: false, message: 'GitHub\'s command line tool (gh) is not installed on this computer.' };
    if (signedOut(r.stderr)) return { ok: false, message: 'GitHub is not signed in on this computer: run gh auth login' };
    return { ok: false, message: `The comments on ${name}#${n} could not be read: ${r.error}` };
  }
  /** @type {CrComment[]} */
  const comments = [];
  for (const line of r.stdout.split('\n')) {
    if (!line.trim()) continue;
    /** @type {Record<string, unknown>} */
    let c;
    try { c = JSON.parse(line); } catch { continue; }
    if (!c || typeof c !== 'object' || c.inReplyTo != null || !byReviewer({ login: c.login })) continue;
    const at = when(c.created);
    if (!at) continue;
    comments.push({ commit: str(c.commit), severity: severityOf(str(c.body)), at });
  }
  return { ok: true, comments };
}

/**
 * crVerdict(view, comments) -> what a pull request card says of CodeRabbit (step t55): its round (the commits it gave
 * a verdict on), the commit of its latest verdict, that round's comments by severity (null when they could not be
 * read; those its review counted that are not on a line count as other), whether it found nothing, whether the pull
 * request has a newer commit than it reviewed, and whether it is still reviewing (its summary is on a commit its
 * review has not reached yet).
 * @param {PrView} view
 * @param {CrComment[] | null} comments
 * @returns {CrVerdict}
 */
export function crVerdict(view, comments) {
  const counted = view.reviews.filter((r) => r.commit && (r.count !== null || r.state === 'APPROVED' || r.state === 'CHANGES_REQUESTED'))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const commits = new Set(counted.map((r) => r.commit));
  const last = counted.at(-1) || null;
  const s = view.summary;
  // the summary is read with the view: when it covers a commit no review names, it is the latest round
  const bySummary = !!s && !!s.commit && !commits.has(s.commit);
  if (s && s.commit) commits.add(s.commit);
  const commit = bySummary && s ? s.commit : last ? last.commit : '';
  /** @type {Record<CrSeverity, number>} */
  const zero = { critical: 0, major: 0, minor: 0, trivial: 0, other: 0 };
  const counts = comments === null ? null : comments.filter((c) => commit && c.commit === commit).reduce((acc, c) => { acc[c.severity] += 1; return acc; }, zero);
  // the review counts comments that are not on a line (outside the diff, in its own text): those count as other
  if (counts && !bySummary && last && last.count !== null) {
    const lines = Object.values(counts).reduce((a, b) => a + b, 0);
    if (last.count > lines) counts.other += last.count - lines;
  }
  const clean = !!commit && ((!!s && s.commit === commit && s.clean) || (!bySummary && !!last && last.count === 0));
  // the summary moves to a new commit as a round starts, before the review and its comments: still reviewing
  const reviewing = bySummary && !clean;
  return { round: commits.size, commit, counts, clean, behind: !!commit && !!view.head && view.head !== commit, reviewing };
}

/**
 * verdictOf(view) -> what CodeRabbit last said: clean on a commit, comments (with how many, when it says), or none.
 * Its latest review that is a verdict counts (a count given, or approved, or changes asked for; a review with no
 * count is a reply in a thread). A summary comment clean on the latest commit wins over a review of an older one;
 * it carries no time (null), which the rules give it.
 * @param {PrView} view
 * @returns {Verdict}
 */
export function verdictOf(view) {
  const counted = view.reviews.filter((r) => r.count !== null || r.state === 'APPROVED' || r.state === 'CHANGES_REQUESTED');
  const last = counted.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).at(-1);
  if (view.summary && view.summary.clean && view.head && view.summary.commit === view.head && !(last && last.commit === view.head && !clean(last))) {
    return { kind: 'clean', commit: view.head, at: last && last.commit === view.head ? last.at : null };
  }
  if (!last) return { kind: 'none' };
  if (clean(last)) return { kind: 'clean', commit: last.commit, at: last.at };
  return { kind: 'comments', count: last.count, at: last.at };
}
/** @param {CrReview} r */
const clean = (r) => r.state === 'APPROVED' || r.count === 0;

/**
 * One gh pr list read of the repository, with the given state, limit and search arguments.
 * @param {string} repo
 * @param {string[]} args
 * @param {number} timeout
 * @returns {Promise<{ ok: true, items: Seen[], count: number } | { ok: false, answer: PrFetch }>}
 */
async function readList(repo, args, timeout) {
  /** @param {PrFetch['status']} status @param {string} message */
  const fail = (status, message) => ({ ok: /** @type {const} */ (false), answer: /** @type {PrFetch} */ ({ status, message, items: [] }) });
  const r = await runGh(['pr', 'list', '-R', repo, ...args, '--json', FIELDS], { timeout });
  if (!r.ok) {
    if (r.missing) return fail('missing', 'GitHub\'s command line tool (gh) is not installed on this computer.');
    if (signedOut(r.stderr)) return fail('signed-out', 'GitHub is not signed in on this computer: run gh auth login');
    if (r.timedOut) return fail('error', `GitHub ${r.error}, so the hub stopped asking.`);
    return fail('error', `gh said: ${r.error}`);
  }
  /** @type {unknown} */
  let list;
  try { list = JSON.parse(r.stdout); } catch { return fail('error', 'GitHub\'s answer could not be read.'); }
  if (!Array.isArray(list)) return fail('error', 'GitHub\'s answer was not a list of pull requests.');
  const items = list.filter((x) => x && typeof x === 'object' && Number.isInteger(x.number) && x.number > 0).map((x) => ({ pr: toPr(repo, x), updated: when(x.updatedAt) || '' }));
  return { ok: /** @type {const} */ (true), items, count: list.length };
}

/**
 * stacks(prs) -> [{ root, members }]: a pull request whose base is another one's branch (head) joins that one's
 * stack. members start with the root, each after the one it is based on; stacks are sorted by root. Pull requests
 * of different repositories never join. When two share a branch, the open one (else the newest) is the base.
 * Never a base: a pull request from main (a release from main into production, say) or from a fork's branch
 * (cross), whose branch only shares its name with one here.
 * @param {ReadonlyArray<Pick<Pr, 'number' | 'head' | 'base' | 'state' | 'cross'> & { repo?: string }> | null | undefined} prs
 * @returns {Stack[]}
 */
export function stacks(prs) {
  /** @typedef {Pick<Pr, 'number' | 'head' | 'base' | 'state' | 'cross'> & { repo?: string }} StackPr */
  const list = (Array.isArray(prs) ? prs : []).filter((p) => p && Number.isInteger(p.number));
  /** @param {StackPr} p */
  const key = (p) => `${p.repo || ''}\n${p.number}`;
  /** @type {Map<string, StackPr>} */
  const byHead = new Map();
  for (const p of list) {
    if (!p.head || p.head === DEFAULT_BRANCH || p.cross) continue;
    const k = `${p.repo || ''}\n${p.head}`;
    const have = byHead.get(k);
    const better = !have || (p.state === 'open') > (have.state === 'open') || ((p.state === 'open') === (have.state === 'open') && p.number > have.number);
    if (better) byHead.set(k, p);
  }
  /** @type {Map<string, StackPr>} */
  const parent = new Map();
  for (const p of list) {
    const up = p.base ? byHead.get(`${p.repo || ''}\n${p.base}`) : null;
    if (up && up !== p) parent.set(key(p), up);
  }
  // the root of each: follow the bases up; a circle is cut at the lowest number in it
  /**
   * @param {StackPr} p
   * @returns {StackPr}
   */
  const rootOf = (p) => {
    /** @type {StackPr[]} */
    const seen = [];
    let at = p;
    for (let up = parent.get(key(at)); up && !seen.includes(at); up = parent.get(key(at))) { seen.push(at); at = up; }
    if (seen.includes(at)) return seen.slice(seen.indexOf(at)).reduce((a, b) => (b.number < a.number ? b : a));
    return at;
  };
  /** @type {Map<string, { root: StackPr, all: StackPr[] }>} */
  const groups = new Map();
  for (const p of list) {
    const r = rootOf(p);
    const g = groups.get(key(r)) || { root: r, all: [] };
    groups.set(key(r), g);
    g.all.push(p);
  }
  /** @type {Stack[]} */
  const out = [];
  for (const { root, all } of groups.values()) {
    // root first, then each one after its base, lower numbers first among siblings
    const members = [root.number];
    const placed = new Set([key(root)]);
    for (let grew = true; grew;) {
      grew = false;
      for (const p of all.slice().sort((a, b) => a.number - b.number)) {
        if (placed.has(key(p))) continue;
        const up = parent.get(key(p));
        if (up && placed.has(key(up))) { members.push(p.number); placed.add(key(p)); grew = true; }
      }
    }
    for (const p of all) if (!placed.has(key(p))) members.push(p.number);
    out.push({ root: root.number, members });
  }
  return out.sort((a, b) => a.root - b.root);
}
