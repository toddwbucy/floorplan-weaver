// open.mjs starts the map's server and says where it is. The server answers no questions any more, so the
// output must not report an Ask engine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { MAP_DIR, shopApp, run, SKILL } from './helpers.mjs';

test('open.mjs prints the address and the server note, and no line about asking questions', () => {
  const root = shopApp();
  try {
    run('scan.mjs', root);
    run('build.mjs', root, '--no-claude-md');
    const port = String(20000 + Math.floor(Math.random() * 20000));
    let out;
    try {
      out = execFileSync(process.execPath, [path.join(SKILL, 'scripts', 'open.mjs'), root, '--no-open', '--port', port], { encoding: 'utf8', stdio: 'pipe' });
    } finally {
      try { execFileSync(process.execPath, [path.join(root, MAP_DIR, 'serve.mjs'), '--stop'], { stdio: 'pipe' }); } catch {}
    }
    assert.match(out, /^FLOORPLAN {2}http:\/\/127\.0\.0\.1:\d+/m);
    assert.match(out, /^SERVER /m);
    assert.doesNotMatch(out, /^ASK\b|not found|Claude Code CLI/m);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
