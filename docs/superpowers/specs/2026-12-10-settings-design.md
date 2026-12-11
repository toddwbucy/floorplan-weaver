# A Settings button beside Health (step t49)

Goal m9, "The map shows where the work is". The step was approved as part of q-mxhvxrt8 on 2026-12-10.

## Why

Since t47, every pick moves the map to its work. That is the right default, but there are times you want the map
to stay where it is: for example, while you read through the plan and only look at the map now and then. That
choice needs a place on the page. The Claude Code session picker needs a better place too: today it takes a whole
column, and you only use it now and then. A Settings button holds both, and the choices it keeps are the same on
every project and in every browser.

## Goals

- **A Settings button directly after Health** in the map's header. It opens a small menu under the button.
- **"When you pick something":**
  - **The map goes to its work** (the default, as today);
  - **The map stays until you press Review on map or Show on map.**
- **"Claude Code session":** which session is paired, the other sessions seen in the project's folder lately, each
  with **Pair this one**, and how to pair when nothing is paired yet. These move here from the Claude Code column.
- **Saved for the whole hub:** the choices are kept in the hub's state folder, not in the browser. A change shows on
  every open hub page at once.

Not goals:
- **The Staged (N) button, which is step t50.** The Claude Code column stays until t50 replaces it, holding only
  what is staged (my call, below).
- **The focus filter, which is step t51.** t51 adds its own choice to Settings and to the saved preferences.

## Approaches

1. **One preferences file in the hub's state folder** (picked; it is what the step asks for).
   - The file is `~/.local/state/floorplan-weaver/preferences.json`. The hub sends it with each project's page
     data, and only the page can change it.
   - The choices survive a new browser or a cleared cache, and they are the same on every project.
2. **The browser keeps them,** as it keeps the column widths. This is less work, but each browser has its own
   choices, and the step asks for the state folder.
3. **Each project keeps its own,** in its `hub.json`. That gives one choice per project, but you asked for
   hub-wide preferences.

## My call: the Claude Code column stays until t50

The step says the Claude Code column goes. But that column also holds what you stage for Claude Code, and t50
replaces it with the Staged (N) button. So t49 moves only the session picker into Settings. The column stays with
just the staged items, and t50 removes it. Each pull request then stays small, and nothing is ever without a place
on the page. If you approve, the step's wording changes to match.

## The design

- **`hub/lib/preferences.mjs`:**
  - `readPreferences(env)` gives `{ follow: 'every' | 'button' }`. When the file is missing, does not parse, or
    holds a value it does not know, it gives the default for that value (`'every'`).
  - `writePreferences(change, env)` accepts only the keys and values it knows. It refuses anything else, saying
    what is wrong. It merges the change into the saved file, writing a temporary file and renaming it over the
    old one (as the other state files do).
- **The hub:**
  - One page-only action, `preferences`, changes the file. Like staging and pairing, it needs the page key.
  - After a change, the hub sends fresh page data to every open project page.
  - The page data gains `preferences`.
- **The page:**
  - A new file, `skills/floorplan/assets/ui/80-hub-settings.js`, adds the button and places it right after
    Health.
  - The menu closes with Escape, with a click outside it, or with the button.
  - Each time page data arrives, the page sets `H.lib.follow` from `preferences.follow`. That is the switch t47
    left for this step.
  - When you pick a choice, the page saves it. If saving fails, the menu says why and the old choice stays
    marked.
- **The tray** (`77-hub-tray.js`): the paired-session line and "Other sessions here" leave it, and the tray keeps
  only the staged items.
- **Types and docs:**
  - `Preferences` and `Payload.preferences` go into `hub/types.d.ts`.
  - `docs/hub.md` gets a Settings section, and `CHANGELOG.md` a line.

## Tests

- **preferences.mjs:** a missing file, a broken file and an unknown value each give the defaults. An unknown key or
  value is refused, with the reason. A change keeps the other saved values.
- **The hub:** the action without the page key is refused. A change reaches the page data of every open project.
- **The page:**
  - the button sits right after Health;
  - the saved choice sets `H.lib.follow`;
  - picking a choice saves it;
  - a failed save keeps the old choice and says why;
  - the session picker shows in Settings and no longer in the tray.

## Left to the builder

The menu's exact look, within the design system. The words of the "how to pair" line, taken from `docs/hub.md`.
