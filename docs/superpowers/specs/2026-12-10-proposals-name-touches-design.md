# Proposals name their touches (step t46)

Goal m9, "The map shows where the work is". Approved as part of q-mxhvxrt8 on 2026-12-10.

## Why

The map can only show where a step's work is when the step says which files, folders or endpoints it changes: its
`touches`. Today nothing asks for them. A session that proposes steps without touches leaves the map blank for that
work, and the owner sees a card on Approvals with nothing lit on the map. The owner's point: if the session with the
most context forgets, every other session will too, so the tool has to ask, not a memory note.

## Goals

- A session that proposes a new step is told, at the moment it proposes, to name what the step touches.
- A step that really touches no file (a decision, a hand check, a release) can still be proposed, with a reason.
- The owner sees on the Approvals card when a step names no files, and why.

Not goals: checking that the named files exist (a step may create them), or asking for touches on an update.

## Approaches

1. **propose.mjs refuses, the card notes** (picked). `propose.mjs ask` and `choose` refuse an added step with no
   touches, unless `--no-touches "<why>"` is given. The reason travels with the question. The Approvals card shows
   "names no files" under such a step, with the reason when there is one. The server's rules for the plan do not
   change, so the page and older sessions keep working.
2. **The server refuses.** The hub would refuse any question with such a step. It is stricter, but it changes the
   plan's rules for every caller at once, and a session on an older clone would get a refusal it cannot explain.
3. **Only words.** The briefing and `ask --help` ask for touches, and nothing checks. This is what failed today.

## The design

- **The check.** In `hub/propose.mjs`, before sending `ask`, and before sending `choose` for each option's changes:
  every change `{"op":"add","kind":"step"}` needs `value.touches` as a non-empty list. Otherwise it fails, naming
  each such step, with one line on what to give: a file or folder path from the project root, or an endpoint such
  as `GET /api/orders`, and, for a step that touches no file, `--no-touches "<why>"`.
- **The reason.** `--no-touches "<why>"` (one line, at most 200 characters) is sent as `noTouches` on the question
  or choice body (`QuestionBody`, `ChoiceBody` in `hub/types.d.ts`), kept with the question, and shown on its card.
- **The card.** In `skills/floorplan/assets/ui/73-hub-approvals.js`, each added step with no touches gets a line
  under it: "Names no files" plus the reason if there is one. The page computes this from the changes, so a
  question that reached the hub another way is marked too.
- **The words.** The briefing (`hub/lib/briefing.mjs`) says in its plan paragraph that every proposed step names
  the files, folders or endpoints it changes in `touches`, so the map can show it. `CHANGE_FORMAT` in
  `hub/lib/plan.mjs` (printed by `ask --help`) describes `touches` with an example, and its "Add a step" example
  carries touches. `docs/hub.md` says the same.

## Constraints

- No new dependency, no outbound traffic, the type check stays clean, every shape named in `hub/types.d.ts`.
- `tests/hub-docs.test.mjs` keeps `docs/hub.md` in step with the code.

## Tests

- `ask` with an added step and no touches fails and names the step; with touches it is sent; with `--no-touches`
  it is sent and the reason reaches the question.
- `choose` checks each option's changes the same way.
- An update without touches is sent.
- The card shows "Names no files", with the reason, for such a step, and nothing for a step with touches.
- `ask --help` and the briefing mention touches.

## Left to the builder

The exact wording of the refusal and the card's line, and where on the card the line sits.
