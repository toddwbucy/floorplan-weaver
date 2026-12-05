// Pull requests from GitHub, through GitHub's own command line tool (gh) and only to read: gh is started for
// `pr list`, `pr view` or `auth status`, never anything that writes. gh is the program in programs.mjs, started
// with spawn and an argument array, never through a shell; a repository reaches it only after it is checked to
// be a plain owner/name. Nothing here throws for gh's sake: a missing, signed-out, failing or slow gh is a status.
import { spawn } from 'node:child_process';
import { PROGRAMS } from './programs.mjs';

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const FIELDS = 'number,title,url,state,isDraft,createdAt,mergedAt,closedAt,headRefName,baseRefName,statusCheckRollup,reviewDecision,isCrossRepository';
const TIMEOUT = 30000;
/** How many pull requests one read asks for: 200 unless told, never more than 1000. */
export const DEFAULT_LIMIT = 200;
export const MAX_LIMIT = 1000;
const MAX_OUTPUT = 32 * 1024 * 1024;
/** The branch pull requests merge into to reach main (spec: main; the hub asks GitHub nothing more). Never a stack's base. */
export const DEFAULT_BRANCH = 'main';
// the gh commands that only read; anything else is refused before gh starts
const READ_ONLY = [['pr', 'list'], ['pr', 'view'], ['auth', 'status']];

/** isRepoName(repo): a GitHub owner/name, with neither part starting with "-" (gh would read it as an option). */
export const isRepoName = (repo) => typeof repo === 'string' && REPO_RE.test(repo) && !repo.split('/').some((part) => part.startsWith('-') || part === '.' || part === '..');

/** sameRepo(a, b): GitHub names repositories whatever their capitals. */
export const sameRepo = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();

/** repoNames(settings) -> ['owner/name']: hub.json's repos, given as "owner/name" or as { path, github }, once each (capitals aside), as first written. */
export function repoNames(settings) {
  const out = [];
  for (const r of Array.isArray(settings && settings.repos) ? settings.repos : []) {
    const name = typeof r === 'string' ? r : r && typeof r === 'object' && typeof r.github === 'string' ? r.github : null;
    if (name && !out.some((x) => sameRepo(x, name))) out.push(name);
  }
  return out;
}

// the gh programs still running, so the hub can stop them when it stops
const running = new Set();
/** stopGh(): stops every gh still running (when the hub stops). */
export function stopGh() {
  for (const child of running) { try { child.kill('SIGKILL'); } catch { /* gone */ } }
  running.clear();
}

/**
 * runGh(args, { timeout }) -> Promise<{ ok: true, stdout, stderr } | { ok: false, missing?, timedOut?, code?, stderr?, error }>
 * Starts gh with args when they begin with one of the read-only commands. A timeout stops gh (SIGKILL).
 */
export function runGh(args, { timeout = TIMEOUT } = {}) {
  if (!Array.isArray(args) || !READ_ONLY.some(([a, b]) => args[0] === a && args[1] === b) || args.some((x) => typeof x !== 'string')) {
    return Promise.resolve({ ok: false, error: 'The hub only reads from GitHub (gh pr list, gh pr view, gh auth status).' });
  }
  if (!PROGRAMS.gh) return Promise.resolve({ ok: false, missing: true, error: 'gh is not installed' });
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(PROGRAMS.gh, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1', CLICOLOR: '0' },
      });
    } catch (e) {
      resolve(e && e.code === 'ENOENT' ? { ok: false, missing: true, error: 'gh is not installed' } : { ok: false, error: String((e && e.message) || e) });
      return;
    }
    running.add(child);
    const out = [], err = [];
    let size = 0, done = false, timedOut = false;
    const finish = (value) => { running.delete(child); if (done) return; done = true; clearTimeout(timer); resolve(value); };
    const timer = setTimeout(() => { timedOut = true; try { child.kill('SIGKILL'); } catch { /* gone */ } }, timeout);
    child.stdout.on('data', (d) => { size += d.length; if (size <= MAX_OUTPUT) out.push(d); else { try { child.kill('SIGKILL'); } catch { /* gone */ } } });
    child.stderr.on('data', (d) => { if (err.length < 64) err.push(d); });
    child.on('error', (e) => finish(e && e.code === 'ENOENT' ? { ok: false, missing: true, error: 'gh is not installed' } : { ok: false, error: String((e && e.message) || e) }));
    child.on('close', (code) => {
      const stdout = Buffer.concat(out).toString('utf8'), stderr = Buffer.concat(err).toString('utf8');
      if (timedOut) return finish({ ok: false, timedOut: true, stderr, error: `gh did not answer within ${Math.round(timeout / 1000)} seconds` });
      if (size > MAX_OUTPUT) return finish({ ok: false, stderr, error: 'gh answered with more than the hub reads' });
      if (code !== 0) return finish({ ok: false, code, stderr, error: firstLine(stderr) || `gh stopped with code ${code}` });
      finish({ ok: true, stdout, stderr });
    });
  });
}

const firstLine = (text) => String(text || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
const signedOut = (stderr) => /gh auth login|not logged in|no oauth token|authentication required/i.test(String(stderr || ''));

// statusCheckRollup holds check runs (status, conclusion) and commit statuses (state)
const FAILING = new Set(['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE']);
const PASSING = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);
function checksOf(rollup) {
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
const REVIEW = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes requested', REVIEW_REQUIRED: 'waiting' };
const reviewOf = (decision) => (typeof decision === 'string' && Object.hasOwn(REVIEW, decision) ? REVIEW[decision] : 'none');
const str = (v) => (typeof v === 'string' ? v : '');
const when = (v) => (typeof v === 'string' && v && !Number.isNaN(Date.parse(v)) ? v : null);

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
 * The repository's pull requests updated on or after since (YYYY-MM-DD), up to limit (200 unless told, at most
 * 1000). An answer that is ok carries the limit, and limited: true when GitHub gave that many (there may be more).
 * Pr = { repo, number, title, url, state: 'open'|'closed'|'merged', draft, opened, closed: string|null, merged,
 *        head, base, checks: 'passing'|'failing'|'pending'|'none', review: 'approved'|'changes requested'|'waiting'|'none',
 *        cross: whether its branch is in another repository (a fork) }
 */
export async function fetchPrs(repo, { since, limit = DEFAULT_LIMIT, timeout = TIMEOUT } = {}) {
  if (!isRepoName(repo)) return { status: 'error', message: `"${String(repo)}" is not a GitHub repository name written as owner/name.`, items: [] };
  if (typeof since !== 'string' || !DATE_RE.test(since)) return { status: 'error', message: 'The first day to read from is not a date written YYYY-MM-DD.', items: [] };
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) return { status: 'error', message: `The hub reads 1 to ${MAX_LIMIT} pull requests at once.`, items: [] };
  const r = await runGh(['pr', 'list', '-R', repo, '--state', 'all', '--limit', String(limit), '--search', `updated:>=${since}`, '--json', FIELDS], { timeout });
  if (!r.ok) {
    if (r.missing) return { status: 'missing', message: 'GitHub\'s command line tool (gh) is not installed on this computer.', items: [] };
    if (signedOut(r.stderr)) return { status: 'signed-out', message: 'GitHub is not signed in on this computer: run gh auth login', items: [] };
    if (r.timedOut) return { status: 'error', message: `GitHub ${r.error}, so the hub stopped asking.`, items: [] };
    return { status: 'error', message: `gh said: ${r.error}`, items: [] };
  }
  let list;
  try { list = JSON.parse(r.stdout); } catch { return { status: 'error', message: 'GitHub\'s answer could not be read.', items: [] }; }
  if (!Array.isArray(list)) return { status: 'error', message: 'GitHub\'s answer was not a list of pull requests.', items: [] };
  const items = list.filter((x) => x && typeof x === 'object' && Number.isInteger(x.number) && x.number > 0).map((x) => toPr(repo, x));
  return { status: 'ok', items, limit, limited: list.length >= limit };
}

/**
 * stacks(prs) -> [{ root, members }]: a pull request whose base is another one's branch (head) joins that one's
 * stack. members start with the root, each after the one it is based on; stacks are sorted by root. Pull requests
 * of different repositories never join. When two share a branch, the open one (else the newest) is the base.
 * Never a base: a pull request from main (a release from main into production, say) or from a fork's branch
 * (cross), whose branch only shares its name with one here.
 */
export function stacks(prs) {
  const list = (Array.isArray(prs) ? prs : []).filter((p) => p && Number.isInteger(p.number));
  const key = (p) => `${p.repo || ''}\n${p.number}`;
  const byHead = new Map();
  for (const p of list) {
    if (!p.head || p.head === DEFAULT_BRANCH || p.cross) continue;
    const k = `${p.repo || ''}\n${p.head}`;
    const have = byHead.get(k);
    const better = !have || (p.state === 'open') > (have.state === 'open') || ((p.state === 'open') === (have.state === 'open') && p.number > have.number);
    if (better) byHead.set(k, p);
  }
  const parent = new Map();
  for (const p of list) {
    const up = p.base ? byHead.get(`${p.repo || ''}\n${p.base}`) : null;
    if (up && up !== p) parent.set(key(p), up);
  }
  // the root of each: follow the bases up; a circle is cut at the lowest number in it
  const rootOf = (p) => {
    const seen = [];
    let at = p;
    while (parent.has(key(at)) && !seen.includes(at)) { seen.push(at); at = parent.get(key(at)); }
    if (seen.includes(at)) return seen.slice(seen.indexOf(at)).reduce((a, b) => (b.number < a.number ? b : a));
    return at;
  };
  const groups = new Map();
  for (const p of list) {
    const r = rootOf(p);
    if (!groups.has(key(r))) groups.set(key(r), { root: r, all: [] });
    groups.get(key(r)).all.push(p);
  }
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
