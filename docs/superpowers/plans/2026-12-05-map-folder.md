# The map folder becomes .floorplan_weaver/ Implementation Plan

> Superseded 2026-12-06: Floorplan no longer copies an old map; it only says one may be there.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every map this fork makes is written to `<chosen folder>/.floorplan_weaver/`, kept out of git without touching tracked files.

**Architecture:** One constant names the map folder; every script, the hub and the tests use it. The folder keeps its self-ignoring `.gitignore`; the build adds the folder to `.git/info/exclude` when the chosen folder is in a git repository (not in unattended runs). A first build next to an old `floorplan/` copies that folder's inputs and leaves it in place.

**Tech Stack:** Node 18+ ES modules, `node:test`, no dependencies.

**Spec:** docs/superpowers/specs/2026-12-05-map-folder-design.md

## Global Constraints

- The folder name is exactly `.floorplan_weaver`; `floorplan/` is never written by this fork.
- Never edit a repository's `.gitignore`; the private list is `.git/info/exclude`, found with `git rev-parse --git-path info/exclude`, and only when git does not already ignore the folder.
- `FLOORPLAN_UNATTENDED=1` writes nothing outside the map folder (no exclude line).
- An old `floorplan/` is never deleted or moved.
- Nothing newer than Node 18; tests import by path only through `importFile` in tests/helpers.mjs; CI runs Linux and Windows.
- No new dependency, program, network call or manifest key (tests/supply-chain.test.mjs).
- Plain words, ASCII only, no em-dashes, absolute dates; nothing private.
- Commit subjects carry `code:` or `docs:`; a CHANGELOG line under `## Unreleased`.

## Review Focus

- A chosen folder that is not a git repository but holds several (a workspace that holds several repositories): no exclude line in any inner repository, and the inner repositories' scans do not list `.floorplan_weaver/`.
- A chosen folder inside a git worktree: `--git-path info/exclude` gives the common exclude file; the line is added once.
- A repository whose `.gitignore` already ignores the folder: nothing added.
- Re-running the build: no duplicate exclude line, no second copy over an edited `architecture.json`.
- Windows paths in the exclude line (always forward slashes, `/.floorplan_weaver/`).

---

### Task 1: The scripts write .floorplan_weaver/

**Files:**
- Modify: `skills/floorplan/scripts/lib/common.mjs` (the constant, the self-ignore, the walk's skip list), every script under `skills/floorplan/scripts/` that names `floorplan`, `skills/floorplan/scripts/lib/claudemd.mjs`, `skills/floorplan/assets/query-cli.mjs` and `serve.mjs` only if they name the folder, `skills/floorplan/workflow.json`, `skills/floorplan/SKILL.md`, `skills/floorplan/references/*.md`
- Test: every test under `tests/` that names `floorplan/` (helpers first), plus `tests/map-folder.test.mjs`

**Interfaces:**
- Produces: `MAP_DIR = '.floorplan_weaver'` and `mapDir(root): string` exported from `skills/floorplan/scripts/lib/common.mjs`; `excludeMapDir(root): string` (a plain status line: added, already ignored, not a git repository, skipped in unattended runs) in the same file or `claudemd.mjs`'s neighbour; build reports it as `GIT  .floorplan_weaver/ ignored locally via .git/info/exclude` (or the status).

- [ ] **Step 1: Write the failing tests** in `tests/map-folder.test.mjs`: a scanned and built sample has `.floorplan_weaver/index.html` and no `floorplan/`; `.floorplan_weaver/.gitignore` ignores everything; in a git sample the exclude file gains `/.floorplan_weaver/` once over two builds and `git status --porcelain` is empty; a sample whose `.gitignore` already lists it gets no exclude line; with `FLOORPLAN_UNATTENDED=1` the exclude file is unchanged; a folder holding two git repositories (not itself a repository) gets the map and neither inner exclude file changes; a sample with an old `floorplan/architecture.json` builds into `.floorplan_weaver/` with that architecture carried over, the old folder still present, and the build output naming it as safe to delete.
- [ ] **Step 2: Run them and see them fail.** Run: `node --test tests/map-folder.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the constant and use it everywhere; the exclude line; the copy-over; update helpers and every existing test's paths; update SKILL.md, workflow.json and references so the prose and the data still say the same steps.
- [ ] **Step 4: Run the suite.** Run: `npm test`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "code: every map goes into .floorplan_weaver/, kept out of git without touching tracked files"`

### Task 2: The hub and the docs follow

**Files:**
- Modify: `hub/lib/maps.mjs`, `hub/lib/maplookup.mjs`, `hub/server.mjs`, `hub/lib/documents.mjs` (skip the map folder when walking `docs/` if it could appear), `hub/lib/engines.mjs` (the session's instructions name the query tool's path), `docs/*.md`, `README.md`, `CLAUDE.md`, `CHANGELOG.md`
- Test: `tests/hub-*.test.mjs` that name the folder, `tests/hub-docs.test.mjs`

**Interfaces:**
- Consumes: `MAP_DIR`, `mapDir(root)` from Task 1.

- [ ] **Step 1: Write the failing tests:** the hub serves `/p/<project>/` from `.floorplan_weaver/index.html`; a project with only an old `floorplan/` map gets the no-map page saying to build the map again; the session's instructions name `.floorplan_weaver/query.mjs`; `docs/hub.md` and `docs/project-files.md` name `.floorplan_weaver/` and never `floorplan/` as the map folder.
- [ ] **Step 2: Run them and see them fail.** Run: `node --test tests/hub-server.test.mjs tests/hub-docs.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the hub changes and the docs.
- [ ] **Step 4: Run the suite and the pinned compiler.** Run: `npm test` and the command in docs/development.md. Expected: PASS, no type errors.
- [ ] **Step 5: Commit.** `git commit -m "code: the hub reads maps from .floorplan_weaver/, and the docs say so"`
