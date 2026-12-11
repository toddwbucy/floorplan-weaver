// The map's glossary (ui/10-glossary.js): built-in terms fire only where the word means what they explain, and a map's
// own architecture.json can add a term, give a built-in one its own explanation, or switch one off ("glossary").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeProject, run, readGraph, cleanup, FAKE_PASSWORD, SKILL } from './helpers.mjs';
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
    ['a chat session with the agent', 'the login session ends at night', 'Session'],
    ['two workers on the floor', 'a background worker sends it', 'Background job'],
    ['a level of 60 dB', 'the DB keeps it', 'Database'],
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

test("a map's word that names a built-in term gives every word of that term the map's explanation", () => {
  const g = glossary({ Database: 'Where this app keeps its notes.' });
  assert.equal(g.find('the database').text, 'Where this app keeps its notes.');
  assert.equal(g.find('two databases').text, 'Where this app keeps its notes.');
});

test("a map's word that is only one of a built-in term's words becomes its own term, and the term keeps its other words", () => {
  const g = glossary({ 'background worker': 'The cleaner who comes at night.' });
  assert.equal(g.find('the background worker').name, 'background worker');
  assert.equal(g.find('the background worker').text, 'The cleaner who comes at night.');
  assert.equal(g.find('a background job').name, 'Background job');
  assert.notEqual(g.find('a background job').text, 'The cleaner who comes at night.');
});

test('false on one of a term\'s words silences that word only', () => {
  const g = glossary({ 'background worker': false });
  assert.equal(hit(g, 'the background worker'), null);
  assert.equal(hit(g, 'a background job'), 'Background job');
});

test('an exact-case word of a built-in term (REST) is matched by its case: "rest" in a map is a word of its own', () => {
  const g = glossary({ rest: 'A break between shifts.' });
  assert.equal(g.find('after the rest').text, 'A break between shifts.');
  assert.equal(g.find('a REST endpoint').name, 'REST');
});

test('a word with nothing to match, and a map that switches every term off, never stall the page', () => {
  const started = Date.now();
  assert.equal(hit(glossary({ '=': 'x' }), 'hello, world'), null);
  assert.equal(hit(glossary({ '=REST': 'x' }), 'a REST call'), 'REST');
  const all = Object.fromEntries(glossary().terms.map((t) => [t.name, false]));
  assert.equal(hit(glossary(all), 'the database and the API'), null);
  assert.ok(Date.now() - started < 3000);
});

test("map words are matched as whole words in any language: 'ber' does not fire inside 'uber' written with an umlaut", () => {
  assert.equal(hit(glossary({ ber: 'A made-up word.' }), '\u00fcber alles'), null);
  assert.equal(hit(glossary({ ber: 'A made-up word.' }), 'the ber here'), 'ber');
});

test("a map's glossary switches a built-in term off with false, every word of it", () => {
  const g = glossary({ api: false });
  assert.equal(hit(g, 'the API answers'), null);
  assert.equal(hit(g, 'an API client'), null);
  assert.equal(hit(glossary({ api: false }), 'the database'), 'Database');
});

test("a glossary that is not an object, and entries that are neither text nor false, change nothing", () => {
  assert.equal(hit(glossary(['data model']), 'the data model'), 'Model');
  assert.notEqual(glossary({ api: 3, model: '' }).find('the API answers').text, 3);
  assert.equal(glossary({ api: 3 }).find('the API answers').text, glossary().find('the API answers').text);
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

test('the build refuses a word that could not be matched, or one that looks like a secret, and warns about a word given twice', (t) => {
  for (const [bad, said] of [
    [{ '=REST': 'x' }, /glossary word "=REST" cannot start with =/],
    [{ '--': 'x' }, /glossary word "--" has no letter or digit/],
    [{ [`DB_PASSWORD=${FAKE_PASSWORD}`]: 'x' }, /glossary word 1 looks like a secret/],
    [Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`word${i}`, 'x'])), /glossary has 201 words: at most 200/],
  ]) {
    const root = makeProject(app, { arch: arch(bad) });
    t.after(() => cleanup(root));
    run('scan.mjs', root);
    assert.throws(() => run('build.mjs', root, '--no-claude-md'), (e) => said.test(String(e.stdout) + String(e.stderr)) && !(String(e.stdout) + String(e.stderr)).includes(FAKE_PASSWORD), String(said));
  }
  const root = makeProject(app, { arch: arch({ Model: 'x', model: 'y' }) });
  t.after(() => cleanup(root));
  run('scan.mjs', root);
  assert.match(run('build.mjs', root, '--no-claude-md'), /glossary gives "Model" and "model": the last one is used/);
});

test("workflow.json's architecture answer may carry a glossary, and the reword job keeps it", () => {
  const W = JSON.parse(fs.readFileSync(path.join(SKILL, 'workflow.json'), 'utf8'));
  assert.equal(W.schemas.architecture.properties.glossary.type, 'object');
  assert.match(W.jobs.plain_language.instructions.join('\n'), /annotations, tour and glossary/);
  assert.match(W.jobs.architecture.instructions.join('\n'), /glossary/);
  assert.match(fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8'), /\*\*Glossary\.\*\*/);
});

test("a secret in a glossary entry is masked in the map, like any other text the map shows", (t) => {
  const root = makeProject(app, { arch: arch({ model: `DB_PASSWORD=${FAKE_PASSWORD}` }) });
  t.after(() => cleanup(root));
  run('scan.mjs', root);
  run('build.mjs', root, '--no-claude-md');
  assert.ok(!JSON.stringify(readGraph(root)).includes(FAKE_PASSWORD));
});

test('a word given twice that looks like a secret is named by its place in the warning, never by its text', (t) => {
  const root = makeProject(app, { arch: arch({ [`DB_PASSWORD=${FAKE_PASSWORD}`]: 'x', [`db_password=${FAKE_PASSWORD}`]: 'y' }) });
  t.after(() => cleanup(root));
  run('scan.mjs', root);
  let out = '';
  try { out = run('build.mjs', root, '--no-claude-md', '--json'); } catch (e) { out = String(e.stdout) + String(e.stderr); }
  assert.match(out, /glossary words 1 and 2 are the same word/);
  assert.ok(!out.includes(FAKE_PASSWORD));
});

/** Everything a build printed, in --json mode, whether it passed or failed. */
const buildOutput = (root) => { try { return run('build.mjs', root, '--no-claude-md', '--json'); } catch (e) { return String(e.stdout) + String(e.stderr); } };

test('a secret-looking word whose explanation is secret too is never printed in the note about hidden secrets', (t) => {
  const root = makeProject(app, { arch: arch({ [`DB_PASSWORD=${FAKE_PASSWORD}`]: `DB_PASSWORD=${FAKE_PASSWORD}` }) });
  t.after(() => cleanup(root));
  run('scan.mjs', root);
  const out = buildOutput(root);
  assert.match(out, /glossary word 1/);
  assert.ok(!out.includes(FAKE_PASSWORD));
});

test('words that differ only in case from a secret-looking word are all named by their places', (t) => {
  const key = ['AKIA', 'ABCDEFGHIJKLMNOP'].join('');
  const root = makeProject(app, { arch: arch({ [key.toLowerCase()]: 'x', [key]: 'y', [key[0] + key.slice(1).toLowerCase()]: 'z' }) });
  t.after(() => cleanup(root));
  run('scan.mjs', root);
  const out = buildOutput(root);
  assert.match(out, /glossary words 1 and 2 are the same word/);
  assert.match(out, /glossary words 1 and 3 are the same word/);
  assert.ok(!out.toLowerCase().includes(key.toLowerCase()), 'a case form of the key was printed');
});
