# The hub

This is for this fork, a public fork of haydenschmitty/floorplan with no upstream remote configured. The hub is one page, on your machine, for every project you work on. It shows each project's map with its plan, its pull requests and its documents side by side, with a tray of what you stage for your own Claude Code session. It is run from a clone of this repository and is not part of the installed plugin.

## Starting it

You need Node 18 or newer and nothing else. From the clone:

```bash
node hub/server.mjs            # serves http://127.0.0.1:4370/ and opens it in your browser
node hub/server.mjs --port 4400 --no-open
```

The hub listens on `127.0.0.1` only, so no other machine can reach it, and it answers only to its own name. The page it serves carries a token that its programs and the page use. Approving, declining and staging things for Claude Code also need a second value that only the page holds. Both are a guard against mistakes, not a lock: the hub has no sign-in, so any program running as you can load the page and read them.

### Every day, as a user service

`hub/floorplan-weaver-hub.service` is a systemd user unit that starts the hub with `--no-open` and restarts it if it stops with an error. Edit the two paths in it (the full path to `node`, and your clone; keep the quotes around a path with a space in it), then run:

```bash
mkdir -p ~/.config/systemd/user
cp hub/floorplan-weaver-hub.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now floorplan-weaver-hub
```

A user service starts with a short PATH (normally `/usr/local/bin:/usr/bin`). If `gh` or `git` are in `~/.local/bin` or another folder of your own, the hub does not find them: the pull request reads then say the program is missing. Fix it in either of two ways. Remove the `#` on the `Environment=PATH=` line in the unit and list the folders that hold them, or point the hub at each program with the `FLOORPLAN_GH` and `FLOORPLAN_GIT` settings (a full path each; add `Environment=FLOORPLAN_GH=/full/path/to/gh` lines to the unit). The hub looks the programs up once, when it starts, so restart it after a change. After you edit the installed unit, run `systemctl --user daemon-reload`, then `systemctl --user restart floorplan-weaver-hub`.

A user service runs only while you are logged in. To keep it running after you log out and from boot, run this once (it is your command to run; nothing here runs it):

```bash
loginctl enable-linger "$USER"
```

Then open `http://127.0.0.1:4370/`. If that port is taken, the hub takes the next free one, up to 20 higher. Only one hub runs for a state folder: a second one prints `The hub is already running at <address>` and stops. It prints the address it chose (`Hub: http://127.0.0.1:<port>`, in the journal for the service) and writes it as `url` in `server.json` in the state folder. To see what it says, run `journalctl --user -u floorplan-weaver-hub`. To stop it, run `systemctl --user disable --now floorplan-weaver-hub`. Nothing in this repository installs or starts the unit for you.

## Adding a project

On the hub's front page choose **New project**. You pick a folder from the projects folder (`~/Projects` unless `projectsRoot` in `settings.json` in the state folder says another full path); folders outside it cannot be chosen. The hub reads each repository's GitHub address with `git`. The page's folder list comes from `/hub/api/folders` and a new project is made with a POST to `/hub/api/projects`.

If the project has a map (`.floorplan_weaver/graph.json` and `.floorplan_weaver/index.html` in the project's folder, made as [Getting started](getting-started.md) describes), the hub shows it in the middle of the page. A map with only one of the two files is not shown: build it again. Build the map with this clone's scripts (`node /path/to/clone/skills/floorplan/scripts/build.mjs /path/to/project`) at least once. After that you need not build it again when the page code changes. Every page records the page code it was made with, and the map it shows. Before the hub starts a project's map, it checks that record, and if the page was made with other code (an older version of the hub's columns, say), or shows another map than the `graph.json` beside it, it makes `index.html` again from the map's `graph.json` with its own code. That is the same file the build would write. It starts no program and changes nothing else. If the page cannot be made again (its `graph.json` lacks the parts the viewer reads, say), the old page is kept, and the hub's log says why. A `graph.json` that is not JSON at all stops the map from starting, as it always has: build the map again. If `graph.json` changes while the page is made (a build running at that moment), the hub makes the page again from the new copy, up to three times in all; a page still behind after that is made again at the next start. The hub reads its page code when it starts, so restart it after you update the clone. The hub never writes in your project's repository. The map's `.floorplan_weaver/` folder is written only by Floorplan's own scripts and by this one page write, and stays out of git. A Claude Code session in the project's folder is told where the map is and to look things up in it with the map's `query.mjs`, once the hub's hooks are installed (see [Pairing your Claude Code session](#pairing-your-claude-code-session)).

A project without a map gets the whole page, with an empty map: the goals, approvals, strip, documents and tray all work, and the map area shows the project's folder and how to make the map. The simplest way is to open Claude Code in the project's folder and ask it to draw the map. With the hub's hooks installed, the session is told to follow this clone's own Floorplan skill (`skills/floorplan/SKILL.md`), to write the map into the project's `.floorplan_weaver/` folder and to leave opening it to the page. Claude Code stays optional: to build the map by hand, run `node /path/to/clone/skills/floorplan/scripts/scan.mjs /path/to/project` (the empty map area shows this clone's own path; on Windows, joined with backslashes, quoted for PowerShell and labelled "in PowerShell"), write `architecture.json` in the project's `.floorplan_weaver/` folder as the skill describes, then run `node /path/to/clone/skills/floorplan/scripts/build.mjs /path/to/project`. You can also open a terminal in the project's folder and ask an agent session there, such as Claude Code, for a Floorplan map. For an empty folder, ask it for a blueprint, which it plans from what you tell it. Once the map is written, the page turns into the map page by itself. Until then, any other address under the project's page answers that the project has no map yet.

The hub reads a map only from `.floorplan_weaver/`. A project whose map is only in an old `floorplan/` folder, from before maps moved, gets the page with an empty map, which says to build the map again. Floorplan never copies, moves or deletes the old folder. Before the steps, the page gives the line status and the scan say for the same folder. While `.floorplan_weaver/` holds neither an `architecture.json` nor a `graph.json`, that is its first form: "An older Floorplan map may be in floorplan/. Floorplan Weaver does not copy it. To keep its descriptions, copy its architecture.json and descriptions/ (and custom-flows.json, if it has one) into .floorplan_weaver/ yourself before the first build." Once it holds either, it is the second form, which says to compare the old folder with `.floorplan_weaver/` and copy by hand anything still needed, without replacing newer files, then build, or to delete or move it.

## What the page shows

- **The map**, in the middle, with the project's goals as a row of cards above it.
- **Goals**, with each goal's steps and their status: To do, In progress, In review, Waiting on you, Done. A step waiting on you says what it waits on (a merge, a walk through the page), and is not blocked. A step that is held up (a block set by hand, failing checks, a step it waits on, too long in one status, an open question on it) shows a "Blocked" chip. Blocked is never a status you set.
- **Choices**, between Goals and Approvals: a decision between two to four options that a session offers with `propose.mjs choose`. Each option says its trade-off and what it changes, with **Show on map** (the map, the goal row and a banner show what it would change, as Review on map does for an approval) and **Pick**. **None of these** settles a choice with nothing picked. Pick and None of these ask you to confirm, and each is recorded as a ruling ("Decided by" you, with the date), with every option and the one picked. A picked option that changes the plan becomes a card in Approvals, to approve or decline like any other. The column is a rail while no choice is open; it opens by itself when one arrives where that takes no room from another column (otherwise its rail counts it), and folds again once the last one is settled. On a laptop, open choices sit above Approvals in the Work view. When a choice and a question (or two choices) change the same goal or step, each card says so and names the other. Every choice has an optional note box: your own words go with the pick, verbatim (with None of these, your own answer). A choice from a document's decision block says which document it came from, with **Open in document**, and offers no pick once its passage has changed or is gone. A step a choice is about shows **Your pick** in Goals.
- **Approvals**: what waits for you, with Approve (and an optional note), Review on map and Decline. Each ruling records who decided it ("Decided by" the person named in `hub.json`) and when. Rulings are never edited or removed. A pull request into main is a card too, its title led by the repository and number ("shop #12: …"), with its review and checks, **Open on GitHub** to merge it there (the hub only reads GitHub) and Review on map.
- **The strip** under the map: pull requests as bars by day, and rulings and reports as dots. Buttons choose 1 week, 2 weeks (the default) or 4 weeks ending today, and Custom takes a From day and a To day. A range is 1 to 182 days and ends today at the latest. The choice is remembered for each project. When a range goes back further than the hub has read, it reads GitHub once more, read-only. On a wide screen, drag the strip's top edge (or use the arrow keys on it) to make it taller or shorter, remembered for each project; it spans the map's width, so folding a column beside the map makes it longer.
- **Details** for what you select, **Document**, and the **tray** of what you stage for Claude Code. On a wide screen every column but the map folds to a rail and resizes by dragging its edge; the tray opens at 480px, and staging something opens it if it is folded, where that takes no room from another column (otherwise its rail counts what waits).
- **All projects**, at the left of the top bar, goes back to the hub's front page.

### The Document column

At the very top, **Proposed** lists the shared copies: reading copies of a spec, PRD or report that is still on a pull request's branch (see `share` below). Each row names its pull request, its step, the file's path in its repository and when it was shared, and an open copy's header links the pull request. The hub removes a copy once it reads its pull request merged or closed. Like Latest reports, the group folds away while a document is open. Below it, **Latest reports** lists the five reports whose files were written last, newest first, so a new report is one click away wherever its own date sorts it; each says when its file was written, and the list folds away while a document is open. Below that, it lists the project's reports and its own documents, newest first. Reports are Markdown or HTML files in the project's state folder under `reports/`. The project's own documents are the Markdown files under its `docs/` folder. A search box matches titles, summaries and text, and every word must match. One document is open at a time. A report's header can link it to goals, steps and cards. Select text in a Markdown document and choose **Stage for Claude Code** to put that passage in the tray. Nothing outside the reports folder, the shared copies and `docs/` is ever shown.

An HTML report reads best wide: **Open over the map**, in its header or beside it in Details, opens it in a sheet centred over the map, about 90% of the map's width and 88% of the window's height. **Minimise** drops the sheet to a bar at the bottom of the map that brings it back as it was; **Close** removes it. It is the same sealed frame as in the column, so the report cannot reach the hub. A report whose file changes is read again, and one that goes away closes the sheet.

A Markdown document can carry decisions for you to rule on, each as a fenced block that reads as plain text anywhere else:

````
```decision d1
question: May the agent batch its own requests?
options:
- yes: lift the rule, for the agent's own requests only
- no: keep it serial, one generation at a time
recommend: yes
about: g7, s27
```
````

The id is 1 to 32 lower-case letters, digits or hyphens, unique in the document; `question:` is one line; `options:` is followed by two to four `- key: meaning` lines; `recommend:` and `about:` are optional. Once its session offers the document (`propose.mjs choose --document`), each block is drawn in place as the same card as in Choices, where you pick it with a note if you like. A settled block shows its ruling, and says so when the passage changed after you ruled. A block not offered yet, or one that is not well formed, stays as text with a line saying why.

## Pairing your Claude Code session

The hub starts no Claude Code of its own. You run Claude Code yourself, in a terminal in the project's folder, and the hub pairs with it. Claude Code is optional: pairing is on once you have installed the hub's hooks, and off again once you remove them.

### Installing the hooks

If upstream Floorplan's plugin is installed in Claude Code, uninstall it first (`claude plugin uninstall floorplan@floorplan`). It draws maps into its own old folder, where the hub does not look. This fork's own plugin, installed from your clone, can stay. Then, from anywhere:

```bash
node /path/to/clone/hub/pair.mjs install
node /path/to/clone/hub/pair.mjs status
node /path/to/clone/hub/pair.mjs remove
```

`install` adds two hooks and a status line to Claude Code's own settings (`~/.claude/settings.json`, or `settings.json` in `CLAUDE_CONFIG_DIR` when that is set) and keeps a copy of the file as it was, beside it, ending in `.before-hub`. An install that only repairs the hub's own entries keeps the copy it already made; an install after `remove` makes a fresh one. It keeps everything else in the file (though it writes the file back with its own spacing), refuses a file it cannot read or whose hooks are not in the shape Claude Code reads, and adds nothing twice. If you already have a status line, it leaves yours alone and says how to add the planner's line to it. `status` says what is installed, and warns you if a Floorplan plugin is switched on (upstream Floorplan should go; this fork's own plugin, installed from your clone, can stay). `install` counts a hook as the hub's only in a group with no matcher at all, as it writes them, and a status line only when it is exactly the one it writes, so a group of yours with a matcher (even an empty one) gets the hub's own group beside it, and a status line of yours that has the planner's command in it stays yours; `install` and `status` say it seems to run the planner's line. `remove` takes out exactly the entries `install` wrote; a hook or status line of your own that runs this clone's `hub/pair.mjs` is left for you to change, and `remove` points out a hook that names it as `install` writes it (the path in double quotes) and a status line that carries the planner's command as `install` writes it. Restart Claude Code sessions that were open, so they pick up the change.

### The hub-report skill

`install` also copies the hub's report skill, `hub/skills/hub-report/` in the clone, into Claude Code's skills folder (`~/.claude/skills/hub-report/`, or `skills/hub-report/` in `CLAUDE_CONFIG_DIR`). A session uses it whenever it writes a report: the shape (Finding, Evidence, Open questions), the prose and chart rules, the page to copy from `example-report.html`, filing in the project's reports folder with its `hub:` tags, and sharing a spec on a branch with `propose.mjs share`. `node check-report.mjs <report.html>`, in the same folder, checks the rules a machine can check and prints the word count.

Each file `install` writes starts with a line saying the hub installed it, and `install` records each file's checksum in `.hub-installed.json` beside them. Your own rules go in `local.md` in that folder: the skill reads it last, its rules win where they differ, and `install` and `remove` never write or delete it. A file there that does not match that record, one you wrote or one you edited, is never overwritten or deleted: `install` moves the whole folder to `hub-report.before-hub` beside the skills folder (`~/.claude/hub-report.before-hub`: inside the skills folder, Claude Code would load it as a second skill), once, brings your `local.md` back beside the new skill and says so, and with that folder already there it refuses and changes nothing. Run `install` again after updating the clone to update the skill; `status` says whether it is installed and current, out of date, or your own, and names a `hub-report.before-hub` an earlier install left inside the skills folder, which the next `install` moves out (a `local.md` link through it is made again), unless one is beside the skills folder already: then it says so and moves neither. `remove` deletes only the files `install` wrote that nobody has changed, and the folder when nothing of yours is left in it.

The hooks never get in Claude Code's way. Outside a hub project, while the hub is not running, or when the hub is slow, they say nothing and Claude Code goes on as usual.

### What a paired session knows

Every Claude Code session in a hub project's folder (or a folder inside it) is briefed when it starts, after `/clear` and after compaction: how to work with the hub, how to look things up in the map, how to propose plan changes and log a step's status, where to file reports (the project's reports folder, by its full path, with the `hub:about`, `hub:date` and `hub:summary` tags an HTML report carries), and where the plan stands now. The plan is the session's memory, so when a session grows long, clear it: it is briefed again from the plan.

The latest session to start in the folder is the paired one. A session you `/clear` or that compacts keeps the pairing. A session that started while the hub was not running is found by its status line or its first message: it is paired if nothing is, if the paired session's terminal has closed, or if it runs in that same terminal; otherwise it is listed for you to pick. The tray's header says which session is paired ("Paired with the session started 9:02 AM, last message 10:14 AM") and links to it on claude.ai when Remote Control is on. Under **Other sessions here** you can pick another session that started or was found in the folder recently; your pick holds until you pick again, a new session starts there, or the hub finds a session running after your pick's terminal has closed.

### Staging things for Claude Code

Right-click a goal, a step, an approval, a pull request, a card on the map or a document and choose **Stage for Claude Code**; in a Markdown document, select text first to stage that passage. Each lands in the tray. Tick the ones you want and press **Send**: they are armed, and they go with the next message you type in the paired session. Messages you did not type, such as a background task reporting back, never take them. **Cancel** takes them back before then.

Claude Code's status line says what is armed ("Planner: 2 items go with your next message"), and after you send, a note in the terminal says what went with it. The tray marks each item sent, with the start of the message it went with; **Clear sent** removes those.

### When you approve or decline

You never have to tell the session what you decided. When a session proposes a change, it is told to run `propose.mjs wait` with the question's id in the background. That command ends the moment you approve or decline on the page, and Claude Code wakes the session with your ruling: what you decided, your own words if you wrote any, and each goal and step it added or changed. The session can then log steps and start the work.

A ruling `wait` printed is not told again (the hub notes it per project, so a `wait` run by another session or from a terminal counts as heard too). A ruling the session was not waiting for (a question another session asked, or one asked before it was restarted) goes with the next message you type there, and the status line says it is waiting ("Planner: paired · the owner approved q-…"). A session that starts, resumes, clears or compacts is told those rulings in its briefing instead; a new session hears what the session paired before it had not. Declines are kept a day for this, in the pairing's own record; the plan still records nothing for a decline.

### Changing a plan from a terminal

Inside a project folder, a Claude Code session or you can run these, with the full path to this clone (`/path/to/clone` below). The hub must be running, because they talk to it (`wait` keeps asking until it is):

```bash
node /path/to/clone/hub/propose.mjs show
node /path/to/clone/hub/propose.mjs ask --question "..." --recommendation "..." --changes-file changes.json
node /path/to/clone/hub/propose.mjs status <step id> "in work" --headline "..." --note "..."
node /path/to/clone/hub/propose.mjs link <step id> https://github.com/owner/repo/pull/12 --label "..."
node /path/to/clone/hub/propose.mjs unlink <step id> https://github.com/owner/repo/pull/12
node /path/to/clone/hub/propose.mjs share docs/specs/2026-12-09-thing-design.md --pr 12 --step <step id>
node /path/to/clone/hub/propose.mjs unshare docs/specs/2026-12-09-thing-design.md --pr 12
node /path/to/clone/hub/propose.mjs choose --question "..." --options-file options.json
node /path/to/clone/hub/propose.mjs choose --document 2026-12-08-design-note.md
node /path/to/clone/hub/propose.mjs wait <question or choice id>
node /path/to/clone/hub/propose.mjs withdraw <question or choice id>
```

`choose` puts a choice in the Choices column: a question of which, with two to four options, each `{ "name", "tradeoff", "changes" }` (`--options` takes the list as JSON, `--options-file` from a file). Each option's changes must apply to the plan as it is, as a question's do. Only the page picks. The pick is recorded as a ruling, with every option and the one picked, and changes nothing by itself: an option with changes becomes a question in Approvals (its words end "Picked: <name>"), approved or declined like any other, and an option with no changes is kept in the record only. None of these is recorded too. `wait` on a choice prints the pick and the id of the approval it became, to wait on next; a pick the session was not waiting for goes with your next message, as rulings do. `withdraw` takes back an open choice as it does a question.

`share <file> --pr <number> [--step <id>] [--repo <owner/name>]` lets you read a document before its pull request is merged. A session runs it on a spec, PRD or report on its branch, from the project's folder or any git worktree of it (found by the worktree's `.git` file). It sends the file's text to the hub, which keeps a reading copy in the project's state folder under `shared/`, outside every repository, and lists it in the Document column under **Proposed**. The hub never reads the branch itself. The file must be Markdown or HTML, at most 5 MiB. The copy is known by the file's path in its repository, so sharing it again for the same pull request replaces it with the newer text. A pull request the hub already reads merged or closed is refused. A copy is for reading: its decision blocks are not offered with `choose --document`. `--repo` is needed only when the project has more than one repository; a project with none cannot share, since nothing would ever remove the copy. After each read of the pull requests, every copy whose pull request is merged or closed is removed; a copy whose pull request the hub cannot see stays (a read that failed removes nothing). Only `propose.mjs` finds a project from a git worktree outside its folder: a Claude Code session started there is not paired with the page. `unshare <file> --pr <number>` removes a copy by hand. It finds the copy by what was shared, even for a repository no longer in the project; `--repo` is needed only when two repositories each have a copy of that file for that number. When the file's checkout is gone, `unshare --source <path> --pr <number>` names the copy by its path in its repository, as **Proposed** shows it. If a copy's file cannot be removed, `unshare` says why and the copy stays listed: fix the cause and run `unshare` again. The hub retries on its own only for a copy whose pull request it reads merged or closed. An HTML copy is served sealed, like an HTML report, and opens over the map too. The same requests go to `/hub/api/projects/<project>/shared` with the hub's token (`remove: true` to unshare).

`choose --document <file>` offers a document's decision blocks (a report's file name, or `docs/<path>`): each new block becomes a choice, and it prints one `wait` line per new id. Offered again, an unchanged block keeps its choice, a changed one is withdrawn and offered again, and one that is gone or no longer well formed is withdrawn; a settled block stays settled (to ask again, give it a new id). A pick on a document's choice reads the document again and is refused if the passage changed or is gone. Its ruling keeps the block's and the document's sha256, your note, and a copy of the document as the hub read it.

`show` prints the goals, steps and open approvals. `ask` puts a question in the Approvals column; it changes nothing until you approve it on the page. Its changes are a JSON list, each `{"op": "add" | "update" | "remove", "kind": "goal" | "step", "id": "<its id>", "value": {...}}`. Everything about the goal or step goes inside `value`, a new step's `goal` too: `[{"op":"add","kind":"step","id":"s4","value":{"goal":"g1","title":"..."}}]`. `ask --help` (or `choose --help`) prints the format, with an example of each kind: add a goal, add a step, update a step, block a step, clear a block, remove a step. It needs no project and no running hub. A change the plan cannot use is refused with words naming the shape expected, for example that a step needs its goal inside `value`. Such a refusal ends with where to find the format. `withdraw` takes back an open question, so a session that wants to change its proposal withdraws it and asks again instead of asking a second question beside it; nothing in the plan changes, the session is not told, and a `wait` on it prints "Withdrawn". Approving and declining stay the page's alone. When two open questions change the same goal or step, each card says so at its top, naming the other. To clear a step's or goal's block, propose an update that sets `block` to `null`, for example `[{"op":"update","kind":"step","id":"s1","value":{"block":null}}]`. A question carries at most 200 changes. `link` puts a link on a step: a pull request, a report page or a release. Like a status, it needs no approval and is not a ruling. The address must be http or https. With no `--label`, the label comes from the address: `repo #12` for a GitHub pull request or issue, or the host and the last part of the path. The same address again with `--label` changes its label (without one, the link keeps the label it has), and `unlink` takes the link off. A step carries up to 20 links. The page shows them under the step, in Goals and in Details, each opening in a new tab, and `show` lists them under each step. The same requests go to `/hub/api/projects/<project>/links` with the hub's token. A question's changes can also set a step's `links`. An undo keeps the links logged since the ruling it undoes, unless that ruling set the step's links itself: then the step's links come back as they were before it. `status` logs a step's status (`not started`, `in work`, `in review`, `waiting on you` or `done`); `waiting on you` needs a `--note` saying what it waits on. `--headline` gives the status one line, of at most 120 characters, to be read first. The page shows it under the step's title in Goals. In Details it shows the headline, with the full note behind **Show the note**. `show` gives the headline after the status and the note on the line under it. The session's briefing gives the headline alone in the plan's lines (its Waiting on you list keeps the note, which says what you are to do). A question's changes cannot set a headline, and an undo keeps the latest one. The headline belongs to its status: the next status logged without one clears it. `show` lists the steps waiting on you before the blocked ones. `wait` ends when you approve or decline that question (or a session withdraws it) and prints what happened; it gives up after a day, saying the question is still open. It reads `/hub/api/projects/<project>/ruling` with the hub's token, and once it has printed the ruling it posts `pair/waited`, so the ruling is not told again. The same requests go to `/hub/api/projects/<project>/questions`, `/hub/api/projects/<project>/choices`, `/hub/api/projects/<project>/status` and `/hub/api/projects/<project>/withdraw` with the hub's token. Approving, declining and undoing (`approve`, `decline`, `undo`), picking (`choices/pick`, `choices/none`), and staging for Claude Code (`staged/*`, `pair/pick`), also need the page's own key, which the hub never writes to disk (a guard against mistakes, not a lock). The page reads `/hub/api/projects/<project>`, its `events` stream, `strip` and `documents`.

## Where the record lives

Outside every repository, in the state folder: `~/.local/state/floorplan-weaver/` (`$XDG_STATE_HOME/floorplan-weaver/` when that is set). Each project has a folder in it with `hub.json` (the settings), `plan.json`, `questions.json`, `choices.json`, snapshots for undo, `reports/`, and `decided/`, a copy of each document as it was when you ruled on one of its decisions (named by the ruling, never changed). Folders are private to you (mode 700) and files too (600). Every write is whole: a temporary file, then a rename.

`plan.json` and `hub.json` carry `schemaVersion: 1`. A file without it reads as version 1. A file of any other version is refused: the page says which file and which version, and nothing is written over it. If the plan file is changed by hand and no longer reads, the page keeps the last good plan, shows a banner naming the file and the problem, and writes nothing over it.

## Backups

The state folder is outside git. Ask whoever looks after this machine's backups to cover it.

## Working on the hub

The types, the pinned compiler and the tests are in [Developing Floorplan](development.md#the-hubs-types). What the hub starts and sends is in [Is it safe to install?](is-it-safe.md#the-hubs-programs).
