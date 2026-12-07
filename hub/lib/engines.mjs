// @ts-check
// The assistants a project's session can run. Stage one has one: Claude Code, turned on per project by the
// person from the page. An engine names its program (one of hub/lib/programs.mjs) and the arguments the hub
// gives it; nothing here comes from the page or from saved settings except the session id.

import { MAP_DIR } from '../../skills/floorplan/scripts/lib/common.mjs';

// Claude Code's installed Floorplan plugin is turned off for the hub's sessions, which follow this clone's skill.
const SETTINGS = JSON.stringify({ enabledPlugins: { 'floorplan@floorplan': false } });

/**
 * The hub's instructions to the project's Claude Code.
 * @param {string} clone
 * @returns {string}
 */
function instructions(clone) {
  // each path in single quotes, as a shell reads it: a clone under a folder with a space or a quote still works
  /** @param {string} p */
  const quoted = (p) => `'${p.replace(/'/g, `'\\''`)}'`;
  const propose = `node ${quoted(`${clone}/hub/propose.mjs`)}`;
  return [
    'This project is in the hub: its plan (goals, steps and rulings) is kept by the hub and shown on its map in the hub\'s page, where the person reads it and approves changes.',
    `To draw or update the map, follow ${quoted(`${clone}/skills/floorplan/SKILL.md`)}, not an installed Floorplan plugin. In it, \${CLAUDE_SKILL_DIR} means ${quoted(`${clone}/skills/floorplan`)}, so its scripts are in ${quoted(`${clone}/skills/floorplan/scripts/`)} (for example node ${quoted(`${clone}/skills/floorplan/scripts/scan.mjs`)} <folder>). Write the map into this folder's ${MAP_DIR}/ folder. Do not run open.mjs: the hub's page turns into the map by itself once it is written.`,
    `The map is in this folder's ${MAP_DIR}/ folder. To look things up in it before searching the code, run node ${MAP_DIR}/query.mjs find "<words>", show <file path | module id | "GET /path">, path <from> <to> or overview.`,
    `To change the plan, propose it and let the person decide: ${propose} ask --question <text> --recommendation <text> --changes <json>. Never write the plan file yourself. To clear a block, propose an update that sets "block" to null, for example [{"op":"update","kind":"step","id":"s1","value":{"block":null}}].`,
    `To record what happened to a step today, write its status: ${propose} status <step id> "<status>" [--note <text>]. To read the plan: ${propose} show.`,
    'A reference in a message such as [goal g2 "Plan on the map"], [step s3 "..."], [card <id> "..."] or [pr <repo>#<n>] names one of the hub\'s goals, steps, map cards or pull requests.',
    'A passage the person quotes from a document comes as [passage docs/<path> "..."], a passage of one of the project\'s own documents at that path in this folder, or as [passage hub report <file> <full path> "..."], a passage of a report the hub keeps, which you can read at that full path. The quoted words are the start of the passage.',
    'For a new project, draw the map first. If the folder is empty, there is no code to map: talk with the person about what they want to build and draw a blueprint from that conversation.',
  ].join('\n');
}

/**
 * An assistant the hub can run: its name, its program (one of programs.mjs) and the arguments the hub gives it.
 * @typedef {{
 *   name: string,
 *   program: 'claude',
 *   args(opts: { sessionId: string, first: boolean, clone: string }): string[],
 *   terminalArgs(opts: { sessionId: string, clone: string }): string[],
 * }} Engine
 */

/** @type {Readonly<Record<string, Readonly<Engine>>>} */
export const ENGINES = Object.freeze({
  'claude-code': Object.freeze({
    name: 'Claude Code',
    program: 'claude',
    // The chat's arguments: Claude Code without a terminal, reading messages and writing replies as one JSON object
    // per line, with the reply's text as it is written and its permission questions asked on the same pipes. What
    // needs asking stays Claude Code's own settings' choice: the hub gives no permission mode.
    /** @param {{ sessionId: string, first: boolean, clone: string }} opts */
    args({ sessionId, first, clone }) {
      return [
        '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-prompt-tool', 'stdio', '--settings', SETTINGS,
        ...(first ? ['--session-id', sessionId] : ['--resume', sessionId]),
        '--append-system-prompt', instructions(clone),
      ];
    },
    // "Continue in a terminal": the same conversation in Claude Code's own terminal screen, with the same settings
    // and the hub's instructions, so the session is the same one on both sides.
    /** @param {{ sessionId: string, clone: string }} opts */
    terminalArgs({ sessionId, clone }) {
      return ['--resume', sessionId, '--settings', SETTINGS, '--append-system-prompt', instructions(clone)];
    },
  }),
});
