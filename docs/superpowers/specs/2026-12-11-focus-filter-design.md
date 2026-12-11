# A focus filter on the goal row (step t51)

Goal m9, "The map shows where the work is": finished goals step aside, so the page keeps its room for live work.
The step follows t49, whose Settings menu picks the focus the page opens in. Ruled: a filter sets what is in focus,
and never hides anything (2026-12-10).

## Why

As goals finish, the goal row and the Goals column fill with done work, and the lines from every goal criss-cross
the map. Most days you look at what is open. Some days you want to see what finished, for example to show
another session where the finished goals are. Both views need to stay one click away, and nothing may leave the
plan file.

## Goals

- **A control at the start of the goal row: Open, Finished, All.** Each word carries its count, for example
  "Open 4", "Finished 6" and "All 10". The page opens on **Open**.
  - A goal is **finished** when it has steps, every one is done, and nothing still holds it: no blocker (a done
    step can still have one, and a goal can be blocked by hand) and no approval waiting on it. A goal with no steps
    yet is open.
- **The work in focus comes first, at full strength. The rest steps aside, but never goes:**
  - **The goal row:** the goals in focus come first, as they are today. The others follow after a thin divider,
    narrower and dimmed: the title and the progress line only. Each can still be clicked, picked and staged.
  - **The lines:** only goals in focus draw lines to the map. A picked goal always draws its lines, wherever it is.
  - **The map marks:** the marks of work in focus show. A held-up goal is open work, so on **Finished** the
    blocked marks step aside. The selection is always lit, and so is what a reviewed approval changes.
  - **The Goals column:** the goals in focus are listed as today. The others follow under a line such as
    "Finished, 6", one line each, dimmed. Each can still be picked, and a picked one shows its steps in Details.
- **Settings gets "The page opens on: Open, Finished or All".** It is saved like the other preference (the same
  everywhere, shown on every open page at once). The row's control changes only this page, until it is opened
  again.
- **Picking something out of focus still works.** For example, a pull request on the strip for a finished goal
  can be picked: its card lights, its lines are drawn and the map goes to it. The focus stays as it is.

Not goals:
- Changing what "done" means, or anything in the plan file.
- Folding the out-of-focus goals into a count you must open. That would hide them.

## Approaches

1. **Focus by order and strength** (picked). What is in focus comes first, at full strength. The rest follows,
   smaller and dimmed, and lines and marks follow the focus. Nothing is hidden, and the row stays readable as
   done goals pile up.
2. **Fold the rest into one chip, such as "6 finished", that unfolds.** This saves the most room, but it hides
   work behind a click, which the ruling rules out.
3. **Tabs that swap the row's contents.** This is the clearest switch, but whatever is not chosen is gone from
   the page.

## The design

- **`72-hub-goalrow.js`:**
  - It keeps the focus for this page, starting from the saved preference.
  - It draws the control before the cards. The control is three toggle buttons with `aria-pressed` and counts.
  - It sorts the cards into in focus, then the rest, with a `hub-aside` class on the rest.
  - It draws lines only from goals in focus or picked, and leaves out the blocked marks of out-of-focus work.
  - It gives the other parts `L.focus()`, `L.inFocus(goalId)` and an event when the focus changes.
- **`74-hub-goals.js`:** in focus first, then a dimmed "Open, N", "Finished, N" heading and one line per goal for
  the rest. On **All**, it lists every goal as today.
- **`hub/lib/preferences.mjs`:** a second choice, `focus: ['open', 'finished', 'all']`, which defaults to `open`.
  It is checked like `follow`.
- **`80-hub-settings.js`:** a "The page opens on" section with three radios, saved like "When you pick something".
- **Types and docs:**
  - `hub/types.d.ts` gets `Preferences.focus` and the new lib members.
  - `docs/hub.md` describes the control and the setting.
  - `CHANGELOG.md` gets a line.
- **Afterwards:** when this lands, the WeaverTools Planner is told that **Finished** and **All** show the finished
  goals.

## Tests

- **Counts:** with 2 open and 3 finished goals, the control reads "Open 2", "Finished 3" and "All 5". A goal with
  no steps counts as open.
- **Open:** the open goals come first, the finished ones follow with `hub-aside`, and only the open goals draw
  lines. On **All**, nothing is aside.
- **Finished:** the finished goals come first. The blocked marks of open work are off, and the selection is
  still lit.
- **Picking an aside goal:** it lights, draws its lines and moves the map. The focus is unchanged.
- **The Goals column:** the focus comes first, then the heading and dimmed lines. A picked aside goal shows its
  steps in Details.
- **Preferences:** `focus` is saved and checked, and a bad value is refused with its reason. Settings shows the
  three radios, and a change from another page updates the page's opening focus.
- **Nothing hidden:** on every focus, every goal of the plan has a card in the row and a line in the column.

## Left to the builder

- The control's exact look and the aside cards' width, within the design system.
- Whether the row's choice also survives a reload in this browser. The design says it does not: Settings decides
  how the page opens.

## Changed on 2026-12-11, after the review of the code

- A goal whose steps are all done but which is still blocked, or has an approval waiting on it, is open work. The
  design first said only open work can be blocked, which is not so.
- Picking a pull request for a goal aside lights that goal and draws its lines, as picking the goal or a step does.
