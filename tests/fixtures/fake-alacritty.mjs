// A stand-in for alacritty in the hub's tests: it records its arguments in $FAKE_PROGRAMS_DIR/alacritty.log (one JSON
// array per call). It starts nothing, so the program after -e never runs. It exits at once, or, while the test keeps
// a file named alacritty-hold in that folder, waits until the file is removed (a window that is still open).
import fs from 'node:fs';
import path from 'node:path';

const dir = process.env.FAKE_PROGRAMS_DIR;
if (!dir) { console.error('fake alacritty: FAKE_PROGRAMS_DIR is not set'); process.exit(2); }
fs.appendFileSync(path.join(dir, 'alacritty.log'), JSON.stringify(process.argv.slice(2)) + '\n');
const hold = path.join(dir, 'alacritty-hold');
const wait = () => { if (fs.existsSync(hold)) setTimeout(wait, 50); };
wait();
