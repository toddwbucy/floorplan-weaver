// The live screen of the project's Claude Code session, for the session column (ui/77-hub-session.js): the tmux
// pane's text drawn from its colour codes, in the terminal style, as a grid of the pane's rows. Every character is
// escaped; only SGR colours and weights are drawn; every other escape sequence is dropped. On the light theme a
// colour too pale to read on the light ground (Claude Code picks its colours for a dark one) is darkened until it
// reads at 4.5:1. The 892px column holds 80 columns: the padding gives way when the measured font needs it.
(() => {
  const H = window.FloorplanHub;
  if (!H || !H.lib) return;
  const L = H.lib;

  // ---------- colours ----------
  // the light theme's --bg (which --term-bg is) and --text, from viewer.html; tests/hub-session.test.mjs checks them
  const TERM_LIGHT = Object.freeze({ bg: Object.freeze([243, 243, 241]), fg: Object.freeze([22, 22, 22]) });
  const LEGIBLE = 4.5;
  const CUBE = [0, 95, 135, 175, 215, 255];
  const byte = (v) => Number.isInteger(v) && v >= 0 && v <= 255;
  // a colour is one of the theme's (named), or three whole numbers 0-255
  const named = (name) => ({ name });
  const color256 = (n) => {
    if (n < 16) return named(`term-${n}`);
    if (n < 232) { const k = n - 16; return { rgb: [CUBE[Math.floor(k / 36)], CUBE[Math.floor(k / 6) % 6], CUBE[k % 6]] }; }
    const g = 8 + 10 * (n - 232);
    return { rgb: [g, g, g] };
  };
  const luminance = (rgb) => {
    const [r, g, b] = rgb.map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  /** The colour itself when it reads at 4.5:1 on the light ground, else mixed toward the light text until it does. */
  function legibleOnLight(rgb) {
    if (contrast(rgb, TERM_LIGHT.bg) >= LEGIBLE) return rgb;
    for (let t = 0.05; t < 1; t += 0.05) {
      const mixed = rgb.map((v, i) => Math.round(v + (TERM_LIGHT.fg[i] - v) * t));
      if (contrast(mixed, TERM_LIGHT.bg) >= LEGIBLE) return mixed;
    }
    return TERM_LIGHT.fg.slice();
  }
  const colorCss = (c) => (c.name ? `var(--${c.name})` : `rgb(${c.rgb.map((v) => (byte(v) ? v : 0)).join(', ')})`);

  // ---------- the colour codes as HTML (no page needed) ----------
  const ESC_HTML = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const plain = () => ({ fg: null, bg: null, bold: false, dim: false, under: false, inverse: false });
  // one SGR sequence's parameters applied to the style; italics (3, 23) and every code not listed are not drawn
  function applySgr(st, params) {
    const p = params === '' ? [0] : params.split(/[;:]/).map((x) => (x === '' ? 0 : Number(x)));
    for (let i = 0; i < p.length; i++) {
      const c = p[i];
      if (c === 0) Object.assign(st, plain());
      else if (c === 1) st.bold = true;
      else if (c === 2) st.dim = true;
      else if (c === 4) st.under = true;
      else if (c === 7) st.inverse = true;
      else if (c === 22) { st.bold = false; st.dim = false; }
      else if (c === 24) st.under = false;
      else if (c === 27) st.inverse = false;
      else if (c >= 30 && c <= 37) st.fg = named(`term-${c - 30}`);
      else if (c === 39) st.fg = null;
      else if (c >= 40 && c <= 47) st.bg = named(`term-${c - 40}`);
      else if (c === 49) st.bg = null;
      else if (c >= 90 && c <= 97) st.fg = named(`term-${c - 90 + 8}`);
      else if (c >= 100 && c <= 107) st.bg = named(`term-${c - 100 + 8}`);
      else if (c === 38 || c === 48) {
        let col = null;
        if (p[i + 1] === 5 && i + 2 < p.length) { if (byte(p[i + 2])) col = color256(p[i + 2]); i += 2; }
        else if (p[i + 1] === 2 && i + 4 < p.length) { const rgb = p.slice(i + 2, i + 5); if (rgb.every(byte)) col = { rgb }; i += 4; }
        else break; // a colour cut short: the rest of the sequence is not read
        if (col) { if (c === 38) st.fg = col; else st.bg = col; }
      }
    }
  }
  function css(st, light) {
    let fg = st.fg, bg = st.bg;
    if (st.inverse) { fg = st.bg || named('term-bg'); bg = st.fg || named('term-fg'); }
    // the colour drawn as text must read on the light ground; the theme's own colours already do
    if (light && fg && fg.rgb) fg = { rgb: legibleOnLight(fg.rgb) };
    const out = [];
    if (fg) out.push(`color:${colorCss(fg)}`);
    if (bg) out.push(`background-color:${colorCss(bg)}`);
    if (st.bold) out.push('font-weight:600');
    if (st.dim) out.push('opacity:.6');
    if (st.under) out.push('text-decoration:underline');
    return out.join(';');
  }
  const STRINGS = new Set([']', 'P', '_', '^', 'X']); // OSC, DCS, APC, PM, SOS: a string up to BEL or ESC \
  // How many cells tmux gives a character, where the terminal font may not have it: wide characters (CJK and emoji)
  // take two, symbols and box drawing one. Each is drawn in a box of exactly that many cells, so a glyph from
  // another font cannot push the rest of its line off the grid. 0: an ordinary character, drawn as it is.
  const EMOJI = /\p{Emoji_Presentation}/u;
  function cells(cp, chr) {
    if ((cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) || (cp >= 0xac00 && cp <= 0xd7a3)
      || (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe4f) || (cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6)
      || (cp >= 0x20000 && cp <= 0x3fffd) || (cp > 0xff && EMOJI.test(chr))) return 2;
    if ((cp >= 0x2000 && cp <= 0x2bff) || (cp >= 0xe000 && cp <= 0xf8ff)) return 1;
    return 0;
  }

  /**
   * ansiToHtml(text, { light }) -> HTML: every character escaped; SGR colours, bold, dim, underline and inverse
   * drawn as spans; every other escape sequence (cursor moves, OSC titles and links, a sequence cut off at the end)
   * and every other control character dropped. Lines stay lines. light: the page is on the light theme.
   */
  function ansiToHtml(text, { light = false } = {}) {
    const s = String(text ?? '');
    const st = plain();
    let out = '', open = '', want = '', dirty = false, i = 0;
    while (i < s.length) {
      const ch = s[i];
      const code = s.charCodeAt(i);
      if (ch === '\x1b') {
        const next = s[i + 1];
        if (next === undefined) break;
        if (next === '[') {
          let j = i + 2;
          while (j < s.length && s.charCodeAt(j) >= 0x20 && s.charCodeAt(j) <= 0x3f) j++;
          if (j >= s.length) break; // cut off at the end
          const fin = s.charCodeAt(j);
          if (fin >= 0x40 && fin <= 0x7e) {
            const params = s.slice(i + 2, j);
            if (s[j] === 'm' && /^[\d;:]*$/.test(params)) { applySgr(st, params); dirty = true; }
            i = j + 1;
          } else i = j; // not a sequence after all: what follows is text again
          continue;
        }
        if (STRINGS.has(next)) {
          let j = i + 2, end = -1;
          for (; j < s.length; j++) {
            if (s[j] === '\x07') { end = j + 1; break; }
            if (s[j] === '\x1b' && s[j + 1] === '\\') { end = j + 2; break; }
          }
          if (end < 0) break; // cut off at the end
          i = end;
          continue;
        }
        // ESC, any intermediate bytes, one final byte (charset choices, saving the cursor, ...)
        let j = i + 1;
        while (j < s.length && s.charCodeAt(j) >= 0x20 && s.charCodeAt(j) <= 0x2f) j++;
        i = j + 1;
        continue;
      }
      if ((code < 0x20 && ch !== '\n' && ch !== '\t') || (code >= 0x7f && code <= 0x9f)) { i++; continue; }
      if (dirty) { want = css(st, light); dirty = false; }
      if (want !== open) {
        if (open) out += '</span>';
        if (want) out += `<span style="${want}">`;
        open = want;
      }
      const cp = s.codePointAt(i);
      const chr = String.fromCodePoint(cp);
      const n = cells(cp, chr);
      out += n ? `<span class="hub-c${n}">${chr}</span>` : (ESC_HTML[chr] || chr);
      i += chr.length;
    }
    if (open) out += '</span>';
    return out;
  }

  // ---------- the grid (no page needed) ----------
  const PAD_X = 16, PAD_Y = 12, MIN_PAD = 4, COLS = 80;
  /**
   * termGrid(width, height, charW, lineH) -> { cols, rows, padX, padY }: the pane's size for a screen of that many
   * pixels (inside its border). The padding is 16px, less (to 4px) where that keeps 80 columns.
   */
  function termGrid(width, height, charW, lineH) {
    let padX = PAD_X;
    if (width - 2 * PAD_X < COLS * charW) padX = Math.max(MIN_PAD, Math.min(PAD_X, Math.floor((width - COLS * charW) / 2)));
    return { cols: Math.floor((width - 2 * padX) / charW), rows: Math.floor((height - 2 * PAD_Y) / lineH), padX, padY: PAD_Y };
  }

  // ---------- the screen in the page ----------
  /**
   * makeScreen() -> { term, measure, cell(), grid(), minHeight(rows), draw(screen) }: the screen's elements (the
   * column places them and listens to term) and its drawing. cell() measures the terminal font's character from a
   * hidden span; grid() sets the padding and returns the pane's size for the screen as laid out, or null.
   */
  function makeScreen() {
    const make = L.make;
    const style = make('style');
    style.textContent = `
      .hub-term { flex: 1; min-height: 0; position: relative; margin: 0; padding: ${PAD_Y}px ${PAD_X}px; font-family: var(--mono); font-size: 17px; line-height: 1.5; color: var(--term-fg); background: var(--term-bg); white-space: pre; overflow: hidden; outline: none; cursor: text; border-top: 1px solid var(--hair); }
      .hub-term.hub-keys { box-shadow: inset 0 0 0 2px var(--ring); }
      .hub-term-text { font: inherit; }
      .hub-c1, .hub-c2 { display: inline-block; text-align: center; overflow: visible; vertical-align: top; }
      .hub-c1 { width: 1ch; } .hub-c2 { width: 2ch; }
      .hub-cursor { position: absolute; background: var(--term-fg); opacity: .55; pointer-events: none; }
      .hub-measure { position: absolute; left: -9999px; top: 0; visibility: hidden; white-space: pre; font-family: var(--mono); font-size: 17px; line-height: 1.5; }`;
    document.head.appendChild(style);
    const term = make('div', 'hub-term');
    term.setAttribute('tabindex', '0');
    term.setAttribute('role', 'region');
    term.setAttribute('aria-label', 'Claude Code\'s screen. Click to type into it; Escape to stop.');
    const text = make('div', 'hub-term-text');
    const cursor = make('div', 'hub-cursor');
    cursor.hidden = true;
    term.append(text, cursor);
    const measure = make('span', 'hub-measure', 'M'.repeat(200));
    measure.setAttribute('aria-hidden', 'true');

    const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    let charW = 0, lineH = 0, padX = PAD_X, shown = null;
    function cell() {
      const r = typeof measure.getBoundingClientRect === 'function' ? measure.getBoundingClientRect() : null;
      if (r && r.width > 0) { charW = r.width / 200; lineH = r.height || lineH; }
      // until the page has laid the column out (or where it cannot), the terminal style's own numbers
      if (!(charW > 0)) charW = 17 * 0.6;
      if (!(lineH > 0)) lineH = 17 * 1.5;
      return { charW, lineH };
    }
    function grid() {
      cell();
      const w = num(term.clientWidth), h = num(term.clientHeight);
      if (!w || !h) return null;
      const g = termGrid(w, h, charW, lineH);
      if (g.padX !== padX) {
        padX = g.padX;
        term.style.paddingLeft = term.style.paddingRight = padX + 'px';
        draw(shown);
      }
      return g;
    }
    const minHeight = (rows) => { cell(); return rows * lineH + 2 * PAD_Y + 1; };
    const light = () => {
      const root = document.documentElement;
      return !!root && typeof root.getAttribute === 'function' && root.getAttribute('data-theme') === 'light';
    };
    const place = (c) => Number.isFinite(c.x) && Number.isFinite(c.y) && c.x >= 0 && c.y >= 0;
    function draw(screen) {
      shown = screen || null;
      if (!shown) { text.innerHTML = ''; cursor.hidden = true; return; }
      text.innerHTML = ansiToHtml(shown.text, { light: light() });
      const c = shown.cursor || {};
      cursor.hidden = !(c.shown && place(c));
      if (!cursor.hidden) {
        cursor.style.left = (padX + c.x * charW) + 'px';
        cursor.style.top = (PAD_Y + c.y * lineH) + 'px';
        cursor.style.width = charW + 'px';
        cursor.style.height = lineH + 'px';
      }
    }
    // the theme switched: the same screen, drawn for the new ground
    if (typeof MutationObserver === 'function' && document.documentElement) {
      new MutationObserver(() => draw(shown)).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    }
    return { term, measure, cell, grid, minHeight, draw };
  }

  Object.assign(L, { ansiToHtml, termGrid, makeScreen, TERM_LIGHT });
})();
