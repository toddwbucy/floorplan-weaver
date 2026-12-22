// A report as a PDF (hub/lib/pdf.mjs, and the hub's documents/<id>?as=pdf): the hub prints an HTML report with
// headless Chromium, started with an argument list, in a throwaway profile, with no network, and removes its
// temporary files. The tests use the stand-in in tests/fixtures/fake-chromium.mjs, never a real browser.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { REPO, importFile } from './helpers.mjs';
import { withHub, fakePrograms, POSIX_ONLY } from './hub-helpers.mjs';

// the hub finds its programs once, when the module loads: the stand-in is named before pdf.mjs is imported
const fakes = fakePrograms();
process.env.FLOORPLAN_CHROMIUM = fakes.env.FLOORPLAN_CHROMIUM;
after(() => fakes.cleanup());
const { makePdf, pdfName } = await importFile(path.join(REPO, 'hub', 'lib', 'pdf.mjs'));
const PDF_URL = pathToFileURL(path.join(REPO, 'hub', 'lib', 'pdf.mjs')).href;
const PAGE = '<!doctype html><html><head><meta charset="utf-8"><title>T</title></head><body><p>Two pull requests landed.</p></body></html>';
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Runs fn with the Chromium stand-in in a mode; returns what fn returns, with the calls made meanwhile. */
async function withFake(mode, fn) {
  fakes.setChromiumMode(mode);
  const before = fakes.calls('chromium').length;
  const got = await fn(fakes);
  return { got, calls: fakes.calls('chromium').slice(before), page: fakes.chromiumPage() };
}
/** makePdf in a Node of its own, with the given FLOORPLAN_CHROMIUM (or none) and no PATH to find one on. */
function makePdfWith(setting) {
  const env = { ...process.env, PATH: '' };
  delete env.FLOORPLAN_CHROMIUM;
  if (setting) env.FLOORPLAN_CHROMIUM = setting;
  const code = `import(${JSON.stringify(PDF_URL)}).then((m) => m.makePdf('<p>x</p>')).then((r) => console.log(JSON.stringify(r)))`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env }));
}
const flag = (args, name) => args.find((a) => a.startsWith(name + '='))?.slice(name.length + 1);

test('makePdf prints the page with headless Chromium, alone, with no network, and removes its files', { skip: POSIX_ONLY }, async () => {
  const { got, calls, page } = await withFake('ok', () => makePdf(PAGE));
  assert.equal(got.ok, true, got.error);
  assert.match(got.pdf.toString('latin1'), /^%PDF-1\.4/);
  assert.equal(calls.length, 1);
  const args = calls[0];
  for (const a of ['--headless', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
    '--disable-background-networking', '--disable-component-update', '--no-pdf-header-footer',
    '--proxy-server=127.0.0.1:9', '--proxy-bypass-list=<-loopback>', '--host-resolver-rules=MAP * ~NOTFOUND']) {
    assert.ok(args.includes(a), `${a} is given`);
  }
  // a profile of its own, never the owner's, inside the folder it removes
  const profile = flag(args, '--user-data-dir');
  const out = flag(args, '--print-to-pdf');
  const work = path.dirname(profile);
  assert.equal(path.dirname(out), work);
  assert.ok(!fs.existsSync(work), 'the temporary folder is gone');
  // the page it printed is the one given, read from a file
  assert.equal(page, PAGE);
  assert.ok(args[args.length - 1].startsWith('file://'), 'the page goes last, as a file address');
});

test('makePdf says why it cannot: no Chromium, a failed print, no file, too long, a program that does not start', { skip: POSIX_ONLY }, async () => {
  const none = makePdfWith(null);
  assert.deepEqual({ ok: none.ok, status: none.status }, { ok: false, status: 501 });
  assert.match(none.error, /no Chromium or Chrome/);
  assert.match(none.error, /FLOORPLAN_CHROMIUM/);

  for (const [mode, words] of [['fail', /could not make the PDF/], ['empty', /could not make the PDF/]]) {
    const { got, calls } = await withFake(mode, () => makePdf(PAGE));
    assert.equal(got.ok, false, mode);
    assert.equal(got.status, 502);
    assert.match(got.error, words);
    assert.ok(!fs.existsSync(path.dirname(flag(calls[0], '--user-data-dir'))), `${mode}: the temporary folder is gone`);
  }

  const { got, calls } = await withFake('sleep', async (f) => {
    const r = await makePdf(PAGE, { timeoutMs: 400 });
    const pid = Number(fs.readFileSync(path.join(f.dir, 'chromium-sleep.pid'), 'utf8'));
    for (let i = 0; i < 40 && alive(pid); i++) await wait(50);
    return { r, pid };
  });
  assert.equal(got.r.ok, false);
  assert.equal(got.r.status, 504);
  assert.match(got.r.error, /took too long/);
  assert.ok(!alive(got.pid), 'the program is stopped');
  assert.ok(!fs.existsSync(path.dirname(flag(calls[0], '--user-data-dir'))), 'the temporary folder is gone');

  const missing = makePdfWith(path.join(REPO, 'no-such-chromium'));
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 501);
  assert.match(missing.error, /could not start/);
});

test('makePdf prints one page at a time', { skip: POSIX_ONLY }, async () => {
  const { got } = await withFake('ok', async (f) => {
    const count = () => f.calls('chromium').length;
    const start = count();
    // each call waits for the one before it: the second starts only after the first has finished
    const first = makePdf(PAGE);
    const second = makePdf(PAGE);
    const atFirst = await first.then(() => count() - start);
    await second;
    return { atFirst, all: count() - start };
  });
  assert.deepEqual(got, { atFirst: 1, all: 2 }, 'the second had not started when the first was done');
});

test('pdfName names the PDF after the report file, in plain letters', () => {
  assert.equal(pdfName('r:2026-12-11-weekend-wrap-up.html'), '2026-12-11-weekend-wrap-up.pdf');
  assert.equal(pdfName('s:notes/a report (draft).htm'), 'a-report-draft-.pdf');
  assert.equal(pdfName('r:"quoted";\r\n.html'), 'quoted-.pdf');
  assert.equal(pdfName('r:.html'), 'report.pdf');
});

// ---------- the hub's route ----------
const REPORT = '<!doctype html><html><head><meta charset="utf-8"><title>Morning</title></head><body><h1>Morning</h1><p>Two pull requests landed.</p></body></html>\n';
async function hubWithReport(fn) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || '/tmp'), 'hub-pdf-root-'));
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'guide.md'), '# The guide\n\nHow to use it.\n');
  try {
    await withHub(async (hub) => {
      const into = path.join(hub.stateDir, 'projects', 'shop', 'reports');
      fs.mkdirSync(into, { recursive: true });
      fs.writeFileSync(path.join(into, '2026-12-02-morning.html'), REPORT);
      await fn(hub);
    }, { projects: [{ name: 'shop', root }] });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
const docUrl = (id) => '/hub/api/projects/shop/documents/' + encodeURIComponent(id);

test('the hub answers an HTML report as a PDF to download, printed from the sealed page', { skip: POSIX_ONLY }, async () => {
  await hubWithReport(async (hub) => {
    const r = await hub.get(docUrl('r:2026-12-02-morning.html') + '?as=pdf');
    assert.equal(r.status, 200, await r.clone().text());
    assert.equal(r.headers.get('content-type'), 'application/pdf');
    assert.equal(r.headers.get('content-disposition'), 'attachment; filename="2026-12-02-morning.pdf"');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.match(Buffer.from(await r.arrayBuffer()).toString('latin1'), /^%PDF-1\.4/);
    // what Chromium printed is the report as the hub serves it: with its policy, so it loads nothing from outside
    const page = hub.programs.chromiumPage();
    assert.match(page, /Two pull requests landed/);
    assert.match(page, /http-equiv="Content-Security-Policy"/i);
  });
});

test('a report\'s own key in the address downloads its PDF too, so a plain link works', { skip: POSIX_ONLY }, async () => {
  await hubWithReport(async (hub) => {
    const list = await (await hub.get('/hub/api/projects/shop')).json();
    const doc = (list.documents || []).find((d) => d.id === 'r:2026-12-02-morning.html');
    assert.ok(doc && doc.key, 'the payload gives the report its key');
    const r = await fetch(hub.url + docUrl(doc.id) + '?key=' + encodeURIComponent(doc.key) + '&as=pdf');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'application/pdf');
    // the key opens only its own report
    const other = await fetch(hub.url + docUrl('d:guide.md') + '?key=' + encodeURIComponent(doc.key) + '&as=pdf');
    assert.equal(other.status, 403);
  });
});

test('only an HTML report becomes a PDF; a failed print says why, as JSON', { skip: POSIX_ONLY }, async () => {
  await hubWithReport(async (hub) => {
    const md = await hub.get(docUrl('d:guide.md') + '?as=pdf');
    assert.equal(md.status, 400);
    assert.match((await md.json()).error, /Only an HTML report/);
    const odd = await hub.get(docUrl('r:2026-12-02-morning.html') + '?as=docx');
    assert.equal(odd.status, 400);
    assert.equal(hub.programs.calls('chromium').length, 0, 'nothing was printed for either');
    hub.programs.setChromiumMode('fail');
    const failed = await hub.get(docUrl('r:2026-12-02-morning.html') + '?as=pdf');
    assert.equal(failed.status, 502);
    assert.match((await failed.json()).error, /could not make the PDF/);
  });
});
