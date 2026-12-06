# What's in your project

Floorplan writes to two places in your project: the `.floorplan_weaver/` folder, and (in Claude Code, only if you say yes) a short section in `CLAUDE.local.md`. When the folder you mapped is in a git repository, it also lists them in your clone's private ignore list, `.git/info/exclude` (except in unattended runs, or when that file is a link or can't be written). None of this is committed to git, and nothing else in your project is touched. Run in [unattended mode](unattended.md) (from CI or your own scripts), it writes only the `.floorplan_weaver/` folder.

## The `.floorplan_weaver/` folder

| File | What it is | Edit it? |
|---|---|---|
| `index.html` | The map: one self-contained page | No. Rebuilt every time |
| `graph.json` | Everything the map shows, as data | No. Rebuilt every time |
| `architecture.json` | The parts of your app, outside services, extra connections, flows and the tour | **Yes** |
| `descriptions/*.json` | The name and description of every file and endpoint, one file per part | **Yes** |
| `plan.json` | Blueprints only: the planned files, endpoints and screens, who may use each endpoint, the stack, assumptions and open questions. Names and descriptions live here instead of `descriptions/` | **Yes** |
| `recent-work.json` | What was just worked on, and why. Replaced on every update | Rarely. The AI writes it |
| `custom-flows.json` | Flows saved earlier; the map no longer makes new ones (ask your agent session) | Only to delete one |
| `health-dismissed.json` | Health issues you marked **Not a problem**, with your reasons | Only to undo one. **Show again** on the map does it too |
| `serve.mjs` | Serves the map locally | No |
| `query.mjs` | Looks things up in the map from the command line; Claude and Codex use it too | No |
| `page-safety.mjs` | How `serve.mjs` puts data into the page it serves and exports, and those pages' Content-Security-Policy | No |
| `artifact.html` | A copy for opening in the Claude app, only if you asked for one | No |
| `<project>-map.html` | An exported copy to share, only if you exported one from Claude or Codex (the map's Export button downloads it instead) | No |
| `.cache/` | The scan, the description worksheets, the last update's changes, the running server's address, and, for a blueprint, the last 20 versions of the plan that **Undo** goes back to | No. Safe to delete, though Undo then has nothing to go back to |
| `.gitignore` | Keeps this whole folder out of git | No |

### A map from an older Floorplan

Older versions of Floorplan, and the original plugin, keep the map in a `floorplan/` folder, and the oldest ones in `show-code/`. Floorplan Weaver never reads, copies, moves or deletes such a folder. When one holds an old map's names (an `architecture.json`, a `graph.json` or a `descriptions/` folder), status, the scan, refresh and the hub say one line while `.floorplan_weaver/` holds neither an `architecture.json` nor a `graph.json`: "An older Floorplan map may be in floorplan/. Floorplan Weaver does not copy it. To keep its descriptions, copy its architecture.json and descriptions/ (and custom-flows.json, if it has one) into .floorplan_weaver/ yourself before the first build." Once it holds either (and so always in the build's `OLD MAP` line), they and the build say instead, since copying over would replace newer files: "An older Floorplan map may still be in floorplan/. Floorplan Weaver never reads or copies it. Compare it with .floorplan_weaver/ and copy by hand anything you still need, without replacing newer files, then build again; otherwise delete or move it." If the old folder has no `architecture.json`, copy what you need from it, move it aside, and run again: while `.floorplan_weaver/` has no `architecture.json`, a run following `workflow.json` stops on the old map. It is only a hint, by name, so a project's own `floorplan/` folder may get it too. The scan leaves such a folder out of the map, because an old map's page and helper scripts are not your code; it lists it as skipped ("may be an older Floorplan map") when it meets files there. An old map that keeps itself out of git has no files git lists, so it gets no skipped entry, but the scan still says the line. If it is your own code, rename the old map folder (or your folder) and scan again to bring it back. Do not copy the old `index.html`: the build writes a new page. The old folder is yours to keep or delete.

### Editing names and structure

Your edits to `architecture.json` and `descriptions/` are kept on every update. You can:
- rename a part, or reword a description;
- move files between parts by changing the `paths` patterns;
- add a connection the scan missed;
- pin a note to a file;
- add or change flows and the tour.

Or just ask Claude or Codex ("rename 'Main server' to 'Shop API' on the floorplan").

A blueprint is edited the same way, through `plan.json` and `architecture.json`, or by asking your session to change them. The plan's format is in [`blueprint.md`](../skills/floorplan/references/blueprint.md).

The full format is in [`skills/floorplan/references/schema.md`](../skills/floorplan/references/schema.md), and the style guide for names and descriptions is in [`writing-descriptions.md`](../skills/floorplan/references/writing-descriptions.md).

## `CLAUDE.local.md`

In Claude Code, after the first map, Claude asks whether future sessions in your project should use it. Only if you say yes, Floorplan adds a short marked section here, telling future Claude Code sessions that the map exists and how to look things up in it. `CLAUDE.local.md` is Claude Code's file for personal project notes, loaded at the start of every session like `CLAUDE.md`. Floorplan:
- creates the file if you don't have one;
- only ever rewrites its own section, between `<!-- floorplan:start -->` and `<!-- floorplan:end -->`, and keeps it current on each update;
- adds the file to your clone's private ignore list, `.git/info/exclude`.

To remove it, delete the section. To keep it from coming back, put `<!-- floorplan:off -->` anywhere in `CLAUDE.local.md`. (Before 0.4.4, Floorplan added the section without asking; if you have it from then, it stays until you remove it.)

A blueprint adds no section, since there's no code to look up yet. Claude offers it once the map switches to the real code.

In Codex this file isn't touched. Codex has no personal, uncommitted notes file (`AGENTS.md` is shared with your team), so Floorplan doesn't add a note there.

## Staying out of git

- **`.floorplan_weaver/`** contains its own `.gitignore` that ignores everything in the folder, including itself. Your `.gitignore` isn't changed, and the folder stays out of `git status`. If that `.gitignore` can't be written (something else stands in its place), the build's `GIT` line warns you. If git tracks a `.gitignore` of your own there, Floorplan leaves it as it is and adds `/.floorplan_weaver/` to `.git/info/exclude` instead, so the map's new files stay out of git; the `GIT` line says which, with the command that untracks the files. When git tracks a `.gitignore` of your own in `.floorplan_weaver/` that does not ignore the map, and the `.git/info/exclude` line can't be added (an unattended run, or that file is a link or can't be written), new map files can show in git: check the `GIT` line and add an ignore rule for `.floorplan_weaver/` yourself.
- **`.floorplan_weaver/`** is also listed in `.git/info/exclude`, as a second guard, when the folder you mapped is in a git repository and git does not already ignore it. The line is `/.floorplan_weaver/`, with the mapped folder's path from the top of the repository in front when it is a subfolder. In a linked worktree, git names the shared exclude file. A folder that is not a repository itself, but holds several, gets no line in any of them. [Unattended mode](unattended.md) leaves `.git/info/exclude` alone, and so does a build that finds it is a link or can't write it; the `GIT` line says which.
- **`CLAUDE.local.md`** is listed in `.git/info/exclude`, the per-clone ignore list that is never committed. If your project already ignores it, nothing is added.

The map is personal to each clone. Teammates who install Floorplan make their own.

If files in `.floorplan_weaver/` were committed to git, ignoring them doesn't untrack them. The build tells you the command that does, which keeps the files on disk:

```bash
git rm -r --cached .floorplan_weaver
```

An old map folder that was committed stays as it is: Floorplan never changes it.
