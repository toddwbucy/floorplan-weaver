# The change format for `ask`, and errors that name the shape (t32)

Status: written 2026-12-08 for the overnight stack. Todd approves the design and the code together in the morning, in this pull request. This is item 1 of the WeaverTools Planner's feedback of 2026-12-08 (`planner-seat/hub-feedback/2026-12-08-floorplan-weaver-hub-feedback.md`).

## Why

Adding one step took the Planner three tries:

1. `[{"op":"add","kind":"step","goal":"g5","value":{...}}]` answered `The change "add step undefined" is not one the plan understands`.
2. Adding `"id":"s22"` answered `Step s22 belongs to goal undefined, which does not exist`.
3. The goal had to go inside `value`.

The format was written down only in the briefing's single example, which clears a block. Every failed `ask` costs a round trip and a guess.

## What it does

- **`CHANGE_FORMAT`** in `hub/lib/plan.mjs`: the shape of a change, the fields of a goal and a step, and one example line for each kind: add a goal, add a step, update a step, block a step, clear a block, remove a step. A test applies every example in order to a plan, so the examples cannot go stale.
- **`propose.mjs ask --help` and `choose --help`** print the usage and the format. They need no project and no hub. `--help` on another command prints the usage.
- **The briefing** gives the shape in one sentence, with the step example, and points to `ask --help`. The block-clearing example stays.
- **`applyChanges` names the shape it expected**, in place of "is not one the plan understands":
  - not an object: `A change is an object, such as {…}`;
  - a wrong `kind` or `op`: it names the allowed values and the one given;
  - no `id`: `A change needs the "id" of the goal or step it adds, changes or removes, such as {…}`, with an example of the same kind and op that uses the goal given;
  - a field beside `op`, `kind`, `id` and `value`: `"goal" is not a field of a change: a goal's or step's own fields, such as "goal" and "title", go inside "value"`;
  - a `value` that is not an object: `"value" is a set of fields, such as {"title":"…"}`;
  - a step added with no goal: `Step s22 needs its goal inside "value", such as {…}`;
  - a step added to, or moved to, a goal that does not exist: `there is no goal g9 (the goals are g1, g2)`. This is checked on the plan the whole list makes, so a goal added anywhere in the same list counts (questions on disk that list a step before its goal still apply).
- **A refused `ask` or `choose`** (status 400 or 409) ends with `node '…/propose.mjs' ask --help shows the change format, with an example of each kind.`

## Approaches

1. **Words and examples in the hub, checked by a test.** This is the choice. It reaches the session where it fails, in the terminal, and costs no new shape.
2. **A JSON Schema for changes, validated by a library.** The hub has no dependencies (a test enforces that), and a schema's errors are not plain words.
3. **Accepting both shapes** (a goal beside the change, folded into `value`). It saves a round trip, but two formats would then be documented forever. A clear refusal teaches the one format.

## Calls made (mine)

- `--help` is a call for help only as the first word after the command, so a `--question -h` is still words.
- A change carrying a key other than `op`, `kind`, `id` and `value` is now refused (before, the key was ignored). An open question on disk with such a key could no longer be approved; none is open in either project tonight.

- `fields` is refused in a proposal too. Only an Undo's own record names fields, and an undo reads them only from an undo ruling: a proposal carrying `fields` made a later undo wipe links (found in the whole-diff review).
- The hint follows every refused `ask` or `choose` with status 400 or 409, including the few refusals that are not about changes (an unreadable `plan.json`, more than 200 changes). Adding a field to every refusal for this was not worth it.
- No sixth example for `update a goal`: it is the step update with `"kind":"goal"`, and the fields list says what a goal takes.
