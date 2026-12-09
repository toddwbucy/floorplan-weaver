# Choices: a column for decisions between options

Date: 2026-12-08. Step t36 under m5, approved with the step as q-mxf2b6ko.

## Why

On 2026-12-08 the session needed to ask where the code audit (t30) should live: under m5, or in a goal of its own. That was a choice between options, but the page only has Approvals, where each card is its own yes or no. The session put the options on two cards, then a third, and nothing on the page showed that they were alternatives. One was approved that was meant to be declined, and a card was left that could never be approved.

Approvals and choices are different decisions:

- **An approval** is a go-ahead, and often a question of timing: do this, and when.
- **A choice** is a question of which: two or more real options, each with its own consequences, where picking one rules out the others.

## The page

- **Left of the map:** Goals, Choices, Approvals. **Right of the map:** Details, Document, Claude Code. Three side columns on each side, every one of them folds to a rail, resizes and gives way when the map needs room, as Goals and Details do now. (This builds on t27, which makes the Claude Code column one of those and puts the right side in this order.)
- The left side reads as the flow of a decision: the goals, the choices about them, then the approvals a pick becomes, next to the map.
- **Always there.** The column keeps its place whether or not a choice is open, so the layout never shifts. With no open choice it folds to its rail (counting 0); when a choice arrives it opens by itself where that takes no room from another column, as the Claude Code tray does, and otherwise its rail counts it.

## A choice card

- The question, then two to four options. Each option has a short name, its trade-off in a sentence or two, and the plan changes it would make (the same changes an approval carries).
- **Show on the map:** hovering or selecting an option shows what it would change: the goals and steps it adds or moves, the parts of the code it touches, and each goal's progress after it. The page already does this for an approval's draft (Review on map, the goal row's "after"), so an option is shown the same way.
- **Pick** (the page alone, as for approving): the picked option becomes a card in Approvals, carrying its changes, where it is approved and timed like any other. The other options drop away with it.
- **None of these** closes the choice with nothing picked.
- The choice is kept in the record: the question, every option, which was picked (or none), by whom and when. Like rulings, a choice in the record is never edited or removed.

## The session's side

- `propose.mjs choose --question <text> --options <json>` puts a choice in the column. Each option is `{ name, tradeoff, changes }`.
- `propose.mjs wait <id>` works for a choice too: it ends when the owner picks, prints the option picked and the id of the approval it became, and the session can then wait on that.
- A pick the session was not waiting for comes with the owner's next message, as rulings do.
- **One open item per decision.** The session never stacks a replacement next to an open question or choice. To change its own open question or choice, it withdraws it (`propose.mjs withdraw <id>`, only its own; recorded, nothing in the plan changes) and asks again.
- If two open items (questions or choices) would change the same goal or step, each card says so and names the other.

## Not in this

- Timing on approvals ("approve for later", "after t27"): approvals as go-ahead and timing are worth their own design, next to t20 and t21.
- More than one session asking at once beyond the overlap note.

## Settled

- A picked option that changes nothing in the plan (a choice about how to do something) is kept in the record only, and the session hears the pick; it becomes an approval card only when it carries plan changes.
- Builds on t31: withdrawing a question and the overlap note are made there, and choices use them.

## How it is built

- **The record.** Open choices live in `choices.json` beside `questions.json`, ids `c-…`. `choose` checks each option's changes as `ask` checks a question's: they must apply to the plan as it is and leave a valid plan. Two to four options, each with a name (distinct), a trade-off in words and a list of changes.
- **A pick is a ruling.** Picking (or None of these) records a ruling in `plan.json` like any other, never edited or removed: `questionId` is the choice's id, `answer` is `Picked: <name>` or `None of these`, `changes` is empty (the plan changes only when the approval is approved), and `choice` holds every option, the one picked (or null) and the approval it became (or null). It has no copy of the plan before it, so Undo passes over it.
- **The approval.** A picked option with changes becomes a question in `questions.json`, `fromChoice` naming the choice, the question `<choice question> Picked: <name>`, the trade-off as its recommendation. It is written before the ruling: a hub that stops between the two leaves the question, and picking again finds it instead of asking twice. A pick whose changes no longer apply is refused with the reason, and None of these still works. Such a question cannot be approved until the pick that names it is recorded, so a pick that stopped never leaves two alternatives approvable; settling the choice another way, or withdrawing it, takes the question away.
- **Hearing it.** The pick is a ruling, so the paired session hears it with its next message, and `wait c-…` prints it, with the approval's id to wait on next. `withdraw` takes back a choice as it does a question.
- **The page.** The Choices column sits between Goals and Approvals. It starts folded; it opens by itself when a choice arrives where that squeezes no other column, and folds again when the last choice is settled. Each option has Show on map (it selects the option: the map, the goal row and the banner show its draft as they show a reviewed approval's) and Pick, which asks to confirm before it is sent. On a laptop the Work view puts open choices above Approvals.
- **Overlap.** A choice's options count as touching every goal and step any of them changes. A choice card names an open question or choice that changes the same goals or steps, and an approval card names a choice the same way.

Rulings made while building:

- Show on map is a button, as Review on map is, not a hover: a hover would change the shared selection under the pointer.
- Pick asks to confirm, as Approve does: a pick is recorded and cannot be taken back.
