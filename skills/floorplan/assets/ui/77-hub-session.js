// The session column, for a map page opened through the hub: the project's own Claude Code session, the same one
// that runs in its tmux session. On top, the conversation's history, read by the hub from Claude Code's own
// conversation file (the person's messages, the replies, one line per tool); under a line that drags, the live
// screen of the tmux pane, drawn from its colour codes in the terminal style; at the bottom, chips for what is
// selected and the one input. A click into the screen sends keys straight to the pane (to answer a menu or a
// permission prompt) until Escape. Stop sends Escape. With Claude Code off the column says what turning it on
// means and offers to. Every word from the hub goes in as text, except the screen (through ansiToHtml, which
// escapes every character) and the replies (through the viewer's md, which escapes before it formats).
(() => {
  const H = window.FloorplanHub;
  const SC = window.Floorplan;
  const HUB = window.FLOORPLAN_HUB;
  if (!H || !SC || !HUB || !H.slots) return;
  const L = H.lib;

  // ---------- the screen's colour codes as HTML (no page needed) ----------
  const ESC_HTML = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const CUBE = [0, 95, 135, 175, 215, 255];
  const plain = () => ({ fg: null, bg: null, bold: false, dim: false, under: false, inverse: false });
  const color256 = (n) => {
    if (n < 16) return `var(--term-${n})`;
    if (n < 232) { const k = n - 16; return `rgb(${CUBE[Math.floor(k / 36)]}, ${CUBE[Math.floor(k / 6) % 6]}, ${CUBE[k % 6]})`; }
    const g = 8 + 10 * (n - 232);
    return `rgb(${g}, ${g}, ${g})`;
  };
  const byte = (v) => Number.isInteger(v) && v >= 0 && v <= 255;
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
      else if (c >= 30 && c <= 37) st.fg = `var(--term-${c - 30})`;
      else if (c === 39) st.fg = null;
      else if (c >= 40 && c <= 47) st.bg = `var(--term-${c - 40})`;
      else if (c === 49) st.bg = null;
      else if (c >= 90 && c <= 97) st.fg = `var(--term-${c - 90 + 8})`;
      else if (c >= 100 && c <= 107) st.bg = `var(--term-${c - 100 + 8})`;
      else if (c === 38 || c === 48) {
        let col = null;
        if (p[i + 1] === 5 && i + 2 < p.length) { if (byte(p[i + 2])) col = color256(p[i + 2]); i += 2; }
        else if (p[i + 1] === 2 && i + 4 < p.length) { const [r, g, b] = p.slice(i + 2, i + 5); if ([r, g, b].every(byte)) col = `rgb(${r}, ${g}, ${b})`; i += 4; }
        else break; // a colour cut short: the rest of the sequence is not read
        if (col) { if (c === 38) st.fg = col; else st.bg = col; }
      }
    }
  }
  function css(st) {
    let fg = st.fg, bg = st.bg;
    if (st.inverse) { fg = st.bg || 'var(--term-bg)'; bg = st.fg || 'var(--term-fg)'; }
    const out = [];
    if (fg) out.push(`color:${fg}`);
    if (bg) out.push(`background-color:${bg}`);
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
   * ansiToHtml(text) -> HTML: every character escaped; SGR colours, bold, dim, underline and inverse drawn as spans;
   * every other escape sequence (cursor moves, OSC titles and links, a sequence cut off at the end) and every other
   * control character dropped. Lines stay lines.
   */
  function ansiToHtml(text) {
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
      if (dirty) { want = css(st); dirty = false; }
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

  // ---------- a selection as a reference the session can look up (no page needed) ----------
  const words = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().replace(/"/g, "'").slice(0, n);
  /** chipText(sel) -> '[goal g2 "Plan on the map"]', '[pr <repo>#<n>]', ..., or null for a kind the session does not know. */
  function chipText(sel) {
    if (!sel || typeof sel !== 'object') return null;
    const id = String(sel.id ?? '').replace(/\s+/g, ' ').trim();
    if (!id) return null;
    switch (sel.kind) {
      case 'goal': case 'step': case 'card': return `[${sel.kind} ${id} "${words(sel.label ?? id, 200)}"]`;
      case 'pr': return `[pr ${id}]`;
      case 'passage': return `[passage ${id} "${words(sel.label, 80)}"]`;
      default: return null;
    }
  }
  Object.assign(L, { ansiToHtml, chipText });

  // ---------- the column ----------
  const pane = H.slots.session;
  const body = L.body ? L.body('session') : null;
  if (!pane || !body || !L.make) return;
  const make = L.make;
  const API = HUB.base + 'api/projects/' + encodeURIComponent(HUB.project);
  const SPLIT_KEY = 'floorplan-hub:session-split:' + HUB.project;
  const PAD_X = 16, PAD_Y = 12, MIN_ROWS = 24, SPLIT = 16, STOP_WAIT = 1500, WHEEL_GAP = 50;

  const style = make('style');
  style.textContent = `
    .hub-pb.hub-ss { padding: 0; display: flex; flex-direction: column; overflow: hidden; }
    .hub-ss-rule { flex: none; margin: 0; padding: 8px 16px; font-size: 15px; color: var(--text-2); border-bottom: 1px solid var(--hair); }
    .hub-open-win { margin-left: auto; }
    .hub-hist { flex: none; min-height: 0; overflow: auto; padding: 12px 16px; display: flex; flex-direction: column; gap: 14px; }
    .hub-hist > * { flex: none; } /* a long history scrolls; its rows never shrink to fit */
    .hub-hist-note { margin: 0; font-size: 15px; color: var(--text-2); }
    .hub-turn { max-width: 760px; display: flex; flex-direction: column; gap: 4px; }
    .hub-turn .hub-who { display: flex; gap: 10px; align-items: baseline; font-size: 14px; color: var(--text-2); }
    .hub-turn .hub-who b { font-weight: 600; font-size: 15px; color: var(--text); }
    .hub-turn .hub-say { font-size: 18px; line-height: 1.5; overflow-wrap: anywhere; }
    .hub-turn.hub-you .hub-say { white-space: pre-wrap; background: var(--raise); border-radius: var(--r-ctl); padding: 8px 12px; }
    .hub-turn .hub-say p { margin: 0 0 8px; } .hub-turn .hub-say p:last-child { margin-bottom: 0; }
    .hub-turn .hub-say ul, .hub-turn .hub-say ol { margin: 0 0 8px; padding-left: 24px; }
    .hub-turn .hub-say code { font-family: var(--mono); font-size: 15px; background: var(--raise); border-radius: 6px; padding: 1px 5px; }
    .hub-tool { max-width: 760px; font-family: var(--mono); font-size: 14px; color: var(--text-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .hub-split { flex: none; position: relative; height: ${SPLIT}px; cursor: row-resize; touch-action: none; outline: none; }
    .hub-split::before { content: ''; position: absolute; left: 16px; right: 16px; top: 7px; height: 2px; border-radius: 1px; background: var(--hair-2); }
    .hub-split:hover::before, .hub-split:focus-visible::before, .hub-split.hub-dragging::before { background: var(--ring); }
    body.hub-splitting, body.hub-splitting * { cursor: row-resize !important; user-select: none; }
    .hub-term { flex: 1; min-height: 0; position: relative; margin: 0; padding: ${PAD_Y}px ${PAD_X}px; font-family: var(--mono); font-size: 17px; line-height: 1.5; color: var(--term-fg); background: var(--term-bg); white-space: pre; overflow: hidden; outline: none; cursor: text; border-top: 1px solid var(--hair); }
    .hub-term.hub-keys { box-shadow: inset 0 0 0 2px var(--ring); }
    .hub-term-text { font: inherit; }
    .hub-c1, .hub-c2 { display: inline-block; text-align: center; overflow: visible; vertical-align: top; }
    .hub-c1 { width: 1ch; } .hub-c2 { width: 2ch; }
    .hub-cursor { position: absolute; background: var(--term-fg); opacity: .55; pointer-events: none; }
    .hub-measure { position: absolute; left: -9999px; top: 0; visibility: hidden; white-space: pre; font-family: var(--mono); font-size: 17px; line-height: 1.5; }
    .hub-ss-status { flex: none; margin: 0; padding: 6px 16px 0; min-height: 22px; font-size: 15px; color: var(--text-2); }
    .hub-ss-status.hub-err { color: var(--err-text); }
    .hub-foot { flex: none; display: flex; flex-direction: column; gap: 10px; padding: 8px 16px 16px; }
    .hub-chips-in { display: flex; flex-wrap: wrap; gap: 6px; }
    .hub-chip { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; height: 34px; padding: 0 4px 0 12px; border-radius: 999px; background: var(--focus); border: 1px solid var(--ring); color: var(--text); font-size: 15px; white-space: nowrap; }
    .hub-chip .hub-k { color: var(--text-2); }
    .hub-chip .hub-cl { overflow: hidden; text-overflow: ellipsis; }
    .hub-chip button { width: 28px; height: 28px; flex: none; border: 0; border-radius: 999px; background: transparent; color: var(--text); font: inherit; font-size: 15px; cursor: pointer; }
    .hub-chip button:focus-visible, .hub-ask .btn:focus-visible, .hub-split:focus-visible, .hub-open-win:focus-visible, .hub-off .btn:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .hub-ask { display: flex; align-items: flex-end; gap: 8px; padding: 5px 5px 5px 18px; border-radius: 28px; background: var(--raise); border: 1px solid var(--hair-2); }
    .hub-ask textarea { flex: 1; min-width: 0; max-height: 240px; padding: 6px 0; border: 0; background: transparent; color: var(--text); font: inherit; font-size: 17px; line-height: 1.5; resize: none; outline: none; }
    .hub-ask textarea::placeholder { color: var(--text-2); }
    .hub-off { display: flex; flex-direction: column; gap: 12px; max-width: 720px; padding: 16px; }
    .hub-off h3 { margin: 0; font-size: 19px; font-weight: 600; }
    .hub-off p { margin: 0; font-size: 17px; line-height: 1.5; color: var(--text-2); }
    .hub-off .hub-acts { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }`;
  document.head.appendChild(style);

  const button = (word, cls, onClick) => {
    const b = make('button', 'btn' + (cls ? ' ' + cls : ''), word);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  };
  async function post(action, data) {
    try {
      const r = await fetch(API + '/' + action, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hub-token': HUB.token, 'x-hub-page': HUB.pageKey },
        body: JSON.stringify(data || {}),
      });
      let out = null;
      try { out = await r.json(); } catch { /* no JSON in the answer */ }
      return out && typeof out === 'object' ? out : { ok: false, error: `The hub answered ${r.status}.` };
    } catch { return { ok: false, error: 'The hub could not be reached.' }; }
  }

  // ---------- the parts ----------
  const head = pane.children && pane.children[0];
  const openWin = button('Open in a window', 'soft hub-open-win', async () => {
    const r = await post('window', {});
    say(r.ok ? 'The window opened, attached to the same session.' : r.error, !r.ok);
  });
  if (head) head.appendChild(openWin);

  const rule = make('p', 'hub-ss-rule', 'Edits this project\'s files.');
  const hist = make('div', 'hub-hist');
  hist.setAttribute('aria-label', 'The conversation so far');
  const histNote = make('p', 'hub-hist-note', 'The conversation shows here once it has started.');
  hist.appendChild(histNote);
  const split = make('div', 'hub-split');
  split.setAttribute('role', 'separator');
  split.setAttribute('aria-orientation', 'horizontal');
  split.setAttribute('aria-label', 'Resize the history and the screen');
  split.setAttribute('tabindex', '0');
  const term = make('div', 'hub-term');
  term.setAttribute('tabindex', '0');
  term.setAttribute('role', 'region');
  term.setAttribute('aria-label', 'Claude Code\'s screen. Click to type into it; Escape to stop.');
  const termText = make('div', 'hub-term-text');
  const cursor = make('div', 'hub-cursor');
  cursor.hidden = true;
  term.append(termText, cursor);
  const measure = make('span', 'hub-measure', 'M'.repeat(200));
  measure.setAttribute('aria-hidden', 'true');
  const status = make('p', 'hub-ss-status');
  status.setAttribute('role', 'status');
  const foot = make('div', 'hub-foot');
  const chipRow = make('div', 'hub-chips-in');
  chipRow.hidden = true;
  const ask = make('div', 'hub-ask');
  const input = make('textarea');
  input.rows = 1;
  input.setAttribute('aria-label', 'Message Claude Code');
  input.placeholder = 'Message Claude Code';
  const sendBtn = button('Send', 'primary', () => sendMessage());
  const stopBtn = button('Stop', 'soft', () => stop());
  stopBtn.title = 'Interrupts Claude Code, as Escape does in its window.';
  ask.append(input, sendBtn, stopBtn);
  foot.append(chipRow, ask);

  const off = make('div', 'hub-off');
  const offError = make('p');
  offError.setAttribute('role', 'status');
  const enable = button('Enable Claude Code', 'primary', () => turnOn());
  const offActs = make('div', 'hub-acts');
  offActs.append(enable);
  off.append(
    make('h3', '', 'Claude Code is not enabled for this project'),
    make('p', '', 'Enabling it starts a Claude Code session in this project\'s folder. It reads this project\'s files and sends them to Anthropic, and it can change them, asking you first as it does in a terminal.'),
    offActs, offError,
  );
  const stopped = make('div', 'hub-off');
  const stoppedError = make('p');
  stoppedError.setAttribute('role', 'status');
  const start = button('Start the session', 'primary', async () => {
    start.disabled = true;
    const r = await post('session', {});
    start.disabled = false;
    stoppedError.textContent = r.ok ? 'Starting.' : String(r.error || 'The session did not start.');
  });
  const startActs = make('div', 'hub-acts');
  startActs.append(start);
  stopped.append(make('h3', '', 'The session is not running'), make('p', '', 'Starting it resumes the same conversation.'), startActs, stoppedError);

  body.classList.add('hub-ss');
  body.replaceChildren(rule, off, stopped, hist, split, term, status, foot, measure);

  // ---------- which state the session is in ----------
  let mode = null; // 'running' | 'stopped' | 'off', from the hub's stream
  function setMode(next) {
    mode = next;
    off.hidden = mode !== 'off';
    stopped.hidden = mode !== 'stopped';
    hist.hidden = mode === 'off';
    for (const el of [split, term, foot]) el.hidden = mode !== 'running';
    status.hidden = mode === 'off';
    openWin.disabled = mode === 'off';
    openWin.title = mode === 'off' ? 'Enable Claude Code for this project first.' : 'Opens a terminal window attached to the same session.';
    if (mode !== 'running') leaveKeys();
    if (mode === 'running') sent = null; // a session that (re)started gets this column's size
    fit();
  }

  function say(words, isError) {
    status.textContent = String(words || '');
    status.classList.toggle('hub-err', !!isError);
  }

  async function turnOn() {
    enable.disabled = true;
    offError.textContent = 'Turning it on.';
    const on = await post('assistant', { enabled: true });
    if (!on.ok) { enable.disabled = false; offError.textContent = String(on.error || 'It could not be turned on.'); return; }
    const started = await post('session', {});
    enable.disabled = false;
    offError.textContent = started.ok ? 'Starting the session.' : String(started.error || 'The session did not start.');
  }

  // ---------- sizes: the character cell, the split, the pane ----------
  let charW = 0, lineH = 0;
  function measureCell() {
    const r = typeof measure.getBoundingClientRect === 'function' ? measure.getBoundingClientRect() : null;
    if (r && r.width > 0) { charW = r.width / 200; lineH = r.height || lineH; }
    // until the page has laid the column out (or where it cannot), the terminal style's own numbers
    if (!(charW > 0)) charW = 17 * 0.6;
    if (!(lineH > 0)) lineH = 17 * 1.5;
  }
  measureCell();
  if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') document.fonts.ready.then(() => { measureCell(); fit(); });

  const readSplit = () => { const v = Number(window.localStorage.getItem(SPLIT_KEY)); return Number.isFinite(v) && v > 0 ? v : null; };
  let histH = null;
  try { histH = readSplit(); } catch { histH = null; }
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  function room() {
    const used = num(rule.offsetHeight) + SPLIT + num(status.offsetHeight) + num(foot.offsetHeight);
    const avail = num(body.clientHeight) - used;
    const minTerm = MIN_ROWS * lineH + 2 * PAD_Y + 1;
    return { avail, max: Math.max(0, avail - minTerm) };
  }
  function fit() {
    if (mode !== 'running') { hist.style.height = ''; hist.style.flex = '1 1 auto'; }
    else {
      const { avail, max } = room();
      const h = Math.round(Math.min(max, Math.max(0, histH ?? avail * 0.4)));
      hist.style.flex = 'none';
      hist.style.height = h + 'px';
      queueResize();
    }
    if (stick) toBottom();
  }

  // the pane gets this column's size whenever it changes (never because another page's size came back)
  let sent = null, resizeTimer = null;
  function queueResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (mode !== 'running') return;
      measureCell();
      const w = num(term.clientWidth), h = num(term.clientHeight);
      if (!w || !h) return;
      const cols = Math.floor((w - 2 * PAD_X) / charW), rows = Math.floor((h - 2 * PAD_Y) / lineH);
      if (cols < 1 || rows < 1 || (sent && sent.cols === cols && sent.rows === rows)) return;
      sent = { cols, rows };
      post('resize', { cols, rows }).then((r) => { if (!r.ok) say(r.error, true); });
    }, 150);
  }
  H.on('layout', () => fit());
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => fit()).observe(body);

  // the line between the history and the screen: drag it, or move it with the arrow keys; Home puts it back
  function setSplit(h, keep) {
    histH = h === null ? null : Math.max(0, Math.round(h));
    if (keep) { try { if (histH === null) window.localStorage.removeItem(SPLIT_KEY); else window.localStorage.setItem(SPLIT_KEY, String(histH)); } catch { /* kept for this visit */ } }
    fit();
  }
  split.addEventListener('pointerdown', (ev) => {
    if (ev.button !== undefined && ev.button !== 0) return;
    const from = { y: ev.clientY, h: num(hist.offsetHeight) || num(histH) };
    try { split.setPointerCapture?.(ev.pointerId); } catch { /* not a real pointer */ }
    split.classList.add('hub-dragging');
    document.body.classList.add('hub-splitting');
    const move = (e) => setSplit(Math.min(room().max, Math.max(0, from.h + (e.clientY - from.y))), false);
    const end = () => {
      split.removeEventListener('pointermove', move);
      split.removeEventListener('pointerup', end);
      split.removeEventListener('pointercancel', end);
      split.classList.remove('hub-dragging');
      document.body.classList.remove('hub-splitting');
      setSplit(histH, true);
    };
    split.addEventListener('pointermove', move);
    split.addEventListener('pointerup', end);
    split.addEventListener('pointercancel', end);
  });
  split.addEventListener('keydown', (ev) => {
    if (ev.key === 'Home') { ev.preventDefault(); setSplit(null, true); return; }
    if (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown') return;
    ev.preventDefault();
    const now = num(hist.offsetHeight) || num(histH);
    setSplit(Math.min(room().max, Math.max(0, now + (ev.key === 'ArrowDown' ? 16 : -16))), true);
  });

  // ---------- the live screen ----------
  let screen = null;
  function draw() {
    if (!screen) { termText.innerHTML = ''; cursor.hidden = true; return; }
    termText.innerHTML = ansiToHtml(screen.text);
    const c = screen.cursor || {};
    cursor.hidden = !(c.shown && keysOk(c));
    if (!cursor.hidden) {
      cursor.style.left = (PAD_X + c.x * charW) + 'px';
      cursor.style.top = (PAD_Y + c.y * lineH) + 'px';
      cursor.style.width = charW + 'px';
      cursor.style.height = lineH + 'px';
    }
  }
  const keysOk = (c) => Number.isFinite(c.x) && Number.isFinite(c.y) && c.x >= 0 && c.y >= 0;

  // keys go out one after another, in the order they were pressed
  let queue = Promise.resolve();
  function sendKey(key, quiet) {
    queue = queue.then(() => post('keys', { key })).then((r) => { if (!r.ok && !quiet) say(r.error, true); });
    return queue;
  }

  let keysMode = false;
  const KEYMAP = { Enter: 'Enter', Tab: 'Tab', Backspace: 'BSpace', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', PageUp: 'PageUp', PageDown: 'PageDown', Home: 'Home', End: 'End', ' ': 'Space' };
  function keyName(ev) {
    if (ev.key === 'Tab' && ev.shiftKey) return 'BTab';
    if (Object.prototype.hasOwnProperty.call(KEYMAP, ev.key)) return KEYMAP[ev.key];
    if (typeof ev.key === 'string' && [...ev.key].length === 1) return ev.key;
    return null;
  }
  function enterKeys() {
    if (mode !== 'running') return;
    keysMode = true;
    term.classList.add('hub-keys');
    try { term.focus(); } catch { /* not focusable here */ }
    say('Keys go straight to Claude Code. Escape, or a click in the message box, ends this.');
  }
  function leaveKeys() {
    if (!keysMode) return;
    keysMode = false;
    term.classList.remove('hub-keys');
    say('');
  }
  term.addEventListener('click', enterKeys);
  term.addEventListener('blur', leaveKeys);
  term.addEventListener('keydown', (ev) => {
    if (!keysMode || ev.isComposing) return;
    if (ev.key === 'Escape') { ev.preventDefault(); leaveKeys(); return; }
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return; // the browser's own
    const k = keyName(ev);
    if (!k) return;
    ev.preventDefault();
    sendKey(k);
  });
  // the wheel scrolls Claude Code's own transcript, when its screen takes the wheel
  let lastWheel = 0;
  term.addEventListener('wheel', (ev) => {
    if (mode !== 'running' || !screen || !screen.wheel || !ev.deltaY) return;
    if (typeof ev.preventDefault === 'function') ev.preventDefault();
    const now = Date.now();
    if (now - lastWheel < WHEEL_GAP) return;
    lastWheel = now;
    sendKey(ev.deltaY < 0 ? 'WheelUp' : 'WheelDown', true);
  }, { passive: false });

  // ---------- chips and the input ----------
  let chips = []; // [{ kind, id, label, fromMap }]
  const KIND_WORD = { goal: 'Goal', step: 'Step', card: 'Card', pr: 'PR', passage: 'Passage' };
  function drawChips() {
    chipRow.replaceChildren(...chips.map((c, i) => {
      const el = make('span', 'hub-chip');
      const x = make('button', '', 'x');
      x.type = 'button';
      x.setAttribute('aria-label', `Remove ${KIND_WORD[c.kind]} ${c.label}`);
      x.addEventListener('click', () => { chips = chips.filter((_, k) => k !== i); drawChips(); });
      el.append(make('span', 'hub-k', KIND_WORD[c.kind]), make('span', 'hub-cl', c.kind === 'pr' ? c.id : c.label), x);
      el.title = chipText(c) || '';
      return el;
    }));
    chipRow.hidden = !chips.length;
  }
  function addChip(sel, fromMap) {
    if (!chipText(sel)) return;
    if (fromMap) chips = chips.filter((c) => !c.fromMap);
    if (chips.some((c) => c.kind === sel.kind && c.id === sel.id)) { drawChips(); return; }
    chips.push({ kind: sel.kind, id: String(sel.id), label: String(sel.label ?? sel.id), fromMap: !!fromMap });
    drawChips();
  }
  H.on('select', (sel) => { if (sel) addChip(sel, false); });
  // a card chosen on the map: its reference as the plan writes it (a route as METHOD /path, a file by its path)
  function cardRef(id) {
    try {
      const info = typeof SC.info === 'function' ? SC.info(id) : null;
      if (!info) return null;
      if (info.type === 'route' && info.r) return { id: `${info.r.m} ${info.r.p}`, label: info.name };
      if ((info.type === 'file' || info.type === 'module' || info.type === 'dir') && info.path) return { id: info.path, label: info.name };
      if (info.type === 'node') return { id: id.slice(2), label: info.name };
    } catch { /* not a card */ }
    return null;
  }
  let mapSel, seenPanel = false;
  SC.on('panel', (p) => {
    const sel = p && typeof p.selected === 'string' ? p.selected : null;
    // the first panel is the page opening (perhaps on a shared link): not a choice made now
    if (!seenPanel) { seenPanel = true; mapSel = sel; return; }
    if (sel === mapSel) return;
    mapSel = sel;
    const ref = sel ? cardRef(sel) : null;
    if (ref) addChip({ kind: 'card', id: ref.id, label: ref.label }, true);
  });

  function sendMessage() {
    const msg = String(input.value || '');
    const refs = chips.map(chipText).filter(Boolean).join(' ');
    const text = [refs, msg.trim() ? msg : ''].filter(Boolean).join(' ');
    if (!text.trim() || mode !== 'running') return;
    input.value = '';
    grow();
    chips = [];
    drawChips();
    queue = queue.then(() => post('keys', { text })).then((r) => {
      if (r.ok) return;
      say(r.error, true);
      if (!input.value) input.value = msg; // nothing lost
    });
  }
  function grow() {
    input.style.height = 'auto';
    const h = num(input.scrollHeight);
    if (h) input.style.height = Math.min(240, h) + 'px';
  }
  input.addEventListener('input', grow);
  input.addEventListener('focus', leaveKeys);
  input.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' || ev.shiftKey || ev.isComposing) return;
    ev.preventDefault();
    sendMessage();
  });

  // Stop: one Escape per press; two close together would clear what was typed into Claude Code's own input
  let stopping = false;
  function stop() {
    if (stopping || mode !== 'running') return;
    stopping = true;
    stopBtn.disabled = true;
    stopBtn.textContent = 'Stop sent';
    stopBtn.title = 'Stop works again in a moment: two quick presses would clear what is typed in Claude Code.';
    sendKey('Escape');
    setTimeout(() => {
      stopping = false;
      stopBtn.disabled = false;
      stopBtn.textContent = 'Stop';
      stopBtn.title = 'Interrupts Claude Code, as Escape does in its window.';
    }, STOP_WAIT);
  }

  // ---------- the history ----------
  let entries = [], more = false, loading = false;
  let stick = true; // at the bottom: new entries, and a column that changes height, keep it there
  const timeZone = () => (L.timeZoneOf ? L.timeZoneOf(H.payload) : undefined);
  function when(at) {
    const d = new Date(at);
    if (typeof at !== 'string' || Number.isNaN(d.getTime())) return '';
    const date = L.dateWords ? L.dateWords(at, timeZone()) : d.toISOString().slice(0, 10);
    let time = '';
    try { time = new Intl.DateTimeFormat('en-GB', { timeZone: timeZone(), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d); } catch { time = d.toISOString().slice(11, 16); }
    return `${date}, ${time}`;
  }
  function entryEl(e) {
    if (e.who === 'tool') return make('div', 'hub-tool', String(e.text));
    const el = make('div', 'hub-turn ' + (e.who === 'you' ? 'hub-you' : 'hub-claude'));
    const who = make('div', 'hub-who');
    who.append(make('b', '', e.who === 'you' ? 'You' : 'Claude Code'), make('span', 'hub-at', when(e.at)));
    let words;
    if (e.who === 'you') words = make('div', 'hub-say', String(e.text));
    else { words = make('div', 'hub-say'); words.innerHTML = SC.md(String(e.text)); }
    el.append(who, words);
    return el;
  }
  const atBottom = () => num(hist.scrollHeight) - num(hist.scrollTop) - num(hist.clientHeight) < 40;
  const toBottom = () => { hist.scrollTop = num(hist.scrollHeight); stick = true; };
  // with no room to scroll up, earlier entries load by themselves until there is
  const fillUp = () => { if (more && !loading && num(hist.scrollHeight) - num(hist.clientHeight) < 120) loadEarlier(); };
  function noteText() {
    if (!entries.length) return 'The conversation shows here once it has started.';
    if (loading) return 'Loading earlier messages.';
    return more ? 'Earlier messages load as you scroll up.' : 'The start of the conversation.';
  }
  function drawHistory() {
    histNote.textContent = noteText();
    hist.replaceChildren(histNote, ...entries.map(entryEl));
  }
  function takeHistory(data) {
    const list = Array.isArray(data && data.entries) ? data.entries.filter((e) => e && typeof e.id === 'string') : [];
    if (data && data.reset) {
      entries = list;
      more = !!data.more;
      drawHistory();
      toBottom();
      fillUp();
      return;
    }
    const known = new Set(entries.map((e) => e.id));
    const fresh = list.filter((e) => !known.has(e.id));
    if (!fresh.length) return;
    const follow = stick || atBottom();
    entries.push(...fresh);
    histNote.textContent = noteText();
    hist.append(...fresh.map(entryEl));
    if (follow) toBottom();
  }
  async function loadEarlier() {
    if (loading || !more || !entries.length) return;
    loading = true;
    histNote.textContent = noteText();
    let out = null;
    try {
      const r = await fetch(API + '/history?before=' + encodeURIComponent(entries[0].id), { headers: { 'x-hub-token': HUB.token } });
      out = r.ok ? await r.json() : null;
    } catch { out = null; }
    loading = false;
    if (!out || !Array.isArray(out.entries)) { histNote.textContent = 'Earlier messages could not be loaded. Scroll up to try again.'; return; }
    const known = new Set(entries.map((e) => e.id));
    const older = out.entries.filter((e) => e && typeof e.id === 'string' && !known.has(e.id));
    more = !!out.more && older.length > 0;
    const before = num(hist.scrollHeight);
    entries = [...older, ...entries];
    histNote.textContent = noteText();
    const els = older.map(entryEl);
    const first = hist.children && hist.children[1];
    if (first && typeof hist.insertBefore === 'function') for (const el of els) hist.insertBefore(el, first);
    else drawHistory();
    hist.scrollTop = num(hist.scrollTop) + num(hist.scrollHeight) - before; // the same messages stay in view
    fillUp();
  }
  hist.addEventListener('scroll', () => {
    stick = atBottom();
    if (num(hist.scrollTop) < 120) loadEarlier();
  });

  // until the hub's stream says which state the session is in
  setMode(null);
  say('Connecting to the session.');

  // ---------- the hub's stream ----------
  if (typeof EventSource === 'function') {
    const events = new EventSource(API + '/screen?token=' + encodeURIComponent(HUB.token));
    const read = (fn) => (ev) => { let d; try { d = JSON.parse(ev.data); } catch { return; } fn(d); };
    events.addEventListener('session', read((d) => {
      if (!d || !['running', 'stopped', 'off'].includes(d.state)) return;
      if (d.state !== 'running') { screen = null; draw(); }
      if (d.state !== mode) { setMode(d.state); if (d.state === 'running') say(''); }
    }));
    events.addEventListener('screen', read((d) => {
      if (!d || typeof d.text !== 'string') return;
      screen = d;
      draw();
    }));
    events.addEventListener('history', read(takeHistory));
    events.addEventListener('error', () => { if (events.readyState === 2) say('Lost touch with the hub. Reload the page to reconnect.', true); });
  }
})();
