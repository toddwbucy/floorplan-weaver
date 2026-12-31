// @ts-check
// The Goals column and the plan's sections in Details, for a map page opened through the hub. Goals lists every
// goal: one that is blocked or has an approval open shows its steps, each with its status and "Blocked" when a
// blocker names it; the rest are one line with their status and progress. Selecting a goal or a step shows in
// Details its steps with today's status, its blockers, the approvals open on it and the rulings that shaped it,
// each "Decided by <person>, <date>". The goal row's focus (step t51) orders the column too: the goals in focus
// first, then the rest under a line such as "Finished, 6", one dimmed line each. Each goal's grip sets its place in
// the owner's order (step t53): dragged onto another goal of its group, or Alt+ArrowUp / Alt+ArrowDown. Every word
// from the payload goes in as text.
(() => {
  /** @typedef {import('../../../../hub/types.js').Payload} Payload */
  /** @typedef {import('../../../../hub/types.js').Plan} Plan */
  /** @typedef {import('../../../../hub/types.js').Step} Step */
  /** @typedef {import('../../../../hub/types.js').SelectionKind} SelectionKind */
  const hubIn = window.FloorplanHub;
  const scIn = window.Floorplan;
  if (!hubIn || !scIn || !hubIn.slots || !hubIn.lib.goalCards) return;
  // known to be there from here on, in the functions below too
  const H = hubIn, SC = scIn;
  const L = H.lib;
  const { make, chip } = L;
  /**
   * @template T
   * @param {T[] | null | undefined} v
   * @returns {T[]}
   */
  const list = (v) => (Array.isArray(v) ? v : []);

  const style = make('style');
  style.textContent = `
    .hub-gcard { display: flex; flex-direction: column; gap: 8px; padding: 14px 16px; margin: 0 0 12px; background: var(--surface); border: 1px solid var(--hair-2); border-radius: var(--r-panel); max-width: 760px; }
    .hub-gcard.hub-blocked { border: 2px solid var(--blocked); }
    .hub-gcard.hub-sel { outline: 2px solid var(--ring); outline-offset: 2px; }
    .hub-gcard .hub-gh { display: flex; align-items: center; gap: 10px; }
    .hub-gcard .hub-gname { flex: 1; min-width: 0; padding: 0; border: 0; background: transparent; color: var(--text); font: inherit; font-size: 19px; font-weight: 600; line-height: 1.35; text-align: left; cursor: pointer; }
    .hub-gcard .hub-gname:hover { text-decoration: underline; text-underline-offset: 3px; }
    .hub-gcard button:focus-visible, .hub-details button:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .hub-steps { display: flex; flex-direction: column; gap: 2px; margin: 0; padding: 0; list-style: none; }
    .hub-step { display: flex; align-items: center; gap: 12px; width: 100%; padding: 8px 10px; border: 0; border-radius: var(--r-ctl); background: transparent; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
    .hub-step:hover { background: var(--raise); }
    .hub-step.hub-sel { background: var(--raise-2); }
    .hub-step .hub-n { width: 26px; height: 26px; border-radius: 999px; background: var(--raise); border: 1px solid var(--hair-2); font-size: 14px; font-weight: 600; display: grid; place-items: center; flex: none; }
    .hub-step .hub-t { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .hub-step .hub-t b { font-weight: 500; font-size: 17px; line-height: 1.35; }
    .hub-step .hub-t span { font-family: var(--mono); font-size: 14px; color: var(--text-2); }
    .hub-step .hub-t span.hub-why { font-family: inherit; font-size: 15px; color: var(--text); }
    .hub-step .hub-t span.hub-setby { font-family: inherit; font-size: 14px; color: var(--text-2); }
    .hub-gcard.hub-one { padding: 10px 16px; }
    .hub-gcard.hub-aside { opacity: .6; }
    .hub-gcard.hub-aside.hub-sel, .hub-gcard.hub-aside:hover, .hub-gcard.hub-aside:focus-within { opacity: 1; }
    .hub-aside-h { margin: 18px 0 10px; font-size: 15px; font-weight: 600; color: var(--text-2); }
    .hub-gcard .hub-gh .hub-num { font-family: var(--mono); font-size: 15px; white-space: nowrap; }
    .hub-gcard.hub-one .hub-gname { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .hub-gcard .hub-grip { flex: none; padding: 2px 6px; border: 0; border-radius: var(--r-ctl); background: transparent; color: var(--text-2); font: inherit; font-size: 20px; line-height: 1; cursor: grab; }
    .hub-gcard .hub-grip:hover { background: var(--raise); color: var(--text); }
    .hub-gcard.hub-drop-before { box-shadow: 0 -3px 0 0 var(--ring); }
    .hub-gcard.hub-drop-after { box-shadow: 0 3px 0 0 var(--ring); }
    .hub-order-note { margin: 8px 0 0; font-size: 15px; color: var(--text-2); }
    .hub-renamed { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; margin: 0; font-size: 15px; line-height: 1.35; color: var(--text-2); }
    .hub-renamed .btn { padding: 2px 10px; font-size: 15px; }
    .hub-gcard > .hub-renamed { margin: -2px 0 0; }
    .hub-steps > li > .hub-renamed { padding: 0 10px 4px 48px; }
    .hub-held { margin: 0; font-size: 15px; line-height: 1.35; color: var(--text-2); }
    .hub-held .hub-hlink { padding: 0; border: 0; background: none; font: inherit; color: var(--text); text-decoration: underline; cursor: pointer; }
    .hub-details .hub-offlink { padding: 0; border: 0; background: none; font: inherit; font-size: 16px; color: var(--text); text-align: left; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
    .hub-held .hub-hlink:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; border-radius: 4px; }
    .hub-steps > li > .hub-held { padding: 0 10px 4px 48px; }
    .hub-flash { outline: 2px solid var(--ring); outline-offset: 2px; }
    .hub-gcard .hub-waits { margin: 0; font-size: 15px; color: var(--text-2); }
    .hub-details .hub-dt { margin: 0 0 6px; font-size: 19px; font-weight: 600; line-height: 1.35; color: var(--text); }
    .hub-details .hub-dl { display: flex; flex-direction: column; gap: 10px; margin: 0; padding: 0; list-style: none; }
    .hub-details .hub-dl li { display: flex; flex-direction: column; gap: 4px; font-size: 16px; line-height: 1.45; }
    .hub-details .hub-sub { font-size: 15px; color: var(--text-2); }
    .hub-details .hub-by { font-size: 14px; color: var(--text-2); }
    .hub-details .hub-fold { align-self: flex-start; }
    .hub-details .hub-fullnote { margin: 0; white-space: pre-wrap; }
    .hub-links { display: flex; flex-wrap: wrap; gap: 4px 14px; margin: 0; padding: 0 10px 6px 48px; list-style: none; font-size: 15px; }
    .hub-details .hub-links { padding: 0; }
    .hub-links a { color: var(--accent, var(--text)); text-decoration: underline; text-underline-offset: 3px; overflow-wrap: anywhere; }
    .hub-links a:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }`;
  document.head.appendChild(style);

  const body = L.body ? L.body('goals') : null;
  const emptyLine = body && body.children && body.children[0];
  /** @type {Map<string, boolean>} */
  const toggled = new Map(); // goal id -> open or closed, as the person chose this visit
  /** @type {Set<string>} */
  const openNotes = new Set(); // steps whose full note the person opened in Details: Details is made again on each payload
  /**
   * @param {string} word
   * @param {string} cls
   * @param {() => void} onClick
   */
  const button = (word, cls, onClick) => {
    const b = make('button', cls, word);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  };
  /**
   * @param {SelectionKind} kind
   * @param {string} id
   */
  const isSel = (kind, id) => !!(H.selection && H.selection.kind === kind && H.selection.id === id);
  /**
   * @param {SelectionKind} kind
   * @param {string} id
   * @param {string} label
   */
  const pick = (kind, id, label) => H.select(isSel(kind, id) ? null : { kind, id, label });

  // the steps lit by a selected pull request (a bar on the strip, or a merge card's Review on map)
  /**
   * @param {Payload | null} payload
   * @returns {Set<string>}
   */
  const prSteps = (payload) => new Set(H.selection && H.selection.kind === 'pr' && L.stepsForPr ? L.stepsForPr(payload, H.selection.id) : []);

  /**
   * A step's links, each opening apart; an address that is not http or https is never made a link (a plan.json
   * edited by hand is read as it is). Null when it has none.
   * @param {Step} step
   * @returns {HTMLUListElement | null}
   */
  function linkList(step) {
    const good = list(step.links).filter((l) => l && typeof l.label === 'string' && typeof l.url === 'string' && /^https?:\/\//i.test(l.url));
    if (!good.length) return null;
    const ul = make('ul', 'hub-links');
    for (const l of good) {
      const a = make('a', '', String(l.label));
      a.setAttribute('href', String(l.url));
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
      const li = make('li');
      li.appendChild(a);
      ul.appendChild(li);
    }
    return ul;
  }

  /**
   * The line under a renamed goal's or step's title, with Undo (step t57). It shows while no ruling has been made
   * after the rename, the hub's own rule for the mark (plan.mjs). Words from the plan go in as text.
   * @param {{ id: string, renamed?: import('../../../../hub/types.js').Renamed }} item
   * @param {Payload} payload
   * @returns {HTMLElement | null}
   */
  function renamedLine(item, payload) {
    const m = item.renamed;
    if (!m || typeof m.from !== 'string') return null;
    const at = Date.parse(m.at);
    // a ruling with no moment, or one that does not parse, counts as made after it, as the hub counts it
    if (!(at >= 0) || list(payload.plan && payload.plan.rulings).some((r) => !(typeof r.at === 'string' && Date.parse(r.at) <= at))) return null;
    const line = make('p', 'hub-renamed');
    line.dataset.hubFor = item.id;
    const words = make('span', '', `renamed by ${String(m.by || 'Claude Code')} from "${m.from}"`);
    const undo = button('Undo', 'btn', () => {
      undo.disabled = true;
      H.write('rename-undo', { id: item.id }).then((r) => {
        if (r && r.ok !== false) return; // the hub's next plan takes the line away
        const problems = r && 'problems' in r && Array.isArray(r.problems) ? r.problems.map(String) : [];
        const why = problems.join(' ') || (r && 'error' in r && r.error ? String(r.error) : 'the hub could not be reached');
        line.replaceChildren(make('span', '', `Undo was refused: ${why}`));
      });
    });
    line.append(words, undo);
    return line;
  }

  /**
   * The line under a held step (step t58): the card it waits on, as a link that brings that card into view, and the
   * session's reason. Shown while the card is open (L.heldOn); words from the plan and the card go in as text.
   * @param {Step} step
   * @param {Payload} payload
   * @returns {HTMLElement | null}
   */
  function heldLine(step, payload) {
    const card = L.heldOn(step, payload);
    if (!card || !step.held) return null;
    const chars = Array.from(card.question);
    const question = chars.length > 80 ? chars.slice(0, 79).join('') + '…' : card.question;
    const line = make('p', 'hub-held');
    line.dataset.hubFor = step.id;
    const link = button(`"${question}"`, 'hub-hlink', () => showCard(card.kind, card.id));
    line.append(make('span', '', 'held on '), link, make('span', '', `: ${String(step.held.reason || '')}`));
    return line;
  }

  /**
   * Brings an approval's or choice's card into view: its column unfolds, the card scrolls into view and is marked
   * for a moment.
   * @param {'approval' | 'choice'} kind
   * @param {string} id
   */
  function showCard(kind, id) {
    const column = kind === 'choice' ? 'choices' : 'approvals';
    if (typeof L.showColumn === 'function') L.showColumn(column, { reveal: true });
    const key = kind === 'choice' ? 'choice' : 'approval';
    /** @param {Element | null | undefined} el @returns {HTMLElement | null} */
    const find = (el) => {
      if (!el) return null;
      const h = /** @type {HTMLElement} */ (el);
      if (h.dataset && h.dataset[key] === id) return h;
      for (const c of Array.from(el.children || [])) { const f = find(c); if (f) return f; }
      return null;
    };
    const card = H.slots ? find(H.slots[column]) : null;
    if (!card) return;
    if (typeof card.scrollIntoView === 'function') card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    card.classList.add('hub-flash');
    setTimeout(() => card.classList.remove('hub-flash'), 1600);
  }

  /**
   * @param {Step} step
   * @param {number} n
   * @param {Payload} payload
   * @param {Set<string>} lit
   * @returns {HTMLLIElement}
   */
  function stepRow(step, n, payload, lit) {
    const row = make('li');
    const b = make('button', 'hub-step' + (isSel('step', step.id) || lit.has(step.id) ? ' hub-sel' : ''));
    b.type = 'button';
    b.setAttribute('aria-pressed', String(isSel('step', step.id)));
    const t = make('span', 'hub-t');
    const where = [step.id, ...list(step.repos).map(String)].join(' ');
    t.append(make('b', '', String(step.title || step.id)), make('span', '', where));
    // a step's headline goes under its title; with none, a step waiting on you says what it waits on
    const st = L.statusOf(step);
    const head = typeof step.headline === 'string' ? step.headline : '';
    if (head) t.appendChild(make('span', 'hub-why', head));
    else if (st.status === 'waiting on you' && st.note) t.appendChild(make('span', 'hub-why', String(st.note)));
    // who set its status, and when (step t21)
    const setBy = L.setWords(step, L.timeZoneOf(payload), payload.today);
    if (setBy) t.appendChild(make('span', 'hub-setby', setBy));
    b.append(make('span', 'hub-n', String(n)), t, ...L.stepChips(step, payload.blockers, payload).map(chip));
    b.addEventListener('click', () => pick('step', step.id, String(step.title || step.id)));
    Object.assign(b.dataset, { hubKind: 'step', hubId: step.id, hubLabel: String(step.title || step.id) });
    row.appendChild(b);
    // the rename line goes outside the button too: Undo inside a button could not be pressed
    const renamed = renamedLine(step, payload);
    if (renamed) row.appendChild(renamed);
    // and what a held step waits on (step t58)
    const held = heldLine(step, payload);
    if (held) row.appendChild(held);
    // its links under it, outside the button: a link inside a button would never open
    const links = linkList(step);
    if (links) row.appendChild(links);
    return row;
  }

  // ---------- the goals' order (step t53) ----------
  /**
   * The order with id moved just before or after target; unchanged for an unknown goal or a goal onto itself.
   * @param {string[]} order @param {string} id @param {string} target @param {'before' | 'after'} place
   * @returns {string[]}
   */
  L.moveGoal = (order, id, target, place) => {
    if (id === target || !order.includes(id) || !order.includes(target)) return [...order];
    const rest = order.filter((x) => x !== id);
    const at = rest.indexOf(target) + (place === 'after' ? 1 : 0);
    return [...rest.slice(0, at), id, ...rest.slice(at)];
  };
  // says where a goal went, for a screen reader too; kept across draws so it is announced
  const orderNote = make('p', 'hub-order-note');
  orderNote.setAttribute('role', 'status');
  /** the goal being dragged, and whether it is aside (out of focus) @type {{ id: string, aside: boolean } | null} */
  let dragging = null;
  /** the goal just moved, whose grip takes the focus back once the column shows the order sent @type {{ id: string, want: string } | null} */
  let refocus = null;
  /** @type {Map<string, HTMLButtonElement>} */
  const grips = new Map();
  /** the cards drawn, each a place to drop a goal @type {Set<HTMLElement>} */
  const dropCards = new Set();
  const inFocusNow = (/** @type {string} */ id) => !L.inFocus || L.inFocus(id);
  const planOrder = () => list(H.payload && H.payload.plan && H.payload.plan.goals).map((g) => String(g.id));
  /** the last order sent, until the plan shows it: a second move made before then works from it @type {string[] | null} */
  let pending = null;
  /** when the hub set the order for this page's last answered write (its answer's at) @type {string | null} */
  let savedAt = null;
  const currentOrder = () => pending || planOrder();
  // the hub's own kind of drag data: a text box a grip is dropped on types nothing in
  const DRAG_TYPE = 'application/x-hub-goal';
  /**
   * Sends the new order; says where the goal went, or why it could not be saved.
   * @param {string[]} next @param {string} id @param {string} title
   */
  function sendOrder(next, id, title) {
    if (next.join('\n') === currentOrder().join('\n')) return;
    const shown = [...next.filter(inFocusNow), ...next.filter((x) => !inFocusNow(x))];
    pending = next;
    refocus = { id, want: next.join('\n') };
    orderNote.textContent = `Moved ${title} to place ${shown.indexOf(id) + 1} of ${next.length}.`;
    queuedOrder = next;
    if (!writing) writeNext();
  }
  /** the order waiting to be written, the latest only @type {string[] | null} */
  let queuedOrder = null;
  let writing = false;
  /** Writes one order at a time, always the latest, so the last move is the one the hub keeps. */
  function writeNext() {
    const goals = queuedOrder;
    if (!goals) {
      // every move written. The hub answers a write before it sends that write's plan, so the plan the page has now
      // is older than the last write: draw lets go of the move once a plan drawn from here on shows it
      writing = false;
      return;
    }
    queuedOrder = null;
    writing = true;
    H.write('order', { goals }).then((r) => {
      if (r && r.ok !== false && 'at' in r && typeof r.at === 'string') savedAt = r.at;
      // writes go one at a time, so with nothing queued this answers the latest move; an older one changes nothing
      if (r && r.ok === false && !queuedOrder) {
        // refused: the next move works from the plan again, and no draw takes the focus
        pending = null;
        refocus = null;
        const problems = 'problems' in r && Array.isArray(r.problems) ? r.problems.map(String) : [];
        const why = problems.join(' ') || ('error' in r && r.error ? String(r.error) : 'the hub could not be reached');
        orderNote.textContent = problems.some((x) => x.startsWith('The order names every goal once'))
          ? 'The order could not be saved: the goals changed while you moved this one. Try again.'
          : `The order could not be saved: ${why}`;
      }
      writeNext();
    });
  }
  /**
   * Alt+ArrowUp / Alt+ArrowDown: one place among the goals of its group, as the column shows them.
   * @param {string} id @param {string} title @param {-1 | 1} by
   */
  function moveBy(id, title, by) {
    const order = currentOrder();
    const group = order.filter((x) => inFocusNow(x) === inFocusNow(id));
    const next = group[group.indexOf(id) + by];
    if (!next) return;
    sendOrder(L.moveGoal(order, id, next, by > 0 ? 'after' : 'before'), id, title);
  }
  /**
   * Where a dragged goal would land on this card: before or after it, or null when it cannot (itself, or a goal of
   * the other group).
   * @param {{ clientY?: number }} e @param {HTMLElement} card @param {string} id @param {boolean} aside
   * @returns {'before' | 'after' | null}
   */
  function dropPlace(e, card, id, aside) {
    if (!dragging || dragging.id === id || dragging.aside !== aside) return null;
    // something else dragged (a file, some text) is never a goal, even while the hub thinks one is dragged
    const types = /** @type {{ dataTransfer?: { types?: ArrayLike<string> } }} */ (e).dataTransfer?.types;
    if (types && !Array.from(types).includes(DRAG_TYPE)) return null;
    const r = card.getBoundingClientRect();
    return (typeof e.clientY === 'number' ? e.clientY : 0) > r.top + r.height / 2 ? 'after' : 'before';
  }
  const clearDrop = (/** @type {HTMLElement} */ card) => { card.classList.remove('hub-drop-before'); card.classList.remove('hub-drop-after'); };
  /**
   * The grip of one goal, and its card as a place to drop another goal of its group.
   * @param {HTMLElement} card @param {string} id @param {string} title @param {boolean} aside
   * @returns {HTMLButtonElement}
   */
  function gripFor(card, id, title, aside) {
    const g = make('button', 'hub-grip', '\u2261');
    g.type = 'button';
    g.setAttribute('aria-label', `Move ${title}: drag it, or press Alt+Up or Alt+Down`);
    g.title = 'Drag to set this goal\'s place, or press Alt+Up or Alt+Down';
    g.setAttribute('draggable', 'true');
    g.dataset.goal = id;
    g.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => {
      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      moveBy(id, title, e.key === 'ArrowUp' ? -1 : 1);
    });
    g.addEventListener('dragstart', (/** @type {DragEvent} */ e) => {
      dragging = { id, aside };
      if (e.dataTransfer) { e.dataTransfer.setData(DRAG_TYPE, id); e.dataTransfer.effectAllowed = 'move'; }
    });
    g.addEventListener('dragend', () => { dragging = null; for (const c of dropCards) clearDrop(c); });
    card.addEventListener('dragover', (/** @type {DragEvent} */ e) => {
      const where = dropPlace(e, card, id, aside);
      if (!where) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      card.classList.toggle('hub-drop-before', where === 'before');
      card.classList.toggle('hub-drop-after', where === 'after');
    });
    card.addEventListener('dragleave', () => clearDrop(card));
    card.addEventListener('drop', (/** @type {DragEvent} */ e) => {
      const where = dropPlace(e, card, id, aside);
      clearDrop(card);
      if (!where || !dragging) return;
      e.preventDefault();
      const moved = dragging.id;
      const movedTitle = String((list(H.payload && H.payload.plan && H.payload.plan.goals).find((x) => x.id === moved) || {}).title || moved);
      dragging = null;
      sendOrder(L.moveGoal(currentOrder(), moved, id, where), moved, movedTitle);
    });
    grips.set(id, g);
    dropCards.add(card);
    return g;
  }

  // ---------- the Goals column ----------
  /** @type {string | null} */
  let drawn = null;
  /** @param {boolean} force */
  function draw(force) {
    if (!body) return;
    const p = H.payload;
    // the open choices' ids and what each is about: a step's Your pick chip follows them
    const choicesAbout = p && Array.isArray(p.choices) ? p.choices.map((c) => [c && c.id, c && c.about]) : [];
    const key = JSON.stringify([p && p.plan && { goals: p.plan.goals, steps: p.plan.steps }, p && p.blockers, p && p.approvals && p.approvals.map((a) => [a.id, 'changes' in a ? a.changes : undefined]), H.selection, [...toggled], p && [...prSteps(p)], choicesAbout, L.focus ? L.focus() : 'all']);
    if (!force && key === drawn) { letGo(); return; }
    drawn = key;
    const cards = p ? L.goalCards(p) : [];
    grips.clear();
    dropCards.clear();
    if (!p || !cards.length) { body.replaceChildren(...(emptyLine ? [emptyLine] : [])); return; }
    const selStep = H.selection && H.selection.kind === 'step' ? L.itemOf(p.plan, 'step', H.selection.id) : null;
    const lit = prSteps(p);
    // the goal row's focus: those in it first, then the rest, aside (ui/72 keeps it)
    const inFocus = (/** @type {string} */ id) => !L.inFocus || L.inFocus(id);
    const ordered = [...cards.filter((c) => inFocus(c.id)), ...cards.filter((c) => !inFocus(c.id))];
    const firstAside = ordered.findIndex((c) => !inFocus(c.id));
    const els = ordered.map((c) => {
      const aside = !inFocus(c.id);
      const steps = L.stepsOf(p.plan, c.id);
      const waiting = L.approvalsFor(p, 'goal', c.id);
      const hasLit = steps.some((s) => lit.has(s.id));
      // a goal opens by itself when it needs you (blocked, a question on it, a step waiting on you), or when a
      // selected pull request lights one of its steps
      const needs = c.blocked || waiting.length > 0 || hasLit || steps.some((s) => L.statusOf(s).status === 'waiting on you');
      // a goal aside is one line until opened by hand, even one that needs you: the focus is elsewhere
      // a goal aside opens only for a step that is lit, so what was picked is seen
      const open = toggled.has(c.id) ? toggled.get(c.id) : (needs && !aside) || hasLit;
      const card = make('article', 'hub-gcard' + (aside ? ' hub-aside' : '') + (c.blocked ? ' hub-blocked' : '') + (isSel('goal', c.id) || (selStep && selStep.goal === c.id) || hasLit ? ' hub-sel' : ''));
      card.dataset.goal = c.id;
      const head = make('div', 'hub-gh');
      const name = button(c.title, 'hub-gname', () => pick('goal', c.id, c.title));
      Object.assign(name.dataset, { hubKind: 'goal', hubId: c.id, hubLabel: c.title });
      name.setAttribute('aria-pressed', String(isSel('goal', c.id)));
      head.append(gripFor(card, c.id, c.title, aside), name, chip(L.goalStatus(p, c.id)));
      const toggle = steps.length ? button(open ? 'Hide steps' : `Show ${steps.length === 1 ? 'the step' : `${steps.length} steps`}`, 'btn', () => { toggled.set(c.id, !open); draw(true); }) : null;
      if (toggle) toggle.setAttribute('aria-expanded', String(open));
      card.appendChild(head);
      const renamed = renamedLine({ id: c.id, renamed: list(p.plan && p.plan.goals).find((g) => g.id === c.id)?.renamed }, p);
      if (renamed) card.appendChild(renamed);
      if (!open) {
        // one line: the title, its status word, done/total and the control that shows its steps
        card.classList.add('hub-one');
        head.appendChild(make('span', 'hub-num', `${c.done}/${c.total}`));
        if (toggle) head.appendChild(toggle);
        return card;
      }
      card.appendChild(L.progressLine(c));
      if (waiting.length) card.appendChild(make('p', 'hub-waits', waiting.length === 1 ? '1 approval waits on this goal.' : `${waiting.length} approvals wait on this goal.`));
      if (steps.length) {
        const ul = make('ul', 'hub-steps');
        steps.forEach((s, i) => ul.appendChild(stepRow(s, i + 1, p, lit)));
        card.appendChild(ul);
        const acts = make('div', 'hub-acts');
        if (toggle) acts.appendChild(toggle);
        card.appendChild(acts);
      }
      return card;
    });
    if (firstAside >= 0) { // also when nothing is in focus (no finished goal yet): the heading says what follows
      const focus = L.focus ? L.focus() : 'all';
      els.splice(firstAside, 0, make('h3', 'hub-aside-h', `${focus === 'finished' ? 'Open' : 'Finished'}, ${ordered.length - firstAside}`));
    }
    body.replaceChildren(...els, orderNote);
    // the goal just moved keeps the focus on its grip, through the draws until the order sent is shown
    if (refocus) {
      // only while the focus is still on a grip, or was lost with the old column: never out of a box being typed in
      const was = /** @type {HTMLElement | null} */ (document.activeElement);
      const lost = !was || was === document.body || was.isConnected === false || (was.classList && was.classList.contains('hub-grip'));
      const g = grips.get(refocus.id);
      if (g && lost) g.focus();
    }
    letGo();
  }
  /**
   * Lets go of the move once its writes are done and the plan shows it: the next move starts from the plan, and no draw
   * moves the focus. Run on every plan, redrawn or not: a move and its reverse can come back as one unchanged plan.
   * Only once its write is done: a plan drawn meanwhile may still show an older order that happens to match.
   */
  function letGo() {
    if (writing || (!pending && !refocus)) return;
    // only a plan the hub made after this page's last write: every payload says when the order was last set. An older
    // one (a redraw, a plan from before the write) may match the move by chance, or show an order the write replaced
    const at = H.payload && typeof H.payload.orderAt === 'string' ? H.payload.orderAt : null;
    if (!savedAt || !at || at < savedAt) return;
    // it has the write, or a later order (another page's): either way the next move starts from the plan
    pending = null;
    refocus = null;
  }

  // ---------- Details: the selected goal or step ----------
  /**
   * @param {string} title
   * @param {HTMLElement[]} items
   */
  function section(title, items) {
    const sec = make('div', 'sec');
    const h = make('h3', '', title);
    const n = make('span', 'c', String(items.length));
    h.appendChild(n);
    const ul = make('ul', 'hub-dl');
    for (const it of items) ul.appendChild(it);
    sec.append(h, ul);
    return sec;
  }
  /** @returns {HTMLElement | null} */
  function details() {
    const p = H.payload, sel = H.selection;
    if (!p || !sel || (sel.kind !== 'goal' && sel.kind !== 'step')) return null;
    /** @type {Partial<Plan>} */
    const plan = p.plan || {};
    const goalItem = sel.kind === 'goal' ? L.itemOf(plan, 'goal', sel.id) : null;
    const stepItem = sel.kind === 'step' ? L.itemOf(plan, 'step', sel.id) : null;
    const item = goalItem || stepItem;
    if (!item) return null;
    const tz = L.timeZoneOf(p);
    const steps = goalItem ? L.stepsOf(plan, item.id) : stepItem ? [stepItem] : [];
    const stepIds = new Set(steps.map((s) => s.id));
    const root = make('div', 'hub-details');

    const head = make('div', 'sec');
    head.appendChild(make('h3', '', sel.kind === 'goal' ? 'Goal' : 'Step'));
    head.appendChild(make('p', 'hub-dt', String(item.title || item.id)));
    if (sel.kind === 'goal') {
      const card = L.goalCards(p).find((c) => c.id === item.id);
      if (card) head.appendChild(L.progressLine(card));
      if (goalItem && goalItem.summary) head.appendChild(make('p', 'hub-sub', String(goalItem.summary)));
    } else {
      const goal = stepItem ? L.itemOf(plan, 'goal', stepItem.goal) : null;
      if (goal) head.appendChild(make('p', 'hub-sub', `Part of the goal: ${String(goal.title || goal.id)}`));
      const held = stepItem ? heldLine(stepItem, p) : null;
      if (held) head.appendChild(held);
    }
    const acts = make('div', 'hub-acts');
    // staged for the paired Claude Code session, as a right-click does (ui/77's tray, loaded after this file)
    if (typeof L.stage === 'function') {
      const label = String(item.title || item.id);
      /** @type {'goal' | 'step'} */
      const kind = sel.kind === 'goal' ? 'goal' : 'step';
      const stageBtn = button('Stage for Claude Code', 'btn soft', () => { if (typeof L.stage === 'function') L.stage({ kind, id: item.id, label }); });
      // a map card's Details can show its own button beside this one: the spoken name says which
      stageBtn.setAttribute('aria-label', `Stage this ${kind} for Claude Code`);
      acts.appendChild(stageBtn);
    }
    acts.appendChild(button('Close', 'btn', () => H.select(null)));
    head.appendChild(acts);
    root.appendChild(head);

    root.appendChild(section('Steps', steps.map((s) => {
      const li = make('li');
      const row = make('div', 'hub-chips');
      row.append(make('span', '', String(s.title || s.id)), ...L.stepChips(s, p.blockers, p).map(chip));
      li.appendChild(row);
      const st = L.statusOf(s);
      const since = st.since ? L.dateWords(st.since, tz) : '';
      // the headline first; the note it sums up behind a fold, so a long note never fills the column
      const head = typeof s.headline === 'string' ? s.headline : '';
      const line = [since ? `Since ${since}` : 'Not started yet', head || (st.note ? String(st.note) : '')].filter(Boolean).join('. ');
      li.appendChild(make('span', 'hub-sub', line));
      const setBy = L.setWords(s, tz, p.today);
      if (setBy) li.appendChild(make('span', 'hub-sub hub-setby', setBy));
      if (head && st.note) {
        const full = make('p', 'hub-sub hub-fullnote', String(st.note));
        const shown = () => { fold.setAttribute('aria-expanded', String(!full.hidden)); fold.textContent = full.hidden ? 'Show the note' : 'Hide the note'; };
        const fold = button('Show the note', 'btn hub-fold', () => {
          full.hidden = !full.hidden;
          if (full.hidden) openNotes.delete(s.id); else openNotes.add(s.id);
          shown();
        });
        full.hidden = !openNotes.has(s.id);
        shown();
        li.append(fold, full);
      }
      const links = linkList(s);
      if (links) li.appendChild(links);
      return li;
    })));

    const blockers = list(p.blockers).filter((b) => b && stepIds.has(b.step));
    root.appendChild(section('Blockers', blockers.length ? blockers.map((b) => {
      const li = make('li');
      li.appendChild(make('span', '', String(b.reason || '')));
      if (b.since) li.appendChild(make('span', 'hub-sub', `Since ${L.dateWords(b.since, tz)}`));
      return li;
    }) : [make('li', 'hub-sub', 'Nothing holds this up.')]));

    const waiting = L.approvalsFor(p, sel.kind, item.id);
    root.appendChild(section('Approvals', waiting.length ? waiting.map((a) => {
      const li = make('li');
      li.appendChild(make('span', '', String(a.question || '')));
      if (a.recommendation) li.appendChild(make('span', 'hub-sub', `Recommended: ${String(a.recommendation)}`));
      const row = make('div', 'hub-acts');
      const sel = { kind: /** @type {const} */ ('approval'), id: a.id, label: String(a.question || a.id) };
      const review = button('Review on map', 'btn soft', () => H.lib.pressShow(sel));
      H.lib.workButton(review, sel, 'Review on map');
      row.appendChild(review);
      li.appendChild(row);
      return li;
    }) : [make('li', 'hub-sub', 'No approval is open on this.')]));

    const rulings = L.rulingsFor(plan, sel.kind, item.id).slice().reverse();
    root.appendChild(section('Rulings', rulings.length ? rulings.map((r) => {
      const li = make('li');
      li.appendChild(make('span', '', String(r.question || '')));
      if (r.answer) li.appendChild(make('span', 'hub-sub', `Answer: ${String(r.answer)}`));
      li.appendChild(make('span', 'hub-by', L.decidedBy(r, tz)));
      return li;
    }) : [make('li', 'hub-sub', 'No ruling has changed this yet.')]));
    return root;
  }
  // the panel puts the section's holder in place, then bind fills it with elements built from text
  /** @returns {import('../../../../hub/types.js').PanelSection | ''} */
  const panelSection = () => {
    const node = details();
    if (!node) return '';
    return { top: true, html: '', bind: (el) => { if (el && typeof el.appendChild === 'function') el.appendChild(node); } };
  };
  SC.addPanelSection('overview', panelSection);
  SC.addPanelSection('item', panelSection);

  // ---------- the plan-wide list of what points off the map (step t67) ----------
  // a card says only its own warnings, so the whole list has a place of its own: Details with nothing selected says
  // how many, and Show them opens the list, each step or goal with the names it points at
  /** @returns {HTMLElement} */
  function offMapList() {
    const items = (H.payload && Array.isArray(H.payload.offMap)) ? H.payload.offMap : [];
    const root = make('div', 'hub-details');
    const head = make('div', 'sec');
    head.appendChild(make('h3', '', 'Not on the map'));
    head.appendChild(make('p', 'hub-sub', 'Steps and goals that name a file, folder or endpoint the map does not have. The map cannot show where their work is until the name is fixed or the map is rebuilt.'));
    const acts = make('div', 'hub-acts');
    acts.appendChild(button('Back', 'btn', () => { if (typeof SC.closePanel === 'function') SC.closePanel(); }));
    head.appendChild(acts);
    root.appendChild(head);
    root.appendChild(section(items.length === 1 ? 'Step or goal' : 'Steps and goals', items.map((x) => {
      const li = make('li');
      const label = String(x.title || x.id);
      // the list closes first, so Details shows the item picked, not the list again
      li.appendChild(button(label, 'hub-offlink', () => {
        if (typeof SC.closePanel === 'function') SC.closePanel();
        L.pressShow({ kind: x.kind, id: x.id, label }, { button: false });
      }));
      li.appendChild(make('span', 'hub-sub', `${x.kind === 'goal' ? 'Goal' : 'Step'} ${String(x.id)} names ${(Array.isArray(x.names) ? x.names : []).map((n) => `"${String(n)}"`).join(', ')}`));
      return li;
    })));
    return root;
  }
  L.showOffMap = () => { if (typeof SC.showPanel === 'function') SC.showPanel('', (/** @type {HTMLElement} */ el) => { if (el && typeof el.appendChild === 'function') el.appendChild(offMapList()); }); };
  SC.addPanelSection('overview', () => {
    const p = H.payload, sel = H.selection;
    const n = p && Array.isArray(p.offMap) ? p.offMap.length : 0;
    if (!n || (sel && (sel.kind === 'goal' || sel.kind === 'step'))) return '';
    const sec = make('div', 'sec hub-details');
    sec.appendChild(make('p', 'hub-sub', `${n} ${n === 1 ? 'step or goal names' : 'steps and goals name'} something not on the map.`));
    const acts = make('div', 'hub-acts');
    acts.appendChild(button('Show them', 'btn', () => L.showOffMap && L.showOffMap()));
    sec.appendChild(acts);
    return { top: false, html: '', bind: (el) => { if (el && typeof el.appendChild === 'function') el.appendChild(sec); } };
  });
  const refresh = () => { if (typeof SC.refreshPanel === 'function') SC.refreshPanel(); };

  H.on('focus', () => draw(true));
  // Details with nothing selected is drawn before the first payload comes: when the off-map count changes, it is drawn
  // again so its line is there (step t67)
  let offMapCount = 0;
  H.on('payload', () => {
    draw(false);
    const n = H.payload && Array.isArray(H.payload.offMap) ? H.payload.offMap.length : 0;
    const changed = n !== offMapCount;
    offMapCount = n;
    if ((H.selection && (H.selection.kind === 'goal' || H.selection.kind === 'step')) || changed) refresh();
  });
  let shown = false; // whether Details shows a goal or step now, so leaving one redraws the panel once
  H.on('select', (sel) => {
    draw(false);
    const now = !!(sel && (sel.kind === 'goal' || sel.kind === 'step'));
    if (now || shown) refresh();
    shown = now;
  });
  draw(true);
})();
