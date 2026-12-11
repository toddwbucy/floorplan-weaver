// Shared copies (hub/lib/shared.mjs, the server's shared write, propose.mjs share): a reading copy of a document on
// a branch, kept in the project's state folder until its pull request is merged or closed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { REPO, importFile, cleanup } from './helpers.mjs';

const { readShares, putShare, dropShare, settleShares, indexReads } = await importFile(path.join(REPO, 'hub', 'lib', 'shared.mjs'));

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-shared-')); t.after(() => cleanup(d)); return path.join(d, 'shared'); };
const SPEC = { source: 'docs/specs/2026-12-09-thing-design.md', repo: 'acme/shop', number: 7, step: 't4', kind: 'md', text: '# Thing\n\nThe design.\n' };
const pr = (number, state) => ({ repo: 'acme/shop', number, title: 'x', url: `https://github.com/acme/shop/pull/${number}`, state, draft: false, opened: '2026-12-01T00:00:00Z', closed: null, merged: state === 'merged' });

test('putShare writes the copy and its index entry; readShares lists it', (t) => {
  const dir = tmp(t);
  const s = putShare(dir, SPEC);
  assert.match(s.file, /^2026-12-09-thing-design-[0-9a-f]{8}\.md$/);
  assert.equal(fs.readFileSync(path.join(dir, s.file), 'utf8'), SPEC.text);
  assert.deepEqual(readShares(dir).map((x) => [x.file, x.source, x.repo, x.number, x.step]), [[s.file, SPEC.source, 'acme/shop', 7, 't4']]);
  assert.equal(s.sha256, crypto.createHash('sha256').update(SPEC.text).digest('hex'));
  assert.ok(!Number.isNaN(Date.parse(s.at)));
  assert.deepEqual(fs.readdirSync(dir).sort(), [s.file, 'shared.json'].sort(), 'no temporary file left');
});

test('sharing the same source for the same pull request again replaces the copy', (t) => {
  const dir = tmp(t);
  const a = putShare(dir, SPEC);
  const b = putShare(dir, { ...SPEC, text: '# Thing\n\nThe design, revised.\n', step: null });
  assert.equal(a.file, b.file);
  assert.equal(readShares(dir).length, 1);
  assert.equal(readShares(dir)[0].step, null);
  assert.match(fs.readFileSync(path.join(dir, b.file), 'utf8'), /revised/);
  // another pull request, or another repository, is its own copy
  putShare(dir, { ...SPEC, number: 8 });
  putShare(dir, { ...SPEC, repo: 'acme/other' });
  assert.equal(readShares(dir).length, 3);
});

test('dropShare takes one copy away and says whether there was one', (t) => {
  const dir = tmp(t);
  const s = putShare(dir, SPEC);
  putShare(dir, { ...SPEC, number: 8 });
  assert.equal(dropShare(dir, { source: SPEC.source, repo: 'acme/shop', number: 7 }), true);
  assert.equal(fs.existsSync(path.join(dir, s.file)), false);
  assert.deepEqual(readShares(dir).map((x) => x.number), [8]);
  assert.equal(dropShare(dir, { source: SPEC.source, repo: 'acme/shop', number: 7 }), false);
});

test('settleShares removes copies whose pull request reads merged or closed, and keeps open and unseen ones', (t) => {
  const dir = tmp(t);
  for (const n of [1, 2, 3, 4]) putShare(dir, { ...SPEC, number: n });
  putShare(dir, { ...SPEC, repo: 'acme/gone', number: 2 });
  const removed = settleShares(dir, { 'acme/shop': { status: 'ok', items: [pr(1, 'merged'), pr(2, 'closed'), pr(3, 'open')] } });
  assert.equal(removed.length, 2);
  assert.deepEqual(readShares(dir).map((x) => `${x.repo}#${x.number}`).sort(), ['acme/gone#2', 'acme/shop#3', 'acme/shop#4']);
  assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith('.md')).length, 3);
});

test('settleShares matches a repository by any capitals, and goes only by reads that succeeded', (t) => {
  const dir = tmp(t);
  putShare(dir, { ...SPEC, repo: 'Acme/Shop', number: 1 });
  putShare(dir, { ...SPEC, number: 2 });
  assert.equal(settleShares(dir, { 'acme/shop': { status: 'error', message: 'x', items: [pr(2, 'merged')] } }).length, 0, 'a failed read keeps its old items, which say nothing new');
  assert.equal(settleShares(dir, { 'acme/shop': { status: 'ok', items: [pr(1, 'merged'), pr(2, 'merged')] } }).length, 2);
});

test('a missing or damaged index lists nothing, and a copy whose file is gone is dropped from the list', (t) => {
  const dir = tmp(t);
  assert.deepEqual(readShares(dir), []);
  const s = putShare(dir, SPEC);
  fs.rmSync(path.join(dir, s.file));
  assert.deepEqual(readShares(dir), []);
  fs.writeFileSync(path.join(dir, 'shared.json'), '{ not json');
  assert.deepEqual(readShares(dir), []);
  fs.writeFileSync(path.join(dir, 'shared.json'), JSON.stringify([{ file: '../escape.md', source: 'x.md', repo: 'a/b', number: 1 }]));
  assert.deepEqual(readShares(dir), [], 'an entry naming a file outside the folder is not a copy');
});

test('a copy keeps its identity when its repository is spelled with other capitals', (t) => {
  const dir = tmp(t);
  const a = putShare(dir, { ...SPEC, repo: 'Acme/Shop' });
  const b = putShare(dir, { ...SPEC, repo: 'acme/shop', text: '# Thing\n\nAgain.\n' });
  assert.equal(b.file, a.file, 'the same file, replaced');
  assert.equal(readShares(dir).length, 1);
  assert.equal(dropShare(dir, { source: SPEC.source, repo: 'ACME/SHOP', number: 7 }), true);
  assert.equal(readShares(dir).length, 0);
});

test('a copy whose file cannot be removed stays listed, to try again, and says so', { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'needs a folder the user cannot write' }, (t) => {
  /** @type {string | null} */
  let locked = null;
  // registered before tmp()'s cleanup, so a failure leaves the folder writable for it
  t.after(() => { if (locked) { try { fs.chmodSync(locked, 0o700); } catch {} } });
  const dir = tmp(t);
  putShare(dir, SPEC);
  fs.chmodSync(dir, 0o500);
  locked = dir;
  assert.throws(() => dropShare(dir, { source: SPEC.source, repo: 'acme/shop', number: 7 }), /could not be removed/);
  assert.equal(settleShares(dir, { 'acme/shop': { status: 'ok', items: [pr(7, 'merged')] } }).length, 0);
  fs.chmodSync(dir, 0o700);
  assert.equal(readShares(dir).length, 1, 'still listed');
  assert.equal(settleShares(dir, { 'acme/shop': { status: 'ok', items: [pr(7, 'merged')] } }).length, 1, 'removed on the next try');
});

const { resolveDocument, indexDocuments, metaOf } = await importFile(path.join(REPO, 'hub', 'lib', 'documents.mjs'));

test('documents: a copy is s:<file>, resolved only when the index lists it, and listed with what it is a copy of', (t) => {
  const dir = tmp(t);
  const reportsDir = path.join(path.dirname(dir), 'reports');
  fs.mkdirSync(reportsDir);
  const where = { reportsDir, root: null, sharedDir: dir };
  const s = putShare(dir, { ...SPEC, text: '---\ndate: 2026-12-09\nabout: [t4]\n---\n# The thing\n\nWhat it does.\n' });
  const found = resolveDocument(where, 's:' + s.file);
  assert.equal(found && found.source, 'shared');
  assert.equal(found && found.kind, 'md');
  const docs = indexDocuments(where);
  assert.equal(docs.length, 1);
  assert.equal(docs[0].id, 's:' + s.file);
  assert.equal(docs[0].title, 'The thing');
  assert.deepEqual(docs[0].about, ['t4']);
  assert.deepEqual(metaOf(docs[0]).share, { source: SPEC.source, repo: 'acme/shop', number: 7, step: 't4', at: s.at });
  // a file put there by hand, a name with a folder in it, or the index itself: nothing
  fs.writeFileSync(path.join(dir, 'stray-0123abcd.md'), '# Stray\n');
  for (const id of ['s:stray-0123abcd.md', 's:../reports/x.md', 's:' + 'shared.json', 's:', 's:sub/' + s.file]) assert.equal(resolveDocument(where, id), null, id);
  assert.equal(indexDocuments(where).length, 1);
  // listing reads the index once, however many copies there are
  for (let n = 1; n <= 20; n++) putShare(dir, { ...SPEC, number: 100 + n });
  const before = indexReads();
  assert.equal(indexDocuments(where).length, 21);
  assert.ok(indexReads() - before <= 2, `index read ${indexReads() - before} times`);
  // without a shared folder there are no copies
  assert.equal(resolveDocument({ reportsDir, root: null }, 's:' + s.file), null);
});

test('documents: a copy that is a link to somewhere else is not served', { skip: process.platform === 'win32' && 'links need rights on Windows' }, (t) => {
  const dir = tmp(t);
  const s = putShare(dir, SPEC);
  const outside = path.join(path.dirname(dir), 'secret.md');
  fs.writeFileSync(outside, '# Secret\n');
  fs.rmSync(path.join(dir, s.file));
  fs.symlinkSync(outside, path.join(dir, s.file));
  assert.equal(resolveDocument({ reportsDir: null, root: null, sharedDir: dir }, 's:' + s.file), null);
});

// ---------- the server ----------
const { withHub, POSIX_ONLY } = await import('./hub-helpers.mjs');
const { projectDir } = await importFile(path.join(REPO, 'hub', 'lib', 'state.mjs'));

const ghPr = (n, o = {}) => ({
  number: n, title: `PR ${n}`, url: `https://github.com/acme/shop/pull/${n}`, state: 'OPEN', isDraft: false,
  createdAt: '2026-11-28T15:00:00Z', mergedAt: null, closedAt: null, headRefName: `b${n}`, baseRefName: 'main',
  statusCheckRollup: [], reviewDecision: '', updatedAt: new Date().toISOString(), ...o,
});
const shopRoot = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-shared-root-')); t.after(() => cleanup(d)); return d; };
const API = '/hub/api/projects/shop';
const docsOf = async (hub) => (await (await hub.get(API)).json()).documents;

test('server: a share is listed with what it is a copy of, opens with its key, and sharing again replaces it', async (t) => {
  const root = shopRoot(t);
  await withHub(async (hub) => {
    const r = await hub.post(API + '/shared', { source: 'docs/specs/x-design.md', number: 7, step: 't4', text: '# X design\n\nFirst.\n' });
    assert.equal(r.status, 200, await r.clone().text());
    let docs = await docsOf(hub);
    const copy = docs.find((d) => d.source === 'shared');
    assert.ok(copy, 'listed');
    assert.deepEqual({ ...copy.share, at: undefined }, { source: 'docs/specs/x-design.md', repo: 'acme/shop', number: 7, step: 't4', at: undefined });
    assert.equal(copy.title, 'X design');
    const open = await (await fetch(hub.url + API + '/documents/' + encodeURIComponent(copy.id) + '?key=' + copy.key)).json();
    assert.match(open.markdown, /First\./);
    await hub.post(API + '/shared', { source: 'docs/specs/x-design.md', number: 7, text: '# X design\n\nSecond.\n' });
    docs = await docsOf(hub);
    assert.equal(docs.filter((d) => d.source === 'shared').length, 1);
    const again = await (await fetch(hub.url + API + '/documents/' + encodeURIComponent(copy.id) + '?key=' + copy.key)).json();
    assert.match(again.markdown, /Second\./);
    // an HTML copy is served as its own sealed page
    await hub.post(API + '/shared', { source: 'reports/2026-12-09-look.html', number: 7, text: '<!doctype html><html><head><title>Look</title></head><body><p>Hi</p></body></html>' });
    const html = (await docsOf(hub)).find((d) => d.source === 'shared' && d.kind === 'html');
    const page = await fetch(hub.url + API + '/documents/' + encodeURIComponent(html.id) + '?key=' + html.key);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy') || (await page.clone().text()), /default-src|script-src/);
    // unshare takes one away
    const gone = await hub.post(API + '/shared', { source: 'docs/specs/x-design.md', number: 7, remove: true });
    assert.equal(gone.status, 200);
    assert.equal((await docsOf(hub)).filter((d) => d.source === 'shared').length, 1);
    const none = await hub.post(API + '/shared', { source: 'docs/specs/x-design.md', number: 7, remove: true });
    assert.equal(none.status, 409, 'nothing to take away says so');
  }, { projects: [{ name: 'shop', root, settings: { repos: ['acme/shop'] } }] });
});

test('server: a share is refused with words for a bad source, size, number, step or repository', async (t) => {
  const root = shopRoot(t);
  await withHub(async (hub) => {
    const words = async (body) => { const r = await hub.post(API + '/shared', body); return [r.status, JSON.stringify(await r.json())]; };
    const ok = { source: 'docs/a.md', number: 3, text: '# A\n' };
    for (const [body, want, wantStatus] of [
      [{ ...ok, source: 'docs/a.txt' }, /\.md or \.html/, 400],
      [{ ...ok, source: 'docs/.md' }, /\.md or \.html/, 400],
      [{ ...ok, source: 'docs/.html' }, /\.md or \.html/, 400],
      [{ ...ok, source: '../a.md' }, /path/, 400],
      [{ ...ok, source: '/abs/a.md' }, /path/, 400],
      [{ ...ok, number: 0 }, /pull request/, 400],
      [{ ...ok, number: '3' }, /pull request/, 400],
      [{ ...ok, text: 'x'.repeat(5 * 1024 * 1024 + 1) }, /5 MiB/, 400],
      [{ ...ok, text: undefined }, /text/, 400],
      [{ ...ok, step: 5 }, /step/, 400],
      [{ ...ok }, /more than one repository|--repo/, 409],
      [{ ...ok, repo: 'acme/elsewhere' }, /not one of/, 409],
    ]) {
      const [status, said] = await words(body);
      assert.equal(status, wantStatus, `${JSON.stringify(body).slice(0, 80)} -> ${status}`);
      assert.match(said, want, said);
    }
    assert.equal((await words({ ...ok, repo: 'acme/two' }))[0], 200);
    assert.equal((await words({ ...ok, repo: 'ACME/Two', source: 'docs/b.md' }))[0], 200, 'a repository by any capitals');
  }, { projects: [{ name: 'shop', root, settings: { repos: ['acme/shop', 'acme/two'] } }] });
});

test('server: a project with no repository cannot share, since nothing would ever remove the copy', async (t) => {
  const root = shopRoot(t);
  await withHub(async (hub) => {
    const r = await hub.post(API + '/shared', { source: 'docs/a.md', number: 3, text: '# A\n' });
    assert.equal(r.status, 409);
    assert.match(JSON.stringify(await r.json()), /no repository/);
  }, { projects: [{ name: 'shop', root }] });
});

test('server: a copy goes once its pull request reads merged or closed; open, unseen and failed reads keep it', { skip: POSIX_ONLY }, async (t) => {
  const root = shopRoot(t);
  await withHub(async (hub) => {
    for (const n of [7, 8, 9, 10]) assert.equal((await hub.post(API + '/shared', { source: `docs/s${n}.md`, number: n, text: `# S${n}\n` })).status, 200);
    const left = async () => (await docsOf(hub)).filter((d) => d.source === 'shared').map((d) => d.share.number).sort((a, b) => a - b);
    hub.programs.setGhMode('fail');
    await hub.post(API + '/refresh', {}, { page: true });
    assert.deepEqual(await left(), [7, 8, 9, 10], 'a failed read removes nothing');
    hub.programs.setGhMode('ok');
    const at = new Date().toISOString();
    hub.programs.setPrs({ 'acme/shop': [ghPr(7, { state: 'MERGED', mergedAt: at, closedAt: at }), ghPr(8, { state: 'CLOSED', closedAt: at }), ghPr(9)] });
    await hub.post(API + '/refresh', {}, { page: true });
    assert.deepEqual(await left(), [9, 10]);
    // a copy shared for a pull request the hub holds as merged is refused, not removed without a word later
    const late = await hub.post(API + '/shared', { source: 'docs/s7.md', number: 7, text: '# S7\n' });
    assert.equal(late.status, 409);
    assert.match(JSON.stringify(await late.json()), /already merged/);
    // 8 reopened and shared again; a read that fails then keeps the old 'closed' read, which must not remove it
    hub.programs.setPrs({ 'acme/shop': [ghPr(8), ghPr(9)] });
    await hub.post(API + '/refresh', {}, { page: true });
    assert.equal((await hub.post(API + '/shared', { source: 'docs/s8.md', number: 8, text: '# S8\n' })).status, 200);
    hub.programs.setPrs({ 'acme/shop': [ghPr(8, { state: 'CLOSED', closedAt: at }), ghPr(9)] });
    hub.programs.setGhMode('fail');
    await hub.post(API + '/refresh', {}, { page: true });
    assert.deepEqual(await left(), [8, 9, 10], 'a failed read removes nothing, whatever it held before');
    hub.programs.setGhMode('ok');
    assert.equal(fs.readdirSync(path.join(projectDir('shop', hub.env), 'shared')).filter((f) => f.endsWith('.md')).length, 3, 'the files went too');
  }, { projects: [{ name: 'shop', root, settings: { repos: ['acme/shop'] } }] });
});

// ---------- propose.mjs share / unshare ----------
const { spawnSync } = await import('node:child_process');
const PROPOSE = path.join(REPO, 'hub', 'propose.mjs');
const propose = (hub, cwd, ...args) => spawnSync(process.execPath, [PROPOSE, ...args], { cwd, env: { ...process.env, ...hub.env }, encoding: 'utf8', timeout: 20000 });
/** A project root with a .git folder, and a worktree of it outside it (its .git a file), holding docs/specs/x-design.md. */
const withWorktree = (t) => {
  const root = shopRoot(t);
  fs.mkdirSync(path.join(root, '.git', 'worktrees', 'wt'), { recursive: true });
  const away = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-shared-wt-'));
  t.after(() => cleanup(away));
  const wt = path.join(away, 'wt');
  fs.mkdirSync(path.join(wt, 'docs', 'specs'), { recursive: true });
  fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${path.join(root, '.git', 'worktrees', 'wt')}\n`);
  fs.writeFileSync(path.join(wt, 'docs', 'specs', 'x-design.md'), '# X design\n\nOn the branch.\n');
  return { root, wt };
};

test('propose share, from a worktree outside the project, sends the file under its path in the repository; unshare takes it away', async (t) => {
  const { root, wt } = withWorktree(t);
  await withHub(async (hub) => {
    const r = propose(hub, path.join(wt, 'docs'), 'share', 'specs/x-design.md', '--pr', '7', '--step', 't4');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Shared docs\/specs\/x-design\.md for pull request 7/);
    assert.match(r.stdout, /Proposed/);
    const copy = (await docsOf(hub)).find((d) => d.source === 'shared');
    assert.deepEqual([copy.share.source, copy.share.number, copy.share.step], ['docs/specs/x-design.md', 7, 't4']);
    const u = propose(hub, wt, 'unshare', 'docs/specs/x-design.md', '--pr', '7');
    assert.equal(u.status, 0, u.stderr);
    assert.match(u.stdout, /Took away the shared copy of docs\/specs\/x-design\.md/);
    assert.equal((await docsOf(hub)).filter((d) => d.source === 'shared').length, 0);
    // from the project's own folder (a .git folder), the path is the file's in the project
    fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(root, 'docs', 'prd.md'), '# PRD\n');
    const own = propose(hub, root, 'share', 'docs/prd.md', '--pr', '8');
    assert.equal(own.status, 0, own.stderr);
    assert.match(own.stdout, /Shared docs\/prd\.md for pull request 8/);
  }, { projects: [{ name: 'shop', root, settings: { repos: ['acme/shop'] } }] });
});

test('propose share refuses with one line: no --pr, a bad number, a missing file, another kind of file, more than 5 MiB, a flag it does not take', async (t) => {
  const { root, wt } = withWorktree(t);
  fs.writeFileSync(path.join(wt, 'notes.txt'), 'x');
  fs.writeFileSync(path.join(wt, 'big.md'), 'x'.repeat(5 * 1024 * 1024 + 1));
  await withHub(async (hub) => {
    for (const [args, want] of [
      [['share', 'docs/specs/x-design.md'], /--pr/],
      [['share', 'docs/specs/x-design.md', '--pr', 'seven'], /--pr/],
      [['share', 'docs/specs/gone.md', '--pr', '7'], /Cannot read/],
      [['share', 'notes.txt', '--pr', '7'], /\.md or \.html/],
      [['share', 'big.md', '--pr', '7'], /5 MiB/],
      [['share', 'docs/specs/x-design.md', '--pr', '7', '--note', 'x'], /not a flag of share/],
      [['share', '--pr', '7'], /one file/],
      [['unshare', 'docs/specs/x-design.md', '--pr', '7', '--step', 't4'], /not a flag of unshare/],
    ]) {
      const r = propose(hub, wt, ...args);
      assert.equal(r.status, 1, `${args.join(' ')}: ${r.stdout}`);
      assert.match(r.stderr, want, `${args.join(' ')}: ${r.stderr}`);
    }
    assert.equal((await docsOf(hub)).filter((d) => d.source === 'shared').length, 0);
  }, { projects: [{ name: 'shop', root, settings: { repos: ['acme/shop'] } }] });
});

test('the briefing tells a session to share a document on its branch, in one short line', async () => {
  const { briefing } = await importFile(path.join(REPO, 'hub', 'lib', 'briefing.mjs'));
  const p = { project: { name: 'shop', root: '/shop' }, today: '2026-12-09', plan: { goals: [], steps: [], rulings: [] }, progress: {}, approvals: [], blockers: [], events: [], prs: {}, documents: [] };
  const line = briefing(p, '/clone').split('\n').find((l) => / share <file>/.test(l));
  assert.ok(line, 'the share line is there');
  assert.match(line, /propose\.mjs' share <file> --pr <number> \[--step <id>\]/);
  assert.match(line, /Proposed/);
  assert.match(line, /merged or closed/);
  assert.ok(line.length < 300, 'short: the plan needs the room');
});

test('server: a shared copy is for reading: its decision blocks are not offered as choices', async (t) => {
  const root = shopRoot(t);
  await withHub(async (hub) => {
    const r = await hub.post(API + '/shared', { source: 'docs/d.md', number: 3, text: '# D\n\n```decision\nid: d1\nquestion: Which?\noptions:\n- a: one\n- b: two\n```\n' });
    const { id } = await r.json();
    const offer = await hub.post(API + '/choices', { document: id });
    assert.notEqual(offer.status, 200, 'not offered from a copy');
  }, { projects: [{ name: 'shop', root, settings: { repos: ['acme/shop'] } }] });
});

test('server: unshare removes a copy of a repository no longer in the project, by what was shared', async (t) => {
  const root = shopRoot(t);
  await withHub(async (hub) => {
    assert.equal((await hub.post(API + '/shared', { source: 'docs/a.md', number: 3, text: '# A\n' })).status, 200);
    const file = path.join(projectDir('shop', hub.env), 'hub.json');
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), repos: ['acme/new'] }));
    assert.equal((await hub.post(API + '/shared', { source: 'docs/a.md', number: 3, repo: 'acme/old', remove: true })).status, 200);
    assert.equal((await docsOf(hub)).filter((d) => d.source === 'shared').length, 0);
    // without --repo, the one copy of that file and pull request is found too
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), repos: ['acme/old'] }));
    assert.equal((await hub.post(API + '/shared', { source: 'docs/a.md', number: 3, text: '# A\n' })).status, 200);
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), repos: [] }));
    assert.equal((await hub.post(API + '/shared', { source: 'docs/a.md', number: 3, remove: true })).status, 200);
  }, { projects: [{ name: 'shop', root, settings: { repos: ['acme/old'] } }] });
});

test('propose unshare --source names a copy by its path in the repository, with no checkout of it needed', async (t) => {
  const { root, wt } = withWorktree(t);
  await withHub(async (hub) => {
    assert.equal(propose(hub, wt, 'share', 'docs/specs/x-design.md', '--pr', '7').status, 0);
    fs.rmSync(wt, { recursive: true, force: true });
    const r = propose(hub, root, 'unshare', '--source', 'docs/specs/x-design.md', '--pr', '7');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Took away the shared copy of docs\/specs\/x-design\.md/);
    assert.equal((await docsOf(hub)).filter((d) => d.source === 'shared').length, 0);
    const both = propose(hub, root, 'unshare', 'docs/specs/x-design.md', '--source', 'docs/specs/x-design.md', '--pr', '7');
    assert.equal(both.status, 1);
    assert.match(both.stderr, /a file or --source/);
  }, { projects: [{ name: 'shop', root, settings: { repos: ['acme/shop'] } }] });
});
