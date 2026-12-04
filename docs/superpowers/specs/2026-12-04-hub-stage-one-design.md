# The hub, stage one: a project's plan on its own map

Written 2026-12-04 from the design conversation with Todd in this repository's session, and revised the same day after the design review: the Claude Code session moved into the page, Floorplan's Ask bar was dropped, and the layout became one wide page. It builds on two documents written by the systems session on 2026-12-03 (the fork handoff and "Our own map: a private fork of Floorplan with goals, blockers, a week strip and reports"); where they differ, this document wins for stage one.

The look is set by the "Floorplan" design system (claude.ai artifact `U8FVTvCgAchj9kpQwdWWCW`, version `1796409158-e121` or later): its tokens, its type scale and its layout templates. Since 2026-12-04 it is the one design shared with Weaver-Web: Floorplan colours and type, Weaver-Web's pane grammar, marks and words, and the project cockpit (`WideCockpit`) as the hub's main layout. Where this document and the design system differ on how something looks, the design system wins; on what something does, this document wins.

## Intent and the why

Todd plans with a Claude Code session in a terminal. The process works: the session asks a question with a recommendation, Todd rules, the ruling is written down, the plan changes, the work is graded before code is written. What is missing is a picture. Today the plan lives in text files and in Todd's head, and the two drift.

Todd (2026-12-04): "we dont want to change our workflow we want to augment it with better visuals for the meatbag (me) at the end of the keyboard."

So the hub is **the existing planning process, made visible on the project's map**. It invents no new process. Every concept it shows already exists in how Todd works today:

| On the map | In the process today |
|---|---|
| A proposal, shown as a draft | The session's question with its recommendation |
| Confirm | Todd's ruling, written down with his words and the time |
| The ratified plan | The progress file and its daily history |
| Conflicts shown on a draft | The grading and review findings before code is written |
| Waiting on you | The open questions that wait on Todd's yes |
| The record | The rulings and the plan's history |

The key property, in Todd's words: the plan can be reviewed before it is committed to disk and made part of the record, and a proposed change can be diffed against the ratified plan "to see potential conflicts before we code ourselves into a corner."

**The pain it removes.** Todd (2026-12-04): to see this very design in a form useful to him and still talk about it with the context kept, he had to take it to another session, which built a design system just so he could converse about it. Seeing the work and talking about it belong in one place. So the conversation is not an add-on to the page; it is the centre of it.

**Planning, not explaining.** Floorplan is an explanation tool for what already exists: its Ask bar is read-only, keeps a thread only while the page is open, and shows one answer at a time. That stays the best way to onboard someone, and Todd will point newcomers to the upstream Floorplan plugin for it. The hub turns the idea into a planning tool: the project's full read-write Claude Code session sits in the page beside the map, the plan and the documents it is about.

## The stages (only stage one is designed here)

1. **The hub: projects, each with its plan on its map and its Claude Code session in the page, proven on this repository.** This document.
2. **WeaverTools as a second project**, then the WeaverTools Planner's move from the terminal. Its own design later.

The first version of this document had the conversation in the page as a stage of its own. The design review moved it into stage one (Todd, 2026-12-04), because it is the payoff. A chat view drawn by the hub, in place of the terminal in the page, may come later if the terminal gets in the way; it is not planned.

Stage one is kept separate from the WeaverTools work: the WeaverTools Planner, its progress file, its rulings and its nightly maps are not read, changed or replaced.

## Goals

1. **Reusable.** A project is described by a settings file. Nothing in the code names WeaverTools, the Planner, appliances or any project.
2. **One hub for many projects.** A hub service runs all the time. Its front page lists the projects. A new project starts by choosing a directory, a repository or an empty folder, and the hub opens a Claude Code session working in that directory (Todd, 2026-12-04).
3. **A project's page holds everything at once on Todd's 5120 x 1440 screen**: goals, approvals waiting on him, the map with its goal row above and its week strip below, the details panel, the Claude Code session, and the open document, side by side (layout below).
   - **The project's Claude Code session is in the page**, when Claude Code is enabled for the project: full height, read-write, with its own input. Selecting a goal, card, bar or passage puts it in the session's input as a chip. Floorplan's Ask bar is gone.
4. **Goals and steps.** Each goal card shows its progress (done steps over all steps). Steps have a status per day, as the progress file has today.
5. **Proposals, conflicts, Confirm.** A proposed change is shown on the map as a draft against the ratified plan, with its conflicts. Confirm ratifies it: it records a ruling and writes the plan to disk in one act. Discard drops it. Undo after Confirm restores the previous ratified plan, and is recorded too.
6. **Blockers**, found automatically or marked by hand, shown in the `blocked` colour.
7. **The week strip**: days across, a lane per repository, pull requests as bars, rulings and reports as dots.
8. **Documents**: reports, and the project's own specs and plans, listed with a search and shown in a column beside the session; each report linked to the goals, steps and cards it is about.
9. **Live.** A change to the plan file, a draft, or GitHub data shows on an open page within seconds, without a rebuild or a reload, keeping the reader's place on the map.
10. **The session, or a person, proposes; only Todd's Approve makes it part of the record.**
11. **Proven on itself.** By the end of stage one, this repository's own next work is planned through its own hub.

## Non-goals

- Changing the planning workflow. The hub shows it; it does not reshape it.
- A chat view drawn by the hub; stage one shows the real Claude Code terminal.
- Onboarding. Floorplan's read-only Ask bar is removed, not kept beside the session; the upstream plugin remains the onboarding tool.
- Tuning for readers other than Todd, such as colour-blind separation of colours (Todd, 2026-12-04: for his own use; a colour-blind theme can come if that ever changes).
- Anything for WeaverTools: no converter for its progress file, no Planner, Todd or appliance cards, no walks (stage two).
- Kanban boards, accounts, sign-in, anything for users outside this project.
- Changes to the scanner, extractors or health check.

## Anti-goals (a failure even if it works)

- The map and the record disagree.
- Anything reaches outside the machine except Claude Code's own calls and read-only `gh` calls to GitHub (Todd allowed `gh` on 2026-12-04).
- The page is reachable from anywhere but this machine. The server stays on 127.0.0.1 with its token.
- A proposal becomes part of the record without Todd's Confirm.
- Reports are harder to find than in a folder of files.

## Constraints

- **The starting point** is Floorplan 0.11.0 as forked (`main` at `94f81b4`), MIT licensed. Keep `LICENSE` and the copyright notice. The repository is private and has left the fork network; there is no upstream to stay aligned with, so the builder may change any file.
- **Node 18+, no dependencies**, as today. Tests with Node's built-in runner (`npm test`).
- **How the map works today (read from the source).** `build.mjs` writes one self-contained `floorplan/index.html` with all map data baked in. The page holds that data in memory and lays out only the board on screen, in the browser, with ELK, left to right (`elk.direction: RIGHT`). `serve.mjs` serves the folder on 127.0.0.1 with a per-run token, keeps a server-sent events connection to each tab (`/api/events`), and today only tells tabs to reload when `index.html` changes. The blueprint feature's "Change" path already does: ask Claude Code for an updated plan held to a JSON schema (`claude -p --json-schema`), check it, write it whole, keep an undo.
- **Reader:** Todd, on a 5120 x 1440 screen. Plain words; Atkinson Hyperlegible Next and Mono at the design system's scale (17px body, 18px running text, nothing under 14px, the session in the `terminal` style, 17px mono); type never shrinks to fit. Fonts are bundled in `assets/vendor/fonts/` with their licences (the files in the design system), never loaded from the web.
- **Claude Code is never required to run the hub** (Todd, 2026-12-04: "Claude Code shouldn't be required to run the product"). It is a third party: whatever it reads leaves the machine, and the hub is meant to sit inside Weaver-Web, whose clients keep their agents private. So:
  - The plan, approvals, the record, blockers, the week strip and documents work with no Claude session. A proposal is a plain request to the hub's server, made by the propose command, which a person or a script can run as well as a session.
  - The session column is a part that can be switched off per project in `hub.json`. Off, the column shows that Claude Code is not enabled, with how to enable it; nothing runs `claude` and nothing is sent anywhere.
  - Claude Code is the development setup's choice (Todd, 2026-12-04: enabled while building; a business deployment will need its own model capable of the work, run locally). So the code treats the column's assistant as one engine among possible others, as Floorplan's `ENGINES` table does today: what is Claude-specific (starting `claude`, resuming by session id) sits behind that one name, and nothing else in the hub depends on it. Stage one builds only the Claude Code engine.
  - Enabling it is a separate, voluntary step, recorded like a decision ("Claude Code enabled by Todd" and the time). In Weaver-Web it becomes an "Enable Claude Code" step where the client sets up their own keys (stage two).
  - The map itself is written by a model today (`architecture.json` and the descriptions), but not necessarily Claude: Floorplan's unattended mode and `workflow.json` let any model that can read files and return JSON draw it, including a client's own local model. Stage one keeps using the session for that; a map drawn by a local model is stage two's.
- **Colours** come from the design system's tokens, including `blocked` and `on-blocked`, in its dark and light themes.
- **ASCII only and no em-dashes** in docs and messages; absolute dates.

## Approaches considered

1. **Picked: a live layer over the map.** The plan lives in its own files, which the map's build never touches. The server reads them, computes progress, blockers and conflicts, and pushes the result to open tabs over the existing events connection. The page draws the goal row, the blocked marks, the strip and the reports over the code map, and redraws the board on screen when an update arrives. The code map stays baked and is rebuilt only when the code changes. Cost: the most new code in the page and the server. Picked because the planning conversation in the page will change the plan constantly, and a draft has to be shown without touching the disk.
2. **Bake the plan into the build.** Least new code, reusing the reload path. Dropped: every change rebuilds the whole map file and reloads the page, which is too much for one changed step (Todd: "rebuilding a whole map because one object in it changes is a bit much"), and it brings back the "the rebuild owns everything" problem the fork exists to escape.
3. **A hub page that wraps the unchanged map in a frame.** Dropped: lines from a goal to the cards it touches would cross the frame's edge.

## The design

### Where things live

A project's planning record is application state, kept outside every repository (Todd, 2026-12-04: "we dont want the record to live inside the repo that is for sure ... treat it like we would anyother app which records state"; location `~/.local/state`, his choice the same day). No branch checkout can change it, and the repositories hold no planning files.

The state folder is `~/.local/state/floorplan-weaver/` (`$XDG_STATE_HOME/floorplan-weaver/` when that variable is set; the location is a setting so it can move later). One folder per project under `projects/<project>/`, named in this document as `<project state>`:

- `<project state>/hub.json`: the settings. The project's name; the root the map is built from (an absolute path); its repositories (path relative to that root, and the GitHub `owner/name` for each); the name of the person who rules, written into each ruling's `by` (set to "Todd" for now; see "Who decided" below); the time zone for dates; the number of days after which a step that has not moved counts as stuck (default 3).
- `<project state>/plan.json`: the ratified plan (shape below).
- `<project state>/questions.json`: open questions (below).
- `<project state>/reports/`: reports, one file each, Markdown (`.md`) or HTML (`.html`).
- `<project state>/.history/`: earlier versions of the plan, for Undo.

The folders are created by the hub as Todd's user, mode 700; no root is needed. Each project's `hub.json` names its directory; the hub and the session's propose command find a project by matching a directory against those.

`floorplan/` in the project stays what it is today: generated, ignored by git, rebuilt from the code. Nothing in the state folder is written by the build.

### The plan file

One JSON file, written whole. Its parts:

- **goals**: `{ id, title, summary, touches: [card ids] }`. A goal's progress is computed from its steps, never stored.
- **steps**: `{ id, goal, title, history: { "<local date>": "<status>" or "<status> (<note>)" }, touches: [card ids], repos: [repo names], prs: [{ repo, number }], waitsOn: [step ids], block: { reason, by, at } or absent }`. Statuses: `not started`, `in work`, `in review`, `waiting on you`, `done`. A step's status today is its latest history entry. The history keeps one entry per day, as the WeaverTools progress file does, so stage two can convert that file without losing history.
- **rulings**: the record. `{ id, at: <time>, by, question, recommendation, answer: <the ruler's own words>, changes: [<what the ruling changed in the plan>], warnings: [<conflicts confirmed past>] }`. Every Confirm and every Undo adds one. Rulings are never edited or removed. The page shows each ruling as "Decided by <by>".

**Who decided.** Every ruling, hand-marked block and status entry records who made it in `by`. This is the point of the record, not a detail of it: the session proposes, a named person decides, and the record says who (Todd, 2026-12-04: it "brings accountability to the decision on the human end, and it reinforces that as part of the planning process"). So no decision is ever recorded as made by the session, and nothing is written with an empty `by`. In stage one there is no sign-in and one person rules, so `by` is the name set in `hub.json`: "Todd". It is read from that one setting, never written into the code, so it can be replaced in one place. **Reminder for when the hub moves to WeaverTools IAM (Todd, 2026-12-04):** `by` must become the username of whoever is logged in to WeaverTools and made that decision, taken from the IAM session at the moment of the decision, not from a setting. Earlier rulings keep the name they were written with.

Open questions are not part of the ratified plan: they live in `questions.json` beside it (below) and become rulings when answered.

### Two kinds of change: decisions and the daily log

The process today has both, and the hub keeps both as they are (builder check, settled from "augment, do not change the workflow"):

- **The daily log: step statuses.** Today the planning session writes each step's status for the day itself, with no ruling. The hub keeps that: the session sets a step's status through the propose command's status form, the server writes it to the step's history at once, and no ruling is made. Statuses are not a decision; they are the record of what happened.
- **Decisions: everything else.** Adding, removing or rewording goals and steps, changing what they touch, what they wait on, their pull requests, and setting or clearing a hand-marked block. These go through a question and Confirm.

"Card ids" are the ids of parts, files and endpoints on the code map, so a goal or step can point at what it touches. When a card disappears from the code map after a rebuild, the reference stays in the plan and shows as a conflict (below), never silently dropped.

### Proposals, conflicts, Confirm

- **A question is a draft.** Each proposal is a question: `{ id, asked: <time>, by, question, recommendation, changes: <a patch to the ratified plan> }`. Open questions are kept in `questions.json`, beside the plan and not part of the record, so they survive a restart and show on the page. Each question carries its own patch, so Todd can confirm one and discard another. A question with no patch is a plain question: answering it records a ruling and changes nothing in the plan.
- **The map shows one draft at a time**: the question selected in Waiting on you (the newest by default), applied to the ratified plan. Where two open questions touch the same goal or step, each lists the other as a conflict.
- **Who proposes.** The project's session, through a small command copied next to the map (as `query.mjs` is today), which sends a question with its recommendation and patch, or a status for the daily log, to the server.
- **On screen the words follow the design system**: a question waiting on Todd is an **approval**, with **Approve**, **Review on map** and **Decline**; Approve is Confirm and Decline is Discard. The record keeps its own words (question, ruling, step). Approve has an optional note; the note is the ruling's answer, "Approved" if left empty.
- **The map shows the draft against the ratified plan.** A banner names it a proposal and counts what it adds, changes and removes. Added, changed and removed goals and steps are marked on their cards. The goal cards show their progress before and after.
- **Conflicts** are found by comparing the draft with the ratified plan, the code map and the linked pull requests, and are listed in the banner and marked on the cards they concern:
  - work already started: the draft changes or removes a step that is in work, in review or done, or has an open pull request;
  - a broken wait: it removes a step others wait on, or makes waits go in a circle;
  - a collision: two steps that would be in work at the same time touch the same card;
  - nothing on the map: a step or goal points at a card that does not exist on the code map;
  - a goal left behind: a goal loses its last step.

  In stage one conflicts warn and do not block. The warnings confirmed past go into the ruling.
- **Confirm** checks the draft (the shape is valid, ids are unique, references resolve within the plan), then in one write: the new plan, plus a ruling with the question, the recommendation, the ruler's answer (the note typed with Approve; "Approved" if left empty), what changed, and the warnings. If the check fails, nothing is written and the problems are shown.
- **Discard** drops the draft. Nothing is recorded.
- **Undo** after Confirm restores the previous ratified plan and records that as a ruling of its own. The server keeps the previous versions it needs for that, as the blueprint path does today.
- **One ruling per question.** Confirming a question writes its patch into the plan and adds one ruling for it.
- **Only the page confirms, and anything else is flagged.** The Confirm, Discard and Undo endpoints accept only a request from the page that carries a value the page gets when it loads and the server never writes to disk, so the session cannot call them by reading the server's token file. The server keeps the fingerprint of the plan as it was last written by a Confirm, an Undo or a status entry; if `plan.json` changes any other way (a hand edit, a script), the page shows a standing warning naming what changed outside a ruling, until a ruling covers it or the change is undone. This is detection plus trust, as today, not a lock: the session can still write the file, and the hub makes that visible. (Builder check; my call.) The page value is not a lock either: the hub has no sign-in, so any program running as Todd, the session included, can load the page and read the value. On one user account nothing on disk or in the browser is out of the session's reach. Todd's decision, 2026-12-04: keep this as it is in stage one; the real gate comes in stage two, when the hub runs on the Weaver-Web appliance as part of that application, behind its IAM, with Claude Code running under its own account there.
- The page always shows what the file says, so the map and the record cannot disagree. The server checks the file on every change and shows any problem.
- **No git.** The record is not in any repository and the server makes no commits. The plan file carries its own history in its rulings, and `.history/` holds earlier versions for Undo.

### Blockers

A blocker is "anything that stops or impedes progress towards the stated goal" (Todd, 2026-12-03).

- **Found automatically:** the step is `waiting on you`, or an open question names it; a linked pull request's checks are failing; the step is in work or in review but waits on a step that is not done; the step has been in work or in review with no status change for the stuck-days setting.
- **Marked by hand:** the step's `block` field, with reason, who and when. Set or cleared through a question like any other decision.
- **Shown:** in the `blocked` colour, always with the word "Blocked": a blocked step gives its goal card, and every map card it touches, a 2px edge. Lines from a blocked goal to its cards turn `blocked`. On the strip, a blocked step's pull requests are `blocked` from the day it stuck.

### The page

The layout is the design system's **WideCockpit** template, drawn at 5120 x 1440. Its widths, at that size:

```
+--------+-------+----------------------------------+-------+--------------+-----------+
| GOALS  | APPR- | GOAL ROW [A 3/3] [B 2/4] [C 0/3] | DETA- | CLAUDE       | DOCUMENT  |
| and    | OVALS |----------------------------------| ILS   | the project's| report,   |
| steps  |       |                                  |       | Claude Code  | spec or   |
|        | Appr- |   MAP                            |       | session,     | plan      |
|        | ove   |                                  |       | full height  |           |
|        | Revi- |----------------------------------|       |              |           |
|        | ew    | WEEK (two weeks): lane per repo, |       | [chip] [chip]|           |
|        | Decl- | pull requests as bars, events    |       | [ Message  ] |           |
| ~660   | ~480  | ~1856                            | ~360  | ~892         | ~760      |
+--------+-------+----------------------------------+-------+--------------+-----------+
```

- **Things to act on are left of the map, things to read are right of it.** All of them share one selection: selecting a goal lights its cards on the map, its bars on the strip, its approvals and the documents about it, and puts it in the session's input as a chip.
- **Columns collapse.** Goals, approvals, details and the document each fold to a 44px rail showing the column's name and a count badge; clicking the rail reopens it, and the map takes the freed width (**WideCockpitCollapsed**). The map and the session never fold. The week strip keeps its place, width and day pitch when columns fold. Which columns are open is remembered between visits.
- **Columns resize** by dragging the 16px gap beside them; the map gives or takes the difference. Floors: the session 892px, the map 1200px, other side columns 360px; below its floor a column folds to its rail. Double-click a gap, or Home with it focused, resets the width; arrow keys move it 16px. Widths are remembered with the fold state; the strip scrolls rather than squeezes; the session's terminal is resized to match its column (design system, 2026-12-04).
- **Type never shrinks to fit.** The width buys more columns, never longer lines: running text stays under about 760px wide.
- **Narrower screens** (below about 2560px) fall back to the design system's laptop templates: a Map / Reports / Work switch (**ReportWorkspace**, **ReportWorkspaceWork**), with the session as the right-hand column of every view in place of the Ask bar those templates still draw.
- **The map column** shows the project's own top level as the map draws it today. WideMap (a repository opened beside the system map) is for several repositories and belongs to stage two.

- **The goal row** is a band of its own above the map, not part of the ELK layout (which runs left to right, so goals placed in it would become a column). Lines are drawn over the map from each goal to the cards on the current board that it touches, or to the card on this board that contains them. The row shows on every board; inside a part, goals that touch nothing there are dimmed.
- **The cards under the goals** are the project's own top level as the map draws it today: a repository's main parts for one repository, the repositories for several.
- **The goals column** lists every goal with its steps and their status chips; goals that need attention are open, the rest show a title, status and progress.
- **The details panel** shows the selected goal's steps with today's status, its blockers, its open questions with their recommendations, the rulings that shaped it, and the reports about it. A selected step shows the same for that step.
- **The approvals column** lists the open questions, each saying what will happen, what it changes and any conflicts, with Approve, Review on map and Decline. Review on map shows its draft on the map; the top bar counts them.
- **Pull requests into main** are the design system's second kind of approval. In stage one they are shown, not merged: `gh` is read-only, so each card shows the pull request's review and check status, and its Approve is disabled with the reason ("Merging from the hub needs write access to GitHub, which stage one does not have") beside an "Open on GitHub" link. Merging from the hub waits for Todd's word on write access. (My call.)
- **Step chips** on screen: To do (`not started`), In progress (`in work`), In review (`in review`), Waiting for approval (`waiting on you`), Done (`done`). "Blocked" is never a status; it is worked out from the blockers and shown as its own chip beside the status.
- **The week strip** sits under the map: one lane per repository from `hub.json`, plus a lane for rulings and reports. Each pull request is a bar from when it opened to when it merged or closed, or to today. Pull requests whose base is another pull request's branch are drawn as one stack. The strip shows what the map has selected; clicking a bar selects the steps and cards it belongs to.
- **The document column** shows one document at a time, with a list and a search (over titles and text, in the page) at its top. It holds the project's reports and its own design documents: Markdown files under the project's `docs/` folder (specs and plans) are listed beside the reports, read from the repository as they are. Each report starts with a short header naming its title, date, and the goals, steps or cards it is about; those links show in both directions. Markdown is shown in the column; an HTML report is shown in the column in a sandboxed frame, served by the hub under the same content rules as the map. An HTML report with no header (as the `hub-report` skill writes them today) is still listed, by its `<title>` and the date in its file name, with no links to goals or steps. Repointing that skill is not part of stage one. Selecting a passage puts it in the session's input as a chip.
- **The look:** the design system, for the whole page, not only the new parts.

### The session in the page

The session column is the project's own Claude Code session, the same one that runs in its tmux session (below). It is read-write, with Claude Code's own tools, permissions and `/` commands, as in a terminal today.

- **How it is shown (my call; Todd may overrule).** The hub mirrors the tmux pane into the column, with no new dependency: the server reads the pane's screen with `tmux capture-pane` (colours included) when it changes and pushes it to the page over the events connection; the page draws it with a small renderer for the terminal's colour codes, in the `terminal` type style. The pane is sized to its part of the column, with the number of columns measured from the font. What Todd types goes back with `tmux send-keys`.
- **The history above the live screen (Todd, 2026-12-04).** Claude Code keeps every session's conversation in a file on the machine, `<sessionId>.jsonl` in a folder under `~/.claude/projects/`. The spike found that the live screen has no scrollback in Claude Code's full-screen mode, so the column has two parts: the history on top, read from that file, and the live screen below it. The history shows Todd's messages and Claude Code's replies as readable text in Atkinson Hyperlegible, wrapped at the column's width (running text under 760px), and each tool Claude Code used as one line with its name. It leaves out thinking, tool output, helper agents' work and Claude Code's own bookkeeping. It scrolls on its own; earlier messages load as Todd scrolls up. The live screen stays for what is happening now: a reply being written, menus, permission prompts and the input. The hub only reads that one file, for the session it started; it writes nothing there, starts no program for it and sends it nowhere but the hub's own page. The file's format is Claude Code's own and not documented, so the reader shows only the record kinds it knows and skips the rest; if a Claude Code update changes the format, the history may go blank while the live screen keeps working. Because it is the same tmux session, the conversation is the same whether seen in the page or in a window, and it keeps running when the page is closed. Considered and not picked: a full terminal emulator in the page (xterm.js, vendored), which needs a pseudo-terminal bridge Node does not have without a native dependency; and a chat view drawn by the hub from Claude Code's streaming output, which is more readable but has to rebuild permission prompts, tool output and interrupting.
- **The input** at the bottom of the column composes a message; Enter sends it. Chips above it (a goal, step, card, pull request or passage) are sent as short plain references the session can look up, such as `[goal G2 "Plan on the map"]`. While Claude Code shows a menu or permission prompt, or when Todd clicks into the screen above the input, keys go straight to the pane (arrows, Enter, Escape, letters), so prompts are answered as in a terminal. A Stop button sends Escape.
- **Only the page types into the session.** The endpoint that sends keys requires the same in-memory page value as Confirm, so the session cannot type into its own prompts through the hub (for example to approve its own permission requests) by reading the token file. As with Confirm, this stops accidents, not a program that sets out to load the page and read the value; the real gate is stage two's IAM (above).
- **"Open in a window"** still opens an Alacritty window attached to the same tmux session, for when a real terminal is wanted.

### Data and liveness

- The server watches `<project state>` and pushes the computed plan (ratified plan, draft if any, progress, blockers, conflicts, strip data, report index) to open tabs over the existing events connection. The page swaps it in and redraws the board on screen. The whole computed plan is sent each time; it is small.
- Pull request data comes from `gh` (read-only calls), for the repositories in `hub.json`, refreshed at least every 15 minutes and on demand from the page. If `gh` is missing or signed out, the strip says so and everything else works.
- The code map is unchanged: rebuilt when the code changes ("update the floorplan"), and open tabs reload as today.

### Projects and their sessions

- **One hub server for all projects.** Today each map folder carries its own copy of `serve.mjs`, started by `open.mjs`. Instead, the hub's server runs from this clone, all the time, as Todd's user, on 127.0.0.1 with its token. It serves the front page and every project's page, each at its own address. Running it as a user service (a systemd user unit) is set up with Todd's word at the time.
- **The front page lists the projects:** name, directory, what waits on Todd, and whether its session is running.

  ```
  +--------------------------------------------------------------+
  | Hub                                        [ + New project ] |
  +--------------------------------------------------------------+
  | floorplan-weaver   ~/Projects/.../floorplan-weaver  2 waiting |
  | new-thing          ~/Projects/new-thing             blueprint |
  +--------------------------------------------------------------+
  ```
- **New project:** Todd chooses a directory (typed or picked from a list under a folder named in the hub's settings; the page cannot browse the disk freely). The hub creates the project's state folder and `hub.json`, then opens the project's session.
  - A directory with code: the session draws the map as Floorplan does today, and the plan starts empty.
  - An empty directory: the project starts as a **blueprint**, Floorplan's existing map planned from a description or PRD, with dashed cards. Goals and steps are planned on it, and once code exists the same project switches to a map of the real code (`refresh.mjs --from-code`, as today). No new mapping feature, only a front door.
- **The session** is an ordinary Claude Code session working in the project's directory, with Claude Code's own tools and permissions (Todd, 2026-12-04: option 1).
  - The hub gives each project a session id, kept in its state, and starts `claude --session-id <id>` the first time, `claude --resume <id>` after that.
  - It runs inside a **tmux** session named for the project, so it keeps running when the page or a window is closed. Opening the project's page shows it in the session column (above); "Open in a window" opens an **Alacritty** window attached to it. If the tmux session is gone (after a restart), the hub starts a new one with `--resume`, so the conversation continues.
  - The front page shows whether each project's session is running.
  - The hub never takes the command to run from the page or from saved settings beyond the project's directory and session id; the programs it runs (`claude`, `tmux`, `alacritty`) are fixed in its code.
- **tmux and Alacritty are installed on the ThinkPad** (tmux installed by Todd on 2026-12-04; the desktop is Hyprland).

### Running it during stage one

The upstream plugin is installed on this machine as `floorplan@floorplan` and builds the WeaverTools maps every night. The fork keeps the same plugin name for now, so installing it would replace upstream everywhere. In stage one the fork is **not installed as a plugin**: the hub runs from this clone, and project sessions run its scripts straight from the clone (`node <clone>/skills/floorplan/scripts/...`), told where by the hub when it opens them. Renaming the fork and retiring upstream are decided in stage two. (Builder check; my call.)

### What is removed

- **The Ask bar** (decided by Todd, 2026-12-04): the bar in the viewer, its read-only question and blueprint "Change" endpoints in `serve.mjs`, the `claude -p` and `codex exec` runs behind them, and their tests and docs. Questions and changes, blueprint changes included, go to the session, which uses the floorplan skill's scripts as today.
- **The cloud sign-up** (decided by Todd): `WAITLIST_URL` and the `fetch` to it in `serve.mjs`, the `/api/cloud/*` endpoints including the one that reads the Claude account email, `assets/ui/50-cloud.js`, and their tests and docs.
- **Links to the original author's site** (the Health panel's "report an issue" link, docs links in prompts): removed or pointed at this repository.
- The supply-chain test is updated to the new rule: the only outside traffic is Claude Code's own and `gh`'s read-only calls; `gh`, `tmux` and `alacritty` join the list of programs it runs, and `claude -p` and `codex exec` leave it with the Ask bar; a test fails if a new outside address appears.

### Dogfooding

This repository gets its own project state (`projects/floorplan-weaver/`) early, with stage one's parts as its goals and steps, so the hub is used to plan its own build as soon as the goal row and Approve work. Stage one is done when Todd plans this repository's next work in its own hub page, without leaving it: he talks with the session in the page, the session proposes, the map shows the draft and its conflicts, Todd approves, the ruling is recorded, the goal's progress moves, the pull requests show on the strip, and the spec being discussed is open in the document column.

## Decided by Todd

- Fork, private, out of the fork network, no upstream alignment (2026-12-04).
- The cloud sign-up is removed (2026-12-03).
- Read-only `gh` calls to GitHub are allowed (2026-12-04).
- Goals are their own row of cards along the top, with lines to what they touch (2026-12-03).
- A blocker is anything that stops or impedes progress towards the stated goal (2026-12-03).
- The front page is the map with the week as a timeline under it (2026-12-03).
- Kept separate from the WeaverTools work until something functional exists; this repository is the first project; reusable for other projects (2026-12-04).
- One session plans and builds; each step is a pull request Todd merges (2026-12-04).
- Three stages in that order; only stage one designed now (2026-12-04).
- A live layer over the map, not a rebuild per change (2026-12-04).
- A proposal is reviewed on the map before it reaches the disk; Confirm ratifies it (2026-12-04).
- Augment the workflow, do not change it (2026-12-04).
- The record lives outside the repository, as application state, in `~/.local/state` (2026-12-04).
- One hub service for many projects; a project starts by choosing a directory, which may be empty (2026-12-04).
- The hub opens the project's Claude Code session: an Alacritty window (changed from kitty by Todd, 2026-12-04), the session kept in tmux and resumed by id (2026-12-04). tmux installed by Todd (2026-12-04).
- The look follows the "Floorplan" design system: Atkinson Hyperlegible at the large scale, the `blocked` colour (2026-12-04).
- No colour-blind tuning; the hub is for Todd's own use (2026-12-04).
- One page for a 5120 x 1440 screen with everything side by side (WideCockpit); side columns collapse; the week strip's look is kept (2026-12-04).
- The session is in the page, full height and read-write, with its own input; the Ask bar is dropped from the hub completely; onboarding is left to the upstream plugin (2026-12-04).
- The conversation in the page is part of stage one (2026-12-04).
- Claude Code is never required to run the product; using it is a separate, voluntary step (2026-12-04).

## Calls made in the conversation (Todd may overrule)

- The session column mirrors the real tmux pane (`capture-pane` and `send-keys`), not a terminal emulator library and not a drawn chat view. Above it, the history is read from Claude Code's own conversation file (Todd's decision, 2026-12-04).
- On-screen words follow the design system (approval, Approve, Decline); the record keeps question and ruling.
- The project's Markdown specs and plans under `docs/` are listed in the document column beside the reports.
- Pull requests into main show in Approvals with Approve disabled, since `gh` stays read-only; merging from the hub waits for Todd's word on GitHub write access.

- The record is the plan file with its rulings, in the state folder; the server makes no git commits.
- Conflicts warn and do not block in stage one.
- Each open question is its own draft with its own patch; the map shows one at a time. (Replaces "one draft at a time, stacked", after the builder check.)
- Step statuses are the daily log, written by the session with no ruling; every other change is a decision through a question and Confirm.
- Only the page can confirm; changes to the plan file outside a ruling are flagged on the page, not prevented.
- Not installed as a plugin in stage one; run from the clone.
- HTML reports without a header are listed as they are; the `hub-report` skill is not repointed in stage one.
- The words are generic: goal, step, question, ruling, report.
- Codex support and `workflow.json` are left as they are in stage one (removing them costs time and gains nothing yet).

## Open, for later

- **"Decided by" from WeaverTools IAM.** When the hub signs in through WeaverTools IAM, each decision's `by` becomes the logged-in username of whoever made it, in place of the fixed "Todd" (see "Who decided"). Not part of stage one.

## Open, for others

- **Backups.** The record is outside git, so it is only as safe as the machine's backups. Whether the ThinkPad's backup covers `~/.local/state/floorplan-weaver/` is a question for the systems session; this work does not touch the machine's backups.

## Left to the builder

- How the goal row, its lines, the strip and the panels fit into `viewer.html` and `assets/ui/`.
- The exact JSON shapes beyond the fields named here, and the format of a ruling's `changes`.
- The command the session uses to propose, and its arguments.
- How reports' headers are written (front matter or a first block) and how the search works.
- How often the session mirror refreshes, how the column is split between the history and the live screen, and how much history loads at once.
- How the column widths adapt between 2560px and 5120px.
- The order of work, as long as the goal row and Confirm come early enough to dogfood.
