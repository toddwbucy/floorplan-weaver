# t31: a session withdraws its own question; overlapping questions say so

2026-12-08. Step t31, approved on the hub (q-mxeyvs7e). It comes from the morning of 2026-12-08: the session put a replacement question beside an open one and asked the owner to decline the first; the page showed two separate approvals, the wrong one was approved, and a third question was needed. The Choices column (t36) builds on this.

## Withdraw

- `propose.mjs withdraw <question id>` takes back an open question. It needs the hub's token, not the page key: approving and declining stay the page's alone.
- Like a decline, it drops the question and records nothing in the plan. Unlike one, the session is not told (it did it), and a `wait` on that question prints "Withdrawn q-… at …: … Nothing in the plan changed." The pairing keeps the withdrawal a day, in `session.json`'s `withdrawn`, for that; the ruling read answers `{ state: 'withdrawn', withdrawn }`. The note is written before the question goes (and taken back if the withdrawal fails), so a `wait` that looks in between never says Declined. Withdrawals are kept the whole day (a bound of 500 guards only against a runaway loop). A withdrawal stops when the record cannot be read, so the question stays to try again. A `wait` that saw the question open and then finds it gone with no note at all says it was declined or withdrawn, not which.
- A question that already has its ruling (left listed when the hub stopped between two writes) cannot be withdrawn: it was approved.
- `wait` cannot know which session asked, so any session can withdraw any open question. Sessions are told to withdraw only their own.

## One open question per decision

The briefing tells every paired session: to change your own open question, withdraw it and ask again; never ask a second question beside it that only works if the owner declines the first.

## Overlaps

The hub already found two open questions that change the same goal or step, as one line among a card's Conflicts. Now each such card says it first, above its details, quoting the other question's words and naming the goals or steps they share by title (the cards show no ids): approving one can change what the other does, so read them together. It is said once: the overlap leaves the card's Conflicts list. The overlap conflict carries the other question's id (`question`).

## Not in this

A choice between options as one card: the Choices column (t36).
