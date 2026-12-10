// The map's glossary (ui/10-glossary.js): built-in terms fire only where the word means what they explain, and a map's
// own architecture.json can add a term, give a built-in one its own explanation, or switch one off ("glossary").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeProject, run, readGraph, cleanup, FAKE_PASSWORD } from './helpers.mjs';
import { loadUi } from './hub-helpers.mjs';

/** The glossary as the page has it, for a map whose graph carries `glossary`. */
const glossary = (own) => loadUi(['10-glossary.js'], { floorplan: { graph: { nodes: [], files: [], routes: [], flows: [], meta: {}, ...(own === undefined ? {} : { glossary: own }) } } }).FloorplanGlossary;
const hit = (g, text) => { const m = g.find(text); return m ? m.name : null; };

test('the built-in Model term fires on database phrases, not on the bare word', () => {
  const g = glossary();
  assert.equal(hit(g, 'the model training bench'), null);
  assert.equal(hit(g, 'Models answer in plain words'), null);
  assert.equal(hit(g, 'the data model for orders'), 'Model');
  assert.equal(hit(g, 'each ORM model maps a table'), 'Model');
});

test('other built-in terms whose bare word means something else in plain English fire only on their technical phrases', () => {
  const g = glossary();
  for (const [plain, technical, name] of [
    ['it counts tokens per reply', 'it checks the bearer token', 'Token'],
    ['a blueprint of the new shop', 'a Flask blueprint for orders', 'Blueprint'],
    ['a bucket of ideas', 'the storage bucket for uploads', 'Storage bucket'],
    ['the container ship arrives', 'the Docker container runs it', 'Docker'],
    ['the roles people play', 'user roles decide who refunds', 'Permissions'],
  ]) {
    assert.equal(hit(g, plain), null, plain);
    assert.equal(hit(g, technical), name, technical);
  }
});

test("a map's glossary adds a term the viewer did not have", () => {
  const m = glossary({ 'training bench': 'Where the agent is tried out.' }).find('the model training bench');
  assert.equal(m.name, 'training bench');
  assert.equal(m.text, 'Where the agent is tried out.');
  assert.equal(m.word, 'training bench');
});

test("a map's word that names a built-in term gives it the map's meaning, and the bare word fires", () => {
  const g = glossary({ model: 'The language model the agent runs.' });
  const m = g.find('the model training bench');
  assert.equal(m.name, 'Model');
  assert.equal(m.text, 'The language model the agent runs.');
  assert.equal(m.word, 'model');
  assert.equal(g.find('the data model').text, 'The language model the agent runs.');
});

test("a map's glossary gives a built-in term its own explanation, found by its name or any of its words", () => {
  assert.equal(glossary({ Database: 'Where this app keeps its notes.' }).find('the database').text, 'Where this app keeps its notes.');
  const byAlias = glossary({ db: 'Where this app keeps its notes.' }).find('the database');
  assert.equal(byAlias.name, 'Database');
  assert.equal(byAlias.text, 'Where this app keeps its notes.');
});

test("a map's glossary switches a built-in term off with false, every word of it", () => {
  const g = glossary({ api: false });
  assert.equal(hit(g, 'the API answers'), null);
  assert.equal(hit(g, 'an API client'), null);
  assert.equal(hit(glossary({ api: false }), 'the database'), 'Database');
});

test("a glossary that is not an object, and entries that are neither text nor false, change nothing", () => {
  assert.equal(hit(glossary(['model']), 'the model'), null);
  assert.equal(hit(glossary({ api: 3, model: '' }), 'the API answers'), 'API');
  assert.equal(hit(glossary({ api: 3, model: '' }), 'the model'), null);
});

// ---------- the build ----------

const app = { 'src/index.js': 'export const x = 1;\n' };
const arch = (glossaryValue) => ({ project: { name: 'Bench' }, nodes: [{ id: 'app', label: 'App', kind: 'service', paths: ['src/**'] }], glossary: glossaryValue });

test("the build carries architecture.json's glossary into the map", (t) => {
  const root = makeProject(app, { arch: arch({ model: 'The language model the agent runs.', API: false }) });
  t.after(() => cleanup(root));
  run('scan.mjs', root);
  run('build.mjs', root, '--no-claude-md');
  assert.deepEqual(readGraph(root).glossary, { model: 'The language model the agent runs.', API: false });
});

test('a map without a glossary has none in its graph', (t) => {
  const root = makeProject(app, { arch: arch(undefined) });
  t.after(() => cleanup(root));
  run('scan.mjs', root);
  run('build.mjs', root, '--no-claude-md');
  assert.equal('glossary' in readGraph(root), false);
});

test('the build refuses a glossary in the wrong shape and names the entry', (t) => {
  for (const [bad, said] of [
    [['model'], /glossary must be an object/],
    [{ model: 3 }, /glossary "model" must be its explanation \(text\) or false/],
    [{ model: '' }, /glossary "model" must be its explanation \(text\) or false/],
    [{ ' ': 'x' }, /glossary has an empty word/],
    [{ ['w'.repeat(61)]: 'x' }, /glossary word "w{20}.*" is longer than 60 characters/],
    [{ model: 'x'.repeat(401) }, /glossary "model" is longer than 400 characters/],
  ]) {
    const root = makeProject(app, { arch: arch(bad) });
    t.after(() => cleanup(root));
    run('scan.mjs', root);
    assert.throws(() => run('build.mjs', root, '--no-claude-md'), (e) => said.test(String(e.stdout) + String(e.stderr)), JSON.stringify(bad).slice(0, 40));
  }
});

test("a secret in a glossary entry is masked in the map, like any other text the map shows", (t) => {
  const root = makeProject(app, { arch: arch({ model: `DB_PASSWORD=${FAKE_PASSWORD}` }) });
  t.after(() => cleanup(root));
  run('scan.mjs', root);
  run('build.mjs', root, '--no-claude-md');
  assert.ok(!JSON.stringify(readGraph(root)).includes(FAKE_PASSWORD));
});
