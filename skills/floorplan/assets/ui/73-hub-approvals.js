// @ts-check
// The Approvals column, for a map page opened through the hub: one card per open approval, saying what will
// happen, what it changes and any conflicts, with Approve, Review on map and Decline. Approve asks for an
// optional note (it becomes the ruling's answer) before it is sent; after it, Undo stays in the approval's place
// for 30 seconds. After a ruling the column brings the card now in that place to its top, so the next one is
// read from its start. Review on map selects the approval: a banner over the map names it a proposal and counts
// what it changes, and the map marks the cards (ui/72-hub-goalrow.js). A standing banner says when the plan
// file was changed outside a ruling or has a problem. Cards are built per kind: a decision, or a pull request into
// main (shown, not merged: stage one reads GitHub and never writes to it, so its Approve is disabled with the reason).
(() => {
  /** @typedef {import('../../../../hub/types.js').HubLib} HubLib */
  /** @typedef {import('../../../../hub/types.js').Payload} Payload */
  /** @typedef {import('../../../../hub/types.js').Step} Step */
  /** @typedef {import('../../../../hub/types.js').Plan} Plan */
  /** @typedef {import('../../../../hub/types.js').Diff} Diff */
  /** @typedef {import('../../../../hub/types.js').DiffItem} DiffItem */
  /** @typedef {import('../../../../hub/types.js').DecisionApproval} DecisionApproval */
  /** @typedef {import('../../../../hub/types.js').MergeApproval} MergeApproval */
  /** @typedef {import('../../../../hub/types.js').Conflict} Conflict */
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
  const UNDO_MS = 30000;

  const style = make('style');
  style.textContent = `
    .hub-appr { display: flex; flex-direction: column; gap: 10px; padding: 14px 16px; margin: 0 0 12px; background: var(--raise); border: 1px solid var(--hair-2); border-radius: var(--r-panel); max-width: 760px; }
    .hub-appr.hub-sel { outline: 2px solid var(--ring); outline-offset: 2px; }
    .hub-appr h3 { margin: 0; font-size: 18px; font-weight: 600; line-height: 1.35; }
    .hub-appr .hub-cr { margin-left: 10px; font-size: 16px; color: var(--text-2); line-height: 1.5; }
    .hub-appr .hub-cr a { color: var(--accent, var(--text)); text-decoration: underline; text-underline-offset: 3px; }
    .hub-appr .hub-what { margin: 0; font-size: 16px; color: var(--text-2); line-height: 1.5; }
    .hub-appr .hub-notouch { margin: 0; padding: 6px 12px; border-radius: 10px; background: var(--warn-bg); color: var(--warn-text); font-size: 16px; line-height: 1.5; overflow-wrap: anywhere; }
    .hub-appr .hub-overlap { margin: 0; padding: 8px 12px; border-radius: 10px; background: var(--raise-2); box-shadow: inset 3px 0 0 var(--ring); color: var(--text); font-size: 16px; line-height: 1.5; }
    .hub-fold > button { font: inherit; font-size: 15px; background: none; border: 0; padding: 0; color: var(--text-2); cursor: pointer; text-decoration: underline; text-underline-offset: 3px; }
    .hub-fold > button::before { content: '\\25B8  '; }
    .hub-fold > button[aria-expanded="true"]::before { content: '\\25BE  '; }
    .hub-fold > button:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .hub-fold ul { margin: 6px 0 0; }
    .hub-fold .hub-offmap { margin-top: 6px; }
    .hub-appr dl { display: grid; grid-template-columns: auto 1fr; gap: 6px 14px; margin: 0; font-size: 15px; align-items: start; }
    .hub-appr dt { color: var(--text-2); padding-top: 3px; }
    .hub-appr dd { margin: 0; display: flex; flex-direction: column; gap: 6px; }
    .hub-appr ul { margin: 0; padding: 0 0 0 18px; font-size: 15px; line-height: 1.45; }
    .hub-row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .hub-acts { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
    .hub-note { margin: 0; font-size: 14px; color: var(--text-2); }
    .hub-msg { margin: 0; font-size: 15px; color: var(--err-text); }
    .hub-mk { display: inline-flex; align-items: center; gap: 7px; height: 28px; padding: 0 11px; border-radius: 999px; font-family: var(--mono); font-size: 14px; white-space: nowrap; background: var(--raise); color: var(--text-2); border: 1px solid var(--hair-2); box-sizing: border-box; }
    .hub-mk.hub-hold { background: var(--warn-bg); color: var(--warn-text); border-color: transparent; }
    .hub-mk.hub-hold::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: currentColor; flex: none; }
    .hub-mk.hub-absent { background: transparent; border-style: dashed; }
    .hub-mk.hub-ok { background: var(--ok-bg); color: var(--ok-text); border-color: transparent; }
    .hub-mk.hub-fail { background: var(--fail-bg); color: var(--err-text); border-color: transparent; }
    .hub-mk.hub-ok::before, .hub-mk.hub-fail::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: currentColor; flex: none; }
    .hub-appr .hub-mono { font-family: var(--mono); font-size: 15px; color: var(--text); }
    .hub-appr a.btn { text-decoration: none; display: inline-flex; align-items: center; }
    .hub-appr a.btn:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .hub-appr dd > .hub-mk { align-self: flex-start; }
    .hub-appr .hub-stack { list-style: none; margin: 2px 0 0; padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; border-left: 2px solid var(--hair-2); background: var(--surface); border-radius: var(--r-ctl); }
    .hub-appr .hub-stack li { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; }
    .hub-appr .hub-stack .hub-stack-name { flex: 1 1 14em; min-width: 0; overflow-wrap: anywhere; }
    .hub-appr .hub-stack a.hub-stack-name { color: var(--accent, var(--text)); text-decoration: underline; text-underline-offset: 3px; }
    .hub-appr .hub-asked { margin-left: auto; font-size: 14px; color: var(--text-2); }
    .hub-appr label { font-size: 15px; color: var(--text-2); }
    .hub-appr textarea { width: 100%; min-height: 72px; box-sizing: border-box; resize: vertical; padding: 10px 12px; border-radius: var(--r-ctl); border: 1px solid var(--hair-2); background: var(--surface); color: var(--text); font: inherit; font-size: 17px; }
    .hub-appr textarea:focus-visible, .hub-appr .btn:focus-visible, .hub-banner .btn:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .hub-banners { position: fixed; z-index: 4; display: flex; flex-direction: column; gap: 8px; width: 720px; max-width: calc(100vw - 32px); }
    .hub-banner { display: flex; flex-direction: column; gap: 8px; padding: 12px 16px; border-radius: var(--r-panel); background: var(--surface); border: 1px solid var(--hair-2); color: var(--text); font-size: 16px; line-height: 1.5; }
    .hub-banner.hub-warn { background: var(--warn-bg); color: var(--warn-text); }
    .hub-banner p, .hub-banner ul { margin: 0; }
    .hub-banner ul { padding-left: 18px; }
    .hub-banner b { font-weight: 600; }`;
  document.head.appendChild(style);

  const bodyIn = L.body ? L.body('approvals') : null;
  if (!bodyIn) return;
  const body = bodyIn;
  const emptyLine = body.children && body.children[0];
  /** @type {Map<string, { noting: boolean, note: string, error: string, busy: boolean }>} */
  const ui = new Map(); // approval id -> { noting, note, error, busy }
  // Undo after an Approve that changed the plan, for 30 seconds: { index, question, ruling, error, busy, timer }.
  // It names its ruling, and the hub refuses it once a newer ruling came after that one.
  // It stands before the first card still shown of those that came after the approved one (after: their ids).
  /** @typedef {{ after: string[], question: string, ruling: string, error: string, busy: boolean, timer: ReturnType<typeof setTimeout> | null }} UndoOffer */
  /** @type {UndoOffer | null} */
  let offer = null;
  /** @type {Set<string>} */
  const ruled = new Set(); // approvals approved or declined here, hidden until a payload without them arrives
  // after a ruling, what the next draw brings to the column's top: the Undo card, or the first card still shown of
  // those that came after the ruled one (the Undo card among them), so a ruling that lands before or after another
  // still finds its own place; with none still shown, the last card there is
  /** @type {{ undo: true } | { after: string[] } | null} */
  let land = null;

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
    if (!st) { st = { noting: false, note: '', error: '', busy: false }; ui.set(id, st); }
    return st;
  };
  /** @param {{ problems?: string[], error?: string } | null | undefined} r */
  const refusal = (r) => list(r && r.problems).join(' ') || (r && r.error) || 'The hub did not take this.';
  /**
   * @param {number} n
   * @param {string} one
   * @param {string} many
   */
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  /**
   * "1 step added, 1 goal changed" from a diff.
   * @param {Partial<Diff> | null | undefined} diff
   * @returns {string}
   */
  function changeWords(diff) {
    /** @type {string[]} */
    const parts = [];
    /** @type {Array<['added' | 'changed' | 'removed', string]>} */
    const KINDS = [['added', 'added'], ['changed', 'changed'], ['removed', 'removed']];
    for (const [key, verb] of KINDS) {
      const xs = list(diff && diff[key]);
      const goals = xs.filter((x) => x.kind === 'goal').length, steps = xs.length - goals;
      if (goals) parts.push(`${plural(goals, 'goal', 'goals')} ${verb}`);
      if (steps) parts.push(`${plural(steps, 'step', 'steps')} ${verb}`);
    }
    return parts.join(', ');
  }
  /**
   * "2 goals and 1 step", or "nothing".
   * @param {DiffItem[]} xs
   * @returns {string}
   */
  function countWords(xs) {
    const goals = xs.filter((x) => x.kind === 'goal').length, steps = xs.length - goals;
    const parts = [goals ? plural(goals, 'goal', 'goals') : '', steps ? plural(steps, 'step', 'steps') : ''].filter(Boolean);
    return parts.length ? parts.join(' and ') : 'nothing';
  }
  /** What the goal row will show after: "Customers see their refunds goes from 0/1 to 0/2." */
  /**
   * @param {Payload} payload
   * @param {DecisionApproval} approval
   * @returns {string[]}
   */
  function progressWords(payload, approval) {
    return L.goalCards(payload, approval.draft)
      .flatMap((c) => (c.after && (c.after.done !== c.done || c.after.total !== c.total)
        ? [`${c.title} goes from ${c.done}/${c.total} to ${c.after.done}/${c.after.total}.`] : []));
  }

  // ---------- a card's warnings, folded into one line (step t67) ----------
  /** the folds the owner opened, by key, so a redraw keeps them open */
  const openFolds = new Set();
  /**
   * The warnings as one closed line, "3 warnings", that opens on a click to list them, with a link to the plan-wide
   * list of what points off the map (in Details, ui/74) when the plan has any. No warnings: "none".
   * @param {Conflict[]} warnings
   * @param {string} key
   * @param {Payload | null} payload
   * @returns {HTMLElement}
   */
  function warningsFold(warnings, key, payload) {
    if (!warnings.length) return make('span', 'hub-mk hub-absent', 'none');
    const fold = make('div', 'hub-fold');
    const toggle = make('button', '', warnings.length === 1 ? '1 warning' : `${warnings.length} warnings`);
    toggle.type = 'button';
    // Choices puts focus back by this key after a redraw
    toggle.dataset.focus = key;
    /** @type {HTMLElement | null} */
    let body = null;
    const show = () => {
      const open = openFolds.has(key);
      toggle.setAttribute('aria-expanded', String(open));
      if (body) { body.remove(); body = null; }
      if (!open) return;
      body = make('div');
      // the banner sits in a live region: an opened list is not read out by itself
      body.setAttribute('aria-live', 'off');
      const ul = make('ul');
      for (const c of warnings) ul.appendChild(make('li', '', String((c && c.message) || '')));
      body.appendChild(ul);
      if (list(payload && payload.offMap).length && typeof L.showOffMap === 'function') {
        const link = button('Every step and goal not on the map', 'soft', () => { if (L.showOffMap) L.showOffMap(); });
        link.classList.add('hub-offmap');
        body.appendChild(link);
      }
      fold.appendChild(body);
    };
    toggle.addEventListener('click', () => { if (openFolds.has(key)) openFolds.delete(key); else openFolds.add(key); show(); });
    fold.appendChild(toggle);
    show();
    return fold;
  }
  L.warningsFold = warningsFold;

  // ---------- one card per kind ----------
  /**
   * @param {DecisionApproval} a
   * @param {Payload} payload
   * @returns {HTMLElement}
   */
  function decisionCard(a, payload) {
    const st = stateOf(a.id);
    const tz = L.timeZoneOf(payload);
    const selected = !!(H.selection && H.selection.kind === 'approval' && H.selection.id === a.id);
    const card = make('article', 'hub-appr' + (selected ? ' hub-sel' : ''));
    card.dataset.approval = a.id;

    const top = make('div', 'hub-row');
    top.append(make('span', 'hub-mk', 'decision'), make('span', 'hub-mk hub-hold', 'waiting on you'));
    const asked = L.dateWords(a.asked, tz);
    top.appendChild(make('span', 'hub-asked', `Asked by ${String(a.by || 'Claude Code')}${asked ? ', ' + asked : ''}`));
    card.append(top, make('h3', '', String(a.question || 'A question with no words')));

    // another open question changes the same goal or step: said first, naming it, since approving one can change
    // what the other does (the two are not alternatives the page knows of)
    // named as the owner sees them: the other question's words, and the goals or steps by title (ids only when
    // nothing else is known)
    const overlaps = list(a.conflicts).filter((c) => c && c.kind === 'overlap' && c.question);
    const plan = (payload && payload.plan) || { goals: [], steps: [] };
    for (const c of overlaps) {
      // the other is an open question or an open choice
      const other = list(payload && payload.approvals).find((x) => x && x.id === c.question) || list(payload && payload.choices).find((x) => x && x.id === c.question);
      const words = other && 'question' in other && other.question ? `"${String(other.question)}"` : `Question ${String(c.question)}`;
      // an item both questions add is not in the plan yet: its title is in their drafts. A titled one wins over an
      // untitled one (a plan step may have no title that a draft gives it)
      const otherDraft = other && 'draft' in other ? other.draft : null;
      const plans = [plan, a.draft, otherDraft].filter(Boolean);
      /** @param {'step' | 'goal'} kind @param {string} id @param {unknown[]} [where] */
      const find = (kind, id, where = plans) => {
        const found = where.map((pl) => L.itemOf(/** @type {Plan} */ (pl), kind, id)).filter(Boolean);
        return found.find((it) => it && it.title) || found[0] || null;
      };
      /** @param {string} id @param {unknown[]} [where] */
      const named = (id, where) => {
        const step = find('step', id, where);
        const goal = step ? null : find('goal', id, where);
        const it = step || goal;
        return { kind: step ? 'step' : goal ? 'goal' : 'item', name: it && it.title ? `"${String(it.title)}"` : String(id) };
      };
      // one question has the id as a step, the other as a goal: not the same item, but the plan cannot hold both. A
      // draft is a whole plan holding one kind for an id, so its kind wins; the plan's only when the draft lacks it
      /** @param {unknown} pl @param {string} id */
      const kindIn = (pl, id) => (!pl ? null : L.itemOf(/** @type {Plan} */ (pl), 'step', id) ? 'step' : L.itemOf(/** @type {Plan} */ (pl), 'goal', id) ? 'goal' : null);
      /** @param {unknown} draft @param {string} id */
      const side = (draft, id) => {
        const kind = kindIn(draft, id) || kindIn(plan, id);
        const it = kind ? L.itemOf(/** @type {Plan} */ (kindIn(draft, id) ? draft : plan), /** @type {'step' | 'goal'} */ (kind), id) : null;
        return { kind: kind || 'item', name: it && it.title ? `"${String(it.title)}"` : named(id).name };
      };
      const sides = list(c.ids).map((id) => ({ id: String(id), here: side(a.draft, id), there: side(otherDraft, id) }));
      const isClash = (/** @type {typeof sides[number]} */ x) => x.here.kind !== 'item' && x.there.kind !== 'item' && x.here.kind !== x.there.kind;
      // each clash is said, and the ids both questions share as the same item keep their own line
      for (const x of sides.filter(isClash)) {
        card.appendChild(make('p', 'hub-overlap', `${words} uses the same id (${x.id}) for a ${x.there.kind} (${x.there.name}) that this question uses for a ${x.here.kind} (${x.here.name}): the plan cannot hold both, so approving one can stop the other. Read them together.`));
      }
      const shared = sides.filter((x) => !isClash(x));
      if (!shared.length) continue;
      const items = shared.map((x) => named(x.id));
      const kinds = new Set(items.map((x) => x.kind));
      const one = kinds.size === 1 && !kinds.has('item') ? [...kinds][0] : null;
      const what = items.length === 1 ? `the same ${one || 'goal or step'}` : `the same ${one ? one + 's' : 'goals or steps'}`;
      card.appendChild(make('p', 'hub-overlap', `${words} changes ${what} (${items.map((x) => x.name).join(', ')}): approving one can change what the other does. Read them together.`));
    }

    const what = [a.recommendation ? String(a.recommendation) : '', ...progressWords(payload, a)].filter(Boolean).join(' ');
    if (what) card.appendChild(make('p', 'hub-what', what));
    // a step it adds that names no files, folders or endpoints: the map cannot show where its work is (t46)
    // judged in the plan the question makes, so a later change in the same list counts
    const draftSteps = a.draft && Array.isArray(a.draft.steps) ? a.draft.steps : null;
    /** @type {string[]} */
    const bare = [];
    const seen = new Set();
    for (const c of list(a.changes)) {
      if (!c || c.op !== 'add' || c.kind !== 'step' || seen.has(c.id)) continue;
      seen.add(c.id);
      // the change itself when the draft lacks the step (it could not be drawn), unless the list removes it later
      const removed = list(a.changes).some((r) => r && r.op === 'remove' && r.kind === 'step' && r.id === c.id);
      const s = (draftSteps && draftSteps.find((x) => x && x.id === c.id)) || (removed ? null : c.value);
      if (!s || (Array.isArray(s.touches) && s.touches.some((t) => typeof t === 'string' && t.trim()))) continue;
      bare.push(typeof s.title === 'string' && s.title.trim() ? s.title : String(c.id));
    }
    if (bare.length) {
      const why = typeof a.noTouches === 'string' && a.noTouches.trim() ? a.noTouches : '';
      card.appendChild(make('p', 'hub-notouch', `Names no files${bare.length > 1 || list(a.changes).length > 1 ? ` (${bare.join(', ')})` : ''}${why ? `: ${why}` : ', so the map cannot show where its work is'}`));
    }

    // what will not apply stops Approve, so it is said before the buttons (rare)
    const problems = list(a.problems);
    if (problems.length) {
      const pdl = make('dl');
      const dd = make('dd');
      const ul = make('ul');
      for (const p of problems) ul.appendChild(make('li', '', String(p)));
      dd.appendChild(ul);
      pdl.append(make('dt', '', 'Will not apply'), dd);
      card.appendChild(pdl);
    }
    // the Changes line and the warnings come after the buttons, so the question, the recommendation and the buttons
    // stay together (step t67); the warnings are folded into one line. An overlap is said at the top, not again here
    const details = () => {
      const dl = make('dl');
      const changes = make('dd');
      const cw = changeWords(a.diff);
      changes.appendChild(cw ? make('span', 'hub-mk', cw) : make('span', 'hub-mk hub-absent', 'no change to the plan'));
      const warnings = make('dd');
      warnings.appendChild(warningsFold(list(a.conflicts).filter((c) => !overlaps.includes(c)), `approval:${a.id}`, payload));
      dl.append(make('dt', '', 'Changes'), changes, make('dt', '', 'Warnings'), warnings);
      return dl;
    };

    const msg = () => { const m = make('p', 'hub-msg', st.error); m.setAttribute('role', 'status'); return m; };
    if (st.noting) {
      const fieldId = 'hub-note-' + a.id;
      const label = make('label', '', 'Your answer, optional');
      label.setAttribute('for', fieldId);
      const field = make('textarea');
      field.id = fieldId;
      field.value = st.note;
      field.setAttribute('aria-label', 'Your answer, optional');
      field.addEventListener('input', () => { st.note = field.value; });
      const acts = make('div', 'hub-acts');
      const confirm = button('Confirm', 'primary', () => send(a, field.value));
      confirm.disabled = st.busy;
      acts.append(confirm, button('Cancel', '', () => { if (st.busy) return; st.noting = false; st.error = ''; draw(true); }));
      if (st.busy) acts.appendChild(make('span', 'hub-note', 'Sending...'));
      card.append(label, field, acts);
      if (st.error) card.appendChild(msg());
      card.appendChild(make('p', 'hub-note', `Approve records a ruling: Decided by ${L.personOf(payload)}, with the date. An empty answer is recorded as "Approved".`));
      card.appendChild(details());
      if (typeof field.focus === 'function') setTimeout(() => { try { field.focus(); } catch { /* gone */ } }, 0);
      return card;
    }
    const acts = make('div', 'hub-acts');
    const approve = button('Approve', 'primary', () => { st.noting = true; st.error = ''; draw(true); });
    approve.disabled = problems.length > 0;
    const reviewSel = { kind: /** @type {const} */ ('approval'), id: a.id, label: String(a.question || a.id) };
    const review = button('Review on map', 'soft', () => H.lib.pressShow(reviewSel));
    H.lib.workButton(review, reviewSel, 'Review on map');
    review.setAttribute('aria-pressed', String(selected));
    const decline = button('Decline', '', async () => {
      if (st.busy) return;
      st.busy = true; st.error = '';
      draw(true);
      const after = followersOf(a.id);
      const r = await H.decline(a.id);
      st.busy = false;
      if (r && r.ok) { ui.delete(a.id); ruled.add(a.id); land = after ? { after } : null; if (selected) H.select(null); }
      else st.error = refusal(r);
      draw(true);
    });
    decline.disabled = st.busy;
    acts.append(approve, review, decline);
    if (st.busy) acts.appendChild(make('span', 'hub-note', 'Sending...'));
    card.appendChild(acts);
    // an approval from a choice that is not picked yet waits for the pick, not for the plan
    if (problems.length) card.appendChild(make('p', 'hub-note', a.fromChoice && problems.length === 1 && /its choice/.test(String(problems[0]))
      ? 'Approve waits until its choice is settled in Choices.'
      : 'Approve waits until these changes apply to the plan as it is now.'));
    if (st.error) card.appendChild(msg());
    card.appendChild(make('p', 'hub-note', `Approve records a ruling: Decided by ${L.personOf(payload)}, with the date.`));
    card.appendChild(details());
    return card;
  }
  // a pull request into main: shown with its review and checks
  // the hub only reads GitHub (stage one has no write access), so a pull request is merged there
  const MERGE_THERE = 'Merge it on GitHub: the hub only reads GitHub.';
  /** @type {Record<string, string>} */
  const REVIEW_MARK = { approved: 'hub-ok', 'changes requested': 'hub-fail', waiting: 'hub-hold', none: 'hub-absent' };
  /** @type {Record<string, string>} */
  const CHECK_MARK = { passing: 'hub-ok', failing: 'hub-fail', pending: 'hub-hold', none: 'hub-absent' };
  /**
   * @param {unknown} word
   * @param {Record<string, string>} table
   */
  const statusMark = (word, table) => make('span', 'hub-mk ' + (Object.prototype.hasOwnProperty.call(table, String(word)) ? table[String(word)] : 'hub-absent'), String(word || 'none'));
  // only an address on GitHub becomes a link
  /** @param {unknown} u */
  const githubUrl = (u) => (typeof u === 'string' && /^https:\/\/github\.com\/[^\s"'<>]+$/.test(u) ? u : null);
  // CodeRabbit's verdict on a pull request into main (step t55): its round, then its latest round's comments by
  // severity, or nothing found, or not yet on the latest commit; the details are on GitHub
  const SEVERITY_WORDS = /** @type {const} */ ([['critical', 'Critical'], ['major', 'Major'], ['minor', 'Minor'], ['trivial', 'Trivial'], ['other', 'other']]);
  /**
   * @param {MergeApproval} a
   * @returns {HTMLElement | null}
   */
  function crLine(a) {
    const cr = a && a.cr;
    if (!cr || !(Number(cr.round) > 0)) return null;
    let what = '';
    if (cr.reviewing) what = `: reviewing ${String(cr.commit || '').slice(0, 7)}`;
    else if (cr.behind) what = ': not yet on the latest commit';
    else if (cr.clean) what = `: nothing found on ${String(cr.commit || '').slice(0, 7)}`;
    else if (cr.counts) {
      const counts = cr.counts;
      const named = SEVERITY_WORDS.filter(([k]) => Number(counts[k]) > 0);
      // only comments that name no severity: plain words
      if (named.length === 1 && named[0][0] === 'other') what = `: ${counts.other} ${counts.other === 1 ? 'comment' : 'comments'}`;
      else if (named.length) what = `: ${named.map(([k, w]) => `${Number(counts[k])} ${w}`).join(', ')}`;
    }
    const line = make('span', 'hub-cr');
    line.appendChild(make('span', '', `CodeRabbit round ${Number(cr.round)}${what}`));
    const url = githubUrl(a.url);
    if (url) {
      line.appendChild(make('span', '', ' · '));
      const link = make('a', '', 'details on GitHub');
      link.setAttribute('href', url);
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener noreferrer');
      line.appendChild(link);
    }
    return line;
  }
  /**
   * @param {MergeApproval} a
   * @param {Payload} payload
   * @returns {HTMLElement}
   */
  function mergeCard(a, payload) {
    const selected = !!(H.selection && H.selection.kind === 'pr' && H.selection.id === a.id);
    const card = make('article', 'hub-appr' + (selected ? ' hub-sel' : ''));
    card.dataset.approval = a.id;
    Object.assign(card.dataset, { hubKind: 'pr', hubId: a.id, hubLabel: String(a.title || a.id) });
    const top = make('div', 'hub-row');
    top.append(make('span', 'hub-mk', 'pull request'), make('span', 'hub-mk', 'into main'));
    const opened = L.dateWords(a.opened, L.timeZoneOf(payload));
    if (opened) top.appendChild(make('span', 'hub-asked', `Opened ${opened}`));
    // the title says which pull request it is at a glance: the repository's own name and the number lead
    const repo = String(a.repo || '');
    const which = `${repo.slice(repo.lastIndexOf('/') + 1)} #${String(a.number)}`;
    card.append(top, make('h3', '', a.title ? `${which}: ${String(a.title)}` : which));
    const steps = list(a.steps).map((id) => L.itemOf(payload && payload.plan, 'step', id)).filter(/** @returns {s is Step} */ (s) => !!s);
    if (steps.length) card.appendChild(make('p', 'hub-what', `For ${steps.length === 1 ? 'step' : 'steps'}: ${steps.map((s) => String(s.title || s.id)).join('; ')}.`));

    // the stack's count sits under the title (and the steps line); its list and note follow the card's actions
    const stack = list(a.stacked);
    if (stack.length) card.appendChild(make('p', 'hub-what', `Stack of ${stack.length}.`));

    const dl = make('dl');
    const review = make('dd'); review.appendChild(statusMark(a.review, REVIEW_MARK));
    const cr = crLine(a);
    if (cr) review.appendChild(cr);
    const checks = make('dd'); checks.appendChild(statusMark(a.checks, CHECK_MARK));
    dl.append(make('dt', '', 'Review'), review, make('dt', '', 'Checks'), checks);
    card.appendChild(dl);

    const acts = make('div', 'hub-acts');
    // Open on GitHub leads: the merge happens there
    const url = githubUrl(a.url);
    if (url) {
      const link = make('a', 'btn primary', 'Open on GitHub');
      link.setAttribute('href', url);
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener noreferrer');
      acts.appendChild(link);
    }
    const prSel = { kind: /** @type {const} */ ('pr'), id: a.id, label: String(a.title || a.id) };
    const review2 = button('Review on map', 'soft', () => H.lib.pressShow(prSel));
    H.lib.workButton(review2, prSel, 'Review on map');
    review2.setAttribute('aria-pressed', String(selected));
    acts.appendChild(review2);
    card.appendChild(acts);
    card.appendChild(make('p', 'hub-note', MERGE_THERE));

    if (stack.length) {
      const ul = make('ul', 'hub-stack');
      for (const c of stack) {
        const li = make('li');
        const title = Array.from(String(c.title || ''));
        const words = `#${String(c.number)} ${title.length > 60 ? title.slice(0, 59).join('') + '\u2026' : title.join('')}`.trim();
        const href = githubUrl(c.url);
        if (href) {
          const link = make('a', 'hub-stack-name', words);
          link.setAttribute('href', href);
          link.setAttribute('target', '_blank');
          link.setAttribute('rel', 'noopener noreferrer');
          li.appendChild(link);
        } else li.appendChild(make('span', 'hub-stack-name', words));
        const open = c.state !== 'merged' && c.state !== 'closed';
        li.appendChild(make('span', 'hub-mk', open && c.draft ? 'draft' : open ? 'open' : String(c.state)));
        if (open) li.append(statusMark(c.review, REVIEW_MARK), statusMark(c.checks, CHECK_MARK));
        ul.appendChild(li);
      }
      card.append(ul, make('p', 'hub-note', `These merge into its stack, not into main. No merge button: once merged all the way into its branch, they reach main with #${String(a.number)}.`));
    }
    return card;
  }

  // kind -> card builder
  /** @type {NonNullable<HubLib['approvalBuilders']>} */
  const BUILDERS = { decision: decisionCard, merge: mergeCard };
  L.approvalBuilders = BUILDERS;
  L.changeWords = changeWords;

  /**
   * @param {DecisionApproval} a
   * @param {string} note
   * @returns {Promise<void>}
   */
  async function send(a, note) {
    const st = stateOf(a.id);
    if (st.busy) return;
    st.busy = true; st.error = ''; st.note = String(note || '');
    draw(true);
    const after = followersOf(a.id);
    const r = await H.approve(a.id, st.note);
    st.busy = false;
    if (!r || !r.ok) { st.error = refusal(r); draw(true); return; }
    ui.delete(a.id);
    ruled.add(a.id);
    land = after ? { after } : null;
    if (offer && offer.timer) clearTimeout(offer.timer);
    offer = null;
    // a ruling with no copy of the plan before it changed nothing, so there is nothing to undo
    const ruling = r.ruling && typeof r.ruling === 'object' ? r.ruling : null;
    if (ruling && typeof ruling.id === 'string' && ruling.before) {
      /** @type {UndoOffer} */
      const mine = { after: (after || []).filter((id) => id !== UNDO), question: String(a.question || ''), ruling: ruling.id, error: '', busy: false, timer: null };
      mine.timer = setTimeout(() => { if (offer === mine) { offer = null; draw(true); } }, UNDO_MS);
      offer = mine;
      if (after) land = { undo: true };
    }
    if (H.selection && H.selection.kind === 'approval' && H.selection.id === a.id) H.select(null);
    draw(true);
  }

  /**
   * @param {Payload | null} payload
   * @returns {HTMLElement}
   */
  function undoCard(payload) {
    const mine = /** @type {UndoOffer} */ (offer); // draw calls this only while there is an offer
    const card = make('article', 'hub-appr');
    card.appendChild(make('h3', '', `Approved: ${mine.question}`));
    card.appendChild(make('p', 'hub-what', `Decided by ${L.personOf(payload)}, ${L.dateWords(payload && payload.today) || 'today'}.`));
    const acts = make('div', 'hub-acts');
    const undo = button('Undo', 'soft', async () => {
      if (mine.busy || offer !== mine) return;
      mine.busy = true; mine.error = '';
      draw(true);
      const r = await H.undo(mine.ruling);
      mine.busy = false;
      if (r && r.ok) { clearTimeout(mine.timer ?? undefined); if (offer === mine) offer = null; }
      else mine.error = refusal(r);
      draw(true);
    });
    undo.disabled = mine.busy;
    acts.append(undo, make('span', 'hub-note', mine.busy ? 'Sending...' : 'Undo for 30 seconds'));
    card.appendChild(acts);
    if (mine.error) { const m = make('p', 'hub-msg', mine.error); m.setAttribute('role', 'status'); card.appendChild(m); }
    return card;
  }

  const UNDO = '\u0000undo'; // the Undo card's place in the order below; no approval has this id

  /**
   * The approvals the column shows, in order.
   * @returns {any[]}
   */
  const shownItems = () => list(H.payload && H.payload.approvals)
    .filter((x) => x && typeof x === 'object' && Object.prototype.hasOwnProperty.call(BUILDERS, x.kind) && !ruled.has(x.id));

  /**
   * The column's cards in order, by id, with UNDO where the Undo card stands: before the first card still shown of
   * those that came after the approved one, or with none, at the end.
   * @param {any[]} items
   * @returns {string[]}
   */
  const orderOf = (items) => {
    const ids = items.map((x) => String(x.id));
    if (!offer) return ids;
    const next = offer.after.find((id) => ids.includes(id));
    ids.splice(next ? ids.indexOf(next) : ids.length, 0, UNDO);
    return ids;
  };

  /**
   * The ids of the cards shown after the approval, in order (UNDO for the Undo card), or null if it is not shown.
   * @param {string} id
   * @returns {string[] | null}
   */
  const followersOf = (id) => {
    const shown = orderOf(shownItems());
    const at = shown.indexOf(id);
    return at < 0 ? null : shown.slice(at + 1);
  };

  // ---------- the column ----------
  /** @type {string | null} */
  let drawn = null;
  /** @param {boolean} force */
  function draw(force) {
    const p = H.payload;
    const all = list(p && p.approvals);
    for (const id of [...ruled]) if (!all.some((a) => a && a.id === id)) ruled.delete(id);
    const items = all.filter((a) => a && typeof a === 'object' && Object.prototype.hasOwnProperty.call(BUILDERS, a.kind) && !ruled.has(a.id));
    // a fresh payload that changes nothing here keeps the column as it is (and a note being typed)
    const key = JSON.stringify([items, p && p.project, p && p.today, H.selection, !!offer]);
    // the banners follow every payload: the plan file's outside edit and problems are not in the key
    if (!force && key === drawn) { drawBanners(); return; }
    drawn = key;
    for (const id of [...ui.keys()]) if (!items.some((a) => a.id === id)) ui.delete(id);
    // items come from p's approvals, so there are none without a payload
    const cards = p ? items.map((a) => (a.kind === 'merge' ? BUILDERS.merge(a, p) : BUILDERS.decision(a, p))) : [];
    const order = orderOf(items);
    if (offer) cards.splice(order.indexOf(UNDO), 0, undoCard(p));
    if (!cards.length) body.replaceChildren(...(emptyLine ? [emptyLine] : []));
    else body.replaceChildren(...cards);
    if (land) {
      const lands = land;
      const next = 'undo' in lands ? UNDO : lands.after.find((id) => order.includes(id));
      const at = next ? order.indexOf(next) : order.length - 1;
      if (at >= 0 && L.landOn) L.landOn(cards, at);
      land = null;
    }
    drawBanners();
  }

  // ---------- banners over the map ----------
  const banners = make('div', 'hub-banners');
  banners.setAttribute('role', 'status');
  (document.getElementById('hub-cockpit') || document.body).appendChild(banners);
  function drawBanners() {
    const p = H.payload;
    /** @type {HTMLElement[]} */
    const out = [];
    const a = L.reviewed(p, H.selection);
    if (a) {
      // a choice's option shown on the map reads as an option, not yet a proposal
      const option = !!H.selection && H.selection.kind === 'option';
      const b = make('section', 'hub-banner');
      b.setAttribute('aria-label', option ? 'Option on the map' : 'Proposal on the map');
      const head = make('div', 'hub-row');
      head.append(make('span', 'hub-mk', option ? 'Option' : 'Proposal'), make('b', '', String(a.question || '')));
      b.appendChild(head);
      /** @type {Partial<Diff>} */
      const d = a.diff || {};
      b.appendChild(make('p', '', `Not decided yet. It adds ${countWords(list(d.added))}, changes ${countWords(list(d.changed))} and removes ${countWords(list(d.removed))}. Its cards on the map are marked Added, Changed, Removed or Conflict.`));
      // its warnings folded into one line, as on its card (step t67)
      if (list(a.conflicts).length) b.appendChild(warningsFold(list(a.conflicts), `banner:${a.id}`, p));
      const acts = make('div', 'hub-acts');
      acts.appendChild(button(option ? 'Close the option' : 'Close the proposal', 'soft', () => H.select(null)));
      b.appendChild(acts);
      out.push(b);
    }
    const outside = p && p.outside && !Array.isArray(p.outside) && typeof p.outside === 'object' ? p.outside : null;
    if (outside && outside.summary) {
      const b = make('section', 'hub-banner hub-warn');
      const since = L.dateWords(outside.since, L.timeZoneOf(p));
      b.appendChild(make('p', '', `The plan file was changed outside a ruling${since ? ' on ' + since : ''}: ${String(outside.summary)}. This stays until a ruling covers it or the change is undone.`));
      out.push(b);
    }
    const problems = list(p && p.problems).filter(Boolean);
    if (problems.length) {
      const b = make('section', 'hub-banner hub-warn');
      b.appendChild(make('p', '', 'The project\'s files have a problem. The page shows the last good plan and the questions it can read:'));
      const ul = make('ul');
      for (const x of problems) ul.appendChild(make('li', '', String(x)));
      b.appendChild(ul);
      out.push(b);
    }
    banners.replaceChildren(...out);
    banners.hidden = out.length === 0;
    placeBanners();
  }
  function placeBanners() {
    const r = L.stageRect();
    if (!r || !(r.width > 0)) return;
    const width = Math.max(0, Math.min(720, r.width - 32));
    banners.style.width = width + 'px';
    banners.style.left = Math.round(r.right - width - 16) + 'px';
    banners.style.top = Math.round(r.top + 12) + 'px';
  }

  H.on('payload', () => draw(false));
  H.on('select', () => draw(false));
  H.on('layout', placeBanners);
  window.addEventListener('resize', placeBanners);
  draw(true);
})();
