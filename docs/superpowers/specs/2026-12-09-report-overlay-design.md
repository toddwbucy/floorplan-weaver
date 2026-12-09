# A report viewer over the map (t40)

Written 2026-12-09. Step t40 of goal m7, "Reports live in the hub". Todd asked for it on 2026-12-09: the Markdown viewer in the Document column is fine but not enough for a full HTML report, so a button in the document viewer should open the report over the map, centred, where it can be minimised or closed.

## Why

An HTML report is made to be read wide: charts, tables, a page layout. In the Document column it is squeezed into a narrow frame beside the chat. Opening it in a browser tab leaves the hub, which is the context the hub exists to keep. Over the map, it gets the widest part of the screen, and the plan, the chat and the column stay where they are.

## What it does

- **The button.** When an HTML report is open in the Document column, its header has **Open over the map**. A Latest reports row opens the report in the column as now, so the button is one click further. The map's Details panel, which lists the documents about the selected card, gets the same button beside each HTML report.
- **The sheet.** The report slides up from the bottom of the map area and sits centred over the map: about 90% of the map area's width (at most 1600 px) and 88% of the window's height. Its header shows the report's title and date, **Minimise** and **Close**. Below it, the report fills the sheet.
- **Minimise** drops the sheet to a slim bar at the bottom of the map with the report's title; a click on the bar brings it back where it was, scrolled where it was (the frame is kept, not reloaded). **Close** removes it. Esc closes it when focus is in the sheet's header.
- **One at a time.** Opening another report replaces the one in the sheet.
- **It follows the file.** If the open report's file changes, the sheet reloads it, as the column does now. If the file goes away, the sheet closes.
- **HTML reports only.** A Markdown document stays in the column, where its passages can be staged and its decisions picked.

## Kept as it is

- **The same sealed frame.** The sheet uses the column's frame exactly: the report's own page from the hub, opened by its own key, `sandbox="allow-scripts"` with no same-origin, under the export policy. It cannot reach the hub, the page or the hub's token. Nothing from the report is put into the page.
- The map, the chat and the Document column are not moved or covered except by the sheet itself, and the map is usable again the moment the sheet is minimised or closed.
- The design system: Atkinson type, the existing colours and radii, buttons as in the column.

## Approaches

1. **A sheet over the map (chosen).** It uses the widest area, keeps everything else in place, and matches what Todd described.
2. **A new browser tab.** The least code, but it leaves the hub and loses the context.
3. **The report replaces the map, as a mode.** It is a switch, and on the 5120 px screen Todd wants views side by side, not swapped.

## Left to the builder

- The sheet's animation (a short slide, none when the system asks for reduced motion).
- Where the sheet's code lives: a new `ui/78-hub-report-sheet.js`, exposed to the column through the hub's library, is the expected shape.
- Tests in the style of `tests/hub-documents.test.mjs`: the button shows only for HTML reports, the sheet opens the sealed frame by the report's key (never the token), minimise keeps the frame, close removes it, a changed file reloads it, a removed file closes it.
