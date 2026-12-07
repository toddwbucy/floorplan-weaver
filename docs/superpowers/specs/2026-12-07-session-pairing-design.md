# A terminal Claude Code session paired with the planner

Written 2026-12-07 from a design session with the owner. Full design: a project.

## Why

The hub's Claude Code column is a chat the hub draws itself, talking to `claude` in its headless mode. It is clunky. Most `/` commands do not work, adding a file is awkward, and Remote Control cannot reach it: Remote Control is documented only for the interactive app and its server mode. The owner first asked for the full Claude Code inside the page, with no terminal emulation. He then stepped back: "maybe I'm trying to force a square peg in a round hole. Claude Code works really well". What is needed is a tight tie between the planner and a normal Claude Code session.

So the session stays Claude Code as it is, in the owner's own terminal, with every command, adding files and Remote Control. The planner becomes the place where he looks and points. He stages things he sees for Claude Code, and when he is ready he sends them, and they go with his next message. The session already writes back to the planner through `propose.mjs`. This adds the other direction, and it retires the chat column, which frees the page.

## Goals

- **Stage anything on the planner for Claude Code** from a right-click menu: a file, a map card, a goal, a step, a pull request, a passage of a document.
- **A staging tray** holds staged items for as long as needed. The owner ticks the ones he wants and presses Send. Those, and only those, go with his next message in the project's paired session.
- **He cannot forget what is armed.** Claude Code's status line says what goes with the next message, and a note after sending says what went.
- **Pairing finds itself.** The hub knows the latest Claude Code session in each project's folder without being told.
- **Every session in a hub project behaves like a hub session.** At start, after `/clear` and after compaction, it gets the hub's instructions (the "app prompt") and a short briefing on where the plan stands.
- **The chat column is retired**, with the code behind it.

## Non-goals

- Claude Code inside the page, in any form: no terminal emulation and no drawn chat.
- A column that shows a file's contents, in the space the chat leaves. That is the next design, on its own.
- Starting, stopping or typing into a session from the hub. The owner starts Claude Code himself.
- Sending items that start a turn on their own. The owner chose "wait for my next message" over "Claude starts on it". The route for a push (messaging between local sessions, channels) is undocumented or a research preview.
- A plugin carrying the hooks. The owner chose his own settings file for its simplicity. A plugin may come with the move to WeaverTools.

## Anti-goals

- **Context going out that the owner did not mean to send.** Staged is never sent: only items he armed with Send go, and only with the paired session's next message.
- **A broken or slow Claude Code** because of the hub. When the folder is not a hub project, the hub is not running, or anything fails, the hooks print nothing, exit cleanly within a short time, and never block a message.
- **Damage to the owner's settings.** The install changes only its own entries in `~/.claude/settings.json` and leaves everything else exactly as it was. Remove takes out exactly what install put in.
- **Anything written into a project's repository.** No `.claude/` files and no `CLAUDE.md` edits in the project for this.

## Constraints

- The hub's rules hold: it listens on 127.0.0.1 only, the record lives in `~/.local/state/floorplan-weaver/`, programs start with an argument array, and nothing goes out but Claude Code's own traffic and read-only `gh`. **Only the page arms items** (it holds the page key), as today only the page approves. Hooks hold the hub's token, like `propose.mjs`: they can read and collect armed items but cannot arm them.
- The Floorplan plugin itself gains no hooks (`tests/supply-chain.test.mjs`). The hooks belong to the hub, which runs from a clone and is not part of the plugin.
- Each hub file is `// @ts-check` with JSDoc, every shape is in `hub/types.d.ts`, and `docs/hub.md` is checked by `tests/hub-docs.test.mjs`.
- There are no dependencies.
- The words on the page are plain, follow the design system, and keep the large type.
- Claude Code facts relied on (documented, checked 2026-12-07):
  - SessionStart hooks run on start, resume, `/clear` and compaction, with the session id, its folder and a `source` that says which.
  - UserPromptSubmit hooks run when a message is sent, and can add context to it.
  - A hook can show the person a message.
  - The status line runs a command with the session's details on its input.

## Approaches

How a staged item reaches the session:

- **It waits for the next message (chosen).** A UserPromptSubmit hook attaches the armed items to the next message. This is documented and stable, and works in a terminal and with Remote Control, since the hook runs locally.
- **Claude starts on it.** This uses messaging between local sessions or a channel. Dropped: how an outside program finds the session and words the message is undocumented, and a homemade channel needs a "dangerously" launch flag. The owner also wants to gather context, not start a turn on each click.

How sending works:

- **One click sends at once.** Dropped: the owner saw the danger of forgetting that items are queued and sending them with an unrelated message.
- **Stage, then tick and Send right before typing (chosen, the owner's idea).**

Where the hooks and the status line live:

- **The owner's own `~/.claude/settings.json`, set by one hub command that can be undone (chosen).** The owner: "option A is so ... simple". It may change with WeaverTools, and it can be rolled back.
- **A second plugin from this repo.** It is portable, but a plugin cannot set the status line, so that would sit in two places, plus a second plugin to release.
- **A settings file in each project's folder.** Dropped: it writes into the repository.

## Decided by the owner

- The session is a normal Claude Code in a terminal. The hub neither hosts nor imitates it.
- Right-click → **Stage for Claude Code**. A tray with tick boxes. **Send** arms the ticked items for the next message. Unticked items stay for later.
- After sending, the items fall back into the tray, unticked, marked when they were sent.
- The status line shows what is armed, and a note after sending shows what went.
- The session is paired by its folder, the latest one wins, and its session id is tied to the project.
- The planner is the memory: when context grows long, a cleared or compacted session is briefed again from the plan.
- The chat column goes, and its space is for a file column (next design).
- The hooks and the status line go in `~/.claude/settings.json`, installed by a hub command.

## The design

### Install and remove

`node hub/pair.mjs install` adds to `~/.claude/settings.json` (or the settings file under `CLAUDE_CONFIG_DIR`):

- a **SessionStart** hook: `node <clone>/hub/pair.mjs hook session-start`;
- a **UserPromptSubmit** hook: `node <clone>/hub/pair.mjs hook prompt`;
- a **status line**: `node <clone>/hub/pair.mjs statusline`, only if no status line is set. If one is set, install leaves it alone and says how to add the planner's line to it.

**Before installing, the owner uninstalls the old Floorplan plugin** (`claude plugin uninstall floorplan@floorplan`; decided 2026-12-07). The installed copy is upstream 0.11.0 and writes maps into `floorplan/`, where the hub never looks. Until now the chat turned it off for its own sessions, but a terminal session would use it. The briefing points every session at this clone's skill instead. `pair.mjs install` and `pair.mjs status` warn while a Floorplan plugin is switched on. They never change that setting themselves.

`node hub/pair.mjs remove` takes out exactly the entries whose command runs this clone's `hub/pair.mjs`, and the status line if it is the one install set. `node hub/pair.mjs status` says what is installed.

Install writes a copy of the file it is about to change next to it first (`settings.json.before-hub`), writes atomically, and refuses to touch a file that does not parse as JSON. The front page and `docs/hub.md` tell how to install. Nothing installs by itself.

Each hook has a short timeout in its entry (a few seconds). The script gives up on the hub sooner than that and prints nothing.

### Pairing

Every hook call carries the session's id and folder. The hub matches the folder to a project: the project whose root is the folder or contains it, the deepest one if several do. Then:

- **SessionStart** makes that session the project's **paired session**, the latest one wins, with these limits (the reviewer's question 2, settled as my calls):
  - **A terminal keeps its pairing through `/clear` and compaction.** The hook identifies the terminal by its Claude Code process: on Linux it walks up from the hook to the `claude` process. A `clear` or `compact` start from the paired terminal moves the pairing to its new session id. The same from another terminal does not take the pairing.
  - **A brand-new start or a resume takes the pairing**, as the owner said: the latest one wins.
  - **A pick the owner makes in the tray sticks** until he picks again or a brand-new session starts in the folder.
  - **Armed items belong to the project, not the session**, so they follow the pairing. The hub keeps the paired session (its id, folder, when it started and why: start, resume, clear or compact, and when it last sent a message) and the other sessions seen in the project's folder in the last day. It keeps them in the project's record folder (`session.json`). This is the hub's own memory, not a ruling.
- **UserPromptSubmit** from the paired session collects the armed items. A message from any other session in the folder collects nothing, and records that the session is alive.
- The page's tray header shows the paired session: "Paired with the session started 9:02 AM, last message 10:14 AM". When Remote Control is on, it links to the session's claude.ai/code page. Remote Control has its own session id, which the status line and the hooks pick up when it is present, so the link shows only once it is known. It lists the other recent sessions, so the owner can pick one to pair instead.
- A project with no paired session shows how to start one: open Claude Code in the project's folder, once the hooks are installed.

`hub.json`'s `sessionId` (the chat's session) goes. A project needs no "Enable Claude Code" any more. A session the owner starts in a hub project's folder is paired. The `assistant` setting and its ruling are retired, and older rulings that name it stay as they were written.

### The briefing (the app prompt)

On every SessionStart the hook gives Claude, as added context:

1. **The hub's instructions:** what the chat's session gets today from `engines.mjs`, reworded for a terminal session. How to read the plan, propose a change, log a status, look things up in the map, what a reference such as `[step t3 "..."]` means, and drawing the map with this clone's skill when the project has none.
2. **Where the plan stands now:** each goal with its progress, the steps in work, in review or waiting, the open questions, and the blockers. It is short, in the shape `propose.mjs show` prints, and capped in length, with the rest available through `propose.mjs show`.

Compaction and `/clear` therefore never lose the planner's context: it is handed back fresh each time.

### Staging and sending

- **Stage.** A right-click menu item, **Stage for Claude Code**, on map cards (files, modules and endpoints, through the viewer's existing menu), goals and steps, pull requests on the strip and in Approvals, documents, and passages chosen in a document. The staged item is the same reference the chat sends today (`[step t21 "..."]`, `[pr owner/name#4]`, `[passage docs/hub.md "..."]`, and for a file its path). Staging the same thing twice does nothing.
- **The tray** takes the chat column's place on the right while the file column is designed. Each item shows a tick box, its words, and "sent 2:14 PM" once it has been sent. It has **Send N to Claude Code**, **Remove** per item, and **Clear sent**.
- **Send** (page only) arms the ticked items. The tray then says "3 items go with your next message", and Send becomes **Cancel** for armed items.
- **Only a message the owner typed collects them** (decided 2026-12-07, the reviewer's question 1). Claude Code runs the UserPromptSubmit hook for more than typing: a `/loop` round, a background agent reporting back, a message from another session. The hook skips the turns Claude Code wraps as notices (agent reports, messages from other sessions) and built-in commands such as `/clear` and `/compact`. A `/loop` round cannot be told apart and may carry them. The note in the terminal and the tray's "sent with: <first words of the message>" show which message took them.
- **The next message** from the paired session collects the armed items. The hook adds them to the message as context: "From the planner, the owner attached: …", one reference per line. It shows the owner a note in the terminal: "Sent with this message from the planner: step t21, docs/hub.md, PR #4". The items fall back into the tray, unticked and marked sent.
- **Nothing is lost to a slow hook.** The hook asks the hub for the armed items, prints them, and only then tells the hub they went. If Claude Code cut the hook off before that, the items stay armed and go with the next message. Sending twice beats losing them.
- **The status line** refreshes every few seconds (`refreshInterval` in the entry install adds), so it is current while the session is idle, which is when Send is pressed. It reads "Planner: 3 items go with your next message" while items are armed, and "Planner: paired" otherwise. In a folder that is not a hub project it prints nothing.
- **The tray lasts.** Staged items are kept in the project's record folder (`staged.json`) across restarts, until removed.

### Retired

These go:

- the chat column (`77-hub-chat.js`);
- the hub's Claude Code process and its stream-json handling (`chat.mjs`, `engines.mjs`);
- the conversation reader (`transcript.mjs`);
- "Continue in a terminal" and its terminal program (`alacritty` in `programs.mjs`);
- what `sessions.mjs` does for them;
- their endpoints, types and tests;
- the parts of `docs/hub.md` about them.

The empty project page (t23) stops offering to draw the map from the chat. Instead it says: open Claude Code in the project's folder and ask it to draw the map. The briefing tells that session how.

## Left to the builder (my calls)

- **The script name `hub/pair.mjs`**, its commands, and the record files `session.json` and `staged.json`.
- **No per-project switch.** Pairing applies to every hub project once the hooks are installed. The owner turned Claude Code on by installing them. If a project should not pair, it can get a switch later.
- **The briefing's length cap and wording**, and its reuse of `propose.mjs show`'s summary.
- **Remote Control**: a message sent from claude.ai/code to the local session is expected to run the local UserPromptSubmit hook, since hooks run where the session runs. This is inferred from the docs and must be tried by hand. The link to claude.ai/code is shown as "if Remote Control is on".
- **A session in a folder outside every project root** (a git worktree elsewhere, say) is not paired.
- **Tests:**
  - install and remove on settings files with other hooks and other keys present, which must be left exactly as they were;
  - a file that does not parse is refused;
  - a status line already set is left alone;
  - the hooks print nothing and exit 0 with the hub down, outside a project, and on bad input;
  - pairing by folder, deepest root, latest wins;
  - only the paired session collects, staged-but-unarmed items never go, and a second message carries nothing;
  - the tray endpoints refuse anything without the page key;
  - the page's menus and tray words; the types; `docs/hub.md`.
- **A line under `## Unreleased` in `CHANGELOG.md`.**
