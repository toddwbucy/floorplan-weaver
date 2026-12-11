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
  if (!hubIn || !scIn || !window.FLOORPLAN_HUB || !hubIn.lib || !hubIn.lib.make || !hubIn.lib.headerMenu) return;
  const H = hubIn, L = hubIn.lib, headerMenu = hubIn.lib.headerMenu;
  const make = L.make;

  const style = make('style');
  style.textContent = `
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
    .hub-set-msg:empty { display: none; }`;
  document.head.appendChild(style);

  const msg = make('p', 'hub-set-msg');
  msg.setAttribute('role', 'status');

  /** @type {Preferences} the preferences as last saved or sent by the hub */
  let prefs = { follow: 'every', focus: 'open', version: 0 };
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
  /**
   * @param {'follow' | 'focus'} key
   * @param {string} want
   */
  async function save(key, want) {
    if (want === prefs[key]) return;
    const n = ++saving;
    apply(/** @type {Preferences} */ ({ ...prefs, [key]: want })); // in force at once; the hub's answer and its next payload confirm it
    msg.textContent = '';
    const r = await H.write('preferences', { [key]: want });
    saved = Math.max(saved, n);
    if (r.ok) { const got = /** @type {{ preferences?: Preferences }} */ (r).preferences; if (got) learn(got); }
    else if (n === saving) msg.textContent = `Not saved: ${problemOf(r)}`;
    if (saved === saving) apply(known);
    draw();
  }

  /**
   * A choice of radios, saved as the preference key.
   * @param {string} title
   * @param {'follow' | 'focus'} key
   * @param {[string, string][]} choices each value and its words
   */
  function choiceSection(title, key, choices) {
    const sec = make('div', 'hub-set-sec');
    sec.appendChild(make('h3', '', title));
    for (const [value, words] of choices) {
      const label = make('label');
      const r = make('input');
      r.type = 'radio';
      r.name = 'hub-set-' + key;
      r.value = value;
      r.checked = prefs[key] === value;
      r.setAttribute('data-menu-key', key + ':' + value);
      r.addEventListener('change', () => { if (r.checked) save(key, value); });
      label.append(r, make('span', '', words));
      sec.appendChild(label);
    }
    return sec;
  }
  const followSection = () => choiceSection('When you pick something', 'follow', [
    ['every', 'The map goes to its work'],
    ['button', 'The map stays until you press Review on map or Show on map'],
  ]);
  // the goal row's focus a page opens on (step t51); the row's own control changes only that page
  const focusSection = () => choiceSection('The page opens on', 'focus', [
    ['open', 'Open goals first'],
    ['finished', 'Finished goals first'],
    ['all', 'All goals, in the plan\'s order'],
  ]);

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
        a.setAttribute('data-menu-key', 'remote');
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
        pair.setAttribute('data-menu-key', 'pair:' + s.id);
        row.append(make('span', '', `Started ${time(s.started)}, ${lastWords(s)}`), pair);
        sec.appendChild(row);
      }
    }
    return sec;
  }

  // a button right after Health, whatever was added to the header between them (ui/71's headerMenu opens, closes
  // and keys it); the keyboard goes to the marked choice on open, and there when the control it was on is gone
  const m = headerMenu({
    id: 'btn-settings', label: 'Settings', icon: 'config', after: 'btn-health', cls: 'hub-set',
    title: 'Settings for the hub, and which Claude Code session is paired',
    draw: () => [followSection(), focusSection(), sessionSection(), msg],
    firstFocus: () => 'follow:' + prefs.follow,
    onOpen: () => { msg.textContent = ''; },
  });
  if (!m) return;
  const draw = () => m.redraw();

  /** @param {Payload | null} p */
  const take = (p) => {
    const pr = p && p.preferences;
    if (pr && (pr.follow === 'every' || pr.follow === 'button')) {
      known = { ...pr, focus: pr.focus === 'finished' || pr.focus === 'all' ? pr.focus : 'open' };
      if (saved === saving) apply(known);
    }
    if (m.isOpen()) draw();
  };
  H.on('payload', take);
  if (H.payload) take(H.payload);
})();
