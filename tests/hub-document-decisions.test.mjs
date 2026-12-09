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
import { importFile } from './helpers.mjs';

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
