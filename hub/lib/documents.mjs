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
import { readShares, SHARE_NAME } from './shared.mjs';

/** @typedef {import('../types.js').Doc} Doc */
/** @typedef {import('../types.js').DocMeta} DocMeta */

/** The most plain text kept per document, for search. */
export const TEXT_CAP = 20000;
/** A report's file name: no folders, Markdown or HTML. */
export const REPORT_NAME = /^[A-Za-z0-9._ -]+\.(md|html)$/;
const MAX_DOCS = 500; // listed at most, reports first
const READ_CAP = 1024 * 1024; // read at most this much of a file to index it
export const SERVE_CAP = 5 * 1024 * 1024; // a document larger than this is not served (nor shared)
const MAX_DEPTH = 8; // folders under docs/
const SUMMARY_CAP = 240;
const ABOUT_MAX = 50;
const MAX_ENTRIES = 5000; // files and folders the docs walk looks at in one pass
const LINE_CAP = 2000; // a Markdown line is looked at this far for a heading or a summary
const HEAD_CAP = 64 * 1024; // a Markdown header and an HTML page's meta tags and title are looked for this far in
const MD_SCAN = 3 * TEXT_CAP; // Markdown read for its plain text

/**
 * inside(dir, file) -> whether file is dir itself or below it (both real paths).
 * @param {string} dir
 * @param {string} file
 */
const inside = (dir, file) => { const r = path.relative(dir, file); return !!r && r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r); };
/** @param {string} p */
const realOrNull = (p) => { try { return fs.realpathSync(p); } catch { return null; } };

/**
 * resolveDocument({ reportsDir, root }, id) -> { file, kind, source, name } for a document id, or null when the id
 * names nothing inside the reports folder or <root>/docs/ (after following links), or not a file.
 * r:<file>: a report, its name matching REPORT_NAME. d:<path>: a Markdown file under <root>/docs/.
 * @param {{ reportsDir: string | null, root: string | null, sharedDir?: string | null }} where
 * @param {unknown} id
 * @returns {{ file: string, kind: 'md' | 'html', source: 'report' | 'docs' | 'shared', name: string } | null}
 */
export function resolveDocument({ reportsDir, root, sharedDir = null }, id) {
  if (typeof id !== 'string' || id.length > 1024 || id.includes('\0')) return null;
  const rest = id.slice(2);
  if (id.startsWith('s:')) {
    // a shared copy: only one the index lists
    if (!sharedDir || !SHARE_NAME.test(rest) || !readShares(sharedDir).some((x) => x.file === rest)) return null;
    return sharedAt(sharedDir, rest);
  }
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
    const dir = docsDir(root);
    const file = dir ? realOrNull(path.join(root, 'docs', ...parts)) : null;
    if (!dir || !file || !inside(dir, file) || !isFile(file)) return null;
    return { file, kind: 'md', source: 'docs', name: 'docs/' + rest };
  }
  return null;
}
/**
 * A listed shared copy as a document: a regular file in the shared folder itself, after following links; else null.
 * @param {string} sharedDir
 * @param {string} name
 * @returns {{ file: string, kind: 'md' | 'html', source: 'shared', name: string } | null}
 */
function sharedAt(sharedDir, name) {
  const dir = realOrNull(sharedDir);
  const file = realOrNull(path.join(sharedDir, name));
  if (!dir || !file || path.dirname(file) !== dir || !isFile(file)) return null;
  return { file, kind: name.endsWith('.html') ? 'html' : 'md', source: 'shared', name };
}

/**
 * The real path of <root>/docs/, or null when there is none or it lies outside the project's own real path.
 * @param {string} root
 * @returns {string | null}
 */
function docsDir(root) {
  const real = realOrNull(root), dir = realOrNull(path.join(root, 'docs'));
  return real && dir && inside(real, dir) ? dir : null;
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
// Every pattern here is bounded or anchored to a short line, and HTML is read by a scan that moves only forward,
// so a hostile file (a megabyte of "[" or "<script") is read in about the time it takes to read it once.
/**
 * A date as YYYY-MM-DD when it is a real one (a moment keeps its day), else null.
 * @param {unknown} v
 * @returns {string | null}
 */
function dayOf(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? '').trim().slice(0, 40));
  if (!m) return null;
  const t = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return t.toISOString().slice(0, 10) === `${m[1]}-${m[2]}-${m[3]}` ? `${m[1]}-${m[2]}-${m[3]}` : null;
}
/** @param {string} v */
const unquote = (v) => {
  const t = v.trim();
  return t.length >= 2 && (t[0] === '"' || t[0] === "'") && t[t.length - 1] === t[0] ? t.slice(1, -1).trim() : t;
};
/**
 * s without the characters of chars at its end (a loop, so a long run costs one pass).
 * @param {string} s
 * @param {string} chars
 */
const trimEndOf = (s, chars) => { let e = s.length; while (e > 0 && chars.includes(s[e - 1])) e--; return s.slice(0, e); };
/** @param {string} s */
const capLine = (s) => (s.length > LINE_CAP ? s.slice(0, LINE_CAP) : s);
/**
 * about: "g1, s1, GET /api/orders" (or "[g1, s1]") -> ['g1', 's1', 'GET /api/orders'].
 * @param {unknown} v
 * @returns {string[]}
 */
function aboutOf(v) {
  if (typeof v !== 'string') return [];
  let inner = v.trim().slice(0, 20000);
  if (inner.startsWith('[') && inner.endsWith(']')) inner = inner.slice(1, -1);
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
const short = (s) => { const t = oneLine(s.slice(0, 4 * SUMMARY_CAP)); return t.length > SUMMARY_CAP ? t.slice(0, SUMMARY_CAP - 3).trimEnd() + '...' : t; };

/**
 * splitHeader(markdown) -> { fields, body }: a leading --- block's key: value lines (looked for in the first 64 KB,
 * each value trimmed), and the rest.
 * @param {string} text
 * @returns {{ fields: Record<string, string>, body: string }}
 */
export function splitHeader(text) {
  /** @type {Record<string, string>} */
  const fields = Object.create(null);
  const m = /^---[ \t]{0,40}\r?\n([\s\S]*?)\r?\n---[ \t]{0,40}(?:\r?\n|$)/.exec(text.slice(0, HEAD_CAP));
  if (!m) return { fields, body: text };
  for (const line of m[1].split(/\r?\n/)) {
    // the value is everything after the colon, trimmed: [\s\S]* runs to the end in one pass, whatever the line holds
    const kv = /^([A-Za-z][\w-]{0,60})[ \t]{0,40}:([\s\S]*)$/.exec(line);
    if (kv) fields[kv[1].toLowerCase()] = kv[2].trim();
  }
  return { fields, body: text.slice(m[0].length) };
}

/**
 * Markdown as plain words: no markers, links as their words, code kept as written. Bounded patterns only.
 * @param {string} s
 */
const mdPlain = (s) => oneLine(s
  .replace(/^[ \t]{0,3}(?:```|~~~)[^\n]*$/gm, ' ')
  .replace(/!\[([^\]\n]{0,500})\]\([^)\n]{0,2000}\)/g, '$1')
  .replace(/\[([^\]\n]{1,500})\]\([^)\n]{0,2000}\)/g, '$1')
  .replace(/^[ \t]{0,3}(?:#{1,6}|>|[-*+]|\d{1,9}\.)[ \t]+/gm, '')
  .replace(/[*`|]+/g, ' ')
  // an underscore marks emphasis only at a word's edge: user_id keeps its own
  .replace(/(^|[^A-Za-z0-9_])_+/g, '$1 ')
  // a run is matched only from its first underscore, so a long run inside a word is not tried again at each of its
  // characters (that was quadratic)
  .replace(/(?<!_)_+(?=[^A-Za-z0-9_]|$)/g, ' '));

/** @type {Record<string, string>} */
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
/** @param {string} s */
const decode = (s) => s.replace(/&(#x[0-9a-f]{1,8}|#\d{1,9}|[a-z0-9]{1,32});/gi, (all, e) => {
  const lower = e.toLowerCase();
  if (lower.startsWith('#x')) { const n = parseInt(lower.slice(2), 16); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : all; }
  if (lower.startsWith('#')) { const n = parseInt(lower.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : all; }
  return ENTITIES[lower] ?? all;
});
/** A-Z lowered and nothing else, so every index in the copy is the same as in the text. @param {string} s */
const asciiLower = (s) => s.replace(/[A-Z]+/g, (c) => c.toLowerCase());
const SKIP_TAGS = ['script', 'style', 'template', 'noscript', 'head'];
/**
 * HTML as plain words: no comments, scripts, styles, head or tags. One forward scan: a tag, comment or block left
 * open ends the text there.
 * @param {string} s
 */
function htmlPlain(s) {
  const lower = asciiLower(s);
  /** @type {string[]} */
  const out = [];
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) { out.push(s.slice(i)); break; }
    out.push(s.slice(i, lt), ' ');
    if (lower.startsWith('<!--', lt)) { const end = lower.indexOf('-->', lt + 4); if (end < 0) break; i = end + 3; continue; }
    const gt = s.indexOf('>', lt + 1);
    if (gt < 0) break;
    const name = /^<([a-z][a-z0-9-]{0,30})/.exec(lower.slice(lt, lt + 33));
    if (name && SKIP_TAGS.includes(name[1])) {
      const close = lower.indexOf('</' + name[1], gt + 1);
      const closeEnd = close < 0 ? -1 : s.indexOf('>', close);
      if (closeEnd < 0) break;
      i = closeEnd + 1;
      continue;
    }
    i = gt + 1;
  }
  return oneLine(decode(out.join('')));
}
/**
 * The first <tag ...> at or after from, as { open, start }: where it begins and where its content starts; or null.
 * @param {string} lower
 * @param {string} tag
 * @param {number} [from]
 * @returns {{ open: number, start: number } | null}
 */
function findTag(lower, tag, from = 0) {
  let at = lower.indexOf('<' + tag, from);
  while (at >= 0 && /[a-z0-9:-]/.test(lower[at + tag.length + 1] || '')) at = lower.indexOf('<' + tag, at + 1);
  if (at < 0) return null;
  // the tag ends at the first > outside a quoted attribute value
  const end = new RegExp(`<${tag}(?:"[^"]*"|'[^']*'|[^'">])*>`, 'y');
  end.lastIndex = at;
  const m = end.exec(lower);
  return m ? { open: at, start: at + m[0].length } : null;
}
/**
 * The content of the first <tag>...</tag> at or after from, or null.
 * @param {string} s
 * @param {string} lower
 * @param {string} tag
 * @param {number} [from]
 */
function contentOf(s, lower, tag, from = 0) {
  const found = findTag(lower, tag, from);
  if (!found) return null;
  const close = lower.indexOf('</' + tag, found.start);
  return close < 0 ? null : s.slice(found.start, close);
}
/**
 * An HTML tag's attributes, names in lower case (the tag is at most 2000 characters).
 * @param {string} tag
 * @returns {Record<string, string>}
 */
function attrsOf(tag) {
  /** @type {Record<string, string>} */
  const out = Object.create(null);
  for (const m of tag.matchAll(/([A-Za-z_:][\w:.-]{0,60})[ \t\r\n]{0,20}=[ \t\r\n]{0,20}(?:"([^"]{0,2000})"|'([^']{0,2000})'|([^\s"'>]{1,2000}))/g)) out[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? '');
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
    let heading = '', summary = unquote(fields.summary || '');
    let fenced = false;
    for (const raw of body.split('\n')) {
      if (heading && summary) break;
      const line = capLine(raw);
      if (/^[ \t]{0,3}(?:```|~~~)/.test(line)) { fenced = !fenced; continue; }
      if (fenced || !line.trim()) continue;
      if (!heading && (line.startsWith('# ') || line.startsWith('#\t'))) { heading = mdPlain(trimEndOf(line.slice(2).trim(), ' \t#')); continue; }
      if (!summary && !/^[ \t]{0,40}(?:#|<!--|\||---)/.test(line)) summary = mdPlain(line);
    }
    const title = oneLine(unquote(fields.title || '')) || heading || bare(base);
    return { title: short(title), date: dayOf(fields.date) || nameDate, about: aboutOf(fields.about), summary: short(summary), text: mdPlain(body.slice(0, MD_SCAN)).slice(0, TEXT_CAP) };
  }
  // meta tags and the title are found by forward scans over the whole read (a long <style> may come first)
  const lower = asciiLower(text);
  /** @type {Record<string, string>} */
  const meta = Object.create(null);
  for (let at = 0; ;) {
    const found = findTag(lower, 'meta', at);
    if (!found) break;
    const tagLower = found.start - found.open <= 2000 ? lower.slice(found.open, found.start) : '';
    // only a tag that can name one of the fields read here is taken apart
    if (tagLower.includes('hub:') || tagLower.includes('description')) {
      const a = attrsOf(text.slice(found.open, found.start));
      if (a.name && a.content !== undefined) meta[a.name.toLowerCase()] = a.content;
    }
    at = found.start;
  }
  const t = contentOf(text, lower, 'title');
  const bodyTag = findTag(lower, 'body');
  const from = bodyTag ? bodyTag.start : 0;
  const h1 = contentOf(text, lower, 'h1', from);
  const title = (t !== null ? htmlPlain(t) : '') || (h1 !== null ? htmlPlain(h1) : '') || bare(base);
  const plain = htmlPlain(bodyTag ? text.slice(from) : text);
  const p = contentOf(text, lower, 'p', from);
  const summary = meta['hub:summary'] || meta.description || (p !== null ? htmlPlain(p.slice(0, 20000)) : '') || plain;
  return { title: short(title), date: dayOf(meta['hub:date']) || nameDate, about: aboutOf(meta['hub:about']), summary: short(summary), text: plain.slice(0, TEXT_CAP) };
}

// ---------- the index ----------
// a file is read again only when its size or time changes
/** bodyAt: where a Markdown document's body starts, after its header (0 for HTML). @type {Map<string, { stamp: string, doc: Doc, bodyAt: number }>} */
const cache = new Map();
// what choosing the newest reports needs (no text), for every report looked at: room for every report a look can
// read (MAX_ENTRIES), so a folder with more reports than `cache` holds is not read again on each look
/** @type {Map<string, { stamp: string, doc: Doc }>} */
const dates = new Map();
const DATES_MAX = 2 * MAX_ENTRIES;
const counts = { parsed: 0 };
/**
 * readCounts() -> how many documents have been read and parsed so far (for tests).
 * @returns {{ parsed: number }}
 */
export const readCounts = () => ({ ...counts });

/**
 * @param {string} id
 * @param {{ file: string, kind: 'md' | 'html', source: 'report' | 'docs' | 'shared', name: string }} found
 * @returns {Doc | null}
 */
function docFor(id, found) {
  const entry = entryFor(id, found);
  return entry ? entry.doc : null;
}
/**
 * The cache's entry for a document, read and parsed again when its size or time changed.
 * @param {string} id
 * @param {{ file: string, kind: 'md' | 'html', source: 'report' | 'docs' | 'shared', name: string }} found
 * @returns {{ stamp: string, doc: Doc, bodyAt: number } | null}
 */
function entryFor(id, found) {
  let st;
  try { st = fs.statSync(found.file); } catch { return null; }
  const key = `${id}\0${found.file}`;
  const stamp = `${st.mtimeMs}:${st.size}`;
  const have = cache.get(key);
  if (have && have.stamp === stamp) {
    // kept as the most recently used, so the documents listed on each look stay in the cache
    cache.delete(key);
    cache.set(key, have);
    return have;
  }
  let text;
  try { text = readHead(found.file); } catch { return null; }
  counts.parsed += 1;
  const parsed = parseDocument(text, found.kind, found.name);
  /** @type {Doc} */
  const doc = { id, source: found.source, file: found.name, title: parsed.title, date: parsed.date, about: parsed.about, summary: parsed.summary, kind: found.kind, rev: stamp, added: new Date(st.mtimeMs).toISOString(), text: parsed.text };
  const bodyAt = found.kind === 'md' ? text.length - splitHeader(text).body.length : 0;
  const entry = { stamp, doc, bodyAt };
  cache.set(key, entry);
  if (cache.size > 4 * MAX_DOCS) cache.delete(/** @type {string} */ (cache.keys().next().value));
  dates.delete(key);
  dates.set(key, { stamp, doc: { ...doc, text: '' } });
  if (dates.size > DATES_MAX) dates.delete(/** @type {string} */ (dates.keys().next().value));
  return entry;
}

/**
 * The document without its text, enough to sort it: from `dates` while its size and time are unchanged, else read.
 * @param {string} id
 * @param {{ file: string, kind: 'md' | 'html', source: 'report' | 'docs' | 'shared', name: string }} found
 * @returns {Doc | null}
 */
function sortableFor(id, found) {
  let st;
  try { st = fs.statSync(found.file); } catch { return null; }
  const have = dates.get(`${id}\0${found.file}`);
  if (have && have.stamp === `${st.mtimeMs}:${st.size}`) return have.doc;
  return docFor(id, found);
}

/**
 * openMarkdown(where, id) -> { title, markdown } for a Markdown document: its title as indexed and its text after
 * the header, split where the index split it (cached; nothing is parsed again for an unchanged file). Null when
 * the id names no Markdown document, or it is larger than a document may be served.
 * @param {{ reportsDir: string | null, root: string | null, sharedDir?: string | null }} where
 * @param {unknown} id
 * @returns {{ title: string, markdown: string } | null}
 */
export function openMarkdown(where, id) {
  const found = resolveDocument(where, id);
  if (!found || found.kind !== 'md' || typeof id !== 'string') return null;
  const entry = entryFor(id, found);
  const content = readDocument(found.file);
  if (!entry || content === null) return null;
  return { title: entry.doc.title, markdown: content.slice(entry.bodyAt) };
}

/**
 * The paths of the Markdown files under docs/, relative to it with forward slashes. Hidden folders (a map's
 * .floorplan_weaver/ among them, when docs/ itself was mapped) and node_modules are skipped; folders reached through a link are not followed; at most MAX_ENTRIES files and
 * folders are looked at (seen.n counts them).
 * @param {string} dir
 * @param {string} rel
 * @param {number} depth
 * @param {string[]} out
 * @param {{ n: number }} seen
 * @returns {string[]}
 */
function walkDocs(dir, rel, depth, out, seen) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const e of entries) {
    if (out.length >= MAX_DOCS || seen.n >= MAX_ENTRIES) break;
    seen.n++;
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) { if (depth < MAX_DEPTH) walkDocs(path.join(dir, e.name), r, depth + 1, out, seen); continue; }
    if ((e.isFile() || e.isSymbolicLink()) && e.name.endsWith('.md')) out.push(r);
  }
  return out;
}

/**
 * indexDocuments({ reportsDir, root }) -> Doc[]: the project's reports and its own docs, newest first (a document
 * with no date after those with one, then by title). Doc = { id, source: 'report'|'docs', file, title, date,
 * about, summary, kind: 'md'|'html', text }; text is plain, at most TEXT_CAP characters. At most 500 are listed.
 * @param {{ reportsDir: string | null, root: string | null, sharedDir?: string | null }} where
 * @returns {Doc[]}
 */
export function indexDocuments({ reportsDir, root, sharedDir = null }) {
  /** @type {Doc[]} */
  const docs = [];
  /** @param {string} id */
  const add = (id) => {
    if (docs.length >= MAX_DOCS) return;
    const found = resolveDocument({ reportsDir, root, sharedDir }, id);
    const doc = found ? docFor(id, found) : null;
    if (doc) docs.push(doc);
  };
  // shared copies first, so the reports never crowd them out; each with what it is a copy of
  if (sharedDir) {
    for (const sh of readShares(sharedDir)) {
      if (docs.length >= MAX_DOCS) break;
      const id = 's:' + sh.file;
      // the index is read once here: each copy it lists is checked as a file, not looked up again
      const found = SHARE_NAME.test(sh.file) ? sharedAt(sharedDir, sh.file) : null;
      const doc = found ? docFor(id, found) : null;
      if (doc) docs.push({ ...doc, share: { source: sh.source, repo: sh.repo, number: sh.number, step: sh.step, at: sh.at } });
    }
  }
  if (reportsDir) {
    /** @type {string[]} */
    let names = [];
    try { names = fs.readdirSync(reportsDir); } catch { names = []; }
    // every report is read (up to MAX_ENTRIES, cached), then the newest by its own date are kept: a date in a
    // report's header counts as much as one in its file name, so file-name order cannot leave a newer one out
    // past MAX_ENTRIES files the names sorting last (newest, for date-named reports) are the ones read
    // (sorted from `dates`, without their text, so only the ones listed need the full cache)
    /** @type {Doc[]} */
    const reports = [];
    for (const name of names.sort().reverse().filter((n) => REPORT_NAME.test(n)).slice(0, MAX_ENTRIES)) {
      const found = resolveDocument({ reportsDir, root }, 'r:' + name);
      const doc = found ? sortableFor('r:' + name, found) : null;
      if (doc) reports.push(doc);
    }
    for (const kept of reports.sort(newestFirst).slice(0, MAX_DOCS)) add(kept.id);
  }
  const dir = typeof root === 'string' && root ? docsDir(root) : null;
  if (dir) for (const rel of walkDocs(dir, '', 0, [], { n: 0 })) add('d:' + rel);
  return docs.sort(newestFirst);
}

/**
 * Newest first: a document with no date after those with one, reports before docs, then by title.
 * @param {Doc} a
 * @param {Doc} b
 */
function newestFirst(a, b) {
  if (a.date !== b.date) return a.date === null ? 1 : b.date === null ? -1 : a.date < b.date ? 1 : -1;
  if (a.source !== b.source) return a.source === 'report' ? -1 : 1;
  return a.title.localeCompare(b.title) || (a.id < b.id ? -1 : 1);
}

/**
 * metaOf(doc) -> the document as the payload lists it: everything but its text.
 * @param {Doc} doc
 * @returns {DocMeta}
 */
export const metaOf = ({ id, source, file, title, date, about, summary, kind, rev, added, share }) => ({ id, source, file, title, date, about, summary, kind, rev, added, ...(share ? { share } : {}) });
