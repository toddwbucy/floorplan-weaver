# Stage from Details Implementation Plan

**Goal:** a Stage for Claude Code button in Details for a step, a goal and a map card.

**Spec:** docs/superpowers/specs/2026-12-24-stage-from-details-design.md

## Global Constraints

- Every word from the hub goes in as text (no innerHTML from the payload); the section's `html` stays ''.
- The button's label is exactly `Stage for Claude Code`, as elsewhere.
- Staging goes through the tray's own `stage` (refuses what has no reference, shows why).

## Task 1: Goals' Details

- Test (tests/hub-page.test.mjs): `Details: Stage for Claude Code, beside Close, stages the step or goal it
  shows (t66)`: with 70-74 and 77 loaded, select step s1 then goal g1; the section's button posts
  `staged/add` with `{ kind, id, label: title }`; it shares a row with Close; without the tray loaded, no button.
- Code: `ui/74-hub-goals.js` `details()`: the button in `acts`, before Close, when `L.stage` is a function.

## Task 2: a map card's Details

- Test (tests/hub-page.test.mjs): `a map card's Details has Stage for Claude Code at the top, for files,
  modules, folders and endpoints (t66)`: the tray's `item` section, given (id, info), returns `{ top: true, html: '' }`
  whose button posts `staged/add`; a symbol, or no info, gives ''.
- Test (tests/viewer-*.test or page.test): the viewer passes the card's info to `item` sections.
- Code: `viewer.html` `renderPanel` computes the target's info once (null if it throws) and passes it;
  `hub/types.d.ts` `addPanelSection`'s section takes `(id?, info?)`; `ui/77-hub-tray.js` registers the section.

## Task 3: words

- The tray's empty line, `docs/hub.md`'s staging paragraph and `CHANGELOG.md` say Details has the button.
