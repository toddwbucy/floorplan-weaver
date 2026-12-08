// "What was checked": a clean Health panel means something only if each check had something to look at. Health
// says, per check, what it read or that it found nothing to read, louder when the code looks like it runs a server
// but no endpoints were found (#53). In graph.json, in the build's report and --json, and in the Health panel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { SKILL, makeProject, run, scanAndBuild, readGraph, cleanup } from './helpers.mjs';

const ARCH = { project: { name: 'Sample', summary: 'A sample app.' }, nodes: [{ id: 'app', label: 'App', kind: 'service', summary: 'The app.', paths: ['**'] }] };
const byCheck = (graph) => Object.fromEntries(graph.health.checked.map((c) => [c.check, c]));

test('a server whose endpoints the scan can’t see: the endpoint check says it didn’t run, loudly', () => {
  const root = makeProject({
    'package.json': JSON.stringify({ name: 'raw' }),
    'server.js': `import http from 'node:http';\nhttp.createServer((req, res) => {\n  if (req.url === '/orders') return res.end(JSON.stringify(listOrders()));\n  res.end('ok');\n}).listen(3000);\nfunction listOrders() { return []; }\n`,
    'web/index.html': `<!doctype html><title>Shop</title>\n`,
  }, { arch: ARCH });
  try {
    const out = scanAndBuild(root);
    const graph = readGraph(root);
    assert.equal(graph.routes.length, 0);
    const c = byCheck(graph);
    assert.deepEqual(Object.keys(c), ['endpoints', 'supabase', 'firebase', 'stripe', 'secrets']);
    assert.equal(c.endpoints.checked, false);
    assert.equal(c.endpoints.loud, true);
    assert.match(c.endpoints.text, /no endpoints found, but server\.js looks like it runs a server \(it calls http\.createServer\)/);
    for (const k of ['supabase', 'firebase', 'stripe']) { assert.equal(c[k].checked, false, k); assert.equal(c[k].loud, undefined, k); }
    assert.equal(c.supabase.text, 'no Supabase found');
    assert.match(c.secrets.text, /^read \d+ files$/);
    // the report says so next to HEALTH, so the agent passes it on
    assert.match(out, /HEALTH {2}nothing found\n {2}what was checked:\n {2}! Endpoint sign-in: not checked: no endpoints found, but server\.js/);
    assert.match(out, / {2}· Supabase table rules: no Supabase found/);
    const json = JSON.parse(run('build.mjs', root, '--no-claude-md', '--json'));
    assert.deepEqual(json.health.checked, graph.health.checked);
  } finally { cleanup(root); }
});

test('each check says what it read: endpoints, Supabase tables, Firebase rules files, Stripe webhooks, files', () => {
  const root = makeProject({
    'package.json': JSON.stringify({ name: 'full', dependencies: { express: '^4.19.0', stripe: '^16.0.0', '@supabase/supabase-js': '^2.45.0' } }),
    'server/index.js': [
      `import express from 'express';`,
      `import Stripe from 'stripe';`,
      `const app = express();`,
      `const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);`,
      `app.get('/api/orders', requireUser, (req, res) => res.json([]));`,
      `app.post('/api/orders', requireUser, (req, res) => res.json({}));`,
      `app.post('/api/stripe', express.raw({ type: 'application/json' }), (req, res) => {`,
      `  const event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET);`,
      `  if (event.type === 'checkout.session.completed') fulfil(event);`,
      `  res.end();`,
      `});`,
      `function requireUser(req, res, next) { if (!req.user) return res.status(401).end(); next(); }`,
      `function fulfil() {}`,
      `app.listen(3000);`,
    ].join('\n'),
    'src/db.ts': `import { createClient } from '@supabase/supabase-js';\nexport const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY);\n`,
    'supabase/migrations/1_init.sql': `create table public.notes (id bigint primary key);\nalter table public.notes enable row level security;\ncreate table public.tags (id bigint primary key);\nalter table public.tags enable row level security;\n`,
    'firestore.rules': `rules_version = '2';\nservice cloud.firestore {\n  match /databases/{database}/documents {\n    match /users/{uid} {\n      allow read, write: if request.auth != null && request.auth.uid == uid;\n    }\n  }\n}\n`,
  }, { arch: ARCH });
  try {
    const out = scanAndBuild(root);
    const c = byCheck(readGraph(root));
    assert.deepEqual(Object.values(c).map((x) => [x.check, x.checked, x.text, !!x.loud]), [
      ['endpoints', true, 'checked 3 endpoints', false],
      ['supabase', true, 'checked 2 tables in the migrations', false],
      ['firebase', true, 'checked 1 rules file', false],
      ['stripe', true, 'checked 1 file that receives Stripe events', false],
      ['secrets', true, c.secrets.text, false],
    ]);
    assert.match(out, / {2}✓ Endpoint sign-in: checked 3 endpoints\n/);
  } finally { cleanup(root); }
});

test('nothing to look at, without a server in sight: said plainly, not loudly; an app on Supabase with no migrations is loud', () => {
  const root = makeProject({
    'package.json': JSON.stringify({ name: 'site', dependencies: { '@supabase/supabase-js': '^2.45.0', stripe: '^16.0.0' } }),
    'src/main.ts': `import { createClient } from '@supabase/supabase-js';\nexport const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY);\nimport Stripe from 'stripe';\nexport const s = Stripe;\n`,
    // a dev server started by a build tool's createServer isn't the app's server
    'scripts/dev.js': `import { createServer } from 'vite';\nconst server = await createServer({});\nawait server.listen();\n`,
  }, { arch: ARCH });
  try {
    scanAndBuild(root);
    const c = byCheck(readGraph(root));
    assert.equal(c.endpoints.loud, undefined, c.endpoints.text);
    assert.match(c.endpoints.text, /^not checked: no endpoints found\. If your app has a server/);
    assert.equal(c.supabase.loud, true);
    assert.match(c.supabase.text, /^not checked: the app uses Supabase, but no migrations that create tables were found/);
    assert.equal(c.stripe.text, 'the app uses Stripe, but no code that receives its events was found');
  } finally { cleanup(root); }
});

test('a Supabase Edge Function with no endpoints the scan can see makes the endpoint line loud', () => {
  const root = makeProject({
    'supabase/functions/send-invite/index.ts': `export default async function handler(req: Request) {\n  return new Response('ok');\n}\n`,
  }, { arch: ARCH });
  try {
    scanAndBuild(root);
    const c = byCheck(readGraph(root));
    assert.equal(c.endpoints.loud, true);
    assert.match(c.endpoints.text, /supabase\/functions\/send-invite\/index\.ts looks like it runs a server \(it’s a Supabase Edge Function\)/);
  } finally { cleanup(root); }
});

test('PHP that answers requests itself, with no endpoints the scan can see, makes the endpoint line loud', () => {
  const page = (body) => `<?php\nrequire __DIR__.'/lib/db.php';\n${body}\n`;
  const loud = (files) => {
    const root = makeProject({ 'lib/db.php': '<?php\nfunction save($x) {}\n', ...files }, { arch: ARCH });
    try { scanAndBuild(root); return byCheck(readGraph(root)).endpoints; } finally { cleanup(root); }
  };
  let c = loud({ 'app/contact.php': page(`if ($_SERVER['REQUEST_METHOD'] === 'POST') { save($_POST['email']); }`) });
  assert.equal(c.loud, true);
  assert.match(c.text, /app\/contact\.php looks like it runs a server \(it reads \$_SERVER\['REQUEST_METHOD'\]\)/);
  // under a document root the same script is a page: an endpoint, found though Health can't judge it yet, so not loud
  c = loud({ 'public/contact.php': page(`if ($_SERVER['REQUEST_METHOD'] === 'POST') { save($_POST['email']); }`) });
  assert.equal(c.loud, undefined, c.text);
  assert.match(c.text, /^not checked: 1 endpoint found, but set up in a way Floorplan can’t check for a login yet/);
  c = loud({ 'src/Controller/OrderController.php': `<?php\nclass OrderController {\n    #[Route('/orders', methods: ['GET'])]\n    public function list() { return []; }\n}\n` });
  assert.match(c.text, /OrderController\.php looks like it runs a server \(it declares routes with #\[Route\]\)/);
  c = loud({ 'index.php': `<?php\n$app = AppFactory::create();\n$app->get('/orders', fn ($req, $res) => $res);\n$app->run();\n` });
  assert.match(c.text, /index\.php looks like it runs a server \(it calls \$app->get\)/);
  // only mentioned in a comment or a string, a container's $app->get('config'), a template showing a value, or a test: quiet
  c = loud({
    'src/notes.php': page(`// read $_POST here later\n$help = 'use $_GET and $_SERVER["REQUEST_METHOD"]';\n$config = $app->get('config');`),
    'resources/views/form.blade.php': `<p>{{ $_GET['q'] ?? '' }}</p>\n`,
    'tests/Feature/ContactTest.php': page(`$_POST['email'] = 'a@example.com';`),
  });
  assert.equal(c.loud, undefined, c.text);
  assert.match(c.text, /^not checked: no endpoints found\. If your app has a server/);
});

// ---------- the Health panel ----------

/** Runs the Health panel's code against a stand-in for the viewer, and returns the list's HTML and the overview row's. */
function panel(health) {
  const shown = [];
  const sections = {};
  let button;
  const el = () => ({ style: { setProperty() {} }, classList: { toggle() {} }, setAttribute() {}, appendChild() {}, remove() {}, querySelector: () => ({ innerHTML: '' }) });
  const h = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  const SC = {
    graph: { health, meta: { rootName: 'sample' } }, h, exported: false, agent: { name: 'Claude', app: 'Claude Code' },
    store: { get: (k, d) => d, set() {} }, icons: {}, state: {},
    icon: () => '', iconI: () => '', plural: (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`,
    addHeaderButton: (b) => { button = Object.assign(el(), b); return button; },
    addPanelSection: (where, fn) => { sections[where] = fn; },
    showPanel: (html) => shown.push(html), closePanel() {}, refreshPanel() {}, on() {},
  };
  const context = { window: { Floorplan: SC }, document: { createElement: el, head: { appendChild() {} } }, fetch: () => Promise.reject(new Error('offline')) };
  vm.runInNewContext(fs.readFileSync(path.join(SKILL, 'assets', 'ui', '20-health.js'), 'utf8'), context);
  button.onClick();
  return { list: shown.pop(), overview: sections.overview().html };
}

test('the Health panel lists what was checked, the gaps standing out, with file names shown as text', () => {
  const health = {
    summary: { high: 0, medium: 0, low: 0 }, issues: [],
    checked: [
      { check: 'endpoints', label: 'Endpoint sign-in', checked: false, loud: true, text: 'not checked: no endpoints found, but <img src=x onerror=alert(1)>.js looks like it runs a server' },
      { check: 'secrets', label: 'Secrets in code', checked: true, text: 'read 12 files' },
    ],
  };
  const { list, overview } = panel(health);
  assert.match(list, /<h3>What was checked<\/h3>/);
  assert.match(list, /class="k loud"[^>]*>.*<b>Endpoint sign-in:<\/b> not checked: no endpoints found, but &lt;img src=x onerror=alert\(1\)&gt;\.js/);
  assert.doesNotMatch(list, /<img/);
  assert.match(list, /<div class="k"><span class="dot" style="background:var\(--ok\)"><\/span><span><b>Secrets in code:<\/b> read 12 files/);
  // "nothing stood out" doesn't read as all clear while a check had nothing to look at
  assert.match(list, /Nothing stood out, but one check had nothing to look at/);
  assert.match(overview, /Endpoint sign-in: nothing found to check/);
  // a map built before this, with no list, looks as it did
  const old = panel({ summary: { high: 0, medium: 0, low: 0 }, issues: [] });
  assert.doesNotMatch(old.list, /What was checked/);
  assert.match(old.list, /Nothing stood out\./);
});

test('a dismissal the map server could not save keeps the list as it was and says why, both ways', async () => {
  const issue = { id: 'secret:a.js', kind: 'secret', severity: 'high', title: 'A key in the code', detail: 'A key sits in a.js.', locations: [{ file: 'a.js', line: 1 }], items: [] };
  const other = { ...issue, id: 'secret:b.js', title: 'Another key', locations: [{ file: 'b.js', line: 1 }] };
  const health = { summary: { high: 2, medium: 0, low: 0 }, issues: [issue, other], dismissed: [{ id: issue.id, severity: 'high', locations: ['a.js:1'] }] };
  const shown = [], toasts = [], clicks = {};
  let modal = null, button;
  const el = () => ({ style: { setProperty() {} }, classList: { toggle() {} }, setAttribute() {}, appendChild() {}, remove() {}, querySelector: () => ({ innerHTML: '' }) });
  const h = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  // a panel stand-in: the buttons in the shown HTML, each one's click kept by its kind and number
  const panelOf = (html) => ({
    querySelector: () => null,
    querySelectorAll: (sel) => {
      const kind = /data-hc-(\w+)/.exec(sel)[1];
      return [...html.matchAll(new RegExp(`data-hc-${kind}="(\\d+)"`, 'g'))].map((m) => ({
        getAttribute: () => m[1],
        addEventListener: (_, fn) => { clicks[`${kind}:${m[1]}`] = () => fn({ stopPropagation() {} }); },
      }));
    },
  });
  const SC = {
    graph: { health, meta: { rootName: 'sample' } }, h, exported: false, agent: { name: 'Claude', app: 'Claude Code' }, api: '/',
    store: { get: (k, d) => d, set() {} }, icons: {}, state: {}, technical: () => false, exists: () => false,
    icon: () => '', iconI: () => '', plural: (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`, toast: (t) => toasts.push(t),
    modal: (o) => { modal = o; return { el: { querySelector: (s) => (s === '.hc-why' ? { value: '', focus() {}, addEventListener() {} } : null) } }; },
    addHeaderButton: (b) => { button = Object.assign(el(), b); return button; },
    addPanelSection() {}, showPanel: (html, bind) => { shown.push(html); bind?.(panelOf(html)); }, closePanel() {}, refreshPanel() {}, on() {},
  };
  const error = 'Couldn\'t save the dismissal: the map folder could not be written (EACCES).';
  // the first load reads the saved list; every change after that is refused with the server's 500
  const fetch = async (_, o = {}) => (!o.method
    ? { ok: true, status: 200, json: async () => ({ dismissed: health.dismissed }) }
    : { ok: false, status: 500, json: async () => ({ error }) });
  const context = { window: { Floorplan: SC, FLOORPLAN_SERVER: { token: 't' } }, document: { createElement: el, head: { appendChild() {} } }, fetch };
  vm.runInNewContext(fs.readFileSync(path.join(SKILL, 'assets', 'ui', '20-health.js'), 'utf8'), context);
  await new Promise((r) => setTimeout(r, 0));
  button.onClick();
  const before = shown.at(-1);
  assert.match(before, /Marked as not a problem <span class="c">1<\/span>/);
  // "Show again" refused: still set aside, and the error is shown
  await clicks['undo:0']();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(toasts, [error]);
  assert.match(shown.at(-1), /Marked as not a problem <span class="c">1<\/span>/);
  // "Not a problem" refused: the dialog stays open, the list as it was, and the error is shown
  clicks['dismiss:1']();
  let closed = false;
  await modal.actions[0].onClick(() => { closed = true; });
  assert.equal(closed, false);
  assert.deepEqual(toasts, [error, error]);
  button.onClick(); button.onClick();
  assert.match(shown.at(-1), /Marked as not a problem <span class="c">1<\/span>/);
  assert.match(shown.at(-1), /data-hc-dismiss="1"/, 'the other issue is still listed');
});

test('Supabase named only in test and example files does not make the app a Supabase app', () => {
  const root = makeProject({
    'src/main.js': `export const hello = () => 'hi';\n`,
    // a tool's own tests and examples hold sample Supabase apps as text
    'tests/detect.test.mjs': "const sample = `import { createClient } from '@supabase/supabase-js';`;\nexport default sample;\n",
    'examples/demo.js': `import { createClient } from '@supabase/supabase-js';\nexport const db = createClient('u', 'k');\n`,
  }, { arch: ARCH });
  try {
    scanAndBuild(root);
    const c = byCheck(readGraph(root));
    assert.equal(c.supabase.text, 'no Supabase found');
    assert.equal(c.supabase.loud, undefined, 'no alert');
  } finally { cleanup(root); }
});

test('a supabase folder inside a test fixture or an example does not make the app a Supabase app', () => {
  const root = makeProject({
    'src/main.js': `export const hello = () => 'hi';\n`,
    'tests/fixtures/shop/supabase/migrations/1_init.sql': 'create table orders (id int);\n',
    'examples/with-supabase/supabase/config.toml': 'project_id = "demo"\n',
  }, { arch: ARCH });
  try {
    scanAndBuild(root);
    const c = byCheck(readGraph(root));
    assert.equal(c.supabase.text, 'no Supabase found');
    assert.equal(c.supabase.loud, undefined, 'no alert');
  } finally { cleanup(root); }
});

test('a repository named demo in a workspace is the app, not an example: its Supabase still counts', () => {
  const root = makeProject({
    'demo/src/db.ts': `import { createClient } from '@supabase/supabase-js';\nexport const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!);\n`,
    'web/src/main.js': `export const hello = () => 'hi';\n`,
    // look-alike: a test folder inside that repository is still a test
    'web/tests/sample.test.mjs': "const s = `import { createClient } from '@supabase/supabase-js';`;\nexport default s;\n",
  }, { repos: ['demo', 'web'], arch: ARCH });
  try {
    scanAndBuild(root);
    const c = byCheck(readGraph(root));
    assert.match(c.supabase.text, /^not checked: the app uses Supabase, but no migrations that create tables were found/);
  } finally { cleanup(root); }
  const other = makeProject({
    'web/src/main.js': `export const hello = () => 'hi';\n`,
    'web/tests/sample.test.mjs': "const s = `import { createClient } from '@supabase/supabase-js';`;\nexport default s;\n",
    'docs/supabase/config.toml': 'project_id = "real"\n',
  }, { repos: ['docs', 'web'], arch: ARCH });
  try {
    scanAndBuild(other);
    assert.match(byCheck(readGraph(other)).supabase.text, /^not checked: the app uses Supabase/, 'a supabase/ folder at the top of a repository named docs counts');
  } finally { cleanup(other); }
  // its migrations are read too: the table rules are checked, not reported missing
  const withTables = makeProject({
    'web/src/main.js': `export const hello = () => 'hi';\n`,
    'docs/supabase/migrations/1_init.sql': 'create table orders (id int);\nalter table orders enable row level security;\n',
  }, { repos: ['docs', 'web'], arch: ARCH });
  try {
    scanAndBuild(withTables);
    assert.match(byCheck(readGraph(withTables)).supabase.text, /^checked 1 table in the migrations/);
  } finally { cleanup(withTables); }
  // look-alike: inside a repository, its own tests and demo folders are still not the app
  const onlyTests = makeProject({
    'web/src/main.js': `export const hello = () => 'hi';\n`,
    'web/tests/sample.test.mjs': "const s = `import { createClient } from '@supabase/supabase-js';`;\nexport default s;\n",
    'web/demo/x.js': `import { createClient } from '@supabase/supabase-js';\nexport const db = createClient('u', 'k');\n`,
    'web/tests/fixtures/supabase/config.toml': 'project_id = "fixture"\n',
    'apps/web2/examples/supabase/migrations/1.sql': 'create table t (id int);\n',
    'apps/web2/src/a.js': `export const a = 1;\n`,
  }, { repos: ['web', 'apps/web2'], arch: ARCH });
  try {
    scanAndBuild(onlyTests);
    assert.equal(byCheck(readGraph(onlyTests)).supabase.text, 'no Supabase found');
  } finally { cleanup(onlyTests); }
});
