// @ts-check
// The plan's goals above the map, for a map page opened through the hub: a band of goal cards in the map column
// (title, progress, "Blocked" when a step is held up), lines drawn over the map from each goal to the cards it
// touches, and the map cards marked (blocked, lit by the selection, or what a reviewed approval changes). A focus
// control at the start of the row (step t51) picks the open goals, the finished ones or all of them; the row shows only
// those (step t52), and a goal picked elsewhere that is not in focus while it is picked.
// It also holds the plan helpers the Goals, Approvals and Details parts share (FloorplanHub.lib), mirroring
// hub/lib/plan.mjs, which a plain page script cannot import. Every word from the payload goes in as text.
(() => {
  /** @typedef {import('../../../../hub/types.js').HubLib} HubLib */
  /** @typedef {import('../../../../hub/types.js').Payload} Payload */
  /** @typedef {import('../../../../hub/types.js').MapView} MapView */
  /** @typedef {import('../../../../hub/types.js').Plan} Plan */
  /** @typedef {import('../../../../hub/types.js').Goal} Goal */
  /** @typedef {import('../../../../hub/types.js').Step} Step */
  /** @typedef {import('../../../../hub/types.js').Ruling} Ruling */
  /** @typedef {import('../../../../hub/types.js').Blocker} Blocker */
  /** @typedef {import('../../../../hub/types.js').Diff} Diff */
  /** @typedef {import('../../../../hub/types.js').DecisionApproval} DecisionApproval */
  /** @typedef {import('../../../../hub/types.js').GoalCard} GoalCard */
  /** @typedef {import('../../../../hub/types.js').StepStatus} StepStatus */
  /** @typedef {import('../../../../hub/types.js').PrStackRef} PrStackRef */
  /** @typedef {import('../../../../hub/types.js').Selection} Selection */
  /** @typedef {Partial<Plan> | null | undefined} PlanIn */
  const hubIn = window.FloorplanHub;
  const scIn = window.Floorplan;
  if (!hubIn || !scIn || !hubIn.slots) return;
  // known to be there from here on, in the functions below too
  const H = hubIn, SC = scIn, slots = hubIn.slots;

  // ---------- the plan as numbers and words (no page needed) ----------
  // the record's statuses and their words on screen; tests/hub-page.test.mjs checks they equal plan.mjs's
  /** @type {HubLib['STATUS_WORDS']} */
  const STATUS_WORDS = {
    'not started': 'To do',
    'in work': 'In progress',
    'in review': 'In review',
    'waiting on you': 'Waiting on you',
    done: 'Done',
  };
  const STATUSES = Object.keys(STATUS_WORDS);
  /** @type {Record<string, string>} */
  const wordOf = STATUS_WORDS;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  /**
   * @template T
   * @param {T[] | null | undefined} v
   * @returns {T[]}
   */
  const list = (v) => (Array.isArray(v) ? v : []);
  /**
   * @param {unknown} o
   * @param {string} k
   * @returns {boolean}
   */
  const has = (o, k) => !!o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);

  // a history value is a status, optionally followed by a note in brackets: "in work (waiting on CI)"
  /**
   * @param {unknown} text
   * @returns {{ status: string, note: string }}
   */
  function parseEntry(text) {
    const s = String(text);
    for (const status of STATUSES) {
      if (s === status) return { status, note: '' };
      if (s.startsWith(status + ' (') && s.endsWith(')')) return { status, note: s.slice(status.length + 2, -1) };
    }
    return { status: s, note: '' };
  }
  /**
   * statusOf(step) -> { status, note, since }: the latest history entry, as hub/lib/plan.mjs reads it.
   * @param {Step | null | undefined} step
   * @returns {StepStatus}
   */
  function statusOf(step) {
    const hist = (step && typeof step.history === 'object' && step.history) || {};
    const dates = Object.keys(hist).sort();
    if (!dates.length) return { status: 'not started', note: '', since: null };
    const entries = dates.map((d) => ({ d, ...parseEntry(hist[d]) }));
    const last = entries[entries.length - 1];
    let since = last.d;
    for (let i = entries.length - 2; i >= 0 && entries[i].status === last.status; i--) since = entries[i].d;
    return { status: last.status, note: last.note, since };
  }
  /** @type {HubLib['statusWord']} */
  const statusWord = (step) => { const s = statusOf(step).status; return has(STATUS_WORDS, s) ? wordOf[s] : s; };
  /**
   * @param {PlanIn} plan
   * @returns {Record<string, import('../../../../hub/types.js').Progress>}
   */
  function progressOf(plan) {
    /** @type {Record<string, import('../../../../hub/types.js').Progress>} */
    const out = Object.create(null); // keyed by goal id
    for (const g of list(plan && plan.goals)) out[g.id] = { done: 0, total: 0 };
    for (const s of list(plan && plan.steps)) {
      const p = has(out, s.goal) ? out[s.goal] : null;
      if (!p) continue;
      p.total++;
      if (statusOf(s).status === 'done') p.done++;
    }
    return out;
  }
  /** @type {HubLib['stepsOf']} */
  const stepsOf = (plan, goalId) => list(plan && plan.steps).filter((s) => s && s.goal === goalId);
  /** @type {HubLib['blockedStepIds']} */
  const blockedStepIds = (payload) => new Set(list(payload && payload.blockers).map((b) => b && b.step).filter(Boolean));
  /**
   * The goals held up: one of their steps has a blocker, or the goal itself was marked blocked by hand.
   * @param {Payload | null} payload
   * @returns {Set<string>}
   */
  function blockedGoalIds(payload) {
    /** @type {Partial<Plan>} */
    const plan = (payload && payload.plan) || {};
    const steps = blockedStepIds(payload);
    /** @type {Set<string>} */
    const out = new Set();
    for (const s of list(plan.steps)) if (s && steps.has(s.id)) out.add(s.goal);
    for (const g of list(plan.goals)) if (g && g.block) out.add(g.id);
    return out;
  }
  /**
   * A draft plan, or the one an approval carries, or null.
   * @param {Plan | DecisionApproval | null | undefined} d
   * @returns {Plan | null}
   */
  const asPlan = (d) => {
    if (!d || typeof d !== 'object') return null;
    if ('goals' in d && Array.isArray(d.goals)) return d;
    if ('draft' in d && d.draft && Array.isArray(d.draft.goals)) return d.draft;
    return null;
  };

  /**
   * goalCards(payload, draft?) -> [{ id, title, done, total, after: { done, total } | null, blocked }]
   * draft: a draft plan (or an approval carrying one); its goals that the plan does not have yet come last.
   * @param {Payload | null} payload
   * @param {Plan | DecisionApproval | null} [draft]
   * @returns {GoalCard[]}
   */
  function goalCards(payload, draft) {
    /** @type {Partial<Plan>} */
    const plan = (payload && payload.plan) || {};
    const next = asPlan(draft);
    const now = progressOf(plan);
    const then = next ? progressOf(next) : null;
    const blocked = blockedGoalIds(payload);
    const goals = list(plan.goals).filter((g) => g && typeof g.id === 'string');
    const known = new Set(goals.map((g) => g.id));
    const extra = next ? list(next.goals).filter((g) => g && typeof g.id === 'string' && !known.has(g.id)) : [];
    return [...goals, ...extra].map((g) => {
      const p = has(now, g.id) ? now[g.id] : { done: 0, total: 0 };
      return {
        id: g.id,
        title: String(g.title || g.id),
        done: p.done,
        total: p.total,
        after: then ? (has(then, g.id) ? { done: then[g.id].done, total: then[g.id].total } : { done: 0, total: 0 }) : null,
        blocked: blocked.has(g.id),
      };
    });
  }

  /**
   * stepChips(step, blockers, payload) -> the status word, plus "Blocked" when any blocker names the step, and "Your
   * pick" while an open choice is about it (a document's decision names the steps it is about): it waits on the
   * owner, as "waiting on you" does, so it is not Blocked.
   * @param {Step} step
   * @param {Blocker[]} blockers
   * @param {Payload | null} [payload]
   * @returns {string[]}
   */
  function stepChips(step, blockers, payload) {
    const out = [statusWord(step)];
    if (list(blockers).some((b) => b && b.step === step.id)) out.push('Blocked');
    if (list(payload && payload.choices).some((c) => c && list(c.about).includes(step.id))) out.push('Your pick');
    if (heldOn(step, payload)) out.push('Held');
    return out;
  }

  /**
   * heldOn(step, payload) -> the open card a held step waits on (step t58), or null: a hold shows only while its
   * approval or choice is open, and never on a done step. It waits on the owner, so it is not Blocked.
   * @param {Step} step
   * @param {Payload | null} [payload]
   * @returns {{ kind: 'approval' | 'choice', id: string, question: string } | null}
   */
  function heldOn(step, payload) {
    const h = step && step.held;
    if (!h || typeof h.on !== 'string' || statusOf(step).status === 'done') return null;
    const a = list(payload && payload.approvals).find((x) => x && x.kind === 'decision' && x.id === h.on);
    if (a) return { kind: 'approval', id: h.on, question: String(/** @type {{ question?: unknown }} */ (a).question || h.on) };
    const c = list(payload && payload.choices).find((x) => x && x.id === h.on);
    if (c) return { kind: 'choice', id: h.on, question: String(c.question || h.on) };
    return null;
  }

  /**
   * The word for a goal as a whole: Blocked, Done, Waiting on you, In progress or To do.
   * @param {Payload | null} payload
   * @param {string} goalId
   * @returns {string}
   */
  function goalStatus(payload, goalId) {
    if (blockedGoalIds(payload).has(goalId)) return 'Blocked';
    const steps = stepsOf(payload && payload.plan, goalId).map((s) => statusOf(s).status);
    if (steps.length && steps.every((s) => s === 'done')) return 'Done';
    if (steps.includes('waiting on you')) return STATUS_WORDS['waiting on you'];
    if (steps.some((s) => s !== 'not started')) return STATUS_WORDS['in work'];
    return STATUS_WORDS['not started'];
  }

  /** The map card id for a reference as the plan writes it, from the hub's payload.mapIds, or null. */
  /** @type {HubLib['cardIdOf']} */
  const cardIdOf = (payload, ref) => {
    const ids = payload && payload.mapIds;
    const id = typeof ref === 'string' && ids && has(ids, ref) ? ids[ref] : null;
    return typeof id === 'string' && id ? id : null;
  };
  // a goal for kind 'goal', else a step (the overloads in HubLib say which)
  const itemOf = /** @type {HubLib['itemOf']} */ (
    (/** @type {PlanIn} */ plan, /** @type {string} */ kind, /** @type {string} */ id) =>
      list(/** @type {Array<Goal | Step> | undefined} */ (plan && plan[kind === 'goal' ? 'goals' : 'steps'])).find((x) => x && x.id === id) || null);
  /**
   * The references the goal or step itself names.
   * @param {PlanIn} plan
   * @param {string} kind
   * @param {string} id
   */
  const ownTouches = (plan, kind, id) => { const it = itemOf(plan, kind, id); return list(it && it.touches); };
  /**
   * The references a goal touches: its own and those of its steps.
   * @type {HubLib['goalTouches']}
   */
  const goalTouches = (plan, goalId) => {
    const g = itemOf(plan, 'goal', goalId);
    return [...new Set([...list(g && g.touches), ...stepsOf(plan, goalId).flatMap((s) => list(s.touches))])];
  };
  /** @type {HubLib['touchesOf']} */
  const touchesOf = (plan, kind, id) => (kind === 'goal' ? goalTouches(plan, id) : ownTouches(plan, kind, id));

  /**
   * cardMarks(payload, selectedApproval?) -> { cardId: ['hub-blocked', ...] }
   * hub-blocked: the cards a blocked goal or a blocked step touches. With an approval under review, also
   * hub-added, hub-changed and hub-removed for what its draft changes, and hub-conflict for its conflicts.
   * With keep, only the blocked work of the goals keep says yes to is marked (the focus, ui/72's page part).
   * @param {Payload | null} payload
   * @param {DecisionApproval | null} [approval]
   * @param {(goalId: string) => boolean} [keep]
   * @returns {Record<string, string[]>}
   */
  function cardMarks(payload, approval, keep) {
    /** @type {Partial<Plan>} */
    const plan = (payload && payload.plan) || {};
    /** @type {Record<string, string[]>} */
    const out = Object.create(null); // keyed by card id
    /**
     * @param {string[]} refs
     * @param {string} cls
     */
    const mark = (refs, cls) => {
      for (const ref of refs) {
        const id = cardIdOf(payload, ref);
        if (!id) continue;
        if (!has(out, id)) out[id] = [];
        if (!out[id].includes(cls)) out[id].push(cls);
      }
    };
    const goals = blockedGoalIds(payload), steps = blockedStepIds(payload);
    // a goal blocked by hand marks what it and its steps touch, so one with no touches of its own still shows;
    // a goal held up by one stuck step marks only its own touches, never its healthy steps' cards
    const kept = (/** @type {string} */ id) => !keep || keep(id);
    for (const g of list(plan.goals)) if (g && goals.has(g.id) && kept(g.id)) mark(g.block ? goalTouches(plan, g.id) : list(g.touches), 'hub-blocked');
    for (const s of list(plan.steps)) if (s && steps.has(s.id) && kept(s.goal)) mark(list(s.touches), 'hub-blocked');
    if (approval && typeof approval === 'object') {
      const draft = asPlan(approval) || plan;
      /** @type {Partial<Diff>} */
      const diff = approval.diff || {};
      for (const x of list(diff.added)) mark(ownTouches(draft, x.kind, x.id), 'hub-added');
      for (const x of list(diff.changed)) mark([...ownTouches(draft, x.kind, x.id), ...ownTouches(plan, x.kind, x.id)], 'hub-changed');
      for (const x of list(diff.removed)) mark(ownTouches(plan, x.kind, x.id), 'hub-removed');
      for (const c of list(approval.conflicts)) {
        for (const id of list(c && c.ids)) {
          const kind = itemOf(draft, 'step', id) || itemOf(plan, 'step', id) ? 'step' : 'goal';
          mark([...new Set([...touchesOf(draft, kind, id), ...touchesOf(plan, kind, id)])], 'hub-conflict');
        }
      }
    }
    return out;
  }

  /**
   * A date as people read it, "4 Dec 2026": a YYYY-MM-DD date as it is, a moment as its date in timeZone.
   * @param {unknown} value
   * @param {string} [timeZone]
   * @returns {string}
   */
  function dateWords(value, timeZone) {
    let ymd = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
    if (!ymd) {
      const t = new Date(/** @type {string} */ (value)); // anything that is not a string is refused just below
      if (typeof value !== 'string' || Number.isNaN(t.getTime())) return '';
      try {
        ymd = new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || undefined, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
      } catch { ymd = t.toISOString().slice(0, 10); }
    }
    const [y, m, d] = ymd.split('-').map(Number);
    return `${d} ${MONTHS[m - 1] || ''} ${y}`;
  }
  /** @type {HubLib['setWords']} */
  const setWords = (step, timeZone, today) => {
    const set = step && step.set;
    const t = set && typeof set.at === 'string' ? new Date(set.at) : null;
    if (!set || !t || Number.isNaN(t.getTime())) return '';
    let clock = '', day = '';
    try {
      clock = t.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone });
      day = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
    } catch { return ''; }
    const who = set.by === 'pr' && set.pr && Number(set.pr.number) > 0 ? `PR #${Number(set.pr.number)}` : 'hand';
    return `set by ${who}${day === today ? '' : ` on ${dateWords(day)}`} at ${clock}`;
  };
  /** "Decided by Todd, 2 Dec 2026": a ruling says who decided it and when. */
  /** @type {HubLib['decidedBy']} */
  const decidedBy = (ruling, timeZone) => {
    const when = dateWords(ruling && ruling.at, timeZone);
    return `Decided by ${String((ruling && ruling.by) || '')}${when ? ', ' + when : ''}`;
  };
  /**
   * The rulings whose changes named the goal (or one of its steps) or the step, oldest first.
   * @param {PlanIn} plan
   * @param {string} kind
   * @param {string} id
   * @returns {Ruling[]}
   */
  function rulingsFor(plan, kind, id) {
    const ids = new Set([id]);
    if (kind === 'goal') for (const s of stepsOf(plan, id)) ids.add(s.id);
    return list(plan && plan.rulings).filter((r) => r && list(r.changes).some((c) => c && ids.has(c.id) && (c.kind === 'goal' || c.kind === 'step')));
  }
  /**
   * The open approvals whose changes name the goal (or one of its steps, or add a step to it) or the step.
   * @param {Payload | null} payload
   * @param {string} kind
   * @param {string} id
   * @returns {DecisionApproval[]}
   */
  function approvalsFor(payload, kind, id) {
    /** @type {Partial<Plan>} */
    const plan = (payload && payload.plan) || {};
    const ids = new Set([id]);
    if (kind === 'goal') for (const s of stepsOf(plan, id)) ids.add(s.id);
    // a merge approval has no changes
    return list(payload && payload.approvals).filter(/** @returns {a is DecisionApproval} */ (a) => !!a && 'changes' in a && list(a.changes).some((c) => c && (ids.has(c.id) || (kind === 'goal' && c.kind === 'step' && c.value && c.value.goal === id))));
  }
  /**
   * The approval being reviewed on the map: the selection, while it is still open. A choice's option shown on the map
   * (kind 'option', id "<choice id>/<index>") is reviewed the same way, as a proposal of its own changes.
   * @type {HubLib['reviewed']}
   */
  const reviewed = (payload, selection) => {
    if (!selection) return null;
    // only a decision is reviewed on the map: its Review button selects kind 'approval'
    if (selection.kind === 'approval') return list(payload && payload.approvals).find(/** @returns {a is DecisionApproval} */ (a) => !!a && a.kind !== 'merge' && a.id === selection.id) || null;
    if (selection.kind !== 'option') return null;
    const m = /^(.+)\/(\d+)$/.exec(String(selection.id));
    const c = m ? list(payload && payload.choices).find((x) => !!x && x.id === m[1]) : null;
    const o = c && m ? list(c.options)[Number(m[2])] : null;
    if (!c || !o) return null;
    return {
      kind: 'decision', id: selection.id, asked: c.asked, by: c.by, question: `"${String(o.name)}" for: ${String(c.question)}`,
      recommendation: o.tradeoff, changes: list(o.changes), draft: o.draft, diff: o.diff, conflicts: list(o.conflicts), problems: list(o.problems),
    };
  };
  /**
   * prStack(payload, id) -> { repo, root, members, steps } | null: the stack a pull request belongs to, from the
   * hub's payload.prs; id is "owner/name#12", for the stack's root or any pull request in it.
   * @param {Payload | null} payload
   * @param {string} id
   * @returns {PrStackRef | null}
   */
  function prStack(payload, id) {
    const m = /^(.+)#(\d+)$/.exec(String(id || ''));
    const prs = payload && payload.prs;
    if (!m || !prs || !has(prs, m[1]) || !prs[m[1]]) return null;
    const n = Number(m[2]);
    const st = list(prs[m[1]].stacks).find((x) => x && list(x.members).includes(n));
    return st ? { repo: m[1], root: st.root, members: list(st.members), steps: list(st.steps) } : null;
  }
  /** The steps that name a pull request of the stack id belongs to. */
  /** @type {HubLib['stepsForPr']} */
  const stepsForPr = (payload, id) => { const st = prStack(payload, id); return st ? st.steps : []; };
  /** @type {HubLib['timeZoneOf']} */
  const timeZoneOf = (payload) => (payload && payload.project && payload.project.timeZone) || 'America/Chicago';
  /**
   * The goals that are finished: they have steps, every one is done, and nothing still holds them: no blocker (a done
   * step can still have one, and a goal can be blocked by hand) and no approval waiting on them. A goal with no steps
   * yet is open.
   * @param {Payload | null} payload
   * @returns {Set<string>}
   */
  function finishedGoalIds(payload) {
    const pr = progressOf(payload && payload.plan);
    const blocked = blockedGoalIds(payload);
    return new Set(Object.keys(pr).filter((id) => pr[id].total > 0 && pr[id].done === pr[id].total
      && !blocked.has(id) && !approvalsFor(payload, 'goal', id).length));
  }
  /** @type {HubLib['personOf']} */
  const personOf = (payload) => (payload && payload.project && typeof payload.project.person === 'string' && payload.project.person) || 'you';

  Object.assign(H.lib, {
    STATUS_WORDS, statusOf, statusWord, progressOf, goalCards, stepChips, heldOn, goalStatus, cardMarks, cardIdOf, goalTouches, touchesOf,
    blockedGoalIds, blockedStepIds, dateWords, setWords, decidedBy, rulingsFor, approvalsFor, reviewed, itemOf, stepsOf, timeZoneOf, personOf,
    prStack, stepsForPr, finishedGoalIds,
  });

  // ---------- small page helpers the hub's parts share ----------
  /** @type {HubLib['make']} */
  const make = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = String(text);
    return el;
  };
  /** A status chip: the word on its tint (Done, Blocked, the waiting words, or To do on raise). */
  /** @type {Record<string, string>} */
  const CHIP = { Done: 'hub-done', Blocked: 'hub-blk', 'In progress': 'hub-wait', 'In review': 'hub-wait', 'Waiting on you': 'hub-wait', 'Your pick': 'hub-wait', Held: 'hub-wait' };
  /** @param {string} word */
  const chip = (word) => make('span', 'hub-st ' + (CHIP[word] || ''), word);
  /** A progress line: the bar and "done/total", or "2/4 -> 2/6" when a draft changes the numbers. */
  /**
   * @param {GoalCard} card
   * @returns {HTMLDivElement}
   */
  function progressLine(card) {
    const line = make('div', 'hub-prog');
    const track = make('span', 'hub-tr');
    const total = Math.max(card.total, card.after ? card.after.total : 0, 1);
    const bar = make('i');
    bar.style.width = `${(100 * card.done) / total}%`;
    track.appendChild(bar);
    if (card.after && card.after.total > card.total) {
      const more = make('i', 'hub-more');
      more.style.width = `${(100 * (card.after.total - card.total)) / total}%`;
      track.appendChild(more);
    }
    const after = card.after;
    const moved = after && (after.done !== card.done || after.total !== card.total);
    line.append(track, make('span', 'hub-num', `${card.done}/${card.total}` + (after && moved ? ` -> ${after.done}/${after.total}` : '')));
    return line;
  }
  /** @type {HubLib['stageRect']} */
  const stageRect = () => { const st = document.getElementById('stage'); return st && typeof st.getBoundingClientRect === 'function' ? st.getBoundingClientRect() : null; };
  Object.assign(H.lib, { make, chip, progressLine, stageRect });

  // ---------- the goal row ----------
  // a card's height in a wrapped row, and the row height from which the cards wrap: two lines of them, a gap and the
  // row's padding
  const CARD_H = 96, WRAP_AT = 2 * CARD_H + 16 + 4;
  const style = make('style');
  style.textContent = `
    .hub-goalrow.hub-has-goals { border: 0; padding: 0; }
    .hub-goals-row { display: flex; gap: 16px; align-items: stretch; width: 100%; height: 100%; overflow-x: auto; overflow-y: hidden; padding: 2px 4px; box-sizing: border-box; scrollbar-width: thin; }
    .hub-goal { flex: none; width: 340px; display: flex; flex-direction: column; justify-content: center; gap: 4px; padding: 10px 16px; overflow: hidden; box-sizing: border-box; text-align: left; background: var(--surface); color: var(--text); border: 1px solid var(--hair-2); border-radius: var(--r-panel); font: inherit; cursor: pointer; }
    .hub-goal:hover { background: var(--raise); }
    .hub-goal:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .hub-goal.hub-sel { outline: 2px solid var(--ring); outline-offset: 2px; }
    .hub-goal.hub-blocked { border: 2px solid var(--blocked); }
    .hub-goal.hub-dim { opacity: .55; }
    .hub-goal.hub-unfollowed { opacity: .4; }
    .hub-goal.hub-followed { border-color: var(--ring); }
    .hub-goal.hub-unfollowed:hover, .hub-goal.hub-unfollowed:focus-visible { opacity: .8; }
    .hub-showall { flex: none; align-self: center; font-size: 15px; padding: 3px 12px; height: 28px; white-space: nowrap; }
    .hub-showall[hidden] { display: none; }
    .hub-showall:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    /* a goal row made taller (ui/71, step t52) with room for two lines of cards or more: the cards wrap and the row
       scrolls down */
    .hub-goalrow.hub-wrap .hub-goals-row { flex-wrap: wrap; align-content: flex-start; overflow-x: hidden; overflow-y: auto; }
    .hub-goalrow.hub-wrap .hub-goal { height: ${CARD_H}px; }
    .hub-goalrow.hub-wrap .hub-fx-set { justify-content: flex-start; }
    .hub-goals-row .hub-none { align-self: center; margin: 0 8px; }
    .hub-goalrow.hub-has-goals { display: flex; gap: 12px; align-items: stretch; }
    .hub-goalrow.hub-has-goals .hub-goals-row { flex: 1; min-width: 0; width: auto; }
    /* a row made taller but short of two lines keeps one line of cards at their height, centred */
    .hub-goalrow.hub-has-goals:not(.hub-wrap) .hub-goals-row { max-height: 120px; align-self: center; }
    .hub-fx-set { flex: none; display: flex; flex-direction: column; justify-content: center; gap: 3px; }
    .hub-fx { font-size: 15px; padding: 3px 12px; height: 28px; justify-content: flex-start; white-space: nowrap; }
    .hub-fx[aria-pressed="true"] { background: var(--focus); border-color: var(--ring); font-weight: 600; }
    .hub-fx:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .hub-goal .hub-gt { font-size: 17px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    /* a row too wide for the map scrolls, and its scrollbar takes height: the card's lines keep theirs (a title
       squashed to nothing otherwise), and anything left over is cut at the card's bottom */
    .hub-goal > * { flex: none; }
    .hub-chips { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
    .hub-prog { display: flex; align-items: center; gap: 10px; font-size: 15px; color: var(--text); }
    .hub-prog .hub-tr { flex: 1; display: flex; height: 8px; border-radius: 999px; background: var(--hair-2); overflow: hidden; }
    .hub-prog .hub-tr i { display: block; height: 100%; background: var(--text); }
    .hub-prog .hub-tr i.hub-more { background: var(--text-3); }
    .hub-prog .hub-num { font-family: var(--mono); font-size: 15px; white-space: nowrap; }
    .hub-st { display: inline-flex; align-items: center; font-size: 14px; font-weight: 500; border-radius: 999px; padding: 3px 11px; white-space: nowrap; background: var(--raise); color: var(--text-2); border: 1px solid var(--hair-2); flex: none; }
    .hub-st.hub-done { background: var(--ok-bg); color: var(--ok-text); border-color: transparent; }
    .hub-st.hub-wait { background: var(--warn-bg); color: var(--warn-text); border-color: transparent; }
    .hub-st.hub-blk { background: var(--blocked-bg); color: var(--blocked); border-color: var(--blocked); font-weight: 600; }
    .hub-st.hub-absent { background: transparent; border-style: dashed; }
    .hub-lines { position: fixed; z-index: 2; pointer-events: none; overflow: hidden; }
    .hub-lines path { fill: none; stroke: var(--text-2); stroke-width: 1.5; }
    .hub-lines path.hub-blocked { stroke: var(--blocked); stroke-width: 2.5; }
    .hub-lines path.hub-sel { stroke: var(--ring); stroke-width: 2.5; }
    /* map cards: a 2px edge with its word, never a colour alone */
    .card.hub-blocked { box-shadow: inset 0 0 0 2px var(--blocked), var(--shadow-card) !important; }
    .card.hub-blocked::after { content: "Blocked"; position: absolute; right: 10px; bottom: 10px; padding: 2px 10px; border-radius: 999px; background: var(--blocked); color: var(--on-blocked); font-size: 14px; font-weight: 600; }
    .card.hub-lit { outline: 2px solid var(--ring); outline-offset: 3px; }
    .card.hub-added, .card.hub-changed, .card.hub-removed { outline: 2px dashed var(--ring); outline-offset: 3px; }
    .card.hub-conflict { outline: 2px solid var(--sev-medium); outline-offset: 3px; }
    .card.hub-added::before, .card.hub-changed::before, .card.hub-removed::before, .card.hub-conflict::before { position: absolute; right: 10px; top: 10px; z-index: 1; padding: 2px 10px; border-radius: 999px; font-family: var(--mono); font-size: 14px; background: var(--raise); color: var(--text); border: 1px solid var(--hair-2); }
    .card.hub-added::before { content: "Added"; }
    .card.hub-changed::before { content: "Changed"; }
    .card.hub-removed::before { content: "Removed"; }
    .card.hub-conflict::before { content: "Conflict"; background: var(--warn-bg); color: var(--warn-text); border-color: transparent; }`;
  document.head.appendChild(style);

  const row = slots.goalRow;
  const emptyLine = row.children && row.children[0]; // the layout's line for a plan with no goals
  const scroller = make('div', 'hub-goals-row');
  scroller.setAttribute('role', 'list');
  scroller.setAttribute('aria-label', 'Goals');
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'hub-lines');
  svg.setAttribute('aria-hidden', 'true');
  (document.getElementById('hub-cockpit') || document.body).appendChild(svg);
  /** @type {Array<{ id: string, el: HTMLButtonElement, blocked: boolean, absent: HTMLSpanElement }>} */
  let cardEls = []; // [{ id, el, blocked, chips, absent }]

  // ---------- the focus: which goals the row shows, and which come first in Goals ----------
  /** @typedef {'open' | 'finished' | 'all'} Focus */
  /** @type {Focus[]} */
  const FOCI = ['open', 'finished', 'all'];
  const FOCUS_WORDS = { open: 'Open', finished: 'Finished', all: 'All' };
  /** the focus Settings saved (the page opens on it), and the one chosen on this page, which then stays */
  /** @type {Focus} */
  let focusSaved = 'open';
  /** @type {Focus | null} */
  let focusMine = null;
  /** @returns {Focus} */
  const focusNow = () => focusMine || focusSaved;
  /** @param {Payload | null} p */
  const learnFocus = (p) => {
    const f = p && p.preferences ? p.preferences.focus : undefined;
    focusSaved = FOCI.find((x) => x === f) || 'open';
  };
  // the finished goals, worked out once for each payload: inFocus runs for every card on every redraw of the lines,
  // while the map pans too (each payload from the hub is a new object)
  /** @type {{ payload: Payload | null, ids: Set<string> } | null} */
  let finished = null;
  const finishedNow = () => {
    if (!finished || finished.payload !== H.payload) finished = { payload: H.payload, ids: finishedGoalIds(H.payload) };
    return finished.ids;
  };
  /** @param {string} goalId */
  const inFocus = (goalId) => {
    const f = focusNow();
    if (f === 'all') return true;
    const done = finishedNow().has(goalId);
    return f === 'finished' ? done : !done;
  };
  /** @param {Focus} f */
  const setFocus = (f) => {
    focusMine = f;
    drawRow(); markMap();
    H.emit('focus', f);
  };
  Object.assign(H.lib, { focus: focusNow, inFocus });
  const fxSet = make('div', 'hub-fx-set');
  fxSet.setAttribute('role', 'group');
  fxSet.setAttribute('aria-label', 'Focus');
  /** @param {GoalCard[]} cards */
  function drawFocus(cards) {
    const done = finishedNow();
    const n = { open: cards.filter((c) => !done.has(c.id)).length, finished: cards.filter((c) => done.has(c.id)).length, all: cards.length };
    const was = /** @type {HTMLElement | null} */ (document.activeElement);
    const keep = was && fxSet.contains(was) ? was.getAttribute('data-focus') : null;
    fxSet.replaceChildren(...FOCI.map((f) => {
      const b = make('button', 'btn soft hub-fx', `${FOCUS_WORDS[f]} ${n[f]}`);
      b.type = 'button';
      b.setAttribute('data-focus', f);
      b.setAttribute('aria-pressed', String(focusNow() === f));
      b.title = f === 'open' ? 'Show the goals still open' : f === 'finished' ? 'Show the finished goals' : 'Show every goal, in the plan\'s order';
      b.addEventListener('click', () => setFocus(f));
      return b;
    }));
    if (keep) { const again = fxSet.children[FOCI.indexOf(/** @type {Focus} */ (keep))]; if (again) /** @type {HTMLElement} */ (again).focus(); }
  }

  /**
   * The goals the selection is about: a goal, a step's goal, or the goals of the steps a pull request is for.
   * @returns {Set<string>}
   */
  const pickedGoals = () => {
    const sel = H.selection, p = H.payload;
    /** @type {Set<string>} */
    const out = new Set();
    if (!sel) return out;
    if (sel.kind === 'goal') out.add(sel.id);
    const steps = sel.kind === 'step' ? [sel.id] : sel.kind === 'pr' ? stepsForPr(p, sel.id) : [];
    for (const id of steps) { const s = itemOf(p && p.plan, 'step', id); if (s) out.add(s.goal); }
    return out;
  };

  // ---------- the goals you follow (step t68): a click on a goal card follows it, a second lets it go ----------
  // while any is followed only the followed goals draw lines and mark the map; a pick (a goal, a step's goal, a pull
  // request's goals) counts as followed while it lasts. Kept for the tab, per project, so a reload keeps them
  const FOLLOW_KEY = 'floorplan-hub-follow:' + String((window.FLOORPLAN_HUB && window.FLOORPLAN_HUB.project) || '');
  /** @type {Set<string>} */
  const followed = (() => {
    try {
      const v = JSON.parse(window.sessionStorage.getItem(FOLLOW_KEY) || '[]');
      return new Set(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
    } catch { return new Set(); }
  })();
  const saveFollowed = () => { try { window.sessionStorage.setItem(FOLLOW_KEY, JSON.stringify([...followed])); } catch { /* storage is off: kept for this visit */ } };
  /** @returns {Set<string>} the goals followed now: the ones clicked, and the pick's */
  const followedGoals = () => new Set([...followed, ...pickedGoals()]);
  H.lib.followedGoals = followedGoals;
  const showAllBtn = make('button', 'btn soft hub-showall', 'Show all');
  showAllBtn.type = 'button';
  showAllBtn.title = 'Stop following the goals you picked: every goal draws its lines again';
  showAllBtn.addEventListener('click', () => {
    followed.clear();
    saveFollowed();
    const sel = H.selection;
    const had = document.activeElement === showAllBtn;
    if (sel && (sel.kind === 'goal' || sel.kind === 'step' || sel.kind === 'pr')) H.select(null);
    else { drawRow(); markMap(); }
    // Show all is hidden now: the focus goes to the first card
    if (had && cardEls[0]) /** @type {HTMLElement} */ (cardEls[0].el).focus();
  });

  /**
   * draftGoals(plan, draft) -> the goals a proposal changes: a goal whose own entry differs, or one a changed step
   * belongs to (before or after the change); a goal only the draft has counts too.
   * @param {Partial<Plan>} plan
   * @param {Partial<Plan> | null} draft
   * @returns {Set<string>}
   */
  const draftGoals = (plan, draft) => {
    /** @type {Set<string>} */
    const out = new Set();
    if (!draft) return out;
    /** @param {any[] | null | undefined} xs @returns {Map<string, any>} */
    const byId = (xs) => new Map(list(xs).filter((x) => !!x && typeof x.id === 'string').map((x) => [x.id, x]));
    /** @param {Map<string, any>} a @param {Map<string, any>} b @param {(id: string, x: any, y: any) => void} fn */
    const differ = (a, b, fn) => { for (const id of new Set([...a.keys(), ...b.keys()])) if (JSON.stringify(a.get(id)) !== JSON.stringify(b.get(id))) fn(id, a.get(id), b.get(id)); };
    differ(byId(plan.goals), byId(draft.goals), (id) => out.add(id));
    differ(byId(plan.steps), byId(draft.steps), (_id, x, y) => { for (const s of [x, y]) if (s && typeof s.goal === 'string') out.add(s.goal); });
    return out;
  };
  /**
   * The goals whose cards stay on the row whatever the focus: the picked ones, and while a proposal is reviewed on
   * the map, the goals it changes.
   * @param {Set<string>} picked
   * @returns {Set<string>}
   */
  const keptGoals = (picked) => {
    const p = H.payload;
    const review = reviewed(p, H.selection);
    return new Set([...picked, ...draftGoals((p && p.plan) || {}, review ? asPlan(review.draft) : null)]);
  };

  function drawRow() {
    const p = H.payload;
    const draft = reviewed(p, H.selection);
    const cards = p ? goalCards(p, draft && draft.draft) : [];
    row.classList.toggle('hub-has-goals', cards.length > 0);
    if (!cards.length) {
      cardEls = [];
      svg.replaceChildren();
      if (emptyLine) row.replaceChildren(emptyLine);
      return;
    }
    const picked = pickedGoals();
    // a followed goal the plan no longer has is let go of
    let pruned = false;
    for (const id of [...followed]) if (!cards.some((c) => c.id === id)) { followed.delete(id); pruned = true; }
    if (pruned) saveFollowed();
    const fol = followedGoals();
    const following = fol.size > 0;
    // a card pressed from the keyboard keeps the focus through the redraw
    const was = document.activeElement;
    const focusGoal = was && cardEls.some((c) => c.el === was) ? /** @type {HTMLElement} */ (was).dataset.goal : null;
    drawFocus(cards);
    // only the goals in focus, in the plan's order (step t52): the control's counts say what the other focus holds;
    // a goal picked elsewhere, or changed by a proposal reviewed on the map, that is not in focus has its card at
    // the end meanwhile, with its lines
    const kept = keptGoals(fol);
    const shown = [...cards.filter((c) => inFocus(c.id)), ...cards.filter((c) => !inFocus(c.id) && kept.has(c.id))];
    cardEls = shown.map((c) => {
      const el = make('button', 'hub-goal');
      el.type = 'button';
      el.setAttribute('role', 'listitem');
      el.dataset.goal = c.id;
      // Stage for Claude Code on a right-click (ui/77)
      Object.assign(el.dataset, { hubKind: 'goal', hubId: c.id, hubLabel: c.title });
      el.classList.toggle('hub-blocked', c.blocked);
      el.classList.toggle('hub-sel', picked.has(c.id));
      // a reviewed proposal's goals keep their lines, so they are not dimmed either
      el.classList.toggle('hub-unfollowed', following && !kept.has(c.id));
      el.classList.toggle('hub-followed', fol.has(c.id));
      el.setAttribute('aria-pressed', String(fol.has(c.id)));
      const chips = make('div', 'hub-chips');
      chips.appendChild(chip(c.blocked ? 'Blocked' : goalStatus(p, c.id)));
      const absent = make('span', 'hub-st hub-absent', 'Not on this board');
      absent.hidden = true;
      chips.appendChild(absent);
      el.append(make('span', 'hub-gt', c.title), progressLine(c), chips);
      el.title = c.title;
      el.addEventListener('click', () => {
        // a followed goal is let go of, and a pick that follows it is cleared (a goal whose step is picked clears, as
        // it always has); any other is followed and picked, so Details shows it and the map goes to it
        if (followedGoals().has(c.id)) {
          followed.delete(c.id);
          saveFollowed();
          if (pickedGoals().has(c.id)) H.select(null);
          else { drawRow(); markMap(); }
        } else {
          followed.add(c.id);
          saveFollowed();
          H.lib.pressShow({ kind: 'goal', id: c.id, label: c.title }, { button: false });
        }
      });
      return { id: c.id, el, blocked: c.blocked, absent };
    });
    const kids = cardEls.map((c) => /** @type {HTMLElement} */ (c.el));
    // with nothing in focus the row says so, beside the control that switches back (and before any card a pick or a
    // reviewed proposal keeps)
    if (!cards.some((c) => inFocus(c.id))) kids.unshift(make('p', 'hub-empty hub-none', focusNow() === 'finished' ? 'No finished goals yet.' : 'No open goals.'));
    scroller.replaceChildren(...kids);
    // Show all sits between the focus control and the cards, outside the cards that scroll, while any goal is followed
    showAllBtn.hidden = !following;
    if (scroller.parentNode !== row || fxSet.parentNode !== row || showAllBtn.parentNode !== row) row.replaceChildren(fxSet, showAllBtn, scroller);
    if (focusGoal) { const again = cardEls.find((c) => c.id === focusGoal); if (again) /** @type {HTMLElement} */ (again.el).focus(); }
    drawLines();
  }

  // the lines: from the bottom of each goal card to the top of each card it touches on this board (or the card
  // on this board that holds it). A goal with nothing on this board is dimmed and says so.
  function drawLines() {
    const p = H.payload;
    const stage = stageRect();
    const band = typeof row.getBoundingClientRect === 'function' ? row.getBoundingClientRect() : null;
    // a row with room for two lines of cards wraps them; the class goes on before the cards are measured
    const wrap = !!band && band.height >= WRAP_AT;
    if (row.classList.contains('hub-wrap') !== wrap) row.classList.toggle('hub-wrap', wrap);
    const box = stage && band && stage.width > 0 && band.width > 0
      ? { left: stage.left, top: band.top, width: stage.width, height: Math.max(0, stage.bottom - band.top) } : null;
    if (box) {
      svg.style.left = box.left + 'px'; svg.style.top = box.top + 'px';
      svg.style.width = box.width + 'px'; svg.style.height = box.height + 'px';
      svg.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`);
    }
    // while a proposal is reviewed its goals' lines come from its draft, so a goal only it adds has its lines too
    const review = reviewed(p, H.selection);
    /** @type {Partial<Plan>} */
    const plan = (review && asPlan(review)) || (p && p.plan) || {};
    const picked = pickedGoals();
    const fol = followedGoals();
    const following = fol.size > 0;
    const kept = keptGoals(fol);
    /** @type {SVGPathElement[]} */
    const paths = [];
    for (const c of cardEls) {
      const seen = new Set();
      /** @type {DOMRect[]} */
      const targets = [];
      for (const ref of goalTouches(plan, c.id)) {
        const id = cardIdOf(p, ref);
        const r = id && typeof SC.cardRect === 'function' ? SC.cardRect(id) : null;
        if (!r || !(r.width > 0)) continue;
        const key = [r.left, r.top, r.width, r.height].map(Math.round).join(',');
        if (seen.has(key)) continue;
        seen.add(key);
        targets.push(r);
      }
      c.el.classList.toggle('hub-dim', targets.length === 0);
      c.absent.hidden = targets.length > 0;
      // only the goals in focus draw their lines, and a picked or reviewed one wherever it is
      if (!box || !targets.length || (!inFocus(c.id) && !kept.has(c.id))) continue;
      // while goals are followed, only theirs draw (and a reviewed proposal's)
      if (following && !kept.has(c.id)) continue;
      const g = c.el.getBoundingClientRect();
      // in a wrapped row each line starts at its own card's bottom (one from an upper card crosses the cards under it,
      // so it never seems to leave them); a card scrolled out of sight draws nothing, unless it is picked or a
      // reviewed proposal changes it: then its lines start at the row's edge where the card went
      const out = wrap && band && g.height > 0 && (g.bottom <= band.top || g.top >= band.bottom);
      if (out && !kept.has(c.id)) continue;
      const from = wrap && band ? Math.min(Math.max(g.bottom, band.top), band.bottom) : g.bottom;
      const x0 = g.left + g.width / 2 - box.left, y0 = from - box.top;
      for (const r of targets) {
        const x1 = r.left + r.width / 2 - box.left, y1 = r.top - box.top;
        const bend = Math.max(40, Math.abs(y1 - y0) / 2);
        const path = document.createElementNS(NS, 'path');
        path.setAttribute('d', `M${x0.toFixed(1)} ${y0.toFixed(1)} C${x0.toFixed(1)} ${(y0 + bend).toFixed(1)}, ${x1.toFixed(1)} ${(y1 - bend).toFixed(1)}, ${x1.toFixed(1)} ${y1.toFixed(1)}`);
        // a followed goal's lines are the ring colour, a blocked one's too, so the goals you follow read as one
        if (following && fol.has(c.id)) path.setAttribute('class', 'hub-sel');
        else if (c.blocked) path.setAttribute('class', 'hub-blocked');
        else if (picked.has(c.id)) path.setAttribute('class', 'hub-sel');
        paths.push(path);
      }
    }
    svg.replaceChildren(...paths);
  }

  // the map cards' marks: blocked, what a reviewed approval changes, and the selection lit; each mark also goes on
  // the cards that hold the item, so a board that shows only the outer card still shows it
  function markMap() {
    const p = H.payload;
    if (!p || typeof SC.markCards !== 'function') return;
    // the goals followed narrow the focus: only their blocked work is marked
    const fol = followedGoals();
    // while goals are followed, theirs are marked whatever the focus (a followed goal out of focus keeps its card)
    const marks = cardMarks(p, reviewed(p, H.selection), (id) => (fol.size ? fol.has(id) : inFocus(id)));
    const sel = H.selection;
    if (sel && (sel.kind === 'goal' || sel.kind === 'step' || sel.kind === 'pr')) {
      for (const id of selectionCards(p, sel)) {
        if (!has(marks, id)) marks[id] = [];
        if (!marks[id].includes('hub-lit')) marks[id].push('hub-lit');
      }
    }
    if (typeof SC.parentOf === 'function') {
      for (const [id, classes] of Object.entries(marks)) {
        let up = SC.parentOf(id);
        for (let i = 0; up && up !== 'root' && i < 64; i++, up = SC.parentOf(up)) {
          if (!has(marks, up)) marks[up] = [];
          for (const c of classes) if (!marks[up].includes(c)) marks[up].push(c);
        }
      }
    }
    SC.markCards(marks);
  }

  /**
   * The selection's own cards on the map: what a goal's, step's or pull request's steps touch (a pull request lights
   * the cards of the steps that name it), or what a reviewed approval or choice option adds, changes, removes or
   * conflicts with.
   * @param {Payload | null} p
   * @param {Selection | null} sel
   * @returns {string[]}
   */
  function selectionCards(p, sel) {
    if (!p || !sel) return [];
    if (sel.kind === 'goal' || sel.kind === 'step' || sel.kind === 'pr') {
      const refs = sel.kind === 'pr' ? [...new Set(stepsForPr(p, sel.id).flatMap((id) => touchesOf(p.plan, 'step', id)))] : touchesOf(p.plan, sel.kind, sel.id);
      return [...new Set(refs.map((r) => cardIdOf(p, r)).filter(/** @returns {id is string} */ (id) => !!id))];
    }
    const a = reviewed(p, sel);
    if (!a) return [];
    const m = cardMarks(p, a);
    return Object.keys(m).filter((id) => m[id].some((c) => c !== 'hub-blocked'));
  }

  // ---- the map goes to the work (t47): a selection opens the board holding its cards and fits them, clearing puts
  // the map back (unless you moved it since), and after a pan a Review on map button moves it back to the work ----
  // false: a selection only lights its cards, and the buttons still move the map (t49's setting sets it)
  H.lib.follow = true;
  /** @type {MapView | null} the view before a selection first moved the map */
  let before = null;
  /** @type {MapView | null} the view the hub left the map in */
  let placed = null;
  /** the selection the map was last taken to, as kind:id */
  let placedFor = '';
  /** the move under way, if any, by its number */
  let move = 0;
  let moving = false;
  let movingFor = ''; // the selection the move under way is for
  const keyOf = (/** @type {Selection | null} */ s) => (s ? `${s.kind}:${s.id}` : '');
  const canMove = () => typeof SC.showCards === 'function' && typeof SC.mapView === 'function';
  /** @param {MapView | null} a @param {MapView | null} b */
  const sameView = (a, b) => !!a && !!b && a.container === b.container
    && Math.abs(a.t.x - b.t.x) < 0.5 && Math.abs(a.t.y - b.t.y) < 0.5 && Math.abs(a.t.k - b.t.k) < 1e-3;
  /** Whether the map moved (you panned, zoomed, opened a level, or the window changed) since the hub placed it. */
  const movedSince = () => {
    if (moving || !placed || !canMove() || !SC.mapView) return false;
    const now = SC.mapView();
    // a board you opened that is still being drawn counts too
    return !sameView(now, placed) || (typeof now.to === 'string' && now.to !== placed.container);
  };
  /** Whether the map was moved away from the work of the item selected now. */
  const awayFromWork = () => placedFor === keyOf(H.selection) && !!placedFor && movedSince();
  /** @type {Array<{ btn: HTMLButtonElement, sel: Selection, word: string }>} */
  let workButtons = [];
  const isSel = (/** @type {Selection} */ s) => keyOf(H.selection) === keyOf(s);
  /** @param {{ btn: HTMLButtonElement, sel: Selection, word: string }} b @param {boolean} away */
  const label = (b, away) => { const want = isSel(b.sel) && away ? 'Back to the work' : b.word; if (b.btn.textContent !== want) b.btn.textContent = want; };
  // run after a column is drawn, never as a button registers: its card is not on the page yet then
  const prune = () => { workButtons = workButtons.filter((b) => b.btn.isConnected !== false).slice(-1000); };
  const labelButtons = () => { prune(); const away = awayFromWork(); for (const b of workButtons) label(b, away); };
  /** @type {MapView | null} where the map is being put back to, until it gets there */
  let backTo = null;
  /** Puts the map back where it was before the hub first moved it, and forgets the move. */
  const putBack = () => {
    if (before && SC.restoreView) {
      const target = before;
      backTo = target;
      // landed or dropped (your own navigation overtook it), it is no longer where the map is going
      const done = () => { if (backTo === target) backTo = null; };
      SC.restoreView(target, { after: done, dropped: done });
    }
    before = null; placed = null; placedFor = '';
  };
  /** Takes the map to the selection's cards; false when none is on the map. */
  function toWork() {
    const ids = selectionCards(H.payload, H.selection);
    if (!ids.length || !canMove() || !SC.showCards || !SC.mapView) return false;
    // a pick made while the map is still being put back keeps where it was going back to, as long as the map is still
    // headed there: once you opened another board, where you are is what counts
    const now = SC.mapView();
    const was = backTo && (typeof now.to !== 'string' || now.to === backTo.container) ? backTo : now;
    const n = ++move, key = keyOf(H.selection), wasMoving = moving, wasFor = movingFor;
    let landed = false;
    moving = true; movingFor = key;
    // the map finished the move: it is at the hub's fit now
    const land = () => {
      if (n !== move || landed) return;
      landed = true; moving = false;
      if (!H.selection) { putBack(); labelButtons(); return; } // cleared while it moved
      placed = SC.mapView ? SC.mapView() : null; placedFor = key;
      labelButtons();
    };
    // the map dropped the move (a newer render, yours, overtook it): where the map is now is yours, so a pick
    // cleared meanwhile puts nothing back
    const drop = () => {
      if (n !== move || landed) return;
      landed = true; moving = false;
      if (!H.selection) { before = null; placed = null; placedFor = ''; }
      labelButtons();
    };
    if (!SC.showCards(ids, { after: land, dropped: drop })) { move = n - 1; moving = wasMoving; movingFor = wasFor; return false; }
    if (!before) before = was;
    backTo = null;
    // a map that says neither (it should always say one) is taken to have dropped it
    setTimeout(drop, 10000);
    return true;
  }
  H.lib.selectionCards = selectionCards;
  H.lib.awayFromWork = awayFromWork;
  /**
   * A Review on map or Show on map press, or a click on a goal: selects sel (and moves the map, for a button, even
   * with follow off); when sel is selected, takes the map back to the work if you moved it, and otherwise clears.
   */
  H.lib.pressShow = (sel, { button = true } = {}) => {
    if (isSel(sel)) {
      // a button for an item picked another way while the map stays (follow off) takes the map to it first
      const notThere = button && !H.lib.follow && placedFor !== keyOf(sel) && !(moving && movingFor === keyOf(sel));
      if (!((notThere || awayFromWork()) && toWork())) H.select(null);
    } else {
      H.select(sel);
      if (button && !H.lib.follow) toWork();
    }
  };
  /** Keeps a button's label in step: "Back to the work" while its item is selected and you moved the map. */
  H.lib.workButton = (btn, sel, word) => { const b = { btn, sel, word }; workButtons.push(b); btn.textContent = word; label(b, awayFromWork()); };
  const follow = () => {
    if (!H.selection) {
      if (moving) return; // the move's landing puts the map back
      if (before && placed && !movedSince()) putBack();
      before = null; placed = null; placedFor = '';
    } else if (H.lib.follow) toWork();
  };

  /** @type {number | null} */
  let frame = null;
  const soon = () => { if (frame === null) frame = window.requestAnimationFrame(() => { frame = null; drawLines(); }); };
  // after every column has drawn its buttons for the payload
  H.on('payload', (/** @type {Payload | null} */ p) => { learnFocus(p); drawRow(); markMap(); setTimeout(labelButtons, 0); });
  H.on('select', () => { drawRow(); markMap(); follow(); labelButtons(); });
  H.on('layout', soon);
  SC.on('render', () => { soon(); labelButtons(); });
  SC.on('transform', () => { soon(); labelButtons(); });
  window.addEventListener('resize', soon);
  scroller.addEventListener('scroll', soon);
  if (H.payload) { learnFocus(H.payload); drawRow(); markMap(); }
})();
