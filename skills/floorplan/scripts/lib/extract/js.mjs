// JavaScript and TypeScript: imports, symbols, routes and calls, with route tables, Supabase Edge Functions, Firebase Cloud Functions and NestJS.
// Part of extract.mjs, split by language: the entry point re-exports what the rest of the plugin uses.
import { forwardIndexOf, importStatements, callArgs } from '../common.mjs';
import { dataRoutes } from '../route-tables.mjs';
import { all, blank, lineIndex, stripCStyle } from './text.mjs';
import { HTTP_CONTEXT, METHOD_CALL, extractCalls, flattenTemplates, normalizeCallLiteral, urlBuilderCalls } from './calls.mjs';

// ---------- route tables keyed by "METHOD /path" ----------

// Servers without a framework often keep their endpoints in a lookup keyed by method and path, and
// a dispatcher picks the handler: { "GET /api/orders": listOrders } in JS, or
// { "POST /v1/claim": claim_draft, "GET /v1/paths/{slug}": lambda e, s: get_path(s, e) } in Python.
// There's no app.get(...) to find, so these keys are the endpoints. A value counts when it names a
// function (`listOrders`, `oauth.register`), is a short inline function that calls one, or wraps one
// (`requireAuth(listOrders)`). Tables of other things keyed the same way (access levels, docs, status
// codes, ALL_CAPS constants) are left alone, and a file needs two such entries before they count.
const TABLE_KEY = /^[ \t]*["'`](GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|ANY|ALL)[ \t]+(\/[^"'`\s]*)["'`][ \t]*:[ \t]*([^\n]*)/gm;
const NOT_A_HANDLER = /^(?:[A-Z][A-Z0-9_]*|true|false|null|undefined|None|True|False|await|new|return|lambda|function|async)$/;

function tableHandler(raw) {
  const v = raw.trim().replace(/,\s*$/, '').trim();
  const last = (dotted) => dotted.split('.').pop();
  const ref = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.exec(v);
  if (ref) return NOT_A_HANDLER.test(last(v)) ? null : { handler: last(v) };
  // lambda e, s: get_path(s, e)  ·  (req) => getPath(req)  ·  async function (req) { return getPath(req) }
  const inline = /^(?:lambda\b[^:]*:|(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>|(?:async\s+)?function\b[^{]*\{)([\s\S]*)$/.exec(v);
  if (inline) {
    const call = [...inline[1].matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\(/g)].map((m) => last(m[1])).find((n) => !NOT_A_HANDLER.test(n));
    return { handler: call || null };
  }
  // requireAuth(listOrders), login_required(views.orders): the wrapped function is the handler
  const wrap = /^[A-Za-z_$][\w$.]*\(\s*([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*[,)]/.exec(v);
  if (wrap && !NOT_A_HANDLER.test(last(wrap[1]))) return { handler: last(wrap[1]) };
  return null; // a string, number, object, list, or a call on a constant: not a route table
}

export function keyedRouteTable(code, at) {
  const out = [];
  for (const m of all(TABLE_KEY, code)) {
    const h = tableHandler(m[3]);
    if (!h) continue;
    const method = m[1] === 'ALL' ? 'ANY' : m[1];
    out.push({ method, path: m[2], var: null, line: at(m.index), framework: 'table', ...(h.handler ? { handler: h.handler } : {}) });
  }
  return out.length >= 2 ? out : [];
}

// ---------- JS / TS ----------

/** Imported names plus their local bindings: `import users, { a as b } from` → locals { users: 'default', b: 'a' }. */
function parseImportClause(clause) {
  const names = [];
  const locals = {};
  const c = clause.replace(/^type\s+/, '').trim();
  const brace = /\{([^}]*)\}/.exec(c);
  if (brace) for (const part of brace[1].split(',')) {
    const [orig, alias] = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/).map((s) => s?.trim());
    if (orig) { names.push(orig); locals[alias || orig] = orig; }
  }
  const head = c.replace(/\{[^}]*\}/, '').replace(/,/g, ' ').trim();
  const ns = /\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(head);
  if (ns) locals[ns[1]] = '*';
  const def = /^([A-Za-z_$][\w$]*)/.exec(head);
  if (def && def[1] !== 'as') { names.push('default'); locals[def[1]] = 'default'; }
  return { names, locals };
}

/**
 * `export * from '…'`, `export * as ns from '…'` and `export { … } from '…'` (also `export type`), as
 * { index, what, spec }: what /\bexport\s+(?:type\s+)?(\*(?:\s+as\s+\w+)?|\{[^}]*\})\s+from\s+["']([^"'\n]+)["']/g
 * matches, with the "}" that ends each list found by reading forward once.
 */
function reexports(code) {
  const out = [];
  const nextClose = forwardIndexOf(code, '}');
  const star = /(\*(?:\s+as\s+\w+)?)\s+from\s+["']([^"'\n]+)["']/y;
  const from = /\s+from\s+["']([^"'\n]+)["']/y;
  let end = 0, memoAt = -1, memo = null;
  for (const h of code.matchAll(/\bexport\s+(?:type\s+)?(?=[*{])/g)) {
    if (h.index < end) continue;
    const p = h.index + h[0].length;
    if (code[p] === '*') {
      star.lastIndex = p;
      const m = star.exec(code);
      if (m) { out.push({ index: h.index, what: m[1], spec: m[2] }); end = star.lastIndex; }
      continue;
    }
    const close = nextClose(p);
    if (close < 0) break;
    // lists that start further back but end at the same "}" share what follows it
    if (close !== memoAt) { memoAt = close; from.lastIndex = close + 1; const m = from.exec(code); memo = m && { spec: m[1], end: from.lastIndex }; }
    if (!memo) continue;
    out.push({ index: h.index, what: code.slice(p, close + 1), spec: memo.spec, end: memo.end });
    end = memo.end;
  }
  return out;
}

/**
 * The name or { … } a require() at `i` is assigned to, as in /(?:const|let|var)\s+(\{[^}]*\}|[A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?$/
 * on the text from `floor` up to it, or null. Read backwards from the require, so its cost is the length of
 * what it reads, however long the list.
 */
function requireBinding(code, i, floor) {
  const space = (k) => k > floor && /\s/.test(code[k - 1]);
  const keywordBefore = (k) => { // `const`, `let` or `var`, then whitespace, end at k
    let v = k;
    while (space(v)) v--;
    return v < k && ((v - 5 >= floor && code.slice(v - 5, v) === 'const') || (v - 3 >= floor && /^(?:let|var)$/.test(code.slice(v - 3, v))));
  };
  let k = i;
  while (space(k)) k--;
  if (k < i && k - 5 >= floor && code.slice(k - 5, k) === 'await') { k -= 5; while (space(k)) k--; }
  if (k <= floor || code[k - 1] !== '=') return null;
  let b = k - 1;
  while (space(b)) b--;
  if (b > floor && code[b - 1] === '}') {
    // the first "{" after the "}" before this one that follows const, let or var
    const opens = [];
    for (let j = b - 2; j >= floor && code[j] !== '}'; j--) if (code[j] === '{') opens.push(j);
    for (let o = opens.length - 1; o >= 0; o--) if (keywordBefore(opens[o])) return code.slice(opens[o], b);
    return null;
  }
  let w = b;
  while (w > floor && /[\w$]/.test(code[w - 1])) w--;
  return w < b && /[A-Za-z_$]/.test(code[w]) && keywordBefore(w) ? code.slice(w, b) : null;
}

// What makes a router or app: express(), express.Router(), Router(), new Hono(), new Koa(), new Router() (koa-router), fastify()
const ROUTER_MAKER = /^(?:express|Router|Hono|OpenAPIHono|Koa|KoaRouter|fastify|Fastify|polka|createRouter)$/;
// Code that runs a server itself: Bun.serve, Deno.serve, createServer, listen(port), `export default { fetch }`
const SERVES = /\b(?:Bun|Deno)\.serve\s*(?:<[^;()]{0,200}?>\s*)?\(|\bcreateServer\s*\(|\.listen\s*\(\s*(?:\d|process\.env|PORT\b|port\b)|^[ \t]*export\s+default\s*\{[^}]{0,300}?\bfetch\b/m;
// Names that read as a router when this file didn't make it (one passed in as a parameter)
const ROUTER_NAME = /^(?:app|server|fastify|hono|routes?|router|[a-z][\w$]*(?:Router|Routes))$/;
/** One argument of app.use(…): { spec } for require('./x'), { name } for a name, { name, call } for a call, {} otherwise. */
function mountArg(arg) {
  const t = arg.trim();
  const req = /^require\(\s*["']([^"'\n]+)["']\s*\)$/.exec(t);
  if (req) return { spec: req[1] };
  const m = /^(?:await\s+)?([A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*)\s*(\(|<)?/.exec(t);
  if (!m || /^(?:async|function|new|class|await|typeof|void)$/.test(m[1])) return {};
  const name = m[1].replace(/\s+/g, '');
  if (m[2]) return { name, call: true };
  return m[0].length === t.length ? { name } : {};
}

export function extractJs(src, filePath) {
  const code = stripCStyle(src);
  const at = lineIndex(code);
  const imports = [];
  // (patterns here start at a line, ; or } and keep their gaps bounded: an unbounded \s* or [^…]* tried from
  // every blank line or every "{" of a large file takes quadratic time. A list of names has no length limit:
  // generated API clients import and re-export thousands of characters of them, so the end of a list is found
  // by reading forward once, never by a pattern tried from every "import" or "{")
  for (const s of importStatements(code, /(?:^|[;\n}])[ \t]*import\b(?=\s)/g)) imports.push({ spec: s.spec, ...parseImportClause(s.clause), line: at(s.index) });
  for (const m of all(/(?:^|[;\n])[ \t]*import\s+["']([^"'\n]+)["']/g, code)) imports.push({ spec: m[1], names: [], line: at(m.index) });
  for (const m of reexports(code)) {
    // `export { a as b } from` → exported { b: 'a' }, the names this file passes on
    const clause = m.what.startsWith('{') ? parseImportClause(m.what) : null;
    imports.push({ spec: m.spec, names: clause ? clause.names : [], ...(clause ? { exported: clause.locals } : {}), line: at(m.index), reexport: true });
  }
  let lineStart = 0, read = 0, prevEnd = 0;
  for (const m of all(/\brequire\(\s*["']([^"'\n]+)["']\s*\)/g, code)) {
    // `const usersRouter = require('./users')` / `const { a, b: c } = require(…)` bind local names
    for (; read < m.index; read++) if (code.charCodeAt(read) === 10) lineStart = read + 1;
    const bind = requireBinding(code, m.index, Math.max(lineStart, prevEnd));
    prevEnd = m.index + m[0].length;
    const locals = {};
    if (bind?.startsWith('{')) for (const part of bind.slice(1, -1).split(',')) { const [orig, alias] = part.trim().split(/\s*:\s*/); if (orig) locals[(alias || orig).trim()] = orig.trim(); }
    else if (bind) locals[bind] = 'default';
    imports.push({ spec: m[1], names: Object.values(locals), locals, line: at(m.index) });
  }
  for (const m of all(/\bimport\(\s*["']([^"'\n]+)["']\s*\)/g, code)) imports.push({ spec: m[1], names: [], line: at(m.index), dynamic: true });

  const symbols = [];
  const seen = new Set();
  const addSym = (name, kind, idx, isDefault) => {
    const key = name + (isDefault ? '#d' : '');
    if (seen.has(key)) return;
    seen.add(key);
    symbols.push({ name, kind, line: at(idx), ...(isDefault ? { default: true } : {}) });
  };
  for (const m of all(/^[ \t]*export\s+(default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(function\*?|class|const|let|var|interface|type|enum)\s+([A-Za-z_$][\w$]*)/gm, code)) {
    const kind = m[2].startsWith('function') ? 'function' : ['const', 'let', 'var'].includes(m[2]) ? 'const' : m[2];
    addSym(m[3], kind, m.index, !!m[1]);
  }
  for (const m of all(/^[ \t]*export\s+default\s+([A-Za-z_$][\w$]*)\s*;?\s*$/gm, code)) {
    if (!['function', 'class', 'async'].includes(m[1])) addSym(m[1], 'default', m.index, true);
  }
  for (const m of all(/^[ \t]*export\s*\{([^}]*)\}\s*;?\s*$/gm, code)) {
    for (const part of m[1].split(',')) {
      const [orig, alias] = part.trim().split(/\s+as\s+/);
      if (orig) addSym((alias || orig).trim(), 'export', m.index, (alias || '').trim() === 'default');
    }
  }
  // Next.js route handlers / module exports
  for (const m of all(/^[ \t]*module\.exports\s*=\s*([A-Za-z_$][\w$]*)?/gm, code)) addSym(m[1] || 'module.exports', 'default', m.index, true);

  // Express / Koa / Hono style routes and mounts
  const routes = [];
  const mounts = [];
  // Routers under any variable name (#98, #71): `const frentes = new Hono<Env>()`, `export const profileRoutes =
  // Router()`, `const app: Express = express()`, `new Koa()`. A module's own router can be called anything, so
  // the names below only cover routers this file didn't make (one passed in as a parameter). A variable made
  // by any other call (`const billingRoutes = createBillingRoutes()`) remembers that call, so a mount of it can
  // follow the factory to the file it comes from.
  const routerVars = new Set(), madeBy = new Map();
  for (const m of all(/(?<![\w$])(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;\n]{1,200}?)?=\s*(?:await\s+)?(new\s+)?([A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*){0,4})\s*(?:<[^;()]{0,200}?>\s*)?\(/g, code)) {
    const callee = m[3].replace(/\s+/g, '');
    if (ROUTER_MAKER.test(callee.split('.').pop())) routerVars.add(m[1]);
    else if (!m[2] && !madeBy.has(m[1])) madeBy.set(m[1], callee);
  }
  for (const m of all(/(?<![\w$])([A-Za-z_$][\w$]*)\.(get|post|put|patch|delete|all|options|head)\(\s*["'`](\/[^"'`]*)["'`]/g, code)) {
    if (!ROUTER_NAME.test(m[1]) && !routerVars.has(m[1])) continue;
    routes.push({ method: m[2].toUpperCase(), path: m[3], var: m[1], line: at(m.index) });
  }
  // Mounts and middleware: app.use('/api', requireAuth, orders), app.route('/api', api), app.use('/billing',
  // createBillingRoutes()), app.use('/api/*', auth), app.use(requireAuth), app.use(router). Each records the
  // receiver (`on`), so routers nested in one file compose; resolveRoutes tells a router from middleware.
  for (const m of all(/(?<![\w$])([A-Za-z_$][\w$]*)\.(use|route)\(\s*(?:["'`](\/[^"'`]*|\*)["'`]\s*,)?/g, code)) {
    // without a path, only on what reads as a server or router (not i18n.use(plugin) in a website)
    if (m[3] == null && (m[2] !== 'use' || !(ROUTER_NAME.test(m[1]) || routerVars.has(m[1])))) continue;
    if (m[3] === '*' && m[2] !== 'use') continue;
    const args = callArgs(code, m.index + m[0].length);
    if (!args?.length || (m[3] == null && /^\s*["'`]/.test(args[0]))) continue;
    const parts = args.map(mountArg);
    const last = parts[parts.length - 1];
    const mw = parts.slice(0, -1).filter((p) => p.name).map((p) => p.name.split('.').pop());
    // Hono's '/api/*' (and '*') is everything under /api
    const base = { prefix: m[2] === 'use' ? (m[3] || '').replace(/\/?\*$/, '') : m[3], on: m[1], line: at(m.index), ...(mw.length ? { mw } : {}) };
    if (last.spec) mounts.push({ ...base, spec: last.spec });
    else if (last.name) {
      const via = !last.call && madeBy.get(last.name);
      mounts.push({ ...base, var: last.name, ...(last.call ? { call: true } : via ? { via } : {}) });
    } else if (mw.length) mounts.push(base); // an inline handler last: only the middleware before it
  }
  let importedLocals = null; // the names this file imports, built when first needed
  // Fastify plugins: app.register(ticketRoutes, { prefix: '/api/tickets' }), or register(import('./x.js'), …).
  // A plugin registered with no prefix still sits under its parent's, so it's a mount with an empty one.
  // Only an imported plugin counts: one defined in this file would put its prefix on every route here.
  for (const m of all(/\.register\(\s*(?:await\s+)?(?:(?:import|require)\(\s*["']([^"'\n]+)["']\s*\)|([A-Za-z_$][\w$]*))\s*(?:,\s*\{([^{}]*)\}\s*)?\)/g, code)) {
    const opts = m[3] || '';
    const prefix = /\bprefix\s*:\s*["'`](\/[^"'`$]*)["'`]/.exec(opts)?.[1] ?? (/\bprefix\s*:/.test(opts) ? null : '');
    if (prefix == null) continue;
    if (m[1]) mounts.push({ prefix, spec: m[1], line: at(m.index) });
    else if ((importedLocals ??= new Set(imports.flatMap((i) => (i.locals ? Object.keys(i.locals) : [])))).has(m[2])) mounts.push({ prefix, var: m[2], line: at(m.index) });
  }

  // Fastify route({ method, url, handler, schema, ... }): only literal method(s) and URL.
  // Flatten nested option objects so a schema's own keys cannot be mistaken for route options.
  // The receiver is any router this file made (`const api = Fastify()`) or one named like a router.
  const objectRoutes = []; // [first line, last line, url, offset of its {]: the url inside isn't a request
  for (const m of all(/(?<![\w$])([A-Za-z_$][\w$]*)\.route\(\s*\{/g, code)) {
    if (!ROUTER_NAME.test(m[1]) && !routerVars.has(m[1])) continue;
    const start = m.index + m[0].length;
    let depth = 0, quote = '', escaped = false, close = -1, top = '';
    for (let i = start; i < Math.min(code.length, start + 4000); i++) {
      const c = code[i];
      if (quote) {
        if (depth === 0) top += c;
        if (escaped) escaped = false;
        else if (c === '\\') escaped = true;
        else if (c === quote) quote = '';
        continue;
      }
      if (c === '"' || c === "'" || c === '\x60') { quote = c; if (depth === 0) top += c; continue; }
      if (c === '{') { depth++; top += ' '; continue; }
      if (c === '}') {
        if (depth === 0) { close = i; break; }
        depth--; top += ' '; continue;
      }
      top += depth === 0 ? c : ' ';
    }
    if (close < 0 || !/^\s*\)/.test(code.slice(close + 1))) continue;
    const url = /(?:^|,)\s*(?:url|path)\s*:\s*(["'\x60])(\/[^"'\x60\n$]*)\1/.exec(top)?.[2];
    if (url == null) continue;
    const single = /(?:^|,)\s*method\s*:\s*(["'\x60])([A-Za-z-]+)\1/.exec(top)?.[2];
    const list = /(?:^|,)\s*method\s*:\s*\[([^\]]*)\]/.exec(top)?.[1];
    const methods = single ? [single] : list == null ? [] : [...list.matchAll(/(["'\x60])([A-Za-z-]+)\1/g)].map((x) => x[2]);
    if (list != null && list.replace(/(["'\x60])[A-Za-z-]+\1/g, '').replace(/[\s,]/g, '') !== '') continue;
    // Only top-level lifecycle options count; nested schema keys are blanked above.
    const guardOptions = [...top.matchAll(/(?:^|,)\s*(?:preHandler|onRequest|preValidation)\s*:\s*(\[[^\]]*\]|[^,\n}]+)/g)]
      .map((match) => match[1]);
    for (const method of methods) routes.push({
      method: method.toUpperCase(), path: url, var: m[1], line: at(m.index),
      ...(guardOptions.length ? { guardOptions } : {}),
    });
    if (methods.length) objectRoutes.push([at(m.index), at(close), url, start - 1]);
  }

  // Next.js app/pages API routes, derived from the file path
  // (the file is exactly route.ts: Angular's `orders.route.ts` and `app.routes.ts` are screen routing, not endpoints)
  const next = /(?:^|\/)(?:src\/)?app\/(?:(.*?)\/)?route\.(?:t|j)sx?$/.exec(filePath) || /(?:^|\/)(?:src\/)?pages\/(api\/.*?)(?:\/index)?\.(?:t|j)sx?$/.exec(filePath);
  if (next) {
    const p = '/' + (next[1] || '').split('/').filter((s) => s && !/^\(.*\)$/.test(s) && !s.startsWith('@')).join('/');
    const methods = all(/export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g, code).map((m) => m[1]);
    for (const method of methods.length ? methods : ['ANY']) routes.push({ method, path: p, var: null, line: 1, framework: 'next' });
  }
  // Endpoints listed as data: `[{ method: 'GET', path: /^\/api\/items$/, handle: listItems }]` and Bun.serve({ routes })
  // (route-tables.mjs). A route object Fastify's reading above already took isn't counted again.
  const dataAt = routes.length;
  routes.push(...dataRoutes(code, at, { handlerOf: tableHandler, serves: dataAt > 0 || routerVars.size > 0 || SERVES.test(code), skip: objectRoutes.map((o) => o[3]) }));
  for (const r of routes.slice(dataAt)) objectRoutes.push([r.line, r.line, r.path]);

  routes.push(...keyedRouteTable(code, at));
  if (/@nestjs\/common/.test(code) && /@Controller\s*\(/.test(code)) routes.push(...nestRoutes(code, at));

  const triggers = /firebase-functions/.test(code) ? firebaseFunctions(code, at, routes, mounts) : [];

  // a mount's prefix (including Fastify's `prefix: '/api'` option, often on a line of its own) isn't a request
  const serverLine = /\b\w+\.(use|route)\(\s*["'`]\/|\b(?:app|server|fastify|hono|routes?|router|[a-z][\w$]*(?:Router|Routes))\.(?:get|post|put|patch|delete|all|options|head)\(\s*["'`]\/|\bprefix\s*:\s*["'`]\//;
  // nor is a route on a router this file made, whatever it's called (frentes.get('/lista', …))
  const routeOnVar = routerVars.size && routes.some((r) => r.var && !ROUTER_NAME.test(r.var))
    ? new RegExp(`(?<![\\w$])(?:${[...routerVars].slice(0, 200).map((v) => v.replace(/\$/g, '\\$')).join('|')})\\.(?:get|post|put|patch|delete|all|options|head)\\(\\s*["'\`]\\/`)
    : null;
  const { calls, hosts } = extractCalls(code, at, { skip: routeOnVar ? { test: (line) => serverLine.test(line) || routeOnVar.test(line) } : serverLine });
  // a route object's own `url: '/api/x'` reads like a request (because of `url`), and so can a route listed as
  // data (`"/api/carts": {` in Bun.serve, `fetch: …` beside its path), but each is the route
  if (objectRoutes.length) for (let i = calls.length - 1; i >= 0; i--) {
    if (objectRoutes.some(([a, b, url]) => calls[i].line >= a && calls[i].line <= b && calls[i].path === url)) calls.splice(i, 1);
  }
  const seenCall = new Set(calls.map((c) => `${c.line}|${c.path}`));
  for (const c of wrapperCalls(code, at)) if (!seenCall.has(`${c.line}|${c.path}`)) calls.push(c);
  const built = urlBuilderCalls(code, at);
  if (built.calls.length || built.bodies.size) {
    // a line with a built URL may also hold a partial guess from its literal argument (`/ship`): the full path
    // replaces it. And a URL-building method's own template is not a request.
    const builtLines = new Set(built.calls.map((c) => c.line));
    const kept = calls.filter((c) => !builtLines.has(c.line) && !built.bodies.has(c.line));
    calls.length = 0;
    for (const c of [...kept, ...built.calls]) calls.push(c);
  }
  const callables = /\bhttpsCallable\b/.test(code) ? callableCalls(code, at) : { calls: [], wrappers: [] };
  calls.push(...callables.calls);
  if (/\.functions\s*\.\s*invoke\b/.test(code)) calls.push(...edgeInvokeCalls(code, at));
  return { imports, symbols, routes, mounts, calls, hosts, ...(routerVars.size ? { routerVars: [...routerVars] } : {}), ...(triggers.length ? { triggers } : {}), ...(callables.wrappers.length ? { callableWrappers: callables.wrappers } : {}) };
}

// ---------- Supabase Edge Functions ----------

const EDGE_INVOKE = /\.functions\s*\.\s*invoke\s*(?:<[^()]{0,200}>)?\s*\(\s*(["'`])([A-Za-z0-9][\w-]*(?:\/[\w-]+)*)\1/g;
/**
 * supabase.functions.invoke('send-invite', { body }) is a request to /functions/v1/send-invite: a POST unless its
 * options (read up to the call's closing bracket, a few hundred characters at most) give another method.
 */
function edgeInvokeCalls(code, at) {
  const out = [];
  for (const m of code.matchAll(EDGE_INVOKE)) {
    const rest = code.slice(m.index + m[0].length, m.index + m[0].length + 600);
    let depth = 1, end = 0;
    for (; end < rest.length && depth; end++) depth += rest[end] === '(' ? 1 : rest[end] === ')' ? -1 : 0;
    const method = /\bmethod\s*:\s*["'`](GET|POST|PUT|PATCH|DELETE)["'`]/i.exec(rest.slice(0, end))?.[1]?.toUpperCase() || 'POST';
    out.push({ path: '/functions/v1/' + m[2], method, line: at(m.index) });
  }
  return out;
}

// ---------- Firebase Cloud Functions ----------

// `export const approveItem = onCall(…)`, `exports.sign = functions.region('eu').https.onRequest(…)`,
// `export const nightly = onSchedule('every day 03:00', …)`: the exported name, the chain before the
// trigger (v1 style `functions.firestore.document('x')`), and the trigger itself
const FIREBASE_FN = /(?:\bexport\s+(?:const|let|var)\s+|(?:^|[;\n])[ \t]*(?:const|let|var)\s+|\b(?:module\.)?exports\.)([A-Za-z_$][\w$]*)\s*(?::[^=\n]{0,300})?=\s*((?:[A-Za-z_$][\w$]*(?:\([^()]*\))?\s*\.\s*)*)((?:on|before)[A-Z]\w*)\s*(?:<[^;]{0,300}?>)?\s*\(/g;
const FIRST_STRING = /["'`]([^"'`\n]{1,120})["'`]/;

/**
 * Callable and onRequest functions become endpoints named after their export (CALL /approveItem,
 * ANY /signDocument); Firebase serves an Express app passed to onRequest under the function's name,
 * so that becomes a mount. Every other trigger (schedules, Firestore, Storage, Pub/Sub, Auth) is a
 * background job, returned for the scan summary.
 */
function firebaseFunctions(code, at, routes, mounts) {
  const triggers = [];
  for (const m of code.matchAll(FIREBASE_FN)) {
    const [, name, chain, on] = m;
    const line = at(m.index + m[0].indexOf(name));
    const args = code.slice(m.index + m[0].length, m.index + m[0].length + 300);
    if (on === 'onCall' || on === 'onCallGenkit' || on === 'onRequest') {
      routes.push({ method: on === 'onRequest' ? 'ANY' : 'CALL', path: '/' + name, var: null, line, framework: 'firebase', handler: name });
      const app = on === 'onRequest' && /^\s*(?:\{[^{}]*\}\s*,\s*)?([A-Za-z_$][\w$]*)\s*\)/.exec(args)?.[1];
      if (app) mounts.push({ prefix: '/' + name, var: app, line });
      continue;
    }
    // v1 triggers name the provider in the chain (functions.pubsub.schedule(…).onRun); v2 ones are named for it
    const provider = /\b(pubsub|firestore|storage|auth|database|tasks|analytics|remoteConfig|testLab)\b/.exec(chain)?.[1];
    if (chain ? !provider : !/^(onSchedule|onDocument|onObject|onMessagePublished|onValue|onTaskDispatched|onCustomEventPublished|on\w*Alert|onTestMatrix|onConfigUpdated|before[A-Z])/.test(on)) continue;
    // what it runs on: the last string in the chain (after any region), else the first argument
    const what = [...chain.matchAll(new RegExp(FIRST_STRING, 'g'))].pop()?.[1] || FIRST_STRING.exec(/^[^)]*/.exec(args)[0])?.[1] || null;
    triggers.push({ name, on: provider ? `${provider}.${on}` : on, ...(what ? { what } : {}), line });
  }
  return triggers;
}

// httpsCallable(functions, 'approveItem'), httpsCallable<Req, Res>(getFunctions(app), 'x') and the
// older functions.httpsCallable('x'); the generic arguments may span lines
const CALLABLE = /\bhttpsCallable\s*(?:<[^;]{0,300}?>)?\s*\(\s*(?:[^,()'"`]*(?:\([^()]*\))?\s*,\s*)?(["'`])([\w-]+)\1/g;
const DEFS = /(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*(?:<[^>]{0,300}>)?\s*\(([^)]{0,1000})\)|\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:<[^>]{0,300}>\s*)?\(([^)]{0,1000})\)\s*(?::\s*[^=]{1,300}?)?=>/g;
// helpers that wrap fetch or httpsCallable: past this many in one file, the rest are left out (each is
// followed through the whole file)
const MAX_WRAPPERS = 40;
/** A callable's name as a path: grouped functions deploy as `group-name`, so 'items-approve' → /items/approve. */
const callablePath = (name) => '/' + name.split('-').filter(Boolean).join('/');

/**
 * Calls to Firebase callable functions, by name, plus helpers that wrap httpsCallable
 * (`const call = (name, data) => httpsCallable(functions, name)(data)`) and their same-file uses.
 * The helpers' names are returned too, so scan.mjs can follow uses in the files that import them.
 */
function callableCalls(code, at) {
  const calls = [...code.matchAll(CALLABLE)].map((m) => ({ path: callablePath(m[2]), method: 'CALL', line: at(m.index) }));
  const wrappers = [];
  for (const m of code.matchAll(DEFS)) {
    const name = m[1] || m[3];
    const p0 = /^[A-Za-z_$][\w$]*/.exec((m[2] ?? m[4]).trim())?.[0];
    if (!p0) continue;
    const body = code.slice(m.index + m[0].length, m.index + m[0].length + 400);
    if (!new RegExp(`\\bhttpsCallable\\s*(?:<[^;]{0,300}?>)?\\s*\\(\\s*(?:[^,()'"\`]*(?:\\([^()]*\\))?\\s*,\\s*)?${p0}\\s*[,)]`).test(body)) continue;
    wrappers.push(name);
    calls.push(...callsVia(code, name, at(m.index), at));
    if (wrappers.length >= MAX_WRAPPERS) break;
  }
  return { calls, wrappers };
}

/** Uses of a callable helper: `callFunction('approveItem', data)` → CALL /approveItem. */
function callsVia(code, name, skipLine = 0, at = lineIndex(code)) {
  const out = [];
  const re = new RegExp(`(?<![\\w$.])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*(?:<[^;]{0,300}?>)?\\s*\\(\\s*(["'\`])([\\w-]+)\\1`, 'g');
  for (const m of code.matchAll(re)) {
    const line = at(m.index);
    if (line !== skipLine) out.push({ path: callablePath(m[2]), method: 'CALL', line });
  }
  return out;
}
/** The same, in another file that imports the helper (under its local name there). */
export const callableCallsVia = (src, localName) => callsVia(stripCStyle(src), localName);

/**
 * Calls through a helper defined in the same file that adds a prefix and fetches, e.g.
 *   const call = (path, method = 'GET') => apiClient.request(`/inventory${path}`, { method });
 *   definitions: () => call('/definitions'),
 * becomes GET /inventory/definitions. Only same-file helpers whose first parameter is
 * spliced into a URL that an HTTP call fetches.
 */
function wrapperCalls(code, at) {
  const out = [];
  let flat = null, found = 0; // the file's lines, flattened once for every helper
  for (const m of code.matchAll(DEFS)) {
    const name = m[1] || m[3];
    const params = (m[2] ?? m[4]).split(',').map((p) => p.trim()).filter(Boolean);
    const pnames = params.map((p) => /^[A-Za-z_$][\w$]*/.exec(p)?.[0]);
    if (!pnames[0] || /^(get|post|put|patch|delete|request|fetch)$/i.test(name)) continue;
    const rawBody = code.slice(m.index + m[0].length, m.index + m[0].length + 700);
    const body = flattenTemplates(rawBody);
    if (!HTTP_CONTEXT.test(body)) continue;
    const tpl = spliced(rawBody, pnames[0]);
    if (tpl == null) continue;
    const methodIdx = pnames.findIndex((p, i) => i > 0 && (/^method$/i.test(p) || new RegExp(`method\\s*:\\s*${p}\\b`).test(body)));
    const defMethod = (methodIdx > 0 && /=\s*["'`](\w+)["'`]/.exec(params[methodIdx])?.[1]) || METHOD_CALL.exec(body)?.[1] || 'GET';
    const callRe = new RegExp(`\\b${name}\\s*(?:<[^>]*>)?\\(\\s*([\"'\`])((?:\\\\.|(?!\\1)[^\\\\\\n])*)\\1([^\\n]*)`, 'g');
    const defLine = at(m.index);
    if (++found > MAX_WRAPPERS) break;
    flat ??= code.split('\n').map((raw) => (raw.length > 2000 ? '' : flattenTemplates(raw)));
    if (!code.includes(name)) continue;
    flat.forEach((line, i) => {
      if (i + 1 === defLine || !line.includes(name)) return; // the definition itself, or no call on this line
      for (const c of line.matchAll(callRe)) {
        const n = normalizeCallLiteral(tpl + c[2]);
        if (!n?.path || n.host) continue;
        const verb = methodIdx > 0 ? /["'`](GET|POST|PUT|PATCH|DELETE)["'`]/i.exec(c[3])?.[1] : null;
        out.push({ path: n.path, method: (verb || defMethod).toUpperCase(), line: i + 1 });
      }
    });
  }
  return out;
}
/** The literal prefix right before ${param} in the helper's URL template (`${BASE}/prefix${path}` → "/prefix"), or null. */
function spliced(rawBody, param) {
  const raw = new RegExp(`\`((?:\\$\\{[^}]*\\})*)([^\`$]*)\\$\\{\\s*${param}\\s*\\}`).exec(rawBody);
  return raw ? raw[2] : null;
}

// ---------- NestJS ----------

/**
 * NestJS controllers: `@Controller('api/crm')` (or `@Controller({ path: 'api/crm' })`) gives a prefix,
 * `@Get('wallet/:id')`, `@Post()`… on its methods give the endpoints. Nest paths have no leading slash
 * and join with one. Each method belongs to the nearest @Controller above it. A global prefix set at
 * run time (`app.setGlobalPrefix`) isn't seen. Only files importing '@nestjs/common' are read, so other
 * decorator libraries with a @Get aren't mistaken for routes.
 */
function nestRoutes(code, at) {
  const ctrls = all(/@Controller\s*\(\s*(?:["'`]([^"'`$]*)["'`]|\{[^{}]{0,300}?\bpath\s*:\s*["'`]([^"'`$]*)["'`][^{}]{0,300}\})?\s*\)/g, code)
    .map((m) => ({ index: m.index, prefix: m[1] ?? m[2] ?? '' }));
  if (!ctrls.length) return [];
  const clean = (s) => s.replace(/^\/+|\/+$/g, '');
  const out = [];
  for (const m of all(/@(Get|Post|Put|Patch|Delete|All|Options|Head)\s*\(\s*(?:["'`]([^"'`$]*)["'`]\s*)?\)/g, code)) {
    let ctrl = null;
    for (const c of ctrls) if (c.index < m.index) ctrl = c;
    if (!ctrl) continue;
    const p = '/' + [clean(ctrl.prefix), clean(m[2] || '')].filter(Boolean).join('/');
    // the handler: the first `name(` that starts a line after this decorator (other decorators start with @)
    const after = code.slice(m.index + m[0].length, m.index + m[0].length + 2000);
    const handler = /^[ \t]*(?:(?:public|private|protected|static|async|readonly)\s+)*([A-Za-z_$][\w$]*)\s*\(/m.exec(after)?.[1] || null;
    out.push({ method: m[1] === 'All' ? 'ANY' : m[1].toUpperCase(), path: p, var: null, line: at(m.index), framework: 'nest', ...(handler ? { handler } : {}) });
  }
  return out;
}
