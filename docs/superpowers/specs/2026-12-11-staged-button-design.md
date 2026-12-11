# A Staged (N) button beside Settings (step t50)

Goal m9, "The map shows where the work is". The step was approved as part of q-mxhvxrt8 on 2026-12-10. It follows t49, which
moved the Claude Code session picker into Settings.

## Why

What you stage for Claude Code is something you use now and then: you right-click a few things, then press Send.
But it has a whole column of its own, the Claude Code column. Since t49 that column holds only the staged items.
A button in the header, with a count, can do the same job and give the room back to the map.

## Goals

- **A "Staged (N)" button directly after Settings** in the map's header. N is the number of items staged and not
  sent yet. With nothing waiting, the button says **Staged**.
- **The button opens a menu under it** that holds what the Claude Code column holds today, working the same way:
  - the staged items, each with its tick box and **Remove**;
  - **Send N to Claude Code**, **Cancel** while items are armed, and **Clear sent**;
  - the line saying what goes with your next message;
  - any refusal, in the menu.
- **The Claude Code column goes.** This covers the wide layout, the laptop layout (where it sits beside the map)
  and the count on its folded rail. The map gets the room.
- **Staging still shows that something landed.** Right-click, then **Stage for Claude Code**, and the count goes
  up. The button lights for a moment. The menu does not open by itself, so it never covers the map uninvited.
  A refusal does open the menu, so you can read why.

Not goals:
- Changing what staging does, or what goes to Claude Code.
- The focus filter, which is step t51.

## Approaches

1. **A menu under a header button, like Settings** (picked). It is the same pattern as Settings and Screens. It
   opens where you look, and the map keeps the room. The menu closes the way Settings does: Escape, a press
   outside it, or the button.
2. **A sheet over the map**, like the report sheet. That gives more room, but it covers the work you are staging
   from. A short list does not need that much room.
3. **Keep the column but fold it by default.** This changes little, but the step asks for the column to go. A
   folded rail still takes a strip of the screen.

## The design

- **`77-hub-tray.js`:**
  - It draws the same tray into the menu instead of the column, and it keeps what it does today:
    - ticks kept across redraws;
    - a send made from another page drops its tick;
    - the keyboard stays on the box you ticked.
  - It adds the button with its count. The count is unsent items, the same number the folded rail counts today.
  - On a stage it lights the button briefly. On a refusal it opens the menu with the reason.
- **Placement:** the button goes right after Settings, whatever was added between them.
  - `80-hub-settings.js` loads after the tray, so it places Staged after Settings once it has placed itself
    after Health.
  - Where there is no Settings button, Staged stays where it was added.
- **Shared menu behaviour:** the menu code Settings has (closing, Escape, focus, its own keys) is used by both
  menus, not copied. It moves into a small helper both files use (`L.headerMenu`), so the two menus behave the
  same and one closes when the other opens.
- **`71-hub-layout.js`:**
  - The `tray` column, its rail count and the laptop layout's side column go.
  - A saved layout that still names `tray` is read without it.
  - `showColumn('tray')` callers go.
- **Types and docs:**
  - `hub/types.d.ts` drops the column's members and adds the helper.
  - `docs/hub.md` describes the button where it now describes the tray.
  - `CHANGELOG.md` gets a line.

## Tests

- **The button:** it sits right after Settings. It says **Staged (2)** with two unsent items and one sent, and
  **Staged** with none.
- **The menu works like the column did.** The existing tray tests move to the menu: send the ticked items,
  Cancel, Clear sent, the ticks kept across a redraw, the keyboard kept on a box.
- **Staging:** the count rises and the button lights, while the menu stays closed. A refusal opens the menu with
  the reason.
- **The layout:** no `tray` column in the wide or laptop layout. A saved layout naming `tray` still loads.
- **Both menus:** opening Staged closes Settings, and the other way round.

## Left to the builder

- The menu's exact look and width, within the design system.
- How long the button lights after a stage.
