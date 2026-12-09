// C# and ASP.NET Core: imports, symbols, routes and calls.
// Part of extract.mjs, split by language: the entry point re-exports what the rest of the plugin uses.
import { all, blank, lineIndex, stripCStyle } from './text.mjs';
import { STR_LITERAL, extractCalls } from './calls.mjs';

// ---------- C# / ASP.NET Core ----------
// Code you didn't write can be built to make pattern matching slow, so nothing here scans from every
// match to the end of the file: brackets are matched once per file (csIndex), patterns stop at a line's
// end or a few hundred characters, and work that could repeat over the same text has a budget.

const CS_VERB = /\bHttp(Get|Post|Put|Patch|Delete|Head|Options)(?:Attribute)?\b(?:\s*\(\s*(?:template\s*:\s*)?"([^"\n]{0,500})")?/g;
const CS_ROUTE = /\bRoute(?:Attribute)?\s*\(\s*(?:template\s*:\s*)?"([^"\n]{0,500})"/g;
// A type declaration at the start of a line or right after an attribute section: its modifiers, kind, name and header
const CS_TYPE = /(^|\])([ \t]*)((?:(?:public|internal|private|protected|static|abstract|sealed|partial|readonly|ref|file|unsafe|new)\s+)*)(class|interface|enum|record|struct)\s+(\w+)([^{;]{0,500})/gm;
// Minimal APIs: app.MapGet("/orders/{id}", GetOrder), route groups: var api = app.MapGroup("/api"),
// and SignalR hubs: app.MapHub<ChatHub>("/hubs/chat")
const CS_MAP = /\b(\w+)\s*\.\s*Map(Get|Post|Put|Patch|Delete|Methods)\s*\(\s*(?:pattern\s*:\s*)?@?"([^"\n]{0,500})"\s*,\s*([\w.]+(?=\s*[,)]))?(?:\s*,\s*([\w.]+(?=\s*[,)])))?/g;
const CS_HUB = /\b(\w+)\s*\.\s*MapHub\s*<\s*(\w+)\s*>\s*\(\s*(?:pattern\s*:\s*)?@?"([^"\n]{0,500})"/g;
const CS_GROUP = /\b(\w+)\s*=\s*(\w+)\s*\.\s*MapGroup\s*\(\s*(?:prefix\s*:\s*)?@?"([^"\n]{0,500})"/g;
// Conventional routing, for controllers without route attributes: app.MapControllerRoute(…, "{controller=Home}/{action=Index}/{id?}")
const CS_CONVENTION = /\bMapControllerRoute\s*\(|\bMapDefaultControllerRoute\s*\(/g;
const CS_DEFAULT_CONVENTION = '{controller=Home}/{action=Index}/{id?}';
// Who may call an endpoint: [Authorize], [AllowAnonymous], .RequireAuthorization(), .AllowAnonymous()
const CS_AUTHORIZE = /\bAuthorize(?:Attribute)?\b(\s*\([^)]{0,300}\))?/;
const CS_ANONYMOUS = /\bAllowAnonymous(?:Attribute)?\b/;
const CS_ATTR_NAMES = /(?:^|,)\s*(\w+)(?=\s*(?:\(|,|$))/g;

/**
 * One pass over a file's code with strings and comments blanked (`flat`): where each { closes, and the
 * next {, ; and ] after each place. Everything that follows brackets uses these, so a file of unclosed
 * brackets is read once rather than once per bracket.
 */
function csIndex(flat) {
  const n = flat.length;
  const close = new Int32Array(n).fill(-1);
  const nextOpen = new Int32Array(n + 1).fill(-1); // next { or ;
  const nextBracket = new Int32Array(n + 1).fill(-1); // next ]
  const stack = [];
  for (let i = 0; i < n; i++) {
    const c = flat.charCodeAt(i);
    if (c === 123) stack.push(i);
    else if (c === 125 && stack.length) close[stack.pop()] = i;
  }
  for (let i = n - 1; i >= 0; i--) {
    const c = flat.charCodeAt(i);
    nextOpen[i] = c === 123 || c === 59 ? i : nextOpen[i + 1];
    nextBracket[i] = c === 93 ? i : nextBracket[i + 1];
  }
  return { flat, close, nextOpen, nextBracket };
}

/** Where a type's or method's body closes: its matching }, the ; of one without a body, or the end of the file. */
function csBodyEnd(idx, from) {
  const j = from < idx.flat.length ? idx.nextOpen[from] : -1;
  if (j < 0) return idx.flat.length;
  if (idx.flat[j] === ';') return j; // `record Refund(Guid Id);` has no body
  return idx.close[j] >= 0 ? idx.close[j] : idx.flat.length;
}

/** The name a declaration head ends with, past a generic list: `Task<IActionResult> GetAsync<T>` -> GetAsync. */
export function csLastName(head) {
  let end = head.length;
  while (end > 0 && /\s/.test(head[end - 1])) end--;
  if (head[end - 1] === '>') {
    let depth = 0;
    let k = end - 1;
    for (; k >= 0; k--) { if (head[k] === '>') depth++; else if (head[k] === '<' && --depth === 0) break; }
    if (k < 0) return null;
    end = k;
    while (end > 0 && /\s/.test(head[end - 1])) end--;
  }
  let start = end;
  while (start > 0 && /\w/.test(head[start - 1])) start--;
  return start < end ? { name: head.slice(start, end), before: head.slice(0, start) } : null;
}

/** Is the [ at i an attribute section: at the start of a line, or right after another one? */
function csAttrStart(flat, i) {
  let k = i - 1;
  while (k >= 0 && (flat[k] === ' ' || flat[k] === '\t')) k--;
  return k < 0 || flat[k] === '\n' || flat[k] === ']';
}

/**
 * Consecutive attribute sections merged per declaration, with the declaration they decorate:
 * `[Route("api/[controller]")]`, `[HttpGet("{id}"), Authorize]`, possibly over several lines. Brackets
 * inside strings don't count, because `flat` has its strings blanked.
 */
function csAttributeGroups(code, idx) {
  const { flat, nextBracket } = idx;
  const groups = [];
  for (let i = flat.indexOf('['); i >= 0; i = flat.indexOf('[', i + 1)) {
    if (!csAttrStart(flat, i)) continue;
    const end = nextBracket[i + 1];
    if (end < 0) break; // no ] anywhere after it, so none after any later [ either
    const attrs = code.slice(i + 1, end);
    const prev = groups[groups.length - 1];
    if (prev && !code.slice(prev.end, i).trim()) { prev.attrs += ', ' + attrs; prev.end = end + 1; }
    else groups.push({ start: i, end: end + 1, attrs });
    i = end;
  }
  for (const g of groups) {
    // comments are blanked to spaces, so a long one between the attributes and the declaration is only whitespace
    const space = /\s*/y;
    space.lastIndex = g.end;
    space.exec(code);
    g.declAt = space.lastIndex;
    const head = /^[^{;(=]*/.exec(code.slice(g.declAt, g.declAt + 400))[0];
    const type = /\b(?:class|interface|record|struct)\s+(\w+)/.exec(head);
    g.decl = type ? { kind: 'type', name: type[1] } : { kind: 'member', name: csLastName(head)?.name || null };
  }
  return groups;
}

/** The access an attribute list grants: a named check, deliberately public, or nothing said. */
export function csAccess(attrs) {
  if (CS_ANONYMOUS.test(attrs)) return { anonymous: true };
  const m = CS_AUTHORIZE.exec(attrs);
  if (m) return { guard: `[Authorize${m[1] ? m[1].replace(/\s+/g, ' ').trim() : ''}]` };
  return {};
}

/** Attribute names, short form: `[Feature("x"), HttpGet]` -> ['Feature', 'HttpGet'] (the first 50; real lists are short) */
export const csAttrNames = (attrs) => all(CS_ATTR_NAMES, attrs).slice(0, 50).map((m) => m[1].replace(/Attribute$/, ''));

/** Fill in [controller], [action] and [area], and put the action's template under its controller's. */
export function csRoutePath(prefix, template, tokens) {
  const raw = /^~?\//.test(template) ? template.replace(/^~/, '') : [prefix, template].filter(Boolean).join('/');
  // no template at all: conventional routing, which csConventionalActions picks up
  if (!raw) return null;
  const path = raw.replace(/\[(controller|action|area)\]/gi, (m, k) => tokens[k.toLowerCase()] ?? m);
  return '/' + path.replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/');
}

/** A type's own access and attribute names, read once however many actions it has. */
const csTypeAccess = (t) => (t.access ??= { access: csAccess(t.attrs), names: csAttrNames(t.attrs) });

/** Who may call an action: its own attributes first, then its controller's, then a base controller's. */
function csActionAccess(g, owner) {
  const own = csAccess(g.attrs);
  const inherited = owner ? csTypeAccess(owner) : { access: {}, names: [] };
  const access = own.anonymous || own.guard ? own : inherited.access;
  const decos = [...csAttrNames(g.attrs), ...inherited.names, ...(owner?.bases || [])];
  return { ...access, decos };
}

/** [method, template] for each endpoint an action's attributes declare. */
function csActionPairs(attrs) {
  const verbs = all(CS_VERB, attrs).map((m) => ({ method: m[1].toUpperCase(), template: m[2] }));
  const templates = all(CS_ROUTE, attrs).map((m) => m[1]);
  const pairs = verbs.filter((v) => v.template != null).map((v) => [v.method, v.template]);
  const bare = verbs.filter((v) => v.template == null).map((v) => v.method);
  // [Route] on an action takes the verbs written without a template, or any verb when there are none
  for (const t of templates) for (const method of bare.length ? bare : ['ANY']) pairs.push([method, t]);
  if (!templates.length) for (const method of bare) pairs.push([method, '']);
  return pairs;
}

/**
 * A base controller with no [Route] of its own (abstract, or generic like ControllerBase<T>) only
 * declares actions: each subclass serves them under its own [Route]. resolveRoutes places them there.
 */
const csInheritable = (owner) => owner && !owner.prefixes.some(Boolean) && (/\babstract\b/.test(owner.mods) || owner.generic);

/** The endpoints one controller action declares: each verb's own template, or its [Route]s, under each controller prefix. */
function csActionRoutes(g, owner, line) {
  const pairs = csActionPairs(g.attrs);
  if (!pairs.length) return [];
  const tokens = { controller: owner?.name.replace(/Controller$/, ''), action: g.decl.name?.replace(/Async$/, ''), area: owner?.area };
  const auth = csActionAccess(g, owner);
  const routes = [];
  for (const [method, template] of pairs) for (const prefix of owner?.prefixes || ['']) {
    const path = csRoutePath(prefix, template, tokens);
    if (path) routes.push({ method, path, var: null, line, handler: g.decl.name, framework: 'aspnet', caseInsensitive: true, auth });
  }
  return routes;
}

// A public method at the start of a line or after an attribute section: what comes before its ( on that line
const CS_PUBLIC_METHOD = /(^|\])([ \t]*)public[ \t]+(?!(?:static|class|record|interface|enum|struct|const|event|delegate)\b)([^\n(;={}]{1,300})\(/gm;

/**
 * Public actions of a controller with no route attributes. They are reached only through a
 * MapControllerRoute pattern, which resolveRoutes applies; on their own they are not endpoints.
 */
function csConventionalActions(code, at, t, groupAt, budget) {
  if (!/Controller$/.test(t.name) || t.prefixes.some(Boolean) || t.kind !== 'class' || /\babstract\b/.test(t.mods)) return [];
  // controllers don't nest, so their bodies add up to the file at most; nested look-alikes stop here
  budget.left -= t.end - t.at;
  if (budget.left < 0) return [];
  const body = code.slice(t.at, t.end);
  const actions = [];
  for (const m of all(CS_PUBLIC_METHOD, body)) {
    // a return type, then the name: constructors and calls have no return type
    const head = csLastName(m[3].replace(/^(?:(?:async|virtual|override|new|sealed)\s+)+/, ''));
    if (!head || !head.before.trim() || head.name === t.name) continue;
    const offset = t.at + m.index + m[1].length + m[2].length;
    const found = groupAt.get(offset);
    const g = found?.decl.name === head.name ? found : null;
    const attrs = g?.attrs || '';
    if (/\bNonAction\b/.test(attrs) || all(CS_ROUTE, attrs).length || all(CS_VERB, attrs).some((v) => v[2] != null)) continue;
    const verbs = all(CS_VERB, attrs).map((v) => v[1].toUpperCase());
    const auth = csActionAccess(g || { attrs: '' }, t);
    actions.push({ controller: t.name.replace(/Controller$/, ''), action: head.name.replace(/Async$/, ''), area: t.area, methods: verbs.length ? verbs : ['ANY'], line: at(g ? g.start : offset), handler: head.name, auth });
  }
  return actions;
}

/** Actions of an inheritable base controller, kept as templates for its subclasses. */
function csBaseActions(g, owner, line) {
  const own = csAccess(g.attrs);
  return csActionPairs(g.attrs).map(([method, template]) => ({
    base: owner.name, method, template, line, handler: g.decl.name, action: g.decl.name?.replace(/Async$/, ''),
    auth: { ...own, decos: csAttrNames(g.attrs) },
  }));
}

/** The first type named `name` declared at or after `from` (types of one name are in file order). */
function csTypeAfter(byName, name, from) {
  const list = byName.get(name);
  if (!list) return null;
  let lo = 0, hi = list.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid].at >= from) hi = mid; else lo = mid + 1; }
  return list[lo] || null;
}

/** Attribute-routed controller actions, under the [Route] and [Area] of the class they sit in. */
function csControllerRoutes(code, at, types, idx) {
  const groups = csAttributeGroups(code, idx);
  const byName = new Map();
  for (const t of types) { if (!byName.has(t.name)) byName.set(t.name, []); byName.get(t.name).push(t); }
  for (const g of groups) {
    if (g.decl.kind !== 'type') continue;
    const t = csTypeAfter(byName, g.decl.name, g.end);
    if (!t) continue;
    const prefixes = all(CS_ROUTE, g.attrs).map((m) => m[1]);
    if (prefixes.length) t.prefixes = prefixes;
    t.area = /\bArea(?:Attribute)?\s*\(\s*"([^"\n]{0,500})"/.exec(g.attrs)?.[1] ?? null;
    t.attrs = g.attrs;
  }
  for (const t of types) t.end = csBodyEnd(idx, t.at);
  // the class around each attribute group: the innermost type whose body holds it (types and groups are both in file order)
  const open = [];
  let next = 0;
  const members = [];
  for (const g of groups) {
    while (next < types.length && types[next].at < g.start) open.push(types[next++]);
    while (open.length && open[open.length - 1].end <= g.start) open.pop();
    if (g.decl.kind === 'member') members.push({ g, owner: open[open.length - 1] });
  }
  const routes = members.filter((x) => !csInheritable(x.owner)).flatMap(({ g, owner }) => csActionRoutes(g, owner, at(g.start)));
  const baseActions = members.filter((x) => csInheritable(x.owner)).flatMap(({ g, owner }) => csBaseActions(g, owner, at(g.start)));
  const groupAt = new Map(groups.filter((g) => g.decl.kind === 'member').map((g) => [g.declAt, g]));
  const budget = { left: 2 * code.length + 100000 };
  const conventional = types.flatMap((t) => csConventionalActions(code, at, t, groupAt, budget));
  return { routes, baseActions, conventional };
}

/**
 * The statement a Map… call starts, up to the semicolon that ends it, for the calls chained onto it.
 * A lambda handler has semicolons of its own, so only one outside every bracket counts; `flat` has its
 * strings blanked so a bracket inside one doesn't count. A statement is read up to 8,000 characters, and
 * all of a file's statements up to a few times the file's length, after which each gets 400.
 */
function csStatement(code, idx, from, budget) {
  const { flat } = idx;
  let depth = 0;
  const limit = Math.min(flat.length, from + Math.min(8000, Math.max(400, budget.left)));
  budget.left -= limit - from;
  for (let i = from; i < limit; i++) {
    const c = flat[i];
    if (c === '(' || c === '{' || c === '[') depth++;
    else if (c === ')' || c === '}' || c === ']') depth--;
    else if (c === ';' && depth <= 0) { budget.left += limit - i; return code.slice(from, i); }
  }
  return code.slice(from, limit);
}

// An extension method that maps endpoints onto whatever it is called on:
// public static RouteGroupBuilder MapOrders(this RouteGroupBuilder group) { group.MapGet(…) }
const CS_MAPPER = /\bstatic\s+[\w<>?.]+\s+(Map\w+)\s*\(\s*this\s+[\w<>?.]+\s+(\w+)/g;
// …and its call sites: api.MapOrders(), app.MapGroup("/api").RequireAuthorization().MapOrders()
const CS_MAPPER_CALL = /\b(\w+)((?:\s*\.\s*MapGroup\s*\(\s*(?:prefix\s*:\s*)?@?"([^"\n]{0,500})"\s*\))?(?:\s*\.\s*(?:RequireAuthorization|AllowAnonymous|WithTags|WithName|WithOpenApi|WithGroupName|RequireCors|RequireRateLimiting|DisableAntiforgery)\s*\([^()]*\))*)\s*\.\s*(Map\w+)\s*\(\s*\)/g;
// ASP.NET Core's own parameterless Map… calls, which aren't project mappers
const CS_BUILTIN_MAPS = /^Map(Controllers|DefaultControllerRoute|RazorPages|StaticAssets|OpenApi|BlazorHub|FallbackToPage|Group|Hub)$/;

/** The project mappers this file defines (name, parameter, body span), so the routes inside them can be moved under each caller's prefix. */
function csMappers(code, idx) {
  return all(CS_MAPPER, code).map((m) => ({ name: m[1], param: m[2], start: m.index, end: csBodyEnd(idx, m.index + m[0].length) }));
}

/** The mapper whose body holds `index` and whose parameter is `v` (mappers are in file order and don't nest). */
function csMapperAt(mappers, v, index) {
  let lo = 0, hi = mappers.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (mappers[mid].start < index) lo = mid + 1; else hi = mid; }
  for (let k = lo - 1, n = 0; k >= 0 && n < 20; k--, n++) if (mappers[k].param === v && index < mappers[k].end) return mappers[k].name;
  return undefined;
}

/** Where this file calls a project mapper, with the prefix and access of the group it calls it on. */
function csMapperCalls(code, at, routers, groupAccess) {
  return all(CS_MAPPER_CALL, code).filter((m) => !CS_BUILTIN_MAPS.test(m[4])).map((m) => {
    const prefix = [routers[m[1]], m[3]].filter(Boolean).join('/').replace(/\/{2,}/g, '/');
    const own = csChainAccess(m[2]);
    const access = own.guard || own.anonymous ? own : groupAccess[m[1]] || {};
    return { name: m[4], prefix, line: at(m.index), ...(access.guard || access.anonymous ? { access } : {}) };
  });
}

/** Minimal-API endpoints and hubs, with route groups as named prefixes (`routers`, as for Flask blueprints). */
function csMinimalRoutes(code, at, idx) {
  const routers = Object.create(null);
  const groupAccess = Object.create(null);
  const budget = { left: 4 * code.length + 100000 };
  for (const m of all(CS_GROUP, code)) {
    // a prefix stops growing at 1,000 characters: `g = g.MapGroup("/a")` over and over would make each one longer
    const prefix = [routers[m[2]], m[3]].filter(Boolean).join('/').replace(/\/{2,}/g, '/');
    routers[m[1]] = prefix.length > 1000 ? routers[m[2]] : prefix;
    const access = csChainAccess(csStatement(code, idx, m.index, budget));
    groupAccess[m[1]] = access.guard || access.anonymous ? access : groupAccess[m[2]] || {};
  }
  // `api.RequireAuthorization();` on its own line, after the group is made
  for (const m of all(/\b(\w+)\s*\.\s*(RequireAuthorization\s*\([^;]{0,300}|AllowAnonymous\s*\(\s*\))\s*;/g, code)) {
    if (routers[m[1]] !== undefined) groupAccess[m[1]] = csChainAccess(m[0]);
  }
  const mappers = csMappers(code, idx);
  const endpoint = (m, method, path, handlerRef, decos = []) => {
    const own = csChainAccess(csStatement(code, idx, m.index, budget));
    const auth = own.guard || own.anonymous ? own : groupAccess[m[1]] || {};
    const mapper = csMapperAt(mappers, m[1], m.index);
    return {
      method, path, var: m[1], line: at(m.index), ...(handlerRef ? { handler: handlerRef.split('.').pop(), handlerRef } : {}),
      framework: 'aspnet', caseInsensitive: true, auth: { ...auth, decos }, ...(mapper ? { mapper } : {}),
    };
  };
  const routes = [
    // MapMethods(pattern, methods, handler): the handler is the third argument
    ...all(CS_MAP, code).map((m) => (m[2] === 'Methods' ? endpoint(m, 'ANY', m[3], m[5]) : endpoint(m, m[2].toUpperCase(), m[3], m[4]))),
    // a hub's [Authorize] sits on its class, usually in another file
    ...all(CS_HUB, code).map((m) => endpoint(m, 'ANY', m[3], m[2], [m[2]])),
  ];
  return { routes, routers: { ...routers }, mapperCalls: csMapperCalls(code, at, routers, groupAccess) };
}

/** `.RequireAuthorization("Admin")` or `.AllowAnonymous()` chained onto a Map… or MapGroup call. */
function csChainAccess(stmt) {
  if (/\.\s*AllowAnonymous\s*\(\s*\)/.test(stmt)) return { anonymous: true };
  const m = /\.\s*RequireAuthorization\s*\(([^)]{0,300})\)/.exec(stmt);
  if (m) return { guard: `.RequireAuthorization(${m[1].replace(/\s+/g, ' ').trim()})` };
  return {};
}

/** Route patterns from MapControllerRoute / MapDefaultControllerRoute, for controllers without route attributes. */
function csConventions(code) {
  const out = [];
  let semi = -2; // the next ; after the call, searched for again only once passed (-1: there is none)
  for (const m of all(CS_CONVENTION, code)) {
    if (m[0].startsWith('MapDefault')) { out.push(CS_DEFAULT_CONVENTION); continue; }
    // the call's own arguments, up to its semicolon: the pattern is the string with {controller in it
    const from = m.index + m[0].length;
    if (semi === -2 || (semi >= 0 && semi < from)) semi = code.indexOf(';', from);
    const args = code.slice(from, Math.min(semi < 0 ? code.length : semi, from + 600));
    const pattern = all(/"([^"\n]{0,300})"/g, args).map((s) => s[1]).find((s) => s.includes('{controller'));
    if (pattern) out.push(pattern);
  }
  return out;
}

export function extractCSharp(src) {
  const code = stripCStyle(src);
  const at = lineIndex(code);
  const namespaces = all(/^[ \t]*namespace\s+([\w.]+)/gm, code).map((m) => ({ name: m[1], line: at(m.index) }));
  const imports = all(/^[ \t]*(global\s+)?using\s+(?:static\s+)?(?:\w+\s*=\s*)?([\w.]+)\s*;/gm, code)
    .map((m) => ({ spec: m[2], names: [], line: at(m.index), ...(m[1] ? { global: true } : {}) }));
  // a file's own namespace and the ones enclosing it are in scope without a using
  for (const ns of namespaces) {
    const parts = ns.name.split('.');
    for (let k = parts.length; k >= 1; k--) imports.push({ spec: parts.slice(0, k).join('.'), names: [], line: ns.line, implicit: true });
  }
  const types = all(CS_TYPE, code).map((m) => {
    const header = m[6].replace(/\([^()]*\)/g, ''); // a primary constructor's parameters
    const colon = header.indexOf(':');
    const where = colon < 0 ? -1 : header.slice(colon).search(/\bwhere\b/);
    const baseList = colon < 0 ? '' : header.slice(colon + 1, where < 0 ? undefined : colon + where);
    return {
      at: m.index + m[1].length + m[2].length, name: m[5], kind: m[4], mods: m[3], nested: /\b(private|protected)\b/.test(m[3]), prefixes: [''], area: null, attrs: '',
      generic: /^\s*</.test(m[6]),
      // `class OrdersController : SecureControllerBase` -> ['SecureControllerBase']
      bases: baseList.split(',').map((b) => { const lt = b.indexOf('<'); return (lt < 0 ? b : b.slice(0, lt)).trim(); }).filter(Boolean),
    };
  });
  const symbols = types.filter((t) => !t.nested).map((t) => ({ name: t.name, kind: t.kind, line: at(t.at) }));
  // type names this file mentions, so a `using` links only the files that declare one of them
  const typeRefs = new Set(code.replace(STR_LITERAL, ' ').match(/\b[A-Z]\w*\b/g) || []);
  const idx = csIndex(code.replace(STR_LITERAL, blank));
  const minimal = csMinimalRoutes(code, at, idx);
  const controllers = csControllerRoutes(code, at, types, idx);
  const routes = [...controllers.routes, ...minimal.routes];
  const { calls, hosts } = extractCalls(code, at, { skip: /^\s*\[|\.Map(Get|Post|Put|Patch|Delete|Methods|Group|Hub)\s*[<(]/ });
  const conventions = csConventions(code);
  return {
    imports, symbols, routes, mounts: [], routers: minimal.routers, calls, hosts, pkg: namespaces[0]?.name || null,
    namespaces: namespaces.map((n) => n.name), typeRefs,
    csTypes: types.map((t) => ({
      name: t.name, line: at(t.at), bases: t.bases, attrs: t.attrs, prefixes: t.prefixes.filter(Boolean), area: t.area,
      ...(/\babstract\b/.test(t.mods) ? { abstract: true } : {}),
    })),
    ...(controllers.conventional.length ? { conventionalActions: controllers.conventional } : {}),
    ...(controllers.baseActions.length ? { baseActions: controllers.baseActions } : {}),
    ...(minimal.mapperCalls.length ? { mapperCalls: minimal.mapperCalls } : {}),
    ...(conventions.length ? { controllerConventions: conventions } : {}),
  };
}
