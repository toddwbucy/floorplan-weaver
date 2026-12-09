// Shared helpers: paths, globs, file classification, git, and codebase discovery.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const toPosix = (p) => p.replace(/\\/g, '/');
export const rel = (from, to) => toPosix(path.relative(from, to)) || '.';

// ---------- globs ----------

const GLOB_CHARS = /[*?{[]/;
// Limits on a pattern, so a careless or hostile one can't make matching slow: its length, its wildcards and
// its {a,b} groups (each adds alternatives every path is tried against)
export const GLOB_LIMITS = { length: 300, wildcards: 12, braces: 8 };

/** Why a glob can't be used, in plain words, or null when it's fine. */
export function globProblem(glob) {
  if (typeof glob !== 'string') return 'it is not text';
  if (glob.length > GLOB_LIMITS.length) return `it is longer than ${GLOB_LIMITS.length} characters`;
  const g = tidyGlob(glob);
  if ((g.match(/\*+|\?/g) || []).length > GLOB_LIMITS.wildcards) return `it has more than ${GLOB_LIMITS.wildcards} wildcards (* or ?)`;
  if ((g.match(/\{/g) || []).length > GLOB_LIMITS.braces) return `it has more than ${GLOB_LIMITS.braces} {…} groups`;
  try { globToRegExp(g); globToRegExp(g + '/**'); } catch (e) { return e.globProblem || 'it is not a pattern this map understands'; }
  return null;
}
/** The glob as matched: forward slashes, no leading ./ or trailing /, and repeated ** segments folded into one. */
const tidyGlob = (glob) => toPosix(glob).replace(/^\.\//, '').replace(/\/$/, '').replace(/(^|\/)\*\*(?:\/\*\*)+(?=\/|$)/g, '$1**').replace(/\*{3,}/g, '**');
const globError = (msg) => Object.assign(new Error(msg), { globProblem: msg });

export function globToRegExp(glob) {
  const g = tidyGlob(glob);
  let re = '';
  let braces = 0;
  for (let i = 0; i < g.length; ) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        const atStart = i === 0 || g[i - 1] === '/';
        const atEnd = i + 2 === g.length || g[i + 2] === '/';
        if (atStart && atEnd) {
          if (i + 2 === g.length) { re += '.*'; i += 2; }
          else { re += '(?:.*/)?'; i += 3; }
          continue;
        }
        re += '.*'; i += 2; continue;
      }
      re += '[^/]*'; i++; continue;
    }
    if (c === '?') { re += '[^/]'; i++; continue; }
    if (c === '{') { braces++; re += '(?:'; i++; continue; }
    if (c === '}' && braces) { braces--; re += ')'; i++; continue; }
    if (c === ',' && braces) { re += '|'; i++; continue; }
    // a whole segment like [id], [...slug] or [[...slug]] is a folder name (Next.js, SvelteKit), not a character class
    if (c === '[' && (i === 0 || g[i - 1] === '/')) {
      const end = g.indexOf('/', i) < 0 ? g.length : g.indexOf('/', i);
      const seg = g.slice(i, end);
      if (/^\[\[?(\.\.\.)?[A-Za-z_$][\w$-]*\]\]?$/.test(seg)) { re += seg.replace(/[.[\]$\\]/g, '\\$&'); i = end; continue; }
    }
    if (c === '[') {
      const j = g.indexOf(']', i + 1);
      if (j < 0) throw globError('it has a "[" with no "]" to close it');
      const set = g.slice(i + 1, j).replace(/^!/, '^');
      if (!set || set === '^') throw globError('it has an empty [] set');
      for (const [, a, b] of set.matchAll(/(.)-(.)/g)) if (a > b) throw globError(`its range [${a}-${b}] runs backwards`);
      re += '[' + set.replace(/\\/g, '\\\\').replace(/\[/g, '\\[') + ']'; i = j + 1; continue;
    }
    re += c.replace(/[.+^$()|\\\][]/g, '\\$&');
    i++;
  }
  if (braces) throw globError('it has a "{" with no "}" to close it');
  try { return new RegExp('^' + re + '$'); } catch { throw globError('it is not a pattern this map understands'); }
}

/**
 * Compile a glob. A pattern with no wildcards also matches everything under it as a directory. Throws an error
 * whose message says what's wrong (globProblem) when the pattern can't be used.
 */
export function compileGlob(glob) {
  const problem = globProblem(glob);
  if (problem) throw globError(`"${String(glob).slice(0, 60)}" is not a valid pattern: ${problem}`);
  const g = tidyGlob(glob);
  const literalPrefix = g.split(GLOB_CHARS)[0];
  if (!GLOB_CHARS.test(g)) {
    return { glob, specificity: g.length, test: (p) => p === g || p.startsWith(g + '/') };
  }
  // A glob that names directories (src/components/{a,b}) also matches everything beneath them.
  const re = globToRegExp(g);
  const under = globToRegExp(g + '/**');
  return { glob, specificity: literalPrefix.length, test: (p) => re.test(p) || under.test(p) };
}

// ---------- file classification ----------

const LANG_BY_EXT = {
  '.ts': 'typescript', '.tsx': 'typescript', '.mts': 'typescript', '.cts': 'typescript',
  '.js': 'javascript', '.jsx': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
  '.vue': 'vue', '.svelte': 'svelte', '.astro': 'astro',
  '.py': 'python', '.pyi': 'python',
  '.go': 'go', '.rs': 'rust', '.java': 'java', '.kt': 'kotlin', '.kts': 'kotlin', '.scala': 'scala',
  '.cs': 'csharp', '.fs': 'fsharp', '.rb': 'ruby', '.php': 'php', '.swift': 'swift', '.dart': 'dart',
  '.c': 'c', '.h': 'c', '.cc': 'cpp', '.cpp': 'cpp', '.cxx': 'cpp', '.hpp': 'cpp', '.hh': 'cpp', '.m': 'objc', '.mm': 'objc',
  '.ex': 'elixir', '.exs': 'elixir', '.erl': 'erlang', '.clj': 'clojure', '.lua': 'lua', '.r': 'r', '.jl': 'julia',
  '.zig': 'zig', '.elm': 'elm', '.hs': 'haskell', '.ml': 'ocaml', '.groovy': 'groovy',
  '.sh': 'shell', '.bash': 'shell', '.zsh': 'shell', '.ps1': 'powershell', '.psm1': 'powershell',
  '.sql': 'sql', '.tf': 'terraform', '.proto': 'protobuf', '.graphql': 'graphql', '.gql': 'graphql',
  '.css': 'css', '.scss': 'css', '.sass': 'css', '.less': 'css',
  '.html': 'html', '.htm': 'html', '.ejs': 'html', '.hbs': 'html', '.jinja': 'html', '.j2': 'html', '.njk': 'html',
};
const THEME_JSON = /^(templates\/(customers\/|metaobject\/)?[^/]+|sections\/[^/]+|config\/settings_data)\.json$/;
const THEME_FILE = 'layout/theme.liquid';
/** Shopify theme folders as path prefixes ('' for the root): every theme has a layout/theme.liquid. */
export const themeRoots = (paths) => new Set(paths.filter((p) => p === THEME_FILE || p.endsWith('/' + THEME_FILE)).map((p) => p.slice(0, -THEME_FILE.length)));
const CONFIG_EXT = new Set(['.json', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.xml', '.gradle', '.properties', '.env']);
const CONFIG_NAMES = /^(dockerfile.*|makefile|procfile|justfile|\.env\..*|\.?[\w-]*rc|gemfile|rakefile|cargo\.toml|go\.mod|pyproject\.toml|setup\.cfg|requirements.*\.txt)$/i;
const JSON_CONFIG = /^(package|tsconfig.*|jsconfig|composer|manifest|app|components|turbo|nx|lerna|angular|firebase|vercel|now|renovate|tslint|.?eslintrc|.?babelrc|.?prettierrc|.*.config|.*rc|settings|launch|tasks|deno|biome|project|workspace|devcontainer|cdk|serverless|appsettings.*|openapi|swagger).json$/i;
const DOC_EXT = new Set(['.md', '.mdx', '.rst', '.adoc', '.txt']);
const DATA_EXT = new Set(['.csv', '.tsv', '.jsonl', '.ndjson', '.parquet', '.sqlite', '.db', '.xlsx', '.xls', '.avro']);
const ASSET_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.svg', '.ico', '.webp', '.avif', '.bmp', '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.mp3', '.mp4', '.wav', '.webm', '.mov', '.pdf', '.zip', '.gz', '.tar', '.tgz', '.7z', '.jar', '.wasm', '.exe', '.dll', '.so', '.dylib', '.bin']);
const LOCK_NAMES = /^(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb|poetry\.lock|pipfile\.lock|cargo\.lock|go\.sum|composer\.lock|gemfile\.lock|.*\.lock)$/i;
const GENERATED = /(\.min\.(js|css)$|\.map$|\.tsbuildinfo$|\.pyc$|\.pyo$|\.class$|\.o$|(^|\/)next-env\.d\.ts$)/i;

/** Directories never worth scanning, even if a repo tracks them. */
export const HARD_IGNORE_DIRS = new Set([
  'node_modules', '.git', '.pnpm-store', '.yarn', '__pycache__', '.venv', 'venv', 'site-packages',
  '.tox', '.mypy_cache', '.pytest_cache', '.ruff_cache', '.next', '.nuxt', '.svelte-kit', '.turbo',
  '.parcel-cache', '.gradle', '.idea',
]);

/**
 * The folder the map lives in, at the chosen folder (the codebase root). This fork's own name, so it never
 * writes the original plugin's floorplan/. Maps made before used floorplan/, and before that show-code/.
 */
export const MAP_DIR = '.floorplan_weaver';
export const UPSTREAM_MAP_DIR = 'floorplan';
export const LEGACY_MAP_DIR = 'show-code';
/** Folders older maps lived in, newest first. Floorplan never reads, copies, writes, moves or deletes them. */
export const OLD_MAP_DIRS = [UPSTREAM_MAP_DIR, LEGACY_MAP_DIR];
/** The files that make the map folder a map: any one of them, a .cache/ from a scan included. */
const MAP_MARKERS = ['architecture.json', 'plan.json', 'graph.json', '.cache'];
/** True when the map folder (.floorplan_weaver/, or the one --out names) holds a map. Only for Floorplan's own folder: an old one is judged by isOldMapDir. */
export const isMapDir = (d) => MAP_MARKERS.some((f) => fs.existsSync(path.join(d, f)));
const SELF_IGNORE = '# Floorplan keeps its map out of git: this ignores everything in this folder, this file included.\n*\n';
/** Names that make a folder named floorplan/ or show-code/ look like an older map: checked by name only. */
const OLD_MAP_NAMES = ['architecture.json', 'graph.json', 'descriptions'];
/**
 * True when a folder named like an old map (floorplan/ or show-code/) holds one of an old map's names. Only a
 * hint: nothing in it is read (lstat only, so a named pipe or a huge file costs nothing), and a project's own
 * folder of that name may match too, which costs one line saying an old map may be there.
 */
export function isOldMapDir(d) {
  if (!lstat(d)) return false;
  return OLD_MAP_NAMES.some((n) => !!lstat(path.join(d, n)));
}
/** The first folder at root that may hold an older map (floorplan/, then show-code/), by name, or null. */
export const oldMapDir = (root) => OLD_MAP_DIRS.find((n) => isOldMapDir(path.join(root, n))) || null;
/**
 * The one line about an older map. The first form, with its copy step, only while the map folder holds neither an
 * architecture.json nor a graph.json; otherwise (`started`) the second: the map folder holds newer files, so it
 * says to compare and copy by hand without replacing them, never to copy the old files over. It names only the
 * files worth keeping (an old page is not one). Floorplan never copies, moves or deletes the old folder: the
 * person decides. Every script and the hub choose the form through oldMapLineFor.
 */
export const oldMapLine = (name, { started = false } = {}) => (started
  ? `An older Floorplan map may still be in ${name}/. Floorplan Weaver never reads or copies it. Compare it with ${MAP_DIR}/ and copy by hand anything you still need, without replacing newer files, then build; otherwise delete or move it.`
  : `An older Floorplan map may be in ${name}/. Floorplan Weaver does not copy it. To keep its descriptions, copy its architecture.json and descriptions/ (and custom-flows.json, if it has one) into ${MAP_DIR}/ yourself before the first build.`);
/**
 * The old-map line for the codebase at `root`, in the form its map folder calls for: the same choice in status,
 * the scan (whatever --out names), refresh, the build and the hub's empty page.
 * @param {string} root
 * @param {string} name the old folder's name
 */
export const oldMapLineFor = (root, name) => oldMapLine(name, { started: ['architecture.json', 'graph.json'].some((f) => fs.existsSync(path.join(root, MAP_DIR, f))) });
/**
 * Names a map folder may hold and still be Floorplan's: the inputs someone or a model wrote (the architecture, a
 * blueprint's plan, descriptions, flows, recent work, dismissed Health issues), the .cache/, the folder's own
 * .gitignore, and what the build writes (the graph, the page, its helpers, the copy for the Claude app and
 * exported maps).
 */
const MAP_OWN = new Set(['architecture.json', 'plan.json', 'descriptions', '.cache', 'custom-flows.json', 'recent-work.json', 'health-dismissed.json', 'graph.json', '.gitignore', 'index.html', 'artifact.html', 'serve.mjs', 'query.mjs', 'page-safety.mjs']);
const isMapOwn = (n) => MAP_OWN.has(n) || /-map\.html$/.test(n);

/** True when git tracks the map folder's own .gitignore: Floorplan then leaves it as it is (keepOutOfGit). */
export const gitignoreTracked = (dir) => !!git(dir, ['ls-files', '--', '.gitignore']);
/** True when the map folder's own .gitignore is in place: a regular file that ignores everything in the folder. */
export function ignoresItself(dir) {
  const gi = path.join(dir, '.gitignore');
  try { return !!lstat(gi)?.isFile() && fs.readFileSync(gi, 'utf8') === SELF_IGNORE; } catch { return false; }
}
/**
 * Keeps the map folder out of git: its own .gitignore ignores everything in it, itself included, so
 * nothing in the project's tracked files changes. A .gitignore git tracks there is left as it is. Returns a
 * warning when the .gitignore could not be put in place or is tracked, or when git already tracks files there
 * (ignoring doesn't untrack them), else null.
 */
export function keepOutOfGit(dir) {
  const gi = path.join(dir, '.gitignore');
  fs.mkdirSync(dir, { recursive: true });
  const rel = path.basename(dir);
  const tracked = (git(dir, ['ls-files', '--', '.']) || '').split('\n').filter(Boolean);
  const untrack = `they stay tracked until you run: git rm -r --cached ${rel}  (this keeps the files on disk)`;
  // a tracked .gitignore holds the project's own rules: checked before anything is changed, and never replaced.
  // The build then adds the .git/info/exclude line (excludeMapDir with gitignoreTracked), which keeps the map's
  // new files, such as the server's address and token, out of git.
  if (tracked.includes('.gitignore')) return `${tracked.length} file(s) in ${rel}/, its own .gitignore among them, were committed to git before; ${untrack}`;
  // never through a link: one standing in its place is removed (the link only, not what it points at), and
  // the file is written only where nothing stands ('wx')
  try {
    const st = lstat(gi);
    if (st && (st.isSymbolicLink() || (st.isFile() && fs.readFileSync(gi, 'utf8') !== SELF_IGNORE))) fs.unlinkSync(gi);
    if (!lstat(gi)) fs.writeFileSync(gi, SELF_IGNORE, { flag: 'wx' });
  } catch {}
  if (!ignoresItself(dir)) return `${rel}/.gitignore is not a file Floorplan can write, so the folder does not ignore itself in git; replace it with a file holding the one line *`;
  if (!tracked.length) return null;
  return `${tracked.length} file(s) in ${rel}/ were committed to git before; ${untrack}`;
}

/** A path as a gitignore pattern matches it literally: the characters patterns give a meaning to are escaped. */
export const gitignoreLiteral = (p) => p.replace(/[[\]*?\\!]/g, '\\$&').replace(/^#/, '\\#');
/**
 * Adds `name` (a file at root, or a folder when it ends in /) to the enclosing repository's private ignore
 * list, the clone's .git/info/exclude, unless git already ignores it. The repository's own .gitignore and
 * other tracked files are never touched. In a linked worktree, git names the shared exclude file. Returns
 * { code, text }: what happened, as a code (added, already-ignored, not-git, committed, no-exclude,
 * exclude-link, write-failed, unmatched) and in plain words.
 */
export function excludeLocallyResult(root, name, { comment = 'added by Floorplan', committed = `${name} is committed in this repo`, evenIfCommitted = false } = {}) {
  const bare = name.replace(/\/$/, '');
  if (git(root, ['rev-parse', '--is-inside-work-tree']) !== 'true') return { code: 'not-git', text: 'not in a git repository' };
  // evenIfCommitted: the line still keeps the files that are not tracked yet out of git
  if (!evenIfCommitted && git(root, ['ls-files', '--', bare])) return { code: 'committed', text: committed };
  // the bare name: with a trailing slash, git counts a folder whose own .gitignore says * as ignored itself.
  // With tracked files there, git never calls the folder ignored unless asked to leave the index out (--no-index).
  const checkIgnore = ['check-ignore', '-q', ...(evenIfCommitted ? ['--no-index'] : []), bare];
  if (git(root, checkIgnore) !== null) return { code: 'already-ignored', text: 'already ignored' };
  const prefix = git(root, ['rev-parse', '--show-prefix']) || '';
  const excl = git(root, ['rev-parse', '--git-path', 'info/exclude']);
  if (!excl) return { code: 'no-exclude', text: 'could not find .git/info/exclude' };
  const file = path.resolve(root, excl);
  if (lstat(file)?.isSymbolicLink()) return { code: 'exclude-link', text: '.git/info/exclude is a link, so it was left alone' };
  // escaped, so a folder named "my [app]" gets a line that matches it, not a pattern that never does
  const line = '/' + gitignoreLiteral(toPosix(prefix) + name);
  let cur = '';
  try { cur = fs.readFileSync(file, 'utf8'); } catch {}
  if (!cur.split(/\r?\n/).includes(line)) {
    // appended only: the file's own bytes stay as they are, and the new lines use its newline style
    const nl = cur.includes('\r\n') ? '\r\n' : '\n';
    const sep = cur && !cur.endsWith('\n') ? nl : '';
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, `${sep}# ${comment}${nl}${line}${nl}`);
    } catch (e) { return { code: 'write-failed', error: e.code || 'it could not be written', text: `could not add the line to .git/info/exclude (${e.code || 'it could not be written'})` }; }
  }
  // "ignored" only when git now says so: the line is there, in the form git matches
  if (git(root, checkIgnore) === null) return { code: 'unmatched', line, text: `the line ${line} is in .git/info/exclude, but git does not match it` };
  return { code: 'added', text: 'ignored locally via .git/info/exclude' };
}
/** excludeLocallyResult in plain words only. */
export const excludeLocally = (root, name, opts) => excludeLocallyResult(root, name, opts).text;

/**
 * Adds /.floorplan_weaver/ to the private ignore list of the git repository the chosen folder is in, as a
 * second guard next to the folder's own .gitignore. A folder that only holds repositories (and is not one)
 * gets nothing: the inner repositories never see the map. Unattended runs write nothing outside the map
 * folder, so they skip it. Returns whole sentences: first the folder's own state (its .gitignore), then what
 * happened in .git/info/exclude.
 */
export function excludeMapDir(root, { selfIgnored = true, gitignoreTracked = false } = {}) {
  // a tracked .gitignore of the project's own is left as it is, and may not ignore what the map writes: then the
  // exclude line is what keeps the map's new files out of git, so it is added even though files there are tracked
  const tracked = gitignoreTracked;
  const own = tracked
    ? `${MAP_DIR}/'s own .gitignore is tracked in git, so Floorplan left it as it is, and it may not ignore the map's files`
    : selfIgnored
      ? `${MAP_DIR}/ ignores itself in git through its own .gitignore`
      : `${MAP_DIR}/ does not ignore itself in git, because its own .gitignore could not be written`;
  const nothing = tracked ? ' Nothing else keeps the map\'s new files out of git.' : selfIgnored ? '' : ' Nothing keeps it out of git.';
  if (isUnattended()) return tracked
    ? `${own}. Unattended runs leave .git/info/exclude alone: add the line /${MAP_DIR}/ to .git/info/exclude by hand to keep the map's files out of git.`
    : `${own}. Unattended runs leave .git/info/exclude alone.${nothing}`;
  const r = excludeLocallyResult(root, MAP_DIR + '/', { comment: 'Floorplan Weaver maps (added by Floorplan)', committed: `files in ${MAP_DIR}/ are committed in this repo`, evenIfCommitted: tracked });
  const also = selfIgnored && !tracked ? 'also ' : '';
  switch (r.code) {
    case 'added': return tracked ? `${own}. It is ignored locally via .git/info/exclude, which keeps the map's new files out of git.` : `${own}. It is ${also}ignored locally via .git/info/exclude.`;
    case 'already-ignored': return tracked ? `${own}. Git already ignores it (a line in .git/info/exclude or another ignore rule), which keeps the map's new files out of git.` : `${own}. Git already ignores it, so .git/info/exclude was left as it is.`;
    case 'not-git': return `${own}. It is not in a git repository, so there is no .git/info/exclude to add it to.${nothing}`;
    case 'committed': return `${own}. ${r.text[0].toUpperCase()}${r.text.slice(1)}, so no line was added to .git/info/exclude.${nothing}`;
    case 'no-exclude': return `${own}. Floorplan could not find .git/info/exclude, so no line was added there.${nothing}`;
    case 'exclude-link': return `${own}. The clone's .git/info/exclude is a link, so it was left alone.${nothing}`;
    case 'write-failed': return `${own}. The line could not be added to .git/info/exclude (${r.error}).${selfIgnored && !tracked ? ' Its own .gitignore still keeps it out of git.' : nothing}`;
    default: return `${own}. The line ${r.line} is in .git/info/exclude, but git does not match it.${nothing}`;
  }
}

const lstat = (p) => { try { return fs.lstatSync(p); } catch { return null; } };
/** An error whose message is one plain line a script can print as it is. */
const plainStop = (msg) => Object.assign(new Error(msg), { code: 'FLOORPLAN_MAP_FOLDER', plainLine: true });
/** What stands at `p` when it is not a real folder, in plain words naming it as `shown`, or null. */
function notAFolder(p, shown) {
  const st = lstat(p);
  if (!st || (st.isDirectory() && !st.isSymbolicLink())) return null;
  if (st.isSymbolicLink()) return `${shown} is a link to somewhere else; Floorplan never writes through a link. Remove the link and run again.`;
  return `${shown} is a file, not a folder; Floorplan needs that name for a folder of its map. Move the file and run again.`;
}

/**
 * Makes the folder `dir` inside the map folder `base`, one level at a time, never through a link: a link or a
 * file standing where a folder goes stops with a plain line (an Error with plainLine set). Another run making the
 * same folder at the same moment is fine: what then stands there is checked again.
 */
export function makeMapFolder(base, dir) {
  const r = path.relative(base, dir);
  // '..' as a whole segment: a folder named ..x is inside
  if (r === '..' || r.startsWith('..' + path.sep) || path.isAbsolute(r)) throw plainStop(`${dir} is outside the map folder ${base}`);
  if (!lstat(base)) fs.mkdirSync(base, { recursive: true });
  let cur = base;
  for (const seg of r ? r.split(path.sep) : []) {
    cur = path.join(cur, seg);
    const shown = `${path.basename(base)}/${toPosix(path.relative(base, cur))}`;
    const problem = notAFolder(cur, shown);
    if (problem) throw plainStop(problem);
    if (!lstat(cur)) {
      try { fs.mkdirSync(cur); } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        const now = notAFolder(cur, shown); // made by another run meanwhile: a folder is fine, a link is not
        if (now) throw plainStop(now);
      }
    }
  }
}
let tempCount = 0;
/**
 * Writes a file inside the map folder `base`, never through a link: the data goes into a temporary file of its
 * own beside `file`, made fresh ('wx'), which is then renamed over `file`. A rename replaces a link standing
 * at `file` (the link only, never what it points at), and two runs writing the same file at once each finish,
 * the last rename winning. A file it replaces keeps its permissions (a description someone made private stays
 * private), with the owner still able to write it. The temporary file is removed when anything fails. Every file
 * the scripts write in the map folder goes through here (serve.mjs, which runs on its own, keeps a copy).
 */
export function writeMapFile(base, file, data) {
  makeMapFolder(base, path.dirname(file));
  const tmp = `${file}.${process.pid}-${++tempCount}.tmp`;
  const was = lstat(file);
  const mode = was?.isFile() ? (was.mode & 0o777) | 0o200 : null;
  try {
    fs.writeFileSync(tmp, data, { flag: 'wx', ...(mode !== null ? { mode } : {}) });
    if (mode !== null) fs.chmodSync(tmp, mode); // exactly the old mode, whatever the umask
    // Windows: a reader or a virus scanner can hold the target for a moment, and a read-only target (an
    // earlier version left some) cannot be replaced until it is made writable. A link there is never touched:
    // the rename replaces the link itself.
    for (let tries = 1; ; tries++) {
      try { fs.renameSync(tmp, file); return; } catch (e) {
        if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code) || tries >= 10) throw e;
        const st = lstat(file);
        if (st && st.isFile() && !(st.mode & 0o200)) { try { fs.chmodSync(file, st.mode | 0o200); continue; } catch {} }
        pause(25 * tries);
      }
    }
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch {}
    throw e;
  }
}

/** Folders inside the map folder that Floorplan writes into: a link or a file standing there stops every script. */
const MAP_SUBFOLDERS = ['.cache', path.join('.cache', 'worksheets'), 'descriptions'];
/**
 * Why the map folder can't be used, in plain words, or null when it can (or doesn't exist yet). A link or a
 * file standing where the folder, or a folder inside it that Floorplan writes into, goes is never written through.
 */
export function mapDirProblem(dir) {
  const st = lstat(dir);
  if (!st) return null;
  if (st.isSymbolicLink()) return `${path.basename(dir)}/ is a link to somewhere else; Floorplan never writes through a link. Remove the link and run again.`;
  if (!st.isDirectory()) return `${path.basename(dir)} is a file, not a folder; Floorplan needs that name for its map folder. Move the file and run again.`;
  for (const sub of MAP_SUBFOLDERS) {
    const problem = notAFolder(path.join(dir, sub), `${path.basename(dir)}/${toPosix(sub)}`);
    if (problem) return problem;
  }
  return null;
}

/**
 * The plain line when the map folder holds something other than a map, else null: a folder that ignores
 * itself with Floorplan's own .gitignore, or holds only names Floorplan writes there, is Floorplan's.
 * Floorplan never writes into such a folder.
 */
export function mapDirNotAMap(dir) {
  if (!fs.existsSync(dir) || isMapDir(dir) || ignoresItself(dir)) return null;
  let names;
  try { names = fs.readdirSync(dir); } catch { return `${path.basename(dir)}/ could not be read. Check its permissions and run again.`; }
  if (names.every(isMapOwn)) return null;
  return `${path.basename(dir)}/ already exists here and isn't a map, so Floorplan never writes into it. Move or rename that folder, then run again.`;
}

/** Waits about `ms` milliseconds without giving up the thread (the scripts are synchronous here). */
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * The map folder for a codebase root. Nothing is made here: the scripts that write make it as they write.
 * Throws a plain line (an Error with plainLine set) when the map folder is a link, a file, or holds something
 * other than a map; mapDirOrStop prints it. status.mjs, which writes nothing, checks these itself. An older map
 * beside it (floorplan/ or show-code/) is never read or copied: oldMapLine says so.
 */
export function mapDir(root) {
  const dir = path.join(root, MAP_DIR);
  const problem = mapDirProblem(dir);
  if (problem) throw plainStop(problem);
  const notMap = mapDirNotAMap(dir);
  if (notMap) throw plainStop(notMap);
  return dir;
}
/**
 * Stops a script with one plain line: with --json, as the script's one JSON object ({ ok: false, errors:
 * [line] }, or the script's own shape when `shape` is given), and on stderr either way; exit 1.
 * @param {string} line
 * @param {{ json?: boolean, schema?: string, shape?: (line: string) => object }} [opts]
 */
async function stopWith(line, { json = false, schema, shape } = {}) {
  if (json) await printJson(shape ? shape(line) : { ...(schema ? { schema } : {}), ok: false, errors: [line] }, 1);
  console.error(`✗ ${line}`);
  process.exit(1);
}
/** mapDir, or stop with its plain line (see stopWith). */
export async function mapDirOrStop(root, opts = {}) {
  try { return mapDir(root); } catch (e) { if (!e?.plainLine) throw e; return stopWith(e.message, opts); }
}
/** A folder --out names, or stop (see stopWith) when it is a link or a file, or a folder Floorplan writes into inside it is. */
export async function outDirOrStop(dir, opts = {}) {
  const problem = mapDirProblem(dir);
  return problem ? stopWith(problem, opts) : dir;
}
/** Extra directories skipped when walking outside of git (where .gitignore can't help). */
export const WALK_IGNORE_DIRS = new Set([...HARD_IGNORE_DIRS, 'dist', 'build', 'out', 'target', 'coverage', '.cache', 'vendor', 'bin', 'obj', 'env', '.vscode', '.claude']);

export function classify(relPath, bytes, { themes } = {}) {
  const base = path.posix.basename(relPath).toLowerCase();
  const ext = path.posix.extname(base);
  const theme = themes && [...themes].find((r) => relPath.startsWith(r));
  if (theme !== undefined && (ext === '.liquid' || (ext === '.json' && THEME_JSON.test(relPath.slice(theme.length))))) return { category: 'code', lang: 'liquid' };
  if (GENERATED.test(relPath)) return { category: 'generated', lang: null };
  if (LOCK_NAMES.test(base)) return { category: 'lock', lang: null };
  if (ext === '.log' || base.endsWith('.log')) return { category: 'log', lang: null };
  if (ASSET_EXT.has(ext)) return { category: 'asset', lang: null };
  if (DATA_EXT.has(ext)) return { category: 'data', lang: null };
  if (LANG_BY_EXT[ext]) {
    if (ext === '.svg') return { category: 'asset', lang: null };
    return { category: 'code', lang: LANG_BY_EXT[ext] };
  }
  if (ext === '.json' && (bytes > 100_000 || !JSON_CONFIG.test(base))) return { category: 'data', lang: null };
  if (CONFIG_EXT.has(ext) || CONFIG_NAMES.test(base)) return { category: 'config', lang: ext ? ext.slice(1) : base };
  if (DOC_EXT.has(ext)) return { category: 'docs', lang: null };
  return { category: 'other', lang: null };
}

// ---------- git ----------

/**
 * Runs git and returns { out, error }: its output, or null and a plain reason it failed. In unattended mode
 * git is asked not to take optional locks, so even `git status` leaves the repo's own files alone.
 */
export function gitRun(cwd, args) {
  const pre = isUnattended() ? ['--no-optional-locks'] : [];
  try {
    return { out: execFileSync('git', [...pre, '-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd(), error: null };
  } catch (e) {
    if (e.code === 'ENOENT') return { out: null, error: 'git is not installed, or not on PATH' };
    const said = String(e.stderr || '').split('\n').map((l) => l.trim()).filter(Boolean);
    return { out: null, error: said.find((l) => /^(fatal|error):/.test(l)) || said[0] || String(e.message || e) };
  }
}

export function git(cwd, args) {
  return gitRun(cwd, args).out;
}

/** A likely cause and fix for a git failure, in plain words, for the scan's report. */
export function explainGitError(error, dir) {
  if (/not installed|not on PATH/.test(error)) return 'git is not installed here, or not on PATH. Install git, then scan again.';
  if (/dubious ownership|safe\.directory/.test(error)) return `git refuses this checkout because a different user owns the folder ("dubious ownership"), which is common in containers. Mark it safe, then scan again: git config --global --add safe.directory "${toPosix(dir)}"`;
  return `git could not read this repo (${error}).`;
}

export function gitInfo(dir) {
  const head = git(dir, ['rev-parse', 'HEAD']);
  const branch = git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const remote = git(dir, ['config', '--get', 'remote.origin.url']);
  return { head, branch, remote: remote ? remote.replace(/\/\/[^@/]+@/, '//') : null };
}

/** Files git considers part of the repo: tracked + untracked-but-not-ignored. */
export function gitFiles(dir) {
  return listGitFiles(dir).files;
}

/** Like gitFiles, but says why when git can't list them: { files, error }. */
export function listGitFiles(dir) {
  const { out, error } = gitRun(dir, ['ls-files', '-co', '--exclude-standard', '-z']);
  if (out == null) return { files: null, error };
  return { files: [...new Set(out.split('\0').filter(Boolean))].map(toPosix), error: null };
}

/** If dir/.git is a file pointing into another repo's worktrees/, return that repo's working dir. */
function worktreeMain(dir) {
  const dotgit = path.join(dir, '.git');
  let st;
  try { st = fs.statSync(dotgit); } catch { return null; }
  if (!st.isFile()) return null;
  const m = /gitdir:\s*(.+)/.exec(fs.readFileSync(dotgit, 'utf8'));
  if (!m) return null;
  const gitdir = path.resolve(dir, m[1].trim());
  const idx = toPosix(gitdir).lastIndexOf('/.git/worktrees/');
  if (idx === -1) return null; // submodule or other indirection: treat as a normal repo
  return path.resolve(toPosix(gitdir).slice(0, idx));
}

// ---------- discovery ----------

/**
 * Walk the codebase root and find every git repo in it. Repos are not descended into
 * (git ls-files covers them). Loose files outside any repo are collected too.
 * Linked worktrees of a repo that is itself in the codebase are skipped as duplicates.
 */
export function discover(root, { includeWorktrees = false, maxLooseFiles = 5000 } = {}) {
  const repos = [];
  const loose = [];
  const skipped = [];

  const walk = (dir, depth) => {
    if (fs.existsSync(path.join(dir, '.git'))) {
      repos.push({ abs: dir, path: rel(root, dir), worktreeOf: worktreeMain(dir) });
      return;
    }
    if (depth > 8) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    if (entries.filter((e) => e.isFile()).length > 500) { skipped.push({ path: rel(root, dir), reason: 'over 500 files outside git (data dump?)' }); return; }
    for (const e of entries) {
      const abs = path.join(dir, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        if (WALK_IGNORE_DIRS.has(e.name) || (e.name.startsWith('.') && e.name !== '.github')) {
          if (!['.git', 'node_modules', '__pycache__', MAP_DIR].includes(e.name)) skipped.push({ path: rel(root, abs), reason: 'ignored directory' });
          continue;
        }
        walk(abs, depth + 1);
      } else if (e.isFile()) {
        if (loose.length < maxLooseFiles) loose.push(rel(root, abs));
      }
    }
  };
  walk(root, 0);

  // Drop worktree duplicates.
  const norm = (p) => toPosix(path.resolve(p)).toLowerCase();
  const primary = new Set(repos.filter((r) => !r.worktreeOf).map((r) => norm(r.abs)));
  const seenMains = new Set();
  const kept = [];
  for (const r of repos) {
    if (r.worktreeOf && !includeWorktrees && r.abs !== root) {
      const main = norm(r.worktreeOf);
      if (primary.has(main)) { skipped.push({ path: r.path, reason: `worktree of ${rel(root, r.worktreeOf)}` }); continue; }
      if (seenMains.has(main)) { skipped.push({ path: r.path, reason: `another worktree of ${r.worktreeOf}` }); continue; }
      seenMains.add(main);
    }
    kept.push(r);
  }
  return { repos: kept, loose, skipped };
}

// ---------- misc ----------

/**
 * JSON with comments and trailing commas (tsconfig.json, jsconfig.json…) as plain JSON text, in one pass over
 * the text: strings are kept as they are, comments and the commas before a closing } or ] are dropped. An
 * unclosed comment runs to the end, as it would for the tools that read these files.
 */
export function stripJsonComments(text) {
  const out = [];
  let i = 0, start = 0, lastComma = -1;
  const n = text.length;
  const flush = (to) => { if (to > start) out.push(text.slice(start, to)); };
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c === 34) { // a string: copy through its closing quote
      i++;
      while (i < n) { const d = text.charCodeAt(i); if (d === 92) i += 2; else if (d === 34) { i++; break; } else i++; }
      lastComma = -1;
    } else if (c === 47 && text.charCodeAt(i + 1) === 42) { // /* … */
      flush(i);
      const e = text.indexOf('*/', i + 2);
      i = e < 0 ? n : e + 2;
      start = i;
    } else if (c === 47 && text.charCodeAt(i + 1) === 47) { // // …
      flush(i);
      const e = text.indexOf('\n', i + 2);
      i = e < 0 ? n : e;
      start = i;
    } else if (c === 44) { // a comma: remember where, in case a } or ] comes next
      flush(i); start = i; lastComma = out.length; out.push(','); i++; start = i;
    } else if (c === 125 || c === 93) { // } or ]: a comma just before it (past whitespace and comments) goes
      if (lastComma >= 0) out[lastComma] = '';
      lastComma = -1; i++;
    } else {
      if (!(c === 32 || c === 9 || c === 10 || c === 13)) lastComma = -1;
      i++;
    }
  }
  flush(n);
  return out.join('');
}

/**
 * [start, end] of every /* … *\/ comment, in one pass; an unclosed one runs to the end. (A lazy regex like
 * /\/\*[\s\S]*?\*\//g looks for the end again from every later "/*", which takes quadratic time.)
 */
export function blockComments(src) {
  const out = [];
  for (let i = src.indexOf('/*'); i >= 0;) {
    const e = src.indexOf('*/', i + 2);
    const end = e < 0 ? src.length : e + 2;
    out.push([i, end]);
    i = e < 0 ? -1 : src.indexOf('/*', end);
  }
  return out;
}
/** The text with every /* … *\/ comment blanked to spaces (line breaks kept, so offsets and lines stay put). */
export function blankBlockComments(src) {
  let out = '', from = 0;
  for (const [a, b] of blockComments(src)) { out += src.slice(from, a) + src.slice(a, b).replace(/[^\n]/g, ' '); from = b; }
  return out + src.slice(from);
}

/**
 * s.indexOf(ch, from) for searches that start further along the text each time, as a scan from top to bottom
 * does: an answer still ahead of the next start is the answer again, so all the searches together read the text
 * once. (Searching afresh from every start would read a file of a thousand "{" and no "}" a thousand times;
 * capping each search instead loses anything longer than the cap.) A start behind the last one searches afresh.
 */
export function forwardIndexOf(s, ch) {
  let from0 = Infinity, found = -1;
  return (from) => {
    if (from >= from0 && (found < 0 || found >= from)) return found;
    from0 = from;
    return (found = s.indexOf(ch, from));
  };
}

const SPACE = /\s/;
/**
 * `import … from '…'` statements, as [{ index, clause, spec, end }], in time linear in the text's length however
 * long their lists of names are. One starts where `head` (a global pattern) matches, and the word import must end
 * the match. Its clause runs from there to the first ' " or ; and must end in `from` right before a quote; the
 * quoted module name follows. `spaced`: `from` has whitespace on both sides and the name stays on one line, as in
 * /import\s+(clause)\s+from\s+["']([^"'\n]+)["']/; otherwise /import\s+(clause)\s*from\s*["']([^"']+)["']/.
 * A statement that starts inside the one before it is skipped, as a regular expression's matches would be.
 */
export function importStatements(code, head, { spaced = true } = {}) {
  const out = [];
  const next = ["'", '"', ';'].map((ch) => forwardIndexOf(code, ch));
  const n = code.length;
  // what follows the clause that ends at `stop` (statements that start further back but end at the same
  // place share it, so it's worked out once)
  const tail = (stop) => {
    if (code[stop] === ';') return null;
    let e = stop + 1;
    while (e < n && code[e] !== '"' && code[e] !== "'" && (!spaced || code[e] !== '\n')) e++;
    if (e === stop + 1 || e >= n || code[e] === '\n') return null;
    let s = stop;
    while (s > 0 && SPACE.test(code[s - 1])) s--;
    if ((spaced && s === stop) || s < 4 || code.slice(s - 4, s) !== 'from') return null;
    let t = s - 4;
    while (t > 0 && SPACE.test(code[t - 1])) t--;
    if (spaced && t === s - 4) return null;
    return { clauseEnd: t, spec: code.slice(stop + 1, e), end: e + 1 };
  };
  let end = 0, memoAt = -1, memo = null;
  for (const h of code.matchAll(head)) {
    if (h.index < end) continue;
    let p = h.index + h[0].length;
    if (!SPACE.test(code[p] ?? '')) continue;
    while (p < n && SPACE.test(code[p])) p++;
    if (code[p] === '(') continue; // a dynamic import, which loads a module when it runs
    let stop = -1;
    for (const f of next) { const i = f(p); if (i >= 0 && (stop < 0 || i < stop)) stop = i; }
    if (stop < 0) break;
    if (stop !== memoAt) { memoAt = stop; memo = tail(stop); }
    if (!memo || memo.clauseEnd <= p) continue;
    out.push({ index: h.index, clause: code.slice(p, memo.clauseEnd), spec: memo.spec, end: memo.end });
    end = memo.end;
  }
  return out;
}

/**
 * A JSON file Floorplan, an agent or a person wrote (architecture.json, descriptions, recent-work.json, plan.json…),
 * parsed strictly. A byte order mark at the start is skipped: Windows PowerShell's Set-Content and Out-File, and
 * some editors, write one, and JSON.parse rejects it. Throws like JSON.parse for anything else that isn't JSON.
 */
export function readJsonFile(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

/**
 * The top-level arguments of a JavaScript call whose "(" ends just before `start`, as strings: commas and
 * brackets inside strings, nested calls, objects and arrays don't split them. null when the call isn't
 * closed within `limit` characters (or a bracket doesn't match), so a stray "(" costs at most that much.
 * The list's `end` is the index of the closing ")".
 */
export function callArgs(src, start, limit = 4000) {
  const args = [];
  let depth = 0, quote = '', from = start;
  for (let i = start; i < Math.min(src.length, start + limit); i++) {
    const c = src[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      if (depth) { depth--; continue; }
      if (c !== ')') return null;
      args.push(src.slice(from, i));
      return Object.assign(args.filter((a) => a.trim()), { end: i });
    } else if (c === ',' && !depth) { args.push(src.slice(from, i)); from = i + 1; }
  }
  return null;
}

/** Config files bigger than this aren't read: no real tsconfig.json or package.json comes close. */
export const MAX_CONFIG_BYTES = 1024 * 1024;
/** Config files readJsonLoose left unread because of their size, as { path, bytes } (the scan reports them). */
export const skippedConfigs = [];
export function readJsonLoose(file) {
  try {
    const bytes = fs.statSync(file).size;
    if (bytes > MAX_CONFIG_BYTES) { skippedConfigs.push({ path: file, bytes }); return null; }
    return JSON.parse(stripJsonComments(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')));
  } catch {
    return null;
  }
}

// flags that never take a value, so `--json <root>` still reads <root> as the codebase root
const SWITCHES = new Set(['json', 'unattended']);

export function parseArgs(argv, defaults = {}) {
  const out = { _: [], ...defaults };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      // only the first = splits, so a value can hold one (--editor=idea://open?file={path}&line={line})
      const eq = a.indexOf('='), k = eq < 0 ? a.slice(2) : a.slice(2, eq), v = eq < 0 ? undefined : a.slice(eq + 1);
      if (v !== undefined) out[k] = v;
      else if (!SWITCHES.has(k) && argv[i + 1] && !argv[i + 1].startsWith('--')) out[k] = argv[++i];
      else out[k] = true;
    } else out._.push(a);
  }
  return out;
}

// ---------- running without an agent session ----------

/**
 * Unattended mode: Floorplan run in CI, from a script or from your own tooling, with nobody there to ask.
 * FLOORPLAN_UNATTENDED=1 switches it on. It's an environment variable so it reaches the scripts another
 * script runs (refresh.mjs runs scan.mjs and build.mjs). In unattended mode nothing is written outside the
 * map folder, the map names no agent, and failures exit non-zero. See docs/unattended.md.
 */
export const isUnattended = (env = process.env) => /^(1|true|yes|on)$/i.test(String(env.FLOORPLAN_UNATTENDED || '').trim());

/** Reads --unattended (which sets FLOORPLAN_UNATTENDED for this script and the ones it runs); true when on. */
export function unattendedMode(args = {}, env = process.env) {
  if (args.unattended === true) env.FLOORPLAN_UNATTENDED = '1';
  return isUnattended(env);
}

/**
 * --json: prints one JSON object on stdout and nothing else there. With `code`, exits with it once the
 * output has been written (a pipe may still be taking it when process.exit would cut it short).
 */
export async function printJson(obj, code) {
  await new Promise((resolve) => process.stdout.write(JSON.stringify(obj, null, 2) + '\n', resolve));
  if (code !== undefined) process.exit(code);
}

export const fmtNum = (n) => n >= 10000 ? (n / 1000).toFixed(0) + 'k' : n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n);

/**
 * The files a map leaves out because of their kind (docs, config, asset…): only the kinds in architecture.json's
 * "include" are mapped, code alone by default, so a board that looks small isn't mistaken for a scan that missed
 * things. Returns { byCategory } (biggest first) and the report line saying so, or a null line when nothing is left out.
 * `ignored`: files of an included kind that architecture.json's "ignore" leaves out, when known.
 */
export function notMapped(files, include, ignored) {
  const counts = {};
  for (const f of files) if (!include.includes(f.category)) counts[f.category] = (counts[f.category] || 0) + 1;
  const byCategory = Object.fromEntries(Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
  const parts = Object.entries(byCategory).map(([k, v]) => `${v} ${k}`);
  if (ignored) parts.push(`${ignored} left out by "ignore"`);
  const example = ['docs', 'config'].find((k) => byCategory[k]) || Object.keys(byCategory)[0];
  const hint = example
    ? ` (the map shows ${include.join(' + ') || 'no'} files; to add a kind, list it in "include" in architecture.json, e.g. "include": ${JSON.stringify([...include, example]).replace(/,/g, ', ')})`
    : '';
  return { byCategory, ...(ignored === undefined ? {} : { ignored }), line: parts.length ? `NOT MAPPED  ${parts.join(' · ')}${hint}` : null };
}

// ---------- a path inside its own repository ----------
// In a workspace of several repositories a file's path starts with its repository's folder, whose name (docs, demo,
// examples, tests) says nothing about whether the file is a test or an example. Every check that judges a file by
// its folders uses the path inside the repository: pathInRepo for a scanned file (it carries its repo),
// inRepoPath for a bare path from the map (the deepest repository folder that holds it is taken off).
/** @param {{ path: string, repo?: string | null }} f */
export const pathInRepo = (f) => (f.repo && f.repo !== '.' && f.path.startsWith(f.repo + '/') ? f.path.slice(f.repo.length + 1) : f.path);
/** @param {{ path?: string }[] | undefined} repos @param {string} p */
export const inRepoPath = (repos, p) => {
  let best = '';
  for (const r of repos || []) { const d = r && typeof r.path === 'string' ? r.path : ''; if (d && d !== '.' && p.startsWith(d + '/') && d.length > best.length) best = d; }
  return best ? p.slice(best.length + 1) : p;
};
