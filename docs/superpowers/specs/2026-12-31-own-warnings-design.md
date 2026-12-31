# Approval cards show only their own warnings (step t67, goal m17)

Approved on the hub as q-mybjz9ai, 31 Dec 2026, after the design was agreed in the session.

## Why

On a project with a big plan every approval card carried every off-map and collision warning in the plan. HADES's
one open card had 281 lines: 142 "points at ..., and there is nothing on the map by that name" (57 steps and goals)
and 138 "are both under way and both work in ...". The owner scrolled past them to reach the recommendation and the
buttons, and each ruling saved the same list. Few, if any, were about the question.

Cause: `findConflicts` (hub/lib/conflicts.mjs) runs the off-map check over every step and goal of the draft, the
collision check over every pair of steps under way, and the circle check over every step.

## What

1. Off-map, collision and circle warnings only for the steps and goals the question **adds or changes**: an
   off-map name of such an item; a collision pair with at least one such step; a circle holding at least one. A
   question with no plan changes has none. The other kinds (started, broken wait, goal left, overlap) already come
   from the question's own changes. A ruling's saved warnings follow.
2. On an approval card, a choice option and the proposal banner over the map, the warnings that remain are one
   closed line, "3 warnings", that opens on a click (and says "none" when there are none).
3. A card reads: the question, any note that another question changes the same items, the recommendation, what will
   not apply (rare, and it stops Approve), then the buttons; the Changes line and the folded warnings after.
4. The plan-wide list of steps and goals that name something not on the map has its own place: Details, with
   nothing selected, has a line "N steps and goals name something not on the map" and Show them, which opens the
   list in Details (each item with the names it points at). The folded warnings on a card link to it.
5. `propose.mjs show` prints the scoped warnings under each card (they come from the payload) and, when there are
   any, one line saying how many steps and goals point off the map; `show --off-map` prints the list.

## Not

- No change to the checks themselves, to which names count as on the map, or to blockers.
- The list is not a report: it is computed with each payload, from the plan and the map.

## Approaches

- **Scope in findConflicts, the list in the payload (picked).** One place decides what a question's warnings are,
  so the card, the options, the banner, `show` and the ruling all agree; the payload carries `offMap`, so the page
  and `show` read the same list.
- Filter on the page only. Declined: `show` and the saved ruling would keep the noise.
- The list as a generated report in the Document column. Declined in the session: one more document to keep current.
