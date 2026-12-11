# The goals' order (step t53) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The owner sets the goals' order by dragging them in Goals (or Alt+Arrow keys); every reader of the plan follows it as the priority.

**Architecture:** A record write `setOrder` rewrites `plan.goals` in the order given, with no ruling (as `setStatus` does, through `writeStatuses`). A page-only server action `order` calls it. The Goals column (ui/74) gets a grip button per goal, for drag and drop and for Alt+ArrowUp/Down; a pure `L.moveGoal` works out the new whole order. `planSummary`'s goals heading says the order is the priority.

**Tech Stack:** Node 18+, plain JavaScript with `// @ts-check` and JSDoc, `node --test`, no dependencies.

**Spec:** `docs/superpowers/specs/2026-12-11-goal-order-design.md`

## Global Constraints

- 127.0.0.1 only; no new dependency, program or outbound call.
- Every shape named in `hub/types.d.ts`; no `import(` on a code line (JSDoc only).
- Page words are plain language; every word from the payload goes in as text.
- `docs/hub.md` says what the page does (checked by `tests/hub-docs.test.mjs`); a line under `## Unreleased` in `CHANGELOG.md`.

## Review Focus

1. An order naming a goal twice, missing one, or naming one not in the plan: refused, plan unchanged.
2. A hand edit waiting for a ruling: the reorder leaves it flagged (baseline takes the same order).
3. A goal added by an approval after a reorder: it goes to the end, the owner's order kept.
4. A move across the focus line: the goal keeps to its own group; the whole order stays a permutation.
5. Keyboard: after Alt+Arrow, focus is back on the moved goal's grip once the column redraws.

---

### Task 1: `setOrder` in the record

**Files:** Modify `hub/lib/record.mjs` (after `setStatus`), `hub/types.d.ts` (`OrderBody { goals: string[] }`). Test: `tests/hub-record.test.mjs`.

**Interfaces:** Produces `setOrder(name, { goals }, env) -> Promise<{ ok: true } | { ok: false, problems: string[] }>`.

- [ ] Tests: `setOrder rewrites the goals in the order given, with no ruling` (three goals, order reversed; `plan.goals` ids in the new order; no new file in `decided/`); `setOrder refuses an order that is not every goal once` (a duplicate, a missing id, an unknown id, a non-array: each `ok:false`, plan unchanged); `setOrder keeps a hand edit flagged` (a pending hand edit, reorder, the baseline's goals in the same order, the hand edit still reported); `a goal added after a reorder goes to the end`.
- [ ] Run: `node --test tests/hub-record.test.mjs` — Expected: the new tests FAIL (`setOrder` not exported).
- [ ] Implement with `queued`, `loadPlan`, `writeStatuses`; the baseline's goals are sorted by their place in the order, any it has that the order lacks kept at the end in their own order.
- [ ] Run again — Expected: PASS. Commit `code: goal order: setOrder rewrites the goals in the owner's order, with no ruling`.

### Task 2: the `order` action

**Files:** Modify `hub/server.mjs` (actions table: `order: { page: true, run: (name, b) => setOrder(name, { goals: b.goals }, env) }`). Test: `tests/hub-server.test.mjs`.

- [ ] Tests: `the page sets the goals' order; a session cannot` (POST `/hub/api/projects/shop/order` with the page key → 200 and the plan reordered; without it → refused, plan unchanged); an invalid order → 400 with the problem.
- [ ] Run, watch FAIL; add the action; run, PASS. Commit `code: goal order: the page's order action`.

### Task 3: the Goals column's grip

**Files:** Modify `skills/floorplan/assets/ui/74-hub-goals.js`, `hub/types.d.ts` (`HubLib.moveGoal`), the hub page's CSS where ui/74's styles live. Test: `tests/hub-page.test.mjs`.

**Interfaces:** Produces `L.moveGoal(order: string[], id: string, target: string, place: 'before' | 'after') -> string[]`.

- [ ] Tests: `moveGoal moves a goal before or after another, keeping every goal once` (and an unknown id returns the order unchanged); `each goal in Goals has a grip that sends the new order with Alt+ArrowDown and Alt+ArrowUp` (stub page: press Alt+ArrowDown on the first goal's grip; `write('order', { goals })` called with it second; a status line says "Moved <title> to place 2 of 3"; Alt+ArrowUp on the first, nothing sent); `dragging a goal's grip onto another goal sends the order` (dispatch dragstart on one grip, dragover and drop on another card's lower half; the order sent places it after); `a move keeps to its focus group` (the last goal in focus, Alt+ArrowDown: nothing sent).
- [ ] Run, watch FAIL. Implement: a grip `button.hub-grip` (aria-label "Move <title>", `draggable`), keydown Alt+ArrowUp/Down moves among the goals of its group as shown, drag and drop over the cards with a drop line (`hub-drop-before` / `hub-drop-after` classes), the order sent with `H.write('order', { goals })`, a persistent `role="status"` line under the column for the "Moved …" words, focus put back on the moved goal's grip after the redraw.
- [ ] Run, PASS. Commit `code: goal order: drag a goal by its grip, or Alt+Arrow keys, to set its place`.

### Task 4: the priority is said, and documented

**Files:** Modify `hub/lib/client.mjs` (`planSummary`: `Goals` heading becomes `Goals, in the owner's order (the first comes first)`), `docs/hub.md` (Goals bullet), `CHANGELOG.md`. Tests: `tests/hub-client.test.mjs`, and the existing tests that match the `Goals` heading (`tests/hub-ask-format.test.mjs:127` stays true).

- [ ] Test: `the plan summary says the goals are in the owner's order` (its heading line). Run, FAIL; change; PASS.
- [ ] Docs and changelog; full `npm test` and the pinned tsc command — Expected: all pass, no tsc output. Commit `docs: goal order: Goals and the briefing say the order is the owner's priority`.
