// @ts-check
// A project's documents: its reports (one file each, Markdown or HTML, in <project state>/reports/) and its own
// Markdown docs (<root>/docs/**/*.md, read from the repository as they are). Each is listed with a title, a date,
// what it is about, a summary and its plain text for search. Nothing here writes, and nothing outside the two
// folders is ever read: a link that leads outside them is left out of the list and refused by resolveDocument.
//
// A report's header names its title, date and the goals, steps or cards it is about:
//   Markdown: a leading block      ---
//                                  title: Refunds, first week
//                                  date: 2026-12-03
//                                  about: g1, s1, GET /api/orders
//                                  ---
//   HTML:     <meta name="hub:about" content="g1, s1"> and <meta name="hub:date" content="2026-12-03">
// Without a header the title comes from the first "# " line or <title>, the date from a leading YYYY-MM-DD in
// the file name, and it is about nothing.
import fs from 'node:fs';
import path from 'node:path';

/** @typedef {import('../types.js').Doc} Doc */
/** @typedef {import('../types.js').DocMeta} DocMeta */

/** The most plain text kept per document, for search. */
export const TEXT_CAP = 20000;
/** A report's file name: no folders, Markdown or HTML. */
export const REPORT_NAME = /^[A-Za-z0-9._ -]+\.(md|html)$/;
const MAX_DOCS = 500; // listed at most, reports first
const READ_CAP = 1024 * 1024; // read at most this much of a file to index it
const SERVE_CAP = 5 * 1024 * 1024; // a document larger than this is not served
const MAX_DEPTH = 8; // folders under docs/
const SUMMARY_CAP = 240;
const ABOUT_MAX = 50;

/**
 * inside(dir, file) -> whether file is dir itself or below it (both real paths).
 * @param {string} dir
 * @param {string} file
 */
const inside = (dir, file) => { const r = path.relative(dir, file); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
/** @param {string} p */
const realOrNull = (p) => { try { return fs.realpathSync(p); } catch { return null; } };

/**
 * resolveDocument({ reportsDir, root }, id) -> { file, kind, source, name } for a document id, or null when the id
 * names nothing inside the reports folder or <root>/docs/ (after following links), or not a file.
 * r:<file>: a report, its name matching REPORT_NAME. d:<path>: a Markdown file under <root>/docs/.
 * @param {{ reportsDir: string | null, root: string | null }} where
 * @param {unknown} id
 * @returns {{ file: string, kind: 'md' | 'html', source: 'report' | 'docs', name: string } | null}
 */
export function resolveDocument({ reportsDir, root }, id) {
  if (typeof id !== 'string' || id.length > 1024 || id.includes('\0')) return null;
  const rest = id.slice(2);
  if (id.startsWith('r:')) {
    if (!reportsDir || !REPORT_NAME.test(rest)) return null;
    const dir = realOrNull(reportsDir);
    const file = realOrNull(path.join(reportsDir, rest));
    if (!dir || !file || path.dirname(file) !== dir || !isFile(file)) return null;
    return { file, kind: rest.endsWith('.html') ? 'html' : 'md', source: 'report', name: rest };
  }
  if (id.startsWith('d:')) {
    if (typeof root !== 'string' || !root || !rest.endsWith('.md') || rest.includes('\\')) return null;
    const parts = rest.split('/');
    if (parts.some((s) => !s || s === '.' || s === '..')) return null;
    const dir = realOrNull(path.join(root, 'docs'));
    const file = realOrNull(path.join(root, 'docs', ...parts));
    if (!dir || !file || !inside(dir, file) || !isFile(file)) return null;
    return { file, kind: 'md', source: 'docs', name: 'docs/' + rest };
  }
  return null;
}
/** @param {string} file */
const isFile = (file) => { try { return fs.statSync(file).isFile(); } catch { return false; } };

/**
 * readDocument(file) -> the file's text, or null when it is larger than a document may be served or cannot be read.
 * @param {string} file
 * @returns {string | null}
 */
export function readDocument(file) {
  try {
    if (fs.statSync(file).size > SERVE_CAP) return null;
    return stripBom(fs.readFileSync(file, 'utf8'));
  } catch { return null; }
}

/** @param {string} s */
const stripBom = (s) => (s.charCodeAt(0) === 0xFEFF ? s.slice(1) : s);

/** @param {string} file */
function readHead(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = Math.min(fs.fstatSync(fd).size, READ_CAP);
    const buf = Buffer.alloc(size);
    let got = 0;
    while (got < size) { const n = fs.readSync(fd, buf, got, size - got, got); if (!n) break; got += n; }
    return stripBom(buf.subarray(0, got).toString('utf8'));
  } finally { fs.closeSync(fd); }
}

// ---------- reading a header ----------
/**
 * A date as YYYY-MM-DD when it is a real one (a moment keeps its day), else null.
 * @param {unknown} v
 * @returns {string | null}
 */
function dayOf(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? '').trim());
  if (!m) return null;
  const t = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return t.toISOString().slice(0, 10) === `${m[1]}-${m[2]}-${m[3]}` ? `${m[1]}-${m[2]}-${m[3]}` : null;
}
/** @param {string} v */
const unquote = (v) => v.trim().replace(/^(["'])(.*)\1$/, '$2').trim();
/**
 * about: "g1, s1, GET /api/orders" (or "[g1, s1]") -> ['g1', 's1', 'GET /api/orders'].
 * @param {unknown} v
 * @returns {string[]}
 */
function aboutOf(v) {
  if (typeof v !== 'string') return [];
  const inner = v.trim().replace(/^\[(.*)\]$/, '$1');
  /** @type {string[]} */
  const out = [];
  for (const part of inner.split(',')) {
    const ref = unquote(part).replace(/\s+/g, ' ').slice(0, 200);
    if (ref && !out.includes(ref)) out.push(ref);
    if (out.length >= ABOUT_MAX) break;
  }
  return out;
}
/** @param {string} s */
const oneLine = (s) => s.replace(/\s+/g, ' ').trim();
/** @param {string} s */
const short = (s) => { const t = oneLine(s); return t.length > SUMMARY_CAP ? t.slice(0, SUMMARY_CAP - 3).trimEnd() + '...' : t; };

/**
 * splitHeader(markdown) -> { fields, body }: a leading --- block's key: value lines, and the rest.
 * @param {string} text
 * @returns {{ fields: Record<string, string>, body: string }}
 */
export function splitHeader(text) {
  /** @type {Record<string, string>} */
  const fields = Object.create(null);
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return { fields, body: text };
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (kv) fields[kv[1].toLowerCase()] = kv[2];
  }
  return { fields, body: text.slice(m[0].length) };
}

/**
 * Markdown as plain words: no markers, links as their words, code kept as written.
 * @param {string} s
 */
const mdPlain = (s) => oneLine(s
  .replace(/^```.*$/gm, ' ')
  .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
  .replace(/[*_`|]+/g, ' '));

/** @type {Record<string, string>} */
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
/** @param {string} s */
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (all, e) => {
  const lower = e.toLowerCase();
  if (lower.startsWith('#x')) { const n = parseInt(lower.slice(2), 16); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : all; }
  if (lower.startsWith('#')) { const n = parseInt(lower.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : all; }
  return ENTITIES[lower] ?? all;
});
/** HTML as plain words: no scripts, styles or tags. @param {string} s */
const htmlPlain = (s) => oneLine(decode(s
  .replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/<(script|style|template|noscript)\b[\s\S]*?<\/\1\s*>/gi, ' ')
  .replace(/<[^>]*>/g, ' ')));
/**
 * An HTML tag's attributes, names in lower case.
 * @param {string} tag
 * @returns {Record<string, string>}
 */
function attrsOf(tag) {
  /** @type {Record<string, string>} */
  const out = Object.create(null);
  for (const m of tag.matchAll(/([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) out[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? '');
  return out;
}
/** @param {string} name */
const bare = (name) => name.replace(/\.(md|html)$/, '');

/**
 * parseDocument(text, kind, name) -> the title, date, about, summary and plain text of a document's contents.
 * name is its file name (a leading YYYY-MM-DD there is the date when the header gives none).
 * @param {string} text
 * @param {'md' | 'html'} kind
 * @param {string} name
 * @returns {{ title: string, date: string | null, about: string[], summary: string, text: string }}
 */
export function parseDocument(text, kind, name) {
  const base = path.basename(name);
  const nameDate = dayOf(base);
  if (kind === 'md') {
    const { fields, body } = splitHeader(text);
    const heading = /^#[ \t]+(.+?)[ \t#]*$/m.exec(body);
    const title = oneLine(unquote(fields.title || '')) || (heading ? mdPlain(heading[1]) : '') || bare(base);
    let summary = unquote(fields.summary || '');
    if (!summary) {
      let fenced = false;
      for (const line of body.split(/\r?\n/)) {
        if (/^\s*```/.test(line)) { fenced = !fenced; continue; }
        if (fenced || !line.trim() || /^\s*(#|<!--|\||---)/.test(line)) continue;
        summary = mdPlain(line);
        if (summary) break;
      }
    }
    return { title: short(title), date: dayOf(fields.date) || nameDate, about: aboutOf(fields.about), summary: short(summary), text: mdPlain(body).slice(0, TEXT_CAP) };
  }
  /** @type {Record<string, string>} */
  const meta = Object.create(null);
  for (const m of text.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrsOf(m[0]);
    if (a.name && a.content !== undefined) meta[a.name.toLowerCase()] = a.content;
  }
  const t = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(text);
  const h1 = /<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i.exec(text);
  const title = (t ? htmlPlain(t[1]) : '') || (h1 ? htmlPlain(h1[1]) : '') || bare(base);
  const bodyMatch = /<body\b[^>]*>([\s\S]*)$/i.exec(text);
  const plain = htmlPlain(bodyMatch ? bodyMatch[1] : text.replace(/<head\b[\s\S]*?<\/head\s*>/i, ' '));
  const p = /<p\b[^>]*>([\s\S]*?)<\/p\s*>/i.exec(bodyMatch ? bodyMatch[1] : text);
  const summary = meta['hub:summary'] || meta.description || (p ? htmlPlain(p[1]) : '') || plain;
  return { title: short(title), date: dayOf(meta['hub:date']) || nameDate, about: aboutOf(meta['hub:about']), summary: short(summary), text: plain.slice(0, TEXT_CAP) };
}

// ---------- the index ----------
// a file is read again only when its size or time changes
/** @type {Map<string, { stamp: string, doc: Doc }>} */
const cache = new Map();

/**
 * @param {string} id
 * @param {{ file: string, kind: 'md' | 'html', source: 'report' | 'docs', name: string }} found
 * @returns {Doc | null}
 */
function docFor(id, found) {
  let st;
  try { st = fs.statSync(found.file); } catch { return null; }
  const key = `${id}\0${found.file}`;
  const stamp = `${st.mtimeMs}:${st.size}`;
  const have = cache.get(key);
  if (have && have.stamp === stamp) return have.doc;
  let text;
  try { text = readHead(found.file); } catch { return null; }
  const parsed = parseDocument(text, found.kind, found.name);
  /** @type {Doc} */
  const doc = { id, source: found.source, file: found.name, title: parsed.title, date: parsed.date, about: parsed.about, summary: parsed.summary, kind: found.kind, text: parsed.text };
  cache.set(key, { stamp, doc });
  if (cache.size > 4 * MAX_DOCS) cache.delete(/** @type {string} */ (cache.keys().next().value));
  return doc;
}

/**
 * The paths of the Markdown files under docs/, relative to it with forward slashes. Hidden folders and
 * node_modules are skipped; folders reached through a link are not followed.
 * @param {string} dir
 * @param {string} rel
 * @param {number} depth
 * @param {string[]} out
 * @returns {string[]}
 */
function walkDocs(dir, rel, depth, out) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const e of entries) {
    if (out.length >= MAX_DOCS) break;
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) { if (depth < MAX_DEPTH) walkDocs(path.join(dir, e.name), r, depth + 1, out); continue; }
    if ((e.isFile() || e.isSymbolicLink()) && e.name.endsWith('.md')) out.push(r);
  }
  return out;
}

/**
 * indexDocuments({ reportsDir, root }) -> Doc[]: the project's reports and its own docs, newest first (a document
 * with no date after those with one, then by title). Doc = { id, source: 'report'|'docs', file, title, date,
 * about, summary, kind: 'md'|'html', text }; text is plain, at most TEXT_CAP characters. At most 500 are listed.
 * @param {{ reportsDir: string | null, root: string | null }} where
 * @returns {Doc[]}
 */
export function indexDocuments({ reportsDir, root }) {
  /** @type {Doc[]} */
  const docs = [];
  /** @param {string} id */
  const add = (id) => {
    if (docs.length >= MAX_DOCS) return;
    const found = resolveDocument({ reportsDir, root }, id);
    const doc = found ? docFor(id, found) : null;
    if (doc) docs.push(doc);
  };
  if (reportsDir) {
    /** @type {string[]} */
    let names = [];
    try { names = fs.readdirSync(reportsDir); } catch { names = []; }
    for (const name of names.sort()) if (REPORT_NAME.test(name)) add('r:' + name);
  }
  if (typeof root === 'string' && root) {
    for (const rel of walkDocs(path.join(root, 'docs'), '', 0, [])) add('d:' + rel);
  }
  return docs.sort((a, b) => {
    if (a.date !== b.date) return a.date === null ? 1 : b.date === null ? -1 : a.date < b.date ? 1 : -1;
    if (a.source !== b.source) return a.source === 'report' ? -1 : 1;
    return a.title.localeCompare(b.title) || (a.id < b.id ? -1 : 1);
  });
}

/**
 * metaOf(doc) -> the document as the payload lists it: everything but its text.
 * @param {Doc} doc
 * @returns {DocMeta}
 */
export const metaOf = ({ id, source, file, title, date, about, summary, kind }) => ({ id, source, file, title, date, about, summary, kind });
