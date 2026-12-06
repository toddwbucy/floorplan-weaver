// @ts-check
// The session column, for a map page opened through the hub: a chat with the project's own Claude Code session
// (hub/lib/chat.mjs runs it without a terminal). Earlier messages come from Claude Code's own conversation file,
// read by the hub (the person's messages, the replies, one line per tool), and load as the column is scrolled up;
// the turn in progress comes from the hub's stream as it is written. A permission question is a card in the chat
// with Allow, Deny (with a reason Claude Code reads) and any choice Claude Code suggests. At the bottom, chips for
// what is selected and the one input: Enter sends, Shift+Enter makes a new line, Stop ends the turn in progress.
// With Claude Code off the column says what turning it on means and offers to. Every word from the hub goes in as
// text, except the replies, which go through the viewer's md (it escapes first).
(() => {
  /** @typedef {import('../../../../hub/types.js').Payload} Payload */
  /** @typedef {import('../../../../hub/types.js').Selection} Selection */
  /** @typedef {import('../../../../hub/types.js').SelectionKind} SelectionKind */
  /** @typedef {import('../../../../hub/types.js').Entry} Entry */
  /** @typedef {import('../../../../hub/types.js').ChatState} ChatState */
  /** @typedef {import('../../../../hub/types.js').ChatMessage} ChatMessage */
  /** @typedef {import('../../../../hub/types.js').ChatQuestion} ChatQuestion */
  /** @typedef {import('../../../../hub/types.js').ChatAnswered} ChatAnswered */
  /** @typedef {import('../../../../hub/types.js').HistoryEvent} HistoryEvent */
  /** @template {object} [T={}] @typedef {import('../../../../hub/types.js').WriteResult<T>} WriteResult */
  /** @typedef {{ key: string, kind: 'entry', entry: Entry, el: HTMLElement }} EntryItem */
  /** @typedef {{ key: string, kind: 'stream', text: string, el: HTMLElement, say: HTMLElement, who: HTMLElement, name: HTMLElement }} StreamItem */
  /** @typedef {{ key: string, kind: 'question', el: HTMLElement, question: ChatQuestion }} QuestionItem */
  /** @typedef {{ key: string, kind: 'note', el: HTMLElement }} NoteItem */
  /** What the stream showed that the conversation file has not caught up with. @typedef {EntryItem | StreamItem | QuestionItem | NoteItem} LiveItem */
  const hubIn = window.FloorplanHub;
  const scIn = window.Floorplan;
  const hubConfig = window.FLOORPLAN_HUB;
  if (!hubIn || !scIn || !hubConfig || !hubIn.slots) return;
  // known to be there from here on, in the functions below too
  const H = hubIn, SC = scIn, HUB = hubConfig, slots = hubIn.slots;
  const L = H.lib;

  // ---------- a selection as a reference the session can look up (no page needed) ----------
  /**
   * @param {unknown} v
   * @param {number} n
   */
  const words = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().replace(/"/g, "'").slice(0, n);
  const MAX_REF = 400; // the longest reference the hub's chat takes (hub/lib/chat.mjs)
  const PASSAGE = 300; // the most of a passage a chip carries
  /**
   * chipText(sel) -> '[goal g2 "Plan on the map"]', '[pr <repo>#<n>]', '[passage docs/spec.md "..."]', ..., or null for a
   * kind the session does not know.
   * @param {Partial<Selection> | null} sel
   * @returns {string | null}
   */
  function chipText(sel) {
    if (!sel || typeof sel !== 'object') return null;
    const id = String(sel.id ?? '').replace(/\s+/g, ' ').trim();
    if (!id) return null;
    switch (sel.kind) {
      case 'goal': case 'step': case 'card': return `[${sel.kind} ${id} "${words(sel.label ?? id, 200)}"]`;
      case 'pr': return `[pr ${id}]`;
      case 'passage': {
        // a path the session can open (ui/76's docRef), and as much of the passage as fits in one reference; a path
        // too long to leave room for 40 characters of it is no chip at all (ui/76 says so on Add to message)
        const ref = String((L.docRef && L.docRef(id)) || id).replace(/\s+/g, ' ').trim();
        const head = `[passage ${ref} "`;
        if (head.length + 2 + 40 > MAX_REF) return null;
        return `${head}${words(sel.label, Math.min(PASSAGE, MAX_REF - head.length - 2))}"]`;
      }
      default: return null;
    }
  }
  Object.assign(L, { chipText });

  // ---------- the column ----------
  const pane = slots.session;
  const body = L.body ? L.body('session') : null;
  if (!pane || !body || !L.make) return;
  const make = L.make;
  const API = HUB.base + 'api/projects/' + encodeURIComponent(HUB.project);

  const style = make('style');
  style.textContent = `
    .hub-pb.hub-ss { padding: 0; display: flex; flex-direction: column; overflow: hidden; }
    .hub-ss-rule { flex: none; margin: 0; padding: 8px 16px; font-size: 15px; color: var(--text-2); border-bottom: 1px solid var(--hair); }
    .hub-open-win { margin-left: auto; }
    .hub-hist { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 12px 16px; display: flex; flex-direction: column; gap: 14px; }
    .hub-hist > *, .hub-live > * { flex: none; } /* a long chat scrolls; its rows never shrink to fit */
    .hub-live { display: flex; flex-direction: column; gap: 14px; }
    .hub-hist-note { margin: 0; font-size: 15px; color: var(--text-2); }
    .hub-turn { max-width: 760px; display: flex; flex-direction: column; gap: 4px; }
    .hub-turn .hub-who { display: flex; gap: 10px; align-items: baseline; font-size: 14px; color: var(--text-2); }
    .hub-turn .hub-who b { font-weight: 600; font-size: 15px; color: var(--text); }
    .hub-turn .hub-say { font-size: 18px; line-height: 1.5; overflow-wrap: anywhere; }
    .hub-turn.hub-you .hub-say { white-space: pre-wrap; background: var(--raise); border-radius: var(--r-ctl); padding: 8px 12px; }
    .hub-turn .hub-say p { margin: 0 0 8px; } .hub-turn .hub-say p:last-child { margin-bottom: 0; }
    .hub-turn .hub-say ul, .hub-turn .hub-say ol { margin: 0 0 8px; padding-left: 24px; }
    .hub-turn .hub-say code { font-family: var(--mono); font-size: 15px; background: var(--raise); border-radius: 6px; padding: 1px 5px; }
    .hub-turn.hub-streaming .hub-who span { color: var(--text-2); }
    .hub-tool { max-width: 760px; font-family: var(--mono); font-size: 14px; color: var(--text-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .hub-q { display: flex; flex-direction: column; gap: 10px; padding: 14px 16px; background: var(--raise); border: 1px solid var(--hair-2); border-radius: var(--r-panel); max-width: 760px; box-sizing: border-box; }
    .hub-q h3 { margin: 0; font-size: 18px; font-weight: 600; line-height: 1.35; }
    .hub-q .hub-q-row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .hub-q .hub-mk { display: inline-flex; align-items: center; gap: 7px; height: 28px; padding: 0 11px; border-radius: 999px; font-family: var(--mono); font-size: 14px; white-space: nowrap; background: var(--raise); color: var(--text-2); border: 1px solid var(--hair-2); box-sizing: border-box; }
    .hub-q .hub-mk.hub-hold { background: var(--warn-bg); color: var(--warn-text); border-color: transparent; }
    .hub-q .hub-mk.hub-hold::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: currentColor; flex: none; }
    .hub-q .hub-q-subject { unicode-bidi: isolate; margin: 0; font-family: var(--mono); font-size: 15px; line-height: 1.5; overflow-wrap: anywhere; background: var(--surface); border: 1px solid var(--hair); border-radius: var(--r-ctl); padding: 8px 12px; }
    .hub-q .hub-what { margin: 0; font-size: 16px; color: var(--text-2); line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
    .hub-q .hub-q-cap { margin: 0; font-size: 15px; color: var(--text-2); }
    .hub-q .hub-q-long { color: var(--warn-text); font-family: var(--sans, inherit); }
    .hub-q [hidden], .hub-tool[hidden] { display: none; }
    .hub-q .hub-q-block { margin: 0; font-family: var(--mono); font-size: 15px; line-height: 1.5; background: var(--surface); border: 1px solid var(--hair); border-radius: var(--r-ctl); padding: 8px 12px; max-height: 60vh; overflow: auto; }
    .hub-q .hub-q-line { unicode-bidi: isolate; white-space: pre-wrap; overflow-wrap: anywhere; min-height: 1.5em; }
    .hub-q .hub-q-line.hub-del { color: var(--err-text); background: var(--fail-bg, transparent); }
    .hub-q .hub-q-line.hub-add { color: var(--ok-text); background: var(--ok-bg); }
    .hub-q .hub-q-line.hub-note { color: var(--text-2); font-family: var(--sans, inherit); }
    .hub-q label { display: flex; flex-direction: column; gap: 6px; font-size: 15px; color: var(--text-2); }
    .hub-q input { height: 40px; box-sizing: border-box; padding: 0 12px; border-radius: var(--r-ctl); border: 1px solid var(--hair-2); background: var(--surface); color: var(--text); font: inherit; font-size: 17px; }
    .hub-q .hub-acts { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
    .hub-q .hub-msg { margin: 0; font-size: 15px; color: var(--err-text); }
    .hub-ss-status { flex: none; margin: 0; padding: 6px 16px 0; min-height: 22px; font-size: 15px; color: var(--text-2); }
    .hub-ss-status.hub-err { color: var(--err-text); }
    .hub-foot { flex: none; display: flex; flex-direction: column; gap: 10px; padding: 8px 16px 16px; }
    .hub-wait { margin: 0; font-size: 17px; line-height: 1.5; color: var(--text-2); max-width: 760px; }
    .hub-chips-in { display: flex; flex-wrap: wrap; gap: 6px; }
    .hub-chip { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; height: 34px; padding: 0 4px 0 12px; border-radius: 999px; background: var(--focus); border: 1px solid var(--ring); color: var(--text); font-size: 15px; white-space: nowrap; }
    .hub-chip .hub-k { color: var(--text-2); }
    .hub-chip .hub-cl { overflow: hidden; text-overflow: ellipsis; }
    .hub-chip button { width: 28px; height: 28px; flex: none; border: 0; border-radius: 999px; background: transparent; color: var(--text); font: inherit; font-size: 15px; cursor: pointer; }
    .hub-chip button:focus-visible, .hub-ask .btn:focus-visible, .hub-open-win:focus-visible, .hub-off .btn:focus-visible, .hub-q .btn:focus-visible, .hub-q input:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .hub-ask { display: flex; align-items: flex-end; gap: 8px; padding: 5px 5px 5px 18px; border-radius: 28px; background: var(--raise); border: 1px solid var(--hair-2); }
    .hub-ask textarea { flex: 1; min-width: 0; max-height: 240px; padding: 6px 0; border: 0; background: transparent; color: var(--text); font: inherit; font-size: 17px; line-height: 1.5; resize: none; outline: none; }
    .hub-ask textarea::placeholder { color: var(--text-2); }
    .hub-ask textarea:disabled { color: var(--text-2); }
    .hub-off { display: flex; flex-direction: column; gap: 12px; max-width: 720px; padding: 16px; }
    .hub-off h3 { margin: 0; font-size: 19px; font-weight: 600; }
    .hub-off p { margin: 0; font-size: 17px; line-height: 1.5; color: var(--text-2); }
    .hub-off .hub-acts { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }`;
  document.head.appendChild(style);

  /**
   * @param {string} word
   * @param {string} cls
   * @param {() => void} onClick
   */
  const button = (word, cls, onClick) => {
    const b = make('button', 'btn' + (cls ? ' ' + cls : ''), word);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  };
  /**
   * @template {object} [T={}]
   * @param {string} action
   * @param {object} data
   * @returns {Promise<WriteResult<T>>}
   */
  async function post(action, data) {
    try {
      const r = await fetch(API + '/' + action, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hub-token': HUB.token, 'x-hub-page': HUB.pageKey },
        body: JSON.stringify(data || {}),
      });
      /** @type {unknown} */
      let out = null;
      try { out = await r.json(); } catch { /* no JSON in the answer */ }
      return out && typeof out === 'object' ? /** @type {WriteResult<T>} */ (out) : { ok: false, error: `The hub answered ${r.status}.` };
    } catch { return { ok: false, error: 'The hub could not be reached.' }; }
  }
  /**
   * @param {unknown} v
   * @returns {number}
   */
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

  // ---------- the parts ----------
  const head = pane.children && pane.children[0];
  const toTerminal = button('Continue in a terminal', 'soft hub-open-win', async () => {
    toTerminal.disabled = true;
    /** @type {import('../../../../hub/types.js').WindowResult} */
    const r = await post('window', {});
    draw();
    if (!r.ok) say(r.error, true);
    else say(r.waiting ? 'The conversation moves to a terminal window when this turn ends.' : 'The conversation is open in a terminal window.');
  });
  if (head) head.appendChild(toTerminal);

  const rule = make('p', 'hub-ss-rule', 'Edits this project\'s files.');
  const hist = make('div', 'hub-hist');
  hist.setAttribute('aria-label', 'The conversation');
  hist.setAttribute('aria-live', 'polite');
  const histNote = make('p', 'hub-hist-note', 'The conversation shows here once it has started.');
  const past = make('div', 'hub-live'); // entries from the conversation file
  const live = make('div', 'hub-live'); // what the stream showed that the file has not caught up with, and questions
  hist.append(histNote, past, live);
  const status = make('p', 'hub-ss-status');
  status.setAttribute('role', 'status');
  const foot = make('div', 'hub-foot');
  const chipRow = make('div', 'hub-chips-in');
  chipRow.hidden = true;
  const wait = make('p', 'hub-wait', 'The conversation is open in a terminal window. When Claude Code ends there, it comes back here.');
  wait.hidden = true;
  const ask = make('div', 'hub-ask');
  const input = make('textarea');
  input.rows = 1;
  input.setAttribute('aria-label', 'Message Claude Code');
  input.placeholder = 'Message Claude Code';
  const sendBtn = button('Send', 'primary', () => sendMessage());
  const stopBtn = button('Stop', 'soft', () => stop());
  stopBtn.title = 'Ends what Claude Code is doing now. The conversation stays.';
  ask.append(input, sendBtn, stopBtn);
  foot.append(chipRow, wait, ask);

  const off = make('div', 'hub-off');
  const offError = make('p');
  offError.setAttribute('role', 'status');
  const enable = button('Enable Claude Code', 'primary', () => turnOn());
  const offActs = make('div', 'hub-acts');
  offActs.append(enable);
  off.append(
    make('h3', '', 'Claude Code is not enabled for this project'),
    make('p', '', 'Enabling it lets Claude Code read and change this project\'s files, from a chat in this column. What it reads is sent to Anthropic. It asks you first as its own settings say, with a card here for each question.'),
    offActs, offError,
  );

  body.classList.add('hub-ss');
  body.replaceChildren(rule, off, hist, status, foot);

  // ---------- which state the session is in ----------
  /** @type {boolean | null} */
  let enabled = null; // from the project's payload: Claude Code turned on for it
  /** @type {ChatState | null} */
  let chat = null; // the chat's state from the hub's stream: idle | working | asking | terminal | stopped
  const busy = () => chat === 'working' || chat === 'asking';
  function draw() {
    const isOff = enabled === false;
    off.hidden = !isOff;
    for (const el of [hist, foot, status]) el.hidden = isOff;
    stopBtn.hidden = !busy();
    const inTerminal = chat === 'terminal';
    wait.hidden = !inTerminal;
    input.disabled = inTerminal;
    sendBtn.disabled = inTerminal || busy();
    sendBtn.title = inTerminal ? 'The conversation is open in a terminal window.' : busy() ? 'Claude Code is still working. Wait for it, or press Stop.' : '';
    input.placeholder = chat === 'stopped' ? 'Message Claude Code (it starts when you send)' : 'Message Claude Code';
    toTerminal.disabled = isOff || inTerminal;
    toTerminal.title = isOff ? 'Enable Claude Code for this project first.' : inTerminal ? 'The conversation is already open in a terminal window.' : 'Goes on with this conversation in a terminal window. This column waits until Claude Code ends there.';
  }
  /** @param {Payload | null} p */
  function takePayload(p) {
    const a = p && p.project && p.project.assistant;
    const next = !!(a && a.enabled === true);
    if (next === enabled) return;
    enabled = next;
    if (enabled) offError.textContent = '';
    draw();
  }
  /**
   * @param {unknown} text
   * @param {boolean} [isError]
   */
  function say(text, isError) {
    status.textContent = String(text || '');
    status.classList.toggle('hub-err', !!isError);
  }

  async function turnOn() {
    enable.disabled = true;
    offError.textContent = 'Turning it on.';
    const on = await post('assistant', { enabled: true });
    enable.disabled = false;
    offError.textContent = on.ok ? 'Enabled. Claude Code starts with your first message.' : String((on.problems && on.problems.join(' ')) || on.error || 'It could not be turned on.');
  }

  // ---------- chips and the input ----------
  /** @type {Array<{ kind: SelectionKind, id: string, label: string, fromMap: boolean }>} */
  let chips = []; // [{ kind, id, label, fromMap }]
  /** @type {Record<string, string>} */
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
  /**
   * @param {Selection} sel
   * @param {boolean} fromMap
   */
  function addChip(sel, fromMap) {
    if (!chipText(sel)) return;
    if (fromMap) chips = chips.filter((c) => !c.fromMap);
    // two passages of one document are two chips; anything else is one chip per id
    if (chips.some((c) => c.kind === sel.kind && c.id === sel.id && (sel.kind !== 'passage' || c.label === String(sel.label ?? sel.id)))) { drawChips(); return; }
    chips.push({ kind: sel.kind, id: String(sel.id), label: String(sel.label ?? sel.id), fromMap: !!fromMap });
    drawChips();
  }
  H.on('select', (sel) => { if (sel) addChip(sel, false); });
  // a card chosen on the map: its reference as the plan writes it (a route as METHOD /path, a file by its path)
  /**
   * @param {string} id
   * @returns {{ id: string, label: string } | null}
   */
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
  /** @type {string | null | undefined} */
  let mapSel;
  let seenPanel = false;
  SC.on('panel', (p) => {
    const sel = p && typeof p.selected === 'string' ? p.selected : null;
    // the first panel is the page opening (perhaps on a shared link): not a choice made now
    if (!seenPanel) { seenPanel = true; mapSel = sel; return; }
    if (sel === mapSel) return;
    mapSel = sel;
    const ref = sel ? cardRef(sel) : null;
    if (ref) addChip({ kind: 'card', id: ref.id, label: ref.label }, true);
  });

  let sending = false;
  async function sendMessage() {
    const msg = String(input.value || '');
    const refs = chips.map(chipText).filter(Boolean);
    if ((!msg.trim() && !refs.length) || sending || enabled === false) return;
    if (chat === 'terminal') { say('The conversation is open in a terminal window. When Claude Code ends there, it comes back here.'); return; }
    if (busy()) { say('Claude Code is still working on the last message. Wait for it, or press Stop.'); return; }
    const sentChips = chips;
    input.value = '';
    grow();
    chips = [];
    drawChips();
    sending = true;
    const r = await post('chat/send', { text: msg, refs });
    sending = false;
    if (r.ok) { say(''); return; }
    say(r.error || 'The message was not sent.', true);
    // nothing lost: the message and its chips come back (with any typed or chosen since, after it)
    input.value = input.value ? msg + '\n\n' + input.value : msg;
    grow();
    chips = [...sentChips, ...chips.filter((c) => !sentChips.some((x) => x.kind === c.kind && x.id === c.id))];
    drawChips();
  }
  function grow() {
    input.style.height = 'auto';
    const h = num(input.scrollHeight);
    if (h) input.style.height = Math.min(240, h) + 'px';
  }
  input.addEventListener('input', grow);

  // An unsent message across the empty page's switch to the map page: its text and chips are kept in this tab's
  // storage for the project just before the reload, and put back once when the next page opens.
  const DRAFT_KEY = 'floorplan-hub-draft:' + HUB.project;
  H.on('leaving', () => {
    const text = String(input.value || '');
    if (!text && !chips.length) return;
    try { window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ text, chips })); } catch { /* no storage here: the reload goes on */ }
  });
  (() => {
    /** @type {string | null} */
    let saved = null;
    try { saved = window.sessionStorage.getItem(DRAFT_KEY); if (saved !== null) window.sessionStorage.removeItem(DRAFT_KEY); } catch { return; }
    if (!saved) return;
    /** @type {unknown} */
    let read;
    try { read = JSON.parse(saved); } catch { return; }
    if (!read || typeof read !== 'object') return;
    // kept by this page's own code, but read back like anything stored: each field checked
    const draft = /** @type {{ text?: unknown, chips?: unknown }} */ (read);
    if (typeof draft.text === 'string' && draft.text) { input.value = input.value ? draft.text + '\n\n' + input.value : draft.text; grow(); }
    for (const c of Array.isArray(draft.chips) ? draft.chips : []) {
      if (!c || typeof c !== 'object') continue;
      const chip = /** @type {{ kind?: unknown, id?: unknown, label?: unknown, fromMap?: unknown }} */ (c);
      if (typeof chip.kind !== 'string' || typeof chip.id !== 'string') continue;
      addChip({ kind: /** @type {SelectionKind} */ (chip.kind), id: chip.id, label: String(chip.label ?? chip.id) }, chip.fromMap === true);
    }
  })();
  input.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' || ev.shiftKey || ev.isComposing) return;
    ev.preventDefault();
    sendMessage();
  });

  async function stop() {
    if (!busy()) return;
    stopBtn.disabled = true;
    const r = await post('chat/stop', {});
    stopBtn.disabled = false;
    say(r.ok ? 'Stopping.' : r.error, !r.ok);
  }

  // ---------- the conversation ----------
  /** @type {Entry[]} */
  let entries = [];
  let more = false, loading = false;
  let stick = true; // at the bottom: new entries keep it there
  const timeZone = () => (L.timeZoneOf ? L.timeZoneOf(H.payload) : undefined);
  /**
   * @param {unknown} at
   * @returns {string}
   */
  function when(at) {
    const d = new Date(/** @type {string} */ (at)); // anything that is not a string is refused just below
    if (typeof at !== 'string' || Number.isNaN(d.getTime())) return '';
    const date = L.dateWords ? L.dateWords(at, timeZone()) : d.toISOString().slice(0, 10);
    let time = '';
    try { time = new Intl.DateTimeFormat('en-GB', { timeZone: timeZone(), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d); } catch { time = d.toISOString().slice(11, 16); }
    return `${date}, ${time}`;
  }
  // the conversation file has a tool's line as soon as Claude Code means to use it; one that asked is held back
  // until Allow, and stays out after Deny
  /** @type {Set<string>} */
  const heldTools = new Set();
  /** @type {Map<string, HTMLElement>} */
  const toolEls = new Map(); // entry id -> its line
  /**
   * @param {string} id
   * @param {boolean} on
   */
  function holdTool(id, on) {
    if (on) heldTools.add(id); else heldTools.delete(id);
    const el = toolEls.get(id);
    if (el) el.hidden = !!on;
  }
  /**
   * @param {Entry} e
   * @returns {HTMLElement}
   */
  function entryEl(e) {
    if (e.who === 'tool') {
      const el = make('div', 'hub-tool', String(e.text));
      toolEls.set(e.id, el);
      el.hidden = heldTools.has(e.id);
      return el;
    }
    const el = make('div', 'hub-turn ' + (e.who === 'you' ? 'hub-you' : 'hub-claude'));
    const who = make('div', 'hub-who');
    who.append(make('b', '', e.who === 'you' ? 'You' : 'Claude Code'), make('span', 'hub-at', when(e.at)));
    let said;
    if (e.who === 'you') said = make('div', 'hub-say', String(e.text));
    else { said = make('div', 'hub-say'); said.innerHTML = SC.md(String(e.text)); }
    el.append(who, said);
    return el;
  }
  const atBottom = () => num(hist.scrollHeight) - num(hist.scrollTop) - num(hist.clientHeight) < 40;
  const toBottom = () => { hist.scrollTop = num(hist.scrollHeight); stick = true; };
  /** @param {() => void} fn */
  const follow = (fn) => { const keep = stick || atBottom(); fn(); if (keep) toBottom(); };
  // with no room to scroll up, earlier entries load by themselves until there is
  const fillUp = () => { if (more && !loading && num(hist.scrollHeight) - num(hist.clientHeight) < 120) loadEarlier(); };
  function noteText() {
    if (!entries.length) return 'The conversation shows here once it has started.';
    if (loading) return 'Loading earlier messages.';
    return more ? 'Earlier messages load as you scroll up.' : 'The start of the conversation.';
  }

  // what the stream showed: [{ key, kind: 'entry' | 'stream' | 'question' | 'note', entry?, text?, el }]
  /** @type {LiveItem[]} */
  let shown = [];
  /** @param {unknown} s */
  const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
  /** @param {LiveItem} item */
  function addLive(item) {
    follow(() => { shown.push(item); live.appendChild(item.el); });
  }
  /** @param {LiveItem} item */
  function dropLive(item) {
    shown = shown.filter((x) => x !== item);
    live.replaceChildren(...shown.map((x) => x.el));
  }
  /** @param {string} id */
  const known = (id) => entries.some((e) => e.id === id) || shown.some((x) => x.kind === 'entry' && x.entry && x.entry.id === id);

  // the conversation file caught up: what it now has leaves the stream's part, so nothing shows twice
  /** @param {Entry[]} list */
  function caughtUp(list) {
    let changed = false;
    for (const h of list) {
      const same = shown.find((x) => (x.kind === 'entry' && (x.entry.id === h.id || (x.entry.who === h.who && norm(x.entry.text) === norm(h.text))))
        || (x.kind === 'stream' && h.who === 'claude' && norm(x.text) === norm(h.text)));
      if (same) { shown = shown.filter((x) => x !== same); changed = true; }
    }
    if (changed) live.replaceChildren(...shown.map((x) => x.el));
  }

  let resets = 0; // how many times the history was read afresh, so a page asked before one is dropped
  /** @param {HistoryEvent} data */
  function takeHistory(data) {
    const list = Array.isArray(data && data.entries) ? data.entries.filter((e) => e && typeof e.id === 'string') : [];
    if (data && data.reset) {
      resets += 1;
      entries = list;
      more = !!data.more;
      histNote.textContent = noteText();
      past.replaceChildren(...entries.map(entryEl));
      caughtUp(list);
      toBottom();
      fillUp();
      return;
    }
    const ids = new Set(entries.map((e) => e.id));
    const fresh = list.filter((e) => !ids.has(e.id));
    if (!fresh.length) return;
    follow(() => {
      entries.push(...fresh);
      histNote.textContent = noteText();
      past.append(...fresh.map(entryEl));
      caughtUp(fresh);
    });
  }
  async function loadEarlier() {
    if (loading || !more || !entries.length) return;
    loading = true;
    histNote.textContent = noteText();
    /** @type {import('../../../../hub/types.js').HistoryAnswer | null} */
    let out = null;
    const cursor = entries[0].id;
    const asked = resets;
    try {
      const r = await fetch(API + '/history?before=' + encodeURIComponent(cursor), { headers: { 'x-hub-token': HUB.token } });
      out = r.ok ? await r.json() : null;
    } catch { out = null; }
    loading = false;
    // the history was read afresh meanwhile (even one that kept the same first entry): this page belongs to the
    // old list
    if (resets !== asked || !entries.length || entries[0].id !== cursor) { histNote.textContent = noteText(); fillUp(); return; }
    if (!out || !Array.isArray(out.entries)) { histNote.textContent = 'Earlier messages could not be loaded. Scroll up to try again.'; return; }
    const ids = new Set(entries.map((e) => e.id));
    const older = out.entries.filter((e) => e && typeof e.id === 'string' && !ids.has(e.id));
    more = !!out.more && older.length > 0;
    const before = num(hist.scrollHeight);
    entries = [...older, ...entries];
    histNote.textContent = noteText();
    const els = older.map(entryEl);
    const first = past.children && past.children[0];
    if (first && typeof past.insertBefore === 'function') for (const el of els) past.insertBefore(el, first);
    else past.replaceChildren(...entries.map(entryEl));
    hist.scrollTop = num(hist.scrollTop) + num(hist.scrollHeight) - before; // the same messages stay in view
    fillUp();
  }
  hist.addEventListener('scroll', () => {
    stick = atBottom();
    if (num(hist.scrollTop) < 120) loadEarlier();
  });

  // ---------- the turn in progress ----------
  /** @type {Set<StreamItem>} */
  const pending = new Set(); // streamed replies to draw on the next frame
  /** @type {number | null} */
  let frame = null;
  function drawStreams() {
    frame = null;
    follow(() => { for (const item of pending) item.say.innerHTML = SC.md(item.text); });
    pending.clear();
  }
  /**
   * @param {string} id
   * @param {string} delta
   * @param {boolean} whole
   */
  function streamed(id, delta, whole) {
    let item = shown.find(/** @returns {x is StreamItem} */ (x) => x.kind === 'stream' && x.key === id);
    if (!item) {
      const el = make('div', 'hub-turn hub-claude hub-streaming');
      const who = make('div', 'hub-who');
      const name = make('b', '', 'Claude Code');
      who.append(name, make('span', '', 'writing'));
      const said = make('div', 'hub-say');
      el.append(who, said);
      /** @type {StreamItem} */
      const made = { key: id, kind: 'stream', text: '', el, say: said, who, name };
      item = made;
      addLive(made);
    }
    item.text = whole ? delta : item.text + delta;
    pending.add(item);
    if (!frame) frame = window.requestAnimationFrame(drawStreams);
  }
  /** @param {ChatMessage} e */
  function finished(e) {
    if (e.replaces) {
      const s = shown.find(/** @returns {x is StreamItem} */ (x) => x.kind === 'stream' && x.key === e.replaces);
      if (s) { pending.delete(s); dropLive(s); }
    }
    const entry = e.entry;
    if (!entry || typeof entry.id !== 'string' || !['you', 'claude', 'tool'].includes(entry.who) || known(entry.id)) return;
    addLive({ key: entry.id, kind: 'entry', entry, el: entryEl(entry) });
  }

  // Every word on a permission card is shown as it really is: a character that is invisible, or that reorders the
  // text around it (a right-to-left override), shows as a [U+202E] marker, so the card cannot read differently from
  // what Allow sends. Allow sends the input the hub holds, never these words.
  /** @param {unknown} v */
  const plainly = (v) => SC.revealHidden(v);
  // Claude Code's own question and plan tools want their answer inside the input, which Allow sends unchanged
  const ANSWER_BY_REASON = ['AskUserQuestion', 'ExitPlanMode'];
  // a line longer than this says how long it is, so text pushed out of view by padding is not missed
  const LONG_LINE = 2000;

  // a permission question: a card in the chat, in the Approvals card's style
  /** @param {ChatQuestion} q */
  function questionCard(q) {
    if (shown.some((x) => x.kind === 'question' && x.key === q.requestId)) return;
    if (typeof q.toolEntry === 'string') holdTool(q.toolEntry, true);
    const card = make('article', 'hub-q');
    card.dataset.request = q.requestId;
    const top = make('div', 'hub-q-row');
    top.append(make('span', 'hub-mk', 'permission'), make('span', 'hub-mk hub-hold', 'waiting on you'));
    const shownName = String(q.tool || 'a tool');
    const ownName = typeof q.toolName === 'string' && q.toolName && q.toolName !== shownName ? q.toolName : '';
    card.append(top, make('h3', '', plainly(`Claude Code asks to use ${shownName}${ownName ? ` (its tool name is ${ownName})` : ''}`)));
    if (ANSWER_BY_REASON.includes(String(q.toolName || q.tool))) card.append(make('p', 'hub-what', 'Answer this one with Deny and type your answer as the reason.'));
    card.append(...requestParts(q));
    const label = make('label', '', 'Reason, if you deny it (Claude Code reads it)');
    const reason = make('input');
    reason.type = 'text';
    reason.setAttribute('maxlength', '2000');
    label.appendChild(reason);
    const acts = make('div', 'hub-acts');
    const error = make('p', 'hub-msg');
    error.hidden = true;
    /** @type {HTMLButtonElement[]} */
    const btns = [];
    /** @param {object} data */
    const answer = async (data) => {
      for (const b of btns) b.disabled = true;
      const r = await post('chat/answer', { requestId: q.requestId, ...data });
      if (r.ok) return; // the card leaves when the hub says the question is answered
      for (const b of btns) b.disabled = false;
      error.textContent = String(r.error || 'The answer was not taken.');
      error.hidden = false;
    };
    btns.push(button('Allow', 'primary', () => answer({ behavior: 'allow' })));
    for (const s of Array.isArray(q.suggestions) ? q.suggestions : []) {
      if (s && typeof s.id === 'string') btns.push(button(plainly(s.label || 'Allow, as Claude Code suggests'), 'soft', () => answer({ behavior: 'allow', suggestion: s.id })));
    }
    btns.push(button('Deny', 'soft', () => answer({ behavior: 'deny', ...(reason.value.trim() ? { message: reason.value.trim() } : {}) })));
    acts.append(...btns);
    card.append(label, acts, error);
    addLive({ key: q.requestId, kind: 'question', el: card, question: q });
  }
  // All that Allow approves, as the hub sent it: never cut. A long one starts folded, with its count and a button
  // that says how many lines it holds.
  const FOLD_OVER = 30;
  const FOLD_TO = 20;
  // Each caption names the input's own key, so every key Allow sends is on the card.
  /** @type {Record<string, string>} */
  const DETAIL_CAP = {
    command: 'The command it runs (command)',
    content: 'What it writes (content)',
    new_source: "The cell's new source (new_source)",
    'old_string/new_string': 'The change: lines with - are old_string, taken out; lines with + are new_string, put in',
    edits: 'The changes (edits): lines with - are old_string, taken out; lines with + are new_string, put in',
  };
  /** @type {Record<string, string>} */
  const SUBJECT_CAP = { file_path: 'The file (file_path)', notebook_path: 'The notebook (notebook_path)', path: 'The folder or file (path)', url: 'The address (url)', pattern: 'The pattern (pattern)' };
  // a captioned block of lines; a long one folds, with its count and a button that says how many lines it holds
  /**
   * @param {string} caption
   * @param {unknown} text
   * @param {string} kind
   * @returns {HTMLElement[]}
   */
  function textBlock(caption, text, kind) {
    const lines = String(text).split('\n');
    const block = make('div', 'hub-q-block');
    /** @param {string} l */
    const one = (l) => {
      if (kind !== 'diff') return make('div', 'hub-q-line', plainly(l));
      if (l.startsWith('@ ')) return make('div', 'hub-q-line hub-note', plainly(l.slice(2)));
      return make('div', 'hub-q-line' + (l.startsWith('- ') ? ' hub-del' : l.startsWith('+ ') ? ' hub-add' : ''), plainly(l));
    };
    /**
     * @param {string} l
     * @param {number} i
     * @returns {HTMLElement[]}
     */
    const lineEls = (l, i) => (l.length > LONG_LINE ? [make('div', 'hub-q-line hub-q-long', `Line ${i + 1} is ${l.length} characters long.`), one(l)] : [one(l)]);
    /** @param {number} n */
    const fill = (n) => block.replaceChildren(...lines.slice(0, n).flatMap(lineEls));
    /** @type {HTMLElement[]} */
    const out = [make('p', 'hub-q-cap', caption), block];
    if (lines.length > FOLD_OVER) {
      fill(FOLD_TO);
      const count = make('p', 'hub-q-cap', `Showing the first ${FOLD_TO} of ${lines.length} lines.`);
      const more = button(`Show all ${lines.length} lines`, 'soft', () => {
        fill(lines.length);
        count.hidden = true;
        more.hidden = true;
      });
      const row = make('div', 'hub-acts');
      row.append(count, more);
      out.push(row);
    } else fill(lines.length);
    return out;
  }
  // all of the request as Allow sends it: the subject, the input's description, the detail and every other key
  /**
   * @param {ChatQuestion} q
   * @returns {HTMLElement[]}
   */
  function requestParts(q) {
    /** @type {HTMLElement[]} */
    const out = [];
    if (typeof q.subject === 'string' && q.subject) {
      out.push(make('p', 'hub-q-cap', plainly(SUBJECT_CAP[String(q.subjectKey)] || `The subject (${String(q.subjectKey || '')})`)), make('p', 'hub-q-subject', plainly(q.subject)));
    }
    if (typeof q.description === 'string' && q.description && q.description !== q.said) out.push(make('p', 'hub-what', plainly(q.description)));
    if (typeof q.said === 'string') out.push(...textBlock('What it says it does (description)', q.said, 'text'));
    if (q.detail && typeof q.detail.text === 'string') out.push(...textBlock(plainly(DETAIL_CAP[q.detail.field] || `What it sends (${String(q.detail.field || '')})`), q.detail.text, q.detail.kind));
    if (typeof q.other === 'string') out.push(...textBlock('Other settings', q.other, 'json'));
    return out;
  }

  // After Allow the "Used" line follows; after Deny a note says what was denied.
  /** @param {ChatAnswered} e */
  function answered(e) {
    const item = shown.find(/** @returns {x is QuestionItem} */ (x) => x.kind === 'question' && x.key === e.requestId);
    if (!item) return;
    dropLive(item);
    if (e.behavior === 'allow' && typeof item.question.toolEntry === 'string') holdTool(item.question.toolEntry, false);
    if (e.behavior === 'deny') {
      const q = item.question;
      const lines = q.detail && typeof q.detail.text === 'string' ? q.detail.text.split('\n') : [''];
      const what = q.subject || (lines[0] + (lines.length > 1 ? ` (and ${lines.length - 1} more lines)` : ''));
      addLive({ key: 'a:' + e.requestId, kind: 'note', el: make('div', 'hub-tool', plainly(`Denied: ${q.tool}${what ? ' ' + what : ''}`)) });
    }
  }
  // a reply being written stops being written when the turn ends, or Claude Code stops: what it wrote stays
  function endStreams() {
    if (frame) { window.cancelAnimationFrame(frame); drawStreams(); }
    for (const item of shown.filter(/** @returns {x is StreamItem} */ (x) => x.kind === 'stream' && x.el.classList.contains('hub-streaming'))) {
      item.el.classList.remove('hub-streaming');
      item.who.replaceChildren(item.name);
      item.say.innerHTML = SC.md(item.text);
    }
  }
  /** @type {(v: unknown) => v is ChatState} */
  const isChatState = (v) => typeof v === 'string' && ['idle', 'working', 'asking', 'terminal', 'stopped'].includes(v);
  /** @param {unknown} state */
  function setChat(state) {
    if (!isChatState(state)) return;
    chat = state;
    if (state !== 'working' && state !== 'asking') endStreams();
    // no process, no questions: what was open is dropped
    if (state === 'stopped' || state === 'terminal') for (const item of shown.filter((x) => x.kind === 'question')) dropLive(item);
    draw();
  }

  // ---------- the hub's stream ----------
  H.on('payload', takePayload);
  if (H.payload) takePayload(H.payload);
  H.on('history', takeHistory);
  H.on('chat', (e) => {
    if (!e || typeof e.kind !== 'string') return;
    switch (e.kind) {
      case 'state': setChat(e.state); break;
      case 'text': if (typeof e.id === 'string' && typeof e.delta === 'string') streamed(e.id, e.delta, e.whole === true); break;
      case 'message': finished(e); break;
      case 'tool': if (typeof e.id === 'string' && !known(e.id)) {
        /** @type {Entry} */
        const entry = { id: e.id, at: new Date().toISOString(), who: 'tool', text: `Used ${String(e.name || 'a tool')}` + (e.subject ? `: ${String(e.subject)}` : '') };
        addLive({ key: e.id, kind: 'entry', entry, el: entryEl(entry) });
      } break;
      case 'question': if (typeof e.requestId === 'string') questionCard(e); break;
      case 'answered': answered(e); break;
      case 'problem': say(e.text, true); break;
      default: break;
    }
  });
  draw();
  say('Connecting to the session.');
  H.on('chat', (e) => { if (e && e.kind === 'state' && status.textContent === 'Connecting to the session.') say(''); });
})();
