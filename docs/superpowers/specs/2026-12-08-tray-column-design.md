# The staging tray is a narrow side column that folds

Date: 2026-12-08. Step t27 under m5, approved as q-mxesq7sj.

## Why

Session pairing (2026-12-07-session-pairing-design.md, t24) retired the chat column and put the staging tray in its place. The tray kept the chat's sizing: 892px wide (80 characters of a transcript), never folding, never giving way, and 40% of a laptop page. The tray is a short list of staged references, so that is room taken from the map and the other columns for nothing.

## What changes

In `skills/floorplan/assets/ui/71-hub-layout.js`:

- The right side reads Details, Document, then the tray at the far right (the owner's order, 2026-12-08: it flows better).
- The column is `tray` (it was `session`): `{ id: 'tray', width: 480, floor: 360 }`, a side column like Goals, Approvals, Details and Document. It folds to a 44px rail with its Fold button, resizes by its gap, and its rail reads "Claude Code" as its header does.
- Its new id means a width saved for the old chat column is not used; the other columns' saved widths and folds are kept.
- When the map needs room it gives way after Document and Details, before Goals and Approvals: `GIVE_WAY = ['document', 'details', 'tray', 'goals', 'approvals']`. As for every side column, the one opened last keeps its room longest.
- With no column that never folds, the wide layout starts where the map (1200px), one side column at its floor (360px) and four rails fit: 1848px (it was 2696px).
- On a laptop the tray is beside the map at 40% of the width, at most its 480px.
- `neverFolds` goes from `ColumnDef` in `hub/types.d.ts`, since no column uses it.

The tray's contents do not change; the slot it fills is named `tray`. Since it can now fold, staging something (from a right-click or a document passage) opens it, so the owner sees the item land, and its rail counts the items staged and not sent yet. It opens only where no other column folds or shrinks for it, so staging never moves the column the owner is working in; where there is no room it stays a rail and its count goes up. A refusal (a full tray, a reference it cannot write) opens the tray even so, since its reason is written there.

## Tests

`tests/hub-page.test.mjs`: staging into a folded tray opens it where there is room and never folds or shrinks another column (at 1920, 2200, 2560 and 5120, in the states the reviews found), and a refusal opens it. `tests/hub-layout.test.mjs`: the widths at 5120 (the tray 480, the map 2268), the tray folds and resizes like the others, a saved `session` width is ignored, WIDE is 1848, the laptop tray is at most 480, and the give-way order.
