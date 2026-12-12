# The goals' order is the owner's priority (step t53)

Approved by the owner as q-mxj50l8r on 2026-12-11, with this design.

## Why

The owner works through several goals at once and wants one place that says which comes first. Today the goals
keep the order their approvals added them in, which says nothing about priority. Claude Code, briefed from the same
plan, cannot tell which open goal matters most.

## What

- **In Goals, the owner drags a goal up or down by its handle.** For the keyboard, the handle takes focus and
  Alt+ArrowUp or Alt+ArrowDown moves the goal one place. A line under the column says where it went ("Moved Refunds
  to place 2 of 5"), for a screen reader too.
- **That order is the goals' order everywhere:** the goal row above the map, Goals, `propose.mjs show` and what a
  paired session is told. Their goals heading says the order is the owner's priority.
- **The focus filter keeps it:** the goals in focus in the owner's order, then the rest in the owner's order. A goal
  moves among the goals around it in the column; a move across the line between the two groups stays in its own
  group's place in the whole order.
- **A new goal goes to the end.**
- **A paired session already running hears a reorder** once, with the owner's next message, as it hears rulings
  (added after the final review: the briefing alone reached only sessions that start after the reorder).

## Approaches

1. **The order is the plan's own goal list, rewritten with no ruling (chosen).** The order is the owner's, set on the
   page like a status, so it is written as statuses and links are: the plan file is rewritten, and a hand edit
   waiting for a ruling stays flagged because the baseline takes the same change. Every reader of the plan already
   follows its goal list, so nothing else changes.
2. **A separate order file.** Every reader would have to merge it in; a goal added or removed would leave it stale.
3. **Each reorder a ruling.** It would bury the rulings under priority shuffles.

## Rules

- Only the page sets the order (an action with the page's key), as only the page approves.
- The order sent must name every goal of the plan exactly once; anything else is refused, and the plan is unchanged.
- No ruling is written, and Undo (which undoes rulings) does not undo a reorder: dragging back does.

## Left to the builder

- The handle's look, within the design system: a small grip button at the start of each goal's card.
- Dragging uses the browser's own drag and drop on the handle, with a line showing where the goal will land.
