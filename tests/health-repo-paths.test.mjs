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

test('a repository named tests keeps its Serverless endpoints; a tests/ folder inside a repository adds none', () => {
  const yml = 'service: tasks\nfunctions:\n  list:\n    handler: src/tasks.list\n    events:\n      - http: GET /tasks\n';
  const root = makeProject({
    'tests/serverless.yml': yml,
    'tests/src/tasks.js': 'export const list = async () => ({ statusCode: 200, body: "[]" });\n',
    'web/src/main.js': `export const hello = () => 'hi';\n`,
    'web/tests/serverless.yml': yml.replace('/tasks', '/stub'),
    'web/tests/src/tasks.js': 'export const list = async () => ({});\n',
  }, { repos: ['tests', 'web'], arch: ARCH });
  try {
    scanAndBuild(root);
    const routes = readGraph(root).routes.map((r) => `${r.m} ${r.p}`);
    assert.ok(routes.includes('GET /tasks'), JSON.stringify(routes));
    assert.ok(!routes.includes('GET /stub'), JSON.stringify(routes));
  } finally { cleanup(root); }
});

for (const name of ['e2e', 'stories']) {
  test(`a frontend repository named ${name} gets its screens`, () => {
    const files = (front) => ({
      [`${front}/app/orders/page.tsx`]: "'use client';\nimport { useEffect, useState } from 'react';\nexport default function Orders() {\n  const [orders, setOrders] = useState([]);\n  useEffect(() => { fetch('/api/orders').then((r) => r.json()).then(setOrders); }, []);\n  return <ul>{orders.map((o) => <li key={o.id}>{o.name}</li>)}</ul>;\n}\n",
      [`${front}/package.json`]: '{"name":"front","dependencies":{"next":"14.0.0","react":"18.2.0"}}',
      'server/app.js': "import express from 'express';\nconst app = express();\napp.get('/api/orders', (req, res) => res.json([]));\napp.listen(3000);\n",
    });
    const arch = (front) => ({ project: { name: 'Sample', summary: 'A sample app.' }, nodes: [
      { id: 'front', label: 'Website', kind: 'ui', summary: 'The website.', paths: [`${front}/**`] },
      { id: 'api', label: 'API', kind: 'service', summary: 'The server.', paths: ['server/**'] },
    ] });
    const screensOf = (front) => {
      const root = makeProject(files(front), { repos: [front, 'server'], arch: arch(front) });
      try { scanAndBuild(root); return readGraph(root).screens || []; } finally { cleanup(root); }
    };
    const control = screensOf('web');
    assert.ok(control.length >= 1, 'the sample makes a screen when its repository is named web');
    assert.equal(screensOf(name).length, control.length, `named ${name}`);
  });
}

test('the same app gets the same Health findings whether its repository is named core or tests', () => {
  const big = Array.from({ length: 1100 }, (_, i) => `export const v${i} = ${i};`).join('\n') + '\n';
  const app = (name) => ({
    [`${name}/src/server.js`]: "import express from 'express';\nconst app = express();\napp.delete('/api/orders/:id', (req, res) => res.json({ ok: true }));\napp.listen(3000);\n",
    [`${name}/src/config.js`]: CONFIG,
    [`${name}/src/values.js`]: big,
    'web/src/main.js': `export const hello = () => 'hi';\n`,
  });
  const findings = (name) => {
    const root = makeProject(app(name), { repos: [name, 'web'], arch: ARCH });
    try {
      scanAndBuild(root);
      // what was found and where, not the wording (which names the repository)
      return (readGraph(root).health.issues || []).map((i) => JSON.stringify({ kind: i.kind, severity: i.severity, items: i.items, locations: i.locations }).replaceAll(`${name}/`, 'R/').replaceAll(`:${name}`, ':R')).sort();
    } finally { cleanup(root); }
  };
  const core = findings('core');
  assert.ok(core.length >= 3, `the sample has findings: ${core.length}`);
  assert.deepEqual(findings('tests'), core);
});

test('a test fixture inside a repository does not hide a missing RLS rule, beside a repository named tests', () => {
  // web/tests/ is a test folder inside web; the sibling repository's name (tests) must not take it for web's own code
  const root = makeProject({
    'web/package.json': JSON.stringify({ name: 'web', dependencies: { '@supabase/supabase-js': '^2.45.0' } }),
    'web/src/db.js': "import { createClient } from '@supabase/supabase-js';\nexport const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY);\n",
    'web/supabase/migrations/001_init.sql': 'create table public.orders (id uuid primary key, total int);\n',
    'web/tests/zzz.sql': 'alter table public.orders enable row level security;\n',
    'tests/src/main.js': `export const hello = () => 'hi';\n`,
  }, { repos: ['web', 'tests'], arch: ARCH });
  try {
    scanAndBuild(root);
    const rules = (readGraph(root).health.issues || []).filter((i) => i.kind === 'database-rules').map((i) => i.title);
    assert.ok(rules.some((t) => /orders/.test(t)), JSON.stringify(rules));
  } finally { cleanup(root); }
});
