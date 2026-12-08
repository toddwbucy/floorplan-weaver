# t20: "Waiting on you" says what it waits for

Design, 2026-12-08, approved by the owner (q-mxf25ey5). From the owner's step t20 and the WeaverWeb Planner's feedback (item 3, and its note on the ruling hook).

## What is wrong today

- A step a session marks **waiting on you** shows as "Waiting for approval", on the page and in `propose.mjs show`. Most such steps wait on something else: a merge, a walk through the page, a reply. "Approval" is the word for the questions in Approvals.
- Every step waiting on you is listed under **Blocked** (`hub/lib/blockers.mjs`), and the strip turns it Blocked. A step waiting on your merge is not blocked; it is one click from moving.
- The ruling hook re-tells a ruling that `propose.mjs wait` already delivered to the session.

## The change

1. **The words.** The status shows as **Waiting on you** everywhere (the step, the goal row, the strip, `show`). "Waiting for approval" stays only as the heading of the questions in Approvals.
2. **What it waits for.** `status <step> "waiting on you"` needs a `--note`, which says what is waited on ("PR 9 ready for you to merge"). Without one, propose.mjs refuses and says why. The page shows the note with the word: "Waiting on you: PR 9 ready for you to merge".
3. **Not Blocked.** A step waiting on you is no longer a blocker. Blocked keeps steps that are held up: a block set by hand, failing checks, a step waited on that is not done, a step stuck too long, an open question on it. In `show`, a **Waiting on you** list comes before Blocked; on the strip, a pull request for the step is no longer drawn Blocked (there is no separate waiting tint: an open pull request already reads as open). (The blocker kind `waiting` goes from `hub/types.d.ts`.)
4. **A ruling heard is not told again.** When `wait` prints a ruling, it tells the hub the session heard that question's ruling; the hook leaves it out of what it tells. Only that ruling: any earlier one the session has not heard is still told.

## Not in this

- A sixth status for work held on a decision (Planner item 4): it goes with the choices design, as a step held on a choice.
- Headlines and links on a status (t33, t34).

## Decided

- Waiting steps do not get cards in Approvals: the owner approved the design without asking for them.
- The page shows the note beside the status word, in the step's line, as it already does for other statuses.
