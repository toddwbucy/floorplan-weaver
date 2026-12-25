// @ts-check
// The staging tray, for a map page opened through the hub: what the owner staged for his own Claude Code
// session (a terminal paired with this project through hub/pair.mjs), in the menu of the header's Staged (N)
// button, right after Settings (step t50). Right-click a goal, step, pull request, document or map card and choose
// Stage for Claude Code (or press that button in Details, step t66): the count goes up and the button lights; tick what should go and press Send. Those go with the next message he types in the paired session, and fall back unticked, marked sent. Which
// session is paired, and the others to pair instead, are in Settings (ui/80-hub-settings.js) since step t49.
// Only the page stages, arms and picks (it holds the page key). Every word from the hub goes in as text.
(() => {
  /** @typedef {import('../../../../hub/types.js').Payload} Payload */
  /** @typedef {import('../../../../hub/types.js').PairingView} PairingView */
  /** @typedef {import('../../../../hub/types.js').StagedItem} StagedItem */
  /** @typedef {import('../../../../hub/types.js').StagedKind} StagedKind */
  /** @typedef {import('../../../../hub/types.js').StagedSelection} StagedSelection */
  /** @typedef {import('../../../../hub/types.js').CardInfo} CardInfo */
  /** @typedef {import('../../../../hub/types.js').MenuItem} MenuItem */
  /** @typedef {import('../../../../hub/types.js').HeaderMenu} HeaderMenu */
  const hubIn = window.FloorplanHub;
  const scIn = window.Floorplan;
  const hubConfig = window.FLOORPLAN_HUB;
  if (!hubIn || !scIn || !hubConfig || !hubIn.lib) return;
  const H = hubIn, SC = scIn;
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
  if (line) line.setAttribute('role', 'status');
  /** @type {HeaderMenu | null} the Staged menu, once it is made (below) */
  let menu = null;
  /** lights the Staged button for a moment, once it is made */
  let light = () => {};
  /** set while a refusal opens the menu, so opening keeps its reason (any other open drops an old one) */
  let refusing = false;
  /** @param {string} words */
  const say = (words) => { if (line) { line.textContent = words; line.hidden = !words; } };
  /**
   * @param {StagedSelection} sel
   * @returns {Promise<boolean>}
   */
  async function stage(sel) {
    // the menu stays closed for a staged thing, so it never covers the map uninvited: the count goes up and the
    // button lights. A refusal opens it, so its reason can be read
    const refuse = (/** @type {string} */ why) => {
      say(why);
      if (menu && !menu.isOpen()) { refusing = true; menu.open(); refusing = false; }
      if (line && typeof line.scrollIntoView === 'function') line.scrollIntoView({ block: 'nearest' }); // under a long list too
      return false;
    };
    if (!refOf(sel)) return refuse(whyNot(sel));
    const r = await H.write('staged/add', { kind: sel.kind, id: sel.id, label: sel.label ?? sel.id });
    if (!r.ok) return refuse(problemOf(r));
    say('');
    light();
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
  // a card's Details: the same, as a button at the top, under the card's header (step t66)
  if (typeof SC.addPanelSection === 'function') {
    SC.addPanelSection('item', (id, info) => {
      const sel = typeof id === 'string' ? cardSel(id, info) : null;
      if (!sel || !refOf(sel)) return '';
      const it = stageItem(sel);
      return { top: 'head', html: '', bind: (el) => {
        if (!el || typeof el.appendChild !== 'function' || !L.make) return;
        const row = L.make('div', 'hub-acts hub-stage-card');
        const b = L.make('button', 'btn soft', it.label);
        b.type = 'button';
        b.setAttribute('aria-label', `Stage ${String(sel.label ?? sel.id)} for Claude Code`); // a step's button may show below
        b.addEventListener('click', () => it.run());
        row.appendChild(b);
        el.appendChild(row);
      } };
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

  // ---------- the menu ----------
  if (!L.make || !line) return;
  const make = L.make;
  const msg = line; // known to be there, in the functions below too

  const style = make('style');
  style.textContent = `
    .hub-hm.hub-stg { gap: 14px; }
    .hub-stage-card { padding: 6px 20px 0; }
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
    .hub-tr-msg:empty { display: none; }
    .hub-stg [hidden] { display: none; }
    #btn-staged { transition: box-shadow 0.2s ease; }
    #btn-staged.hub-lit { box-shadow: 0 0 0 3px var(--ring); }`;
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
  L.clockOf = time; // Settings (ui/80-hub-settings.js) says the sessions' times the same way
  /** @type {Record<StagedKind, string>} */
  const KIND_WORD = { goal: 'Goal', step: 'Step', card: 'Map card', pr: 'Pull request', passage: 'Passage', file: 'File' };
  /** @param {number} n */
  const goWords = (n) => `${n} item${n === 1 ? ' goes' : 's go'} with your next message`;

  /** the refs ticked and not yet sent: kept across redraws, dropped once gone from the tray or once sent */
  const ticked = new Set();
  /** @type {Map<string, string | null>} each item's sent time as last drawn, to see a send made from another page */
  const sentSeen = new Map();
  /** @type {PairingView} */
  const NONE = { paired: null, recent: [], items: [], armed: [] };
  /** @param {Payload | null} p @returns {PairingView} */
  const viewOf = (p) => (p && p.pairing ? p.pairing : NONE);

  /** Keeps the ticks in step with the hub's tray, whether the menu is open or not. @param {PairingView} v */
  function track(v) {
    const refs = new Set(v.items.map((i) => i.ref));
    for (const r of [...ticked]) if (!refs.has(r)) ticked.delete(r);
    // an item sent since the last draw (perhaps from another page) loses its tick, so Send cannot send it twice
    // by accident; ticking it again afterwards is a deliberate resend and stays
    for (const it of v.items) {
      if (it.sent && sentSeen.has(it.ref) && sentSeen.get(it.ref) !== it.sent) ticked.delete(it.ref);
      sentSeen.set(it.ref, it.sent);
    }
    for (const r of [...sentSeen.keys()]) if (!refs.has(r)) sentSeen.delete(r);
  }

  /** The menu's contents. @returns {Node[]} */
  function build() {
    const v = viewOf(H.payload);
    const armed = new Set(v.armed);
    const kids = [];

    // the tray
    if (!v.items.length) kids.push(make('p', 'hub-tr-empty', 'Nothing is staged. Press Stage for Claude Code in Details, or right-click a goal, step, pull request, document or map card and choose it.'));
    else {
      const list = make('ul', 'hub-tr-list');
      for (const it of v.items) {
        const li = make('li', 'hub-tr-item' + (armed.has(it.ref) ? ' hub-armed' : ''));
        const box = make('input');
        box.type = 'checkbox';
        box.checked = armed.size ? armed.has(it.ref) : ticked.has(it.ref);
        box.disabled = armed.size > 0;
        box.setAttribute('aria-label', `Send ${it.label || it.id}`);
        box.setAttribute('data-menu-key', 'box:' + it.ref);
        box.addEventListener('change', () => {
          if (box.checked) ticked.add(it.ref); else ticked.delete(it.ref);
          draw();
          if (menu) menu.focusKey('box:' + it.ref); // the keyboard stays on this box (a click need not have put it there)
        });
        const t = make('span', 'hub-tr-t');
        t.appendChild(make('b', '', it.label || it.id));
        t.appendChild(make('span', '', `${KIND_WORD[it.kind] || it.kind} ${it.id}`));
        if (it.sent) t.appendChild(make('span', '', `sent ${time(it.sent)}` + (it.sentWith ? `, sent with “${it.sentWith}”` : '')));
        const rm = button('Remove', 'soft', () => { write('staged/remove', { ref: it.ref }); });
        rm.setAttribute('data-menu-key', 'remove:' + it.ref);
        li.append(box, t, rm);
        list.appendChild(li);
      }
      kids.push(list);
    }

    const acts = make('div', 'hub-tr-acts');
    if (armed.size) {
      kids.push(make('p', 'hub-tr-armed', goWords(armed.size)));
      acts.appendChild(keyed('cancel', button('Cancel', '', () => { write('staged/cancel', {}); })));
    } else if (v.items.length) {
      const pickedRefs = v.items.map((i) => i.ref).filter((r) => ticked.has(r));
      const send = button(`Send ${pickedRefs.length} to Claude Code`, 'primary', async () => {
        const r = await write('staged/send', { refs: pickedRefs });
        if (r.ok) for (const x of pickedRefs) ticked.delete(x);
      });
      send.disabled = !pickedRefs.length;
      if (!v.paired) send.title = 'No session is paired yet: they would wait for one.';
      acts.appendChild(keyed('send', send));
    }
    if (v.items.some((i) => i.sent)) acts.appendChild(keyed('clear', button('Clear sent', 'soft', () => { write('staged/clear', {}); })));
    if (acts.children.length) kids.push(acts);
    kids.push(msg);
    return kids;
  }
  /** @param {string} key @param {HTMLElement} el */
  function keyed(key, el) { el.setAttribute('data-menu-key', key); return el; }
  /** The control the keyboard goes to on open: the first box that can be ticked, else Send, Cancel or Clear sent. */
  function firstFocus() {
    const v = viewOf(H.payload);
    if (v.items.length && !v.armed.length) return 'box:' + v.items[0].ref;
    return v.armed.length ? 'cancel' : v.items.some((i) => i.sent) ? 'clear' : '';
  }

  // a button right after Settings (ui/80 loads later; ui/71's headerMenu moves this one once Settings is added)
  menu = L.headerMenu ? L.headerMenu({
    id: 'btn-staged', label: 'Staged', icon: 'spark', after: 'btn-settings', cls: 'hub-stg', width: 480,
    title: 'What you staged for Claude Code', draw: build, firstFocus,
    onOpen: () => { if (!refusing) say(''); },
  }) : null;
  if (!menu) return;
  const staged = menu; // known to be there, in the functions below too
  /** the words on the button: how many staged things are not sent yet */
  let labelNow = '';
  function count() {
    const n = viewOf(H.payload).items.filter((i) => !i.sent).length;
    const words = n ? `Staged (${n})` : 'Staged';
    if (words !== labelNow) { labelNow = words; staged.setLabel(words); }
  }
  /** @type {ReturnType<typeof setTimeout> | null} */
  let lit = null;
  // the button lights for a moment when something lands, so a stage made with the menu closed is seen
  light = () => {
    staged.btn.classList.add('hub-lit');
    if (lit) clearTimeout(lit);
    lit = setTimeout(() => { staged.btn.classList.remove('hub-lit'); lit = null; }, 1600);
  };
  const draw = () => { count(); if (staged.isOpen()) staged.redraw(); };
  say('');
  /** @param {Payload | null} p */
  const take = (p) => { track(viewOf(p)); draw(); };
  H.on('payload', take);
  if (H.payload) take(H.payload);
})();
