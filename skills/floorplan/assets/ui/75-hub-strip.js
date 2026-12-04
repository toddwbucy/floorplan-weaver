// The two-week strip under the map, for a map page opened through the hub: the 14 days ending today across, one
// lane per repository with a bar per stack of pull requests (from its first one's opening to its last one's merge
// or close, or to today while one is open; Blocked from the day a step it is for got stuck), and a lane of dots for
// the rulings and reports. Clicking a bar selects its pull request, which lights its steps, their cards on the map
// and its merge card; with anything selected, the bars it has nothing to do with are dimmed. When GitHub cannot be
// read the strip says why, in words, and keeps the last bars it had. Every word from the payload goes in as text.
(() => {
  const H = window.FloorplanHub;
  const SC = window.Floorplan;
  if (!H || !SC || !H.slots || !H.slots.strip || !H.lib.make) return;
  const L = H.lib;
  const { make } = L;
  const list = (v) => (Array.isArray(v) ? v : []);
  const has = (o, k) => !!o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);
  const DAYS = 14;
  const DAY = 86400000;
  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const isDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z'));
  const at = (d) => Date.parse(d + 'T00:00:00Z');
  // the hub dates every pull request in the project's time zone (openedOn, closedOn); a bare moment is cut to its day
  const dayOf = (local, iso) => (isDate(local) ? local : typeof iso === 'string' && isDate(iso.slice(0, 10)) ? iso.slice(0, 10) : null);

  // ---------- the strip as numbers (no page needed) ----------
  /** stripDays(today) -> the 14 dates YYYY-MM-DD ending today; today comes from the hub's payload. */
  function stripDays(today) {
    if (!isDate(today)) return [];
    const end = at(today);
    return Array.from({ length: DAYS }, (_, i) => new Date(end - (DAYS - 1 - i) * DAY).toISOString().slice(0, 10));
  }
  const indexIn = (first, d) => Math.round((at(d) - at(first)) / DAY);

  /**
   * stripBars(payload, today) -> [{ lane, root, startDay, endDay, blockedFrom, steps }]
   * One bar per stack of pull requests that shows in the strip's days, lane by lane in the hub's order. Days count
   * 0..13 from the strip's first day. blockedFrom: for a stack still open, the day the first blocker on one of its
   * steps began to hold it up (the hub's from: for a stuck step the day its stuck days ran out; today when the
   * blocker has no date), or null.
   */
  function stripBars(payload, today) {
    const days = stripDays(today);
    if (!days.length) return [];
    const first = days[0];
    const blockers = list(payload && payload.blockers);
    const out = [];
    const prs = payload && payload.prs && typeof payload.prs === 'object' ? payload.prs : {};
    for (const repo of Object.keys(prs)) {
      const got = prs[repo];
      if (!got || typeof got !== 'object') continue;
      const byNumber = new Map(list(got.items).filter((p) => p && typeof p === 'object').map((p) => [p.number, p]));
      for (const st of list(got.stacks)) {
        const members = list(st && st.members).map((n) => byNumber.get(n)).filter(Boolean);
        const opens = members.map((p) => dayOf(p.openedOn, p.opened)).filter(Boolean).sort();
        if (!opens.length) continue;
        const open = members.some((p) => p.state === 'open');
        const closes = members.map((p) => dayOf(p.closedOn, p.closed)).filter(Boolean).sort();
        const end = open || !closes.length ? today : closes[closes.length - 1];
        const endDay = Math.min(DAYS - 1, indexIn(first, end));
        let startDay = Math.max(0, indexIn(first, opens[0]));
        if (endDay < 0 || startDay > DAYS - 1) continue;
        startDay = Math.min(startDay, endDay);
        const steps = list(st.steps).map(String);
        let blockedFrom = null;
        if (open) {
          const mine = blockers.filter((b) => b && steps.includes(b.step));
          if (mine.length) {
            const from = Math.min(...mine.map((b) => (isDate(b.from) ? indexIn(first, b.from) : isDate(b.since) ? indexIn(first, b.since) : endDay)));
            blockedFrom = Math.min(endDay, Math.max(startDay, from));
          }
        }
        out.push({ lane: repo, root: st.root, startDay, endDay, blockedFrom, steps });
      }
    }
    return out;
  }
  /** The date the bar's blocker began, as people read it: the earliest blocker on its steps, else today. */
  function blockedSince(payload, bar, today) {
    const dates = list(payload && payload.blockers).filter((b) => b && bar.steps.includes(b.step)).map((b) => (isDate(b.from) ? b.from : b.since)).filter(isDate).sort();
    return L.dateWords(dates[0] || today);
  }
  Object.assign(H.lib, { stripDays, stripBars });

  // the steps a selection is about, or null when the selection does not concern the strip (nothing dims then)
  function selectedSteps(payload, sel) {
    if (!sel) return null;
    const plan = (payload && payload.plan) || {};
    if (sel.kind === 'goal') return new Set(L.stepsOf(plan, sel.id).map((s) => s.id));
    if (sel.kind === 'step') return new Set([sel.id]);
    if (sel.kind === 'card') return new Set(list(plan.steps).filter((s) => list(s && s.touches).some((t) => L.cardIdOf(payload, t) === sel.id)).map((s) => s.id));
    if (sel.kind === 'approval') {
      const a = list(payload && payload.approvals).find((x) => x && x.id === sel.id);
      const out = new Set();
      for (const c of list(a && a.changes)) {
        if (!c || typeof c.id !== 'string') continue;
        if (c.kind === 'step') out.add(c.id);
        if (c.kind === 'goal') for (const s of L.stepsOf(plan, c.id)) out.add(s.id);
      }
      return out;
    }
    return null;
  }

  // ---------- the band ----------
  const style = make('style');
  style.textContent = `
    .hub-band.hub-strip.hub-has-strip { flex-direction: column; align-items: stretch; gap: 8px; padding: 10px 16px; overflow: hidden; }
    .hub-stop { display: flex; align-items: center; gap: 12px; flex: none; min-width: 0; }
    .hub-stop b { font-size: 17px; font-weight: 600; white-space: nowrap; }
    .hub-stop .hub-rng { font-size: 15px; color: var(--text-2); white-space: nowrap; }
    .hub-stop .hub-snote { font-size: 14px; color: var(--text-2); white-space: nowrap; }
    .hub-stop .btn:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .hub-legend { margin-left: auto; display: flex; gap: 14px; flex-wrap: wrap; justify-content: flex-end; font-size: 14px; color: var(--text-2); }
    .hub-legend span { display: inline-flex; align-items: center; gap: 7px; white-space: nowrap; }
    .hub-legend i { display: inline-block; flex: none; width: 22px; height: 10px; border-radius: 999px; box-sizing: border-box; }
    .hub-legend .hub-k-merged { background: var(--on); }
    .hub-legend .hub-k-open { background: var(--raise-2); box-shadow: inset 0 0 0 1.5px var(--text-3); }
    .hub-legend .hub-k-closed { border: 1.5px dashed var(--text-3); }
    .hub-legend .hub-k-blocked { background: var(--blocked); }
    .hub-legend .hub-k-ruling { width: 12px; height: 12px; background: var(--text); }
    .hub-legend .hub-k-report { width: 12px; height: 12px; box-shadow: inset 0 0 0 3px var(--text); }
    .hub-smsg { margin: 0; flex: none; align-self: flex-start; max-width: 760px; padding: 4px 12px; border-radius: var(--r-ctl); background: var(--warn-bg); color: var(--warn-text); font-size: 15px; line-height: 1.45; }
    .hub-smsg.hub-err { background: var(--surface); color: var(--err-text); border: 1px solid var(--hair-2); }
    .hub-sscroll { flex: 1; min-height: 0; overflow: auto; }
    .hub-sgrid { display: grid; position: relative; width: 100%; min-width: ${200 + DAYS * 88}px; grid-template-columns: 200px repeat(${DAYS}, minmax(88px, 1fr)); }
    .hub-dh { grid-row: 1; padding: 0 0 6px 8px; border-left: 1px solid var(--hair-2); font-size: 14px; color: var(--text-3); white-space: nowrap; }
    .hub-dh.hub-today { color: var(--text); font-weight: 600; }
    .hub-col { grid-row: 2 / -1; border-left: 1px solid var(--hair-2); }
    .hub-col.hub-today { background: var(--hair); }
    .hub-sep { grid-column: 1 / -1; align-self: start; height: 0; border-top: 1px solid var(--hair); }
    .hub-ln { grid-column: 1; display: flex; align-items: center; min-width: 0; padding-right: 10px; font-family: var(--mono); font-size: 14px; color: var(--text-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .hub-ln.hub-words { font-family: inherit; }
    .hub-bar { position: relative; z-index: 1; align-self: center; display: flex; min-width: 0; height: 30px; margin: 0 3px; padding: 0; border: 0; border-radius: 999px; overflow: hidden; background: transparent; color: var(--text); font: inherit; font-size: 14px; font-weight: 500; text-align: left; cursor: pointer; }
    .hub-bar .hub-seg { flex: 1 1 0; display: flex; align-items: center; gap: 7px; min-width: 0; padding: 0 12px; box-sizing: border-box; white-space: nowrap; overflow: hidden; }
    .hub-bar .hub-seg:first-child { border-radius: 999px 0 0 999px; }
    .hub-bar .hub-seg:last-child { border-radius: 0 999px 999px 0; }
    .hub-bar .hub-seg:only-child { border-radius: 999px; }
    .hub-bar .hub-t { overflow: hidden; text-overflow: ellipsis; }
    .hub-bar.hub-merged .hub-seg { background: var(--on); color: var(--on-text); }
    .hub-bar.hub-open .hub-seg { background: var(--raise-2); color: var(--text); box-shadow: inset 0 0 0 1.5px var(--text-3); }
    .hub-bar.hub-closed .hub-seg { background: transparent; color: var(--text-2); border: 1.5px dashed var(--text-3); }
    .hub-bar .hub-seg.hub-blk { background: var(--blocked); color: var(--on-blocked); box-shadow: none; border: 0; font-weight: 600; }
    .hub-bar .hub-n { flex: none; padding: 0 7px; border-radius: 999px; background: var(--hair-2); }
    .hub-bar.hub-sel { outline: 2px solid var(--ring); outline-offset: 2px; }
    .hub-bar:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .hub-bar.hub-dim { opacity: .35; }
    .hub-evs { z-index: 1; align-self: center; justify-self: center; display: flex; gap: 4px; }
    .hub-ev { display: inline-block; width: 14px; height: 14px; border-radius: 50%; box-sizing: border-box; }
    .hub-ev.hub-ruling { background: var(--text); }
    .hub-ev.hub-report { box-shadow: inset 0 0 0 3px var(--text); }
    .hub-now { grid-row: 1 / -1; justify-self: center; z-index: 2; width: 2px; background: var(--text); opacity: .5; pointer-events: none; }`;
  document.head.appendChild(style);

  const band = H.slots.strip;
  const top = make('div', 'hub-stop');
  const msgs = make('div');
  msgs.style.display = 'contents';
  const scroller = make('div', 'hub-sscroll');
  const grid = make('div', 'hub-sgrid');
  scroller.appendChild(grid);
  let busy = false, failed = '', scrolled = false;

  const STATUS_WORDS = {
    'signed-out': () => 'GitHub is not signed in on this computer: run gh auth login',
    missing: () => 'GitHub\'s command line tool (gh) is not installed on this computer, so pull requests cannot be read.',
    reading: () => 'Reading pull requests from GitHub...',
    error: (repo, got) => `Pull requests for ${repo} could not be read: ${String((got && got.message) || 'GitHub gave no reason.')}`,
  };
  function messages(p) {
    const prs = p && p.prs && typeof p.prs === 'object' ? p.prs : {};
    const repos = Object.keys(prs);
    if (!repos.length) return [{ text: 'This project names no GitHub repositories, so there are no pull requests to show.', err: false }];
    const out = [];
    for (const repo of repos) {
      const got = prs[repo] || {};
      if (got.status === 'ok') continue;
      const word = has(STATUS_WORDS, got.status) ? STATUS_WORDS[got.status](repo, got) : STATUS_WORDS.error(repo, got);
      const kept = got.status !== 'reading' && list(got.items).length ? ' The bars are from the last time it could be read.' : '';
      const text = word + kept;
      if (!out.some((m) => m.text === text)) out.push({ text, err: got.status === 'error' });
    }
    return out;
  }

  const dayHead = (d, i) => {
    const [y, m, day] = d.split('-').map(Number);
    const wd = WEEKDAYS[new Date(Date.UTC(y, m - 1, day)).getUTCDay()];
    return `${wd} ${day}${i === 0 || day === 1 ? ' ' + MONTHS[m - 1] : ''}`;
  };
  const legend = () => {
    const l = make('div', 'hub-legend');
    for (const [cls, word] of [['merged', 'Merged'], ['open', 'Open'], ['closed', 'Closed'], ['blocked', 'Blocked'], ['ruling', 'Ruling'], ['report', 'Report']]) {
      const s = make('span');
      s.append(make('i', 'hub-k-' + cls), make('span', '', word));
      l.appendChild(s);
    }
    return l;
  };
  const place = (el, col, row) => { el.style.gridColumn = col; el.style.gridRow = row; return el; };

  async function refresh() {
    if (busy || typeof H.refresh !== 'function') return;
    busy = true; failed = '';
    draw(true);
    const r = await H.refresh();
    busy = false;
    if (!r || !r.ok) failed = (r && r.error) || 'The hub could not read GitHub just now.';
    draw(true);
  }

  let drawn = null;
  function draw(force) {
    const p = H.payload;
    if (!p) return;
    const today = p.today;
    const days = stripDays(today);
    const key = JSON.stringify([p.prs, p.events, p.blockers, today, p.plan && p.plan.steps, H.selection, busy, failed]);
    if (!force && key === drawn) return;
    drawn = key;
    band.classList.add('hub-has-strip');

    // the top line: the title, the dates, Refresh and the legend
    const b = make('button', 'btn soft', busy ? 'Reading...' : 'Refresh');
    b.type = 'button';
    b.disabled = busy;
    b.addEventListener('click', refresh);
    const parts = [make('b', '', 'Last two weeks')];
    if (days.length) parts.push(make('span', 'hub-rng', `${L.dateWords(days[0])} to ${L.dateWords(days[DAYS - 1])}`));
    parts.push(b);
    if (busy) parts.push(make('span', 'hub-snote', 'Reading from GitHub, which can take up to 30 seconds'));
    parts.push(legend());
    top.replaceChildren(...parts);

    const notes = messages(p).map((m) => { const el = make('p', 'hub-smsg' + (m.err ? ' hub-err' : ''), m.text); el.setAttribute('role', 'status'); return el; });
    if (failed) { const el = make('p', 'hub-smsg hub-err', failed); el.setAttribute('role', 'status'); notes.push(el); }
    msgs.replaceChildren(...notes);

    // lanes: each repository's bars packed into rows so none overlap, then the rulings and reports
    const bars = stripBars(p, today);
    const lanes = Object.keys(p.prs && typeof p.prs === 'object' ? p.prs : {}).map((repo) => {
      const rows = [];
      for (const bar of bars.filter((x) => x.lane === repo).sort((x, y) => x.startDay - y.startDay || x.root - y.root)) {
        let r = rows.findIndex((ends) => ends < bar.startDay);
        if (r < 0) { rows.push(-1); r = rows.length - 1; }
        rows[r] = bar.endDay;
        bar.row = r;
      }
      return { repo, rows: Math.max(1, rows.length), bars: bars.filter((x) => x.lane === repo) };
    });
    const totalRows = lanes.reduce((n, l) => n + l.rows, 0) + 1;
    grid.style.gridTemplateRows = `auto repeat(${totalRows}, 42px)`;

    const kids = [make('span')];
    days.forEach((d, i) => kids.push(place(make('span', 'hub-dh' + (i === DAYS - 1 ? ' hub-today' : ''), dayHead(d, i)), String(i + 2), '1')));
    days.forEach((_, i) => kids.push(place(make('span', 'hub-col' + (i === DAYS - 1 ? ' hub-today' : '')), String(i + 2), '2 / -1')));

    const sel = H.selection;
    const steps = selectedSteps(p, sel);
    const selStack = sel && sel.kind === 'pr' && L.prStack ? L.prStack(p, sel.id) : null;
    let row = 2;
    for (const lane of lanes) {
      kids.push(place(make('span', 'hub-sep'), '1 / -1', String(row)));
      const label = make('span', 'hub-ln', lane.repo.split('/').pop());
      label.setAttribute('title', lane.repo);
      kids.push(place(label, '1', `${row} / span ${lane.rows}`));
      const got = p.prs[lane.repo] || {};
      const byNumber = new Map(list(got.items).map((x) => [x.number, x]));
      for (const bar of lane.bars) {
        const id = `${lane.repo}#${bar.root}`;
        const st = list(got.stacks).find((x) => x && x.root === bar.root) || { members: [bar.root] };
        const members = list(st.members).map((n) => byNumber.get(n)).filter(Boolean);
        const root = byNumber.get(bar.root) || {};
        const state = members.some((x) => x.state === 'open') ? 'open' : root.state === 'merged' ? 'merged' : 'closed';
        const isSel = !!(selStack && selStack.repo === lane.repo && selStack.root === bar.root);
        const linked = selStack ? isSel : steps ? bar.steps.some((s) => steps.has(s)) : true;
        const el = make('button', `hub-bar hub-${state}` + (isSel ? ' hub-sel' : '') + (linked ? '' : ' hub-dim'));
        el.type = 'button';
        el.dataset.pr = id;
        el.setAttribute('aria-pressed', String(isSel));
        const title = String(root.title || `Pull request #${bar.root}`);
        const seg = make('span', 'hub-seg');
        seg.append(make('span', 'hub-t', `${title} #${bar.root}`));
        if (members.length > 1) seg.appendChild(make('span', 'hub-n', String(members.length)));
        const since = bar.blockedFrom === null ? '' : `Blocked since ${blockedSince(p, bar, today)}`;
        if (bar.blockedFrom === null) el.appendChild(seg);
        else if (bar.blockedFrom <= bar.startDay) { seg.classList.add('hub-blk'); seg.appendChild(make('span', 'hub-t', since)); el.appendChild(seg); }
        else {
          seg.style.flexGrow = String(bar.blockedFrom - bar.startDay);
          const blk = make('span', 'hub-seg hub-blk');
          blk.style.flexGrow = String(bar.endDay - bar.blockedFrom + 1);
          blk.appendChild(make('span', 'hub-t', since));
          el.append(seg, blk);
        }
        const opened = L.dateWords(root.openedOn || root.opened);
        const words = [`${lane.repo} #${bar.root}: ${title}`, members.length > 1 ? `a stack of ${members.length} pull requests` : '', opened ? `opened ${opened}` : '',
          state === 'open' ? 'open' : state === 'merged' ? `merged ${L.dateWords(root.closedOn || root.closed)}` : 'closed without merging', since].filter(Boolean).join(', ');
        el.setAttribute('title', words);
        el.setAttribute('aria-label', words);
        el.addEventListener('click', () => H.select(isSel ? null : { kind: 'pr', id, label: title }));
        kids.push(place(el, `${bar.startDay + 2} / ${bar.endDay + 3}`, String(row + bar.row)));
      }
      row += lane.rows;
    }
    // the rulings and reports, a dot each on its day
    kids.push(place(make('span', 'hub-sep'), '1 / -1', String(row)));
    kids.push(place(make('span', 'hub-ln hub-words', 'Rulings and reports'), '1', String(row)));
    const byDay = new Map();
    for (const ev of list(p.events)) {
      if (!ev || !isDate(ev.on) || !days.length) continue;
      const i = indexIn(days[0], ev.on);
      if (i < 0 || i >= DAYS) continue;
      if (!byDay.has(i)) byDay.set(i, []);
      byDay.get(i).push(ev);
    }
    for (const [i, evs] of byDay) {
      const box = make('span', 'hub-evs');
      for (const ev of evs) {
        const report = ev.kind === 'report';
        const dot = make('span', 'hub-ev ' + (report ? 'hub-report' : 'hub-ruling'));
        const words = `${report ? 'Report' : 'Ruling'}: ${String(ev.label || '')}, ${L.dateWords(ev.on)}`;
        dot.setAttribute('role', 'img');
        dot.setAttribute('aria-label', words);
        dot.setAttribute('title', words);
        box.appendChild(dot);
      }
      kids.push(place(box, String(i + 2), String(row)));
    }
    if (days.length) kids.push(place(make('span', 'hub-now'), String(DAYS + 1), '1 / -1'));
    grid.replaceChildren(...kids);
    if (band.children[0] !== top) band.replaceChildren(top, msgs, scroller);
    // the first time, the strip shows today at its right edge
    if (!scrolled && scroller.scrollWidth > scroller.clientWidth) { scroller.scrollLeft = scroller.scrollWidth; scrolled = true; }
  }

  H.on('payload', () => draw(false));
  H.on('select', () => draw(false));
  if (H.payload) draw(true);
})();
