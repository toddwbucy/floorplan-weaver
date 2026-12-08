# The paired session hears rulings, and pull request cards say which PR they are

Date: 2026-12-07. Steps t25 and t26 under m5, approved as q-mxe00lsx.

## Why

On 2026-12-07 the owner approved goal g5 on the page and nothing reached the paired Claude Code session: it learned of the approval only when the owner told it. A hook can't wake an idle session, so session pairing (2026-12-07-session-pairing-design.md) only reached a session at its start and at a typed message. The owner should never have to relay a ruling.

The same notes found that a pull request card in Approvals doesn't say which PR it is at a glance, and shows an Approve button that is always greyed out.

## t25: the paired session hears a ruling at once

Claude Code wakes a session when a command it runs in the background finishes. That is the way in.

1. **`propose.mjs wait <question id>`** blocks until the owner approves or declines that question, then prints the ruling and exits 0:
   - approved: `Approved q-… at <time>: <question>` then `The owner's words: <answer>` when they are not just "Approved", then one line per change (`Added step t25 "…" under m5`, `Updated step t3: status, note`, `Removed goal g2`).
   - declined: `Declined q-… at <time>: <question>. Nothing in the plan changed.` (without the time when the decline was not noted, as for one older than a day).
   - It asks the hub every 2 seconds through a new read, `GET /hub/api/projects/<name>/ruling?question=<id>`, with the hub's token. The answer is `{ state: 'open' }`, `{ state: 'approved', ruling }` (the ruling whose `questionId` is the id), `{ state: 'declined', declined }` (a decline in the last day, from the pairing's note below) or `{ state: 'gone' }`. Gone after being seen open is a decline too: declines record nothing in the plan, by design. When plan.json or questions.json cannot be read whole, a ruling or the open question could be there unseen: the read answers 500, never gone, and wait asks again. A bad entry beside the questions is not shown and does not make it unsure.
   - Gone on the first ask is a mistake (`There is no open question q-…`), exit 1.
   - While the hub is down or restarting, even when wait starts, it keeps asking, quietly. After 24 hours it stops with `q-… is still open after 24 hours. Run wait again to keep waiting.` and exit 0.
2. **`ask` says how to wait.** Its line becomes `Proposed as q-…. It now waits for approval on the hub page. To hear the ruling as soon as the owner makes it, run this in the background: node '<clone>/hub/propose.mjs' wait q-…`.
3. **The briefing says the same,** in the sentence about proposing: after each ask, run `wait <id>` in the background, so the session hears the ruling without the owner relaying it, then act on it (log steps, start the work).
4. **The next typed message carries rulings the session hasn't heard.** For a ruling the session wasn't waiting on (a question another session asked, or one asked before a restart, or a wait that was stopped):
   - The paired session record gets `heard` (a moment): rulings up to then have been told. A session that takes the pairing (start, resume, clear, compaction, or found running in the paired terminal) carries on from its own `heard`, or, for a new session, from the paired session's before it. Its briefing ends with `Since the planner last told this session, the owner ruled:` and what was ruled since.
   - `heard` moves only as far as the last ruling actually told, and only once the hook says it printed them: pair/start and pair/collect give `heardUpTo` with what they tell, and the hook sends it back to `pair/heard` after printing, as armed items are confirmed with their ticket. A ruling still being written, one past the length limit, one in an answer that was lost, or any while plan.json cannot be read whole, comes next time. What is told is kept short (10 change lines a ruling, then `… and N more changes`; 3,000 characters in a briefing and 6,000 with a message, less what the armed items take; the first one always goes, cut to fit, then `(N more rulings come with the owner's next message.)`), since Claude Code shows a hook's context whole only up to 10,000 characters.
   - A paired session that sat idle past the last day's list is listed again as it was, keeping its pairing and its `heard`.
   - On the paired session's typed message, collect also hands out the rulings made after `heard` and the declines after it. The hook prints them first, in its additional context: `Since the planner last told you, the owner ruled:` and one block per ruling, in the same words as `wait`. Its system message adds `The planner told this session: the owner ruled on q-…` so the owner sees it went.
   - Declines are kept for this in `session.json` as `declined: [{ id, question, at }]`, the last day's, at most 20, written when the page declines. That is the pairing's own record, not the plan's: the plan still records nothing for a decline.
   - A ruling a session already heard through `wait` may be told again with its next message. That repeat is short, and harmless.
5. **The status line** shows a ruling the session hasn't heard: `Planner: paired · the owner approved q-…` (or declined; `ruled on q-… and 2 more` when there are several; an undo is `undid an earlier ruling`), until the next typed message carries it. It reads the record only for the paired session.

Nothing new is installed: the hooks and status line `pair.mjs install` wrote already carry this. The hub still starts no program, and the new read is token-only like every other.

## t26: pull request cards say which PR they are

In `skills/floorplan/assets/ui/73-hub-approvals.js`, `mergeCard`:

- The title leads with the repo and number: `floorplan-weaver #7: The hub pairs with your own Claude Code session`. The small line above keeps `pull request · into main` and the opened date, without repeating the number.
- The disabled Approve button goes. **Open on GitHub** leads, as the primary button, then **Review on map**. The note under the buttons becomes `Merge it on GitHub: the hub only reads GitHub.`
- A card with no GitHub address (none is known) shows Review on map alone, and the same note.

## Not in this

- Ready to merge in place of "Waiting for approval", and CodeRabbit's passing check as the review: both go into the t21 design (statuses from what the hub sees).
- Waking a session that is not paired, or more than one session.

## Tests

- `wait`: approved (with words and with plain "Approved", each kind of change), declined, an id that was never open, the hub down for a while and then up, the 24-hour stop (with the limit made short for the test).
- The `ruling` read: token needed, open, approved, gone, unknown project.
- Collect: rulings and declines after `heard` handed out once and `heard` moved; a slash command or an unpaired session hands out nothing and leaves `heard`; pairing sets `heard`.
- The prompt hook prints rulings when nothing is armed, and both when both are there.
- Status line words for one and for several unheard rulings.
- `mergeCard`: title with repo and number, no Approve button, Open on GitHub first, no link when no address.
- `docs/hub.md` says how a session hears a ruling (checked by `tests/hub-docs.test.mjs`).
