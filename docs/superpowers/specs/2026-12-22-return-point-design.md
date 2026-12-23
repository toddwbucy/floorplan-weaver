# Back to where you were: one return point for a board

Step t63, goal m13 "Find your way on the page". Approved as part of q-mxz23bkj on 22 December 2026.

## Why

Todd's words, 22 December: "when I click show me on the map i have no easy way in this column to get back to my starting point on the map." He had scrolled Details down to Health, chosen **Show on map** on "2 files are very large", and landed on a board of two cards. To get back he had to find his place in the map again and scroll Details down again.

He also said what not to build: full back and forward buttons would mean keeping a history, "so it is not something we want to do lightly."

## What happens today

- Three things open a board, a temporary view of a few cards: **Show on map** in Health, a task in **Recent work**, and a screen in **Screens**. All three call `showBoard` in `viewer.html`, which shows the view `q:answer`.
- The board's only way out is **Back to map**. It goes to the top of the map (`go('root')`), not to where you were.
- The Up arrow and Backspace also go to the top, since a board has no parent.
- A board is left out of the browser's history on purpose (`setHash` skips `q:` views), so the browser's Back button skips it and goes one step further back than you expect.
- Details is drawn again from the top. The scroll it had is lost.

## The design: one return point

**When a board opens,** the page remembers one place, the place you were:

- the map level you were looking at;
- what was selected;
- the pan and zoom;
- how far down Details was scrolled.

**When a board opens from another board,** the first place is kept. Going back always returns to where you were before the first board.

**The board's button** becomes **Back to where you were**. It takes you to that map level with the same selection, puts the pan and zoom back as they were, and scrolls Details back to where it was. The Up arrow and Backspace on a board do the same.

**The return point is used once.** It is forgotten when you go back with it, or when you leave the board some other way: opening a card on the board, the search, the breadcrumbs. Then the board's button is **Back to map** again, as today.

**If the place is gone,** because the map was rebuilt and that level no longer exists, you go to the top of the map as today, with a short note that the place you were is no longer on the map.

It is one remembered place, not a history. There is no forward, no list, and nothing kept after a reload.

## What is not changed

- The board itself: its cards, its notes and its Walkthrough.
- What Health, Recent work and Screens put on a board.
- The hub's columns. Only the map page's own view and its Details panel move.

The map page is the same file for a map opened on its own and for the hub, so both get this.

## One question for Todd: the browser's Back button

- **The browser's Back returns too (recommended).** Opening a board adds one step to the browser's history. The browser's Back button, and a mouse's back button, then do the same as Back to where you were. Reloading a board shows the place you were, because a board cannot be rebuilt from its address.
- **Only the page's own buttons.** The browser's history stays as it is today. Its Back button still skips the board and goes one step further back.

## Tests

- A board opened from Health remembers the level, the selection, the pan and zoom, and the Details scroll. Back to where you were puts each one back.
- A board opened from a board returns to the place before the first board.
- Opening a card on the board, the search or a breadcrumb forgets the return point, and the button says Back to map again.
- A place that is gone goes to the top of the map with its note.
- The Up arrow and Backspace on a board act as the button does.
- If the browser's Back is chosen: Back from a board returns to the place, and a reload of a board's address shows that place.

## Touches

`skills/floorplan/assets/viewer.html` (`showBoard`, `answerPanel`, `up`, `go`, `setHash`, and `popstate` if the browser's Back is chosen); `tests/` (a new viewer test); `docs/hub.md` and `CHANGELOG.md`.
