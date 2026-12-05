// The hub's types: every shape the hub stores or sends is named in hub/types.d.ts, every exported function says
// what it returns, and every hub file is checked by the TypeScript compiler (run on its own, never by these tests:
// they need no network). Also the decider as a principal, and the schemaVersion every write adds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REPO, SKILL, importFile } from './helpers.mjs';

const HUB = path.join(REPO, 'hub');
const read = (f) => fs.readFileSync(f, 'utf8');
const hubLib = (f) => importFile(path.join(HUB, 'lib', f));

const filesUnder = (dir, re) => fs.readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile() && re.test(e.name))
  .map((e) => path.join(e.parentPath ?? e.path, e.name));
const hubModules = filesUnder(HUB, /\.mjs$/);
const hubUi = fs.readdirSync(path.join(SKILL, 'assets', 'ui')).filter((f) => /^7.*-hub.*\.js$/.test(f)).map((f) => path.join(SKILL, 'assets', 'ui', f));
const relName = (f) => path.relative(REPO, f).replace(/\\/g, '/');

// The JSDoc block that ends on the line just before line i, or ''.
function docBefore(lines, i) {
  let j = i - 1;
  if (j < 0 || !/\*\/\s*$/.test(lines[j])) return '';
  const out = [];
  for (; j >= 0; j--) {
    out.unshift(lines[j]);
    if (/^\s*\/\*\*/.test(lines[j])) return out.join('\n');
  }
  return '';
}

test('every exported function in hub/ says what it returns, in JSDoc (@returns or @type)', () => {
  const missing = [];
  let seen = 0;
  for (const file of hubModules) {
    const lines = read(file).split('\n');
    lines.forEach((line, i) => {
      const fn = /^export (?:async )?function (\w+)/.exec(line)
        || /^export const (\w+) = (?:async )?(?:\([^)]*\)|\w+) =>/.exec(line)
        || /^export const (\w+) = (?:async )?function\b/.exec(line);
      if (!fn) return;
      seen++;
      if (!/@returns\b|@type\b/.test(docBefore(lines, i))) missing.push(`${relName(file)}:${i + 1} ${fn[1]}`);
    });
  }
  assert.ok(seen > 50, `found ${seen} exported functions; the scan is not reading the hub`);
  assert.deepEqual(missing, [], 'exported functions without @returns or @type');
});

test('every hub file the compiler reads asks to be checked (// @ts-check), and the check is strict', () => {
  const unchecked = [...hubModules, ...hubUi].filter((f) => !/^(#![^\n]*\n)?\/\/ @ts-check\n/.test(read(f))).map(relName);
  assert.deepEqual(unchecked, [], 'files without // @ts-check at the top');
  const configText = read(path.join(HUB, 'jsconfig.json'));
  // the compiler reads comments in jsconfig.json; JSON.parse does not
  const config = JSON.parse(configText.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n'));
  assert.match(configText, /^\s*\/\/.*\blib\b.*\n(\s*\/\/.*\n)*/m, 'a comment says what the one lib covers');
  assert.match(configText, /\/\/[^\n]*DOM[^\n]*\n(\s*\/\/[^\n]*\n)*[^\n]*|\/\/[^\n]*\n(\s*\/\/[^\n]*\n)*\s*\/\/[^\n]*DOM/, 'the comment says a DOM global in server code is not caught');
  const o = config.compilerOptions;
  assert.equal(o.strict, true);
  assert.equal(o.noEmit, true);
  assert.equal(o.allowJs, true);
  assert.ok(config.include.includes('**/*.mjs'), 'every .mjs under hub/');
  assert.ok(config.include.includes('types.d.ts'), 'the types file');
  assert.ok(config.include.includes('../skills/floorplan/assets/ui/7*-hub*.js'), "the page's hub add-ons");
});

const SHAPES = [
  // stored
  'Settings', 'Plan', 'Goal', 'Step', 'Ruling', 'Question', 'Change', 'Block', 'Principal',
  // sent
  'Payload', 'Approval', 'DecisionApproval', 'MergeApproval', 'Blocker', 'Conflict', 'Pr', 'PrStatus', 'Stack', 'Diff',
  'ProjectSummary', 'PlanEvent', 'ProblemEvent', 'ChatEvent', 'HistoryEvent', 'StreamLine', 'ControlRequest',
  'ControlResponse', 'Entry', 'ApproveBody', 'WriteResult',
  // the page
  'FloorplanHub',
];

test('the header of hub/types.d.ts names every union not tagged by kind', () => {
  const header = read(path.join(HUB, 'types.d.ts')).split('\n// ----------')[0];
  assert.match(header, /stream-json[^]*`type`/);
  assert.match(header, /WriteResult[^]*`ok`/);
  assert.match(header, /ControlResponse[^]*`subtype`/);
  assert.match(header, /PermissionResult[^]*`behavior`/);
  assert.match(header, /GhResult[^]*`ok`/);
});

test('hub/types.d.ts names every shape the hub stores or sends', () => {
  const src = read(path.join(HUB, 'types.d.ts'));
  const missing = SHAPES.filter((name) => !new RegExp(`^export (?:type|interface) ${name}\\b`, 'm').test(src));
  assert.deepEqual(missing, []);
  assert.doesNotMatch(src.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, ''), /\bany\b/, 'no any in the types');
  assert.match(src, /export type Principal =\s*\|?\s*\{ kind: 'person'; personId: string; name: string \}\s*\|\s*\{ kind: 'server' \}/);
  assert.match(src, /export type Approval = DecisionApproval \| MergeApproval/);
});

test('every @ts-ignore or @ts-expect-error in the hub says why', () => {
  const bare = [];
  for (const file of [...hubModules, ...hubUi]) {
    read(file).split('\n').forEach((line, i) => {
      if (/@ts-(ignore|expect-error)/.test(line) && !/@ts-(ignore|expect-error)\s*[:-]?\s*\S{3,}/.test(line)) bare.push(`${relName(file)}:${i + 1}`);
    });
  }
  assert.deepEqual(bare, []);
});

// A fresh state folder with one project; run fn(env, name, dir); always clean up.
async function withProject(fn, settings = {}) {
  const { defaultSettings, writeJsonAtomic, projectDir } = await hubLib('state.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-types-'));
  const env = { FLOORPLAN_HUB_STATE: root };
  const name = 'demo';
  const dir = projectDir(name, env);
  fs.mkdirSync(dir, { recursive: true });
  writeJsonAtomic(path.join(dir, 'hub.json'), { ...defaultSettings(name, '/x'), ...settings });
  try { await fn(env, name, dir); } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
const json = (f) => JSON.parse(read(f));

test('decider(settings) is the person from hub.json as a principal', async () => {
  const { decider } = await hubLib('record.mjs');
  assert.deepEqual(decider({ person: 'Todd' }), { kind: 'person', personId: 'local:Todd', name: 'Todd' });
  assert.deepEqual(decider({ person: ' Ana ' }), { kind: 'person', personId: 'local:Ana', name: 'Ana' });
  assert.throws(() => decider({ person: '' }), /who the person is/);
});

test('an approve writes a ruling with by, the name shown, and byPrincipal from decider(settings)', async () => {
  const rec = await hubLib('record.mjs');
  await withProject(async (env, name, dir) => {
    const q = await rec.askQuestion(name, { question: 'Add a goal?', recommendation: 'Yes', changes: [{ op: 'add', kind: 'goal', id: 'g1', value: { title: 'One' } }] }, env);
    assert.equal(q.ok, true);
    const r = await rec.approve(name, { id: q.id }, undefined, env);
    assert.equal(r.ok, true);
    const ruling = json(path.join(dir, 'plan.json')).rulings[0];
    assert.equal(ruling.by, 'Todd');
    assert.deepEqual(ruling.byPrincipal, rec.decider(json(path.join(dir, 'hub.json'))));
    // the switch and Undo make rulings too: each has its principal
    await rec.setAssistant(name, { enabled: true }, env);
    await rec.undoLast(name, {}, env);
    for (const x of json(path.join(dir, 'plan.json')).rulings) assert.deepEqual(x.byPrincipal, { kind: 'person', personId: 'local:Todd', name: 'Todd' });
  });
});

test('a ruling written before byPrincipal existed still reads', async () => {
  const rec = await hubLib('record.mjs');
  await withProject(async (env, name, dir) => {
    const old = { goals: [], steps: [], rulings: [{ id: 'r-old', at: '2026-12-01T10:00:00.000Z', by: 'Todd', question: 'Q', answer: 'Approved', changes: [], warnings: [], outside: null }] };
    fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(old));
    const { plan, problems } = await rec.readRecord(name, env);
    assert.deepEqual(problems, []);
    assert.equal(plan.rulings[0].byPrincipal, undefined);
  });
});

test('a plan file without schemaVersion reads, and the next write has schemaVersion: 1', async () => {
  const rec = await hubLib('record.mjs');
  await withProject(async (env, name, dir) => {
    const old = { goals: [{ id: 'g1', title: 'One' }], steps: [{ id: 's1', goal: 'g1', title: 'Step', history: {} }], rulings: [] };
    fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(old, null, 2) + '\n');
    const { plan, problems } = await rec.readRecord(name, env);
    assert.deepEqual(problems, []);
    assert.equal(plan.goals[0].id, 'g1');
    assert.equal(json(path.join(dir, 'plan.json')).schemaVersion, undefined, 'reading never rewrites the file');
    const r = await rec.setStatus(name, { step: 's1', status: 'in work' }, env);
    assert.equal(r.ok, true);
    assert.equal(json(path.join(dir, 'plan.json')).schemaVersion, 1);
  });
});

test('a plan file of another schemaVersion is refused, and never written over', async () => {
  const rec = await hubLib('record.mjs');
  await withProject(async (env, name, dir) => {
    const text = JSON.stringify({ schemaVersion: 2, goals: [], steps: [], rulings: [] });
    fs.writeFileSync(path.join(dir, 'plan.json'), text);
    const { problems } = await rec.readRecord(name, env);
    assert.match(problems.join('\n'), /schemaVersion 2/);
    assert.equal(read(path.join(dir, 'plan.json')), text);
  });
});

test('hub.json without schemaVersion reads, and every write of it adds schemaVersion: 1', async () => {
  const rec = await hubLib('record.mjs');
  const { defaultSettings } = await hubLib('state.mjs');
  assert.equal(defaultSettings('x', '/x').schemaVersion, 1);
  await withProject(async (env, name, dir) => {
    const hub = json(path.join(dir, 'hub.json'));
    delete hub.schemaVersion;
    fs.writeFileSync(path.join(dir, 'hub.json'), JSON.stringify(hub));
    assert.equal((await rec.readRecord(name, env)).settings.person, 'Todd');
    const r = await rec.setAssistant(name, { enabled: true }, env);
    assert.equal(r.ok, true);
    assert.equal(json(path.join(dir, 'hub.json')).schemaVersion, 1);
    assert.equal(json(path.join(dir, 'plan.json')).schemaVersion, 1);
  });
});

test('a hub.json of another schemaVersion is refused when read, and never written over', async () => {
  const rec = await hubLib('record.mjs');
  const { readyToRun } = await hubLib('sessions.mjs');
  await withProject(async (env, name, dir) => {
    const file = path.join(dir, 'hub.json');
    const text = JSON.stringify({ ...json(file), schemaVersion: 2, assistant: { engine: 'claude-code', enabled: false } }, null, 2) + '\n';
    fs.writeFileSync(file, text);
    await assert.rejects(rec.readRecord(name, env), /hub\.json is written as schemaVersion 2, and this hub reads schemaVersion 1/);
    const on = await rec.setAssistant(name, { enabled: true }, env);
    assert.equal(on.ok, false);
    assert.match(JSON.stringify(on), /schemaVersion 2/);
    assert.equal(read(file), text, 'the switch left hub.json as it was');
    const id = await rec.setSessionId(name, '0b4c7e6a-1d2f-4a3b-9c8d-7e6f5a4b3c2d', env);
    assert.equal(id.ok, false);
    assert.match(JSON.stringify(id), /schemaVersion 2/);
    assert.equal(read(file), text, 'setSessionId left hub.json as it was');
    assert.ok(!fs.existsSync(path.join(dir, 'plan.json')), 'no ruling was written either');
    assert.match(String(/** @type {{ error?: string }} */ (readyToRun(name, env)).error), /schemaVersion 2/);
  });
});

test('a hub.json without schemaVersion gets 1 when setSessionId writes it', async () => {
  const rec = await hubLib('record.mjs');
  await withProject(async (env, name, dir) => {
    const file = path.join(dir, 'hub.json');
    const hub = json(file);
    delete hub.schemaVersion;
    fs.writeFileSync(file, JSON.stringify(hub));
    const r = await rec.setSessionId(name, '0b4c7e6a-1d2f-4a3b-9c8d-7e6f5a4b3c2d', env);
    assert.equal(r.ok, true);
    assert.equal(json(file).schemaVersion, 1);
    assert.equal(json(file).sessionId, '0b4c7e6a-1d2f-4a3b-9c8d-7e6f5a4b3c2d');
  });
});

test('an approved question written with recommendation: null gives a ruling without one', async () => {
  const rec = await hubLib('record.mjs');
  await withProject(async (env, name, dir) => {
    const old = [{ id: 'q1', asked: '2026-12-01T10:00:00.000Z', by: 'Claude Code', question: 'Add a goal?', recommendation: null, changes: [{ op: 'add', kind: 'goal', id: 'g1', value: { title: 'One' } }] }];
    fs.writeFileSync(path.join(dir, 'questions.json'), JSON.stringify(old));
    const r = await rec.approve(name, { id: 'q1' }, undefined, env);
    assert.equal(r.ok, true);
    const ruling = json(path.join(dir, 'plan.json')).rulings[0];
    assert.ok(!('recommendation' in ruling), 'no recommendation: null in the ruling');
  });
});

test('the type check stays out of the install: no dependency, no lockfile, no script, its own CI step', () => {
  const pkg = JSON.parse(read(path.join(REPO, 'package.json')));
  for (const k of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) assert.equal(pkg[k], undefined, k);
  assert.deepEqual(pkg.scripts, { test: 'node --test' });
  assert.ok(!fs.existsSync(path.join(REPO, 'package-lock.json')), 'no lockfile');
  const ci = read(path.join(REPO, '.github', 'workflows', 'test.yml'));
  assert.match(ci, /tsc -p hub\/jsconfig\.json/, 'CI runs the compiler on the hub');
  assert.match(ci, /typescript@5/);
  // the compiler and Node's types are pinned to the versions the check was made with, everywhere it is written
  for (const [where, text] of [['CI', ci], ['docs/development.md', read(path.join(REPO, 'docs', 'development.md'))], ['hub/types.d.ts', read(path.join(HUB, 'types.d.ts'))]]) {
    assert.match(text, /-p typescript@5\.9\.3 -p @types\/node@18\.19\.130 /, `${where} pins the compiler`);
    assert.doesNotMatch(text, /typescript@5 |@types\/node@18 /, `${where} has no unpinned command left`);
  }
});
