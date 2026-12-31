# Own Warnings Implementation Plan

**Goal:** a question's warnings are only about what it adds or changes; folded on its card; the plan-wide off-map
list in Details and `show --off-map`.

**Spec:** docs/superpowers/specs/2026-12-31-own-warnings-design.md

## Global Constraints

- Every word from the payload goes in as text, never as HTML.
- Off-map still needs a map: with no map there is no off-map warning and the list is empty.
- `docs/hub.md` stays in step with propose.mjs (tests/hub-docs.test.mjs).

## Task 1: scope the checks (hub/lib/conflicts.mjs)

- Tests (tests/hub-conflicts.test.mjs): `off-map warnings name only what the question adds or changes`, `a
  collision is said only when the question adds or changes one of the two steps`, `a circle is said only when the
  question adds or changes a step in it`, each with an unchanged item that must stay quiet and a question with no
  changes that has none.
- Code: `touched` = ids of diff.added and diff.changed; off-map over items in it; collision pairs with one in it;
  cycles with one in it.

## Task 2: the plan-wide list (conflicts.mjs, computed.mjs, types)

- Test: `offMapItems lists every step and goal that names something not on the map, with those names` (none with
  no map) and the payload carries it as `offMap`.
- Code: `offMapItems(plan, map) -> OffMapItem[]` ({ kind, id, title, names }), not-done steps first;
  `Payload.offMap`.

## Task 3: show (hub/lib/client.mjs, hub/propose.mjs)

- Tests: `show says how many point off the map, and show --off-map lists them`.
- Code: `planSummary(p, { offMap: true })` adds the line after Blocked; `offMapLines(p)`; FLAGS show gains
  `off-map` as a switch.

## Task 4: the page (ui/73, ui/78, ui/74)

- Tests (tests/hub-page.test.mjs, tests/hub-choices-page.test.mjs): the card's warnings are one closed line "N
  warnings" that opens on a click; the buttons come before the Changes line; an option folds its warnings too; the
  overview's line opens the list in Details; the card's fold links to it.
- Code: a shared `L.warningsFold(conflicts, key)` in ui/73 (state per card kept across redraws), used by ui/73's
  card and banner and ui/78's option; ui/74 adds the overview section and `L.showOffMap()`.

## Task 5: words

- `docs/hub.md` (Approvals, show), `CHANGELOG.md`.
