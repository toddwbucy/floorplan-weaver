# Correct a goal's or step's title without an approval (step t57)

Approved by Todd as q-mxj9hbjz (2026-12-11), from the WeaverTools Planner's item 6, with goal m11 "Small plan
corrections without an approval round". Approving the step approved this short design.

## Why

A typo or a stale word in a title should not wait on an approval round. Today the only way to change a title is
`propose.mjs ask` with an update change, which Todd must approve.

## What changes

- **The command:** `node hub/propose.mjs rename <goal or step id> "<new title>"`. Like `status`, it needs no approval
  and makes no ruling. Only the title can change this way; everything else still goes through `ask`.
- **The rule:** the title is trimmed, one line, 1 to 200 characters. An id that is neither a goal nor a step, a title
  outside those limits, or a plan the hub cannot read is refused with the reason, and nothing is written.
- **The mark:** the goal or step keeps `renamed: { from, to, at, by }` (`by` is "Claude Code"). A second rename while
  the first is still shown keeps the first `from`, so Undo goes back to the title Todd last saw approved. Renaming back
  to `from` removes the mark.
- **The page:** under the goal's or step's title in Goals, a small line: renamed by Claude Code from "<old title>",
  with an Undo button. It shows until Todd undoes it or until the next ruling (a ruling made after `renamed.at`)
  records the plan with the new title. Undo is a page-only write (the page key): it puts `from` back and removes the
  mark, and is refused, with the reason, if the title has changed since.
- **The session:** the briefing names the command next to `status` and `link`.
- `hub/types.d.ts`, `docs/hub.md` and `CHANGELOG.md` follow.

## Approaches

1. **Write the title directly, with a mark (chosen):** like a status, no approval; the mark gives Todd the change and
   its Undo in place.
2. A rename-only question approved in one click: still waits on Todd for a typo. Not taken (the ruling's own words).

## Left to the builder

The line's styling within the design system; where exactly the hub checks the mark's shape (`validatePlan`).
