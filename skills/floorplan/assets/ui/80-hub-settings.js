// @ts-check
// Settings, for a map page opened through the hub (step t49): a button right after Health opens a small menu under
// it. It holds the hub's preferences, the same on every project and in every browser (hub/lib/preferences.mjs keeps
// them in the hub's state folder; only this page changes them), and the Claude Code session picker: which session
// is paired, and the others seen in the project's folder lately to pair instead. Every word from the hub goes in as
// text.
(() => {
  /** @typedef {import('../../../../hub/types.js').Payload} Payload */
  /** @typedef {import('../../../../hub/types.js').Preferences} Preferences */
  /** @typedef {import('../../../../hub/types.js').PairingView} PairingView */
  /** @typedef {import('../../../../hub/types.js').SessionSeen} SessionSeen */
  const hubIn = window.FloorplanHub;
  const scIn = window.Floorplan;
  if (!hubIn || !scIn || !window.FLOORPLAN_HUB || !hubIn.lib || !hubIn.lib.make || !scIn.addHeaderButton) return;
  const H = hubIn, L = hubIn.lib, addHeaderButton = scIn.addHeaderButton;
  const make = L.make;

  const style = make('style');
  style.textContent = `
    .hub-set { position: fixed; z-index: 40; width: 440px; max-height: min(80vh, 760px); overflow: auto; padding: 18px; display: none; flex-direction: column; gap: 18px; }
    .hub-set.open { display: flex; }
    .hub-set h3 { margin: 0 0 8px; font-size: 17px; font-weight: 600; }
    .hub-set-sec { display: flex; flex-direction: column; gap: 6px; }
    .hub-set-sec + .hub-set-sec { padding-top: 14px; border-top: 1px solid var(--hair); }
    .hub-set label { display: flex; gap: 10px; align-items: flex-start; font-size: 17px; line-height: 1.45; cursor: pointer; }
    .hub-set input[type=radio] { width: 20px; height: 20px; margin: 3px 0 0; flex: none; accent-color: var(--ring); }
    .hub-set p { margin: 0; font-size: 17px; line-height: 1.5; }
    .hub-set .hub-none { color: var(--text-2); }
    .hub-set-other { display: flex; gap: 12px; align-items: center; font-size: 15px; color: var(--text-2); }
    .hub-set-sec a { align-self: flex-start; }
    .hub-set-msg { color: var(--err-text); font-size: 15px; }
    .hub-set-msg:empty { display: none; }
    .hub-set .btn:focus-visible, .hub-set input:focus-visible, .hub-set a:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }`;
  document.head.appendChild(style);

  const menu = make('div', 'hub-set menu glass');
  menu.setAttribute('role', 'dialog');
  menu.setAttribute('aria-label', 'Settings');
  document.body.appendChild(menu);
  const msg = make('p', 'hub-set-msg');
  msg.setAttribute('role', 'status');

  /** @type {Preferences} the preferences as last saved or sent by the hub */
  let prefs = { follow: 'every', version: 0 };
  /** @param {Preferences} p */
  const apply = (p) => { prefs = p; L.follow = p.follow !== 'button'; };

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
  /** @param {{ problems?: string[], error?: string }} r */
  const problemOf = (r) => (r.problems && r.problems.length ? r.problems.join(' ') : r.error || 'The hub refused that.');
  /** @param {unknown} iso */
  const time = (iso) => (L.clockOf ? L.clockOf(iso) : String(iso));
  /** @param {SessionSeen} s */
  const lastWords = (s) => (s.lastPrompt ? `last message ${time(s.lastPrompt)}` : 'no message yet');

  // The hub numbers every save (version). Its page data comes in order on one stream, so it is taken as it comes
  // (also after preferences.json was reset by hand). This page's own answer can arrive after page data carrying a
  // later save from another page, so it is taken only when strictly newer than what is known: an equal number means
  // the page data already carries this save or one after it (at the number's ceiling, saves share it). While this
  // page's own save is under way its choice stays shown; once the newest of its saves is answered, the choice known is.
  let saving = 0, saved = 0;
  /** @type {Preferences} the newest preferences the hub has said */
  let known = prefs;
  /** @param {Preferences} p */
  const learn = (p) => { if ((p.version || 0) > (known.version || 0)) known = p; }; // an answer to this page's save
  /** @param {'every' | 'button'} want */
  async function save(want) {
    if (want === prefs.follow) return;
    const n = ++saving;
    apply({ ...prefs, follow: want }); // in force at once; the hub's answer and its next payload confirm it
    msg.textContent = '';
    const r = await H.write('preferences', { follow: want });
    saved = Math.max(saved, n);
    if (r.ok) { const got = /** @type {{ preferences?: Preferences }} */ (r).preferences; if (got) learn(got); }
    else if (n === saving) msg.textContent = `Not saved: ${problemOf(r)}`;
    if (saved === saving) apply(known);
    draw();
  }

  function followSection() {
    const sec = make('div', 'hub-set-sec');
    sec.appendChild(make('h3', '', 'When you pick something'));
    /** @type {[ 'every' | 'button', string ][]} */
    const choices = [
      ['every', 'The map goes to its work'],
      ['button', 'The map stays until you press Review on map or Show on map'],
    ];
    for (const [value, words] of choices) {
      const label = make('label');
      const r = make('input');
      r.type = 'radio';
      r.name = 'hub-set-follow';
      r.value = value;
      r.checked = prefs.follow === value;
      r.setAttribute('data-set-key', 'follow:' + value);
      r.addEventListener('change', () => { if (r.checked) save(value); });
      label.append(r, make('span', '', words));
      sec.appendChild(label);
    }
    return sec;
  }

  function sessionSection() {
    const p = H.payload;
    /** @type {PairingView} */
    const v = p && p.pairing ? p.pairing : { paired: null, recent: [], items: [], armed: [] };
    const sec = make('div', 'hub-set-sec');
    sec.appendChild(make('h3', '', 'Claude Code session'));
    if (v.paired) {
      sec.appendChild(make('p', '', `Paired with the session started ${time(v.paired.started)}, ${lastWords(v.paired)}`));
      if (v.paired.remoteId) {
        const a = make('a', 'btn soft', 'Open in claude.ai');
        a.setAttribute('href', 'https://claude.ai/code/' + encodeURIComponent(v.paired.remoteId));
        a.setAttribute('target', '_blank');
        a.setAttribute('rel', 'noopener noreferrer');
        a.setAttribute('data-set-key', 'remote');
        sec.appendChild(a);
      }
    } else {
      const root = (p && p.project && p.project.root) || 'the project\'s folder';
      sec.appendChild(make('p', 'hub-none', `No session paired. Open Claude Code in ${root} to pair one.`));
    }
    const paired = v.paired;
    const others = v.recent.filter((s) => !paired || s.id !== paired.id);
    if (others.length) {
      sec.appendChild(make('h3', '', 'Other sessions here'));
      for (const s of others) {
        const row = make('div', 'hub-set-other');
        const pair = button('Pair this one', 'soft', async () => {
          const r = await H.write('pair/pick', { sessionId: s.id });
          msg.textContent = r.ok ? '' : problemOf(r);
        });
        pair.setAttribute('data-set-key', 'pair:' + s.id);
        row.append(make('span', '', `Started ${time(s.started)}, ${lastWords(s)}`), pair);
        sec.appendChild(row);
      }
    }
    return sec;
  }

  /** Draws the menu again, keeping the keyboard on the same control (a choice by its value, a session's button by its id). */
  function draw() {
    const was = /** @type {HTMLElement | null} */ (document.activeElement);
    const key = was && menu.contains(was) ? was.getAttribute('data-set-key') : null;
    menu.replaceChildren(followSection(), sessionSection(), msg);
    if (!key || !isOpen()) return;
    // a control that is gone (a session just paired has no Pair this one) leaves the keyboard on the marked choice
    const again = findKey(menu, key) || findKey(menu, 'follow:' + prefs.follow);
    if (again) again.focus();
  }
  /**
   * @param {Element} el
   * @param {string} key
   * @returns {HTMLElement | null}
   */
  function findKey(el, key) {
    if (el.getAttribute && el.getAttribute('data-set-key') === key) return /** @type {HTMLElement} */ (el);
    for (const k of Array.from(el.children || [])) { const f = findKey(k, key); if (f) return f; }
    return null;
  }

  /** @type {HTMLElement | null} */
  let btn = null;
  const isOpen = () => menu.classList.contains('open');
  function place() {
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    const w = Math.min(440, window.innerWidth - 16);
    menu.style.top = r.bottom + 8 + 'px';
    menu.style.width = w + 'px';
    menu.style.right = Math.min(Math.max(8, window.innerWidth - r.right), window.innerWidth - 8 - w) + 'px';
  }
  function open() {
    if (typeof document.body.click === 'function') document.body.click(); // let the viewer close its own menus (Flows, filters)
    msg.textContent = '';
    draw();
    place();
    menu.classList.add('open');
    if (btn) btn.setAttribute('aria-expanded', 'true');
    const marked = findKey(menu, 'follow:' + prefs.follow);
    if (marked) marked.focus(); // the menu is at the end of the page: the keyboard goes to it
  }
  /** @param {boolean} [backToButton] */
  function close(backToButton = false) {
    menu.classList.remove('open');
    if (btn) { btn.setAttribute('aria-expanded', 'false'); if (backToButton) btn.focus(); }
  }

  btn = addHeaderButton({ id: 'btn-settings', label: 'Settings', icon: 'config', title: 'Settings for the hub, and which Claude Code session is paired', onClick: () => (isOpen() ? close() : open()) });
  btn.setAttribute('aria-haspopup', 'dialog');
  btn.setAttribute('aria-expanded', 'false');
  // right after Health, whatever was added to the header between them
  const health = document.getElementById('btn-health');
  if (btn && health && health.parentNode && health.parentNode === btn.parentNode) health.parentNode.insertBefore(btn, health.nextSibling);

  // a press anywhere else closes it, before the map card or button pressed can stop the click from spreading
  document.addEventListener('pointerdown', (ev) => {
    const t = /** @type {Node | null} */ (ev.target);
    if (isOpen() && !menu.contains(t) && !(btn && btn.contains(t))) close();
  }, true);
  // keyboard focus going elsewhere closes it too, and so does a click on the page itself, which is how another
  // menu (Screens) asks the open ones to close
  document.addEventListener('focusin', (ev) => {
    const t = /** @type {Node | null} */ (ev.target);
    if (isOpen() && !menu.contains(t) && !(btn && btn.contains(t))) close();
  }, true);
  document.addEventListener('click', (ev) => { if (isOpen() && ev.target === document.body) close(); });
  // while it is open, keys aimed at it are the menu's: Escape closes it and nothing else (the viewer keeps its
  // selection and its level), and the viewer's shortcuts (Enter opens the selected card, F fits) stay out of it
  document.addEventListener('keydown', (ev) => {
    if (!isOpen()) return;
    const t = /** @type {Node | null} */ (ev.target);
    const ours = !t || t === document.body || menu.contains(t);
    if (ev.key === 'Escape') {
      ev.stopImmediatePropagation(); ev.preventDefault();
      close(ours); // the keyboard goes back to the button only from the menu (or from nowhere)
    } else if (ours) ev.stopPropagation();
  }, true);
  window.addEventListener('resize', () => { if (isOpen()) place(); });

  /** @param {Payload | null} p */
  const take = (p) => {
    const pr = p && p.preferences;
    if (pr && (pr.follow === 'every' || pr.follow === 'button')) { known = pr; if (saved === saving) apply(known); }
    if (isOpen()) draw();
  };
  H.on('payload', take);
  if (H.payload) take(H.payload);
})();
