---
name: hub-report
description: Use whenever writing a report, summary, or findings document. Files it
  in the project's floorplan-weaver hub reports folder. Produces a short, direct
  HTML report with charts.
---

# Hub Report

Write for a reader who has five minutes. Short beats complete.

## Shape

1. Finding. Two sentences at most. What was found and what it means.
2. Evidence. Charts first, prose second.
3. Open questions. Each one names the measurement that would settle it.

No background section. No summary at the end. Link to detail instead of including it.

## Prose

- One idea per sentence. Aim for under 20 words.
- Active voice. Name the actor.
- Say a thing once. No restating, no recap.
- One hedge per claim at most. If it is unmeasured, say unmeasured.
- Lists only for true enumerations.
- No filler openers. Open on the substance.

## Editorial rules, hard

- ASCII only. No em-dashes, no semicolons.
- Never the words genuinely, honestly, or actually.
- No visual collisions: no repeated adjacent tokens, no identifiers that
  differ by one character.

These rules cover every word the reader sees: the title, headings, table cells,
chart labels and hover text. Markup and CSS are exempt, because both need
semicolons. An entity that renders a non-ASCII character still breaks the ASCII
rule. Write `95 C`, not a degree sign.

## Charts

- A trend, or a comparison of three or more numbers, becomes a chart.
- Exact values a reader will look up become a table.
- Inline SVG only. No external scripts, no CDN, no network fetch.
- The title states the takeaway, not the topic.
- Label axes with units. Label series directly, no separate legend.
- One message per chart. Two messages, two charts.
- Never chart a number that was not measured. State the run it came from.

These rules win where a general charting guide disagrees, for example on legends.

## Page

- One self-contained `.html` file. Copy the `<head>` (with its `hub:` meta tags)
  and the style block from `example-report.html` in this folder. No crumbs line:
  the hub's Document column is the way back.
- That style carries the hub's colours in light and dark. It sets large, legible
  type: left-aligned, short lines, wide spacing, no italics.
- Draw chart text and lines with the page's CSS variables. The chart then
  stays readable in dark mode.
- The report stays local. Do not publish it to a cloud service, a claude.ai
  Artifact included, unless the user asks.

## Filing

Reports go in the floorplan-weaver hub.

- A session paired with the hub has a start context that begins
  `This folder is in the hub, as the project "<name>"`. If that context names a
  reports folder, use it. Otherwise file the report as
  `~/.local/state/floorplan-weaver/projects/<name>/reports/YYYY-MM-DD-<topic>.html`.
  If `FLOORPLAN_HUB_STATE` is set, its folder replaces `~/.local/state/floorplan-weaver`.
- A session that is not in the hub asks the user where the report goes.
- The file name uses letters, digits, dots, hyphens, underscores and spaces only.
  No folders.
- In the `<head>`, tell the hub what the report is about, its date and its summary:
  - `<meta name="hub:about" content="g1, s3">`: goals, steps or map cards (an
    endpoint such as `GET /api/orders`, or a file path). Take the ids from
    `node <clone>/hub/propose.mjs show`.
  - `<meta name="hub:date" content="YYYY-MM-DD">`
  - `<meta name="hub:summary" content="...">`: the Finding, word for word.
- The hub lists the report by its `<title>`. Make the title name the subject.
- Keep the `finding` class on the Finding paragraph.
- The hub shows the report in a sealed frame. Its own styles, inline SVG and inline
  scripts work. Images work only as `data:` addresses. Nothing it links to outside
  itself loads. So the data a reader needs goes in the report as a table, and the
  text names where the raw data lives.
- Never add a `.md` file with the same name. The hub would list both.

## Sharing a document on a branch

A spec, PRD or report that belongs to a pull request lives on that pull request's
branch. Do not copy it into the reports folder. Share it instead:

    node <clone>/hub/propose.mjs share <file> --pr <number> --step <id>

The hub keeps a reading copy under Proposed in its Document column until the pull
request is merged or closed. Share it again after each change, so the copy matches
the branch.

## Final pass

1. Cut the word count by a third.
2. Check that no finding, number, or caveat was lost in the cut.
3. Check every editorial rule above.
4. Confirm each chart renders and its title matches its data.

`node check-report.mjs <report.html>` (the script in this folder) checks the rules
that a machine can check and prints the word count. Run it before the cut and after
it. Fix every error. Read each warning and decide. To see a chart, take a headless
browser screenshot of the page and look at it.

See example-report.html in this folder for the target.

## Local rules

If `local.md` is in this folder, read it now. Its rules also apply, and where they
differ from the rules above, `local.md` wins. The hub installs and updates every
other file here, and never touches `local.md`.
