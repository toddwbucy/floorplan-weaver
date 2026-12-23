// A stand-in for Chromium in the hub's tests: it records every call's arguments and, as headless Chromium does with
// --print-to-pdf=<file>, writes a PDF there. It reaches nothing outside this computer: it reads the page from the
// http://127.0.0.1 address it is given, as Chromium would.
// The wrapper that runs it sets FAKE_PROGRAMS_DIR, where it writes chromium.log (one JSON array per call),
// chromium-page.html (the page it read) and chromium-headers.json (that answer's status and headers).
// What it does comes from the file chromium-mode in that folder, or else "ok":
//   ok     reads the page, writes "%PDF-1.4" and a line naming the page's size to the --print-to-pdf file, exits 0
//   slow   as ok, after half a second
//   probe  as ok, and also asks the page's server for another path and for the page again, writing both statuses to
//          chromium-probe.json
//   family as ok, and leaves a helper of its own running (in its process group), its pid in chromium-helper.pid
//   fail   prints an error and exits 1, writing no file
//   empty  exits 0, writing no file
//   sleep  writes its pid to chromium-sleep.pid and waits 60 seconds
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const dir = process.env.FAKE_PROGRAMS_DIR;
if (!dir) { console.error('fake chromium: FAKE_PROGRAMS_DIR is not set'); process.exit(2); }
const args = process.argv.slice(2);
fs.appendFileSync(path.join(dir, 'chromium.log'), JSON.stringify(args) + '\n');
const mode = (() => { try { return fs.readFileSync(path.join(dir, 'chromium-mode'), 'utf8').trim(); } catch { return 'ok'; } })();
if (mode === 'fail') { console.error('[0:0:ERROR] fake chromium: could not print'); process.exit(1); }
if (mode === 'empty') process.exit(0);
if (mode === 'sleep') {
  fs.writeFileSync(path.join(dir, 'chromium-sleep.pid'), String(process.pid));
  setTimeout(() => process.exit(0), 60000);
} else {
  const page = args[args.length - 1];
  const out = args.find((a) => a.startsWith('--print-to-pdf='));
  if (!out || !/^http:\/\/127\.0\.0\.1:\d+\//.test(page)) { console.error('fake chromium: no page or no --print-to-pdf'); process.exit(3); }
  if (mode === 'slow') await new Promise((r) => setTimeout(r, 500));
  const r = await fetch(page);
  const body = await r.text();
  fs.writeFileSync(path.join(dir, 'chromium-page.html'), body);
  fs.writeFileSync(path.join(dir, 'chromium-headers.json'), JSON.stringify({ status: r.status, headers: Object.fromEntries(r.headers) }));
  if (mode === 'probe') {
    const other = await fetch(new URL('/other', page)).then((x) => x.status, () => 0);
    const again = await fetch(page).then((x) => x.status, () => 0);
    fs.writeFileSync(path.join(dir, 'chromium-probe.json'), JSON.stringify({ other, again }));
  }
  if (mode === 'family') {
    const helper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
    fs.writeFileSync(path.join(dir, 'chromium-helper.pid'), String(helper.pid));
    helper.unref();
  }
  fs.writeFileSync(out.slice('--print-to-pdf='.length), `%PDF-1.4\n% fake, from a page of ${body.length} characters\n`);
  if (mode === 'family') process.exit(0);
}
