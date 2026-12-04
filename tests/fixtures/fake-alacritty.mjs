// A stand-in for alacritty in the hub's tests: it records its arguments in $FAKE_PROGRAMS_DIR/alacritty.log (one JSON
// array per call) and exits. It starts nothing.
import fs from 'node:fs';
import path from 'node:path';

const dir = process.env.FAKE_PROGRAMS_DIR;
if (!dir) { console.error('fake alacritty: FAKE_PROGRAMS_DIR is not set'); process.exit(2); }
fs.appendFileSync(path.join(dir, 'alacritty.log'), JSON.stringify(process.argv.slice(2)) + '\n');
