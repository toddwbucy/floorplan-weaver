// Proposals name their touches (t46): propose.mjs ask and choose refuse an added step that names no files, folders
// or endpoints in "touches", unless --no-touches gives the reason; the reason travels with the question, and the
// Approvals card says "Names no files" for such a question. The plan's own rules do not change.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { shopApp, cleanup, REPO, importFile } from './helpers.mjs';
import { withHub, loadUi } from './hub-helpers.mjs';

const hubLib = (name) => importFile(path.join(REPO, 'hub', 'lib', name));
const rec = await hubLib('record.mjs');
const { defaultSettings, writeJsonAtomic, projectDir } = await hubLib('state.mjs');
const { computeProject } = await hubLib('computed.mjs');
const { briefing } = await hubLib('briefing.mjs');
const PROPOSE = path.join(REPO, 'hub', 'propose.mjs');

const PLAN = { goals: [{ id: 'g1', title: 'G' }], steps: [{ id: 's1', goal: 'g1', title: 'S', history: {} }], rulings: [] };
const bare = (id) => ({ op: 'add', kind: 'step', id, value: { goal: 'g1', title: `Step ${id}` } });
const touching = (id) => ({ op: 'add', kind: 'step', id, value: { goal: 'g1', title: `Step ${id}`, touches: ['hub/server.mjs', 'GET /api/orders'] } });

let root;
before(() => { root = shopApp(); });
after(() => { cleanup(root); });
const projects = () => [{ name: 'shop', root }];
const seed = (hub) => writeJsonAtomic(path.join(projectDir('shop', hub.env), 'plan.json'), PLAN);
const propose = (hub, ...args) => spawnSync(process.execPath, [PROPOSE, ...args], { cwd: root, env: { ...process.env, ...hub.env }, encoding: 'utf8', timeout: 20000 });
const approvals = async (hub) => (await (await hub.get('/hub/api/projects/shop')).json()).approvals.filter((a) => a.kind === 'decision');

test('ask refuses an added step with no touches, names it and says what to give; nothing is proposed', async () => {
  await withHub(async (hub) => {
    seed(hub);
    const r = propose(hub, 'ask', '--question', 'Add two steps?', '--recommendation', 'Yes', '--changes', JSON.stringify([bare('s2'), touching('s3'), bare('s4')]));
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /s2, s4/);
    assert.doesNotMatch(r.stderr, /s3/);
    assert.match(r.stderr, /"touches"/);
    assert.match(r.stderr, /GET \/api/);
    assert.match(r.stderr, /--no-touches "<why>"/);
    assert.equal((await approvals(hub)).length, 0);
  }, { projects: projects() });
});

test('ask sends a step that names its touches, and an update without them', async () => {
  await withHub(async (hub) => {
    seed(hub);
    assert.equal(propose(hub, 'ask', '--question', 'Q', '--recommendation', 'R', '--changes', JSON.stringify([touching('s2')])).status, 0);
    const up = propose(hub, 'ask', '--question', 'Q2', '--recommendation', 'R', '--changes', JSON.stringify([{ op: 'update', kind: 'step', id: 's1', value: { title: 'New name' } }]));
    assert.equal(up.status, 0, up.stderr);
    assert.equal((await approvals(hub)).length, 2);
  }, { projects: projects() });
});

test('--no-touches lets a step with no files through, and its reason reaches the question', async () => {
  await withHub(async (hub) => {
    seed(hub);
    const r = propose(hub, 'ask', '--question', 'Q', '--recommendation', 'R', '--changes', JSON.stringify([bare('s2')]), '--no-touches', 'A hand check on the real machine');
    assert.equal(r.status, 0, r.stderr);
    const [a] = await approvals(hub);
    assert.equal(a.noTouches, 'A hand check on the real machine');
    for (const bad of ['', 'two\nlines', 'x'.repeat(201)]) {
      const b = propose(hub, 'ask', '--question', 'Q', '--recommendation', 'R', '--changes', JSON.stringify([bare('s9')]), '--no-touches', bad);
      assert.notEqual(b.status, 0, JSON.stringify(bad));
    }
  }, { projects: projects() });
});

test('choose checks each option the same way, and an option picked carries the reason to its approval', async () => {
  await withHub(async (hub) => {
    seed(hub);
    const options = [{ name: 'A', tradeoff: 'a', changes: [bare('s2')] }, { name: 'B', tradeoff: 'b', changes: [touching('s3')] }];
    const r = propose(hub, 'choose', '--question', 'Which?', '--options', JSON.stringify(options));
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /"A".*s2|s2.*"A"/);
    const ok = propose(hub, 'choose', '--question', 'Which?', '--options', JSON.stringify(options), '--no-touches', 'A decision only');
    assert.equal(ok.status, 0, ok.stderr);
    const id = /Proposed as (\S+?)\./.exec(ok.stdout)[1];
    const picked = await hub.post('/hub/api/projects/shop/choices/pick', { id, option: 0 }, { page: true });
    assert.equal(picked.status, 200);
    const [a] = await approvals(hub);
    assert.equal(a.noTouches, 'A decision only');
  }, { projects: projects() });
});

test('ask --help and the briefing say to name touches', async () => {
  const help = spawnSync(process.execPath, [PROPOSE, 'ask', '--help'], { encoding: 'utf8' }).stdout;
  assert.match(help, /--no-touches/);
  assert.match(help, /"touches":\[/);
  await withHub(async (hub) => {
    seed(hub);
    const b = briefing(await (await hub.get('/hub/api/projects/shop')).json(), REPO);
    assert.match(b, /names the files, folders or endpoints it changes in "touches"/);
  }, { projects: projects() });
});

test('the Approvals card says "Names no files" for a question adding a step with no touches, with the reason, and nothing for one with touches', async () => {
  const env = { FLOORPLAN_HUB_STATE: fs.mkdtempSync(path.join(os.tmpdir(), 'hub-touches-')) };
  const dir = projectDir('shop', env);
  writeJsonAtomic(path.join(dir, 'hub.json'), defaultSettings('shop', root));
  writeJsonAtomic(path.join(dir, 'plan.json'), PLAN);
  // written past propose.mjs, as an older session would: the page still marks it
  assert.equal((await rec.askQuestion('shop', { question: 'Bare?', recommendation: 'R', changes: [bare('s2')], noTouches: 'A hand check' }, env)).ok, true);
  assert.equal((await rec.askQuestion('shop', { question: 'Touching?', recommendation: 'R', changes: [touching('s3')] }, env)).ok, true);
  assert.equal((await rec.askQuestion('shop', { question: 'Old?', recommendation: 'R', changes: [bare('s4')] }, env)).ok, true);
  const payload = await computeProject('shop', {}, env);
  const win = loadUi(['70-hub.js', '71-hub-layout.js', '72-hub-goalrow.js', '73-hub-approvals.js', '74-hub-goals.js'], {
    hub: { base: '/hub/', token: 'tok', project: 'shop', pageKey: 'pk', mapBase: '/p/shop/' },
    floorplan: { addPanelSection: () => {}, markCards: () => {} },
    fetch: () => ({ ok: true, status: 200, json: async () => payload }),
  });
  await new Promise((r) => setTimeout(r, 30));
  const all = (el) => [el, ...(el.children || []).flatMap(all)];
  const textOf = (el) => all(el).map((x) => x.textContent || '').join(' ');
  const cards = all(win.FloorplanHub.lib.body('approvals') || win.FloorplanHub.slots.approvals).filter((e) => /\bhub-appr\b/.test(e.className || ''));
  const card = (q) => cards.find((c) => textOf(c).includes(q));
  assert.match(textOf(card('Bare?')), /Names no files: A hand check/);
  assert.doesNotMatch(textOf(card('Touching?')), /Names no files/);
  assert.match(textOf(card('Old?')), /Names no files/);
  // its own line, which wraps: not a fixed-height pill
  const line = all(card('Bare?')).find((e) => /Names no files/.test(e.textContent || ''));
  assert.match(line.className, /\bhub-notouch\b/);
  assert.doesNotMatch(line.className, /\bhub-mk\b/);
});

test('a card with several changes names its bare steps by title', async () => {
  const env = { FLOORPLAN_HUB_STATE: fs.mkdtempSync(path.join(os.tmpdir(), 'hub-touches-')) };
  const dir = projectDir('shop', env);
  writeJsonAtomic(path.join(dir, 'hub.json'), defaultSettings('shop', root));
  writeJsonAtomic(path.join(dir, 'plan.json'), PLAN);
  assert.equal((await rec.askQuestion('shop', { question: 'Mixed?', recommendation: 'R', changes: [bare('s5'), touching('s6')] }, env)).ok, true);
  const payload = await computeProject('shop', {}, env);
  const win = loadUi(['70-hub.js', '71-hub-layout.js', '72-hub-goalrow.js', '73-hub-approvals.js', '74-hub-goals.js'], {
    hub: { base: '/hub/', token: 'tok', project: 'shop', pageKey: 'pk', mapBase: '/p/shop/' },
    floorplan: { addPanelSection: () => {}, markCards: () => {} },
    fetch: () => ({ ok: true, status: 200, json: async () => payload }),
  });
  await new Promise((r) => setTimeout(r, 30));
  const all = (el) => [el, ...(el.children || []).flatMap(all)];
  const line = all(win.FloorplanHub.lib.body('approvals') || win.FloorplanHub.slots.approvals).find((e) => /Names no files/.test(e.textContent || ''));
  assert.match(line.textContent, /Names no files \(Step s5\)/);
  assert.doesNotMatch(line.textContent, /s6/);
});

test('touches in the wrong form, or only blank, and other shape problems get the right words', async () => {
  await withHub(async (hub) => {
    seed(hub);
    const ask = (changes, ...more) => propose(hub, 'ask', '--question', 'Q', '--recommendation', 'R', '--changes', JSON.stringify(changes), ...more);
    // blank entries are not touches
    const blank = ask([{ op: 'add', kind: 'step', id: 's2', value: { goal: 'g1', title: 'B', touches: ['', '  '] } }]);
    assert.notEqual(blank.status, 0);
    assert.match(blank.stderr, /s2 names no touches/);
    // a string, not a list: the hub's words
    const str = ask([{ op: 'add', kind: 'step', id: 's2', value: { goal: 'g1', title: 'B', touches: 'hub/server.mjs' } }]);
    assert.notEqual(str.status, 0);
    assert.match(str.stderr, /"touches" must be a list/);
    // no goal: the hub's words
    const nogoal = ask([{ op: 'add', kind: 'step', id: 's2', value: { title: 'B' } }]);
    assert.notEqual(nogoal.status, 0);
    assert.match(nogoal.stderr, /needs its goal inside "value"/);
    assert.doesNotMatch(nogoal.stderr, /names no touches/);
    // a choice of one option: the hub's words
    const one = propose(hub, 'choose', '--question', 'Which?', '--options', JSON.stringify([{ name: 'A', tradeoff: 'a', changes: [bare('s2')] }]));
    assert.notEqual(one.status, 0);
    assert.match(one.stderr, /two to four options/);
    // --no-touches with --document is refused, not dropped
    const doc = propose(hub, 'choose', '--document', 'x.md', '--no-touches', 'why');
    assert.notEqual(doc.status, 0);
    assert.match(doc.stderr, /--document alone/);
    assert.equal((await approvals(hub)).length, 0);
  }, { projects: projects() });
});

test('the ruling keeps the reason a step named no files', async () => {
  await withHub(async (hub) => {
    seed(hub);
    const r = propose(hub, 'ask', '--question', 'Q', '--recommendation', 'R', '--changes', JSON.stringify([bare('s2')]), '--no-touches', 'A hand check');
    assert.equal(r.status, 0, r.stderr);
    const [a] = await approvals(hub);
    assert.equal((await hub.post('/hub/api/projects/shop/approve', { id: a.id }, { page: true })).status, 200);
    const plan = JSON.parse(fs.readFileSync(path.join(projectDir('shop', hub.env), 'plan.json'), 'utf8'));
    assert.equal(plan.rulings.at(-1).noTouches, 'A hand check');
  }, { projects: projects() });
});

test('touches that are null or hold a non-name are the hub\'s to refuse; a choice option of the wrong shape too', async () => {
  await withHub(async (hub) => {
    seed(hub);
    const ask = (changes) => propose(hub, 'ask', '--question', 'Q', '--recommendation', 'R', '--changes', JSON.stringify(changes));
    for (const touches of [null, [null], [7]]) {
      const r = ask([{ op: 'add', kind: 'step', id: 's2', value: { goal: 'g1', title: 'B', touches } }]);
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /"touches" must be a list/, JSON.stringify(touches));
    }
    const opts = [{ name: 'A', tradeoff: 7, changes: [bare('s2')] }, { name: 'B', tradeoff: 'b', changes: [touching('s3')] }];
    const c = propose(hub, 'choose', '--question', 'Which?', '--options', JSON.stringify(opts));
    assert.notEqual(c.status, 0);
    assert.match(c.stderr, /trade-off/);
    assert.doesNotMatch(c.stderr, /naming no touches/);
  }, { projects: projects() });
});

test('a new step is judged by the touches it ends with, after every change in the list', async () => {
  await withHub(async (hub) => {
    seed(hub);
    const ask = (changes) => propose(hub, 'ask', '--question', 'Q', '--recommendation', 'R', '--changes', JSON.stringify(changes));
    const cleared = ask([touching('s2'), { op: 'update', kind: 'step', id: 's2', value: { touches: [] } }]);
    assert.notEqual(cleared.status, 0);
    assert.match(cleared.stderr, /s2 names no touches/);
    const later = ask([bare('s3'), { op: 'update', kind: 'step', id: 's3', value: { touches: ['src/a.mjs'] } }]);
    assert.equal(later.status, 0, later.stderr);
  }, { projects: projects() });
  // the card reads the plan the question makes
  const env = { FLOORPLAN_HUB_STATE: fs.mkdtempSync(path.join(os.tmpdir(), 'hub-touches-')) };
  const dir = projectDir('shop', env);
  writeJsonAtomic(path.join(dir, 'hub.json'), defaultSettings('shop', root));
  writeJsonAtomic(path.join(dir, 'plan.json'), PLAN);
  assert.equal((await rec.askQuestion('shop', { question: 'Cleared?', recommendation: 'R', changes: [touching('s2'), { op: 'update', kind: 'step', id: 's2', value: { touches: [] } }] }, env)).ok, true);
  assert.equal((await rec.askQuestion('shop', { question: 'Given later?', recommendation: 'R', changes: [bare('s3'), { op: 'update', kind: 'step', id: 's3', value: { touches: ['src/a.mjs'] } }] }, env)).ok, true);
  const payload = await computeProject('shop', {}, env);
  const win = loadUi(['70-hub.js', '71-hub-layout.js', '72-hub-goalrow.js', '73-hub-approvals.js', '74-hub-goals.js'], {
    hub: { base: '/hub/', token: 'tok', project: 'shop', pageKey: 'pk', mapBase: '/p/shop/' },
    floorplan: { addPanelSection: () => {}, markCards: () => {} },
    fetch: () => ({ ok: true, status: 200, json: async () => payload }),
  });
  await new Promise((r) => setTimeout(r, 30));
  const all = (el) => [el, ...(el.children || []).flatMap(all)];
  const textOf = (el) => all(el).map((x) => x.textContent || '').join(' ');
  const cards = all(win.FloorplanHub.lib.body('approvals') || win.FloorplanHub.slots.approvals).filter((e) => /\bhub-appr\b/.test(e.className || ''));
  assert.match(textOf(cards.find((c) => textOf(c).includes('Cleared?'))), /Names no files/);
  assert.doesNotMatch(textOf(cards.find((c) => textOf(c).includes('Given later?'))), /Names no files/);
});

test('a long reason with no spaces wraps on the card', () => {
  const css = fs.readFileSync(path.join(REPO, 'skills', 'floorplan', 'assets', 'ui', '73-hub-approvals.js'), 'utf8');
  assert.match(/\.hub-appr \.hub-notouch \{[^}]*\}/.exec(css)[0], /overflow-wrap: anywhere/);
});

test('an option with no changes list does not turn the check off for the others', async () => {
  await withHub(async (hub) => {
    seed(hub);
    for (const nothing of [{ name: 'Nothing', tradeoff: 'b' }, { name: 'Nothing', tradeoff: 'b', changes: null }]) {
      const r = propose(hub, 'choose', '--question', 'Which?', '--options', JSON.stringify([{ name: 'A', tradeoff: 'a', changes: [bare('s2')] }, nothing]));
      assert.notEqual(r.status, 0, JSON.stringify(nothing));
      assert.match(r.stderr, /"A" adds s2/);
    }
  }, { projects: projects() });
});

test('an update or a second add the plan would refuse gets the hub\'s words, not the touches refusal', async () => {
  await withHub(async (hub) => {
    seed(hub);
    const ask = (changes) => propose(hub, 'ask', '--question', 'Q', '--recommendation', 'R', '--changes', JSON.stringify(changes));
    const stray = ask([touching('s4'), { op: 'update', kind: 'step', id: 's4', goal: 'g1', value: { touches: [] } }]);
    assert.notEqual(stray.status, 0);
    assert.doesNotMatch(stray.stderr, /names no touches/);
    const headline = ask([touching('s4'), { op: 'update', kind: 'step', id: 's4', value: { touches: [], headline: 'h' } }]);
    assert.notEqual(headline.status, 0);
    assert.doesNotMatch(headline.stderr, /names no touches/);
    const twice = ask([touching('s3'), bare('s3')]);
    assert.notEqual(twice.status, 0);
    assert.match(twice.stderr, /already exists/);
    assert.equal((await approvals(hub)).length, 0);
  }, { projects: projects() });
});

test('an update with no value is an empty patch: the step is still checked', async () => {
  await withHub(async (hub) => {
    seed(hub);
    for (const update of [{ op: 'update', kind: 'step', id: 's2', value: null }, { op: 'update', kind: 'step', id: 's2' }]) {
      const r = propose(hub, 'ask', '--question', 'Q', '--recommendation', 'R', '--changes', JSON.stringify([bare('s2'), update]));
      assert.notEqual(r.status, 0, JSON.stringify(update));
      assert.match(r.stderr, /s2 names no touches/);
    }
    assert.equal((await approvals(hub)).length, 0);
  }, { projects: projects() });
});

test('a list with a step change the plan cannot read gets the hub\'s words, even beside a bare step', async () => {
  await withHub(async (hub) => {
    seed(hub);
    const r = propose(hub, 'ask', '--question', 'Q', '--recommendation', 'R', '--changes', JSON.stringify([bare('s2'), { op: 'add', kind: 'step', id: 's3', value: { goal: 'g1', title: 'T', touches: [7] } }]));
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /"touches" must be a list/);
    assert.doesNotMatch(r.stderr, /names no touches/);
  }, { projects: projects() });
});
