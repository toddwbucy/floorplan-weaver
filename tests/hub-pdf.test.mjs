// A report as a PDF (hub/lib/pdf.mjs, and the hub's documents/<id>?as=pdf): the hub prints an HTML report with
// headless Chromium, started with an argument list, in a throwaway profile. Chromium reads the page from a server
// of its own on 127.0.0.1 that answers that one page under the hub's policy and sandbox, never from a file, and
// reaches nothing else. The tests use the stand-in in tests/fixtures/fake-chromium.mjs, never a real browser.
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
const POLICY = "default-src 'none'; style-src 'unsafe-inline'; sandbox allow-scripts";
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
  const code = `import(${JSON.stringify(PDF_URL)}).then((m) => m.makePdf('<p>x</p>', { policy: "default-src 'none'" })).then((r) => console.log(JSON.stringify(r)))`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env }));
}
const flag = (args, name) => args.find((a) => a.startsWith(name + '='))?.slice(name.length + 1);

test('makePdf prints the page with headless Chromium from a sealed http page of its own, with no other network, and removes its files', { skip: POSIX_ONLY }, async () => {
  const { got, calls, page } = await withFake('ok', () => makePdf(PAGE, { policy: POLICY }));
  assert.equal(got.ok, true, got.error);
  assert.match(got.pdf.toString('latin1'), /^%PDF-1\.4/);
  assert.equal(calls.length, 1);
  const args = calls[0];
  for (const a of ['--headless', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
    '--disable-background-networking', '--disable-component-update', '--no-pdf-header-footer',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp']) {
    assert.ok(args.includes(a), `${a} is given`);
  }
  // the page comes from a server of its own on 127.0.0.1, the only address let past the proxy that is not there
  const pageUrl = args[args.length - 1];
  const m = /^http:\/\/127\.0\.0\.1:(\d+)\/[0-9a-f]{32}\.html$/.exec(pageUrl);
  assert.ok(m, `the page's address: ${pageUrl}`);
  assert.equal(flag(args, '--proxy-bypass-list'), `<-loopback>;127.0.0.1:${m[1]}`);
  // the proxy everything else goes to is that same server, which answers no proxy request: no other program's port
  assert.equal(flag(args, '--proxy-server'), `127.0.0.1:${m[1]}`);
  assert.ok(!args.some((a) => a.startsWith('file:')), 'never a file');
  // served with the hub's policy, sandbox and all, as a header
  const served = fakes.chromiumHeaders();
  assert.equal(served.status, 200);
  assert.equal(served.headers['content-security-policy'], POLICY);
  assert.equal(served.headers['content-type'], 'text/html; charset=utf-8');
  // gone once the print is done
  await assert.rejects(fetch(pageUrl), 'the page\'s server is closed');
  // a profile of its own, never the owner's, inside the folder it removes
  const profile = flag(args, '--user-data-dir');
  const out = flag(args, '--print-to-pdf');
  const work = path.dirname(profile);
  assert.equal(path.dirname(out), work);
  assert.ok(!fs.existsSync(work), 'the temporary folder is gone');
  // the page it printed is the one given
  assert.equal(page, PAGE);
});

test('the page\'s server answers that one page and nothing else', { skip: POSIX_ONLY }, async () => {
  const { got } = await withFake('probe', () => makePdf(PAGE, { policy: POLICY }));
  assert.equal(got.ok, true);
  // another path, and the page a second time: it is answered once
  assert.deepEqual(fakes.chromiumProbe(), { other: 404, again: 404 });
});

test('a temporary folder that cannot be made is a failure said in words, never a crash', { skip: POSIX_ONLY }, async () => {
  const was = process.env.TMPDIR;
  process.env.TMPDIR = path.join(fakes.dir, 'no-such-folder');
  try {
    const r = await makePdf(PAGE, { policy: POLICY });
    assert.deepEqual({ ok: r.ok, status: r.status }, { ok: false, status: 500 });
    assert.match(r.error, /could not make the PDF/);
  } finally {
    if (was === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = was;
  }
});

test('a helper Chromium leaves running is stopped when it exits', { skip: POSIX_ONLY }, async () => {
  const { got } = await withFake('family', async (f) => {
    const r = await makePdf(PAGE, { policy: POLICY });
    const pid = Number(fs.readFileSync(path.join(f.dir, 'chromium-helper.pid'), 'utf8'));
    for (let i = 0; i < 40 && alive(pid); i++) await wait(50);
    return { ok: r.ok, alive: alive(pid) };
  });
  assert.deepEqual(got, { ok: true, alive: false });
});

test('makePdf refuses a page with no policy, and more than three prints waiting', { skip: POSIX_ONLY }, async () => {
  const bare = await makePdf(PAGE, {});
  assert.deepEqual({ ok: bare.ok, status: bare.status }, { ok: false, status: 500 });
  const { got } = await withFake('sleep', async () => {
    const runs = [1, 2, 3].map(() => makePdf(PAGE, { policy: POLICY, timeoutMs: 300 }));
    const fourth = await makePdf(PAGE, { policy: POLICY, timeoutMs: 300 });
    await Promise.all(runs);
    return fourth;
  });
  assert.equal(got.ok, false);
  assert.equal(got.status, 503);
  assert.match(got.error, /already making/);
});

test('makePdf says why it cannot: no Chromium, a failed print, no file, too long, a program that does not start', { skip: POSIX_ONLY }, async () => {
  const none = makePdfWith(null);
  assert.deepEqual({ ok: none.ok, status: none.status }, { ok: false, status: 501 });
  assert.match(none.error, /no Chromium or Chrome/);
  assert.match(none.error, /FLOORPLAN_CHROMIUM/);

  for (const [mode, words] of [['fail', /could not make the PDF/], ['empty', /could not make the PDF/]]) {
    const { got, calls } = await withFake(mode, () => makePdf(PAGE, { policy: POLICY }));
    assert.equal(got.ok, false, mode);
    assert.equal(got.status, 502);
    assert.match(got.error, words);
    assert.ok(!fs.existsSync(path.dirname(flag(calls[0], '--user-data-dir'))), `${mode}: the temporary folder is gone`);
  }

  const { got, calls } = await withFake('sleep', async (f) => {
    const r = await makePdf(PAGE, { policy: POLICY, timeoutMs: 400 });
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
    const first = makePdf(PAGE, { policy: POLICY });
    const second = makePdf(PAGE, { policy: POLICY });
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
  assert.equal(pdfName('r:' + 'a'.repeat(400) + '.html'), 'a'.repeat(120) + '.pdf', 'a long name is cut to fit any disk');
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
    // what Chromium printed is the report as the hub serves it: its policy in the page and as a header, sandbox and all
    const page = hub.programs.chromiumPage();
    assert.match(page, /Two pull requests landed/);
    assert.match(page, /http-equiv="Content-Security-Policy"/i);
    assert.match(hub.programs.chromiumHeaders().headers['content-security-policy'], /; sandbox allow-scripts$/);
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

test('a key that comes from a page, not from a link followed by hand, prints nothing', { skip: POSIX_ONLY }, async () => {
  await hubWithReport(async (hub) => {
    const doc = ((await (await hub.get('/hub/api/projects/shop')).json()).documents || []).find((d) => d.id === 'r:2026-12-02-morning.html');
    const at = hub.url + docUrl(doc.id) + '?key=' + encodeURIComponent(doc.key) + '&as=pdf';
    // a report in its sealed frame sending itself to its own PDF: the browser says the request is cross-site
    for (const site of ['cross-site', 'same-site']) {
      const r = await fetch(at, { headers: { 'sec-fetch-site': site } });
      assert.equal(r.status, 403, site);
    }
    assert.equal(hub.programs.calls('chromium').length, 0, 'nothing was printed');
    // typed or tapped by hand: none; from the hub's own page: same-origin
    for (const site of ['none', 'same-origin']) assert.equal((await fetch(at, { headers: { 'sec-fetch-site': site } })).status, 200, site);
  });
});

test('two asks for the same report at once share one print', { skip: POSIX_ONLY }, async () => {
  await hubWithReport(async (hub) => {
    hub.programs.setChromiumMode('slow');
    const at = docUrl('r:2026-12-02-morning.html') + '?as=pdf';
    const [a, b] = await Promise.all([hub.get(at), hub.get(at)]);
    assert.deepEqual([a.status, b.status], [200, 200]);
    assert.equal(hub.programs.calls('chromium').length, 1, 'one print for both');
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

test('a print never blocks the hub on the file system: its temporary folder is made, read and removed without waiting (CodeRabbit, PR 44)', () => {
  const src = fs.readFileSync(path.join(REPO, 'hub', 'lib', 'pdf.mjs'), 'utf8');
  const code = src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*\*)/.test(l)).join('\n');
  assert.deepEqual(code.match(/\w+Sync\b/g) || [], [], 'no synchronous file call: a locked file\'s retries would hold every other request');
  assert.match(code, /await fsp\.mkdtemp\(/);
  assert.match(code, /await fsp\.rm\(made, \{ recursive: true, force: true, maxRetries: 5, retryDelay: 100 \}\)/);
});
