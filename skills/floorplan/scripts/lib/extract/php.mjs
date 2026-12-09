// PHP and Laravel: imports, symbols, routes, calls and pages.
// Part of extract.mjs, split by language: the entry point re-exports what the rest of the plugin uses.
import { forwardIndexOf } from '../common.mjs';
import { all, blank, lineIndex } from './text.mjs';
import { extractCalls } from './calls.mjs';
import { commentBefore } from './docs.mjs';

// ---------- PHP ----------

/** Just past the closing quote of the PHP string starting at i (single, double or backtick; may span lines). */
function phpStringEnd(s, i) {
  const q = s[i];
  let j = i + 1;
  while (j < s.length && s[j] !== q) j += s[j] === '\\' ? 2 : 1;
  return Math.min(j + 1, s.length);
}

/**
 * PHP with comments blanked and offsets kept. The text outside <?php … ?> is blanked too, so an apostrophe
 * in a template's HTML can't start a "string"; strings stay as written; a heredoc becomes a quoted run of
 * blanks the same size. `#[…]` is an attribute, not a comment.
 */
export function stripPhp(src) {
  let out = '';
  let php = false;
  for (let i = 0; i < src.length;) {
    if (!php) {
      const j = src.indexOf('<?', i);
      out += blank(src.slice(i, j < 0 ? src.length : j));
      if (j < 0) break;
      const tag = /^<\?(?:php\b|=)?/i.exec(src.slice(j, j + 5))[0];
      out += tag; i = j + tag.length; php = true;
      continue;
    }
    const c = src[i];
    if (c === "'" || c === '"' || c === '`') { const j = phpStringEnd(src, i); out += src.slice(i, j); i = j; continue; }
    if (c === '<' && src.startsWith('<<<', i)) {
      const m = /^<<<[ \t]*(["']?)([A-Za-z_]\w*)\1\r?\n/.exec(src.slice(i, i + 100));
      if (m) {
        const close = new RegExp(`\\n[ \\t]*${m[2]}\\b`, 'g');
        close.lastIndex = i + m[0].length - 1;
        const cm = close.exec(src);
        const end = cm ? cm.index + cm[0].length : src.length;
        out += "'" + blank(src.slice(i + 1, end - 1)) + "'";
        i = end;
        continue;
      }
    }
    if (c === '?' && src[i + 1] === '>') { out += '?>'; i += 2; php = false; continue; }
    let end = -1;
    if (c === '/' && src[i + 1] === '*') { end = src.indexOf('*/', i + 2); end = end < 0 ? src.length : end + 2; }
    else if ((c === '/' && src[i + 1] === '/') || (c === '#' && src[i + 1] !== '[')) {
      end = i;
      while (end < src.length && src[end] !== '\n' && !(src[end] === '?' && src[end + 1] === '>')) end++;
    }
    if (end >= 0) { out += blank(src.slice(i, end)); i = end; continue; }
    out += c;
    i++;
  }
  return out;
}

/** PHP from stripPhp with the inside of every string blanked too (quotes and offsets kept), for finding code in it. */
export function phpBare(code) {
  let bare = '';
  for (let i = 0; i < code.length;) {
    const c = code[i];
    if (c === "'" || c === '"' || c === '`') { const j = phpStringEnd(code, i); bare += c + blank(code.slice(i + 1, j - 1)) + (j - i > 1 ? c : ''); i = j; continue; }
    bare += c; i++;
  }
  return bare;
}

/**
 * Where the brackets of bare PHP (phpBare) close, found in one pass: close(open) is just past the bracket that
 * closes the one at `open`, or the end of the text when none does. (Counting afresh from every bracket would read
 * a file of unclosed brackets once per bracket.) The offsets are the same in the code phpBare was made from.
 */
export function phpBrackets(bare) {
  const ends = new Int32Array(bare.length);
  const open = [];
  for (let i = 0; i < bare.length; i++) {
    const c = bare.charCodeAt(i);
    if (c === 40 || c === 91 || c === 123) open.push(i);
    else if ((c === 41 || c === 93 || c === 125) && open.length) ends[open.pop()] = i + 1;
  }
  return (at) => ends[at] || bare.length;
}

/**
 * How much of a PHP file may be read again. Nested route groups, closures and lists are read once for every
 * level they sit in: a few times over in real code, but thousands of times in a file built of thousands of
 * unclosed levels. spend(n) answers false once the allowance is used up, and the caller then treats what it
 * wanted to read as unknown (a closure isn't "only redirects", a list is empty), never as safe.
 */
export function phpBudget(size) {
  let left = 8 * size + 2_000_000;
  const spend = (n) => (left -= n) >= 0;
  spend.left = () => Math.max(0, left);
  return spend;
}

/** The top-level comma-separated parts of an argument list or array's inside (text), each trimmed. */
export function phpSplit(text) {
  const out = [];
  let depth = 0, from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "'" || c === '"' || c === '`') { i = phpStringEnd(text, i) - 1; continue; }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ',' && depth === 0) { out.push(text.slice(from, i).trim()); from = i + 1; }
  }
  const last = text.slice(from).trim();
  if (last) out.push(last);
  return out;
}

/**
 * phpSplit for code[from, to), stepping over brackets with close (phpBrackets) instead of reading inside them,
 * so an argument list costs its own length however much is nested in it. `.starts` holds where each part starts.
 */
export function phpParts(code, bare, close, from, to) {
  const out = [];
  out.starts = [];
  const push = (a, b, last) => {
    const raw = code.slice(a, b), t = raw.trim();
    if (t || !last) { out.push(t); out.starts.push(a + raw.length - raw.trimStart().length); }
  };
  let start = from;
  for (let i = from; i < to; i++) {
    const c = bare.charCodeAt(i);
    if (c === 40 || c === 91 || c === 123) i = close(i) - 1;
    else if (c === 44) { push(start, i, false); start = i + 1; }
  }
  push(start, Math.min(to, code.length), true);
  return out;
}

/** A plain PHP string literal's value, or null (a double-quoted string with variables in it isn't plain). */
export function phpStr(t) {
  const m = /^(['"])((?:\\.|(?!\1)[^\\])*)\1$/s.exec((t || '').trim());
  if (!m || (m[1] === '"' && /\$[{A-Za-z_]/.test(m[2]))) return null;
  return m[2].replace(/\\(['"\\$])/g, '$1');
}
/** The inside of an array literal ([…] or array(…)), or null. */
export const phpArrayBody = (t) => /^(?:\[([\s\S]*)\]|array\s*\(([\s\S]*)\))$/i.exec((t || '').trim())?.slice(1).find((x) => x != null) ?? null;
/** A named argument (`apiPrefix: 'v1'`) as [name, value], or [null, text]. */
export const phpNamed = (t) => { const m = /^([A-Za-z_]\w*)\s*:(?!:)\s*([\s\S]*)$/.exec(t); return m ? [m[1], m[2]] : [null, t]; };
/** `key => value` pairs of an array literal. */
export function phpPairs(t) {
  const body = phpArrayBody(t);
  if (body == null) return [];
  return phpSplit(body).map((part) => {
    let depth = 0;
    for (let i = 0; i < part.length - 1; i++) {
      const c = part[i];
      if (c === "'" || c === '"') { i = phpStringEnd(part, i) - 1; continue; }
      if ('([{'.includes(c)) depth++; else if (')]}'.includes(c)) depth--;
      else if (depth === 0 && c === '=' && part[i + 1] === '>') return [phpStr(part.slice(0, i)), part.slice(i + 2).trim()];
    }
    return [null, part];
  });
}
/** Looks like an array literal, without reading it. */
const phpIsArray = (t) => (t.startsWith('[') && t.endsWith(']')) || (/^array\s*\(/i.test(t) && t.endsWith(')'));

const PHP_NOT_CLASS = new Set('self static parent array string int integer float double bool boolean void mixed never null false true iterable callable object resource fn function new return use namespace class interface trait enum extends implements instanceof insteadof as list print echo yield match case default if else elseif while for foreach do switch try catch finally throw clone include require include_once require_once global const var isset unset empty eval exit die declare abstract final readonly public protected private'.split(' '));
const PHP_NAME = String.raw`\\?[A-Za-z_]\w*(?:\\[A-Za-z_]\w*)*`;
const PHP_REFS = [
  new RegExp(String.raw`\bnew\s+(${PHP_NAME})`, 'g'),
  new RegExp(String.raw`(?<![\w$\\>:])(${PHP_NAME})\s*::`, 'g'),
  new RegExp(String.raw`\binstanceof\s+(${PHP_NAME})`, 'g'),
  new RegExp(String.raw`\b(?:implements|extends)\s+(${PHP_NAME}(?:\s*,\s*${PHP_NAME})*)`, 'g'),
  new RegExp(String.raw`\bcatch\s*\(\s*(${PHP_NAME}(?:\s*\|\s*${PHP_NAME})*)`, 'g'),
  // parameter types (Foo $x, ?Bar $y, A|B $z, promoted `private readonly Repo $repo`) and return types `): ?Foo`
  new RegExp(String.raw`[(,]\s*(?:(?:public|protected|private|readonly)\s+)*\??(${PHP_NAME}(?:\s*[|&]\s*\??${PHP_NAME})*)\s+&?(?:\.\.\.)?\$`, 'g'),
  new RegExp(String.raw`\)\s*:\s*\??(${PHP_NAME}(?:\s*[|&]\s*\??${PHP_NAME})*)`, 'g'),
  new RegExp(String.raw`\b(?:public|protected|private|var)\s+(?:(?:static|readonly)\s+)*\??(${PHP_NAME})\s+\$`, 'g'),
  new RegExp(String.raw`#\[\s*(${PHP_NAME})`, 'g'),
];

/** Resolves a class name written in this file to its full name, the way PHP does: `use` aliases, then the namespace. */
function phpClassResolver(ns, uses) {
  return (name) => {
    if (!name) return null;
    name = name.trim();
    if (name.startsWith('\\')) return name.slice(1);
    const [head, ...rest] = name.split('\\');
    if (PHP_NOT_CLASS.has(head.toLowerCase()) && !rest.length) return null;
    const alias = uses.get(head.toLowerCase());
    if (alias) return [alias, ...rest].join('\\');
    if (head.toLowerCase() === 'namespace') return [ns, ...rest].filter(Boolean).join('\\');
    return ns ? `${ns}\\${name}` : name;
  };
}

/**
 * A path written in PHP (`__DIR__.'/api/v2.php'`, `base_path('routes/web.php')`, `dirname(__DIR__).'/x.php'`,
 * with loop variables filled in from vars) as an import spec: './…' relative to this file, '@base/…' relative
 * to the app's root (the folder holding composer.json). Null when it can't be worked out without running it.
 */
function phpPath(text, vars = {}) {
  const parts = [];
  let depth = 0, from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "'" || c === '"') { i = phpStringEnd(text, i) - 1; continue; }
    if (c === '(' || c === '[') depth++; else if (c === ')' || c === ']') depth--;
    else if (c === '.' && depth === 0 && text[i + 1] !== '.' && text[i - 1] !== '.') { parts.push(text.slice(from, i).trim()); from = i + 1; }
  }
  parts.push(text.slice(from).trim());
  let base = null, out = '';
  for (const [k, p] of parts.entries()) {
    let m;
    const s = phpStr(p);
    if (s != null) { out += s; continue; }
    if (/^\$\w+$/.test(p) && typeof vars[p.slice(1)] === 'string') { out += vars[p.slice(1)]; continue; }
    if (k > 0) return null;
    if (/^(__DIR__|dirname\(\s*__FILE__\s*\))$/.test(p)) base = '.';
    else if ((m = /^dirname\(\s*__DIR__\s*(?:,\s*(\d+)\s*)?\)$/.exec(p))) base = Array(Number(m[1] || 1)).fill('..').join('/');
    else if ((m = /^(base|app)_path\(\s*(?:(['"])([^'"]*)\2)?\s*\)$/.exec(p))) base = '@base' + (m[1] === 'app' ? '/app' : '') + (m[3] ? '/' + m[3].replace(/^\/+/, '') : '');
    else return null;
  }
  if (base == null) return out ? (out.startsWith('/') ? '.' + out : out) : null;
  return (base + '/' + out.replace(/^\/+/, '')).replace(/\/+$/, '');
}
// a path is a short expression: anything longer isn't one (and reading it would cost its length)
const PHP_PATH_MAX = 2000;

/**
 * Files this one loads by path, `require __DIR__.'/x.php';` and the like, as [{ at, spec }]. Each statement runs
 * to the next `;`, found by a search that only moves forward, so a file of `require` with no `;` is read once.
 */
function phpRequires(code, bare, close) {
  const out = [];
  const semi = forwardIndexOf(bare, ';');
  for (const m of bare.matchAll(/\b(?:require|include)(?:_once)?\b/g)) {
    let from = m.index + m[0].length;
    const end = semi(from);
    if (end < 0 || end - from > PHP_PATH_MAX) continue;
    while (from < end && /\s/.test(bare[from])) from++;
    let to = end;
    while (to > from && /\s/.test(bare[to - 1])) to--;
    // require(…); the parentheses around the whole path aren't part of it
    if (bare[from] === '(' && close(from) === to) { from++; to--; }
    const spec = phpPath(code.slice(from, to));
    if (spec) out.push({ at: m.index, spec });
  }
  return out;
}

const ROUTE_METHODS = { get: ['GET'], post: ['POST'], put: ['PUT'], patch: ['PATCH'], delete: ['DELETE'], options: ['OPTIONS'], any: ['ANY'] };
const RESOURCE_ACTIONS = [
  ['index', 'GET', ''], ['create', 'GET', '/create'], ['store', 'POST', ''], ['show', 'GET', '/{id}'],
  ['edit', 'GET', '/{id}/edit'], ['update', 'PUT', '/{id}'], ['update', 'PATCH', '/{id}'], ['destroy', 'DELETE', '/{id}'],
];
const SINGLETON_ACTIONS = [['create', 'GET', '/create'], ['store', 'POST', ''], ['show', 'GET', ''], ['edit', 'GET', '/edit'], ['update', 'PUT', ''], ['update', 'PATCH', ''], ['destroy', 'DELETE', '']];
const joinUri = (...parts) => parts.map((p) => (p || '').replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');
// What a closure endpoint could hand out that isn't public: the database, the signed-in user, the request, the session, config…
const PHP_READS_PRIVATE = /\bDB\s*::|\b[A-Z]\w*\s*::\s*(?:query|where\w*|find\w*|all|first\w*|with|latest|oldest|paginate|get|pluck|count|select)\s*\(|->\s*(?:get|first|find\w*|paginate|pluck|count|sum|exists)\s*\(|\$request\b|\brequest\s*\(|\bauth\s*\(|\bAuth\s*::|\bsession\s*\(|\bcache\s*\(|\bCache\s*::|\bStorage\s*::|\bconfig\s*\(|\benv\s*\(|\bfile_get_contents\s*\(|\bview\s*\(|\bInertia\b|\binertia\s*\(/;
const ONLY_REDIRECT = /^(?:redirect\s*\(|Redirect\s*::|to_route\s*\(|back\s*\(|new\s+\\?(?:[\w\\]*\\)?RedirectResponse\b)/;
/** A closure endpoint that only redirects, or touches nothing private (a fixed answer): nothing to protect. */
function quietClosure(text) {
  if (!text) return false;
  const arrow = /^(?:static\s+)?fn\b[^=]*=>\s*([\s\S]*)$/.exec(text);
  // what each return starts with is enough to tell a redirect
  const returns = arrow ? [arrow[1]] : [...text.matchAll(/\breturn\s+([^;]{1,80})/g)].map((m) => m[1]);
  if (returns.length && returns.every((r) => ONLY_REDIRECT.test(r.trim()))) return true;
  return !PHP_READS_PRIVATE.test(text);
}
const singular = (w) => w.replace(/-/g, '_').replace(/ies$/, 'y').replace(/(ss|sh|ch|x)es$/, '$1').replace(/([^s])s$/, '$1');
// route groups nested deeper than this add nothing more to the routes inside (real route files nest a few deep)
const MAX_GROUP_DEPTH = 64;
// and a route file loads at most this many others
const MAX_ROUTE_FILES = 1000;

/**
 * Laravel's routes in one file: Route::get/post/…/match/any, resource and apiResource (with only/except),
 * Route::inertia and Route::view, under prefix / name / middleware / controller groups (chained or the
 * older Route::group([...]) form), plus the route files this one loads inside a group: require __DIR__.'/x.php',
 * ->group(base_path('routes/x.php')), files required in a loop over a fixed list, and bootstrap/app.php's
 * withRouting(web:, api:). Groups' prefixes, names and middleware are applied to each route here; a loaded
 * file becomes a mount, so routes.mjs carries them into it.
 * Patterns run on bare (strings blanked), values are read from code; close and spend are phpBrackets and phpBudget.
 */
function laravelRoutes(code, bare, close, spend, at, cls, requires) {
  const routes = [], mounts = [], groups = [], includes = [];
  const arrayBody = (t) => (t && spend(t.length) ? phpArrayBody(t) : null);
  const strList = (t) => { const s = phpStr(t); if (s != null) return [s]; const b = arrayBody(t); return b == null ? [] : phpSplit(b).map(phpStr).filter((x) => x != null); };
  // middleware names: 'auth:sanctum', ['auth', 'verified'], EnsureStaff::class (kept as its class name)
  const mwList = (args) => args.flatMap((a) => { const b = phpIsArray(a) ? arrayBody(a) : null; return b != null ? phpSplit(b) : [a]; })
    .map((t) => { const s = phpStr(t); if (s != null) return s; const m = /^(\\?[\w\\]+)::class/.exec(t.trim()); return m ? m[1].split('\\').pop() : null; }).filter(Boolean);
  const classOf = (t) => { const m = /^(\\?[\w\\]+)\s*::\s*class$/.exec((t || '').trim()); return m ? cls(m[1]) : null; };
  const action = (t, attrs) => {
    t = (t || '').trim();
    let m;
    if ((m = /^\[\s*(\\?[\w\\]+)\s*::\s*class\s*,\s*(['"])(\w+)\2\s*,?\s*\]$/.exec(t))) return { cls: cls(m[1]), fn: m[3] };
    const c = classOf(t);
    if (c) return { cls: c, fn: '__invoke' };
    const s = phpStr(t);
    if (s != null && (m = /^([\w\\]+)@(\w+)$/.exec(s))) return { cls: m[1].includes('\\') ? m[1].replace(/^\\/, '') : `${attrs.ns || 'App\\Http\\Controllers'}\\${m[1]}`, fn: m[2] };
    if (s != null && /^\w+$/.test(s) && attrs.controller) return { cls: attrs.controller, fn: s };
    return null; // a closure, a variable or something only running the app would tell
  };
  const fresh = () => ({ prefix: '', as: '', mw: [], without: [], controller: null, ns: null });
  const merge = (a, b) => ({ prefix: joinUri(a.prefix, b.prefix), as: a.as + b.as, mw: [...a.mw, ...b.mw], without: [...a.without, ...b.without], controller: b.controller || a.controller, ns: b.ns ? (a.ns && !b.ns.startsWith('\\') ? `${a.ns}\\${b.ns}` : b.ns.replace(/^\\/, '')) : a.ns });
  const applyAttr = (attrs, name, args) => {
    switch (name) {
      case 'prefix': attrs.prefix = joinUri(attrs.prefix, phpStr(args[0]) || ''); return true;
      case 'name': case 'as': attrs.as += phpStr(args[0]) || ''; return true;
      case 'middleware': attrs.mw.push(...mwList(args)); return true;
      case 'withoutMiddleware': attrs.without.push(...mwList(args)); return true;
      case 'controller': attrs.controller = classOf(args[0]) || attrs.controller; return true;
      case 'namespace': attrs.ns = phpStr(args[0]) || attrs.ns; return true;
      case 'can': attrs.mw.push('can:' + args.map((a) => phpStr(a) ?? (a.length <= 200 ? a : '…')).join(',')); return true;
      default: return /^(domain|where\w*|scopeBindings|withoutScopedBindings|withTrashed|missing|defaults)$/.test(name);
    }
  };
  const arrayAttrs = (t) => {
    const attrs = fresh();
    if (!spend(t.length)) return attrs;
    for (const [k, v] of phpPairs(t)) {
      if (k === 'prefix') attrs.prefix = phpStr(v) || '';
      else if (k === 'as') attrs.as = phpStr(v) || '';
      else if (k === 'middleware') attrs.mw = mwList([v]);
      else if (k === 'excluded_middleware' || k === 'withoutMiddleware') attrs.without = mwList([v]);
      else if (k === 'controller') attrs.controller = classOf(v);
      else if (k === 'namespace') attrs.ns = phpStr(v);
    }
    return attrs;
  };
  /** The body of a closure argument in code[start, end) as [from, to]: function (…) use (…): T { body } or fn (…) => body. */
  const closureBody = (start, end) => {
    const head = /\s*(?:static\s+)?(function|fn)\s*&?\s*\(/y;
    head.lastIndex = start;
    const m = head.exec(bare);
    if (!m || head.lastIndex > end) return null;
    const next = (re, from) => { re.lastIndex = from; return re.exec(bare) && re.lastIndex <= end ? re.lastIndex : -1; };
    let p = close(head.lastIndex - 1);
    if (m[1] === 'fn') { const body = next(/\s*(?::[\s\w\\|&?]{1,300})?=>/y, p); return body < 0 ? null : [body, end]; }
    const use = next(/\s*use\s*\(/y, p);
    if (use >= 0) p = close(use - 1);
    const brace = next(/\s*(?::[\s\w\\|&?]{1,300})?\{/y, p);
    return brace < 0 ? null : [brace, close(brace - 1) - 1];
  };
  const argsOf = (c) => phpParts(code, bare, close, c.open + 1, c.close - 1);
  // closures kept in a variable ($legacy = static fn () => …;): where each variable's first one starts
  const varClosures = new Map();
  for (const m of bare.matchAll(/\$(\w+)\s*=\s*(?=(?:static\s+)?(?:fn|function)\b)/g)) if (!varClosures.has(m[1])) varClosures.set(m[1], m.index + m[0].length);
  const varText = new Map();
  /** An inline closure's text, or the closure a variable holds, within the file's allowance; null when unknown. */
  const closureText = (t) => {
    t = (t || '').trim();
    const v = /^\$(\w+)$/.exec(t);
    if (!v) return /^(?:static\s+)?(?:fn|function)\b/.test(t) && spend(t.length) ? t : null;
    if (varText.has(v[1])) return varText.get(v[1]);
    const from = varClosures.get(v[1]);
    let text = null;
    if (from != null) {
      // to the `;` that ends the assignment, stepping over brackets, and no further than the allowance left
      const stop = Math.min(bare.length, from + spend.left());
      let j = from;
      for (; j < stop && bare[j] !== ';'; j++) if ('([{'.includes(bare[j])) j = close(j) - 1;
      if (spend(j - from) && j < stop) text = code.slice(from, j).trim();
    }
    varText.set(v[1], text);
    return text;
  };
  /** One `Route::…` chain: a list of calls joined by -> (or the first by ::). */
  const chainAt = (i) => {
    const calls = [];
    const head = /([A-Za-z_]\w*)\s*\(/y, arrow = /\s*\??->\s*/y;
    for (;;) {
      head.lastIndex = i;
      const m = head.exec(bare);
      if (!m) break;
      const open = i + m[0].length - 1;
      calls.push({ name: m[1], open, close: close(open) });
      arrow.lastIndex = calls[calls.length - 1].close;
      const a = arrow.exec(bare);
      if (!a) break;
      i = arrow.lastIndex;
    }
    return calls;
  };

  const chains = [];
  for (const m of bare.matchAll(/(?<![\w$\\>])\\?(?:Illuminate\\Support\\Facades\\)?Route\s*::\s*/g)) chains.push({ at: m.index, line: at(m.index), calls: chainAt(m.index + m[0].length) });
  // groups first (any order of files works, nesting is by position)
  for (const ch of chains) {
    const pre = fresh();
    for (const c of ch.calls) {
      if (c.name === 'group') {
        const args = argsOf(c);
        let attrs = pre, k = 0;
        if (args.length > 1 && phpIsArray(args[0])) { attrs = merge(pre, arrayAttrs(args[0])); k = 1; }
        const target = args[k], tStart = args.starts[k];
        const body = target ? closureBody(tStart, tStart + target.length) : null;
        if (body) groups.push({ start: body[0], end: body[1], attrs });
        else { const spec = target && target.length <= PHP_PATH_MAX && phpPath(target); if (spec) includes.push({ spec, at: ch.at, line: ch.line, attrs }); }
        break;
      }
      if (ROUTE_METHODS[c.name] || /^(match|view|inertia|resources?|apiResources?|singleton|apiSingleton|redirect|permanentRedirect|fallback)$/.test(c.name)) break;
      applyAttr(pre, c.name, argsOf(c));
    }
  }
  // Groups nest the way their brackets do, so each has a parent, and its context (its own attributes on top of its
  // parents') is worked out once. A position's context is that of the innermost group around it.
  groups.sort((a, b) => a.start - b.start || b.end - a.end);
  const around = [];
  for (const g of groups) {
    while (around.length && around[around.length - 1].end <= g.start) around.pop();
    g.parent = around[around.length - 1] || null;
    g.depth = g.parent ? g.parent.depth + 1 : 0;
    g.ctx = g.depth >= MAX_GROUP_DEPTH ? g.parent.ctx : merge(g.parent ? g.parent.ctx : fresh(), g.attrs);
    around.push(g);
  }
  const contextAt = (pos) => {
    let lo = 0, hi = groups.length - 1, g = null;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (groups[mid].start <= pos) { g = groups[mid]; lo = mid + 1; } else hi = mid - 1; }
    for (let up = 0; g && pos >= g.end && up < MAX_GROUP_DEPTH; up++) g = g.parent;
    return g && pos < g.end ? g.ctx : fresh();
  };
  const finalMw = (attrs) => attrs.mw.filter((x) => !attrs.without.includes(x) && !attrs.without.includes(x.split(':')[0]));

  for (const ch of chains) {
    const ctx = contextAt(ch.at);
    const pre = fresh();
    let i = 0;
    for (; i < ch.calls.length; i++) {
      const c = ch.calls[i];
      if (c.name === 'group') { i = ch.calls.length; break; }
      if (ROUTE_METHODS[c.name] || /^(match|view|inertia|resources?|apiResources?|singleton|apiSingleton)$/.test(c.name)) break;
      if (!applyAttr(pre, c.name, argsOf(c))) { i = ch.calls.length; break; }
    }
    const reg = ch.calls[i];
    if (!reg) continue;
    const args = argsOf(reg);
    // what follows the registration: ->name('x'), ->middleware(…), ->only([...]) …
    const own = fresh();
    let only = null, except = null;
    for (const c of ch.calls.slice(i + 1)) {
      const a = argsOf(c);
      if (c.name === 'only') only = a.flatMap(strList);
      else if (c.name === 'except') except = a.flatMap(strList);
      else applyAttr(own, c.name, a);
    }
    const attrs = merge(merge(ctx, pre), own);
    const base = merge(ctx, pre);
    const push = (method, uri, act, name, extra = {}) => routes.push({
      method, path: '/' + joinUri(base.prefix, uri), var: null, line: ch.line, framework: 'laravel',
      ...(name ? { routeName: base.as + name } : {}), ...(finalMw(attrs).length ? { mw: finalMw(attrs) } : {}), ...(act?.cls ? { action: act } : {}), ...extra,
    });
    if (ROUTE_METHODS[reg.name] || reg.name === 'match') {
      const [methods, uriT, actT] = reg.name === 'match' ? [strList(args[0]).map((x) => x.toUpperCase()), args[1], args[2]] : [ROUTE_METHODS[reg.name], args[0], args[1]];
      const uri = phpStr(uriT);
      if (uri == null) continue;
      const act = action(actT, attrs);
      const quiet = !act && quietClosure(closureText(actT));
      for (const method of methods) if (method !== 'HEAD') push(method, uri, act, own.as || null, quiet ? { quiet: true } : {});
    } else if (reg.name === 'view' || reg.name === 'inertia') {
      const uri = phpStr(args[0]), page = phpStr(args[1]);
      if (uri == null) continue;
      // a page or view with no controller of its own: a fixed page
      push('GET', uri, null, own.as || null, { ...(reg.name === 'inertia' && page ? { page } : {}), quiet: true });
    } else if (/^(api)?(resource|singleton)s?$/i.test(reg.name)) {
      const api = reg.name.startsWith('api');
      const single = /singleton/i.test(reg.name);
      const list = /s$/.test(reg.name) ? (args[0] && spend(args[0].length) ? phpPairs(args[0]) : []) : [[phpStr(args[0]), args[1]]];
      for (const [name, ctrlT] of list) {
        if (!name) continue;
        const ctrl = classOf(ctrlT);
        // photos.comments → photos/{photo}/comments/{comment}
        const segs = name.split('.');
        const uriBase = segs.map((s, k) => k < segs.length - 1 ? `${s}/{${singular(s)}}` : s).join('/');
        for (const [fn, method, tail] of single ? SINGLETON_ACTIONS : RESOURCE_ACTIONS) {
          if (api && (fn === 'create' || fn === 'edit')) continue;
          if ((only && !only.includes(fn)) || (except && except.includes(fn))) continue;
          push(method, uriBase + tail.replace('{id}', `{${singular(segs[segs.length - 1])}}`), ctrl ? { cls: ctrl, fn } : null, `${name}.${fn}`);
        }
      }
    }
  }

  // route files loaded from this one: require/include inside (or outside) a group, and files required in a loop
  for (const r of requires) if (/\.php$/i.test(r.spec)) includes.push({ spec: r.spec, at: r.at, line: at(r.at), attrs: fresh() });
  // (the list can't hold brackets, so each look for its end stops at the next one: a file of `foreach ([` is read once)
  for (const m of bare.matchAll(/\bforeach\s*\(\s*(\[[^\]()]*\]|array\s*\([^()]*\))\s+as\s+\$(\w+)\s*\)\s*\{/dg)) {
    const brace = m.index + m[0].length - 1, end = close(brace);
    // a loop that loads route files is a few lines long; a longer one is doing something else
    if (end - brace > 4000 || !spend(end - brace)) continue;
    const items = strList(code.slice(...m.indices[1]));
    if (!items.length) continue;
    const body = code.slice(brace + 1, end - 1);
    if (!/\b(require|include)(_once)?\b/.test(body)) continue;
    // the path built from the loop variable: required directly, or kept in a variable first
    const exprs = [...body.matchAll(new RegExp(String.raw`([^;=(\n]{0,300}\$${m[2]}\b[^;)\n]{0,300}\.php['"])`, 'g'))].map((x) => x[1].trim());
    for (const it of items) for (const e of exprs) {
      const spec = phpPath(e, { [m[2]]: it });
      if (spec) includes.push({ spec, at: m.index, line: at(m.index), attrs: fresh() });
    }
  }
  // bootstrap/app.php: ->withRouting(web: …, api: …, apiPrefix: 'api')
  for (const m of bare.matchAll(/\bwithRouting\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const named = Object.fromEntries(phpParts(code, bare, close, open + 1, close(open) - 1).map(phpNamed).filter(([k]) => k));
    const files = (t) => { const b = t && phpIsArray(t) ? arrayBody(t) : null; return (b != null ? phpSplit(b) : t ? [t] : []).filter((x) => x.length <= PHP_PATH_MAX).map((x) => phpPath(x)).filter(Boolean); };
    for (const spec of files(named.web)) includes.push({ spec, at: m.index, line: at(m.index), attrs: { ...fresh(), mw: ['web'] } });
    for (const spec of files(named.api)) includes.push({ spec, at: m.index, line: at(m.index), attrs: { ...fresh(), prefix: phpStr(named.apiPrefix) ?? 'api', mw: ['api'] } });
  }
  const seen = new Set();
  for (const inc of includes) {
    if (mounts.length >= MAX_ROUTE_FILES) break;
    const a = merge(contextAt(inc.at), inc.attrs);
    const key = `${inc.spec}|${a.prefix}|${a.as}`;
    if (seen.has(key)) continue;
    seen.add(key);
    mounts.push({ spec: inc.spec, prefix: a.prefix, line: inc.line, ...(a.as ? { as: a.as } : {}), ...(finalMw(a).length ? { mw: finalMw(a) } : {}) });
  }
  return { routes, mounts };
}

// The folder a web server serves PHP files from: each script there answers at its own address
const PHP_DOC_ROOT = /^((?:.*\/)?(?:public|public_html|www|htdocs))\//;
/**
 * Plain PHP sites, with no framework routing: a script under the document root (public/, public_html/, www/,
 * htdocs/) answers requests at its own address, public/orders/save.php at /orders/save.php and an index.php at
 * its folder's. Scripts other scripts include are parts of pages, not pages, and so are files and folders
 * starting with _ or a dot. A document root whose index.php loads Composer's vendor/autoload.php is a framework's
 * front controller (Laravel, Symfony, Slim), whose routes are read elsewhere, so it's left alone.
 * Adds the endpoints to each file's routes; call it after imports are resolved (imp.files).
 * After @maccydee's document-root rule in #13.
 */
export function phpPages(files) {
  const php = files.filter((f) => f.lang === 'php' && f.category === 'code' && !f.tooLarge);
  if (!php.length) return 0;
  const included = new Set(php.flatMap((f) => (f.imports || []).flatMap((imp) => imp.files || [])));
  const byPath = new Map(php.map((f) => [f.path, f]));
  const frontController = new Map();
  let added = 0;
  for (const f of php) {
    const m = PHP_DOC_ROOT.exec(f.path);
    if (!m || f.routes?.length || included.has(f.path)) continue;
    const root = m[1];
    if (!frontController.has(root)) {
      const index = byPath.get(`${root}/index.php`);
      frontController.set(root, !!index?.imports?.some((imp) => /(^|\/)vendor\/autoload\.php$/.test(imp.spec || '')));
    }
    if (frontController.get(root)) continue;
    const rel = f.path.slice(root.length + 1);
    if (rel.split('/').some((part) => /^[_.]/.test(part)) || !/\.php$/i.test(rel) || /\.blade\.php$/i.test(rel)) continue;
    const page = '/' + rel.replace(/(^|\/)index\.php$/i, '');
    (f.routes ||= []).push({ method: 'ANY', path: page.length > 1 ? page.replace(/\/$/, '') : '/', var: null, line: f.phpStart || 1, framework: 'php' });
    added++;
  }
  return added;
}

export function extractPhp(src, filePath) {
  const code = stripPhp(src);
  const at = lineIndex(code);
  const lines = src.split('\n');
  // strings blanked too, for finding class names in code
  const bare = phpBare(code);
  const close = phpBrackets(bare);
  const spend = phpBudget(code.length);
  const ns = /^[ \t]*namespace\s+([\w\\]+)\s*[;{]/m.exec(bare)?.[1] || null;

  // class-like bodies, to tell `use Trait;` inside a class from a top-level `use Some\Class;`
  const symbols = [];
  const bodies = [];
  const nextBrace = forwardIndexOf(bare, '{'), nextSemi = forwardIndexOf(bare, ';');
  for (const m of bare.matchAll(/^[ \t]*(?:(?:abstract|final|readonly)\s+)*(class|interface|trait|enum)\s+([A-Za-z_]\w*)/gm)) {
    // the body starts at the next {, unless a ; comes first
    const from = m.index + m[0].length, brace = nextBrace(from), semi = nextSemi(from);
    if (brace < 0 || (semi >= 0 && semi < brace)) continue;
    symbols.push({ name: m[2], kind: m[1], line: at(m.index) });
    bodies.push([brace + 1, close(brace)]);
  }
  for (const m of bare.matchAll(/^function\s+&?([A-Za-z_]\w*)\s*\(/gm)) symbols.push({ name: m[1], kind: 'function', line: at(m.index) });
  // bodies nest or sit apart, so the outermost ones, in order, say whether a position is inside any
  const outer = [];
  for (const b of [...bodies].sort((x, y) => x[0] - y[0])) if (!outer.length || b[0] >= outer[outer.length - 1][1]) outer.push(b);
  const inBody = (pos) => {
    let lo = 0, hi = outer.length - 1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (outer[mid][0] <= pos) { if (pos < outer[mid][1]) return true; lo = mid + 1; } else hi = mid - 1; }
    return false;
  };

  const uses = new Map(); // alias (lower-case) -> full name
  const imports = [];
  const seenSpec = new Set();
  const addImport = (spec, line, extra = {}) => { if (!spec || seenSpec.has(spec)) return; seenSpec.add(spec); imports.push({ spec, names: [], line, ...extra }); };
  // (none of ; { } ( ? can be inside a use statement, so each look for its end stops at the next of them, and the
  // names start after the spaces and end right before a ; or {, so they aren't tried again from every character)
  for (const m of bare.matchAll(/(?<=^|[;{}]|<\?php)\s*use\s+(?!\()(function\s+|const\s+)?([^;{}(?\s][^;{}(?]*(?=[;{])(?:\{[^;{}?]*\})?)\s*;/gi)) {
    if (m[1]) continue; // use function / use const: no class to link
    const pos = m.index + m[0].indexOf('use');
    const line = at(pos);
    if (inBody(pos)) { // traits used by a class: resolved like any other class name, below
      for (const t of m[2].split(',')) if (t.trim()) imports.push({ trait: t.trim(), line });
      continue;
    }
    const group = /^([\w\\]+)\\\{([^}]*)\}$/.exec(m[2].trim());
    const items = group ? group[2].split(',').map((x) => x.trim() && `${group[1]}\\${x.trim()}`).filter(Boolean) : m[2].split(',');
    for (const item of items) {
      const [full, alias] = item.trim().replace(/^\\/, '').split(/\s+as\s+/i);
      if (!full) continue;
      uses.set((alias || full.split('\\').pop()).toLowerCase(), full);
      addImport(full, line, { kind: 'class' });
    }
  }
  const cls = phpClassResolver(ns, uses);
  // traits, then every other class this file names: new X, X::y, extends / implements, types, attributes
  for (let k = imports.length - 1; k >= 0; k--) if (imports[k].trait) { const t = imports.splice(k, 1)[0]; addImport(cls(t.trait), t.line, { kind: 'class' }); }
  for (const re of PHP_REFS) for (const m of bare.matchAll(re)) {
    for (const name of m[1].split(/\s*[|&,]\s*/)) {
      const n = name.replace(/^\?/, '').trim();
      if (!n || (PHP_NOT_CLASS.has(n.toLowerCase()) && !n.includes('\\'))) continue;
      addImport(cls(n), at(m.index), { kind: 'class' });
    }
  }

  // methods: where a route's controller action starts, and its doc comment
  const methods = [];
  for (const m of bare.matchAll(/^[ \t]+((?:(?:public|protected|private|static|final|abstract)\s+)*)function\s+&?([A-Za-z_]\w*)\s*\(/gm)) {
    const line = at(m.index);
    let k = line - 1;
    while (k > 0 && /^\s*#\[/.test(lines[k - 1])) k--; // PHP 8 attributes sit between the docblock and the method
    const doc = commentBefore(lines, k);
    // the classes its parameters are typed with (a form request among them checks who may call)
    const open = m.index + m[0].length - 1;
    const types = [...new Set(phpParts(bare, bare, close, open + 1, close(open) - 1)
      .map((p) => /^(?:#\[[^\]]{0,500}\]\s*)*(?:(?:public|protected|private|readonly)\s+)*\??([\\\w]+)\s+&?(?:\.\.\.)?\$/.exec(p)?.[1])
      .filter((t) => t && !PHP_NOT_CLASS.has(t.toLowerCase())).map(cls).filter(Boolean))];
    methods.push({ name: m[2], line, ...(/\b(protected|private)\b/.test(m[1]) ? { hidden: true } : {}), ...(doc ? { doc } : {}), ...(types.length ? { types } : {}) });
  }
  // the method a line is in: the last one starting at or before it (methods are in line order)
  const methodAt = (line) => {
    let lo = 0, hi = methods.length - 1, best = null;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (methods[mid].line <= line) { best = methods[mid]; lo = mid + 1; } else hi = mid - 1; }
    return best?.name || null;
  };

  // require/include of another file by path
  const requires = phpRequires(code, bare, close);
  for (const r of requires) addImport(r.spec, at(r.at), { kind: 'include' });

  let routes = [], mounts = [];
  if (/\bRoute\s*::|\bwithRouting\s*\(/.test(bare)) {
    ({ routes, mounts } = laravelRoutes(code, bare, close, spend, at, cls, requires));
    for (const mt of mounts) addImport(mt.spec, mt.line, { kind: 'include' });
  }
  // Inertia pages this file renders, and from which method: Inertia::render('orders/index'), inertia('Dashboard')
  const inertia = [];
  for (const m of code.matchAll(/(?:\bInertia\s*::\s*render|(?<![\w$>:\\])inertia)\s*\(\s*(?:component\s*:\s*)?(['"])([^'"]+)\1/g)) {
    const line = at(m.index);
    inertia.push({ page: m[2], line, ...(methodAt(line) ? { fn: methodAt(line) } : {}) });
  }

  const { calls, hosts } = extractCalls(code, at, { skip: /\bRoute\s*::|->(?:prefix|group|middleware)\(/ });
  const classes = symbols.filter((s) => s.kind !== 'function').map((s) => (ns ? `${ns}\\${s.name}` : s.name));
  return {
    imports, symbols, routes, mounts, calls, hosts,
    ...(classes.length ? { classes } : {}), ...(methods.length ? { methods } : {}), ...(inertia.length ? { inertia } : {}),
    // where the PHP starts, for a page's endpoint (phpPages)
    ...(/<\?(?:php\b|=)/i.test(src) ? { phpStart: at(src.search(/<\?(?:php\b|=)/i)) } : {}),
  };
}
