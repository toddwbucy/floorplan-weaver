// The map folder: every map this fork makes goes into .floorplan_weaver/ at the chosen folder, never floorplan/.
// It is kept out of git two ways, and neither touches a tracked file: the folder's own .gitignore ignores
// everything in it, and when the chosen folder is inside a git repository, /.floorplan_weaver/ is added to that
// clone's private .git/info/exclude (unless git already ignores it, and never in unattended runs). An older
// floorplan/ map is only a hint, by name: one line says so, and nothing in it is read, copied or moved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync, spawn } from 'node:child_process';
import { SKILL, lib, makeProject, shopApp, run, readJson, writeJson, cleanup } from './helpers.mjs';

const MAP = '.floorplan_weaver';
const LINE = '/.floorplan_weaver/';
/** The .gitignore Floorplan writes in its map folder: an old floorplan/ holding it is Floorplan's. */
const SELF_IGNORE = '# Floorplan keeps its map out of git: this ignores everything in this folder, this file included.\n*\n';
const ARCH = { project: { name: 'Tiny' }, nodes: [{ id: 'app', label: 'App', kind: 'service', paths: ['app/**'] }] };
const TINY = { 'app/index.js': 'export const x = 1;\n' };

const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const commitAll = (dir) => { git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'start'); };
const excludeFile = (dir) => path.resolve(dir, git(dir, 'rev-parse', '--git-path', 'info/exclude').trim());
const readExclude = (dir) => (fs.existsSync(excludeFile(dir)) ? fs.readFileSync(excludeFile(dir), 'utf8') : '');
/** status.mjs --json as an object. */
const statusOf = (root) => JSON.parse(run('status.mjs', root, '--json'));
const countLine = (text) => text.split(/\r?\n/).filter((l) => l === LINE).length;
/** scan + build, with extra environment (FLOORPLAN_UNATTENDED=1). Returns what build printed. */
function scanAndBuildEnv(root, env = {}) {
  const opts = { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, ...env } };
  execFileSync(process.execPath, [path.join(SKILL, 'scripts', 'scan.mjs'), root], opts);
  return execFileSync(process.execPath, [path.join(SKILL, 'scripts', 'build.mjs'), root, '--no-claude-md'], opts);
}
/** A sample that is a git repository itself, its files committed. */
function gitSample(extra = {}) {
  const p = makeProject({ ...TINY, ...extra }, { repos: ['.'] });
  commitAll(p);
  writeJson(path.join(p, MAP, 'architecture.json'), ARCH);
  return p;
}

test('the folder name is one constant: .floorplan_weaver', async () => {
  const { MAP_DIR } = await lib('common.mjs');
  assert.equal(MAP_DIR, MAP);
});

test('a scanned and built sample has .floorplan_weaver/index.html and no floorplan/', () => {
  const p = makeProject(TINY);
  try {
    writeJson(path.join(p, MAP, 'architecture.json'), ARCH);
    const out = scanAndBuildEnv(p);
    assert.ok(fs.existsSync(path.join(p, MAP, 'index.html')), 'the map is in .floorplan_weaver/');
    assert.ok(fs.existsSync(path.join(p, MAP, 'graph.json')));
    assert.ok(!fs.existsSync(path.join(p, 'floorplan')), 'floorplan/ is never written');
    assert.match(out, /wrote \.floorplan_weaver[\\/]index\.html/);
  } finally { cleanup(p); }
});

test('.floorplan_weaver/.gitignore ignores everything in the folder, itself included', () => {
  const p = makeProject(TINY);
  try {
    writeJson(path.join(p, MAP, 'architecture.json'), ARCH);
    scanAndBuildEnv(p);
    const lines = fs.readFileSync(path.join(p, MAP, '.gitignore'), 'utf8').split('\n').filter((l) => l && !l.startsWith('#'));
    assert.deepEqual(lines, ['*']);
  } finally { cleanup(p); }
});

test('outside git, a second scan does not map the .floorplan_weaver/ folder', () => {
  const p = makeProject(TINY);
  try {
    writeJson(path.join(p, MAP, 'architecture.json'), ARCH);
    scanAndBuildEnv(p);
    run('scan.mjs', p);
    const scan = readJson(path.join(p, MAP, '.cache', 'scan.json'));
    const paths = scan.files.map((f) => f.path);
    assert.ok(paths.includes('app/index.js'));
    assert.deepEqual(paths.filter((f) => f.includes(MAP)), []);
  } finally { cleanup(p); }
});

test('in a git sample the exclude file gains /.floorplan_weaver/ once over two builds, and git status stays clean', () => {
  const p = gitSample();
  try {
    const out = scanAndBuildEnv(p);
    assert.match(out, /^GIT {2}\.floorplan_weaver\/ ignores itself in git through its own \.gitignore\. It is also ignored locally via \.git\/info\/exclude\.$/m);
    scanAndBuildEnv(p);
    assert.equal(countLine(readExclude(p)), 1, readExclude(p));
    assert.equal(git(p, 'status', '--porcelain'), '');
    assert.equal(git(p, 'diff', '--stat', 'HEAD'), '', 'no tracked file changed');
  } finally { cleanup(p); }
});

test('a sample whose .gitignore already lists the folder gets no exclude line', () => {
  const p = gitSample({ '.gitignore': '.floorplan_weaver/\n' });
  try {
    const before = readExclude(p);
    const out = scanAndBuildEnv(p);
    assert.equal(readExclude(p), before);
    assert.match(out, /^GIT {2}\.floorplan_weaver\/ ignores itself in git through its own \.gitignore\. Git already ignores it, so \.git\/info\/exclude was left as it is\.$/m);
    assert.equal(fs.readFileSync(path.join(p, '.gitignore'), 'utf8'), '.floorplan_weaver/\n', '.gitignore untouched');
  } finally { cleanup(p); }
});

test('with FLOORPLAN_UNATTENDED=1 the exclude file is unchanged', () => {
  const p = gitSample();
  try {
    const before = readExclude(p);
    scanAndBuildEnv(p, { FLOORPLAN_UNATTENDED: '1' });
    assert.equal(readExclude(p), before);
    assert.ok(fs.existsSync(path.join(p, MAP, 'index.html')));
    assert.equal(git(p, 'status', '--porcelain'), '', 'the folder hides itself anyway');
  } finally { cleanup(p); }
});

test('a folder holding two git repositories (not itself one) gets the map, and neither inner exclude file changes', () => {
  const p = shopApp();
  try {
    const before = ['shop-api', 'shop-web'].map((r) => readExclude(path.join(p, r)));
    const out = run('scan.mjs', p) + run('build.mjs', p, '--no-claude-md');
    assert.ok(fs.existsSync(path.join(p, MAP, 'index.html')));
    assert.ok(!fs.existsSync(path.join(p, 'floorplan')));
    assert.deepEqual(['shop-api', 'shop-web'].map((r) => readExclude(path.join(p, r))), before);
    assert.match(out, /GIT {2}\.floorplan_weaver\/ .*not in a git repository/);
    const scan = readJson(path.join(p, MAP, '.cache', 'scan.json'));
    assert.deepEqual(scan.files.map((f) => f.path).filter((f) => f.includes(MAP)), []);
  } finally { cleanup(p); }
});

test('a chosen folder inside a git repository adds the line with its own prefix, once', () => {
  const p = makeProject({ 'sub/app/index.js': 'export const x = 1;\n' }, { repos: ['.'] });
  try {
    commitAll(p);
    const sub = path.join(p, 'sub');
    writeJson(path.join(sub, MAP, 'architecture.json'), ARCH);
    scanAndBuildEnv(sub);
    scanAndBuildEnv(sub);
    const lines = readExclude(p).split(/\r?\n/).filter((l) => l.includes(MAP));
    assert.deepEqual(lines, ['/sub/.floorplan_weaver/']);
    assert.equal(git(p, 'status', '--porcelain'), '');
  } finally { cleanup(p); }
});

test('in a linked git worktree the line goes into the shared exclude file, once', () => {
  const p = gitSample();
  const wt = `${p}-wt`;
  try {
    git(p, 'worktree', 'add', '-q', wt);
    writeJson(path.join(wt, MAP, 'architecture.json'), ARCH);
    scanAndBuildEnv(wt);
    scanAndBuildEnv(wt);
    // compared as real paths: on Windows git may give the temp folder's long name where the test has its short one
    const same = (f) => fs.realpathSync.native(f);
    assert.equal(same(excludeFile(wt)), same(excludeFile(p)), 'git names the shared exclude file');
    assert.equal(countLine(readExclude(p)), 1, readExclude(p));
    assert.equal(git(wt, 'status', '--porcelain'), '');
  } finally { cleanup(wt); cleanup(p); }
});

// ---------- links: a repository that commits .floorplan_weaver/ holding links never gets a write outside it ----------
/** The one line about an older map, as build, status and refresh say it. */
const OLD_LINE = /^(OLD MAP {2}|\()?An older Floorplan map may be in floorplan\/\. Floorplan Weaver does not copy it\. To keep its descriptions, copy its architecture\.json and descriptions\/ \(and custom-flows\.json, if it has one\) into \.floorplan_weaver\/ yourself before the first build\.\)?$/m;
/** The second form, once a map has been built here. */
const BUILT_LINE = /^(OLD MAP {2}|\()?An older Floorplan map may still be in floorplan\/\. Floorplan Weaver never reads or copies it\. Compare it with \.floorplan_weaver\/ and copy by hand anything you still need, without replacing newer files, then build again; otherwise delete or move it\.\)?$/m;
const NO_LINKS = process.platform === 'win32' ? 'making symlinks needs extra rights on Windows' : false;
/** A sample with an old floorplan/ map and an outside folder that must stay untouched. */
function oldMapSample() {
  const p = makeProject(TINY);
  const outside = `${p}-outside`;
  fs.mkdirSync(outside);
  writeJson(path.join(p, 'floorplan', 'architecture.json'), ARCH);
  writeJson(path.join(p, 'floorplan', 'descriptions', 'app.json'), { files: { 'app/index.js': { name: 'Start', description: 'Starts the app.' } } });
  return { p, outside };
}
/** Runs a script; returns { code, out } with stdout and stderr, whether it fails or not. */
function tryRun(script, root) {
  const r = spawnSync(process.execPath, [path.join(SKILL, 'scripts', script), root], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr };
}

test('a dangling link at .floorplan_weaver/architecture.json pointing outside is never followed', { skip: NO_LINKS }, () => {
  const { p, outside } = oldMapSample();
  try {
    fs.mkdirSync(path.join(p, MAP));
    fs.symlinkSync(path.join(outside, 'planted.json'), path.join(p, MAP, 'architecture.json'));
    tryRun('scan.mjs', p);
    assert.ok(!fs.existsSync(path.join(outside, 'planted.json')), 'the outside target stays absent');
    assert.ok(fs.lstatSync(path.join(p, MAP, 'architecture.json')).isSymbolicLink(), 'the link is left as it was, not written through');
    assert.ok(!fs.existsSync(path.join(p, MAP, 'descriptions')), 'nothing is copied into a .floorplan_weaver/ that already exists');
  } finally { cleanup(p); cleanup(outside); }
});

test('a linked folder inside .floorplan_weaver that Floorplan writes into stops the scan, and gets nothing written into its target', { skip: NO_LINKS }, () => {
  const { p, outside } = oldMapSample();
  try {
    fs.mkdirSync(path.join(p, MAP));
    fs.symlinkSync(outside, path.join(p, MAP, 'descriptions'), 'dir');
    const r = tryRun('scan.mjs', p);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /\.floorplan_weaver\/descriptions is a link to somewhere else; Floorplan never writes through a link/);
    assert.deepEqual(fs.readdirSync(outside), [], 'nothing written into the linked folder');
    assert.equal(statusOf(p).state, 'unknown', 'status names the same problem');
  } finally { cleanup(p); cleanup(outside); }
});

test('when .floorplan_weaver itself is a link, the scan and build stop with a plain line and write nothing through it', { skip: NO_LINKS }, () => {
  const { p, outside } = oldMapSample();
  try {
    fs.symlinkSync(outside, path.join(p, MAP), 'dir');
    for (const script of ['scan.mjs', 'build.mjs']) {
      const r = tryRun(script, p);
      assert.notEqual(r.code, 0, script);
      assert.match(r.out, /\.floorplan_weaver\/ is a link to somewhere else; Floorplan never writes through a link/, script);
    }
    assert.deepEqual(fs.readdirSync(outside), []);
  } finally { cleanup(p); cleanup(outside); }
});

test('when a file stands where .floorplan_weaver goes, the scan stops with a plain line and leaves the file alone', () => {
  const p = makeProject(TINY);
  try {
    fs.writeFileSync(path.join(p, MAP), 'mine\n');
    const r = tryRun('scan.mjs', p);
    assert.notEqual(r.code, 0);
    assert.match(r.out, /\.floorplan_weaver is a file, not a folder/);
    assert.equal(fs.readFileSync(path.join(p, MAP), 'utf8'), 'mine\n');
  } finally { cleanup(p); }
});

test('a link standing in place of the folder\'s .gitignore is replaced, never written through', { skip: NO_LINKS }, () => {
  const p = makeProject(TINY);
  const outside = `${p}-outside`;
  try {
    fs.mkdirSync(outside);
    writeJson(path.join(p, MAP, 'architecture.json'), ARCH);
    fs.symlinkSync(path.join(outside, 'planted'), path.join(p, MAP, '.gitignore'));
    scanAndBuildEnv(p);
    assert.ok(!fs.existsSync(path.join(outside, 'planted')), 'the outside target stays absent');
    const gi = path.join(p, MAP, '.gitignore');
    assert.ok(fs.lstatSync(gi).isFile());
    assert.equal(fs.readFileSync(gi, 'utf8').trim().split('\n').pop(), '*');
  } finally { cleanup(p); cleanup(outside); }
});

// ---------- final review ----------

test('status says what is wrong when .floorplan_weaver is a link, and reports unknown', { skip: NO_LINKS }, () => {
  const p = makeProject(TINY);
  const elsewhere = `${p}-elsewhere`;
  try {
    writeJson(path.join(p, MAP, 'architecture.json'), ARCH);
    scanAndBuildEnv(p);
    fs.renameSync(path.join(p, MAP), elsewhere);
    fs.symlinkSync(elsewhere, path.join(p, MAP), 'dir');
    const s = statusOf(p);
    assert.equal(s.state, 'unknown');
    assert.match(s.text, /\.floorplan_weaver\/ is a link to somewhere else/);
    assert.doesNotMatch(s.text, /update it with refresh/);
  } finally { cleanup(p); cleanup(elsewhere); }
});

test('status says what is wrong when a file stands where .floorplan_weaver goes, and reports unknown', () => {
  const p = makeProject(TINY);
  try {
    fs.writeFileSync(path.join(p, MAP), 'not a folder\n');
    const s = statusOf(p);
    assert.equal(s.state, 'unknown');
    assert.match(s.text, /\.floorplan_weaver is a file, not a folder/);
    assert.doesNotMatch(s.text, /ENOTDIR|status unavailable/);
  } finally { cleanup(p); }
});

test('a folder holding something else under .floorplan_weaver/ is still refused', () => {
  const p = makeProject(TINY);
  try {
    fs.mkdirSync(path.join(p, MAP));
    fs.writeFileSync(path.join(p, MAP, 'notes.txt'), 'mine\n');
    const r = spawnSync(process.execPath, [path.join(SKILL, 'scripts', 'scan.mjs'), p], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /already exists here and isn't a map/);
  } finally { cleanup(p); }
});

test('the exclude line is appended, keeping the file\'s own bytes and newline style', () => {
  const p = gitSample();
  try {
    const before = '# mine\r\n*.log\r\n\r\n';
    fs.writeFileSync(excludeFile(p), before);
    scanAndBuildEnv(p);
    const after = fs.readFileSync(excludeFile(p), 'utf8');
    assert.ok(after.startsWith(before), JSON.stringify(after));
    assert.ok(after.slice(before.length).endsWith(`${LINE}\r\n`), JSON.stringify(after));
    assert.doesNotMatch(after.slice(before.length), /[^\r]\n/, 'new lines in the file\'s own style');
    // a file with no newline at its end gets one before the comment
    fs.writeFileSync(excludeFile(p), '*.tmp');
    scanAndBuildEnv(p);
    assert.match(fs.readFileSync(excludeFile(p), 'utf8'), /^\*\.tmp\n# .*\n\/\.floorplan_weaver\/\n$/);
  } finally { cleanup(p); }
});

// ---------- CodeRabbit, pull request 3 ----------
const NOT_READ_ONLY = process.platform === 'win32' || process.getuid?.() === 0 ? 'read-only files are writable here (Windows or root)' : false;
/** scan + build that may fail: { status, out, err }. */
function scanAndBuildMay(root) {
  const go = (s, ...a) => spawnSync(process.execPath, [path.join(SKILL, 'scripts', s), root, ...a], { encoding: 'utf8' });
  const scan = go('scan.mjs');
  if (scan.status !== 0) return { status: scan.status, out: scan.stdout, err: scan.stderr };
  const build = go('build.mjs', '--no-claude-md');
  return { status: build.status, out: build.stdout, err: scan.stderr + build.stderr };
}

test('a read-only .git/info/exclude does not stop the build; the GIT line says the line was not added', { skip: NOT_READ_ONLY }, () => {
  const p = gitSample();
  const file = excludeFile(p);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '# mine\n');
    fs.chmodSync(file, 0o444);
    const r = scanAndBuildMay(p);
    assert.equal(r.status, 0, r.err);
    assert.match(r.out, /^GIT {2}\.floorplan_weaver\/ ignores itself in git through its own \.gitignore\. The line could not be added to \.git\/info\/exclude \(\w+\)\. Its own \.gitignore still keeps it out of git\.$/m, r.out);
    assert.ok(fs.existsSync(path.join(p, MAP, 'index.html')));
    assert.equal(fs.readFileSync(file, 'utf8'), '# mine\n');
  } finally { try { fs.chmodSync(file, 0o644); } catch {} cleanup(p); }
});

test('a .gitignore the map folder cannot write is a GIT warning, not "it ignores itself"', () => {
  const p = makeProject(TINY);
  try {
    writeJson(path.join(p, MAP, 'architecture.json'), ARCH);
    fs.mkdirSync(path.join(p, MAP, '.gitignore'));
    const r = scanAndBuildMay(p);
    assert.equal(r.status, 0, r.err);
    assert.match(r.out, /^GIT {2}! \.floorplan_weaver\/\.gitignore is not a file Floorplan can write/m, r.out);
  } finally { cleanup(p); }
});

test('with a .gitignore it could not write, an unattended build never says the folder keeps itself out of git', () => {
  const p = makeProject(TINY);
  try {
    writeJson(path.join(p, MAP, 'architecture.json'), ARCH);
    fs.mkdirSync(path.join(p, MAP, '.gitignore'));
    const env = { ...process.env, FLOORPLAN_UNATTENDED: '1' };
    execFileSync(process.execPath, [path.join(SKILL, 'scripts', 'scan.mjs'), p], { encoding: 'utf8', stdio: 'pipe', env });
    const b = JSON.parse(execFileSync(process.execPath, [path.join(SKILL, 'scripts', 'build.mjs'), p, '--json'], { encoding: 'utf8', stdio: 'pipe', env }));
    assert.match(b.notes.git, /\.gitignore is not a file Floorplan can write/);
    assert.doesNotMatch(b.notes.gitExclude, /ignores itself in git through/, b.notes.gitExclude);
    assert.match(b.notes.gitExclude, /^\.floorplan_weaver\/ does not ignore itself in git, because its own \.gitignore could not be written\. Unattended runs leave \.git\/info\/exclude alone\. Nothing keeps it out of git\.$/);
    // the same folder with its .gitignore in place: the usual words
    fs.rmdirSync(path.join(p, MAP, '.gitignore'));
    const ok = JSON.parse(execFileSync(process.execPath, [path.join(SKILL, 'scripts', 'build.mjs'), p, '--json'], { encoding: 'utf8', stdio: 'pipe', env }));
    assert.match(ok.notes.gitExclude, /^\.floorplan_weaver\/ ignores itself in git through its own \.gitignore\. Unattended runs leave \.git\/info\/exclude alone\.$/);
  } finally { cleanup(p); }
});

// ---------- Floorplan no longer judges whether the old folder can be deleted ----------
test('status --json reports a .floorplan_weaver/ holding something else as unknown, with the plain line', () => {
  const p = makeProject(TINY);
  try {
    fs.mkdirSync(path.join(p, MAP));
    fs.writeFileSync(path.join(p, MAP, 'notes.txt'), 'mine\n');
    const r = spawnSync(process.execPath, [path.join(SKILL, 'scripts', 'status.mjs'), p, '--json'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const s = JSON.parse(r.stdout);
    assert.equal(s.state, 'unknown');
    assert.match(s.text, /^\.floorplan_weaver\/ already exists here and isn't a map, so Floorplan never writes into it\. Move or rename that folder, then run again\.$/);
    assert.doesNotMatch(s.text, /status unavailable/);
  } finally { cleanup(p); }
});

test('no code, prompt or doc says an old map folder can be deleted', () => {
  const REPO = path.resolve(SKILL, '..', '..');
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) { if (!['vendor', 'superpowers', 'node_modules'].includes(e.name) && !e.name.startsWith('.')) walk(f); }
      else if (/\.(mjs|js|md|json|html)$/.test(e.name)) files.push(f);
    }
  };
  for (const d of ['skills', 'hub', 'docs']) walk(path.join(REPO, d));
  for (const f of ['README.md', 'CHANGELOG.md', 'CLAUDE.md']) files.push(path.join(REPO, f));
  assert.ok(files.length > 20);
  // per line: the verdict words beside an old map folder (other "safe to delete" advice, such as for unused files, is fine)
  const OLD = /floorplan\/|show-code\/|old(er)? (map )?folder|oldName/i;
  const VERDICT = /can be deleted|safe to delete|no longer used and/i;
  for (const f of files) {
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) assert.ok(!(OLD.test(line) && VERDICT.test(line)), `${path.relative(REPO, f)}: ${line.trim().slice(0, 160)}`);
  }
  // the old code would be caught: its OLD MAP line named the folder and said "can be deleted"
  assert.ok(OLD.test('`OLD MAP  an older ${oldName}/ map is still here; it can be deleted`') && VERDICT.test('it can be deleted'));
});

// ---------- fixes from an independent review (2026-12-06) ----------
/** Runs a script with extra arguments; returns { code, stdout, stderr }. */
function runMay(script, root, ...a) {
  const r = spawnSync(process.execPath, [path.join(SKILL, 'scripts', script), root, ...a], { encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

test('a link planted where the scan or build writes a file is replaced, and what it points at is left unchanged', { skip: NO_LINKS }, () => {
  const p = makeProject(TINY);
  const outside = `${p}-outside`;
  try {
    fs.mkdirSync(outside);
    writeJson(path.join(p, MAP, 'architecture.json'), ARCH);
    // each kind of output: the scan's file, the graph, the page, a copied runtime file and the lookup helper
    const planted = [path.join('.cache', 'scan.json'), 'graph.json', 'index.html', 'serve.mjs', 'query.mjs'];
    fs.mkdirSync(path.join(p, MAP, '.cache'), { recursive: true });
    for (const [i, f] of planted.entries()) {
      fs.writeFileSync(path.join(outside, `planted-${i}`), 'outside\n');
      fs.symlinkSync(path.join(outside, `planted-${i}`), path.join(p, MAP, f));
    }
    const r = scanAndBuildMay(p);
    assert.equal(r.status, 0, r.err);
    for (const [i, f] of planted.entries()) {
      assert.equal(fs.readFileSync(path.join(outside, `planted-${i}`), 'utf8'), 'outside\n', `${f}: the outside file is unchanged`);
      assert.ok(fs.lstatSync(path.join(p, MAP, f)).isFile(), `${f} is now a file of the map's own`);
    }
    assert.match(fs.readFileSync(path.join(p, MAP, 'index.html'), 'utf8'), /<html/);
  } finally { cleanup(p); cleanup(outside); }
});

test('a dangling link planted where the build writes is never followed to make a file outside', { skip: NO_LINKS }, () => {
  const p = makeProject(TINY);
  const outside = `${p}-outside`;
  try {
    fs.mkdirSync(outside);
    writeJson(path.join(p, MAP, 'architecture.json'), ARCH);
    run('scan.mjs', p);
    fs.symlinkSync(path.join(outside, 'page.html'), path.join(p, MAP, 'index.html'));
    run('build.mjs', p, '--no-claude-md');
    assert.deepEqual(fs.readdirSync(outside), [], 'nothing was made outside');
  } finally { cleanup(p); cleanup(outside); }
});

test('build --out naming .floorplan_weaver itself is the usual run: a linked folder stops it, and nothing is written through', { skip: NO_LINKS }, () => {
  const p = makeProject(TINY);
  const outside = `${p}-outside`;
  try {
    fs.mkdirSync(outside);
    writeJson(path.join(outside, 'architecture.json'), ARCH);
    fs.symlinkSync(outside, path.join(p, MAP), 'dir');
    const r = runMay('build.mjs', p, '--out', path.join(p, MAP), '--no-claude-md');
    assert.equal(r.code, 1);
    assert.match(r.stderr, /\.floorplan_weaver\/ is a link to somewhere else; Floorplan never writes through a link/);
    assert.deepEqual(fs.readdirSync(outside), ['architecture.json'], 'nothing written into the linked folder');
    // any other folder --out names is checked the same way
    const other = path.join(p, 'elsewhere');
    fs.symlinkSync(outside, other, 'dir');
    const o = runMay('build.mjs', p, '--out', other, '--no-claude-md', '--json');
    assert.equal(o.code, 1);
    assert.match(JSON.parse(o.stdout).errors[0], /elsewhere\/ is a link to somewhere else/);
    assert.deepEqual(fs.readdirSync(outside), ['architecture.json']);
  } finally { cleanup(p); cleanup(outside); }
});

test('build --out naming .floorplan_weaver itself still gets the GIT and OLD MAP lines of the usual run', () => {
  const p = makeProject(TINY);
  try {
    writeJson(path.join(p, 'floorplan', 'architecture.json'), ARCH);
    writeJson(path.join(p, MAP, 'architecture.json'), ARCH);
    run('scan.mjs', p);
    const out = run('build.mjs', p, '--out', path.join(p, MAP), '--no-claude-md');
    assert.match(out, BUILT_LINE, out);
    assert.match(out, /^GIT {2}\.floorplan_weaver\/ ignores itself in git through its own \.gitignore\. It is not in a git repository/m, out);
  } finally { cleanup(p); }
});

const NO_CHMOD = process.platform === 'win32' || process.getuid?.() === 0 ? 'permissions do not stop reading here (Windows or root)' : false;
/** A scan.mjs --json run that does not wait, for runs at once. */
const scanAsync = (p) => new Promise((done) => {
  const c = spawn(process.execPath, [path.join(SKILL, 'scripts', 'scan.mjs'), p, '--json'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  c.stdout.on('data', (d) => { out += d; });
  c.stderr.on('data', (d) => { err += d; });
  c.on('close', (code) => done({ code, out, err }));
});

test('four scans at once of a 300-file project all finish, again and again, and leave no temporary file', async () => {
  const files = {};
  for (let i = 0; i < 300; i++) files[`app/f${i}.js`] = `import { x } from './f${(i + 1) % 300}.js';\nexport const y${i} = 1;\n`;
  const p = makeProject(files);
  try {
    writeJson(path.join(p, 'floorplan', 'architecture.json'), ARCH);
    for (let round = 0; round < 3; round++) {
      const runs = await Promise.all([scanAsync(p), scanAsync(p), scanAsync(p), scanAsync(p)]);
      for (const r of runs) {
        assert.equal(r.code, 0, r.err);
        assert.equal(JSON.parse(r.out).ok, true, r.err);
      }
      assert.equal(readJson(path.join(p, MAP, '.cache', 'scan.json')).files.length >= 300, true, 'a whole scan.json, from one run');
    }
    const left = [];
    const walk = (d) => { for (const n of fs.readdirSync(d)) { const f = path.join(d, n); if (fs.lstatSync(f).isDirectory()) walk(f); else if (n.endsWith('.tmp')) left.push(f); } };
    walk(path.join(p, MAP));
    assert.deepEqual(left, [], 'no temporary file stays');
    assert.deepEqual(fs.readdirSync(path.join(p, 'floorplan')), ['architecture.json'], 'the old folder is left as it was');
  } finally { cleanup(p); }
});

/** A describe.mjs --json run that does not wait, for runs at once. */
const describeAsync = (p) => new Promise((done) => {
  const c = spawn(process.execPath, [path.join(SKILL, 'scripts', 'describe.mjs'), p, '--json', '--max-files', '5'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  c.stdout.on('data', (d) => { out += d; });
  c.stderr.on('data', (d) => { err += d; });
  c.on('close', (code) => done({ code, out, err }));
});

test('eight describe runs at once all finish and leave a whole set of worksheets', async () => {
  const files = {};
  for (let i = 0; i < 400; i++) files[`app/f${i}.js`] = `import { f${(i + 1) % 400} } from './f${(i + 1) % 400}.js';\nexport function f${i}(a) { return f${(i + 1) % 400}(a) + ${i}; }\n`;
  const p = makeProject(files);
  try {
    writeJson(path.join(p, MAP, 'architecture.json'), ARCH);
    scanAndBuildEnv(p);
    // each run first clears the worksheets the others are writing
    for (let round = 0; round < 6; round++) {
      const runs = await Promise.all(Array.from({ length: 8 }, () => describeAsync(p)));
      for (const r of runs) assert.equal(r.code, 0, r.err);
      const ws = fs.readdirSync(path.join(p, MAP, '.cache', 'worksheets'));
      assert.ok(ws.length > 0 && ws.every((n) => n.endsWith('.md')), ws.join(', '));
    }
  } finally { cleanup(p); }
});

test('a scan with --out elsewhere on a project with a built map gives the old-map line\'s second form', () => {
  const p = makeProject(TINY);
  const elsewhere = `${p}-scan`;
  try {
    writeJson(path.join(p, 'floorplan', 'architecture.json'), ARCH);
    writeJson(path.join(p, MAP, 'architecture.json'), ARCH);
    scanAndBuildEnv(p);
    const out = run('scan.mjs', p, '--out', path.join(elsewhere, '.cache', 'scan.json'));
    assert.match(out, /^ {2}OLD MAP {2}An older Floorplan map may still be in floorplan\/\./m, out);
  } finally { cleanup(p); cleanup(elsewhere); }
});

test('an architecture.json in .floorplan_weaver/ without a graph.json gives the second form, so nothing tells a person to copy over it', () => {
  const p = makeProject(TINY);
  try {
    writeJson(path.join(p, 'floorplan', 'architecture.json'), ARCH);
    // new work, not built yet
    writeJson(path.join(p, MAP, 'architecture.json'), { ...ARCH, project: { name: 'New' } });
    const s = statusOf(p);
    assert.equal(s.state, 'unbuilt');
    assert.match(s.text, BUILT_LINE);
    assert.doesNotMatch(s.text, OLD_LINE);
    const out = run('scan.mjs', p);
    assert.match(out, /^ {2}OLD MAP {2}An older Floorplan map may still be in floorplan\/\..* then build again; otherwise delete or move it\.$/m, out);
    assert.doesNotMatch(out, /before the first build/);
  } finally { cleanup(p); }
});

test('an old floorplan/ map that ignores itself in git still gets the line from the scan', () => {
  const p = gitSample();
  try {
    // an upstream map: its own .gitignore of * keeps every file there out of git, so git lists none of them
    fs.mkdirSync(path.join(p, 'floorplan'));
    fs.writeFileSync(path.join(p, 'floorplan', '.gitignore'), '*\n');
    writeJson(path.join(p, 'floorplan', 'architecture.json'), ARCH);
    const out = run('scan.mjs', p);
    assert.match(out, /^ {2}OLD MAP {2}An older Floorplan map may (still )?be in floorplan\/\./m, out);
    const scan = readJson(path.join(p, MAP, '.cache', 'scan.json'));
    assert.deepEqual(scan.skipped.filter((k) => k.path === 'floorplan'), [], 'skipped names only folders the scan met');
  } finally { cleanup(p); }
});

test('a project\'s own floorplan/ folder with a plan.json of its own is code, not an old map', () => {
  const p = makeProject({ ...TINY, 'floorplan/rooms.js': 'export const rooms = [];\n', 'floorplan/plan.json': JSON.stringify({ floors: 2, rooms: ['kitchen'] }) });
  try {
    const s = statusOf(p);
    assert.equal(s.state, 'none');
    assert.equal(s.legacy, false);
    writeJson(path.join(p, MAP, 'architecture.json'), { ...ARCH, nodes: [...ARCH.nodes, { id: 'rooms', label: 'Rooms', kind: 'feature', paths: ['floorplan/**'] }] });
    const out = scanAndBuildEnv(p);
    const scan = readJson(path.join(p, MAP, '.cache', 'scan.json'));
    assert.ok(scan.files.some((f) => f.path === 'floorplan/rooms.js'), 'its code is on the map');
    assert.ok(!fs.existsSync(path.join(p, MAP, 'plan.json')), 'its plan.json is not copied');
    assert.doesNotMatch(out, /OLD MAP/);
  } finally { cleanup(p); }
});

test('with --json, every script that stops on the map folder prints one JSON object with the plain line', () => {
  const p = makeProject(TINY);
  try {
    fs.writeFileSync(path.join(p, MAP), 'not a folder\n');
    for (const script of ['scan.mjs', 'build.mjs', 'describe.mjs', 'refresh.mjs', 'recent.mjs']) {
      const r = runMay(script, p, '--json');
      assert.equal(r.code, 1, script);
      const o = JSON.parse(r.stdout);
      assert.equal(o.ok, false, script);
      assert.match(o.schema, /^floorplan\/\w+-result@1$/, script);
      assert.match(o.errors[0], /^\.floorplan_weaver is a file, not a folder/, script);
    }
    // a folder holding something else, the same way
    fs.rmSync(path.join(p, MAP));
    fs.mkdirSync(path.join(p, MAP));
    fs.writeFileSync(path.join(p, MAP, 'notes.txt'), 'mine\n');
    const r = runMay('scan.mjs', p, '--json');
    assert.equal(r.code, 1);
    assert.match(JSON.parse(r.stdout).errors[0], /already exists here and isn't a map/);
  } finally { cleanup(p); }
});

test('with --json, a linked .floorplan_weaver stops the build with one JSON object', { skip: NO_LINKS }, () => {
  const p = makeProject(TINY);
  const outside = `${p}-outside`;
  try {
    fs.mkdirSync(outside);
    fs.symlinkSync(outside, path.join(p, MAP), 'dir');
    const r = runMay('build.mjs', p, '--json');
    assert.equal(r.code, 1);
    const o = JSON.parse(r.stdout);
    assert.deepEqual([o.ok, o.schema], [false, 'floorplan/build-result@1']);
    assert.match(o.errors[0], /is a link to somewhere else/);
  } finally { cleanup(p); cleanup(outside); }
});

test('the exclude line for a folder whose name has pattern characters matches it, escaped', () => {
  const p = makeProject({}, { repos: ['.'] });
  const sub = path.join(p, 'my [app]');
  try {
    fs.mkdirSync(path.join(sub, 'app'), { recursive: true });
    fs.writeFileSync(path.join(sub, 'app', 'index.js'), 'export const x = 1;\n');
    commitAll(p);
    writeJson(path.join(sub, MAP, 'architecture.json'), ARCH);
    const out = scanAndBuildEnv(sub);
    assert.ok(readExclude(p).split(/\r?\n/).includes('/my \\[app\\]/.floorplan_weaver/'), readExclude(p));
    assert.match(out, /It is also ignored locally via \.git\/info\/exclude\./);
    // git itself agrees, with the folder's own .gitignore out of the way
    fs.rmSync(path.join(sub, MAP, '.gitignore'));
    assert.doesNotThrow(() => git(p, 'check-ignore', '-q', 'my [app]/.floorplan_weaver/index.html'));
  } finally { cleanup(p); }
});

test('the GIT line starts with the folder\'s own state and keeps both outcomes when a warning comes first', () => {
  const p = gitSample();
  try {
    fs.mkdirSync(path.join(p, MAP, '.gitignore'), { recursive: true });
    const r = scanAndBuildMay(p);
    assert.equal(r.status, 0, r.err);
    assert.match(r.out, /^GIT {2}! \.floorplan_weaver\/\.gitignore is not a file Floorplan can write.*\. \.floorplan_weaver\/ does not ignore itself in git, because its own \.gitignore could not be written\. It is ignored locally via \.git\/info\/exclude\.$/m, r.out);
  } finally { cleanup(p); }
});

test('a map folder Floorplan wrote is still its own once its main files are deleted', () => {
  const p = makeProject(TINY);
  try {
    writeJson(path.join(p, MAP, 'architecture.json'), ARCH);
    scanAndBuildEnv(p);
    for (const f of ['architecture.json', 'graph.json', '.cache']) fs.rmSync(path.join(p, MAP, f), { recursive: true });
    assert.notEqual(statusOf(p).state, 'unknown');
    assert.equal(runMay('scan.mjs', p).code, 0);
    // without its .gitignore, the names the build writes are Floorplan's too
    fs.rmSync(path.join(p, MAP, '.cache'), { recursive: true });
    fs.rmSync(path.join(p, MAP, '.gitignore'));
    assert.deepEqual(fs.readdirSync(path.join(p, MAP)).sort(), ['index.html', 'page-safety.mjs', 'query.mjs', 'serve.mjs']);
    assert.equal(runMay('scan.mjs', p).code, 0);
  } finally { cleanup(p); }
});

// ---------- an older map is only a hint: never copied, moved or read (2026-12-06) ----------
test('an old floorplan/ map is never copied, moved or read, and status, the scan, build and refresh say one line', () => {
  const p = makeProject(TINY);
  try {
    const old = path.join(p, 'floorplan');
    writeJson(path.join(old, 'architecture.json'), ARCH);
    writeJson(path.join(old, 'descriptions', 'app.json'), { files: { 'app/index.js': { name: 'Start', description: 'Starts the app.' } } });
    writeJson(path.join(old, 'graph.json'), { schema: 'floorplan/graph@1', meta: { generatedAt: '2026-12-01T00:00:00Z', counts: { files: 1 } }, nodes: [] });
    const before = fs.readdirSync(old).sort();
    // refresh with no map here yet names the old map too, in its text and its JSON
    const noMap = run('refresh.mjs', p, '--no-claude-md');
    assert.match(noMap, /^No existing map here/, noMap);
    assert.match(noMap, OLD_LINE, noMap);
    const noMapJson = JSON.parse(run('refresh.mjs', p, '--no-claude-md', '--json'));
    assert.equal(noMapJson.oldMap, 'floorplan/');
    assert.match(noMapJson.report, OLD_LINE);
    // status reads only .floorplan_weaver/: the old graph.json does not make a map here
    const s = statusOf(p);
    assert.equal(s.state, 'none');
    assert.equal(s.oldMap, 'floorplan/');
    assert.ok(!('oldMapIsLink' in s));
    assert.match(s.text, OLD_LINE);
    writeJson(path.join(p, MAP, 'architecture.json'), { ...ARCH, project: { name: 'New' } });
    const out = scanAndBuildEnv(p);
    // the first build has written the map: the line says to compare and copy by hand without replacing the new
    // files, or to delete or move the old folder
    assert.match(out, BUILT_LINE, out);
    assert.doesNotMatch(out, /before the first build/, out);
    assert.ok(!fs.existsSync(path.join(p, MAP, 'descriptions')), 'nothing is copied');
    // from then on, status and the build say the same
    assert.match(statusOf(p).text, BUILT_LINE);
    assert.match(run('build.mjs', p, '--no-claude-md'), BUILT_LINE);
    assert.deepEqual(fs.readdirSync(old).sort(), before, 'the old folder is left as it was');
    const notes = JSON.parse(run('build.mjs', p, '--no-claude-md', '--json')).notes;
    assert.equal(notes.oldMap, 'floorplan/');
    assert.ok(!('oldMapIsLink' in notes) && !('oldMapNotCopied' in notes));
    const scanJson = JSON.parse(run('scan.mjs', p, '--json'));
    assert.ok(!('oldMapNotCopied' in scanJson));
    // the scan leaves the old folder off the map, names it in skipped, and says the line
    const scan = readJson(path.join(p, MAP, '.cache', 'scan.json'));
    assert.deepEqual(scan.skipped.filter((k) => k.path === 'floorplan'), [{ path: 'floorplan', reason: 'may be an older Floorplan map' }]);
    assert.ok(!scan.files.some((f) => f.path.startsWith('floorplan/')), 'none of its files are mapped');
    const scanOut = run('scan.mjs', p);
    assert.match(scanOut, /^ {2}left out floorplan\/, which may be an older Floorplan map\. If it is your own code, not an old map, rename that folder and scan again\.$/m, scanOut);
    assert.match(scanOut, /^ {2}OLD MAP {2}An older Floorplan map may still be in floorplan\/\./m, scanOut);
    assert.match(run('refresh.mjs', p, '--no-claude-md'), BUILT_LINE);
  } finally { cleanup(p); }
});

test('an old floorplan/ that is a link gets the same line, and nothing behind it is touched', { skip: NO_LINKS }, () => {
  const p = makeProject(TINY);
  const real = `${p}-oldmap`;
  try {
    writeJson(path.join(real, 'architecture.json'), ARCH);
    fs.symlinkSync(real, path.join(p, 'floorplan'), 'dir');
    assert.match(statusOf(p).text, OLD_LINE);
    writeJson(path.join(p, MAP, 'architecture.json'), { ...ARCH, project: { name: 'New' } });
    const out = scanAndBuildEnv(p);
    assert.match(out, BUILT_LINE, out);
    assert.deepEqual(fs.readdirSync(real), ['architecture.json']);
  } finally { cleanup(p); cleanup(real); }
});

test('an old floorplan/ is known by names only: architecture.json, graph.json or descriptions/, never by reading them', async () => {
  const { isOldMapDir } = await lib('common.mjs');
  const make = (files) => makeProject({ 'x.js': '1;\n', ...Object.fromEntries(Object.entries(files).map(([k, v]) => [`floorplan/${k}`, v])) });
  const cases = [
    [{ 'architecture.json': '{"rooms": 3}' }, true], // the content is never read: a hint costs nothing
    [{ 'graph.json': 'not even JSON' }, true],
    [{ 'descriptions/app.json': '{}' }, true],
    // look-alikes that get no hint
    [{ 'plan.json': JSON.stringify({ floors: 2 }) }, false],
    [{ '.gitignore': 'node_modules\n' }, false],
    [{ '.cache/x': '1' }, false],
    [{ 'rooms.js': 'export const r = 1;\n' }, false],
  ];
  for (const [files, want] of cases) {
    const d = make(files);
    try { assert.equal(isOldMapDir(path.join(d, 'floorplan')), want, JSON.stringify(files)); } finally { cleanup(d); }
  }
  // no folder at all
  const d = makeProject(TINY);
  try { assert.equal(isOldMapDir(path.join(d, 'floorplan')), false); } finally { cleanup(d); }
});

test('recent.mjs and build --check make nothing when there is no map, an old floorplan/ beside it or not', () => {
  const p = makeProject(TINY);
  const elsewhere = `${p}-inputs`;
  try {
    writeJson(path.join(p, 'floorplan', 'architecture.json'), ARCH);
    writeJson(path.join(p, 'floorplan', 'graph.json'), { schema: 'floorplan/graph@1' });
    const r = runMay('recent.mjs', p, '--json');
    assert.equal(r.code, 1);
    assert.match(JSON.parse(r.stdout).errors[0], /No \.floorplan_weaver\/graph\.json/);
    assert.ok(!fs.existsSync(path.join(p, MAP)), 'recent.mjs is read-only: no folder made');
    // build --check with its inputs named elsewhere
    fs.mkdirSync(elsewhere);
    const scanFile = path.join(elsewhere, '.cache', 'scan.json');
    run('scan.mjs', p, '--out', scanFile);
    writeJson(path.join(elsewhere, 'architecture.json'), ARCH);
    const b = runMay('build.mjs', p, '--arch', path.join(elsewhere, 'architecture.json'), '--scan', scanFile, '--check', '--json');
    assert.equal(b.code, 0, b.stderr);
    assert.ok(!fs.existsSync(path.join(p, MAP)), 'build --check makes no map folder');
  } finally { cleanup(p); cleanup(elsewhere); }
});

test('a tracked .floorplan_weaver/.gitignore is left as it is, and the exclude line keeps the map\'s new files out of git', () => {
  const p = gitSample();
  try {
    // the project's own rules, which do not ignore everything the map writes
    const own = '# the project\'s own rules\n*.tmp\n';
    fs.writeFileSync(path.join(p, MAP, '.gitignore'), own);
    commitAll(p);
    // the scan adds the exclude line too, so its .cache/scan.json is out of git before the first build
    const sc = run('scan.mjs', p);
    assert.match(sc, /^ {2}GIT {2}! 2 file\(s\) in \.floorplan_weaver\/.*It is ignored locally via \.git\/info\/exclude, which keeps the map's new files out of git\./m, sc);
    assert.equal(countLine(readExclude(p)), 1, 'the exclude line is added, though files there are tracked');
    assert.deepEqual(git(p, 'status', '--porcelain', '--untracked-files=all').split('\n').filter((l) => l.startsWith('??') && l.includes(MAP)), [], 'scan.json is out of git');
    const out = scanAndBuildEnv(p);
    assert.equal(fs.readFileSync(path.join(p, MAP, '.gitignore'), 'utf8'), own, 'never replaced');
    assert.equal(countLine(readExclude(p)), 1, 'the exclude line is there once, though files there are tracked');
    assert.match(out, /^GIT {2}! 2 file\(s\) in \.floorplan_weaver\/, its own \.gitignore among them, were committed to git before; they stay tracked until you run: git rm -r --cached \.floorplan_weaver/m, out);
    assert.match(out, /\.floorplan_weaver\/'s own \.gitignore is tracked in git, so Floorplan left it as it is, and it may not ignore the map's files\. Git already ignores it \(a line in \.git\/info\/exclude or another ignore rule\), which keeps the map's new files out of git\./, out);
    // what the build and the server write later (the page, the graph, the server's address) stays out of git
    fs.mkdirSync(path.join(p, MAP, '.cache'), { recursive: true });
    fs.writeFileSync(path.join(p, MAP, '.cache', 'server.json'), '{}');
    assert.deepEqual(git(p, 'status', '--porcelain', '--untracked-files=all').split('\n').filter((l) => l.startsWith('??') && l.includes(MAP)), [], 'no new untracked files in .floorplan_weaver/');
    // unattended: nothing outside the map folder, and the line says to add the exclude line by hand
    const q = gitSample();
    try {
      fs.writeFileSync(path.join(q, MAP, '.gitignore'), own);
      commitAll(q);
      const u = scanAndBuildEnv(q, { FLOORPLAN_UNATTENDED: '1' });
      assert.equal(countLine(readExclude(q)), 0);
      assert.match(u, /Unattended runs leave \.git\/info\/exclude alone: add the line \/\.floorplan_weaver\/ to \.git\/info\/exclude by hand/, u);
    } finally { cleanup(q); }
  } finally { cleanup(p); }
});
test('the scan says the GIT warning whenever there is one, the folder\'s own .gitignore untracked', () => {
  const p = gitSample();
  try {
    // architecture.json committed, the folder's .gitignore not there yet: the scan writes it, untracked
    commitAll(p);
    const out = run('scan.mjs', p);
    assert.match(out, /^ {2}GIT {2}! 1 file\(s\) in \.floorplan_weaver\/ were committed to git before; they stay tracked until you run: git rm -r --cached \.floorplan_weaver/m, out);
  } finally { cleanup(p); }
});
test('a map file the build replaces keeps its permissions, so a private one stays private', { skip: process.platform === 'win32' || process.getuid?.() === 0 ? 'POSIX permissions (not Windows, not root)' : false }, () => {
  const p = makeProject(TINY);
  try {
    writeJson(path.join(p, MAP, 'architecture.json'), ARCH);
    scanAndBuildEnv(p);
    const graph = path.join(p, MAP, 'graph.json');
    fs.chmodSync(graph, 0o600);
    scanAndBuildEnv(p);
    assert.equal(fs.statSync(graph).mode & 0o777, 0o600);
  } finally { cleanup(p); }
});
