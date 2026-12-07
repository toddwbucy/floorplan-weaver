# A new project starts with the whole page, empty: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A project with no map gets the whole hub page with an empty map area and a working Claude Code column, and the page turns into the full page by itself once the map is written.

**Architecture:** The build's page assembly moves into one shared function, so the hub can make the same page from an empty map. The hub serves that empty page under `/p/<project>/` while the project has no map, in place of today's plain no-map page. The project's event stream carries whether a map exists, and the empty page reloads when it does.

**Tech Stack:** Node 18+ ES modules, `node:test`, no dependencies.

**Spec:** docs/superpowers/specs/2026-12-06-empty-start-design.md

## Global Constraints

- **Builds on `feat/map-folder`:** the map folder is `MAP_DIR` (`.floorplan_weaver`) from `skills/floorplan/scripts/lib/common.mjs`, and `hasMap(root)` in `hub/lib/maps.mjs` needs both `graph.json` and `index.html`.
- **Page safety:** every inline script goes through `assets/page-safety.mjs` (`scriptCode`, `scriptJson`, `withPolicy`). Settings are injected before `</head>` and the policy is computed after the injection, as `assets/serve.mjs` does with mode `'hub'`. `tests/hostile-content.test.mjs` must still pass.
- **The build's map page is unchanged byte for byte** by the refactor.
- **Claude Code stays optional.** The empty page works with it off and says how to build the map by hand.
- **The hub:** `127.0.0.1` only; it starts no new program; `// @ts-check` in every hub file; the pinned type check clean (command in docs/development.md); shapes in `hub/types.d.ts`.
- **Writing:** plain words, ASCII only, no em-dashes, absolute dates, nothing private. The look follows the existing panels.
- **Commits:** subjects carry `code:` or `docs:`. A CHANGELOG line goes under `## Unreleased`. `docs/hub.md` is kept true, as `tests/hub-docs.test.mjs` checks.

## Review Focus

- **The build writes `graph.json` before `index.html`.** The empty page must still turn into the map page once both exist. The watch must fire on `index.html` too, not only on `graph.json`.
- **A project whose folder has an older `floorplan/` map:** the empty page's map area says the map must be built again and that the old descriptions carry over, as the no-map page says today.
- **Claude Code off:** the empty page shows the by-hand way, and no page script fails for want of a map (no nodes, no flows, no tour, no Health).
- **A project whose record cannot be read:** the empty page still loads and shows the problem, as the no-map page did.
- **The front page's note** says Claude Code can be turned on from the project's page from the start, not "once the project has a map".

---

### Task 1: One function makes the map page

**Files:**
- Create: `skills/floorplan/scripts/lib/page.mjs`
- Modify: `skills/floorplan/scripts/build.mjs` (lines about 620-650: the template, the vendor scripts, fonts, ui scripts and `page(g)`)
- Test: `tests/page.test.mjs`

**Interfaces:**
- Produces: `renderPage(graph: object, opts: { title: string }) -> string`, the filled `viewer.html` before any policy. It includes the ELK script, the fonts, `graph-query.js`, the logo and favicon, and every `assets/ui/*.js` in name order. Also `emptyGraph(name: string, root: string) -> object`: a graph the viewer opens with no nodes, links, flows, tour, screens or Health, `meta.root` set to root, `meta.empty: true`, and the project's name as its name.
- build.mjs calls `renderPage(graph, { title: \`${arch.project.name} map\` })` for both `index.html` and `artifact.html`.

- [ ] **Step 1: Write the failing tests** in `tests/page.test.mjs`:
  - **Unchanged build:** build a sample with `scanAndBuild` (tests/helpers.mjs). Then `withPolicy(renderPage(graph, { title: '<name> map' }), 'local')` must equal the written `.floorplan_weaver/index.html`, where `graph` is read from the written `graph.json` and the name from its architecture.
  - **Empty page:** `renderPage(emptyGraph('Shop', '/x'), { title: 'Shop' })` contains every `assets/ui/*.js` file's `/* ui/<name> */` marker. It contains `"empty":true` and no `__FLOORPLAN_` placeholder.
- [ ] **Step 2: Run them and see them fail.** Run `node --test tests/page.test.mjs`. Expected: FAIL (no module).
- [ ] **Step 3: Implement** `page.mjs`. Move the assembly out of build.mjs without changing what it writes. The viewer and the hub panels must open with `emptyGraph`'s graph, with no error in the page's scripts. Check this with the screenshot helper or a headless load if one is at hand; otherwise guard each panel that reads nodes.
- [ ] **Step 4: Run the suite.** Run `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with `code: one function makes the map page, so the hub can make it from an empty map`.

### Task 2: The hub serves the empty page and turns it into the map

**Files:**
- Modify: `hub/server.mjs` (`noMapPage`, the `/p/` route, `armGraph`, `payloadFor`), `hub/types.d.ts` (the payload's `map`, the page settings' `empty`, `oldMap`, `root`), `skills/floorplan/assets/ui/70-hub.js` (the empty map area and the reload), `hub/front.html` (the note), `docs/hub.md`, `CHANGELOG.md`
- Test: `tests/hub-server.test.mjs`, `tests/hub-page.test.mjs`, `tests/hub-docs.test.mjs`

**Interfaces:**
- Consumes: `renderPage`, `emptyGraph` from Task 1; `oldMapDir`, `MAP_DIR` from common.mjs; `hasMap` from maps.mjs.
- Produces: the project payload, which is sent as the stream's `plan` event and by GET, gains `map: boolean`, which is `hasMap(root)`. The empty page's `window.FLOORPLAN_HUB` gains `empty: true`, `root: string` and `oldMap: string | null`.

- [ ] **Step 1: Write the failing tests:**
  - **The empty page:** GET `/p/<project>/` for a project with no map returns the empty page. It carries the hub panels' scripts (`/* ui/70-hub.js */`), `window.FLOORPLAN_HUB` with `"empty":true`, and a policy that hashes that injected script. It does not contain the old plain page's "The plan" heading.
  - **The map flag:** the payload's `map` is false with no map, and true once `.floorplan_weaver/graph.json` and `index.html` are written.
  - **The order of writes:** with the project's stream open, write `graph.json`, then `index.html` 300 ms later. A `plan` event with `map: true` arrives after the second write.
  - **An old map:** a project with only an old `floorplan/` map gets `"oldMap":"floorplan"` in the empty page's settings.
  - **An unreadable record:** the empty page still loads (status 200) and shows the problem.
  - **The docs:** docs/hub.md says a new project's page shows the whole layout with an empty map, and that Claude Code can be turned on there to draw the map.
- [ ] **Step 2: Run them and see them fail.** Run `node --test tests/hub-server.test.mjs tests/hub-page.test.mjs tests/hub-docs.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The hub makes the empty page once per start with `renderPage`, then injects the per-project settings and adds the policy per request, as `serve.mjs` does.
  - `armGraph` also fires on `index.html` in the map folder.
  - `70-hub.js`, when `FLOORPLAN_HUB.empty` is set:
    - shows in the map area the project's folder;
    - says to turn on Claude Code in its column and ask it to draw the map;
    - gives the by-hand way (the hub clone's scan, write `architecture.json`, build);
    - adds the old-map words when `oldMap` is set;
    - reloads the page when a `plan` event has `map: true`.
  - front.html's note and docs/hub.md follow.
- [ ] **Step 4: Run the suite and the pinned type check.** Run `npm test` and the docs/development.md command. Expected: PASS, no type errors.
- [ ] **Step 5: Commit** with `code: a new project gets the whole page, empty, and its session draws the map`.
