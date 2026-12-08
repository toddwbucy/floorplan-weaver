// @ts-check
// The staging tray, for a map page opened through the hub: what the owner staged for his own Claude Code
// session (a terminal paired with this project through hub/pair.mjs), in the column on the right. Right-click a
// goal, step, pull request, document or map card and choose Stage for Claude Code; tick what should go and press
// Send. Those go with the next message he types in the paired session, and fall back unticked, marked sent. The
// header says which session is paired, and lists the others seen in the project's folder to pair instead.
// Only the page stages, arms and picks (it holds the page key). Every word from the hub goes in as text.
(() => {
  /** @typedef {import('../../../../hub/types.js').Payload} Payload */
  /** @typedef {import('../../../../hub/types.js').PairingView} PairingView */
  /** @typedef {import('../../../../hub/types.js').SessionSeen} SessionSeen */
  /** @typedef {import('../../../../hub/types.js').StagedItem} StagedItem */
  /** @typedef {import('../../../../hub/types.js').StagedKind} StagedKind */
  /** @typedef {import('../../../../hub/types.js').StagedSelection} StagedSelection */
  /** @typedef {import('../../../../hub/types.js').CardInfo} CardInfo */
  /** @typedef {import('../../../../hub/types.js').MenuItem} MenuItem */
  const hubIn = window.FloorplanHub;
  const scIn = window.Floorplan;
  const hubConfig = window.FLOORPLAN_HUB;
  if (!hubIn || !scIn || !hubConfig || !hubIn.slots) return;
  const H = hubIn, SC = scIn, HUB = hubConfig, slots = hubIn.slots;
  const L = H.lib;

  // ---------- a staged thing as the reference Claude Code reads (hub/lib/pairing.mjs refOf gives the same) ----------
  const MAX_REF = 400;
  const LABEL = 200;
  const PASSAGE = 300;
  /** @type {StagedKind[]} */
  const KINDS = ['goal', 'step', 'card', 'pr', 'passage', 'file'];
  /**
   * @param {unknown} v
   * @param {number} n
   */
  const words = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().replace(/"/g, "'").slice(0, n);
  // a line break or other control character in an id would split its reference; spaces inside it are its own
  const BREAKS = /[\u0000-\u001f\u007f\u2028\u2029]/;

  /**
   * An id stays inside its reference: no double quote, and square brackets only in pairs (app/[slug]/page.tsx).
   * @param {string} id
   */
  function fitsBrackets(id) {
    if (id.includes('"')) return false;
    let depth = 0;
    for (const ch of id) { if (ch === '[') depth++; else if (ch === ']' && --depth < 0) return false; }
    return depth === 0;
  }

  /**
   * @param {Partial<StagedSelection> | null | undefined} sel
   * @returns {string | null}
   */
  function refOf(sel) {
    if (!sel || typeof sel !== 'object') return null;
    const id = String(sel.id ?? '').trim();
    if (!id || BREAKS.test(id) || !fitsBrackets(id)) return null;
    /** @type {string | null} */
    let ref = null;
    switch (sel.kind) {
      case 'goal': case 'step': case 'card': ref = `[${sel.kind} ${id} "${words(sel.label ?? id, LABEL)}"]`; break;
      case 'pr': ref = `[pr ${id}]`; break;
      case 'file': ref = `[file ${id}]`; break;
      case 'passage': {
        const head = `[passage ${id} "`;
        if (head.length + 2 + 40 > MAX_REF) return null;
        ref = `${head}${words(sel.label, Math.min(PASSAGE, MAX_REF - head.length - 2))}"]`;
        break;
      }
      default: return null;
    }
    return ref.length <= MAX_REF ? ref : null;
  }

  // ---------- staging, from anywhere on the page ----------
  const line = L.make ? L.make('p', 'hub-tr-msg') : null;
  /** @param {string} words */
  const say = (words) => { if (line) { line.textContent = words; line.hidden = !words; } };
  /**
   * @param {StagedSelection} sel
   * @returns {Promise<boolean>}
   */
  async function stage(sel) {
    // the tray can be folded to its rail: open it, so the owner sees the item land, but only where no other column
    // gives up room for it (otherwise its rail counts what arrived). A refusal is worth the room: its reason is
    // written in the tray, so the tray opens for it
    const refuse = (/** @type {string} */ why) => { if (L.showColumn) L.showColumn('tray'); say(why); return false; };
    if (L.showColumn) L.showColumn('tray', { ifRoom: true });
    if (!refOf(sel)) return refuse(whyNot(sel));
    const r = await H.write('staged/add', { kind: sel.kind, id: sel.id, label: sel.label ?? sel.id });
    if (!r.ok) return refuse(problemOf(r));
    say('');
    return true;
  }
  /**
   * Why a thing has no reference: its id has a double quote or an unpaired square bracket, or it is too long.
   * @param {StagedSelection} sel
   */
  const whyNot = (sel) => {
    const id = String(sel.id ?? '').trim();
    return id && !BREAKS.test(id) && fitsBrackets(id)
      ? 'That cannot be staged: its reference would be too long.'
      : 'That cannot be staged: its name has a line break, a double quote or an unpaired square bracket, which would break its reference.';
  };
  /** @param {{ problems?: string[], error?: string }} r */
  const problemOf = (r) => (r.problems && r.problems.length ? r.problems.join(' ') : r.error || 'The hub refused that.');
  Object.assign(L, { refOf, stage });

  /** @param {StagedSelection} sel @returns {MenuItem} */
  const stageItem = (sel) => ({ label: 'Stage for Claude Code', icon: 'spark', run: () => { stage(sel); } });

  // a hub element that names a goal, step, pull request, document or passage carries data-hub-kind, -id and -label
  document.addEventListener('contextmenu', (ev) => {
    const target = /** @type {Element | null} */ (ev.target);
    const el = target && typeof target.closest === 'function' ? /** @type {HTMLElement | null} */ (target.closest('[data-hub-kind]')) : null;
    if (!el || typeof SC.openMenu !== 'function') return;
    const kind = /** @type {StagedKind} */ (String(el.dataset.hubKind || ''));
    const sel = { kind, id: String(el.dataset.hubId || ''), label: String(el.dataset.hubLabel || el.dataset.hubId || '') };
    if (!KINDS.includes(kind) || !refOf(sel)) return;
    ev.preventDefault();
    SC.openMenu(/** @type {MouseEvent} */ (ev), [{ title: sel.label }, stageItem(sel)]);
  });

  // a card on the map: its own right-click menu gains the item (a file or module by its path, an endpoint as METHOD /path)
  if (typeof SC.addMenuItem === 'function') {
    SC.addMenuItem((id, info) => {
      const sel = cardSel(id, info);
      return sel && refOf(sel) ? stageItem(sel) : null;
    });
  }
  /**
   * @param {string} id
   * @param {CardInfo | null | undefined} info
   * @returns {StagedSelection | null}
   */
  function cardSel(id, info) {
    if (!info) return null;
    if (info.type === 'route' && info.r) return { kind: 'card', id: `${info.r.m} ${info.r.p}`, label: info.name };
    if ((info.type === 'file' || info.type === 'module' || info.type === 'dir') && info.path) return { kind: 'file', id: info.path, label: info.name };
    if (info.type === 'node' && typeof id === 'string') return { kind: 'card', id: id.slice(2), label: info.name };
    return null;
  }

  // ---------- the column ----------
  const pane = slots.tray;
  const body = L.body ? L.body('tray') : null;
  if (!pane || !body || !L.make || !line) return;
  const make = L.make;
  const col = body, msg = line; // known to be there, in the functions below too

  const style = make('style');
  style.textContent = `
    .hub-pb.hub-tr { display: flex; flex-direction: column; gap: 14px; overflow: auto; }
    .hub-tr-head { display: flex; flex-direction: column; gap: 6px; }
    .hub-tr-who { margin: 0; font-size: 17px; line-height: 1.5; }
    .hub-tr-who.hub-none { color: var(--text-2); }
    .hub-tr-head a { align-self: flex-start; }
    .hub-tr-empty { margin: 0; font-size: 17px; color: var(--text-2); line-height: 1.5; }
    .hub-tr-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
    .hub-tr-item { display: flex; align-items: flex-start; gap: 12px; padding: 10px 12px; background: var(--raise); border: 1px solid var(--hair); border-radius: var(--r-ctl); }
    .hub-tr-item.hub-armed { border-color: var(--ring); background: var(--focus); }
    .hub-tr-item input { width: 22px; height: 22px; margin: 2px 0 0; flex: none; accent-color: var(--ring); }
    .hub-tr-t { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
    .hub-tr-t b { font-weight: 600; font-size: 17px; line-height: 1.4; overflow-wrap: anywhere; }
    .hub-tr-t span { font-size: 15px; color: var(--text-2); overflow-wrap: anywhere; }
    .hub-tr-acts { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .hub-tr-armed { margin: 0; font-size: 17px; font-weight: 600; }
    .hub-tr-msg { margin: 0; font-size: 15px; color: var(--err-text); }
    .hub-tr-others { display: flex; flex-direction: column; gap: 8px; padding-top: 8px; border-top: 1px solid var(--hair); }
    .hub-tr-others h3 { margin: 0; font-size: 17px; font-weight: 600; }
    .hub-tr-other { display: flex; gap: 12px; align-items: center; font-size: 15px; color: var(--text-2); }
    .hub-tr [hidden] { display: none; }
    .hub-tr .btn:focus-visible, .hub-tr input:focus-visible, .hub-tr a:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }`;
  document.head.appendChild(style);
  col.classList.add('hub-tr');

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
   * A write from the tray: the next payload redraws it; a refusal is said under the list.
   * @param {string} action
   * @param {object} payloadBody
   */
  const write = async (action, payloadBody) => { const r = await H.write(action, payloadBody); say(r.ok ? '' : problemOf(r)); return r; };

  /** @param {unknown} iso */
  const time = (iso) => {
    const t = new Date(String(iso));
    if (Number.isNaN(t.getTime())) return '';
    const timeZone = L.timeZoneOf ? L.timeZoneOf(H.payload) : undefined;
    const day = (/** @type {Date} */ d) => d.toLocaleDateString('en-US', { timeZone });
    const clock = t.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone });
    return day(t) === day(new Date()) ? clock : `${t.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone })}, ${clock}`;
  };
  /** @param {SessionSeen} s */
  const lastWords = (s) => (s.lastPrompt ? `last message ${time(s.lastPrompt)}` : 'no message yet');
  /** @type {Record<StagedKind, string>} */
  const KIND_WORD = { goal: 'Goal', step: 'Step', card: 'Map card', pr: 'Pull request', passage: 'Passage', file: 'File' };
  /** @param {number} n */
  const goWords = (n) => `${n} item${n === 1 ? ' goes' : 's go'} with your next message`;

  /** the refs ticked and not yet sent: kept across redraws, dropped once gone from the tray or once sent */
  const ticked = new Set();
  /** @type {Map<string, string | null>} each item's sent time as last drawn, to see a send made from another page */
  const sentSeen = new Map();
  /** @type {Map<string, HTMLInputElement>} the boxes as last drawn, by ref, to keep the keyboard on a ticked one */
  let boxes = new Map();
  /** @type {PairingView} */
  const NONE = { paired: null, recent: [], items: [], armed: [] };

  /** @param {Payload | null} p */
  function draw(p) {
    const v = p && p.pairing ? p.pairing : NONE;
    const refs = new Set(v.items.map((i) => i.ref));
    for (const r of [...ticked]) if (!refs.has(r)) ticked.delete(r);
    // an item sent since the last draw (perhaps from another page) loses its tick, so Send cannot send it twice
    // by accident; ticking it again afterwards is a deliberate resend and stays
    for (const it of v.items) {
      if (it.sent && sentSeen.has(it.ref) && sentSeen.get(it.ref) !== it.sent) ticked.delete(it.ref);
      sentSeen.set(it.ref, it.sent);
    }
    for (const r of [...sentSeen.keys()]) if (!refs.has(r)) sentSeen.delete(r);
    boxes = new Map();
    const armed = new Set(v.armed);
    const kids = [];

    // who is paired
    const head = make('div', 'hub-tr-head');
    if (v.paired) {
      head.appendChild(make('p', 'hub-tr-who', `Paired with the session started ${time(v.paired.started)}, ${lastWords(v.paired)}`));
      if (v.paired.remoteId) {
        const a = make('a', 'btn soft', 'Open in claude.ai');
        a.setAttribute('href', 'https://claude.ai/code/' + encodeURIComponent(v.paired.remoteId));
        a.setAttribute('target', '_blank');
        a.setAttribute('rel', 'noopener noreferrer');
        head.appendChild(a);
      }
    } else {
      const root = (p && p.project && p.project.root) || 'the project\'s folder';
      head.appendChild(make('p', 'hub-tr-who hub-none', `No session paired. Open Claude Code in ${root} to pair one.`));
    }
    kids.push(head);

    // the tray
    if (!v.items.length) kids.push(make('p', 'hub-tr-empty', 'Things you stage for Claude Code wait here. Right-click a goal, step, pull request, document or map card and choose Stage for Claude Code.'));
    else {
      const list = make('ul', 'hub-tr-list');
      for (const it of v.items) {
        const li = make('li', 'hub-tr-item' + (armed.has(it.ref) ? ' hub-armed' : ''));
        const box = make('input');
        box.type = 'checkbox';
        box.checked = armed.size ? armed.has(it.ref) : ticked.has(it.ref);
        box.disabled = armed.size > 0;
        box.setAttribute('aria-label', `Send ${it.label || it.id}`);
        box.addEventListener('change', () => {
          if (box.checked) ticked.add(it.ref); else ticked.delete(it.ref);
          draw(H.payload);
          const again = boxes.get(it.ref);
          if (again) again.focus();
        });
        boxes.set(it.ref, box);
        const t = make('span', 'hub-tr-t');
        t.appendChild(make('b', '', it.label || it.id));
        t.appendChild(make('span', '', `${KIND_WORD[it.kind] || it.kind} ${it.id}`));
        if (it.sent) t.appendChild(make('span', '', `sent ${time(it.sent)}` + (it.sentWith ? `, sent with “${it.sentWith}”` : '')));
        li.append(box, t, button('Remove', 'soft', () => { write('staged/remove', { ref: it.ref }); }));
        list.appendChild(li);
      }
      kids.push(list);
    }

    const acts = make('div', 'hub-tr-acts');
    if (armed.size) {
      kids.push(make('p', 'hub-tr-armed', goWords(armed.size)));
      acts.appendChild(button('Cancel', '', () => { write('staged/cancel', {}); }));
    } else if (v.items.length) {
      const pickedRefs = v.items.map((i) => i.ref).filter((r) => ticked.has(r));
      const send = button(`Send ${pickedRefs.length} to Claude Code`, 'primary', async () => {
        const r = await write('staged/send', { refs: pickedRefs });
        if (r.ok) for (const x of pickedRefs) ticked.delete(x);
      });
      send.disabled = !pickedRefs.length;
      if (!v.paired) send.title = 'No session is paired yet: they would wait for one.';
      acts.appendChild(send);
    }
    if (v.items.some((i) => i.sent)) acts.appendChild(button('Clear sent', 'soft', () => { write('staged/clear', {}); }));
    if (acts.children.length) kids.push(acts);
    kids.push(msg);

    // the other sessions seen in the project's folder lately
    const paired = v.paired;
    const others = v.recent.filter((s) => !paired || s.id !== paired.id);
    if (others.length) {
      const box = make('div', 'hub-tr-others');
      box.appendChild(make('h3', '', 'Other sessions here'));
      for (const s of others) {
        const row = make('div', 'hub-tr-other');
        row.append(make('span', '', `Started ${time(s.started)}, ${lastWords(s)}`), button('Pair this one', 'soft', () => { write('pair/pick', { sessionId: s.id }); }));
        box.appendChild(row);
      }
      kids.push(box);
    }
    col.replaceChildren(...kids);
  }
  say('');
  H.on('payload', draw);
  if (H.payload) draw(H.payload);
})();
