// A stand-in for tmux in the hub's tests: it records every call's arguments and keeps the sessions it was asked
// to start in a state file, so has-session answers from that file. It starts nothing.
// The wrapper that runs it sets FAKE_PROGRAMS_DIR, where it writes tmux.log (one JSON array per call),
// tmux-cwd.log (the working directory of each call, line for line) and tmux-sessions.json (the running sessions).
// capture-pane prints tmux-screen.txt and display prints tmux-display.txt (default "0 0 1 80 24 0"), both written
// by the test; like tmux, every call that names a session that is not running fails.
import fs from 'node:fs';
import path from 'node:path';

const dir = process.env.FAKE_PROGRAMS_DIR;
if (!dir) { console.error('fake tmux: FAKE_PROGRAMS_DIR is not set'); process.exit(2); }
const args = process.argv.slice(2);
fs.appendFileSync(path.join(dir, 'tmux.log'), JSON.stringify(args) + '\n');
fs.appendFileSync(path.join(dir, 'tmux-cwd.log'), JSON.stringify(process.cwd()) + '\n');

const stateFile = path.join(dir, 'tmux-sessions.json');
const running = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return []; } };
const save = (list) => fs.writeFileSync(stateFile, JSON.stringify(list));
const flag = (f) => { const i = args.indexOf(f); return i < 0 ? null : args[i + 1]; };
const exact = (t) => String(t || '').replace(/^=/, '').replace(/:.*$/, '');

switch (args[0]) {
  case 'has-session':
    if (running().includes(exact(flag('-t')))) process.exit(0);
    console.error(`can't find session: ${exact(flag('-t'))}`);
    process.exit(1);
    break;
  case 'new-session': {
    const name = flag('-s');
    const list = running();
    if (list.includes(name)) { console.error(`duplicate session: ${name}`); process.exit(1); }
    save([...list, name]);
    process.exit(0);
    break;
  }
  case 'kill-session':
    save(running().filter((n) => n !== exact(flag('-t'))));
    process.exit(0);
    break;
  case 'capture-pane':
  case 'display':
  case 'send-keys':
  case 'resize-window': {
    const name = exact(flag('-t'));
    if (!running().includes(name)) { console.error(`can't find session: ${name}`); process.exit(1); }
    const answer = (file, dflt) => { try { return fs.readFileSync(path.join(dir, file), 'utf8'); } catch { return dflt; } };
    if (args[0] === 'capture-pane') process.stdout.write(answer('tmux-screen.txt', ''));
    if (args[0] === 'display') process.stdout.write(answer('tmux-display.txt', '0 0 1 80 24 0\n'));
    process.exit(0);
    break;
  }
  default:
    process.exit(0);
}
