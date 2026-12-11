// The map's global shortcuts must leave text boxes alone (the hub's chat box is a TEXTAREA).
// No harness runs viewer.html whole, so this extracts its typingIn helper and keydown handler and runs them
// against stand-ins; the 40-tour.js handler is checked as a source check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// import.meta.dirname arrived in Node 20.11; CI still runs Node 18
const HERE = path.dirname(fileURLToPath(import.meta.url));
import vm from 'node:vm';

const ASSETS = path.join(HERE, '..', 'skills', 'floorplan', 'assets');
const html = fs.readFileSync(path.join(ASSETS, 'viewer.html'), 'utf8');

function rig() {
  const helper = html.match(/^const typingIn = .*;$/m);
  const start = html.indexOf("window.addEventListener('keydown', (ev) => {\n  if (pal.classList");
  const end = html.indexOf('\n});\n', start) + 4;
  assert.ok(helper && start > 0 && end > start, 'viewer.html keydown handler and typingIn helper found');
  const calls = [];
  const cl = (open) => ({ contains: (c) => (c === 'open' ? open : false), remove() {} });
  let handler;
  const ctx = vm.createContext({
    window: { addEventListener: (t, fn) => { if (t === 'keydown') handler = fn; } },
    pal: { classList: cl(false) }, fm: { classList: cl(false) }, legendEl: { classList: cl(false) }, ctxEl: { hidden: true },
    document: { body: { classList: cl(false) } },
    state: { selected: 'n1', flow: null }, isPhone: () => false,
    $: () => ({ click: () => calls.push('panel') }),
    openPalette: () => calls.push('palette'), up: () => calls.push('up'), fit: () => calls.push('fit'),
    open: () => calls.push('open'), zoomBy: () => calls.push('zoom'), closeMenu() {}, closeSheet() {}, stopFlow() {}, select() {},
  });
  vm.runInContext(helper[0] + '\n' + html.slice(start, end), ctx);
  return { fire(target, key, extra = {}) {
    let prevented = false;
    handler({ key, target, preventDefault: () => { prevented = true; }, ...extra });
    return prevented;
  }, calls };
}

const KEYS = ['Backspace', '/', 'Enter', 'f', 'p', '-', '='];
const fields = {
  textarea: { tagName: 'TEXTAREA' }, input: { tagName: 'INPUT' }, select: { tagName: 'SELECT' },
  // the strip's From and To fields
  'date field': { tagName: 'INPUT', type: 'date' },
  contentEditable: { tagName: 'DIV', isContentEditable: true },
};

for (const [name, el] of Object.entries(fields)) {
  test(`map shortcuts ignore keys typed in a ${name}`, () => {
    const r = rig();
    for (const k of KEYS) assert.equal(r.fire(el, k), false, `${k} not prevented`);
    assert.deepEqual(r.calls, []);
  });
}

test('map shortcuts ignore keys while an IME composition is in progress', () => {
  const r = rig();
  for (const k of KEYS) r.fire({ tagName: 'BODY' }, k, { isComposing: true });
  assert.deepEqual(r.calls, []);
});

test('the same keys on the page body still work', () => {
  const r = rig();
  const body = { tagName: 'BODY', isContentEditable: false };
  assert.equal(r.fire(body, 'Backspace'), true);
  assert.equal(r.fire(body, '/'), true);
  r.fire(body, 'Enter'); r.fire(body, 'f'); r.fire(body, 'p'); r.fire(body, '-');
  assert.deepEqual(r.calls, ['up', 'palette', 'open', 'fit', 'panel', 'zoom']);
});

test('the tour handler uses the same helper', () => {
  const tour = fs.readFileSync(path.join(ASSETS, 'ui', '40-tour.js'), 'utf8');
  assert.match(tour, /SC\.typingIn\(ev\.target\)/);
  // a key aimed at an open menu (Settings, from the hub) is the menu's, not the tour's
  assert.match(tour, /closest\('\.menu\.open'\)/);
  assert.match(tour, /t === document\.body/, 'with the keyboard on the page itself while a menu is open, too');
  assert.doesNotMatch(tour, /tagName === 'INPUT'/);
  assert.match(html, /window\.Floorplan = Object\.freeze\(\{[^}]*typingIn/);
});
