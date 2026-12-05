// The session column, for a map page opened through the hub: a chat with the project's own Claude Code session
// (hub/lib/chat.mjs runs it without a terminal). Earlier messages come from Claude Code's own conversation file,
// read by the hub (the person's messages, the replies, one line per tool), and load as the column is scrolled up;
// the turn in progress comes from the hub's stream as it is written. A permission question is a card in the chat
// with Allow, Deny (with a reason Claude Code reads) and any choice Claude Code suggests. At the bottom, chips for
// what is selected and the one input: Enter sends, Shift+Enter makes a new line, Stop ends the turn in progress.
// With Claude Code off the column says what turning it on means and offers to. Every word from the hub goes in as
// text, except the replies, which go through the viewer's md (it escapes first).
(() => {
  const H = window.FloorplanHub;
  const SC = window.Floorplan;
  const HUB = window.FLOORPLAN_HUB;
  if (!H || !SC || !HUB || !H.slots) return;
  const L = H.lib;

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
  Object.assign(L, { chipText });

  // ---------- the column ----------
  const pane = H.slots.session;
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
    .hub-q .hub-q-subject { margin: 0; font-family: var(--mono); font-size: 15px; line-height: 1.5; overflow-wrap: anywhere; background: var(--surface); border: 1px solid var(--hair); border-radius: var(--r-ctl); padding: 8px 12px; }
    .hub-q .hub-what { margin: 0; font-size: 16px; color: var(--text-2); line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
    .hub-q .hub-q-cap { margin: 0; font-size: 15px; color: var(--text-2); }
    .hub-q [hidden], .hub-tool[hidden] { display: none; }
    .hub-q .hub-q-block { margin: 0; font-family: var(--mono); font-size: 15px; line-height: 1.5; background: var(--surface); border: 1px solid var(--hair); border-radius: var(--r-ctl); padding: 8px 12px; max-height: 60vh; overflow: auto; }
    .hub-q .hub-q-line { white-space: pre-wrap; overflow-wrap: anywhere; min-height: 1.5em; }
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
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

  // ---------- the parts ----------
  const head = pane.children && pane.children[0];
  const toTerminal = button('Continue in a terminal', 'soft hub-open-win', async () => {
    toTerminal.disabled = true;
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
  let enabled = null; // from the project's payload: Claude Code turned on for it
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
  function takePayload(p) {
    const a = p && p.project && p.project.assistant;
    const next = !!(a && a.enabled === true);
    if (next === enabled) return;
    enabled = next;
    if (enabled) offError.textContent = '';
    draw();
  }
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
    // nothing lost: the message and its chips come back (with any chosen since)
    if (!input.value) { input.value = msg; grow(); }
    chips = [...sentChips, ...chips.filter((c) => !sentChips.some((x) => x.kind === c.kind && x.id === c.id))];
    drawChips();
  }
  function grow() {
    input.style.height = 'auto';
    const h = num(input.scrollHeight);
    if (h) input.style.height = Math.min(240, h) + 'px';
  }
  input.addEventListener('input', grow);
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
  let entries = [], more = false, loading = false;
  let stick = true; // at the bottom: new entries keep it there
  const timeZone = () => (L.timeZoneOf ? L.timeZoneOf(H.payload) : undefined);
  function when(at) {
    const d = new Date(at);
    if (typeof at !== 'string' || Number.isNaN(d.getTime())) return '';
    const date = L.dateWords ? L.dateWords(at, timeZone()) : d.toISOString().slice(0, 10);
    let time = '';
    try { time = new Intl.DateTimeFormat('en-GB', { timeZone: timeZone(), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d); } catch { time = d.toISOString().slice(11, 16); }
    return `${date}, ${time}`;
  }
  // the conversation file has a tool's line as soon as Claude Code means to use it; one that asked is held back
  // until Allow, and stays out after Deny
  const heldTools = new Set();
  const toolEls = new Map(); // entry id -> its line
  function holdTool(id, on) {
    if (on) heldTools.add(id); else heldTools.delete(id);
    const el = toolEls.get(id);
    if (el) el.hidden = !!on;
  }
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
  const follow = (fn) => { const keep = stick || atBottom(); fn(); if (keep) toBottom(); };
  // with no room to scroll up, earlier entries load by themselves until there is
  const fillUp = () => { if (more && !loading && num(hist.scrollHeight) - num(hist.clientHeight) < 120) loadEarlier(); };
  function noteText() {
    if (!entries.length) return 'The conversation shows here once it has started.';
    if (loading) return 'Loading earlier messages.';
    return more ? 'Earlier messages load as you scroll up.' : 'The start of the conversation.';
  }

  // what the stream showed: [{ key, kind: 'entry' | 'stream' | 'question' | 'note', entry?, text?, el }]
  let shown = [];
  const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
  function addLive(item) {
    follow(() => { shown.push(item); live.appendChild(item.el); });
  }
  function dropLive(item) {
    shown = shown.filter((x) => x !== item);
    live.replaceChildren(...shown.map((x) => x.el));
  }
  const known = (id) => entries.some((e) => e.id === id) || shown.some((x) => x.entry && x.entry.id === id);

  // the conversation file caught up: what it now has leaves the stream's part, so nothing shows twice
  function caughtUp(list) {
    let changed = false;
    for (const h of list) {
      const same = shown.find((x) => (x.kind === 'entry' && (x.entry.id === h.id || (x.entry.who === h.who && norm(x.entry.text) === norm(h.text))))
        || (x.kind === 'stream' && h.who === 'claude' && norm(x.text) === norm(h.text)));
      if (same) { shown = shown.filter((x) => x !== same); changed = true; }
    }
    if (changed) live.replaceChildren(...shown.map((x) => x.el));
  }

  function takeHistory(data) {
    const list = Array.isArray(data && data.entries) ? data.entries.filter((e) => e && typeof e.id === 'string') : [];
    if (data && data.reset) {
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
    let out = null;
    try {
      const r = await fetch(API + '/history?before=' + encodeURIComponent(entries[0].id), { headers: { 'x-hub-token': HUB.token } });
      out = r.ok ? await r.json() : null;
    } catch { out = null; }
    loading = false;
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
  const pending = new Set(); // streamed replies to draw on the next frame
  let frame = null;
  function drawStreams() {
    frame = null;
    follow(() => { for (const item of pending) item.say.innerHTML = SC.md(item.text); });
    pending.clear();
  }
  function streamed(id, delta, whole) {
    let item = shown.find((x) => x.kind === 'stream' && x.key === id);
    if (!item) {
      const el = make('div', 'hub-turn hub-claude hub-streaming');
      const who = make('div', 'hub-who');
      const name = make('b', '', 'Claude Code');
      who.append(name, make('span', '', 'writing'));
      const said = make('div', 'hub-say');
      el.append(who, said);
      item = { key: id, kind: 'stream', text: '', el, say: said, who, name };
      addLive(item);
    }
    item.text = whole ? delta : item.text + delta;
    pending.add(item);
    if (!frame) frame = window.requestAnimationFrame(drawStreams);
  }
  function finished(e) {
    if (e.replaces) {
      const s = shown.find((x) => x.kind === 'stream' && x.key === e.replaces);
      if (s) { pending.delete(s); dropLive(s); }
    }
    const entry = e.entry;
    if (!entry || typeof entry.id !== 'string' || !['you', 'claude', 'tool'].includes(entry.who) || known(entry.id)) return;
    addLive({ key: entry.id, kind: 'entry', entry, el: entryEl(entry) });
  }

  // a permission question: a card in the chat, in the Approvals card's style
  function questionCard(q) {
    if (shown.some((x) => x.kind === 'question' && x.key === q.requestId)) return;
    if (typeof q.toolEntry === 'string') holdTool(q.toolEntry, true);
    const card = make('article', 'hub-q');
    card.dataset.request = q.requestId;
    const top = make('div', 'hub-q-row');
    top.append(make('span', 'hub-mk', 'permission'), make('span', 'hub-mk hub-hold', 'waiting on you'));
    card.append(top, make('h3', '', `Claude Code asks to use ${String(q.tool || 'a tool')}`));
    card.append(...requestParts(q));
    const label = make('label', '', 'Reason, if you deny it (Claude Code reads it)');
    const reason = make('input');
    reason.type = 'text';
    reason.setAttribute('maxlength', '2000');
    label.appendChild(reason);
    const acts = make('div', 'hub-acts');
    const error = make('p', 'hub-msg');
    error.hidden = true;
    const btns = [];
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
      if (s && typeof s.id === 'string') btns.push(button(String(s.label || 'Allow, as Claude Code suggests'), 'soft', () => answer({ behavior: 'allow', suggestion: s.id })));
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
  const DETAIL_CAP = {
    command: 'The command it runs (command)',
    content: 'What it writes (content)',
    new_source: "The cell's new source (new_source)",
    'old_string/new_string': 'The change: lines with - are old_string, taken out; lines with + are new_string, put in',
    edits: 'The changes (edits): lines with - are old_string, taken out; lines with + are new_string, put in',
  };
  const SUBJECT_CAP = { file_path: 'The file (file_path)', notebook_path: 'The notebook (notebook_path)', path: 'The folder or file (path)', url: 'The address (url)', pattern: 'The pattern (pattern)' };
  // a captioned block of lines; a long one folds, with its count and a button that says how many lines it holds
  function textBlock(caption, text, kind) {
    const lines = String(text).split('\n');
    const block = make('div', 'hub-q-block');
    const lineEl = (l) => {
      if (kind !== 'diff') return make('div', 'hub-q-line', l);
      if (l.startsWith('@ ')) return make('div', 'hub-q-line hub-note', l.slice(2));
      return make('div', 'hub-q-line' + (l.startsWith('- ') ? ' hub-del' : l.startsWith('+ ') ? ' hub-add' : ''), l);
    };
    const fill = (n) => block.replaceChildren(...lines.slice(0, n).map(lineEl));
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
  function requestParts(q) {
    const out = [];
    if (typeof q.subject === 'string' && q.subject) {
      out.push(make('p', 'hub-q-cap', SUBJECT_CAP[q.subjectKey] || `The subject (${String(q.subjectKey || '')})`), make('p', 'hub-q-subject', q.subject));
    }
    if (typeof q.description === 'string' && q.description && q.description !== q.said) out.push(make('p', 'hub-what', q.description));
    if (typeof q.said === 'string') out.push(...textBlock('What it says it does (description)', q.said, 'text'));
    if (q.detail && typeof q.detail.text === 'string') out.push(...textBlock(DETAIL_CAP[q.detail.field] || `What it sends (${String(q.detail.field || '')})`, q.detail.text, q.detail.kind));
    if (typeof q.other === 'string') out.push(...textBlock('Other settings', q.other, 'json'));
    return out;
  }

  // After Allow the "Used" line follows; after Deny a note says what was denied.
  function answered(e) {
    const item = shown.find((x) => x.kind === 'question' && x.key === e.requestId);
    if (!item) return;
    dropLive(item);
    if (e.behavior === 'allow' && typeof item.question.toolEntry === 'string') holdTool(item.question.toolEntry, false);
    if (e.behavior === 'deny') {
      const q = item.question;
      const lines = q.detail && typeof q.detail.text === 'string' ? q.detail.text.split('\n') : [''];
      const what = q.subject || (lines[0] + (lines.length > 1 ? ` (and ${lines.length - 1} more lines)` : ''));
      addLive({ key: 'a:' + e.requestId, kind: 'note', el: make('div', 'hub-tool', `Denied: ${q.tool}${what ? ' ' + what : ''}`) });
    }
  }
  // a reply being written stops being written when the turn ends, or Claude Code stops: what it wrote stays
  function endStreams() {
    if (frame) { window.cancelAnimationFrame(frame); drawStreams(); }
    for (const item of shown.filter((x) => x.kind === 'stream' && x.el.classList.contains('hub-streaming'))) {
      item.el.classList.remove('hub-streaming');
      item.who.replaceChildren(item.name);
      item.say.innerHTML = SC.md(item.text);
    }
  }
  function setChat(state) {
    if (!['idle', 'working', 'asking', 'terminal', 'stopped'].includes(state)) return;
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
