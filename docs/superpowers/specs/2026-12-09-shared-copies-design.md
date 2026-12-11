# Shared copies: reading a branch's spec in the hub (t42)

Goal m8, step t42. Approved direction (q-mxgo5ysw): the executor keeps its spec, PRD or report on its own branch; the
hub keeps a reading copy that shows in the Document column under **Proposed**, and removes it when the pull request is
merged or closed.

## Why

Todd reads proposed changes before he approves them. A spec on a branch is not in the project's folder on `main`, so
the Document column cannot find it. A copy kept by the hub avoids the branch problem without giving the hub any git
powers: the hub never checks out, reads or writes a branch.

## What the session does

```
node hub/propose.mjs share <file> --pr <number> [--step <id>] [--repo <owner/name>]
node hub/propose.mjs unshare <file> --pr <number> [--repo <owner/name>]
```

- Run from inside the project's folder or any of its worktrees. `<file>` is a Markdown (`.md`) or HTML (`.html`)
  file, at most 5 MiB (the size the hub serves a document at). Anything else is refused with one line saying why.
- propose.mjs reads the file and sends its text to the hub. The hub cannot copy the file itself: the branch is
  often checked out in a worktree outside the project's folder.
- `--pr` is required: it is what removes the copy. `--repo` is needed only when the project has more than one
  repository; it must be one of them.
- `--step` puts the copy on a step: the Proposed row names it.
- Sharing the same file for the same pull request again replaces the copy, so the owner reads the latest version.
  The name the copy is known by is the file's path in its repository (`docs/superpowers/specs/x.md`), worked out from
  the git top of the folder the file is in.
- `unshare` takes a copy away by hand, for a share made by mistake.

## Where copies live

- `<project state>/shared/`, beside `reports/`, outside every repository. One file per copy, written through a
  temporary file and a rename, and a small index (`shared.json`) with, per copy: its file name, its source path,
  repository, pull request number, step, when it was shared and the sha256 of its text.
- Copies are documents with ids `s:<file>`, resolved only inside that folder (the same checks as reports: no `/`,
  no links out, a regular file).
- HTML copies are served sealed, like HTML reports: a sandboxed frame with the document's own key, never the hub's
  token. They open over the map too (t40).

## On the page

- The Document column gets a **Proposed** group at the top, above Latest reports, while there is at least one copy.
  Each row: the document's title, then `PR 23 · t42 · docs/superpowers/specs/x.md` and when it was shared.
- Copies are in the column's list and search like any document, marked Proposed.
- An open copy's header says it is a reading copy of a file on a branch, with its pull request as a link.
- A copy's `about` and summary come from the document itself, as for reports.

## Cleanup

- After each read of a project's pull requests, every copy whose pull request the hub now sees merged or closed is
  removed: its file and its index entry. Open pages get a new payload, so the row leaves the column.
- A copy whose pull request the hub cannot see (a read failed, or a repository no longer in the project) stays until
  the hub sees it settle, or until `unshare`.
- A copy that is open when it is removed: the document view says it was removed because its pull request was merged
  or closed. The sheet over the map closes as for a removed report.

## Telling sessions

- The briefing adds one line: to show the owner a spec, PRD or report on a branch, run `propose.mjs share <file>
  --pr <n> --step <id>`; the copy is removed when the pull request is merged or closed.
- The hub-report skill gets the same rule: reports still go in the reports folder; a document on a branch is shared.
  The skill is in `~/.claude/skills/hub-report/` until t41 brings it into this repository, so its line is written
  in t41, which I take next.

## Not in this step

- Differences against the version on `main` (t45).
- Reading any project file (t43), opening files from cards and references (t44).

## Approaches considered

1. **A copy the hub keeps (chosen).** Simple, needs no git in the hub, and cleanup follows the pull request reads
   the hub already does.
2. **A `proposed/` folder in the project root, moved into place on approval.** Todd's first idea. The hub would have
   to write into the repository and onto the right branch: it would need git powers it does not have now.
3. **The hub reads the branch with `git show`.** No copy to keep, but the hub would start git for every read, and a
   branch only on another machine or in a fork would not be readable.

## Tests

- propose.mjs: share and unshare send the right request; a missing `--pr`, a wrong extension, a file too large, a
  `--repo` not in the project, or a missing `--repo` with two repositories are refused with one line.
- Server: a share writes the copy and its index entry; sharing again replaces; unshare removes; ids outside the
  folder, with `/`, `..` or a link out resolve to nothing.
- Cleanup: a copy goes when its pull request reads merged or closed, stays while open or unseen, and a failed read
  removes nothing.
- Page: the Proposed group shows only with copies, rows name the pull request, step and source, and the open copy's
  header links the pull request.
- The briefing names `share`; `docs/hub.md` documents it (the docs test checks it).
