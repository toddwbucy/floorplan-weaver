// A tripwire for what the plugin can do on someone's computer. docs/is-it-safe.md promises: no hooks, no
// MCP servers, no dependencies or install steps, nothing downloaded or run from the internet, no outbound
// network call, a fixed list of programs it runs, and vendored files that match their
// published versions. These tests fail if any of that changes, so a change like that can't slip in unnoticed,
// in a pull request or anywhere else. If a change is intended, update this file and docs/is-it-safe.md together.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { REPO, SKILL } from './helpers.mjs';

/** Relative paths of every file under dir, with forward slashes, leaving out git's own folder and installs. */
const allFiles = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile())
  .map((e) => path.relative(dir, path.join(e.parentPath ?? e.path, e.name)).replace(/\\/g, '/'))
  .filter((f) => !/^(\.git|node_modules)\//.test(f));
const UPDATE = 'If this is intended, update tests/supply-chain.test.mjs and docs/is-it-safe.md together.';
const HUB = path.join(REPO, 'hub');
const rel = (f) => (f.startsWith(HUB + path.sep) ? 'hub/' + path.relative(HUB, f) : path.relative(SKILL, f)).replace(/\\/g, '/');
const read = (f) => fs.readFileSync(f, 'utf8');
const json = (p) => JSON.parse(read(path.join(REPO, p)));
const sha256 = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

const shipped = allFiles(SKILL).map((f) => path.join(SKILL, f));
const isVendor = (f) => rel(f).startsWith('assets/vendor/');
// the code that runs: scripts, the map's server, the page and its add-ons (not the vendored layout engine)
const hubFiles = fs.existsSync(HUB) ? allFiles(HUB).map((f) => path.join(HUB, f)) : [];
const code = [...shipped, ...hubFiles].filter((f) => /\.(mjs|js|html)$/.test(f) && !isVendor(f));
/** Every match of `re` in the shipped code, as { file, text, line }, skipping comment lines. */
function find(re) {
  const out = [];
  for (const f of code) {
    read(f).split('\n').forEach((line, i) => {
      const t = line.trim();
      if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return;
      for (const m of line.matchAll(new RegExp(re, 'g'))) out.push({ file: rel(f), text: m[0], line: i + 1, m });
    });
  }
  return out;
}

test('the plugin is only a skill: no hooks, MCP servers or commands that run on their own', () => {
  // .claude/ is the maintainer's own local settings, ignored by git
  const all = allFiles(REPO).filter((f) => !f.startsWith('.claude/'));
  assert.deepEqual(all.filter((f) => /(^|\/)(hooks\.json|\.mcp\.json|\.lsp\.json)$/.test(f) || /(^|\/)hooks\//.test(f)), [], `no hooks or MCP/LSP servers. ${UPDATE}`);
  // documentationUrl, privacyPolicyUrl and supportUrl are only links, shown on the Claude plugin directory listing
  assert.deepEqual(Object.keys(json('.claude-plugin/plugin.json')).sort(), ['author', 'description', 'documentationUrl', 'homepage', 'keywords', 'license', 'name', 'privacyPolicyUrl', 'repository', 'supportUrl', 'version'], `Claude Code manifest: nothing beyond the skill. ${UPDATE}`);
  assert.deepEqual(Object.keys(json('.codex-plugin/plugin.json')).sort(), ['author', 'description', 'homepage', 'interface', 'keywords', 'license', 'name', 'repository', 'requires_local_executor', 'skills', 'version'], `Codex manifest: nothing beyond the skill. ${UPDATE}`);
  assert.equal(json('.codex-plugin/plugin.json').skills, './skills/');
  // both marketplaces install from this repo itself, never from somewhere else
  assert.deepEqual(json('.claude-plugin/marketplace.json').plugins.map((p) => p.source), ['./']);
  for (const p of json('.agents/plugins/marketplace.json').plugins) assert.equal(typeof p.source === 'string' ? p.source : p.source?.path, './', `Codex marketplace source. ${UPDATE}`);
});

test('nothing to install: no dependencies and no install scripts', () => {
  const pkg = json('package.json');
  for (const k of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'bundledDependencies']) assert.equal(pkg[k], undefined, `package.json ${k}. ${UPDATE}`);
  assert.deepEqual(pkg.scripts, { test: 'node --test' }, `package.json scripts: only the tests. ${UPDATE}`);
  assert.ok(!allFiles(REPO).some((f) => /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(f)), 'no lockfile, because nothing is installed');
});

test('the only commands pre-approved are the skill’s own scripts, and that list is fixed', () => {
  const front = /^---\n([\s\S]*?)\n---/.exec(read(path.join(SKILL, 'SKILL.md')).replace(/\r\n/g, '\n'))[1];
  // each script runs without a prompt while the skill is in use, so adding one is a deliberate change
  const SCRIPTS = ['build.mjs', 'describe.mjs', 'open.mjs', 'plan.mjs', 'recent.mjs', 'refresh.mjs', 'scan.mjs', 'status.mjs'];
  const granted = /^allowed-tools:\n((?: {2}- .*\n?)+)/m.exec(front + '\n')?.[1].trim().split('\n').map((l) => l.replace(/^\s*- /, '').trim());
  assert.deepEqual(granted, SCRIPTS.map((s) => `Bash(node \${CLAUDE_SKILL_DIR}/scripts/${s} *)`), `SKILL.md allowed-tools: exactly the skill's own scripts. ${UPDATE}`);
  const scripts = fs.readdirSync(path.join(SKILL, 'scripts')).filter((n) => !fs.statSync(path.join(SKILL, 'scripts', n)).isDirectory()).sort();
  assert.deepEqual(scripts, SCRIPTS, `scripts/ list. ${UPDATE}`);
});

test('it never reaches the internet: every request goes to the map\'s own local server', () => {
  // no network modules except the map's own local server
  const netImports = find(/from\s+['"](?:node:)?(https?|http2|net|tls|dgram|dns|undici)['"]|require\(\s*['"](?:node:)?(https?|http2|net|tls|dgram|dns|undici)['"]\s*\)/);
  // the map's server, and the hub's: its server, the module that forwards to each project's map server, and the one
  // that serves a report's page to Chromium for its PDF
  assert.deepEqual(netImports.map((x) => `${x.file}: ${x.text}`).sort(), [`assets/serve.mjs: from 'node:http'`, `hub/lib/maps.mjs: from 'node:http'`, `hub/lib/pdf.mjs: from 'node:http'`, `hub/server.mjs: from 'node:http'`], `network modules. ${UPDATE}`);
  // the servers listen on this machine only
  assert.match(read(path.join(SKILL, 'assets', 'serve.mjs')), /server\.listen\(port, '127\.0\.0\.1'\);/);
  assert.doesNotMatch(read(path.join(SKILL, 'assets', 'serve.mjs')), /\.listen\([^)]*(0\.0\.0\.0|::)/);
  assert.match(read(path.join(HUB, 'server.mjs')), /server\.listen\(port, '127\.0\.0\.1'\);/);
  for (const f of ['server.mjs', path.join('lib', 'maps.mjs'), path.join('lib', 'pdf.mjs')]) {
    const src = read(path.join(HUB, f));
    assert.doesNotMatch(src, /0\.0\.0\.0|['"`]::['"`]|\[::\]/, `hub/${f} never listens on every address`);
    // every .listen( names 127.0.0.1
    for (const m of src.matchAll(/\.listen\(([^)]*)\)/g)) assert.match(m[1], /'127\.0\.0\.1'/, `hub/${f}: ${m[0]}`);
  }

  // every request: to the map's own server
  const LOCAL = /^(['"`]\/|s\.url \+|API(?: \+)?$|API \+|(?:SC|Floorplan)\.api \+)/;
  const calls = find(/\bfetch\(\s*([^,)]+)/).map((x) => ({ ...x, arg: x.m[1].trim() }));
  const outside = calls.filter((c) => !LOCAL.test(c.arg));
  assert.deepEqual(outside.map((c) => `${c.file}: fetch(${c.arg}`), [], `requests that leave this computer. ${UPDATE}`);
  // the hub-report checker names these only to find them in a report it reads; it imports node:fs and node:url and
  // nothing else, so it can reach no server itself
  const CHECKER = 'hub/skills/hub-report/check-report.mjs';
  assert.deepEqual([...read(path.join(REPO, CHECKER)).matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]).sort(), ['node:fs', 'node:url'], `${CHECKER} imports. ${UPDATE}`);
  assert.deepEqual(find(/\b(WebSocket|XMLHttpRequest|sendBeacon|importScripts)\b/).filter((x) => x.file !== CHECKER).map((x) => `${x.file}: ${x.text}`), [], `other ways to reach a server. ${UPDATE}`);
  assert.deepEqual(find(/new EventSource\(\s*(?!['"`]\/|API \+)/).map((x) => `${x.file}:${x.line}`), [], 'live reload only from the local server');

  // the map page loads nothing from the internet: layout engine and fonts are built in
  const page = read(path.join(SKILL, 'assets', 'viewer.html'));
  assert.doesNotMatch(page, /<script[^>]*\ssrc=/i, 'no external scripts');
  assert.doesNotMatch(page, /<link[^>]*href=["']https?:/i, 'no external stylesheets or fonts');
  assert.doesNotMatch(page, /url\(\s*["']?https?:/i, 'no external images or fonts in CSS');
});

test('it runs a fixed list of programs, and never through a shell', () => {
  const importers = find(/from\s+['"](?:node:)?child_process['"]/).map((x) => x.file).sort();
  assert.deepEqual(importers, ['assets/serve.mjs', 'hub/lib/github.mjs', 'hub/lib/maps.mjs', 'hub/lib/pdf.mjs', 'hub/lib/programs.mjs', 'hub/lib/projects.mjs', 'hub/server.mjs', 'scripts/lib/common.mjs', 'scripts/open.mjs', 'scripts/refresh.mjs'], `files that start programs. ${UPDATE}`);
  // only spawn and execFileSync, which take a program and its arguments (regex .exec() is text matching)
  const names = find(/import\s*\{([^}]*)\}\s*from\s+['"](?:node:)?child_process['"]/).flatMap((x) => x.m[1].split(',').map((n) => n.trim()));
  assert.deepEqual([...new Set(names)].sort(), ['execFileSync', 'spawn'], `child_process functions used. ${UPDATE}`);
  assert.deepEqual(find(/(?<![.\w])(exec|execSync|fork|spawnSync|execFile)\(/).map((x) => `${x.file}:${x.line} ${x.text}`), [], `other ways to start programs. ${UPDATE}`);
  assert.deepEqual(find(/shell:\s*true/).map((x) => `${x.file}:${x.line}`), [], 'never through a shell');
  // what each call starts: where/which, Node running the skill's own scripts (and the hub's map servers),
  // git, the system's "open this address in the browser" command, and the hub's fixed programs (hub/lib/programs.mjs)
  const ALLOWED = new Set([
    "process.platform === 'win32' ? 'where' : 'which'",
    'process.execPath',
    'node',
    "'git'",
    'opener[0]',
    'cmd',
  ]);
  const starts = find(/\b(spawn|execFileSync)\(\s*([^,]+),/).map((x) => ({ ...x, prog: x.m[2].trim() }));
  assert.ok(starts.length >= 7, 'found the calls');
  const HUB_PROGRAM = /^PROGRAMS\.(gh|git|chromium)$/;
  assert.deepEqual(starts.filter((s) => !ALLOWED.has(s.prog) && !(s.file.startsWith('hub/') && HUB_PROGRAM.test(s.prog))).map((s) => `${s.file}:${s.line} ${s.prog}`), [], `programs started. ${UPDATE}`);
  // the hub's programs are the three named in programs.mjs, each overridable only by its own FLOORPLAN_ setting; tmux is not one
  const programs = read(path.join(HUB, 'lib', 'programs.mjs'));
  assert.deepEqual([...programs.matchAll(/^\s+(\w+): 'FLOORPLAN_(\w+)',$/gm)].map((m) => [m[1], m[2]]), [['gh', 'GH'], ['git', 'GIT'], ['chromium', 'CHROMIUM']], `hub programs. ${UPDATE}`);
  assert.deepEqual(find(/\btmux\b/i).map((x) => `${x.file}:${x.line}`), [], `nothing in the hub runs or names tmux. ${UPDATE}`);
  const uses = (prog) => [...new Set(find(new RegExp(`\\bPROGRAMS\\.${prog}\\b`)).map((x) => x.file))].sort();
  assert.deepEqual(find(/\bPROGRAMS\s*\[/).map((x) => `${x.file}:${x.line}`), [], `the hub's programs are named, never looked up by a computed key. ${UPDATE}`);
  // the hub starts no Claude Code and no terminal: the owner runs Claude Code himself, paired through hub/pair.mjs
  assert.deepEqual(find(/\bPROGRAMS\.(claude|alacritty)\b/).map((x) => `${x.file}:${x.line}`), [], `the hub starts no claude and no terminal. ${UPDATE}`);
  assert.doesNotMatch(read(path.join(HUB, 'pair.mjs')), /child_process/, `pair.mjs starts no program. ${UPDATE}`);
  // git in the hub: only to read a repository's GitHub name, from the module that makes new projects
  assert.deepEqual(uses('git'), ['hub/lib/projects.mjs'], `git is started only from hub/lib/projects.mjs. ${UPDATE}`);
  assert.deepEqual(starts.filter((s) => s.file.startsWith('hub/') && s.prog === "'git'").map((s) => `${s.file}:${s.line}`), [], `the hub's git is the one in programs.mjs. ${UPDATE}`);
  const gitCalls = starts.filter((s) => s.prog === 'PROGRAMS.git');
  assert.equal(gitCalls.length, 1, `one git call in the hub. ${UPDATE}`);
  for (const c of gitCalls) assert.match(read(path.join(HUB, c.file.slice('hub/'.length))).split('\n')[c.line - 1], /execFileSync\(PROGRAMS\.git, \['-C', \w+, 'remote', 'get-url', 'origin'\],/, `git only reads the origin's address. ${UPDATE}`);
  // gh in the hub: only from the module that reads pull requests, once, and only for commands that read
  assert.deepEqual(uses('gh'), ['hub/lib/github.mjs'], `gh is started only from hub/lib/github.mjs. ${UPDATE}`);
  const ghCalls = starts.filter((s) => s.prog === 'PROGRAMS.gh');
  assert.equal(ghCalls.length, 1, `one gh call in the hub. ${UPDATE}`);
  const github = read(path.join(HUB, 'lib', 'github.mjs'));
  assert.match(github.split('\n')[ghCalls[0].line - 1], /spawn\(PROGRAMS\.gh, args, \{/, `gh gets the checked argument list. ${UPDATE}`);
  assert.match(github, /^const READ_ONLY = \[\['pr', 'list'\], \['pr', 'view'\], \['auth', 'status'\]\];$/m, `gh's commands: pr list, pr view, auth status. ${UPDATE}`);
  assert.match(github, /if \(!Array\.isArray\(args\) \|\| args\.some\(\(x\) => typeof x !== 'string'\) \|\| !\(READ_ONLY\.some\(\(\[a, b\]\) => args\[0\] === a && args\[1\] === b\) \|\| isCommentsRead\(args\)\)\)/, `gh's arguments are checked against the read-only commands before it starts. ${UPDATE}`);
  // the one gh api call (step t55, the owner's pick c-mxjgbgyo): a pull request's line comments, a GET with no fields
  // and the hub's own filter, every argument fixed but the checked owner/name and number
  assert.match(github, /if \(args\.length !== 5 \|\| args\[0\] !== 'api' \|\| args\[2\] !== '--paginate' \|\| args\[3\] !== '--jq' \|\| args\[4\] !== CR_COMMENTS_JQ\) return false;/, `gh api: only the line comments read. ${UPDATE}`);
  assert.match(github, /const m = \/\^repos\\\/\(\[\^\/\]\+\\\/\[\^\/\]\+\)\\\/pulls\\\/\(\[1-9\]\\d\{0,9\}\)\\\/comments\$\/\.exec\(args\[1\]\);\n  return !!m && isRepoName\(m\[1\]\);/, `gh api: only repos/<owner>/<name>/pulls/<n>/comments. ${UPDATE}`);
  const ghRuns = [...github.matchAll(/\brunGh\(\s*\[([^\]]*)/g)].map((m) => m[1].split(',').slice(0, 2).map((x) => x.trim()).join(' '));
  assert.ok(ghRuns.length >= 1, 'found the gh commands');
  for (const r of ghRuns) assert.ok(["'pr' 'list'", "'pr' 'view'", "'auth' 'status'", "'api' `repos/${name}/pulls/${n}/comments`"].includes(r), `gh ${r}: only pr list, pr view, auth status or the line comments read. ${UPDATE}`);
  // Chromium in the hub (step t64, the owner's pick c-mxz23kza): only from the module that prints a report as a PDF,
  // once, headless, in a throwaway profile, kept off the network, the page given as a file
  assert.deepEqual(uses('chromium'), ['hub/lib/pdf.mjs'], `Chromium is started only from hub/lib/pdf.mjs. ${UPDATE}`);
  const chromiumCalls = starts.filter((s) => s.prog === 'PROGRAMS.chromium');
  assert.equal(chromiumCalls.length, 1, `one Chromium call in the hub. ${UPDATE}`);
  const pdf = read(path.join(HUB, 'lib', 'pdf.mjs'));
  assert.match(pdf.split('\n')[chromiumCalls[0].line - 1], /spawn\(PROGRAMS\.chromium, argsFor\(work, port, page\), \{ stdio: 'ignore', windowsHide: true, detached: posix \}\)/, `Chromium gets the fixed argument list. ${UPDATE}`);
  for (const a of ["'--headless'", "`--user-data-dir=${path.join(work, 'profile')}`", "`--proxy-server=127.0.0.1:${port}`", "`--proxy-bypass-list=<-loopback>;127.0.0.1:${port}`", "'--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'", "'--force-webrtc-ip-handling-policy=disable_non_proxied_udp'", "'--disable-extensions'", "'--disable-background-networking'", "'--disable-component-update'"]) {
    assert.ok(pdf.includes(a), `Chromium is given ${a}. ${UPDATE}`);
  }
  // never a file: the page comes from the print's own server, which answers that one page under the hub's policy
  const pdfCode = pdf.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*\*)/.test(l)).join('\n');
  assert.doesNotMatch(pdfCode, /file:|pathToFileURL/, `Chromium never opens a file. ${UPDATE}`);
  assert.match(pdf, /resolve\(\{ server, port, page: `http:\/\/127\.0\.0\.1:\$\{port\}\$\{name\}` \}\);/, `Chromium opens only the print's own page. ${UPDATE}`);
  assert.match(pdf, /'Content-Security-Policy': policy,/, `the page is served under the hub's policy. ${UPDATE}`);
  // the hub starts each map server with Node and the map's own server from this clone
  assert.match(read(path.join(HUB, 'lib', 'maps.mjs')), /spawn\(process\.execPath, \[SERVE, /);
  assert.match(read(path.join(SKILL, 'scripts', 'refresh.mjs')), /const node = process\.execPath;/);
  // the browser openers open the map's local address and nothing else
  const openers = /\? \['cmd', \['\/c', 'start', '', u\]\] : process\.platform === 'darwin' \? \['open', \[u\]\] : \['xdg-open', \[u\]\]/;
  assert.match(read(path.join(SKILL, 'assets', 'serve.mjs')), openers);
  assert.match(read(path.join(SKILL, 'scripts', 'open.mjs')), openers);
  assert.match(read(path.join(HUB, 'server.mjs')), openers);
});

test('no Ask bar, no waitlist, no account email', () => {
  // '-p' is claude's mode without a terminal: nothing here runs it
  for (const f of code) assert.doesNotMatch(read(f), /WAITLIST_URL|joinWaitlist|floorplan-waitlist|\/api\/cloud|claude-email|\/api\/ask|ask-form|codex exec|'-p'/i, rel(f));
  assert.ok(!fs.existsSync(path.join(SKILL, 'assets', 'ui', '50-cloud.js')));
});

test('the hub\'s chat, its conversation reader and the terminal mirror are gone', () => {
  for (const f of ['hub/lib/chat.mjs', 'hub/lib/transcript.mjs', 'hub/lib/engines.mjs', 'hub/lib/sessions.mjs', 'hub/lib/mirror.mjs', 'skills/floorplan/assets/ui/76-hub-terminal.js', 'skills/floorplan/assets/ui/77-hub-session.js', 'skills/floorplan/assets/ui/77-hub-chat.js']) assert.ok(!fs.existsSync(path.join(REPO, f)), f);
});

test('no code is downloaded, decoded or built from text at run time', () => {
  assert.deepEqual(find(/(?<![.\w])eval\(/).map((x) => `${x.file}:${x.line}`), [], `eval. ${UPDATE}`);
  // the hub reads the map's own query code from this clone (never from anywhere else) to look up card references
  assert.deepEqual(find(/new Function\(/).map((x) => x.file), ['hub/lib/maplookup.mjs'], `new Function. ${UPDATE}`);
  assert.match(read(path.join(REPO, 'hub', 'lib', 'maplookup.mjs')), /path\.join\(REPO, 'skills', 'floorplan', 'assets', 'graph-query\.js'\)/, `maplookup reads the query code from this clone. ${UPDATE}`);
  assert.deepEqual(find(/\bimport\s*\(/).map((x) => `${x.file}:${x.line}`), [], `dynamic import. ${UPDATE}`);
  assert.deepEqual(find(/from\s+['"](?:node:)?(vm|worker_threads|inspector|wasi)['"]|new Worker\(|WebAssembly\./).map((x) => `${x.file}: ${x.text}`), [], `other ways to run code. ${UPDATE}`);
  // decoding base64: only Health reading the middle of a token it found, to tell what kind of token it is
  assert.deepEqual(find(/\batob\(|['"]base64['"]\s*\)/).filter((x) => x.file !== 'scripts/lib/page.mjs').map((x) => x.file), ['scripts/lib/health.mjs'], `base64 decoding. ${UPDATE}`);
  // no long opaque strings that could hide a payload (the page inlines the logo and fonts from files, scripts/lib/page.mjs)
  assert.deepEqual(find(/[A-Za-z0-9+/=]{160,}/).map((x) => `${x.file}:${x.line}`), [], 'long encoded strings');
});

test('every shipped file is source, text or a known kind of image or font', () => {
  const kinds = new Set(shipped.map((f) => path.extname(f).toLowerCase()));
  assert.deepEqual([...kinds].sort(), ['.html', '.js', '.json', '.md', '.mjs', '.png', '.txt', '.woff2', '.yaml'].filter((k) => kinds.has(k)), 'kinds of file');
  for (const k of kinds) assert.ok(['.html', '.js', '.json', '.md', '.mjs', '.png', '.txt', '.woff2', '.yaml'].includes(k), `unexpected kind of file: ${k}. ${UPDATE}`);
});

test('vendored files are unchanged: the layout engine matches elkjs 0.9.3 on npm byte for byte', () => {
  const VENDOR = {
    // npm: elkjs@0.9.3, package/lib/elk.bundled.js
    'elk.bundled.js': 'b0745abd7f23cd91690a1587e377edbe19fd7233c783300290936720546216d4',
    'elkjs-LICENSE.md': null,
    // Atkinson Hyperlegible Next and Mono (SIL Open Font License), from the design system
    'fonts/atkinson-hyperlegible-mono-LICENSE.txt': '05327050630a640eb824c8fcb7de8b2e605600d8863e4f531ca7c348239916c6',
    'fonts/atkinson-hyperlegible-mono-latin-ext-wght-normal.woff2': '3fa1fa7e990377c87018d62f356cc42b8db39fd88cee5724431e9f0d63b7f32f',
    'fonts/atkinson-hyperlegible-mono-latin-wght-normal.woff2': '2706b1ee4f452e744ea91f7e4908cbde9c5d35521bf5ffffc71a382a2de89613',
    'fonts/atkinson-hyperlegible-next-LICENSE.txt': '474a034e99845062f661855caaa505880d0e9009deddc2727a92795eab374955',
    'fonts/atkinson-hyperlegible-next-latin-ext-wght-normal.woff2': '7dae0c6c66af1aec82e096186aeb1f0e6fa36ab8061ed65422f2b7daf4dd93f3',
    'fonts/atkinson-hyperlegible-next-latin-wght-normal.woff2': '18b2a1a39a2fa298b0ba5390aca68462669826c90925656f1c1f6796e0e1bbaf',
  };
  const dir = path.join(SKILL, 'assets', 'vendor');
  assert.deepEqual(allFiles(dir).sort(), Object.keys(VENDOR).sort(), `vendored files. ${UPDATE}`);
  for (const [f, hash] of Object.entries(VENDOR)) if (hash) assert.equal(sha256(path.join(dir, f)), hash, `${f} changed. ${UPDATE}`);
});

test('checksums tell an exact copy of a release from a changed one', async () => {
  const { execFileSync } = await import('node:child_process');
  const os = await import('node:os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'floorplan-checksums-'));
  // fingerprints of this checkout (CHECKSUMS.txt itself is the last release's, so it's left alone)
  const list = path.join(tmp, 'list.txt'), copy = path.join(tmp, 'copy');
  const tool = (...args) => execFileSync(process.execPath, [path.join(REPO, 'tools', 'checksums.mjs'), ...args, '--list', list], { encoding: 'utf8' });
  const run = (dir) => { try { return { ok: true, out: tool('--check', dir) }; } catch (e) { return { ok: false, out: String(e.stdout) }; } };
  try {
    tool();
    // an exact copy of every file it lists
    const listed = read(list).split('\n').filter((l) => /^[0-9a-f]{64}  /.test(l)).map((l) => l.slice(66));
    for (const f of listed) { fs.mkdirSync(path.dirname(path.join(copy, f)), { recursive: true }); fs.copyFileSync(path.join(REPO, f), path.join(copy, f)); }
    const same = run(copy);
    assert.ok(same.ok, same.out);
    assert.match(same.out, /all \d+ files are identical/);
    fs.appendFileSync(path.join(copy, 'skills', 'floorplan', 'scripts', 'build.mjs'), '\n// changed\n');
    fs.writeFileSync(path.join(copy, 'skills', 'floorplan', 'scripts', 'extra.mjs'), '');
    const diff = run(copy);
    assert.equal(diff.ok, false);
    assert.match(diff.out, /Changed:\n {2}skills\/floorplan\/scripts\/build\.mjs/);
    assert.match(diff.out, /Not in the release:\n {2}skills\/floorplan\/scripts\/extra\.mjs/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
