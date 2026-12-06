# A new project starts with the whole page, empty, and its session draws the map

Written 2026-12-06 from a design session with the owner. Short design: a small change.

## Why

A new project has no map, and today a project with no map gets a plain page with no chat. Claude Code can only be turned on from a page that has a map. So the hub cannot use its own session to make a project's first map, and the map must be built by hand or with the installed plugin, which may be another version (the installed plugin is upstream 0.11.0, with none of the hub's panels).

The owner asked, on 2026-12-06, for the Claude Code column to be on the new project's page, so that its session draws the project's first map, and for the map's arrival to bring up the rest of the page. Before the map, the page should show the whole layout, empty, as the simpler choice.

## Decided

- **A project with no map gets the whole page**: the same layout as a project with a map (goals, approvals, the week strip, documents and the Claude Code column), with the map area empty and saying the map is not drawn yet.
- **The Claude Code column works there**: Claude Code can be turned on, and the session can be asked to draw the map. Permission cards come up on the page as they do now.
- **When the map appears, the page becomes the full page**, with no action by the person: the hub already watches for the map, and the page reloads into it.
- **Claude Code stays optional**: with it off, the empty map area says how to build the map by hand.

## Approaches

- **The whole page, empty (chosen).** One page for every project; the parts that need no map work at once, so the plan can be tracked while a large map is drawn.
- **Only the chat before the map.** A second, smaller page to build and keep in step. Dropped (the owner: the whole layout is simpler).
- **Keep the plain page, rely on the installed plugin.** The map may come from another version and lack the hub's panels. Dropped.

## Left to the builder (my calls)

- **The empty page is the map page built with an empty map**, by the hub's own clone, so its panels and look are exactly the full page's. The hub serves it under `/p/<project>/` while the project has no map, replacing the no-map page; an older map in `floorplan/` keeps its "build it again" words, now in the empty map area.
- **The session draws the map with the hub's own skill**: the session's instructions name `skills/floorplan/` in the hub's clone, so the map is always made by the version that serves it. The installed plugin is not needed for the hub.
- **The project's name and folder** head the empty page, in place of the map's own title.
- **Builds on the map-folder change** (`feat/map-folder`): the hub watches `.floorplan_weaver/`.
- **Words** follow the design system and the plain-language rules; nothing private in the repository.
