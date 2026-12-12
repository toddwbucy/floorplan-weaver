# Hold a step on a choice or an approval (step t58)

Approved by Todd as q-mxj9hbli (2026-12-11), from the WeaverTools Planner's item 4, under goal m10. Approving the
step approved this short design; this document writes it out for the build.

## Why

A session often cannot go on with a step until Todd rules on something: a choice it offered, or an approval it asked
for. Today the step either sits in its status with nothing saying why, or is marked Blocked by hand, which reads as
trouble and has to be cleared by another approval. A hold says "this waits on that card, for this reason", and goes
away by itself once Todd rules.

## What changes

- **The command:** `node hub/propose.mjs hold <step id> --on <question or choice id> --reason "<why>"`. Like `status`
  and `rename`, it needs no approval and makes no ruling. `hold <step id> --off` ends a hold by hand.
- **The rule:** only a step can be held, and not a done one. `--on` names an approval (`q-…`) or a choice (`c-…`) that
  is open now. The reason is trimmed, one line, 1 to 200 characters (the headline's rule). A step holds on one card at
  a time: a new hold replaces the old. Anything else is refused with the reason, and nothing is written.
- **The mark:** the step keeps `held: { on, reason, at, by }` (`by` is "Claude Code"). Only the hub writes it: a
  question's change cannot set it, and the plan's check refuses one of another shape.
- **It goes by itself:** the page shows a hold only while its card is open. When Todd approves, declines or picks
  (or picks none of these), the hub removes every hold on that card in the same write. A card withdrawn by its
  session stops showing the hold at once, and the hub removes it at its next write of the plan.
- **The page:** the step keeps its status. It gains a **Held** chip (styled as "waiting on you", not as Blocked) in the
  goal row and in Goals, and under its title in Goals and in its Details a line: held on <the card's question, cut
  short> — <reason>, where the card's words are a link that brings that card into view in its column.
- **The session:** the briefing names `hold` beside `status` and `rename`. It hears the ruling that ends a hold as it
  hears any ruling. `propose.mjs show` prints a step's hold after its status.
- **Not Blocked:** a hold is not a blocker, so it never turns the step Blocked by itself. Everything that blocks a step
  today still does: a step whose status has not changed for the stuck days still shows Blocked while held (the stuck
  flag is the hub doing its job).
- `hub/types.d.ts`, `docs/hub.md` and `CHANGELOG.md` follow.

## Approaches

1. **A flag on the step, with its status kept (chosen):** the step still says where its work stands (in work, in
   review) while it waits.
2. A sixth status, "held": loses where the work stands, and every place that counts statuses would change. Not taken.
3. A hand block (`block`) with a reason: reads as trouble, and clearing it needs another approval. Not taken.

## Left to the builder

Where in the record the settled holds are swept, as long as a ruling's own write removes the holds on its card; how
the link brings a card into view (unfold its column, scroll to it, mark it briefly); the styling within the design
system.
