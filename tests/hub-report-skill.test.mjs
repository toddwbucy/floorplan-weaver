// The hub-report skill the repository ships (hub/skills/hub-report/): its rules name what the hub needs and no
// personal detail, its checker (check-report.mjs) finds each rule it checks, and pair.mjs install, status and remove
// put it in Claude Code's skills folder without ever overwriting a folder of the owner's or the owner's local.md.
// Every install here has its own CLAUDE_CONFIG_DIR: nothing here reads or writes ~/.claude.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { REPO, cleanup } from './helpers.mjs';
import { installSkill, rendered } from '../hub/lib/skill-install.mjs';

const SKILL = path.join(REPO, 'hub', 'skills', 'hub-report');
const CHECK = path.join(SKILL, 'check-report.mjs');
const PAIR = path.join(REPO, 'hub', 'pair.mjs');
const FILES = ['SKILL.md', 'example-report.html', 'check-report.mjs'];
const read = (f) => fs.readFileSync(f, 'utf8');
// the first 16 hex digits of the sha256 of each word that would name the owner, his machine or his reading needs
const PERSONAL = new Set(['c3a64c0f80cdec10', 'e21d4f0c19fafa62', 'adcb5bdd6b394bf6', 'fb0f00141e6ce1ae', '4b8823ed9e5c2392']);

function tmp(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => cleanup(dir));
  return dir;
}
const checkJson = (file, extra = []) => {
  const r = spawnSync(process.execPath, [CHECK, file, '--json', ...extra], { encoding: 'utf8', timeout: 20000 });
  return { status: r.status, res: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr };
};

// ---------- the skill's words ----------

test("SKILL.md names the reports folder, the three meta tags, sharing with propose.mjs share, and local.md", () => {
  const s = read(path.join(SKILL, 'SKILL.md'));
  assert.match(s, /^---\nname: hub-report\ndescription: /);
  assert.match(s, /projects\/<name>\/reports\/YYYY-MM-DD-<topic>\.html/);
  for (const tag of ['hub:about', 'hub:date', 'hub:summary']) assert.ok(s.includes(`name="${tag}"`), tag);
  assert.match(s, /propose\.mjs share <file> --pr <number> --step <id>/);
  assert.match(s, /If `local\.md` is in this folder, read it now/);
  assert.match(s, /`local\.md` wins/);
  assert.match(s, /node check-report\.mjs <report\.html>/);
});

test('the skill holds no personal detail: no reader by name, no citation format, no machine or real measurements', () => {
  for (const f of FILES) {
    const s = read(path.join(SKILL, f));
    for (const word of [/self-citation/i, /\(\w+, 20\d\d\)/, /\bUPS\b/, /report hub is archived/i]) assert.doesNotMatch(s, word, `${f} holds ${word}`);
    // the personal words themselves are checked by their sha256, so this test does not publish them
    const found = [...new Set(s.toLowerCase().match(/[a-z]+/g) || [])].filter((w) => PERSONAL.has(crypto.createHash('sha256').update(w).digest('hex').slice(0, 16)));
    assert.deepEqual(found, [], `${f} holds a personal word`);
  }
});

test('every file of the skill is plain ASCII', () => {
  for (const f of FILES) {
    const bytes = fs.readFileSync(path.join(SKILL, f));
    assert.ok(bytes.every((b) => b < 128), `${f} has a byte over 127`);
  }
});

// ---------- the checker ----------

test('the example report passes the checker with no error and no warning', () => {
  const { status, res } = checkJson(path.join(SKILL, 'example-report.html'));
  assert.equal(status, 0);
  assert.deepEqual(res.errors, []);
  assert.deepEqual(res.warnings, []);
  assert.deepEqual(res.info.headings.filter((h) => ['Finding', 'Evidence', 'Open questions'].includes(h)), ['Finding', 'Evidence', 'Open questions']);
  assert.equal(res.info.charts, 1);
});

const BAD = `<!doctype html>
<html><head><meta charset="utf-8"><title>Bad page &mdash; test</title>
<meta name="description" content="It actually works">
<link rel="stylesheet" href="https://cdn.example.com/x.css">
<script src="https://cdn.example.com/x.js"></script>
<style>@import url("https://fonts.example.com/a.css");</style>
<script>fetch('/x');</script>
</head><body>
<!-- a comment with <p>markup; inside</p> -->
<h1>Report on cache_v2 and cache_v3</h1>
<h2>Background</h2>
<p>In this report we look at things. It might perhaps be slow; it was done by the the team.</p>
<h2>Evidence</h2>
<h2>Finding</h2>
<p>One. Two. Three sentences here.</p>
<p>A dash -- here. The arrow &rarr; points.</p>
<div class="legend">x</div>
<img src="chart.png" alt="A chart">
<iframe src="local.html"></iframe>
<svg viewBox="0 0 10 10"><text x="1" y="1">a</text><text x="2" y="2">b</text></svg>
<pre>code; with a semicolon is fine</pre>
<p>This sentence goes on and on with many more words so that it is certainly over the twenty word limit that the rules set.</p>
<h2>Open questions</h2>
<ol><li>Is it fine? Unmeasured.</li></ol>
<h2>Summary</h2>
</body></html>
`;

test('the checker finds each rule it checks, as an error or a warning', (t) => {
  const file = path.join(tmp(t, 'hub-report-check-'), 'bad.html');
  fs.writeFileSync(file, BAD);
  const { status, res } = checkJson(file, ['--draft-words', '60']);
  assert.equal(status, 1);
  const errs = new Set(res.errors.map((e) => e.rule)), warns = new Set(res.warnings.map((w) => w.rule));
  for (const rule of ['resource', 'legend', 'semicolon', 'banned-word', 'repeat', 'collision', 'shape', 'finding-length', 'ascii']) assert.ok(errs.has(rule), `error ${rule}`);
  for (const rule of ['dash', 'chart-inline', 'chart-name', 'opener', 'long-sentence', 'hedge', 'passive', 'cut']) assert.ok(warns.has(rule), `warning ${rule}`);
  const msgs = res.errors.map((e) => e.msg).join('\n');
  assert.match(msgs, /an entity renders a non-ASCII character \(EM DASH\)/);
  assert.match(msgs, /an entity renders a non-ASCII character \(RIGHTWARDS ARROW\)/);
  assert.match(msgs, /identifiers differ by one character: cache_v2 \/ cache_v3/);
  assert.match(msgs, /the parts are out of order/);
  assert.match(msgs, /the Finding has 5 sentences/);
  assert.match(msgs, /section "Background"/);
  assert.match(msgs, /section "Summary"/);
  // the semicolon in the comment and in <pre> are not counted, nor the ones in the CSS and script
  assert.equal(res.errors.filter((e) => e.rule === 'semicolon').length, 1);
});

// Golden verdicts: tests/fixtures/hub-report/<page>.json is what the Python checker this one was ported from printed for
// <page>.html (with --json, the file name left out). The pages cover entities, tags that never close or run past 64 KB,
// prose with a < in it, raw parts (<style/>, a script holding "</scripts>"), repeated attributes, comments and CDATA.
const GOLDEN = path.join(REPO, 'tests', 'fixtures', 'hub-report');
for (const page of fs.readdirSync(GOLDEN).filter((f) => f.endsWith('.html')).sort()) {
  test(`the checker gives the Python checker's verdict on ${page}, word for word, in under 10 seconds`, () => {
    const r = spawnSync(process.execPath, [CHECK, path.join(GOLDEN, page), '--json'], { encoding: 'utf8', timeout: 10000 });
    assert.equal(r.signal, null, `the checker did not finish on ${page}`);
    const res = JSON.parse(r.stdout);
    delete res.file;
    assert.deepEqual(res, JSON.parse(read(path.join(GOLDEN, page.replace(/\.html$/, '.json')))));
  });
}

test('the checker exits 2 on a file it cannot read, and on a bad --draft-words', (t) => {
  assert.equal(checkJson(path.join(tmp(t, 'hub-report-check-'), 'none.html')).status, 2);
  assert.equal(checkJson(path.join(SKILL, 'example-report.html'), ['--draft-words', 'x']).status, 2);
  const r = spawnSync(process.execPath, [CHECK], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /node check-report\.mjs report\.html/);
});

test('non-ASCII bytes in the file are an error naming the line', (t) => {
  const file = path.join(tmp(t, 'hub-report-check-'), 'odd.html');
  fs.writeFileSync(file, read(path.join(SKILL, 'example-report.html')).replace('<h2>Evidence</h2>', '<h2>Evidence — here</h2>'));
  const { res } = checkJson(file);
  assert.ok(res.errors.some((e) => e.rule === 'ascii' && /non-ASCII bytes in the file on line\(s\) \d+/.test(e.msg)));
});

// ---------- pair.mjs install, status and remove ----------

function config(t) {
  const dir = tmp(t, 'hub-report-config-');
  const env = { ...process.env, CLAUDE_CONFIG_DIR: dir, FLOORPLAN_HUB_STATE: tmp(t, 'hub-report-state-') };
  const run = (...args) => spawnSync(process.execPath, [PAIR, ...args], { env, cwd: os.tmpdir(), encoding: 'utf8', timeout: 20000 });
  return { dir, skill: path.join(dir, 'skills', 'hub-report'), before: path.join(dir, 'hub-report.before-hub'), oldBefore: path.join(dir, 'skills', 'hub-report.before-hub'), run };
}
const MARK = /Installed by the floorplan-weaver hub/;
const MANIFEST = '.hub-installed.json';
/** A file as install writes it, with its installed-by line taken out: the repository's file. */
const unmarked = (s) => s.split('\n').filter((l) => !MARK.test(l)).join('\n');

test('a fresh install writes the three files, each marked as the hub\'s, and otherwise as the repository has them', (t) => {
  const c = config(t);
  const r = c.run('install');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /hub-report skill: installed/);
  assert.deepEqual(fs.readdirSync(c.skill).sort(), [...FILES, MANIFEST].sort());
  const recorded = JSON.parse(read(path.join(c.skill, MANIFEST))).files;
  for (const f of FILES) assert.equal(recorded[f], crypto.createHash('sha256').update(fs.readFileSync(path.join(c.skill, f))).digest('hex'), f);
  for (const f of FILES) {
    const s = read(path.join(c.skill, f));
    assert.equal(s.split('\n').filter((l) => MARK.test(l)).length, 1, f);
    assert.match(s, /local\.md/);
    assert.equal(unmarked(s), read(path.join(SKILL, f)), f);
  }
  // each kind keeps what must come first: the front matter, the doctype, the shebang
  assert.match(read(path.join(c.skill, 'SKILL.md')), /^---\nname: hub-report\n[\s\S]*?\n---\n<!-- Installed by/);
  assert.match(read(path.join(c.skill, 'example-report.html')), /^<!doctype html>\n<!-- Installed by/);
  assert.match(read(path.join(c.skill, 'check-report.mjs')), /^#!\/usr\/bin\/env node\n\/\/ Installed by/);
  // the installed checker still runs
  const chk = spawnSync(process.execPath, [path.join(c.skill, 'check-report.mjs'), path.join(c.skill, 'example-report.html')], { encoding: 'utf8' });
  assert.equal(chk.status, 0, chk.stdout + chk.stderr);
});

test('a second install changes nothing and says the skill is current', (t) => {
  const c = config(t);
  c.run('install');
  const times = FILES.map((f) => fs.statSync(path.join(c.skill, f)).mtimeMs);
  const r = c.run('install');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /hub-report skill: already current/);
  assert.deepEqual(FILES.map((f) => fs.statSync(path.join(c.skill, f)).mtimeMs), times);
});

test('a folder of the owner\'s is moved to hub-report.before-hub once, whole, and never overwritten', (t) => {
  const c = config(t);
  fs.mkdirSync(path.join(c.skill, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(c.skill, 'SKILL.md'), 'my own skill\n');
  fs.writeFileSync(path.join(c.skill, 'scripts', 'mine.py'), 'print(1)\n');
  const r = c.run('install');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /hub-report\.before-hub/);
  assert.equal(read(path.join(c.before, 'SKILL.md')), 'my own skill\n');
  assert.equal(read(path.join(c.before, 'scripts', 'mine.py')), 'print(1)\n');
  assert.deepEqual(fs.readdirSync(c.skill).sort(), [...FILES, MANIFEST].sort());
  // a second folder of the owner's, with the first move still there: refused, both left as they are
  fs.writeFileSync(path.join(c.skill, 'SKILL.md'), 'edited by hand\n');
  const again = c.run('install');
  assert.equal(again.status, 1);
  assert.match(again.stderr, /hub-report\.before-hub is there already/);
  assert.equal(read(path.join(c.skill, 'SKILL.md')), 'edited by hand\n');
  assert.equal(read(path.join(c.before, 'SKILL.md')), 'my own skill\n');
});

test('local.md survives install, a reinstall over an old version, and remove', (t) => {
  const c = config(t);
  c.run('install');
  fs.writeFileSync(path.join(c.skill, 'local.md'), 'my rules\n');
  // an older version of a file the hub installed (its hash in the record): still the hub's, so install updates it
  const file = path.join(c.skill, 'SKILL.md');
  fs.writeFileSync(file, read(file).replace('Short beats complete.', 'An older line.'));
  const record = JSON.parse(read(path.join(c.skill, MANIFEST)));
  record.files['SKILL.md'] = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  fs.writeFileSync(path.join(c.skill, MANIFEST), JSON.stringify(record));
  assert.match(c.run('status').stdout, /hub-report skill: out of date/);
  const r = c.run('install');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /hub-report skill: updated/);
  assert.match(read(file), /Short beats complete\./);
  assert.equal(read(path.join(c.skill, 'local.md')), 'my rules\n');
  const rm = c.run('remove');
  assert.equal(rm.status, 0, rm.stderr);
  assert.deepEqual(fs.readdirSync(c.skill), ['local.md']);
  assert.match(rm.stdout, /local\.md stays/);
});

test('an installed file the owner edited, marker line and all, is never overwritten or deleted', (t) => {
  const c = config(t);
  c.run('install');
  fs.writeFileSync(path.join(c.skill, 'local.md'), 'my rules\n');
  const file = path.join(c.skill, 'SKILL.md');
  const edited = read(file) + '\n- A rule of my own.\n';
  fs.writeFileSync(file, edited);
  assert.match(c.run('status').stdout, /hub-report skill: you edited a file the hub installed/);
  // remove leaves the edited file, and says so
  const rm = c.run('remove');
  assert.equal(rm.status, 0, rm.stderr);
  assert.equal(read(file), edited);
  assert.match(rm.stdout, /SKILL\.md, which you edited, stays/);
  // install moves the folder aside, edit and all, and brings local.md back
  const r = c.run('install');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(read(path.join(c.before, 'SKILL.md')), edited);
  assert.equal(read(path.join(c.skill, 'local.md')), 'my rules\n');
  assert.equal(fs.existsSync(path.join(c.before, 'local.md')), false);
  assert.match(read(file), /Short beats complete\./);
});

test('a folder of the owner\'s with a local.md in it is moved aside, and local.md comes back beside the new skill', (t) => {
  const c = config(t);
  fs.mkdirSync(c.skill, { recursive: true });
  fs.writeFileSync(path.join(c.skill, 'SKILL.md'), 'my own skill\n');
  fs.writeFileSync(path.join(c.skill, 'local.md'), 'my rules\n');
  const r = c.run('install');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(read(path.join(c.skill, 'local.md')), 'my rules\n');
  assert.equal(read(path.join(c.before, 'SKILL.md')), 'my own skill\n');
  assert.match(r.stdout, /local\.md stays beside the skill/);
});

test('a file that copies the marker line is the owner\'s: only the record of what install wrote counts', (t) => {
  const c = config(t);
  fs.mkdirSync(c.skill, { recursive: true });
  fs.writeFileSync(path.join(c.skill, 'SKILL.md'), '<!-- Installed by the floorplan-weaver hub, copied by hand -->\nmine\n');
  assert.match(c.run('status').stdout, /your own folder is there/);
  assert.match(c.run('remove').stdout, /hub-report skill: not installed/);
  assert.equal(read(path.join(c.skill, 'SKILL.md')), '<!-- Installed by the floorplan-weaver hub, copied by hand -->\nmine\n');
});

test('install says why when it cannot write the skill, and changes nothing else in the folder', (t) => {
  const c = config(t);
  fs.writeFileSync(path.join(c.dir, 'skills'), 'a file where the folder goes\n');
  const r = c.run('install');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /hub-report skill could not be installed/);
  assert.doesNotMatch(r.stderr, /at .*skill-install\.mjs/);
});

test('status says missing, installed, out of date, or the owner\'s own', (t) => {
  const c = config(t);
  assert.match(c.run('status').stdout, /hub-report skill: not installed/);
  c.run('install');
  assert.match(c.run('status').stdout, /hub-report skill: installed and current/);
  fs.rmSync(path.join(c.skill, 'example-report.html'));
  assert.match(c.run('status').stdout, /hub-report skill: out of date/);
  cleanup(c.skill);
  fs.mkdirSync(c.skill, { recursive: true });
  fs.writeFileSync(path.join(c.skill, 'SKILL.md'), 'mine\n');
  assert.match(c.run('status').stdout, /hub-report skill: your own folder is there/);
});

test('remove deletes only the files install wrote: a file of the owner\'s beside them stays, and so does the folder', (t) => {
  const c = config(t);
  c.run('install');
  fs.writeFileSync(path.join(c.skill, 'notes.txt'), 'mine\n');
  c.run('remove');
  assert.deepEqual(fs.readdirSync(c.skill), ['notes.txt']);
  // with nothing of the owner's left, the folder goes too
  const d = config(t);
  d.run('install');
  d.run('remove');
  assert.equal(fs.existsSync(d.skill), false);
  assert.match(d.run('remove').stdout, /hub-report skill: not installed/);
});

test('install refuses a skill folder that is a link, and writes nothing through it', (t) => {
  const c = config(t);
  const elsewhere = tmp(t, 'hub-report-elsewhere-');
  fs.mkdirSync(path.dirname(c.skill), { recursive: true });
  try { fs.symlinkSync(elsewhere, c.skill, 'dir'); } catch { t.skip('links cannot be made here'); return; }
  const r = c.run('install');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /is a link/);
  assert.deepEqual(fs.readdirSync(elsewhere), []);
});

// ---------- from the pull request's review ----------

const asRoot = typeof process.getuid === 'function' && process.getuid() === 0;

test('a skills folder that cannot be searched is not taken for no skill: status and remove say so, and remove exits 1', { skip: asRoot || process.platform === 'win32' }, (t) => {
  const c = config(t);
  c.run('install');
  const skills = path.dirname(c.skill);
  // the permissions come back in the test itself: the folder's own cleanup runs first among the after hooks
  fs.chmodSync(skills, 0o000);
  let status, rm;
  try { status = c.run('status'); rm = c.run('remove'); } finally { fs.chmodSync(skills, 0o755); }
  assert.match(status.stdout, /hub-report skill: cannot be read/);
  assert.equal(rm.status, 1);
  assert.match(rm.stdout + rm.stderr, /could not be removed/);
  assert.deepEqual(fs.readdirSync(c.skill).sort(), [...FILES, MANIFEST].sort());
});

test('remove exits 1 when it cannot delete the files it wrote', { skip: asRoot || process.platform === 'win32' }, (t) => {
  const c = config(t);
  c.run('install');
  fs.chmodSync(c.skill, 0o555);
  let rm;
  try { rm = c.run('remove'); } finally { fs.chmodSync(c.skill, 0o755); }
  assert.equal(rm.status, 1);
  assert.match(rm.stdout + rm.stderr, /could not be removed/);
});

test("a local.md that is a link comes back beside the new skill as the same link", (t) => {
  const c = config(t);
  const rules = path.join(tmp(t, 'hub-report-rules-'), 'rules.md');
  fs.writeFileSync(rules, 'my rules\n');
  fs.mkdirSync(c.skill, { recursive: true });
  fs.writeFileSync(path.join(c.skill, 'SKILL.md'), 'my own skill\n');
  try { fs.symlinkSync(rules, path.join(c.skill, 'local.md')); } catch { t.skip('links cannot be made here'); return; }
  const r = c.run('install');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.lstatSync(path.join(c.skill, 'local.md')).isSymbolicLink());
  assert.equal(fs.readlinkSync(path.join(c.skill, 'local.md')), rules);
  assert.equal(read(rules), 'my rules\n');
});

test('many comments are read in one pass: 40000 of them take well under five seconds', (t) => {
  const file = path.join(tmp(t, 'hub-report-check-'), 'comments.html');
  fs.writeFileSync(file, `<!doctype html><title>Comments</title><h2>Finding</h2><p>It holds. It ends.</p>${'<!--xxxxxxxxxxxxxxxxxxxx-->'.repeat(40000)}<h2>Evidence</h2><p>Done.</p><h2>Open questions</h2><ol><li>None? Unmeasured.</li></ol>`);
  const started = Date.now();
  const r = spawnSync(process.execPath, [CHECK, file, '--json'], { encoding: 'utf8', timeout: 20000 });
  assert.equal(r.signal, null);
  assert.ok(Date.now() - started < 5000, `${Date.now() - started} ms`);
});

test('a local.md that is a relative link still reaches its rules after the folder is moved aside', (t) => {
  const c = config(t);
  fs.mkdirSync(c.skill, { recursive: true });
  fs.writeFileSync(path.join(c.skill, 'SKILL.md'), 'my own skill\n');
  fs.writeFileSync(path.join(c.skill, 'rules.md'), 'my rules\n');
  try { fs.symlinkSync('rules.md', path.join(c.skill, 'local.md')); } catch { t.skip('links cannot be made here'); return; }
  const r = c.run('install');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.lstatSync(path.join(c.skill, 'local.md')).isSymbolicLink());
  assert.equal(read(path.join(c.skill, 'local.md')), 'my rules\n');
  assert.equal(read(path.join(c.before, 'rules.md')), 'my rules\n');
});

test("a relative local.md link through a linked folder (alias/../rules.md) keeps its own path, so it still reaches its rules", (t) => {
  const c = config(t);
  fs.mkdirSync(path.join(c.skill, 'elsewhere', 'inner'), { recursive: true });
  fs.writeFileSync(path.join(c.skill, 'SKILL.md'), 'my own skill\n');
  fs.writeFileSync(path.join(c.skill, 'elsewhere', 'rules.md'), 'my rules\n');
  try {
    fs.symlinkSync(path.join('elsewhere', 'inner'), path.join(c.skill, 'alias'), 'dir');
    fs.symlinkSync(`alias${path.sep}..${path.sep}rules.md`, path.join(c.skill, 'local.md')); // not path.join: it would tidy the text
  } catch { t.skip('links cannot be made here'); return; }
  let first = null;
  try { first = read(path.join(c.skill, 'local.md')); } catch { /* checked below */ }
  // some systems (Windows) follow ".." in a link by its text, so this link never reached the rules to begin with
  if (first !== 'my rules\n') { t.skip('this system reads ".." in a link by its text'); return; }
  const r = c.run('install');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(read(path.join(c.skill, 'local.md')), 'my rules\n');
});

test('when install fails after moving your folder aside, it says where your folder and local.md are', (t) => {
  const c = config(t);
  fs.mkdirSync(c.skill, { recursive: true });
  fs.writeFileSync(path.join(c.skill, 'SKILL.md'), 'my own skill\n');
  fs.writeFileSync(path.join(c.skill, 'local.md'), 'my rules\n');
  // a source folder without the skill's files makes install fail after the move
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-report-nosrc-'));
  t.after(() => cleanup(empty));
  const r = installSkill(c.dir, empty);
  assert.equal(r.ok, false);
  assert.doesNotMatch(r.words, /were not touched/);
  assert.ok(r.words.includes(c.before), r.words);
  assert.match(r.words, /moved to/);
  assert.equal(read(path.join(c.before, 'SKILL.md')), 'my own skill\n');
  assert.equal(read(path.join(c.skill, 'local.md')), 'my rules\n');
  assert.match(r.words, /local\.md/);
  // the advice is to run it again, never to move the folder back over the half-done one
  assert.match(r.words, /run this again/);
  assert.doesNotMatch(r.words, /move .* back/);
  const again = c.run('install');
  assert.equal(again.status, 0, again.stderr);
  assert.ok(again.stdout.includes(c.before), again.stdout);
  assert.equal(read(path.join(c.skill, 'local.md')), 'my rules\n');
  assert.equal(read(path.join(c.before, 'SKILL.md')), 'my own skill\n');
  assert.notEqual(read(path.join(c.skill, 'SKILL.md')), 'my own skill\n');
});

const SKILL_SOURCE = path.join(REPO, 'hub', 'skills', 'hub-report');

test("a file of the hub's written just before a stop, but not yet recorded, is still the hub's: the rerun finishes", (t) => {
  const c = config(t);
  // the state a stop between a file and its record leaves: the owner's folder moved aside, local.md back, the
  // hub's SKILL.md written and no record
  fs.mkdirSync(c.before, { recursive: true });
  fs.writeFileSync(path.join(c.before, 'SKILL.md'), 'my own skill\n');
  fs.mkdirSync(c.skill, { recursive: true });
  fs.writeFileSync(path.join(c.skill, 'local.md'), 'my rules\n');
  fs.writeFileSync(path.join(c.skill, 'SKILL.md'), rendered('SKILL.md', read(path.join(SKILL_SOURCE, 'SKILL.md'))));
  const r = c.run('install');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(c.run('status').stdout, /current/);
  assert.equal(read(path.join(c.skill, 'local.md')), 'my rules\n');
  assert.equal(read(path.join(c.before, 'SKILL.md')), 'my own skill\n');
});

test('a local.md left in the moved folder by a stopped install is brought back by the next one', (t) => {
  const c = config(t);
  fs.mkdirSync(c.before, { recursive: true });
  fs.writeFileSync(path.join(c.before, 'SKILL.md'), 'my own skill\n');
  fs.writeFileSync(path.join(c.before, 'local.md'), 'my rules\n');
  const r = c.run('install');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(read(path.join(c.skill, 'local.md')), 'my rules\n');
  assert.match(r.stdout, /local\.md/);
});

test("a relative local.md link that cannot be made again says where the rules really are", (t) => {
  const c = config(t);
  fs.mkdirSync(c.skill, { recursive: true });
  fs.writeFileSync(path.join(c.skill, 'SKILL.md'), 'my own skill\n');
  fs.writeFileSync(path.join(c.skill, 'rules.md'), 'my rules\n');
  try { fs.symlinkSync('rules.md', path.join(c.skill, 'local.md')); } catch { t.skip('links cannot be made here'); return; }
  const real = fs.symlinkSync;
  fs.symlinkSync = () => { throw Object.assign(new Error('EPERM: not allowed'), { code: 'EPERM' }); };
  let r;
  try { r = installSkill(c.dir, SKILL_SOURCE); } finally { fs.symlinkSync = real; }
  assert.equal(r.ok, true, r.words);
  assert.ok(r.words.includes(path.join(fs.realpathSync.native(c.before), 'rules.md')), r.words);
  assert.match(r.words, /no longer reaches/);
});

test("an install that finds every file current but one unrecorded records it, so remove later takes it away", (t) => {
  const c = config(t);
  assert.equal(c.run('install').status, 0);
  const manifest = path.join(c.skill, '.hub-installed.json');
  const rec = JSON.parse(read(manifest));
  delete rec.files['check-report.mjs'];
  fs.writeFileSync(manifest, JSON.stringify(rec));
  assert.equal(c.run('install').status, 0);
  assert.ok(JSON.parse(read(manifest)).files['check-report.mjs']);
  assert.equal(c.run('remove').status, 0);
  assert.ok(!fs.existsSync(path.join(c.skill, 'check-report.mjs')));
});

/** Installs over an own folder whose local.md links by `text`, with links that cannot be made again. */
function relinkFails(t, c, text, files, mustReach = false) {
  fs.mkdirSync(c.skill, { recursive: true });
  fs.writeFileSync(path.join(c.skill, 'SKILL.md'), 'my own skill\n');
  for (const [f, body] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(c.skill, f)), { recursive: true }); fs.writeFileSync(path.join(c.skill, f), body); }
  try { fs.symlinkSync(text, path.join(c.skill, 'local.md')); } catch { return null; }
  // some systems (Windows) read ".." in a link by its text, so a link through a linked folder never reached its rules
  if (mustReach) { try { read(path.join(c.skill, 'local.md')); } catch { return null; } }
  const real = fs.symlinkSync;
  fs.symlinkSync = () => { throw Object.assign(new Error('EPERM: not allowed'), { code: 'EPERM' }); };
  try { return installSkill(c.dir, SKILL_SOURCE); } finally { fs.symlinkSync = real; }
}

test('a link that cannot be made again, to a file named "..rules.md" inside the folder, is said to no longer reach it', (t) => {
  const c = config(t);
  const r = relinkFails(t, c, '..rules.md', { '..rules.md': 'my rules\n' });
  if (!r) { t.skip('links cannot be made here'); return; }
  assert.match(r.words, /no longer reaches/);
  assert.ok(r.words.includes(path.join(fs.realpathSync.native(c.before), '..rules.md')), r.words);
});

test('a link that cannot be made again names its rules by its own text, never tidied (alias/../rules.md)', (t) => {
  const c = config(t);
  fs.mkdirSync(path.join(c.skill, 'elsewhere', 'inner'), { recursive: true });
  try { fs.symlinkSync(path.join('elsewhere', 'inner'), path.join(c.skill, 'alias'), 'dir'); } catch { t.skip('links cannot be made here'); return; }
  const text = `alias${path.sep}..${path.sep}rules.md`;
  const r = relinkFails(t, c, text, { [path.join('elsewhere', 'rules.md')]: 'my rules\n' }, true);
  if (!r) { t.skip('links cannot be made here'); return; }
  assert.match(r.words, /no longer reaches/);
  // named by where the system found it: through the linked folder, not the tidied text
  assert.ok(r.words.includes(path.join(fs.realpathSync.native(c.before), 'elsewhere', 'rules.md')), r.words);
});

test('a link that cannot be made again and still reaches the same file outside the folder says so', (t) => {
  const c = config(t);
  const shared = path.join(c.dir, 'shared');
  fs.mkdirSync(shared, { recursive: true });
  fs.writeFileSync(path.join(shared, 'rules.md'), 'my rules\n');
  const r = relinkFails(t, c, path.join('..', '..', 'shared', 'rules.md'), {});
  if (!r) { t.skip('links cannot be made here'); return; }
  assert.match(r.words, /still reaches/);
  assert.equal(read(path.join(c.skill, 'local.md')), 'my rules\n');
});

test("a link that cannot be made again and now lands on one of the hub's own files is never said to reach its rules, nor to be copied into", (t) => {
  const c = config(t);
  const r = relinkFails(t, c, 'SKILL.md', {});
  if (!r) { t.skip('links cannot be made here'); return; }
  assert.doesNotMatch(r.words, /still reaches/);
  assert.doesNotMatch(r.words, /Copy them into/);
  assert.match(r.words, /replace the link/);
});

test('a .before-hub that is a link is never reached through by a later install', (t) => {
  const c = config(t);
  const elsewhere = path.join(c.dir, 'elsewhere');
  fs.mkdirSync(elsewhere, { recursive: true });
  fs.writeFileSync(path.join(elsewhere, 'local.md'), 'not for the skill\n');
  fs.mkdirSync(path.dirname(c.before), { recursive: true });
  try { fs.symlinkSync(elsewhere, c.before, 'dir'); } catch { t.skip('links cannot be made here'); return; }
  assert.equal(c.run('install').status, 0);
  assert.equal(read(path.join(elsewhere, 'local.md')), 'not for the skill\n');
  assert.ok(!fs.existsSync(path.join(c.skill, 'local.md')));
});

test("remove takes away a file of the hub's that a stopped install wrote but never recorded", (t) => {
  const c = config(t);
  fs.mkdirSync(c.skill, { recursive: true });
  fs.writeFileSync(path.join(c.skill, 'SKILL.md'), rendered('SKILL.md', read(path.join(SKILL_SOURCE, 'SKILL.md'))));
  const r = c.run('remove');
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /not installed/);
  assert.ok(!fs.existsSync(path.join(c.skill, 'SKILL.md')));
});

test('a failure after the link warning keeps the warning in its words', (t) => {
  const c = config(t);
  fs.mkdirSync(c.skill, { recursive: true });
  fs.writeFileSync(path.join(c.skill, 'SKILL.md'), 'my own skill\n');
  fs.writeFileSync(path.join(c.skill, 'rules.md'), 'my rules\n');
  try { fs.symlinkSync('rules.md', path.join(c.skill, 'local.md')); } catch { t.skip('links cannot be made here'); return; }
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-report-nosrc-'));
  t.after(() => cleanup(empty));
  const real = fs.symlinkSync;
  fs.symlinkSync = () => { throw Object.assign(new Error('EPERM: not allowed'), { code: 'EPERM' }); };
  let r;
  try { r = installSkill(c.dir, empty); } finally { fs.symlinkSync = real; }
  assert.equal(r.ok, false);
  assert.match(r.words, /no longer reaches your rules/);
  assert.equal(r.words.split('moved to ').length - 1, 1, r.words);
  assert.doesNotMatch(r.words, /stays beside the skill/);
});

test("install keeps the owner's moved folder out of the skills folder, so Claude Code never loads it as a second skill", (t) => {
  const c = config(t);
  fs.mkdirSync(c.skill, { recursive: true });
  fs.writeFileSync(path.join(c.skill, 'SKILL.md'), 'my own skill\n');
  assert.equal(c.run('install').status, 0);
  const skills = path.join(c.dir, 'skills');
  const loaded = fs.readdirSync(skills).filter((f) => fs.existsSync(path.join(skills, f, 'SKILL.md')));
  assert.deepEqual(loaded, ['hub-report']);
  assert.equal(read(path.join(c.before, 'SKILL.md')), 'my own skill\n');
});

test('a moved folder left inside the skills folder by an earlier install is named by status and moved out by install', (t) => {
  const c = config(t);
  assert.equal(c.run('install').status, 0);
  fs.mkdirSync(c.oldBefore, { recursive: true });
  fs.writeFileSync(path.join(c.oldBefore, 'SKILL.md'), 'my own skill\n');
  assert.match(c.run('status').stdout, /second skill/);
  const r = c.run('install');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(c.oldBefore));
  assert.equal(read(path.join(c.before, 'SKILL.md')), 'my own skill\n');
  assert.ok(r.stdout.includes(c.before), r.stdout);
  assert.doesNotMatch(c.run('status').stdout, /second skill/);
});

test('with a moved folder in both places, install moves neither and says so', (t) => {
  const c = config(t);
  for (const d of [c.before, c.oldBefore]) { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'SKILL.md'), `${d}\n`); }
  const r = c.run('install');
  assert.equal(read(path.join(c.oldBefore, 'SKILL.md')), `${c.oldBefore}\n`);
  assert.equal(read(path.join(c.before, 'SKILL.md')), `${c.before}\n`);
  assert.match(r.stdout + r.stderr, /second skill/);
});

test('a relative local.md link to a file outside the folder still reaches it after the folder is moved aside', (t) => {
  const c = config(t);
  fs.mkdirSync(path.join(c.dir, 'shared'), { recursive: true });
  fs.writeFileSync(path.join(c.dir, 'shared', 'rules.md'), 'my rules\n');
  fs.mkdirSync(c.skill, { recursive: true });
  fs.writeFileSync(path.join(c.skill, 'SKILL.md'), 'my own skill\n');
  try { fs.symlinkSync(path.join('..', '..', 'shared', 'rules.md'), path.join(c.skill, 'local.md')); } catch { t.skip('links cannot be made here'); return; }
  const r = c.run('install');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(read(path.join(c.skill, 'local.md')), 'my rules\n');
});

/** The layout an install before the fix left: the hub's skill, the owner's moved folder inside skills/, and a
 * local.md link through it, as `text`. */
function oldLayout(t, c, text, files = {}) {
  assert.equal(c.run('install').status, 0);
  fs.mkdirSync(c.oldBefore, { recursive: true });
  fs.writeFileSync(path.join(c.oldBefore, 'SKILL.md'), 'my own skill\n');
  for (const [f, body] of Object.entries(files)) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); }
  try { fs.symlinkSync(text, path.join(c.skill, 'local.md')); } catch { return false; }
  return read(path.join(c.skill, 'local.md')) === 'my rules\n';
}

test("moving an earlier install's folder out of skills/ keeps a local.md link into it reaching its rules", (t) => {
  const c = config(t);
  if (!oldLayout(t, c, path.join('..', 'hub-report.before-hub', 'rules.md'), { [path.join(c.oldBefore, 'rules.md')]: 'my rules\n' })) { t.skip('links cannot be made here'); return; }
  const r = c.run('install');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(c.oldBefore));
  assert.equal(read(path.join(c.skill, 'local.md')), 'my rules\n');
});

test("moving an earlier install's folder out of skills/ keeps a local.md link through it to a file outside reaching it", (t) => {
  const c = config(t);
  const text = `..${path.sep}hub-report.before-hub${path.sep}..${path.sep}..${path.sep}shared${path.sep}rules.md`;
  if (!oldLayout(t, c, text, { [path.join(c.dir, 'shared', 'rules.md')]: 'my rules\n' })) { t.skip('links cannot be made here, or ".." is read by its text'); return; }
  const r = c.run('install');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(read(path.join(c.skill, 'local.md')), 'my rules\n');
});

test('a local.md link through a linked folder inside the moved folder to a file outside still reaches it', (t) => {
  const c = config(t);
  fs.mkdirSync(path.join(c.dir, 'shared'), { recursive: true });
  fs.writeFileSync(path.join(c.dir, 'shared', 'rules.md'), 'my rules\n');
  fs.mkdirSync(c.skill, { recursive: true });
  fs.writeFileSync(path.join(c.skill, 'SKILL.md'), 'my own skill\n');
  try {
    fs.symlinkSync(path.join('..', '..', 'shared'), path.join(c.skill, 'alias'), 'dir');
    fs.symlinkSync(path.join('alias', 'rules.md'), path.join(c.skill, 'local.md'));
  } catch { t.skip('links cannot be made here'); return; }
  const r = c.run('install');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(read(path.join(c.skill, 'local.md')), 'my rules\n');
});

test('a local.md link to a file outside, left in the moved folder by a stopped install, is brought back reaching it', (t) => {
  const c = config(t);
  fs.mkdirSync(path.join(c.dir, 'shared'), { recursive: true });
  fs.writeFileSync(path.join(c.dir, 'shared', 'rules.md'), 'my rules\n');
  fs.mkdirSync(c.before, { recursive: true });
  fs.writeFileSync(path.join(c.before, 'SKILL.md'), 'my own skill\n');
  // written for the skill folder's place, two folders down from the config folder
  try { fs.symlinkSync(path.join('..', '..', 'shared', 'rules.md'), path.join(c.before, 'local.md')); } catch { t.skip('links cannot be made here'); return; }
  const r = c.run('install');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(read(path.join(c.skill, 'local.md')), 'my rules\n');
});

test("with an earlier install's folder in skills/ and a folder of the owner's in the skill's place, install changes nothing and names both", (t) => {
  const c = config(t);
  fs.mkdirSync(c.skill, { recursive: true });
  fs.writeFileSync(path.join(c.skill, 'SKILL.md'), 'my own skill\n');
  fs.mkdirSync(c.oldBefore, { recursive: true });
  fs.writeFileSync(path.join(c.oldBefore, 'SKILL.md'), 'older skill\n');
  const r = c.run('install');
  assert.notEqual(r.status, 0);
  assert.equal(read(path.join(c.oldBefore, 'SKILL.md')), 'older skill\n');
  assert.equal(read(path.join(c.skill, 'SKILL.md')), 'my own skill\n');
  assert.ok(!fs.existsSync(c.before));
  assert.ok((r.stdout + r.stderr).includes(c.oldBefore), r.stdout + r.stderr);
});

test("status with a moved folder in both places does not promise that install moves it, and a move is said once", (t) => {
  const c = config(t);
  assert.equal(c.run('install').status, 0);
  for (const d of [c.before, c.oldBefore]) { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'SKILL.md'), 'x\n'); }
  assert.doesNotMatch(c.run('status').stdout, /run install to move it/);
  fs.rmSync(c.before, { recursive: true });
  fs.rmSync(c.skill, { recursive: true });
  const r = c.run('install');
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /is still in/);
});

test("status never promises install moves a stray when install would refuse: an owner's folder in the skill's place, or a link at the backup's place", (t) => {
  const c = config(t);
  fs.mkdirSync(c.skill, { recursive: true });
  fs.writeFileSync(path.join(c.skill, 'SKILL.md'), 'my own skill\n');
  fs.mkdirSync(c.oldBefore, { recursive: true });
  fs.writeFileSync(path.join(c.oldBefore, 'SKILL.md'), 'older\n');
  let out = c.run('status').stdout;
  assert.match(out, /second skill/);
  assert.doesNotMatch(out, /run install to move it/);
  assert.ok(out.includes(c.before), out);
  fs.rmSync(c.skill, { recursive: true });
  assert.equal(c.run('install').status, 0);
  fs.rmSync(c.before, { recursive: true });
  fs.mkdirSync(c.oldBefore, { recursive: true });
  fs.writeFileSync(path.join(c.oldBefore, 'SKILL.md'), 'older\n');
  try { fs.symlinkSync(path.join(c.dir, 'nowhere'), c.before); } catch { t.skip('links cannot be made here'); return; }
  out = c.run('status').stdout;
  assert.match(out, /second skill/);
  assert.doesNotMatch(out, /run install to move it/);
});

test("status never promises install moves a stray when the skill's folder is a link or not a folder, which install leaves alone", (t) => {
  const c = config(t);
  fs.mkdirSync(c.oldBefore, { recursive: true });
  fs.writeFileSync(path.join(c.oldBefore, 'SKILL.md'), 'older\n');
  fs.writeFileSync(c.skill, 'not a folder\n');
  let out = c.run('status').stdout;
  assert.match(out, /second skill/);
  assert.doesNotMatch(out, /run install to move it/);
  fs.rmSync(c.skill);
  const elsewhere = path.join(c.dir, 'elsewhere');
  fs.mkdirSync(elsewhere);
  try { fs.symlinkSync(elsewhere, c.skill, 'dir'); } catch { t.skip('links cannot be made here'); return; }
  out = c.run('status').stdout;
  assert.doesNotMatch(out, /run install to move it/);
});
