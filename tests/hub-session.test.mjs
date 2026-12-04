// The session column (hub/lib/mirror.mjs, the hub's screen, history, keys and resize addresses, ui/77-hub-session.js):
// the live screen of the project's tmux pane, drawn from its colour codes and nothing else; what the page types,
// sent to tmux as one literal argument; keys only from a fixed list, and only from the page.
// tmux is always the stand-in from tests/fixtures/fake-tmux.mjs, which answers capture-pane and display from files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withHub, fakePrograms, loadUi } from './hub-helpers.mjs';
import { REPO } from './helpers.mjs';

const FILES = ['70-hub.js', '71-hub-layout.js', '72-hub-goalrow.js', '76-hub-terminal.js', '77-hub-session.js'];
const HUB = { base: '/hub/', token: 'tok', project: 'shop', pageKey: 'pk', mapBase: '/p/shop/' };
const PAYLOAD = { project: { name: 'shop', timeZone: 'America/Chicago', person: 'Todd' }, plan: { goals: [], steps: [], rulings: [] }, approvals: [] };
const page = (opts = {}) => loadUi(FILES, { hub: HUB, payload: PAYLOAD, ...opts });
const lib = page().FloorplanHub.lib;

const noTmux = process.platform === 'win32' && 'the stand-ins need a POSIX system';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (check, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await check(); if (v) return v; await pause(25); }
  return check();
};
const all = (el) => [el, ...(el.children || []).flatMap(all)];
const buttons = (el, word) => all(el).filter((x) => x.tagName === 'BUTTON' && x.textContent === word);

// ---------- the renderer ----------

test('terminal output is shown as text, never as markup', () => {
  assert.equal(lib.ansiToHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.equal(lib.ansiToHtml(`a & b "c" 'd'`), 'a &amp; b &quot;c&quot; &#39;d&#39;');
  // markup inside a coloured run is still text
  assert.match(lib.ansiToHtml('\x1b[31m<img src=x onerror=alert(1)>\x1b[0m'), /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(lib.ansiToHtml('\x1b[31m<img src=x onerror=alert(1)>\x1b[0m'), /<img/);
});

test('colours are drawn and other sequences dropped', () => {
  const html = lib.ansiToHtml('\x1b[1;31mred\x1b[0m \x1b]0;title\x07\x1b[2Jok\x1b[38;2;1;2;3mx\x1b[');
  assert.match(html, /<span[^>]*var\(--term-1\)[^>]*>red<\/span>/);
  assert.doesNotMatch(html, /title|\x1b|\[2J/);
  assert.match(html, /rgb\(1, ?2, ?3\)/);
  // bright, 256 colours (the grey ramp and the cube), backgrounds, bold, underline
  assert.match(lib.ansiToHtml('\x1b[92mx'), /var\(--term-10\)/);
  assert.match(lib.ansiToHtml('\x1b[104mx'), /background-color:var\(--term-12\)/);
  assert.match(lib.ansiToHtml('\x1b[38;5;153mx'), /color:rgb\(175, ?215, ?255\)/);
  assert.match(lib.ansiToHtml('\x1b[48;5;240mx'), /background-color:rgb\(88, ?88, ?88\)/);
  assert.match(lib.ansiToHtml('\x1b[38;5;3mx'), /color:var\(--term-3\)/);
  assert.match(lib.ansiToHtml('\x1b[1mx'), /font-weight:600/);
  assert.match(lib.ansiToHtml('\x1b[4mx'), /underline/);
  assert.equal(lib.ansiToHtml('\x1b[1mx\x1b[22my'), '<span style="font-weight:600">x</span>y');
  assert.equal(lib.ansiToHtml('\x1b[3mno italics\x1b[23m'), 'no italics', 'italics are not drawn');
  // OSC 8 links (both endings), cursor moves, a cut-off OSC, other controls
  assert.equal(lib.ansiToHtml('\x1b]8;id=1;https://example.com\x1b\\link\x1b]8;;\x1b\\ end'), 'link end');
  assert.equal(lib.ansiToHtml('a\x1b[10;20Hb\x1b[?25lc\x1b(Bd\x1b7e\x07f\x08g'), 'abcdefg');
  assert.equal(lib.ansiToHtml('keep\x1b]0;never ends'), 'keep');
  assert.equal(lib.ansiToHtml('line one\nline two'), 'line one\nline two', 'lines stay lines');
  // a colour carries over a newline, and every run closes
  const two = lib.ansiToHtml('\x1b[32mone\ntwo\x1b[0m three');
  assert.equal((two.match(/<span/g) || []).length, (two.match(/<\/span>/g) || []).length);
  assert.match(two, /var\(--term-2\)[^>]*>one\ntwo<\/span> three/);
});

test('characters the terminal font may not have keep their place on the grid', () => {
  // box drawing and symbols take one cell, wide characters (CJK, emoji) two, as tmux counts them
  assert.equal(lib.ansiToHtml('\u2502x\u2500'), '<span class="hub-c1">\u2502</span>x<span class="hub-c1">\u2500</span>');
  assert.equal(lib.ansiToHtml('\u276f 1. Yes'), '<span class="hub-c1">\u276f</span> 1. Yes');
  assert.equal(lib.ansiToHtml('\u65e5\u672c'), '<span class="hub-c2">\u65e5</span><span class="hub-c2">\u672c</span>');
  assert.equal(lib.ansiToHtml('ok \u{1f600}!'), 'ok <span class="hub-c2">\u{1f600}</span>!');
  assert.equal(lib.ansiToHtml('caf\u00e9'), 'caf\u00e9', 'letters the font has stay as they are');
  assert.match(lib.ansiToHtml('\x1b[31m\u2502\x1b[0m'), /<span style="color:var\(--term-1\)"><span class="hub-c1">\u2502<\/span><\/span>/);
});

// the contrast ratio of two colours, as WCAG 2 counts it
const luminance = (rgb) => {
  const [r, g, b] = rgb.map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const fgOf = (html) => /(?:^|[;"])color:rgb\((\d+), (\d+), (\d+)\)/.exec(html).slice(1).map(Number);

test('on the light theme a colour too pale to read is darkened until it reads at 4.5:1; dark is unchanged', () => {
  const [bg, fg] = [[...lib.TERM_LIGHT.bg], [...lib.TERM_LIGHT.fg]];
  // the light ground and text are the viewer's own light --bg and --text
  const viewer = fs.readFileSync(path.join(REPO, 'skills', 'floorplan', 'assets', 'viewer.html'), 'utf8');
  const lightBlock = /:root\[data-theme="light"\] \{([\s\S]*?)\n\}/.exec(viewer)[1];
  const hex = (name) => { const m = new RegExp(`--${name}: #([0-9a-f]{6});`).exec(lightBlock); return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)); };
  assert.deepEqual(bg, hex('bg'));
  assert.deepEqual(fg, hex('text'));
  assert.match(lightBlock, /--term-bg: var\(--bg\);/);
  // Claude Code's selected option: 38;5;153, rgb(175, 215, 255), about 1.35:1 on the light ground
  assert.ok(ratio([175, 215, 255], bg) < 1.5);
  assert.deepEqual(fgOf(lib.ansiToHtml('\x1b[38;5;153mx')), [175, 215, 255], 'dark theme: as it is');
  const light = fgOf(lib.ansiToHtml('\x1b[38;5;153mx', { light: true }));
  assert.ok(ratio(light, bg) >= 4.5, `153 on light: ${light} at ${ratio(light, bg).toFixed(2)}:1`);
  const tc = fgOf(lib.ansiToHtml('\x1b[38;2;250;240;120mx', { light: true }));
  assert.ok(ratio(tc, bg) >= 4.5, `true colour on light: ${tc}`);
  // already dark enough: unchanged; a background is never changed; the 16 named colours stay the theme's
  assert.deepEqual(fgOf(lib.ansiToHtml('\x1b[38;5;17mx', { light: true })), [0, 0, 95]);
  assert.deepEqual(fgOf(lib.ansiToHtml('\x1b[38;2;20;60;20mx', { light: true })), [20, 60, 20]);
  assert.match(lib.ansiToHtml('\x1b[48;5;153mx', { light: true }), /background-color:rgb\(175, 215, 255\)/);
  assert.match(lib.ansiToHtml('\x1b[33mx', { light: true }), /color:var\(--term-3\)/);
  // inverse: the colour drawn as text is the one checked
  const inv = /color:rgb\((\d+), (\d+), (\d+)\);background-color:rgb\(175, 215, 255\)/.exec(lib.ansiToHtml('\x1b[7;38;5;153;48;5;230mx', { light: true }));
  assert.ok(inv, 'inverse keeps the pale colour as the ground');
  // every style value is from the fixed table or an integer rgb()
  for (const html of [lib.ansiToHtml('\x1b[38;5;153;48;2;1;2;3;1;4mx', { light: true }), lib.ansiToHtml('\x1b[7mx', { light: true })]) {
    for (const [, style] of html.matchAll(/style="([^"]*)"/g)) {
      for (const part of style.split(';')) assert.match(part, /^(color|background-color):(var\(--term-(\d+|fg|bg)\)|rgb\(\d{1,3}, \d{1,3}, \d{1,3}\))$|^font-weight:600$|^opacity:\.6$|^text-decoration:underline$/, part);
    }
  }
});

test('the 892px column holds 80 columns of the terminal font', () => {
  // measured in Chromium: Atkinson Hyperlegible Mono at 17px is 10.743984375px wide and 25.5px tall, and the
  // screen is 890px wide inside the column's 1px borders
  const g = lib.termGrid(890, 683, 10.743984375, 25.5);
  assert.equal(g.cols, 80);
  assert.equal(g.rows, 25);
  assert.ok(g.padX >= 4 && g.padX <= 16, `padding ${g.padX}`);
  assert.ok(890 - 2 * g.padX >= 80 * 10.743984375);
  // with room to spare the padding is the terminal style's 16px
  assert.equal(lib.termGrid(1200, 683, 10.743984375, 25.5).padX, 16);
  assert.equal(lib.termGrid(1200, 683, 10.743984375, 25.5).cols, Math.floor((1200 - 32) / 10.743984375));
});

test('chips are short plain references', () => {
  assert.equal(lib.chipText({ kind: 'goal', id: 'g2', label: 'Plan "on" the map' }), `[goal g2 "Plan 'on' the map"]`);
  assert.equal(lib.chipText({ kind: 'step', id: 's3', label: 'Save a note' }), '[step s3 "Save a note"]');
  assert.equal(lib.chipText({ kind: 'card', id: 'GET /api/orders', label: 'Orders' }), '[card GET /api/orders "Orders"]');
  assert.equal(lib.chipText({ kind: 'pr', id: 'WeaverWeb#318', label: 'Loop page' }), '[pr WeaverWeb#318]');
  const long = 'x'.repeat(100);
  assert.equal(lib.chipText({ kind: 'passage', id: 'spec.md', label: `say "hi"\n${long}` }), `[passage spec.md "${`say 'hi' ${long}`.slice(0, 80)}"]`);
  assert.equal(lib.chipText({ kind: 'approval', id: 'q1', label: 'x' }), null, 'only the kinds the session knows');
});

// ---------- the hub's addresses ----------

/** A hub with one project "x" whose Claude Code is on and whose tmux session the stand-in reports running. */
async function withSession(fn, { settings = {}, running = true } = {}) {
  const programs = fakePrograms();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-session-root-'));
  try {
    if (running) programs.setRunning(['fw-x']);
    return await withHub((hub) => fn(hub, programs), {
      programs,
      projects: [{ name: 'x', root, settings: { assistant: { engine: 'claude-code', enabled: true }, ...settings } }],
    });
  } finally {
    programs.cleanup();
    fs.rmSync(root, { recursive: true, force: true });
  }
}
const sendKeys = (programs) => programs.calls('tmux').filter((c) => c[0] === 'send-keys');

test('typed text reaches tmux as one literal argument', { skip: noTmux }, async () => {
  await withSession(async (hub, programs) => {
    const r = await hub.post('/hub/api/projects/x/keys', { text: '-rf; echo hi' }, { page: true });
    assert.equal(r.status, 200, await r.clone().text());
    assert.deepEqual(sendKeys(programs), [
      ['send-keys', '-l', '-t', '=fw-x:', '--', '-rf; echo hi'],
      ['send-keys', '-t', '=fw-x:', 'Enter'],
    ]);
  });
});

test('several lines go as one paste; a ";" at the end goes as a key, never as tmux\'s separator', { skip: noTmux }, async () => {
  await withSession(async (hub, programs) => {
    assert.equal((await hub.post('/hub/api/projects/x/keys', { text: 'first\r\nsecond\x1b[201~ third' }, { page: true })).status, 200);
    assert.deepEqual(sendKeys(programs), [
      ['send-keys', '-l', '-t', '=fw-x:', '--', '\x1b[200~first\nsecond[201~ third\x1b[201~'],
      ['send-keys', '-t', '=fw-x:', 'Enter'],
    ], 'one argument in bracketed paste, with nothing inside that could end it early');
    const n = sendKeys(programs).length;
    assert.equal((await hub.post('/hub/api/projects/x/keys', { text: 'ls;;' }, { page: true })).status, 200);
    assert.deepEqual(sendKeys(programs).slice(n), [
      ['send-keys', '-l', '-t', '=fw-x:', '--', 'ls'],
      ['send-keys', '-t', '=fw-x:', '-H', '3b', '3b'],
      ['send-keys', '-t', '=fw-x:', 'Enter'],
    ]);
    assert.ok(!programs.calls('tmux').some((c) => c.some((a) => String(a).endsWith(';'))), 'no argument ends with ";"');
  });
});

const KB8 = 8192;
const bytes = (s) => Buffer.byteLength(s, 'utf8');
// what the stand-in tmux was given to type, put back together: -l arguments as they are, -H 3b as ";"
const typed = (calls) => calls.filter((c) => c[0] === 'send-keys' && !(c.at(-1) === 'Enter' && !c.includes('-l')))
  .map((c) => (c.includes('-H') ? ';'.repeat(c.length - c.indexOf('-H') - 1) : c.at(-1))).join('');
function assertChunks(programs, text) {
  const calls = sendKeys(programs);
  const pieces = calls.filter((c) => c.includes('-l')).map((c) => c.at(-1));
  assert.ok(pieces.length >= 3, `sent in pieces: ${pieces.length}`);
  for (const p of pieces) {
    assert.ok(bytes(p) <= KB8, `a piece of ${bytes(p)} bytes`);
    assert.equal(Buffer.from(p, 'utf8').toString('utf8'), p, 'no piece cuts a character in two');
    assert.ok(!p.endsWith(';'), 'no piece ends with ";"');
  }
  for (const c of calls) assert.ok(c.every((a) => !String(a).endsWith(';')), JSON.stringify(c).slice(0, 80));
  assert.ok(pieces[0].startsWith('\x1b[200~'), 'the paste opens before the first piece');
  assert.equal(typed(calls), '\x1b[200~' + text + '\x1b[201~', 'the pieces rejoin to the text');
  assert.deepEqual(calls.at(-1), ['send-keys', '-t', '=fw-x:', 'Enter'], 'Enter only after the whole paste');
  assert.equal(calls.filter((c) => c.at(-1) === 'Enter' && !c.includes('-l')).length, 1);
}

test('a paste longer than tmux takes in one command goes in pieces of at most 8 KB', { skip: noTmux }, async () => {
  await withSession(async (hub, programs) => {
    const text = Array.from({ length: 900 }, (_, i) => `line ${i} of a long paste`).join('\n');
    assert.ok(bytes(text) > 16 * 1024);
    const r = await hub.post('/hub/api/projects/x/keys', { text }, { page: true });
    assert.equal(r.status, 200, await r.clone().text());
    assertChunks(programs, text);
  });
});

test('a long paste of characters of several bytes is cut between characters', { skip: noTmux }, async () => {
  await withSession(async (hub, programs) => {
    const text = Array.from({ length: 1000 }, (_, i) => `\u65e5\u672c\u8a9e ${i} \u{1f600}\u00e9`).join('\n');
    assert.ok(bytes(text) > 16 * 1024);
    assert.equal((await hub.post('/hub/api/projects/x/keys', { text }, { page: true })).status, 200);
    assertChunks(programs, text);
  });
});

test('a cut that would end a piece with ";" moves it to the next piece; one long line is pasted too', { skip: noTmux }, async () => {
  await withSession(async (hub, programs) => {
    // the paste mark is 6 bytes, so the first 8 KB end exactly on the first ";"
    const text = 'x'.repeat(KB8 - 6 - 1) + ';;;' + 'y'.repeat(KB8 + 100) + ';;' + 'z'.repeat(KB8);
    assert.equal(text.includes('\n'), false);
    assert.equal((await hub.post('/hub/api/projects/x/keys', { text }, { page: true })).status, 200);
    assertChunks(programs, text);
  });
});

test('keys from the list and single characters are sent; keys outside the list are refused', { skip: noTmux }, async () => {
  await withSession(async (hub, programs) => {
    for (const key of ['C-b', 'Enter Enter', 'F1', '', 'ab', '\x1b', 'M-x', 'kill-server']) {
      const r = await hub.post('/hub/api/projects/x/keys', { key }, { page: true });
      assert.equal(r.status, 400, `${JSON.stringify(key)}: ${await r.clone().text()}`);
    }
    assert.equal((await hub.post('/hub/api/projects/x/keys', { key: 1 }, { page: true })).status, 400);
    assert.equal((await hub.post('/hub/api/projects/x/keys', {}, { page: true })).status, 400);
    assert.deepEqual(sendKeys(programs), [], 'nothing was sent');
    for (const key of ['Down', 'Enter', 'Escape', 'BTab', 'y', '-', '\u00e9', ';']) {
      const r = await hub.post('/hub/api/projects/x/keys', { key }, { page: true });
      assert.equal(r.status, 200, `${key}: ${await r.clone().text()}`);
    }
    assert.deepEqual(sendKeys(programs), [
      ['send-keys', '-t', '=fw-x:', 'Down'],
      ['send-keys', '-t', '=fw-x:', 'Enter'],
      ['send-keys', '-t', '=fw-x:', 'Escape'],
      ['send-keys', '-t', '=fw-x:', 'BTab'],
      ['send-keys', '-l', '-t', '=fw-x:', '--', 'y'],
      ['send-keys', '-l', '-t', '=fw-x:', '--', '-'],
      ['send-keys', '-l', '-t', '=fw-x:', '--', '\u00e9'],
      ['send-keys', '-t', '=fw-x:', '-H', '3b'],
    ]);
  });
});

test('the wheel scrolls Claude Code\'s own transcript, only while the pane takes mouse events', { skip: noTmux }, async () => {
  await withSession(async (hub, programs) => {
    fs.writeFileSync(path.join(programs.dir, 'tmux-display.txt'), '0 0 0 80 24 0\n');
    assert.equal((await hub.post('/hub/api/projects/x/keys', { key: 'WheelUp' }, { page: true })).status, 409);
    assert.deepEqual(sendKeys(programs), []);
    fs.writeFileSync(path.join(programs.dir, 'tmux-display.txt'), '0 0 0 80 24 1\n');
    assert.equal((await hub.post('/hub/api/projects/x/keys', { key: 'WheelUp' }, { page: true })).status, 200);
    assert.equal((await hub.post('/hub/api/projects/x/keys', { key: 'WheelDown' }, { page: true })).status, 200);
    assert.deepEqual(sendKeys(programs), [
      ['send-keys', '-l', '-t', '=fw-x:', '--', '\x1b[<64;1;1M'],
      ['send-keys', '-l', '-t', '=fw-x:', '--', '\x1b[<65;1;1M'],
    ]);
  });
});

test('only the page types into the session', { skip: noTmux }, async () => {
  await withSession(async (hub, programs) => {
    for (const [action, body] of [['keys', { text: 'yes' }], ['keys', { key: 'Enter' }], ['resize', { cols: 100, rows: 40 }]]) {
      const r = await hub.post(`/hub/api/projects/x/${action}`, body);
      assert.equal(r.status, 403, action);
      const wrong = await hub.post(`/hub/api/projects/x/${action}`, body, { page: 'not-the-key' });
      assert.equal(wrong.status, 403, action);
    }
    assert.deepEqual(programs.calls('tmux').filter((c) => c[0] !== 'has-session'), [], 'tmux was not asked to do anything');
  });
});

test('nothing is typed into a session that is off or stopped', { skip: noTmux }, async () => {
  await withSession(async (hub, programs) => {
    const r = await hub.post('/hub/api/projects/x/keys', { text: 'hello' }, { page: true });
    assert.equal(r.status, 409);
    assert.match((await r.json()).error, /not running/);
    assert.deepEqual(sendKeys(programs), []);
  }, { running: false });
  await withSession(async (hub, programs) => {
    const r = await hub.post('/hub/api/projects/x/keys', { text: 'hello' }, { page: true });
    assert.equal(r.status, 409);
    assert.equal((await r.json()).error, 'Claude Code is not enabled for this project');
    assert.deepEqual(programs.calls('tmux'), [], 'tmux is not even asked');
  }, { settings: { assistant: { engine: 'claude-code', enabled: false } } });
});

test('resize sends the columns and rows, kept within bounds', { skip: noTmux }, async () => {
  await withSession(async (hub, programs) => {
    for (const [cols, rows] of [[100, 40], [5, 3], [9000, 9000], [83.7, 24.2]]) {
      assert.equal((await hub.post('/hub/api/projects/x/resize', { cols, rows }, { page: true })).status, 200);
    }
    assert.equal((await hub.post('/hub/api/projects/x/resize', { cols: 'wide', rows: 40 }, { page: true })).status, 400);
    assert.deepEqual(programs.calls('tmux').filter((c) => c[0] === 'resize-window'), [
      ['resize-window', '-t', '=fw-x:', '-x', '100', '-y', '40'],
      ['resize-window', '-t', '=fw-x:', '-x', '40', '-y', '10'],
      ['resize-window', '-t', '=fw-x:', '-x', '400', '-y', '200'],
      ['resize-window', '-t', '=fw-x:', '-x', '83', '-y', '24'],
    ]);
  });
});

/** Opens the project's screen stream and collects its events: { events: [{ event, data }], close() }. */
async function openScreen(hub, name = 'x') {
  const ctl = new AbortController();
  const res = await fetch(`${hub.url}/hub/api/projects/${name}/screen?token=${hub.token}`, { signal: ctl.signal });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/event-stream/);
  const events = [];
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          const ev = /^event: (.*)$/m.exec(block), data = /^data: (.*)$/m.exec(block);
          if (ev && data) events.push({ event: ev[1], data: JSON.parse(data[1]) });
        }
      }
    } catch { /* closed */ }
  })();
  return { events, close: () => ctl.abort(), of: (name) => events.filter((e) => e.event === name).map((e) => e.data) };
}

test('the screen stream sends only changes', { skip: noTmux }, async () => {
  await withSession(async (hub, programs) => {
    const screenFile = path.join(programs.dir, 'tmux-screen.txt');
    fs.writeFileSync(screenFile, '\x1b[1mWelcome\x1b[0m\n> \n');
    fs.writeFileSync(path.join(programs.dir, 'tmux-display.txt'), '2 1 1 80 24 1\n');
    const s = await openScreen(hub);
    try {
      await until(() => s.of('screen').length >= 1);
      assert.deepEqual(s.of('screen')[0], { text: '\x1b[1mWelcome\x1b[0m\n> ', cursor: { x: 2, y: 1, shown: true }, cols: 80, rows: 24, wheel: true });
      assert.deepEqual(s.of('session'), [{ state: 'running' }]);
      // the same screen, polled again: nothing sent
      const polls = () => programs.calls('tmux').filter((c) => c[0] === 'capture-pane').length;
      const p0 = polls();
      await until(() => polls() >= p0 + 3);
      assert.equal(s.of('screen').length, 1);
      // a new screen: one more
      fs.writeFileSync(screenFile, 'Do you want to create hello.txt?\n> 1. Yes\n  2. No\n');
      await until(() => s.of('screen').length >= 2);
      const p1 = polls();
      await until(() => polls() >= p1 + 3);
      assert.equal(s.of('screen').length, 2);
      assert.equal(s.of('screen')[1].text, 'Do you want to create hello.txt?\n> 1. Yes\n  2. No');
      // only the cursor moved: one more
      fs.writeFileSync(path.join(programs.dir, 'tmux-display.txt'), '0 2 0 80 24 1\n');
      await until(() => s.of('screen').length >= 3);
      assert.deepEqual(s.of('screen')[2].cursor, { x: 0, y: 2, shown: false });
      // every call is exact and reads the visible screen only
      const capture = programs.calls('tmux').find((c) => c[0] === 'capture-pane');
      assert.deepEqual(capture, ['capture-pane', '-p', '-e', '-t', '=fw-x:']);
      const display = programs.calls('tmux').find((c) => c[0] === 'display');
      assert.deepEqual(display, ['display', '-p', '-t', '=fw-x:', '#{cursor_x} #{cursor_y} #{cursor_flag} #{pane_width} #{pane_height} #{mouse_sgr_flag}']);
      // the session stops: the page hears it
      programs.setRunning([]);
      await until(() => s.of('session').length >= 2);
      assert.deepEqual(s.of('session').at(-1), { state: 'stopped' });
    } finally { s.close(); }
    // the last page left: tmux is no longer polled
    await pause(400);
    const after = programs.calls('tmux').length;
    await pause(1500);
    assert.equal(programs.calls('tmux').length, after, 'polling stopped');
  });
});

test('one watcher however many pages watch', { skip: noTmux }, async () => {
  await withSession(async (hub, programs) => {
    fs.writeFileSync(path.join(programs.dir, 'tmux-screen.txt'), 'hello\n');
    const a = await openScreen(hub);
    const b = await openScreen(hub);
    try {
      await until(() => a.of('screen').length >= 1 && b.of('screen').length >= 1);
      assert.equal(b.of('screen')[0].text, 'hello', 'a page that joins gets the screen at once');
      const polls = () => programs.calls('tmux').filter((c) => c[0] === 'capture-pane').length;
      const p0 = polls();
      const t0 = Date.now();
      await pause(1250);
      const rate = (polls() - p0) / ((Date.now() - t0) / 1000);
      assert.ok(rate <= 5, `about 4 polls a second, not one set per page: ${rate.toFixed(1)}`);
    } finally { a.close(); b.close(); }
  });
});

test('a session that is off is never polled; the stream says so', { skip: noTmux }, async () => {
  await withSession(async (hub, programs) => {
    const s = await openScreen(hub);
    try {
      await until(() => s.of('session').length >= 1);
      assert.deepEqual(s.of('session'), [{ state: 'off' }]);
      await pause(600);
      assert.deepEqual(programs.calls('tmux'), [], 'tmux was not asked');
    } finally { s.close(); }
  }, { settings: { assistant: { engine: 'claude-code', enabled: false } } });
});

test('the history comes from the session\'s conversation file, and earlier pages on request', { skip: noTmux }, async () => {
  const id = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
  await withSession(async (hub) => {
    const folder = path.join(hub.claudeDir, 'projects', '-tmp-x');
    fs.mkdirSync(folder, { recursive: true });
    const line = (i) => JSON.stringify({ type: 'user', uuid: 'e' + i, timestamp: '2026-12-04T15:00:00.000Z', message: { content: 'message ' + i } });
    fs.writeFileSync(path.join(folder, id + '.jsonl'), Array.from({ length: 230 }, (_, i) => line(i)).join('\n') + '\n');
    const s = await openScreen(hub);
    try {
      await until(() => s.of('history').length >= 1);
      const first = s.of('history')[0];
      assert.equal(first.reset, true);
      assert.equal(first.more, true);
      assert.equal(first.entries.length, 200);
      assert.equal(first.entries[0].id, 'e30');
      fs.appendFileSync(path.join(folder, id + '.jsonl'), line(230) + '\n');
      await until(() => s.of('history').length >= 2);
      assert.deepEqual(s.of('history')[1].entries.map((e) => e.id), ['e230']);
      const r = await hub.get('/hub/api/projects/x/history?before=e30');
      assert.equal(r.status, 200);
      const page = await r.json();
      assert.deepEqual(page.entries.map((e) => e.id), Array.from({ length: 30 }, (_, i) => 'e' + i));
      assert.equal(page.more, false);
      // the history wants the token like everything else
      assert.equal((await fetch(`${hub.url}/hub/api/projects/x/history?before=e30`)).status, 403);
      assert.equal((await fetch(`${hub.url}/hub/api/projects/x/screen`)).status, 403);
    } finally { s.close(); }
  }, { settings: { sessionId: id } });
});

test('the history follows the conversation only while Claude Code is on', { skip: noTmux }, async () => {
  const id = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
  await withSession(async (hub) => {
    const folder = path.join(hub.claudeDir, 'projects', '-tmp-x');
    fs.mkdirSync(folder, { recursive: true });
    const file = path.join(folder, id + '.jsonl');
    const line = (i) => JSON.stringify({ type: 'user', uuid: 'e' + i, timestamp: '2026-12-04T15:00:00.000Z', message: { content: 'message ' + i } }) + '\n';
    fs.writeFileSync(file, line(0) + line(1));
    const s = await openScreen(hub);
    try {
      await until(() => s.of('session').length >= 1);
      assert.deepEqual(s.of('session'), [{ state: 'off' }]);
      await pause(800);
      assert.equal(s.of('history').length, 0, 'off: the conversation file is not read');
      // turned on: it is read
      assert.equal((await hub.post('/hub/api/projects/x/assistant', { enabled: true }, { page: true })).status, 200);
      await until(() => s.of('history').length >= 1);
      assert.deepEqual(s.of('history')[0].entries.map((e) => e.id), ['e0', 'e1']);
      // turned off: no longer followed
      assert.equal((await hub.post('/hub/api/projects/x/assistant', { enabled: false }, { page: true })).status, 200);
      await until(() => s.of('session').at(-1).state === 'off');
      fs.appendFileSync(file, line(2));
      await pause(1200);
      assert.equal(s.of('history').length, 1, 'off again: nothing more is read');
      // on again: read afresh, with what was written meanwhile
      assert.equal((await hub.post('/hub/api/projects/x/assistant', { enabled: true }, { page: true })).status, 200);
      await until(() => s.of('history').length >= 2);
      const again = s.of('history')[1];
      assert.equal(again.reset, true);
      assert.deepEqual(again.entries.map((e) => e.id), ['e0', 'e1', 'e2']);
    } finally { s.close(); }
  }, { settings: { sessionId: id, assistant: { engine: 'claude-code', enabled: false } } });
});

// ---------- the column ----------

const HOOKS = { md: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])) };
const okFetch = (log) => (url, opts = {}) => {
  log.push({ url, body: opts.body ? JSON.parse(opts.body) : null, headers: opts.headers || {} });
  const payload = /\/api\/projects\/shop$/.test(url) ? PAYLOAD : { ok: true };
  return { ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload) };
};

test('with Claude Code off the column says what enabling means, and Enable turns it on and starts it', async () => {
  const log = [];
  const win = page({ fetch: okFetch(log), floorplan: HOOKS });
  await pause(20);
  const screen = win.__events.find((e) => /\/screen\?/.test(e.url));
  screen.emit('session', { state: 'off' });
  await pause(10);
  const col = win.FloorplanHub.slots.session;
  const text = all(col).map((e) => e.textContent).join(' ');
  assert.match(text, /Claude Code is not enabled for this project/);
  assert.match(text, /reads this project's files and sends them to Anthropic/);
  const [enable] = buttons(col, 'Enable Claude Code');
  assert.ok(enable, 'the Enable button');
  enable.dispatch('click');
  await until(() => log.some((f) => /\/session$/.test(f.url)));
  const posts = log.filter((f) => f.body);
  assert.deepEqual(posts.map((f) => [f.url.replace(/^.*\/shop\//, ''), f.body]), [['assistant', { enabled: true }], ['session', {}]]);
  assert.equal(posts[0].headers['x-hub-page'], 'pk');
});

test('the input sends the chips and the message; Stop sends one Escape at a time', async () => {
  const log = [];
  const win = page({ fetch: okFetch(log), floorplan: HOOKS });
  await pause(20);
  const screen = win.__events.find((e) => /\/screen\?/.test(e.url));
  screen.emit('session', { state: 'running' });
  screen.emit('screen', { text: '> ', cursor: { x: 2, y: 0, shown: true }, cols: 80, rows: 24, wheel: true });
  await pause(10);
  const H = win.FloorplanHub;
  H.select({ kind: 'goal', id: 'g2', label: 'Plan "on" the map' });
  H.select({ kind: 'step', id: 's3', label: 'Save a note' });
  H.select({ kind: 'goal', id: 'g2', label: 'Plan "on" the map' }); // the same again: one chip
  H.select(null);
  await pause(10);
  const col = H.slots.session;
  const chips = all(col).filter((e) => e.classList.contains('hub-chip'));
  assert.equal(chips.length, 2);
  // remove the step's chip
  const [remove] = all(chips[1]).filter((e) => e.tagName === 'BUTTON');
  remove.dispatch('click');
  await pause(10);
  assert.equal(all(col).filter((e) => e.classList.contains('hub-chip')).length, 1);
  const input = all(col).find((e) => e.tagName === 'TEXTAREA');
  input.value = 'What is left?';
  input.dispatch('keydown', { key: 'Enter', shiftKey: false });
  await until(() => log.some((f) => /\/keys$/.test(f.url)));
  const keys = log.filter((f) => /\/keys$/.test(f.url));
  assert.deepEqual(keys.map((k) => k.body), [{ text: `[goal g2 "Plan 'on' the map"] What is left?` }]);
  assert.equal(keys[0].headers['x-hub-page'], 'pk');
  assert.equal(input.value, '', 'the input is cleared');
  // Stop: one Escape, then a pause before the next
  const [stop] = buttons(col, 'Stop');
  stop.dispatch('click');
  stop.dispatch('click');
  await pause(20);
  assert.deepEqual(log.filter((f) => /\/keys$/.test(f.url)).slice(1).map((k) => k.body), [{ key: 'Escape' }]);
  assert.equal(stop.disabled, true, 'Stop waits a moment before it can send again');
});

test('a click into the screen sends keys straight to the pane until Escape', async () => {
  const log = [];
  const win = page({ fetch: okFetch(log), floorplan: HOOKS });
  await pause(20);
  const screen = win.__events.find((e) => /\/screen\?/.test(e.url));
  screen.emit('session', { state: 'running' });
  screen.emit('screen', { text: 'Do you want to proceed?\n> 1. Yes\n  2. No', cursor: { x: 0, y: 0, shown: false }, cols: 80, rows: 24, wheel: true });
  await pause(10);
  const col = win.FloorplanHub.slots.session;
  const term = all(col).find((e) => e.classList.contains('hub-term'));
  assert.match(term.children.find((c) => c.classList.contains('hub-term-text')).innerHTML, /Do you want to proceed\?/);
  term.dispatch('click');
  term.dispatch('keydown', { key: 'ArrowDown' });
  term.dispatch('keydown', { key: 'Enter' });
  term.dispatch('keydown', { key: 'y' });
  term.dispatch('keydown', { key: 'c', ctrlKey: true }); // not sent: the browser's own
  term.dispatch('keydown', { key: 'Escape' }); // leaves, sends nothing
  term.dispatch('keydown', { key: 'n' }); // no longer sent
  term.dispatch('wheel', { deltaY: -40 });
  await until(() => log.filter((f) => /\/keys$/.test(f.url)).length >= 4);
  await pause(30);
  assert.deepEqual(log.filter((f) => /\/keys$/.test(f.url)).map((k) => k.body), [{ key: 'Down' }, { key: 'Enter' }, { key: 'y' }, { key: 'WheelUp' }]);
});

test('a send that fails keeps the message and its chips', async () => {
  const log = [];
  const failing = (url, opts = {}) => {
    log.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
    const out = /\/api\/projects\/shop$/.test(url) ? PAYLOAD : /\/keys$/.test(url) ? { ok: false, error: 'tmux could not send it.' } : { ok: true };
    return { ok: true, status: 200, json: async () => out, text: async () => JSON.stringify(out) };
  };
  const win = page({ fetch: failing, floorplan: HOOKS });
  await pause(20);
  const screen = win.__events.find((e) => /\/screen\?/.test(e.url));
  screen.emit('session', { state: 'running' });
  await pause(10);
  win.FloorplanHub.select({ kind: 'goal', id: 'g2', label: 'Plan on the map' });
  await pause(10);
  const col = win.FloorplanHub.slots.session;
  const input = all(col).find((e) => e.tagName === 'TEXTAREA');
  input.value = 'What is left?';
  input.dispatch('keydown', { key: 'Enter', shiftKey: false });
  await until(() => log.some((f) => /\/keys$/.test(f.url)));
  await pause(20);
  assert.equal(input.value, 'What is left?', 'the message is back');
  const chips = all(col).filter((e) => e.classList.contains('hub-chip'));
  assert.equal(chips.length, 1, 'the chip is back');
  assert.ok(all(col).some((e) => e.textContent === 'tmux could not send it.'), 'and the page says why');
});

test('the screen is drawn legibly on the light theme', async () => {
  const win = page({ fetch: okFetch([]), floorplan: HOOKS });
  win.document.documentElement.setAttribute('data-theme', 'light');
  await pause(20);
  const screen = win.__events.find((e) => /\/screen\?/.test(e.url));
  screen.emit('session', { state: 'running' });
  screen.emit('screen', { text: '\x1b[38;5;153m> 1. Yes\x1b[0m', cursor: { x: 0, y: 0, shown: false }, cols: 80, rows: 24, wheel: true });
  await pause(10);
  const term = all(win.FloorplanHub.slots.session).find((e) => e.classList.contains('hub-term'));
  const html = term.children.find((c) => c.classList.contains('hub-term-text')).innerHTML;
  assert.ok(ratio(fgOf(html), win.FloorplanHub.lib.TERM_LIGHT.bg) >= 4.5, html);
});
