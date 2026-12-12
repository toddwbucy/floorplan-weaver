<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.png">
  <img src="docs/images/logo-light.png" alt="Floorplan logo" height="88">
</picture>

# Floorplan Weaver

**Every project's map, plan, pull requests and documents on one local page, paired with your own Claude Code session.**

A fork of [Floorplan](https://github.com/haydenschmitty/floorplan) that adds the hub: one server on your own machine that shows each project's interactive map with its goals, approvals and recent work side by side, and pairs with the Claude Code session you run in that project's folder, so you can see the work and talk about it without losing the thread.

[![Version](https://img.shields.io/badge/version-0.11.0-111?style=flat-square)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-111?style=flat-square)](LICENSE)
[![Node 18+](https://img.shields.io/badge/node-%E2%89%A518-111?style=flat-square)](https://nodejs.org)
[![Zero dependencies](https://img.shields.io/badge/dependencies-0-111?style=flat-square)](#how-it-works)

[The hub](#the-hub) | [Start it](#start-the-hub) | [Pair it with Claude Code](#pair-it-with-claude-code-the-hooks) | [What differs from Floorplan](#what-differs-from-floorplan) | [The map](#the-map) | [Hub guide](docs/hub.md) | [Docs](docs/README.md)

</div>

## The hub

One page per project, with:

- **The map** in the middle: the project's code as an interactive map, with its goals as a row of cards above it. Picking a goal, a step, a pull request or an option lights the cards its work touches and takes the map to them.
- **Goals and steps**, each with its status: To do, In progress, In review, Waiting on you, Done.
  - **Statuses follow the work.** A pull request moves its step: a draft is In progress, out of draft In review, CodeRabbit's comments In progress again, CodeRabbit finding nothing Waiting on you ("ready to merge"), merged Done. A session logs the rest as it works. Each step says who set its status last and when.
  - **Waiting on you** says what it waits for. A held-up step shows a **Blocked** chip, and a step a session holds on one of your approvals or choices shows **Held**, with a link to that card and the reason.
  - **Your order:** drag a goal by its grip (≡), or use Alt+Up and Alt+Down. That order is the priority everywhere, including what Claude Code is told. **Open**, **Finished** and **All** choose which goals are in focus.
  - **Steps name their files.** Every step lists what it touches, so the map shows where its work is.
- **Choices**: a decision between two to four options, each with its trade-off, **Show on map** and **Pick**, or **None of these**. A report can carry its decisions inside it, and you pick them in the document itself.
- **Approvals**: plan changes waiting for you, with Approve, Review on map and Decline, and every pull request into main once it is out of draft. While the page is open the hub reads each pull request every minute: its review, its checks, CodeRabbit's latest round ("CodeRabbit round 3: 2 Major, 1 Minor") and the stack of pull requests built on it. Every ruling records who decided it and when, and is never edited or removed.
- **Small corrections with no approval round:** a session can fix a goal's or step's title (you can **Undo** it) or hold a step on a card it waits on. Both show on the page.
- **The strip** under the map: pull requests as bars by day, and rulings and reports as dots, over 1, 2 or 4 weeks or a range you choose.
- **Documents**: the project's reports and its own `docs/`, searchable, one open at a time. Sessions file their reports here with the hub-report skill. A spec still on a pull request's branch shows under **Proposed** until the pull request is merged or closed.
- **The Staged tray**: right-click a goal, step, pull request, map card, document or passage and choose **Stage for Claude Code**. What you send from the tray goes with the next message you type in your paired session (see below).

A front page lists every project and adds new ones. The [hub guide](docs/hub.md) covers every part in detail.

## Start the hub

You need Node 18 or newer and nothing else. From a clone of this repository:

```bash
node hub/server.mjs        # serves http://127.0.0.1:4370/ and opens it
```

Port 4370 is the default. If another program holds it, the hub takes the next free port, up to 20 higher, and prints the address it chose.

To run it every day as a systemd user service, see [the hub guide](docs/hub.md#every-day-as-a-user-service).

**Your first project:** on the front page choose **New project** and pick a folder. The project's page opens straight away, with an empty map. Install the hub's hooks once (`node hub/pair.mjs install`), then open Claude Code in the project's folder and ask it to draw the map, or build it by hand with the commands the empty map shows. The page turns into the map by itself once the map is written.

**What it does on your machine:** it listens on `127.0.0.1` only. It starts no Claude Code of its own: its only outside traffic is read-only `gh` calls for pull requests, and the Claude Code sessions you run yourself talk to Anthropic as they always do. Its record lives in `~/.local/state/floorplan-weaver/` by default (`$XDG_STATE_HOME/floorplan-weaver/` when that is set, or the folder `FLOORPLAN_HUB_STATE` names), outside every repository unless you point it into one. `node hub/pair.mjs install` adds two hooks and a status line to Claude Code's own `settings.json` and keeps the file as it was beside it, ending in `.before-hub`; `remove` takes them out. The hub itself writes in your project's repository only through the map's own small server, and only inside `.floorplan_weaver/` (for example when you mark a Health issue as not a problem). Claude Code, which you run yourself, can change files as its own permission settings allow, and a map build writes only `.floorplan_weaver/` and the clone's private `.git/info/exclude`, except that a Claude Code build also keeps the Floorplan section of `CLAUDE.local.md` current (when you asked for it, or it is already there), moves an old one out of `CLAUDE.md` or `.claude/CLAUDE.md` (removing that file if the old section was all it held and git does not track it), and lists `CLAUDE.local.md` in that exclude file. Programs start with an argument list, never a shell, except that on Windows the browser is opened with `cmd /c start`. More in [the hub guide](docs/hub.md).

## Pair it with Claude Code: the hooks

The hub starts no Claude Code of its own. You run Claude Code yourself, in a terminal in the project's folder, and the hub pairs with that session through Claude Code's own hooks. Pairing is optional: it is on once you install the hooks and off once you remove them.

**Before you install:** if upstream Floorplan's plugin is installed in Claude Code, uninstall it first (`claude plugin uninstall floorplan@floorplan`). It draws maps into its old folder, where the hub does not look. This fork's own plugin, installed from your clone, can stay.

**Install, check, remove:**

```bash
node /path/to/clone/hub/pair.mjs install   # add the hooks, the status line and the hub-report skill
node /path/to/clone/hub/pair.mjs status    # say what is installed, and warn about a Floorplan plugin
node /path/to/clone/hub/pair.mjs remove    # take out exactly what install added
```

**What `install` changes** is Claude Code's user settings file, `~/.claude/settings.json` (or `settings.json` in `CLAUDE_CONFIG_DIR` when that is set). When it changes an existing file, it keeps a copy of the file as it was, beside it, ending in `.before-hub`. It adds three entries, each running this clone's `hub/pair.mjs`:

| Entry | Claude Code runs it | What it does |
|---|---|---|
| `SessionStart` hook, `pair.mjs hook session-start` | when a session starts, resumes, clears or compacts | Pairs the session with the hub and briefs it from the plan: how to work with the hub, how to use the map, how to propose changes and log statuses, where reports go, and where the plan stands now. |
| `UserPromptSubmit` hook, `pair.mjs hook prompt` | each time you send a message | Adds what you armed in the Staged tray, and any ruling the session has not heard yet, to that message. |
| Status line, `pair.mjs statusline` | every few seconds | Says whether the session is paired and what is armed ("Planner: 2 items go with your next message"). |

Each hook entry has a 5 second timeout, and they give up on the hub quickly: the hooks after 2 seconds, the status line after 1. Outside a hub project, while the hub is not running, or when it is slow, they print nothing and Claude Code goes on as usual. Under very heavy load Claude Code may report a hook timeout. That is harmless: that one message simply goes without the hub's text.

**It leaves your own settings alone.** It keeps everything else in the file (written back with its own spacing), adds nothing twice, and refuses a file it cannot read. If you already have a status line, it keeps yours and says how to add the planner's line to it. A hook of yours that is limited to certain tools or events is never mistaken for the hub's: the hub adds its own beside it. Run `install` again after updating the clone: it repairs its own entries and updates the skill.

**The hub-report skill.** `install` also copies `hub/skills/hub-report/` into Claude Code's skills folder (`~/.claude/skills/hub-report/`). A session uses it to write reports and file them in the project's reports folder. Your own rules go in `local.md` in that folder: they win where they differ, and `install` and `remove` never touch that file. If you already had a hub-report skill of your own there, `install` moves it aside once, to `~/.claude/hub-report.before-hub` (see [the hub guide](docs/hub.md#the-hub-report-skill)).

**Which session is paired.** The latest session to start in the project's folder is the paired one, and `/clear` or a compaction keeps it. The page's **Settings** menu names the paired session and lists other recent sessions in the folder, each with **Pair this one**.

**When you rule on the page.** A session that proposes a change runs `propose.mjs wait <id>` in the background, so it hears your approval or decline the moment you make it, with your note and what changed, and can start the work. A ruling it was not waiting for goes with your next message.

More in [the hub guide](docs/hub.md#pairing-your-claude-code-session).

## What differs from Floorplan

- **The hub**, above. It runs from a clone and is not part of the installed plugin.
- **Maps go into `.floorplan_weaver/`** in place of `floorplan/`. The folder keeps itself out of git (unless git already tracks its `.gitignore`: then check the build's GIT line, as below). Floorplan never copies, moves or deletes an old `floorplan/` map: it says one may be there, and to keep its descriptions you copy its `architecture.json` and `descriptions/` (and `custom-flows.json`, if it has one) into `.floorplan_weaver/` yourself, without replacing any file already there, while `.floorplan_weaver/` holds neither an `architecture.json` nor a `graph.json` (after that, compare and copy by hand without replacing newer files, then build). The scan leaves such a folder off the map. See [What it adds to your project](#what-it-adds-to-your-project).
- **To use this fork's skill outside the hub**, install the plugin from your clone instead of the upstream marketplace, as [Install](#install) shows. With the hub's hooks installed, Claude Code sessions in a hub project are told to use the clone's skill, so the hub does not need this.

Everything below is Floorplan's own guide to the map, kept from upstream with the map folder updated.

# The map

**See how your app actually fits together.**

Claude or Codex reads your codebase and draws an interactive map of it. Every part, file and web request gets a plain-English name, and every connection between them is shown.

## Why Floorplan?

You built an app, probably with a lot of help from AI, and it works. But ask "what happens when someone checks out?" or "what breaks if I change this?" and the honest answer is *no idea*.

Floorplan gives you the diagram nobody drew. Ask Claude Code or Codex for a floorplan and a few minutes later you have a map you can explore and keep up to date as you work.

- **For builders:** understand the app you made, in your own words, without reading the code.
- **For teams:** onboard someone in minutes, from the big picture down to the exact file.
- **For working with AI:** after every change Claude or Codex makes, see exactly which parts it touched and why.

## Floorplan, Archify or Understand Anything?

All three turn code into something you can see, and all three are worth knowing. They answer different questions:

| | **Floorplan** | **[Archify](https://github.com/tt-a1i/archify)** | **[Understand Anything](https://github.com/Egonex-AI/Understand-Anything)** |
|---|---|---|---|
| **The question it answers** | How does the app I built actually work, and what should I worry about? | How do I show this clearly? | How does this big codebase work, down to the functions? |
| **Made for** | People who build with AI and don't read the code | Anyone explaining a system, a process or an idea | Developers getting to know a large codebase |
| **What you get** | A zoomable map of your whole app: parts, files and endpoints, the screens, the requests between frontend and backend (even across repos), and outside services | A polished diagram in one of 10 types (architecture, sequence, ERD…) or a one-page explainer, from a repo or just a description | A knowledge graph of every file, function and class, with layers, a business-domain view and guided tours |
| **Only here** | **Health check** (keys in code, open Supabase tables and Firebase rules, fakeable Stripe webhooks, endpoints anyone can use), **Recent work** (what your AI just changed, and why), blueprints from a PRD | 10 diagram types, image and video exports, diagrams of things that aren't code | Diff impact, a dashboard that adapts to your role, knowledge-base graphs |
| **Runs in** | Claude Code, Codex | Claude Code, Codex, Cursor, OpenCode and more | Claude Code, Codex, Cursor, Copilot, Gemini CLI and more |

**Pick Floorplan** to understand and check an app you own. **Pick Archify** to draw a diagram for a doc, a talk or a decision. **Pick Understand Anything** to study a large codebase function by function.

They also work together: map your app with Floorplan, then use Archify to draw one flow for a presentation.

## Features

<table>
<tr>
<td width="50%" valign="top">

**🗺️ A map at every zoom**<br>
Start with the whole app, then double-click into a part, a group of files, a file, and its endpoints. Each view shows what it's used by and what it uses.

</td>
<td width="50%" valign="top">

**💬 Plain English everywhere**<br>
"Takes card payments at checkout", not "Stripe API wrapper". Technical terms are explained on hover, and one switch shows the developer view.

</td>
</tr>
<tr>
<td valign="top">

**🔌 Real connections, across repos**<br>
It follows imports, and matches each web request in your frontend to the server endpoint that answers it, even across separate repos.

</td>
<td valign="top">

**🖥️ Start from a screen**<br>
Pick a page you know and see everything behind it: its parts, the requests it makes, the server code, the data, and outside services.

</td>
</tr>
<tr>
<td valign="top">

**🧭 Query the map**<br>
Your agent session can look things up in the map (`.floorplan_weaver/query.mjs`) before it searches the code from scratch.

</td>
<td valign="top">

**🩺 Health check**<br>
Catches the classic mistakes in AI-built apps: keys in the code or sent to the browser, Supabase tables anyone can read, open Firebase rules, Stripe webhooks anyone could fake, and endpoints with no sign-in. Each comes with a ready-to-paste fix. A check, not an audit.

</td>
</tr>
<tr>
<td valign="top">

**🟢 Recent work**<br>
The cards your AI just changed light up green, each with a note on how the change serves what you asked for.

</td>
<td valign="top">

**⚡ Stays current, stays yours**<br>
Updates re-read only what changed, and an open map reloads itself. Everything runs on your machine, and nothing is committed to git.

</td>
</tr>
</table>

Plus guided **flows** you can request in plain words, a one-minute **Start here** tour, **Export** to send a copy to anyone as one HTML file, a layout for **phones and tablets** with drag and pinch, search, keyboard shortcuts, and right-click actions on every card.

### Also: blueprints, for apps you haven't built yet

Floorplan is made for mapping code you already have. It can also start from a PRD, a spec or a description of something you want to build, and draw a **blueprint**: the same kind of map, showing every part, file, endpoint and screen you'd need and how they'd fit together. Cards are dashed to show it's a plan. Instead of a Health check you get a review of what the plan still leaves open, each part has a ready request to build it, and you can reshape the plan by asking your agent session ("also plan out refunds"). Once the code exists, the blueprint becomes a map of the real thing. See [Plan something you haven't built yet](docs/getting-started.md#plan-something-you-havent-built-yet).

## See it in action

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/images/screens.png" alt="Everything behind the Gift page: its form, the requests it makes, the server code, the database, Stripe and SendGrid">
<p><b>Start from a screen.</b> Pick any page and see everything behind it, from the button down to the database and outside services.</p>
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/images/recent.png" alt="The Recent work board for a gift subscriptions feature: what was asked, what was done, and a note on every changed card">
<p><b>Recent work.</b> What you asked for, what changed, and why each change was needed, on one board.</p>
</td>
<td valign="top">
<img src="docs/images/health.png" alt="The Health panel listing a secret key written into the code and an endpoint anyone can use, each with Show on map and a Fix button">
<p><b>Health check.</b> A password left in the code and an endpoint anyone can call, each with a one-click fix prompt.</p>
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/images/inside.png" alt="Inside the Business rules part of the server: its files in the middle, what uses them on the left, and outside services on the right">
<p><b>Zoom in.</b> Inside any part: what's in it, what uses it, and what it relies on. Green tags mark what just changed.</p>
</td>
<td valign="top">
<img src="docs/images/flow.png" alt="A guided flow, step 4 of 6, showing the main server emailing the gift code through SendGrid">
<p><b>Guided flows.</b> Watch a request travel through the app step by step.</p>
</td>
</tr>
</table>

## Install

You need [Node.js 18+](https://nodejs.org) and either Claude Code or Codex. Floorplan runs on the plan you already have, with no API keys.

### Claude Code

Install this fork's plugin from your clone, in any terminal:

```bash
claude plugin marketplace remove floorplan   # only if you added upstream Floorplan's marketplace before
claude plugin marketplace add /path/to/clone
claude plugin install floorplan@floorplan
```

Both marketplaces are named `floorplan`, so upstream's is removed first. Start a new session and it's ready; the desktop app and the CLI share the same plugins. More in [Getting started](docs/getting-started.md).

Upstream Floorplan (`claude plugin marketplace add haydenschmitty/floorplan`) is a different plugin: it writes its map into `floorplan/`, not `.floorplan_weaver/`, and has no hub.

### Codex

Signed in with ChatGPT, install this fork from your clone with the [Codex CLI](https://developers.openai.com/codex/cli):

```bash
codex plugin marketplace remove floorplan   # only if you added upstream Floorplan's marketplace before
codex plugin marketplace add /path/to/clone
codex plugin add floorplan@floorplan
```

Codex copies the plugin into its cache, so after you update the clone, run `codex plugin add floorplan@floorplan` again. The app's **Plugins > Add a marketplace** with the source `haydenschmitty/floorplan` installs upstream Floorplan instead, which writes its map into `floorplan/`, not `.floorplan_weaver/`, and has no hub.

Start a new chat and ask for a floorplan, or type `$floorplan`. More in [Floorplan in Codex](docs/codex.md).

## Quick start

1. Open your project in Claude Code or Codex. For a frontend and backend in separate repos, open the folder that holds both.
2. Ask:
   > Make me a floorplan of this app.

   (In Codex you can also type `$floorplan`.)
3. Explore. The map opens on its own, starting with a short tour.

When you've done more work, ask:

> Update the floorplan.

Only what changed is re-read, and what you just worked on lights up under **Recent work**.

**No code yet?** Floorplan can plan an app from a PRD or spec instead. Share the document and ask:

> Here's my PRD. Make me a floorplan of what we'd need to build.

You get a [blueprint](#also-blueprints-for-apps-you-havent-built-yet) of the planned system, clearly marked as a plan.

### Things to try

- "Make me a floorplan of this app"
- "Update the floorplan"
- "Fix the important issues from the floorplan's Health check"
- "Add a flow showing how a new user signs up"
- "Rewrite the floorplan for developers"
- "Export the floorplan so I can send it to the team"

## How it works

```mermaid
flowchart LR
    code["Your codebase<br/>one repo or several"] --> scan["Scan<br/>files, imports, routes, requests"]
    scan --> agent["Claude or Codex<br/>names the parts, describes every file"]
    agent --> build["Build<br/>map, health, screens, recent work"]
    build --> map[".floorplan_weaver/index.html<br/>opens in your browser"]
    map -. "update the floorplan" .-> scan
```

Scripts do the mechanical work: finding repos, parsing code in a dozen languages, matching web requests to endpoints, laying out the map. They're plain Node with no dependencies. Claude or Codex does the part only a reader can: deciding what the parts of your app *are*, and saying so plainly. Details in [How it works](docs/how-it-works.md).

**Languages:** TypeScript, JavaScript, Python, Go, Rust, Java, Kotlin, Scala, Swift, C#, PHP, plus Vue, Svelte and Astro files and Shopify themes (Liquid), with lighter support for others.<br>
**Endpoints:** Express, Fastify, Koa, Hono, NestJS, Next.js, Firebase Cloud Functions, Supabase Edge Functions, Flask, FastAPI, Django, Go's net/http, Gin, Echo and chi, Actix, Axum, Spring, ASP.NET Core, Laravel (with Wayfinder calls), Serverless Framework (`serverless.yml`), `Bun.serve` routes, and route tables keyed by method and path (`"GET /api/orders": listOrders`) in JavaScript and Python, or listed as `{ method, path, handle }` in JavaScript.<br>
**Screens:** Next.js, React Router, Vue, SvelteKit, Remix, Nuxt, Astro, Expo, Angular, TanStack, Shopify themes, Inertia.

## What it adds to your project

A `.floorplan_weaver/` folder holding the map. In Claude Code, if you say yes, it also adds a short section to `CLAUDE.local.md` so future sessions know the map is there. **Neither is committed:** the folder ignores itself in git, and in a git repository the build also lists the folder in your clone's private ignore list, `.git/info/exclude` (not in unattended runs, nor when that file is a link or can't be written). If git tracks a `.gitignore` of your own in that folder, Floorplan leaves it as it is; when it does not ignore the map and the exclude line can't be added, new map files can be committed, so check the build's `GIT` line and add an ignore rule yourself. `CLAUDE.local.md` goes there too, but only when Floorplan writes or refreshes its section (a Claude Code build with the note turned on). Ignoring does not untrack files git already tracks: if `.floorplan_weaver/` or `CLAUDE.local.md` was committed before, they stay tracked, and the build warns you (for the folder, with the command that untracks it). A map an older version left in `floorplan/` is never copied, moved or deleted: while that folder is there, status, the scan and refresh (and the hub, on a project's page while it has no map yet) say "An older Floorplan map may be in floorplan/. Floorplan Weaver does not copy it. To keep its descriptions, copy its architecture.json and descriptions/ (and custom-flows.json, if it has one) into .floorplan_weaver/ yourself before the first build." Once `.floorplan_weaver/` holds an `architecture.json` or a `graph.json` (and so always in the build's own line), it says instead to compare the old folder with `.floorplan_weaver/` and copy by hand anything you still need, without replacing newer files, then build, or to delete or move it. In Codex, the `CLAUDE.local.md` section is never added. Your `.gitignore` and other tracked files outside `.floorplan_weaver/` are never touched, except that a Claude Code build takes an old Floorplan section out of `CLAUDE.md`; map files there that git already tracks, such as a committed `graph.json`, change when the map is rebuilt. See [What's in your project](docs/project-files.md).

## Privacy

- The scan, the map and its small local server all run on your computer. The server only accepts connections from your own machine.
- No dependencies or install scripts, and the map works offline: its layout engine and fonts are built in.
- The Health check never stores or shows secret values, only where they are.
- No analytics or tracking. The map sends nothing outside your computer.

More in [Privacy and security](docs/privacy-and-security.md). Wondering whether a plugin is safe to install? [Is it safe to install?](docs/is-it-safe.md) lists everything Floorplan does on your computer, how a test checks that on every change, and how to verify your copy.

## Documentation

| | |
|---|---|
| [Getting started](docs/getting-started.md) | Install, first map, updating, planning from a PRD, removing |
| [Floorplan in Codex](docs/codex.md) | Installing and using it in Codex |
| [Using the map](docs/using-the-map.md) | Every button, view, shortcut and menu |
| [How it works](docs/how-it-works.md) | The pipeline, connection matching, refreshes |
| [What's in your project](docs/project-files.md) | Every file Floorplan creates, and how to edit it |
| [Privacy and security](docs/privacy-and-security.md) | What runs where, and what leaves your machine |
| [Is it safe to install?](docs/is-it-safe.md) | No hooks, MCP servers, dependencies or downloads; every program it runs; checking your installed copy |
| [Troubleshooting](docs/troubleshooting.md) | Common problems and fixes |
| [Running without an agent session](docs/unattended.md) | In CI, in scripts or from your own tooling, with any model |
| [Developing Floorplan](docs/development.md) | Repo layout, local installs, releases |

## FAQ

<details>
<summary><b>Is it safe to install?</b></summary>

Floorplan has no hooks, no MCP servers and no dependencies, downloads nothing, and never runs code from the internet. It makes no outside requests. A test checks all of that on every change, and every release lists a fingerprint of each file so you can confirm your installed copy is the real thing. Everything is in [Is it safe to install?](docs/is-it-safe.md).
</details>

<details>
<summary><b>Does my code leave my computer?</b></summary>

Only the way Claude Code and Codex always work: the AI reads the files it needs to describe your app, through your own account. The map itself is a local file and its server only listens on your machine. If you choose to open the map in the Claude app instead, Claude uploads the map (names, descriptions and structure, not your source code) to your private claude.ai account, and asks first.
</details>

<details>
<summary><b>How long does it take, and what does it cost?</b></summary>

A first map takes a few minutes for a small app and longer for a big one, because every file and endpoint gets described. It uses your Claude or ChatGPT plan like any other task. Big projects are split across parallel helpers. Updates re-read only what changed, so they're quick and cheap.
</details>

<details>
<summary><b>Will it change or commit my files?</b></summary>

It only writes its own `.floorplan_weaver/` folder (and, in Claude Code if you say yes, a section in `CLAUDE.local.md`), and neither is committed unless git already tracked it, which the build warns about. In a git repository it also lists them in your clone's private ignore list, `.git/info/exclude`, which is never committed (not in unattended runs, nor when that file is a link or can't be written). If git tracks a `.gitignore` of your own in `.floorplan_weaver/` that does not ignore the map and that line can't be added, new map files can be committed: check the build's `GIT` line and add an ignore rule yourself. It never changes your code or your `.gitignore`. It changes your `CLAUDE.md` only to take out a Floorplan section an older version put there; that section moves to `CLAUDE.local.md` unless you turned it off there.
</details>

<details>
<summary><b>The names it picked aren't how we talk about it. Can I change them?</b></summary>

Yes. Just ask ("rename 'Main server' to 'Shop API' on the floorplan"), or edit `.floorplan_weaver/architecture.json` and `.floorplan_weaver/descriptions/` yourself. Your edits are kept on every update.
</details>

<details>
<summary><b>Does it work with Codex as well as Claude Code?</b></summary>

Yes. It's the same plugin, the same map and the same Health check. Each app runs it on your own plan: Claude Code on your Claude account, Codex on your ChatGPT sign-in. A map made in one opens fine with the other. See [Floorplan in Codex](docs/codex.md).
</details>

<details>
<summary><b>Can I use it before I've written any code?</b></summary>

Yes, though mapping existing code is what it's mainly for. Share a PRD, a spec or a description of your app and ask for a floorplan, and you get a blueprint: a map of what you'd need to build, marked as a plan, with a review of the decisions still open. You can change it by asking your agent session, then switch to a map of the real code once it's built. See [Plan something you haven't built yet](docs/getting-started.md#plan-something-you-havent-built-yet).
</details>

<details>
<summary><b>Does it work on monorepos and multi-repo setups?</b></summary>

Yes. Point it at a monorepo, a subfolder of one, or a plain folder that holds several repos side by side. It finds every repo and connects them.
</details>

<details>
<summary><b>How is this different from Archify or Understand Anything?</b></summary>

Archify draws diagrams of anything, and Understand Anything builds a developer's knowledge graph of a codebase. Floorplan maps the app you built, in plain English, and tells you what's risky and what your AI just changed. See [Floorplan, Archify or Understand Anything?](#floorplan-archify-or-understand-anything)
</details>

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) and [Developing Floorplan](docs/development.md).

## License

[MIT](LICENSE) © 2026 [Hayden Smith](https://github.com/haydenschmitty)
