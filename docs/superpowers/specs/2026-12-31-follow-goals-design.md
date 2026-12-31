# Follow chosen goals on the map (step t68, goal m18)

Approved on the hub as q-mybkl2q0, 31 Dec 2026, after the design was agreed in the session ("several at once, go
with your pick").

## Why

With 20 open goals the goal row draws a line from every goal card to every map card it touches, and marks every
blocked goal's cards orange. Picking a goal only recolours its own lines; the others stay, so one goal cannot be
followed through the map. The owner wants to pick the goals to follow and have the rest step out of view.

## What

1. A click on a goal card in the row adds it to the goals you follow; a click on a followed card takes it out.
   Adding also picks it, as a click does today (Details shows it, the map goes to it); taking out the picked one
   clears the pick.
   The click on the picked goal's card no longer takes the map back to it after you moved the map: it lets the
   goal go, and one more click follows it again and goes to it (my call, so a click always toggles).
2. While any goal is followed, only the followed goals draw lines and mark their cards on the map (blocked marks
   included), and their lines are one clear colour (the ring colour), even when blocked. The other goal cards stay
   on the row, dimmed, so one more click follows them too.
3. A pick counts as following while it lasts: a goal or step picked in the Goals column, or a pull request on the
   strip, follows its goals. So the click on a goal whose step is picked takes that goal out, and clears the pick,
   as it does today.
4. **Show all**, beside Open / Finished / All, shows while any goal is followed: it clears the followed goals and
   a pick of a goal, step or pull request.
5. The followed goals are kept for the browser tab (sessionStorage, per project): a reload keeps them, a new tab
   starts with every goal.
6. A followed goal not in focus keeps its card on the row, at the end, as a picked one does.

## Not

- No change to the focus control, the Goals column, or what a reviewed proposal marks (Added, Changed, Removed,
  Conflict); a reviewed proposal's goals keep their cards and lines while followed goals are shown.
- Nothing is saved on the hub; Settings gains nothing.

## Approaches

- **A set kept by the goal row, applied to lines and marks (picked).** The row already decides which goals draw
  lines and whose blocked work is marked (the focus); following narrows the same two places.
- Make "follow" a fourth focus. Declined: the focus is open/finished, a different question, and Settings saves it.
- Hide unfollowed cards from the row. Declined: one more click on a dimmed card is how you add it.
