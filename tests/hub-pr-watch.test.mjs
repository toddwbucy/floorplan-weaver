// Step t55: while a project's page is open, each pull request card in Approvals is read every minute (here, every
// 300 ms) until merged or closed, and carries CodeRabbit's verdict.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { withHub, fakePrograms, POSIX_ONLY } from './hub-helpers.mjs';

process.env.FLOORPLAN_HUB_WATCH_EVERY = '300';
const temps = [];
after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });
const tempDir = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-pr-watch-')); temps.push(d); return d; };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const check = (conclusion) => ({ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion });
const listed = (n, o = {}) => ({
  number: n, title: `PR ${n}`, url: `https://github.com/acme/shop/pull/${n}`, state: 'OPEN', isDraft: false,
  createdAt: '2026-12-10T15:00:00Z', mergedAt: null, closedAt: null, headRefName: `b${n}`, baseRefName: 'main',
  statusCheckRollup: [check('FAILURE')], reviewDecision: 'REVIEW_REQUIRED', updatedAt: '2026-12-11T15:00:00Z', ...o,
});
const viewed = (n, o = {}) => ({
  number: n, state: 'OPEN', isDraft: false, createdAt: '2026-12-10T15:00:00Z', mergedAt: null, closedAt: null, headRefOid: 'c2',
  statusCheckRollup: [check('SUCCESS')], reviewDecision: 'REVIEW_REQUIRED',
  reviews: [
    { author: { login: 'coderabbitai' }, state: 'COMMENTED', body: 'Actionable comments posted: 1', submittedAt: '2026-12-11T10:00:00Z', commit: { oid: 'c1' } },
    { author: { login: 'coderabbitai' }, state: 'COMMENTED', body: 'Actionable comments posted: 3', submittedAt: '2026-12-11T11:00:00Z', commit: { oid: 'c2' } },
  ],
  comments: [], commits: [{ oid: 'c2', committedDate: '2026-12-11T10:30:00Z' }], ...o,
});
const line = (commit, body) => ({ login: 'coderabbitai[bot]', body, commit, inReplyTo: null, created: '2026-12-11T11:00:00Z' });

/** Opens the project's event stream; plans() gives every plan payload seen so far. */
function openPage(hub) {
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
  return { plans: () => seen, close: () => req.destroy() };
}
const cardOf = (payload, n) => payload.approvals.find((a) => a.kind === 'merge' && a.number === n);
async function until(fn, what, ms = 6000) {
  for (let t = 0; t < ms; t += 50) { const v = fn(); if (v) return v; await pause(50); }
  assert.fail(`timed out: ${what}`);
}
const views = (calls, n) => calls.filter((c) => c[0] === 'pr' && c[1] === 'view' && c[2] === String(n)).length;

test('an open page\'s pull request card is read every minute: its checks and CodeRabbit\'s verdict come to the page', { skip: POSIX_ONLY }, async () => {
  const programs = fakePrograms();
  programs.setPrs({ 'acme/shop': [listed(12)] });
  programs.setViews({ 'acme/shop#12': viewed(12) });
  programs.setComments({ 'acme/shop#12': [line('c2', '** Major** · x'), line('c2', '_🟠 Major_'), line('c2', '** Minor** · y'), line('c1', '** Critical** · z')] });
  try {
    await withHub(async (hub) => {
      const page = openPage(hub);
      try {
        const got = await until(() => page.plans().map((p) => cardOf(p, 12)).find((c) => c && c.cr), 'a card with a verdict');
        assert.equal(got.checks, 'passing', 'the checks from the minute read, not the list');
        assert.deepEqual(got.cr, { round: 2, commit: 'c2', counts: { critical: 0, major: 2, minor: 1, trivial: 0, other: 0 }, clean: false, behind: false, reviewing: false });
        // merged on GitHub: the card goes, and it is not read again
        programs.setViews({ 'acme/shop#12': viewed(12, { state: 'MERGED', mergedAt: '2026-12-11T16:00:00Z', closedAt: '2026-12-11T16:00:00Z' }) });
        await until(() => { const last = page.plans().at(-1); return last && !cardOf(last, 12); }, 'the merged card gone');
        await pause(400);
        const after1 = views(programs.calls('gh'), 12);
        await pause(1000);
        assert.equal(views(programs.calls('gh'), 12), after1, 'not read again once merged');
      } finally { page.close(); }
    }, { programs, projects: [{ name: 'shop', root: tempDir(), settings: { repos: ['acme/shop'] } }] });
  } finally { programs.cleanup(); }
});

test('with no page of the project open, no card is read', { skip: POSIX_ONLY }, async () => {
  const programs = fakePrograms();
  programs.setPrs({ 'acme/shop': [listed(12)] });
  programs.setViews({ 'acme/shop#12': viewed(12) });
  programs.setComments({ 'acme/shop#12': [] });
  try {
    await withHub(async (hub) => {
      await hub.post('/hub/api/projects/shop/refresh', {}, { page: true });
      await pause(1500);
      const calls = programs.calls('gh');
      assert.equal(views(calls, 12), 0, 'no gh pr view');
      assert.equal(calls.filter((c) => c[0] === 'api').length, 0, 'no gh api');
    }, { programs, projects: [{ name: 'shop', root: tempDir(), settings: { repos: ['acme/shop'] } }] });
  } finally { programs.cleanup(); }
});

test('when the comments cannot be read, the card still gets the view\'s checks, and its verdict counts nothing', { skip: POSIX_ONLY }, async () => {
  const programs = fakePrograms();
  programs.setPrs({ 'acme/shop': [listed(12)] });
  programs.setViews({ 'acme/shop#12': viewed(12) });
  // no comments saved for #12: the fake gh answers Not Found
  try {
    await withHub(async (hub) => {
      const page = openPage(hub);
      try {
        const got = await until(() => page.plans().map((p) => cardOf(p, 12)).find((c) => c && c.cr), 'a card with a verdict');
        assert.equal(got.checks, 'passing');
        assert.equal(got.cr.round, 2);
        assert.equal(got.cr.counts, null, 'not "0 comments": they could not be read');
      } finally { page.close(); }
    }, { programs, projects: [{ name: 'shop', root: tempDir(), settings: { repos: ['acme/shop'] } }] });
  } finally { programs.cleanup(); }
});

test('a list read after the minute read wins for the card\'s checks; CodeRabbit\'s verdict stays', { skip: POSIX_ONLY }, async () => {
  const programs = fakePrograms();
  programs.setPrs({ 'acme/shop': [listed(12)] });
  programs.setViews({ 'acme/shop#12': viewed(12) });
  programs.setComments({ 'acme/shop#12': [line('c2', '** Major** · x')] });
  try {
    await withHub(async (hub) => {
      const page = openPage(hub);
      try {
        await until(() => page.plans().map((p) => cardOf(p, 12)).find((c) => c && c.cr && c.checks === 'passing'), 'the minute read');
        // the minute read now fails (the view is gone); the list says pending
        programs.setViews({});
        programs.setPrs({ 'acme/shop': [listed(12, { statusCheckRollup: [check(null)] })] });
        assert.equal((await hub.post('/hub/api/projects/shop/refresh', {}, { page: true })).status, 200);
        const got = await until(() => { const c = cardOf(page.plans().at(-1) || { approvals: [] }, 12); return c && c.checks === 'pending' && c; }, 'the list read');
        assert.equal(got.cr.counts.major, 1, 'the verdict stays');
      } finally { page.close(); }
    }, { programs, projects: [{ name: 'shop', root: tempDir(), settings: { repos: ['acme/shop'] } }] });
  } finally { programs.cleanup(); }
});

test('a card turned back into a draft stays out of Approvals until a newer list read says otherwise (final review of t55)', { skip: POSIX_ONLY }, async () => {
  const programs = fakePrograms();
  programs.setPrs({ 'acme/shop': [listed(12)] });
  programs.setViews({ 'acme/shop#12': viewed(12) });
  programs.setComments({ 'acme/shop#12': [] });
  try {
    await withHub(async (hub) => {
      const page = openPage(hub);
      try {
        await until(() => page.plans().map((p) => cardOf(p, 12)).find((c) => c && c.cr), 'the first minute read');
        programs.setViews({ 'acme/shop#12': viewed(12, { isDraft: true }) });
        await until(() => { const last = page.plans().at(-1); return last && !cardOf(last, 12); }, 'the draft card gone');
        const reads = views(programs.calls('gh'), 12);
        await pause(1300);
        const payload = await (await hub.get('/hub/api/projects/shop')).json();
        assert.equal(cardOf(payload, 12), undefined, 'still out: no flicker back from the older list read');
        assert.equal(views(programs.calls('gh'), 12), reads, 'a card not shown is not read');
      } finally { page.close(); }
    }, { programs, projects: [{ name: 'shop', root: tempDir(), settings: { repos: ['acme/shop'] } }] });
  } finally { programs.cleanup(); }
});

const shopProject = () => [{ name: 'shop', root: tempDir(), settings: { repos: ['acme/shop'] } }];

test('a card the minute read saw closed stays out when a later list read fails and keeps its older items (CodeRabbit, PR 37)', { skip: POSIX_ONLY }, async () => {
  const programs = fakePrograms();
  programs.setPrs({ 'acme/shop': [listed(12)] });
  programs.setViews({ 'acme/shop#12': viewed(12) });
  programs.setComments({ 'acme/shop#12': [] });
  try {
    await withHub(async (hub) => {
      const page = openPage(hub);
      try {
        await until(() => page.plans().map((p) => cardOf(p, 12)).find((c) => c && c.cr), 'the first minute read');
        programs.setViews({ 'acme/shop#12': viewed(12, { state: 'CLOSED', closedAt: '2026-12-11T16:00:00Z' }) });
        await until(() => { const last = page.plans().at(-1); return last && !cardOf(last, 12); }, 'the closed card gone');
        // the list read fails: it keeps the items it had, which still say open
        programs.setListFails(['acme/shop']);
        programs.setViewDelays({ 'acme/shop#12': 1500 });
        const from = page.plans().length;
        const reads = views(programs.calls('gh'), 12);
        assert.equal((await hub.post('/hub/api/projects/shop/refresh', {}, { page: true })).status, 200);
        await pause(800);
        assert.ok(page.plans().length > from, 'the refresh sent a plan');
        assert.ok(page.plans().slice(from).every((p) => !cardOf(p, 12)), 'a failed list read is not newer than what the minute read saw');
        assert.equal(views(programs.calls('gh'), 12), reads, 'and the card is not read again');
      } finally { page.close(); }
    }, { programs, projects: shopProject() });
  } finally { programs.cleanup(); }
});

test('when a minute read is again the newest word on a card, the page hears it, though it saw the same (CodeRabbit, PR 37)', { skip: POSIX_ONLY }, async () => {
  const programs = fakePrograms();
  programs.setPrs({ 'acme/shop': [listed(12)] });
  programs.setViews({ 'acme/shop#12': viewed(12) });
  programs.setComments({ 'acme/shop#12': [] });
  try {
    await withHub(async (hub) => {
      const page = openPage(hub);
      try {
        await until(() => page.plans().map((p) => cardOf(p, 12)).find((c) => c && c.cr && c.checks === 'passing'), 'the first minute read');
        // a list read says failing and wins; the next minute read sees passing again, as before
        programs.setViewDelays({ 'acme/shop#12': 400 });
        assert.equal((await hub.post('/hub/api/projects/shop/refresh', {}, { page: true })).status, 200);
        const failing = await until(() => { const i = page.plans().findLastIndex((p) => (cardOf(p, 12) || {}).checks === 'failing'); return i >= 0 ? i + 1 : 0; }, 'the list read');
        await until(() => page.plans().slice(failing).some((p) => (cardOf(p, 12) || {}).checks === 'passing'), 'the minute read again');
      } finally { page.close(); }
    }, { programs, projects: shopProject() });
  } finally { programs.cleanup(); }
});

test('a page closed while its first list read runs starts no card reads (CodeRabbit, PR 37)', { skip: POSIX_ONLY }, async () => {
  const programs = fakePrograms();
  programs.setPrs({ 'acme/shop': [listed(12)] });
  programs.setViews({ 'acme/shop#12': viewed(12) });
  programs.setComments({ 'acme/shop#12': [] });
  programs.setListDelays({ 'acme/shop': 1000 });
  try {
    await withHub(async (hub) => {
      const page = openPage(hub);
      await until(() => programs.calls('gh').some((c) => c[0] === 'pr' && c[1] === 'list'), 'the list read started');
      page.close();
      await pause(2000);
      assert.equal(views(programs.calls('gh'), 12), 0, 'no view read');
      assert.equal(programs.calls('gh').filter((c) => c[0] === 'api').length, 0, 'no comments read');
    }, { programs, projects: shopProject() });
  } finally { programs.cleanup(); }
});
