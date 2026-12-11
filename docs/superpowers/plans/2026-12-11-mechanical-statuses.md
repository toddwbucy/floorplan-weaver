# Statuses From the Pull Requests (step t21) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One button, **Check the PRs**, reads GitHub and sets the status of every step that has a pull request, newest change winning, with the page saying who set each status.

**Architecture:** A pure module (`hub/lib/mechanical.mjs`) turns what GitHub says about a step's pull requests into a status, a note, a headline and an event time, and decides against the step's `set` stamp whether it moves. `github.mjs` gains one read-only `gh pr view` read per pull request and parses CodeRabbit's verdict. The record writes the moves in one queued write. The server's `check` action runs the read and the write; the timer goes. The page's Refresh becomes Check the PRs, and each step says who set its status.

**Tech Stack:** Node 18+, plain JavaScript with `// @ts-check` and JSDoc, `node:test`, no dependencies.

**Spec:** `docs/superpowers/specs/2026-12-07-mechanical-statuses-design.md` (approved on the hub as q-mxj4i3e6).

## Global Constraints

- The hub listens on 127.0.0.1 only; `gh` stays read-only with the same three commands (`pr list`, `pr view`, `auth status`), started with an argument array.
- The record stays in `~/.local/state/floorplan-weaver/`; rulings are never edited. Statuses are written with no ruling, through the same queued path as `setStatus`.
- Each hub file is `// @ts-check` with JSDoc; every shape is named in `hub/types.d.ts` (`tests/types.test.mjs`); `docs/hub.md` is checked by `tests/hub-docs.test.mjs`.
- No dependencies, no new programs. The real `gh` is never run in tests: `tests/fixtures/fake-gh.mjs` answers.
- Words on the page are plain, follow the design system, keep the large type.
- The reviewer's login is the constant `coderabbitai` (GitHub may show `coderabbitai[bot]`; both count).
- `schemaVersion` stays 1; `set` is optional and validated when present.

## Rulings made while planning (from reading real `gh pr view` output on 2026-12-11)

- **`set.at` is a Moment as the codebase writes one** (`new Date().toISOString()`), the same shape as a ruling's `at`, as the design says; times compare with `Date.parse`. The design's "with the zone offset" is met by the project's time zone being applied when a date is shown or a history day is chosen.
- **CodeRabbit's count** is read from either summary form: `Actionable comments posted: N` or `**N actionable comment(s) inline**`.
- **A CodeRabbit review with no count, state `COMMENTED`** (it posts these when it replies in a thread, often with an empty body) is not a verdict and is skipped.
- **The summary comment carries no edit time in `gh pr view`.** A clean verdict read from it is timed by the first press that saw it clean on that commit, kept in `.seen.json` with the draft changes, but never earlier than CodeRabbit's latest review on that commit. A clean pass therefore moves a step that was set by hand before the press, which is what the button is for.

## Review Focus

1. A pull request linked twice (in `prs` and as a link, repo names in different case): counted once, not "and 1 more".
2. A hand status logged after a pull request event, then a press: the step stays (newest wins), and a second press for the same event writes nothing.
3. CodeRabbit clean on an older commit while a newer commit is unreviewed: in review, never waiting on you.
4. `gh` failing, signed out, or one linked pull request gone: no step moves on what could not be read, and the press says which could not be read.
5. A press while a hand edit of `plan.json` waits for a ruling: the moves land and the hand edit stays flagged, as with `setStatus`.

Each line has its test in the task that owns the code (Tasks 1, 4, 3, 6 and 5).

## File Structure

- `hub/lib/plan.mjs`: `stepPrs(step)`, the one helper for a step's pull requests; validation of `set`.
- `hub/lib/computed.mjs`: `pullRequests` and `prsByStep` use `stepPrs` (so the strip, blockers and conflicts see linked pull requests).
- `hub/lib/github.mjs`: `fetchPrView(repo, number)` and `verdictOf(view, head)`.
- `hub/lib/mechanical.mjs` (new, pure): `prSignal`, `stepSignal`, `noteSeen`, `planMoves`.
- `hub/lib/record.mjs`: `setStatus` writes `set` by hand; `applyMoves`, `readSeen`, `writeSeen`.
- `hub/server.mjs`: the `check` action; `.seen.json` kept on every read; no timer.
- `skills/floorplan/assets/ui/70-hub.js`, `75-hub-strip.js`, `74-hub-goals.js`: the button, its report, the "set by" line.
- `tests/fixtures/fake-gh.mjs`: answers `pr view`.
- Tests: `tests/hub-step-prs.test.mjs`, `tests/hub-mechanical.test.mjs` (new); `tests/hub-github.test.mjs`, `tests/hub-status-headline.test.mjs`, `tests/hub-server.test.mjs` (added to).
- `hub/types.d.ts`, `docs/hub.md`, `CHANGELOG.md`.

---

### Task 1: One helper for a step's pull requests, and the `set` stamp's shape

**Files:** Modify `hub/lib/plan.mjs`, `hub/lib/computed.mjs:73-125`, `hub/types.d.ts`. Test: `tests/hub-step-prs.test.mjs` (new).

**Interfaces:**
- Produces: `stepPrs(step: Partial<Step> | null | undefined): PrLink[]`, the step's `prs` plus every link whose url matches `^https://github\.com/<owner>/<repo>/pull/<n>(?:[/?#].*)?$`, in that order, de-duplicated by `repo` (case-insensitive) and number, keeping the first spelling.
- Produces: types `StatusSet = { at: Moment, by: 'hand' } | { at: Moment, by: 'pr', pr: PrLink }`, `Step.set?: StatusSet`.

- [ ] **Step 1: Write the failing tests** in `tests/hub-step-prs.test.mjs`:
  - `stepPrs gives the prs and the GitHub pull request links, once each`: a step with `prs: [{repo:'o/shop', number: 7}]` and links to `https://github.com/O/Shop/pull/7`, `https://github.com/o/shop/pull/9/files`, `https://github.com/o/shop/issues/3`, `https://example.com/o/shop/pull/4` gives `[{repo:'o/shop',number:7},{repo:'o/shop',number:9}]`.
  - `a pull request linked with propose.mjs link shows on the strip, the blockers and the conflicts`: `pullRequests(settings, prs, plan, tz)` gives item 9's `steps` as `['s1']` when s1 has only the link; `prsByStep(plan, pulls).s1` holds number 9.
  - `the plan accepts a set stamp and names a bad one`: `validatePlan` passes `{at:'2026-12-07T20:32:05.000Z', by:'hand'}` and `{at:…, by:'pr', pr:{repo:'o/shop', number:12}}`; for `{by:'hand'}`, `{at:'yesterday', by:'hand'}`, `{at:…, by:'pr'}` and `{at:…, by:'robot'}` it gives a problem matching `/Step s1: "set"/`.
  - `a question cannot set a step's set stamp`: `applyChanges` with `value: { set: {...} }` gives a problem matching `/set by the hub/`.
- [ ] **Step 2:** `node --test tests/hub-step-prs.test.mjs`. Expected: FAIL (`stepPrs` is not exported).
- [ ] **Step 3: Implement.** `stepPrs` in `plan.mjs` (exported). `validatePlan` checks `set` when present (`at` a string `Date.parse` reads, `by` `hand` or `pr`, with `pr` a `{repo, number}` like `prs`). `applyChanges` refuses `value.set` for add and update: `${label}: "set" is written by the hub when a status changes`. `pullRequests` and `prsByStep` loop over `stepPrs(s)` instead of `s.prs`. Types as above.
- [ ] **Step 4:** `node --test tests/hub-step-prs.test.mjs tests/hub-github.test.mjs tests/types.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `code: statuses: a step's pull requests include the ones linked to it; a step can carry who set its status`.

### Task 2: A status set by hand says so

**Files:** Modify `hub/lib/record.mjs:1003-1036`. Test: `tests/hub-status-headline.test.mjs`.

**Interfaces:** Consumes `StatusSet`. Produces: after `setStatus`, `step.set = { at: now.toISOString(), by: 'hand' }` (also on the baseline copy when a hand edit is pending).

- [ ] **Step 1: Write the failing test** `a status logged by hand stamps the step set by hand at that moment`: `setStatus(name, {step:'s1', status:'in work', now: new Date('2026-12-07T20:32:05Z')})` then the plan's s1 has `set` deep-equal `{ at: '2026-12-07T20:32:05.000Z', by: 'hand' }`; a second status later replaces it.
- [ ] **Step 2:** run the file. Expected: FAIL (`set` undefined).
- [ ] **Step 3: Implement** in `setHead`.
- [ ] **Step 4:** run the file and `tests/hub-record.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `code: statuses: a status logged by hand records when`.

### Task 3: Reading one pull request and CodeRabbit's verdict

**Files:** Modify `hub/lib/github.mjs`, `tests/fixtures/fake-gh.mjs`, `hub/types.d.ts`. Test: `tests/hub-github.test.mjs`.

**Interfaces:**
- Produces: `fetchPrView(repo: string, number: number, { timeout? }): Promise<PrViewFetch>` where `PrViewFetch = { ok: true, view: PrView } | { ok: false, message: string }` and `PrView = { repo, number, state: PrState, draft: boolean, opened: Moment|null, closed: Moment|null, merged: boolean, head: string, reviews: CrReview[], summary: CrSummary | null }`; `CrReview = { at: Moment, commit: string, state: string, count: number | null }` (CodeRabbit's reviews only); `CrSummary = { commit: string, clean: boolean }` (CodeRabbit's summary comment: `coveredCommitId` and whether it says "No actionable comments").
- Produces: `verdictOf(view: PrView): Verdict` with `Verdict = { kind: 'clean', commit: string, at: Moment | null } | { kind: 'comments', count: number | null, at: Moment } | { kind: 'none' }`. Rules: the latest review that is a verdict (count given, or state `APPROVED` / `CHANGES_REQUESTED`) gives clean (count 0 or approved) or comments; a summary that is clean on `view.head` gives clean on the head with `at: null` (Task 4 times it) and wins over a review on an older commit.
- gh call: `['pr', 'view', String(number), '-R', repo, '--json', 'number,state,isDraft,createdAt,mergedAt,closedAt,headRefOid,reviews,comments']`.

- [ ] **Step 1: Extend the fake gh** to answer `pr view <n> -R <repo>` from `gh-views.json` (`{ "owner/name#12": { …gh's JSON… } }`) in `FAKE_PROGRAMS_DIR`, or exit 1 with `GraphQL: Could not resolve to a PullRequest with the number of 12.` when absent; update its header comment.
- [ ] **Step 2: Write the failing tests:**
  - `a pull request is read with one read-only gh pr view`: the logged args equal the gh call above; the view's fields map like `toPr` (merged, draft, opened, closed).
  - `CodeRabbit's count is read from either summary form`: review bodies `Actionable comments posted: 3` → count 3; `**1 actionable comment inline**` → 1; `**2 actionable comments inline**` → 2.
  - `a CodeRabbit review with no count is a thread reply, not a verdict`: an empty-body `COMMENTED` review after a counting one leaves `verdictOf` on the counting one.
  - `another bot's review is ignored`: a review by `someone-else[bot]` with `Actionable comments posted: 5` gives `{kind:'none'}`.
  - `a clean summary on the latest commit wins over comments on an older one`: review with count 2 on commit `a1`, summary clean covering `b2`, head `b2` → `{kind:'clean', commit:'b2', at:null}`; with head `c3` instead → `{kind:'comments', count:2, …}`.
  - `a pull request that cannot be read says why`: absent view → `{ok:false}` with a message.
- [ ] **Step 3:** `node --test tests/hub-github.test.mjs`. Expected: the new tests FAIL.
- [ ] **Step 4: Implement** `fetchPrView`, `verdictOf` (exported), the `REVIEWER = 'coderabbitai'` constant (a login counts with or without `[bot]`), and the types.
- [ ] **Step 5:** run the file and `tests/types.test.mjs`. Expected: PASS.
- [ ] **Step 6: Commit** `code: statuses: the hub reads one pull request and CodeRabbit's verdict on it`.

### Task 4: The status rules (pure)

**Files:** Create `hub/lib/mechanical.mjs`; modify `hub/types.d.ts`. Test: `tests/hub-mechanical.test.mjs` (new).

**Interfaces:**
- Consumes: `PrView`, `Verdict` (Task 3), `StatusSet`, `stepPrs` (Task 1), `statusOf` (plan.mjs).
- Produces:
  - `Seen = Record<string, { draft: boolean, at: Moment, clean?: { commit: string, at: Moment } }>`, keyed `"owner/name#12"` (lower-case repo).
  - `noteSeen(seen: Seen, views: PrView[], now: Moment): Seen`: a new Seen; a draft state that differs from the one kept (or a first sight as a draft) records `{draft, at: now}`; a first sight out of draft records `{draft:false, at: view.opened}`; a clean summary on the head first seen records `clean: {commit, at: now}`.
  - `prSignal(view: PrView, seen: Seen): Signal | null` with `Signal = { status: Status, note: string, headline: string, at: Moment, pr: PrLink }`, following the design's table with the notes "PR #12 open as a draft", "PR #12 out of draft", "PR #12: CodeRabbit left 3 comments" (or "PR #12: CodeRabbit asked for changes" with no count), "PR #12 merged"; ready to merge is status `waiting on you`, headline "PR #12 ready to merge", note "CodeRabbit found nothing on <first 7 of the commit>", at `max(seen clean.at, the latest CodeRabbit review on that commit)`; closed unmerged gives null. The headline equals the note except for ready to merge.
  - `stepSignal(signals: Signal[]): Signal | null`: the design's order (in work, in review, waiting on you only when every open one is ready, done only when all merged); the newest `at` among those giving that status; the note gains " and N more" when N others gave it.
  - `planMoves({ plan, views, seen, timeZone }): Move[]` with `Move = { step: ItemId, status: Status, note: string, headline: string, at: Moment, day: Day, pr: PrLink }`: for each step with `stepPrs`, skip when status and note equal the current ones, or when `at` is not strictly later than `set.at` (or, with no `set`, than 00:00 in `timeZone` on the day of the last history entry; with no history, always later). `day` is `at` in `timeZone`.

- [ ] **Step 1: Write the failing tests** (pure, no gh), one each:
  - `draft is in work, out of draft is in review, merged is done, closed unmerged leaves the step alone`.
  - `CodeRabbit comments put the step back in work, with how many`.
  - `ready to merge needs a clean verdict on the latest commit` (clean on an older commit → in review).
  - `a step with several pull requests takes in work first, then in review, waiting only when all are ready, done only when all merged`, with "and 1 more".
  - `a hand status after the event stays; a press for the same event again writes nothing`.
  - `a step with no stamp counts as set by hand at 00:00 on its last day`: history `{'2026-12-07': 'in work'}`, tz `America/Chicago`, event `2026-12-07T05:59:00Z` → no move; `2026-12-07T06:01:00Z` → a move.
  - `a pull request never seen as a draft counts as opened out of draft`: first sight out of draft gives in review at `opened`, so it does not beat a hand status set after opening.
  - `going back to draft moves the step back to in work at the read that saw it`.
  - `a merge seen late is written under the day it happened`: merged `2026-12-05T23:30:00Z`, tz Chicago → `day: '2026-12-05'`.
- [ ] **Step 2:** `node --test tests/hub-mechanical.test.mjs`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `hub/lib/mechanical.mjs` and its types.
- [ ] **Step 4:** run it and `tests/types.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `code: statuses: the rules that turn a step's pull requests into its status`.

### Task 5: Writing the moves, and the hub's memory of what it saw

**Files:** Modify `hub/lib/record.mjs`. Test: `tests/hub-record.test.mjs`.

**Interfaces:**
- Consumes: `Move` (Task 4).
- Produces: `applyMoves(name: string, moves: Move[], env?): Promise<{ ok: true, moved: Move[] } | { ok: false, problems: string[] }>`: one queued write; for each move whose step still exists, `history[move.day] = "<status> (<note>)"`, `headline = move.headline`, `set = { at: move.at, by: 'pr', pr: move.pr }`; validated; a pending hand edit stays flagged exactly as in `setStatus` (the baseline takes the same entries). `readSeen(name, env): Seen` and `writeSeen(name, seen, env): void` on `<projectDir>/.seen.json` (a missing or unreadable file reads as `{}`; written with `writeJsonAtomic`).

- [ ] **Step 1: Write the failing tests:** `the moves are written in one go, under each event's day, set by the pull request`; `a move for a step removed meanwhile is skipped`; `a press while a hand edit waits keeps the hand edit flagged` (mirror the existing setStatus pending test); `what the hub saw survives a restart` (`writeSeen` then `readSeen` round-trips; a corrupt file reads as `{}`).
- [ ] **Step 2:** run the file. Expected: the new tests FAIL.
- [ ] **Step 3: Implement**, sharing `setStatus`'s pending-baseline code through one local helper.
- [ ] **Step 4:** run it and `tests/hub-status-headline.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `code: statuses: the record writes the button's moves and keeps what the hub saw`.

### Task 6: The `check` action, and no timer

**Files:** Modify `hub/server.mjs` (`refreshPrs`, the actions table at `refresh`, the start-up at 1268-1269, `PR_EVERY`). Test: `tests/hub-server.test.mjs`.

**Interfaces:**
- Consumes: `fetchPrView`, `noteSeen`, `planMoves`, `applyMoves`, `readSeen`, `writeSeen`, `stepPrs`.
- Produces: action `check` (`page: true`) at `/hub/api/projects/<project>/check`, answering `{ ok: true, moved: [{ step, status }], unread: ['owner/name#12', …] }` or `{ ok: false, error }` when the repositories could not be read. It runs `refreshPrs(name)`, then one `fetchPrView` per pull request of a step that is open, or linked and missing from the read, then `noteSeen` and `writeSeen`, then `planMoves` and `applyMoves`, then sends the page a fresh payload. Every `refreshPrs` also runs `noteSeen` over the pull requests it read (draft state only) and writes `.seen.json`. `refresh` stays for the strip's own read but no longer appears on the page.

- [ ] **Step 1: Write the failing tests:** `Check the PRs moves a step whose pull request left draft, and says so` (fake gh: a step linked to #12, out of draft with a CodeRabbit review counting 2 → s1 in work, answer `moved: [{step:'s1', status:'in work'}]`); `a pull request that cannot be read leaves its step alone and is named` (`unread: ['o/shop#13']`); `GitHub signed out moves nothing and says why` (`ok:false`); `the hub no longer reads GitHub on a timer or at start-up` (no `pr list` call in gh.log before a page connects; the source has no `setInterval(refreshAll`); `the check action needs the page's key`.
- [ ] **Step 2:** run the file. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** Remove `PR_EVERY`, `refreshAll` and its timer if nothing else uses them.
- [ ] **Step 4:** run it and `tests/hub-github.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `code: statuses: Check the PRs reads GitHub and moves the steps; the hub stops reading on a timer`.

### Task 7: The page: the button, its report, and who set each status

**Files:** Modify `skills/floorplan/assets/ui/70-hub.js:50`, `75-hub-strip.js:385-435`, `74-hub-goals.js:128-140, 250-270`. Test: `tests/hub-server.test.mjs` or the strip's and goals' UI tests (whichever already loads `75-hub-strip.js` / `74-hub-goals.js` with `loadUi`).

**Interfaces:** Consumes the `check` answer (Task 6) and `Step.set` (Task 1). Produces `H.check(): Promise<CheckAnswer>`; `L.setWords(step, timeZone, today): string` in 74 (or 72's lib if 74 has no lib), returning `set by PR #12 at 3:10 PM` / `set by hand at 2:32 PM`, with the date (`Dec 5`) before the time when not today, and `''` with no `set`.

- [ ] **Step 1: Write the failing tests:** `the strip's button reads Check the PRs, then says what moved` (answer `moved: [{step:'t3', status:'in review'},{step:'t5', status:'done'}]` → "2 steps moved: t3 to In review, t5 to Done"; none → "No steps moved"; `unread` adds "Could not read: o/shop#13"; `ok:false` shows its error); `while it runs it says so` ("Checking the pull requests..."); `each step says who set its status` (Goals' step row and the goal's step list show `set by PR #12 at …` for `by:'pr'`, `set by hand at …` for `by:'hand'`, nothing without `set`).
- [ ] **Step 2:** run the test files. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** Status words through the existing `STATUS_WORDS`.
- [ ] **Step 4:** run them. Expected: PASS.
- [ ] **Step 5: Commit** `code: statuses: the page's Check the PRs, and who set each status`.

### Task 8: Docs, changelog, the whole suite

**Files:** Modify `docs/hub.md`, `CHANGELOG.md`.

- [ ] **Step 1:** `docs/hub.md`: the strip's Refresh becomes **Check the PRs** (what it moves, the table in plain words, newest wins, the "set by" line, linked pull requests count, no timer: GitHub is read when a page opens and on the button); the API list gains `check`. `CHANGELOG.md` gains a line under `## Unreleased`.
- [ ] **Step 2:** `npm test` and the pinned type check. Expected: every test passes; the type check prints nothing.
- [ ] **Step 3: Commit** `docs: statuses: Check the PRs`.
