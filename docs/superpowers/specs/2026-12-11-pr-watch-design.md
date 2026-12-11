# Open pull request cards read every minute, with CodeRabbit's verdict (step t55)

Approved as q-mxj9518j on 2026-12-11, with the owner's words: "For CodeRabbit Verdit, we just need the counts and
severities of comments; we can refer to the PR for details as well as the CR round it is currently on".

## Why

On a pull request card in Approvals, the review line went stale: the hub read GitHub every 15 minutes, so a
CodeRabbit round that ended a minute after a read waited up to 15 minutes to show. The owner watches these cards to
know when a pull request is ready to merge, and a stale card means checking GitHub by hand, which is what the hub is
there to save.

## What it does

- **Every minute while the card is open.** While a page of the project is open, each pull request card in
  Approvals is read every 60 seconds with `gh pr view` (read only). The read stops when GitHub says the pull request
  is merged or closed (the card goes then), and when no page of the project is open.
- **The card's Review line says what CodeRabbit last said,** in short, beside GitHub's own review decision:
  - its round: how many times it has reviewed this pull request ("CodeRabbit round 3");
  - the comments of its latest round, counted by severity ("2 Major, 1 Minor"), or "nothing found on c694886"
    (the latest commit) when it found nothing, or "not yet on the latest commit" when the latest commit is newer
    than its last review;
  - a link to the pull request on GitHub for the details. The card does not show the comments themselves.
- **Checks** update from the same read.
- **The 15-minute read stays** (kept by the same ruling): it finds new pull requests and keeps the strip.

## Approaches

1. **One read per card per minute while the page is open (chosen).** The hub already reads one pull request
   (`fetchPrView`, step t21). The page tells the hub it is open through its event stream, so no new endpoint is
   needed: the hub reads the cards of projects with an open stream.
2. **Read every card of every project every minute.** Simpler, but reads GitHub for pages nobody is looking at.
3. **The page asks for each card itself.** The page would need a new endpoint and a timer per card; the hub
   already holds the stream and the read.

## Decided: where the severities come from

The severities are only in CodeRabbit's line comments on the code. `gh pr view` does not return those. The hub may
run only `gh pr list`, `gh pr view` and `gh auth status` (`runGh` in `hub/lib/github.mjs`). The owner picked **A**
(c-mxjgbgyo, 2026-12-11):

- **A. Allow one more read:** `gh api repos/<owner>/<name>/pulls/<n>/comments --paginate`, GET only, the path
  checked to be exactly that shape. It gives the severity of every CodeRabbit comment. It is one more read per card
  per minute, and the list of what the hub may run grows by this one read.
- B (not picked). **No new command:** the card shows the round and the count from CodeRabbit's review summary ("Actionable
  comments posted: 3"), with no severities; the link to the pull request gives the rest.

## Left to the builder

- How the round is counted: the distinct commits CodeRabbit gave a verdict on (a review with a count, or its summary
  comment's covered commit).
- The exact words of the Review line, in the design system's type, kept short.
- The cost check: about 60 reads an hour per open card, within GitHub's limit of 5,000 an hour.
