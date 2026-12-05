// @ts-check
// The hub's link to its own server, for a map page opened through the hub (window.FLOORPLAN_HUB is set by the
// hub when it serves the page). It reads the project's payload, keeps it fresh from the project's events stream,
// holds the one selection every column shares, and sends Approve, Decline, Undo and Refresh with the page key. The same
// stream's session events (chat and history) are passed on as FloorplanHub events of those names.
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

  /** @param {unknown} p */
  const take = (p) => {
    if (!p || typeof p !== 'object') return;
    hub.payload = /** @type {Payload} */ (p); // the payload as the hub sent it
    const payload = hub.payload;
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
