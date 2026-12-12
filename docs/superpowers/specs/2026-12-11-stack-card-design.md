# A pull request card shows its stack (step t56)

Approved by Todd as q-mxj9hbih (2026-12-11), from the WeaverTools Planner's item 7. Approving the step approved this
short design.

## Why

Stacks are the work Todd most misses on the page. WeaverWeb #416 had five pull requests aimed at its branch (#418,
#419, #422, #423, #424), and its card showed none of them. The card showed only stacked pull requests that were still
open, and most of a stack's pull requests are merged into its base before the base goes to main.

## What changes

- **The hub** (`hub/lib/computed.mjs`): a merge card's `stacked` lists every other member of its stack (open, merged
  or closed), in the stack's order (each after the one it is based on), and each gains `state`.
- **The card** (`skills/floorplan/assets/ui/73-hub-approvals.js`): under the title, "Stack of N" (N: the pull requests
  aimed at its branch, at any depth), then a list. Each row is "#418 title" as a link to it on GitHub (only a GitHub
  address, opened in a new tab), with its state as a mark: open, draft, merged or closed. An open one also shows its
  review and checks, as now. One note under the list: "These merge into its branch, not into main. No merge button:
  they land with #416." A card with no stack shows none of this.
- **Unchanged:** only the base, open and into main, is a card and is offered to merge. A stacked pull request is never
  a card of its own. The strip and Review on map keep using the hub's stacks as they do.
- `hub/types.d.ts` (`StackedPr.state`), `docs/hub.md` and `CHANGELOG.md` follow.

## Approaches

1. **Widen the list the hub already sends (chosen).** The hub works out stacks from the list read; the card already
   gets the open ones. Sending all members with their state is a few lines.
2. Work the stack out again on the page from the payload's pull requests: duplicates the hub's rule. Not taken.

## Left to the builder

Row styling within the design system; the cap on very long titles (60 characters, as goal chips).
