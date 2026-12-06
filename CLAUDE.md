# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repository is

Floorplan is a Claude Code and Codex plugin. It has one skill (`skills/floorplan/`) that maps a codebase into a self-contained interactive `.floorplan_weaver/index.html`. This checkout is a fork (`origin` is `toddwbucy/floorplan-weaver`) of `haydenschmitty/floorplan`. No `upstream` remote is configured. It began at the upstream 0.11.0 release commit (`94f81b4`). The fork's own work is the hub (below), built on `feat/hub-*` branches that the owner merges to `main`.

`docs/development.md` is the maintainer guide: the repo layout, a table of what each test file covers, how to extend the viewer, how to add an agent, and the release steps. Read it before you make a change that is more than local.

## The hub

`hub/` is this fork's own work: one local server for every project, with each project's map, plan, pull requests, documents and Claude Code chat on one page. It runs from a clone and is not part of the installed plugin. `docs/hub.md` is the guide for running it; `docs/development.md` has its types and tests.

- `hub/server.mjs` the server and its API; `hub/propose.mjs` the terminal commands (`ask`, `status`, `show`); `hub/front.html` the front page; `hub/types.d.ts` every shape.
- `hub/lib/` holds the record (`record.mjs`, `plan.mjs`, `state.mjs`), the computed strip and blockers, GitHub reads, documents, the map servers, and the chat and terminal (`chat.mjs`, `sessions.mjs`). `hub/lib/programs.mjs` fixes the programs it may start.
- The page's hub code is `skills/floorplan/assets/ui/7*-hub*.js`.
- Commands: `npm test`; `node hub/server.mjs [--port 4370] [--no-open]`; `node hub/propose.mjs show|ask|status`. `hub/floorplan-weaver-hub.service` is the systemd user unit.
- Rules: listen on `127.0.0.1` only. Outside traffic is only Claude Code's own and read-only `gh`. The record lives outside every repository (`~/.local/state/floorplan-weaver/`), and rulings are never edited or removed. Only the page approves and types into the session. Claude Code is optional and enabled per project. Programs start with an argument array, never a shell. The design system governs the look. The hub reads a project's map only from its `.floorplan_weaver/` folder; a project with no map there, or one only in an old `floorplan/`, gets the whole page with an empty map, which says how to build it. `docs/hub.md` is checked against the code by `tests/hub-docs.test.mjs`.

## Commands

Node 18+ is the only requirement. There is nothing to install: no dependencies and no lockfile, and a test enforces both.

```bash
npm test                                   # same as: node --test (every tests/*.test.mjs)
node --test tests/parsing.test.mjs         # one test file
node --test --test-name-pattern="Fastify" tests/fastify.test.mjs   # tests whose names match
claude plugin validate .                   # check the plugin manifests (add --profile directory before a release)
```

CI (`.github/workflows/test.yml`) runs `node --test` on Linux and Windows with Node 18, 20 and 22. macOS runs weekly and on demand.

You can run the pipeline scripts directly against any project:

```bash
node skills/floorplan/scripts/scan.mjs /path/to/project    # writes .floorplan_weaver/.cache/scan.json
node skills/floorplan/scripts/build.mjs /path/to/project   # needs .floorplan_weaver/architecture.json to exist
node skills/floorplan/scripts/open.mjs /path/to/project
```

Every script takes the codebase root as its first argument. With `--json`, a script writes one JSON object to stdout and its notes to stderr. `FLOORPLAN_UNATTENDED=1` keeps every write inside `.floorplan_weaver/`. To test either agent's map from anywhere, use `--agent claude|codex|none` on build.mjs (or `FLOORPLAN_AGENT`).

## Architecture

The work is split between deterministic Node scripts, which never call a model, and the agent, which only writes JSON. The pipeline is `status` -> `scan` (or `plan` for a blueprint) -> agent writes `architecture.json` -> `build` -> agent fills worksheets from `describe` -> `build` again -> `recent` -> `open`. Updates go through `refresh.mjs`, which re-scans, carries descriptions over by content and signature fingerprints, flags changed entries and rebuilds. `docs/how-it-works.md` describes each stage.

The pieces that need several files read together to understand:

- **The process is described twice.** `skills/floorplan/SKILL.md` gives it in prose for an agent. `skills/floorplan/workflow.json` gives the same steps as data for drivers that run without an agent session (`docs/unattended.md`, exercised by `tests/unattended.test.mjs`). A change to one must be made in the other. Both point into `skills/floorplan/references/` (the schema, the boundary and description guides, the blueprint format) and do not repeat it.
- **Extraction** lives in `scripts/lib/`. `extract.mjs` reads imports, definitions, endpoints and requests per language. `resolve.mjs` resolves imports to files (tsconfig paths and `extends`, package.json `"imports"`, language package systems). `routes.mjs` handles mount and prefix resolution and matches requests to endpoints, including the per-client base-path learning. Frameworks with their own shape have their own module: `route-tables.mjs`, `serverless.mjs`, `supabase-functions.mjs`, `nuxt.mjs`. `screens.mjs` detects screens. `health.mjs` and `health-csharp.mjs` run the Health check. All of it is regex and pattern matching, not a parser. That is why most fixes add a test with a look-alike that must stay unmatched.
- **Blueprints** come from `plan.mjs` and `lib/blueprint.mjs`. They turn a PRD-derived `plan.json` into the same `scan.json` shape that `scan.mjs` makes from code, so build, screens and the viewer need no separate path.
- **The viewer** is `assets/viewer.html`, a template. `scripts/lib/page.mjs` (`renderPage`) fills its placeholders (`/*__FLOORPLAN_DATA__*/`, `<!--__UI_EXTENSIONS__-->`, the inlined ELK layout engine from `assets/vendor/`, fonts, `assets/graph-query.js`); `build.mjs` calls it for the map, and the hub calls it with `emptyGraph` for a project with no map yet. Files in `assets/ui/` are inlined in name order and reach the viewer only through `window.Floorplan`. Every inline script and data block goes through `assets/page-safety.mjs`, which also computes the page's Content-Security-Policy hashes. Do not inject into the page any other way. `tests/hostile-content.test.mjs` checks this.
- **The map folder.** Every map goes into `<chosen folder>/.floorplan_weaver/`. The name is one constant, `MAP_DIR` in `scripts/lib/common.mjs`, with `mapDir(root)` (and `mapDirOrStop`, which prints its plain line, as JSON with `--json`); the scripts, the hub and the tests (`MAP_DIR` and `mapPath` in `tests/helpers.mjs`) all use it. The folder ignores itself with its own `.gitignore`, and `excludeMapDir` also lists it in the clone's `.git/info/exclude` (never `.gitignore`; skipped in unattended mode and outside a git repository). The files the scripts write there go through `writeMapFile`, which writes a fresh temporary file beside the target and renames it over it, so it never writes through a link and two runs at once both finish; a file it replaces keeps a private file's mode (a read-only file becomes writable, as `tests/read-only-install.test.mjs` pins). The exceptions are the folder's `.gitignore` (`keepOutOfGit`, which never writes through a link and leaves a tracked one alone; the scan and the build then add the `.git/info/exclude` line, except in unattended runs, so the map's new files stay out of git. When git tracks a `.gitignore` of your own in `.floorplan_weaver/` that does not ignore the map, and the `.git/info/exclude` line can't be added (an unattended run, or that file is a link or can't be written), new map files can show in git: check the `GIT` line and add an ignore rule for `.floorplan_weaver/` yourself.) and open.mjs's server log (removed, then made fresh). `serve.mjs`, which runs on its own, saves with `writeFresh` in the same way (a new file private to its owner), answers 500 when a save fails, and skips its state file when a folder on that file's way is a link. An older map in `floorplan/` or `show-code/` is only a hint, known by name (`isOldMapDir`: an `architecture.json`, `graph.json` or `descriptions/` there, by lstat): `oldMapLine` gives the one line the scan, the build, status, refresh and the hub say, and its second form (`{ started: true }`: compare and copy by hand without replacing newer files, then build again, or delete or move the old folder) once `.floorplan_weaver/` holds an `architecture.json` or a `graph.json`; `oldMapLineFor(root, name)` makes that choice for every script and the hub's empty page. Following `workflow.json`, the old-map stop holds only while `.floorplan_weaver/` has no `architecture.json` (status `architecture`), and an `architecture.json` already there (state `unbuilt`) is kept, except for any wording the plain-language pass rewords. Floorplan never reads, copies, moves or deletes it, and status reads only `.floorplan_weaver/`.
- **Per-project runtime.** The build copies `assets/serve.mjs` (with `page-safety.mjs`) and `assets/query-cli.mjs` (as `query.mjs`) into each project's `.floorplan_weaver/` folder. `serve.mjs` is a 127.0.0.1-only server that starts no program except the browser opener: it serves the page, live reload, flows, Health dismissals and Export. `scripts/lib/agent.mjs` (`DETECT`) records which agent built the map. `scripts/lib/claudemd.mjs` writes the optional `CLAUDE.local.md` section.

## Constraints that tests enforce

- `tests/supply-chain.test.mjs` pins what the plugin is allowed to do. That covers no hooks, MCP or LSP servers, the exact manifest keys, no dependencies, no outbound requests, a fixed list of programs it runs, no code loaded at run time, and the vendored ELK files unchanged. If you add a `child_process` call, a network call or a manifest key, this test fails. An intended change updates this test and `docs/is-it-safe.md` together.
- `tests/release.test.mjs` requires one version in `.claude-plugin/plugin.json`, `.codex-plugin/plugin.json`, the README badge, `CHANGELOG.md` and `CHECKSUMS.txt`. `CHECKSUMS.txt` is regenerated with `node tools/checksums.mjs` only as a release step, after the version bump.
- Secrets are never stored or printed. Health records where a secret is and a masked hint. In tests, anything secret-looking is assembled at run time (see `FAKE_PASSWORD` in `tests/helpers.mjs`), so no real-looking key is committed.
- `tests/plain-language.test.mjs` keeps the build's developer-word list in step with `references/writing-descriptions.md`.

## Tests

Sample projects are written to a temp folder by `tests/helpers.mjs` (`makeProject`, `shopApp`, `scanAndBuild`, `readGraph`) or copied from `tests/fixtures/`. For a detection fix, add a small sample that shows the bug, plus a look-alike that must stay unmatched, and check that the test fails without the fix.

## Conventions from upstream

These are from `docs/development.md` and `CONTRIBUTING.md`:

- Anything the map shows people must be plain language for an app's owner, not only for engineers. Code comments, docs and prompts keep examples generic and never describe a real private project.
- One branch per change, named `fix/<issue>-short-name`, `feat/...`, `docs/...` or `chore/...`. Merge it to `main` with `git merge --no-ff`. Commit subjects are short and imperative, and the body says why.
- A change people will notice adds a line under `## Unreleased` at the top of `CHANGELOG.md`.
