// @ts-check
// The Document column, for a map page opened through the hub: the project's reports and its own Markdown docs,
// listed newest first with a search at the top, and one of them shown below. A Markdown document is drawn in the
// column (headings and code as text, every other block through the viewer's md, which escapes first); an HTML
// report is its own page in a frame with scripts but no same-origin, served by the hub under an exported map's
// policy. Its links to the goals, steps and cards it is about are buttons; Details lists, for the selected goal,
// step or card, the documents about it. Selected text in a Markdown document is staged for the paired Claude Code
// session with "Stage for Claude Code" (ui/77's tray); right-clicking a listed document stages the whole file.
//
// The payload lists the documents without their text. The search reads titles and summaries at once, and the
// text (at most 20,000 characters a document, from the hub's documents route) once it has loaded.
(() => {
  /** @typedef {import('../../../../hub/types.js').Payload} Payload */
  /** @typedef {import('../../../../hub/types.js').DocMeta} DocMeta */
  /** @typedef {import('../../../../hub/types.js').DocListed} DocListed */
  /** @typedef {import('../../../../hub/types.js').DocumentsAnswer} DocumentsAnswer */
  /** @typedef {import('../../../../hub/types.js').MarkdownDocAnswer} MarkdownDocAnswer */
  /** @typedef {import('../../../../hub/types.js').PanelSection} PanelSection */
  /** @typedef {import('../../../../hub/types.js').DocDecisionView} DocDecisionView */
  const hubIn = window.FloorplanHub;
  const scIn = window.Floorplan;
  const hubConfig = window.FLOORPLAN_HUB;
  if (!hubIn || !scIn || !hubConfig || !hubIn.slots || !hubIn.lib.make) return;
  // known to be there from here on, in the functions below too
  const H = hubIn, SC = scIn, HUB = hubConfig;
  const L = H.lib;
  const { make } = L;
  const API = HUB.base + 'api/projects/' + encodeURIComponent(HUB.project);
  /**
   * @template T
   * @param {T[] | null | undefined} v
   * @returns {T[]}
   */
  const list = (v) => (Array.isArray(v) ? v : []);

  // ---------- search (no page needed) ----------
  /**
   * searchDocs(docs, query) -> the documents whose title, summary or text has every word of query, any case, in
   * their order. No words: every document.
   * @template {DocMeta & { text?: string }} D
   * @param {D[]} docs
   * @param {string} query
   * @returns {D[]}
   */
  function searchDocs(docs, query) {
    const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return docs.slice();
    return docs.filter((d) => {
      const hay = [d.title, d.summary, d.text].map((x) => String(x ?? '')).join('\n').toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }
  L.searchDocs = searchDocs;
  // a listed document as the session reads it in a passage chip: a project doc by its path in the project, a
  // report by the words "hub report", its file name and its full path
  L.docRef = (id) => {
    const d = docs.find((x) => x.id === id);
    if (!d) return null;
    return d.source === 'report' ? `hub report ${d.file} ${d.path || d.file}` : String(d.path || d.file);
  };
  /**
   * Newest first: by date (a document with none after those with one), reports before the project's own docs on
   * the same day, then by title.
   * @param {DocMeta} a
   * @param {DocMeta} b
   */
  const newestFirst = (a, b) => {
    if (a.date !== b.date) return !a.date ? 1 : !b.date ? -1 : a.date < b.date ? 1 : -1;
    if (a.source !== b.source) return a.source === 'report' ? -1 : 1;
    return String(a.title).localeCompare(String(b.title));
  };

  // ---------- the column ----------
  const body = L.body ? L.body('document') : null;
  if (!body) return;
  const style = make('style');
  style.textContent = `
    .hub-pane[data-col="document"] .hub-pb { display: flex; flex-direction: column; overflow: hidden; }
    .hub-docs { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 12px; }
    .hub-docs .hub-find { flex: none; display: flex; align-items: center; height: 40px; padding: 0 16px; max-width: 728px; border-radius: 999px; background: var(--bg); border: 1px solid var(--hair-2); }
    .hub-docs .hub-find input { flex: 1; min-width: 0; border: 0; background: transparent; color: var(--text); font: inherit; font-size: 16px; outline: none; }
    .hub-docs .hub-find:focus-within { outline: 2px solid var(--ring); outline-offset: 2px; }
    .hub-docs .hub-dnote { margin: 0; font-size: 16px; line-height: 1.45; color: var(--text-2); }
    .hub-docs .hub-dlist { flex: none; max-height: 34%; overflow: auto; margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 2px; max-width: 760px; }
    .hub-docs.hub-reading .hub-dlist { max-height: 26%; }
    .hub-latest { flex: none; max-width: 760px; }
    .hub-docs.hub-reading .hub-latest { display: none; }
    .hub-latest .hub-lh { margin: 0 0 4px; padding: 0 10px; font-size: 16px; font-weight: 600; color: var(--text-2); }
    .hub-latest .hub-lrows { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 2px; }
    .hub-lrow { display: flex; align-items: baseline; gap: 10px; width: 100%; padding: 6px 10px; border: 0; border-radius: var(--r-ctl); background: transparent; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
    .hub-lrow:hover { background: var(--raise); }
    .hub-lrow.hub-sel { background: var(--raise-2); }
    .hub-lrow:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .hub-lrow .hub-lt { flex: 1; min-width: 0; font-size: 17px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .hub-lrow .hub-lm { flex: none; font-family: var(--mono); font-size: 16px; color: var(--text-2); }
    /* a copy's line (PR, step, a long path) gives way to its title and ends in an ellipsis; many copies scroll */
    .hub-proposed .hub-lrow .hub-lm { flex: 0 1 auto; min-width: 0; max-width: 60%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .hub-proposed .hub-lrows { max-height: 40vh; overflow-y: auto; }
    .hub-ditem { display: flex; flex-direction: column; gap: 2px; width: 100%; padding: 8px 10px; border: 0; border-radius: var(--r-ctl); background: transparent; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
    .hub-ditem:hover { background: var(--raise); }
    .hub-ditem.hub-sel { background: var(--raise-2); }
    .hub-ditem:focus-visible, .hub-view button:focus-visible, .hub-dlink:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .hub-ditem .hub-dh { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .hub-ditem .hub-dt { flex: 1; min-width: 0; font-size: 17px; font-weight: 500; line-height: 1.35; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .hub-ditem .hub-src { flex: none; font-size: 16px; padding: 1px 8px; border-radius: 999px; border: 1px solid var(--hair-2); color: var(--text-2); white-space: nowrap; }
    .hub-ditem .hub-src.hub-report { border-color: var(--ring); color: var(--text); }
    .hub-ditem .hub-dm { font-family: var(--mono); font-size: 16px; color: var(--text-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .hub-ditem .hub-ds { font-size: 17px; color: var(--text-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .hub-view { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 10px; padding-top: 12px; border-top: 1px solid var(--hair-2); }
    .hub-view .hub-vt { margin: 0; font-size: 21px; font-weight: 600; line-height: 1.3; max-width: 728px; }
    .hub-view .hub-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; max-width: 728px; }
    .hub-view .hub-why { font-size: 16px; color: var(--text-2); }
    .hub-view .hub-scroll { flex: 1; min-height: 0; overflow: auto; }
    .hub-view .hub-scroll.hub-framed { overflow: hidden; display: flex; }
    .hub-view iframe { flex: 1; width: 100%; min-height: 360px; border: 1px solid var(--hair-2); border-radius: 10px; background: #fff; }
    .hub-prose { max-width: 728px; font-size: 18px; line-height: 1.55; color: var(--text); }
    .hub-prose h1, .hub-prose h2, .hub-prose h3, .hub-prose h4, .hub-prose h5, .hub-prose h6 { margin: 20px 0 8px; font-weight: 600; line-height: 1.3; }
    .hub-prose h1 { font-size: 23px; } .hub-prose h2 { font-size: 21px; } .hub-prose h3 { font-size: 19px; }
    .hub-prose h4, .hub-prose h5, .hub-prose h6 { font-size: 18px; }
    .hub-prose p, .hub-prose ul, .hub-prose ol { margin: 0 0 12px; }
    .hub-prose code { font-family: var(--mono); font-size: 16px; }
    .hub-prose pre { margin: 0 0 12px; padding: 12px 14px; background: var(--raise); border: 1px solid var(--hair-2); border-radius: 10px; font-family: var(--mono); font-size: 16px; line-height: 1.5; white-space: pre; overflow: auto; }
    .hub-dlink { padding: 0; border: 0; background: transparent; color: var(--text); font: inherit; font-size: 16px; text-align: left; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }`;
  document.head.appendChild(style);

  const root = make('div', 'hub-docs');
  // the reports written last, at the top: a new report is a click away, wherever its own date sorts it below
  const latestEl = make('section', 'hub-latest');
  latestEl.setAttribute('aria-label', 'Latest reports');
  latestEl.hidden = true;
  // reading copies of documents on a branch (propose.mjs share), above them: what waits for the owner to read
  const proposedEl = make('section', 'hub-latest hub-proposed');
  proposedEl.setAttribute('aria-label', 'Proposed');
  proposedEl.hidden = true;
  const find = make('label', 'hub-find');
  const input = make('input');
  input.type = 'search';
  input.placeholder = 'Search reports and documents';
  input.setAttribute('aria-label', 'Search reports and documents');
  find.appendChild(input);
  const note = make('p', 'hub-dnote');
  note.setAttribute('role', 'status');
  const listEl = make('ul', 'hub-dlist');
  const view = make('section', 'hub-view');
  view.setAttribute('aria-label', 'The open document');
  view.hidden = true;
  const head = make('div');
  const scroll = make('div', 'hub-scroll');
  const sealed = make('p', 'hub-dnote', 'This report runs in a sealed frame: it cannot reach the hub, and a link it follows opens inside the frame.');
  sealed.hidden = true;
  view.append(head, scroll, sealed);
  root.append(proposedEl, latestEl, find, note, listEl, view);
  body.replaceChildren(root);

  /** @type {DocListed[]} */
  let docs = [];
  let docsKey = '';
  /** @type {Map<string, string>} */
  let texts = new Map();
  let textsWanted = true, textsLoading = false, textsAt = 0;
  // a load that failed is tried again once by itself after TEXTS_RETRY; after that, when the person types again at
  // least TEXTS_RETRY after the last try, or the list changes. Never a loop of loads
  const TEXTS_RETRY = 5000;
  let textsFailed = false, textsTriedAt = 0;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let textsRetry = null;
  /** Whether the full text should be read now for the search typed. */
  const textsDue = () => !!query.trim() && (textsFailed ? Date.now() - textsTriedAt >= TEXTS_RETRY : textsWanted || Date.now() - textsAt > 60000);
  let query = '';
  /** @type {string | null} */
  let openId = null;
  let openSeq = 0;
  /** @type {HTMLElement | null} */
  let prose = null;
  let picked = ''; // the last text selected in the open document, kept for the click on Stage for Claude Code
  /** The open document's decision blocks: where each is drawn, its state as the hub said, and its text. */
  /** @type {Map<number, { wrap: HTMLElement, view: DocDecisionView, code: string }>} */
  let docBlocks = new Map();
  /** The open choices' ids when the open document was drawn: a pick or an offer reads its decisions again. */
  let choicesKey = '';

  const tz = () => (L.timeZoneOf ? L.timeZoneOf(H.payload) : 'America/Chicago');
  /** @param {DocMeta} d */
  const sourceWord = (d) => (d.source === 'report' ? 'Report' : d.source === 'shared' ? 'Proposed' : 'Project document');
  /** @param {DocMeta} d */
  const dateOf = (d) => (d.date && L.dateWords ? L.dateWords(d.date, tz()) : 'No date');
  /** @param {string} id */
  const docUrl = (id) => API + '/documents/' + encodeURIComponent(id);
  const current = () => (openId ? docs.find((d) => d.id === openId) || null : null);
  /**
   * @param {string} word
   * @param {string} cls
   * @param {() => void} onClick
   */
  const button = (word, cls, onClick) => {
    const b = make('button', cls, word);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  };

  // ---------- a report as a PDF (hub/lib/pdf.mjs) ----------
  /** Reports whose PDF is being made: a second click waits for the first. @type {Set<string>} */
  const making = new Set();
  /**
   * pdfButton(doc) -> Download PDF for an HTML report, with the line beside it that says what is happening. It asks
   * the hub (its token in the header, never the address) and saves the file under the name the hub gives.
   * @param {DocMeta} d
   * @returns {{ button: HTMLButtonElement, note: HTMLElement }}
   */
  function pdfButton(d) {
    const note = make('span', 'hub-why');
    note.setAttribute('role', 'status');
    /** @param {string} words */
    const say = (words) => { note.textContent = words; note.title = words; };
    /** @param {boolean} busy said, not disabled, so the keyboard stays on the button */
    const busyIs = (busy) => b.setAttribute('aria-disabled', String(busy));
    const b = button('Download PDF', 'btn', async () => {
      // another button for this report (the header, Details, the sheet) is making it already
      if (making.has(d.id)) { say('Already making this PDF...'); return; }
      making.add(d.id);
      busyIs(true);
      say('Making the PDF...');
      try {
        /** @type {Response | null} */
        let r = null;
        try { r = await fetch(API + '/documents/' + encodeURIComponent(d.id) + '?as=pdf', { headers: { 'x-hub-token': HUB.token } }); } catch { r = null; }
        if (!r) { say('The hub did not answer. Is it running?'); return; }
        if (!r.ok) {
          let words = '';
          try { const j = await r.json(); words = j && typeof j.error === 'string' ? j.error : ''; } catch { /* no words */ }
          say(words || `The hub could not make the PDF (${r.status}).`);
          return;
        }
        const named = /filename="([^"]+)"/.exec(String((r.headers && r.headers.get('content-disposition')) || ''));
        const url = URL.createObjectURL(await r.blob());
        const a = /** @type {HTMLAnchorElement} */ (document.createElement('a'));
        a.href = url;
        a.download = named ? named[1] : 'report.pdf';
        a.hidden = true;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        say('');
      } catch {
        say('The PDF could not be saved.');
      } finally {
        making.delete(d.id);
        busyIs(false);
      }
    });
    busyIs(false);
    return { button: b, note };
  }
  L.pdfButton = pdfButton;

  // ---------- shared copies ----------
  /** @param {DocMeta} d @returns {string} */
  const shareLine = (d) => {
    const sh = d.share;
    if (!sh) return '';
    const when = typeof sh.at === 'string' && sh.at ? (L.dateWords ? L.dateWords(sh.at, tz()) : sh.at.slice(0, 10)) : '';
    return [`PR ${sh.number}`, ...(sh.step ? [sh.step] : []), sh.source, ...(when ? [`shared ${when}`] : [])].join(' · ');
  };
  /** The pull request's page on GitHub, for a repository named owner/name; null otherwise. @param {DocMeta} d */
  const shareUrl = (d) => {
    const sh = d.share;
    return sh && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(sh.repo) && Number.isInteger(sh.number) ? `https://github.com/${sh.repo}/pull/${sh.number}` : null;
  };
  /** Every shared copy, the one shared last first. */
  function drawProposed() {
    const when = (/** @type {DocMeta} */ d) => (d.share && typeof d.share.at === 'string' ? d.share.at : '');
    const copies = docs.filter((d) => d.source === 'shared' && d.share).sort((a, b) => (when(a) === when(b) ? 0 : when(a) < when(b) ? 1 : -1));
    proposedEl.hidden = !copies.length;
    if (!copies.length) { proposedEl.replaceChildren(); return; }
    const rows = make('ol', 'hub-lrows');
    rows.replaceChildren(...copies.map((d) => {
      const b = make('button', 'hub-lrow' + (d.id === openId ? ' hub-sel' : ''));
      b.type = 'button';
      Object.assign(b.dataset, { hubKind: 'file', hubId: String(d.path || d.file), hubLabel: d.title });
      b.dataset.proposed = d.id;
      b.setAttribute('aria-pressed', String(d.id === openId));
      b.append(make('span', 'hub-lt', d.title), make('span', 'hub-lm', shareLine(d)));
      b.addEventListener('click', () => { if (d.id === openId) closeDoc(); else openDoc(d.id); });
      const li = make('li');
      li.appendChild(b);
      return li;
    }));
    proposedEl.replaceChildren(make('h3', 'hub-lh', 'Proposed'), rows);
  }

  // ---------- the latest reports ----------
  const LATEST = 5;
  /** The five reports whose files were written last, newest first (the payload's `added`). */
  function drawLatest() {
    const when = (/** @type {DocMeta} */ d) => (typeof d.added === 'string' ? d.added : '');
    const newest = docs.filter((d) => d.source === 'report').sort((a, b) => (when(a) === when(b) ? 0 : when(a) < when(b) ? 1 : -1)).slice(0, LATEST);
    latestEl.hidden = !newest.length;
    if (!newest.length) { latestEl.replaceChildren(); return; }
    const rows = make('ol', 'hub-lrows');
    rows.replaceChildren(...newest.map((d) => {
      const b = make('button', 'hub-lrow' + (d.id === openId ? ' hub-sel' : ''));
      b.type = 'button';
      // the whole document, staged by its path (ui/77), as in the list below
      Object.assign(b.dataset, { hubKind: 'file', hubId: String(d.path || d.file), hubLabel: d.title });
      b.dataset.latest = d.id;
      b.setAttribute('aria-pressed', String(d.id === openId));
      // the time its file was written, which is what the list goes by (its own date may be older)
      const written = L.dateWords ? L.dateWords(d.added, tz()) : '';
      b.append(make('span', 'hub-lt', d.title), make('span', 'hub-lm', written ? `Written ${written}` : dateOf(d)));
      b.addEventListener('click', () => { if (d.id === openId) closeDoc(); else openDoc(d.id); });
      const li = make('li');
      li.appendChild(b);
      return li;
    }));
    latestEl.replaceChildren(make('h3', 'hub-lh', 'Latest reports'), rows);
  }

  // ---------- the list ----------
  function drawList() {
    drawProposed();
    drawLatest();
    const withText = docs.map((d) => ({ ...d, text: texts.get(d.id) || '' }));
    const shown = searchDocs(withText, query);
    listEl.replaceChildren(...shown.map((d) => {
      const li = make('li');
      const b = make('button', 'hub-ditem' + (d.id === openId ? ' hub-sel' : ''));
      // the whole document, staged by its path (ui/77)
      Object.assign(b.dataset, { hubKind: 'file', hubId: String(d.path || d.file), hubLabel: d.title });
      b.type = 'button';
      b.dataset.doc = d.id;
      b.setAttribute('aria-pressed', String(d.id === openId));
      const top = make('span', 'hub-dh');
      top.append(make('span', 'hub-dt', d.title), make('span', 'hub-src' + (d.source === 'report' ? ' hub-report' : ''), sourceWord(d)));
      b.append(top, make('span', 'hub-dm', `${dateOf(d)}  ${d.file}`));
      if (d.summary) b.appendChild(make('span', 'hub-ds', d.summary));
      b.addEventListener('click', () => { if (d.id === openId) closeDoc(); else openDoc(d.id); });
      li.appendChild(b);
      return li;
    }));
    const count = (/** @type {number} */ n) => `${n} ${n === 1 ? 'document' : 'documents'}`;
    if (!docs.length) note.textContent = 'No reports or documents yet. Reports are kept in the project\'s state folder (reports/); the project\'s own documents are the Markdown files in its docs/ folder.';
    else if (!query.trim()) note.textContent = count(docs.length) + ', newest first.';
    else if (textsFailed && !textsLoading) note.textContent = (shown.length ? `${shown.length} of ${count(docs.length)} have every word in the title or summary. ` : 'No title or summary has every word. ') + 'Full-text search could not load; titles and summaries still match.';
    else if (!shown.length) note.textContent = textsLoading ? 'No title or summary has every word yet; the full text is still loading.' : 'No document has every word you typed.';
    else note.textContent = `${shown.length} of ${count(docs.length)} have every word` + (textsLoading ? ' in the title or summary (the full text is still loading).' : '.');
  }

  /** @param {boolean} [again] this is the retry a failed load set itself */
  async function loadTexts(again = false) {
    if (textsLoading) return;
    textsLoading = true;
    textsWanted = false;
    textsTriedAt = Date.now();
    drawList();
    try {
      const r = await fetch(API + '/documents', { headers: { 'x-hub-token': HUB.token } });
      /** @type {unknown} */
      const out = r.ok ? await r.json() : null;
      const got = out && typeof out === 'object' ? /** @type {Partial<DocumentsAnswer>} */ (out).documents : null;
      if (Array.isArray(got)) { texts = new Map(got.filter((d) => d && typeof d.id === 'string').map((d) => [d.id, String(d.text ?? '')])); textsAt = Date.now(); textsFailed = false; }
      else { textsWanted = true; textsFailed = true; }
    } catch { textsWanted = true; textsFailed = true; }
    textsLoading = false;
    if (textsFailed && !again && !textsRetry) textsRetry = setTimeout(() => { textsRetry = null; if (textsWanted && query.trim()) loadTexts(true); }, TEXTS_RETRY);
    drawList();
  }

  input.addEventListener('input', () => {
    query = String(input.value || '');
    // the text is read when a search starts, and again when the list has changed or a minute has passed since
    if (textsDue()) loadTexts();
    drawList();
  });

  // ---------- one document ----------
  /** A passage of a listed document, by the path Claude Code opens it at (docRef): null when the document is gone. */
  /** @param {string} docId @param {string} text */
  const passageOf = (docId, text) => { const ref = L.docRef ? L.docRef(docId) : null; return ref ? { kind: /** @type {'passage'} */ ('passage'), id: ref, label: text } : null; };
  const addBtn = button('Stage for Claude Code', 'btn soft', () => {
    const doc = current();
    const t = selectedText() || picked;
    const sel = doc && doc.kind === 'md' && t ? passageOf(doc.id, t.slice(0, 2000)) : null;
    if (!sel || !L.stage) { updateAdd(); return; }
    L.stage(sel);
  });
  // pressing the button must not clear the selection it adds
  addBtn.addEventListener('mousedown', (ev) => ev.preventDefault());
  const why = make('span', 'hub-why');

  /** @returns {string} */
  function selectedText() {
    if (!prose || typeof window.getSelection !== 'function') return '';
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !prose.contains(sel.anchorNode) || !prose.contains(sel.focusNode)) return '';
    return String(sel.toString()).replace(/\s+/g, ' ').trim();
  }
  function updateAdd() {
    const doc = current();
    let reason = '';
    if (doc && doc.kind === 'html') reason = 'Passages can be added from Markdown documents only';
    // the chat takes one reference of at most 400 characters: a path that leaves no room for the passage cannot go
    else if (doc && L.refOf && !L.refOf(passageOf(doc.id, 'x'.repeat(40)))) reason = 'This file\'s path is too long to send as a passage';
    else if (!prose) reason = 'The document is still loading';
    else {
      const t = selectedText();
      if (t) picked = t;
      else if (!picked) reason = 'Select some text in the document first';
    }
    addBtn.disabled = !!reason;
    addBtn.title = reason;
    why.textContent = reason;
    why.hidden = !reason;
  }
  document.addEventListener('selectionchange', () => { if (openId) { picked = ''; updateAdd(); } });

  /**
   * A reference the document is about, as a button: a goal or step selects it, a card shows it on the map.
   * @param {string} ref
   * @returns {HTMLElement}
   */
  function aboutLink(ref) {
    const p = H.payload;
    const plan = p ? p.plan : null;
    const goal = L.itemOf(plan, 'goal', ref);
    if (goal) { const label = String(goal.title || goal.id); const b = button(`Goal: ${label}`, 'btn soft', () => H.select({ kind: 'goal', id: goal.id, label })); Object.assign(b.dataset, { hubKind: 'goal', hubId: goal.id, hubLabel: label }); return b; }
    const step = L.itemOf(plan, 'step', ref);
    if (step) { const label = String(step.title || step.id); const b = button(`Step: ${label}`, 'btn soft', () => H.select({ kind: 'step', id: step.id, label })); Object.assign(b.dataset, { hubKind: 'step', hubId: step.id, hubLabel: label }); return b; }
    const card = L.cardIdOf ? L.cardIdOf(p, ref) : null;
    if (card) return button(`Card: ${ref}`, 'btn soft', () => { if (typeof SC.reveal === 'function') SC.reveal(card); });
    return make('span', 'hub-why', `${ref}: nothing in the plan or on the map has this name`);
  }

  /** The open report's Open over the map button, drawn again with the header. @type {HTMLButtonElement | null} */
  let overBtn = null;
  /** The report that button opens. */
  let overFor = '';
  /** Details' Open over the map buttons by report, as Details drew them last. @type {Map<string, HTMLButtonElement>} */
  const detailsOver = new Map();
  /**
   * When the sheet closes (ui/79), focus goes back to the report's Open over the map button as it is now, in the
   * column or Details where it was opened. A column that is not showing gets the visible way back to it instead:
   * its rail, or on a laptop the switch's view button. With no such button: the document column's search, or the
   * Details column itself.
   * @param {'document' | 'details'} where
   * @param {string} id
   */
  const focusBack = (where, id) => {
    const way = L.wayTo ? L.wayTo(where) : null;
    if (way) { way.focus(); return; }
    const b = where === 'document' ? (overFor === id ? overBtn : null) : detailsOver.get(id);
    if (b && b.isConnected !== false) { b.focus(); return; }
    if (where === 'document') { input.focus(); return; }
    // the report has left Details since (another selection): the Details column itself, focusable but not a tab stop
    const pane = L.body ? L.body('details') : null;
    if (!pane) return;
    if (pane.getAttribute('tabindex') === null) pane.setAttribute('tabindex', '-1');
    pane.focus();
  };
  /** @param {DocMeta} doc */
  function drawHead(doc) {
    const rows = [make('h3', 'hub-vt', doc.title), make('p', 'hub-dnote', `${sourceWord(doc)}, ${dateOf(doc)}, ${doc.share ? doc.share.source : doc.file}`)];
    // a shared copy: what it is a copy of, and the pull request whose merge or close removes it
    if (doc.share) {
      const line = make('p', 'hub-dnote', `A reading copy of ${doc.share.source} on the branch of `);
      const url = shareUrl(doc);
      const words = `pull request ${doc.share.number}`;
      if (url) {
        const a = make('a', '', words);
        a.setAttribute('href', url);
        a.setAttribute('target', '_blank');
        a.setAttribute('rel', 'noopener noreferrer');
        line.appendChild(a);
      } else line.appendChild(document.createTextNode(words));
      line.appendChild(document.createTextNode('. The hub removes it when the pull request is merged or closed.'));
      rows.push(line);
    }
    const about = list(doc.about);
    if (about.length) {
      const links = make('div', 'hub-row');
      links.append(make('span', 'hub-why', 'About:'), ...about.map(aboutLink));
      rows.push(links);
    }
    const acts = make('div', 'hub-row');
    // an HTML report reads best wide: the sheet over the map (ui/79) shows it there
    overFor = doc.id;
    overBtn = doc.kind === 'html' && L.openReportSheet ? button('Open over the map', 'btn', () => { if (L.openReportSheet) L.openReportSheet(doc.id, () => focusBack('document', doc.id)); }) : null;
    const pdf = doc.kind === 'html' ? pdfButton(doc) : null;
    acts.append(...(overBtn ? [overBtn] : []), ...(pdf ? [pdf.button] : []), addBtn, button('Close', 'btn', closeDoc), why, ...(pdf ? [pdf.note] : []));
    rows.push(acts);
    head.replaceChildren(...rows);
    updateAdd();
  }

  /**
   * Lines of one Markdown block as md reads them: a line that does not start a list item, a table row or a quote
   * goes on the end of the line before it, so a paragraph wrapped over several lines stays one paragraph.
   * @param {string[]} lines
   */
  function joinLines(lines) {
    /** @type {string[]} */
    const out = [];
    for (const raw of lines) {
      const t = raw.trim();
      if (!t) { out.push(''); continue; }
      const starts = /^([-*+]|\d+\.)\s+/.test(t) || t.startsWith('|') || t.startsWith('>');
      const prev = out.length ? out[out.length - 1] : '';
      if (!starts && prev && !prev.startsWith('|')) out[out.length - 1] = prev + ' ' + t;
      else out.push(t);
    }
    return out.join('\n');
  }
  /** @type {Array<'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'>} */
  const HEADINGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];
  /**
   * renderMarkdown(text) -> the document as elements: headings and fenced code as text, every other block
   * through the viewer's md (it escapes before it formats).
   * A decision block is drawn by its state as the hub gave it (decisions): an open one as the choice's card, a
   * settled one with its ruling, any other as its text with a line saying why it is not a card.
   * @param {string} src
   * @param {DocDecisionView[]} [decisions]
   * @returns {HTMLElement}
   */
  function renderMarkdown(src, decisions) {
    const out = make('div', 'hub-prose');
    const lines = String(src).replace(/\r\n?/g, '\n').split('\n');
    /** @type {string[]} */
    let para = [];
    const flush = () => {
      if (!para.length) return;
      const html = SC.md(joinLines(para));
      para = [];
      if (!html) return;
      const block = make('div');
      block.innerHTML = html;
      out.appendChild(block);
    };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      // a fence as the hub reads one (hub/lib/decisions.mjs): up to three spaces, three or more backticks or tildes;
      // it closes on the same character, at least as many, with nothing after but spaces
      const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (fence) {
        flush();
        const at = i + 1;
        const mark = fence[1];
        /** @type {string[]} */
        const code = [];
        /** @param {string} l */
        const closes = (l) => { const m = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(l); return !!m && m[1][0] === mark[0] && m[1].length >= mark.length; };
        for (i++; i < lines.length && !closes(lines[i]); i++) code.push(lines[i]);
        // a decision block is found by the line of its fence, as the hub gave each one's state
        const view = decisions && /^decision\b/.test(fence[2].trim()) ? decisions.find((v) => v && v.line === at) : undefined;
        if (view) {
          const wrap = make('div', 'hub-docdec');
          wrap.dataset.block = String(view.block || '');
          docBlocks.set(at, { wrap, view, code: code.join('\n') });
          fillDecision(at);
          out.appendChild(wrap);
          continue;
        }
        out.appendChild(make('pre', '', code.join('\n')));
        continue;
      }
      // a heading: up to three spaces, one to six #, a space, the words (trailing spaces and # dropped by a loop)
      const hd = /^[ \t]{0,3}(#{1,6})[ \t]/.exec(line);
      if (hd) {
        flush();
        let words = line.slice(hd[0].length).trim(), end = words.length;
        while (end > 0 && (words[end - 1] === '#' || words[end - 1] === ' ' || words[end - 1] === '\t')) end--;
        words = words.slice(0, end);
        out.appendChild(make(HEADINGS[hd[1].length - 1], '', words));
        continue;
      }
      para.push(line);
    }
    flush();
    out.addEventListener('mouseup', updateAdd);
    out.addEventListener('keyup', updateAdd);
    return out;
  }

  /**
   * Draws one decision block of the open document in its place, by its state.
   * @param {number} line the line of its fence
   */
  function fillDecision(line) {
    const at = docBlocks.get(line);
    if (!at) return;
    const { wrap, view, code } = at;
    const p = H.payload;
    const card = view.choiceId ? list(p && p.choices).find((c) => c && c.id === view.choiceId) : undefined;
    if ((view.state === 'open' || view.state === 'changed') && card && L.choiceCard) {
      const el = L.choiceCard(card, { inDocument: true });
      if (el) { wrap.replaceChildren(el); return; }
    }
    /** @type {HTMLElement[]} */
    const kids = [make('pre', '', code)];
    const zone = L.timeZoneOf ? L.timeZoneOf(p) : undefined;
    if (view.state === 'settled' || view.state === 'ruled-earlier') {
      const r = view.ruling;
      const box = make('article', 'hub-appr');
      if (view.state === 'ruled-earlier') box.appendChild(make('p', 'hub-overlap', `Ruled against an earlier version of this passage${r ? ` (ruled ${L.dateWords ? L.dateWords(r.at, zone) : r.at})` : ''}.`));
      if (r) {
        box.appendChild(make('h4', '', String(r.answer || '')));
        box.appendChild(make('p', 'hub-asked', `Decided by ${String(r.by || '')}${L.dateWords && L.dateWords(r.at, zone) ? ', ' + L.dateWords(r.at, zone) : ''}`));
        if (r.note) box.appendChild(make('p', 'hub-what', `Note: ${String(r.note)}`));
      }
      kids.push(box);
    } else if (view.state === 'not-offered') kids.push(make('p', 'hub-note', 'This decision waits for its session to offer it.'));
    else if (view.state === 'malformed') kids.push(make('p', 'hub-note', `Not read as a decision: ${String(view.problem || '')}`));
    else if (view.state === 'changed') kids.push(make('p', 'hub-note', 'This passage changed after it was offered: there is no pick until the session offers it again.'));
    else kids.push(make('p', 'hub-note', 'This decision is no longer open; the document is being read again.'));
    wrap.replaceChildren(...kids);
  }

  /**
   * The open document's decision cards drawn again (the Choices column calls it after each of its draws), the
   * keyboard focus kept on its button, or given to want (a card here asked for it).
   * @param {string | null} want
   */
  L.drawDocChoices = (want) => {
    if (!docBlocks.size) return;
    const active = /** @type {HTMLElement | null} */ (document.activeElement || null);
    const keep = want || (active && active.dataset && typeof active.dataset.focus === 'string' && active.dataset.focus.startsWith('doc:') && typeof scroll.contains === 'function' && scroll.contains(active) ? active.dataset.focus : null);
    for (const [line, at] of docBlocks) if (at.view.state === 'open' || at.view.state === 'changed') fillDecision(line);
    if (!keep) return;
    /** @param {Element} el @returns {HTMLElement | null} */
    const find = (el) => {
      const h = /** @type {HTMLElement} */ (el);
      if (h.dataset && h.dataset.focus === keep) return h;
      for (const k of Array.from(el.children || [])) { const got = find(k); if (got) return got; }
      return null;
    };
    const target = find(scroll);
    if (target && typeof target.focus === 'function') { try { target.focus(); } catch { /* gone */ } }
  };

  /**
   * The open choices that came from one document, as a key: the open document is read again when they change.
   * @param {Payload | null | undefined} p
   * @param {string} id
   */
  const docChoiceKey = (p, id) => JSON.stringify(list(p && p.choices).filter((c) => c && c.source && c.source.document === id).map((c) => c.id));

  /**
   * @param {string} id
   * @param {boolean} [again] read once more where it is open (a pick or an offer changed its decisions): the place kept
   */
  async function openDoc(id, again = false) {
    const doc = docs.find((d) => d.id === id);
    if (!doc) return;
    openId = id;
    const seq = ++openSeq;
    prose = null;
    picked = '';
    docBlocks = new Map();
    view.hidden = false;
    root.classList.add('hub-reading');
    drawList();
    drawHead(doc);
    if (doc.kind === 'html') {
      // its own page, from the hub, with its scripts but no same-origin: it cannot reach the hub or this page
      // opened by its own key, which opens nothing else: never the hub's token in an address the report can read
      const frame = make('iframe');
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.setAttribute('title', doc.title);
      frame.src = docUrl(id) + '?key=' + encodeURIComponent(String(doc.key || ''));
      scroll.classList.add('hub-framed');
      scroll.replaceChildren(frame);
      sealed.hidden = false;
      updateAdd();
      return;
    }
    scroll.classList.remove('hub-framed');
    sealed.hidden = true;
    if (!again) scroll.replaceChildren(make('p', 'hub-dnote', 'Reading the document...'));
    // the choices as the read starts: if they change while it is on the way, it is read once more after
    const keyAtStart = docChoiceKey(H.payload, id);
    let problem = '';
    try {
      const r = await fetch(API + '/documents/' + encodeURIComponent(id), { headers: { 'x-hub-token': HUB.token } });
      /** @type {unknown} */
      let out = null;
      try { out = await r.json(); } catch { out = null; }
      if (seq !== openSeq) return;
      const got = out && typeof out === 'object' ? /** @type {Partial<MarkdownDocAnswer> & { error?: unknown }} */ (out) : null;
      if (r.ok && got && typeof got.markdown === 'string') {
        docBlocks = new Map();
        choicesKey = keyAtStart;
        const keepAt = again ? scroll.scrollTop : 0;
        prose = renderMarkdown(got.markdown, Array.isArray(got.decisions) ? got.decisions : undefined);
        scroll.replaceChildren(prose);
        scroll.scrollTop = keepAt;
      } else problem = String((got && got.error) || `The hub answered ${r.status}.`);
    } catch { problem = 'The hub could not be reached.'; }
    if (seq !== openSeq) return;
    if (problem) scroll.replaceChildren(make('p', 'hub-dnote', `This document could not be read: ${problem}`));
    updateAdd();
    if (!problem && docBlocks.size && docChoiceKey(H.payload, id) !== keyAtStart) openDoc(id, true);
  }

  function closeDoc() {
    overBtn = null; // the sheet's Close then gives focus to the search, not a button in the hidden view
    overFor = '';
    openId = null;
    openSeq++;
    prose = null;
    picked = '';
    view.hidden = true;
    sealed.hidden = true;
    root.classList.remove('hub-reading');
    scroll.replaceChildren();
    drawList();
  }

  /**
   * showDoc(id): the document open in the column, the column opened if it was folded.
   * @param {string} id
   */
  function showDoc(id) {
    if (L.showColumn) L.showColumn('document');
    if (openId !== id) openDoc(id);
  }

  /**
   * openDocument(id, block): the document open in the column, scrolled to one of its decision blocks when named.
   * @param {string} id
   * @param {string} [block]
   * @returns {Promise<void>}
   */
  async function openDocument(id, block) {
    if (L.showColumn) L.showColumn('document');
    if (openId !== id) await openDoc(id);
    const at = block ? [...docBlocks.values()].find((x) => x.view.block === block) : undefined;
    if (at && typeof at.wrap.scrollIntoView === 'function') at.wrap.scrollIntoView({ block: 'start' });
  }
  L.openDocument = openDocument;

  H.on('payload', (p) => {
    const next = list(p && p.documents).filter((d) => d && typeof d.id === 'string').sort(newestFirst);
    const key = JSON.stringify(next);
    const was = current();
    if (key !== docsKey) {
      docsKey = key;
      docs = next;
      textsWanted = true;
      if (textsDue()) loadTexts();
      drawList();
      const now = current();
      if (openId && !now) { closeDoc(); return; }
      // the open document changed on disk: read it again
      if (was && now && JSON.stringify(was) !== JSON.stringify(now)) { openDoc(now.id); return; }
    }
    // a pick, an offer or a withdrawal changed the open choices: the open document's decisions are read again
    if (openId && docBlocks.size && docChoiceKey(p, openId) !== choicesKey) { openDoc(openId, true); return; }
    // the plan's titles may have changed: the links follow
    const doc = current();
    if (doc) drawHead(doc);
  });

  // ---------- Details: the documents about the selected goal, step or card ----------
  /**
   * @param {unknown} itemId the map card the panel shows, when it shows one
   * @returns {PanelSection | ''}
   */
  function panelSection(itemId) {
    // Details is drawn anew: only the buttons it holds now are remembered
    detailsOver.clear();
    const sel = H.selection;
    /** @type {DocMeta[]} */
    let found;
    let always = false;
    if (sel && (sel.kind === 'goal' || sel.kind === 'step')) { found = docs.filter((d) => list(d.about).includes(sel.id)); always = true; }
    else if (typeof itemId === 'string' && itemId) found = docs.filter((d) => list(d.about).some((ref) => ref === itemId || (L.cardIdOf && L.cardIdOf(H.payload, ref) === itemId)));
    else return '';
    if (!found.length && !always) return '';
    const node = make('div', 'hub-details');
    const sec = make('div', 'sec');
    const h = make('h3', '', 'Documents');
    h.appendChild(make('span', 'c', String(found.length)));
    const ul = make('ul', 'hub-dl');
    if (!found.length) ul.appendChild(make('li', 'hub-sub', 'No report or document is about this.'));
    for (const d of found) {
      const li = make('li');
      li.append(button(d.title, 'hub-dlink', () => showDoc(d.id)), make('span', 'hub-sub', `${sourceWord(d)}, ${dateOf(d)}`));
      if (d.kind === 'html' && L.openReportSheet) {
        const over = button('Open over the map', 'btn', () => { if (L.openReportSheet) L.openReportSheet(d.id, () => focusBack('details', d.id)); });
        detailsOver.set(d.id, over);
        const pdf = pdfButton(d);
        li.append(over, pdf.button, pdf.note);
      }
      ul.appendChild(li);
    }
    sec.append(h, ul);
    node.appendChild(sec);
    return { top: true, html: '', bind: (el) => { if (el && typeof el.appendChild === 'function') el.appendChild(node); } };
  }
  SC.addPanelSection('overview', () => panelSection(null));
  SC.addPanelSection('item', panelSection);

  drawList();
})();
