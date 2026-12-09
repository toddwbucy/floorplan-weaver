# The hub rebuilds a project's page when its page code changed (t35)

Status: written 2026-12-08 for the overnight stack. Todd approves the design and the code together in the morning, in this pull request.

## Why

A project's page is its `.floorplan_weaver/index.html`. The build writes that file once, with the page code of that moment inlined in it: the viewer, the hub's columns (`assets/ui/7*-hub*.js`), the fonts and the layout engine. When a change to the hub's page code merges, every project's page keeps the old code until its map is built again. Until now, that meant running `build.mjs` by hand for each project after every merge. If that is forgotten, a page can send the hub requests it no longer answers, or miss a column the hub now expects.

## What it does

- **Every page records its page code.** `renderPage` puts a sha256 of everything inlined except the map in the page's head: `<meta name="floorplan-page" content="<sha256>">`. That covers the template, the shared lookups, the layout engine, the fonts, the logo, the tab icon and every ui file, plus the code that puts the page together (`page.mjs`, `page-safety.mjs`). `pageStamp()` in `scripts/lib/page.mjs` gives the current one. The build's page and the hub's empty page both carry it.
- **The hub checks before it starts a map server.** `startMap` reads the stamp in the project's `index.html`. A missing stamp, or one that is not the hub's `pageStamp()`, means the page is out of date, and the hub makes the page again before it serves it.
- **"Making the page again" is not a build.** The hub reads the project's `graph.json`, then writes `withPolicy(renderPage(graph, { title: "<project name> map" }), 'local')` to `index.html` with `writeMapFile`. That is exactly what `build.mjs` writes (`tests/page.test.mjs` already checks that the two are equal), so no program is started. No scan runs and nothing is described again. The graph, `architecture.json`, the descriptions and the Health dismissals are left as they are. Only `index.html` changes.
- **A failure never stops the map.** If `graph.json` is unreadable, or the map folder is a link, the old page is served as before. A line in the hub's log says why.
- The map server's live reload sees the new `index.html`, so a page open in a browser reloads on its own.

## Approaches

1. **Make the page again from `graph.json`, inside the hub.** This is the choice. It needs no program and no agent, and nothing but the page can change. It is quick (one page write per out-of-date project, once per hub start).
2. **Run `build.mjs` for the project.** This is what we do by hand. It starts a program and needs `architecture.json` and the scan cache to be right. It also rewrites the graph, the local `serve.mjs` and `query.mjs`, which this step has no reason to touch. It can also fail for reasons unrelated to the page.
3. **Compare file times** (page code newer than `index.html`) instead of a stamp. This is simpler, but a page built later by an older copy of the skill would count as fresh, and a checkout's file times are not about content. The stamp says exactly which code a page carries.

## Calls made (mine)

- **The page matches the code the hub is running.** The hub reads its page code once, when it starts (`server.mjs` calls `pageStamp()` at start). We restart the hub after every merge, so a restart is what brings every page up to date. A hub left running after a pull keeps making pages with the code it started with, which matches its own API.
- **The check runs only when a map server starts:** once per project for each run of the hub. A map built again by its session while the hub runs already carries the new stamp, so a timer is not needed.
- **The project name comes from `graph.project.name`** (the build copies it from `architecture.json`), or the folder's name if it is missing.
- The plugin gains the stamp too. A map built by `build.mjs` outside the hub carries it, and nothing else in the plugin changes.

## Not in this step

- **A build racing the hub's write** is not locked out. If `build.mjs` runs for the project in the ~50 ms between the hub's read of `graph.json` and its write, the hub's page (the older data) can land last. Instead of a lock that the build and the hub would both have to honour, each page also carries the stamp of the graph it shows (`<meta name="floorplan-graph">`, a sha256 of the graph as JSON). The hub makes a page again whenever that stamp is not the `graph.json` beside it. It also checks `graph.json` again after writing, and makes the page again if it changed. A page that loses the race is therefore put right at the next map start at the latest (CodeRabbit's review).
- **A newer viewer over an older `graph.json`.** The viewer has always read older graphs (the page's data and `graph.json` are the same object), so this matters only if the viewer ever stops tolerating fields that older graphs lack.

- The local copies of `serve.mjs` and `query.mjs` in each map folder are not refreshed. The hub runs its own clone's `serve.mjs`.
- `artifact.html` (the copy for the Claude app) is left alone.
