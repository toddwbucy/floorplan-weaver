// @ts-check
// The hub's link to its own server, for a map page opened through the hub (window.FLOORPLAN_HUB is set by the
// hub when it serves the page). It reads the project's payload, keeps it fresh from the project's events stream,
// holds the one selection every column shares, and sends Approve, Decline, Undo and Refresh with the page key. The same
// stream's session events (chat and history) are passed on as FloorplanHub events of those names.
// Every hub page gets an "All projects" link back to the front page beside the map's name. A project with no map
// yet gets this page made from an empty map (FLOORPLAN_HUB.empty): its map area says how to draw the map, and the
// page reloads into the map page once a payload says the map is there.
// Opened without the hub (a map from open.mjs) it does nothing at all: no requests, no window.FloorplanHub.
(() => {
  /** @typedef {import('../../../../hub/types.js').FloorplanHub} FloorplanHub */
  /** @typedef {import('../../../../hub/types.js').HubPageEvents} HubPageEvents */
  /** @typedef {import('../../../../hub/types.js').Selection} Selection */
  /** @typedef {import('../../../../hub/types.js').Payload} Payload */
  /** @typedef {import('../../../../hub/types.js').StripAnswer} StripAnswer */
  /** @template {object} [T={}] @typedef {import('../../../../hub/types.js').WriteResult<T>} WriteResult */
  const HUB = window.FLOORPLAN_HUB;
  const SC = window.Floorplan;
  if (!HUB || !SC || typeof HUB.base !== 'string' || typeof HUB.project !== 'string') return;

  // the hub serves this page, so its API is on the same address (the page's policy allows only 'self')
  const API = HUB.base + 'api/projects/' + encodeURIComponent(HUB.project);
  // listeners kept by event name; emit gives each one the data of its own event
  /** @type {Record<string, Array<(data: unknown) => void>>} */
  const listeners = {};
  /** @type {FloorplanHub['emit']} */
  const emit = (event, data) => {
    for (const fn of listeners[event] || []) { try { fn(data); } catch (e) { console.error('floorplan hub', e); } }
  };

  /** @type {FloorplanHub} */
  const hub = {
    payload: null,
    selection: null,
    problem: null,
    slots: null, // set by ui/71-hub-layout.js: the element each column draws into
    on(event, fn) { (listeners[event] ||= []).push(/** @type {(data: unknown) => void} */ (fn)); },
    emit,
    /** sel: { kind: 'goal'|'step'|'card'|'pr'|'passage', id, label } or null */
    select(sel) {
      // the kind is passed on as given: each column draws only the kinds it knows
      hub.selection = sel && typeof sel === 'object' ? { kind: /** @type {Selection['kind']} */ (String(sel.kind)), id: String(sel.id), label: String(sel.label ?? sel.id) } : null;
      emit('select', hub.selection);
    },
    approve: (id, note = '') => send('approve', { id, note }),
    decline: (id) => send('decline', { id }),
    /** rulingId: the ruling this Undo is for; the hub refuses when a newer one came after it */
    undo: (rulingId) => send('undo', typeof rulingId === 'string' ? { ruling: rulingId } : {}),
    /** reads the project's pull requests from GitHub again; the fresh payload comes on the events stream */
    refresh: () => send('refresh', {}),
    /** the strip for a range of days (YYYY-MM-DD): { ok: true, from, to, today, days, bars, rulings, reading, partial } or { ok: false, error } */
    strip: async (from, to) => {
      try {
        const r = await fetch(API + '/strip?from=' + encodeURIComponent(from) + '&to=' + encodeURIComponent(to), { headers: { 'x-hub-token': HUB.token } });
        /** @type {unknown} */
        let out = null;
        try { out = await r.json(); } catch { /* no JSON in the answer */ }
        if (!out || typeof out !== 'object') return { ok: false, error: `The hub answered ${r.status}.` };
        // the strip route's answer, as sent
        const got = /** @type {StripAnswer & { error?: unknown }} */ (out);
        return r.ok ? { ...got, ok: true } : { ok: false, error: String(got.error || `The hub answered ${r.status}.`) };
      } catch (e) {
        return { ok: false, error: 'The hub could not be reached.' };
      }
    },
    // each part adds its own helpers as it loads (ui/71 the layout's, ui/72 the shared ones, and so on)
    lib: /** @type {FloorplanHub['lib']} */ ({}),
  };
  window.FloorplanHub = hub;

  // ---------- a way back to the front page, beside the map's name ----------
  const nameEl = document.getElementById('proj-name');
  if (nameEl) {
    const back = document.createElement('a');
    back.className = 'btn hub-home';
    back.setAttribute('href', '/');
    back.textContent = 'All projects';
    (nameEl.closest('.brand') || nameEl).after(back);
  }

  // ---------- a project with no map yet: what the map area says ----------
  const EMPTY = HUB.empty === true;
  if (EMPTY) {
    const stage = document.getElementById('stage');
    if (stage) {
      const style = document.createElement('style');
      style.textContent = `
        body.hub-no-map #empty { display: none !important; }
        .hub-nomap { position: absolute; inset: 0; z-index: 2; display: grid; place-items: center; overflow: auto; padding: 24px; box-sizing: border-box; }
        .hub-nomap-box { max-width: 760px; padding: 24px 28px; background: var(--surface); border: 1px solid var(--hair-2); border-radius: var(--r-panel); color: var(--text); font-size: 17px; line-height: 1.5; }
        .hub-nomap-box h2 { margin: 0 0 8px; font-size: 24px; font-weight: 600; }
        .hub-nomap-box p { margin: 12px 0 0; }
        .hub-nomap-box ol { margin: 8px 0 0; padding-left: 24px; }
        .hub-nomap-box li { margin: 6px 0; }
        .hub-nomap-box code, .hub-nomap-box .hub-nomap-dir { font-family: var(--mono); font-size: 16px; overflow-wrap: anywhere; }
        .hub-nomap-box .hub-nomap-dir { margin: 0; color: var(--text-2); }
        .hub-nomap-box .hub-nomap-note { color: var(--text-2); }`;
      document.head.appendChild(style);
      /**
       * @template {keyof HTMLElementTagNameMap} K
       * @param {K} tag
       * @param {string} cls
       * @param {...(string | Node)} kids
       * @returns {HTMLElementTagNameMap[K]}
       */
      const make = (tag, cls, ...kids) => {
        const el = document.createElement(tag);
        if (cls) el.className = cls;
        for (const k of kids) el.appendChild(typeof k === 'string' ? document.createTextNode(k) : k);
        return el;
      };
      /** @param {string} words */
      const code = (words) => make('code', '', words);
      const root = typeof HUB.root === 'string' ? HUB.root : '';
      const clone = typeof HUB.clone === 'string' && HUB.clone ? HUB.clone : '';
      // a clone on Windows (its path starts with a drive letter): paths joined with backslashes and quoted for
      // PowerShell, in single quotes with each ' doubled, so $, %, !, a backtick or " stay as they are (double
      // quotes would not keep them). PowerShell also reads the curly single quotes (U+2018 to U+201B) as one, so
      // they are doubled too. Elsewhere, slashes and a POSIX shell's single quotes, with ' as '\''.
      const windows = /^[A-Za-z]:[\\/]/.test(clone || root);
      /** @param {string} p */
      const quote = (p) => (windows ? `'${p.replace(/['\u2018-\u201B]/g, (q) => q + q)}'` : `'${p.replace(/'/g, `'\\''`)}'`);
      // a path as a shell reads it: quoted when it holds anything but plain path characters
      /** @param {string} p */
      const shell = (p) => ((windows ? /^[\w.\\:/-]+$/ : /^[\w./-]+$/).test(p) ? p : quote(p));
      const arg = root ? shell(root) : '<the project\'s folder>';
      /** @param {string} rel */
      const inClone = (rel) => (clone ? (windows ? `${clone.replace(/\\+$/, '')}\\${rel.replace(/\//g, '\\')}` : `${clone}/${rel}`) : rel);
      // the scripts by the clone's full path, quoted as a whole, as the session's instructions name them
      /** @param {string} script */
      const run = (script) => `node ${clone ? quote(inClone(`skills/floorplan/scripts/${script}`)) : `skills/floorplan/scripts/${script}`} ${arg}`;
      const box = make('div', 'hub-nomap-box',
        make('h2', '', 'No map yet'),
        ...(root ? [make('p', 'hub-nomap-dir', root)] : []),
        make('p', '', 'Turn on Claude Code in its column and ask it to draw the map of this folder. It is told to follow the hub\'s own Floorplan skill.'),
        make('p', '', 'Or build it by hand with the hub\'s own scripts', ...(clone ? [', in ', code(clone)] : []), windows ? ' (in PowerShell):' : ':'),
        make('ol', '',
          make('li', '', 'Run ', code(run('scan.mjs'))),
          make('li', '', 'Write ', code('architecture.json'), ' in the project\'s ', code('.floorplan_weaver/'), ' folder, as the skill describes (', code(inClone('skills/floorplan/SKILL.md')), ').'),
          make('li', '', 'Run ', code(run('build.mjs')))));
      // an older map: what the build's OLD MAP line says of it, word for word (one sentence that is always true,
      // or that the old folder is a link). Its files are copied by hand when it is a link, or when
      // .floorplan_weaver/ exists without the old map's architecture.json or plan.json (the copy is made only when
      // that folder is first made). Otherwise the copy was made, or the next run makes it.
      if (typeof HUB.oldMap === 'string' && HUB.oldMap) {
        const byHand = HUB.oldMapIsLink === true || HUB.oldMapMissing === true;
        box.appendChild(make('p', '', `This project has an older map in its ${HUB.oldMap}/ folder, which the hub does not show.`));
        if (typeof HUB.oldMapLine === 'string' && HUB.oldMapLine) box.appendChild(make('p', '', HUB.oldMapLine));
        box.appendChild(make('p', '', byHand
          ? 'Copy its files into .floorplan_weaver/ by hand first, then build the map again as above.'
          : 'Build the map again as above. The old folder is left as it is. If anything is missing from .floorplan_weaver/, copy it by hand.'));
      }
      box.appendChild(make('p', 'hub-nomap-note', 'This page turns into the map once it is written.'));
      const holder = make('div', 'hub-nomap', box);
      stage.appendChild(holder);
      document.body.classList.add('hub-no-map');
    }
  }
  let reloading = false;

  /** @param {unknown} p */
  const take = (p) => {
    if (!p || typeof p !== 'object') return;
    hub.payload = /** @type {Payload} */ (p); // the payload as the hub sent it
    const payload = hub.payload;
    // the map was written: the hub now serves the map page at this address
    // (the parts keep what would be lost first: the session column its unsent message)
    if (EMPTY && payload.map === true && !reloading) { reloading = true; emit('leaving', null); window.location.reload(); return; }
    hub.problem = null;
    emit('payload', payload);
  };
  /** @param {unknown} message */
  const trouble = (message) => { hub.problem = String(message); emit('problem', hub.problem); };

  // Approve, Decline, Undo and Refresh: the answer is { ok: true } or { ok: false, problems | error }, never a throw
  /**
   * @template {object} [T={}]
   * @param {string} action
   * @param {object} body
   * @returns {Promise<WriteResult<T>>}
   */
  async function send(action, body) {
    if (!HUB) return { ok: false, error: 'This page was not opened through the hub.' }; // not reached: checked above
    try {
      const r = await fetch(API + '/' + action, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hub-token': HUB.token, 'x-hub-page': HUB.pageKey },
        body: JSON.stringify(body),
      });
      /** @type {unknown} */
      let out = null;
      try { out = await r.json(); } catch { /* no JSON in the answer */ }
      return out && typeof out === 'object' ? /** @type {WriteResult<T>} */ (out) : { ok: false, error: `The hub answered ${r.status}.` };
    } catch (e) {
      return { ok: false, error: 'The hub could not be reached.' };
    }
  }

  // the stream sends the payload as soon as it opens; the first fetch only counts if it answers sooner
  let streamed = false;
  fetch(API, { headers: { 'x-hub-token': HUB.token } })
    .then(async (r) => { if (!r.ok) throw new Error(`The hub answered ${r.status} for this project.`); return r.json(); })
    .then((p) => { if (!streamed) take(p); })
    .catch((e) => { if (!streamed) trouble(e.message || 'The hub could not be reached.'); });

  // each message on the stream is a fresh payload; the browser reconnects by itself if the hub restarts
  if (typeof EventSource === 'function') {
    const events = new EventSource(API + '/events?token=' + encodeURIComponent(HUB.token));
    events.addEventListener('plan', (ev) => { try { const p = JSON.parse(ev.data); streamed = true; take(p); } catch { /* a broken message is skipped */ } });
    events.addEventListener('problem', (ev) => { try { trouble(JSON.parse(ev.data).error); } catch { /* skipped */ } });
    /** @type {Array<'chat' | 'history'>} */
    const kinds = ['chat', 'history'];
    for (const type of kinds) {
      events.addEventListener(type, (ev) => { let d; try { d = JSON.parse(ev.data); } catch { return; } if (d && typeof d === 'object') emit(type, d); });
    }
    // while it reconnects by itself the error is passing; once the browser gives up (CLOSED, 2) the page says so
    events.addEventListener('error', () => { if (events.readyState === 2) trouble('Lost touch with the hub. Reload the page to reconnect.'); });
  }
})();
