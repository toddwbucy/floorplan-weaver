# Stack on the pull request card Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A merge card lists every pull request aimed at its branch, with its state, under "Stack of N".

**Architecture:** `mergeApprovals` in `hub/lib/computed.mjs` sends every stack member but the root, with `state`; `mergeCard` in `73-hub-approvals.js` draws the count, a linked list and one note.

**Tech Stack:** Node 18+, plain JavaScript with `// @ts-check`, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-11-stack-card-design.md`

## Global Constraints

- No dependencies; links only through `githubUrl` (GitHub addresses), `target=_blank`, `rel="noopener noreferrer"`.
- Page text through `make`/`textContent` only; titles are hostile input (the tests' `HOSTILE`).
- Only the base into main is a card; a stacked pull request has no button.

## Review Focus

- A stack whose children are all merged: the card still says "Stack of N" and lists them.
- A closed pull request sharing a branch name with an open one: both listed, the open one is the parent of later ones.
- A hostile title or a non-GitHub url on a child: text only, no link.
- A card with no stack: no count, list or note.
- A grandchild (stacked on a stacked one): counted and listed after its parent.

---

### Task 1: The hub sends the whole stack

**Files:** Modify `hub/lib/computed.mjs:124-157`, `hub/types.d.ts` (`StackedPr`); Test `tests/hub-github.test.mjs`.

**Interfaces:** Produces `MergeApproval.stacked: StackedPr[]`, `StackedPr.state: 'open' | 'merged' | 'closed'`.

- [ ] **Step 1: Failing tests.** In `the payload: … merge approvals` (line ~250) the m12 child gains `state: 'open'`. New test `a merge card's stack lists every pull request aimed at its branch: open, merged and closed, in the stack's order`: items `pr(1,'a','main')`, `pr(2,'b','a','merged')`, `pr(3,'c','b','closed')`, `pr(4,'d','b')` → `m1.stacked.map((c) => [c.number, c.state, c.stackedOn])` equals `[[2,'merged',1],[3,'closed',2],[4,'open',2]]`. `a stacked pull request is shown on the open one…` expects `[[2,1],[3,1],[4,3]]`.
- [ ] **Step 2:** `node --test tests/hub-github.test.mjs` — Expected: those fail.
- [ ] **Step 3:** In `mergeApprovals`, drop the `state === 'open'` filter on children; add `state: p.state`. Add `state` to `StackedPr`.
- [ ] **Step 4:** Same command — Expected: pass. Commit `code: stack card: the hub sends every pull request in a card's stack, with its state`.

### Task 2: The card shows the stack

**Files:** Modify `skills/floorplan/assets/ui/73-hub-approvals.js` (`mergeCard`, CSS), `docs/hub.md`, `CHANGELOG.md`; Test `tests/hub-github.test.mjs` (the merge-card page test, line ~780).

**Interfaces:** Consumes Task 1's `stacked[].state`.

- [ ] **Step 1: Failing test.** `a merge card shows its stack: Stack of N under the title, each pull request linked with its state, one note` (POSIX_ONLY, page fixture): card #12 with stacked #13 open plus added #15 merged (url `https://github.com/acme/shop/pull/15`) and #16 closed with url `https://evil.example/16` → text has `Stack of 3`; three rows (`.hub-stack li`); row #15 has an `A` to its url, target `_blank`, rel `noopener noreferrer`, and the mark `merged`; row #16 has no `A`; row #13 has `open` plus its review and checks marks; the note matches `/These merge into its branch, not into main\. No merge button: they land with #12\./`; no `BUTTON` in the list; card #14 (no stack) has no `.hub-stack`. Update the existing merge-card test's child assertions to the list.
- [ ] **Step 2:** Run — Expected: fail.
- [ ] **Step 3:** In `mergeCard`, replace the `hub-child` loop: after the h3 (and steps line), `p.hub-what` "Stack of N"; at the end, `ul.hub-stack` with one `li` per child (link via `githubUrl`, else text; titles cut at 60 characters with "…"), state mark (`draft` for an open draft, else the state), open ones add `statusMark(review)`, `statusMark(checks)`; then the note. CSS in the design system's tokens.
- [ ] **Step 4:** Run, then `npm test` and the pinned tsc — Expected: all pass, no tsc output. `docs/hub.md` (Approvals: the stack) and a CHANGELOG line under Unreleased. Commit `code: stack card: a pull request card shows its stack`.
