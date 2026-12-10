#!/usr/bin/env node
// @ts-check
// Checks a hub report against the rules in SKILL.md that a machine can check.
//
//   node check-report.mjs report.html [--json] [--draft-words N]
//
// Exit status: 0 no errors, 1 at least one error, 2 the file could not be read.
//
// An error is a broken rule. A warning needs a human look. The rules cover the text a reader sees: the title,
// headings, prose, table cells, chart labels and hover text. They do not cover markup or CSS. Text inside <code> and
// <pre> is exempt from the semicolon rule only.
//
// --draft-words N   N is the word count before the cut. The check warns if the report is still longer than two
//                   thirds of N.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
/** @typedef {import('../../types.js').ReportCheck} ReportCheck */
/** @typedef {import('../../types.js').ReportNote} ReportNote */

const USAGE = `Checks a hub report against the rules in SKILL.md that a machine can check.

    node check-report.mjs report.html [--json] [--draft-words N]

Exit status: 0 no errors, 1 at least one error, 2 the file could not be read.
--draft-words N: the word count before the cut; warns while the report is longer than two thirds of N.`;

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const BLOCK = new Set(['p', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'td', 'th', 'caption', 'figcaption',
  'dt', 'dd', 'blockquote', 'pre', 'div', 'section', 'article', 'main', 'header',
  'footer', 'nav', 'aside', 'text', 'title', 'desc', 'summary', 'label', 'button',
  'figure', 'table', 'tr', 'ul', 'ol', 'svg', 'body', 'details']);
const PROSE = new Set(['p', 'li', 'figcaption', 'dd', 'blockquote']);
const CODE = new Set(['code', 'pre', 'kbd', 'samp']);
const NET = /^\s*(https?:)?\/\//i;
const BANNED = /\b(genuinely|honestly|actually)\b/gi;
const REPEAT = /\b([A-Za-z0-9][\w'-]*)\s+\1\b/gi;
const TOKEN = /[A-Za-z0-9_]+(?:[./:-][A-Za-z0-9_]+)*/g;
const QUANTITY = /^\d+(?:\.\d+)?[A-Za-z%]{1,4}$/;
const WORD = /[A-Za-z0-9][A-Za-z0-9'._:/%-]*/g;
const SHAPE_BAN = /^(background|introduction|intro|overview|context|summary|executive summary|in summary|conclusions?|recap|tl ?dr|key takeaways?|takeaways?)$/i;
const HEDGE = /\b(may|might|could|perhaps|possibly|probably|likely|presumably|apparently|seems?|appears?|suggests?|roughly|approximately|somewhat|fairly|relatively|potentially|arguably|tends? to|in general|more or less|sort of|kind of)\b|\b(?:about|around|nearly|almost)\s+(?=\d)/gi;
const OPENER = /^(in this report|this report|this document|this page|it is worth noting|it should be noted|it is important to note|note that|as (mentioned|noted|discussed|stated)|as you (know|can see)|overall,|in summary|in conclusion|to summari[sz]e|in short|basically|essentially|first of all|let me|here is|here are|below is|below are|the following)\b/i;
const PASSIVE = /\b(?:is|are|was|were|be|been|being|gets?|got)\s+(?:\w+ly\s+)?(?:\w+(?:ed|en)|built|done|made|run|set|shown|taken|found|given|held|kept|known|left|lost|put|read|seen|sent|written|drawn|cut|fed|paid|sold|told|hit)\b/i;
const SCRIPT_NET = /\bfetch\s*\(|XMLHttpRequest|WebSocket\s*\(|EventSource\s*\(|\bimport\s*\(|importScripts|sendBeacon/;
const CSS_NET = /@import|url\(\s*['"]?\s*(https?:)?\/\//i;

// the named entities a report is likely to use; an unknown one stays as written, as Python's parser leaves it
/** @type {Record<string, string>} */
const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', mdash: '\u2014', ndash: '\u2013',
  hellip: '\u2026', lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201c', rdquo: '\u201d', laquo: '\u00ab',
  raquo: '\u00bb', deg: '\u00b0', times: '\u00d7', divide: '\u00f7', middot: '\u00b7', bull: '\u2022',
  copy: '\u00a9', reg: '\u00ae', trade: '\u2122', euro: '\u20ac', pound: '\u00a3', yen: '\u00a5', cent: '\u00a2',
  sect: '\u00a7', para: '\u00b6', plusmn: '\u00b1', micro: '\u00b5', frac12: '\u00bd', frac14: '\u00bc',
  frac34: '\u00be', larr: '\u2190', rarr: '\u2192', uarr: '\u2191', darr: '\u2193', harr: '\u2194', le: '\u2264',
  ge: '\u2265', ne: '\u2260', asymp: '\u2248', minus: '\u2212', thinsp: '\u2009', ensp: '\u2002', emsp: '\u2003',
  shy: '\u00ad', zwj: '\u200d', zwnj: '\u200c',
};
/** Unicode's names for the characters the entities above give (any other is named by its code point). */
/** @type {Record<string, string>} */
const CHAR_NAMES = {
  '\u00a0': 'NO-BREAK SPACE',
  '\u2014': 'EM DASH',
  '\u2013': 'EN DASH',
  '\u2026': 'HORIZONTAL ELLIPSIS',
  '\u2018': 'LEFT SINGLE QUOTATION MARK',
  '\u2019': 'RIGHT SINGLE QUOTATION MARK',
  '\u201c': 'LEFT DOUBLE QUOTATION MARK',
  '\u201d': 'RIGHT DOUBLE QUOTATION MARK',
  '\u00ab': 'LEFT-POINTING DOUBLE ANGLE QUOTATION MARK',
  '\u00bb': 'RIGHT-POINTING DOUBLE ANGLE QUOTATION MARK',
  '\u00b0': 'DEGREE SIGN',
  '\u00d7': 'MULTIPLICATION SIGN',
  '\u00f7': 'DIVISION SIGN',
  '\u00b7': 'MIDDLE DOT',
  '\u2022': 'BULLET',
  '\u00a9': 'COPYRIGHT SIGN',
  '\u00ae': 'REGISTERED SIGN',
  '\u2122': 'TRADE MARK SIGN',
  '\u20ac': 'EURO SIGN',
  '\u00a3': 'POUND SIGN',
  '\u00a5': 'YEN SIGN',
  '\u00a2': 'CENT SIGN',
  '\u00a7': 'SECTION SIGN',
  '\u00b6': 'PILCROW SIGN',
  '\u00b1': 'PLUS-MINUS SIGN',
  '\u00b5': 'MICRO SIGN',
  '\u00bd': 'VULGAR FRACTION ONE HALF',
  '\u00bc': 'VULGAR FRACTION ONE QUARTER',
  '\u00be': 'VULGAR FRACTION THREE QUARTERS',
  '\u2190': 'LEFTWARDS ARROW',
  '\u2192': 'RIGHTWARDS ARROW',
  '\u2191': 'UPWARDS ARROW',
  '\u2193': 'DOWNWARDS ARROW',
  '\u2194': 'LEFT RIGHT ARROW',
  '\u2264': 'LESS-THAN OR EQUAL TO',
  '\u2265': 'GREATER-THAN OR EQUAL TO',
  '\u2260': 'NOT EQUAL TO',
  '\u2248': 'ALMOST EQUAL TO',
  '\u2212': 'MINUS SIGN',
  '\u2009': 'THIN SPACE',
  '\u2002': 'EN SPACE',
  '\u2003': 'EM SPACE',
  '\u00ad': 'SOFT HYPHEN',
  '\u200d': 'ZERO WIDTH JOINER',
  '\u200c': 'ZERO WIDTH NON-JOINER',
};

/**
 * Text with its character references turned into characters (decimal, hex, and the names above).
 * @param {string} s
 * @returns {string}
 */
function unescape(s) {
  return s.replace(/&(#[0-9]+|#[xX][0-9A-Fa-f]+|[A-Za-z][A-Za-z0-9]*);/g, (m, ref) => {
    if (ref[0] === '#') {
      const n = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    return Object.hasOwn(ENTITIES, ref) ? ENTITIES[ref] : m;
  });
}

/** @param {string[]} parts */
const squash = (parts) => parts.join('').replace(/\s+/g, ' ').trim();
/** @param {string} text */
const words = (text) => (text.match(WORD) || []).length;
/** @param {string} c */
const isOdd = (c) => (c.codePointAt(0) || 0) > 127;
/** @param {string} text @returns {Set<string>} */
const oddChars = (text) => new Set([...text].filter(isOdd));

/**
 * The sentences of a text: split after . ! or ?, before a capital, digit, quote or bracket.
 * @param {string} text
 * @returns {string[]}
 */
function sentences(text) {
  const t = text.replace(/\b(e\.g|i\.e|vs|etc)\./gi, (m) => m.replace(/\./g, '\0'));
  return t.split(/(?<=[.!?])["')\]]*\s+(?=[A-Z0-9"'([])/).map((p) => p.replace(/\0/g, '.').trim()).filter(Boolean);
}

/**
 * Whether a and b differ by exactly one character.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function near(a, b) {
  if (a === b) return false;
  if (a.length === b.length) { let d = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++; return d === 1; }
  if (Math.abs(a.length - b.length) !== 1) return false;
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  for (let i = 0; i < l.length; i++) if (l.slice(0, i) + l.slice(i + 1) === s) return true;
  return false;
}

/**
 * @typedef {{ kind: string, text: string, prose: string, line: number, svg: boolean, hover: boolean, odd: Set<string> }} Block
 * @typedef {{ line: number, texts: number, named: boolean }} Svg
 */

/** Reads a page as Python's html.parser does, keeping what the rules look at. */
class Reader {
  constructor() {
    /** @type {string[]} */ this.stack = [];
    /** @type {Block[]} */ this.blocks = [];
    /** @type {string[]} */ this.buf = [];
    /** @type {string[]} */ this.pbuf = [];
    this.kind = 'body';
    this.line = 1;
    /** @type {Record<'style' | 'script', string[]>} */ this.raw = { style: [], script: [] };
    this.code = 0;
    this.svg = 0;
    /** @type {Svg[]} */ this.svgs = [];
    /** @type {Set<string>} */ this.codeTokens = new Set();
    /** @type {Array<[number, string, number]>} */ this.headings = [];
    /** @type {Array<['error' | 'warning', string, string]>} */ this.found = [];
  }

  /** @param {'error' | 'warning'} level @param {string} rule @param {string} msg */
  note(level, rule, msg) { this.found.push([level, rule, msg]); }

  flush() {
    const odd = oddChars(this.buf.join(''));
    const text = squash(this.buf), prose = squash(this.pbuf);
    this.buf = []; this.pbuf = [];
    if (!text) return;
    const hover = !!this.svg && (this.kind === 'title' || this.kind === 'desc');
    this.blocks.push({ kind: this.kind, text, prose, line: this.line, svg: !!this.svg, hover, odd });
    if (/^h[1-6]$/.test(this.kind)) this.headings.push([Number(this.kind[1]), text, this.blocks.length - 1]);
  }

  /** @param {string} kind @param {string} text @param {number} line */
  extra(kind, text, line) {
    const odd = oddChars(text);
    const t = squash([text]);
    if (t) this.blocks.push({ kind, text: t, prose: t, line, svg: !!this.svg, hover: true, odd });
  }

  /** @param {string} tag @param {Record<string, string>} a @param {number} line */
  start(tag, a, line) {
    const ref = a.src || a.href || a['xlink:href'] || a.data || '';
    if (tag === 'script' && a.src) this.note('error', 'resource', `line ${line}: a script loaded from a file or the network (${a.src.slice(0, 60)})`);
    if (tag === 'link') {
      const rel = (a.rel || '').toLowerCase();
      if (['stylesheet', 'preload', 'prefetch', 'preconnect', 'dns-prefetch', 'modulepreload'].some((w) => rel.includes(w))) this.note('error', 'resource', `line ${line}: <link rel="${rel}"> loads from outside the page`);
      else if (NET.test(ref)) this.note('error', 'resource', `line ${line}: <link> to the network (${ref.slice(0, 60)})`);
    }
    if (['img', 'image', 'iframe', 'embed', 'object', 'video', 'audio', 'source', 'use', 'track'].includes(tag)) {
      if (NET.test(ref)) this.note('error', 'resource', `line ${line}: <${tag}> fetches from the network (${ref.slice(0, 60)})`);
      else if (tag === 'iframe') this.note('error', 'resource', `line ${line}: an <iframe> is not part of a self-contained page`);
      else if (tag === 'img') this.note('warning', 'chart-inline', `line ${line}: <img> found. A chart must be inline SVG`);
    }
    if (tag === 'canvas') this.note('warning', 'chart-inline', `line ${line}: <canvas> found. A chart must be inline SVG`);
    if (CSS_NET.test(a.style || '')) this.note('error', 'resource', `line ${line}: a style attribute fetches from the network`);
    if ((a.class || '').toLowerCase().includes('legend') || tag === 'legend') this.note('error', 'legend', `line ${line}: a separate legend. Label each series directly`);
    if (tag === 'meta' && (a.name || '').toLowerCase() === 'description') this.extra('meta', a.content || '', line);
    for (const k of ['alt', 'aria-label', 'title', 'placeholder']) if (a[k]) this.extra('attr', a[k], line);
    if (tag === 'svg') {
      this.svg += 1;
      if (this.svg === 1) this.svgs.push({ line, texts: 0, named: !!(a['aria-label'] || a['aria-labelledby']) });
    } else if (this.svg && this.svgs.length) {
      if (tag === 'text') this.svgs[this.svgs.length - 1].texts += 1;
      if (tag === 'title' && this.stack.length && this.stack[this.stack.length - 1] === 'svg') this.svgs[this.svgs.length - 1].named = true;
    }
    if (tag === 'script' || tag === 'style') this.flush();
    if (CODE.has(tag)) this.code += 1;
    if (tag === 'br') { this.buf.push(' '); this.pbuf.push(' '); }
    if (BLOCK.has(tag)) { this.flush(); this.kind = tag; this.line = line; }
    if (!VOID.has(tag)) this.stack.push(tag);
  }

  /** @param {string} tag */
  end(tag) {
    if (CODE.has(tag)) this.code = Math.max(0, this.code - 1);
    if (BLOCK.has(tag)) this.flush();
    if (tag === 'svg' && this.svg) this.svg -= 1;
    const i = this.stack.lastIndexOf(tag);
    if (i >= 0) this.stack.length = i;
    this.kind = [...this.stack].reverse().find((t) => BLOCK.has(t)) || 'body';
  }

  /** @param {string} data */
  text(data) {
    this.buf.push(data);
    if (this.code) {
      this.pbuf.push(' code ');
      for (const t of data.match(TOKEN) || []) this.codeTokens.add(t);
    } else this.pbuf.push(data);
  }

  /**
   * Reads the whole page: tags, text (its references turned into characters), comments and declarations left out,
   * and the insides of <script> and <style> kept raw.
   * @param {string} src
   */
  feed(src) {
    let i = 0;
    let line = 1;
    /** @param {number} to */
    const advance = (to) => { for (let k = i; k < to; k++) if (src.charCodeAt(k) === 10) line++; i = to; };
    while (i < src.length) {
      const lt = src.indexOf('<', i);
      if (lt < 0) { this.text(unescape(src.slice(i))); advance(src.length); break; }
      if (lt > i) { this.text(unescape(src.slice(i, lt))); advance(lt); }
      if (src.startsWith('<!--', i)) { const e = src.indexOf('-->', i + 4); advance(e < 0 ? src.length : e + 3); continue; }
      if (src[i + 1] === '!' || src[i + 1] === '?') { const e = src.indexOf('>', i); advance(e < 0 ? src.length : e + 1); continue; }
      const close = /^<\/([A-Za-z][^\s/>]*)[^>]*>/.exec(src.slice(i, i + 4096));
      if (close) { this.end(close[1].toLowerCase()); advance(i + close[0].length); continue; }
      const open = /^<([A-Za-z][^\s/>]*)((?:\s*[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]*))?)*)\s*(\/?)>/.exec(src.slice(i, i + 65536));
      if (!open) { this.text('<'); advance(i + 1); continue; }
      const tag = open[1].toLowerCase();
      /** @type {Record<string, string>} */
      const attrs = {};
      for (const m of open[2].matchAll(/([^\s"'>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]*))?/g)) {
        const k = m[1].toLowerCase();
        if (Object.hasOwn(attrs, k)) continue;
        let v = m[2] === undefined ? '' : m[2];
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
        attrs[k] = unescape(v);
      }
      const at = line;
      advance(i + open[0].length);
      this.start(tag, attrs, at);
      if (tag === 'script' || tag === 'style') {
        const endAt = src.toLowerCase().indexOf(`</${tag}`, i);
        const stop = endAt < 0 ? src.length : endAt;
        this.raw[tag].push(src.slice(i, stop));
        advance(stop);
        continue;
      }
      // <br/> and the like: a start, then an end, as Python's parser reads them
      if (open[3] === '/') this.end(tag);
    }
  }
}

/**
 * check(path, draftWords?) -> { file, errors, warnings, info } for one report.
 * @param {string} file
 * @param {number | null} [draftWords]
 * @returns {ReportCheck}
 */
export function check(file, draftWords = null) {
  const raw = fs.readFileSync(file);
  /** @type {ReportNote[]} */
  const errors = [];
  /** @type {ReportNote[]} */
  const warnings = [];
  /** @param {string} rule @param {string} msg */
  const err = (rule, msg) => { errors.push({ rule, msg }); };
  /** @param {string} rule @param {string} msg */
  const warn = (rule, msg) => { warnings.push({ rule, msg }); };

  /** @type {string[]} */
  const badLines = [];
  let lineNo = 1, bad = false;
  for (const b of raw) {
    if (b === 10) { if (bad) badLines.push(String(lineNo)); lineNo++; bad = false; } else if (b > 127) bad = true;
  }
  if (bad) badLines.push(String(lineNo));
  if (badLines.length) err('ascii', `non-ASCII bytes in the file on line(s) ${badLines.slice(0, 8).join(', ')}${badLines.length > 8 ? ' and more' : ''}`);
  const source = raw.toString('utf8');
  const inSource = oddChars(source);

  const r = new Reader();
  r.feed(source);
  r.flush();
  for (const [level, rule, msg] of r.found) (level === 'error' ? err : warn)(rule, msg);
  if (CSS_NET.test(r.raw.style.join(''))) err('resource', 'the CSS fetches from the network (@import or a url() with a host)');
  if (SCRIPT_NET.test(r.raw.script.join(''))) err('resource', 'a script on the page can fetch from the network');

  /** @param {Block} b */
  const where = (b) => `line ${b.line}`;
  /** @param {string} t @param {number} [n] */
  const clip = (t, n = 70) => (t.length <= n ? t : t.slice(0, n).replace(/ [^ ]*$/, '') + ' ...');

  /** @type {Map<string, string>} */
  const idents = new Map();
  for (const b of r.blocks) {
    const t = b.text;
    const ent = [...b.odd].filter((c) => !inSource.has(c)).sort();
    if (ent.length) err('ascii', `${where(b)}: an entity renders a non-ASCII character (${ent.map((c) => CHAR_NAMES[c] || 'U+' + (c.codePointAt(0) || 0).toString(16).toUpperCase().padStart(4, '0')).join(', ')})`);
    if (b.kind !== 'pre' && b.prose.includes(';')) err('semicolon', `${where(b)}: semicolon in "${clip(b.prose)}"`);
    for (const m of t.matchAll(BANNED)) err('banned-word', `${where(b)}: the word "${m[0]}"`);
    for (const m of t.matchAll(REPEAT)) err('repeat', `${where(b)}: repeated adjacent token "${m[0]}"`);
    if (/\w ?-- ?\w/.test(b.prose)) warn('dash', `${where(b)}: "--" reads as an em-dash in "${clip(b.prose)}"`);
    else if (/[A-Za-z] - [A-Za-z]/.test(b.prose)) warn('dash', `${where(b)}: a spaced hyphen reads as a dash in "${clip(b.prose)}"`);
    for (const tok of t.match(TOKEN) || []) {
      if (tok.length < 3 || !/[A-Za-z]/.test(tok) || QUANTITY.test(tok)) continue;
      const seps = (tok.match(/[./:-]/g) || []).length;
      if (/\d/.test(tok) || tok.includes('_') || seps >= 2 || r.codeTokens.has(tok)) {
        const key = tok.toLowerCase();
        if (!idents.has(key)) idents.set(key, tok);
      }
    }
  }
  const keys = [...idents.keys()].sort();
  for (let i = 0; i < keys.length; i++) {
    for (const y of keys.slice(i + 1)) if (near(keys[i], y)) err('collision', `identifiers differ by one character: ${idents.get(keys[i])} / ${idents.get(y)}`);
  }

  // shape
  for (const [, text] of r.headings) if (SHAPE_BAN.test(text.replace(/^[ :.]+|[ :.]+$/g, ''))) err('shape', `section "${text}": the shape has no background section and no summary at the end`);
  /** @type {Record<string, [number, number]>} */
  const pos = {};
  r.headings.forEach(([, text, idx], n) => {
    for (const [key, pat] of /** @type {Array<[string, RegExp]>} */ ([['finding', /^findings?\b/i], ['evidence', /^evidence\b/i], ['open', /^open questions?\b/i]])) {
      if (!(key in pos) && pat.test(text.trim())) pos[key] = [n, idx];
    }
  });
  if (Object.keys(pos).length < 3) {
    const names = { finding: 'Finding', evidence: 'Evidence', open: 'Open questions' };
    warn('shape', 'no heading found for: ' + /** @type {Array<keyof typeof names>} */ (['finding', 'evidence', 'open']).filter((k) => !(k in pos)).map((k) => names[k]).join(', '));
  } else if (!(pos.finding[0] < pos.evidence[0] && pos.evidence[0] < pos.open[0])) err('shape', 'the parts are out of order. Finding, then Evidence, then Open questions');
  if (pos.finding) {
    const [n, idx] = pos.finding;
    const endAt = n + 1 < r.headings.length ? r.headings[n + 1][2] : r.blocks.length;
    const body = r.blocks.slice(idx + 1, endAt).filter((b) => !b.hover).map((b) => b.prose).join(' ');
    const count = sentences(body).length;
    if (count > 2) err('finding-length', `the Finding has ${count} sentences. Two at most`);
    if (count === 0) err('finding-length', 'the Finding is empty');
  }

  // charts
  const charts = r.svgs.filter((s) => s.texts >= 2);
  for (const s of charts) if (!s.named) warn('chart-name', `line ${s.line}: the chart has no accessible name (aria-labelledby, aria-label or <title>)`);

  // prose warnings
  /** @type {string[]} */
  const allSent = [];
  /** @type {Array<[number, string]>} */
  const longSent = [];
  /** @type {string[]} */
  const hedged = [];
  /** @type {string[]} */
  const passive = [];
  for (const b of r.blocks) {
    if (!PROSE.has(b.kind) || b.svg || b.hover) continue;
    for (const s of sentences(b.prose)) {
      const n = words(s);
      allSent.push(s);
      if (n > 20) longSent.push([n, s]);
      if ([...s.matchAll(HEDGE)].map((m) => m[0]).filter((h) => h !== 'May').length >= 2) hedged.push(s);
      if (OPENER.test(s)) warn('opener', `${where(b)}: filler opener in "${clip(s)}"`);
      if (PASSIVE.test(s)) passive.push(s);
    }
  }
  if (longSent.length) {
    longSent.sort((a, b) => (b[0] - a[0]) || (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0));
    warn('long-sentence', `${longSent.length} of ${allSent.length} prose sentences are over 20 words. Longest: ` + longSent.slice(0, 4).map(([n, s]) => `${n} words: "${clip(s, 50)}"`).join(' | '));
  }
  for (const s of hedged.slice(0, 6)) warn('hedge', `more than one hedge in "${clip(s)}"`);
  if (passive.length) warn('passive', `${passive.length} sentence(s) may be passive. Check that each names its actor: ` + passive.slice(0, 4).map((s) => `"${clip(s, 50)}"`).join(' | '));

  const total = r.blocks.filter((b) => !b.hover && !(b.kind === 'title' && !b.svg)).reduce((sum, b) => sum + words(b.text), 0);
  if (draftWords !== null && total > draftWords * 2 / 3) warn('cut', `${total} words now, ${draftWords} in the draft. A cut of one third leaves ${Math.trunc(draftWords * 2 / 3)} or fewer`);

  return {
    file, errors, warnings,
    info: { words: total, prose_sentences: allSent.length, long_sentences: longSent.length, charts: charts.length, svgs: r.svgs.length, headings: r.headings.map(([, t]) => t) },
  };
}

/**
 * @param {string[]} argv the words after the script's name
 * @returns {number} the exit status
 */
export function main(argv) {
  const asJson = argv.includes('--json');
  let args = argv.filter((a) => !a.startsWith('--'));
  /** @type {number | null} */
  let draft = null;
  const d = argv.indexOf('--draft-words');
  if (d >= 0) {
    const v = argv[d + 1];
    if (v === undefined || !/^-?\d+$/.test(v)) { console.error('--draft-words needs a number'); return 2; }
    draft = Number(v);
    args = args.filter((a) => a !== v);
  }
  if (args.length !== 1) { console.error(USAGE); return 2; }
  /** @type {ReportCheck} */
  let res;
  try { res = check(args[0], draft); } catch (e) { console.error(`cannot read ${args[0]}: ${e instanceof Error ? e.message : String(e)}`); return 2; }
  if (asJson) console.log(JSON.stringify(res, null, 2));
  else {
    const i = res.info;
    console.log(res.file);
    console.log(`  words ${i.words}, prose sentences ${i.prose_sentences}, charts ${i.charts}`);
    console.log(`ERRORS (${res.errors.length})`);
    for (const e of res.errors) console.log(`  [${e.rule}] ${e.msg}`);
    console.log(`WARNINGS (${res.warnings.length})`);
    for (const w of res.warnings) console.log(`  [${w.rule}] ${w.msg}`);
  }
  return res.errors.length ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2));
