# The hub-report skill in the repository (t41)

Goal m7, step t41: the hub-report skill ships in this repository, and `pair.mjs install` puts it in place. It also
gets the sharing rule from t42.

## Why

The skill lives only in `~/.claude/skills/hub-report/`. It is not versioned, a new machine does not have it, and a
change to the hub (such as t42's shared copies) cannot reach it. In the repository it changes with the hub, and
`pair.mjs install` puts it where Claude Code finds it.

## The constraint that shapes it

The repository is public, and its rule is that examples stay generic. The current skill holds personal details:
the reader's reading needs by name, a personal citation format, and an example report with real measurements from a
named machine. Those cannot ship as they are.

## Approaches

1. **A generic skill in the repository, personal rules in a local file (recommended).** The repository's skill
   carries what every hub user needs: the report's shape, the prose and chart rules, the page, filing in the hub,
   the meta tags, the sealed frame, and sharing a document on a branch. Its last rule says: if `local.md` is beside
   this file, its rules also apply and win. Personal rules go in `local.md`, which install never writes or removes.
2. **Ship the skill as it is.** Simplest, but it publishes the personal details above.
3. **Keep the skill out of the repository.** Nothing is published, but the skill keeps drifting from the hub, and
   t42's sharing rule has to be added by hand on each machine.

## The design (approach 1)

### In the repository: `hub/skills/hub-report/`

- `SKILL.md`: the current skill with the personal parts taken out and written generically ("large, legible type,
  left-aligned, short lines"), plus:
  - **Sharing:** a report, spec or PRD that is on a pull request's branch is shared with
    `propose.mjs share <file> --pr <n> --step <id>`, not copied into the reports folder.
  - **Local rules:** if `local.md` is in this folder, read it; its rules also apply and win where they differ.
- `example-report.html`: the same page and style, with a made-up subject and made-up numbers.
- `check-report.mjs`: the checker, ported from Python to Node, because the hub needs nothing but Node. Same rules,
  same errors and warnings, same word count.

### `pair.mjs install`, `status` and `remove`

- **install** copies the skill's files into `<Claude config>/skills/hub-report/`. Each file it writes starts with a
  line saying the hub installed it and to put changes in `local.md`.
  - A file there that the hub did not install (your own skill as it is today) is never overwritten: the whole folder
    is first moved to `hub-report.before-hub/`, once, and install says so.
  - Running install again after a `git pull` updates the files; `local.md` is never touched.
- **status** says whether the skill is installed and current.
- **remove** deletes only the files install wrote. `local.md` and the `.before-hub` folder stay.

### For you, once it is merged

Your current rules that are personal (the reading needs, the citation format) go in `local.md`. I would write that
file for you from your current skill, with your OK, since it is outside the repository.

## Not in this step

- Changing the report rules themselves.
- Installing for Codex.

## Tests

- The repository's SKILL.md names the reports folder rule, the three meta tags, `share`, and `local.md`; it holds no
  personal name, machine name or citation format (a test checks a short list of words).
- `check-report.mjs` gives the same verdicts as the Python checker on the example and on a page breaking each rule.
- install into a temp Claude config: a fresh install writes the files; a folder of your own is moved to
  `.before-hub` once and never overwritten; a second install changes nothing; `local.md` survives install and
  remove; status reports installed, out of date and missing.
- `docs/hub.md` documents it (the docs test checks it).
