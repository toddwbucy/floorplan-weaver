// Decision blocks (hub/lib/decisions.mjs parseDecisions): a fenced "decision <id>" block in a Markdown document,
// read by the hub only, so a session can offer it as a choice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importFile } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const { parseDecisions, blockDigest, MAX_NOTE } = await importFile(path.join(here, '..', 'hub', 'lib', 'decisions.mjs'));

const F = '```';
const EXAMPLE = [
  '# A note', '', 'Some reasoning.', '',
  `${F}decision d1`,
  'question: May the agent batch its own requests?',
  'options:',
  '- yes: lift SPU PRD 8 and the one-generation rule, for the agent\'s own requests only',
  '- no: keep the SPU serial, one generation at a time',
  '- not yet: hold until the adapters exist',
  'recommend: yes',
  'about: g7, s27',
  F, '', 'More text.',
].join('\n');

/** @param {string[]} inner */
const block = (inner, id = 'd1') => [`${F}decision ${id}`, ...inner, F].join('\n');
const GOOD = ['question: Which way?', 'options:', '- a: the first', '- b: the second'];

test('a decision block is read', () => {
  const { blocks, bad } = parseDecisions(EXAMPLE);
  assert.deepEqual(bad, []);
  assert.equal(blocks.length, 1);
  const b = blocks[0];
  assert.equal(b.id, 'd1');
  assert.equal(b.question, 'May the agent batch its own requests?');
  assert.deepEqual(b.options.map((o) => o.key), ['yes', 'no', 'not yet']);
  assert.equal(b.options[1].meaning, 'keep the SPU serial, one generation at a time');
  assert.equal(b.recommend, 'yes');
  assert.deepEqual(b.about, ['g7', 's27']);
  assert.match(b.digest, /^[0-9a-f]{64}$/);
  assert.equal(MAX_NOTE, 2000);
});

test('a block that differs only in line endings and trailing spaces has the same digest', () => {
  const a = parseDecisions(block(GOOD)).blocks[0];
  const b = parseDecisions(block(GOOD.map((l) => l + '   ')).replace(/\n/g, '\r\n')).blocks[0];
  assert.equal(a.digest, b.digest);
  assert.equal(a.digest, blockDigest(GOOD));
  const c = parseDecisions(block([...GOOD.slice(0, 3), '- b: the second, changed'])).blocks[0];
  assert.notEqual(a.digest, c.digest);
});

test('a block missing its question, with one option, with five options, with a repeated key, a recommend naming no key, an unknown field, a field given twice, or a bad id is malformed, each with its own reason', () => {
  const cases = [
    [block(['options:', '- a: x', '- b: y']), /question/i],
    [block(['question: Q?', 'options:', '- a: x']), /two to four/i],
    [block(['question: Q?', 'options:', '- a: 1', '- b: 2', '- c: 3', '- d: 4', '- e: 5']), /two to four/i],
    [block(['question: Q?', 'options:', '- a: x', '- A: y']), /same key/i],
    [block([...GOOD, 'recommend: c']), /recommend/i],
    [block([...GOOD, 'colour: blue']), /colour/],
    [block([...GOOD, 'question: Again?']), /twice/i],
    [block(GOOD, 'D_1'), /id/i],
  ];
  for (const [text, reason] of cases) {
    const doc = `Intro\n\n${text}\n`;
    const { blocks, bad } = parseDecisions(doc);
    assert.deepEqual(blocks, [], String(reason));
    assert.equal(bad.length, 1, String(reason));
    assert.match(bad[0].problem, reason);
    assert.equal(bad[0].line, 3, 'the line of the fence');
  }
});

test('each block and each malformed one carries the line of its fence', () => {
  const { blocks, bad } = parseDecisions(`Intro\n\n${block(GOOD)}\n\n${F}decision\n${GOOD.join('\n')}\n${F}\n`);
  assert.equal(blocks[0].line, 3);
  assert.equal(bad[0].line, 3 + GOOD.length + 3);
  assert.equal(bad[0].id, null);
});

test('two blocks with the same id are both malformed', () => {
  const { blocks, bad } = parseDecisions(`${block(GOOD)}\n\n${block(GOOD)}`);
  assert.deepEqual(blocks, []);
  assert.equal(bad.length, 2);
  for (const b of bad) { assert.equal(b.id, 'd1'); assert.match(b.problem, /more than once/); }
});

test('an unclosed decision fence is malformed, and a decision fence inside a code block is text', () => {
  const open = parseDecisions(`Intro\n\n${F}decision d1\n${GOOD.join('\n')}\n\n# Later heading\n\nText.`);
  assert.deepEqual(open.blocks, []);
  assert.match(open.bad[0].problem, /never closed/);
  const inside = parseDecisions(['~~~js', `${F}decision d9`, ...GOOD, F, '~~~', '', block(GOOD, 'd2')].join('\n'));
  assert.deepEqual(inside.bad, []);
  assert.deepEqual(inside.blocks.map((b) => b.id), ['d2']);
});

test('~~~decision fences and indented fences up to three spaces are read', () => {
  const tilde = parseDecisions(['~~~decision t1', ...GOOD, '~~~'].join('\n'));
  assert.deepEqual(tilde.blocks.map((b) => b.id), ['t1']);
  const indented = parseDecisions(['   ```decision i1', ...GOOD, '   ```'].join('\n'));
  assert.deepEqual(indented.blocks.map((b) => b.id), ['i1']);
  const four = parseDecisions(['    ```decision x1', ...GOOD, '    ```'].join('\n'));
  assert.deepEqual(four.blocks, [], 'four spaces is an indented code line, not a fence');
});
