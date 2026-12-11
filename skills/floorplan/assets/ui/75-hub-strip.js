// @ts-check
// The strip under the map, for a map page opened through the hub: days across (the two weeks ending today unless
// the person picks another range: 1, 2 or 4 weeks ending today, or any first and last day), one lane per
// repository with a bar per stack of pull requests (from its first one's opening to its last one's merge or close,
// or to today while one is open; Blocked from the day a step it is for got stuck), and a lane of dots for the
// rulings and reports. The hub works out the days, bars and rulings (hub/lib/computed.mjs): the payload brings the
// default two weeks, and any other range comes from the hub's strip route, asked again after each payload. "Today"
// is always the payload's, never this computer's clock. The choice is kept per project in the page's storage.
// Clicking a bar selects its pull request, which lights its steps, their cards on the map and its merge card; with
// anything selected, the bars it has nothing to do with are dimmed. When GitHub cannot be read the strip says why,
// in words, and keeps the last bars it had. Every word from the payload goes in as text.
(() => {
  /** @typedef {import('../../../../hub/types.js').Payload} Payload */
  /** @typedef {import('../../../../hub/types.js').Plan} Plan */
  /** @typedef {import('../../../../hub/types.js').Selection} Selection */
  /** @typedef {import('../../../../hub/types.js').Strip} Strip */
  /** @typedef {import('../../../../hub/types.js').StripAnswer} StripAnswer */
  /** @typedef {import('../../../../hub/types.js').StripBar} StripBar */
  /** @typedef {import('../../../../hub/types.js').StripEvent} StripEvent */
  /** @typedef {import('../../../../hub/types.js').RepoPrs} RepoPrs */
  /** @typedef {import('../../../../hub/types.js').PrItem} PrItem */
  /**
   * The range the person chose, kept in the page's storage: a preset (ends on the payload's today) or two days.
   * @typedef {{ preset: number, from?: undefined, to?: undefined } | { preset?: undefined, from: string, to: string }} Choice
   */
  const hubIn = window.FloorplanHub;
  const SC = window.Floorplan;
  const HUB = window.FLOORPLAN_HUB;
  if (!hubIn || !SC || !HUB || !hubIn.slots || !hubIn.slots.strip || !hubIn.lib.make) return;
  // known to be there from here on, in the functions below too
  const H = hubIn, band = hubIn.slots.strip;
  const L = H.lib;
  const { make } = L;
  /**
   * @template T
   * @param {T[] | null | undefined} v
   * @returns {T[]}
   */
  const list = (v) => (Array.isArray(v) ? v : []);
  /**
   * @param {unknown} o
   * @param {unknown} k
   * @returns {boolean}
   */
  const has = (o, k) => !!o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, /** @type {PropertyKey} */ (k));
  const DAY = 86400000;
  const MAX_DAYS = 182; // the hub's rule: a range is 1 to 182 days
  const DEFAULT = 14;
  // [days, button, title]
  /** @type {Array<[number, string, string]>} */
  const PRESETS = [[7, '1 week', 'Last week'], [14, '2 weeks', 'Last two weeks'], [28, '4 weeks', 'Last four weeks']];
  const KEY = 'floorplan-hub:strip:' + HUB.project;
  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  /** @param {string} d */
  const at = (d) => Date.parse(d + 'T00:00:00Z');
  /**
   * @param {unknown} d
   * @returns {d is string}
   */
  const isDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(at(d)) && new Date(at(d)).toISOString().slice(0, 10) === d;
  /**
   * @param {string} d
   * @param {number} n
   */
  const addDays = (d, n) => new Date(at(d) + n * DAY).toISOString().slice(0, 10);
  /**
   * @param {string} first
   * @param {string} d
   */
  const daysFrom = (first, d) => Math.round((at(d) - at(first)) / DAY);
  /** @param {unknown} days */
  const preset = (days) => PRESETS.find(([n]) => n === days) || null;

  // ---------- the range ----------
  /**
   * What is wrong with a range, in plain words, or '' (the hub's rules, said with dates as people read them).
   * @param {unknown} from
   * @param {unknown} to
   * @param {unknown} today
   * @returns {string}
   */
  function rangeWhy(from, to, today) {
    if (!from || !to) return 'Choose a first day and a last day.';
    if (!isDate(from) || !isDate(to)) return 'Each day must be a date, such as 2026-12-04.';
    if (from > to) return 'The first day comes after the last day.';
    if (isDate(today) && to > today) return `The last day is after today, ${L.dateWords(today)}.`;
    const n = daysFrom(from, to) + 1;
    if (n > MAX_DAYS) return `A range can be at most ${MAX_DAYS} days; this one is ${n} days.`;
    return '';
  }
  // the choice: { preset: 7|14|28 } (ends on the payload's today, whatever day it was chosen) or { from, to }
  /** @returns {Choice} */
  function loadChoice() {
    /** @type {{ preset?: unknown, from?: unknown, to?: unknown } | null} */
    let saved = null;
    try { saved = JSON.parse(window.localStorage.getItem(KEY) || 'null'); } catch { saved = null; }
    const chosen = saved && typeof saved === 'object' ? preset(saved.preset) : null;
    if (chosen) return { preset: chosen[0] };
    if (saved && typeof saved === 'object' && typeof saved.from === 'string' && typeof saved.to === 'string' && !rangeWhy(saved.from, saved.to, null)) return { from: saved.from, to: saved.to };
    return { preset: DEFAULT };
  }
  const saveChoice = () => { try { window.localStorage.setItem(KEY, JSON.stringify(choice)); } catch { /* storage is off: kept for this visit */ } };
  /**
   * The range the choice means today: { from, to, title, custom }. A custom range that no longer holds is the default.
   * @param {Choice} c
   * @param {string} today
   * @returns {{ from: string, to: string, title: string, custom: boolean }}
   */
  function rangeOf(c, today) {
    if (c.preset === undefined && !rangeWhy(c.from, c.to, today)) return { from: c.from, to: c.to, title: `${L.dateWords(c.from)} to ${L.dateWords(c.to)}`, custom: true };
    const [days, , title] = /** @type {[number, string, string]} */ (preset(c.preset) || preset(DEFAULT)); // DEFAULT is a preset
    return { from: addDays(today, -(days - 1)), to: today, title, custom: false };
  }

  /**
   * The date the bar's blocker began, as people read it: the earliest blocker on its steps, else today.
   * @param {Payload} payload
   * @param {StripBar} bar
   * @param {string} today
   * @returns {string}
   */
  function blockedSince(payload, bar, today) {
    const dates = list(payload && payload.blockers).filter((b) => b && list(bar.steps).includes(b.step)).map((b) => (isDate(b.from) ? b.from : b.since)).filter(isDate).sort();
    return L.dateWords(dates[0] || today);
  }

  // the steps a selection is about, or null when the selection does not concern the strip (nothing dims then)
  /**
   * @param {Payload | null} payload
   * @param {Selection | null} sel
   * @returns {Set<string> | null}
   */
  function selectedSteps(payload, sel) {
    if (!sel) return null;
    /** @type {Partial<Plan>} */
    const plan = (payload && payload.plan) || {};
    if (sel.kind === 'goal') return new Set(L.stepsOf(plan, sel.id).map((s) => s.id));
    if (sel.kind === 'step') return new Set([sel.id]);
    if (sel.kind === 'card') return new Set(list(plan.steps).filter((s) => list(s && s.touches).some((t) => L.cardIdOf(payload, t) === sel.id)).map((s) => s.id));
    // an approval under review, or a choice's option shown on the map: the steps its changes name
    if (sel.kind === 'approval' || sel.kind === 'option') {
      const a = sel.kind === 'option' ? L.reviewed(payload, sel) : list(payload && payload.approvals).find((x) => x && x.id === sel.id);
      /** @type {Set<string>} */
      const out = new Set();
      for (const c of list(a && 'changes' in a ? a.changes : null)) {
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
    .hub-stop { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; flex: none; min-width: 0; }
    .hub-shead, .hub-sact { display: inline-flex; align-items: center; gap: 12px; min-width: 0; }
    .hub-range { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; }
    .hub-range-seg { display: inline-flex; gap: 2px; padding: 3px; border-radius: 999px; background: var(--raise); }
    .hub-range-seg button { height: 36px; padding: 0 14px; border: 0; border-radius: 999px; background: transparent; color: var(--text-2); font: inherit; font-size: 15px; cursor: pointer; white-space: nowrap; }
    .hub-range-seg button:hover { color: var(--text); }
    .hub-range-seg button[aria-pressed="true"] { background: var(--raise-2); color: var(--text); font-weight: 600; }
    .hub-range-custom { display: inline-flex; align-items: center; gap: 12px; }
    .hub-range-custom[hidden], .hub-range-why[hidden] { display: none; }
    .hub-range label { display: inline-flex; align-items: center; gap: 8px; font-size: 15px; color: var(--text-2); white-space: nowrap; }
    .hub-range input { height: 36px; box-sizing: border-box; padding: 0 10px; border-radius: var(--r-ctl); border: 1px solid var(--hair-2); background: var(--raise); color: var(--text); font: inherit; font-size: 16px; }
    .hub-range-why { margin: 0; font-size: 15px; color: var(--err-text); }
    .hub-range button:focus-visible, .hub-range input:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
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
    .hub-sscroll { flex: 1; min-height: 0; overflow: auto; container-type: inline-size; }
    /* a day keeps the width it has in two weeks (at least 88px): a longer range scrolls rather than squeezes */
    .hub-sgrid { --hub-day: max(88px, calc((100cqw - 200px) / ${DEFAULT})); display: grid; position: relative; width: 100%; }
    .hub-dh { grid-row: 1; padding: 0 0 6px 8px; border-left: 1px solid var(--hair-2); font-size: 14px; color: var(--text-3); white-space: nowrap; }
    .hub-dh.hub-today { color: var(--text); font-weight: 600; }
    .hub-col { grid-row: 2 / -1; border-left: 1px solid var(--hair-2); }
    .hub-col.hub-today { background: var(--hair); }
    .hub-sep { grid-column: 1 / -1; align-self: start; height: 0; border-top: 1px solid var(--hair); }
    .hub-ln { grid-column: 1; display: flex; align-items: center; min-width: 0; padding-right: 10px; font-family: var(--mono); font-size: 14px; color: var(--text-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    /* the lane names stay at the left edge while a long range scrolls under them */
    .hub-ln, .hub-corner { position: sticky; left: 0; z-index: 3; background: var(--surface); }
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

  const top = make('div', 'hub-stop');
  const head = make('span', 'hub-shead');
  const act = make('span', 'hub-sact');
  const msgs = make('div');
  msgs.style.display = 'contents';
  const scroller = make('div', 'hub-sscroll');
  const grid = make('div', 'hub-sgrid');
  scroller.appendChild(grid);
  let busy = false, failed = '', scrolledFor = '';
  let report = ''; // what the last Check the PRs did, until the next
  // its words go in a live region that stays on the page, so a screen reader announces each new report
  const reportLine = make('span', 'hub-snote hub-check-report');
  reportLine.setAttribute('role', 'status');

  // what the strip shows now: the choice, the hub's answer for a range not in the payload, and the control's state
  let choice = loadChoice();
  /** @type {({ ok: true } & StripAnswer) | null} */
  let answer = null; // { from, to, days, bars, rulings, reading, partial } from the strip route
  let askError = '', asked = 0;
  let customOpen = choice.preset === undefined, why = '';
  let fillFields = customOpen; // a remembered custom range shows its dates once the payload says what today is

  const todayOf = () => (H.payload && isDate(H.payload.today) ? H.payload.today : null);
  const current = () => { const t = todayOf(); return t ? rangeOf(choice, t) : null; };
  /** @param {{ from: string, to: string }} r */
  const inPayload = (r) => { const s = H.payload && H.payload.strip; return !!s && s.from === r.from && s.to === r.to && Array.isArray(s.days); };
  /**
   * The days, bars and rulings for range r, or null while the hub has not answered for it.
   * @param {{ from: string, to: string }} r
   * @returns {(Strip & { reading: boolean, partial: boolean }) | null}
   */
  function dataFor(r) {
    const strip = H.payload && H.payload.strip;
    if (strip && inPayload(r)) return { ...strip, reading: false, partial: false };
    if (answer && answer.from === r.from && answer.to === r.to) return answer;
    return null;
  }
  // only the answer to the latest question counts
  async function ask() {
    const r = current();
    if (!r || inPayload(r) || typeof H.strip !== 'function') return;
    const n = ++asked;
    const got = await H.strip(r.from, r.to);
    if (n !== asked) return;
    if (got && got.ok && got.from === r.from && got.to === r.to && Array.isArray(got.days)) { answer = got; askError = ''; }
    else askError = String((got && 'error' in got && got.error) || 'The hub could not draw that range just now.');
    draw(true);
  }
  /** @param {Choice} c */
  function choose(c) {
    choice = c;
    saveChoice();
    why = '';
    askError = '';
    ask();
    draw(true);
  }

  // ---------- the range control: 1 week, 2 weeks, 4 weeks, Custom (From, To, Apply) ----------
  const control = make('div', 'hub-range');
  const seg = make('div', 'hub-range-seg');
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', 'Days the strip shows');
  const presetButtons = PRESETS.map(/** @returns {[number, HTMLButtonElement]} */ ([days, words]) => {
    const b = make('button', '', words);
    b.type = 'button';
    b.addEventListener('click', () => { customOpen = false; choose({ preset: days }); });
    seg.appendChild(b);
    return [days, b];
  });
  const customButton = make('button', '', 'Custom');
  customButton.type = 'button';
  seg.appendChild(customButton);
  const custom = make('span', 'hub-range-custom');
  /** @param {string} words */
  const dateField = (words) => {
    const label = make('label');
    const input = make('input');
    input.type = 'date';
    input.setAttribute('aria-label', words);
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); apply(); } });
    label.append(make('span', '', words), input);
    custom.appendChild(label);
    return input;
  };
  const fromField = dateField('From');
  const toField = dateField('To');
  const applyButton = make('button', 'btn primary', 'Apply');
  applyButton.type = 'button';
  custom.appendChild(applyButton);
  const whyLine = make('p', 'hub-range-why');
  whyLine.setAttribute('role', 'status');
  control.append(seg, custom, whyLine);
  const fill = () => { const r = current(); if (r) { fromField.value = r.from; toField.value = r.to; } };
  customButton.addEventListener('click', () => {
    customOpen = choice.preset === undefined ? true : !customOpen;
    why = '';
    if (customOpen) fill();
    draw(true);
  });
  // a range that breaks a rule is not applied: the strip keeps its range and the control says why
  function apply() {
    const today = todayOf();
    if (!today) return;
    const from = String(fromField.value || ''), to = String(toField.value || '');
    why = rangeWhy(from, to, today);
    if (why) { draw(true); return; }
    choose({ from, to });
  }
  applyButton.addEventListener('click', apply);
  top.append(head, control, act, reportLine);

  /** @type {Record<string, (repo: string, got: Partial<RepoPrs>) => string>} */
  const STATUS_WORDS = {
    'signed-out': () => 'GitHub is not signed in on this computer: run gh auth login',
    missing: () => 'GitHub\'s command line tool (gh) is not installed on this computer, so pull requests cannot be read.',
    reading: () => 'Reading pull requests from GitHub...',
    error: (repo, got) => `Pull requests for ${repo} could not be read: ${String((got && got.message) || 'GitHub gave no reason.')}`,
  };
  /**
   * @param {Payload} p
   * @returns {Array<{ text: string, err: boolean }>}
   */
  function messages(p) {
    /** @type {Record<string, RepoPrs>} */
    const prs = p && p.prs && typeof p.prs === 'object' ? p.prs : {};
    const repos = Object.keys(prs);
    if (!repos.length) return [{ text: 'This project names no GitHub repositories, so there are no pull requests to show.', err: false }];
    /** @type {Array<{ text: string, err: boolean }>} */
    const out = [];
    for (const repo of repos) {
      /** @type {Partial<RepoPrs>} */
      const got = prs[repo] || {};
      if (got.limited === true) {
        const limit = Number.isInteger(got.limit) ? ` (${got.limit})` : '';
        out.push({ text: `GitHub has more pull requests for ${repo} than the hub reads at once${limit}, so the oldest ones may be missing from the strip.`, err: false });
      }
      if (got.status === 'ok') continue;
      const word = has(STATUS_WORDS, got.status) ? STATUS_WORDS[String(got.status)](repo, got) : STATUS_WORDS.error(repo, got);
      const kept = got.status !== 'reading' && list(got.items).length ? ' The bars are from the last time it could be read.' : '';
      const text = word + kept;
      if (!out.some((m) => m.text === text)) out.push({ text, err: got.status === 'error' });
    }
    return out;
  }

  /**
   * @param {string} d
   * @param {number} i
   */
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
  top.appendChild(legend());
  /**
   * @param {HTMLElement} el
   * @param {string} col
   * @param {string} row
   * @returns {HTMLElement}
   */
  const place = (el, col, row) => { el.style.gridColumn = col; el.style.gridRow = row; return el; };

  /**
   * What a press of Check the PRs did, in words: "2 steps moved: t3 to In review, t5 to Done", or "No steps moved",
   * then the pull requests it could not read.
   * @param {{ moved?: Array<{ step: string, status: string }>, unread?: string[] }} r
   * @returns {string}
   */
  const checkWords = (r) => {
    const moved = list(r.moved);
    /** @type {Record<string, string>} */
    const words = L.STATUS_WORDS;
    const parts = [moved.length ? `${moved.length} ${moved.length === 1 ? 'step' : 'steps'} moved: ${moved.map((m) => `${m.step} to ${has(words, m.status) ? words[m.status] : m.status}`).join(', ')}` : 'No steps moved'];
    const unread = list(r.unread);
    if (unread.length) parts.push(`Could not read: ${unread.join(', ')}`);
    return parts.join('. ') + '.';
  };
  // Check the PRs (step t21): reads GitHub and moves the steps whose pull requests moved
  async function check() {
    if (busy || typeof H.check !== 'function') return;
    busy = true; failed = ''; report = '';
    draw(true);
    const r = await H.check();
    busy = false;
    if (!r || !r.ok) failed = (r && 'error' in r && r.error) || 'The hub could not read GitHub just now.';
    else report = checkWords(r);
    draw(true);
  }

  /** @type {string | null} */
  let drawn = null;
  /** @param {boolean} force */
  function draw(force) {
    const p = H.payload;
    const r = current();
    if (!p || !r) return;
    const today = p.today;
    const data = dataFor(r);
    // until the hub answers for a new range, its days show without bars
    const days = data ? list(data.days) : Array.from({ length: daysFrom(r.from, r.to) + 1 }, (_, i) => addDays(r.from, i));
    const key = JSON.stringify([p.prs, p.blockers, today, p.plan && p.plan.steps, H.selection, busy, failed, report, r, data, askError, customOpen, why]);
    if (!force && key === drawn) return;
    drawn = key;
    band.classList.add('hub-has-strip');

    // the top line: the title and dates, the range control, Check the PRs and the legend
    const parts = [make('b', '', r.title)];
    if (!r.custom) parts.push(make('span', 'hub-rng', `${L.dateWords(r.from)} to ${L.dateWords(r.to)}`));
    head.replaceChildren(...parts);
    for (const [days, b] of presetButtons) b.setAttribute('aria-pressed', String(choice.preset === days));
    customButton.setAttribute('aria-pressed', String(choice.preset === undefined));
    customButton.setAttribute('aria-expanded', String(customOpen));
    custom.hidden = !customOpen;
    if (fillFields) { fill(); fillFields = false; }
    fromField.setAttribute('max', today);
    toField.setAttribute('max', today);
    whyLine.textContent = why;
    whyLine.hidden = !why;
    const b = make('button', 'btn soft hub-check', busy ? 'Checking the pull requests...' : 'Check the PRs');
    b.type = 'button';
    b.disabled = busy;
    b.title = 'Read the pull requests from GitHub and move the steps they say moved';
    b.addEventListener('click', check);
    /** @type {HTMLElement[]} */
    const actions = [b];
    const words = busy ? '' : report;
    if (reportLine.textContent !== words) reportLine.textContent = words;
    if (busy) actions.push(make('span', 'hub-snote', 'Reading from GitHub, which can take up to 30 seconds'));
    else if (!report && data && data.reading) actions.push(make('span', 'hub-snote', `Reading pull requests from GitHub back to ${L.dateWords(r.from)}...`));
    act.replaceChildren(...actions);

    /**
     * @param {string} text
     * @param {boolean} err
     */
    const note = (text, err) => { const el = make('p', 'hub-smsg' + (err ? ' hub-err' : ''), text); el.setAttribute('role', 'status'); return el; };
    const notes = messages(p).map((m) => note(m.text, m.err));
    if (data && data.partial) notes.push(note(`The hub reads pull requests back to ${L.dateWords(addDays(today, -MAX_DAYS))} at most, so earlier ones may be missing from this range.`, false));
    if (askError) notes.push(note(askError, true));
    if (failed) notes.push(note(failed, true));
    msgs.replaceChildren(...notes);

    // lanes: each repository's bars packed into rows so none overlap, then the rulings and reports
    /** @type {Array<StripBar & { row?: number }>} */
    const bars = data ? list(data.bars).map((x) => ({ ...x })) : [];
    const lanes = Object.keys(p.prs && typeof p.prs === 'object' ? p.prs : {}).map((repo) => {
      /** @type {number[]} */
      const rows = [];
      for (const bar of bars.filter((x) => x.lane === repo).sort((x, y) => x.startDay - y.startDay || x.root - y.root)) {
        let row = rows.findIndex((ends) => ends < bar.startDay);
        if (row < 0) { rows.push(-1); row = rows.length - 1; }
        rows[row] = bar.endDay;
        bar.row = row;
      }
      return { repo, rows: Math.max(1, rows.length), bars: bars.filter((x) => x.lane === repo) };
    });
    const totalRows = lanes.reduce((n, l) => n + l.rows, 0) + 1;
    const n = days.length;
    grid.style.gridTemplateColumns = `200px repeat(${n}, minmax(var(--hub-day), 1fr))`;
    grid.style.minWidth = `calc(200px + ${n} * var(--hub-day))`;
    grid.style.gridTemplateRows = `auto repeat(${totalRows}, 42px)`;

    const ti = days.indexOf(today);
    /** @type {HTMLElement[]} */
    const kids = [place(make('span', 'hub-corner'), '1', '1')];
    days.forEach((d, i) => kids.push(place(make('span', 'hub-dh' + (i === ti ? ' hub-today' : ''), dayHead(d, i)), String(i + 2), '1')));
    days.forEach((_, i) => kids.push(place(make('span', 'hub-col' + (i === ti ? ' hub-today' : '')), String(i + 2), '2 / -1')));

    const sel = H.selection;
    const steps = selectedSteps(p, sel);
    const selStack = sel && sel.kind === 'pr' && L.prStack ? L.prStack(p, sel.id) : null;
    let row = 2;
    for (const lane of lanes) {
      kids.push(place(make('span', 'hub-sep'), '1 / -1', String(row)));
      const label = make('span', 'hub-ln', lane.repo.split('/').pop());
      label.setAttribute('title', lane.repo);
      kids.push(place(label, '1', `${row} / span ${lane.rows}`));
      /** @type {Partial<RepoPrs>} */
      const got = p.prs[lane.repo] || {};
      const byNumber = new Map(list(got.items).map((x) => [x.number, x]));
      for (const bar of lane.bars) {
        const id = `${lane.repo}#${bar.root}`;
        const st = list(got.stacks).find((x) => x && x.root === bar.root) || { members: [bar.root] };
        const members = list(st.members).map((m) => byNumber.get(m)).filter(/** @returns {x is PrItem} */ (x) => !!x);
        /** @type {Partial<PrItem>} */
        const root = byNumber.get(bar.root) || {};
        const state = members.some((x) => x.state === 'open') ? 'open' : root.state === 'merged' ? 'merged' : 'closed';
        const isSel = !!(selStack && selStack.repo === lane.repo && selStack.root === bar.root);
        const linked = selStack ? isSel : steps ? list(bar.steps).some((s) => steps.has(s)) : true;
        const el = make('button', `hub-bar hub-${state}` + (isSel ? ' hub-sel' : '') + (linked ? '' : ' hub-dim'));
        el.type = 'button';
        el.dataset.pr = id;
        el.setAttribute('aria-pressed', String(isSel));
        const title = String(root.title || `Pull request #${bar.root}`);
        const segment = make('span', 'hub-seg');
        segment.append(make('span', 'hub-t', `${title} #${bar.root}`));
        if (members.length > 1) segment.appendChild(make('span', 'hub-n', String(members.length)));
        const since = bar.blockedFrom === null ? '' : `Blocked since ${blockedSince(p, bar, today)}`;
        if (bar.blockedFrom === null) el.appendChild(segment);
        else if (bar.blockedFrom <= bar.startDay) { segment.classList.add('hub-blk'); segment.appendChild(make('span', 'hub-t', since)); el.appendChild(segment); }
        else {
          segment.style.flexGrow = String(bar.blockedFrom - bar.startDay);
          const blk = make('span', 'hub-seg hub-blk');
          blk.style.flexGrow = String(bar.endDay - bar.blockedFrom + 1);
          blk.appendChild(make('span', 'hub-t', since));
          el.append(segment, blk);
        }
        const opened = L.dateWords(root.openedOn || root.opened);
        const words = [`${lane.repo} #${bar.root}: ${title}`, members.length > 1 ? `a stack of ${members.length} pull requests` : '', opened ? `opened ${opened}` : '',
          state === 'open' ? 'open' : state === 'merged' ? `merged ${L.dateWords(root.closedOn || root.closed)}` : 'closed without merging', since].filter(Boolean).join(', ');
        el.setAttribute('title', words);
        el.setAttribute('aria-label', words);
        el.addEventListener('click', () => H.select(isSel ? null : { kind: 'pr', id, label: title }));
        Object.assign(el.dataset, { hubKind: 'pr', hubId: id, hubLabel: title });
        kids.push(place(el, `${bar.startDay + 2} / ${bar.endDay + 3}`, String(row + (bar.row || 0)))); // every bar got its row above
      }
      row += lane.rows;
    }
    // the rulings and reports, a dot each on its day
    kids.push(place(make('span', 'hub-sep'), '1 / -1', String(row)));
    kids.push(place(make('span', 'hub-ln hub-words', 'Rulings and reports'), '1', String(row)));
    /** @type {Map<number, StripEvent[]>} */
    const byDay = new Map();
    for (const ev of data ? list(data.rulings) : []) {
      if (!ev || !isDate(ev.on)) continue;
      const i = days.indexOf(ev.on);
      if (i < 0) continue;
      const onDay = byDay.get(i) || [];
      byDay.set(i, onDay);
      onDay.push(ev);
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
    // the today line, when today is in the range
    if (ti >= 0) kids.push(place(make('span', 'hub-now'), String(ti + 2), '1 / -1'));
    grid.replaceChildren(...kids);
    if (band.children[0] !== top) band.replaceChildren(top, msgs, scroller);
    // a range starts scrolled to its end, so its last day (today, for a preset) is at the right edge
    const rangeKey = r.from + '|' + r.to;
    if (scrolledFor !== rangeKey && scroller.scrollWidth > scroller.clientWidth) { scroller.scrollLeft = scroller.scrollWidth; scrolledFor = rangeKey; }
  }

  // a range the payload does not carry is asked of the hub again after each payload
  H.on('payload', () => { ask(); draw(false); });
  H.on('select', () => draw(false));
  if (H.payload) { ask(); draw(true); }
})();
