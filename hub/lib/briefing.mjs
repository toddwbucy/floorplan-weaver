// @ts-check
// The briefing a Claude Code session in a hub project gets on every start, /clear and compaction (the
// SessionStart hook in hub/pair.mjs adds it to the session's context): how to work with the hub, then where the
// plan stands now. The planner is the session's memory, so a cleared or compacted session is briefed afresh.
import path from 'node:path';
import { MAP_DIR } from '../../skills/floorplan/scripts/lib/common.mjs';
import { planSummary } from './client.mjs';
/** @typedef {import('../types.js').Payload} Payload */

// Claude Code takes at most 10,000 characters of a hook's context; the head alone, with a long clone path, is near
// 6,000, so the plan keeps at least 2,000 here (pair/start fits what the session is told after it into the rest)
export const MAX_BRIEFING = 9000;

/**
 * @param {Payload} p
 * @param {string} clone the hub's clone, whose propose.mjs and skill the session uses
 * @param {{ reports?: string }} [opts] reports: the project's reports folder, named so the session files reports there
 * @returns {string}
 */
export function briefing(p, clone, opts = {}) {
  // each path in single quotes, as a shell reads it: a clone under a folder with a space or a quote still works
  /** @param {string} s */
  const quoted = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
  const propose = `node ${quoted(`${clone}/hub/propose.mjs`)}`;
  const root = String(p.project.root || '');
  const mapDir = path.join(root, MAP_DIR);
  const head = [
    `This folder is in the hub, as the project "${p.project.name}" (${root}). The hub keeps its plan (goals, steps and rulings) and shows it with the map and its pull requests on the hub's page, where the owner reads it and approves changes. This session is paired with that page.`,
    `The map is in ${quoted(mapDir)}. To look things up in it before searching the code, run node ${quoted(path.join(mapDir, 'query.mjs'))} find "<words>", show <file path | module id | "GET /path">, path <from> <to> or overview.`,
    `To draw or update the map, follow ${quoted(`${clone}/skills/floorplan/SKILL.md`)}, not an installed Floorplan plugin. In it, \${CLAUDE_SKILL_DIR} means ${quoted(`${clone}/skills/floorplan`)}, so its scripts are in ${quoted(`${clone}/skills/floorplan/scripts/`)} (for example node ${quoted(`${clone}/skills/floorplan/scripts/scan.mjs`)} ${quoted(root)}). Write the map into ${quoted(mapDir + path.sep)}. Do not run open.mjs: the hub's page turns into the map by itself once it is written. If the folder is empty, there is no code to map: talk with the owner about what they want to build and draw a blueprint from that conversation.`,
    `To change the plan, propose it and let the owner decide on the hub's page: ${propose} ask --question <text> --recommendation <text> --changes <json>. Never write the plan file yourself. Right after each ask, run ${propose} wait <question id> in the background (it prints the id): it ends the moment the owner approves or declines, so you hear the ruling without the owner telling you, and can log steps and start the work. A ruling you were not waiting for comes with the owner's next message. When the owner must pick between two to four real options (which one, not whether), offer them as one choice instead of several questions: ${propose} choose --question <text> --options <json>, each option {"name","tradeoff","changes"}, and run wait on its id too; a picked option that changes the plan becomes an approval, whose id wait prints for you to wait on next. A report that asks the owner to rule can carry its decisions as fenced decision blocks (question:, options: with one "- key: meaning" line each, recommend:, about:); offer them with ${propose} choose --document <file>, which prints one choice id per block to wait on, and the owner picks each in the document itself. Keep one open question per decision: to change your own open question or choice, run ${propose} withdraw <question or choice id> and ask again; never ask a second question beside it that only works if the owner declines the first. Each change is {"op":"add"|"update"|"remove","kind":"goal"|"step","id":<its id>,"value":{<its fields>}}, and a step's goal goes inside "value": [{"op":"add","kind":"step","id":"s4","value":{"goal":"g1","title":"…","touches":["src/file.mjs"]}}]. Every step you propose names the files, folders or endpoints it changes in "touches", so the map can show where its work is; for a step that touches no file (a decision, a hand check), add --no-touches "<why>". To clear a block, propose an update that sets "block" to null, for example [{"op":"update","kind":"step","id":"s1","value":{"block":null}}]. ${propose} ask --help shows an example of each kind.`,
    `To put a pull request, a report page or a release on a step, run ${propose} link <step id> <address> [--label <text>] (no approval needed; unlink <step id> <address> takes it off). When a step's work moves, log its status: ${propose} status <step id> "<status>" [--headline <one line>] [--note <text>], where the status is one of not started, in work, in review, waiting on you, done; waiting on you needs a --note saying what the owner is to do ("PR 9 ready to merge"). To correct a goal's or step's title (no approval; the owner can undo it): ${propose} rename <goal or step id> "<new title>". To hold a step on an approval or choice you wait on (no approval; it ends when the owner rules on it): ${propose} hold <step id> --on <id> --reason <why> (--off ends it). To read the whole plan: ${propose} show.`,
    `To show the owner a spec, PRD or report that is on a branch, run ${propose} share <file> --pr <number> [--step <id>]: the hub keeps a reading copy under Proposed until the pull request is merged or closed. Share it again after each change.`,
    'A reference such as [goal g2 "Plan on the map"], [step s3 "..."], [card <id> "..."], [pr <repo>#<n>] or [file <path>] names one of the hub\'s goals, steps, map cards, pull requests or the project\'s files.',
    'A passage of a document comes as [passage docs/<path> "..."], a passage of one of the project\'s own documents at that path in this folder, or as [passage hub report <file> <full path> "..."], a passage of a report the hub keeps, which you can read at that full path. The quoted words are the start of the passage.',
    'Things the owner attaches from the planner arrive as "From the planner, the owner attached:" followed by one reference per line.',
    // kept short: every character here is one the plan cannot use
    ...(opts.reports ? [`Reports for the owner go in ${quoted(opts.reports)} and nowhere else, as YYYY-MM-DD-<topic>.html or .md; an HTML report carries hub:about, hub:date and hub:summary meta tags.`] : []),
    '',
    'Where the plan stands now:',
  ].join('\n');
  const more = `\n… (more: ${propose} show)`;
  let out = head + '\n' + planSummary(p, { ownerFirst: true }).join('\n');
  if (out.length > MAX_BRIEFING) {
    const room = MAX_BRIEFING - more.length;
    // cut at the end of a line, so no reference or id is left half written
    const cut = out.slice(0, room);
    const nl = cut.lastIndexOf('\n');
    out = (nl > head.length ? cut.slice(0, nl) : cut) + more;
  }
  return out;
}
