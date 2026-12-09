// @ts-check
// The Choices column, for a map page opened through the hub: one card per open choice, a question of which, with
// two to four options. Each option says its trade-off and what it changes, with Pick and Show on map (it selects the
// option: the map, the goal row and the banner show its draft, as for an approval under review). Pick and None of
// these ask to confirm, since a pick is recorded as a ruling. A picked option with changes becomes a card in
// Approvals, to approve and time like any other; the card here gives way to a short note saying so.
(() => {
  /** @typedef {import('../../../../hub/types.js').Payload} Payload */
  /** @typedef {import('../../../../hub/types.js').Plan} Plan */
  /** @typedef {import('../../../../hub/types.js').ChoiceCard} ChoiceCard */
  /** @typedef {import('../../../../hub/types.js').OptionCard} OptionCard */
  const hubIn = window.FloorplanHub;
  const SC = window.Floorplan;
  if (!hubIn || !SC || !hubIn.slots || !hubIn.lib.goalCards) return;
  // known to be there from here on, in the functions below too
  const H = hubIn;
  const L = H.lib;
  const { make } = L;
  /**
   * @template T
   * @param {T[] | null | undefined} v
   * @returns {T[]}
   */
  const list = (v) => (Array.isArray(v) ? v : []);
  const NOTE_MS = 30000;

  const style = make('style');
  style.textContent = `
    .hub-choice .hub-opt { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; border-radius: var(--r-ctl); background: var(--surface); border: 1px solid var(--hair-2); }
    .hub-choice .hub-opt.hub-sel { outline: 2px solid var(--ring); outline-offset: 2px; }
    .hub-choice h4 { margin: 0; font-size: 17px; font-weight: 600; line-height: 1.35; }
    .hub-choice .hub-opt > .hub-mk { align-self: flex-start; }
    .hub-choice .hub-ask { margin: 0; font-size: 16px; line-height: 1.5; color: var(--text); }`;
  document.head.appendChild(style);

  const bodyIn = L.body ? L.body('choices') : null;
  if (!bodyIn) return;
  const body = bodyIn;
  const emptyLine = body.children && body.children[0];
  /** What each card is doing: the option being confirmed ('none' for None of these), sending, and the hub's refusal. */
  /** @type {Map<string, { confirming: number | 'none' | null, busy: boolean, error: string }>} */
  const ui = new Map();
  /** @type {Set<string>} */
  const settled = new Set(); // choices settled here, hidden until a payload without them arrives
  /** The note a settled choice leaves for a while: its question and what happened. */
  /** @type {{ id: string, question: string, text: string, timer: ReturnType<typeof setTimeout> | null } | null} */
  let note = null;
  /** The button to give the keyboard focus to after the next draw (a confirmation shown, or Cancel pressed). */
  /** @type {string | null} */
  let focusKey = null;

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
  /** @param {string} id */
  const stateOf = (id) => {
    let st = ui.get(id);
    if (!st) { st = { confirming: null, busy: false, error: '' }; ui.set(id, st); }
    return st;
  };
  /** @param {{ problems?: string[], error?: string } | null | undefined} r */
  const refusal = (r) => list(r && r.problems).join(' ') || (r && r.error) || 'The hub did not take this.';
  /** @param {string} choiceId @param {number} i */
  const optionId = (choiceId, i) => `${choiceId}/${i}`;

  /**
   * The words of the open question or choice another one overlaps, and the titles of the goals and steps they share.
   * @param {ChoiceCard} c
   * @param {{ question: string, ids: string[] }} o
   * @param {Payload} payload
   * @returns {string}
   */
  function overlapLine(c, o, payload) {
    const approval = list(payload.approvals).find((x) => x && x.id === o.question);
    const choice = list(payload.choices).find((x) => x && x.id === o.question);
    const other = approval || choice;
    const words = other && 'question' in other && other.question ? `"${String(other.question)}"` : `Question ${String(o.question)}`;
    // a goal or step only the drafts add is named by its title there: this choice's options first, then the other's
    /** @type {Array<Partial<Plan>>} */
    const plans = [payload.plan, ...list(c.options).map((x) => x.draft), ...(approval && 'draft' in approval ? [approval.draft] : []), ...(choice ? list(choice.options).map((x) => x.draft) : [])].filter(Boolean);
    const items = list(o.ids).map((id) => {
      for (const kind of /** @type {const} */ (['step', 'goal'])) {
        const found = plans.map((pl) => L.itemOf(pl, kind, id)).filter(Boolean);
        const it = found.find((x) => x && x.title) || found[0];
        if (it) return { kind, name: it.title ? `"${String(it.title)}"` : String(id) };
      }
      return { kind: 'item', name: String(id) };
    });
    const kinds = new Set(items.map((x) => x.kind));
    const one = kinds.size === 1 && !kinds.has('item') ? [...kinds][0] : null;
    const what = items.length === 1 ? `the same ${one || 'goal or step'}` : `the same ${one ? one + 's' : 'goals or steps'}`;
    return `${words} changes ${what} (${items.map((x) => x.name).join(', ')}): picking here can change what it does. Read them together.`;
  }

  /**
   * @param {ChoiceCard} c
   * @param {OptionCard} o
   * @param {number} i
   * @param {Payload} payload
   * @returns {HTMLElement}
   */
  function optionBlock(c, o, i, payload) {
    const st = stateOf(c.id);
    const id = optionId(c.id, i);
    const selected = !!(H.selection && H.selection.kind === 'option' && H.selection.id === id);
    const block = make('div', 'hub-opt' + (selected ? ' hub-sel' : ''));
    block.dataset.option = String(i);
    block.appendChild(make('h4', '', String(o.name || '')));
    if (o.tradeoff) block.appendChild(make('p', 'hub-what', String(o.tradeoff)));
    const words = L.changeWords ? L.changeWords(o.diff) : '';
    block.appendChild(words ? make('span', 'hub-mk', words) : make('span', 'hub-mk hub-absent', 'no change to the plan'));
    const conflicts = list(o.conflicts);
    if (conflicts.length) {
      const ul = make('ul');
      for (const x of conflicts) ul.appendChild(make('li', '', String((x && x.message) || '')));
      block.appendChild(ul);
    }
    const problems = list(o.problems);
    if (problems.length) {
      block.appendChild(make('p', 'hub-note', 'Will not apply to the plan as it is now:'));
      const ul = make('ul');
      for (const p of problems) ul.appendChild(make('li', '', String(p)));
      block.appendChild(ul);
    }
    if (st.confirming === i) {
      const changes = list(o.changes).length > 0;
      block.appendChild(make('p', 'hub-ask', changes
        ? `Pick "${String(o.name)}"? It is recorded as a ruling, and its changes go to Approvals to approve.`
        : `Pick "${String(o.name)}"? It is recorded as a ruling; it changes nothing in the plan.`));
      block.appendChild(confirmRow(c, () => send(c, i)));
      return block;
    }
    const acts = make('div', 'hub-acts');
    const pick = button('Pick', 'primary', () => { st.confirming = i; st.error = ''; focusKey = `confirm:${c.id}`; draw(true); });
    pick.dataset.focus = `pick:${c.id}:${i}`;
    pick.disabled = st.busy || problems.length > 0;
    const show = button('Show on map', 'soft', () => H.select(selected ? null : { kind: 'option', id, label: String(o.name || id) }));
    show.dataset.focus = `show:${id}`;
    show.setAttribute('aria-pressed', String(selected));
    acts.append(pick, show);
    block.appendChild(acts);
    return block;
  }

  /**
   * Confirm and Cancel, for a pick or None of these.
   * @param {ChoiceCard} c
   * @param {() => void} onConfirm
   * @returns {HTMLElement}
   */
  function confirmRow(c, onConfirm) {
    const st = stateOf(c.id);
    const acts = make('div', 'hub-acts');
    const confirm = button('Confirm', 'primary', () => { focusKey = `confirm:${c.id}`; onConfirm(); });
    confirm.disabled = st.busy;
    confirm.dataset.focus = `confirm:${c.id}`;
    const cancel = button('Cancel', '', () => {
      if (st.busy) return;
      // back to the button that asked
      focusKey = st.confirming === 'none' ? `none:${c.id}` : `pick:${c.id}:${st.confirming}`;
      st.confirming = null; st.error = ''; draw(true);
    });
    cancel.dataset.focus = `cancel:${c.id}`;
    acts.append(confirm, cancel);
    if (st.busy) acts.appendChild(make('span', 'hub-note', 'Sending...'));
    return acts;
  }

  /**
   * @param {ChoiceCard} c
   * @param {Payload} payload
   * @returns {HTMLElement}
   */
  function choiceCard(c, payload) {
    const st = stateOf(c.id);
    const card = make('article', 'hub-appr hub-choice');
    card.dataset.choice = c.id;
    card.appendChild(make('h3', '', String(c.question || '')));
    const head = make('div', 'hub-row');
    head.appendChild(make('span', 'hub-mk', `${list(c.options).length} options`));
    const asked = L.dateWords(c.asked, L.timeZoneOf(payload));
    head.appendChild(make('span', 'hub-asked', `Asked by ${String(c.by || 'Claude Code')}${asked ? ', ' + asked : ''}`));
    card.appendChild(head);
    for (const o of list(c.overlaps)) card.appendChild(make('p', 'hub-overlap', overlapLine(c, o, payload)));
    list(c.options).forEach((o, i) => card.appendChild(optionBlock(c, o, i, payload)));
    if (st.confirming === 'none') {
      card.appendChild(make('p', 'hub-ask', 'Settle this with none of these? It is recorded as a ruling; nothing in the plan changes.'));
      card.appendChild(confirmRow(c, () => send(c, null)));
    } else {
      const acts = make('div', 'hub-acts');
      const none = button('None of these', '', () => { st.confirming = 'none'; st.error = ''; focusKey = `confirm:${c.id}`; draw(true); });
      none.dataset.focus = `none:${c.id}`;
      none.disabled = st.busy;
      acts.appendChild(none);
      card.appendChild(acts);
    }
    if (st.error) { const m = make('p', 'hub-msg', st.error); m.setAttribute('role', 'status'); card.appendChild(m); }
    card.appendChild(make('p', 'hub-note', `A pick records a ruling: Decided by ${L.personOf(payload)}, with the date. A picked option that changes the plan becomes a card in Approvals.`));
    return card;
  }

  /**
   * Sends a pick (the option's index) or None of these (null).
   * @param {ChoiceCard} c
   * @param {number | null} option
   * @returns {Promise<void>}
   */
  async function send(c, option) {
    const st = stateOf(c.id);
    if (st.busy) return;
    st.busy = true; st.error = '';
    draw(true);
    const r = option === null ? await H.write('choices/none', { id: c.id }) : await H.write('choices/pick', { id: c.id, option });
    st.busy = false;
    if (!r || !r.ok) { st.error = refusal(r); draw(true); return; }
    ui.delete(c.id);
    settled.add(c.id);
    const o = option === null ? null : list(c.options)[option];
    const approval = r && 'approval' in r && typeof r.approval === 'string' ? r.approval : null;
    const text = !o ? 'None of these: recorded, and nothing in the plan changes.'
      : approval ? `Picked "${String(o.name)}". It waits in Approvals, to approve or decline.`
      : `Picked "${String(o.name)}". It is recorded; nothing in the plan changes.`;
    if (note && note.timer) clearTimeout(note.timer);
    const mine = { id: c.id, question: String(c.question || ''), text, timer: /** @type {ReturnType<typeof setTimeout> | null} */ (null) };
    mine.timer = setTimeout(() => { if (note === mine) { note = null; draw(true); } }, NOTE_MS);
    note = mine;
    if (H.selection && H.selection.kind === 'option' && H.selection.id.startsWith(c.id + '/')) H.select(null);
    // the approval it became is where the owner goes next
    if (approval && L.showColumn) L.showColumn('approvals', { ifRoom: true });
    draw(true);
  }

  // ---------- the column ----------
  /** @type {string | null} */
  let drawn = null;
  /** @param {boolean} force */
  function draw(force) {
    const p = H.payload;
    const all = list(p && p.choices);
    for (const id of [...settled]) if (!all.some((c) => c && c.id === id)) settled.delete(id);
    const items = all.filter((c) => c && typeof c === 'object' && typeof c.id === 'string' && !settled.has(c.id));
    // a fresh payload that changes nothing here keeps the column as it is
    const key = JSON.stringify([items, p && p.approvals, p && p.plan, H.selection, note && note.text]);
    if (!force && key === drawn) return;
    drawn = key;
    for (const id of [...ui.keys()]) if (!items.some((c) => c.id === id)) ui.delete(id);
    const cards = p ? items.map((c) => choiceCard(c, p)) : [];
    if (note) {
      const n = make('article', 'hub-appr');
      n.appendChild(make('h3', '', note.question));
      n.appendChild(make('p', 'hub-what', note.text));
      cards.unshift(n);
    }
    // a redraw for another reason (a payload, the selection) keeps the button that had the keyboard focus
    const active = /** @type {HTMLElement | null} */ (document.activeElement || null);
    if (!focusKey && active && active.dataset && active.dataset.focus && typeof body.contains === 'function' && body.contains(active)) focusKey = active.dataset.focus;
    if (!cards.length) body.replaceChildren(...(emptyLine ? [emptyLine] : []));
    else body.replaceChildren(...cards);
    // the keyboard stays where the owner is: on the confirmation shown, or the button Cancel came back to
    if (focusKey) {
      const want = focusKey;
      focusKey = null;
      /** @param {Element} el @returns {HTMLElement | null} */
      const find = (el) => {
        const h = /** @type {HTMLElement} */ (el);
        if (h.dataset && h.dataset.focus === want) return h;
        for (const k of Array.from(el.children || [])) { const got = find(k); if (got) return got; }
        return null;
      };
      const target = find(body);
      if (target && typeof target.focus === 'function') { try { target.focus(); } catch { /* gone */ } }
    }
  }

  H.on('payload', () => draw(false));
  H.on('select', () => draw(false));
  draw(true);
})();
