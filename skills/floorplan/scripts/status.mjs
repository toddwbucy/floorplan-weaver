#!/usr/bin/env node
// Prints whether a floorplan already exists here and how stale it is. Never fails.
// usage: node status.mjs [root] [--json]
// --json prints one JSON object (floorplan/status-result@1) with "state": none | unbuilt | blueprint-started |
// blueprint | map, plus the text as "text".
import fs from 'node:fs';
import path from 'node:path';
import { git, MAP_DIR, mapDirProblem, mapDirNotAMap, oldMapState, parseArgs, unattendedMode, printJson, readJsonFile } from './lib/common.mjs';

const args = parseArgs(process.argv.slice(2));
unattendedMode(args);
const SCHEMA = 'floorplan/status-result@1';
const data = { schema: SCHEMA, ok: true, state: 'none', legacy: false };
const lines = [];
try {
  const root = path.resolve(args._[0] || '.');
  // a link or a file where the map folder goes: every other script stops on it, so status says so too
  const problem = mapDirProblem(path.join(root, MAP_DIR)) || mapDirNotAMap(path.join(root, MAP_DIR));
  if (problem) throw Object.assign(new Error(problem), { plain: true });
  // the old map is the one that counts until .floorplan_weaver/ holds work of its own: a .cache/ alone (from a
  // scan) is not that, though it does stop the copy
  const newDir = path.join(root, MAP_DIR);
  const ownWork = ['architecture.json', 'plan.json', 'graph.json'].some((f) => fs.existsSync(path.join(newDir, f)));
  const old = ownWork ? null : oldMapState(root);
  const oldName = old?.name || null;
  const legacy = !!old;
  data.legacy = legacy;
  // a linked old map can't be copied: a driver stops on oldMapIsLink rather than draw a new map without its work
  data.oldMap = legacy ? `${oldName}/` : null;
  data.oldMapIsLink = legacy && old.isLink;
  if (legacy) lines.push(old.isLink
    ? `(a map from before the move is in ${oldName}/, but ${oldName}/ is a link, so its files are not copied into ${MAP_DIR}/: the copy never follows a link. Copy its architecture.json, descriptions/ and other files into ${MAP_DIR}/ by hand to keep them)`
    : old.copyBlocked
      ? `(a map from before the move is in ${oldName}/, but ${MAP_DIR}/ already holds a .cache/, so its files are not copied. Copy its architecture.json, descriptions/ and other files into ${MAP_DIR}/ by hand to keep them)`
      : old.copied
        ? `(a map from before the move is in ${oldName}/; its own files were copied into ${MAP_DIR}/${old.notCopied.length ? `, except ${old.notCopied.slice(0, 5).map((x) => x.path).join(', ')}, which could not be: copy those by hand to keep them` : ''}, and ${oldName}/ is left as it is)`
        : `(a map from before the move is in ${oldName}/; the next scan, build or refresh copies its own files into ${MAP_DIR}/ and leaves ${oldName}/ as it is)`);
  // the folder this status read: an old blueprint is edited where it is until the next run copies it over
  const shown = legacy ? oldName : MAP_DIR;
  const dir = path.join(root, legacy ? oldName : MAP_DIR);
  const graphFile = path.join(dir, 'graph.json');
  const hasArch = fs.existsSync(path.join(dir, 'architecture.json'));
  if (!fs.existsSync(graphFile)) {
    const hasPlan = fs.existsSync(path.join(dir, 'plan.json'));
    data.state = hasPlan ? 'blueprint-started' : hasArch ? 'unbuilt' : 'none';
    lines.push(hasPlan ? 'a blueprint was started (plan.json) but never drawn: write architecture.json if it is missing, then run plan.mjs and build.mjs.' : hasArch ? 'architecture.json exists but was never built: run build.mjs.' : 'none: no floorplan here yet (fresh run).');
  } else {
    const g = readJsonFile(graphFile);
    Object.assign(data, { builtAt: g.meta.generatedAt, files: g.meta.counts.files, nodes: g.nodes.length, agent: g.meta.agent || null });
    if (g.meta.blueprint) {
      data.state = 'blueprint';
      lines.push(`a blueprint (planned, not built${g.meta.blueprint.source ? `, from ${g.meta.blueprint.source}` : ''}) built ${g.meta.generatedAt}: ${g.meta.counts.files} planned files, ${g.nodes.length} nodes.\nTo change the plan, edit ${shown}/plan.json and architecture.json, then run refresh.mjs (it redraws from plan.json). If the code now exists and the user wants a map of it, run refresh.mjs --from-code.`);
    } else {
      data.state = 'map';
      data.repos = [];
      lines.push(`map built ${g.meta.generatedAt} covering ${g.meta.counts.files} files, ${g.nodes.length} nodes.`);
      for (const r of g.meta.repos || []) {
        const abs = path.join(root, r.path);
        const head = git(abs, ['rev-parse', 'HEAD']);
        // compared: false when there's no commit to compare (no git repo now, or none when the map was built)
        if (!head || !r.head) { lines.push(`  ${r.path}: not a git repo now`); data.repos.push({ path: r.path, compared: false }); continue; }
        const changed = head === r.head ? [] : (git(abs, ['diff', '--name-only', r.head, head]) || '').split('\n').filter(Boolean);
        const dirty = (git(abs, ['status', '--porcelain']) || '').split('\n').filter(Boolean).length;
        data.repos.push({ path: r.path, compared: true, sameCommit: head === r.head, changedFiles: changed.length, uncommitted: dirty });
        lines.push(`  ${r.path}: ${head === r.head ? 'same commit' : `${changed.length} file(s) changed since ${r.head.slice(0, 7)}`}${dirty ? `, ${dirty} uncommitted` : ''}`);
        if (changed.length) lines.push(`    e.g. ${changed.slice(0, 6).map((p) => (r.path === '.' ? p : `${r.path}/${p}`)).join(', ')}`);
      }
      lines.push('A map exists: update it with refresh.mjs (only changed files cost tokens) rather than starting over.');
    }
  }
} catch (e) {
  data.state = 'unknown';
  data.error = e.message;
  lines.push(e.plain ? e.message : `status unavailable (${e.message})`);
}
if (args.json) await printJson({ ...data, text: lines.join('\n') });
else console.log(lines.join('\n'));
