# Floorplan in Codex

Floorplan works in [Codex](https://developers.openai.com/codex) the same way it works in Claude Code: the same skill, scripts and map, on your own ChatGPT sign-in. There are no API keys to set up.

## What you need

- Codex: the desktop app or the CLI, signed in with your ChatGPT account.
- [Node.js](https://nodejs.org) 18 or newer.

## Install

**This fork, from your clone**, with the [Codex CLI](https://developers.openai.com/codex/cli):

```bash
codex plugin marketplace remove floorplan   # only if you added upstream Floorplan's marketplace before
codex plugin marketplace add /path/to/clone
codex plugin add floorplan@floorplan
```

Both marketplaces are named `floorplan`, so upstream's is removed first. Codex copies the plugin into its cache, so after you update the clone, run `codex plugin add floorplan@floorplan` again (see [Trying a working copy](#trying-a-working-copy)).

The steps below install upstream Floorplan from `haydenschmitty/floorplan`, not this fork: it writes its map into `floorplan/`, not `.floorplan_weaver/`, and has no hub.

**In the Codex app** (no terminal needed):

1. Open **Plugins** and choose **Add a marketplace**.
2. For **Source**, enter `haydenschmitty/floorplan`. Leave **Git ref** empty, and click **Add marketplace**.
3. Find **Floorplan** in the list and click **+** to install it.
4. Start a new chat.

**From a terminal**, with the [Codex CLI](https://developers.openai.com/codex/cli):

```bash
codex plugin marketplace add haydenschmitty/floorplan
codex plugin add floorplan@floorplan
```

The app and the CLI share their plugins, so installing in one makes Floorplan available in both.

## Make your first map

Open your project in Codex and ask in plain words:

> Draw a floorplan of this codebase

To call the skill by name, type `$floorplan`. Everything after that is the same as in Claude Code ([Getting started](getting-started.md#make-your-first-map)): Codex scans the code, describes every part, file and web request, builds the map and opens it. Later, "update the floorplan" re-reads only what changed.

When Codex opens the map, it asks to run the map's server outside its sandbox. The server has to keep running after the command ends. If you'd rather not allow it, run the server yourself from the project folder:

```bash
node .floorplan_weaver/serve.mjs
```

## What's different from Claude Code

- **No notes file.** In Claude Code, Floorplan can keep a short note in `CLAUDE.local.md` (personal and never committed, and only if you say yes) that points future sessions at the map. Codex has no personal, uncommitted equivalent (`AGENTS.md` is shared with your team), so in Codex Floorplan leaves your project's notes alone.
- **No Claude app.** Publishing the map to the Claude app is a Claude feature. In Codex the map opens in your browser, served from your computer.
- **"Fix with Codex".** The Health panel's ready-made fix prompts are for pasting into Codex. On a [blueprint](getting-started.md#plan-something-you-havent-built-yet), the same goes for **Build this with Codex**. Changes to a blueprint go to your Codex session, which edits the plan and refreshes the map.

## Update or remove it

Installed from your clone: `codex plugin marketplace upgrade` has nothing to refresh for a folder, so update the clone first, then add the plugin again:

```bash
git -C /path/to/clone pull
codex plugin add floorplan@floorplan
```

Installed from GitHub: in the app, open **Plugins**, find the Floorplan marketplace and choose **Upgrade** to get the latest version, or **Remove marketplace** to take it out. From a terminal:

```bash
codex plugin marketplace upgrade floorplan
codex plugin add floorplan@floorplan
```

```bash
codex plugin remove floorplan@floorplan
codex plugin marketplace remove floorplan
```

Your maps stay in each project's `.floorplan_weaver/` folder until you delete them.

## Trying a working copy

Point Codex at your local clone instead of GitHub:

```bash
codex plugin marketplace add /path/to/floorplan
codex plugin add floorplan@floorplan
```

Codex copies a local plugin into its cache when you add it (unlike Claude Code, which runs a local plugin straight from the folder). After you change the plugin, run `codex plugin add floorplan@floorplan` again and start a new session.
