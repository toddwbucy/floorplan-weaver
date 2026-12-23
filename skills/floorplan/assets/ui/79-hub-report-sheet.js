// @ts-check
// The report sheet, for a map page opened through the hub: an HTML report opened over the map, where it has the
// widest part of the screen and the plan, the chat and the Document column stay where they are. It slides up from
// the bottom of the map area, centred over it (about 90% of its width, at most 1600 px, and 88% of the window's
// height). Minimise drops it to a bar at the bottom of the map that brings it back as it was; Close removes it.
// One report at a time: opening another replaces it. A report whose file changes is read again; one that goes
// away closes the sheet.
//
// The report is the column's sealed frame (ui/76): its own page from the hub, opened by its own key, with scripts
// but no same-origin, so it cannot reach the hub, this page or the hub's token. Nothing from it is put in the page.
(() => {
  /** @typedef {import('../../../../hub/types.js').DocListed} DocListed */
  /** @typedef {import('../../../../hub/types.js').LayoutEvent} LayoutEvent */
  const hubIn = window.FloorplanHub;
  const hubConfig = window.FLOORPLAN_HUB;
  if (!hubIn || !hubConfig || !hubIn.lib.make) return;
  const H = hubIn, HUB = hubConfig;
  const L = H.lib;
  const { make } = L;
  const API = HUB.base + 'api/projects/' + encodeURIComponent(HUB.project);
  const WIDTH = 0.9, MAX_WIDTH = 1600, HEIGHT = 0.88, BOTTOM = 16, BAR_GAP = 12;

  const style = make('style');
  style.textContent = `
    /* hidden means hidden: this file's own display: flex would otherwise win over the browser's rule */
    .hub-sheet[hidden], .hub-sheetbar[hidden] { display: none; }
    /* above the panes and the header (10), under the menus (30) and the command palette (40) */
    .hub-sheet { position: fixed; z-index: 20; display: flex; flex-direction: column; box-sizing: border-box; padding: 12px 16px 16px; gap: 10px;
      background: var(--surface); border: 1px solid var(--hair-2); border-radius: var(--r-panel) var(--r-panel) 12px 12px;
      box-shadow: 0 18px 60px rgba(0, 0, 0, .28); transition: transform .22s ease, opacity .22s ease, visibility 0s; }
    /* minimised: it slides down first, then goes out of sight (kept loaded: the report keeps its place) */
    .hub-sheet.hub-min { transform: translateY(calc(100% + 40px)); opacity: 0; visibility: hidden; pointer-events: none; transition: transform .22s ease, opacity .22s ease, visibility 0s linear .22s; }
    .hub-sheet .hub-sh { display: flex; align-items: center; gap: 12px; min-width: 0; }
    .hub-sheet .hub-shpdf { display: flex; align-items: center; gap: 8px; min-width: 0; flex: 0 1 auto; }
    .hub-sheet .hub-shpdf .hub-why { min-width: 0; max-width: 28ch; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .hub-sheet .hub-st { flex: 1; min-width: 0; margin: 0; font-size: 21px; font-weight: 600; line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .hub-sheet .hub-sm { flex: none; font-family: var(--mono); font-size: 14px; color: var(--text-2); }
    .hub-sheet .hub-sb { flex: 1; min-height: 0; display: flex; }
    .hub-sheet iframe { flex: 1; width: 100%; height: 100%; border: 1px solid var(--hair-2); border-radius: 10px; background: #fff; }
    .hub-sheet button:focus-visible, .hub-sheetbar:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .hub-sheetbar { position: fixed; z-index: 20; display: flex; align-items: center; gap: 10px; box-sizing: border-box; height: 44px; padding: 0 18px;
      border: 1px solid var(--hair-2); border-radius: 999px; background: var(--surface); color: var(--text); font: inherit; font-size: 17px;
      box-shadow: 0 8px 28px rgba(0, 0, 0, .22); cursor: pointer; }
    .hub-sheetbar .hub-bt { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .hub-sheetbar .hub-bw { flex: none; font-size: 14px; color: var(--text-2); }
    @media (prefers-reduced-motion: reduce) { .hub-sheet, .hub-sheet.hub-min { transition: none; } }
  `;
  document.head.appendChild(style);

  const sheet = make('section', 'hub-sheet');
  sheet.setAttribute('role', 'dialog');
  sheet.hidden = true;
  const title = make('h2', 'hub-st');
  title.id = 'hub-sheet-title';
  sheet.setAttribute('aria-labelledby', title.id);
  const meta = make('span', 'hub-sm');
  /**
   * @param {string} word
   * @param {() => void} onClick
   */
  const button = (word, onClick) => {
    const b = make('button', 'btn', word);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  };
  const minBtn = button('Minimise', () => minimise());
  const closeBtn = button('Close', () => close(true));
  const head = make('div', 'hub-sh');
  // Download PDF for the report shown (ui/76), drawn again with the title
  const pdfSlot = make('span', 'hub-shpdf');
  head.append(title, meta, pdfSlot, minBtn, closeBtn);
  const body = make('div', 'hub-sb');
  sheet.append(head, body);
  // Esc closes it from its header (keys pressed inside the report stay in the report's own page)
  sheet.addEventListener('keydown', (/** @type {KeyboardEvent} */ ev) => {
    if (ev.key !== 'Escape' || sheet.hidden) return;
    ev.preventDefault();
    ev.stopPropagation(); // the map's own Esc (clearing a selection) stays out of it
    close(true);
  });

  const bar = make('button', 'hub-sheetbar');
  bar.type = 'button';
  bar.hidden = true;
  const barTitle = make('span', 'hub-bt');
  bar.append(barTitle, make('span', 'hub-bw', 'Show the report'));
  bar.addEventListener('click', () => restore());
  // in the hub's own area, beside its other parts (its [hidden] rule covers them too)
  (document.getElementById('hub-cockpit') || document.body).append(sheet, bar);

  /** The report in the sheet, and the revision and key its frame was opened with. */
  /** @type {string | null} */
  let openId = null;
  let openedAt = '';
  /** Gives focus back to what opened the sheet, when it closes. @type {(() => void) | null} */
  let focusBack = null;

  /** @returns {DocListed[]} */
  const docs = () => (H.payload && Array.isArray(H.payload.documents) ? H.payload.documents : []);
  /** @param {DocListed} d */
  const stamp = (d) => `${d.rev || ''}|${d.key || ''}`;

  /** The sheet and the bar placed over the map, as the layout left it. */
  function place() {
    const lay = L.lastLayout ? L.lastLayout() : null;
    const m = lay ? lay.columns.find((c) => c.id === 'map') : null;
    const left = m ? m.left : 0;
    const mapWidth = m ? m.width : window.innerWidth;
    const w = Math.min(MAX_WIDTH, Math.round(mapWidth * WIDTH));
    const h = Math.round(window.innerHeight * HEIGHT);
    Object.assign(sheet.style, { left: Math.round(left + (mapWidth - w) / 2) + 'px', width: w + 'px', height: h + 'px', bottom: BOTTOM + 'px' });
    const bw = Math.min(560, Math.round(mapWidth * 0.6));
    // the bar sits at the foot of the map itself, clear of the timeline below it
    const st = lay && lay.stage && lay.stage.height > 0 ? lay.stage : null;
    const barBottom = st ? Math.round(window.innerHeight - (st.top + st.height) + BAR_GAP) : BOTTOM;
    Object.assign(bar.style, { left: Math.round(left + (mapWidth - bw) / 2) + 'px', width: bw + 'px', bottom: barBottom + 'px' });
  }
  H.on('layout', place);

  /** @param {DocListed} d */
  function frameFor(d) {
    // its own page, from the hub, with its scripts but no same-origin: it cannot reach the hub or this page;
    // opened by its own key, which opens nothing else: never the hub's token in an address the report can read
    const frame = make('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('title', d.title);
    frame.src = API + '/documents/' + encodeURIComponent(d.id) + '?key=' + encodeURIComponent(String(d.key || ''));
    body.replaceChildren(frame);
    openedAt = stamp(d);
  }

  /** @param {DocListed} d */
  function drawHead(d) {
    title.textContent = d.title;
    meta.textContent = d.date || '';
    const pdf = L.pdfButton ? L.pdfButton(d) : null;
    pdfSlot.replaceChildren(...(pdf ? [pdf.button, pdf.note] : []));
    barTitle.textContent = d.title;
  }

  /**
   * Opens an HTML report in the sheet; another kind of document is left to the column.
   * back, when given, gives focus to the button that opened it as it is when the sheet closes (the column draws
   * its header again on updates, so the button there then is a new one); without it, the element focused now.
   * @param {string} id
   * @param {() => void} [back]
   */
  function open(id, back) {
    const d = docs().find((x) => x.id === id);
    if (!d || d.kind !== 'html') return;
    const active = /** @type {HTMLElement | null} */ (document.activeElement);
    if (back) focusBack = back;
    else if (active && typeof active.focus === 'function' && !sheet.contains(active) && active !== bar) {
      focusBack = () => { if (active.isConnected !== false) active.focus(); };
    }
    // the report already in the sheet, unchanged: brought back as it was, not read again
    if (id === openId && stamp(d) === openedAt) { restore(); return; }
    openId = id;
    drawHead(d);
    frameFor(d);
    place();
    sheet.classList.remove('hub-min');
    sheet.hidden = false;
    bar.hidden = true;
    closeBtn.focus();
  }

  function minimise() {
    if (!openId) return;
    // kept, not hidden: the report's page stays loaded and scrolled where it was
    sheet.classList.add('hub-min');
    bar.hidden = false;
    bar.focus();
  }

  function restore() {
    if (!openId) return;
    sheet.classList.remove('hub-min');
    bar.hidden = true;
    closeBtn.focus();
  }

  /** @returns {boolean} the sheet or its bar has the keyboard focus */
  const ownsFocus = () => { const a = document.activeElement; return !!a && (a === bar || sheet.contains(a)); };

  /**
   * @param {boolean} [giveBack] focus goes back to what opened it: on Close and Esc, or when the sheet held the
   * focus; never when it closes by itself while the owner works elsewhere
   */
  function close(giveBack = false) {
    const back = giveBack || ownsFocus() ? focusBack : null;
    openId = null;
    openedAt = '';
    body.replaceChildren();
    sheet.classList.remove('hub-min');
    sheet.hidden = true;
    bar.hidden = true;
    focusBack = null;
    if (back) back();
  }

  // the open report follows its file: changed, it is read again; gone, the sheet closes
  H.on('payload', () => {
    if (!openId) return;
    const d = docs().find((x) => x.id === openId);
    if (!d || d.kind !== 'html') { close(); return; }
    drawHead(d);
    if (stamp(d) !== openedAt) frameFor(d);
  });

  L.openReportSheet = open;
})();
