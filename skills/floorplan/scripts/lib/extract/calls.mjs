// HTTP call literals, and URL-building methods (Angular services and the like): the two use each other.
// Part of extract.mjs, split by language: the entry point re-exports what the rest of the plugin uses.
import { callArgs } from '../common.mjs';
import { all } from './text.mjs';

// ---------- HTTP call literals ----------

// withUrl: a SignalR connection to a hub (new HubConnectionBuilder().withUrl('/hubs/chat'))
export const HTTP_CONTEXT = /\b(fetch|axios|ky|got|request|requests|httpx|aiohttp|session|client|http|https|api|Api|API|endpoint|Endpoint|url|Url|URL|BASE|base|withUrl|WithUrl)\b|\.(get|post|put|patch|delete|head)\s*(<[^>]*>)?\s*\(|(?<![.\w$])(get|post|put|patch|delete)\s*\(\s*[rf]?["'`]\/|\b(?:api[A-Z]\w*|(?:http|fetch|request)(?:Get|Post|Put|Patch|Delete|Send|Json|Data|Api)\w*)\s*(?:<[^()]*>)?\s*\(/;
// An app's own API helpers: apiGet('/tasks'), httpPost('/orders', body), apiSend('PATCH', `/tasks/${id}`, body)
const HELPER_VERB = /\b(?:api|http|fetch|request)(Get|Post|Put|Patch|Delete)\w*\s*(?:<[^()]*>)?\s*\(/;
// A helper taking the method first is named in camelCase (apiSend, not requestedBy); the method may be either case
const HELPER_ARG_VERB = /\b(?:api|http|fetch|request)[A-Z]\w*\s*(?:<[^()]*>)?\s*\(\s*["'`](GET|POST|PUT|PATCH|DELETE|get|post|put|patch|delete)["'`]\s*,/;
const NAV_CONTEXT = /\b(router\.(push|replace|prefetch)|navigate|redirect|href|revalidatePath|pathname|Link|to=|location\.)\b|window\.location/;
export const STR_LITERAL = /(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g;
const IGNORED_HOST = /^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$|\.(test|example|invalid|local|localhost|internal)(:\d+)?$|(^|\.)example\.(com|org|net)$/;
const FILE_EXT_TAIL = /\.(png|jpe?g|gif|svg|ico|webp|css|js|mjs|ts|tsx|json|html?|txt|md|pdf|csv|xml|woff2?|ttf|map)$/i;

export function normalizeCallLiteral(raw) {
  let s = raw.trim();
  let host = null;
  // a Firebase function's own address (https://us-central1-<project>.cloudfunctions.net/signDocument) is
  // this app's backend, not an outside service
  const fn = /^https?:\/\/[^/\s]*\.cloudfunctions\.net(\/.*)$/i.exec(s);
  if (fn) s = fn[1];
  const abs = /^https?:\/\/([^/${}\s]+)(.*)$/i.exec(s);
  if (abs) { host = abs[1].toLowerCase(); s = abs[2] || '/'; }
  // leading interpolations: ${API_BASE}/x, {BASE_URL}/x
  s = s.replace(/^(?:\$\{[^}]*\}|\{[^}]*\})+/, '');
  if (!s.startsWith('/')) return null;
  s = s.split(/[?#]/)[0];
  // a query string interpolated straight onto the last segment: `/cost-lots${qs}`, `/items{query}`
  s = s.replace(/([A-Za-z0-9_\-])(?:\$\{[^}]*\}|\{[^}]*\})+$/, '$1');
  if (!/^\/[\w\-.~%/*${}:@<>\[\]]*$/.test(s)) return null;
  if (FILE_EXT_TAIL.test(s)) return null;
  if (!/[a-zA-Z]{2,}/.test(s.replace(/\$\{[^}]*\}|\{[^}]*\}/g, ''))) return host ? { host, path: null } : null;
  return { host, path: s };
}

/**
 * Collapse every ${…} inside template literals to ${x}, counting braces, so nested templates like
 * `/orders${q ? `?${q}` : ''}` read as one literal "/orders${x}" instead of breaking at the inner backtick.
 */
export function flattenTemplates(line) {
  let out = '', inTpl = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '\\') { out += c + (line[i + 1] ?? ''); i++; continue; }
    if (c === '`') { inTpl = !inTpl; out += c; continue; }
    if (inTpl && c === '$' && line[i + 1] === '{') {
      let depth = 1, j = i + 2;
      for (; j < line.length && depth; j++) { if (line[j] === '{') depth++; else if (line[j] === '}') depth--; }
      out += '${x}'; i = j - 1; continue;
    }
    out += c;
  }
  return out;
}

// `api.post(…)`, or a bare helper imported from an API client: `post("/orders", …)`
export const METHOD_CALL = /(?:\.|(?<![\w$])(?=(?:get|post|put|patch|delete)\s*\(\s*[rf]?["'`]\/))(get|post|put|patch|delete)\s*(?:<[^>]*>)?\s*\(/i;
const METHOD_OPT = /method\s*[:=]\s*["'`](\w+)/i;
// `const url = …`, `url = f"…"`, `this.endpoint = …`: a URL kept in a variable for the call below
const ASSIGN = /(?:\b(?:const|let|var)\s+|^\s*(?:self\.|this\.)?)([A-Za-z_$][\w$]*)\s*(?::\s*[\w<>[\]|. ]+?\s*)?=(?![=>])/;
/** Where a variable is passed to an HTTP call within the next few lines, and with which method. */
function variableUse(lines, i, name) {
  const use = new RegExp(`(?:\\.(get|post|put|patch|delete|head|request)\\s*(?:<[^>]*>)?\\s*\\(|\\b(?:fetch|axios|ky|got|request|urlopen)\\s*\\(|\\brequests\\.(get|post|put|patch|delete)\\s*\\()\\s*${name}\\b`, 'i');
  for (let j = i + 1; j < Math.min(lines.length, i + 10); j++) {
    if (lines[j].length > 500) continue; // as in extractCalls: long lines are minified code or data
    const m = use.exec(lines[j]);
    if (!m) continue;
    const verb = (m[1] && m[1].toLowerCase() !== 'request' ? m[1] : m[2]) || METHOD_OPT.exec(lines.slice(j, j + 4).join(' '))?.[1] || '';
    return { method: verb.toUpperCase() || null };
  }
  return null;
}

/**
 * The method in a call's options when they start on the lines below it, as in fetch(`/api/users/${id}`, {
 * then method: "PATCH" a line or two down. Read only while the call's brackets are still open, for a few lines.
 */
function methodBelow(lines, i) {
  const depthOf = (l, d) => { for (const c of l) d += c === '(' ? 1 : c === ')' ? -1 : 0; return d; };
  let depth = lines[i].length <= 500 ? depthOf(lines[i], 0) : 0;
  for (let j = i + 1; depth > 0 && j < Math.min(lines.length, i + 12); j++) {
    if (lines[j].length > 500) return null;
    const m = METHOD_OPT.exec(lines[j]);
    if (m) return /^(get|post|put|patch|delete|head|options)$/i.test(m[1]) ? m[1] : null;
    depth = depthOf(lines[j], depth);
  }
  return null;
}

export function extractCalls(src, at, { skip } = {}) {
  const calls = [];
  const hosts = [];
  const lines = src.split('\n');
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = flattenTemplates(lines[i]);
    const lineStart = offset;
    offset += lines[i].length + 1;
    if (line.length > 500 || NAV_CONTEXT.test(line)) continue;
    if (skip && skip.test(line)) continue;
    // a URL assigned to a variable counts when an HTTP call below uses that variable
    const assigned = ASSIGN.exec(line)?.[1];
    const use = assigned ? variableUse(lines, i, assigned) : null;
    // a call whose URL wraps onto its own line: `this.http.post<Order>(` with the template on the line below
    const wrapped = i > 0 && /^\s*["'`]/.test(line) && lines[i - 1].length <= 500 ? WRAPPED_CALL.exec(lines[i - 1])?.[1] : null;
    if (!HTTP_CONTEXT.test(line) && !use && !wrapped) continue;
    const method = (METHOD_CALL.exec(line)?.[1] || HELPER_ARG_VERB.exec(line)?.[1] || HELPER_VERB.exec(line)?.[1] || METHOD_OPT.exec(line)?.[1] || use?.method || wrapped || methodBelow(lines, i) || '').toUpperCase() || null;
    for (const m of line.matchAll(STR_LITERAL)) {
      const n = normalizeCallLiteral(m[2]);
      if (!n) continue;
      const lineNo = at(lineStart);
      if (n.host && !IGNORED_HOST.test(n.host) &&!n.host.includes('${') && !n.host.includes('{')) hosts.push({ host: n.host, line: lineNo });
      if (n.path && !n.host) calls.push({ path: n.path, method, line: lineNo });
    }
  }
  return { calls, hosts };
}

// ---------- URL-building methods (Angular services and the like) ----------

// A service class often builds its URLs in a method and passes the result to the HTTP call:
//   private url(id: string, suffix = ''): string { return `${this.base}/orders/${encodeURIComponent(id)}${suffix}`; }
//   ship(id: string) { return this.http.post(this.url(id, '/ship'), {}); }
// is POST /orders/${x}/ship. A method that returns another builder's call counts too:
//   private itemUrl(id: string, itemId: string, suffix = ''): string { return this.url(id, `/items/${itemId}${suffix}`); }
// Parameters and templates are read on one line, up to a length, so a file full of unclosed `f(` costs one pass.
const URL_BUILDER = /^[ \t]*(?:(?:private|protected|public|static|readonly)\s+)*([A-Za-z_$][\w$]*)\s*\(([^)\n]{0,300})\)\s*(?::\s*string\s*)?\{\s*return\s+`([^`\n]{0,500})`\s*;?\s*\}/gm;
const URL_BUILDER_CHAIN = /^[ \t]*(?:(?:private|protected|public|static|readonly)\s+)*([A-Za-z_$][\w$]*)\s*\(([^)\n]{0,300})\)\s*(?::\s*string\s*)?\{\s*return\s+this\.([A-Za-z_$][\w$]*)\s*\(/gm;
// `.post<Order>(` at the end of a line: the call's arguments start on the next one
const WRAPPED_CALL = /\.(get|post|put|patch|delete)\s*(?:<[^\n]{0,200}>)?\s*\(\s*$/i;
const paramNames = (s) => s.split(',').map((p) => /^[A-Za-z_$][\w$]*/.exec(p.trim())?.[0]).filter(Boolean);
const usesParam = (expr, p) => new RegExp(`(?<![\\w$.])${p.replace(/\$/g, '\\$')}(?![\\w$])`).test(expr);

/** Top-level arguments of the call whose `(` is at code[open], trimmed, or null when it doesn't close nearby; `end` is its `)`. */
const argsAt = (code, open) => { const a = callArgs(code, open + 1, 800); return a && Object.assign(a.map((x) => x.trim()), { end: a.end }); };

/** A builder's template with the arguments put in: a literal goes in as text, anything else as `other` says. */
function fillTemplate(tpl, pnames, args, other) {
  return tpl.replace(/\$\{([^}]*)\}/g, (all, expr) => {
    const i = pnames.findIndex((p) => usesParam(expr, p));
    if (i < 0) return '${x}';
    const a = args[i];
    if (a == null) return ''; // left to its default, usually ''
    const lit = /^(["'`])([\s\S]*)\1$/.exec(a);
    return lit ? lit[2] : other(a);
  });
}

export function urlBuilderCalls(code, at) {
  const builders = new Map(); // name -> { pnames, tpl }
  const bodies = new Set(); // lines of the builders themselves
  const mark = (from, to) => { for (let l = at(from); l <= at(to); l++) bodies.add(l); };
  for (const m of code.matchAll(URL_BUILDER)) {
    if (/^(get|post|put|patch|delete|request|fetch|constructor)$/i.test(m[1])) continue;
    const pnames = paramNames(m[2]);
    if (pnames.length && /\/[A-Za-z]/.test(m[3])) { builders.set(m[1], { pnames, tpl: m[3] }); mark(m.index, m.index + m[0].length - 1); }
  }
  // a delegating builder, written in its own parameters (one passed straight through stays `${p}`)
  if (builders.size) for (const m of code.matchAll(URL_BUILDER_CHAIN)) {
    const inner = builders.get(m[3]);
    if (!inner || builders.has(m[1])) continue;
    const args = argsAt(code, m.index + m[0].length - 1);
    if (!args) continue;
    builders.set(m[1], { pnames: paramNames(m[2]), tpl: fillTemplate(inner.tpl, inner.pnames, args, (a) => '${' + a + '}') });
    // its body runs to the end of the call it returns, which may wrap onto the lines below
    mark(m.index, args.end);
  }
  const out = [];
  if (!builders.size) return { calls: out, bodies };
  // one pass over the file's this.name( calls, however many builders there are
  for (const c of code.matchAll(/(?<![\w$])this\.([A-Za-z_$][\w$]*)\s*\(/g)) {
    const b = builders.get(c[1]);
    if (!b) continue;
    const line = at(c.index);
    if (bodies.has(line)) continue; // a delegating builder's own body
    const args = argsAt(code, c.index + c[0].length - 1);
    if (!args) continue;
    const n = normalizeCallLiteral(flattenTemplates('`' + fillTemplate(b.tpl, b.pnames, args, () => '${x}') + '`').slice(1, -1));
    if (!n?.path || n.host) continue;
    // only a URL handed to an HTTP call counts (not one used for a link or a download address); the
    // call is on the same line, or on the line before when the arguments wrap. Only the last few hundred
    // characters before the builder are read, so a long line costs no more than a short one.
    const before = code.slice(Math.max(0, c.index - 600), c.index).split('\n');
    const head = before[before.length - 1], prev = before.length > 1 ? before[before.length - 2] : '';
    const verb = WRAPPED_CALL.exec(head)?.[1] || (!head.trim() ? WRAPPED_CALL.exec(prev)?.[1] : null);
    if (!verb) continue;
    out.push({ path: n.path, method: verb.toUpperCase(), line });
  }
  return { calls: out, bodies };
}
