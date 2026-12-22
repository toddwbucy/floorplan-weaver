// A stand-in for Chromium in the hub's tests: it records every call's arguments and, as headless Chromium does with
// --print-to-pdf=<file>, writes a PDF there. It reaches nothing on the network.
// The wrapper that runs it sets FAKE_PROGRAMS_DIR, where it writes chromium.log (one JSON array per call) and
// chromium-page.html (a copy of the page it was given, read from its file:// address).
// What it does comes from the file chromium-mode in that folder, or else "ok":
//   ok     writes "%PDF-1.4" and a line naming the page's size to the --print-to-pdf file, and exits 0
//   fail   prints an error and exits 1, writing no file
//   empty  exits 0, writing no file
//   sleep  writes its pid to chromium-sleep.pid and waits 60 seconds
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = process.env.FAKE_PROGRAMS_DIR;
if (!dir) { console.error('fake chromium: FAKE_PROGRAMS_DIR is not set'); process.exit(2); }
const args = process.argv.slice(2);
fs.appendFileSync(path.join(dir, 'chromium.log'), JSON.stringify(args) + '\n');
const mode = (() => { try { return fs.readFileSync(path.join(dir, 'chromium-mode'), 'utf8').trim(); } catch { return 'ok'; } })();
const page = args.find((a) => a.startsWith('file://'));
if (page) { try { fs.copyFileSync(fileURLToPath(page), path.join(dir, 'chromium-page.html')); } catch {} }
if (mode === 'fail') { console.error('[0:0:ERROR] fake chromium: could not print'); process.exit(1); }
if (mode === 'empty') process.exit(0);
if (mode === 'sleep') {
  fs.writeFileSync(path.join(dir, 'chromium-sleep.pid'), String(process.pid));
  setTimeout(() => process.exit(0), 60000);
} else {
  const out = args.find((a) => a.startsWith('--print-to-pdf='));
  if (!out) { console.error('fake chromium: no --print-to-pdf'); process.exit(3); }
  const size = page ? fs.statSync(fileURLToPath(page)).size : 0;
  fs.writeFileSync(out.slice('--print-to-pdf='.length), `%PDF-1.4\n% fake, from a page of ${size} bytes\n`);
}
