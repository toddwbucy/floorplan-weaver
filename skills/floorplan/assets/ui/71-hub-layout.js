// @ts-check
// The hub's cockpit layout, for a map page opened through the hub: on a wide screen six columns side by side
// (goals, choices, approvals, the map with its goal row and two-week strip, details, the open document; what is
// staged for Claude Code is in the header's Staged menu since step t50). Choices starts as its rail: it opens by itself when a choice arrives, where there is room, and folds
// again when none is left. Side columns fold to a 44px rail and resize by dragging the 16px gap beside them (or with the arrow
// keys and Home on a focused gap); the map gives or takes the difference. The map never folds. Narrower than the
// map and one side column need (lib.WIDE, 1848px), the page is the laptop layout: the map's area across the page,
// with a Map / Documents / Work switch.
// Each column's element is in FloorplanHub.slots; later parts fill their slot. Without the hub nothing happens.
(() => {
  /** @typedef {import('../../../../hub/types.js').ColumnDef} ColumnDef */
  /** @typedef {import('../../../../hub/types.js').PlacedColumn} PlacedColumn */
  /** @typedef {import('../../../../hub/types.js').Layout} Layout */
  /** @typedef {import('../../../../hub/types.js').LayoutState} LayoutState */
  /** @typedef {import('../../../../hub/types.js').Box} Box */
  /** @typedef {import('../../../../hub/types.js').LayoutEvent} LayoutEvent */
  /** @typedef {import('../../../../hub/types.js').Slots} Slots */
  /** @typedef {import('../../../../hub/types.js').Payload} Payload */
  /** @typedef {Partial<LayoutState> | null | undefined} StateIn */
  const hubIn = window.FloorplanHub;
  const scIn = window.Floorplan;
  const HUB = window.FLOORPLAN_HUB;
  if (!hubIn || !scIn || !HUB) return;
  // known to be there from here on, in the functions below too
  const H = hubIn, SC = scIn;

  // ---------- the layout as numbers (no page needed) ----------
  /** @type {ColumnDef[]} */
  const COLUMNS = [
    { id: 'goals', width: 660, floor: 360 },
    { id: 'choices', width: 480, floor: 360 },
    { id: 'approvals', width: 480, floor: 360 },
    { id: 'map', floor: 1200 },
    { id: 'details', width: 360, floor: 360 },
    { id: 'document', width: 760, floor: 360 },
  ];
  const GAP = 16, RAIL = 44, MARGIN = 16, STEP = 16;
  // a window shorter than this leaves the wide layout's map no height, and a laptop map under LAPTOP_MAP_MIN no width
  const SHORT = 640, LAPTOP_MAP_MIN = 400;
  // heights of the bands inside the map column: the goal row above the map, the two-week strip under it
  const BANDS = { wide: { goalRow: 116, strip: 296 }, laptop: { goalRow: 96, strip: 120 } };
  // on a wide screen the strip resizes by its top edge: never under STRIP_MIN, never leaving the map under MAP_MIN_H;
  // the goal row resizes by its bottom edge (step t51's row, t52): never under one line of cards, ROW_MIN
  const STRIP_MIN = 160, MAP_MIN_H = 240, ROW_MIN = 116;
  // which side columns give way first when nobody has opened any: the first of these
  const GIVE_WAY = ['document', 'details', 'choices', 'goals', 'approvals'];
  // side columns that are a rail until they are opened: Choices, while no choice waits
  const RAIL_FIRST = ['choices'];

  /** @param {string} id */
  const def = (id) => COLUMNS.find((c) => c.id === id);
  // a column id from COLUMNS or GIVE_WAY, or from a state already filtered to them
  /** @param {string} id */
  const known = (id) => /** @type {ColumnDef} */ (def(id));
  const MAP = known('map');
  /** @param {ColumnDef | undefined} c */
  const foldable = (c) => !!c && c.id !== 'map';
  const SIDES = COLUMNS.filter(foldable);
  // the narrowest wide page: the map and one side column at their floors, the other side columns as rails, the
  // gaps and the margins. Narrower than this the page is in laptop mode.
  const WIDE = 2 * MARGIN + GAP * (COLUMNS.length - 1) + MAP.floor + Math.min(...SIDES.map((c) => c.floor)) + RAIL * (SIDES.length - 1);
  /** @param {string} id */
  const leftOfMap = (id) => COLUMNS.findIndex((c) => c.id === id) < COLUMNS.findIndex((c) => c.id === 'map');
  // a width past any screen a page is laid out on counts as no width at all (the default)
  const MAX_WIDTH = 8192;
  /**
   * @param {unknown} v
   * @returns {number | null}
   */
  const whole = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= MAX_WIDTH ? Math.round(v) : null);
  /**
   * @param {StateIn} state
   * @returns {LayoutState}
   */
  const copy = (state) => {
    const opened = state && state.opened;
    return {
      ...(state || {}),
      widths: { ...((state && state.widths) || {}) },
      folded: { ...((state && state.folded) || {}) },
      opened: Array.isArray(opened) ? opened.slice() : [],
    };
  };
  // the side columns in the order they give way: never opened first (in GIVE_WAY's order), then by when they
  // were last opened, the most recent last
  /**
   * @param {Partial<LayoutState>} state
   * @returns {string[]}
   */
  const giveWayOrder = (state) => {
    const opened = (Array.isArray(state.opened) ? state.opened : []).filter((id) => foldable(def(id)));
    return [...GIVE_WAY.filter((id) => !opened.includes(id)), ...opened.filter((id, i) => opened.indexOf(id) === i)];
  };

  // each column's width and fold as the state asks, before anything gives way
  /**
   * @param {Partial<LayoutState>} state
   * @returns {Record<string, { width: number, folded: boolean }>}
   */
  function asked(state) {
    /** @type {Record<string, { width: number, folded: boolean }>} */
    const out = {};
    for (const c of COLUMNS) {
      if (c.id === 'map') continue;
      const said = state.folded?.[c.id];
      const folded = foldable(c) && (said === true || (said === undefined && RAIL_FIRST.includes(c.id)));
      out[c.id] = { width: folded ? RAIL : Math.max(c.floor, whole(state.widths?.[c.id]) ?? c.width ?? c.floor), folded };
    }
    return out;
  }
  /**
   * @param {number} total
   * @param {Record<string, { width: number }>} sides
   */
  const mapWidth = (total, sides) => total - 2 * MARGIN - GAP * (COLUMNS.length - 1) - Object.values(sides).reduce((a, s) => a + s.width, 0);

  /**
   * @param {number} total
   * @returns {Layout}
   */
  function laptop(total) {
    return { mode: 'laptop', columns: [{ id: 'map', left: MARGIN, width: Math.max(0, total - 2 * MARGIN), folded: false }] };
  }

  /**
   * layoutColumns(width, state) -> { mode: 'wide'|'laptop', columns: [{ id, left, width, folded }] }
   * When the columns asked for do not leave the map its 1200px, they give way: the side columns down to their
   * floors, then folded to rails, each step taking the side column
   * least recently opened first. The column opened last keeps its width until every other side column has
   * folded, then goes down to its floor; it never folds (the narrowest wide page has room for it).
   * The state itself is not changed.
   * @param {unknown} width
   * @param {StateIn} [state]
   * @returns {Layout}
   */
  function layoutColumns(width, state = { widths: {}, folded: {} }) {
    const total = Math.max(0, Math.round(Number(width) || 0));
    if (total < WIDE) return laptop(total);
    /** @type {Partial<LayoutState>} */
    const st = state || {};
    const sides = asked(st);
    let map = mapWidth(total, sides);
    /**
     * @param {string} id
     * @param {number} to
     */
    const give = (id, to) => {
      const s = sides[id];
      if (s.folded || map >= MAP.floor || s.width <= to) return;
      const take = Math.min(s.width - to, MAP.floor - map);
      s.width -= take; map += take;
    };
    const order = giveWayOrder(st);
    // the column with priority: the one opened last, while it is open
    const lastOpened = Array.isArray(st.opened) && st.opened.length ? st.opened.at(-1) : undefined;
    const last = lastOpened && sides[lastOpened] && !sides[lastOpened].folded ? lastOpened : null;
    const others = order.filter((id) => id !== last);
    for (const id of others) give(id, known(id).floor);
    for (const id of others) {
      if (map >= MAP.floor) break;
      const s = sides[id];
      if (!s.folded) { map += s.width - RAIL; s.width = RAIL; s.folded = true; }
    }
    if (last) give(last, known(last).floor);
    let left = MARGIN;
    const columns = COLUMNS.map((c) => {
      const s = c.id === 'map' ? { width: map, folded: false } : sides[c.id];
      const col = { id: c.id, left, width: s.width, folded: s.folded };
      left += s.width + GAP;
      return col;
    });
    return { mode: 'wide', columns };
  }

  /**
   * openColumn(state, id) -> a new state with the column open and marked as the one opened last.
   * @param {StateIn} state
   * @param {string} id
   * @returns {LayoutState}
   */
  function openColumn(state, id) {
    const next = copy(state);
    if (!foldable(def(id))) return next;
    next.folded[id] = false;
    next.opened = [...next.opened.filter((x) => x !== id), id];
    return next;
  }

  /**
   * resizeColumn(state, id, width, totalWidth) -> a new state. Below its floor a column folds (the map has no
   * width of its own). A column resized counts as opened last, so the others
   * give way to it. It grows at most by what the map has above its 1200px as the page is laid out at totalWidth,
   * and a column made wider never ends up narrower than it was shown.
   * @param {StateIn} state
   * @param {string} id
   * @param {unknown} width
   * @param {number} totalWidth
   * @returns {LayoutState}
   */
  function resizeColumn(state, id, width, totalWidth) {
    const c = def(id);
    const w = Math.round(Number(width));
    if (!c || c.id === 'map' || !Number.isFinite(w)) return copy(state);
    if (w < c.floor) { const next = copy(state); next.folded[id] = true; return next; }
    const next = openColumn(state, id);
    const lay = layoutColumns(totalWidth, next);
    const shown = lay.columns.find((x) => x.id === id);
    if (lay.mode !== 'wide' || !shown || shown.folded) { next.widths[id] = w; return next; }
    const mapCol = /** @type {PlacedColumn} */ (lay.columns.find((x) => x.id === 'map')); // a wide layout has the map
    const room = Math.max(0, mapCol.width - MAP.floor);
    next.widths[id] = w > shown.width ? Math.min(w, shown.width + room) : w;
    return next;
  }

  /**
   * resetColumn(state, id) -> a new state with the column open at its default width.
   * @param {StateIn} state
   * @param {string} id
   * @returns {LayoutState}
   */
  function resetColumn(state, id) {
    const next = foldable(def(id)) ? openColumn(state, id) : copy(state);
    delete next.widths[id];
    return next;
  }

  /**
   * nudgeColumn(state, id, key, totalWidth): what a key does on a focused gap. ArrowLeft and ArrowRight move
   * the gap 16px (a left column's gap is on its right, the others' on their left); Home resets the column.
   * From a rail, the key that widens reopens the column at its floor.
   * @param {StateIn} state
   * @param {string} id
   * @param {string} key
   * @param {number} totalWidth
   * @returns {LayoutState}
   */
  function nudgeColumn(state, id, key, totalWidth) {
    if (key === 'Home') return resetColumn(state, id);
    const c = def(id);
    if (!c || c.id === 'map' || (key !== 'ArrowLeft' && key !== 'ArrowRight')) return copy(state);
    const grow = (key === 'ArrowRight') === leftOfMap(id);
    const shown = layoutColumns(totalWidth, state || {}).columns.find((x) => x.id === id);
    const folded = state?.folded?.[id] === true || !!(shown && shown.folded);
    if (folded) {
      if (!grow) return copy(state);
      const open = openColumn(state, id);
      open.widths[id] = c.floor;
      return open;
    }
    const now = shown ? shown.width : asked(state || {})[id].width;
    return resizeColumn(state, id, now + (grow ? STEP : -STEP), totalWidth);
  }

  Object.assign(H.lib, { COLUMNS, GAP, RAIL, MARGIN, WIDE, BANDS, layoutColumns, openColumn, resizeColumn, resetColumn, nudgeColumn });

  // ---------- the page ----------
  /** @type {Record<string, string>} */
  const NAMES = { goals: 'Goals', choices: 'Choices', approvals: 'Approvals', map: 'Map', details: 'Details', document: 'Document' };
  /** @type {Record<string, string>} */
  const EMPTY = {
    goals: 'Goals will appear here when the plan has some.',
    choices: 'No choice is open. When Claude Code asks you to pick between options, they show here.',
    approvals: 'Nothing waits for your approval.',
    document: 'Open a report or document to read it here.',
    goalRow: 'The plan\'s goals show here, above the map.',
    strip: 'Pull requests and rulings of the last two weeks show here.',
  };
  /** @type {Array<[NonNullable<LayoutState['view']>, string]>} */
  const VIEWS = [['map', 'Map'], ['documents', 'Documents'], ['work', 'Work']];
  const KEY = 'floorplan-hub:layout:' + HUB.project;

  // the saved layout, kept only where it makes sense: a width that is not a plain number (or is past any screen)
  // is the default, and a width too wide for this window gives way when the page is laid out
  /** @returns {LayoutState} */
  function load() {
    /** @type {LayoutState} */
    const state = { widths: {}, folded: {}, opened: [], view: 'map' };
    /** @type {unknown} */
    let got = null;
    try { got = JSON.parse(window.localStorage.getItem(KEY) || 'null'); } catch { got = null; }
    if (!got || typeof got !== 'object' || Array.isArray(got)) return state;
    // what the browser kept: every field is checked before it is used
    const saved = /** @type {{ widths?: Record<string, unknown>, folded?: Record<string, unknown>, opened?: unknown, view?: unknown, strip?: unknown, goalRow?: unknown }} */ (got);
    for (const c of COLUMNS) {
      if (c.id === 'map') continue;
      const w = whole(saved.widths?.[c.id]);
      if (w !== null) state.widths[c.id] = w;
      const f = saved.folded?.[c.id];
      if (foldable(c) && typeof f === 'boolean') state.folded[c.id] = f;
    }
    const strip = whole(saved.strip);
    if (strip !== null) state.strip = strip;
    const goalRow = whole(saved.goalRow);
    if (goalRow !== null) state.goalRow = goalRow;
    if (Array.isArray(saved.opened)) {
      for (const id of saved.opened) if (typeof id === 'string' && foldable(def(id)) && !state.opened.includes(id)) state.opened.push(id);
    }
    const view = VIEWS.find(([v]) => v === saved.view);
    if (view) state.view = view[0];
    return state;
  }
  const save = () => { try { window.localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* storage is off: kept for this visit */ } };
  let state = load();

  /**
   * @template {keyof HTMLElementTagNameMap} K
   * @param {K} tag
   * @param {string} [cls]
   * @param {unknown} [text]
   * @returns {HTMLElementTagNameMap[K]}
   */
  const make = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = /** @type {string} */ (text); // the DOM writes a number as its text
    return el;
  };
  /**
   * @param {HTMLElement} el
   * @param {number} left
   * @param {number} top
   * @param {number} width
   * @param {number} height
   */
  const place = (el, left, top, width, height) => {
    el.hidden = false;
    el.style.left = left + 'px'; el.style.top = top + 'px'; el.style.width = Math.max(0, width) + 'px'; el.style.height = Math.max(0, height) + 'px';
  };

  const style = make('style');
  style.textContent = `
    body.hub-cockpit #btn-panel, body.hub-cockpit #panel-resize { display: none; }
    /* step t60: the map's details read as large as Goals: its smallest text (14px) reads at 17px in the Details column; the standalone map is unchanged */
    body.panel-moved #panel { zoom: 1.22; }
    #hub-cockpit [hidden] { display: none !important; }
    .hub-pane, .hub-band, .hub-rail, .hub-gap, .hub-switch { position: fixed; box-sizing: border-box; }
    .hub-pane { z-index: 4; display: flex; flex-direction: column; overflow: hidden; background: var(--surface); border: 1px solid var(--hair-2); border-radius: var(--r-panel); color: var(--text); }
    /* a pane given focus by script (the report sheet's Close, ui/79) shows the design's ring, inside its edge */
    .hub-pane:focus { outline: none; }
    .hub-pane:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
    .hub-ph { display: flex; align-items: center; gap: 10px; flex: none; min-height: 56px; padding: 10px 16px; background: var(--raise); border-bottom: 1px solid var(--hair-2); }
    .hub-ph h2 { margin: 0; font-size: 19px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .hub-ph .hub-fold { margin-left: auto; }
    .hub-pb { flex: 1; min-height: 0; overflow: auto; padding: 16px; }
    .hub-empty { margin: 0; color: var(--text-2); font-size: 17px; line-height: 1.5; max-width: 720px; }
    .hub-badge { display: inline-grid; place-items: center; min-width: 24px; height: 24px; padding: 0 7px; border-radius: 999px; background: var(--on); color: var(--on-text); font-size: 14px; font-weight: 600; flex: none; }
    .hub-band { z-index: 3; display: flex; align-items: center; padding: 0 16px; }
    .hub-band.hub-strip { background: var(--surface); border: 1px solid var(--hair-2); border-radius: var(--r-panel); }
    .hub-band.hub-goalrow { border: 1px dashed var(--hair-2); border-radius: var(--r-panel); }
    .hub-rail { z-index: 4; display: flex; flex-direction: column; align-items: center; gap: 12px; width: ${RAIL}px; padding: 12px 0; border-radius: 22px; background: var(--surface); border: 1px solid var(--hair-2); color: var(--text); font: inherit; cursor: pointer; touch-action: none; }
    .hub-rail:hover { background: var(--raise); }
    .hub-rail .hub-op { font-size: 14px; color: var(--text-2); }
    .hub-rail .hub-nm { writing-mode: vertical-rl; font-size: 15px; font-weight: 500; white-space: nowrap; }
    .hub-rail:focus-visible, .hub-fold:focus-visible, .hub-switch button:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .hub-gap { z-index: 6; width: ${GAP}px; cursor: col-resize; touch-action: none; outline: none; }
    .hub-gap .hub-line { position: absolute; left: 7px; top: 0; bottom: 0; width: 2px; border-radius: 1px; background: var(--ring); opacity: 0; }
    .hub-gap .hub-mark { position: absolute; top: 50%; display: inline-flex; align-items: center; height: 28px; padding: 0 11px; border-radius: 999px; border: 1px solid var(--ring); background: var(--surface); color: var(--text); font-family: var(--mono); font-size: 14px; white-space: nowrap; pointer-events: none; opacity: 0; }
    .hub-gap.hub-left .hub-mark { left: 24px; }
    .hub-gap.hub-right .hub-mark { right: 24px; }
    .hub-gap:hover .hub-line, .hub-gap:focus-visible .hub-line, .hub-gap.hub-dragging .hub-line,
    .hub-gap:hover .hub-mark, .hub-gap:focus-visible .hub-mark, .hub-gap.hub-dragging .hub-mark { opacity: 1; }
    body.hub-resizing, body.hub-resizing * { cursor: col-resize !important; user-select: none; }
    .hub-gap.hub-sgap { width: auto; height: ${GAP}px; cursor: row-resize; }
    .hub-sgap .hub-line { left: 0; right: 0; top: 7px; bottom: auto; width: auto; height: 2px; }
    .hub-sgap .hub-mark { top: auto; bottom: 24px; left: 50%; transform: translateX(-50%); }
    .hub-rgap .hub-mark { bottom: auto; top: 24px; }
    body.hub-resizing-rows, body.hub-resizing-rows * { cursor: row-resize !important; user-select: none; }
    .hub-problem { position: fixed; z-index: 8; left: 50%; top: calc(var(--hh, 64px) + 24px); transform: translateX(-50%); max-width: 720px; margin: 0; padding: 10px 16px; border-radius: var(--r-ctl); background: var(--warn-bg); color: var(--warn-text); border: 1px solid var(--hair-2); font-size: 17px; }
    .hub-switch { z-index: 4; display: flex; gap: 2px; padding: 3px; border-radius: 999px; background: var(--raise); }
    .hub-switch button { height: 36px; padding: 0 16px; border: 0; border-radius: 999px; background: transparent; color: var(--text-2); font: inherit; font-size: 16px; cursor: pointer; display: inline-flex; align-items: center; gap: 8px; }
    .hub-switch button[aria-pressed="true"] { background: var(--surface); color: var(--text); font-weight: 600; }`;
  document.head.appendChild(style);

  const root = make('div');
  root.id = 'hub-cockpit';
  document.body.appendChild(root);
  document.body.classList.add('hub-cockpit');
  // the strip's top edge: drag it, or use ArrowUp / ArrowDown on it, to make the strip taller or shorter; Home resets
  const stripGap = make('div', 'hub-gap hub-sgap');
  stripGap.setAttribute('role', 'separator');
  stripGap.setAttribute('aria-orientation', 'horizontal');
  stripGap.setAttribute('aria-label', 'Resize the timeline');
  stripGap.setAttribute('aria-valuemin', String(STRIP_MIN));
  stripGap.setAttribute('tabindex', '0');
  // the goal row's bottom edge, the same way: ArrowDown makes the row taller
  const rowGap = make('div', 'hub-gap hub-sgap hub-rgap');
  rowGap.setAttribute('role', 'separator');
  rowGap.setAttribute('aria-orientation', 'horizontal');
  rowGap.setAttribute('aria-label', 'Resize the goal row');
  rowGap.setAttribute('aria-valuemin', String(ROW_MIN));
  rowGap.setAttribute('tabindex', '0');

  /** @type {Record<string, HTMLElement>} */
  const panes = {};
  /** @type {Record<string, HTMLButtonElement>} */
  const rails = {};
  /** @type {Record<string, HTMLElement>} */
  const gaps = {};
  /** @type {Record<string, HTMLElement>} */
  const bodies = {};
  /** @type {Record<string, HTMLElement>} */
  const empties = {};
  /** @type {Record<string, HTMLElement[]>} */
  const badges = {};
  /** Each foldable column's Fold button. @type {Record<string, HTMLButtonElement>} */
  const foldButtons = {};
  // every slot is set below, before H.slots is
  const slots = /** @type {Slots & Record<string, HTMLElement>} */ ({});

  for (const c of COLUMNS) {
    if (c.id === 'map') {
      const col = make('div', 'hub-mapcol');
      col.dataset.col = 'map';
      slots.goalRow = make('div', 'hub-band hub-goalrow');
      slots.goalRow.appendChild(make('p', 'hub-empty', EMPTY.goalRow));
      slots.strip = make('section', 'hub-band hub-strip');
      slots.strip.setAttribute('aria-label', 'Last two weeks');
      slots.strip.appendChild(make('p', 'hub-empty', EMPTY.strip));
      col.append(slots.goalRow, slots.strip);
      stripGap.append(make('span', 'hub-line'), make('span', 'hub-mark', 'Resize the timeline'));
      rowGap.append(make('span', 'hub-line'), make('span', 'hub-mark', 'Resize the goal row'));
      panes.map = col;
      root.appendChild(col);
      continue;
    }
    const name = NAMES[c.id];
    const pane = make(c.id === 'goals' || c.id === 'choices' || c.id === 'approvals' ? 'section' : 'aside', 'hub-pane');
    pane.dataset.col = c.id;
    pane.setAttribute('aria-label', name);
    const head = make('div', 'hub-ph');
    head.appendChild(make('h2', '', name));
    const badge = make('span', 'hub-badge');
    badge.hidden = true;
    head.appendChild(badge);
    badges[c.id] = [badge];
    if (foldable(c)) {
      const fold = make('button', 'btn hub-fold', 'Fold');
      fold.type = 'button';
      fold.setAttribute('aria-label', 'Fold ' + name);
      fold.addEventListener('click', () => setState({ ...copy(state), folded: { ...state.folded, [c.id]: true } }, true));
      head.appendChild(fold);
      foldButtons[c.id] = fold;
    }
    pane.appendChild(head);
    if (c.id !== 'details') {
      const body = make('div', 'hub-pb');
      empties[c.id] = body.appendChild(make('p', 'hub-empty', EMPTY[c.id]));
      pane.appendChild(body);
      bodies[c.id] = body;
    }
    panes[c.id] = pane;
    slots[c.id] = pane;
    root.appendChild(pane);

    if (foldable(c)) {
      const rail = make('button', 'hub-rail');
      rail.type = 'button';
      rail.dataset.col = c.id;
      rail.hidden = true;
      const rb = make('span', 'hub-badge');
      rb.hidden = true;
      rail.append(make('span', 'hub-op', 'open'), rb, make('span', 'hub-nm', name));
      badges[c.id].push(rb);
      rail.setAttribute('aria-label', 'Open ' + name);
      rail.addEventListener('click', () => {
        if (rail.dataset.dragged === '1') { rail.dataset.dragged = ''; return; }
        setState(openColumn(state, c.id), true);
      });
      rail.addEventListener('pointerdown', (ev) => startDrag(ev, c.id, rail));
      rails[c.id] = rail;
      root.appendChild(rail);
    }

    const gap = make('div', 'hub-gap ' + (leftOfMap(c.id) ? 'hub-left' : 'hub-right'));
    gap.dataset.col = c.id;
    gap.setAttribute('role', 'separator');
    gap.setAttribute('aria-orientation', 'vertical');
    gap.setAttribute('aria-label', 'Resize ' + name);
    gap.setAttribute('aria-valuemin', String(c.floor));
    gap.setAttribute('tabindex', '0');
    gap.append(make('span', 'hub-line'), make('span', 'hub-mark', 'Resize ' + name));
    gap.addEventListener('keydown', (ev) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home'].includes(ev.key)) return;
      ev.preventDefault();
      ev.stopPropagation(); // the map's own keys (arrows in a flow) stay out of it
      setState(nudgeColumn(state, c.id, ev.key, window.innerWidth), true);
    });
    gap.addEventListener('dblclick', () => setState(resetColumn(state, c.id), true));
    gap.addEventListener('pointerdown', (ev) => startDrag(ev, c.id, gap));
    gaps[c.id] = gap;
  }
  // gaps go after every pane, so they sit above the panes they border
  for (const c of COLUMNS) if (gaps[c.id]) root.appendChild(gaps[c.id]);
  root.appendChild(rowGap);
  root.appendChild(stripGap);

  // the laptop layout's switch for the map's area
  const sw = make('div', 'hub-switch');
  sw.setAttribute('role', 'group');
  sw.setAttribute('aria-label', 'Show in the main area');
  /** @type {Record<string, HTMLButtonElement>} */
  const viewButtons = {};
  for (const [v, word] of VIEWS) {
    const b = make('button', '', word);
    b.type = 'button';
    if (v === 'work') { const wb = make('span', 'hub-badge'); wb.hidden = true; b.appendChild(wb); badges.work = [wb]; }
    b.addEventListener('click', () => setState({ ...copy(state), view: v }, true));
    viewButtons[v] = b;
    sw.appendChild(b);
  }
  root.appendChild(sw);

  // a plain line when the page loses touch with the hub; the next payload clears it
  const problem = make('p', 'hub-problem');
  problem.setAttribute('role', 'status');
  problem.hidden = true;
  root.appendChild(problem);
  H.on('problem', (m) => { problem.textContent = String(m || ''); problem.hidden = !m; });
  H.on('payload', () => { problem.hidden = true; problem.textContent = ''; });

  H.slots = slots;
  H.lib.body = (id) => bodies[id] || slots[id] || null;
  // For the document column and Details: null while the column shows; otherwise the visible control that leads back
  // to it, its rail when it is folded or on a laptop the switch's button for its view (the sheet gives it focus, ui/79)
  H.lib.wayTo = (id) => {
    const r = rails[id];
    if (r && !r.hidden) return r;
    if (layoutNow().mode !== 'laptop') return null;
    const view = id === 'document' ? 'documents' : id === 'details' ? 'map' : null;
    return view && state.view !== view ? viewButtons[view] || null : null;
  };
  // After a ruling in Approvals or Choices: the card now in the ruled card's place (or the last one) comes to the
  // top of its column, so the owner reads the next one from its start, not from where the long card ended.
  H.lib.landOn = (cards, index) => {
    const card = cards[Math.min(index, cards.length - 1)];
    if (card && typeof card.scrollIntoView === 'function') card.scrollIntoView({ block: 'start' });
  };
  // a column opened from another part (a document chosen in Details): a folded one opens; on a laptop the
  // document column is the Documents view
  // With { ifRoom: true } it opens only where no other side column folds or shrinks for it, so the column the
  // owner is working in (the document a passage was staged from, the list right-clicked) is never moved; where
  // there is no room it stays folded and its rail's count says what arrived.
  H.lib.showColumn = (id, opts) => {
    const lay = layoutNow();
    if (lay.mode === 'laptop') {
      if (id === 'document' && state.view !== 'documents') setState({ ...copy(state), view: 'documents' }, true);
      // a link to a card (a held step's, step t58) brings up the Work view, where Approvals and Choices are
      else if (opts && opts.reveal && (id === 'approvals' || id === 'choices') && state.view !== 'work') setState({ ...copy(state), view: 'work' }, true);
      return;
    }
    const c = lay.columns.find((x) => x.id === id);
    if (!c || !c.folded) return;
    const next = openColumn(state, id);
    if (opts && opts.ifRoom) {
      const after = layoutColumns(window.innerWidth, next).columns;
      /** @param {PlacedColumn | undefined} x */
      const room = (x) => (!x || x.folded ? 0 : x.width);
      const squeezed = lay.columns.some((b) => b.id !== id && b.id !== 'map' && room(after.find((a) => a.id === b.id)) < room(b));
      if (squeezed) return;
    }
    setState(next, true);
  };
  SC.movePanel(slots.details);

  // ---------- counts on headers, rails and the switch ----------
  /** @returns {Record<string, number | null>} */
  function counts() {
    /** @type {Partial<Payload>} */
    const p = H.payload || {};
    const goals = Array.isArray(p.plan?.goals) ? p.plan.goals : null;
    const notDone = goals ? goals.filter((g) => { const pr = p.progress?.[g.id]; return !(pr && pr.total > 0 && pr.done === pr.total); }).length : null;
    const waiting = Array.isArray(p.approvals) ? p.approvals.length : null;
    const open = Array.isArray(p.choices) ? p.choices.length : null;
    return { goals: notDone, choices: open, approvals: waiting, work: waiting === null && open === null ? null : (waiting || 0) + (open || 0) };
  }
  /** @type {Record<string, string>} */
  const WORDS = { goals: 'not done', choices: 'open', approvals: 'waiting' };
  /**
   * @param {number} k
   * @param {string} one
   * @param {string} many
   */
  const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;
  function showCounts() {
    const n = counts();
    // until a later part draws the column, its line says what there is (a line that part replaced is detached)
    /** @type {Partial<Payload>} */
    const p = H.payload || {};
    const goalCount = Array.isArray(p.plan?.goals) ? p.plan.goals.length : 0;
    empties.goals.textContent = goalCount ? `The plan has ${plural(goalCount, 'goal', 'goals')}.` : EMPTY.goals;
    empties.approvals.textContent = n.approvals ? `${plural(n.approvals, 'approval waits', 'approvals wait')} for you.` : EMPTY.approvals;
    empties.choices.textContent = n.choices ? `${plural(n.choices, 'choice is', 'choices are')} open.` : EMPTY.choices;
    for (const id of ['goals', 'choices', 'approvals', 'work']) {
      for (const b of badges[id] || []) { b.textContent = n[id] ? String(n[id]) : ''; b.hidden = !n[id]; }
      if (rails[id]) rails[id].setAttribute('aria-label', `Open ${NAMES[id]}` + (n[id] ? `, ${n[id]} ${WORDS[id]}` : ''));
    }
  }
  H.on('payload', showCounts);

  // ---------- placing everything ----------
  const headerHeight = () => { const hd = document.querySelector('header'); return (hd && hd.offsetHeight) || 64; };
  // the map column itself is a plain holder for its two bands and is never hidden
  const hideAll = () => { for (const el of [...COLUMNS.filter((c) => c.id !== 'map').map((c) => panes[c.id]), ...Object.values(rails), ...Object.values(gaps), stripGap, rowGap, slots.goalRow, slots.strip, sw]) el.hidden = true; };

  /** The layout for the window as it is: a window too short for the wide bands gets the laptop layout. */
  const layoutNow = () => (window.innerHeight < SHORT ? laptop(Math.max(0, Math.round(Number(window.innerWidth) || 0))) : layoutColumns(window.innerWidth, state));

  /** The columns' height, as apply lays them out. */
  const columnHeight = () => Math.max(240, window.innerHeight - (headerHeight() + 16) - 16);
  /**
   * The goal row's height in columns of the given height: the owner's (or the default), kept between ROW_MIN and what
   * leaves the strip its STRIP_MIN and the map MAP_MIN_H. The row is laid out first: on a short window it takes room
   * from the strip, whose own saved height comes back when the row is shorter again.
   * @param {number} height
   * @param {number} [want]
   */
  const rowHeight = (height, want = state.goalRow ?? BANDS.wide.goalRow) => Math.max(ROW_MIN, Math.min(want, rowRoom(height)));
  /** @param {number} height */
  const rowRoom = (height) => height - STRIP_MIN - 2 * GAP - MAP_MIN_H;
  /**
   * The strip's height in columns of the given height: the owner's (or the default), kept between STRIP_MIN and what
   * leaves the map MAP_MIN_H under the goal row.
   * @param {number} height
   * @param {number} [want]
   */
  const stripHeight = (height, want = state.strip ?? BANDS.wide.strip) => Math.max(STRIP_MIN, Math.min(want, stripRoom(height)));
  /**
   * The most the strip can take in columns of the given height, leaving the map MAP_MIN_H.
   * @param {number} height
   */
  const stripRoom = (height) => height - rowHeight(height) - 2 * GAP - MAP_MIN_H;

  /**
   * A band of the map column that resizes by its edge (the strip by its top, the goal row by its bottom): drag it, or
   * use ArrowUp / ArrowDown on it, to make the band taller or shorter, and Home (or a double-click) puts it back. Its
   * height is kept in the layout state under key and saved for the project.
   * @param {{ gap: HTMLElement, key: 'strip' | 'goalRow', shown: (height: number, want?: number) => number, room: (height: number) => number, grows: 'ArrowUp' | 'ArrowDown' }} o
   */
  function bandEdge(o) {
    const shrinks = o.grows === 'ArrowUp' ? 'ArrowDown' : 'ArrowUp';
    /**
     * A new state with the band at this height (kept within its limits), or at its default with null.
     * @param {number | null} want
     * @returns {LayoutState}
     */
    const withBand = (want) => {
      const next = copy(state);
      if (want === null) delete next[o.key];
      else next[o.key] = o.shown(columnHeight(), want);
      return next;
    };
    o.gap.addEventListener('keydown', (ev) => {
      if (!['ArrowUp', 'ArrowDown', 'Home'].includes(ev.key)) return;
      ev.preventDefault();
      ev.stopPropagation(); // the map's own keys stay out of it
      const height = columnHeight();
      const now = o.shown(height);
      // at the most this window allows, growing changes nothing: a taller height saved on a taller window stays
      if (ev.key === o.grows && now >= o.room(height)) return;
      const next = withBand(ev.key === 'Home' ? null : ev.key === o.grows ? Math.min(now + STEP, o.room(height)) : now - STEP);
      // a press that changes nothing on this window (shrinking at the floor) saves nothing either
      if (ev.key === shrinks && o.shown(height, next[o.key]) === now) return;
      setState(next, true);
    });
    o.gap.addEventListener('dblclick', () => setState(withBand(null), true));
    o.gap.addEventListener('pointerdown', (ev) => {
      if (ev.button !== undefined && ev.button !== 0) return;
      if (!document.body.classList.contains('hub-wide')) return;
      const from = { y: ev.clientY, height: o.shown(columnHeight()), saved: state[o.key] };
      let moved = false;
      try { o.gap.setPointerCapture?.(ev.pointerId); } catch { /* not a real pointer */ }
      /** @param {PointerEvent} e */
      const move = (e) => {
        if (!moved && Math.abs(e.clientY - from.y) < 4) return;
        if (!moved) { moved = true; document.body.classList.add('hub-resizing-rows'); o.gap.classList.add('hub-dragging'); }
        // dragging toward the band's far side makes it taller: up for the strip, down for the goal row
        const by = o.grows === 'ArrowUp' ? from.y - e.clientY : e.clientY - from.y;
        state = { ...withBand(from.height + by), view: state.view };
        if (frame === null) frame = window.requestAnimationFrame(() => { frame = null; apply(); });
      };
      const end = () => {
        o.gap.removeEventListener('pointermove', move);
        o.gap.removeEventListener('pointerup', end);
        o.gap.removeEventListener('pointercancel', end);
        document.body.classList.remove('hub-resizing-rows');
        o.gap.classList.remove('hub-dragging');
        if (!moved) return;
        // a drag that ends where it began (up against the limit of a short window) keeps a taller saved height
        if (o.shown(columnHeight()) === from.height) {
          state = copy(state);
          if (from.saved === undefined) delete state[o.key]; else state[o.key] = from.saved;
        }
        save(); apply();
      };
      o.gap.addEventListener('pointermove', move);
      o.gap.addEventListener('pointerup', end);
      o.gap.addEventListener('pointercancel', end);
    });
  }
  bandEdge({ gap: stripGap, key: 'strip', shown: stripHeight, room: stripRoom, grows: 'ArrowUp' });
  bandEdge({ gap: rowGap, key: 'goalRow', shown: rowHeight, room: rowRoom, grows: 'ArrowDown' });

  // ---------- a menu under a header button (Settings, Staged): one way to open, close and use them ----------
  const menuStyle = make('style');
  menuStyle.textContent = `
    .hub-hm { position: fixed; z-index: 40; max-height: min(80vh, 760px); overflow: auto; padding: 18px; display: none; flex-direction: column; gap: 18px; }
    .hub-hm.open { display: flex; }
    .hub-hm .btn:focus-visible, .hub-hm input:focus-visible, .hub-hm a:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }`;
  document.head.appendChild(menuStyle);
  /** @type {{ btn: HTMLElement, after: string, isOpen: () => boolean, close: () => void }[]} each menu: its button, the button it goes after */
  const menuButtons = [];
  /**
   * @param {HTMLElement} btn
   * @param {string} afterId
   */
  const putAfter = (btn, afterId) => {
    const own = menuButtons.find((m) => m.btn.id === afterId);
    const ref = !afterId ? null : own ? own.btn : document.getElementById(afterId);
    if (ref && ref.parentNode && ref.parentNode === btn.parentNode) ref.parentNode.insertBefore(btn, ref.nextSibling);
  };
  /**
   * @param {Element} el
   * @param {string} key
   * @returns {HTMLElement | null}
   */
  const findKey = (el, key) => {
    if (el.getAttribute && el.getAttribute('data-menu-key') === key) return /** @type {HTMLElement} */ (el);
    for (const k of Array.from(el.children || [])) { const f = findKey(k, key); if (f) return f; }
    return null;
  };
  /**
   * A button in the map's header that opens a menu under it. The menu closes with Escape (the keyboard goes back
   * to the button), a press anywhere outside it, the keyboard leaving it, or another menu opening; while it is open,
   * keys aimed at it stay out of the viewer's shortcuts. draw() gives its contents; redraw() draws them again and
   * keeps the keyboard on the control with the same data-menu-key (or on firstFocus() when that one is gone).
   * The button goes right after the button `after` names, now or once that one is added.
   * @param {import('../../../../hub/types.js').HeaderMenuOptions} o
   * @returns {import('../../../../hub/types.js').HeaderMenu | null}
   */
  H.lib.headerMenu = (o) => {
    if (typeof SC.addHeaderButton !== 'function') return null;
    const menu = make('div', 'hub-hm menu glass' + (o.cls ? ' ' + o.cls : ''));
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('aria-label', o.label);
    document.body.appendChild(menu);
    const isOpen = () => menu.classList.contains('open');
    /** @param {HTMLElement | null} el */
    const usable = (el) => !!el && !(/** @type {HTMLButtonElement} */ (el).disabled);
    // the control firstFocus names; with none to take it (the menu emptied), the keyboard goes back to the button
    const focusFirst = () => { const k = o.firstFocus ? o.firstFocus() : ''; const el = k ? findKey(menu, k) : null; if (el && usable(el)) el.focus(); else btn.focus(); };
    const redraw = () => {
      const was = /** @type {HTMLElement | null} */ (document.activeElement);
      const key = was && menu.contains(was) ? was.getAttribute('data-menu-key') || '' : null;
      menu.replaceChildren(...o.draw());
      if (key === null || !isOpen()) return;
      const again = key ? findKey(menu, key) : null;
      if (again && usable(again)) again.focus(); else focusFirst(); // a control now gone or disabled (armed elsewhere)
    };
    const place = () => {
      const r = btn.getBoundingClientRect();
      const w = Math.min(o.width || 440, window.innerWidth - 16);
      menu.style.top = r.bottom + 8 + 'px';
      menu.style.width = w + 'px';
      menu.style.right = Math.min(Math.max(8, window.innerWidth - r.right), window.innerWidth - 8 - w) + 'px';
    };
    const open = () => {
      for (const m of menuButtons) if (m.btn !== btn && m.isOpen()) m.close(); // one header menu open at a time
      if (typeof document.body.click === 'function') document.body.click(); // the viewer's own menus close
      if (o.onOpen) o.onOpen();
      menu.replaceChildren(...o.draw());
      place();
      menu.classList.add('open');
      btn.setAttribute('aria-expanded', 'true');
      focusFirst(); // the menu is at the end of the page: the keyboard goes to it
    };
    /** @param {boolean} [backToButton] */
    const close = (backToButton = false) => {
      menu.classList.remove('open');
      btn.setAttribute('aria-expanded', 'false');
      if (backToButton) btn.focus();
    };
    const btn = SC.addHeaderButton({ id: o.id, label: o.label, icon: o.icon, title: o.title, onClick: () => (isOpen() ? close() : open()) });
    btn.setAttribute('aria-haspopup', 'dialog');
    btn.setAttribute('aria-expanded', 'false');
    putAfter(btn, o.after || '');
    menuButtons.push({ btn, after: o.after || '', isOpen, close: () => close() });
    // a menu whose button was waiting for this one goes after it now
    for (const m of menuButtons) if (m.btn !== btn && m.after === o.id) putAfter(m.btn, o.id);
    const outside = (/** @type {Node | null} */ t) => !menu.contains(t) && !btn.contains(t);
    document.addEventListener('pointerdown', (ev) => { if (isOpen() && outside(/** @type {Node | null} */ (ev.target))) close(); }, true);
    document.addEventListener('focusin', (ev) => { if (isOpen() && outside(/** @type {Node | null} */ (ev.target))) close(); }, true);
    document.addEventListener('click', (ev) => { if (isOpen() && ev.target === document.body) close(); });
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
    /** @param {string} words */
    const setLabel = (words) => {
      const bl = btn.querySelector ? btn.querySelector('.bl') : null;
      if (bl) bl.textContent = words; else btn.textContent = words;
      btn.setAttribute('aria-label', words);
    };
    /** @param {string} key */
    const focusKey = (key) => { const el = findKey(menu, key); if (el) el.focus(); };
    return { btn, menu, isOpen, open, close, redraw, setLabel, focusKey };
  };

  /** The layout as apply placed it last, for a part that starts after the first one (ui/79's sheet). @type {LayoutEvent | null} */
  let last = null;
  H.lib.lastLayout = () => last;
  function apply() {
    const top = headerHeight() + 16;
    const height = columnHeight();
    const lay = layoutNow();
    hideAll();
    document.body.classList.toggle('hub-wide', lay.mode === 'wide');
    document.body.classList.toggle('hub-laptop', lay.mode === 'laptop');
    // on a laptop only Details folds (beside the map); the other columns are views of the switch, so their Fold would do nothing
    for (const [id, b] of Object.entries(foldButtons)) b.hidden = lay.mode === 'laptop' && id !== 'details';
    const by = Object.fromEntries(lay.columns.map((c) => [c.id, c]));
    /** @type {Box} */
    let stage;
    if (lay.mode === 'wide') {
      for (const c of lay.columns) {
        if (c.id === 'map') continue;
        if (c.folded) place(rails[c.id], c.left, top, RAIL, height);
        else place(panes[c.id], c.left, top, c.width, height);
        const g = gaps[c.id];
        place(g, leftOfMap(c.id) ? c.left + c.width : c.left - GAP, top, GAP, height);
        g.setAttribute('aria-valuenow', String(c.width));
      }
      const m = by.map;
      // the goal row and the strip span the map, so a folded column makes them longer; their heights are the owner's
      const rh = rowHeight(height);
      place(slots.goalRow, m.left, top, m.width, rh);
      place(rowGap, m.left, top + rh, m.width, GAP);
      rowGap.setAttribute('aria-valuenow', String(rh));
      const sh = stripHeight(height);
      place(slots.strip, m.left, top + height - sh, m.width, sh);
      place(stripGap, m.left, top + height - sh - GAP, m.width, GAP);
      stripGap.setAttribute('aria-valuenow', String(sh));
      stage = { left: m.left, top: top + rh + GAP, width: m.width, height: height - rh - sh - 2 * GAP };
    } else {
      const band = BANDS.laptop, m = by.map;
      place(sw, m.left, top, Math.min(m.width, 420), 42);
      for (const [v] of VIEWS) viewButtons[v].setAttribute('aria-pressed', String(state.view === v));
      const at = top + 42 + GAP, h = height - 42 - GAP;
      stage = { left: m.left, top: at, width: 0, height: 0 };
      if (state.view === 'documents') place(panes.document, m.left, at, m.width, h);
      else if (state.view === 'work') {
        const half = Math.floor((m.width - GAP) / 2);
        place(panes.goals, m.left, at, half, h);
        // open choices sit above the approvals they become
        const open = H.payload && Array.isArray(H.payload.choices) ? H.payload.choices.length : 0;
        if (open) {
          const top = Math.floor((h - GAP) / 2);
          place(panes.choices, m.left + half + GAP, at, m.width - half - GAP, top);
          place(panes.approvals, m.left + half + GAP, at + top + GAP, m.width - half - GAP, h - top - GAP);
        } else place(panes.approvals, m.left + half + GAP, at, m.width - half - GAP, h);
      } else {
        // the map, with the details beside it (or its rail). Where Details would leave the map under 400px, it starts
        // as its rail; opened by hand, it shows
        const roomy = m.width - (known('details').width ?? RAIL) - GAP >= LAPTOP_MAP_MIN;
        const railed = state.folded.details === true || (!roomy && state.folded.details !== false);
        const d = railed ? RAIL : known('details').width ?? RAIL;
        if (railed) place(rails.details, m.left + m.width - RAIL, at, RAIL, h);
        else place(panes.details, m.left + m.width - d, at, d, h);
        const w = Math.max(0, m.width - d - GAP);
        place(slots.goalRow, m.left, at, w, band.goalRow);
        place(slots.strip, m.left, at + h - band.strip, w, band.strip);
        stage = { left: m.left, top: at + band.goalRow + GAP, width: w, height: h - band.goalRow - band.strip - 2 * GAP };
      }
    }
    SC.setStageBox(stage);
    last = { mode: lay.mode, columns: lay.columns, stage };
    H.emit('layout', last);
  }

  /**
   * @param {LayoutState} next
   * @param {boolean} [keep]
   */
  function setState(next, keep) {
    state = { ...next, view: next.view || state.view || 'map' };
    if (keep) save();
    apply();
  }

  // ---------- Choices opens when a choice arrives and folds when none is left ----------
  // It opens only where no other side column folds or shrinks for it (otherwise its rail counts what arrived), and
  // folds once the last open choice is settled. On a laptop the Work view gives choices room only while one is open.
  /** @type {number | null} */
  let choicesSeen = null;
  H.on('payload', () => {
    const p = H.payload;
    const n = p && Array.isArray(p.choices) ? p.choices.length : 0;
    const before = choicesSeen;
    choicesSeen = n;
    // a page opened while a choice is open shows it too, unless the owner folded Choices by hand
    const arrived = before === null ? n > 0 && state.folded.choices !== true : n > before;
    if (arrived) { if (H.lib.showColumn) H.lib.showColumn('choices', { ifRoom: true }); }
    else if (n === 0 && (before ?? 0) > 0) {
      // back to its rail as at first, not a fold the owner made: a later page with a choice open shows it again
      const folded = { ...state.folded };
      delete folded.choices;
      setState({ ...copy(state), folded }, true);
    }
    if ((n > 0) !== ((before ?? 0) > 0)) apply();
  });

  // ---------- dragging a gap or a rail ----------
  /** @type {number | null} */
  let frame = null;
  /**
   * @param {PointerEvent} ev
   * @param {string} id
   * @param {HTMLElement} handle
   */
  function startDrag(ev, id, handle) {
    if (ev.button !== undefined && ev.button !== 0) return;
    if (!document.body.classList.contains('hub-wide')) return;
    const c = known(id);
    const W = window.innerWidth;
    const shown = layoutColumns(W, state).columns.find((x) => x.id === id);
    const from = { x: ev.clientX, width: shown ? shown.width : c.width ?? c.floor, folded: !!(shown && shown.folded), state: copy(state) };
    const sign = leftOfMap(id) ? 1 : -1;
    let moved = false;
    handle.dataset.dragged = '';
    try { handle.setPointerCapture?.(ev.pointerId); } catch { /* not a real pointer */ }
    const gap = gaps[id];
    /** @param {PointerEvent} e */
    const move = (e) => {
      const delta = (e.clientX - from.x) * sign;
      if (!moved && Math.abs(e.clientX - from.x) < 4) return;
      if (!moved) { moved = true; document.body.classList.add('hub-resizing'); gap.classList.add('hub-dragging'); }
      let next;
      if (from.folded) {
        // dragging a rail outward reopens the column at its floor, then follows the pointer
        if (delta < 24) next = from.state;
        else next = resizeColumn(openColumn(from.state, id), id, Math.max(c.floor, from.width + delta), W);
      } else next = resizeColumn(from.state, id, from.width + delta, W);
      state = { ...next, view: state.view };
      if (frame === null) frame = window.requestAnimationFrame(() => { frame = null; apply(); });
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      document.body.classList.remove('hub-resizing');
      gap.classList.remove('hub-dragging');
      // the click that ends a drag on a rail must not also toggle it; the next press clears the flag
      if (moved) { handle.dataset.dragged = '1'; save(); apply(); }
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }

  window.addEventListener('resize', apply);
  // the top bar can grow a row; everything under it follows
  if (typeof ResizeObserver === 'function') { const hd = document.querySelector('header'); if (hd) new ResizeObserver(() => apply()).observe(hd); }
  showCounts();
  apply();
})();
