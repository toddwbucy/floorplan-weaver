# The hub, stage one: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A hub service that lists projects and shows each project on one wide page: its plan (goals, steps, approvals, rulings, blockers) live on its Floorplan map, its pull requests on a two-week strip, its documents, and, when enabled, its own read-write Claude Code session mirrored from tmux; proposals are reviewed on the map before Approve writes them to the record as "Decided by Todd".

**Architecture:** A hub server (`hub/server.mjs`, run from this clone) owns the projects, their record in `~/.local/state/floorplan-weaver/`, their tmux sessions, and one events stream per project. Each project's map is served by the existing `serve.mjs`, started by the hub as a child and reached through the hub's own origin under `/p/<project>/`, so the page talks to one origin. The page is the existing viewer laid out as the design system's WideCockpit: new code in `assets/ui/7x-hub-*.js` plus a few hooks in `viewer.html`; the plan layer is fetched live, never baked into the build.

**Tech Stack:** Node 18+ standard library only, Node's built-in test runner, the existing Floorplan scripts and viewer, `gh` (read-only), `tmux`, `alacritty`, `claude` (optional per project).

**Spec:** `docs/superpowers/specs/2026-12-04-hub-stage-one-design.md` (approved by Todd 2026-12-04). Read it first; this plan argues from it. The look and the on-screen words come from the "Floorplan" design system, claude.ai artifact `U8FVTvCgAchj9kpQwdWWCW`, version `1796409158-e121` or later: read its `project/README.md` and the `WideCockpit`, `WideCockpitCollapsed` and `Foundations` previews before any page task.

## Global Constraints

- Node 18+, no dependencies, no install step; tests with `node --test` (`npm test`).
- The hub server and every map server listen on `127.0.0.1` only, check the `Host` header against their own names, and require their token from the same origin, as `serve.mjs` does today.
- Outside traffic: only Claude Code's own and read-only `gh` calls. No `fetch` to any outside address in `skills/` or `hub/`.
- Programs are started with `spawn`/`execFileSync` and an argument array, never through a shell. The hub's programs are fixed in `hub/lib/programs.mjs`: `claude`, `tmux`, `alacritty`, `gh`, `git`, `node` (`process.execPath`), `xdg-open`. Nothing runs `claude` for a project whose `hub.json` has `assistant.enabled` not `true`.
- The record lives in `~/.local/state/floorplan-weaver/` (`$XDG_STATE_HOME/floorplan-weaver/` when set; `FLOORPLAN_HUB_STATE` overrides both, for tests), folders mode 700, files 600. The hub writes nothing in any project repository; the map's `floorplan/` folder is written only by the existing scripts.
- Rulings are never edited or removed. Every write of a JSON file is whole (temporary file in the same folder, then rename).
- Every ruling, hand-marked block and enabling of Claude Code records `by`, read from `hub.json`'s `person` ("Todd"), never from a request and never from code; nothing is written with an empty `by`. A question's `by` is who proposed it (default "Claude Code" from the session, or `--by`).
- Dates in step history are local dates in `hub.json`'s `timeZone` (default `America/Chicago`), `YYYY-MM-DD`.
- Record statuses, exactly: `not started`, `in work`, `in review`, `waiting on you`, `done`. On screen, exactly: To do, In progress, In review, Waiting for approval, Done. "Blocked" is never a status; it is a computed chip.
- On-screen words: approval, Approve, Review on map, Decline, "Decided by <person>". Approve's note becomes the ruling's `answer`; empty means "Approved".
- Defaults: stuck after 3 days; GitHub refresh every 15 minutes and on demand; strip shows 14 days ending today.
- The look: design system tokens (dark and light), Atkinson Hyperlegible Next and Mono, 17px body, 18px running text, nothing under 14px, terminal 17px mono, no letter spacing, no italics, words not icons, solid panes, disabled controls show their reason. Running text under 760px wide.
- Plain language in everything the page shows; ASCII only and no em-dashes in docs, commit messages and PR bodies; absolute dates.
- Keep `LICENSE` and the copyright notice.
- Commit subjects start with `code:`, `docs:` or `process:`. Each milestone is one draft pull request Todd merges; a milestone branched before the previous one merges is based on that branch. Commit and push only when Todd says to start (the first commit of `feat/hub-1-foundations` is `CLAUDE.md`, the spec and this plan, as `process:`).

## Review Focus

1. **A plan file that is half-written, hand-edited into invalid JSON, or changed while the hub reads it.** The page keeps the last good plan with a banner naming the file and the error; nothing is written over the bad file. (Test in Task 5.)
2. **Terminal output that contains markup or escape sequences other than colours** (a file with `<script>` printed by `cat`, cursor moves, OSC title sets, a half-received escape). The session column shows it as text, drops what it does not draw, and never runs or injects it. (Test in Task 13.)
3. **Card references that stop resolving after the map is rebuilt.** The plan stores routes as `METHOD /path`, modules by node id, files by path; a reference that no longer resolves is a "nothing on the map" conflict, never a crash or a silent drop. (Test in Task 4.)
4. **Project directories with spaces, quotes or leading dashes, and names tmux rejects; typed text starting with `-` or containing `;`.** Every program gets an argument array; tmux names keep only `[A-Za-z0-9_-]`; typed text goes through `send-keys -l --`. (Tests in Tasks 12 and 13.)
5. **An Approve on a question whose base has moved** (another approved first, or a status written since), and two Approves at once. Approve re-applies the changes to the current plan; if one no longer applies it refuses, naming it, and writes nothing; writes are serialized. (Test in Task 5.)

---

## File map

| File | Responsibility |
|---|---|
| `hub/lib/state.mjs` | The state folder, projects' folders, atomic JSON, `.history/` snapshots |
| `hub/lib/plan.mjs` | The plan's shape: validate, today, a step's status, progress, apply changes, diff |
| `hub/lib/maplookup.mjs` | Loads a project's `floorplan/graph.json`, resolves card references |
| `hub/lib/conflicts.mjs`, `hub/lib/blockers.mjs` | Conflicts of a draft; blockers of a plan |
| `hub/lib/record.mjs` | ask, approve, decline, undo, set status, enable assistant, outside-change detection |
| `hub/lib/programs.mjs` | The fixed list of programs the hub may start, found once |
| `hub/lib/maps.mjs` | Starts each project's map server, forwards `/p/<project>/` to it |
| `hub/lib/computed.mjs` | The payload a project's page receives |
| `hub/lib/engines.mjs` | Assistant engines; stage one has `claude-code` |
| `hub/lib/sessions.mjs` | A project's tmux session: open, check, open in a window |
| `hub/lib/mirror.mjs` | Reads the pane for the page, sends keys, resizes |
| `hub/lib/github.mjs` | Pull requests through `gh`, grouped into stacks |
| `hub/lib/documents.mjs` | Reports in the state folder and Markdown under the project's `docs/` |
| `hub/server.mjs`, `hub/front.html` | The hub server; the project list page |
| `hub/propose.mjs` | The command a session, a person or a script uses to propose and log statuses |
| `skills/floorplan/assets/serve.mjs`, `viewer.html`, `page-safety.mjs` | Modified: behind the hub, Ask bar and cloud removed, hooks, `hub` policy |
| `skills/floorplan/assets/ui/70-hub.js` ... `77-hub-session.js` | The hub's parts of the page |
| `tests/hub-*.test.mjs`, `tests/hub-helpers.mjs` | Tests; `hub-helpers.mjs` adds `withHub()`, `loadUi()` |
| `tests/fixtures/fake-gh.mjs`, `fake-tmux.mjs`, `fake-alacritty.mjs`, `fake-claude.mjs` | Stand-in programs that record their arguments |

---

## Milestone 1: foundations (PR 1)

### Task 1: Spike the session mirror (throwaway)

The riskiest part of the spec is mirroring a tmux pane into a page. Measure it before anything depends on it. No tests, no commit; the code lives in the scratchpad and is thrown away.

- [ ] **Step 1:** In a scratch folder, write a ~100-line Node server that starts `tmux new-session -d -s spike -x 80 -y 40 -- claude`, polls `tmux capture-pane -p -e -S -2000 -t =spike:` every 250 ms, pushes changed screens over an event stream to a page that draws SGR colours, and sends typed text with `tmux send-keys -l -t =spike: -- <text>` then `send-keys -t =spike: Enter`.
- [ ] **Step 2:** Measure and write down, as measured or inferred:
  - CPU of the poll at 250 ms while idle and while Claude Code streams;
  - whether `capture-pane -e` output plus `#{cursor_x},#{cursor_y}` from `display -p` is enough to draw Claude Code's prompt, menus and permission prompts;
  - which `window-size` option lets `resize-window -x <cols>` follow the page's column while an Alacritty client is also attached (try `manual` and `latest`);
  - whether `send-keys -l` handles Unicode, a leading `-`, and multi-line paste (bracketed paste via `send-keys -l` with `\e[200~`...`\e[201~`, or `paste-buffer -p`);
  - whether Escape interrupts Claude Code reliably as Stop.
- [ ] **Step 3:** Append the findings to this plan under Task 13 as "Spike findings, <date>", and adjust Task 13's numbers (poll interval, scrollback, `window-size`, paste method). If the mirror cannot show permission prompts or cannot be resized beside an attached window, stop and tell Todd before Milestone 3; the fallback the spec names (a vendored terminal emulator) needs his word.

### Task 2: Remove the cloud sign-up, the Ask bar and the links to the author's site

**Files:**
- Modify: `skills/floorplan/assets/serve.mjs` (remove `ENGINES`, engine detection, `MODES`, `/api/ask`, `/api/cancel`, `/api/plan/undo`, `/api/health` (the engine check; `/api/health/dismissed` stays), the waitlist block and `/api/cloud/*`, `--engine`/`--claude`/`--codex` options)
- Modify: `skills/floorplan/assets/viewer.html` (the `#ask` bar, its sheet, chips, styles, `canChange`, `draftChange`, `showChangeResult` and their calls)
- Delete: `skills/floorplan/assets/ui/50-cloud.js`, `tests/ask.test.mjs`, `tests/blueprint-change.test.mjs`
- Modify: `skills/floorplan/assets/ui/20-health.js` (`ISSUES_URL` to `null`, hide the link), `ui/06-blueprint.js` (any Change button), `tests/supply-chain.test.mjs`, `tests/serve.test.mjs`, `docs/is-it-safe.md`, `docs/privacy-and-security.md`, `docs/how-it-works.md`, `README.md`, `skills/floorplan/SKILL.md` and `workflow.json` (only lines that send a reader to the Ask bar or the cloud)

**Interfaces:**
- Produces: a `serve.mjs` that starts no program except the browser opener; a page with no Ask bar; a supply-chain test whose outside-request list is empty.

- [ ] **Step 1: Change the tests first.** In `tests/supply-chain.test.mjs`: the outside-request assertion becomes `[]`; delete the `WAITLIST_URL` match; remove `'cli.cmd'` from `ALLOWED`. Add:

```js
test('no Ask bar, no waitlist, no account email', () => {
  for (const f of code) assert.doesNotMatch(read(f), /waitlist|claude-email|\/api\/ask|ask-form|codex exec|'-p'/i, rel(f));
  assert.ok(!fs.existsSync(path.join(SKILL, 'assets', 'ui', '50-cloud.js')));
});
```

- [ ] **Step 2: Run it and see it fail.** Run: `node --test tests/supply-chain.test.mjs`. Expected: FAIL on the outside-request list and the new test.
- [ ] **Step 3: Remove the code and the docs paragraphs.** Blueprint changes now go to the session through the skill's scripts; say so in one line where the docs described Change.
- [ ] **Step 4: Run the whole suite.** Run: `npm test`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "code: remove the Ask bar, the cloud sign-up and the links to the original author's site"`

### Task 3: The state folder and the plan's shape

**Files:**
- Create: `hub/lib/state.mjs`, `hub/lib/plan.mjs`
- Test: `tests/hub-plan.test.mjs`

**Interfaces:**
- Produces, in `hub/lib/state.mjs`:
  - `stateDir(env = process.env): string`; `projectDir(name, env?): string` (`<stateDir>/projects/<name>`); `listProjects(env?): string[]` (names with a `hub.json`).
  - `readJson(file): any` (tolerates a byte order mark; an `Error` naming the file); `writeJsonAtomic(file, value): void` (`<file>.tmp-<pid>` then rename; folders 0o700, file 0o600).
  - `snapshot(name, env?): string`: copies `plan.json` to `.history/<base36 time>/plan.json`, keeps the newest 50, returns the snapshot name.
  - `defaultSettings(name, root): Settings`, `Settings = { name, root, repos: [{ path, github }], person: 'Todd', timeZone: 'America/Chicago', stuckDays: 3, assistant: { engine: 'claude-code', enabled: false }, sessionId: null }`.
- Produces, in `hub/lib/plan.mjs`:
  - `STATUSES = ['not started', 'in work', 'in review', 'waiting on you', 'done']`; `STATUS_WORDS = { 'not started': 'To do', 'in work': 'In progress', 'in review': 'In review', 'waiting on you': 'Waiting for approval', done: 'Done' }`.
  - `emptyPlan(): { goals: [], steps: [], rulings: [] }`.
  - `validatePlan(plan): string[]`: problems in plain words. The three arrays exist; ids unique within goals and within steps, matching `/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/`; each step's `goal` names a goal; `waitsOn` names steps; history keys `YYYY-MM-DD`, values starting with one of `STATUSES`; `touches` are strings; each ruling and each `block` has a non-empty `by`.
  - `today(timeZone, now = new Date()): string` via `Intl.DateTimeFormat('en-CA', { timeZone })`.
  - `statusOf(step): { status, note, since: string|null }`: the latest entry; `since` is the first date of the current unbroken run; `not started` with no history.
  - `progress(plan): Record<goalId, { done, total }>`.
  - `applyChanges(plan, changes): { plan, problems: string[] }`: pure. A change is `{ op: 'add'|'update'|'remove', kind: 'goal'|'step', id, value? }`; `update` merges `value`'s fields; `history` is refused in `value`; a missing target (update, remove) or an existing one (add) is a problem naming the id.
  - `diffPlans(before, after): { added: Item[], changed: { kind, id, fields: string[] }[], removed: Item[] }`, `Item = { kind, id, title }`.

- [ ] **Step 1: Write the failing tests** in `tests/hub-plan.test.mjs`:

```js
test('today follows the project time zone across midnight UTC', () => {
  const now = new Date('2026-12-05T05:30:00Z'); // 23:30 on 4 December in Chicago
  assert.equal(today('America/Chicago', now), '2026-12-04');
  assert.equal(today('UTC', now), '2026-12-05');
});
test('statusOf reads the latest entry, its note and since when', () => {
  const s = { history: { '2026-12-01': 'in work', '2026-12-02': 'in work (waiting on CI)', '2026-12-03': 'in review' } };
  assert.deepEqual(statusOf(s), { status: 'in review', note: '', since: '2026-12-03' });
  assert.deepEqual(statusOf({ history: { '2026-12-01': 'in work', '2026-12-02': 'in work (waiting on CI)' } }), { status: 'in work', note: 'waiting on CI', since: '2026-12-01' });
  assert.deepEqual(statusOf({ history: {} }), { status: 'not started', note: '', since: null });
});
test('validatePlan names duplicate ids, unknown goals, bad statuses and an empty by', () => {
  const p = { goals: [{ id: 'g1', title: 'G' }], steps: [{ id: 's1', goal: 'g9', title: 'S', history: { '2026-12-01': 'finished' } }, { id: 's1', goal: 'g1', title: 'T', history: {} }], rulings: [{ id: 'r1', by: '' }] };
  const problems = validatePlan(p).join('\n');
  for (const re of [/s1.*more than once/, /g9/, /finished/, /r1.*who decided/]) assert.match(problems, re);
});
test('applyChanges adds, updates and removes without touching its input', () => {
  const p = { goals: [{ id: 'g1', title: 'G' }], steps: [], rulings: [] };
  const r = applyChanges(p, [{ op: 'add', kind: 'step', id: 's1', value: { goal: 'g1', title: 'S' } }, { op: 'update', kind: 'goal', id: 'g1', value: { title: 'G2' } }]);
  assert.deepEqual(r.problems, []);
  assert.equal(r.plan.goals[0].title, 'G2');
  assert.deepEqual(r.plan.steps[0].history, {});
  assert.equal(p.goals[0].title, 'G');
  assert.match(applyChanges(p, [{ op: 'remove', kind: 'step', id: 'nope' }]).problems[0], /nope/);
  assert.match(applyChanges(p, [{ op: 'update', kind: 'goal', id: 'g1', value: { history: {} } }]).problems[0], /status/);
});
test('progress counts done steps per goal', () => {
  const p = { goals: [{ id: 'g1' }], steps: [{ id: 'a', goal: 'g1', history: { '2026-12-01': 'done' } }, { id: 'b', goal: 'g1', history: {} }], rulings: [] };
  assert.deepEqual(progress(p), { g1: { done: 1, total: 2 } });
});
test('writeJsonAtomic leaves no temporary file and makes 0700 folders and 0600 files', () => { /* FLOORPLAN_HUB_STATE temp dir; stat modes; readdir has no .tmp- */ });
```

- [ ] **Step 2: Run them and see them fail.** Run: `node --test tests/hub-plan.test.mjs`. Expected: FAIL, modules missing.
- [ ] **Step 3: Implement** both modules with the signatures above.
- [ ] **Step 4: Run them and see them pass.** Run: `node --test tests/hub-plan.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "code: the hub's state folder and the plan's shape"`

### Task 4: Card references, conflicts and blockers

**Files:**
- Create: `hub/lib/maplookup.mjs`, `hub/lib/conflicts.mjs`, `hub/lib/blockers.mjs`
- Modify: `tests/supply-chain.test.mjs` (scan `hub/` too; `new Function` allow-list)
- Test: `tests/hub-conflicts.test.mjs`

**Interfaces:**
- Consumes: `statusOf`, `progress`, `diffPlans` (Task 3).
- Produces, in `hub/lib/maplookup.mjs`:
  - `loadMap(root): { resolve(ref): string|null, name(id): string, ownerChain(id): string[] } | null`: reads `<root>/floorplan/graph.json`, builds lookups with `createGraphQuery` from this clone's `skills/floorplan/assets/graph-query.js`, loaded as `serve.mjs`'s `load()` does (read the source, `new Function`). `null` with no map. `resolve` takes a module id, a file path, `METHOD /path`, or an `n:`/`f:` id. `ownerChain` gives containing module ids, outermost first.
- Produces, in `hub/lib/conflicts.mjs`:
  - `findConflicts({ ratified, draft, map, prs, today, otherQuestions }): Conflict[]`, `Conflict = { kind: 'started'|'broken-wait'|'cycle'|'collision'|'off-map'|'goal-left'|'overlap', ids: string[], message: string }`. `prs`: `{ [stepId]: { open: boolean, checks: 'passing'|'failing'|'none' }[] }`. `otherQuestions`: `[{ id, touchedIds }]`. Rules as the spec lists them: a changed or removed step that is `in work`, `in review` or `done` or has an open PR (`started`); a removed step another waits on (`broken-wait`); waits in a circle (`cycle`); two steps both `in work` or `in review` whose touches share an innermost owner module (`collision`); a touch `map.resolve` cannot resolve, only when `map` is not null (`off-map`); a goal with steps in `ratified` and none in `draft` (`goal-left`); another open question touching the same goal or step ids (`overlap`).
- Produces, in `hub/lib/blockers.mjs`:
  - `findBlockers({ plan, prs, openQuestions, today, stuckDays }): Blocker[]`, `Blocker = { step, kind: 'waiting'|'question'|'checks'|'waits-on'|'stuck'|'hand', reason, since: string|null }`. Rules: status `waiting on you`; an open question whose changes name the step; a linked PR with failing checks; `in work`/`in review` waiting on a step not `done`; `in work`/`in review` with `since` at least `stuckDays` before `today`; a `block` field (reason from it, since its `at` date).

- [ ] **Step 1: Write the failing tests**, one per conflict kind and one per blocker kind, each with a look-alike that must not trigger. Required, with exact values:

```js
test('a removed step that another waits on is a broken wait', () => {
  const ratified = plan([step('a'), step('b', { waitsOn: ['a'] })]);
  const draft = plan([step('b', { waitsOn: ['a'] })]);
  assert.deepEqual(findConflicts({ ratified, draft, map: null, prs: {}, today: '2026-12-04', otherQuestions: [] }).map((c) => c.kind), ['broken-wait']);
});
test('an endpoint written as METHOD /path still resolves after the map is rebuilt', () => {
  // shopApp(); scanAndBuild; loadMap(root).resolve('GET /api/orders') is a string
  // add a route earlier in the file; rebuild; resolve('GET /api/orders') still a string; resolve('GET /api/gone') is null
});
test('an unresolvable touch is off-map only when a map exists', () => { /* null map: 0 conflicts; loaded map: one 'off-map' naming 'GET /api/gone' */ });
test('stuck counts days in the project time zone', () => {
  const p = plan([step('a', { history: { '2026-12-01': 'in work' } })]);
  assert.deepEqual(findBlockers({ plan: p, prs: {}, openQuestions: [], today: '2026-12-04', stuckDays: 3 }).map((b) => b.kind), ['stuck']);
  assert.deepEqual(findBlockers({ plan: p, prs: {}, openQuestions: [], today: '2026-12-03', stuckDays: 3 }), []);
});
```

- [ ] **Step 2: Run them and see them fail.** Run: `node --test tests/hub-conflicts.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the three modules. In `tests/supply-chain.test.mjs`, make `code` include every `.mjs`/`.js`/`.html` file under `REPO/hub/` (paths reported as `hub/...`), and allow `new Function` in `hub/lib/maplookup.mjs` with an assertion that it reads `skills/floorplan/assets/graph-query.js`.
- [ ] **Step 4: Run them and see them pass.** Run: `node --test tests/hub-conflicts.test.mjs tests/supply-chain.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "code: conflicts between a draft and the ratified plan, and blockers"`

### Task 5: The record's operations

**Files:**
- Create: `hub/lib/record.mjs`
- Test: `tests/hub-record.test.mjs`

**Interfaces:**
- Consumes: Tasks 3 and 4.
- Produces, in `hub/lib/record.mjs`, each `(name, args, env?)`, all writes per project serialized through one in-process queue (each returns a Promise):
  - `readRecord(name, env?): { settings, plan, questions, problems: string[], outside: null | { summary, since } }`. An unparsable or invalid `plan.json` gives the last good plan from `.history/` (or `emptyPlan()`) and a problem naming the file and the error. `outside` is set when `plan.json`'s sha256 differs from `<projectDir>/.written`, summarized with `diffPlans(lastSnapshot, current)`.
  - `askQuestion(name, { question, recommendation, changes = [], by = 'Claude Code' }): { ok: true, id } | { ok: false, problems }`: checks `changes` with `applyChanges`; appends `{ id: 'q-<base36 time>', asked, by, question, recommendation, changes }` to `questions.json`.
  - `approve(name, { id, note }, ctx = { map: null, prs: {} }): { ok: true, ruling } | { ok: false, problems }`: re-applies the question's changes to the current plan, stamping any `block` value with `by: settings.person` and `at` (a proposed block carries only its `reason`); `validatePlan`; `snapshot`; appends `{ id: 'r-<base36 time>', at, by: settings.person, question, recommendation, answer: note?.trim() || 'Approved', changes, warnings: <findConflicts messages at that moment> }`; writes `plan.json`; removes the question; records the new sha256 in `.written`.
  - `decline(name, { id }): { ok: boolean }`: removes the question; records nothing.
  - `undoLast(name): { ok: true, ruling } | { ok: false, error }`: restores the newest snapshot's goals and steps, keeps every ruling, appends `{ question: 'Undo the last ruling', answer: 'Undone', by: settings.person, changes: <diff restored> }`.
  - `setStatus(name, { step, status, note, now }): { ok, problems? }`: `history[today(settings.timeZone, now)] = note ? `${status} (${note})` : status`; no ruling; updates `.written`.
  - `setAssistant(name, { enabled }): { ok: true, ruling }`: writes `hub.json` `assistant.enabled`, `enabledBy`, `enabledAt`; appends a ruling `{ question: 'Enable Claude Code for this project' | 'Turn Claude Code off for this project', answer: 'Enabled' | 'Turned off', changes: [], by: settings.person }`.

- [ ] **Step 1: Write the failing tests**, each in a fresh `FLOORPLAN_HUB_STATE` folder:

```js
test('approve writes the plan and one ruling decided by the person in hub.json', async () => { /* ask; approve with note 'Yes, do it'; rulings[0].answer === 'Yes, do it'; rulings[0].by === 'Todd'; questions empty */ });
test('approve with no note records Approved', async () => { /* answer === 'Approved' */ });
test('the person comes from hub.json, never from the request', async () => { /* person 'Ana' in hub.json; approve(name, { id, by: 'Mallory' }) -> ruling.by === 'Ana' */ });
test('approve refuses when a change no longer applies, and writes nothing', async () => {
  // ask Q1 (update s1) and Q2 (remove s1); approve Q2; approve Q1 -> { ok: false }, problems mention 's1'; plan.json bytes equal those after Q2
});
test('two approves at once are serialized', async () => { /* Promise.all of two approves -> both rulings, plan valid */ });
test('a hand edit shows as a change outside a ruling', async () => { /* approve; add a goal by hand; readRecord().outside.summary names its title */ });
test('a half-written plan keeps the last good one and says why', async () => { /* write '{"goals": ['; plan equals the approved plan; problems[0] mentions 'plan.json' */ });
test('undo restores the previous plan and records a ruling of its own', async () => {});
test('setStatus writes the Chicago date and no ruling', async () => { /* now 2026-12-05T05:30:00Z -> history['2026-12-04'] === 'in work' */ });
test('enabling Claude Code is recorded as a ruling', async () => { /* setAssistant({ enabled: true }) -> hub.json assistant.enabled true, enabledBy 'Todd'; last ruling answer 'Enabled' */ });
```

- [ ] **Step 2: Run them and see them fail.** Run: `node --test tests/hub-record.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `hub/lib/record.mjs`.
- [ ] **Step 4: Run them and see them pass.** Run: `node --test tests/hub-record.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit, push, open PR 1.** `git commit -m "code: the record: questions, Approve, Undo and the daily log"`. Push `feat/hub-1-foundations`; open a draft pull request "Hub stage one, part 1: foundations" listing Tasks 2-5 with the `npm test` result.

---

## Milestone 2: the hub serves a project in the cockpit (PR 2)

### Task 6: `serve.mjs` runs behind the hub

**Files:**
- Modify: `skills/floorplan/assets/serve.mjs`, `viewer.html`, `ui/20-health.js`, `ui/60-export.js` (their API calls), `page-safety.mjs`, `tests/supply-chain.test.mjs`
- Test: `tests/serve.test.mjs` (extend)

**Interfaces:**
- Produces:
  - `serve.mjs --map <dir>` (default: its own folder; `root` is the parent) and `--state <file>` (default `<map>/.cache/server.json`).
  - Env `FLOORPLAN_HUB` (JSON `{ base, token, project, pageKey, mapBase }`): when set, `load()` injects `window.FLOORPLAN_HUB=<scriptJson(value)>` before `withPolicy`, and uses policy kind `hub`.
  - `page-safety.mjs`: `POLICIES.hub = { 'connect-src': "'self'", 'frame-src': "'self'" }`; the policy text includes `frame-src` only when the kind sets it.
  - The viewer defines `const API = window.FLOORPLAN_HUB?.mapBase ?? '/'` and every request is `fetch(API + 'api/...')` and `new EventSource(API + 'api/events?...')`. The supply-chain test's `LOCAL` pattern becomes `/^(['"`]\/|s\.url \+|API \+)/` and its `EventSource` rule accepts `API +`.

- [ ] **Step 1: Write the failing tests:** start `serve.mjs` with `--map <root>/floorplan --state <tmp>/s.json` and `FLOORPLAN_HUB={"base":"/hub/","token":"t","project":"x","pageKey":"k","mapBase":"/p/x/"}`; the page contains `window.FLOORPLAN_HUB=` and its policy still matches its scripts' hashes (reuse `hostile-content.test.mjs`'s check) and contains `frame-src 'self'`; `<tmp>/s.json` exists and `<root>/floorplan/.cache/server.json` does not; no `'/api/` string remains in `viewer.html` or `ui/*.js`.
- [ ] **Step 2: Run them and see them fail.** Run: `node --test tests/serve.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the options, the injection, the policy kind and `API`.
- [ ] **Step 4: Run the whole suite.** Run: `npm test`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "code: the map's server can run behind the hub"`

### Task 7: The hub server: projects, forwarding, events

**Files:**
- Create: `hub/server.mjs`, `hub/lib/programs.mjs`, `hub/lib/maps.mjs`, `hub/lib/computed.mjs`, `hub/front.html`, `tests/hub-helpers.mjs`
- Modify: `tests/supply-chain.test.mjs`
- Test: `tests/hub-server.test.mjs`

**Interfaces:**
- Consumes: Tasks 3-6.
- Produces:
  - `node hub/server.mjs [--port 4370] [--no-open]`: `127.0.0.1` (next free port up to +20), writes `<stateDir>/server.json` `{ pid, port, url, token, startedAt }` (0600), removes it on exit. `pageKey` is random per start, held in memory and in pages the hub serves, never written to disk.
  - `hub/lib/programs.mjs`: `PROGRAMS: { claude, tmux, alacritty, gh, git }`, each the path from `which` found once, or `null`; `FLOORPLAN_CLAUDE`, `FLOORPLAN_TMUX`, `FLOORPLAN_ALACRITTY`, `FLOORPLAN_GH` override (tests point them at the fixtures). Every hub `spawn`/`execFileSync` uses `PROGRAMS.<name>` or `process.execPath`.
  - `hub/lib/maps.mjs`: `startMap(name): Promise<{ port, token }>` spawns `process.execPath <clone>/skills/floorplan/assets/serve.mjs --map <root>/floorplan --state <stateDir>/maps/<name>.json --no-open --port <free from 4400>` with `FLOORPLAN_HUB`; `stopMap(name)`; `forward(req, res, name, subpath)` proxies to the child with `Host` rewritten and `Origin` removed, streaming both ways. No `floorplan/graph.json`: no map server; the page is a "no map yet" page that still shows the plan columns.
  - `hub/lib/computed.mjs`: `computeProject(name, { map, prs, documents }): Payload`, `Payload = { project: { name, root, person, timeZone, assistant }, today, plan, progress, approvals: Approval[], blockers, outside, problems, prs, documents }`, `Approval = { kind: 'decision', ...question, draft, diff, conflicts } | { kind: 'merge', repo, number, title, url, checks, review, stackedOn: number|null }` (merge cards added in Task 14; empty until then).
  - HTTP (API under `/hub/api/`, token in `x-hub-token` or `token` query for event streams, same origin, Host check):
    - `GET /` front page; `GET /p/<name>` redirects to `/p/<name>/`; `/p/<name>/*` forwarded.
    - `GET /hub/api/projects` `[{ name, root, waiting, session: 'running'|'stopped'|'off', map: boolean }]`.
    - `GET /hub/api/projects/<name>` the `Payload`.
    - `GET /hub/api/projects/<name>/events`: event `plan` with the `Payload` whenever anything under `<projectDir>` or `<root>/floorplan/graph.json` changes (300 ms debounce).
  - `hub/front.html`: self-contained, hashed with `withPolicy(html, 'local')`; lists projects in the design system's look.
  - `tests/hub-helpers.mjs`: `withHub(fn, { projects })` starts a hub on a random port in a temp state folder and gives `{ url, token, pageKey, stateDir, get(path), post(path, body, { page }) }`; `loadUi(files, { hub, payload })` runs page files in a `node:vm` context with a minimal `window`/`document` stub and returns `window`.
  - Supply-chain: `hub/server.mjs` and `hub/lib/maps.mjs` may import `node:http`; `hub/server.mjs` contains `server.listen(port, '127.0.0.1')` and never `0.0.0.0` or `::`; child-process importers and `ALLOWED` gain the hub files and `PROGRAMS.*`.

- [ ] **Step 1: Write the failing tests** in `tests/hub-server.test.mjs` with `withHub` and a `shopApp()` project built with `scanAndBuild`: listens on `127.0.0.1`; `/hub/api/projects` without the token is 403, with it lists the project with `map: true` and `session: 'off'`; `/p/<name>/` is the map page containing `window.FLOORPLAN_HUB` with `pageKey`; `/p/<name>/api/flows` with the map token from that page answers 200 through the hub; `Host: evil.example` is 403; `askQuestion` makes the stream deliver `plan` with `approvals.length === 1` within 3 seconds; neither `server.json` nor any file under the state folder contains `pageKey`.
- [ ] **Step 2: Run them and see them fail.** Run: `node --test tests/hub-server.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the modules, the server and the front page.
- [ ] **Step 4: Run them and see them pass.** Run: `node --test tests/hub-server.test.mjs tests/supply-chain.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "code: the hub server: projects, their maps behind one address, live plan events"`

### Task 8: The record API and the propose command

**Files:**
- Modify: `hub/server.mjs`
- Create: `hub/propose.mjs`
- Test: `tests/hub-propose.test.mjs`

**Interfaces:**
- Consumes: `record.mjs` (Task 5), the server (Task 7).
- Produces:
  - `POST /hub/api/projects/<name>/questions` `{ question, recommendation, changes, by }` -> `askQuestion`; `POST .../status` `{ step, status, note }` -> `setStatus`. Token only.
  - Page-only (token plus header `x-hub-page` equal to `pageKey`, else 403): `POST .../approve` `{ id, note }`, `.../decline` `{ id }`, `.../undo`, `.../assistant` `{ enabled }`. The server passes `{ map: loadMap(root), prs }` as `ctx` to `approve`.
  - `hub/propose.mjs`, run as `node <clone>/hub/propose.mjs <command>` from anywhere inside a project's root (deepest `root` match wins; reads `<stateDir>/server.json`):
    - `ask --question <text> --recommendation <text> [--changes <json> | --changes-file <file>] [--by <name>]`
    - `status <step id> "<status>" [--note <text>]`
    - `show`: the plan, approvals, blockers and conflicts as plain text.
    - Problems in plain words on stderr and a non-zero exit.

- [ ] **Step 1: Write the failing tests:** from a subfolder of the project root, `propose.mjs ask --question Q --recommendation R --changes '[{"op":"add","kind":"goal","id":"g1","value":{"title":"First"}}]'` exits 0 and the payload has one approval; `propose.mjs status s9 "in work"` exits non-zero and prints `s9`; `approve` with the token but no `x-hub-page` is 403; with the `pageKey` from the map page it is 200 and `plan.json` has `g1` and a ruling with `by: 'Todd'`; `propose.mjs` run outside every project's root prints that no project was found and exits non-zero.
- [ ] **Step 2: Run them and see them fail.** Run: `node --test tests/hub-propose.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the endpoints and `propose.mjs`.
- [ ] **Step 4: Run them and see them pass.** Run: `node --test tests/hub-propose.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "code: anyone can propose and log statuses; only the page approves"`

### Task 9: The look: Atkinson, the design tokens and the type scale

**Files:**
- Create: `skills/floorplan/assets/vendor/fonts/atkinson-hyperlegible-next-{latin,latin-ext}-wght-normal.woff2`, `atkinson-hyperlegible-mono-{latin,latin-ext}-wght-normal.woff2`, `atkinson-hyperlegible-next-LICENSE.txt`, `atkinson-hyperlegible-mono-LICENSE.txt`
- Delete: the Inter and JetBrains Mono files and licences in `assets/vendor/fonts/`
- Modify: `skills/floorplan/scripts/build.mjs` (font families), `skills/floorplan/assets/viewer.html` (`:root` tokens, font stacks, sizes, letter spacing), `ui/05-theme.js` if it names colours, `tests/supply-chain.test.mjs` (vendored list with sha256), `tests/theme.test.mjs`
- Test: `tests/theme.test.mjs`, `tests/phone.test.mjs`, `tests/supply-chain.test.mjs`

**Interfaces:**
- Produces: the page's colour variables equal to the design system's `tokens.json` (dark and light), including `blocked`, `on-blocked`, `blocked-bg`, `fail-bg` and the Weaver-Web aliases (`panel`, `inset`, `line`, `line-soft`, `fg`, `dim`, `faint`, `accent`, `accent-soft`, `hold`, `fail`, `ok-soft`, `hold-soft`, `fail-soft`); `--sans: "Atkinson Hyperlegible Next", ...`, `--mono: "Atkinson Hyperlegible Mono", ...`; body 17px; no `letter-spacing` other than `0`; no `font-size` under 14px.

- [ ] **Step 1: Copy the fonts** from the design system artifact (`project/fonts/`, files of the same names; read them with the artifact tools, or ask Todd to download them) into `assets/vendor/fonts/`, and record each file's sha256 in the supply-chain test's `VENDOR` list (pinned values, not `null`).
- [ ] **Step 2: Write the failing tests** in `tests/theme.test.mjs`: the built page's font CSS names `Atkinson Hyperlegible Next` and `Atkinson Hyperlegible Mono` and inlines their files; it names neither `Inter` nor `JetBrains`; for each token in a copy of the design system's `tokens.json` saved as `tests/fixtures/design-tokens.json`, the page's dark and light values match; no `font-size:` below `14px` and no non-zero `letter-spacing` in `viewer.html` or `ui/*.js`. `phone.test.mjs` still passes.
- [ ] **Step 3: Run them and see them fail.** Run: `node --test tests/theme.test.mjs tests/supply-chain.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** the fonts, tokens and sizes. Where text no longer fits at the larger size, give it room; never shrink it.
- [ ] **Step 5: Run the whole suite.** Run: `npm test`. Expected: PASS.
- [ ] **Step 6: Commit.** `git commit -m "code: the design system's look: Atkinson Hyperlegible, its colours and type scale"`

### Task 10: The cockpit layout: columns, rails, resizing

**Files:**
- Modify: `skills/floorplan/assets/viewer.html` (hooks below)
- Create: `skills/floorplan/assets/ui/70-hub.js`, `ui/71-hub-layout.js`
- Test: `tests/hub-layout.test.mjs`

**Interfaces:**
- Produces, in `viewer.html`'s `window.Floorplan`:
  - `setStageBox({ left, top, width, height }): void`: positions `#stage` in that box and re-fits.
  - `movePanel(into: HTMLElement): void`: the details panel renders inside `into` (the Details column).
  - `cardRect(id): DOMRect|null`: the screen box of the card for `id` on the current board, or of the visible card containing it.
  - `markCards(marks: Record<itemId, string[]>): void`: classes kept on those cards across renders until replaced (`hub-blocked`, `hub-added`, `hub-changed`, `hub-removed`).
  - event `transform` after every pan or zoom.
- Produces, in `ui/70-hub.js`: `window.FloorplanHub = { payload, selection, on(event, fn), select(sel), approve(id, note), decline(id), undo(), lib: {} }`, inert without `window.FLOORPLAN_HUB`. It fetches the payload, listens on the project's events stream, and sends `x-hub-token` and `x-hub-page`. `selection` is `{ kind: 'goal'|'step'|'card'|'pr'|'passage', id, label } | null`, shared by every column (event `select`).
- Produces, in `ui/71-hub-layout.js`:
  - `FloorplanHub.lib.COLUMNS = [ { id: 'goals', width: 660, floor: 360 }, { id: 'approvals', width: 480, floor: 360 }, { id: 'map', floor: 1200 }, { id: 'details', width: 360, floor: 360 }, { id: 'session', width: 892, floor: 892, neverFolds: true }, { id: 'document', width: 760, floor: 360 } ]`; gap 16, rail 44, outer margin 16. At 5120 the map is 1856.
  - `FloorplanHub.lib.layoutColumns(width, state = { widths: {}, folded: {} }): { mode: 'wide'|'laptop', columns: { id, left, width, folded }[] }`: below 2560 `mode: 'laptop'`.
  - `FloorplanHub.lib.resizeColumn(state, id, width, totalWidth): state`: below the floor folds the column (not `map` or `session`, which clamp); clamps so the map keeps 1200.
  - The DOM: one pane per column with the design system's header strip; a rail per folded column (44px, the word "open", a count badge, the name set vertically); a 16px gap between columns with `role="separator"`, `aria-label="Resize <Column>"`, a 2px `ring` line on hover and focus, the "Resize <Column>" mark; drag resizes; double-click or Home resets; arrow keys move 16px; dragging a rail outward reopens at its floor. State saved in `localStorage` under `floorplan-hub:layout:<project>`.
  - Laptop mode: the map and the session column (40% of the width) side by side, with a switch "Map / Documents / Work" for the map's area, as the design system's laptop templates (session in place of their ask bar).

- [ ] **Step 1: Write the failing tests** in `tests/hub-layout.test.mjs` with `loadUi(['70-hub.js', '71-hub-layout.js'], { hub: {...} })`:

```js
test('at 5120 the columns match the design system', () => {
  const { columns } = lib.layoutColumns(5120);
  assert.deepEqual(columns.map((c) => [c.id, c.width]), [['goals', 660], ['approvals', 480], ['map', 1856], ['details', 360], ['session', 892], ['document', 760]]);
  assert.equal(columns.at(-1).left + columns.at(-1).width + 16, 5120);
});
test('folding a column gives its width to the map', () => { /* folded goals: goals width 44; map 1856 + 660 - 44 */ });
test('resizing below the floor folds; the session and the map never fold', () => {
  assert.equal(lib.resizeColumn(s0, 'details', 300, 5120).folded.details, true);
  assert.equal(lib.resizeColumn(s0, 'session', 500, 5120).widths.session, 892);
  // widening the document by 1000 stops where the map would go under 1200
});
test('below 2560 the page is in laptop mode', () => { assert.equal(lib.layoutColumns(1440).mode, 'laptop'); });
test('without FLOORPLAN_HUB the page is unchanged', () => { /* loadUi with hub: null -> no FloorplanHub.payload fetch, no column elements */ });
```

- [ ] **Step 2: Run them and see them fail.** Run: `node --test tests/hub-layout.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the hooks, `70-hub.js` and `71-hub-layout.js`. Empty columns show their header and a plain line of what will appear there.
- [ ] **Step 4: Run them and see them pass, then the suite.** Run: `node --test tests/hub-layout.test.mjs && npm test`. Expected: PASS.
- [ ] **Step 5: Check by eye.** Start the hub on this repository's map; screenshot at 5120x1440 (`chromium --headless=new --window-size=5120,1440 --screenshot=...`) and compare with the design system's WideCockpit and WideCockpitCollapsed previews: widths, rails, the hover state of a gap.
- [ ] **Step 6: Commit.** `git commit -m "code: the cockpit layout: columns that fold and resize"`

### Task 11: The plan on the page: goal row, goals, details, approvals

**Files:**
- Create: `skills/floorplan/assets/ui/72-hub-goalrow.js`, `73-hub-approvals.js`, `74-hub-goals.js`
- Test: `tests/hub-page.test.mjs`

**Interfaces:**
- Consumes: `window.Floorplan` hooks and `FloorplanHub` (Task 10), the record API (Task 8).
- Produces:
  - `FloorplanHub.lib.goalCards(payload, draft?): { id, title, done, total, after: { done, total } | null, blocked: boolean }[]`; `FloorplanHub.lib.cardMarks(payload, selectedApproval?): Record<itemId, string[]>`; `FloorplanHub.lib.stepChips(step, blockers): string[]` (the status word, plus "Blocked" when any blocker names it).
  - `72-hub-goalrow.js`: a band above the map in the map column: a card per goal with title and `done/total` (with a draft selected: `2/4 -> 2/6`), a 2px `blocked` edge and the word "Blocked" when any of its steps has a blocker; lines from each goal to `cardRect` of its touches, redrawn on `render` and `transform`, `blocked` from a blocked goal; goals that touch nothing on this board dimmed.
  - `73-hub-approvals.js`: the Approvals column. Each decision card: the mark "decision", what will happen, Changes (counts), Conflicts, then Approve (primary), Review on map (soft), Decline (plain), as in the design system's decision card; Approve opens a note field ("Your answer, optional") and a confirm button. Review on map selects it: a banner over the map names it a proposal, counts what it adds, changes and removes, lists conflicts; `markCards` shows them. After Approve, "Undo" for 30 seconds. The header counts approvals. A standing banner shows `payload.outside` and `payload.problems` when present.
  - `74-hub-goals.js`: the Goals column (every goal; goals with a blocker or an approval open, the rest one line with status and progress; steps with `stepChips`); the Details column's sections through `addPanelSection('item' | 'overview', ...)`: for a selected goal or step, its steps with today's status, blockers, approvals, and the rulings that shaped it, each shown as "Decided by <by>, <date>".

- [ ] **Step 1: Write the failing tests** with `loadUi([... '72-hub-goalrow.js', '73-hub-approvals.js', '74-hub-goals.js'])`: given goal `g1` touching `GET /api/orders` with one step stuck since `2026-12-01` and today `2026-12-04`, `goalCards` gives `g1` `0/1` and `blocked: true`, and `cardMarks` gives the orders endpoint's id `['hub-blocked']`; `stepChips` gives `['In progress', 'Blocked']`; with an approval that adds a step, `goalCards(payload, draft)` gives `after: { done: 0, total: 2 }`; the Approve action posts to `.../approve` with `x-hub-page` and the typed note; a ruling in the payload renders "Decided by Todd".
- [ ] **Step 2: Run them and see them fail.** Run: `node --test tests/hub-page.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the three files.
- [ ] **Step 4: Run the whole suite.** Run: `npm test`. Expected: PASS.
- [ ] **Step 5: Dogfood.** Start `node hub/server.mjs`; create `projects/floorplan-weaver/hub.json` in the state folder (root this clone, repo `toddwbucy/floorplan-weaver`, `person` "Todd") and an empty plan; build this repo's map with the clone's scripts; with `propose.mjs ask`, propose stage one's remaining milestones as goals and Tasks 12-17 as steps. Todd opens `http://127.0.0.1:4370/p/floorplan-weaver/`, reviews the draft on the map, and approves. From here on, write this plan's statuses with `propose.mjs status`.
- [ ] **Step 6: Commit, push, open PR 2.** `git commit -m "code: goals, blockers and approvals on the map"`. Push `feat/hub-2-cockpit`; open a draft pull request "Hub stage one, part 2: the plan in the cockpit".

---

## Milestone 3: the session in the page (PR 3)

### Task 12: Engines, sessions in tmux, enabling Claude Code, new projects

**Files:**
- Create: `hub/lib/engines.mjs`, `hub/lib/sessions.mjs`, `tests/fixtures/fake-tmux.mjs`, `fake-alacritty.mjs`, `fake-claude.mjs`
- Modify: `hub/server.mjs`, `hub/front.html`, `tests/supply-chain.test.mjs`
- Test: `tests/hub-sessions.test.mjs`

**Interfaces:**
- Produces, in `hub/lib/engines.mjs`: `ENGINES = { 'claude-code': { name: 'Claude Code', program: 'claude', args({ sessionId, first, clone }): string[] } }`. `args`: `first ? ['--session-id', sessionId] : ['--resume', sessionId]`, then `--settings '{"enabledPlugins":{"floorplan@floorplan":false}}'`, `--append-system-prompt <text>`. The text: this project is in the hub; use the Floorplan scripts in `<clone>/skills/floorplan/scripts/` (not an installed Floorplan plugin); propose decisions with `node <clone>/hub/propose.mjs ask ...` and never write the plan file; write the day's statuses with `propose.mjs status`; references in messages such as `[goal g2 "..."]` name the hub's goals, steps, cards and documents; for a new project, draw the map first (an empty directory: a blueprint from a conversation with the person).
- Produces, in `hub/lib/sessions.mjs`:
  - `tmuxName(project): string`: `'fw-' + project` with every character outside `[A-Za-z0-9_-]` replaced by `_`.
  - `isRunning(project): boolean` (`tmux has-session -t =<name>`).
  - `openSession(project): { ok, error? }`: refuses with "Claude Code is not enabled for this project" unless `assistant.enabled`; if not running, `tmux new-session -d -s <name> -x 80 -y 50 -c <root> -- <PROGRAMS.claude> <engine args>` (first time: `crypto.randomUUID()`, saved as `sessionId`), then sets the `window-size` option the spike chose.
  - `openWindow(project)`: `alacritty --working-directory <root> --title <project> -e tmux attach-session -t =<name>`, detached.
  - Page-only endpoints: `POST /hub/api/projects/<name>/session` -> `openSession`; `POST .../window` -> `openWindow`; `POST /hub/api/projects` `{ dir }`: `realpath` must be an existing directory inside `projectsRoot` (`<stateDir>/settings.json`, default `~/Projects`); name from the base name made unique with `-2`, `-3`; `hub.json` from `defaultSettings` with `repos` found as git repositories in `dir` (`git remote get-url origin`, parsed to `owner/name`); empty `plan.json`. Returns `{ name }`. `GET /hub/api/folders` lists the directories directly under `projectsRoot`.
  - The front page: per project its waiting count and session state ("running", "stopped", "Claude Code off"), "Open"; "New project" with the folder list and a typed path.
  - Supply-chain: `tmux`, `alacritty`, `claude` started only from `hub/lib/sessions.mjs`; `git` only from `hub/server.mjs` or the module that reads remotes, only with `remote get-url origin`.

- [ ] **Step 1: Write the failing tests** with the fixtures recording their arguments: `tmuxName('my project.v2')` is `'fw-my_project_v2'`; with `assistant.enabled: false`, `openSession` refuses and no fixture is called; after `setAssistant({ enabled: true })`, the first open records `tmux new-session` with `--session-id <uuid>` and saves the id; opening again while running records nothing new; after the fake tmux reports no session, opening records `--resume <same uuid>`; a root named `-weird dir` reaches tmux as one `-c` argument; `POST /hub/api/projects` with `{"dir":"/etc"}` is refused, and with a folder under `projectsRoot` creates the project with `assistant.enabled: false`.
- [ ] **Step 2: Run them and see them fail.** Run: `node --test tests/hub-sessions.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the engines, sessions, endpoints and front page parts.
- [ ] **Step 4: Run them and see them pass.** Run: `node --test tests/hub-sessions.test.mjs tests/supply-chain.test.mjs`. Expected: PASS.
- [ ] **Step 5: Check by hand on the ThinkPad.** Enable Claude Code for this repository from the page, open its session, and ask it which Floorplan skill it uses; it should name the clone's scripts. If `--settings` does not turn the installed plugin off for the session, say so in the PR and rely on the appended instructions. (Inferred, not measured: that `enabledPlugins` in `--settings` applies per session.)
- [ ] **Step 6: Commit.** `git commit -m "code: each project's Claude Code session in tmux, enabled by choice"`

### Task 13: The session column

**Files:**
- Create: `hub/lib/mirror.mjs`, `hub/lib/transcript.mjs`, `skills/floorplan/assets/ui/77-hub-session.js`, `tests/fixtures/transcript.jsonl`
- Modify: `hub/server.mjs`, `skills/floorplan/assets/viewer.html` (the 16 terminal colours as `--term-0` ... `--term-15`, from the design system's `terminal` style)
- Test: `tests/hub-session.test.mjs`, `tests/hub-transcript.test.mjs`

**Spike findings, 2026-12-04:**

The mirror works for both things that would have stopped the plan: it shows Claude Code's permission prompts, and it follows a resize while an Alacritty client is attached. One assumption of Task 13 does not hold: with Claude Code's fullscreen renderer the pane has no tmux scrollback (finding 3). Claude Code 2.1.336, tmux 3.8, a ~100-line Node server polling every 250 ms.

1. **Prompts and menus (measured).** `capture-pane -p -e` shows the folder trust prompt, the `/` command menu and permission prompts ("Do you want to create hello.txt?" with 1. Yes / 2. Yes, and switch to accept edits / 3. No) exactly as the attached Alacritty window shows them (compared by screenshot). The selected option is marked by a pointer glyph and colour `38;5;153`, so no cursor is needed to see it. Up, Down and Enter sent with `send-keys` moved the selection and answered the prompt (one approved, one declined). Claude Code hides the cursor in menus (`#{cursor_flag}` 0) and shows it in its input (`#{cursor_flag}` 1, `#{cursor_x},#{cursor_y}` just after the typed text).
2. **Colour codes (measured).** Inside tmux Claude Code sends 256-colour SGR (`38;5;n`), bold and reset; no SGR code outside Task 13's list was seen. The capture also carries OSC 8 hyperlinks (`ESC ]8;id=...;url ESC \`), which the renderer must drop, as Task 13 already says. A 57-line SGR renderer drew the prompt and the menu correctly in Chromium.
3. **No tmux scrollback in fullscreen mode (measured).** With the user setting `"tui": "fullscreen"`, Claude Code runs in the alternate screen: `#{alternate_on}` 1, `#{history_size}` 0, and `capture-pane -S -2000` returns only the 40 screen lines (931 bytes). PageUp and PageDown scroll Claude Code's own transcript, and so do SGR wheel events sent with `send-keys -l` (`ESC [<64;10;10M` up, `ESC [<65;10;10M` down; 5 events moved 6 lines; `#{mouse_sgr_flag}` was 1). With `--settings '{"tui":"default"}'` (valid values are `default` and `fullscreen`; `classic` is refused with a settings error) the pane keeps tmux scrollback (1907 lines, 21 to 25 KB per capture, 4.6 to 4.9 ms per capture), but every `resize-window` duplicated 5 to 7 lines at the edge of scrollback and screen (`m=1174` to `m=1180` twice after two resizes; `q=334` to `q=340` three times after two more).
4. **CPU at 250 ms (measured** from `/proc/<pid>/stat`, self plus waited-for children, as a share of one core). Node with its two `tmux` calls per poll: 1.9 to 2.1%, the same idle, while thinking and while text streamed. tmux server: 0.1 to 0.25% (fullscreen), 0.5 to 0.7% (default renderer with 1900 lines of scrollback); 0.00% with no poll. The same poll at 100 ms: 4.5%; at 1000 ms: 0.5%. One poll took 3.9 ms on average. While Claude Code works its spinner changes the screen on nearly every poll (90 changes in 90 polls), so a working session pushes about 4 screens a second, 1 to 2 KB each in fullscreen.
5. **Resize beside Alacritty (measured).** `resize-window` sets the window's `window-size` to `manual` by itself (`show -w window-size` before: unset; after: `manual`; the man page says the same). With `latest` and an Alacritty client of 286x60 attached, the window took the client's size (286x59) at once; `resize-window` then switched it back to `manual`, and setting `latest` again snapped it back to 286x59. So `latest` cannot follow the page. With `manual`, `resize-window -x 100 -y 40` worked with Alacritty attached, and a key typed into the Alacritty window (sent through the compositor) left it at 100x40. Claude Code redrew at the new width within 260 ms. Alacritty shows the window at the page's size: a dotted margin when smaller than the window, and a panned part (offset shown in the status line) when larger (320x80 in a 286x60 client).
6. **Typing (measured).** `send-keys -l -t <target> -- <text>` delivered `-rf; echo hi`, accented Latin, Japanese, a check mark and an emoji exactly. A text starting with `-x` sent without `--` fails with "unknown flag -x". Multi-line text sent as one `send-keys -l` argument wrapped in `ESC [200~` ... `ESC [201~` arrived as one input (3 lines shown inline; 31 lines collapsed to "[Pasted text #1 +30 lines]", and Claude Code counted all 30 item lines). `set-buffer` plus `paste-buffer -p` did the same. The pane's `#{bracket_paste_flag}` was 1. Ctrl+U clears only one line of a multi-line input; `send-keys -N 60 BSpace` clears it all.
7. **Escape as Stop (measured).** 6 of 6 interrupts worked: while thinking (3; the message went back into Claude Code's input), while a Bash loop ran (1; "Interrupted", the loop process was gone) and while text streamed (2, one per renderer; output stopped at `k=63` and `q=360`). "esc to interrupt" left the status line within 110 ms each time (checked every 50 ms). When idle, one Escape does nothing, but two Escapes within about a second clear text typed into Claude Code's own input.
8. **First start in a new folder (measured).** Claude Code asks whether to trust the folder, with "No, exit" selected; the page shows it and Down, Enter answers it.
9. **Column width (measured, then inferred).** The spike's page, with a 892px column in the browser's default 17px monospace, asked for 84 to 85 columns, not 80. Whether 892px gives 80 columns depends on Atkinson Hyperlegible Mono's advance width (inferred; Task 13 measures the character width anyway).
10. **Wide characters (inferred, not measured).** tmux counts CJK and emoji as two cells; if the page's font falls back for them, the fallback's width may not be exactly two cells, and the rest of that line would drift.

**Changes to Task 13:**

- **Scrollback:** drop `-S -2000`. Capture the visible screen only: `tmux capture-pane -p -e -t =<name>:`. The column is a grid of the pane's rows, not a scrolling log, so "scrolled to the bottom unless Todd has scrolled up" goes. Scrolling back is Claude Code's own: the wheel over the screen sends new keys `WheelUp` and `WheelDown` (added to `KEYS`, sent with `send-keys -l` as `ESC [<64;1;1M` and `ESC [<65;1;1M`, only while `#{mouse_sgr_flag}` is 1); PageUp and PageDown stay as they are.
- **Renderer setting (lands in Task 12's engine args):** add `"tui":"fullscreen"` to the `--settings` JSON that already carries `enabledPlugins`, so the screen does not depend on the user's own setting and a resize never duplicates lines.
- **The `display` format** adds `#{cursor_flag}`; the page draws the cursor only when it is 1.
- **`window-size`: `manual`.** Task 12's `openSession` sets it right after `new-session` (`tmux set-option -w -t =<name>: window-size manual`); otherwise the first Alacritty attach snaps the window to Alacritty's size until the page's first resize. The Alacritty window then shows the page's size, with a margin or panning.
- **`resize`** sends rows as well as columns, from the column's height and the line height, so the grid fills the column.
- **Poll interval:** keep 250 ms (about 2% of one core per watched session). No change.
- **Paste method:** any text with a newline goes as one argument, `send-keys -l -t =<name>: -- '\e[200~' + text + '\e[201~'`, then `send-keys -t =<name>: Enter`. Remove any `\e[201~` inside the text first (inferred: it would end the paste early). No tmux buffer is needed.
- **Stop** sends one Escape per click and ignores further clicks for 1.5 s, since two Escapes close together clear Claude Code's input when it is idle.
- **Column width:** do not assume 80 columns at 892px; compute it from the measured character width, as the column already does.

**The history from the transcript (Todd, 2026-12-04):**

The live screen has no scrollback, so the column shows the conversation's history above it, read from Claude Code's own conversation file. What was measured on this machine (Claude Code 2.1.336, one session's file of 19.7 MB): the file is `<sessionId>.jsonl` in a folder under `~/.claude/projects/` named from the working directory (a folder such as `/home/alex/Projects/My_App` gives `-home-alex-Projects-My-App`: every character other than a letter or digit becomes `-`); one JSON record per line, 24 record kinds, most of them bookkeeping. Records of `type` `user` and `assistant` carry `message.content`: a string, or blocks of `type` `text`, `tool_use` (`name`, `input`), `tool_result` and `thinking`. Records also carry `uuid`, `timestamp`, `isSidechain` and `isMeta`. Not measured: whether `--resume` keeps writing to the same file.

- **Finding the file:** look for `<sessionId>.jsonl` in each direct subfolder of `<CLAUDE_CONFIG_DIR or ~/.claude>/projects/`; do not rebuild the folder name from the path. If `--resume` turns out to write a new file (Step 5 measures it), follow the newest `.jsonl` in the same folder changed after the session started, and save its id as `sessionId`.
- **What is shown:** a `user` record whose content is a string or text blocks, not `isMeta`, not `isSidechain` (Todd's messages); `assistant` text blocks (Claude Code's replies, drawn with the viewer's `md`); each `tool_use` as one line, "Used <name>" plus a short subject (`file_path`, `path`, `pattern`, `url`, or the first 80 characters of `command` or `description`), with anything the Health check's secret patterns match masked. Thinking, tool results, sidechain records and every other record kind are skipped; a line that does not parse is skipped.
- **Reading:** never the whole file on every change. On first watch, find where the last 200 shown entries start by reading back from the end; then read only what was appended since the last offset. A last line without its newline waits for the next read. A file that got shorter or was replaced (new inode) is read again from the start. Earlier entries load in pages of 200 when the page asks.
- **The column's split:** the history above, the live screen below, with a draggable line between them (remembered with the layout). The live screen gets at least 24 rows; `resize` sends the rows of its part, not of the whole column. The history keeps its place unless Todd is at the bottom, then follows new entries.
- **Privacy:** the hub reads only the file for the session it started, writes nothing under `~/.claude`, starts no program for it, and sends the entries only to its own page, behind the token. Task 16 adds one line about this to `docs/is-it-safe.md`.

**Interfaces:**
- Consumes: `sessions.mjs` (Task 12), `FloorplanHub.selection` (Task 10).
- Produces, in `hub/lib/mirror.mjs`:
  - `watch(project, onScreen): stop()`: while at least one page watches, every 250 ms runs `tmux capture-pane -p -e -t =<name>:` and `tmux display -p -t =<name>: '#{cursor_x} #{cursor_y} #{cursor_flag} #{pane_width} #{pane_height} #{mouse_sgr_flag}'`, and calls `onScreen({ text, cursor: { x, y, shown }, cols, rows, wheel })` only when either changed.
  - `sendText(project, text)`: `send-keys -l -t =<name>: -- <text>` then `send-keys -t =<name>: Enter`; multi-line text by the spike's paste method.
  - `sendKey(project, key)`: `key` must be one of `KEYS = ['Enter', 'Escape', 'Up', 'Down', 'Left', 'Right', 'Tab', 'BTab', 'BSpace', 'PageUp', 'PageDown', 'Home', 'End', 'Space']` or a single printable character (sent with `-l --`); anything else is refused.
  - `resize(project, cols, rows)`: `resize-window -t =<name> -x <cols> -y <rows>`, clamped to 40..400 and 10..200.
  - Endpoints: `GET /hub/api/projects/<name>/screen` (event stream, token): events `screen` and `history` (new entries); `GET .../history?before=<entry id>` (token): the 200 entries before it; page-only `POST .../keys` `{ text }` or `{ key }`, `POST .../resize` `{ cols, rows }`.
- Produces, in `hub/lib/transcript.mjs`:
  - `findTranscript(sessionId, env): string | null`.
  - `parseEntry(line): Entry | null`, `Entry = { id, at, who: 'you' | 'claude' | 'tool', text }` (`id` the record's `uuid`, plus a block index when one record gives several entries).
  - `follow(file, onEntries, { last = 200 }): stop()`: the reading rules above.
  - `before(file, id, count = 200): Entry[]`.
- Produces, in `ui/77-hub-session.js`:
  - `FloorplanHub.lib.ansiToHtml(text): string`: HTML-escapes every character; draws SGR only (0, 1, 2, 4, 7, 22, 24, 27, 30-37, 39, 40-47, 49, 90-97, 100-107, `38;5;n`, `48;5;n`, `38;2;r;g;b`, `48;2;r;g;b`; 3 and 23 ignored, since the design system has no italics); basic colours as `var(--term-N)`, 256 and true colour as inline `rgb()`; every other escape sequence (cursor moves, OSC, a cut-off sequence at the end) dropped.
  - `FloorplanHub.lib.chipText(sel): string`: `[goal g2 "Plan on the map"]`, `[step s3 "..."]`, `[card <id> "<name>"]`, `[pr <repo>#<n>]`, `[passage <document> "<first 80 characters>"]`; quotes inside labels replaced with `'`.
  - The column: header "Claude Code" with the rule line "Edits this project's files." and "Open in a window"; the history (entries built with `textContent`, replies through `md`; "You" and "Claude Code" as words, the tool lines quieter; dates and times absolute), then the draggable split, then the screen in the `terminal` style, a grid of the pane's rows; chips above the input from `select` events, each removable; the input sends `chips + ' ' + message` with Enter; a click into the screen sends keys straight to the pane until Escape or a click back in the input; Stop sends `Escape`. Its width change calls `resize` with `floor((width - padding) / charWidth)` columns.
  - With Claude Code off: the column says "Claude Code is not enabled for this project", what enabling means (it reads this project's files and sends them to Anthropic), and an "Enable Claude Code" button calling `.../assistant` then `.../session`.

- [ ] **Step 1: Write the failing tests:**

```js
test('terminal output is shown as text, never as markup', () => {
  assert.equal(lib.ansiToHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
});
test('colours are drawn and other sequences dropped', () => {
  const html = lib.ansiToHtml('\x1b[1;31mred\x1b[0m \x1b]0;title\x07\x1b[2Jok\x1b[38;2;1;2;3mx\x1b[');
  assert.match(html, /<span[^>]*var\(--term-1\)[^>]*>red<\/span>/);
  assert.doesNotMatch(html, /title|\x1b|\[2J/);
  assert.match(html, /rgb\(1, ?2, ?3\)/);
});
test('chips are short plain references', () => {
  assert.equal(lib.chipText({ kind: 'goal', id: 'g2', label: 'Plan "on" the map' }), `[goal g2 "Plan 'on' the map"]`);
});
test('typed text reaches tmux as one literal argument', async () => { /* withHub + fake-tmux: POST keys { text: '-rf; echo hi' } with pageKey -> recorded ['send-keys','-l','-t','=fw-x:','--','-rf; echo hi'] then Enter */ });
test('keys outside the list are refused', async () => { /* { key: 'C-b' } -> 400; nothing recorded */ });
test('only the page types into the session', async () => { /* POST keys with token but no x-hub-page -> 403 */ });
test('the screen stream sends only changes', async () => { /* fake-tmux returns the same screen twice, then a new one -> two screen events */ });
```

In `tests/hub-transcript.test.mjs`, with a small made-up `tests/fixtures/transcript.jsonl` (no real conversation; anything secret-looking assembled at run time):

```js
test('only messages, replies and tool names are shown', () => { /* user string -> you; assistant text -> claude; tool_use Bash {command} -> tool "Used Bash: <first 80>"; thinking, tool_result, isMeta, isSidechain, unknown types, a broken line -> nothing */ });
test('a secret in a tool line is masked', () => { /* command with a FAKE token -> the value absent from the entry text */ });
test('follow reads only what was appended', async () => { /* append two lines, one without its newline -> one entry; finish the line -> the second */ });
test('a replaced or shorter file is read again', async () => { /* truncate and rewrite -> entries from the new content only */ });
test('earlier entries load in pages', () => { /* 450 shown entries; follow starts at the last 200; before(oldest id) gives the 200 before */ });
test('the transcript is found by session id', () => { /* CLAUDE_CONFIG_DIR temp folder with projects/x/<id>.jsonl -> that path; unknown id -> null */ });
test('history text is never markup', () => { /* loadUi 77-hub-session.js; a reply '<img src=x onerror=alert(1)>' -> no img element */ });
```

- [ ] **Step 2: Run them and see them fail.** Run: `node --test tests/hub-session.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `mirror.mjs`, the endpoints and `77-hub-session.js`.
- [ ] **Step 4: Run the whole suite.** Run: `npm test`. Expected: PASS.
- [ ] **Step 5: Check by hand on the ThinkPad.** In this repository's page: talk with the session; scroll the history back past the first screen and see earlier messages load; stop the tmux session, open it again (it resumes) and note whether the conversation file is the same or a new one; answer one permission prompt from the page with the arrow keys and Enter; select a goal and send it as a chip; Stop an answer; widen the column and see Claude Code rewrap; open in a window and see the same conversation; close the page and reopen it with the conversation intact.
- [ ] **Step 6: Commit, push, open PR 3.** `git commit -m "code: the project's Claude Code session in the page"`. Push `feat/hub-3-session`; open a draft pull request "Hub stage one, part 3: the session in the page".

---

## Milestone 4: the week and the documents (PR 4)

### Task 13c: The session column as a chat (replaces the terminal mirror)

Todd, 2026-12-04, after trying Tasks 12 and 13's terminal mirror: a normal chat frontend instead (spec: "The session in the page", approach A). The trial's findings are in the spec; the trial script is `scratchpad/spike-chat/spike.mjs` (not committed).

**Files:**
- Create: `hub/lib/chat.mjs` (one Claude Code process per project in stream-json mode: start, send, answer, interrupt, stop, events), `skills/floorplan/assets/ui/77-hub-chat.js` (the column), `tests/fixtures/fake-claude-chat.mjs` (a stand-in `claude` that speaks the same lines: reads stream-json from stdin, writes `system:init`, `stream_event` deltas, `assistant` text and `tool_use`, a `control_request can_use_tool` when asked to use a tool, obeys `control_response`, honours an interrupt, writes `result`), `tests/hub-chat.test.mjs`
- Modify: `hub/lib/engines.mjs` (the Claude Code engine gives the chat's argv: `-p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --permission-prompt-tool stdio --settings <the existing settings JSON without "tui">` plus `--session-id <id>` or `--resume <id>`), `hub/server.mjs` (routes below; the screen/keys/resize routes go), `hub/lib/sessions.mjs` (keeps `openWindow`, which now runs Alacritty with `claude --resume <id>` in the project's folder; the tmux functions go), `hub/lib/transcript.mjs` (kept as built), `tests/supply-chain.test.mjs` and `docs/is-it-safe.md` (tmux leaves the programs list; the chat's `claude` argv pinned), the Task 12/13 tests that tested tmux
- Remove: `hub/lib/mirror.mjs`, `skills/floorplan/assets/ui/76-hub-terminal.js`, `skills/floorplan/assets/ui/77-hub-session.js` (its history rendering, chips and Enable button move into `77-hub-chat.js`), `tests/fixtures/fake-tmux.mjs` and the mirror tests

**Interfaces:**
- Consumes: `transcript.mjs` (`findTranscript`, `parseEntry`, `follow`, `before`, masking), `record.mjs` (`setAssistant`, `setSessionId`), `engines.mjs` (`ENGINES`), `programs.mjs` (`PROGRAMS.claude`, `PROGRAMS.alacritty`), the page-only `x-hub-page` check, `FloorplanHub` (`slots.session`, `on`, `select`, chips from the selection), `Floorplan.md`.
- Produces:
  - `chat.mjs`: `openChat(project, settings, env) -> Chat`; `Chat.send(text)`; `Chat.answer(requestId, { behavior: 'allow' | 'deny', message?, suggestion? })`; `Chat.interrupt()`; `Chat.stop()`; `Chat.on('event', fn)`; `Chat.state` is `idle | working | asking | terminal | stopped`. One Chat per project; a second `openChat` returns the same one. The process is spawned with an argument array, never a shell, in the project's folder; its stdin stays open between messages. If it exits, the next `send` starts it with `--resume`.
  - Page events on the existing stream: `chat` with `{ kind: 'text', id, delta }` (streamed reply text), `{ kind: 'message', entry }` (a finished entry in the history's `Entry` shape), `{ kind: 'tool', name, subject }`, `{ kind: 'question', requestId, tool, subject, description, suggestions: [{ id, label }] }`, `{ kind: 'answered', requestId, behavior }`, `{ kind: 'state', state }`, `{ kind: 'problem', text }`.
  - Routes, all page-only (`x-hub-page`): `POST /hub/api/projects/<name>/chat/send {text, refs}`, `POST .../chat/answer {requestId, behavior, message?, suggestion?}`, `POST .../chat/stop`, `POST .../window` (Continue in a terminal). `GET .../history?before=` stays.
  - Stop sends the interrupt control request (`{ type: 'control_request', request_id, request: { subtype: 'interrupt' } }`); if no turn ends within 3 s, the hub ends the process (SIGINT, then SIGKILL after 2 s); the next message resumes.
  - "Continue in a terminal": the hub waits for the turn in progress, ends its process, sets state `terminal`, runs `alacritty --working-directory <dir> -e claude --resume <id>` (argument array; the folder never in a format string), and when that child exits sets state `idle`.
  - Questions are kept by the hub until answered; a page that connects gets the open ones. An answer for a request that is not open is refused. Questions are not written to the plan's record (they are Claude Code's, not the plan's).

- [ ] **Step 1: Write the failing tests** in `tests/hub-chat.test.mjs`, with the stand-in `claude` (never the real one; `assertFakePrograms` covers it):
  - `openChat` spawns the engine's argv exactly (`-p`, both formats, `--verbose`, `--include-partial-messages`, `--permission-prompt-tool stdio`, the settings JSON, `--session-id <id>` the first time and `--resume <id>` after the id is recorded), in the project's folder, without a shell.
  - `send('hi')` writes one line `{"type":"user","message":{"role":"user","content":"hi"},"parent_tool_use_id":null,"session_id":"<id>"}`; refs are sent as the plain prefix chips used today.
  - Streamed deltas become `text` events in order and one `message` event at the end; `tool_use` becomes one `tool` event with a masked subject (a test secret assembled at run time is masked).
  - A `can_use_tool` request becomes a `question` event; `answer(id, {behavior:'allow'})` writes a `control_response` with `allow` and the original input; `deny` with the message; a suggestion id sends that suggestion back as `updatedPermissions`; an unknown request id is refused; a page that connects after the question gets it.
  - `interrupt()` writes the interrupt request; a stand-in that ignores it is ended after 3 s and the next `send` resumes.
  - The process exits: state `stopped`, then the next `send` restarts it with `--resume`.
  - "Continue in a terminal": the stand-in Alacritty receives `--working-directory <dir> -e claude --resume <id>`; the state is `terminal` until it exits; a `send` while `terminal` is refused with a plain reason.
  - Every chat route without `x-hub-page` is 403 and starts nothing; with Claude Code off, `send` is refused and nothing is spawned.
  - The column (`loadUi`): history entries and streamed text render as text (a hostile reply shows as text); a question card has Allow, Deny and the suggestion's label; Enter sends, Shift+Enter makes a new line; Stop shows only while working; the input waits with a plain line in `terminal`; the Enable button shows only when Claude Code is off and says enabling lets Claude Code read and change the project's files.
  - `tests/supply-chain.test.mjs`: tmux is no longer an allowed program; `claude` is started only from `chat.mjs` (and `engines.mjs` gives its argv); no network call in `chat.mjs`.
- [ ] **Step 2: Run them and see them fail.** Run: `node --test tests/hub-chat.test.mjs tests/supply-chain.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `chat.mjs`, the routes, the column, the engine argv, the window change; remove the mirror, the terminal renderer, the keys and resize routes, the tmux functions and their tests; update `docs/is-it-safe.md`.
- [ ] **Step 4: Run the suite.** Run: `npm test`. Expected: PASS, with no test that runs tmux or the real `claude`.
- [ ] **Step 5: By hand with Todd (the controller runs this).** Enable Claude Code on floorplan-weaver; send a question; watch the reply stream; ask for a file change in a scratch file and answer the permission card both ways; Stop a long reply; Continue in a terminal and come back.
- [ ] **Step 6: Commit.** `git commit -m "code: the session column is a chat with Claude Code, not a terminal mirror"`

### Task 13b: Types for every hub shape, checked by the TypeScript compiler

Runs after Task 13c and after the week branch is rebased onto it, so its types cover the chat's events and Task 14's shapes. `ScreenEvent` in the list below is replaced by the chat's `ChatEvent` union (tagged by `kind`).

Todd, 2026-12-04: "we should properly type what we have so we can extend it safely latter on!" Weaver-Web is Rust; in stage two its structs lead and generate the TypeScript definitions (`ts-rs` or `specta`), which replace this task's hand-written types file. No rewrite to TypeScript: the files stay `.mjs`, no build step, no dependency.

**Files:**
- Create: `hub/types.d.ts` (every shape, one place), `hub/jsconfig.json` (`checkJs`, `strict`, `noEmit`, `module`/`target` for Node 18 ESM, `include`: `hub/**/*.mjs`, `skills/floorplan/assets/ui/7*-hub*.js`), `tests/types.test.mjs`
- Modify: every file under `hub/` and the `ui/7*-hub*.js` files (JSDoc `@typedef {import(...)}` / `@param` / `@returns` on every exported function and on the page's `FloorplanHub`), `hub/lib/record.mjs` and `hub/lib/plan.mjs` (the decider as a principal), `.github/workflows/test.yml` (one job step), `docs/development.md` (how to run the check)
- Test: `tests/types.test.mjs`, the existing hub tests

**Interfaces:**
- Produces, in `hub/types.d.ts`, with names that say what they are and shapes `serde` maps cleanly (every union tagged by a `kind` string; ids and dates as strings, dates `YYYY-MM-DD`, times ISO-8601; no field that is sometimes one type and sometimes another; optional fields marked optional, never `null` and absent both):
  - Stored: `Settings` (hub.json, with `schemaVersion: 1`), `Plan` (`schemaVersion: 1`, `goals: Goal[]`, `steps: Step[]`, `rulings: Ruling[]`), `Goal`, `Step` (with `history: Record<Date, StatusEntry[]>` or the shape the record uses, `prs?: PrLink[]`), `Ruling`, `Question` (questions.json), `Change` (`{ op, kind, id, value? }`), `Block`.
  - The decider: `Principal = { kind: 'person', personId: string, name: string } | { kind: 'server' }`, mirroring Weaver-Web's `Principal::Person { person_id }` and `Principal::Server`. A ruling keeps `by: string` (the name shown, "Decided by Todd") and gains `byPrincipal: Principal`. In stage one `personId` is `local:<settings.person>`; stage two's IAM supplies the real id. One function, `decider(settings): Principal`, in `hub/lib/record.mjs`, is the only place a ruling's principal is made.
  - Sent: `Payload`, `Approval = DecisionApproval | MergeApproval` (tagged by `kind`), `Blocker`, `Conflict`, `Pr`, `PrStatus`, `Stack`, `Diff`, `ProjectSummary` (the list), the event messages (`PlanEvent`, `ProblemEvent`, `ChatEvent`, `HistoryEvent`), the chat's process lines it reads and writes (`StreamLine`, `ControlRequest`, `ControlResponse`), `Entry` (history), API request and response bodies (`ApproveBody`, `WriteResult = { ok: true, ... } | { ok: false, problems?: string[], error?: string }`).
  - Existing stored files without `schemaVersion` read as version 1; every write adds it.
- `npm run types` is NOT added (no package.json scripts change beyond what exists, and no dependency). The check runs as `npx --yes -p typescript@5 tsc -p hub/jsconfig.json`; CI runs it in its own step on Linux with Node 22 only.

- [ ] **Step 1: Write the failing tests** in `tests/types.test.mjs`: every exported function in `hub/**/*.mjs` has a JSDoc `@returns` or `@type` (a source scan); `hub/types.d.ts` names each shape listed above; `decider({ person: 'Todd' })` is `{ kind: 'person', personId: 'local:Todd', name: 'Todd' }`; an approve writes a ruling with `by: 'Todd'` and `byPrincipal` equal to `decider(settings)`; a plan file without `schemaVersion` reads, and the next write has `schemaVersion: 1`; the supply-chain test still finds no dependency and no lockfile.
- [ ] **Step 2: Run them and see them fail.** Run: `node --test tests/types.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the types file, the JSDoc, `decider`, `schemaVersion`, the CI step.
- [ ] **Step 4: Run the compiler and the suite.** Run: `npx --yes -p typescript@5 tsc -p hub/jsconfig.json && npm test`. Expected: no type errors; PASS. Fix real type errors in code; never silence one with `any` or `@ts-ignore` without a comment saying why.
- [ ] **Step 5: Commit.** `git commit -m "code: every hub shape typed, checked by the TypeScript compiler, ready for Weaver-Web's types"`

### Task 14: Pull requests: the week strip and merge approvals

**Files:**
- Create: `hub/lib/github.mjs`, `skills/floorplan/assets/ui/75-hub-strip.js`, `tests/fixtures/fake-gh.mjs`
- Modify: `hub/server.mjs`, `hub/lib/computed.mjs`, `ui/73-hub-approvals.js`, `tests/supply-chain.test.mjs`
- Test: `tests/hub-github.test.mjs`

**Interfaces:**
- Produces, in `hub/lib/github.mjs`:
  - `fetchPrs(repo, { since }): Promise<{ status: 'ok'|'missing'|'signed-out'|'error', message?, items: Pr[] }>`: `gh pr list -R <repo> --state all --limit 200 --search "updated:>=<since>" --json number,title,url,state,isDraft,createdAt,mergedAt,closedAt,headRefName,baseRefName,statusCheckRollup,reviewDecision`, 30 second timeout. `Pr = { repo, number, title, url, state, draft, opened, closed: string|null, merged: boolean, head, base, checks: 'passing'|'failing'|'pending'|'none', review: 'approved'|'changes requested'|'waiting'|'none' }`.
  - `stacks(prs): { root: number, members: number[] }[]`: a PR whose base is another PR's head joins its stack.
  - The server refreshes each project's repositories every 15 minutes and on page-only `POST .../refresh`; `since` is 14 days before today. `computed.mjs` adds `prs` and, for every open non-draft PR whose base is the repository's default branch (`main`), an `Approval` of kind `merge` (stacked children inside their base's card as "Stacked: merges into its base, not into main", with no button).
- `73-hub-approvals.js`: merge cards with the mark "pull request", the repository and number in `mono`, review and check status as marks; Approve disabled with the reason "Merging from the hub needs write access to GitHub, which stage one does not have"; "Open on GitHub" link; Review on map selects the steps listing that PR.
- `75-hub-strip.js`: a band under the map in the map column: 14 days ending today, one lane per repository plus a lane for rulings and reports (dots); a bar per stack from its first PR's `opened` to its last `closed` or today, `blocked` from the day a linked step stuck; clicking a bar selects its steps and cards; with a selection, unlinked bars are dimmed; the design system's WeekStrip look ("git tree"). When `status` is not `ok`, the strip says so ("GitHub is not signed in on this computer: run gh auth login") and the rest works.
- `FloorplanHub.lib.stripBars(payload, today): { lane, root, startDay, endDay, blockedFrom: number|null, steps: string[] }[]`, days counted 0..13 from the strip's first day.
- Supply-chain: `gh` started only from `hub/lib/github.mjs`, only with `pr list`, `pr view` or `auth status`.

- [ ] **Step 1: Write the failing tests** with `fake-gh.mjs` (canned JSON; by env, not installed, signed out, or sleeping 60 seconds): `fetchPrs` maps the fields; a PR based on another's head forms one stack; signed out gives `status: 'signed-out'` without throwing; the sleeping gh gives `status: 'error'` within the timeout; an open PR into `main` yields a merge approval and its stacked child does not; `FloorplanHub.lib.stripBars(payload, today)` gives one bar per stack with the right start and end days.
- [ ] **Step 2: Run them and see them fail.** Run: `node --test tests/hub-github.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `github.mjs`, the refresh loop, the merge cards and `75-hub-strip.js`.
- [ ] **Step 4: Run them and see them pass.** Run: `node --test tests/hub-github.test.mjs tests/supply-chain.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "code: pull requests on the week strip and in Approvals"`

### Task 14b: The strip's date range

Todd, 2026-12-04, trying the strip: it is fixed at the last two weeks; "that should be a date range"; custom dates, with quick choices.

**Files:**
- Modify: `skills/floorplan/assets/ui/75-hub-strip.js` (the range control and drawing any range), `hub/server.mjs` (a strip route for a range; reading pull requests far enough back), `hub/lib/computed.mjs` and/or `hub/lib/github.mjs` (strip days and bars for a given range), `tests/hub-github.test.mjs`, `tests/hub-page.test.mjs` (or the strip's page tests)

**Interfaces:**
- Consumes: `stripDays`, `stripBars`, `dateIn(settings.timeZone)`, the pull request cache and its refresh (one in flight per project), `FloorplanHub` and the strip's slot.
- Produces:
  - The strip's header has a range control: buttons "1 week", "2 weeks", "4 weeks" and "Custom". Custom shows two date fields, From and To, and an Apply button. The default is 2 weeks ending today in `settings.timeZone`. The choice is remembered per project in the page's local storage; a remembered preset ("2 weeks") keeps ending today on later days, a remembered custom range keeps its dates.
  - Rules: From is on or before To; To is at most today; a range is 1 to 182 days. A range that breaks a rule is not applied and the control says why in plain words.
  - The title reads "Last two weeks" (and "Last week", "Last four weeks") for a preset and "<From> to <To>" for a custom range, dates absolute, as the header shows today.
  - Days keep their width: a longer range scrolls sideways, starting scrolled to its end; the today line shows when today is in the range.
  - `GET /hub/api/projects/<name>/strip?from=YYYY-MM-DD&to=YYYY-MM-DD` (token, read-only) returns `{ days, bars, rulings }` for that range in the same shapes the payload uses today; the pushed payload keeps the default two weeks. A page with another range asks the route again after each payload push.
  - Pull requests are read back to the earliest From any page asked for in the last hour (never earlier than 182 days before today), through the same read-only `gh pr list --search updated:>=<since>`; a wider range triggers one refresh, and the strip shows "Reading..." until it arrives. The `--limit` rises with the range as needed (at most 1000) and the strip says so plainly if the limit was reached.

- [ ] **Step 1: Write the failing tests:** strip days and bars for a 1-day, a 7-day and a 60-day range (bars cut at the range's ends, a bar that spans the edge drawn to it); the route validates dates (bad format, From after To, To after today, over 182 days: 400 with a plain reason) and is read-only; a request for a wider range causes one `gh` refresh with the earlier `since` and the stand-in gh sees it; the page: presets and Custom draw, Apply with a broken range shows the reason and keeps the old range, the choice survives a reload, a preset keeps ending today.
- [ ] **Step 2: Run them and see them fail.** Run: `node --test tests/hub-github.test.mjs tests/hub-page.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the suite.** Run: `npm test`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "code: the strip shows any date range, with quick choices"`

### Task 15: The document column

**Files:**
- Create: `hub/lib/documents.mjs`, `skills/floorplan/assets/ui/76-hub-documents.js`
- Modify: `hub/server.mjs`, `hub/lib/computed.mjs`
- Test: `tests/hub-documents.test.mjs`

**Interfaces:**
- Produces, in `hub/lib/documents.mjs`:
  - `indexDocuments({ reportsDir, root }): Doc[]`, `Doc = { id, source: 'report'|'docs', file, title, date, about: string[], summary, kind: 'md'|'html', text }`. `id` is `r:<file>` for reports, `d:<path under docs/>` for the project's `docs/**/*.md`. Markdown header: a leading `---` block with `title:`, `date:`, `about:` (comma-separated goal ids, step ids or card references). HTML header: `<meta name="hub:about">` and `<meta name="hub:date">`. Without a header: title from the first `# ` line or `<title>`, date from a leading `YYYY-MM-DD` in the file name, `about` empty. `text` is plain text capped at 20,000 characters.
  - `GET /hub/api/projects/<name>/documents/<id>`: Markdown as JSON `{ title, markdown }`, drawn by the page with `window.Floorplan.md`; HTML as its own page with `withPolicy(html, 'export')`. The file must match `/^[A-Za-z0-9._ -]+\.(md|html)$/` for reports, and its `realpath` must lie inside the reports folder or `<root>/docs/`; else 404.
- `FloorplanHub.lib.searchDocs(docs, query): Doc[]`: case-insensitive over title, summary and text; every word must match.
- `76-hub-documents.js`: the Document column: a search (title, summary and text, case-insensitive, every word must match) and the list newest first, reports and docs marked apart; one document shown at a time, Markdown in the column at 18px and under 760px wide, HTML in an `<iframe sandbox="allow-scripts">` (no same-origin); its links to goals, steps and cards, and the reverse in Details; selecting text in a Markdown document offers "Add to message", which makes a `passage` selection (for an HTML report the button is disabled with the reason "Passages can be added from Markdown documents only").

- [ ] **Step 1: Write the failing tests:** a Markdown report with a header is indexed with its `about` list; an HTML report named `2026-12-02-morning-review.html` with no header is listed with that date and its `<title>`; this clone's spec under `docs/superpowers/specs/` is listed as `source: 'docs'`; `documents/r:..%2F..%2Fetc%2Fpasswd` and a symlink in `docs/` pointing outside are 404; an HTML report is served with `connect-src 'none'`; `FloorplanHub.lib.searchDocs(docs, 'morning review')` matches only documents with both words.
- [ ] **Step 2: Run them and see them fail.** Run: `node --test tests/hub-documents.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `documents.mjs`, the endpoint and `76-hub-documents.js`.
- [ ] **Step 4: Run them and see them pass.** Run: `node --test tests/hub-documents.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit, push, open PR 4.** `git commit -m "code: reports and the project's own docs beside the session"`. Push `feat/hub-4-week-documents`; open a draft pull request "Hub stage one, part 4: the week and the documents".

---

## Milestone 5: running it every day (PR 5)

### Task 16: The hub as a user service, and the docs

**Files:**
- Create: `hub/floorplan-weaver-hub.service`, `docs/hub.md`
- Modify: `CLAUDE.md`, `README.md` (a short "This fork" section at the top), `docs/development.md` (the hub's layout and tests)
- Test: `tests/hub-docs.test.mjs`

**Interfaces:**
- Produces:
  - A systemd user unit: `ExecStart=<node> <clone>/hub/server.mjs --no-open`, `Restart=on-failure`. Installing it is Todd's command, given in `docs/hub.md` (copy to `~/.config/systemd/user/`, `systemctl --user daemon-reload`, `systemctl --user enable --now floorplan-weaver-hub`); this plan does not install it.
  - `docs/hub.md`: starting the hub; adding a project; enabling Claude Code and what it means; the session column; the propose commands; where the record lives; backups (the state folder is outside git; ask whoever looks after the machine's backups to cover it).
  - `CLAUDE.md`: a private fork with no upstream; the hub's layout; the commands (`npm test`, `node hub/server.mjs`, `node hub/propose.mjs ...`); the rules (127.0.0.1 only; outside traffic only Claude Code and read-only `gh`; the record outside every repository; only the page approves and types into the session; Claude Code optional; the design system governs the look).
  - `tests/hub-docs.test.mjs`: every `hub/propose.mjs` command and every `/hub/api/` path named in `docs/hub.md` exists in the code; the unit names `hub/server.mjs`.

- [ ] **Step 1: Write the failing test** as above.
- [ ] **Step 2: Run it and see it fail.** Run: `node --test tests/hub-docs.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Write** the unit and the docs.
- [ ] **Step 4: Run the whole suite.** Run: `npm test`. Expected: PASS.
- [ ] **Step 5: Commit, push, open PR 5.** `git commit -m "docs: running the hub every day"`. Push `feat/hub-5-every-day`; open a draft pull request "Hub stage one, part 5: running it every day".

### Task 17: Stage one's done test

**Files:** none new.

- [ ] **Step 1:** With the hub running as a service (after Todd installs the unit), Todd opens this project's page and talks with the session in it about the next piece of work (stage two's design questions), with the spec open in the document column.
- [ ] **Step 2:** The session proposes with `propose.mjs ask`; Todd reviews the draft and its conflicts on the map and approves with a note; the ruling shows "Decided by Todd" in the goal's details; the goal's progress moves as the session writes `done` statuses; this work's pull requests show on the strip and the open ones into main in Approvals.
- [ ] **Step 3:** Record the outcome as a report in the project's reports folder, linked to the stage-one goals. Stage one is done.
