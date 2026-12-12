// Decisions inside a document (hub/lib/record.mjs offerDocument, pick and noneOfThese on a document's choice): a
// session offers a document's decision blocks as choices, a pick is guarded against a changed passage, and the
// record keeps a copy of what was ruled on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { importFile, shopApp, cleanup, REPO } from './helpers.mjs';
import { withHub } from './hub-helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const hubLib = (f) => importFile(path.join(here, '..', 'hub', 'lib', f));
const rec = await hubLib('record.mjs');
const { defaultSettings, writeJsonAtomic, projectDir, readJson } = await hubLib('state.mjs');

async function withProject(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-docdec-'));
  const env = { FLOORPLAN_HUB_STATE: root };
  const name = 'demo';
  const dir = projectDir(name, env);
  fs.mkdirSync(dir, { recursive: true });
  writeJsonAtomic(path.join(dir, 'hub.json'), { ...defaultSettings(name, '/x'), person: 'Todd' });
  try { await fn(env, name, dir); } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
const planOf = (dir) => readJson(path.join(dir, 'plan.json'));
const choicesOf = (dir) => (fs.existsSync(path.join(dir, 'choices.json')) ? readJson(path.join(dir, 'choices.json')) : []);
const rulingsOf = (dir) => (fs.existsSync(path.join(dir, 'plan.json')) ? planOf(dir).rulings : []);

const F = '```';
const block = (id, lines) => [`${F}decision ${id}`, ...lines, F].join('\n');
const D1 = ['question: May the agent batch its own requests?', 'options:', '- yes: lift the rule, for the agent only', '- no: keep the SPU serial', 'recommend: yes', 'about: g1'];
const D2 = ['question: One lane per adapter?', 'options:', '- one: one decode lane each', '- shared: one lane, switched'];
const docOf = (...blocks) => ['# The note', '', 'Reasoning first.', '', ...blocks.flatMap((b) => [b, '']), 'The end.'].join('\n');

/** A DocReader over a Map of id -> text; set(id, text) changes a document, set(id, null) takes it away. */
function reader(init = {}) {
  const docs = new Map(Object.entries(init));
  return {
    read: (id) => (docs.has(id) && docs.get(id) !== null ? { text: docs.get(id), title: 'The note' } : null),
    set: (id, text) => docs.set(id, text),
  };
}
const DOC = 'r:2026-12-08-note.md';
const offer = (env, name, docs, document = DOC) => rec.offerDocument(name, { document }, docs, env);

test('offering a document makes one choice per block, with its source, about and recommend', async () => {
  await withProject(async (env, name, dir) => {
    const docs = reader({ [DOC]: docOf(block('d1', D1), block('d2', D2)) });
    const r = await offer(env, name, docs);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.title, 'The note');
    assert.deepEqual(r.lines.map((l) => [l.block, l.outcome]), [['d1', 'offered'], ['d2', 'offered']]);
    for (const l of r.lines) assert.match(l.id, /^c-/);
    const kept = choicesOf(dir);
    assert.equal(kept.length, 2);
    const c1 = kept.find((c) => c.id === r.lines[0].id);
    assert.equal(c1.question, 'May the agent batch its own requests?');
    assert.deepEqual(c1.options.map((o) => [o.name, o.tradeoff]), [['yes', 'lift the rule, for the agent only'], ['no', 'keep the SPU serial']]);
    for (const o of c1.options) assert.deepEqual(o.changes, []);
    assert.equal(c1.source.document, DOC);
    assert.equal(c1.source.block, 'd1');
    assert.match(c1.source.digest, /^[0-9a-f]{64}$/);
    assert.ok(c1.source.offered);
    assert.deepEqual(c1.about, ['g1']);
    assert.equal(c1.recommend, 'yes');
    assert.equal(kept.find((c) => c.id === r.lines[1].id).recommend, undefined);
  });
});

test('offering a document twice leaves unchanged blocks as they are', async () => {
  await withProject(async (env, name, dir) => {
    const docs = reader({ [DOC]: docOf(block('d1', D1), block('d2', D2)) });
    const first = await offer(env, name, docs);
    const again = await offer(env, name, docs);
    assert.deepEqual(again.lines.map((l) => [l.block, l.outcome, l.id]), first.lines.map((l) => [l.block, 'open', l.id]));
    assert.equal(choicesOf(dir).length, 2);
  });
});

test('a changed open block is offered again and the old choice withdrawn; a block gone or now malformed is withdrawn', async () => {
  await withProject(async (env, name, dir) => {
    const D3 = ['question: A third?', 'options:', '- a: one', '- b: two'];
    const docs = reader({ [DOC]: docOf(block('d1', D1), block('d2', D2), block('d3', D3)) });
    const first = await offer(env, name, docs);
    const ids = Object.fromEntries(first.lines.map((l) => [l.block, l.id]));
    docs.set(DOC, docOf(block('d1', [...D1.slice(0, 3), '- no: keep it serial, changed']), block('d3', ['question: A third?', 'options:', '- a: one'])));
    const r = await offer(env, name, docs);
    const by = Object.fromEntries(r.lines.map((l) => [l.id, l]));
    const d1 = r.lines.find((l) => l.block === 'd1' && l.outcome === 'again');
    assert.ok(d1, JSON.stringify(r.lines));
    assert.notEqual(d1.id, ids.d1);
    assert.equal(by[ids.d2].outcome, 'withdrawn');
    assert.equal(by[ids.d3].outcome, 'withdrawn');
    assert.ok(r.lines.some((l) => l.block === 'd3' && l.outcome === 'malformed'));
    assert.deepEqual(choicesOf(dir).map((c) => c.id), [d1.id]);
  });
});

test('a settled block is left; a settled block that changed says how to ask again', async () => {
  await withProject(async (env, name) => {
    const docs = reader({ [DOC]: docOf(block('d1', D1), block('d2', D2)) });
    const first = await offer(env, name, docs);
    for (const l of first.lines) assert.equal((await rec.pick(name, { id: l.id, option: 0 }, env, docs)).ok, true);
    docs.set(DOC, docOf(block('d1', D1), block('d2', [...D2.slice(0, 3), '- shared: one lane, changed'])));
    const r = await offer(env, name, docs);
    const d1 = r.lines.find((l) => l.block === 'd1'), d2 = r.lines.find((l) => l.block === 'd2');
    assert.equal(d1.outcome, 'settled');
    assert.match(d1.ruling, /^r-/);
    assert.equal(d2.outcome, 'settled-changed');
    assert.match(d2.problem, /new id/);
  });
});

test('offering a document that is gone withdraws its open choices; with none open it is refused', async () => {
  await withProject(async (env, name, dir) => {
    const docs = reader({ [DOC]: docOf(block('d1', D1), block('d2', D2)) });
    const first = await offer(env, name, docs);
    docs.set(DOC, null);
    const r = await offer(env, name, docs);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(r.lines.map((l) => [l.id, l.outcome]).sort(), first.lines.map((l) => [l.id, 'withdrawn']).sort());
    for (const l of r.lines) assert.match(l.problem, /document is gone/);
    assert.deepEqual(choicesOf(dir), []);
    const again = await offer(env, name, docs);
    assert.equal(again.ok, false);
    assert.match(again.problems.join(' '), /no such document/i);
  });
});

test('a malformed block is not offered and says why', async () => {
  await withProject(async (env, name, dir) => {
    const docs = reader({ [DOC]: docOf(block('d1', ['options:', '- a: x', '- b: y'])) });
    const r = await offer(env, name, docs);
    assert.equal(r.ok, true);
    assert.equal(r.lines[0].outcome, 'malformed');
    assert.match(r.lines[0].problem, /question/);
    assert.deepEqual(choicesOf(dir), []);
  });
});

test('a document that is not there, or too large, is refused', async () => {
  await withProject(async (env, name) => {
    const r = await offer(env, name, reader({}));
    assert.equal(r.ok, false);
    assert.match(r.problems.join(' '), /no such document/i);
    const bad = await offer(env, name, reader({}), 42);
    assert.equal(bad.ok, false);
  });
});

test('an about naming no goal or step is told, not refused', async () => {
  await withProject(async (env, name, dir) => {
    const docs = reader({ [DOC]: docOf(block('d1', D1)) });
    const r = await offer(env, name, docs);
    assert.equal(r.lines[0].outcome, 'offered');
    assert.match(r.lines[0].problem, /g1/);
    assert.equal(choicesOf(dir).length, 1);
  });
});

test('a pick on a document choice whose block changed is refused, and nothing is recorded', async () => {
  await withProject(async (env, name, dir) => {
    const docs = reader({ [DOC]: docOf(block('d1', D1)) });
    const { lines: [l] } = await offer(env, name, docs);
    docs.set(DOC, docOf(block('d1', [...D1.slice(0, 3), '- no: changed'])));
    for (const r of [await rec.pick(name, { id: l.id, option: 0 }, env, docs), await rec.noneOfThese(name, { id: l.id }, env, docs)]) {
      assert.equal(r.ok, false);
      assert.match(r.problems.join(' '), /changed after it was offered/);
    }
    assert.deepEqual(rulingsOf(dir), []);
    assert.equal(choicesOf(dir).length, 1);
    const noReader = await rec.pick(name, { id: l.id, option: 0 }, env);
    assert.equal(noReader.ok, false, 'no reader is a refusal, never a pass');
  });
});

test('a pick on a document choice whose document is gone is refused', async () => {
  await withProject(async (env, name, dir) => {
    const docs = reader({ [DOC]: docOf(block('d1', D1)) });
    const { lines: [l] } = await offer(env, name, docs);
    docs.set(DOC, null);
    const r = await rec.pick(name, { id: l.id, option: 1 }, env, docs);
    assert.equal(r.ok, false);
    assert.match(r.problems.join(' '), /gone/);
    docs.set(DOC, docOf(block('d2', D2)));
    const r2 = await rec.noneOfThese(name, { id: l.id }, env, docs);
    assert.equal(r2.ok, false);
    assert.match(r2.problems.join(' '), /gone/);
    assert.deepEqual(rulingsOf(dir), []);
  });
});

test('a pick on a document choice keeps the digests and a copy of the document', async () => {
  await withProject(async (env, name, dir) => {
    const text = docOf(block('d1', D1));
    const docs = reader({ [DOC]: text });
    const { lines: [l] } = await offer(env, name, docs);
    const r = await rec.pick(name, { id: l.id, option: 1 }, env, docs);
    assert.equal(r.ok, true, JSON.stringify(r));
    const ruling = rulingsOf(dir).at(-1);
    assert.equal(ruling.answer, 'Picked: no');
    const src = ruling.choice.source;
    assert.equal(src.document, DOC);
    assert.equal(src.block, 'd1');
    assert.match(src.digest, /^[0-9a-f]{64}$/);
    assert.equal(src.docDigest, createHash('sha256').update(text).digest('hex'));
    assert.equal(src.copy, `decided/${ruling.id}.md`);
    assert.equal(fs.readFileSync(path.join(dir, src.copy), 'utf8'), text);
    assert.deepEqual(choicesOf(dir), []);
  });
});

test('a pick reads the document once: the copy and its sha256 are the text the check passed', async () => {
  await withProject(async (env, name, dir) => {
    const text = docOf(block('d1', D1));
    const docs = reader({ [DOC]: text });
    const { lines: [l] } = await offer(env, name, docs);
    // the document is rewritten right after the hub's first read for the pick
    let reads = 0;
    const racing = { read: (id) => { reads++; const got = docs.read(id); if (reads === 1) docs.set(DOC, docOf(block('d1', [...D1.slice(0, 3), '- no: rewritten']))); return got; } };
    const r = await rec.pick(name, { id: l.id, option: 0 }, env, racing);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(reads, 1, 'read once');
    const ruling = rulingsOf(dir).at(-1);
    assert.equal(fs.readFileSync(path.join(dir, ruling.choice.source.copy), 'utf8'), text);
    assert.equal(ruling.choice.source.docDigest, createHash('sha256').update(text).digest('hex'));
  });
});

test('a ruling cut short for the next message says how to hear it whole', async () => {
  const { toldLines } = await hubLib('client.mjs');
  const note = 'n'.repeat(1900);
  const ruling = { id: 'r-1', at: '2026-12-08T20:00:00.000Z', by: 'Todd', question: 'May the agent batch?', questionId: 'c-abc', answer: 'Picked: yes', changes: [], warnings: [], outside: null, note, choice: { options: [{ name: 'yes', tradeoff: 'x', changes: [] }], picked: 0, approval: null } };
  const told = toldLines([ruling], [], '2026-12-08T00:00:00.000Z', 600);
  assert.equal(told.lines.length, 1);
  assert.ok(told.lines[0].length <= 600, String(told.lines[0].length));
  assert.match(told.lines[0], /cut short here: propose\.mjs wait c-abc prints it whole\)$/);
});

test('a note is kept verbatim and a note over 2000 characters is refused', async () => {
  await withProject(async (env, name, dir) => {
    const docs = reader({ [DOC]: docOf(block('d1', D1), block('d2', D2)) });
    const { lines } = await offer(env, name, docs);
    const long = await rec.pick(name, { id: lines[0].id, option: 0, note: 'x'.repeat(2001) }, env, docs);
    assert.equal(long.ok, false);
    assert.equal(long.status, 400);
    const odd = await rec.noneOfThese(name, { id: lines[0].id, note: 7 }, env, docs);
    assert.equal(odd.ok, false);
    assert.equal(odd.status, 400);
    const note = 'Only for the agent.\nRevisit after Q8.';
    assert.equal((await rec.pick(name, { id: lines[0].id, option: 0, note }, env, docs)).ok, true);
    assert.equal(rulingsOf(dir).at(-1).note, note);
    assert.equal((await rec.noneOfThese(name, { id: lines[1].id, note: 'Neither: try two lanes.' }, env, docs)).ok, true);
    assert.equal(rulingsOf(dir).at(-1).note, 'Neither: try two lanes.');
  });
});

test('a choice made with --options takes a note too, and has no source or copy', async () => {
  await withProject(async (env, name, dir) => {
    const c = await rec.choose(name, { question: 'Which?', options: [{ name: 'A', tradeoff: 'first' }, { name: 'B', tradeoff: 'second' }] }, env);
    const r = await rec.pick(name, { id: c.id, option: 0, note: 'Because.' }, env);
    assert.equal(r.ok, true, JSON.stringify(r));
    const ruling = rulingsOf(dir).at(-1);
    assert.equal(ruling.note, 'Because.');
    assert.equal(ruling.choice.source, undefined);
    assert.equal(fs.existsSync(path.join(dir, 'decided')), false);
  });
});

// ---------- the hub and the session: routes, words, the document's decisions and the cards' state ----------

const PROPOSE = path.join(REPO, 'hub', 'propose.mjs');
const API = '/hub/api/projects/shop';
const FAST = { FLOORPLAN_HUB_WAIT_EVERY: '100' };
let shop;
const projects = () => { shop ||= shopApp(); return [{ name: 'shop', root: shop }]; };
process.on('exit', () => { if (shop) cleanup(shop); });
const propose = (hub, ...args) => spawnSync(process.execPath, [PROPOSE, ...args], { cwd: shop, env: { ...process.env, ...hub.env, ...FAST }, encoding: 'utf8', timeout: 20000 });
const waitFor = (hub, id) => {
  const child = spawn(process.execPath, [PROPOSE, 'wait', id], { cwd: shop, env: { ...process.env, ...hub.env, ...FAST, FLOORPLAN_HUB_WAIT_LIMIT: '20000' } });
  let stdout = '', stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  return new Promise((resolve) => child.on('close', (status) => resolve({ status, stdout, stderr })));
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const REPORT = '2026-12-08-note.md';
const reportsOf = (hub) => path.join(projectDir('shop', hub.env), 'reports');
const writeReport = (hub, text, file = REPORT) => { fs.mkdirSync(reportsOf(hub), { recursive: true }); fs.writeFileSync(path.join(reportsOf(hub), file), text); };
const offerCmd = (hub, file = REPORT) => propose(hub, 'choose', '--document', file);
const idsOf = (out) => [...out.matchAll(/Offered (\S+)(?: again)? as (c-[a-z0-9-]+)/g)].map((m) => [m[1], m[2]]);
const payloadOf = async (hub) => (await hub.get(API)).json();

test('choose --document offers a report\'s blocks and prints a wait line for each', async () => {
  await withHub(async (hub) => {
    writeReport(hub, docOf(block('d1', D1), block('d2', D2)));
    const r = offerCmd(hub);
    assert.equal(r.status, 0, r.stderr);
    const ids = idsOf(r.stdout);
    assert.deepEqual(ids.map((x) => x[0]), ['d1', 'd2']);
    for (const [, id] of ids) assert.match(r.stdout, new RegExp(`run this in the background: node '[^']+propose\\.mjs' wait ${id}`));
    const again = offerCmd(hub);
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, new RegExp(`d1 is open as ${ids[0][1]}`));
    assert.doesNotMatch(again.stdout, /wait c-/);
    const p = await payloadOf(hub);
    const card = p.choices.find((c) => c.id === ids[0][1]);
    assert.deepEqual(card.source, { document: `r:${REPORT}`, block: 'd1', title: 'The note', state: 'same' });
    assert.equal(card.recommend, 'yes');
  }, { projects: projects() });
});

test('choose --document with --options is refused', async () => {
  await withHub(async (hub) => {
    writeReport(hub, docOf(block('d1', D1)));
    const r = propose(hub, 'choose', '--document', REPORT, '--options', '[]');
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /--document/);
    const none = propose(hub, 'choose', '--document', 'not-there.md');
    assert.notEqual(none.status, 0);
    assert.match(none.stderr, /no such document/i);
  }, { projects: projects() });
});

test('the one-document answer names each block\'s state', async () => {
  await withHub(async (hub) => {
    writeReport(hub, docOf(block('d1', D1), block('d2', ['options:', '- a: x', '- b: y'])));
    const r = offerCmd(hub);
    const [[, id]] = idsOf(r.stdout);
    writeReport(hub, docOf(block('d1', D1), block('d2', ['options:', '- a: x', '- b: y']), block('d3', D2)));
    const doc = await (await hub.get(`${API}/documents/${encodeURIComponent(`r:${REPORT}`)}`)).json();
    const by = Object.fromEntries(doc.decisions.map((d) => [d.block, d]));
    assert.equal(by.d1.state, 'open');
    assert.equal(by.d1.choiceId, id);
    assert.equal(by.d2.state, 'malformed');
    assert.match(by.d2.problem, /question/);
    assert.equal(by.d3.state, 'not-offered');
    await hub.post(`${API}/choices/pick`, { id, option: 0, note: 'Fine.' }, { page: true });
    const after = await (await hub.get(`${API}/documents/${encodeURIComponent(`r:${REPORT}`)}`)).json();
    const d1 = after.decisions.find((d) => d.block === 'd1');
    assert.equal(d1.state, 'settled');
    assert.equal(d1.ruling.answer, 'Picked: yes');
    assert.equal(d1.ruling.note, 'Fine.');
    writeReport(hub, docOf(block('d1', [...D1.slice(0, 3), '- no: changed'])));
    const later = await (await hub.get(`${API}/documents/${encodeURIComponent(`r:${REPORT}`)}`)).json();
    assert.equal(later.decisions.find((d) => d.block === 'd1').state, 'ruled-earlier');
  }, { projects: projects() });
});

test('a document choice whose document is gone shows gone and cannot be picked', async () => {
  await withHub(async (hub) => {
    writeReport(hub, docOf(block('d1', D1)));
    const [[, id]] = idsOf(offerCmd(hub).stdout);
    fs.renameSync(path.join(reportsOf(hub), REPORT), path.join(reportsOf(hub), '2026-12-08-renamed.md'));
    const p = await payloadOf(hub);
    assert.equal(p.choices.find((c) => c.id === id).source.state, 'gone');
    const r = await hub.post(`${API}/choices/pick`, { id, option: 0 }, { page: true });
    assert.equal(r.status, 409);
    assert.match(JSON.stringify(await r.json()), /gone/);
  }, { projects: projects() });
});

test('wait prints the document and the note; a choice withdrawn by an offer is heard as withdrawn', async () => {
  await withHub(async (hub) => {
    writeReport(hub, docOf(block('d1', D1), block('d2', D2)));
    const [[, id1], [, id2]] = idsOf(offerCmd(hub).stdout);
    const heard = waitFor(hub, id1);
    await pause(300);
    await hub.post(`${API}/choices/pick`, { id: id1, option: 0, note: 'Only for the agent.' }, { page: true });
    const w = await heard;
    assert.equal(w.status, 0, w.stderr);
    assert.match(w.stdout, new RegExp(`Picked ${id1} at .*\\(decision d1 in ${REPORT}\\)`));
    assert.match(w.stdout, /The owner's note: Only for the agent\./);
    writeReport(hub, docOf(block('d1', D1)));
    const r = offerCmd(hub);
    assert.match(r.stdout, new RegExp(`Withdrew ${id2}: d2 is no longer in the document`));
    const gone = waitFor(hub, id2);
    const g = await gone;
    assert.match(g.stdout + g.stderr, /withdrawn/i);
  }, { projects: projects() });
});

test('show lists a document choice under Waiting on you on the steps it is about', async () => {
  await withHub(async (hub) => {
    const ask = propose(hub, 'ask', '--question', 'Add g1 and s27?', '--recommendation', 'Yes.', '--changes', JSON.stringify([
      { op: 'add', kind: 'goal', id: 'g1', value: { title: 'Goal one' } },
      { op: 'add', kind: 'step', id: 's27', value: { goal: 'g1', title: 'Batching', touches: ['shop-api/server.js'] } },
    ]));
    const qid = /Proposed as (q-[a-z0-9-]+)/.exec(ask.stdout)[1];
    assert.equal((await hub.post(`${API}/approve`, { id: qid }, { page: true })).status, 200);
    writeReport(hub, docOf(block('d1', [...D1.slice(0, 5), 'about: s27'])));
    const [[, id]] = idsOf(offerCmd(hub).stdout);
    const shown = propose(hub, 'show').stdout;
    assert.match(shown, new RegExp(`  ${id}: May the agent batch its own requests\\? \\(decision d1 in ${REPORT}\\)`));
    assert.match(shown, new RegExp(`\\nWaiting on you\\n(  .*\\n)*  s27: Batching: your pick on ${id}: May the agent batch its own requests\\?\\n`));
  }, { projects: projects() });
});

test('a document choice withdrawn because its block or its document went takes its holds with it (t58, CodeRabbit)', async () => {
  await withProject(async (env, name, dir) => {
    const q = await rec.askQuestion(name, { question: 'Steps?', recommendation: 'Yes', changes: [{ op: 'add', kind: 'goal', id: 'g1', value: { title: 'G' } }, { op: 'add', kind: 'step', id: 's1', value: { goal: 'g1', title: 'One' } }, { op: 'add', kind: 'step', id: 's2', value: { goal: 'g1', title: 'Two' } }] }, env);
    await rec.approve(name, { id: q.id }, undefined, env);
    const docs = reader({ [DOC]: docOf(block('d1', D1), block('d2', D2)) });
    const first = await offer(env, name, docs);
    const [c1, c2] = first.lines.map((l) => l.id);
    const now = new Date('2026-12-11T12:00:00.000Z');
    assert.equal((await rec.holdStep(name, { step: 's1', on: c1, reason: 'Waits on d1', now }, env)).ok, true);
    assert.equal((await rec.holdStep(name, { step: 's2', on: c2, reason: 'Waits on d2', now }, env)).ok, true);
    docs.set(DOC, docOf(block('d2', D2)));
    assert.equal((await offer(env, name, docs)).ok, true);
    assert.equal(planOf(dir).steps.find((s) => s.id === 's1').held, undefined, 'block d1 went: its hold went');
    assert.equal(planOf(dir).steps.find((s) => s.id === 's2').held?.on, c2, 'd2 is still open');
    docs.set(DOC, null);
    assert.equal((await offer(env, name, docs)).ok, true);
    assert.equal(planOf(dir).steps.find((s) => s.id === 's2').held, undefined, 'the document went: its holds went');
  });
});
