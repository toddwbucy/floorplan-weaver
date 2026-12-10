# Shared copies Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** `propose.mjs share` puts a reading copy of a branch's spec, PRD or report in the hub, listed under Proposed,
removed when its pull request is merged or closed.

**Architecture:** propose.mjs reads the file and posts its text; the server keeps copies in `<project state>/shared/`
with an index (`hub/lib/shared.mjs`); documents resolve `s:<file>` ids there; after each pull request read the server
drops copies whose pull request settled; the Document column draws a Proposed group.

**Spec:** `docs/superpowers/specs/2026-12-09-shared-copies-design.md` (approved, q-mxgrzcb5).

## Global Constraints

- No dependencies; Node 18+; `// @ts-check` and JSDoc; every shape in `hub/types.d.ts`.
- No program started (no git): worktrees are recognised by reading their `.git` file.
- Writes go through a temporary file and a rename (`writeJsonAtomic` / the same pattern for the copy).
- Copies at most 5 MiB (`SERVE_CAP`), `.md` or `.html` only; names match `REPORT_NAME`.
- HTML copies served sealed with the document's key, never the token.

## Review Focus

- A share from a worktree outside the project folder finds the project (the executor's usual case).
- A pull request read that fails removes nothing; a pull request outside the read window keeps its copy.
- Ids with `/`, `..`, links out, or a name not in the index resolve to nothing.
- The same source shared twice for one pull request leaves one copy, the newer text.
- A copy removed while open: the payload no longer lists it, the column and the sheet close it as a removed report.

### Task 1: findProject recognises a project's git worktrees
- Modify `hub/lib/client.mjs` `findProject`: when no root contains `dir`, walk up from `dir` to a `.git` *file*
  (`gitdir: <path>`); a gitdir of the form `<root>/.git/worktrees/<name>` gives `<root>`; match that.
- Test (`tests/hub-client.test.mjs`): a folder with `.git` file pointing into `<project>/.git/worktrees/x` resolves
  to the project; one pointing elsewhere does not.

### Task 2: `hub/lib/shared.mjs`
- `readShares(dir) -> Share[]`, `putShare(dir, { source, repo, number, step, text, kind }) -> Share`,
  `dropShare(dir, { source, repo, number }) -> boolean`, `settleShares(dir, prs: PrsHeld) -> string[]` (files removed).
- File name: `<source base name without extension, safe chars>-<first 8 hex of sha256(repo#number:source)>.<ext>`.
- Tests (`tests/hub-shared.test.mjs`): put, replace, drop, settle (merged and closed go; open and unseen stay).

### Task 3: documents resolve and list copies
- `where` gains `sharedDir`; `resolveDocument` accepts `s:<file>` only for a file in the index; `indexDocuments` lists
  copies with `source: 'shared'` and `share: { source, repo, number, step, at }`; `metaOf` keeps `share`.
- Types: `DocSource` gains `'shared'`; `DocMeta.share?: ShareInfo`; `Share`, `ShareBody`.

### Task 4: the server
- `docPlaces` adds `sharedDir`; `docIdFor` passes `s:`; WRITES `shared: { page: false }` (share, or unshare with
  `remove: true`), checking the repository is one of the project's (one repository: implied).
- After each pull request read, `settleShares`; the payload follows.
- Tests (`tests/hub-shared.test.mjs` with `withHub`): share, list, open Markdown and HTML with the key, replace,
  unshare, settle through `refresh` with the fake gh.

### Task 5: `propose.mjs share` / `unshare`
- Flags `pr`, `step`, `repo`; source path relative to the git top found by walking up for `.git` (dir or file).
- Refusals with one line: no `--pr`, wrong extension, too large, unreadable file.
- Tests in `tests/hub-shared.test.mjs`.

### Task 6: the page
- `76-hub-documents.js`: a Proposed group above Latest reports (rows: title; `PR n · step · source`, shared when);
  the open copy's header says it is a reading copy with the pull request linked.
- Tests in `tests/hub-documents.test.mjs`.

### Task 7: telling sessions
- Briefing line naming `share`; `docs/hub.md` section; CHANGELOG line; `hub-docs` test passes.
