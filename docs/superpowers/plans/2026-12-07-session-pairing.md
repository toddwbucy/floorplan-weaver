# Session Pairing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pair the owner's own terminal Claude Code session with each hub project. He stages things from the planner, sends them with his next typed message, and every session is briefed from the plan. The hub's chat column and everything behind it are retired.

**Architecture:** One new command, `hub/pair.mjs`, installs two hooks (SessionStart, UserPromptSubmit) and a status line into `~/.claude/settings.json`, and is what those entries run. Each run finds the project from its folder (shared code moved out of `propose.mjs` into `hub/lib/client.mjs`) and calls the running hub with its token. The hub keeps the paired session and the staging tray in two files in the project's record folder (`hub/lib/pairing.mjs`). Writing either file refreshes open pages through the existing folder watch. The page's chat column (`77-hub-chat.js`) is replaced by the tray (`77-hub-tray.js`) in the same `session` slot. Any hub element that names a goal, step, card, PR or passage can be right-clicked to stage it.

**Tech Stack:** Node 18+ built-ins only, `node:test`, plain JavaScript with `// @ts-check` and JSDoc, shapes in `hub/types.d.ts`.

**Spec:** `docs/superpowers/specs/2026-12-07-session-pairing-design.md`

## Global Constraints

- No dependencies, no lockfile; Node 18+.
- The hub listens on `127.0.0.1` only; nothing goes out but read-only `gh`. After this change the hub starts **no** `claude` and no terminal program.
- The record stays in the state folder (`stateDir()`); nothing is written into a project's repository. `pair.mjs` writes only `~/.claude/settings.json` (or `$CLAUDE_CONFIG_DIR/settings.json`) and its copy `settings.json.before-hub`.
- **Only the page arms items:** every `staged/*` and `pair/pick` write is `page: true`. The hooks hold the hub's token, like `propose.mjs`.
- Hooks never break Claude Code. On any failure (no hub, not a project, bad input, slow hub) they print nothing and exit 0, giving up on the hub after **2000 ms**. Their settings entries carry `"timeout": 5`.
- Each hub file starts with `// @ts-check`, every exported function has `@returns` or `@type`, and every shape is named in `hub/types.d.ts` (`tests/types.test.mjs`).
- `docs/hub.md` matches the code (`tests/hub-docs.test.mjs`). The words on the page are plain, follow the design system, and keep the large type.
- Rulings are never edited or removed. Old `assistant` rulings stay in `plan.json` and still render.
- Commit subjects use the fork's prefix: `code: session pairing: …`, `docs: session pairing: …`.

## Review Focus

1. **A settings file with other hooks on the same events.** The owner's own SessionStart or UserPromptSubmit hooks must survive install and remove byte-for-byte in meaning. Install appends its own matcher group and never merges into or reorders other groups. → Task 4, `install keeps other hooks on the same event`.
2. **Two hub clones or an old install path.** `remove` must take out only entries whose command runs *this* clone's `pair.mjs`, and `install` run twice must not add duplicates. → Task 4, `install twice adds nothing; remove leaves another clone's entries`.
3. **The hub restarting between collect and confirm.** Pending items must survive a restart and go with the next message, never be lost. → Task 2, `a pending collect survives a reload and is collected again`.
4. **A staged label with quotes, newlines or a very long passage.** The reference must stay one line, at most 400 characters, and the label can't break out of its brackets. → Task 2, `stage normalises labels to one line and caps the reference`.
5. **A session folder that is a link, or a subfolder of two nested projects.** Matching uses real paths and the deepest root. → Task 1, `findProject resolves links and picks the deepest root`.

---

### Task 1: Shared client code (`hub/lib/client.mjs`)

Move the project finder, the hub caller and the plan summary out of `propose.mjs`, so `pair.mjs` and the briefing reuse them.

**Files:**
- Create: `hub/lib/client.mjs`
- Modify: `hub/propose.mjs` (import from it; behaviour unchanged)
- Test: `tests/hub-client.test.mjs` (new); `tests/hub-propose.test.mjs` stays green unchanged

**Interfaces:**
- Produces:
  - `findProject(dir: string, env?: Env): string | null`: today's `findProject` body, taking the folder as a parameter.
  - `readHubFile(env?: Env): ServerFile | null`: null when the file is missing or lacks `url` or `token`. It never exits.
  - `callHub(s: ServerFile, method: 'GET'|'POST', apiPath: string, body?: object, { timeout?: number }?): Promise<{ ok: boolean, status: number, data: unknown } | null>`: null when the hub does not answer or the timeout passes (AbortController).
  - `planSummary(p: Payload): string[]`: today's `show()` lines, verbatim.
- `propose.mjs` keeps its own `fail` wording by turning a null from these into today's messages.

- [ ] **Step 1: Write failing tests** in `tests/hub-client.test.mjs`:
  - `findProject resolves links and picks the deepest root`: projects `outer` (root A) and `inner` (root A/sub). A link L → A/sub/x. `findProject(L)` is `'inner'`, `findProject(A)` is `'outer'`, and `findProject(os.tmpdir())` is `null`.
  - `readHubFile is null without a server file`.
  - `callHub gives null when nothing listens`: port 1, `timeout: 200`.
  - `planSummary prints goals, steps and approvals as show does`: compare with the existing `propose.mjs show` expectation fixture in `tests/hub-propose.test.mjs`.
- [ ] **Step 2: Run** `node --test tests/hub-client.test.mjs`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `hub/lib/client.mjs`, and switch `propose.mjs` to it.
- [ ] **Step 4: Run** `node --test tests/hub-client.test.mjs tests/hub-propose.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `code: session pairing: the hub client shared by propose and pair`.

---

### Task 2: The pairing record (`hub/lib/pairing.mjs`)

Pure rules plus the two files: `session.json` (the paired session, recent sessions, the hand pick) and `staged.json` (the tray, armed refs, a pending collect).

**Files:**
- Create: `hub/lib/pairing.mjs`
- Modify: `hub/types.d.ts` (new shapes below)
- Test: `tests/hub-pairing.test.mjs` (new)

**Interfaces:**
- Shapes (`hub/types.d.ts`):
  - `SessionSeen { id: string; pid: number | null; started: Moment; source: 'startup'|'resume'|'clear'|'compact'; lastPrompt: Moment | null; remoteId: string | null }`
  - `SessionFile { paired: SessionSeen | null; picked: boolean; recent: SessionSeen[] }`: `recent` holds the last day of sessions, newest first, at most 10.
  - `StagedKind = 'goal'|'step'|'card'|'pr'|'passage'|'file'`
  - `StagedItem { ref: string; kind: StagedKind; id: string; label: string; staged: Moment; sent: Moment | null; sentWith: string | null }`
  - `StagedFile { items: StagedItem[]; armed: string[]; pending: { ticket: string; refs: string[]; at: Moment } | null }`
  - `PairingView { paired: SessionSeen | null; recent: SessionSeen[]; items: StagedItem[]; armed: string[] }`
- Produces (each disk function serialised per project with its own queue, writes through `writeJsonAtomic`, all take `env` last):
  - `refOf(item: { kind, id, label }): string | null`: the reference text, the same strings as today's `chipText` for goal, step, card, pr and passage, plus `file` → `[file <path>]`. Labels are one line, at most 200 characters; the whole ref is at most 400; `null` when it can't fit.
  - `readPairing(name): PairingView`: missing files read as empty.
  - `sessionStarted(name, { id, source, pid, remoteId? , now? }): Promise<void>`: the rules:
    - `startup` or `resume` → paired, `picked = false`.
    - `clear` or `compact` → paired only when `pid !== null && pid === paired.pid`, or there is no paired session.
    - Always added to `recent`.
  - `pick(name, { id }): Promise<WriteResult>`: the id must be in `recent`; sets paired, `picked = true`.
  - `stage(name, { kind, id, label }): Promise<WriteResult>`: no duplicate refs (staging again does nothing); at most 100 items.
  - `unstage(name, { ref })`, `send(name, { refs })` (armed = refs that are in items), `cancel(name)` (armed = []), `clearSent(name)` (drops items with `sent` and not armed): each `Promise<WriteResult>`.
  - `collect(name, { id, pid, prompt, now? }): Promise<{ items: string[], ticket: string | null }>`:
    - Any session in `recent` gets its `lastPrompt` set (it is alive), and items still go only to the paired one.
    - Nothing unless the session is the paired one and `isTyped(prompt)`.
    - Otherwise returns the pending refs if a pending exists, else the armed refs.
    - Writes `pending` with a fresh ticket (`crypto.randomUUID()`) and records `lastPrompt`.
  - `confirm(name, { ticket, prompt, now? }): Promise<WriteResult>`: the ticket must match the pending. It marks those items `sent = now`, `sentWith = the first 60 characters of the prompt on one line`, removes them from `armed`, and clears `pending`.
  - `isTyped(prompt: string): boolean`:
    - false when the trimmed prompt starts with `<`;
    - false when its first word is one of `/clear /compact /exit /quit /resume /rewind /model /effort /fast /config /login /logout /plugin /status /cost /context /help`;
    - otherwise true.

- [ ] **Step 1: Write failing tests** in `tests/hub-pairing.test.mjs`, using a temp `FLOORPLAN_HUB_STATE` with one project:
  - `a new start pairs and a later start takes over`: start A, then start B. `paired.id === 'B'`, and `recent` has both, B first.
  - `clear from the paired terminal moves the pairing, from another does not`: start A with pid 10. Clear C with pid 10 → paired C. Compact D with pid 99 → paired is still C. D is in recent.
  - `a hand pick sticks until a new start`: pick A → `picked === true`. Compact (other pid) → unchanged. Startup E → paired E, `picked === false`.
  - `pick refuses a session not seen`: `ok === false`.
  - `stage normalises labels to one line and caps the reference`:
    - a label with `"`, a newline and 500 characters gives one line, `ref.length <= 400`, and has no newline;
    - staging the same item twice leaves one item;
    - a passage whose path leaves no room gives `ok === false`.
  - `only armed items are collected, once`: stage 3, send 2. Collect from the paired session with `'why is this stuck?'` → 2 refs and a ticket. Confirm → both `sent`, `armed` empty, and the third item unsent. Collect again → `[]`, ticket null.
  - `another session, a notice or a built-in collects nothing`:
    - collect from a non-paired id → `[]`;
    - prompt `'<task-notification>…'` → `[]`;
    - prompt `'/compact keep the plan'` → `[]`;
    - prompt `'/review-pr 4'` → collects.
  - `a pending collect survives a reload and is collected again`: collect without confirm. Re-import the module (fresh process state; read from disk). Collect again → the same refs and a new ticket. Confirm with the old ticket → `ok === false`.
  - `clearSent drops sent items but keeps armed ones`.
- [ ] **Step 2: Run** `node --test tests/hub-pairing.test.mjs`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `hub/lib/pairing.mjs` and the types.
- [ ] **Step 4: Run** `node --test tests/hub-pairing.test.mjs tests/types.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `code: session pairing: the paired session and the staging tray in the record`.

---

### Task 3: The hub's endpoints and the briefing

**Files:**
- Create: `hub/lib/briefing.mjs`
- Modify: `hub/server.mjs` (WRITES entries, payload), `hub/lib/computed.mjs` (payload gains `pairing`), `hub/types.d.ts` (Payload, bodies)
- Test: `tests/hub-pairing-server.test.mjs` (new, with `withHub` from `tests/hub-helpers.mjs`)

**Interfaces:**
- Consumes: Task 2's functions; Task 1's `planSummary`.
- Produces:
  - `briefing(p: Payload, clone: string): string` in `hub/lib/briefing.mjs`:
    - The instruction lines of today's `engines.mjs` `instructions(clone)`, reworded for a session the owner runs in his terminal. Drop "the hub's session"; keep the propose, status, show, query, reference and passage lines, and the map-drawing line naming `${clone}/skills/floorplan/SKILL.md`.
    - Then `"Where the plan stands now:"` and `planSummary(p)`.
    - Then `"Things the owner attaches from the planner arrive as \"From the planner, the owner attached:\" followed by one reference per line."`.
    - Capped at **6000** characters. When cut, it ends with `"… (more: node <clone>/hub/propose.mjs show)"`.
  - WRITES (path `/hub/api/projects/<name>/<action>`):

    | action | who | body | answer |
    |---|---|---|---|
    | `pair/start` | token | `{ sessionId, source, pid, remoteId? }` | `{ ok, briefing }` |
    | `pair/collect` | token | `{ sessionId, pid, prompt }` | `{ ok, items, ticket }` |
    | `pair/confirm` | token | `{ ticket, prompt }` | `{ ok }` |
    | `pair/line` | token | `{ sessionId, remoteId? }` | `{ ok, line }` |
    | `pair/pick` | page | `{ sessionId }` | `{ ok }` |
    | `staged/add` | page | `{ kind, id, label }` | `{ ok, ref }` |
    | `staged/remove` | page | `{ ref }` | `{ ok }` |
    | `staged/send` | page | `{ refs }` | `{ ok }` |
    | `staged/cancel` | page | `{}` | `{ ok }` |
    | `staged/clear` | page | `{}` | `{ ok }` |

  - `pair/line` answers `"Planner: N item(s) go with your next message"` when armed is non-empty, else `"Planner: paired"`. It writes only when `remoteId` is new for that session, so a 5-second status line doesn't refresh pages.
  - `Payload.pairing: PairingView`, filled in `computeProject` from `readPairing`.

- [ ] **Step 1: Write failing tests** in `tests/hub-pairing-server.test.mjs`:
  - `staged writes need the page key`: `staged/add` with the token only → 403 with `"Only the hub's own page can do this."`. With `page: true` → 200 and a `ref`.
  - `pair/start pairs and returns the briefing`:
    - the briefing contains `propose.mjs` and `Where the plan stands now:`, and is ≤ 6000 characters;
    - the payload's `pairing.paired.id` is the session id.
  - `the full round: stage, send, collect, confirm`: page adds 2 and sends 1. Collect gives that one ref. Confirm gives ok. The payload shows it `sent`, with `sentWith` set.
  - `pair/line counts armed items`: after send 2 → `"Planner: 2 items go with your next message"`. After confirm → `"Planner: paired"`.
  - `a long plan's briefing is cut with the show pointer`: 300 steps → ends with `propose.mjs show)`.
- [ ] **Step 2: Run** `node --test tests/hub-pairing-server.test.mjs`. Expected: FAIL (404 on the new actions).
- [ ] **Step 3: Implement** `briefing.mjs`, the WRITES entries (the action regex already allows `a/b`), and `payload.pairing`.
- [ ] **Step 4: Run** `node --test tests/hub-pairing-server.test.mjs tests/hub-server.test.mjs tests/types.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `code: session pairing: the hub's pairing and tray endpoints and the briefing`.

---

### Task 4: `hub/pair.mjs`: install, remove, status, the hooks and the status line

**Files:**
- Create: `hub/pair.mjs`
- Test: `tests/hub-pair-command.test.mjs` (new; every run sets `CLAUDE_CONFIG_DIR` and `FLOORPLAN_HUB_STATE` to temp folders, and never touches `~/.claude`)

**Interfaces:**
- Consumes: Task 1 (`findProject`, `readHubFile`, `callHub`), Task 3's endpoints.
- Commands:
  - `install`: adds three entries:
    - `hooks.SessionStart`: a new matcher group `{ hooks: [{ type: 'command', command: CMD + ' hook session-start', timeout: 5 }] }`;
    - `hooks.UserPromptSubmit`: the same shape with `hook prompt`;
    - `statusLine: { type: 'command', command: CMD + ' statusline', refreshInterval: 5 }`, only when `statusLine` is absent.
    - `CMD` is `node "<clone>/hub/pair.mjs"` with `<clone>` resolved, inside double quotes.
    - Before writing, it copies the file to `settings.json.before-hub`, then writes with `writeJsonAtomic`. It refuses (exit 1, file untouched) when the file does not parse.
    - It warns when `enabledPlugins` has a `floorplan@…` key set to true: `"A Floorplan plugin is switched on in Claude Code. Uninstall it (claude plugin uninstall <name>), or it may draw maps where the hub does not look."`.
    - Running it again adds nothing.
  - `remove`: deletes every hook entry whose `command` contains `"<this clone>/hub/pair.mjs"`, drops matcher groups left empty and event keys left empty, and drops `statusLine` only if its command is this clone's. Nothing else changes.
  - `status`: prints whether each of the three entries is installed, whether the hub is running, the project for the current folder, and the plugin warning if needed.
  - `hook session-start` and `hook prompt`: read the hook's JSON from stdin (`session_id`, `cwd`, `source`, `prompt`). Find the project from `cwd`. Call the hub with a 2000 ms timeout. Print:
    - session-start: `{ "hookSpecificOutput": { "hookEventName": "SessionStart", "additionalContext": <briefing> } }`;
    - prompt, when items came back:
      - first print `{ "hookSpecificOutput": { "hookEventName": "UserPromptSubmit", "additionalContext": "From the planner, the owner attached:\n" + items.join("\n") }, "systemMessage": "Sent with this message from the planner: " + <short names> }`;
      - then flush stdout;
      - then call `pair/confirm`.
    - Otherwise nothing. Always exit 0.
  - `statusline`: reads stdin (`session_id`, `workspace.current_dir` or `cwd`), calls `pair/line` with a 1000 ms timeout, and prints the line. It prints nothing outside a project or with no hub.
- Produces: `terminalPid(): number | null`. On Linux it walks `/proc/<pid>/stat` parents from `process.ppid` until `/proc/<pid>/comm` is `claude` (at most 10 steps). It is null elsewhere or when not found.
- The Remote Control id: `process.env.CLAUDE_CODE_BRIDGE_SESSION_ID` when set, sent as `remoteId` by the hook and the status line.

- [ ] **Step 1: Write failing tests** in `tests/hub-pair-command.test.mjs`:
  - `install adds the three entries and a copy`: the settings file starts as `{ "model": "opus" }`. After install, it has the two hook commands and `statusLine.refreshInterval === 5`, `model` is still `"opus"`, and `settings.json.before-hub` equals the original.
  - `install keeps other hooks on the same event`: start with the owner's own SessionStart group `{ matcher: 'startup', hooks: [{ type: 'command', command: 'echo hi' }] }`. After install it is still the first group, unchanged. After remove, the file deep-equals the original.
  - `install twice adds nothing; remove leaves another clone's entries`: a pre-existing entry `node "/elsewhere/hub/pair.mjs" hook prompt` survives remove.
  - `install refuses a file that does not parse`: exit 1, and the bytes are unchanged.
  - `a status line already set is left alone`: install keeps `statusLine.command === 'my-line'` and prints how to add the planner's line.
  - `hooks print nothing and exit 0 with the hub down, outside a project, and on bad input`: three runs, each with stdout `''` and exit 0.
  - `the plugin warning shows`: with `enabledPlugins: { "floorplan@floorplan": true }`, install's output contains `Uninstall it`.
  - `hook round trip`: with `withHub`, a project rooted at a temp folder, and the page arming one item:
    - `hook session-start` prints JSON whose `additionalContext` contains `Where the plan stands now:`;
    - `hook prompt` with `prompt: 'look at this'` prints the attached ref and a `systemMessage`;
    - the payload then shows it sent.
- [ ] **Step 2: Run** `node --test tests/hub-pair-command.test.mjs`. Expected: FAIL (no such file).
- [ ] **Step 3: Implement** `hub/pair.mjs`, starting with `#!/usr/bin/env node` and `// @ts-check`.
- [ ] **Step 4: Run** `node --test tests/hub-pair-command.test.mjs tests/types.test.mjs tests/supply-chain.test.mjs`. Expected: PASS. If supply-chain names hub files that read `/proc` or `~/.claude`, update its expectations and say why in the commit body.
- [ ] **Step 5: Hand check** against the real Claude Code. Install into a scratch `CLAUDE_CONFIG_DIR` and start `claude` in a hub project's folder. Check:
  - the briefing is in context ("what does the hub say about this project?");
  - the status line shows;
  - `/clear` keeps the pairing.

  Arming needs the page, so the item round trip is checked by hand in Task 5. Record the results in the commit body. If the documented field names differ from what Claude Code sends (`source`, `prompt`, `refreshInterval`, `CLAUDE_CODE_BRIDGE_SESSION_ID`), fix them here.
- [ ] **Step 6: Commit** `code: session pairing: pair.mjs installs the hooks and the status line and runs them`.

---

### Task 5: The tray on the page, and Stage for Claude Code

**Files:**
- Create: `skills/floorplan/assets/ui/77-hub-tray.js` (fills `slots.session`)
- Modify:
  - `skills/floorplan/assets/viewer.html`: add `addMenuItem(build)` to `window.Floorplan`. `itemMenu(id)` appends, before the `'-'`, each non-null `build(real, info(real))`.
  - `skills/floorplan/assets/ui/72-hub-goalrow.js`, `74-hub-goals.js`, `75-hub-strip.js`, `73-hub-approvals.js`, `76-hub-documents.js`: each element that names an item gets `data-hub-kind`, `data-hub-id` and `data-hub-label`. In documents, "Add to message" becomes "Stage for Claude Code".
  - `skills/floorplan/assets/ui/71-hub-layout.js`: `NAMES.session = 'Claude Code'` stays. The empty text becomes `'Things you stage for Claude Code wait here.'`. Column widths are unchanged (the file column design reshapes them).
  - `hub/types.d.ts`: the `HubLib` gains `refOf`, which replaces `chipText`.
- Test: `tests/hub-page.test.mjs` (extend, with `loadUi`)

**Interfaces:**
- Consumes: `payload.pairing` (Task 3); writes `staged/*` and `pair/pick` with the page key, via the existing page post helper in `70-hub.js`.
- Produces:
  - `L.refOf(sel)`: the same rules as Task 2's `refOf`, kept in step by a test that runs both on the same inputs.
  - Right-click handling: a `contextmenu` listener on `document` finds the closest `[data-hub-kind]`. It opens a one-item menu, **Stage for Claude Code**, in the viewer's menu look, which posts `staged/add`. On the map, `SC.addMenuItem` adds the same item for files, modules and endpoints. The card refs are as `cardRef` builds them today: a file or module by path → kind `file`; an endpoint as `METHOD /path` → kind `card`.
- The tray's words (exact):
  - header: `"Paired with the session started <time>, last message <time>"`; with none, `"No session paired. Open Claude Code in <root> to pair one."`;
  - the Remote Control link, only when `remoteId`: `"Open in claude.ai"` → `https://claude.ai/code/<remoteId>`;
  - each item: a tick box, the label, and `"sent <time>"` / `"sent with “<sentWith>”"` when sent;
  - buttons: `"Send N to Claude Code"`, then `"Cancel"` while armed, plus `"Remove"` per item and `"Clear sent"`;
  - the armed line: `"N item(s) go with your next message"`.
  - The other recent sessions are listed under `"Other sessions here"`, each with a `"Pair this one"` button.

- [ ] **Step 1: Write failing tests** in `tests/hub-page.test.mjs`:
  - `the tray lists staged items and sends the ticked ones`: a payload with 3 items. Tick 2, click Send → one POST to `staged/send` with those 2 refs and the page key header.
  - `armed items show the line and Cancel`.
  - `no paired session says how to pair`: the text contains `Open Claude Code in`.
  - `right-click on a goal stages it`: dispatch `contextmenu` on an element with `data-hub-kind="goal"`, click the menu item → POST `staged/add` `{ kind: 'goal', id, label }`.
  - `refOf matches the hub's refOf`: the same five inputs give the same strings as `hub/lib/pairing.mjs` `refOf`.
  - `the map menu offers Stage for Claude Code` (in `tests/page.test.mjs` or the existing viewer menu test): `addMenuItem` items appear in `itemMenu`.
- [ ] **Step 2: Run** `node --test tests/hub-page.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the tray, the data attributes, the viewer hook and the documents button.
- [ ] **Step 4: Run** `node --test tests/hub-page.test.mjs tests/page.test.mjs tests/hostile-content.test.mjs tests/hub-layout.test.mjs`. Expected: PASS.
- [ ] **Step 5: Hand check** with the hub running from this branch and the hooks installed in a scratch `CLAUDE_CONFIG_DIR`:
  - stage a step and a map file;
  - tick both and Send;
  - the status line counts 2;
  - type a message in the terminal: Claude sees both refs, the terminal shows the note, and the tray marks them sent with the message's first words;
  - a background agent's report does not collect them.

  Record the results in the commit body.
- [ ] **Step 6: Commit** `code: session pairing: the staging tray and Stage for Claude Code on the page`.

---

### Task 6: Retire the chat

**Files:**
- Delete:
  - `hub/lib/chat.mjs`, `hub/lib/transcript.mjs`, `hub/lib/engines.mjs`, `skills/floorplan/assets/ui/77-hub-chat.js`;
  - `tests/hub-chat.test.mjs`, `tests/hub-transcript.test.mjs`, `tests/hub-sessions.test.mjs`;
  - `tests/fixtures/fake-claude-chat.mjs`, `tests/fixtures/transcript.jsonl`.
- Delete or shrink: `hub/lib/sessions.mjs`. Delete it if nothing is left that `pair.mjs` or the server needs.
- Modify:
  - `hub/server.mjs`: drop the chat imports, the `chat/*`, `window` and `assistant` writes, the `history` route, `tellChat`/`chatOf`/`historyFor`/`enabledOf`, `stopAllChats*`, and the session events on the stream.
  - `hub/lib/programs.mjs`: drop `claude` and `alacritty`, leaving `gh` and `git`.
  - `hub/lib/record.mjs`: drop `setAssistant` and `setSessionId`. Rulings already written with an assistant change still read and render.
  - `hub/lib/state.mjs`: `defaultSettings` drops `assistant` and `sessionId`. An older `hub.json` that has them still reads.
  - `hub/lib/computed.mjs`: `project` drops `assistant`.
  - `hub/front.html`: the project card's session status becomes `"Paired"` or `"No session paired"`, from `pairing.paired`. The note at line 57 becomes: "To draw the map, open Claude Code in the project's folder and ask it to draw the map; with the hub's hooks installed (docs/hub.md), it knows how."
  - `hub/server.mjs` `summary()`: replace the session state with `paired: boolean`.
  - `skills/floorplan/assets/ui/70-hub.js`: drop the `chat` and `history` events.
  - `skills/floorplan/assets/ui/10-glossary.js`: drop the chat terms.
  - `hub/types.d.ts`: drop the chat, stream-line, transcript and assistant shapes. Keep the ruling shapes that old rulings use.
  - `tests/supply-chain.test.mjs`: the hub programs are `[['gh','GH'],['git','GIT']]`, the claude and alacritty assertions go, and the importers list drops `hub/lib/chat.mjs` and `hub/lib/sessions.mjs`.
  - `tests/hub-server.test.mjs`, `tests/hub-record.test.mjs`, `tests/hub-plan.test.mjs`, `tests/hub-propose.test.mjs`, `tests/hub-documents.test.mjs`, `tests/types.test.mjs`, `tests/hub-helpers.mjs`: drop what tested the chat, the assistant switch and fake claude or alacritty.
- Test: whole suite.

- [ ] **Step 1: Write failing tests:**
  - `tests/hub-server.test.mjs` `the chat and assistant writes are gone`: `chat/send`, `assistant` and `window` answer 404, and `GET …/history` answers 404.
  - `tests/hub-record.test.mjs` `an old assistant ruling still renders`: a `plan.json` holding one reads without problems.
  - `tests/hub-server.test.mjs` `an old hub.json with assistant and sessionId still loads`.
- [ ] **Step 2: Run** `node --test tests/hub-server.test.mjs tests/hub-record.test.mjs`. Expected: FAIL (the routes still answer).
- [ ] **Step 3: Delete and modify** as listed.
- [ ] **Step 4: Run** `grep -rn "chat\.mjs\|transcript\.mjs\|engines\.mjs\|77-hub-chat\|PROGRAMS\.claude\|alacritty" hub skills tests docs/hub.md`. Expected: no output.
- [ ] **Step 5: Run** `npm test` and the type check from CLAUDE.md. Expected: all pass, and the type check prints nothing.
- [ ] **Step 6: Commit** `code: session pairing: retire the hub's chat column and its Claude Code process`.

---

### Task 7: Docs, changelog and the empty page

**Files:**
- Modify:
  - `docs/hub.md`: replace the Claude Code column section with "Pairing your Claude Code session": install, remove and status; uninstall an old Floorplan plugin first; stage, tick, Send, type; the status line and the note; pairing by folder, latest wins, and the hand pick; clear when a session gets long. Remove the chat, history and terminal sections. Keep it in step with `tests/hub-docs.test.mjs`, adding its checks for the `pair.mjs` commands if the test lists commands.
  - `CLAUDE.md`: the hub bullets name `pair.mjs` and `hub/lib/pairing.mjs` instead of `chat.mjs`/`sessions.mjs`. The rule "Only the page approves and types into the session" becomes "Only the page approves and arms staged items". "Claude Code is optional and enabled per project" becomes "Claude Code is optional: pairing is on once `pair.mjs install` has run".
  - `docs/development.md`: the test table gains the new test files and drops the retired ones.
  - `CHANGELOG.md` under `## Unreleased`: "The hub pairs with your own Claude Code session: stage things from the planner and they go with your next message; the in-page chat is retired."
  - The empty map page's words (`emptyGraph` or the hub's empty-page text): "Open Claude Code in this folder and ask it to draw the map."
- Test: `tests/hub-docs.test.mjs`, `tests/plain-language.test.mjs`, the whole suite.

- [ ] **Step 1: Run** `node --test tests/hub-docs.test.mjs`. Expected: FAIL (the docs still describe the chat), or PASS if it doesn't cover the section. In that case add a check that `docs/hub.md` names `pair.mjs install`, `remove` and `status`.
- [ ] **Step 2: Edit** the docs, CLAUDE.md, the changelog and the empty-page words.
- [ ] **Step 3: Run** `npm test` and the type check. Expected: all pass, and the type check prints nothing.
- [ ] **Step 4: Commit** `docs: session pairing: the guide, the changelog and the empty page`.
