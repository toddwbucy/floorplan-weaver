# Follow Goals Implementation Plan

**Goal:** follow several goals from the goal row; only their lines and map marks show; Show all clears.

**Spec:** docs/superpowers/specs/2026-12-31-follow-goals-design.md

## Global Constraints

- `H.lib.follow` already means "the map moves to a pick" (t47): the new set is `followedGoals`.
- Text only, never HTML; the page reaches the viewer only through window.Floorplan.

## Task 1: the set and the click (ui/72)

- Tests (tests/hub-follow-goals.test.mjs, on the focus test's sample plan): a click follows a goal: only its line
  is drawn, ring coloured even when blocked, the others dimmed (`hub-unfollowed`) and their blocked marks gone; a
  second goal adds its line; a click on a followed goal takes it out; Show all shows only while following and clears
  the set and the pick; a step picked follows its goal; a reload in the same tab keeps the set; a followed goal out
  of focus keeps its card.
- Code: `followed` (Set) with `followedGoals()` = followed plus `pickedGoals()`; used in drawRow (dim, kept),
  drawLines (which goals draw, their colour) and markMap (cardMarks' keep). Saved under
  `floorplan-hub-follow:<project>` in sessionStorage.
- The focus test 'a goal out of focus, picked elsewhere ...' now expects the picked goal's line alone.

## Task 2: words

- `docs/hub.md` (the map paragraph), `CHANGELOG.md`, `hub/types.d.ts` (HubLib.followedGoals).
