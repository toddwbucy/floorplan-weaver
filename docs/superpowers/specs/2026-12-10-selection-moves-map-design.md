# A selection takes the map to its work (step t47)

Goal m9, "The map shows where the work is". Approved as part of q-mxhvxrt8 on 2026-12-10.

## Why

When you pick a goal, a step, an approval or a pull request, the hub lights its cards on the map. But the map stays
where it was. The lit cards may be three levels down, or off the edge of the screen. So you have to hunt for them, and
the light is no help. The map should go to the work on its own: open the level that holds the cards and fit them on
the screen.

## Goals

- Picking something opens the map to the deepest level that still holds all its cards, and fits those cards.
- Clearing the selection puts the map back where it was before the pick.
- After you pan or open another level, **Review on map** (or **Show on map**) takes the map back to the work.

Not goals:
- the "only on Show on map" setting, which is step t49;
- moving the map for a selection whose cards are not on it.

## Approaches

1. **The viewer finds the level and fits the cards** (picked). The viewer gets one new call, `showCards(ids)`. It
   finds the deepest board whose cards hold every id, opens that board and fits the cards. It also gets
   `mapView()` and `restoreView(v)`, so the hub can put the map back. The hub decides when to call them. The viewer
   knows its own tree and layout, so the hub needs no new knowledge of either.
2. **The hub finds the level, the viewer only fits.** The hub walks `parentOf` itself to find the level, then calls
   `go(level)` and a new `fitCards(ids)`. That needs the same new viewer call, plus a tree walk outside the viewer
   that repeats one already inside it.
3. **Only a pointer.** Leave the map where it is, and draw an arrow to the edge of the screen when the cards are off
   it. That is cheaper, but you still have to go to the work yourself, and an arrow cannot reach a card inside a card.

## The design

### Which cards

These are the cards the hub already lights for the selection, by kind:
- **A goal or step:** the cards its touches name.
- **A pull request:** the cards of the steps that name it.
- **An approval:** the cards it adds, changes or removes, or where it conflicts.
- **A choice's option:** the cards of the approval it would make.

A touch that names no card on the map is left out. With no cards at all, the map does not move.

### Opening and fitting

The viewer gets a new call, `showCards(ids)`:
- It finds the deepest board that contains every card, walking each card up with `parentOf`. When the cards sit
  apart, that is the board where their paths meet.
- It opens that board as `go` does now. Then it fits the cards that stand for the ids on that board (a card itself,
  or the outer card that holds it), not the whole board.
- It zooms in no closer than the cards' own size, so a lone card is not blown up. (Built as a cap of 1:1; the first draft named `centerOn`'s zoom, which depends on where the map already is.)
- These moves are the hub's, not yours, so they add nothing to the browser's history: Back still follows your own way through the map.

### Putting the map back

- When a selection moves the map, the hub first keeps the view as it was (the board and the zoom).
- Clearing the selection restores that view, but only if you have not moved the map yourself since. Once you have
  panned, zoomed or opened another board, clearing leaves the map where you put it.
- Picking a second item while the first is selected moves the map again, but keeps the view from before the first
  pick. So clearing goes back to where you started.

### Show on map after panning

- **Review on map** (Approvals, merge cards), **Show on map** (Choices) and a click on a goal toggle the selection
  today: press once to select, again to clear.
- From now on, when the item is selected and you have moved the map since, the button moves the map back to the work
  instead of clearing. Its label then reads **Back to the work**.
- When the map still shows the work, the button clears, as now.

### Where t49 hooks in

The hub reads one flag, `H.lib.follow`, before moving the map on a selection. It defaults to true. Step t49's
setting sets it, and the buttons in "Show on map after panning" always move the map whatever the flag says.

## Constraints

- All map movement goes through the viewer's API on `window.Floorplan` (CLAUDE.md: "the viewer"). No new script is
  injected another way.
- The design system governs the look. The only new text is **Back to the work**.
- Every new shape is named in `hub/types.d.ts`.
- `tests/hostile-content.test.mjs` and the supply-chain test stay as they are.

## Tests

- Selecting a step whose cards sit two levels down opens that level, and the fitted view holds every card.
- Two cards under different parents open the board where their paths meet.
- A step with no touches, or touches that name no card, leaves the view as it was.
- Clearing restores the earlier view. After a pan, clearing leaves the map where you put it.
- After a pan, the button reads **Back to the work** and moves the map. Without a pan, it clears.
- With `H.lib.follow` false, a selection does not move the map, and the button still does.

## Touches

skills/floorplan/assets/viewer.html (showCards, view, restoreView), skills/floorplan/assets/ui/70-hub.js,
72-hub-goalrow.js, 73-hub-approvals.js, 74-hub-goals.js, 78-hub-choices.js, hub/types.d.ts, docs/hub.md.

## Left to the builder

- How fast the move animates, matching `go`'s.
- How "you moved the map yourself" is noticed, for example a transform or render the hub did not ask for.
