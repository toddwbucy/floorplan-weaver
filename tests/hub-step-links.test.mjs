// Links on a step (t33): a step carries links (pull requests, report pages, releases), added and removed with
// propose.mjs link and unlink like a status (no approval round), checked as the plan is, shown on the page as links.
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
const PR = 'https://github.com/acme/shop/pull/384';
let root, stateDir, env;
before(() => { root = shopApp(); });
after(() => { cleanup(root); });
const fresh = () => {
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-links-'));
  env = { FLOORPLAN_HUB_STATE: stateDir };
  const dir = projectDir('shop', env);
  writeJsonAtomic(path.join(dir, 'hub.json'), defaultSettings('shop', root));
  writeJsonAtomic(path.join(dir, 'plan.json'), PLAN);
  return dir;
};
const planNow = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'plan.json'), 'utf8'));

test('validatePlan takes links of http and https addresses, and names the shape of anything else', () => {
  const withLinks = (links) => plan.validatePlan({ ...PLAN, steps: [{ ...PLAN.steps[0], links }] });
  assert.deepEqual(withLinks([{ label: 'shop #384', url: PR }, { label: 'Report', url: 'http://reports.local/x' }]), []);
  const shape = /Step s1: "links" must be a list of up to 20 links, each \{"label": "…", "url": "https:\/\/…"\}/;
  for (const bad of ['x', [{ url: PR }], [{ label: 'x', url: 'javascript:alert(1)' }], [{ label: 'x', url: 'not a url' }], [{ label: 'x'.repeat(121), url: PR }], Array.from({ length: 21 }, (_, i) => ({ label: 'x', url: `${PR}${i}` }))]) {
    assert.match(withLinks(bad).join('\n'), shape, JSON.stringify(bad).slice(0, 80));
  }
  assert.match(plan.CHANGE_FORMAT, /"links" \(\[\{"label": "…", "url": "https:\/\/…"\}\]\)/);
});

test('link adds a link, the same address again relabels it, unlink removes it: no ruling, nothing else changes', async () => {
  const dir = fresh();
  assert.deepEqual(await rec.setLink('shop', { step: 's1', url: PR }, env), { ok: true, label: 'shop #384' });
  assert.deepEqual(planNow(dir).steps[0].links, [{ label: 'shop #384', url: PR }]);
  assert.equal((await rec.setLink('shop', { step: 's1', url: PR, label: 'The release PR' }, env)).ok, true);
  assert.equal((await rec.setLink('shop', { step: 's1', url: 'https://reports.example/decision', label: 'Decision record' }, env)).ok, true);
  assert.deepEqual(planNow(dir).steps[0].links, [{ label: 'The release PR', url: PR }, { label: 'Decision record', url: 'https://reports.example/decision' }]);
  assert.equal((await rec.setLink('shop', { step: 's1', url: PR, remove: true }, env)).ok, true);
  const after = planNow(dir);
  assert.deepEqual(after.steps[0].links, [{ label: 'Decision record', url: 'https://reports.example/decision' }]);
  assert.deepEqual(after.rulings, []);
  assert.deepEqual(after.steps[0].history, {});
  // a label from the address when none is given: the host and the path's end
  assert.equal((await rec.setLink('shop', { step: 's1', url: 'https://reports.example/hub/2026-12-08-state-schema.html' }, env)).label, 'reports.example: 2026-12-08-state-schema.html');
});

test('link refuses an unknown step, an address that is not http or https, and removing a link not there', async () => {
  fresh();
  assert.match((await rec.setLink('shop', { step: 's9', url: PR }, env)).problems[0], /Step s9 does not exist/);
  assert.match((await rec.setLink('shop', { step: 's1', url: 'file:///etc/passwd' }, env)).problems[0], /a link is an http or https address/);
  assert.match((await rec.setLink('shop', { step: 's1', url: PR, remove: true }, env)).problems[0], /Step s1 has no link to https:\/\/github\.com\/acme\/shop\/pull\/384/);
});

test('an undo keeps the links logged since, unless the ruling it undoes set them', async () => {
  const dir = fresh();
  const rename = await rec.askQuestion('shop', { question: 'Rename?', recommendation: 'Yes', changes: [{ op: 'update', kind: 'step', id: 's1', value: { title: 'Ship it now' } }] }, env);
  assert.equal((await rec.approve('shop', { id: rename.id }, undefined, env)).ok, true);
  await rec.setLink('shop', { step: 's1', url: PR }, env);
  const undone = await rec.undoLast('shop', {}, env);
  assert.equal(undone.ok, true, JSON.stringify(undone));
  let now = planNow(dir).steps[0];
  assert.equal(now.title, 'Ship it');
  assert.deepEqual(now.links, [{ label: 'shop #384', url: PR }], 'the link logged after the ruling stays');
  assert.ok(!JSON.stringify(undone.ruling.changes).includes('links'), 'the undo does not claim to change links');
  // a ruling that set the links is undone with them
  const set = await rec.askQuestion('shop', { question: 'Links?', recommendation: 'Yes', changes: [{ op: 'update', kind: 'step', id: 's1', value: { links: [{ label: 'Plan', url: 'https://reports.example/plan' }] } }] }, env);
  assert.equal((await rec.approve('shop', { id: set.id }, undefined, env)).ok, true);
  assert.equal((await rec.undoLast('shop', {}, env)).ok, true);
  now = planNow(dir).steps[0];
  assert.deepEqual(now.links, [{ label: 'shop #384', url: PR }]);
});

test('an address with a stray % gets a label all the same, and the server takes only what the page shows', async () => {
  fresh();
  assert.deepEqual(await rec.setLink('shop', { step: 's1', url: 'https://reports.example/100%' }, env), { ok: true, label: 'reports.example: 100%' });
  for (const odd of [' https://x.com', '\nhttps://x.com', 'https:evil.com', 'https:\\evil.com']) {
    assert.match((await rec.setLink('shop', { step: 's1', url: odd }, env)).problems[0], /a link is an http or https address/, JSON.stringify(odd));
  }
});

test('propose.mjs link and unlink, and show lists the links', async () => {
  await withHub(async (hub) => {
    const dir = projectDir('shop', hub.env);
    writeJsonAtomic(path.join(dir, 'plan.json'), PLAN);
    const run = (...args) => spawnSync(process.execPath, [PROPOSE, ...args], { cwd: root, env: { ...process.env, ...hub.env }, encoding: 'utf8', timeout: 20000 });
    const a = run('link', 's1', PR, '--label', 'Release PR');
    assert.equal(a.status, 0, a.stderr);
    assert.match(a.stdout, /Linked s1: Release PR/);
    assert.match(run('show').stdout, /s1: Ship it: To do\n {6}Release PR: https:\/\/github\.com\/acme\/shop\/pull\/384/);
    const u = run('unlink', 's1', PR);
    assert.equal(u.status, 0, u.stderr);
    assert.match(u.stdout, /Unlinked s1: Release PR/);
    assert.doesNotMatch(run('show').stdout, /Release PR/);
    assert.notEqual(run('link', 's1').status, 0);
  }, { projects: [{ name: 'shop', root }] });
});

test('the briefing names link and unlink', async () => {
  fresh();
  const p = await computeProject('shop', {}, env);
  assert.match(briefing(p, REPO), /propose\.mjs' link <step id> <address> \[--label <text>\]/);
});

test("the page shows a step's links as links that open apart, and never one that is not http or https", async () => {
  const dir = fresh();
  writeJsonAtomic(path.join(dir, 'plan.json'), { ...PLAN, steps: [{ ...PLAN.steps[0], links: [{ label: 'shop #384', url: PR }] }] });
  const payload = await computeProject('shop', {}, env);
  // a hand-edited plan.json is read as it is: the page itself never makes a link of another kind of address
  payload.plan.steps[0].links.push({ label: 'Bad', url: 'javascript:alert(1)' });
  const win = loadUi(['70-hub.js', '71-hub-layout.js', '72-hub-goalrow.js', '73-hub-approvals.js', '74-hub-goals.js'], {
    hub: { base: '/hub/', token: 'tok', project: 'shop', pageKey: 'pk', mapBase: '/p/shop/' },
    floorplan: { addPanelSection: () => {}, markCards: () => {} },
    fetch: () => ({ ok: true, status: 200, json: async () => payload }),
  });
  await new Promise((r) => setTimeout(r, 30));
  const H = win.FloorplanHub;
  const all = (el) => [el, ...(el.children || []).flatMap(all)];
  const goals = H.slots.goals;
  const show = all(goals).find((e) => e.tagName === 'BUTTON' && /^Show the step/.test(e.textContent || ''));
  if (show) { show.dispatch('click'); await new Promise((r) => setTimeout(r, 30)); }
  const links = all(goals).filter((e) => e.tagName === 'A');
  assert.equal(links.length, 1);
  assert.equal(links[0].getAttribute('href'), PR);
  assert.equal(links[0].getAttribute('target'), '_blank');
  assert.equal(links[0].getAttribute('rel'), 'noopener noreferrer');
  assert.equal(links[0].textContent, 'shop #384');
  assert.ok(!all(goals).some((e) => /javascript:/.test(e.getAttribute ? String(e.getAttribute('href') || '') : '')));
});

test('a link refused by the baseline\'s limit changes neither file while a hand edit waits', async () => {
  const dir = fresh();
  for (let i = 0; i < 20; i++) assert.equal((await rec.setLink('shop', { step: 's1', url: `${PR}${i}` }, env)).ok, true);
  // a hand edit takes one link off; the baseline (as the hub last wrote it) still has 20
  const hand = planNow(dir); hand.steps[0].links.pop(); fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(hand, null, 2) + '\n');
  const planBefore = fs.readFileSync(path.join(dir, 'plan.json'), 'utf8');
  const baseBefore = fs.readFileSync(path.join(dir, '.written.json'), 'utf8');
  const r = await rec.setLink('shop', { step: 's1', url: 'https://example.com/new' }, env);
  assert.equal(r.ok, false);
  assert.match(r.problems.join('\n'), /20 links/);
  assert.equal(fs.readFileSync(path.join(dir, 'plan.json'), 'utf8'), planBefore);
  assert.equal(fs.readFileSync(path.join(dir, '.written.json'), 'utf8'), baseBefore);
});
