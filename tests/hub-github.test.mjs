// Pull requests in the hub: read from GitHub through gh (hub/lib/github.mjs, read only, a stand-in here), grouped
// into stacks, turned into merge approvals (hub/lib/computed.mjs), drawn on the two-week strip under the map
// (ui/75-hub-strip.js) and as merge cards in Approvals (ui/73-hub-approvals.js), and refreshed by the hub.
// The real gh is never run: every call goes to tests/fixtures/fake-gh.mjs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { REPO, importFile } from './helpers.mjs';
import { withHub, fakePrograms, assertFakePrograms, loadUi, POSIX_ONLY } from './hub-helpers.mjs';

const fakes = fakePrograms();
const temps = [];
after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); fakes.cleanup(); });
Object.assign(process.env, fakes.env);
delete process.env.FAKE_GH_MODE;
// the hub's modules read PROGRAMS when imported, so they come after the stand-ins are set
const lib = (f) => importFile(path.join(REPO, 'hub', 'lib', f));
let mods;
try {
  mods = await Promise.all(['programs.mjs', 'github.mjs', 'computed.mjs', 'plan.mjs', 'state.mjs'].map(lib));
  assertFakePrograms(mods[0].PROGRAMS, fakes.dir);
} catch (e) { fakes.cleanup(); throw e; }
const [, { fetchPrs, stacks, runGh, repoNames, fetchPrView, verdictOf, fetchCrComments, severityOf, crVerdict, CR_COMMENTS_JQ }, { computeProject, stripRange, stripDays, stripBars, rangeProblem }, { validatePlan }, { defaultSettings, writeJsonAtomic, projectDir }] = mods;

const TODAY = '2026-12-04';
const HOSTILE = '<img src=x onerror=alert(1)>';
const plain = (x) => JSON.parse(JSON.stringify(x));
const tick = () => new Promise((r) => setTimeout(r, 20));
const all = (el) => [el, ...(el.children || []).flatMap(all)];
const textOf = (el) => all(el).map((x) => x.textContent || '').join(' ');
const tempDir = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); temps.push(d); return d; };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const ghCalls = () => fakes.calls('gh');
// fetchPrs reads twice, at once: the open pull requests, and all of them from the window (--search updated:>=)
const windowed = (calls) => calls.filter((c) => c.includes('--search'));
const FIELDS_ARG = 'number,title,url,state,isDraft,createdAt,mergedAt,closedAt,headRefName,baseRefName,statusCheckRollup,reviewDecision,isCrossRepository,updatedAt';

// gh pr list --json ... as GitHub answers it
const check = (conclusion, status = 'COMPLETED') => ({ __typename: 'CheckRun', name: 'test', status, conclusion });
const raw = (n, o) => ({
  number: n, title: `PR ${n}`, url: `https://github.com/acme/shop/pull/${n}`, state: 'OPEN', isDraft: false,
  createdAt: '2026-11-28T15:00:00Z', mergedAt: null, closedAt: null, headRefName: `b${n}`, baseRefName: 'main',
  statusCheckRollup: [], reviewDecision: '', ...o,
});
const SHOP = [
  raw(12, { title: `Refund list ${HOSTILE}`, headRefName: 'refund-list', statusCheckRollup: [check('SUCCESS'), { __typename: 'StatusContext', context: 'ci', state: 'SUCCESS' }], reviewDecision: 'APPROVED' }),
  raw(13, { title: 'Refund export', createdAt: '2026-11-30T15:00:00Z', headRefName: 'refund-export', baseRefName: 'refund-list', statusCheckRollup: [check(null, 'IN_PROGRESS')], reviewDecision: 'REVIEW_REQUIRED' }),
  raw(14, { title: 'Faster search', createdAt: '2026-12-02T15:00:00Z', headRefName: 'search', statusCheckRollup: [check('SUCCESS'), check('FAILURE')], reviewDecision: 'CHANGES_REQUESTED' }),
  raw(10, { title: 'Order page', state: 'MERGED', createdAt: '2026-11-15T15:00:00Z', mergedAt: '2026-11-23T15:00:00Z', closedAt: '2026-11-23T15:00:00Z', headRefName: 'orders' }),
  raw(11, { title: 'Old idea', state: 'CLOSED', createdAt: '2026-11-24T15:00:00Z', closedAt: '2026-11-25T15:00:00Z', headRefName: 'old' }),
  raw(15, { title: 'Draft thing', isDraft: true, createdAt: '2026-12-03T15:00:00Z' }),
  raw(16, { title: 'Into develop', createdAt: '2026-12-03T15:00:00Z', baseRefName: 'develop' }),
  raw(9, { title: 'Closed before the strip', state: 'CLOSED', createdAt: '2026-11-10T15:00:00Z', closedAt: '2026-11-19T15:00:00Z' }),
];
fakes.setPrs({ 'acme/shop': SHOP });

test('fetchPrs runs gh pr list read only and maps the fields', { skip: POSIX_ONLY }, async () => {
  const before = ghCalls().length;
  const got = await fetchPrs('acme/shop', { since: '2026-11-20' });
  assert.equal(got.status, 'ok');
  assert.deepEqual(ghCalls().slice(before).sort((a, b) => a.length - b.length), [
    ['pr', 'list', '-R', 'acme/shop', '--state', 'open', '--limit', '200', '--json', FIELDS_ARG],
    ['pr', 'list', '-R', 'acme/shop', '--state', 'all', '--limit', '200', '--search', 'updated:>=2026-11-20', '--json', FIELDS_ARG],
  ]);
  const by = Object.fromEntries(got.items.map((p) => [p.number, p]));
  assert.deepEqual(plain(by[12]), {
    repo: 'acme/shop', number: 12, title: `Refund list ${HOSTILE}`, url: 'https://github.com/acme/shop/pull/12', state: 'open', draft: false,
    opened: '2026-11-28T15:00:00Z', closed: null, merged: false, head: 'refund-list', base: 'main', checks: 'passing', review: 'approved', cross: false,
  });
  assert.deepEqual([by[13].checks, by[13].review], ['pending', 'waiting']);
  assert.deepEqual([by[14].checks, by[14].review], ['failing', 'changes requested']);
  assert.deepEqual([by[10].state, by[10].merged, by[10].closed, by[10].checks, by[10].review], ['merged', true, '2026-11-23T15:00:00Z', 'none', 'none']);
  assert.deepEqual([by[11].state, by[11].merged, by[11].closed], ['closed', false, '2026-11-25T15:00:00Z']);
  assert.equal(by[15].draft, true);
});

test('fetchPrs asks for up to limit pull requests (200 unless told, never more than 1000) and says when it got that many', { skip: POSIX_ONLY }, async () => {
  const before = ghCalls().length;
  const all200 = await fetchPrs('acme/shop', { since: '2026-11-20' });
  assert.deepEqual([all200.limit, all200.limited], [200, false]);
  const three = await fetchPrs('acme/shop', { since: '2026-11-20', limit: 3 });
  assert.deepEqual(ghCalls().slice(before).slice(-2).map((c) => c[7]), ['3', '3']);
  assert.deepEqual([three.status, three.items.length, three.limit, three.limited], ['ok', 3, 3, true]);
  const calls = ghCalls().length;
  for (const bad of [0, 1001, 2.5, '50', -1]) assert.equal((await fetchPrs('acme/shop', { since: '2026-11-20', limit: bad })).status, 'error', String(bad));
  assert.equal(ghCalls().length, calls, 'a limit out of bounds runs no gh');
});

test('checks: failing beats pending beats passing; nothing is none', { skip: POSIX_ONLY }, async () => {
  const one = async (rollup) => {
    fakes.setPrs({ 'acme/one': [raw(1, { statusCheckRollup: rollup })] });
    try { return (await fetchPrs('acme/one', { since: '2026-11-20' })).items[0].checks; } finally { fakes.setPrs({ 'acme/shop': SHOP }); }
  };
  assert.equal(await one([check('SUCCESS'), check('NEUTRAL'), check('SKIPPED')]), 'passing');
  assert.equal(await one([check('SUCCESS'), { __typename: 'StatusContext', state: 'PENDING' }]), 'pending');
  assert.equal(await one([check('SUCCESS'), check(null, 'QUEUED')]), 'pending');
  assert.equal(await one([check('TIMED_OUT'), check(null, 'IN_PROGRESS')]), 'failing');
  assert.equal(await one([{ __typename: 'StatusContext', state: 'ERROR' }]), 'failing');
  assert.equal(await one([check('CANCELLED')]), 'failing');
  assert.equal(await one([]), 'none');
  assert.equal(await one(null), 'none');
});

test('a pull request based on another one\'s branch joins its stack', { skip: POSIX_ONLY }, async () => {
  const { items } = await fetchPrs('acme/shop', { since: '2026-11-20' });
  assert.deepEqual(plain(stacks(items)).find((s) => s.root === 12), { root: 12, members: [12, 13] });
  assert.deepEqual(plain(stacks(items)).map((s) => s.root), [9, 10, 11, 12, 14, 15, 16]);
  // three high, and the order of the list does not matter
  const pr = (number, head, base) => ({ repo: 'acme/x', number, head, base, state: 'open' });
  assert.deepEqual(plain(stacks([pr(3, 'c', 'b'), pr(1, 'a', 'main'), pr(2, 'b', 'a'), pr(4, 'd', 'main')])), [{ root: 1, members: [1, 2, 3] }, { root: 4, members: [4] }]);
  // a branch named main is never a stack's base: a release pull request from main, or one from a fork's main
  const rel = [{ ...pr(5, 'main', 'production') }, pr(6, 'feat-a', 'main'), pr(7, 'feat-b', 'main')];
  assert.deepEqual(plain(stacks(rel)), [{ root: 5, members: [5] }, { root: 6, members: [6] }, { root: 7, members: [7] }]);
  const fork = [{ ...pr(8, 'main', 'main'), cross: true }, pr(6, 'feat-a', 'main'), pr(7, 'feat-b', 'main')];
  assert.deepEqual(plain(stacks(fork)), [{ root: 6, members: [6] }, { root: 7, members: [7] }, { root: 8, members: [8] }]);
  // a fork's branch is never the base of a branch in the repository, even with the same name
  assert.deepEqual(plain(stacks([{ ...pr(9, 'refund-list', 'main'), cross: true }, pr(10, 'refund-export', 'refund-list')])), [{ root: 9, members: [9] }, { root: 10, members: [10] }]);
  // branches that point at each other in a circle do not loop
  assert.equal(stacks([pr(1, 'a', 'b'), pr(2, 'b', 'a')]).flatMap((s) => s.members).sort().join(), '1,2');
});

test('signed out, not installed, failing and too slow each give a status, never a throw', { skip: POSIX_ONLY }, async () => {
  process.env.FAKE_GH_MODE = 'signed-out';
  try {
    const out = await fetchPrs('acme/shop', { since: '2026-11-20' });
    assert.equal(out.status, 'signed-out');
    assert.deepEqual(out.items, []);
  } finally { delete process.env.FAKE_GH_MODE; }

  process.env.FAKE_GH_MODE = 'fail';
  try {
    const out = await fetchPrs('acme/gone', { since: '2026-11-20' });
    assert.equal(out.status, 'error');
    assert.match(out.message, /Could not resolve to a Repository with the name 'acme\/gone'/);
    assert.doesNotMatch(out.message, /second line/);
  } finally { delete process.env.FAKE_GH_MODE; }

  // gh missing: the stand-in is moved away for a moment
  const ghPath = fakes.env.FLOORPLAN_GH;
  fs.renameSync(ghPath, ghPath + '.away');
  try {
    const out = await fetchPrs('acme/shop', { since: '2026-11-20' });
    assert.equal(out.status, 'missing');
    assert.deepEqual(out.items, []);
  } finally { fs.renameSync(ghPath + '.away', ghPath); }

  process.env.FAKE_GH_MODE = 'sleep';
  const pidFile = path.join(fakes.dir, 'gh-sleep.pid');
  try {
    const started = Date.now();
    const out = await fetchPrs('acme/shop', { since: '2026-11-20', timeout: 1500 });
    assert.ok(Date.now() - started < 8000, 'answered soon after the timeout');
    assert.equal(out.status, 'error');
    assert.match(out.message, /did not answer within/);
    const pid = Number(fs.readFileSync(pidFile, 'utf8'));
    for (let i = 0; i < 40 && alive(pid); i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(alive(pid), false, 'the slow gh was stopped');
  } finally { delete process.env.FAKE_GH_MODE; }
});

test('a repository name that is not owner/name runs no gh at all', { skip: POSIX_ONLY }, async () => {
  const before = ghCalls().length;
  for (const bad of ['-R/x', '--repo=x/y', 'acme', 'acme/shop;rm -rf ~', '../x', 'a/b/c', 'acme/ shop', '', 42, null, '-x/y', 'x/-y']) {
    const out = await fetchPrs(bad, { since: '2026-11-20' });
    assert.equal(out.status, 'error', String(bad));
    assert.deepEqual(out.items, []);
  }
  assert.equal((await fetchPrs('acme/shop', { since: 'yesterday' })).status, 'error');
  assert.equal(ghCalls().length, before, 'gh was not started');
  // a repository called .github is a real name
  assert.equal((await fetchPrs('acme/.github', { since: '2026-11-20' })).status, 'ok');
});

test('gh is started only for reading: pr list, pr view, auth status', { skip: POSIX_ONLY }, async () => {
  const before = ghCalls().length;
  for (const args of [['pr', 'merge', '12'], ['api', '-X', 'POST', 'x'], ['repo', 'delete', 'acme/shop'], ['pr'], []]) {
    const out = await runGh(args, { timeout: 2000 });
    assert.equal(out.ok, false);
    assert.match(out.error, /only reads/);
  }
  assert.equal(ghCalls().length, before);
  assert.equal((await runGh(['auth', 'status'], { timeout: 5000 })).ok, true);
});

test('repoNames: owner/name strings and readRepos entries, once each', () => {
  assert.deepEqual(repoNames({ repos: ['acme/shop', { path: '.', github: 'acme/shop' }, { path: 'api', github: 'acme/api' }, { path: 'x' }, 7] }), ['acme/shop', 'acme/api']);
  assert.deepEqual(repoNames({}), []);
});

test('a step names its pull requests as { repo, number }', () => {
  const plan = (prs) => ({ goals: [{ id: 'g1' }], steps: [{ id: 's1', goal: 'g1', prs }], rulings: [] });
  assert.deepEqual(validatePlan(plan([{ repo: 'acme/shop', number: 12 }])), []);
  assert.deepEqual(validatePlan(plan(undefined)), []);
  for (const bad of ['acme/shop#12', [{ repo: 'acme', number: 12 }], [{ repo: 'acme/shop', number: 0 }], [{ repo: 'acme/shop', number: '12' }], [{ repo: 'acme/shop', number: 1.5 }], [null]]) {
    assert.equal(validatePlan(plan(bad)).length, 1, JSON.stringify(bad));
    assert.match(validatePlan(plan(bad))[0], /Step s1: "prs"/);
  }
});

// ---------- the payload ----------

const PLAN = {
  goals: [{ id: 'g1', title: 'Refunds', touches: [] }, { id: 'g2', title: 'Search', touches: [] }],
  steps: [
    { id: 's1', goal: 'g1', title: 'List refunds', history: { '2026-12-01': 'in work' }, prs: [{ repo: 'acme/shop', number: 12 }] },
    { id: 's2', goal: 'g1', title: 'Export refunds', history: {}, prs: [{ repo: 'acme/shop', number: 13 }] },
    { id: 's3', goal: 'g2', title: 'Faster search', history: {}, prs: [{ repo: 'acme/shop', number: 14 }] },
    { id: 's4', goal: 'g2', title: 'Unlinked', history: {} },
  ],
  rulings: [{ id: 'r1', at: '2026-12-02T15:00:00.000Z', by: 'Todd', question: `Add refunds? ${HOSTILE}`, answer: 'Approved', changes: [{ op: 'add', kind: 'goal', id: 'g1' }], warnings: [] }],
};

async function record(repos = ['acme/shop', 'acme/other']) {
  const stateDir = tempDir('hub-github-state-');
  const env = { FLOORPLAN_HUB_STATE: stateDir };
  const dir = projectDir('shop', env);
  writeJsonAtomic(path.join(dir, 'hub.json'), { ...defaultSettings('shop', tempDir('hub-github-root-')), repos });
  writeJsonAtomic(path.join(dir, 'plan.json'), PLAN);
  return env;
}
async function shopPrs() {
  const got = await fetchPrs('acme/shop', { since: '2026-11-20' });
  return { 'acme/shop': got };
}

test('the payload: pull requests per repository with their stacks, and merge approvals for open ones into main', { skip: POSIX_ONLY }, async () => {
  const env = await record();
  const payload = await computeProject('shop', { prs: await shopPrs() }, env);
  const shop = payload.prs['acme/shop'];
  assert.equal(shop.status, 'ok');
  assert.equal(shop.items.length, SHOP.length);
  const p12 = shop.items.find((p) => p.number === 12);
  assert.equal(p12.openedOn, '2026-11-28');
  assert.equal(p12.closedOn, null);
  assert.equal(shop.items.find((p) => p.number === 10).closedOn, '2026-11-23');
  assert.deepEqual(plain(shop.stacks.find((s) => s.root === 12)), { root: 12, members: [12, 13], steps: ['s1', 's2'] });
  // a repository not read yet is there, waiting
  assert.deepEqual(plain(payload.prs['acme/other']), { status: 'reading', items: [], stacks: [] });

  const merges = payload.approvals.filter((a) => a.kind === 'merge');
  assert.deepEqual(merges.map((a) => a.number), [12, 14], 'open, not draft, into main; the stacked child, the draft and the one into develop are not');
  const m12 = merges[0];
  assert.deepEqual(plain({ ...m12, stacked: undefined }), {
    kind: 'merge', id: 'acme/shop#12', repo: 'acme/shop', number: 12, title: `Refund list ${HOSTILE}`, url: 'https://github.com/acme/shop/pull/12',
    checks: 'passing', review: 'approved', stackedOn: null, opened: '2026-11-28T15:00:00Z', steps: ['s1', 's2'], cr: null,
  });
  assert.deepEqual(plain(m12.stacked), [{ number: 13, title: 'Refund export', url: 'https://github.com/acme/shop/pull/13', checks: 'pending', review: 'waiting', draft: false, stackedOn: 12, steps: ['s2'], state: 'open' }]);

  // a linked open pull request with failing checks blocks its step
  assert.deepEqual(payload.blockers.filter((b) => b.kind === 'checks').map((b) => b.step), ['s3']);
  // rulings are dated events for the strip, in the project's time zone
  assert.deepEqual(plain(payload.events), [{ kind: 'ruling', id: 'r1', on: '2026-12-02', label: `Add refunds? ${HOSTILE}` }]);
});

test('an open pull request nobody has touched for weeks is still read, with its approval and blocker; closed ones keep the date window', { skip: POSIX_ONLY }, async () => {
  const quiet = [
    raw(30, { title: 'Quiet but open', createdAt: '2026-09-20T15:00:00Z', updatedAt: '2026-10-01T15:00:00Z', statusCheckRollup: [check('FAILURE')] }),
    raw(31, { title: 'Closed long ago', state: 'CLOSED', createdAt: '2026-09-20T15:00:00Z', closedAt: '2026-10-02T15:00:00Z', updatedAt: '2026-10-02T15:00:00Z' }),
    raw(32, { title: 'Merged lately', state: 'MERGED', createdAt: '2026-11-21T15:00:00Z', mergedAt: '2026-11-25T15:00:00Z', closedAt: '2026-11-25T15:00:00Z', updatedAt: '2026-11-25T15:00:00Z' }),
  ];
  fakes.setPrs({ 'acme/quiet': quiet });
  try {
    const before = ghCalls().length;
    const got = await fetchPrs('acme/quiet', { since: '2026-11-20' });
    assert.equal(got.status, 'ok');
    assert.deepEqual(got.items.map((p) => p.number).sort((a, b) => a - b), [30, 32], 'the quiet open one stays; the old closed one is outside the window');
    const calls = ghCalls().slice(before);
    assert.equal(calls.length, 2);
    assert.ok(calls.some((c) => c.includes('--state') && c[c.indexOf('--state') + 1] === 'open' && !c.includes('--search')), 'open ones are read without a date');
    assert.ok(calls.some((c) => c[c.indexOf('--state') + 1] === 'all' && c[c.indexOf('--search') + 1] === 'updated:>=2026-11-20'), 'the rest are read from the window');
    const env = await record(['acme/quiet']);
    writeJsonAtomic(path.join(projectDir('shop', env), 'plan.json'), {
      goals: [{ id: 'g1', title: 'Quiet', touches: [] }],
      steps: [{ id: 's1', goal: 'g1', title: 'Quiet step', history: {}, prs: [{ repo: 'acme/quiet', number: 30 }] }],
      rulings: [],
    });
    const payload = await computeProject('shop', { prs: { 'acme/quiet': got } }, env);
    assert.deepEqual(payload.approvals.filter((a) => a.kind === 'merge').map((a) => a.number), [30]);
    assert.deepEqual(payload.blockers.filter((b) => b.kind === 'checks').map((b) => b.step), ['s1']);
  } finally { fakes.setPrs({ 'acme/shop': SHOP }); }
});

test('when the two reads see one pull request in two states, the later one wins; a merge is never undone by an older open', { skip: POSIX_ONLY }, async () => {
  const at = (d) => `2026-12-0${d}T15:00:00Z`;
  fakes.setPrs({ 'acme/race': [
    raw(12, { title: 'Seen open', updatedAt: at(2) }),
    raw(12, { title: 'Seen merged', state: 'MERGED', mergedAt: at(3), closedAt: at(3), updatedAt: at(3) }),
    raw(13, { title: 'Closed, then reopened', state: 'CLOSED', closedAt: at(2), updatedAt: at(2) }),
    raw(13, { title: 'Reopened', updatedAt: at(4) }),
    raw(14, { title: 'Same time, merged', state: 'MERGED', mergedAt: at(3), closedAt: at(3) }),
    raw(14, { title: 'Same time, open' }),
  ] });
  try {
    const got = await fetchPrs('acme/race', { since: '2026-11-20' });
    const by = Object.fromEntries(got.items.map((p) => [p.number, p]));
    assert.deepEqual([by[12].state, by[13].state, by[14].state], ['merged', 'open', 'merged']);
  } finally { fakes.setPrs({ 'acme/shop': SHOP }); }
});

test('a fork\'s pull request on the same branch name is never a stacked one\'s base', async () => {
  const env = await record(['acme/shop']);
  const pr = (number, head, base, state = 'open', cross = false) => ({ repo: 'acme/shop', number, title: `PR ${number}`, url: `https://github.com/acme/shop/pull/${number}`, state, draft: false, opened: '2026-12-01T15:00:00Z', closed: state === 'open' ? null : '2026-12-02T15:00:00Z', merged: false, head, base, checks: 'passing', review: 'none', cross });
  const items = [pr(1, 'a', 'main'), pr(2, 'b', 'a', 'closed'), pr(3, 'b', 'a', 'open', true), pr(4, 'c', 'b')];
  const payload = await computeProject('shop', { prs: { 'acme/shop': { status: 'ok', items } } }, env);
  const m1 = payload.approvals.find((a) => a.kind === 'merge' && a.number === 1);
  assert.equal(m1.stacked.find((c) => c.number === 4).stackedOn, 2);
});

test('a release pull request from main and one from a fork\'s main leave the others their own merge approvals', async () => {
  const env = await record(['acme/shop']);
  const items = [
    { repo: 'acme/shop', number: 5, title: 'Release', url: 'https://github.com/acme/shop/pull/5', state: 'open', draft: false, opened: '2026-12-01T15:00:00Z', closed: null, merged: false, head: 'main', base: 'production', checks: 'passing', review: 'none', cross: false },
    { repo: 'acme/shop', number: 6, title: 'A', url: 'https://github.com/acme/shop/pull/6', state: 'open', draft: false, opened: '2026-12-01T15:00:00Z', closed: null, merged: false, head: 'feat-a', base: 'main', checks: 'passing', review: 'none', cross: false },
    { repo: 'acme/shop', number: 7, title: 'B', url: 'https://github.com/acme/shop/pull/7', state: 'open', draft: false, opened: '2026-12-01T15:00:00Z', closed: null, merged: false, head: 'feat-b', base: 'main', checks: 'passing', review: 'none', cross: false },
    { repo: 'acme/shop', number: 8, title: 'From a fork', url: 'https://github.com/acme/shop/pull/8', state: 'open', draft: false, opened: '2026-12-01T15:00:00Z', closed: null, merged: false, head: 'main', base: 'main', checks: 'none', review: 'waiting', cross: true },
  ];
  const payload = await computeProject('shop', { prs: { 'acme/shop': { status: 'ok', items } } }, env);
  const merges = payload.approvals.filter((a) => a.kind === 'merge');
  assert.deepEqual(merges.map((a) => [a.number, a.stacked.length]), [[6, 0], [7, 0], [8, 0]]);
});

test('a stacked pull request is shown on the open one of two that share its base branch', async () => {
  const env = await record(['acme/shop']);
  const pr = (number, head, base, state = 'open') => ({ repo: 'acme/shop', number, title: `PR ${number}`, url: `https://github.com/acme/shop/pull/${number}`, state, draft: false, opened: '2026-12-01T15:00:00Z', closed: state === 'open' ? null : '2026-12-02T15:00:00Z', merged: false, head, base, checks: 'passing', review: 'none', cross: false });
  const items = [pr(1, 'base1', 'main'), pr(2, 'feature', 'base1', 'closed'), pr(3, 'feature', 'base1'), pr(4, 'more', 'feature')];
  const payload = await computeProject('shop', { prs: { 'acme/shop': { status: 'ok', items } } }, env);
  const m1 = payload.approvals.find((a) => a.kind === 'merge' && a.number === 1);
  assert.deepEqual(m1.stacked.map((c) => [c.number, c.stackedOn]), [[2, 1], [3, 1], [4, 3]]);
});

test('a merge card\'s stack lists every pull request aimed at its branch: open, merged and closed, in the stack\'s order', async () => {
  const env = await record(['acme/shop']);
  const pr = (number, head, base, state = 'open') => ({ repo: 'acme/shop', number, title: `PR ${number}`, url: `https://github.com/acme/shop/pull/${number}`, state, draft: false, opened: '2026-12-01T15:00:00Z', closed: state === 'open' ? null : '2026-12-02T15:00:00Z', merged: state === 'merged', head, base, checks: 'passing', review: 'none', cross: false });
  const items = [pr(1, 'a', 'main'), pr(2, 'b', 'a', 'merged'), pr(3, 'c', 'b', 'closed'), pr(4, 'd', 'b')];
  const payload = await computeProject('shop', { prs: { 'acme/shop': { status: 'ok', items } } }, env);
  const m1 = payload.approvals.find((a) => a.kind === 'merge' && a.number === 1);
  assert.deepEqual(m1.stacked.map((c) => [c.number, c.state, c.stackedOn]), [[2, 'merged', 1], [3, 'closed', 2], [4, 'open', 2]]);
});

test('repository names match whatever their capitals', { skip: POSIX_ONLY }, async () => {
  const env = await record(['Acme/Shop', 'acme/shop']);
  const dir = projectDir('shop', env);
  writeJsonAtomic(path.join(dir, 'plan.json'), { ...PLAN, steps: PLAN.steps.map((s) => (s.id === 's1' ? { ...s, prs: [{ repo: 'ACME/shop', number: 12 }] } : s)) });
  const payload = await computeProject('shop', { prs: await shopPrs() }, env);
  assert.deepEqual(Object.keys(payload.prs), ['Acme/Shop']);
  assert.equal(payload.prs['Acme/Shop'].status, 'ok');
  assert.deepEqual(plain(payload.prs['Acme/Shop'].stacks.find((st) => st.root === 12).steps), ['s1', 's2']);
  assert.deepEqual(payload.approvals.filter((a) => a.kind === 'merge').map((a) => a.number), [12, 14]);
  assert.deepEqual(payload.blockers.filter((b) => b.kind === 'checks').map((b) => b.step), ['s3']);
  assert.deepEqual(repoNames({ repos: ['Acme/Shop', 'acme/shop', { github: 'ACME/SHOP' }] }), ['Acme/Shop']);
});

test('a draft that changes a step with an open pull request is a "started" conflict', { skip: POSIX_ONLY }, async () => {
  const env = await record();
  const { askQuestion } = await lib('record.mjs');
  const q = await askQuestion('shop', { question: 'Reword s3?', changes: [{ op: 'update', kind: 'step', id: 's3', value: { title: 'Search, faster' } }] }, env);
  assert.equal(q.ok, true);
  const payload = await computeProject('shop', { prs: await shopPrs() }, env);
  const decision = payload.approvals.find((a) => a.kind === 'decision');
  assert.deepEqual(decision.conflicts.map((c) => c.kind), ['started']);
  assert.match(decision.conflicts[0].message, /open pull request/);
});

// ---------- the page ----------

const FILES = ['70-hub.js', '71-hub-layout.js', '72-hub-goalrow.js', '73-hub-approvals.js', '74-hub-goals.js', '75-hub-strip.js'];
const HUB = { base: '/hub/', token: 'tok', project: 'shop', pageKey: 'pk', mapBase: '/p/shop/' };

async function stripPayload(overrides = {}) {
  const env = await record(['acme/shop']);
  const payload = await computeProject('shop', { prs: await shopPrs() }, env);
  payload.today = TODAY;
  // s1 stuck since 1 Dec, s3 held by its failing checks (no date)
  payload.blockers = [{ step: 's1', kind: 'stuck', reason: 'Step s1 has had the same status for 6 days.', since: '2026-11-28', from: '2026-12-01' }, { step: 's3', kind: 'checks', reason: 'A pull request for step s3 has failing checks.', since: null, from: TODAY }];
  const out = { ...payload, ...overrides };
  // the hub works out the default two weeks for the payload, from the payload's own today and blockers
  out.strip = stripRange(out, '2026-11-21', out.today);
  return out;
}
// the hub's strip route as the page sees it: { from, to, today, days, bars, rulings, reading } for the range asked
function stripAnswer(data, url, extra = {}) {
  const q = new URL(url, 'http://hub').searchParams;
  const from = q.get('from'), to = q.get('to');
  const problem = rangeProblem(from, to, data.today);
  if (problem) return { ok: false, status: 400, json: async () => ({ error: problem }) };
  return { ok: true, status: 200, json: async () => ({ ...stripRange(data, from, to), today: data.today, reading: false, ...extra }) };
}
async function page(data, answers = {}, { storage = {} } = {}) {
  const selected = [];
  const win = loadUi(FILES, {
    hub: HUB,
    storage,
    fetch: (url) => {
      if (/\/strip\?/.test(url)) return stripAnswer(data, url, answers.strip);
      const action = /\/(approve|decline|undo|refresh|check)$/.exec(url)?.[1];
      return { ok: true, status: 200, json: async () => (action ? (answers[action] || { ok: true }) : data) };
    },
  });
  await tick();
  win.FloorplanHub.on('select', (s) => selected.push(s));
  return { win, H: win.FloorplanHub, selected };
}
const byClass = (el, cls) => all(el).filter((x) => x.classList && x.classList.contains(cls));

test('a blocker says the day it began to hold the step up: a stuck one when the stuck days ran out, failing checks today', async () => {
  const { findBlockers } = await lib('blockers.mjs');
  const plan = { goals: [{ id: 'g1' }], steps: [
    { id: 's1', goal: 'g1', history: { '2026-11-28': 'in work' } },
    { id: 's2', goal: 'g1', history: { '2026-12-03': 'waiting on you' } },
  ], rulings: [] };
  const got = findBlockers({ plan, prs: { s1: [{ open: true, checks: 'failing' }] }, openQuestions: [], today: TODAY, stuckDays: 3 });
  assert.deepEqual(got.map((b) => [b.step, b.kind, b.since, b.from]), [
    ['s1', 'checks', null, TODAY],
    ['s1', 'stuck', '2026-11-28', '2026-12-01'],
  ]); // s2 waits on the owner: not a blocker
});

test('stripBars: one bar per stack, its days counted from the strip\'s first day, blocked from the day its step stuck', { skip: POSIX_ONLY }, async () => {
  const data = await stripPayload();
  const bars = plain(stripBars(data, '2026-11-21', TODAY));
  assert.deepEqual(bars, [
    { lane: 'acme/shop', root: 10, startDay: 0, endDay: 2, blockedFrom: null, steps: [] },
    { lane: 'acme/shop', root: 11, startDay: 3, endDay: 4, blockedFrom: null, steps: [] },
    { lane: 'acme/shop', root: 12, startDay: 7, endDay: 13, blockedFrom: 10, steps: ['s1', 's2'] },
    { lane: 'acme/shop', root: 14, startDay: 11, endDay: 13, blockedFrom: 13, steps: ['s3'] },
    { lane: 'acme/shop', root: 15, startDay: 12, endDay: 13, blockedFrom: null, steps: [] },
    { lane: 'acme/shop', root: 16, startDay: 12, endDay: 13, blockedFrom: null, steps: [] },
  ], 'the one closed before the strip began has no bar');
  // the strip's days end today, as the hub dates them
  assert.deepEqual(plain(stripDays('2026-11-21', TODAY)).slice(0, 1).concat(plain(stripDays('2026-11-21', TODAY)).slice(-1)), ['2026-11-21', '2026-12-04']);
  assert.equal(stripDays('2026-11-21', TODAY).length, 14);
  // the payload carries the default two weeks, ending on the payload's today
  assert.deepEqual([data.strip.from, data.strip.to, data.strip.days.length], ['2026-11-21', TODAY, 14]);
  assert.deepEqual(plain(data.strip.bars), bars);
  assert.deepEqual(plain(data.strip.rulings), [{ kind: 'ruling', id: 'r1', on: '2026-12-02', label: `Add refunds? ${HOSTILE}` }]);
});

test('the strip for any range: one day, a week in the past, sixty days; bars cut at the range\'s ends', { skip: POSIX_ONLY }, async () => {
  const data = await stripPayload();
  // one day, today: only what is open today, each a day long; #12 began before the range, so it starts at its edge
  const one = plain(stripRange(data, TODAY, TODAY));
  assert.deepEqual(one.days, [TODAY]);
  assert.deepEqual(one.bars, [
    { lane: 'acme/shop', root: 12, startDay: 0, endDay: 0, blockedFrom: 0, steps: ['s1', 's2'] },
    { lane: 'acme/shop', root: 14, startDay: 0, endDay: 0, blockedFrom: 0, steps: ['s3'] },
    { lane: 'acme/shop', root: 15, startDay: 0, endDay: 0, blockedFrom: null, steps: [] },
    { lane: 'acme/shop', root: 16, startDay: 0, endDay: 0, blockedFrom: null, steps: [] },
  ]);
  assert.deepEqual(one.rulings, [], 'the ruling of 2 Dec is outside the range');
  // a week that ended before today: the open #12 is drawn to the range's last day; it was not yet stuck then
  const week = plain(stripRange(data, '2026-11-24', '2026-11-30'));
  assert.equal(week.days.length, 7);
  assert.deepEqual([week.days[0], week.days[6]], ['2026-11-24', '2026-11-30']);
  assert.deepEqual(week.bars, [
    { lane: 'acme/shop', root: 11, startDay: 0, endDay: 1, blockedFrom: null, steps: [] },
    { lane: 'acme/shop', root: 12, startDay: 4, endDay: 6, blockedFrom: null, steps: ['s1', 's2'] },
  ], 'what merged before it and what opened after it have no bar');
  // sixty days: the one closed before the two weeks is back
  const sixty = plain(stripRange(data, '2026-10-06', TODAY));
  assert.equal(sixty.days.length, 60);
  assert.deepEqual([sixty.days[0], sixty.days[59]], ['2026-10-06', TODAY]);
  assert.deepEqual(sixty.bars.map((b) => [b.root, b.startDay, b.endDay, b.blockedFrom]), [
    [9, 35, 44, null], [10, 40, 48, null], [11, 49, 50, null], [12, 53, 59, 56], [14, 57, 59, 59], [15, 58, 59, null], [16, 58, 59, null],
  ]);
  assert.deepEqual(sixty.rulings.map((r) => r.on), ['2026-12-02']);
});

test('a range\'s rules: dates written YYYY-MM-DD, the first on or before the last, the last at most today, 1 to 182 days', () => {
  assert.equal(rangeProblem(TODAY, TODAY, TODAY), null);
  assert.equal(rangeProblem('2026-06-06', TODAY, TODAY), null, '182 days');
  for (const [from, to, words] of [
    ['yesterday', TODAY, /first day.*YYYY-MM-DD/], [TODAY, '2026-12-4', /last day.*YYYY-MM-DD/], ['2026-02-30', '2026-03-02', /first day.*YYYY-MM-DD/], [null, TODAY, /first day/],
    ['2026-12-03', '2026-12-01', /first day comes after the last day/],
    ['2026-12-01', '2026-12-05', /last day is after today, 2026-12-04/],
    ['2026-06-05', TODAY, /at most 182 days.*183 days/],
  ]) assert.match(String(rangeProblem(from, to, TODAY)), words, `${from} to ${to}`);
});

test('the strip: lanes, bars with their titles as text, the rulings lane, and a bar click selects its pull request', { skip: POSIX_ONLY }, async () => {
  const data = await stripPayload();
  const { win, H, selected } = await page(data);
  const strip = H.slots.strip;
  const text = textOf(strip);
  assert.match(text, /Last two weeks/);
  assert.match(text, /21 Nov 2026 to 4 Dec 2026/);
  assert.match(text, /shop/);
  assert.match(text, /Rulings and reports/);
  assert.ok(text.includes(`Refund list ${HOSTILE}`), 'a pull request title with markup shows as text');
  assert.deepEqual(all(win.document.body).filter((x) => x.innerHTML).map((x) => x.tagName), [], 'nothing is put in as HTML');
  const bars = byClass(strip, 'hub-bar');
  assert.equal(bars.length, 6);
  const b12 = bars.find((b) => b.dataset.pr === 'acme/shop#12');
  assert.match(textOf(b12), /Blocked since 1 Dec 2026/);
  assert.ok(b12.classList.contains('hub-open'));
  assert.ok(bars.find((b) => b.dataset.pr === 'acme/shop#10').classList.contains('hub-merged'));
  assert.ok(bars.find((b) => b.dataset.pr === 'acme/shop#11').classList.contains('hub-closed'));
  // the stack's count
  assert.match(textOf(b12), /\b2\b/);
  // the ruling is a dot on its day with its words
  const dots = byClass(strip, 'hub-ev');
  assert.equal(dots.length, 1);
  assert.match(dots[0].getAttribute('aria-label'), /Ruling: Add refunds\?.*2 Dec 2026/);

  b12.dispatch('click');
  assert.deepEqual(plain(selected.at(-1)), { kind: 'pr', id: 'acme/shop#12', label: `Refund list ${HOSTILE}` });
  // with a selection, the bars it is not linked to are dimmed
  const after = byClass(H.slots.strip, 'hub-bar');
  assert.equal(after.find((b) => b.dataset.pr === 'acme/shop#12').classList.contains('hub-dim'), false);
  assert.equal(after.find((b) => b.dataset.pr === 'acme/shop#12').classList.contains('hub-sel'), true);
  assert.equal(after.find((b) => b.dataset.pr === 'acme/shop#14').classList.contains('hub-dim'), true);
  // selecting the goal g2 lights the bar of its step s3 only
  H.select({ kind: 'goal', id: 'g2', label: 'Search' });
  const g2 = byClass(H.slots.strip, 'hub-bar');
  assert.deepEqual(g2.filter((b) => !b.classList.contains('hub-dim')).map((b) => b.dataset.pr), ['acme/shop#14']);
  // clicking the selected bar again clears the selection
  H.select({ kind: 'pr', id: 'acme/shop#12', label: 'x' });
  byClass(H.slots.strip, 'hub-bar').find((b) => b.dataset.pr === 'acme/shop#12').dispatch('click');
  assert.equal(selected.at(-1), null);
});

test('a selected pull request lights its steps in Goals and their cards on the map', { skip: POSIX_ONLY }, async () => {
  const data = await stripPayload();
  data.mapIds = { 'GET /api/refunds': 'r:3' };
  data.plan = { ...data.plan, steps: data.plan.steps.map((s) => (s.id === 's2' ? { ...s, touches: ['GET /api/refunds'] } : s)) };
  const marks = [];
  const win = loadUi(FILES, { hub: HUB, floorplan: { markCards: (m) => marks.push(m) }, fetch: () => ({ ok: true, status: 200, json: async () => data }) });
  await tick();
  const H = win.FloorplanHub;
  H.select({ kind: 'pr', id: 'acme/shop#12', label: 'Refund list' });
  assert.deepEqual(plain(marks.at(-1)['r:3']), ['hub-lit']);
  const goals = H.lib.body('goals');
  const lit = all(goals).filter((x) => x.classList && x.classList.contains('hub-step') && x.classList.contains('hub-sel'));
  assert.deepEqual(lit.map((x) => textOf(x)).map((t) => /List refunds|Export refunds/.exec(t)[0]), ['List refunds', 'Export refunds']);
});

test('when GitHub is not signed in, the strip says so and the rest of the page works', { skip: POSIX_ONLY }, async () => {
  const data = await stripPayload();
  data.prs = { 'acme/shop': { ...data.prs['acme/shop'], status: 'signed-out' } };
  const { H } = await page(data);
  assert.match(textOf(H.slots.strip), /GitHub is not signed in on this computer: run gh auth login/);
  // the last good bars stay, and the approvals still show
  assert.equal(byClass(H.slots.strip, 'hub-bar').length, 6);
  assert.match(textOf(H.lib.body('approvals')), /Refund list/);

  const missing = await page({ ...data, prs: { 'acme/shop': { status: 'missing', items: [], stacks: [] } }, approvals: [] });
  assert.match(textOf(missing.H.slots.strip), /gh.*is not installed on this computer/);
  const failed = await page({ ...data, prs: { 'acme/shop': { status: 'error', message: `HTTP 502 ${HOSTILE}`, items: [], stacks: [] } } });
  assert.ok(textOf(failed.H.slots.strip).includes(`acme/shop could not be read: HTTP 502 ${HOSTILE}`));
  const none = await page({ ...data, prs: {}, approvals: [] });
  assert.match(textOf(none.H.slots.strip), /names no GitHub repositories/);
});

test('the strip\'s button reads Check the PRs, asks the hub with the page key, then says what moved', { skip: POSIX_ONLY }, async () => {
  const data = await stripPayload();
  const press = async (answer) => {
    const { win, H } = await page(data, { check: answer });
    const b = all(H.slots.strip).find((x) => x.tagName === 'BUTTON' && x.textContent === 'Check the PRs');
    assert.ok(b, 'the button');
    b.dispatch('click');
    await tick();
    return { win, text: textOf(H.slots.strip) };
  };
  const two = await press({ ok: true, moved: [{ step: 't3', status: 'in review' }, { step: 't5', status: 'done' }], unread: [] });
  const sent = two.win.__fetches.find((f) => f.url.endsWith('/api/projects/shop/check'));
  assert.ok(sent, 'check was posted');
  assert.equal(sent.method, 'POST');
  assert.equal(sent.headers['x-hub-page'], 'pk');
  assert.match(two.text, /2 steps moved: t3 to In review, t5 to Done/);
  assert.match((await press({ ok: true, moved: [{ step: 't3', status: 'in work' }], unread: [] })).text, /1 step moved: t3 to In progress/);
  assert.match((await press({ ok: true, moved: [], unread: [] })).text, /No steps moved/);
  // the report is in a live region that stays on the page across redraws, so a screen reader announces it
  const { H: H2 } = await page(data, { check: { ok: true, moved: [], unread: [] } });
  const status = () => all(H2.slots.strip).filter((x) => x.getAttribute && x.getAttribute('role') === 'status' && x.classList.contains('hub-check-report'));
  assert.equal(status().length, 1, 'there before any press');
  const region = status()[0];
  all(H2.slots.strip).find((x) => x.tagName === 'BUTTON' && x.textContent === 'Check the PRs').dispatch('click');
  await tick();
  assert.equal(status()[0], region, 'the same element');
  assert.equal(region.textContent, 'No steps moved.');
  // while a wider range is being read, its note does not stand beside a report
  const { H: H3 } = await page(data, { check: { ok: true, moved: [], unread: [] }, strip: { reading: true } });
  all(H3.slots.strip).find((x) => x.tagName === 'BUTTON' && x.textContent === '4 weeks').dispatch('click');
  await tick();
  assert.match(textOf(H3.slots.strip), /Reading pull requests from GitHub back to/, 'the wider range is being read');
  all(H3.slots.strip).find((x) => x.tagName === 'BUTTON' && x.textContent === 'Check the PRs').dispatch('click');
  await tick();
  H3.select({ kind: 'goal', id: 'g1', label: 'x' });
  await tick();
  assert.match(textOf(H3.slots.strip), /No steps moved\./);
  assert.doesNotMatch(textOf(H3.slots.strip), /Reading pull requests from GitHub back to/);
  const unread = await press({ ok: true, moved: [], unread: ['o/shop#13', 'o/shop#14'] });
  assert.match(unread.text, /No steps moved\. Could not read: o\/shop#13, o\/shop#14/);
  assert.match((await press({ ok: false, error: 'Run gh auth login to sign in to GitHub.' })).text, /Run gh auth login to sign in to GitHub\./);
  assert.ok(!all((await page(data)).H.slots.strip).some((x) => x.tagName === 'BUTTON' && x.textContent === 'Refresh'), 'Refresh is gone');
});

test('while Check the PRs runs, the strip says so', { skip: POSIX_ONLY }, async () => {
  const data = await stripPayload();
  let answer;
  const win = loadUi(FILES, {
    hub: HUB,
    fetch: (url) => {
      if (/\/strip\?/.test(url)) return stripAnswer(data, url);
      if (/\/check$/.test(url)) return new Promise((r) => { answer = r; });
      return { ok: true, status: 200, json: async () => data };
    },
  });
  await tick();
  const H = win.FloorplanHub;
  all(H.slots.strip).find((x) => x.tagName === 'BUTTON' && x.textContent === 'Check the PRs').dispatch('click');
  await tick();
  const b = all(H.slots.strip).find((x) => x.tagName === 'BUTTON' && x.classList.contains('hub-check'));
  assert.equal(b.textContent, 'Checking the pull requests...');
  assert.equal(b.disabled, true);
  answer({ ok: true, status: 200, json: async () => ({ ok: true, moved: [], unread: [] }) });
  await tick();
  assert.match(textOf(H.slots.strip), /No steps moved/);
});

// ---------- the strip's range ----------

const STRIP_KEY = 'floorplan-hub:strip:shop';
const button = (root, words) => all(root).find((x) => x.tagName === 'BUTTON' && x.textContent === words);
const field = (root, name) => all(root).find((x) => x.tagName === 'INPUT' && x.getAttribute('aria-label') === name);
const stripAsks = (win) => win.__fetches.filter((f) => /\/api\/projects\/shop\/strip\?/.test(f.url)).map((f) => {
  const q = new URL(f.url, 'http://hub').searchParams;
  return [q.get('from'), q.get('to'), f.headers && f.headers['x-hub-token']];
});
const dayHeads = (strip) => byClass(strip, 'hub-dh');

test('the range control: 2 weeks by default from the payload, presets ask the hub for their range, each with its title', { skip: POSIX_ONLY }, async () => {
  const data = await stripPayload();
  const { win, H } = await page(data);
  const strip = H.slots.strip;
  for (const words of ['1 week', '2 weeks', '4 weeks', 'Custom']) assert.ok(button(strip, words), words);
  assert.equal(button(strip, '2 weeks').getAttribute('aria-pressed'), 'true');
  assert.equal(button(strip, '1 week').getAttribute('aria-pressed'), 'false');
  assert.deepEqual(stripAsks(win), [], 'the default two weeks come with the payload');
  assert.equal(dayHeads(strip).length, 14);
  assert.ok(all(strip).filter((x) => x.classList && x.classList.contains('hub-range-custom')).every((x) => x.hidden), 'the date fields wait for Custom');

  button(strip, '1 week').dispatch('click');
  await tick();
  assert.deepEqual(stripAsks(win), [['2026-11-28', TODAY, 'tok']]);
  assert.match(textOf(strip), /Last week/);
  assert.match(textOf(strip), /28 Nov 2026 to 4 Dec 2026/);
  assert.equal(dayHeads(strip).length, 7);
  assert.equal(button(strip, '1 week').getAttribute('aria-pressed'), 'true');
  assert.equal(byClass(strip, 'hub-now').length, 1, 'today is in the range, so its line shows');

  button(strip, '4 weeks').dispatch('click');
  await tick();
  assert.deepEqual(stripAsks(win).at(-1), ['2026-11-07', TODAY, 'tok']);
  assert.match(textOf(strip), /Last four weeks/);
  assert.equal(dayHeads(strip).length, 28);
  assert.equal(byClass(strip, 'hub-bar').length, 7, 'the one closed on 19 Nov is in four weeks');
  assert.equal(JSON.parse(win.localStorage.getItem(STRIP_KEY)).preset, 28, 'the choice is kept for this project');

  button(strip, '2 weeks').dispatch('click');
  await tick();
  assert.match(textOf(strip), /Last two weeks/);
  assert.equal(dayHeads(strip).length, 14);
});

test('Custom: From, To and Apply draw any range; a broken range is not applied and the control says why', { skip: POSIX_ONLY }, async () => {
  const data = await stripPayload();
  const { win, H } = await page(data);
  const strip = H.slots.strip;
  button(strip, 'Custom').dispatch('click');
  await tick();
  const from = field(strip, 'From'), to = field(strip, 'To');
  assert.ok(from && to);
  assert.deepEqual([from.type, to.type], ['date', 'date']);
  assert.equal(to.getAttribute('max'), TODAY, 'no day after today can be picked');
  assert.deepEqual([from.value, to.value], ['2026-11-21', TODAY], 'the fields start at the range shown');
  assert.ok(all(strip).filter((x) => x.classList && x.classList.contains('hub-range-custom')).every((x) => !x.hidden));
  assert.deepEqual(stripAsks(win), [], 'Custom alone changes nothing');

  const broken = [
    ['2026-12-03', '2026-12-01', /The first day comes after the last day/],
    ['2026-12-01', '2026-12-05', /The last day is after today, 4 Dec 2026/],
    ['2026-06-05', TODAY, /at most 182 days.*183 days/],
    ['', TODAY, /Choose a first day and a last day/],
  ];
  for (const [f, t, words] of broken) {
    from.value = f; to.value = t;
    button(strip, 'Apply').dispatch('click');
    await tick();
    const said = byClass(strip, 'hub-range-why').map((x) => x.textContent).join(' ');
    assert.match(said, words, `${f} to ${t}`);
    assert.match(textOf(strip), /Last two weeks/, 'the old range stays');
    assert.equal(dayHeads(strip).length, 14);
  }
  assert.deepEqual(stripAsks(win), [], 'a broken range is never sent');
  assert.equal(win.localStorage.getItem(STRIP_KEY), null, 'nor kept');

  from.value = '2026-10-06'; to.value = TODAY;
  button(strip, 'Apply').dispatch('click');
  await tick();
  assert.deepEqual(stripAsks(win), [['2026-10-06', TODAY, 'tok']]);
  assert.equal(byClass(strip, 'hub-range-why').map((x) => x.textContent).join(''), '', 'the reason goes once the range applies');
  assert.match(textOf(strip), /6 Oct 2026 to 4 Dec 2026/);
  assert.doesNotMatch(textOf(strip), /Last two weeks/);
  assert.equal(dayHeads(strip).length, 60);
  assert.equal(byClass(strip, 'hub-bar').length, 7);
  assert.equal(button(strip, 'Custom').getAttribute('aria-pressed'), 'true');
  // the grid gives each of the sixty days a column, so a long range scrolls rather than squeezes
  const grid = byClass(strip, 'hub-sgrid')[0];
  assert.match(grid.style.gridTemplateColumns, /repeat\(60,/);

  // a range in the past: no today line
  from.value = '2026-11-24'; to.value = '2026-11-30';
  button(strip, 'Apply').dispatch('click');
  await tick();
  assert.match(textOf(strip), /24 Nov 2026 to 30 Nov 2026/);
  assert.equal(byClass(strip, 'hub-now').length, 0);
  assert.equal(dayHeads(strip).filter((x) => x.classList.contains('hub-today')).length, 0);
});

test('the choice survives a reload; a preset keeps ending today, a custom range keeps its dates', { skip: POSIX_ONLY }, async () => {
  const data = await stripPayload();
  const first = await page(data);
  button(first.H.slots.strip, 'Custom').dispatch('click');
  field(first.H.slots.strip, 'From').value = '2026-10-06';
  field(first.H.slots.strip, 'To').value = '2026-11-30';
  button(first.H.slots.strip, 'Apply').dispatch('click');
  await tick();
  const kept = first.win.localStorage.getItem(STRIP_KEY);
  assert.ok(kept);

  // reloaded a week later: the custom range is the same dates
  const later = await stripPayload();
  later.today = '2026-12-11';
  later.strip = stripRange(later, '2026-11-28', '2026-12-11');
  const again = await page(later, {}, { storage: { [STRIP_KEY]: kept } });
  assert.deepEqual(stripAsks(again.win), [['2026-10-06', '2026-11-30', 'tok']]);
  assert.match(textOf(again.H.slots.strip), /6 Oct 2026 to 30 Nov 2026/);
  assert.equal(button(again.H.slots.strip, 'Custom').getAttribute('aria-pressed'), 'true');
  assert.deepEqual([field(again.H.slots.strip, 'From').value, field(again.H.slots.strip, 'To').value], ['2026-10-06', '2026-11-30'], 'the fields show the remembered dates');

  // a remembered "1 week" ends on the payload's today, whatever day it was chosen
  const week = await page(later, {}, { storage: { [STRIP_KEY]: JSON.stringify({ preset: 7 }) } });
  assert.deepEqual(stripAsks(week.win), [['2026-12-05', '2026-12-11', 'tok']]);
  assert.match(textOf(week.H.slots.strip), /Last week/);
  assert.match(textOf(week.H.slots.strip), /5 Dec 2026 to 11 Dec 2026/);
  // a remembered "2 weeks" is the payload's own
  const two = await page(later, {}, { storage: { [STRIP_KEY]: JSON.stringify({ preset: 14 }) } });
  assert.deepEqual(stripAsks(two.win), []);
  // anything else remembered is the default
  for (const junk of ['{"preset":9}', '{"from":"x","to":"y"}', 'not json', '{"from":"2026-12-01","to":"2026-11-01"}']) {
    const j = await page(later, {}, { storage: { [STRIP_KEY]: junk } });
    assert.deepEqual(stripAsks(j.win), [], junk);
    assert.match(textOf(j.H.slots.strip), /Last two weeks/, junk);
  }
});

test('another range is asked again after each payload; while the hub reads further back the strip says Reading...', { skip: POSIX_ONLY }, async () => {
  const data = await stripPayload();
  const { win, H } = await page(data, { strip: { reading: true } });
  const strip = H.slots.strip;
  button(strip, '4 weeks').dispatch('click');
  await tick();
  assert.match(textOf(strip), /Reading pull requests from GitHub back to 7 Nov 2026\.\.\./);
  const asked = stripAsks(win).length;
  win.__events[0].emit('plan', data);
  await tick();
  assert.equal(stripAsks(win).length, asked + 1, 'a fresh payload asks for the range again');
  // a range further back than the hub reads says so
  const old = await page(data, { strip: { partial: true } });
  button(old.H.slots.strip, '4 weeks').dispatch('click');
  await tick();
  assert.match(textOf(old.H.slots.strip), /The hub reads pull requests back to 5 Jun 2026 at most, so earlier ones may be missing from this range/);
  // a route that refuses the range (today moved on, say) says why, in its words
  const refusing = await page(data);
  refusing.win.fetch = async (url) => (/\/strip\?/.test(url) ? { ok: false, status: 400, json: async () => ({ error: `The last day is after today ${HOSTILE}` }) } : { ok: true, status: 200, json: async () => data });
  button(refusing.H.slots.strip, '1 week').dispatch('click');
  await tick();
  assert.ok(textOf(refusing.H.slots.strip).includes(`The last day is after today ${HOSTILE}`));
  // when GitHub had more pull requests than the hub reads at once, the strip says so
  const many = await stripPayload();
  many.prs = { 'acme/shop': { ...many.prs['acme/shop'], limited: true, limit: 400 } };
  const m = await page(many);
  assert.match(textOf(m.H.slots.strip), /GitHub has more pull requests for acme\/shop than the hub reads at once \(400\)/);
});

test('a merge card: its title leads with repository and number, review and checks, Open on GitHub leads and no Approve, the stacked child inside', { skip: POSIX_ONLY }, async () => {
  const data = await stripPayload();
  const { H, selected } = await page(data);
  const body = H.lib.body('approvals');
  const cards = all(body).filter((x) => x.dataset && x.dataset.approval);
  const card = cards.find((c) => c.dataset.approval === 'acme/shop#12');
  assert.ok(card);
  const text = textOf(card);
  assert.match(text, /pull request/);
  assert.match(text, /into main/);
  const h3 = all(card).find((x) => x.tagName === 'H3');
  assert.equal(h3.textContent, `shop #12: Refund list ${HOSTILE}`, 'the title says which pull request it is');
  assert.ok(!all(card).some((x) => x.classList && x.classList.contains('hub-mono') && /#12/.test(x.textContent)), 'the number is not repeated above');
  const marks = byClass(card, 'hub-mk').map((x) => x.textContent);
  assert.ok(marks.includes('approved') && marks.includes('passing'), marks.join(', '));
  assert.equal(all(card).filter((x) => x.tagName === 'BUTTON' && x.textContent === 'Approve').length, 0, 'no dead Approve button');
  assert.match(text, /Merge it on GitHub: the hub only reads GitHub\./);
  const acts = byClass(card, 'hub-acts')[0];
  const first = acts.children[0];
  assert.equal(first.tagName, 'A', 'Open on GitHub leads');
  assert.equal(first.textContent, 'Open on GitHub');
  assert.ok(first.classList.contains('primary'));
  assert.equal(first.getAttribute('href'), 'https://github.com/acme/shop/pull/12');
  assert.equal(first.getAttribute('rel'), 'noopener noreferrer');
  assert.equal(acts.children[1].textContent, 'Review on map');
  // the stacked child: in the stack list, with its state and no button
  const rows = all(byClass(card, 'hub-stack')[0]).filter((x) => x.tagName === 'LI');
  assert.equal(rows.length, 1);
  assert.match(textOf(rows[0]), /#13 Refund export/);
  assert.equal(all(byClass(card, 'hub-stack')[0]).filter((x) => x.tagName === 'BUTTON').length, 0);
  assert.equal(byClass(card, 'hub-child').length, 0, 'the old child block is gone');
  // the failing one says so
  const c14 = cards.find((c) => c.dataset.approval === 'acme/shop#14');
  assert.ok(byClass(c14, 'hub-mk').some((x) => x.textContent === 'failing' && x.classList.contains('hub-fail')));
  assert.ok(byClass(c14, 'hub-mk').some((x) => x.textContent === 'changes requested'));
  // Review on map selects the pull request (its steps and cards light up)
  all(card).find((x) => x.tagName === 'BUTTON' && x.textContent === 'Review on map').dispatch('click');
  assert.deepEqual(plain(selected.at(-1)), { kind: 'pr', id: 'acme/shop#12', label: `Refund list ${HOSTILE}` });
  const again = all(H.lib.body('approvals')).find((x) => x.dataset && x.dataset.approval === 'acme/shop#12');
  assert.ok(again.classList.contains('hub-sel'));
});

test('a merge card shows its stack: Stack of N under the title, each pull request linked with its state, one note', { skip: POSIX_ONLY }, async () => {
  const data = await stripPayload();
  data.approvals = data.approvals.map((a) => (a.id === 'acme/shop#12'
    ? { ...a, stacked: [...a.stacked,
      { number: 15, title: `Merged part ${HOSTILE}`, url: 'https://github.com/acme/shop/pull/15', checks: 'passing', review: 'approved', draft: false, stackedOn: 13, steps: [], state: 'merged' },
      { number: 16, title: 'x'.repeat(80), url: 'https://evil.example/16', checks: 'none', review: 'none', draft: false, stackedOn: 15, steps: [], state: 'closed' },
      { number: 17, title: `${'y'.repeat(58)}\u{1F600}tail and more words to pass the cut`, url: 'https://github.com/acme/shop/pull/17', checks: 'passing', review: 'approved', draft: true, stackedOn: 16, steps: [], state: 'open' },
      { number: 18, title: 'No state', url: 'https://github.com/acme/shop/pull/18', checks: 'passing', review: 'approved', draft: false, stackedOn: 17, steps: [] }] }
    : a));
  const { H } = await page(data);
  const cards = all(H.lib.body('approvals')).filter((x) => x.dataset && x.dataset.approval);
  const card = cards.find((c) => c.dataset.approval === 'acme/shop#12');
  assert.match(textOf(card), /Stack of 5\./);
  const ul = byClass(card, 'hub-stack')[0];
  const rows = all(ul).filter((x) => x.tagName === 'LI');
  assert.equal(rows.length, 5);
  const links = (r) => all(r).filter((x) => x.tagName === 'A');
  const r13 = rows.find((r) => /#13/.test(textOf(r)));
  const r15 = rows.find((r) => /#15/.test(textOf(r)));
  const r16 = rows.find((r) => /#16/.test(textOf(r)));
  assert.equal(links(r15).length, 1);
  assert.equal(links(r15)[0].getAttribute('href'), 'https://github.com/acme/shop/pull/15');
  assert.equal(links(r15)[0].getAttribute('target'), '_blank');
  assert.equal(links(r15)[0].getAttribute('rel'), 'noopener noreferrer');
  assert.ok(byClass(r15, 'hub-mk').some((x) => x.textContent === 'merged'));
  assert.equal(links(r16).length, 0, 'not a GitHub address: no link');
  assert.ok(byClass(r16, 'hub-mk').some((x) => x.textContent === 'closed'));
  assert.ok(textOf(r16).includes('x'.repeat(59) + '\u2026') && !textOf(r16).includes('x'.repeat(61)), 'a long title is cut');
  const marks = (r) => byClass(r, 'hub-mk').map((x) => x.textContent);
  const r17 = rows.find((r) => /#17/.test(textOf(r)));
  const r18 = rows.find((r) => /#18/.test(textOf(r)));
  assert.ok(marks(r17).includes('draft') && !marks(r17).includes('open'), 'an open draft shows draft, not open');
  assert.ok(textOf(r17).includes('y'.repeat(58) + '\u{1F600}\u2026'), 'cut by characters');
  assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])/.test(textOf(r17)), 'no half of an emoji');
  assert.ok(marks(r18).includes('open'), 'no state is drawn as open');
  assert.ok(marks(r18).length > 1, 'with its review and checks');
  for (const r of [r15, r16]) assert.equal(marks(r).length, 1, 'merged and closed: state only, no review or checks');
  const m13 = byClass(r13, 'hub-mk').map((x) => x.textContent);
  assert.ok(m13.includes('open') && m13.includes('waiting') && m13.includes('pending'), m13.join(', '));
  assert.equal(all(ul).filter((x) => x.tagName === 'BUTTON').length, 0);
  assert.match(textOf(card), /These merge into its stack, not into main\. No merge button: once merged all the way into its branch, they reach main with #12\./);
  const c14 = cards.find((c) => c.dataset.approval === 'acme/shop#14');
  assert.equal(byClass(c14, 'hub-stack').length, 0, 'no stack, none of it');
  assert.doesNotMatch(textOf(c14), /Stack of/);
});

test('an address that is not GitHub\'s gets no link', { skip: POSIX_ONLY }, async () => {
  const data = await stripPayload();
  data.approvals = data.approvals.map((a) => (a.kind === 'merge' ? { ...a, url: 'https://example.com/x', stacked: a.stacked.map((c) => ({ ...c, url: 'https://example.com/y' })) } : a));
  const { H } = await page(data);
  const body = H.lib.body('approvals');
  assert.equal(all(body).filter((x) => x.tagName === 'A').length, 0);
  const card = all(body).find((x) => x.dataset && x.dataset.approval === 'acme/shop#12');
  assert.equal(byClass(card, 'hub-acts')[0].children[0].textContent, 'Review on map', 'Review on map alone');
  assert.match(textOf(card), /Merge it on GitHub: the hub only reads GitHub\./);
});

// ---------- the hub ----------

test('the hub reads pull requests when it starts and when the page asks, and keeps the last good ones when gh fails', { skip: POSIX_ONLY }, async () => {
  const programs = fakePrograms();
  programs.setPrs({ 'acme/shop': SHOP });
  const root = tempDir('hub-github-root-');
  try {
    await withHub(async (hub) => {
      const payload = async () => (await hub.get('/hub/api/projects/shop')).json();
      await hub.post('/hub/api/projects/shop/refresh', {}, { page: true });
      let p;
      for (let i = 0; i < 100; i++) { p = await payload(); if (p.prs['acme/shop'] && p.prs['acme/shop'].status === 'ok') break; await new Promise((r) => setTimeout(r, 50)); }
      assert.equal(p.prs['acme/shop'].status, 'ok', 'read when the page asked');
      assert.equal(p.prs['acme/shop'].items.length, SHOP.length);
      assert.deepEqual(p.approvals.filter((a) => a.kind === 'merge').map((a) => a.number), [12, 14]);
      const sinceArg = windowed(programs.calls('gh')).at(-1)[9];
      assert.match(sinceArg, /^updated:>=\d{4}-\d{2}-\d{2}$/);
      const since = sinceArg.slice('updated:>='.length);
      assert.equal(Math.round((Date.parse(p.today) - Date.parse(since)) / 86400000), 14, 'since is 14 days before today');

      // refresh is the page's alone
      assert.equal((await hub.post('/hub/api/projects/shop/refresh', {})).status, 403);
      // an open page gets the fresh payload after a refresh
      const seen = [];
      let buf = '';
      const req = http.get(`${hub.url}/hub/api/projects/shop/events?token=${hub.token}`, (res) => {
        res.setEncoding('utf8');
        res.on('data', (d) => {
          buf += d;
          for (let i; (i = buf.indexOf('\n\n')) >= 0; buf = buf.slice(i + 2)) {
            const data = /^data: (.*)$/m.exec(buf.slice(0, i))?.[1];
            if (/^event: plan$/m.test(buf.slice(0, i)) && data) seen.push(JSON.parse(data));
          }
        });
      });
      req.on('error', () => {});
      try {
        for (let i = 0; i < 100 && !seen.length; i++) await new Promise((res) => setTimeout(res, 30));
        programs.setGhMode('signed-out');
        const r = await hub.post('/hub/api/projects/shop/refresh', {}, { page: true });
        assert.equal(r.status, 200);
        assert.equal((await r.json()).ok, true);
        for (let i = 0; i < 100 && !seen.some((x) => x.prs['acme/shop'].status === 'signed-out'); i++) await new Promise((res) => setTimeout(res, 30));
        assert.ok(seen.some((x) => x.prs['acme/shop'].status === 'signed-out'), 'the open page got the new status');
      } finally { req.destroy(); }
      p = await payload();
      assert.equal(p.prs['acme/shop'].status, 'signed-out');
      assert.equal(p.prs['acme/shop'].items.length, SHOP.length, 'the last good list stays');
      programs.setGhMode('ok');
      assert.equal((await hub.post('/hub/api/projects/nobody/refresh', {}, { page: true })).status, 404);
      // a repository name that is not owner/name, even "__proto__", is a repository like any other, in error
      assert.equal(p.prs.__proto__ && p.prs.__proto__.status, 'error');
    }, { programs, projects: [{ name: 'shop', root, settings: { repos: ['acme/shop', '__proto__'] } }] });
  } finally { programs.cleanup(); }
});

test('the strip route: a range\'s days, bars and rulings for the token, read only; a wider range reads GitHub further back once', { skip: POSIX_ONLY }, async () => {
  const programs = fakePrograms();
  // PR 9 closed 20 days before the real today, so it is outside the default two weeks and inside sixty days on any date
  const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10) + 'T15:00:00Z';
  programs.setPrs({ 'acme/shop': SHOP.map((x) => (x.number === 9 ? { ...x, createdAt: daysAgo(25), closedAt: daysAgo(20) } : x)) });
  const root = tempDir('hub-github-root-');
  try {
    await withHub(async (hub) => {
      const payload = async () => (await hub.get('/hub/api/projects/shop')).json();
      await hub.post('/hub/api/projects/shop/refresh', {}, { page: true });
      let p;
      for (let i = 0; i < 100; i++) { p = await payload(); if (p.prs['acme/shop'] && p.prs['acme/shop'].status === 'ok') break; await new Promise((r) => setTimeout(r, 50)); }
      const today = p.today;
      const back = (n) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);
      // the payload keeps the default two weeks
      assert.deepEqual([p.strip.from, p.strip.to, p.strip.days.length], [back(13), today, 14]);
      const ghBefore = programs.calls('gh').length;
      const strip = (from, to, opts) => hub.get(`/hub/api/projects/shop/strip?from=${from}&to=${to}`, opts);

      // a range inside what was read: answered at once, no gh
      let r = await strip(back(6), today);
      assert.equal(r.status, 200);
      let got = await r.json();
      assert.deepEqual([got.from, got.to, got.today, got.days.length, got.reading], [back(6), today, today, 7, false]);
      assert.ok(Array.isArray(got.bars) && Array.isArray(got.rulings));
      assert.equal(programs.calls('gh').length, ghBefore);

      // the rules, each a 400 in plain words
      for (const [from, to, words] of [
        ['2026-1-1', today, /first day.*YYYY-MM-DD/], [back(1), back(3), /first day comes after the last day/],
        [back(1), back(-1), /last day is after today/], [back(182), today, /at most 182 days/],
      ]) {
        const bad = await strip(from, to);
        assert.equal(bad.status, 400, `${from} to ${to}`);
        assert.match((await bad.json()).error, words);
      }
      assert.equal((await hub.get(`/hub/api/projects/shop/strip?from=${back(1)}`)).status, 400, 'both days are needed');
      // the token, and reading only
      assert.equal((await strip(back(6), today, { headers: { 'x-hub-token': 'wrong' } })).status, 403);
      assert.equal((await hub.post(`/hub/api/projects/shop/strip?from=${back(6)}&to=${today}`, {}, { page: true })).status, 405);
      assert.equal((await hub.get(`/hub/api/projects/nobody/strip?from=${back(6)}&to=${today}`)).status, 404);
      assert.equal(programs.calls('gh').length, ghBefore, 'none of that ran gh');

      // sixty days: one read of GitHub from the day before the range, with a higher limit, and Reading... until it is in
      r = await strip(back(59), today);
      got = await r.json();
      assert.equal(got.reading, true);
      assert.equal(got.days.length, 60);
      await strip(back(59), today);
      await strip(back(40), today);
      for (let i = 0; i < 100 && (await (await strip(back(59), today)).json()).reading; i++) await new Promise((res) => setTimeout(res, 50));
      const calls = windowed(programs.calls('gh').slice(ghBefore));
      assert.equal(calls.length, 1, 'one read for the wider range, however often it was asked');
      assert.equal(programs.calls('gh').slice(ghBefore).length, 2, 'and one of the open pull requests beside it');
      assert.equal(calls[0][9], `updated:>=${back(60)}`);
      assert.equal(calls[0][7], '400');
      assert.deepEqual(calls[0].slice(0, 2), ['pr', 'list']);
      got = await (await strip(back(59), today)).json();
      assert.equal(got.reading, false);
      assert.ok(got.bars.some((b) => b.root === 9), 'the pull request closed before the two weeks is drawn');
      // the payload pushed to pages still carries the default two weeks, and now every pull request read
      p = await payload();
      assert.deepEqual([p.strip.from, p.strip.days.length], [back(13), 14]);
      // a range already read asks GitHub nothing more
      await strip(back(30), today);
      assert.equal(programs.calls('gh').length, ghBefore + 2);
      // a refresh within the hour still reads back as far as a page asked
      assert.equal((await hub.post('/hub/api/projects/shop/refresh', {}, { page: true })).status, 200);
      assert.equal(windowed(programs.calls('gh')).at(-1)[9], `updated:>=${back(60)}`);
      // a range further back than the hub reads: read back 182 days at most, and the answer says so
      got = await (await strip(back(250), back(200))).json();
      assert.deepEqual([got.partial, got.days.length], [true, 51]);
      for (let i = 0; i < 100 && (await (await strip(back(250), back(200))).json()).reading; i++) await new Promise((res) => setTimeout(res, 50));
      assert.equal(windowed(programs.calls('gh')).at(-1)[9], `updated:>=${back(182)}`);
      assert.equal(windowed(programs.calls('gh')).at(-1)[7], '1000');
      assert.equal((await (await strip(back(59), today)).json()).partial, false);
    }, { programs, projects: [{ name: 'shop', root, settings: { repos: ['acme/shop'] } }] });
  } finally { programs.cleanup(); }
});

test('stopping the hub stops a gh still reading', { skip: POSIX_ONLY }, async () => {
  const programs = fakePrograms();
  programs.setGhMode('sleep');
  const root = tempDir('hub-github-root-');
  const pidFile = path.join(programs.dir, 'gh-sleep.pid');
  try {
    await withHub(async (hub) => {
      // the read never ends (gh sleeps), so the page's ask is not waited for
      hub.post('/hub/api/projects/shop/refresh', {}, { page: true }).catch(() => {});
      for (let i = 0; i < 100 && !fs.existsSync(pidFile); i++) await new Promise((r) => setTimeout(r, 50));
      assert.ok(fs.existsSync(pidFile), 'gh started when the page asked');
    }, { programs, projects: [{ name: 'shop', root, settings: { repos: ['acme/shop'] } }] });
    const pid = Number(fs.readFileSync(pidFile, 'utf8'));
    for (let i = 0; i < 40 && alive(pid); i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(alive(pid), false, 'the hub stopped its gh');
  } finally { programs.cleanup(); }
});

// ---------- one pull request, and CodeRabbit's verdict on it (step t21) ----------
const VIEW_FIELDS = 'number,state,isDraft,createdAt,mergedAt,closedAt,headRefOid,reviews,comments,commits,statusCheckRollup,reviewDecision';
const cr = (body, o = {}) => ({ author: { login: 'coderabbitai' }, state: 'COMMENTED', body, submittedAt: '2026-12-10T10:00:00Z', commit: { oid: 'a1' }, ...o });
const summary = (commit, clean) => ({ author: { login: 'coderabbitai' }, body: `<!-- walkthrough -->${clean ? 'No actionable comments were generated in the recent review.' : 'Actionable comments posted: 2'}\n<!-- {"coveredCommitId":"${commit}"} -->`, createdAt: '2026-12-09T10:00:00Z' });
const view = (o = {}) => ({ number: 12, state: 'OPEN', isDraft: false, createdAt: '2026-12-09T09:00:00Z', mergedAt: null, closedAt: null, headRefOid: 'a1', reviews: [], comments: [], ...o });
const viewOf = async (v) => { fakes.setViews({ 'acme/shop#12': v }); const r = await fetchPrView('acme/shop', 12); assert.ok(r.ok, JSON.stringify(r)); return r.view; };

test('a pull request is read with one read-only gh pr view', { skip: POSIX_ONLY }, async () => {
  const before = ghCalls().length;
  const v = await viewOf(view({ state: 'MERGED', mergedAt: '2026-12-10T12:00:00Z', closedAt: '2026-12-10T12:00:00Z', isDraft: false }));
  assert.deepEqual(ghCalls().slice(before), [['pr', 'view', '12', '-R', 'acme/shop', '--json', VIEW_FIELDS]]);
  assert.equal(v.state, 'merged');
  assert.equal(v.merged, true);
  assert.equal(v.closed, '2026-12-10T12:00:00Z');
  assert.equal(v.opened, '2026-12-09T09:00:00Z');
  assert.equal((await viewOf(view({ isDraft: true }))).draft, true);
});

test('CodeRabbit\'s count is read from either summary form', { skip: POSIX_ONLY }, async () => {
  for (const [body, n] of [['Actionable comments posted: 3', 3], ['**1 actionable comment inline** ·', 1], ['**2 actionable comments inline**', 2]]) {
    const v = await viewOf(view({ reviews: [cr(body)] }));
    assert.deepEqual(verdictOf(v), { kind: 'comments', count: n, at: '2026-12-10T10:00:00Z' }, body);
  }
  assert.deepEqual(verdictOf(await viewOf(view({ reviews: [cr('Actionable comments posted: 0')] }))), { kind: 'clean', commit: 'a1', at: '2026-12-10T10:00:00Z' });
  assert.deepEqual(verdictOf(await viewOf(view({ reviews: [cr('', { state: 'CHANGES_REQUESTED' })] }))), { kind: 'comments', count: null, at: '2026-12-10T10:00:00Z' });
});

test('a CodeRabbit review with no count is a thread reply, not a verdict', { skip: POSIX_ONLY }, async () => {
  const v = await viewOf(view({ reviews: [cr('Actionable comments posted: 2'), cr('', { submittedAt: '2026-12-10T11:00:00Z', author: { login: 'coderabbitai[bot]' } })] }));
  assert.deepEqual(verdictOf(v), { kind: 'comments', count: 2, at: '2026-12-10T10:00:00Z' });
});

test('another bot\'s review is ignored', { skip: POSIX_ONLY }, async () => {
  const v = await viewOf(view({ reviews: [cr('Actionable comments posted: 5', { author: { login: 'someone-else[bot]' } })] }));
  assert.deepEqual(verdictOf(v), { kind: 'none' });
});

test('a clean summary on the latest commit wins over comments on an older one', { skip: POSIX_ONLY }, async () => {
  const reviews = [cr('Actionable comments posted: 2', { commit: { oid: 'a1' } })];
  assert.deepEqual(verdictOf(await viewOf(view({ headRefOid: 'b2', reviews, comments: [summary('b2', true)] }))), { kind: 'clean', commit: 'b2', at: null });
  assert.deepEqual(verdictOf(await viewOf(view({ headRefOid: 'c3', reviews, comments: [summary('b2', true)] }))), { kind: 'comments', count: 2, at: '2026-12-10T10:00:00Z' });
  // a summary by someone else, or one that is not clean, gives nothing of its own
  const other = { ...summary('b2', true), author: { login: 'someone' } };
  assert.deepEqual(verdictOf(await viewOf(view({ headRefOid: 'b2', comments: [other] }))), { kind: 'none' });
});

test('a pull request that cannot be read says why', { skip: POSIX_ONLY }, async () => {
  fakes.setViews({});
  const r = await fetchPrView('acme/shop', 99);
  assert.equal(r.ok, false);
  assert.match(r.message, /99/);
  assert.equal((await fetchPrView('not a repo', 1)).ok, false);
});

test('a pull request\'s view says when its latest commit was made (review of PR 33)', { skip: POSIX_ONLY }, async () => {
  const v = await viewOf(view({ headRefOid: 'a1', commits: [{ oid: 'z9', committedDate: '2026-12-08T10:00:00Z' }, { oid: 'a1', committedDate: '2026-12-09T11:00:00Z' }] }));
  assert.equal(v.headAt, '2026-12-09T11:00:00Z');
  assert.equal((await viewOf(view({ commits: [] }))).headAt, null);
  assert.equal((await viewOf(view({ commits: [{ oid: 'a1', committedDate: 'nonsense' }] }))).headAt, null);
});

// ---------- CodeRabbit's line comments and its verdict on a card (step t55) ----------
const crLine = (n, body, o = {}) => ({ login: 'coderabbitai[bot]', body, commit: 'c3', inReplyTo: null, created: `2026-12-11T10:0${n}:00Z`, ...o });

test('gh api is allowed for exactly one read: a pull request\'s line comments, with the hub\'s own filter', { skip: POSIX_ONLY }, async () => {
  const path12 = 'repos/acme/shop/pulls/12/comments';
  fakes.setComments({ 'acme/shop#12': [] });
  const before = ghCalls().length;
  for (const args of [
    ['api', path12, '-X', 'POST'], ['api', path12, '--paginate', '--jq', '.'], ['api', path12, '--paginate', '--jq', CR_COMMENTS_JQ, '-X', 'POST'],
    ['api', 'repos/acme/shop/issues/12/comments', '--paginate', '--jq', CR_COMMENTS_JQ], ['api', 'graphql', '--paginate', '--jq', CR_COMMENTS_JQ],
    ['api', 'repos/acme/shop/pulls/12/comments/../../../../user', '--paginate', '--jq', CR_COMMENTS_JQ], ['api', path12],
  ]) {
    const out = await runGh(args, { timeout: 2000 });
    assert.equal(out.ok, false, JSON.stringify(args));
    assert.match(out.error, /only reads/);
  }
  assert.equal(ghCalls().length, before, 'gh was not started');
  assert.equal((await runGh(['api', path12, '--paginate', '--jq', CR_COMMENTS_JQ], { timeout: 5000 })).ok, true);
});

test('a CodeRabbit comment\'s severity is read from its first lines', async () => {
  assert.equal(severityOf('**<picture><img alt=""></picture> Major** · **Data Integrity & Integration** · **Quick win**\n\nbody'), 'major');
  assert.equal(severityOf('_🛠️ Refactor suggestion_ | _🟠 Major_\n\nsomething'), 'major');
  assert.equal(severityOf('_⚠️ Potential issue_ | _🔴 Critical_'), 'critical');
  assert.equal(severityOf('** Minor** · **Functional Correctness**'), 'minor');
  assert.equal(severityOf('_🧹 Nitpick_ | _🔵 Trivial_'), 'trivial');
  assert.equal(severityOf('**Nitpick:** rename this'), 'trivial');
  assert.equal(severityOf('Looks fine to me.'), 'other');
  assert.equal(severityOf('The majority of callers pass a minority value.'), 'other', 'only the word itself');
  assert.equal(severityOf(`${'x'.repeat(500)} Major`), 'other', 'only the first lines count');
});

test('CodeRabbit\'s line comments are read with one gh api call; replies and other people\'s comments are left out', { skip: POSIX_ONLY }, async () => {
  fakes.setComments({ 'acme/shop#12': [
    crLine(1, '** Major** · **Correctness**'), crLine(2, '** Minor** · **Docs**', { commit: 'c2' }),
    crLine(3, 'Thanks, fixed.', { inReplyTo: 99 }), crLine(4, '** Major** · x', { login: 'someone' }),
  ] });
  const before = ghCalls().length;
  const r = await fetchCrComments('acme/shop', 12);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(ghCalls().slice(before), [['api', 'repos/acme/shop/pulls/12/comments', '--paginate', '--jq', CR_COMMENTS_JQ]]);
  assert.deepEqual(plain(r.comments), [
    { commit: 'c3', severity: 'major', at: '2026-12-11T10:01:00Z' },
    { commit: 'c2', severity: 'minor', at: '2026-12-11T10:02:00Z' },
  ]);
  assert.equal((await fetchCrComments('acme/shop', 0)).ok, false);
  assert.equal((await fetchCrComments('not a repo', 1)).ok, false);
});

test('CodeRabbit\'s verdict on a card: its round, and its latest round\'s comments by severity', async () => {
  const rv = (commit, count, at) => ({ at, commit, state: 'COMMENTED', count });
  const base = { repo: 'acme/shop', number: 12, state: 'open', draft: false, opened: null, closed: null, merged: false, headAt: null, checks: 'passing', review: 'none', summary: null };
  const v = { ...base, head: 'c3', reviews: [rv('c1', 2, '2026-12-11T09:00:00Z'), rv('c2', 1, '2026-12-11T09:30:00Z'), rv('c3', 3, '2026-12-11T10:00:00Z'), rv('c3', null, '2026-12-11T10:30:00Z')] };
  const comments = [{ commit: 'c3', severity: 'major', at: 'x' }, { commit: 'c3', severity: 'major', at: 'x' }, { commit: 'c3', severity: 'minor', at: 'x' }, { commit: 'c2', severity: 'critical', at: 'x' }];
  const none = { critical: 0, major: 0, minor: 0, trivial: 0, other: 0 };
  assert.deepEqual(plain(crVerdict(v, comments)), { round: 3, commit: 'c3', counts: { ...none, major: 2, minor: 1 }, clean: false, behind: false, reviewing: false });
  assert.equal(crVerdict({ ...v, head: 'c4' }, comments).behind, true, 'a newer commit it has not reviewed');
  const done = crVerdict({ ...v, head: 'c4', summary: { commit: 'c4', clean: true } }, comments);
  assert.deepEqual(plain(done), { round: 4, commit: 'c4', counts: none, clean: true, behind: false, reviewing: false });
  assert.equal(crVerdict(v, null).counts, null, 'the comments could not be read');
  assert.deepEqual(plain(crVerdict({ ...base, head: 'c1', reviews: [] }, [])), { round: 0, commit: '', counts: none, clean: false, behind: false, reviewing: false });
  assert.equal(crVerdict({ ...v, reviews: [rv('c3', 0, '2026-12-11T10:00:00Z')] }, []).clean, true, 'a review that counts none');
});

test('a pull request\'s view carries its checks and GitHub\'s review decision (step t55)', { skip: POSIX_ONLY }, async () => {
  const v = await viewOf(view({ statusCheckRollup: [{ __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'FAILURE' }], reviewDecision: 'APPROVED' }));
  assert.equal(v.checks, 'failing');
  assert.equal(v.review, 'approved');
});

// ---------- the card's Review line says CodeRabbit's round and severities (step t55) ----------
async function crCard(cr, url) {
  const data = await stripPayload();
  data.approvals = data.approvals.map((a) => (a.id === 'acme/shop#12' ? { ...a, cr, ...(url !== undefined ? { url } : {}) } : a));
  const { H } = await page(data);
  const card = all(H.lib.body('approvals')).find((x) => x.dataset && x.dataset.approval === 'acme/shop#12');
  const cr1 = byClass(card, 'hub-cr')[0] || null;
  return { card, cr: cr1, words: cr1 ? textOf(cr1).replace(/\s+/g, ' ').trim() : '' };
}
const NONE = { critical: 0, major: 0, minor: 0, trivial: 0, other: 0 };
const crOf = (o) => ({ round: 3, commit: 'c694886aa11', counts: { ...NONE }, clean: false, behind: false, ...o });

test('a pull request card says CodeRabbit\'s round and its latest comments by severity, with a link to GitHub', { skip: POSIX_ONLY }, async () => {
  let r = await crCard(crOf({ counts: { ...NONE, major: 2, minor: 1, critical: 1 } }));
  assert.match(r.words, /^CodeRabbit round 3: 1 Critical, 2 Major, 1 Minor · details on GitHub$/);
  const link = all(r.cr).find((x) => x.tagName === 'A');
  assert.equal(link.getAttribute('href'), 'https://github.com/acme/shop/pull/12');
  assert.equal(link.getAttribute('target'), '_blank');
  assert.ok(byClass(r.card, 'hub-mk').some((x) => x.textContent === 'approved'), 'GitHub\'s own review mark stays');
  r = await crCard(crOf({ counts: { ...NONE, other: 1 } }));
  assert.match(r.words, /^CodeRabbit round 3: 1 comment · details on GitHub$/);
  r = await crCard(crOf({ counts: { ...NONE, other: 2, trivial: 1 } }));
  assert.match(r.words, /^CodeRabbit round 3: 1 Trivial, 2 other · details on GitHub$/);
  r = await crCard(crOf({ clean: true }));
  assert.match(r.words, /^CodeRabbit round 3: nothing found on c694886 · details on GitHub$/);
  r = await crCard(crOf({ behind: true, counts: { ...NONE, major: 2 } }));
  assert.match(r.words, /^CodeRabbit round 3: not yet on the latest commit · details on GitHub$/);
  r = await crCard(crOf({ counts: null }));
  assert.match(r.words, /^CodeRabbit round 3 · details on GitHub$/);
  r = await crCard(crOf({ round: 0, commit: '' }));
  assert.equal(r.cr, null, 'no round yet: nothing said');
  r = await crCard(null);
  assert.equal(r.cr, null, 'not read yet: nothing said');
});

test('the CodeRabbit line links only to GitHub, and shows a hostile commit as text', { skip: POSIX_ONLY }, async () => {
  const r = await crCard(crOf({ clean: true, commit: `<img src=x onerror=alert(1)>${HOSTILE}` }), 'javascript:alert(1)');
  assert.ok(r.cr);
  assert.equal(all(r.cr).filter((x) => x.tagName === 'A').length, 0, 'no link to anywhere but GitHub');
  assert.match(r.words, /nothing found on <img sr/);
  assert.equal(all(r.cr).filter((x) => x.tagName === 'IMG').length, 0);
});

test('CodeRabbit\'s verdict counts what its review counted, and says when a round is still running (final review of t55)', async () => {
  const rv = (commit, count, at) => ({ at, commit, state: 'COMMENTED', count });
  const base = { repo: 'acme/shop', number: 12, state: 'open', draft: false, opened: null, closed: null, merged: false, headAt: null, checks: 'passing', review: 'none', summary: null };
  const none = { critical: 0, major: 0, minor: 0, trivial: 0, other: 0 };
  // the review counted 3; only 1 is a line comment (the others sit outside the diff, in the review's own text)
  const v = { ...base, head: 'c2', reviews: [rv('c2', 3, '2026-12-11T10:00:00Z')] };
  assert.deepEqual(plain(crVerdict(v, [{ commit: 'c2', severity: 'major', at: 'x' }]).counts), { ...none, major: 1, other: 2 });
  assert.equal(crVerdict(v, [{ commit: 'c2', severity: 'major', at: 'x' }]).reviewing, false);
  // a new push: the summary moves to it as the round starts, before the review and its comments land
  const started = crVerdict({ ...v, head: 'c3', summary: { commit: 'c3', clean: false } }, []);
  assert.equal(started.reviewing, true);
  assert.equal(started.commit, 'c3');
  assert.equal(started.clean, false);
  assert.equal(started.behind, false);
  // the round ends clean
  const done = crVerdict({ ...v, head: 'c3', summary: { commit: 'c3', clean: true } }, []);
  assert.equal(done.reviewing, false);
  assert.equal(done.clean, true);
});

test('a card says when CodeRabbit is still reviewing the latest commit (final review of t55)', { skip: POSIX_ONLY }, async () => {
  const r = await crCard(crOf({ reviewing: true, commit: 'c694886aa11', counts: { ...NONE } }));
  assert.match(r.words, /^CodeRabbit round 3: reviewing c694886 · details on GitHub$/);
});
