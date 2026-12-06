// The map folder: every map this fork makes goes into .floorplan_weaver/ at the chosen folder, never floorplan/.
// It is kept out of git two ways, and neither touches a tracked file: the folder's own .gitignore ignores
// everything in it, and when the chosen folder is inside a git repository, /.floorplan_weaver/ is added to that
// clone's private .git/info/exclude (unless git already ignores it, and never in unattended runs). An old
// floorplan/ map has its inputs copied over once, and is left where it is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { SKILL, lib, makeProject, shopApp, run, readJson, writeJson, cleanup } from './helpers.mjs';

const MAP = '.floorplan_weaver';
const LINE = '/.floorplan_weaver/';
const ARCH = { project: { name: 'Tiny' }, nodes: [{ id: 'app', label: 'App', kind: 'service', paths: ['app/**'] }] };
const TINY = { 'app/index.js': 'export const x = 1;\n' };

const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const commitAll = (dir) => { git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'start'); };
const excludeFile = (dir) => path.resolve(dir, git(dir, 'rev-parse', '--git-path', 'info/exclude').trim());
const readExclude = (dir) => (fs.existsSync(excludeFile(dir)) ? fs.readFileSync(excludeFile(dir), 'utf8') : '');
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
    assert.match(out, /GIT {2}\.floorplan_weaver\/ ignored locally via \.git\/info\/exclude/);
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
    assert.match(out, /GIT {2}\.floorplan_weaver\/ already ignored/);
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

test('an old floorplan/ map has its inputs copied into .floorplan_weaver/ once, and is left where it is', () => {
  const p = makeProject(TINY);
  try {
    const old = path.join(p, 'floorplan');
    writeJson(path.join(old, 'architecture.json'), ARCH);
    writeJson(path.join(old, 'descriptions', 'app.json'), { files: { 'app/index.js': { name: 'Start', description: 'Starts the app.' } } });
    writeJson(path.join(old, 'custom-flows.json'), { flows: [] });
    const out = scanAndBuildEnv(p);
    assert.deepEqual(readJson(path.join(p, MAP, 'architecture.json')), ARCH, 'architecture carried over');
    assert.deepEqual(readJson(path.join(p, MAP, 'descriptions', 'app.json')), readJson(path.join(old, 'descriptions', 'app.json')));
    assert.ok(fs.existsSync(path.join(p, MAP, 'custom-flows.json')));
    assert.ok(fs.existsSync(path.join(p, MAP, 'index.html')));
    assert.ok(fs.existsSync(path.join(old, 'architecture.json')), 'the old floorplan/ is still there');
    assert.ok(!fs.existsSync(path.join(old, 'index.html')), 'nothing new is written into floorplan/');
    assert.match(out, /floorplan\/ .*can be deleted/);
    // an edited architecture.json in the new folder is never copied over again
    const edited = { ...ARCH, project: { name: 'Edited' } };
    writeJson(path.join(p, MAP, 'architecture.json'), edited);
    scanAndBuildEnv(p);
    assert.deepEqual(readJson(path.join(p, MAP, 'architecture.json')), edited);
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
    assert.ok(fs.existsSync(path.join(p, MAP, 'descriptions', 'app.json')), 'the rest is still copied');
  } finally { cleanup(p); cleanup(outside); }
});

test('a linked subfolder inside .floorplan_weaver gets nothing written into its target', { skip: NO_LINKS }, () => {
  const { p, outside } = oldMapSample();
  try {
    fs.mkdirSync(path.join(p, MAP));
    fs.symlinkSync(outside, path.join(p, MAP, 'descriptions'), 'dir');
    const r = tryRun('scan.mjs', p);
    assert.deepEqual(fs.readdirSync(outside), [], 'nothing written into the linked folder');
    assert.match(r.out, /not copied, because a link or a file stands in the way inside \.floorplan_weaver\/: descriptions\/app\.json/);
    assert.deepEqual(readJson(path.join(p, MAP, 'architecture.json')), ARCH, 'the rest is still copied');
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

test('the OLD MAP line says "copied" only on the build that copied', () => {
  const p = makeProject(TINY);
  const scanFile = path.join(`${p}-scan`, '.cache', 'scan.json');
  try {
    writeJson(path.join(p, 'floorplan', 'architecture.json'), ARCH);
    run('scan.mjs', p, '--out', scanFile); // a scan kept elsewhere, so the build is the run that copies
    const first = run('build.mjs', p, '--no-claude-md', '--scan', scanFile);
    assert.match(first, /OLD MAP {2}floorplan\/ is from before maps moved to \.floorplan_weaver\/; its own files were copied here/);
    const second = run('build.mjs', p, '--no-claude-md', '--scan', scanFile);
    assert.match(second, /OLD MAP {2}an older floorplan\/ map is still here; it can be deleted/);
    assert.doesNotMatch(second, /copied/);
  } finally { cleanup(p); cleanup(`${p}-scan`); }
});

// ---------- final review ----------
/** status.mjs --json as an object. */
const statusOf = (root) => JSON.parse(run('status.mjs', root, '--json'));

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

test('a refresh of a map that is only in an old floorplan/ passes on the OLD MAP and GIT lines', () => {
  const p = makeProject(TINY);
  try {
    writeJson(path.join(p, MAP, 'architecture.json'), ARCH);
    scanAndBuildEnv(p);
    fs.renameSync(path.join(p, MAP), path.join(p, 'floorplan'));
    const out = run('refresh.mjs', p, '--no-claude-md');
    assert.match(out, /^OLD MAP {2}.*floorplan\/.*can be deleted/m, out);
    assert.match(out, /^GIT {2}\.floorplan_weaver\//m, out);
    assert.ok(fs.existsSync(path.join(p, MAP, 'index.html')));
  } finally { cleanup(p); }
});

test('an old map known only by its .cache/ leaves a .floorplan_weaver/ that later runs still use', () => {
  const p = makeProject(TINY);
  try {
    const old = path.join(p, 'floorplan');
    fs.mkdirSync(path.join(old, '.cache'), { recursive: true });
    writeJson(path.join(old, 'custom-flows.json'), { flows: [] });
    run('scan.mjs', p);
    assert.ok(fs.existsSync(path.join(p, MAP, 'custom-flows.json')), 'the flows were copied');
    // a second scan runs too, with no "already exists here and isn't a map"
    assert.doesNotThrow(() => run('scan.mjs', p));
    assert.ok(fs.existsSync(path.join(p, MAP, '.cache', 'scan.json')));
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
    assert.match(r.out, /^GIT {2}\.floorplan_weaver\/ could not add the line to \.git\/info\/exclude/m, r.out);
    assert.ok(fs.existsSync(path.join(p, MAP, 'index.html')));
    assert.equal(fs.readFileSync(file, 'utf8'), '# mine\n');
  } finally { try { fs.chmodSync(file, 0o644); } catch {} cleanup(p); }
});

test('a .floorplan_weaver/ holding something else gets no old map copied into it', () => {
  const p = makeProject(TINY);
  try {
    writeJson(path.join(p, 'floorplan', 'architecture.json'), ARCH);
    fs.mkdirSync(path.join(p, MAP));
    fs.writeFileSync(path.join(p, MAP, 'index.html'), '<p>someone else\'s page</p>\n');
    const r = spawnSync(process.execPath, [path.join(SKILL, 'scripts', 'scan.mjs'), p], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /already exists here and isn't a map/);
    assert.ok(!fs.existsSync(path.join(p, MAP, 'architecture.json')), 'nothing was copied in');
    assert.equal(fs.readFileSync(path.join(p, MAP, 'index.html'), 'utf8'), '<p>someone else\'s page</p>\n');
  } finally { cleanup(p); }
});

test('an old map whose files were not all copied is never called safe to delete, on that build or a later one', { skip: NO_LINKS }, () => {
  const p = makeProject(TINY);
  const empty = `${p}-empty`;
  try {
    const old = path.join(p, 'floorplan');
    writeJson(path.join(old, 'architecture.json'), ARCH);
    writeJson(path.join(old, 'descriptions', 'app.json'), { files: { 'app/index.js': { name: 'Start', description: 'Starts the app.' } } });
    fs.mkdirSync(empty);
    fs.mkdirSync(path.join(p, MAP));
    fs.symlinkSync(empty, path.join(p, MAP, 'descriptions'), 'dir');
    const first = scanAndBuildMay(p);
    assert.equal(first.status, 0, first.err);
    assert.match(first.out, /^OLD MAP {2}! floorplan\/ holds files that are missing or different in \.floorplan_weaver\/: descriptions\/app\.json;/m, first.out);
    assert.doesNotMatch(first.out, /can be deleted/);
    const again = scanAndBuildMay(p);
    assert.match(again.out, /^OLD MAP {2}! floorplan\/ holds files that are missing or different/m, again.out);
    assert.doesNotMatch(again.out, /can be deleted/);
    // copied by hand: the old folder may go
    fs.unlinkSync(path.join(p, MAP, 'descriptions'));
    writeJson(path.join(p, MAP, 'descriptions', 'app.json'), readJson(path.join(old, 'descriptions', 'app.json')));
    const fixed = scanAndBuildMay(p);
    assert.match(fixed.out, /^OLD MAP {2}.*can be deleted/m, fixed.out);
    assert.deepEqual(JSON.parse(run('build.mjs', p, '--no-claude-md', '--json')).notes.oldMapUnmatched, []);
  } finally { cleanup(p); cleanup(empty); }
});

test('an old floorplan/ that is a link is not copied, and the scan, build and status say so', { skip: NO_LINKS }, () => {
  const p = makeProject(TINY);
  const real = `${p}-oldmap`;
  try {
    writeJson(path.join(real, 'architecture.json'), ARCH);
    fs.symlinkSync(real, path.join(p, 'floorplan'), 'dir');
    const s = statusOf(p);
    assert.match(s.text, /floorplan\/ is a link, so its files are not copied/);
    assert.doesNotMatch(s.text, /Floorplan never follows a link/, 'status itself reads the linked map');
    assert.doesNotMatch(s.text, /copies its own files/);
    writeJson(path.join(p, MAP, 'architecture.json'), { ...ARCH, project: { name: 'New' } });
    const r = scanAndBuildMay(p);
    assert.equal(r.status, 0, r.err);
    assert.match(r.out, /^OLD MAP {2}! floorplan\/ is a link, so its files were not copied into \.floorplan_weaver\/, and these are missing or different there: architecture\.json;/m, r.out);
    assert.doesNotMatch(r.out, /can be deleted/);
  } finally { cleanup(p); cleanup(real); }
});

test('the first scan names an old floorplan/ link it did not copy', { skip: NO_LINKS }, () => {
  const p = makeProject(TINY);
  const real = `${p}-oldmap`;
  try {
    writeJson(path.join(real, 'architecture.json'), ARCH);
    fs.symlinkSync(real, path.join(p, 'floorplan'), 'dir');
    const r = spawnSync(process.execPath, [path.join(SKILL, 'scripts', 'scan.mjs'), p], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /floorplan\/ is a link, so its files were not copied into \.floorplan_weaver\//);
    assert.ok(!fs.existsSync(path.join(p, MAP, 'architecture.json')));
  } finally { cleanup(p); cleanup(real); }
});

test('status points an old blueprint\'s edits at the folder it read', () => {
  const p = makeProject(TINY);
  try {
    writeJson(path.join(p, 'floorplan', 'graph.json'), { meta: { generatedAt: '2026-12-01T00:00:00Z', counts: { files: 1 }, blueprint: {} }, nodes: [] });
    const s = statusOf(p);
    assert.equal(s.state, 'blueprint');
    assert.match(s.text, /edit floorplan\/plan\.json and architecture\.json/);
    assert.doesNotMatch(s.text, /edit \.floorplan_weaver\/plan\.json/);
  } finally { cleanup(p); }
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

// ---------- the old folder is called deletable only when every file matches ----------
/** A sample with an old floorplan/ map: the architecture and one description. */
function oldMapProject() {
  const p = makeProject(TINY);
  writeJson(path.join(p, 'floorplan', 'architecture.json'), ARCH);
  writeJson(path.join(p, 'floorplan', 'descriptions', 'app.json'), { files: { 'app/index.js': { name: 'Start', description: 'Starts the app.' } } });
  return p;
}

test('the old folder can be deleted when every one of its files is in .floorplan_weaver/ with the same bytes', () => {
  const p = oldMapProject();
  try {
    const r = scanAndBuildMay(p);
    assert.equal(r.status, 0, r.err);
    assert.match(r.out, /^OLD MAP {2}.*floorplan\/ .*can be deleted/m, r.out);
    // a later build compares again and still agrees: graph.json, which every build rewrites, is not compared
    const again = scanAndBuildMay(p);
    assert.match(again.out, /^OLD MAP {2}an older floorplan\/ map is still here; it can be deleted/m, again.out);
  } finally { cleanup(p); }
});

test('a file of the same name with other bytes in .floorplan_weaver/ is named, and the old folder is kept', () => {
  const p = oldMapProject();
  try {
    writeJson(path.join(p, MAP, 'descriptions', 'app.json'), { files: { 'app/index.js': { name: 'Begin', description: 'Begins the app.' } } });
    const r = scanAndBuildMay(p);
    assert.equal(r.status, 0, r.err);
    assert.match(r.out, /^OLD MAP {2}! floorplan\/ holds files that are missing or different in \.floorplan_weaver\/: descriptions\/app\.json; keep floorplan\/ until you have compared or copied them by hand/m, r.out);
    assert.doesNotMatch(r.out, /can be deleted/);
    assert.deepEqual(JSON.parse(run('build.mjs', p, '--no-claude-md', '--json')).notes.oldMapUnmatched, ['descriptions/app.json']);
  } finally { cleanup(p); }
});

test('a link standing where an old file goes in .floorplan_weaver/ is never a match', { skip: NO_LINKS }, () => {
  const p = oldMapProject();
  const outside = `${p}-outside.json`;
  try {
    // the link points at a copy with the very same bytes: still not the map's own file
    fs.copyFileSync(path.join(p, 'floorplan', 'architecture.json'), outside);
    fs.mkdirSync(path.join(p, MAP));
    fs.symlinkSync(outside, path.join(p, MAP, 'architecture.json'));
    const r = scanAndBuildMay(p);
    assert.equal(r.status, 0, r.err);
    assert.match(r.out, /^OLD MAP {2}! floorplan\/ holds files that are missing or different in \.floorplan_weaver\/: architecture\.json/m, r.out);
    assert.doesNotMatch(r.out, /can be deleted/);
  } finally { cleanup(p); fs.rmSync(outside, { force: true }); }
});

test('a .floorplan_weaver/.cache that was already there skips the copy, and the missing descriptions are named', () => {
  const p = oldMapProject();
  try {
    writeJson(path.join(p, MAP, 'architecture.json'), ARCH);
    fs.mkdirSync(path.join(p, MAP, '.cache'), { recursive: true });
    const r = scanAndBuildMay(p);
    assert.equal(r.status, 0, r.err);
    assert.ok(!fs.existsSync(path.join(p, MAP, 'descriptions', 'app.json')), 'the copy was skipped');
    assert.match(r.out, /^OLD MAP {2}! floorplan\/ holds files that are missing or different in \.floorplan_weaver\/: descriptions\/app\.json;/m, r.out);
    assert.doesNotMatch(r.out, /can be deleted/);
  } finally { cleanup(p); }
});

test('more than five unmatched files are named as the first five and "and N more"', () => {
  const p = makeProject(TINY);
  try {
    writeJson(path.join(p, 'floorplan', 'architecture.json'), ARCH);
    for (let i = 0; i < 7; i++) writeJson(path.join(p, 'floorplan', 'descriptions', `d${i}.json`), { files: {} });
    writeJson(path.join(p, MAP, 'architecture.json'), ARCH);
    fs.mkdirSync(path.join(p, MAP, '.cache'), { recursive: true });
    const r = scanAndBuildMay(p);
    assert.match(r.out, /: descriptions\/d0\.json, descriptions\/d1\.json, descriptions\/d2\.json, descriptions\/d3\.json, descriptions\/d4\.json and 2 more;/, r.out);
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
    assert.doesNotMatch(b.notes.gitExclude, /kept out of git by its own \.gitignore/, b.notes.gitExclude);
    assert.match(b.notes.gitExclude, /not kept out of git/);
    // the same folder with its .gitignore in place: the usual words
    fs.rmdirSync(path.join(p, MAP, '.gitignore'));
    const ok = JSON.parse(execFileSync(process.execPath, [path.join(SKILL, 'scripts', 'build.mjs'), p, '--json'], { encoding: 'utf8', stdio: 'pipe', env }));
    assert.match(ok.notes.gitExclude, /^kept out of git by its own \.gitignore/);
  } finally { cleanup(p); }
});
