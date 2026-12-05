// The hub's link to its own server, for a map page opened through the hub (window.FLOORPLAN_HUB is set by the
// hub when it serves the page). It reads the project's payload, keeps it fresh from the project's events stream,
// holds the one selection every column shares, and sends Approve, Decline, Undo and Refresh with the page key. The same
// stream's session events (chat and history) are passed on as FloorplanHub events of those names.
// Opened without the hub (a map from open.mjs) it does nothing at all: no requests, no window.FloorplanHub.
(() => {
  const HUB = window.FLOORPLAN_HUB;
  const SC = window.Floorplan;
  if (!HUB || !SC || typeof HUB.base !== 'string' || typeof HUB.project !== 'string') return;

  // the hub serves this page, so its API is on the same address (the page's policy allows only 'self')
  const API = HUB.base + 'api/projects/' + encodeURIComponent(HUB.project);
  const listeners = {};
  const emit = (event, data) => {
    for (const fn of listeners[event] || []) { try { fn(data); } catch (e) { console.error('floorplan hub', e); } }
  };

  const hub = {
    payload: null,
    selection: null,
    problem: null,
    slots: null, // set by ui/71-hub-layout.js: the element each column draws into
    on(event, fn) { (listeners[event] ||= []).push(fn); },
    emit,
    /** sel: { kind: 'goal'|'step'|'card'|'pr'|'passage', id, label } or null */
    select(sel) {
      hub.selection = sel && typeof sel === 'object' ? { kind: String(sel.kind), id: String(sel.id), label: String(sel.label ?? sel.id) } : null;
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
        let out = null;
        try { out = await r.json(); } catch { /* no JSON in the answer */ }
        if (!out || typeof out !== 'object') return { ok: false, error: `The hub answered ${r.status}.` };
        return r.ok ? { ...out, ok: true } : { ok: false, error: String(out.error || `The hub answered ${r.status}.`) };
      } catch (e) {
        return { ok: false, error: 'The hub could not be reached.' };
      }
    },
    lib: {},
  };
  window.FloorplanHub = hub;

  const take = (p) => {
    if (!p || typeof p !== 'object') return;
    hub.payload = p;
    hub.problem = null;
    emit('payload', p);
  };
  const trouble = (message) => { hub.problem = String(message); emit('problem', hub.problem); };

  // Approve, Decline, Undo and Refresh: the answer is { ok: true } or { ok: false, problems | error }, never a throw
  async function send(action, body) {
    try {
      const r = await fetch(API + '/' + action, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hub-token': HUB.token, 'x-hub-page': HUB.pageKey },
        body: JSON.stringify(body),
      });
      let out = null;
      try { out = await r.json(); } catch { /* no JSON in the answer */ }
      return out && typeof out === 'object' ? out : { ok: false, error: `The hub answered ${r.status}.` };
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
    for (const type of ['chat', 'history']) {
      events.addEventListener(type, (ev) => { let d; try { d = JSON.parse(ev.data); } catch { return; } if (d && typeof d === 'object') emit(type, d); });
    }
    // while it reconnects by itself the error is passing; once the browser gives up (CLOSED, 2) the page says so
    events.addEventListener('error', () => { if (events.readyState === 2) trouble('Lost touch with the hub. Reload the page to reconnect.'); });
  }
})();
