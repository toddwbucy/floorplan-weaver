// In a workspace of several repositories, Health judges whether a file is a test or an example by its path inside
// its own repository: a repository named docs, demo, examples or tests is an app like any other (t30). PR 10 did
// this for the Supabase check; every other check follows here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeProject, scanAndBuild, readGraph, cleanup, FAKE_PASSWORD } from './helpers.mjs';

const ARCH = { project: { name: 'Sample', summary: 'A sample app.' }, nodes: [{ id: 'app', label: 'App', kind: 'service', summary: 'The app.', paths: ['**'] }] };
const CONFIG = `export const DB_PASSWORD = "${FAKE_PASSWORD}";\nexport const PORT = 3000;\n`;
const secretsIn = (graph) => (graph.health.issues || []).filter((i) => /password/i.test(`${i.title} ${i.what || ''}`) || i.kind === 'secret' || /secret/.test(i.check || i.id || '')).map((i) => i.file || (i.where && i.where[0] && i.where[0].file) || JSON.stringify(i));

for (const name of ['docs', 'demo', 'examples', 'tests', 'spec']) {
  test(`a password in the code of a repository named ${name} is found; one in a ${name}/ folder inside a repository is not`, () => {
    const root = makeProject({
      [`${name}/src/config.js`]: CONFIG,
      'web/src/main.js': `export const hello = () => 'hi';\n`,
      // look-alike: the same folder name inside a repository is still a test or an example
      [`web/${name}/config.js`]: CONFIG,
    }, { repos: [name, 'web'], arch: ARCH });
    try {
      scanAndBuild(root);
      const found = JSON.stringify(secretsIn(readGraph(root)));
      assert.ok(found.includes(`${name}/src/config.js`), `found in the repository named ${name}: ${found}`);
      assert.ok(!found.includes(`web/${name}/config.js`), `not in web/${name}/: ${found}`);
    } finally { cleanup(root); }
  });
}

test('the endpoints of a repository named tests are on the map; a tests/ folder inside a repository adds none', () => {
  const server = (p) => `import express from 'express';\nconst app = express();\napp.get('${p}', (req, res) => res.json([]));\napp.listen(3000);\n`;
  const root = makeProject({
    'tests/src/server.js': server('/api/orders'),
    'web/src/main.js': `export const hello = () => 'hi';\n`,
    'web/tests/stub.js': server('/api/stub'),
  }, { repos: ['tests', 'web'], arch: ARCH });
  try {
    scanAndBuild(root);
    const routes = readGraph(root).routes.map((r) => `${r.m} ${r.p} ${r.f}`);
    assert.ok(routes.includes('GET /api/orders tests/src/server.js'), JSON.stringify(routes));
    assert.ok(!routes.some((r) => r.includes('/api/stub')), JSON.stringify(routes));
  } finally { cleanup(root); }
});
