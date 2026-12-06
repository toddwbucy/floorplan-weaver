# The map folder becomes .floorplan_weaver/

> Superseded 2026-12-06: Floorplan no longer copies an old map; it only says one may be there.

Written 2026-12-05 from a design session with the owner. Short design: a small change.

## Why

The owner will track a multi-repository project from the hub. Such a project's folder is a workspace that holds several repositories side by side, chosen by the person when the project is added. The maps belong in that workspace, in a folder named for this fork, and never in a repository's tracked files or anything pushed upstream.

The owner asked, on 2026-12-05, for a .floorplan_weaver folder inside the workspace the person chooses. On git: the folder must never be pushed, and when it sits in a git repository, that repository should ignore it.

## Decided

- **Every map this fork makes goes into `<chosen folder>/.floorplan_weaver/`**, whether built by the skill or for a hub project. `floorplan/` is no longer written. One name everywhere (the owner agreed to "every map").
- **Kept out of git two ways**, both leaving tracked files alone:
  - the folder holds its own `.gitignore` that ignores everything in it, itself included (as `floorplan/` did);
  - when the chosen folder is inside a git repository, `.floorplan_weaver/` is also added to that clone's `.git/info/exclude`, unless git already ignores it. Never the repository's own `.gitignore`. The owner agreed to this.
- **Unattended runs** (`FLOORPLAN_UNATTENDED=1`) still write nothing outside the map folder, so they skip the `.git/info/exclude` line; the folder's own `.gitignore` covers them.

## Approaches

- **Every map in `.floorplan_weaver/` (chosen).** One name to keep straight; the fork is the owner's and need not match the original plugin. Cost: running the original Floorplan on the same folder would write its own `floorplan/` beside it.
- **Only hub projects in `.floorplan_weaver/`.** Keeps the skill identical to upstream, but two names for one thing. Dropped.
- **A line in the repository's `.gitignore`.** Changes a tracked file that someone then has to commit; breaks the unattended promise; not needed for safety. Dropped.

## Left to the builder (my calls)

- **One constant** for the folder name, in `skills/floorplan/scripts/lib/common.mjs`, used by every script, the hub and the tests; the copied runtime (`serve.mjs`, `query.mjs`) works from its own folder and needs no name.
- **An existing `floorplan/` map:** on the first build into `.floorplan_weaver/`, the build copies the old folder's own inputs (`architecture.json`, the descriptions and worksheets, `custom-flows.json`) so no description work is lost, then reports that the old `floorplan/` can be deleted. It never deletes or moves it.
- **`CLAUDE.local.md`'s block** and every doc name `.floorplan_weaver/query.mjs` and the new folder.
- **The hub** serves and reads maps from `.floorplan_weaver/`; a project whose map exists only in `floorplan/` shows the no-map page with the "build it again" words.
- Names inside the map (the page title, "Floorplan") are unchanged.
