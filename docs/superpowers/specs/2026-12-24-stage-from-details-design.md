# Stage from Details (step t66, goal m16)

Approved on the hub as q-my2fyzti, 24 Dec 2026.

## Why

Todd selects a goal's step, and its map card, and reads them in Details. To give that item to his paired Claude
Code session as context he has to know to right-click it somewhere else. The document viewer has a button for
this; Details has none.

## What

- Details for a **step** or a **goal** gets **Stage for Claude Code**, beside Close in the same row.
- Details for a **map card** that can be staged today (a file or folder by its path, an endpoint as METHOD /path,
  a module or other box by its id) gets **Stage for Claude Code** at the top, right under the card's header.
- The button does exactly what right-click staging does: the item goes into Staged under the same name, and is
  sent from there (tick it, press Send), as a document passage is. A refusal shows in Staged, as today.
- The tray's empty line says the button is there too.

## Not

- Pull requests: they have no Details view of their own, and keep right-click staging.
- No one-click send: Todd asked for staging, as with a document.

## Approaches

1. **Stage, as the document does (picked by Todd).** One more place to call the tray's own `stage`.
2. Send at once (stage and arm). Declined: Todd wants to gather context as with a document.

## How

- `ui/74-hub-goals.js` adds the button to the step or goal Details' action row, calling the tray's `L.stage`
  (`ui/77-hub-tray.js` loads after it), and leaves it out when the tray is not there.
- The viewer passes a card's info to `item` panel sections as a second argument, as it already does for the
  right-click menu (`addMenuItem(build(id, info))`).
- `ui/77-hub-tray.js` adds a top `item` section with the button, using its `cardSel`.
- Tests, the hub guide's staging paragraph, the changelog.
