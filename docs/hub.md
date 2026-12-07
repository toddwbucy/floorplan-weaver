# The hub

This is for this fork, a public fork of haydenschmitty/floorplan with no upstream remote configured. The hub is one page, on your machine, for every project you work on. It shows each project's map with its plan, its pull requests, its documents and its Claude Code conversation side by side. It is run from a clone of this repository and is not part of the installed plugin.

## Starting it

You need Node 18 or newer and nothing else. From the clone:

```bash
node hub/server.mjs            # serves http://127.0.0.1:4370/ and opens it in your browser
node hub/server.mjs --port 4400 --no-open
```

The hub listens on `127.0.0.1` only, so no other machine can reach it, and it answers only to its own name. The page it serves carries a token that its programs and the page use. Approving, declining and talking to Claude Code also need a second value that only the page holds. Both are a guard against mistakes, not a lock: the hub has no sign-in, so any program running as you can load the page and read them.

### Every day, as a user service

`hub/floorplan-weaver-hub.service` is a systemd user unit that starts the hub with `--no-open` and restarts it if it stops with an error. Edit the two paths in it (the full path to `node`, and your clone; keep the quotes around a path with a space in it), then run:

```bash
mkdir -p ~/.config/systemd/user
cp hub/floorplan-weaver-hub.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now floorplan-weaver-hub
```

A user service starts with a short PATH (normally `/usr/local/bin:/usr/bin`). If `claude`, `gh` or `alacritty` are in `~/.local/bin` or a node version manager's folder, the hub does not find them: the chat and the pull request reads then say the program is missing. Fix it in either of two ways. Remove the `#` on the `Environment=PATH=` line in the unit and list the folders that hold them, or point the hub at each program with the `FLOORPLAN_CLAUDE`, `FLOORPLAN_GH` and `FLOORPLAN_ALACRITTY` settings (a full path each; add `Environment=FLOORPLAN_CLAUDE=/full/path/to/claude` lines to the unit). The hub looks the programs up once, when it starts, so restart it after a change. After you edit the installed unit, run `systemctl --user daemon-reload`, then `systemctl --user restart floorplan-weaver-hub`.

A user service runs only while you are logged in. To keep it running after you log out and from boot, run this once (it is your command to run; nothing here runs it):

```bash
loginctl enable-linger "$USER"
```

Then open `http://127.0.0.1:4370/`. If that port is taken, the hub takes the next free one, up to 20 higher. Only one hub runs for a state folder: a second one prints `The hub is already running at <address>` and stops. It prints the address it chose (`Hub: http://127.0.0.1:<port>`, in the journal for the service) and writes it as `url` in `server.json` in the state folder. To see what it says, run `journalctl --user -u floorplan-weaver-hub`. To stop it, run `systemctl --user disable --now floorplan-weaver-hub`. Nothing in this repository installs or starts the unit for you.

## Adding a project

On the hub's front page choose **New project**. You pick a folder from the projects folder (`~/Projects` unless `projectsRoot` in `settings.json` in the state folder says another full path); folders outside it cannot be chosen. The hub reads each repository's GitHub address with `git` and starts the project with Claude Code off. The page's folder list comes from `/hub/api/folders` and a new project is made with a POST to `/hub/api/projects`.

If the project has a map (`.floorplan_weaver/graph.json` and `.floorplan_weaver/index.html` in the project's folder, made as [Getting started](getting-started.md) describes), the hub shows it in the middle of the page. A map with only one of the two files is not shown: build it again. Build the map with this clone's scripts (`node /path/to/clone/skills/floorplan/scripts/build.mjs /path/to/project`) at least once: a map built by an older Floorplan opens without the hub's goals, approvals and session column. The hub never writes in your project's repository; the map's `.floorplan_weaver/` folder is written only by Floorplan's own scripts, which keep it out of git. The project's Claude Code session is told where the map is and to look things up in it with `node .floorplan_weaver/query.mjs`.

A project without a map gets the whole page, with an empty map: the goals, approvals, strip, documents and Claude Code column all work, and the map area shows the project's folder and how to make the map. The simplest way is to turn on Claude Code in its column and ask it to draw the map; its session is told to follow this clone's own Floorplan skill (`skills/floorplan/SKILL.md`), to write the map into the project's `.floorplan_weaver/` folder and to leave opening it to the page. Claude Code stays optional: to build the map by hand, run `node /path/to/clone/skills/floorplan/scripts/scan.mjs /path/to/project` (the empty map area shows this clone's own path; on Windows, joined with backslashes, quoted for PowerShell and labelled "in PowerShell"), write `architecture.json` in the project's `.floorplan_weaver/` folder as the skill describes, then run `node /path/to/clone/skills/floorplan/scripts/build.mjs /path/to/project`. You can also open a terminal in the project's folder and ask an agent session there, such as Claude Code, for a Floorplan map. For an empty folder, ask it for a blueprint, which it plans from what you tell it. Once the map is written, the page turns into the map page by itself. Until then, any other address under the project's page answers that the project has no map yet.

The hub reads a map only from `.floorplan_weaver/`. A project whose map is only in an old `floorplan/` folder, from before maps moved, gets the page with an empty map, which says to build the map again. Floorplan never copies, moves or deletes the old folder. Before the steps, the page gives the line status and the scan say for the same folder. While `.floorplan_weaver/` holds neither an `architecture.json` nor a `graph.json`, that is its first form: "An older Floorplan map may be in floorplan/. Floorplan Weaver does not copy it. To keep its descriptions, copy its architecture.json and descriptions/ (and custom-flows.json, if it has one) into .floorplan_weaver/ yourself before the first build." Once it holds either, it is the second form, which says to compare the old folder with `.floorplan_weaver/` and copy by hand anything still needed, without replacing newer files, then build, or to delete or move it.

## What the page shows

- **The map**, in the middle, with the project's goals as a row of cards above it.
- **Goals**, with each goal's steps and their status: To do, In progress, In review, Waiting for approval, Done. A step that is held up shows a "Blocked" chip. Blocked is never a status you set.
- **Approvals**: what waits for you, with Approve (and an optional note), Review on map and Decline. Each ruling records who decided it ("Decided by" the person named in `hub.json`) and when. Rulings are never edited or removed.
- **The strip** under the map: pull requests as bars by day, and rulings and reports as dots. Buttons choose 1 week, 2 weeks (the default) or 4 weeks ending today, and Custom takes a From day and a To day. A range is 1 to 182 days and ends today at the latest. The choice is remembered for each project. When a range goes back further than the hub has read, it reads GitHub once more, read-only.
- **Details** for what you select, and **Document**.
- **All projects**, at the left of the top bar, goes back to the hub's front page.

### The Document column

It lists the project's reports and its own documents, newest first. Reports are Markdown or HTML files in the project's state folder under `reports/`. The project's own documents are the Markdown files under its `docs/` folder. A search box matches titles, summaries and text, and every word must match. One document is open at a time. A report's header can link it to goals, steps and cards. Select text in a Markdown document and choose **Add to message** to put it in the session's message box. Nothing outside the reports folder and `docs/` is ever shown.

## Claude Code, optional and per project

Claude Code is off for every project until you enable it. In a project's session column choose **Enable Claude Code**. This is the one place you turn it on, and it records who turned it on.

Enabling it means you trust that folder: what Claude Code reads there goes to Anthropic, under your own Claude Code login. The hub adds no account or key. Nothing runs `claude` for a project that has not been enabled.

### The session column

The column is a chat with the project's own Claude Code, which the hub runs without a terminal in its streaming mode. Replies appear as they are written. Each tool it uses is one short line, with secrets masked where the hub recognises them; masking goes by pattern, so some can still show. After a reload, a tool that was refused or failed reads "Tried" instead of "Used". Your messages and Claude Code's replies are shown as written. Each permission question is a card that shows exactly what Allow approves, with Allow, Deny and Claude Code's own suggestions. Only the page is meant to answer a card or type into the session, not a terminal (a guard against mistakes, as above). Stop ends the turn in progress. **Continue in a terminal** opens the same conversation in a terminal window (`claude --resume`), and the column waits until you finish there.

### Changing a plan from a terminal

Inside a project folder, a Claude Code session or you can run these, with the full path to this clone (`/path/to/clone` below). The hub must be running, because they talk to it:

```bash
node /path/to/clone/hub/propose.mjs show
node /path/to/clone/hub/propose.mjs ask --question "..." --recommendation "..." --changes-file changes.json
node /path/to/clone/hub/propose.mjs status <step id> "in work" --note "..."
```

`show` prints the goals, steps and open approvals. `ask` puts a question in the Approvals column; it changes nothing until you approve it on the page. To clear a step's or goal's block, propose an update that sets `block` to `null`, for example `[{"op":"update","kind":"step","id":"s1","value":{"block":null}}]`. A question carries at most 200 changes. `status` logs a step's status (`not started`, `in work`, `in review`, `waiting on you` or `done`). The same requests go to `/hub/api/projects/<project>/questions` and `/hub/api/projects/<project>/status` with the hub's token. Approving, declining and undoing (`approve`, `decline`, `undo`), and staging for Claude Code (`staged/*`, `pair/pick`), also need the page's own key, which the hub never writes to disk (a guard against mistakes, not a lock). The page reads `/hub/api/projects/<project>`, its `events` stream, `strip` and `documents`.

## Where the record lives

Outside every repository, in the state folder: `~/.local/state/floorplan-weaver/` (`$XDG_STATE_HOME/floorplan-weaver/` when that is set). Each project has a folder in it with `hub.json` (the settings), `plan.json`, `questions.json`, snapshots for undo, and `reports/`. Folders are private to you (mode 700) and files too (600). Every write is whole: a temporary file, then a rename.

`plan.json` and `hub.json` carry `schemaVersion: 1`. A file without it reads as version 1. A file of any other version is refused: the page says which file and which version, and nothing is written over it. If the plan file is changed by hand and no longer reads, the page keeps the last good plan, shows a banner naming the file and the problem, and writes nothing over it.

## Backups

The state folder is outside git. Ask whoever looks after this machine's backups to cover it.

## Working on the hub

The types, the pinned compiler and the tests are in [Developing Floorplan](development.md#the-hubs-types). What the hub starts and sends is in [Is it safe to install?](is-it-safe.md#the-hubs-programs).
