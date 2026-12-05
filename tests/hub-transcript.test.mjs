// The history above the live screen (hub/lib/transcript.mjs): Claude Code's own conversation file, read for the
// messages, the replies and one line per tool, never for anything else, and read only where it grew. The file in
// tests/fixtures/transcript.jsonl is made up; anything secret-looking here is assembled at run time.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REPO, FAKE_PASSWORD, importFile } from './helpers.mjs';

const { parseEntry, parseEntries, findTranscript, follow, before } = await importFile(path.join(REPO, 'hub', 'lib', 'transcript.mjs'));

const temps = [];
after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });
const tempDir = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-transcript-')); temps.push(d); return d; };
const FIXTURE = path.join(REPO, 'tests', 'fixtures', 'transcript.jsonl');
const until = async (check, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = check(); if (v) return v; await new Promise((r) => setTimeout(r, 20)); }
  return check();
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const userLine = (id, text, at = '2026-12-04T15:00:00.000Z') => JSON.stringify({ type: 'user', uuid: id, timestamp: at, isSidechain: false, message: { role: 'user', content: text } });

test('only messages, replies and tool names are shown', () => {
  const lines = fs.readFileSync(FIXTURE, 'utf8').split('\n').filter(Boolean);
  const shown = lines.flatMap((l) => parseEntries(l)).map((e) => [e.id, e.who, e.text]);
  assert.deepEqual(shown, [
    ['u1', 'you', 'Plan the next step on the map'],
    ['a2', 'claude', 'I will read the **map** first.'],
    ['a3', 'tool', 'Used Bash: ' + 'node skills/floorplan/scripts/scan.mjs . && node skills/floorplan/scripts/build.mjs . && echo the map is built'.slice(0, 80)],
    ['a4:0', 'claude', 'Two things need you.'],
    ['a4:1', 'tool', 'Used Read: /home/alex/app/README.md'],
    ['u5', 'you', 'Thanks.\n\nAnd the second goal?'],
    ['a5', 'tool', 'Used Grep: src'],
    ['a7', 'tool', 'Used TodoWrite'],
    ['u6', 'you', '/model opus'],
    ['a8', 'tool', 'Used WebFetch: https://example.com/docs'],
  ]);
  // thinking, tool results, isMeta, isSidechain, other record kinds and a broken line give nothing
  const skipped = lines.filter((x) => /"uuid":"(u2|u3|u4|a1|a6|u7|u-broken)"|"type":"summary"|"type":"file-history-snapshot"/.test(x));
  assert.equal(skipped.length, 9);
  for (const l of skipped) assert.deepEqual(parseEntries(l), [], l.slice(0, 60));
  assert.deepEqual(parseEntries(''), []);
  assert.deepEqual(parseEntries('null'), []);
  assert.deepEqual(parseEntries('[1,2]'), []);
  // each entry carries its time; parseEntry gives a record's first entry, or null
  const first = parseEntry(lines[0]);
  assert.deepEqual(first, { id: 'u1', at: '2026-12-04T15:00:00.000Z', who: 'you', text: 'Plan the next step on the map' });
  assert.equal(parseEntry(lines[1]), null);
  assert.equal(parseEntry('{not json'), null);
});

test('a secret in a tool line is masked', () => {
  const token = ['ghp', 'Ab3dEf9hIj2kLm5nOp8qRs1tUv4wXy7zAB0C'].join('_');
  const random = ['xK9mQ2', 'vL8nR4tY', '7wZ3pB6c', 'D1fG5hJ0'].join('');
  const tool = (input) => JSON.stringify({ type: 'assistant', uuid: 't', timestamp: '2026-12-04T15:00:00.000Z', message: { content: [{ type: 'tool_use', name: 'Bash', input }] } });
  const cases = [
    [`git push https://${token}@github.com/alex/app`, token],
    [`curl -H "Authorization: Bearer ${random}" http://127.0.0.1:3000/`, random],
    [`API_KEY=${random} npm start`, random],
    [`DB_PASSWORD=${FAKE_PASSWORD} node app.js`, FAKE_PASSWORD],
    [`export ACCESS_TOKEN='${FAKE_PASSWORD}'`, FAKE_PASSWORD],
    [`./deploy --password=${FAKE_PASSWORD}`, FAKE_PASSWORD],
    [`echo ${random}`, random],
  ];
  for (const [command, secret] of cases) {
    const [e] = parseEntries(tool({ command }));
    assert.equal(e.who, 'tool');
    assert.ok(e.text.startsWith('Used Bash: '), e.text);
    assert.ok(!e.text.includes(secret), `the secret is hidden: ${e.text}`);
    assert.ok(!e.text.includes(secret.slice(0, 12)), `no long part of it either: ${e.text}`);
  }
  // credentials in an address, curl's -u, mysql's -p, docker login's -p and --password, api-key headers, an AWS secret
  const aws = ['wJalrXUtnFEMI', 'K7MDENG', 'bPxRfiCY3xAmPL9KEY'].join('/').padEnd(40, 'Q');
  assert.equal(aws.length, 40);
  for (const [command, secret] of [
    [`git clone https://alex:${FAKE_PASSWORD}@github.com/alex/app.git`, FAKE_PASSWORD],
    [`redis-cli -u redis://default:${FAKE_PASSWORD}@127.0.0.1:6379`, FAKE_PASSWORD],
    [`curl -u alex:${FAKE_PASSWORD} http://127.0.0.1:3000/`, FAKE_PASSWORD],
    [`curl --user alex:${FAKE_PASSWORD} http://127.0.0.1:3000/`, FAKE_PASSWORD],
    [`mysql -u root -p${FAKE_PASSWORD} shop`, FAKE_PASSWORD],
    [`docker login -u alex -p ${FAKE_PASSWORD} registry.example.com`, FAKE_PASSWORD],
    [`docker login --password ${FAKE_PASSWORD} registry.example.com`, FAKE_PASSWORD],
    [`curl -H "x-api-key: ${random}" http://127.0.0.1:3000/`, random],
    [`curl -H 'X-Api-Key: ${FAKE_PASSWORD}' http://127.0.0.1:3000/`, FAKE_PASSWORD],
    [`aws configure set aws_secret_access_key ${aws}`, aws],
    [`echo ${aws} | pbcopy`, aws],
  ]) {
    const [e] = parseEntries(tool({ command }));
    assert.ok(!e.text.includes(secret), `the secret is hidden: ${e.text}`);
    assert.ok(!e.text.includes(secret.slice(0, 12)), `no long part of it either: ${e.text}`);
  }
  // a quoted password, after docker login's -p or a password flag, is hidden inside its quotes
  for (const [command, shown] of [
    ["docker login -u alex -p 'pw12345x' registry.example.com", "docker login -u alex -p '\u00abhidden\u00bb' registry.example.com"],
    ['docker login -u alex -p "pw12345x" registry.example.com', 'docker login -u alex -p "\u00abhidden\u00bb" registry.example.com'],
    ["docker login --password 'pw12345x' registry.example.com", "docker login --password '\u00abhidden\u00bb' registry.example.com"],
    ['./deploy --token "pw 12345x"', './deploy --token "\u00abhidden\u00bb"'],
  ]) assert.equal(parseEntries(tool({ command }))[0].text, 'Used Bash: ' + shown);
  // look-alikes stay as they are
  for (const command of ['mysql -u root -p shop', 'docker login -u alex registry.example.com', 'curl -u alex http://127.0.0.1:3000/',
    'ls packages/WebClient/src/features/Billing', 'git clone https://github.com/alex/app.git', 'curl -H "accept: application/json" http://127.0.0.1:3000/']) {
    assert.equal(parseEntries(tool({ command }))[0].text, 'Used Bash: ' + command);
  }
  // the url field of a tool too
  const fetched = parseEntries(JSON.stringify({ type: 'assistant', uuid: 'w', message: { content: [{ type: 'tool_use', name: 'WebFetch', input: { url: `https://alex:${FAKE_PASSWORD}@example.com/x` } }] } }))[0].text;
  assert.ok(!fetched.includes(FAKE_PASSWORD), fetched);
  assert.match(fetched, /^Used WebFetch: https:\/\/alex:.*@example\.com\/x$/);
  // the person's own messages are shown as they wrote them
  assert.equal(parseEntries(userLine('m', `API_KEY=${random} is the key`))[0].text, `API_KEY=${random} is the key`);
  // a file path is not a secret, however many letters and digits it mixes
  const read = (file_path) => parseEntries(JSON.stringify({ type: 'assistant', uuid: 'r', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path } }] } }))[0].text;
  const deep = '/home/alex/Projects/My_App2/build-7Kx9Qz/src/routes/orders.js';
  assert.equal(read(deep), 'Used Read: ' + deep);
  // a plain command is left as it is
  assert.equal(parseEntries(tool({ command: 'npm test' }))[0].text, 'Used Bash: npm test');
  assert.equal(parseEntries(tool({ command: 'git log --oneline -5 94f81b4' }))[0].text, 'Used Bash: git log --oneline -5 94f81b4');
});

test('a tool whose result was an error (refused, or it failed) is "Tried", not "Used", once its result is read', async () => {
  const dir = tempDir();
  const file = path.join(dir, 'conv.jsonl');
  const use = (uuid, id, command) => JSON.stringify({ type: 'assistant', uuid, timestamp: '2026-12-04T15:00:00.000Z', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } });
  const result = (uuid, id, error) => JSON.stringify({ type: 'user', uuid, timestamp: '2026-12-04T15:00:01.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: error ? 'The person declined this in the hub.' : 'ok', ...(error ? { is_error: true } : {}) }] } });
  fs.writeFileSync(file, [userLine('m1', 'go'), use('a1', 't1', 'rm -rf build'), result('r1', 't1', true), use('a2', 't2', 'npm test'), result('r2', 't2', false), userLine('m2', 'next')].join('\n') + '\n');
  const got = [];
  const stop = follow(file, (entries) => got.push(...entries));
  try { await until(() => got.length >= 4); } finally { stop(); }
  const texts = (list) => list.filter((e) => e.who === 'tool').map((e) => e.text);
  assert.deepEqual(texts(got), ['Tried Bash: rm -rf build', 'Used Bash: npm test']);
  assert.deepEqual(texts(before(file, 'm2')), ['Tried Bash: rm -rf build', 'Used Bash: npm test'], 'the same in an earlier page');
  // appended while followed: a result read in the same read as its tool changes the line too
  const later = [];
  const stop2 = follow(file, (entries, info) => { if (!info.reset) later.push(...entries); }, { interval: 30 });
  try {
    await pause(100);
    fs.appendFileSync(file, [use('a3', 't3', 'git push'), result('r3', 't3', true)].join('\n') + '\n');
    await until(() => later.length >= 1);
  } finally { stop2(); }
  assert.deepEqual(texts(later), ['Tried Bash: git push']);
});

test('follow reads only what was appended', async () => {
  const dir = tempDir();
  const file = path.join(dir, 'conv.jsonl');
  fs.writeFileSync(file, userLine('e0', 'hello') + '\n');
  const got = [];
  const stop = follow(file, (entries, info) => got.push({ ids: entries.map((e) => e.id), ...info }), { interval: 30 });
  try {
    await until(() => got.length >= 1);
    assert.deepEqual(got[0], { ids: ['e0'], reset: true, more: false });
    // two lines, the second without its newline yet: only the first is read
    fs.appendFileSync(file, userLine('e1', 'one') + '\n' + userLine('e2', 'two').slice(0, 30));
    await until(() => got.length >= 2);
    await pause(150);
    assert.equal(got.length, 2, JSON.stringify(got));
    assert.deepEqual(got[1], { ids: ['e1'], reset: false, more: false });
    // the line finished: the second, and nothing read twice
    fs.appendFileSync(file, userLine('e2', 'two').slice(30) + '\n');
    await until(() => got.length >= 3);
    assert.deepEqual(got[2], { ids: ['e2'], reset: false, more: false });
    // lines that show nothing give no call
    fs.appendFileSync(file, '{"type":"summary","summary":"x"}\n');
    await pause(150);
    assert.equal(got.length, 3);
  } finally { stop(); }
  // stopped: nothing more
  fs.appendFileSync(file, userLine('e3', 'three') + '\n');
  await pause(150);
  assert.equal(got.length, 3);
});

test('a replaced or shorter file is read again', async () => {
  const dir = tempDir();
  const file = path.join(dir, 'conv.jsonl');
  fs.writeFileSync(file, [userLine('a', 'first'), userLine('b', 'second'), userLine('c', 'third')].join('\n') + '\n');
  const got = [];
  const stop = follow(file, (entries, info) => got.push({ ids: entries.map((e) => e.id), reset: info.reset }), { interval: 30 });
  try {
    await until(() => got.length >= 1);
    assert.deepEqual(got[0], { ids: ['a', 'b', 'c'], reset: true });
    // shorter
    fs.writeFileSync(file, userLine('n1', 'new') + '\n');
    await until(() => got.length >= 2);
    assert.deepEqual(got[1], { ids: ['n1'], reset: true });
    // replaced by another file (a new inode), longer than before
    const other = path.join(dir, 'other.jsonl');
    fs.writeFileSync(other, [userLine('r1', 'x'), userLine('r2', 'y'), userLine('r3', 'z'), userLine('r4', 'w')].join('\n') + '\n');
    fs.renameSync(other, file);
    await until(() => got.length >= 3);
    assert.deepEqual(got[2], { ids: ['r1', 'r2', 'r3', 'r4'], reset: true });
    // rewritten in place to a longer text that starts differently: read again too
    fs.writeFileSync(file, [userLine('w1', 'p'), userLine('w2', 'q'), userLine('w3', 'r'), userLine('w4', 's'), userLine('w5', 't')].join('\n') + '\n');
    await until(() => got.length >= 4);
    assert.deepEqual(got[3], { ids: ['w1', 'w2', 'w3', 'w4', 'w5'], reset: true });
  } finally { stop(); }
});

test('earlier entries load in pages', async () => {
  const dir = tempDir();
  const file = path.join(dir, 'conv.jsonl');
  const lines = [];
  for (let i = 0; i < 450; i++) {
    lines.push(userLine('e' + i, 'message ' + i));
    if (i % 7 === 0) lines.push('{"type":"summary","summary":"bookkeeping"}'); // records that show nothing in between
  }
  fs.writeFileSync(file, lines.join('\n') + '\n');
  const got = [];
  const stop = follow(file, (entries, info) => got.push({ entries, ...info }));
  try {
    await until(() => got.length >= 1);
  } finally { stop(); }
  const ids = (list) => list.map((e) => e.id);
  const range = (a, b) => Array.from({ length: b - a }, (_, i) => 'e' + (a + i));
  assert.deepEqual(ids(got[0].entries), range(250, 450), 'follow starts at the last 200');
  assert.equal(got[0].more, true);
  assert.deepEqual(ids(before(file, 'e250')), range(50, 250), 'the 200 before the oldest shown');
  assert.deepEqual(ids(before(file, 'e50')), range(0, 50), 'then what is left');
  assert.deepEqual(before(file, 'e0'), []);
  assert.deepEqual(ids(before(file, 'e10', 3)), range(7, 10));
  assert.deepEqual(before(file, 'no such entry'), []);
  assert.deepEqual(before(path.join(dir, 'missing.jsonl'), 'e10'), []);
});

test('the transcript is found by session id', () => {
  const config = tempDir();
  const id = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
  const folder = path.join(config, 'projects', '-home-alex-Projects-My-App');
  fs.mkdirSync(folder, { recursive: true });
  fs.mkdirSync(path.join(config, 'projects', '-other'), { recursive: true });
  fs.writeFileSync(path.join(folder, id + '.jsonl'), userLine('x', 'hi') + '\n');
  const env = { CLAUDE_CONFIG_DIR: config, HOME: '/nonexistent-home' };
  assert.equal(findTranscript(id, env), path.join(folder, id + '.jsonl'));
  assert.equal(findTranscript('11111111-2222-4333-8444-555555555555', env), null, 'an unknown id');
  assert.equal(findTranscript('../../etc/passwd', env), null, 'a session id is never a path');
  assert.equal(findTranscript(null, env), null);
  assert.equal(findTranscript(id, { CLAUDE_CONFIG_DIR: path.join(config, 'nothing-here') }), null);
});

// How the column shows the history (as text, a hostile reply too) is tested with the column, in tests/hub-chat.test.mjs.
