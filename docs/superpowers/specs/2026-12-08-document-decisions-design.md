# Decisions inside a document

Date: 2026-12-08. Step t37 under m5, approved as q-mxfddqqq. Builds on t36 (Choices, PR 14, merged).

## Why

Todd read a design note in the hub's Document column with three points in it to rule on. He read the reasoning in one place and ruled in another: in chat, or on a separate approval card that has lost the passage around it. In his words: "what if the choices I had to make on this one or at least the options what if they were things I could select in the document viewer and then submit decisions on there".

The WeaverTools Planner asked for this on his behalf (`planner-seat/hub-feedback/2026-12-08-decisions-in-the-document-viewer.md`, WeaverTools_Project). The Planner writes reports that ask Todd to rule. The first to use this is the SPU jobs, adapters and batching design note.

**Success:** Todd reads a report, picks an option in the passage that argues it, and the session that wrote it hears the pick at once, with his words. The record keeps what he saw when he picked.

**A failure even if it works:** a pick that silently covers text Todd never saw, because the document changed after it was offered. Also a second, separate decision system beside Choices, with its own rules and its own wait.

## Approaches

1. **The session offers the document's decisions, and they become choices (picked).** The author writes decision blocks into the report, then runs `propose.mjs choose --document <file>`. The hub reads the blocks and makes one choice per block, each with a `c-…` id. The command prints the ids, and the session waits on them with the `wait` it already has. The Document column draws each block as that choice's card, and so does the Choices column. A pick in either place is the same pick.
2. **The hub offers them on its own when it reads the document.** No command is needed. But the hub would write the record whenever it reads a file. The session would not learn the ids without asking. And any file dropped in the reports folder could put questions in front of Todd.
3. **A separate document-ruling record with its own `wait-doc` command.** This is the Planner's second idea. It makes two kinds of decision with two records and two waits. The Choices column would not show document decisions, and the overlap check and hearing rules would have to be built twice.

Approach 1 keeps one decision system and one wait. Only a session offers and only the page decides, as today.

## The block

A fenced block in a Markdown document, readable as plain text anywhere else:

````
```decision d1
question: May the agent batch its own requests?
options:
- yes: lift SPU PRD 8 and the one-generation rule, for the agent's own requests only
- no: keep the SPU serial, one generation at a time
- not yet: hold until the adapters exist
recommend: yes
about: g7, s27
```
````

- **`decision <id>`** opens it. The id is 1 to 32 characters of lower-case letters, digits and hyphens, unique within the document.
- **`question:`** is one line. It is required.
- **`options:`** is followed by two to four lines of `- <key>: <what choosing it means>`. Keys are distinct (ignoring case), at most 40 characters, with no colon. The key becomes the option's name and the meaning its trade-off. A `not yet` option is an option like any other, so holding a decision is a recorded pick, not silence.
- **`recommend:`** names one key. It is optional.
- **`about:`** lists goals or steps, separated by commas. It is optional. An id the plan does not have is reported to the session when it offers the block.
- Anything else in the block, or a field given twice, makes it malformed.

**Plan changes:** a document's options change nothing in the plan. A decision that needs plan changes is offered with `choose --options`, as today.

**HTML reports:** these blocks are Markdown only. HTML reports open in a sandboxed frame the hub does not draw into.

## The session's side

- **Offering:** `propose.mjs choose --document <file>`. The file is a report's file name in the project's reports folder, or `docs/<path>`, as the Document column names it. The hub reads the document and handles each block in turn, and the command prints one line per block:
  - **New:** it is offered as a choice. `Offered d1 as c-…`.
  - **Already open, block unchanged:** left as it is, and its id is printed again.
  - **Already open, block changed:** the old choice is withdrawn (recorded, as `withdraw` records) and the block is offered again. `Offered d1 again as c-…: it changed`. The session never stacks a second choice beside the first.
  - **Already settled:** left as it is, with its ruling printed. If the block has changed since the ruling, it says so and says how to ask again: give the block a new id.
  - **Malformed:** not offered, with the reason.
  - **Gone:** an open choice from this document whose block is no longer there, or is now malformed, is withdrawn (recorded) and printed as `Withdrew c-…: d1 is no longer in the document`.
- **Hearing:** the command ends by printing one `wait` line for each new id, to run in the background. `wait c-…` works as for any choice, one id each, unchanged. A pick the session was not waiting for comes with the owner's next message. The words name the document and the block: `Picked c-… at …: <question> (decision d1 in <document>)`, then the option picked, then the owner's note, verbatim, if any.
- **Withdrawing:** `withdraw c-…` takes one back, as for any choice.
- **`show`** lists open choices with their document and block, and lists each step an open choice is `about` under Waiting on you, as `your pick on c-…: <question>`.

## The page

- **In the document.** Where the block stands, the Document column draws a card in place of the code block. What it shows depends on the block's state:
  - **Offered and open:** the choice's card, the same card as in the Choices column. It has the question, each option with Pick, the recommended one marked "Recommended" but not preselected, and None of these. The note box is described below.
  - **Settled:** the ruling: what was picked (or none), by whom, when, and the note.
  - **Changed since it was offered or settled:** the card says "This passage changed after it was offered" or "Ruled against an earlier version of this passage", and gives the date it was offered or ruled. An open one has no Pick and no None of these until the session offers it again (or withdraws it). Its options are shown as they were offered.
  - **Not offered yet:** the block is shown as text, with a line saying it waits for its session to offer it.
  - **Malformed:** the block is shown as text, with a line naming what is wrong.
- **In the Choices column.** A choice from a document says "From <document title>" and has **Open in document**, which opens the document at the block. When its passage has changed, or its document or block is gone, the card says so there too and has no Pick and no None of these: the hub checks each open document choice's block against the document when it builds the page.
- **A note with a pick.** Every choice gains an optional note box, in the column and in the document. It holds Todd's own words: a reason, a condition, or with None of these, his own answer. The note is kept verbatim in the ruling and the session hears it. This also changes t36's cards: one box, optional, under the options.
- **On the plan.** A step that an open choice is `about` shows a "Your pick" chip in the Goals column. The chip selects the choice. It goes away when the choice is settled. This is not Blocked: a choice waits on Todd, as "waiting on you" does.

## The record

- **A choice from a document** also keeps `source: { document, block, digest, offered }`. These are the document's id as the Document column knows it, the block id, the sha256 of the block's text, and when it was offered. It also keeps `about` and `recommend` when the block gives them.
- **A pick's ruling** is as in t36, plus `note` (the owner's words, when given). For a document's choice it also keeps the block's digest and the whole document's sha256 at the moment of the pick, so the record shows exactly which text Todd ruled on. Rulings are never edited or removed. Changing his mind later means the author offers a new block id, and Todd rules on that.
- **Whether a block changed** is decided by its own text, not the whole document's: an edit elsewhere in the document does not mark it changed.
- **The hub checks at the pick, too.** A pick or None of these on a document's choice reads the document again, inside the record's queue. It is refused, with the reason, when the document or the block is gone or the block's text differs from what was offered, whatever the page showed. The document's sha256 recorded is that of the text the hub read at that moment.
- **A copy of what he ruled on.** Reports can be overwritten and a hash cannot show what a passage said. So each pick or None of these on a document's choice keeps a copy of the whole document as the hub read it, in the project's state folder beside the record (`decided/<ruling id>.md`), never edited or removed. The ruling names it. A document over the size the hub serves is never offered.

## Not in this

- Plan changes from a block.
- Decisions in HTML reports.
- Links from a step to the passage of a settled decision. The record has what that needs; the page can show it later.
- Several people deciding.
- A ruling that supersedes an earlier one on the same block id. The author asks again under a new id instead.

## Calls made after the builder check

These were open in the first draft; each is the writer's call, for Todd to strike on review.

- The pick-time check, the Choices column's changed state and the copy of the document (above). They close the "silent coverage" failure from both columns and make the success line true.
- An open choice whose block is gone or malformed is withdrawn when the session offers the document again. Until then its card says the passage is gone and offers no pick.
- One `wait` per id, unchanged: a document with three decisions means three background waits.
- A document under `docs/` is read from the project's folder as it stands on disk, as the Document column reads it. A session in another worktree cannot offer a document that exists only there; the command says there is no such document. Switching branches can make an offered block look changed; its card then says so, which is the truth about what the page shows.

## Left to the builder

- The parser's exact tolerance: leading spaces, `~~~` fences, blank lines inside the block.
- Where the shared card code lives, so that the Choices column and the Document column draw one card.
- The size caps for the note and the question, in line with what questions allow.
