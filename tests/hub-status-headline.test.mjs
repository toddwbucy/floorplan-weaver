// A status with a one-line headline (t34): propose.mjs status --headline sets it beside the note, the next status
// without one clears it, and the page, show and the briefing put it first, with the full note behind a fold.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { shopApp, cleanup, REPO, importFile } from './helpers.mjs';
import { withHub, loadUi } from './hub-helpers.mjs';

const hubLib = (name) => importFile(path.join(REPO, 'hub', 'lib', name));
const plan = await hubLib('plan.mjs');
const rec = await hubLib('record.mjs');
const { defaultSettings, writeJsonAtomic, projectDir } = await hubLib('state.mjs');
const { computeProject } = await hubLib('computed.mjs');
const { briefing } = await hubLib('briefing.mjs');
const PROPOSE = path.join(REPO, 'hub', 'propose.mjs');

const PLAN = { goals: [{ id: 'g1', title: 'G' }], steps: [{ id: 's1', goal: 'g1', title: 'Ship it', history: {} }], rulings: [] };
const NOTE = 'PR 50 open with seven stacked PRs merged into it; CodeRabbit two rounds closed; next the VM 125 release';
let root, env;
before(() => { root = shopApp(); });
after(() => { cleanup(root); });
const fresh = () => {
  env = { FLOORPLAN_HUB_STATE: fs.mkdtempSync(path.join(os.tmpdir(), 'hub-headline-')) };
  const dir = projectDir('shop', env);
  writeJsonAtomic(path.join(dir, 'hub.json'), defaultSettings('shop', root));
  writeJsonAtomic(path.join(dir, 'plan.json'), PLAN);
  return dir;
};
const planNow = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'plan.json'), 'utf8'));

test('a status sets its headline, the next status without one clears it, and a headline is one short line', async () => {
  const dir = fresh();
  assert.deepEqual(await rec.setStatus('shop', { step: 's1', status: 'in review', note: NOTE, headline: 'PR 50 in review' }, env), { ok: true });
  assert.equal(planNow(dir).steps[0].headline, 'PR 50 in review');
  assert.match(Object.values(planNow(dir).steps[0].history)[0], /^in review \(PR 50 open/);
  assert.deepEqual(await rec.setStatus('shop', { step: 's1', status: 'in work', note: 'back to work' }, env), { ok: true });
  assert.equal(planNow(dir).steps[0].headline, undefined, 'cleared, so it never outlives its status');
  assert.match((await rec.setStatus('shop', { step: 's1', status: 'in work', headline: 'x'.repeat(121) }, env)).problems[0], /A headline is one line of at most 120 characters/);
  assert.match((await rec.setStatus('shop', { step: 's1', status: 'in work', headline: 'two\nlines' }, env)).problems[0], /one line/);
  // waiting on you still needs its note: the headline is the gist, the note says what to do
  assert.match((await rec.setStatus('shop', { step: 's1', status: 'waiting on you', headline: 'Merge it' }, env)).problems[0], /Say what it waits on/);
  assert.match(plan.validatePlan({ ...PLAN, steps: [{ ...PLAN.steps[0], headline: 7 }] }).join('\n'), /Step s1: "headline" is one line of words, at most 120 characters/);
});

test('an undo keeps the headline of the latest status, and a question cannot set one', async () => {
  const dir = fresh();
  await rec.setStatus('shop', { step: 's1', status: 'in review', headline: 'PR 50 in review' }, env);
  const q = await rec.askQuestion('shop', { question: 'Rename?', recommendation: 'Yes', changes: [{ op: 'update', kind: 'step', id: 's1', value: { title: 'Ship it now' } }] }, env);
  assert.equal((await rec.approve('shop', { id: q.id }, undefined, env)).ok, true);
  await rec.setStatus('shop', { step: 's1', status: 'in work', note: 'fixing review', headline: 'Fixing review comments' }, env);
  const u = await rec.undoLast('shop', {}, env);
  assert.equal(u.ok, true);
  assert.equal(planNow(dir).steps[0].headline, 'Fixing review comments');
  assert.equal(planNow(dir).steps[0].title, 'Ship it');
  assert.ok(!JSON.stringify(u.ruling.changes).includes('headline'));
  const r = plan.applyChanges({ ...PLAN }, [{ op: 'update', kind: 'step', id: 's1', value: { headline: 'Set by a question' } }]);
  assert.match(r.problems[0], /Step s1: the headline belongs to a status: log it with propose\.mjs status --headline/);
});

test('status --headline from the terminal; show puts the headline first and the note under it; the briefing gives the headline alone', async () => {
  await withHub(async (hub) => {
    writeJsonAtomic(path.join(projectDir('shop', hub.env), 'plan.json'), PLAN);
    const run = (...args) => spawnSync(process.execPath, [PROPOSE, ...args], { cwd: root, env: { ...process.env, ...hub.env }, encoding: 'utf8', timeout: 20000 });
    const r = run('status', 's1', 'in review', '--headline', 'PR 50 in review', '--note', NOTE);
    assert.equal(r.status, 0, r.stderr);
    assert.match(run('show').stdout, /s1: Ship it: In review: PR 50 in review\n {6}PR 50 open with seven stacked PRs/);
    const p = await (await hub.get('/hub/api/projects/shop')).json();
    const b = briefing(p, REPO);
    assert.match(b, /s1: Ship it: In review: PR 50 in review/);
    assert.ok(!b.includes('seven stacked'), 'the note is left out of the briefing when there is a headline');
    assert.match(b, /status <step id> "<status>" \[--headline <one line>\] \[--note <text>\]/);
  }, { projects: [{ name: 'shop', root }] });
});

test('the page shows the headline first, and the note behind Show the note', async () => {
  const dir = fresh();
  await rec.setStatus('shop', { step: 's1', status: 'in review', note: NOTE, headline: 'PR 50 in review' }, env);
  assert.equal(planNow(dir).steps[0].headline, 'PR 50 in review');
  const payload = await computeProject('shop', {}, env);
  const sections = [];
  const win = loadUi(['70-hub.js', '71-hub-layout.js', '72-hub-goalrow.js', '73-hub-approvals.js', '74-hub-goals.js'], {
    hub: { base: '/hub/', token: 'tok', project: 'shop', pageKey: 'pk', mapBase: '/p/shop/' },
    floorplan: { addPanelSection: (where, fn) => sections.push({ where, fn }), markCards: () => {} },
    fetch: () => ({ ok: true, status: 200, json: async () => payload }),
  });
  const tick = () => new Promise((r) => setTimeout(r, 30));
  await tick();
  const H = win.FloorplanHub;
  const all = (el) => [el, ...(el.children || []).flatMap(all)];
  const textOf = (el) => all(el).map((x) => x.textContent || '').join(' ');
  const goals = H.slots.goals;
  const show = all(goals).find((e) => e.tagName === 'BUTTON' && /^Show the step/.test(e.textContent || ''));
  if (show) { show.dispatch('click'); await tick(); }
  assert.match(textOf(goals), /PR 50 in review/);
  assert.doesNotMatch(textOf(goals), /seven stacked/, 'the note is not in the Goals column');
  // Details for the goal: the headline, and the note behind its fold
  H.select({ kind: 'goal', id: 'g1', label: 'G' });
  await tick();
  const sec = sections.find((x) => x.where === 'item').fn();
  assert.ok(sec && sec.bind, 'the Details section');
  const details = { children: [], appendChild(x) { this.children.push(x); return x; } };
  sec.bind(details);
  assert.match(textOf(details), /PR 50 in review/);
  const fold = all(details).find((e) => e.tagName === 'BUTTON' && e.textContent === 'Show the note');
  assert.ok(fold, 'a Show the note fold');
  assert.equal(fold.getAttribute('aria-expanded'), 'false');
  const hidden = all(details).find((e) => (e.textContent || '').includes('seven stacked'));
  assert.ok(hidden && hidden.hidden, 'the note is there, folded');
  fold.dispatch('click');
  assert.equal(fold.getAttribute('aria-expanded'), 'true');
  assert.equal(hidden.hidden, false);
  // Details is made again on every payload: an opened note stays open
  const again = { children: [], appendChild(x) { this.children.push(x); return x; } };
  sections.find((x) => x.where === 'item').fn().bind(again);
  const fold2 = all(again).find((e) => e.tagName === 'BUTTON' && /the note$/.test(e.textContent || ''));
  assert.equal(fold2.getAttribute('aria-expanded'), 'true');
  assert.equal(all(again).find((e) => (e.textContent || '').includes('seven stacked')).hidden, false);
});

test('an undo of a ruling that removed and added a step back keeps the latest headline', async () => {
  const dir = fresh();
  await rec.setStatus('shop', { step: 's1', status: 'in work', headline: 'Old line' }, env);
  const q = await rec.askQuestion('shop', { question: 'Start s1 over?', recommendation: 'Yes', changes: [{ op: 'remove', kind: 'step', id: 's1' }, { op: 'add', kind: 'step', id: 's1', value: { goal: 'g1', title: 'Ship it again' } }] }, env);
  assert.equal((await rec.approve('shop', { id: q.id }, undefined, env)).ok, true);
  await rec.setStatus('shop', { step: 's1', status: 'in review', headline: 'New line' }, env);
  assert.equal((await rec.undoLast('shop', {}, env)).ok, true);
  // a change cannot set a headline, so the one logged since is the step's latest, whatever the ruling did
  assert.equal(planNow(dir).steps[0].headline, 'New line');
  assert.equal(planNow(dir).steps[0].title, 'Ship it');
});

test('a status logged by hand stamps the step set by hand at that moment (step t21)', async () => {
  const dir = fresh();
  assert.deepEqual(await rec.setStatus('shop', { step: 's1', status: 'in work', now: new Date('2026-12-07T20:32:05Z') }, env), { ok: true });
  assert.deepEqual(planNow(dir).steps[0].set, { at: '2026-12-07T20:32:05.000Z', by: 'hand' });
  await rec.setStatus('shop', { step: 's1', status: 'in review', now: new Date('2026-12-08T15:00:00Z') }, env);
  assert.deepEqual(planNow(dir).steps[0].set, { at: '2026-12-08T15:00:00.000Z', by: 'hand' });
});
