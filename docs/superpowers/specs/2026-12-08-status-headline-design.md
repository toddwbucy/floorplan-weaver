# A status with a one-line headline (t34)

Status: written 2026-12-08 for the overnight stack. Todd approves the design and the code together in the morning, in this pull request. This is item 5 of the WeaverTools Planner's feedback of 2026-12-08: notes grow long (pull request heads, counts, what is next) and read badly on a phone.

## What it does

- **`propose.mjs status <step> "<status>" --headline "<one line>" [--note <text>]`.** The headline is one line, at most 120 characters. It is kept on the step as `headline` (`StatusBody.headline`, `Step.headline`), beside the dated history entry, which is unchanged.
- **The headline belongs to its status.** The next status logged without `--headline` clears it, so a headline never outlives the status it summed up.
- **`waiting on you` still needs its `--note`.** The headline gives the gist, and the note says what Todd is to do.
- **The page:**
  - Goals shows the headline under the step's title. When there is no headline, a step waiting on you still shows its note there, as before.
  - Details shows the headline after "Since …", with the full note behind a **Show the note** button (`aria-expanded`).
  - A step with no headline shows its note as before.
- **`show`** gives `s1: Title: In review: <headline>`, with the note on the next line. **The briefing** gives the headline alone, which leaves it more room for the plan.

## Approaches

1. **A `headline` field on the step, set and cleared by `status`.** This is the choice. The history format (`"<status> (<note>)"`, which older plans and the strip read) is untouched, and the headline is always the latest status's.
2. **A headline inside each history entry** (`"in review (headline | note)"`). It would keep a headline for every day, but the history's text format would change, every reader of it would have to learn the new one, and a `|` in a note would be ambiguous.
3. **The note's first sentence as the headline.** Nothing new to type, but notes are not written to start with a gist, and the Planner asked to choose the line.

## Calls made (mine)

- **Only a status sets a headline.** A question's changes that set `headline` are refused, with words pointing to `status --headline`, and an undo keeps the step's latest headline, as it keeps the daily log.
- An opened note stays open while Details is made again on each payload, for as long as the page is open.

- One headline per step, the latest. Past headlines are not kept, because the history's notes keep the detail.
- The fold is a button, not `<details>`, to match the rest of the hub's columns (and the test page).
