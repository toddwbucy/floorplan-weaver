# The timeline strip resizes

Date: 2026-12-08. Step t29 under m5, approved as q-mxet2nd7.

## Why

The strip under the map (pull requests as bars by day, rulings and reports as dots) was a fixed 296px tall, and it kept the map's unfolded width even when columns beside it were folded. The owner wants to make it taller or longer as needed.

## What changes

In `skills/floorplan/assets/ui/71-hub-layout.js`, on a wide screen:

- **Taller or shorter:** the strip's top edge is a separator, "Resize the timeline". Drag it, or focus it and use ArrowUp and ArrowDown (16px a press); Home or a double-click puts it back to 296px. The map gives or takes the height. The strip is never under 160px and leaves the map at least 240px tall wherever the window allows (on the shortest wide window the 160px wins). At the top of what the window allows, ArrowUp changes nothing, so a taller height saved on a taller window is kept.
- **Remembered:** the height is kept with the column widths for each project (`LayoutState.strip`); a saved height that is not a plain number is ignored, and one that no longer fits the window is kept within the limits when the page is laid out.
- **Longer:** the strip spans the map's whole width, so folding Goals or Approvals beside the map makes the timeline longer. (Before, it stayed where the map would be with nothing folded.)

On a laptop the strip stays as it is.

## Tests

`tests/hub-layout.test.mjs`: the keys and Home, the 160px and 240px limits, a saved height read back and bad ones ignored, a drag, and the strip's width following the map as a column folds.
