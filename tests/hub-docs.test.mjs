// docs/hub.md is checked against the code it describes: every propose.mjs command and every /hub/api/ path it
// names must exist, the systemd unit must start the hub's server, and the hub no longer uses tmux.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => fs.readFileSync(path.join(REPO, ...p), 'utf8');
const DOC = read('docs', 'hub.md');
const SERVER = read('hub', 'server.mjs');
const PROPOSE = read('hub', 'propose.mjs');

// The read routes come from the server's own route matching: the words inside its
// /hub/api/projects/<name>/<word> patterns and the m[2] === '<word>' tests that follow.
function readRoutes(src) {
  const words = new Set();
  for (const m of src.matchAll(/m\[2\] === '([a-z]+)'/g)) words.add(m[1]);
  for (const m of src.matchAll(/\/hub\\\/api\\\/projects\\\/\(\[\^\/\]\+\)\\\/([a-z]+)/g)) words.add(m[1]);
  return words;
}

test('a renamed read route is noticed', () => {
  const renamed = SERVER.replace("m[2] === 'strip'", "m[2] === 'band'");
  assert.notDeepEqual([...readRoutes(renamed)].sort(), [...readRoutes(SERVER)].sort());
  assert.ok(readRoutes(renamed).has('band') && !readRoutes(renamed).has('strip'));
});

test('every propose.mjs command named in docs/hub.md exists', () => {
  const named = [...DOC.matchAll(/hub\/propose\.mjs\s+([a-z]+)/g)].map((m) => m[1]);
  assert.ok(named.length >= 3, 'the doc names the propose commands');
  const known = new Set([...PROPOSE.matchAll(/command [!=]== '([a-z]+)'/g)].map((m) => m[1]));
  for (const c of named) assert.ok(known.has(c), `propose.mjs has no command "${c}"`);
  for (const c of known) assert.ok(named.includes(c), `docs/hub.md does not name the command "${c}"`);
});

test('every /hub/api/ path named in docs/hub.md exists in the server', () => {
  const paths = [...new Set([...DOC.matchAll(/\/hub\/api\/[A-Za-z0-9_<>/-]*[A-Za-z0-9>]/g)].map((m) => m[0]))];
  assert.ok(paths.length >= 3, 'the doc names the hub API paths');
  const writes = new Set([...SERVER.matchAll(/^ {2}([a-z]+): \{ page: (?:true|false),/gm)].map((m) => m[1]));
  const reads = readRoutes(SERVER);
  assert.deepEqual([...reads].sort(), ['documents', 'events', 'ruling', 'strip'], 'the server\'s read routes');
  for (const p of paths) {
    const segs = p.split('/').filter(Boolean).slice(2).filter((s) => !/^<.*>$/.test(s));
    if (segs[0] === 'folders') { assert.match(SERVER, /'\/hub\/api\/folders'/); continue; }
    assert.equal(segs[0], 'projects', `${p}: the API has /hub/api/folders and /hub/api/projects`);
    assert.ok(segs.length <= 2, `${p}: too many parts`);
    if (segs[1]) assert.ok(writes.has(segs[1]) || reads.has(segs[1]), `${p}: the server has no "${segs[1]}" route`);
  }
});

test('the flags docs/hub.md names exist in the server', () => {
  const flags = [...new Set([...DOC.matchAll(/hub\/server\.mjs[^\n#]*?--([a-z-]+)/g)].map((m) => m[1]))];
  for (const f of ['port', 'no-open']) assert.ok(DOC.includes('--' + f), `the doc names --${f}`);
  for (const f of ['port', 'no-open', ...flags]) assert.ok(SERVER.includes(`opt('${f}'`) || SERVER.includes(`has('${f}'`), `the server has no --${f}`);
});

test('the unit starts the hub server and the docs never name tmux', () => {
  const unit = read('hub', 'floorplan-weaver-hub.service');
  assert.match(unit, /^ExecStart=.*hub\/server\.mjs"? --no-open$/m);
  // a clone path with a space stays one argument
  assert.match(unit, /^ExecStart=\S+ "[^"]*hub\/server\.mjs" --no-open$/m);
  assert.match(unit, /^Restart=on-failure$/m);
  // a second hub exits 3 while another holds the lock: not restarted, and not a failure
  assert.match(unit, /^RestartPreventExitStatus=3$/m);
  assert.match(unit, /^SuccessExitStatus=3$/m);
  assert.doesNotMatch(DOC, /tmux/i);
});

test('the New project form and the guide say a blueprint is planned by an agent session in the folder', () => {
  const front = read('hub', 'front.html');
  assert.match(front, /ask an agent session there, such as Claude Code, for a Floorplan blueprint/);
  assert.doesNotMatch(front, /planned from a conversation/, 'the form promises no conversation the page cannot hold');
  assert.match(DOC, /ask an agent session there, such as Claude Code, for a Floorplan map\. For an empty folder, ask it for a blueprint/);
});

test('the guide and the New project form say a project with no map gets the whole page, where Claude Code can draw the map', () => {
  assert.match(DOC, /whole page, with an empty map/);
  assert.match(DOC, /open Claude Code in the project's folder and ask it to draw the map/i);
  assert.doesNotMatch(DOC, /turn on Claude Code in its column/i, 'the column is gone');
  assert.doesNotMatch(DOC, /shows its plan as plain text/, 'the old plain page is gone');
  const front = read('hub', 'front.html');
  assert.doesNotMatch(front, /which is there once the project has a map/);
  assert.match(front, /ask it to draw the map/);
});

test('docs/hub.md names every pair.mjs command, and no retired chat part', () => {
  const PAIR = read('hub', 'pair.mjs');
  const named = [...new Set([...DOC.matchAll(/hub\/pair\.mjs['"]?\s+([a-z]+)/g)].map((m) => m[1]))].sort();
  assert.deepEqual(named, ['install', 'remove', 'status'], 'the guide names install, remove and status');
  for (const c of named) assert.ok(PAIR.includes(`'${c}'`), `pair.mjs has no command "${c}"`);
  assert.match(DOC, /## Pairing your Claude Code session/);
  assert.doesNotMatch(DOC, /Enable Claude Code|Continue in a terminal|session column|alacritty|FLOORPLAN_CLAUDE/i);
});

// A bare floorplan/ folder: not skills/floorplan/ or another path that ends in it, and not a schema id such as
// floorplan/build-result@1.
const OLD_FOLDER = /(?<![\w/.-])floorplan\/(?![\w-]+@\d)/;

test('a bare floorplan/ folder is told apart from skills/floorplan/ and schema ids', () => {
  assert.ok(OLD_FOLDER.test('the `floorplan/` folder'));
  assert.ok(OLD_FOLDER.test('node floorplan/serve.mjs'));
  assert.ok(!OLD_FOLDER.test('node /clone/skills/floorplan/scripts/build.mjs'));
  assert.ok(!OLD_FOLDER.test('"floorplan/build-result@1"'));
  assert.ok(!OLD_FOLDER.test('.floorplan_weaver/graph.json'));
});

test('docs/hub.md and docs/project-files.md name .floorplan_weaver/ as the map folder, and floorplan/ only as the old one', () => {
  for (const [name, text] of [['docs/hub.md', DOC], ['docs/project-files.md', read('docs', 'project-files.md')]]) {
    assert.match(text, /`\.floorplan_weaver\/[^`]*`/, `${name} names the map folder`);
    for (const line of text.split('\n')) {
      if (OLD_FOLDER.test(line)) assert.match(line, /\bold(er)?\b/i, `${name} names floorplan/ as the map folder: ${line}`);
    }
  }
  // the hub guide never needs the old folder's name at all, except to say an old map is not shown
  for (const line of DOC.split('\n')) if (OLD_FOLDER.test(line)) assert.match(line, /build[^.]*again/i, line);
});
