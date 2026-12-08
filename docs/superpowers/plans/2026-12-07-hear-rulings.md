# The paired session hears rulings, and pull request cards: plan

Spec: `docs/superpowers/specs/2026-12-07-hear-rulings-design.md`. Steps t25 and t26 under m5. Built natively on `feat/hub-hear-rulings`, test first, with one fresh review of the whole branch at the end.

## Task 1 (t25): wait and its read

- `hub/lib/client.mjs`: `rulingLines(ruling)` and `declinedLine(declined)`, the words a session is told.
- `hub/server.mjs`: `GET /hub/api/projects/<name>/ruling?question=<id>` answers open, approved, declined or gone; 500 when the record cannot be read whole.
- `hub/propose.mjs`: `wait <id>` asks every 2 seconds (`FLOORPLAN_HUB_WAIT_EVERY`), gives up after a day (`FLOORPLAN_HUB_WAIT_LIMIT`), keeps asking while the hub is down; `ask` prints the wait command.
- Tests: `tests/hub-hear-rulings.test.mjs` (approved, declined, never open, the limit, the hub down, a decline before wait, the read).

## Task 2 (t25): rulings on the next message, in the briefing, and in the status line

- `hub/lib/pairing.mjs`: `heard` on each session; `sessionStarted` returns `since` and the declines; `collect` hands out `since` for the paired session's typed message; `noteDeclined`, `declinedOf`; `statusLine` names an unheard ruling; `recordFound` keeps an idle paired session.
- `hub/server.mjs`: `toldSince` for pair/start (appended to the briefing) and pair/collect; decline notes the question; pair/line reads the record only for the paired session.
- `hub/pair.mjs`: the prompt hook prints rulings, with or without armed items.
- `hub/lib/briefing.mjs`: says to run wait after each ask.
- Tests: `tests/hub-hear-rulings.test.mjs`, `tests/hub-pairing.test.mjs`.

## Task 3 (t26): pull request cards

- `skills/floorplan/assets/ui/73-hub-approvals.js` `mergeCard`: title `repo #n: title`, Open on GitHub first as the primary button, no Approve, the note `Merge it on GitHub: the hub only reads GitHub.`
- Tests: `tests/hub-github.test.mjs`.

## Docs

`docs/hub.md` (When you approve or decline; the wait command and the ruling read; pull request cards), `CHANGELOG.md`, `hub/types.d.ts`.
