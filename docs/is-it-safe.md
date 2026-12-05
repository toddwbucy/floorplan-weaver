# Is it safe to install?

Plugins for Claude Code and Codex can run code on your computer, so it's worth asking. Some malicious plugins look harmless when you install them, then download and run something else later (a "stage two"). Floorplan is built so it can't do that, a test checks it on every change, and you can confirm all of it yourself.

## What Floorplan never does

- **No hooks.** Hooks run code automatically on events in every session, which makes them a common hiding place. Floorplan has none.
- **No MCP servers.** Floorplan has none, so it never starts a server that downloads its newest version with `npx`.
- **No dependencies, no install scripts.** Nothing comes from npm, at install time or ever. Its `package.json` exists only to run the tests.
- **Never downloads anything, and never runs code from the internet.** No `eval`, no loading code at run time, no encoded payloads.
- **Never changes your code.** It writes only its own `.floorplan_weaver/` folder and, in Claude Code and only if you say yes, a marked section of `CLAUDE.local.md`. In a git repository the build also adds `/.floorplan_weaver/` to your clone's private ignore list, `.git/info/exclude`, never to the tracked `.gitignore`, and not in unattended runs. See [What's in your project](project-files.md).
- **No analytics or tracking.**

## Everything it does

### The network

- **The map's server** (`.floorplan_weaver/serve.mjs`) listens on `127.0.0.1` only, so other machines can't reach it. It answers only to `127.0.0.1` and `localhost` at its own port, and its API needs a token that only the map page receives.
- **No outbound requests at all.** Floorplan sends nothing anywhere: no sign-up, no analytics, no questions to an AI service. Questions about the code go to the agent session you are already using, not to the map.
- **The hub, in this fork,** adds one more local server (`hub/server.mjs`). It listens on `127.0.0.1` only, answers only to its own name, and wants its token for every request except the pages themselves (`/` and `/p/<project>/`), which carry the token. It sends nothing to the internet itself. Outside traffic comes only from Claude Code, and only for a project where you enabled it (Claude Code talks to Anthropic as it always does, with your own login), and from read-only `gh` calls that read pull requests. The programs it may start are listed under "The hub's programs" below. Its record is kept in a state folder outside every repository.
- **The map page loads nothing from the internet.** Its layout engine and fonts are built into the file. 
- **The page enforces that itself.** Every map carries a Content-Security-Policy: only the page's own scripts run (each is allowed by its SHA-256 hash, computed when the page is written), and images and fonts can only come from inside the file. An **exported copy** may contact nothing at all (`connect-src 'none'`); `.floorplan_weaver/index.html` and the page the map's server serves may contact only that local server (`connect-src 'self'`), for live reload, flows, Health dismissals and Export. This limits what the page may connect to. It is one layer of protection, not a promise that nothing could leave if text from a repository ever slipped past the map's escaping and became script: the policy does not stop such script from moving the page to another address. The copy made for the Claude app (`--artifact`) has no policy of its own, because the Claude app runs its own code in that page and applies its own rules.


### The programs it runs

| Program | When | Why |
|---|---|---|
| `git` | scan | Read-only: which files are tracked, the current branch and commit, what changed since the last map |
| `node` | throughout | Running Floorplan's own scripts |
| `cmd /c start`, `open` or `xdg-open` | opening the map | Opening the map's local address in your browser |

Each is started directly with its arguments, never as a command line for a shell to interpret. The one shell is Windows' `cmd /c start`, given only the map's own local address.

### The hub's programs

The hub (`hub/server.mjs`, run from a clone, not part of the installed plugin) starts only the programs fixed in `hub/lib/programs.mjs`, each directly with its arguments:

| Program | When | Why |
|---|---|---|
| `claude` | a message sent from a project's session column, only for a project whose Claude Code you turned on | The project's chat: `claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --permission-prompt-tool stdio --settings <...>` with `--session-id` or `--resume`, in the project's folder (`hub/lib/chat.mjs`, arguments from `hub/lib/engines.mjs`). It uses your own Claude Code login, and its own permission settings decide what it asks; each question comes to the page as a card. |
| `alacritty` | Continue in a terminal | A window running `claude --resume <id> --settings <...> --append-system-prompt <...>` in the project's folder, with the same settings and instructions as the chat (`hub/lib/sessions.mjs`, arguments from `hub/lib/engines.mjs`) |
| `git` | making a project | Read-only: each repository's GitHub address (`git -C <repo> remote get-url origin`) |
| `gh` | reading pull requests | Read-only |
| `node`, `xdg-open` | throughout; opening the hub | Each project's map server; the hub's local address in your browser |

Only the hub's own page is meant to send a message to Claude Code or answer its questions: it holds a value kept in memory, never written to disk, so the session cannot do it by reading the hub's token file. This is a guard against mistakes, not a lock. The hub has no sign-in, so any program running as you can load the page and read that value. The hub no longer uses tmux.

### What runs without asking

In Claude Code, while the skill is in use, it pre-approves one kind of command: `node` running one of its own scripts, each named exactly (`scripts/build.mjs`, `describe.mjs`, `open.mjs`, `plan.mjs`, `recent.mjs`, `refresh.mjs`, `scan.mjs` and `status.mjs`). That list is fixed by the tests below. Anything else Claude does asks according to your permission settings, as usual. Codex asks according to your approval settings.

### The workflow file

`skills/floorplan/workflow.json` is data, not code: the same steps as SKILL.md, for people who run Floorplan from their own scripts or CI ([Running without an agent session](unattended.md)). Nothing in Floorplan reads it to decide what to run.

### Three things worth explaining

- **`skills/floorplan/assets/vendor/elk.bundled.js`** is a 1.6 MB minified file: the layout engine that arranges the map. It's [elkjs](https://github.com/kieler/elkjs) 0.9.3, byte for byte the same as the official package on npm. Its SHA-256 is `b0745abd7f23cd91690a1587e377edbe19fd7233c783300290936720546216d4`. To check it yourself:
  ```bash
  npm pack elkjs@0.9.3
  tar -xzf elkjs-0.9.3.tgz package/lib/elk.bundled.js
  ```
  Then compare `package/lib/elk.bundled.js` with Floorplan's copy, for example with `sha256sum` (macOS: `shasum -a 256`; Windows PowerShell: `Get-FileHash`).
- **Health reads the middle part of tokens it finds** (it decodes them from base64) to tell what kind of token each is, so it can skip ones that are public by design. It never stores or shows the token itself.

## Checked on every change

[`tests/supply-chain.test.mjs`](../tests/supply-chain.test.mjs) runs on every push and pull request, on Linux and Windows (and weekly on macOS). It fails if a change would:

- add a hook, an MCP server, a dependency or an install script;
- send a request anywhere other than the map's own server;
- start a program not in the table above, or start one through a shell;
- use `eval`, load code at run time, or hide a long encoded string in the code;
- add a script that would run without asking;
- change the bundled layout engine, or add a vendored file.

Each check was tested by planting exactly that kind of change and seeing it fail. A change to any of this has to change the test and this page together, in the open.

To run the same checks on your own copy:

```bash
node --test tests/supply-chain.test.mjs
```

## Check that your installed copy is a real release

Every release includes `CHECKSUMS.txt`: a SHA-256 fingerprint of every file the plugin runs from (the skill, the plugin manifests and the marketplace files). To compare your installed copy with the release on GitHub:

```bash
git clone --depth 1 --branch floorplan--v<version> https://github.com/haydenschmitty/floorplan floorplan-check
node floorplan-check/tools/checksums.mjs --check <installed folder>
```

`<version>` is the version you have (`claude plugin list` or `codex plugin list` shows it). The installed folder is:
- **Claude Code:** `~/.claude/plugins/cache/floorplan/floorplan/<version>`
- **Codex:** `~/.codex/plugins/cache/floorplan/floorplan/<version>`

It prints either that all files are identical, or which ones changed, are extra or are missing.

## The honest limits

- Claude Code and Codex install a plugin from its repository, and an update brings whatever the newest release contains, for this plugin as for any other. Releases are made only by the maintainer, and `main` is protected: its history can't be rewritten or deleted. Outside pull requests are reviewed before they're run or merged, and the checks above run on every one of them. Before you update, you can read the changes in the [changelog](../CHANGELOG.md) and verify the new version with its checksums.
- Floorplan works by having Claude or Codex read your code to describe it. That goes to Anthropic or OpenAI under your account, like any other task you give them. See [Privacy and security](privacy-and-security.md).

## Found something?

Please report it privately, as described in the [security policy](../SECURITY.md).
