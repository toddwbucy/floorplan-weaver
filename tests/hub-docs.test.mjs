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
  const reads = new Set(['history', 'strip', 'events', 'documents']);
  for (const p of paths) {
    const segs = p.split('/').filter(Boolean).slice(2).filter((s) => !/^<.*>$/.test(s));
    if (segs[0] === 'folders') { assert.match(SERVER, /'\/hub\/api\/folders'/); continue; }
    assert.equal(segs[0], 'projects', `${p}: the API has /hub/api/folders and /hub/api/projects`);
    assert.ok(segs.length <= 2, `${p}: too many parts`);
    if (segs[1]) assert.ok(writes.has(segs[1]) || reads.has(segs[1]), `${p}: the server has no "${segs[1]}" route`);
  }
});

test('the unit starts the hub server and the docs never name tmux', () => {
  const unit = read('hub', 'floorplan-weaver-hub.service');
  assert.match(unit, /^ExecStart=.*hub\/server\.mjs --no-open$/m);
  assert.match(unit, /^Restart=on-failure$/m);
  assert.doesNotMatch(DOC, /tmux/i);
});
