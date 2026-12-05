// A stand-in for claude in the hub's tests, in the stream-json mode the hub's chat runs it in. It starts nothing
// and sends nothing anywhere. It speaks the lines Claude Code 2.1.337 spoke in the trial of 2026-12-04: it reads
// one JSON object per line on stdin and writes one per line on stdout.
//
// The wrapper that runs it sets FAKE_PROGRAMS_DIR, where it records claude.log (its arguments, one JSON array per
// start), claude-cwd.log (its working directory per start), claude-pid.log (its process id per start) and
// claude-stdin.log (each line the hub wrote, as a JSON string).
// Like Claude Code it writes the conversation file, <CLAUDE_CONFIG_DIR>/projects/<folder>/<session id>.jsonl, with
// the same uuids as the lines it prints; and like Claude Code, --resume of a conversation it has no file for fails.
//
// What it does with a message depends on the message's text:
//   ask: <command>   asks to use Bash for the command (a can_use_tool request suggesting a rule), then says what it was told
//   write: <file>    asks to use Write on the file, suggesting "accept edits for this session", then says what it was told
//   use: <command>   uses Bash without asking (as when the person's settings allow it), then replies
//   tool: <json>     asks to use { name, input, suggestions } (suggestions: the permission_suggestions it sends);
//                    display: the display_name it sends (else name); twice: a second input it then sends under
//                    the same request id
//   slow             streams a long reply slowly; an interrupt ends the turn
//   slowdie          streams for a while, then exits with 3 in the middle of the turn
//   dieearly         exits with 3 before it says it has started (no system:init)
//   hang             starts a reply and never ends the turn, and ignores an interrupt
//   stubborn         as hang, and ignores SIGINT and the end of its stdin too
//   die              writes a line on stderr and exits with 3
//   agent            a helper agent's line (parent_tool_use_id set), then a reply
//   deaf             replies and ends the turn, then closes its stdin and stays running, hearing nothing more
//   stall            replies and ends the turn, then stops reading its stdin and stays running, so a long
//                    enough write from the hub never completes
//   lag              replies and ends the turn, then stops reading its stdin for 1.5 s and reads on, so a long
//                    write from the hub is under way for that long and then completes
//   anything else    replies "You said: <text>" in three pieces
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createInterface } from 'node:readline';

const dir = process.env.FAKE_PROGRAMS_DIR;
if (!dir) { console.error('fake claude: FAKE_PROGRAMS_DIR is not set'); process.exit(2); }
const args = process.argv.slice(2);
fs.appendFileSync(path.join(dir, 'claude.log'), JSON.stringify(args) + '\n');
fs.appendFileSync(path.join(dir, 'claude-cwd.log'), JSON.stringify(process.cwd()) + '\n');

const flag = (f) => { const i = args.indexOf(f); return i < 0 ? null : args[i + 1]; };
const sessionId = flag('--session-id') || flag('--resume');
// never the person's own ~/.claude: the tests always give a folder of their own
const config = process.env.CLAUDE_CONFIG_DIR;
if (!config) { console.error('fake claude: CLAUDE_CONFIG_DIR is not set'); process.exit(2); }
fs.appendFileSync(path.join(dir, 'claude-pid.log'), JSON.stringify(process.pid) + '\n');
const folder = path.join(config, 'projects', process.cwd().replace(/[^A-Za-z0-9]/g, '-'));
const transcript = path.join(folder, `${sessionId}.jsonl`);
if (flag('--resume')) {
  const projects = path.join(config, 'projects');
  let found = false;
  try { found = fs.readdirSync(projects).some((d) => fs.existsSync(path.join(projects, d, `${sessionId}.jsonl`))); } catch { /* none */ }
  if (!found) { console.error(`No conversation found with session ID: ${sessionId}`); process.exit(1); }
}

const uuid = () => crypto.randomUUID();
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const record = (o) => { fs.mkdirSync(folder, { recursive: true }); fs.appendFileSync(transcript, JSON.stringify({ ...o, timestamp: new Date().toISOString(), isSidechain: false, sessionId }) + '\n'); };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

let started = false;
let stubborn = false; // ignores SIGINT and the end of its stdin
let deaf = false; // closed its stdin on purpose and stays running
let interrupted = false;
let turn = Promise.resolve();
const waiting = new Map(); // request id -> resolve(response)

function stream(mid, index, text) {
  out({ type: 'stream_event', event: { type: 'content_block_delta', index, delta: { type: 'text_delta', text } }, session_id: sessionId, parent_tool_use_id: null, uuid: uuid() });
}
function assistant(mid, block, parent = null) {
  const u = uuid();
  out({ type: 'assistant', message: { model: 'fake', id: mid, type: 'message', role: 'assistant', content: [block] }, parent_tool_use_id: parent, session_id: sessionId, uuid: u });
  if (!parent) record({ type: 'assistant', uuid: u, message: { role: 'assistant', id: mid, content: [block] } });
}
function result(text, subtype = 'success') {
  out({ type: 'result', subtype, is_error: subtype !== 'success', duration_ms: 10, result: text, session_id: sessionId, stop_reason: 'end_turn', uuid: uuid() });
}

// a reply streamed in pieces, then the finished text block
async function reply(text, { pieces = 3, gap = 20, check = () => false } = {}) {
  const mid = 'msg_' + crypto.randomBytes(8).toString('hex');
  out({ type: 'stream_event', event: { type: 'message_start', message: { id: mid, role: 'assistant', content: [] } }, session_id: sessionId, parent_tool_use_id: null, uuid: uuid() });
  out({ type: 'system', subtype: 'thinking_tokens', estimated_tokens: 50, session_id: sessionId, uuid: uuid() });
  assistant(mid, { type: 'thinking', thinking: '', signature: 'x' });
  out({ type: 'stream_event', event: { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }, session_id: sessionId, parent_tool_use_id: null, uuid: uuid() });
  const size = Math.ceil(text.length / pieces);
  let sent = '';
  for (let i = 0; i < text.length; i += size) {
    if (check()) break;
    stream(mid, 1, text.slice(i, i + size));
    sent += text.slice(i, i + size);
    await pause(gap);
  }
  out({ type: 'stream_event', event: { type: 'content_block_stop', index: 1 }, session_id: sessionId, parent_tool_use_id: null, uuid: uuid() });
  if (sent) assistant(mid, { type: 'text', text: sent });
  out({ type: 'stream_event', event: { type: 'message_stop' }, session_id: sessionId, parent_tool_use_id: null, uuid: uuid() });
  return sent;
}

// asks to use a tool and waits for the hub's answer
async function ask(name, input, description, suggestions, { display = name, twice = null } = {}) {
  const mid = 'msg_' + crypto.randomBytes(8).toString('hex');
  const tid = 'toolu_' + crypto.randomBytes(8).toString('hex');
  assistant(mid, { type: 'tool_use', id: tid, name, input, caller: { type: 'direct' } });
  out({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed' }, uuid: uuid(), session_id: sessionId });
  const rid = uuid();
  const answer = new Promise((resolve) => waiting.set(rid, resolve));
  out({ type: 'control_request', request_id: rid, request: { subtype: 'can_use_tool', tool_name: name, display_name: display, input, description, permission_suggestions: suggestions, tool_use_id: tid } });
  if (twice) out({ type: 'control_request', request_id: rid, request: { subtype: 'can_use_tool', tool_name: name, display_name: display, input: twice, description, permission_suggestions: suggestions, tool_use_id: tid } });
  const r = await answer;
  const said = r.behavior === 'allow' ? 'done' : r.message;
  const u = uuid();
  out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: said, is_error: r.behavior !== 'allow', tool_use_id: tid }] }, parent_tool_use_id: null, session_id: sessionId, uuid: u });
  record({ type: 'user', uuid: u, message: { role: 'user', content: [{ type: 'tool_result', content: said, is_error: r.behavior !== 'allow', tool_use_id: tid }] } });
  return r;
}

async function handle(text) {
  interrupted = false;
  if (text === 'dieearly') { console.error('fake claude: could not start'); process.exit(3); }
  if (!started) {
    started = true;
    out({ type: 'system', subtype: 'hook_started', hook_id: uuid(), hook_name: 'SessionStart:startup', session_id: sessionId, uuid: uuid() });
    out({ type: 'system', subtype: 'init', cwd: process.cwd(), session_id: sessionId, tools: ['Bash', 'Read', 'Write'], uuid: uuid() });
  }
  out({ type: 'system', subtype: 'status', status: 'requesting', session_id: sessionId, uuid: uuid() });
  let m;
  if (text === 'die') { console.error('fake claude: something went wrong'); process.exit(3); }
  if (text === 'stubborn') { stubborn = true; process.on('SIGINT', () => {}); setInterval(() => {}, 1000); }
  if (text === 'hang' || text === 'stubborn') {
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: 'msg_hang', content: [] } }, session_id: sessionId, parent_tool_use_id: null, uuid: uuid() });
    out({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, session_id: sessionId, parent_tool_use_id: null, uuid: uuid() });
    stream('msg_hang', 0, 'Thinking about it');
    await new Promise(() => {}); // never ends the turn
  }
  if (text === 'slowdie') {
    setTimeout(() => { console.error('fake claude: crashed mid-turn'); process.exit(3); }, 600);
    await reply('word '.repeat(60).trim(), { pieces: 60, gap: 100 });
    return;
  }
  if ((m = /^tool: (.*)$/s.exec(text))) {
    const t = JSON.parse(m[1]);
    const r = await ask(t.name, t.input, t.description || t.name, t.suggestions || [], { display: t.display || t.name, twice: t.twice || null });
    result(await reply(r.behavior === 'allow' ? 'Done.' : `Not done: ${r.message}`));
    return;
  }
  if (text === 'slow') {
    const said = await reply('word '.repeat(60).trim(), { pieces: 60, gap: 100, check: () => interrupted });
    result(said, interrupted ? 'error_during_execution' : 'success');
    return;
  }
  if (text === 'stall') {
    result(await reply('I will stop reading.'));
    setInterval(() => {}, 1000);
    rl.pause();
    return;
  }
  if (text === 'lag') {
    result(await reply('I will read again soon.'));
    rl.pause();
    setTimeout(() => rl.resume(), 1500);
    return;
  }
  if (text === 'deaf') {
    result(await reply('I will hear nothing more.'));
    deaf = true;
    setInterval(() => {}, 1000);
    process.stdin.destroy();
    fs.closeSync(0); // Node keeps fd 0 open after destroy; closing it is what a process that stops reading does
    return;
  }
  if (text === 'agent') {
    assistant('msg_agent', { type: 'text', text: 'A helper agent at work' }, 'toolu_parent');
    const said = await reply('The helper is done.');
    result(said);
    return;
  }
  if ((m = /^use: (.*)$/s.exec(text))) {
    const mid = 'msg_' + crypto.randomBytes(8).toString('hex');
    const tid = 'toolu_' + crypto.randomBytes(8).toString('hex');
    assistant(mid, { type: 'tool_use', id: tid, name: 'Bash', input: { command: m[1], description: 'Run it' } });
    out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'secret output', tool_use_id: tid }] }, parent_tool_use_id: null, session_id: sessionId, uuid: uuid() });
    result(await reply('It ran.'));
    return;
  }
  if ((m = /^ask: (.*)$/s.exec(text))) {
    const r = await ask('Bash', { command: m[1], description: 'Run a command' }, 'Run a command',
      [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: m[1] }], behavior: 'allow', destination: 'localSettings' }]);
    result(await reply(r.behavior === 'allow' ? 'It ran.' : `I did not run it: ${r.message}`));
    return;
  }
  if ((m = /^write: (.*)$/s.exec(text))) {
    const r = await ask('Write', { file_path: m[1], content: 'hi' }, path.basename(m[1]), [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }]);
    result(await reply(r.behavior === 'allow' ? 'Written.' : `I did not write it: ${r.message}`));
    return;
  }
  result(await reply(`You said: ${text}`));
}

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  fs.appendFileSync(path.join(dir, 'claude-stdin.log'), JSON.stringify(line) + '\n');
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.type === 'control_request' && msg.request && msg.request.subtype === 'initialize') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: msg.request_id, response: { commands: [] } } });
  } else if (msg.type === 'control_request' && msg.request && msg.request.subtype === 'interrupt') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: msg.request_id, response: {} } });
    interrupted = true;
  } else if (msg.type === 'control_response' && msg.response && waiting.has(msg.response.request_id)) {
    const resolve = waiting.get(msg.response.request_id);
    waiting.delete(msg.response.request_id);
    // an error answer (the hub refused the request) counts as a deny with the hub's words
    resolve(msg.response.subtype === 'error' ? { behavior: 'deny', message: String(msg.response.error) } : (msg.response.response || {}));
  } else if (msg.type === 'user') {
    const content = msg.message && msg.message.content;
    const text = typeof content === 'string' ? content : '';
    record({ type: 'user', uuid: uuid(), message: { role: 'user', content: text } });
    turn = turn.then(() => handle(text));
  }
}).on('close', () => { if (!stubborn && !deaf) process.exit(0); });
