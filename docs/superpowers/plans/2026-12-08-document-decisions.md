# Decisions inside a document: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A fenced `decision` block in a Markdown document becomes a choice when its session offers the document. The owner picks it in place in the Document column, or in the Choices column. A note goes with the pick. Changed passages are guarded, and the record keeps a copy of what was ruled on.

**Architecture:** One parser in `hub/lib/decisions.mjs` runs on the hub only. The page never parses a block: the hub tells it each block's state. The record's choose, pick and None of these learn about a choice's `source`. The hub reads documents for them through a small `DocReader` passed in, so `record.mjs` never learns where the reports folder is. The page's Choices card becomes one shared builder that the Document column also uses.

**Tech Stack:** Node 18+, plain JavaScript with `// @ts-check` and JSDoc, `node:test`, and `node:crypto` for sha256. Nothing to install.

**Spec:** `docs/superpowers/specs/2026-12-08-document-decisions-design.md` (approved as q-mxffw8df). It builds on `docs/superpowers/specs/2026-12-08-choices-design.md`.

## Global Constraints

- **Block syntax:**
  - It opens with `decision <id>`, the id `/^[a-z0-9-]{1,32}$/`, unique in the document.
  - `question:` is one line and required.
  - `options:` is followed by 2 to 4 lines of `- <key>: <meaning>`. A key is at most 40 characters, has no colon, and keys are distinct ignoring case.
  - `recommend:` names one key and is optional.
  - `about:` takes ids separated by commas and is optional.
  - Anything else in the block, or a field given twice, makes it malformed.
- **Option mapping:** the key becomes the option's `name`, the meaning becomes its `tradeoff`, and `changes` is `[]`. Plan changes never come from a block.
- **What a block's sha256 covers:** its digest is the sha256 of its inner lines, with `\r\n` turned into `\n` and the spaces at each line's end removed. A block counts as changed only when its own digest differs.
- **Only the page picks.** `choices/pick` and `choices/none` stay page-only. Offering uses the session's token, as `choices` does.
- **The record:**
  - Rulings are never edited or removed.
  - The copy of the document goes in `<project state>/decided/<ruling id>.md`, written atomically and never rewritten.
  - A document larger than `SERVE_CAP` (documents.mjs) is never offered.
- **Allowed changes:** no new programs, no outbound traffic, no dependencies. The supply-chain test is unchanged.
- **Docs and tests:** `docs/hub.md` names `choose --document`, the `decided/` folder and the note, and `tests/hub-docs.test.mjs` passes. Add a CHANGELOG line under Unreleased.
- **Shapes:** every new shape goes in `hub/types.d.ts`.

## Review Focus

1. **A pick from a stale page:** the document changed after the page drew it, and the hub must refuse at the pick, whatever the page showed. Task 2 has the test `a pick on a document choice whose block changed is refused, and nothing is recorded`.
2. **The same block offered twice with no change:** it must give the same id back, not a second choice. Task 2: `offering a document twice leaves unchanged blocks as they are`.
3. **A block whose fence is never closed, or that sits inside another fenced block:** it must not swallow the rest of the document or become a card. Task 1: `an unclosed decision fence is malformed, and a decision fence inside a code block is text`.
4. **A note with newlines or a very long note:** it must be kept verbatim up to the cap, and be refused past it. Task 2: `a note is kept verbatim and a note over 2000 characters is refused`.
5. **A document renamed after it was offered:** the card must say its document is gone, and Pick must be refused. Task 3: `a document choice whose document is gone shows gone and cannot be picked`.

---

### Task 1: The block parser

**Files:**
- Create: `hub/lib/decisions.mjs`
- Modify: `hub/types.d.ts` (add `DecisionBlock` and `DecisionProblem`)
- Test: `tests/hub-decisions.test.mjs` (new)

**Interfaces:**
- Produces:
  - `parseDecisions(markdown: string) -> { blocks: DecisionBlock[], bad: DecisionProblem[] }`
  - `DecisionBlock = { id: string, question: string, options: { key: string, meaning: string }[], recommend: string | null, about: string[], digest: string }`
  - `DecisionProblem = { id: string | null, line: number, problem: string }`, where `line` counts from 1
  - `blockDigest(lines: string[]) -> string` (hex sha256)
  - `MAX_NOTE = 2000`

- [ ] **Step 1: Write the failing tests.** The file gets these tests:
  - `a decision block is read`: the design's example block (three options, `recommend: yes`, `about: g7, s27`) gives one block with id `d1`, options `[{key:'yes',…},{key:'no',…},{key:'not yet',…}]`, recommend `'yes'`, about `['g7','s27']`, and a 64-hex digest.
  - `a block that differs only in line endings and trailing spaces has the same digest`
  - `a block missing its question, with one option, with five options, with a repeated key, a recommend naming no key, an unknown field, a field given twice, or a bad id is malformed, each with its own reason`: one sub-case per item. Each gives `blocks: []`, `bad[0].problem` matching its reason, and `bad[0].line` at the fence.
  - `two blocks with the same id are both malformed`
  - `an unclosed decision fence is malformed, and a decision fence inside a code block is text`: a "```js" fence holding "```decision d9" lines gives no block and no problem.
  - `~~~decision fences and indented fences up to three spaces are read`

- [ ] **Step 2: Run them and watch them fail.** Run `node --test tests/hub-decisions.test.mjs`. Expected: FAIL, because the module is not found.

- [ ] **Step 3: Implement `parseDecisions` and `blockDigest`.** Walk the lines and track the fence the walk is in, so that only a fence opened at the top level with the info string `decision <id>` counts. A block's inner lines run to the matching closing fence; with none, the block is malformed and the walk ends. Use `createHash('sha256')` from `node:crypto`.

- [ ] **Step 4: Run them and watch them pass.** Run `node --test tests/hub-decisions.test.mjs`. Expected: all pass.

- [ ] **Step 5: Commit** with the subject `code: document decisions: the block parser`.

### Task 2: The record: offering a document, guarded picks, notes and the copy

**Files:**
- Modify: `hub/lib/record.mjs` (`choose` is unchanged; add `offerDocument`; `pick` and `noneOfThese` take `note` and `docs`; `withdrawChoice` is unchanged)
- Modify: `hub/types.d.ts` (`Choice.source?`, `Choice.about?`, `Choice.recommend?`, `ChoiceRecord.source?`, `Ruling.note?`, `DocReader`, `OfferLine`, `OfferResult`)
- Test: `tests/hub-document-decisions.test.mjs` (new)

**Interfaces:**
- Consumes: `parseDecisions` and `blockDigest` from Task 1.
- Produces:
  - `DocReader = { read(id: string): { text: string, title: string } | null }`. It answers null when the document is gone, or is larger than SERVE_CAP.
  - `Choice.source = { document: string, block: string, digest: string, offered: Moment }`
  - `offerDocument(name, { document: unknown, by?: unknown }, docs: DocReader, env) -> Promise<OfferResult>`
  - `OfferResult = { ok: true, title: string, lines: OfferLine[] } | { ok: false, status?: number, problems: string[] }`
  - `OfferLine = { block: string | null, outcome: 'offered' | 'again' | 'open' | 'settled' | 'settled-changed' | 'malformed' | 'withdrawn', id?: string, ruling?: string, problem?: string }`
  - `pick(name, { id, option, note? }, env, docs?: DocReader)` and `noneOfThese(name, { id, note? }, env, docs?: DocReader)`
  - `ChoiceRecord.source = { document: string, block: string, digest: string, docDigest: string, copy: string }`, where `copy` is the copy's path relative to the project state folder, `decided/<ruling id>.md`
  - `Ruling.note?: string`
  - `blockState(choice: Choice, docs: DocReader) -> 'same' | 'changed' | 'gone'`, exported for Task 3

- [ ] **Step 1: Write the failing tests** in the new file, against a temporary state folder, with a `DocReader` stub over a Map:
  - `offering a document makes one choice per block, with its source, about and recommend`: two blocks give two `offered` lines with `c-` ids. Each choice has `source.document`, `source.block`, `source.digest` and `options[i].changes` deep-equal to `[]`.
  - `offering a document twice leaves unchanged blocks as they are`: the second offer gives `open` lines with the same ids, and choices.json still has 2 entries.
  - `a changed open block is offered again and the old choice withdrawn; a block gone or now malformed is withdrawn`: the outcomes are `again` (a new id), `withdrawn` and `withdrawn`. choices.json then holds only the new one.
  - `a settled block is left; a settled block that changed says how to ask again`: the outcomes are `settled` and `settled-changed`, and the problem says to give the block a new id.
  - `a malformed block is not offered and says why`
  - `a document that is not there, or too large, is refused`: `ok: false`, with "no such document".
  - `an about naming no goal or step is told, not refused`: the line's `problem` names the id, and the choice is still offered.
  - `a pick on a document choice whose block changed is refused, and nothing is recorded`: the stub text changes after the offer. pick and noneOfThese both give `ok: false` with "changed", plan.json has no new ruling, and choices.json still has the choice.
  - `a pick on a document choice whose document is gone is refused`
  - `a pick on a document choice keeps the digests and a copy of the document`: the ruling's `choice.source` has `docDigest` (the sha256 of the stub text) and `copy: 'decided/<ruling id>.md'`, and that file's text equals the stub text.
  - `a note is kept verbatim and a note over 2000 characters is refused`: a note with a newline is kept in `ruling.note` exactly. A 2001-character note gives `ok: false` with `status: 400`. A non-string note gives a 400.
  - `a choice made with --options takes a note too, and has no source or copy`

- [ ] **Step 2: Run them and watch them fail.** Run `node --test tests/hub-document-decisions.test.mjs`. Expected: FAIL, because `offerDocument` is not exported.

- [ ] **Step 3: Implement the record changes.**
  - `offerDocument` runs inside `queued`.
  - It reads the document once through `docs.read`, then decides each block's outcome from choices.json and the plan's rulings, matched by `source.document` and `source.block`.
  - Withdrawing writes as `withdrawChoice` does: `dropLeftApprovals`, then the choice is removed.
  - In `pick` and `noneOfThese`, for a choice with `source`, call `docs.read`, then `parseDecisions`. Refuse with `This passage changed after it was offered: the session offers it again.` or `Its document or passage is gone.` before anything is written.
  - The copy is written before `settle` writes the ruling. A copy with no ruling, left by a hub that stopped, is harmless and is overwritten by the next try, because the ruling id is new each time.
  - A missing `docs` for a choice with `source` gives a refusal, never a pass.

- [ ] **Step 4: Run them and watch them pass**, then run the whole suite. Run `node --test tests/hub-document-decisions.test.mjs tests/hub-choices.test.mjs`, then `npm test`. Expected: all pass.

- [ ] **Step 5: Commit** with the subject `code: document decisions: the record`.

### Task 3: The hub and the session: routes, words, the document's decisions and the cards' state

**Files:**
- Modify: `hub/server.mjs`:
  - a `docReader(name)` built on `resolveDocument` and `readDocument`;
  - `choices` with `{ document }` runs `offerDocument`;
  - `choices/pick` and `choices/none` pass `note` and the reader;
  - `documents/<id>` answers `decisions`.
- Modify: `hub/lib/computed.mjs` (`ChoiceCard.source?: { document, block, title, state: 'same' | 'changed' | 'gone' }`; it takes a `docs` reader from its caller)
- Modify: `hub/propose.mjs` (`choose --document <file>`, exclusive with `--options` and `--options-file`; `--about` is not added)
- Modify: `hub/lib/client.mjs`:
  - `rulingLines` adds ` (decision <block> in <title>)` and a line `The owner's note: <note>`;
  - `planSummary` lists the document and block, and adds `your pick on c-…: <question>` lines under Waiting on you for steps in an open choice's `about`.
- Modify: `hub/lib/briefing.mjs` (one sentence on `choose --document`)
- Modify: `hub/types.d.ts` (`DocDecisionView`, the `decisions` field on the one-document answer, `PickBody.note?`)
- Test: `tests/hub-document-decisions.test.mjs` (route and command tests appended) and `tests/hub-hear-rulings.test.mjs` (briefing words)

**Interfaces:**
- Consumes: `offerDocument`, `pick`, `noneOfThese` and `blockState` from Task 2, and `parseDecisions` from Task 1.
- Produces:
  - `DocDecisionView = { block: string, state: 'open' | 'changed' | 'settled' | 'ruled-earlier' | 'not-offered' | 'malformed', choiceId?: string, ruling?: { id: string, answer: string, by: string, at: Moment, note?: string }, offered?: Moment, problem?: string }`. The one-document answer is `{ title, markdown, decisions: DocDecisionView[] }`.
  - `propose.mjs choose --document <file>` prints, one line per OfferLine:
    - `Offered d1 as c-…`
    - `Offered d1 again as c-…: it changed`
    - `d1 is open as c-…`
    - `d1 was settled in r-…`
    - `d1 was settled in r-…, and has changed since: to ask again, give it a new id`
    - `d1 is not offered: <problem>`
    - `Withdrew c-…: d1 is no longer in the document`

    Then, for each new id: `To hear the pick as soon as the owner makes it, run this in the background: node '<path>' wait c-…`.

- [ ] **Step 1: Write the failing tests**, appended to the files above:
  - `choose --document offers a report's blocks and prints a wait line for each`: a project whose reports folder holds a report with two blocks gives the two `Offered` lines and two `wait c-` lines.
  - `choose --document with --options is refused`
  - `the one-document answer names each block's state`: one open, one malformed, one not offered.
  - `a document choice whose document is gone shows gone and cannot be picked`: the report is renamed. The payload card's `source.state` is `'gone'`, and POST `choices/pick` gives 400 or 409 with "gone".
  - `wait prints the document and the note`: after a page pick with `note: 'Only for the agent.'`, the wait output has `(decision d1 in <title>)` and `The owner's note: Only for the agent.`
  - `show lists a document choice under Waiting on you on the steps it is about`
  - `the briefing names choose --document`

- [ ] **Step 2: Run them and watch them fail.** Run `node --test tests/hub-document-decisions.test.mjs tests/hub-hear-rulings.test.mjs`. Expected: the new tests fail.

- [ ] **Step 3: Implement the routes, the reader, the payload state, the command and the words.**
  - The reader reads with the project's own `{ reportsDir, root }`. It answers null for an id `resolveDocument` refuses, or a document over SERVE_CAP.
  - The title comes from `openMarkdown`.
  - `computeProject` asks the reader only for documents that open choices name.

- [ ] **Step 4: Run them and watch them pass**, then run the whole suite and the type check: `npm test`, then `npx --yes -p typescript@5.9.3 -p @types/node@18.19.130 -c 'tsc -p hub/jsconfig.json --typeRoots "$(dirname "$(command -v tsc)")/../@types"'`. Expected: all pass, and the type check prints nothing.

- [ ] **Step 5: Commit** with the subject `code: document decisions: the routes and the session's words`.

### Task 4: The page: one card in both columns, the note box, the chip

**Files:**
- Modify: `skills/floorplan/assets/ui/78-hub-choices.js`:
  - the card builder becomes `H.lib.choiceCard(card: ChoiceCard, { inDocument?: boolean }) -> HTMLElement`;
  - a note box (a textarea, max 2000, sent as `note`);
  - "Recommended" on the recommended option;
  - "From <title>" and **Open in document**;
  - no Pick and no None of these when `source.state` is not `'same'`, with "This passage changed after it was offered" or "Its document or passage is gone".
- Modify: `skills/floorplan/assets/ui/76-hub-documents.js`:
  - `renderMarkdown(src, decisions)` draws a `decision <id>` fence by its view: `open` gives `H.lib.choiceCard` for the payload's card with that id; `settled` and `ruled-earlier` give a ruling card (`ruled-earlier` with "Ruled against an earlier version of this passage" and the date); `changed` gives the card with the changed line; `not-offered` and `malformed` give the `pre` text plus a `hub-note` line;
  - it exposes `H.lib.openDocument(id: string, block?: string)`, which opens the document and scrolls to the block.
- Modify: `skills/floorplan/assets/ui/72-hub-goalrow.js` (`stepChips` adds `Your pick` for a step in an open choice's `about`; the chip selects that choice)
- Modify: `hub/types.d.ts` (`HubLib.choiceCard?`, `HubLib.openDocument?`)
- Test: `tests/hub-document-decisions-page.test.mjs` (new)

**Interfaces:**
- Consumes: `ChoiceCard.source` and `Choice.recommend` and `about` (Task 3's payload), and `DocDecisionView` (Task 3's one-document answer).

- [ ] **Step 1: Write the failing tests** with `loadUi`, as `tests/hub-choices-page.test.mjs` does:
  - `a document's open decision is drawn as the choice's card in place, with Pick`
  - `a settled decision shows its ruling, and one ruled against an earlier version says so`
  - `a changed or gone document choice has no Pick and no None of these, in both columns`
  - `a not-offered or malformed block stays text with its note`
  - `a pick sends the note`: the `choices/pick` body has `note` equal to the box's text.
  - `the recommended option says Recommended and is not preselected`
  - `Open in document opens the document at the block`
  - `a step in an open choice's about shows Your pick`
  - `the note box keeps its text across a payload redraw`

- [ ] **Step 2: Run them and watch them fail.** Run `node --test tests/hub-document-decisions-page.test.mjs`. Expected: FAIL.

- [ ] **Step 3: Implement the page changes.** Everything is built with `make()` (textContent). No innerHTML from block or note text. The card's state stays per choice id, so the same choice drawn in both columns shares its confirm and its note.

- [ ] **Step 4: Run them and watch them pass**, then run the whole suite and the type check. Run `npm test` and the type check command. Expected: all pass, and the type check prints nothing.

- [ ] **Step 5: Commit** with the subject `code: document decisions: the page`.

### Task 5: Docs

- [ ] **Step 1: Update `docs/hub.md`.**
  - Add the block, `choose --document`, the note and `decided/` under "Where the record lives".
  - Add the "Your pick" chip.
  - Update CHANGELOG with one line under Unreleased.
  - Run `node --test tests/hub-docs.test.mjs`. Expected: pass.
- [ ] **Step 2: Commit** with the subject `docs: document decisions: the guide`.
