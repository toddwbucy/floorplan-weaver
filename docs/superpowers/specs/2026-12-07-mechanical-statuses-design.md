# Statuses change by themselves from the pull requests (step t21)

Written 2026-12-07 from a design session with the owner. Full design: a project. Updated 2026-12-11, before it went
to approval, for what changed in the four days since (see "Changed on 2026-12-11" at the end).

## Why

A step's status changes only when someone remembers to change it, and t17 went stale that way. On 2026-12-05 the owner ruled that statuses should be mechanical whenever possible: "this way they don't rely on someone to remember to change it". The newest change wins, whether a signal the hub sees or a status set by hand.

On 2026-12-07 a WeaverTools planning session, which tracks its work on the hub, asked for the same thing. Most of what moves a step can be seen by a machine: a pull request opened as a draft, taken out of draft, reviewed by CodeRabbit, or merged. That session offered two layers. The first is a watcher of its own that writes statuses through `propose.mjs`. The second, this design, is the hub working the statuses out itself.

The owner chose an on-demand button over anything that runs all the time: "no need to keep something running always checking". The button does the mechanical part. The owner and the paired Claude Code session (through `propose.mjs status`) do the rest: a release installed on VM 125, an Executor's report in its outbox, "brief sent".

## Goals

- **One button, "Check the PRs"**, reads GitHub and sets the status of every step that has a pull request, with a note naming the pull request.
- **Newest wins**, judged by a full date and time, not the day: a status set by hand after a pull request's event stays; a pull request's event after a status set by hand moves the step.
- **The page shows who set each status**: "set by PR #12" or "set by hand".
- **Only the button moves steps.** (As first designed, nothing read GitHub on a timer; the owner kept the
  15-minute read and the read at start-up, which refresh the strip and the cards. See "Changed while building".)

## Non-goals

- Signals from outside GitHub (VM 125's record, outboxes). They stay with the owner and Claude Code. A general "file signal" was considered and left for later (see Approaches).
- Exact times for leaving draft from GitHub's timeline (see Approaches).
- Statuses that move without the button: opening the page reads the pull requests for the strip, but only the button writes statuses.

## Anti-goals

- **A status that flips back and forth on its own**, or a hand-set status quietly overwritten by an older pull-request event. Either of these would make the owner stop trusting the column.
- **A machine-set status that looks hand-set.** Every status the button writes says which pull request set it.
- **A wider reach into GitHub.** The hub stays read-only, with the same three `gh` commands it runs today (`pr list`, `pr view`, `auth status`).
- **"Ready to merge" from a review of an older commit.** A clean review counts only when it covers the pull request's latest commit.

## Constraints

- The hub's rules hold: it listens on 127.0.0.1 only, `gh` is read-only and started with an argument array, the record stays in `~/.local/state/floorplan-weaver/`, and rulings are never edited.
- Statuses are the daily log, not decisions. They are written with no ruling, as `setStatus` writes them today.
- Each hub file is `// @ts-check` with JSDoc. Every shape is in `hub/types.d.ts`, and `tests/types.test.mjs` checks this. `tests/hub-docs.test.mjs` checks `docs/hub.md` against the code.
- No dependencies, and no new programs.
- The words on the page are plain, follow the design system, and keep the large type.

## Approaches

How "newest" is judged:

- **Days only, no change to the record.** Compare the date of the pull request's event with the date of the step's last history entry, and let the hand-set status win a tie. Dropped: the owner and Claude Code set statuses in the same sessions where pull requests move, so ties would be common and the button would quietly do nothing just then.
- **Each step remembers when, and by what, its current status was set (chosen).** It keeps a full date and time with the zone offset, and either "by hand" or the pull request. The button compares exact times, and the page can say who set it. The history and the strip stay as they are.
- **The exact time a pull request left draft, from GitHub's timeline through `gh api`.** Dropped: it widens the short list of read-only `gh` commands for a few minutes of accuracy.

When statuses move:

- **A timer, every few minutes.** Dropped by the owner.
- **A button the owner presses (chosen).**

Which signals belong in the hub:

- **GitHub only (chosen).** The rest stays with the owner and Claude Code.
- **GitHub plus a general file signal** (a step names a local file or line to watch). Dropped for now: it is a new idea in the record, it reads outside the project, and the owner prefers to handle those parts himself.

## Decided by the owner

- A button, not a timer. It updates the mechanical parts, and the owner and Claude Code take the rest.
- Newest wins, as ruled on 2026-12-05.
- Newest is judged by a full date-time stamp kept on each step.
- Draft → in work. Out of draft → in review. CodeRabbit comments → in work, with how many. Merged → done.
- (2026-12-11, offered for approval with this update) CodeRabbit clean on the latest commit → waiting on you, "PR #12 ready to merge".

## The design

### The stamp on a step

A step gains one optional field, `set`:

```json
"set": { "at": "2026-12-07T14:32:05-06:00", "by": "hand" }
"set": { "at": "2026-12-07T15:10:44-06:00", "by": "pr", "pr": { "repo": "owner/name", "number": 12 } }
```

- `at` is a Moment: a full date and time with the zone offset, the same shape as a ruling's `at`.
- `by` is `"hand"` or `"pr"`. With `"pr"`, `pr` names the pull request whose event set it.
- **Every status set by hand writes `set` with `by: "hand"` and the time of writing.** That covers `propose.mjs status`, Claude Code through it, and a ruling that changes a step's history.
- **The button writes `set` with `by: "pr"`**, and `at` is the time of the pull request's event, not the time of the press. Pressing again for the same event then changes nothing.
- **A step with no `set` counts as set by hand at 00:00**, in the project's time zone, on the day of its last history entry. A step with no history counts as never set, so any pull-request event wins. This covers every step written before this change and any hand edit of `plan.json`.
- The field is optional, so `schemaVersion` stays 1. The validator checks the field's shape when it is there.

### Which pull requests are a step's

A step's pull requests are those in its `prs`, and **every link whose address is a pull request on GitHub**
(`https://github.com/<owner>/<repo>/pull/<number>`), which is how `propose.mjs link` puts one on a step today. One
helper in `hub/lib/plan.mjs` gives them, and everything that reads a step's pull requests uses it: the button, the
strip's step names on a bar, the blockers (an open pull request with failing checks) and the conflicts. Today only
`prs` counts, so a pull request linked with `propose.mjs link` is missing from all four.

### What a step's pull requests say

The button reads the step's pull requests, as given above. For each open pull request it also reads CodeRabbit's verdict with `gh pr view <n> -R <repo> --json reviews,comments,headRefOid`, one read per open linked pull request, only on the press.

**A linked pull request the strip's read did not return** (merged or closed before the strip's window, or in a repository not in `hub.json`) is read on the press with `gh pr view <n> -R <repo> --json state,isDraft,createdAt,mergedAt,closedAt,reviews`, still one of the three read-only commands. So the button can catch up a step that went stale weeks ago. A linked pull request that cannot be read (gone, no access, `gh` failing) leaves its step alone, and the page names it in what the press reports.

One pull request gives a status and the time of the event that gave it:

| What the hub sees | Status | Note | Event time |
|---|---|---|---|
| Open, draft | in work | PR #12 open as a draft | opened (`createdAt`) |
| Open, out of draft, CodeRabbit not yet reviewed | in review | PR #12 out of draft | when it left draft (below) |
| Open, CodeRabbit's latest review has comments | in work | PR #12: CodeRabbit left 3 comments | that review's `submittedAt` |
| Open, CodeRabbit clean on the latest commit | waiting on you | PR #12 ready to merge (headline); "CodeRabbit found nothing on <commit>" (note) | when CodeRabbit gave it |
| Open, CodeRabbit clean on an older commit | in review | PR #12 out of draft | as for out of draft |
| Merged | done | PR #12 merged | `mergedAt` |
| Closed without merging | (none: the step is left alone) | | |

**When it left draft (or went back).** GitHub's `gh pr list` and `gh pr view` give no time for this. The hub keeps, per project, the last change it saw in each linked pull request's draft state, and when it saw it, in a small file in the project's record folder (`.seen.json`), so a restart does not reset it. Every read keeps this file up to date, page-open reads included, so the time is as close as the reads are.

- **A change the hub saw** (draft to out of draft, or back) is timed at the earliest it could have happened: the read before the one that first saw it. So a pull request turned back into a draft moves its step back to in work, and out again to in review, and a status set by hand after that earlier read still wins.
- **A pull request the hub has never seen as a draft** counts as opened out of draft: its time is its opening time (`createdAt`). The hub cannot tell "opened ready" from "left draft before the hub looked", and the opening time is the older of the two, so an unknown time never beats a status set by hand. So a step set after the pull request opened is not moved on an out-of-draft time alone; a step last set before it opened can be, since the opening is then the newer event.

**CodeRabbit's verdict** comes from the newer of two places, both by `coderabbitai`:

- **Its latest review.** The count of comments is the number in its summary line ("Actionable comments posted: 3"). A review that asks for changes but has no number reads as comments with no count ("CodeRabbit asked for changes"). A review with 0, or one that approves, reads as clean. The review's commit says which commit it covers.
- **Its summary comment**, which it edits after each pass. When a pass finds nothing it often posts no review at all, only "No actionable comments were generated in the recent review" there. The comment carries the commit it covered (`coveredCommitId`). Its edit time is not used: a clean verdict there is timed at the earliest it could be, the later of its commit's time and a press that saw that commit not yet clean, and never before the pull request last left draft.

A clean verdict counts as **ready to merge** only when the commit it covers is the pull request's latest commit (`headRefOid`). Any other review is not counted, and the pull request stays as out of draft. A verdict the hub cannot read stays as out of draft too.

**A step with several pull requests** takes, from the ones that are not closed without merging, the first of these that holds:

1. Any open one in work (a draft, or CodeRabbit comments): **in work**.
2. Any open one in review: **in review**.
3. Every open one ready to merge: **waiting on you**.
4. All merged: **done**.

The event time is the newest event among the pull requests that gave that status. The note names that pull request, and adds "and N more" when several did.

### What the button does

On a press, for each step with pull requests, the hub:

1. Works out the status, note and event time as above.
2. Leaves the step alone if the status and note equal its current ones.
3. Leaves the step alone unless the event time is strictly later than the step's `set.at`, or the 00:00 rule for a step with no `set`.
4. Otherwise writes the status, its headline (such as "PR #12 out of draft") and its note into the history, under **the event's date** in the project's time zone (so a merge seen two days late still shows on the strip on the day it happened), and writes `set`. A status the button moves restarts the clock of the "same status for N days" check, like any status.

It does this through the same record path as `setStatus`, in one queued write per press, so a pending hand edit stays flagged as it does today. Statuses are not rulings.

Then the page says what happened, beside the button: "3 steps moved: t3 to In review, t5 to Done, t7 to In progress". Or "No steps moved". Or why GitHub could not be read.

### What the page shows

- **The Refresh button on the week strip becomes "Check the PRs".** It reads GitHub as now, then applies the statuses, and while it runs it says what it is doing.
- **Where a step's status and note show** (the goal rows and the step's panel), a small line says "set by PR #12 at 3:10 PM" or "set by hand at 2:32 PM", with the date when it is not today. A step with no `set` shows no line.

### When GitHub is read

- As first designed, the hub stopped reading GitHub every 15 minutes (`PR_EVERY`) and at start-up. The owner kept both (q-mxj9518j, see "Changed while building"): it reads at start-up, every 15 minutes, when a page opens (when the last read is older than `PR_FRESH`) and when the button is pressed.
- Every read but the button's only refreshes the strip, the cards and the draft times in `.seen.json`. It never writes statuses.

## Left to the builder (my calls)

- **The button replaces Refresh** rather than sitting beside it. A read that never moves statuses is no longer useful on its own, and one button keeps it simple.
- **The field name `set`**, its shape, and the 00:00 rule for older steps.
- **History goes under the event's date**, not the press date. If several events happened since the last press, only the current status is written. The steps in between are not replayed.
- **"Out of draft" timing uses `.seen.json`** in the project's record folder. It is the hub's own memory, not a decision, and is never shown as one. It holds each linked pull request's last draft change seen and when; an unknown change counts as the opening time (the reviewer's question 1, settled toward leaving hand statuses alone).
- **Linked pull requests outside the strip's read are fetched on the press** with `gh pr view`; an unreadable one leaves its step alone (the reviewer's question 2).
- **Going back to draft is followed** through the changes `.seen.json` records (the reviewer's question 3).
- **The reviewer's login `coderabbitai`** is a constant in `github.mjs`, not a setting, until a second reviewer is needed.
- **Linking stays as it is:** a step's `prs`, set through a ruling or by hand. Matching a step to a pull request by the step id in its branch name or title was suggested on 2026-12-05, with no objection, but it is not part of this change.
- **Tests:** the status rules as pure functions over the read pull requests, with a look-alike for each (a closed-unmerged pull request left alone, a hand status after the event kept, a same-event second press that writes nothing, a review by another bot ignored). Also the endpoint, the page's words, the types, and `docs/hub.md`.
- **A line under `## Unreleased` in `CHANGELOG.md`.**

## Changed on 2026-12-11

The design waited four days before going to approval. In that time:

- **Pull requests are linked to steps with `propose.mjs link`**, which writes the address into the step's `links`.
  The hub counted only `prs`, so the button would have seen none of the pull requests sessions link today. A step's
  pull requests are now both, through one helper, and the strip, the blockers and the conflicts use it too.
- **Step t20 landed:** "Waiting on you" says what it waits for and is not listed under Blocked. So the button can
  set it when CodeRabbit is clean on the latest commit, with "PR #12 ready to merge" as what the owner is to do. This
  is what sessions log by hand now. This is the one new rule, and approving this design approves it.
- **CodeRabbit's verdict is also read from its summary comment.** Its clean passes often post no review, only that
  comment, with the commit it covered.
- **A status has a headline** (step of 2026-12-08). The button writes one with each status it sets.
- **The hub's chat column became the paired session** (goal m3), so "the rest" of the statuses comes from the owner
  and the paired session through `propose.mjs status`.

### Changed while building, on 2026-12-11

The final review of the branch showed that two times in "The design" let an older event beat a newer hand status,
which the anti-goals forbid:

- **The summary comment has no edit time** that `gh` gives, and with the timer gone, "the read that first saw it"
  is nearly always the press itself, so a clean summary would beat every status logged by hand since. A clean
  summary is now timed by the earliest it could have been: the later of its commit (when it was made) and the last
  press that saw that commit not yet clean.
- **A change of draft state** is timed by the read before the one that saw it, for the same reason.

Two more rules follow from the anti-goals:

- **A step with any pull request that could not be read is left alone**, even when its others could be read.
- **A new commit counts:** a push after "ready to merge" puts the step back in review, from the time of the commit.

The cost: a step logged by hand after a push may not move to Waiting on you when CodeRabbit comes back clean, unless
a press saw that commit before the clean summary. It stays as logged, and the owner or the session logs it as today.

After CodeRabbit's review of the pull request:

- **A clean verdict counts from no earlier than when the pull request last left draft**, so a clean review from
  before a draft cycle does not keep the step in work once the pull request is ready again.
- **A step's time is the newest event among the pull requests giving its status**, as before, with one exception:
  when the hub set the step from one pull request and that pull request has done something newer (it merged, say),
  that newer event is the time. A step set by hand is never moved by another pull request's event.
- **A read older than the hub's latest note never overwrites it.** A refresh can land while a press reads GitHub:
  the press reads such a pull request once more on its own, and if it is still older, leaves it out and names it in
  the answer, so its step waits for the next press. A list read that began before a press noted a pull request keeps
  that note too.
- **The 15-minute read stays** (owner, q-mxj9518j, with step t55): it keeps the strip and the pull request cards
  fresh; only the button moves steps.
