# Links on a step (t33)

Status: written 2026-12-08 for the overnight stack. Todd approves the design and the code together in the morning, in this pull request. This is item 2 of the WeaverTools Planner's feedback of 2026-12-08: today every pull request number, report page and decision record goes into one free-text note.

## What it does

- **A step carries `links`:** up to 20 of `{ "label", "url" }`. Only http and https addresses are taken, at most 2000 characters, and a label is at most 120 characters. `validatePlan` checks them, and a wrong shape is named: `"links" must be a list of up to 20 links, each {"label": "…", "url": "https://…"}`.
- **`propose.mjs link <step> <address> [--label <text>]`** adds a link. The same address again changes its label, and **`unlink <step> <address>`** takes the link off. With no label, one is made from the address: `shop #384` for a GitHub pull request or issue, otherwise the host and the last part of the path. The route is `POST /hub/api/projects/<p>/links`, with the hub's token.
- **No approval round.** A link is written as a status is: into the step, with no ruling. It records where the work is, not a decision. A question's changes can still set `links`, and `CHANGE_FORMAT` lists the field.
- **The page** shows a step's links under its row in Goals and under the step in Details. Each one opens in a new tab (`target="_blank"`, `rel="noopener noreferrer"`), placed outside the step's button, because a link inside a button never opens. The page itself never makes a link of an address that is not http or https, even from a plan.json edited by hand.
- **`show`** lists each step's links under it. The briefing leaves them out, so it keeps its room for the plan, and names `link` and `unlink`.

## Approaches

1. **A `links` field plus `link` and `unlink` commands that skip the approval round.** This is the choice. The Planner logs a link at every merge, as it logs statuses. Asking Todd to approve each link would cost him a click per pull request for something that decides nothing.
2. **Links only through `ask`,** which needs one approval each. That is safe but heavy, and the Planner would go back to the note.
3. **Links read out of the status note** (any address in it becomes a link). That needs no new field, but labels would be guesses, and the note stays the dumping ground the Planner asked to leave.

## Calls made (mine)

- Links bypass approval like statuses do. A hand edit waiting for a ruling gets the same link change in its baseline too (applied to the baseline's own list), as a status does, so only the hand edit stays flagged.
- **An undo keeps the links logged since,** as it keeps the daily log, unless the ruling it undoes set that step's links itself (or added the step).
- An address must start `http://` or `https://` exactly as typed: the same rule the page uses to draw it, so nothing the hub takes is hidden on the page.
- `prs` (pull requests the strip and the Approvals column follow) stays as it is. `links` is for anything to open, a pull request included.
- The step's links are left out of the briefing for room. The session sees them with `show`.

## Not in this step

- Item 8 (a project's report-hub pages listed on its page) is not built. A step's links can point at those pages.
