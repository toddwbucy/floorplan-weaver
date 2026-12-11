// Step t49: the hub's preferences (hub/lib/preferences.mjs), saved for the whole hub in the state folder and changed
// only by the page, and the Settings button beside Health (ui/80-hub-settings.js), which holds them and the Claude
// Code session picker.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { cleanup, REPO, importFile } from './helpers.mjs';
import { withHub, loadUi, element } from './hub-helpers.mjs';

const prefs = await importFile(path.join(REPO, 'hub', 'lib', 'preferences.mjs'));
const { computeProject } = await importFile(path.join(REPO, 'hub', 'lib', 'computed.mjs'));
const { defaultSettings, writeJsonAtomic, projectDir } = await importFile(path.join(REPO, 'hub', 'lib', 'state.mjs'));

const plain = (x) => JSON.parse(JSON.stringify(x));
const tick = () => new Promise((r) => setTimeout(r, 20));
const all = (el) => [el, ...(el.children || []).flatMap(all)];
const textOf = (el) => all(el).map((x) => x.textContent || '').join(' ');
const buttons = (el, word) => all(el).filter((x) => x.tagName === 'BUTTON' && x.textContent === word);
const radios = (el) => all(el).filter((x) => x.tagName === 'INPUT' && x.type === 'radio');

let root, stateDir, env;
before(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-settings-root-'));
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-settings-state-'));
  env = { FLOORPLAN_HUB_STATE: stateDir };
});
after(() => { cleanup(root); fs.rmSync(stateDir, { recursive: true, force: true }); });

// ---------- hub/lib/preferences.mjs ----------
const freshEnv = () => ({ FLOORPLAN_HUB_STATE: fs.mkdtempSync(path.join(stateDir, 'p-')) });

test('a missing, broken or unknown preferences file gives the defaults', () => {
  const e = freshEnv();
  assert.deepEqual(prefs.readPreferences(e), { follow: 'every', focus: 'open', version: 0 });
  const file = prefs.preferencesFile(e);
  assert.equal(file, path.join(e.FLOORPLAN_HUB_STATE, 'preferences.json'));
  fs.writeFileSync(file, '{ not json');
  assert.deepEqual(prefs.readPreferences(e), { follow: 'every', focus: 'open', version: 0 });
  fs.writeFileSync(file, JSON.stringify({ follow: 'sometimes', other: 1, version: -3 }));
  assert.deepEqual(prefs.readPreferences(e), { follow: 'every', focus: 'open', version: 0 });
  fs.writeFileSync(file, JSON.stringify(['button']));
  assert.deepEqual(prefs.readPreferences(e), { follow: 'every', focus: 'open', version: 0 });
  fs.writeFileSync(file, JSON.stringify({ follow: 'button', focus: 'open', version: 'x' }));
  assert.deepEqual(prefs.readPreferences(e), { follow: 'button', focus: 'open', version: 0 });
  fs.writeFileSync(file, JSON.stringify({ follow: 'button', focus: 'open', version: 7 }));
  assert.deepEqual(prefs.readPreferences(e), { follow: 'button', focus: 'open', version: 7 });
});

test('a change is saved and read back, numbered; an unknown key or value is refused with the reason', () => {
  const e = freshEnv();
  const r = prefs.writePreferences({ follow: 'button' }, e);
  assert.equal(r.ok, true);
  const v1 = r.preferences.version;
  assert.deepEqual(plain(r.preferences), { follow: 'button', focus: 'open', version: v1 });
  assert.deepEqual(prefs.readPreferences(e), { follow: 'button', focus: 'open', version: v1 });
  const v2 = prefs.writePreferences({ follow: 'every' }, e).preferences.version;
  assert.ok(v2 > v1, 'each save gets a higher number');
  const bad = prefs.writePreferences({ follow: 'sometimes' }, e);
  assert.equal(bad.ok, false);
  assert.equal(bad.status, 400);
  assert.match(bad.problems.join(' '), /follow.*every.*button/);
  const unknown = prefs.writePreferences({ colour: 'red' }, e);
  assert.equal(unknown.ok, false);
  assert.match(unknown.problems.join(' '), /colour/);
  assert.equal(prefs.writePreferences({ version: 99 }, e).ok, false, 'the number is the hub\'s own');
  for (const notObject of [null, [], 'every', 3]) assert.equal(prefs.writePreferences(notObject, e).ok, false);
  assert.equal(prefs.writePreferences({}, e).ok, false, 'a change that changes nothing is refused');
  assert.deepEqual(prefs.readPreferences(e), { follow: 'every', focus: 'open', version: v2 }, 'a refused change leaves the file alone');
});

test('the focus a page opens on is a preference: Open unless Finished or All is saved, anything else refused', () => {
  const e = freshEnv();
  assert.equal(prefs.readPreferences(e).focus, 'open');
  const r = prefs.writePreferences({ focus: 'finished' }, e);
  assert.equal(r.ok, true);
  assert.equal(r.preferences.focus, 'finished');
  assert.equal(r.preferences.follow, 'every', 'the other preference keeps its value');
  assert.equal(prefs.writePreferences({ focus: 'all', follow: 'button' }, e).preferences.focus, 'all');
  const bad = prefs.writePreferences({ focus: 'closed' }, e);
  assert.equal(bad.ok, false);
  assert.match(bad.problems.join(' '), /focus must be open, finished or all\./);
  fs.writeFileSync(prefs.preferencesFile(e), JSON.stringify({ follow: 'button', focus: 'sideways', version: 5 }));
  assert.equal(prefs.readPreferences(e).focus, 'open', 'an unknown saved focus reads as Open');
});

test('save numbers keep rising after preferences.json is deleted, and never go back', () => {
  const e = freshEnv();
  const file = prefs.preferencesFile(e);
  const first = prefs.writePreferences({ follow: 'button' }, e).preferences.version;
  fs.rmSync(file);
  const after = prefs.writePreferences({ follow: 'every' }, e).preferences.version;
  assert.ok(after > first, 'a save after the reset is numbered above one before it');
  fs.writeFileSync(file, JSON.stringify({ follow: 'every', focus: 'open', version: Date.now() + 3600000 })); // a clock that was ahead
  const ahead = prefs.readPreferences(e).version;
  assert.equal(prefs.writePreferences({ follow: 'button' }, e).preferences.version, ahead + 1);
});

test('a save number edited by hand to a huge value holds at the ceiling: the numbers never go back and stay safe', () => {
  for (const edited of [2 ** 52 - 2, 2 ** 52, 2 ** 52 + 1, Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER]) {
    const e = freshEnv();
    fs.writeFileSync(prefs.preferencesFile(e), JSON.stringify({ follow: 'every', focus: 'open', version: edited }));
    let last = -1;
    for (let i = 0; i < 4; i++) {
      const v = prefs.writePreferences({ follow: i % 2 ? 'every' : 'button' }, e).preferences.version;
      assert.ok(Number.isSafeInteger(v) && v >= last && v <= 2 ** 52, `edited ${edited}, save ${i}: ${v} after ${last}`);
      assert.ok(v >= Math.min(edited, 2 ** 52), 'never below the number the file held');
      assert.equal(prefs.readPreferences(e).version, v);
      last = v;
    }
  }
});

test('a change keeps the other saved values and leaves no temporary file', () => {
  const e = freshEnv();
  const file = prefs.preferencesFile(e);
  fs.writeFileSync(file, JSON.stringify({ follow: 'button', later: 'kept' }));
  assert.equal(prefs.writePreferences({ follow: 'every' }, e).ok, true);
  const back = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual({ ...back, version: 0 }, { follow: 'every', later: 'kept', version: 0 }, 'a value a newer hub saved stays');
  assert.ok(back.version > 0);
  assert.deepEqual(fs.readdirSync(e.FLOORPLAN_HUB_STATE), ['preferences.json']);
});

// ---------- the hub ----------
function openEvents(url) {
  const seen = [];
  let waiter = null, buf = '';
  const check = () => {
    if (!waiter) return;
    const i = seen.findIndex((x) => waiter.want(x.event, x.data));
    if (i >= 0) { const { data } = seen[i]; seen.splice(0, i + 1); clearTimeout(waiter.timer); waiter.resolve(data); waiter = null; }
  };
  const req = http.get(url, (res) => {
    res.setEncoding('utf8');
    res.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const event = /^event: (.*)$/m.exec(block)?.[1];
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (event && data) seen.push({ event, data: JSON.parse(data) });
      }
      check();
    });
  });
  req.on('error', () => {});
  return {
    next(want, ms) {
      return new Promise((resolve, reject) => {
        waiter = { want, resolve, reject, timer: setTimeout(() => { waiter = null; reject(new Error(`no matching event within ${ms} ms`)); }, ms) };
        check();
      });
    },
    close: () => req.destroy(),
  };
}

test('only the page changes the preferences, and every open project hears the change', async () => {
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-settings-other-'));
  try {
    await withHub(async (hub) => {
      const API = '/hub/api/projects';
      assert.equal((await (await hub.get(`${API}/shop`)).json()).preferences.follow, 'every');
      const refused = await hub.post(`${API}/shop/preferences`, { follow: 'button' });
      assert.equal(refused.status, 403);
      const bad = await hub.post(`${API}/shop/preferences`, { follow: 'sometimes' }, { page: true });
      assert.equal(bad.status, 400);
      const events = openEvents(`${hub.url}${API}/notes/events?token=${hub.token}`);
      try {
        await events.next((e) => e === 'plan', 3000);
        const heard = events.next((e, d) => e === 'plan' && d.preferences && d.preferences.follow === 'button', 3000);
        const ok = await hub.post(`${API}/shop/preferences`, { follow: 'button' }, { page: true });
        assert.equal(ok.status, 200);
        const answer = (await ok.json()).preferences;
        assert.equal(answer.follow, 'button');
        assert.ok(Number.isSafeInteger(answer.version) && answer.version > 0);
        await heard; // changed through the shop page, heard on the notes page
      } finally { events.close(); }
      assert.equal((await (await hub.get(`${API}/notes`)).json()).preferences.follow, 'button');
      assert.equal(JSON.parse(fs.readFileSync(path.join(hub.stateDir, 'preferences.json'), 'utf8')).follow, 'button');
    }, { projects: [{ name: 'shop', root }, { name: 'notes', root: other }] });
  } finally { cleanup(other); }
});

// ---------- the page: ui/80-hub-settings.js ----------
const FILES = ['70-hub.js', '71-hub-layout.js', '72-hub-goalrow.js', '77-hub-tray.js', '80-hub-settings.js'];
const HUB = { base: '/hub/', token: 'tok', project: 'shop', pageKey: 'pk', mapBase: '/p/shop/' };
const SEEN = { id: 's-1', pid: 7, started: '2026-12-07T15:02:00.000Z', source: 'startup', lastPrompt: '2026-12-07T16:14:00.000Z', remoteId: null };

let base = null;
async function basePayload() {
  if (base) return base;
  writeJsonAtomic(path.join(projectDir('shop', env), 'hub.json'), defaultSettings('shop', root));
  writeJsonAtomic(path.join(projectDir('shop', env), 'plan.json'), { goals: [], steps: [], rulings: [] });
  base = plain(await computeProject('shop', { map: null }, env));
  return base;
}

/** The page with Settings, a Health button in the header before it, and the hub's answer to a save. */
async function page({ preferences = { follow: 'every' }, pairing = { paired: SEEN, recent: [SEEN], items: [], armed: [] }, save = null, hold = null } = {}) {
  const log = [];
  let version = preferences.version || 0;
  const p = { ...(await basePayload()), preferences, pairing };
  const hdr = element('div');
  const health = element('button');
  health.id = 'btn-health';
  hdr.appendChild(health);
  const later = element('button');
  hdr.appendChild(later);
  for (const b of [health, later]) b.parentNode = hdr;
  Object.defineProperty(health, 'nextSibling', { get: () => hdr.children[hdr.children.indexOf(health) + 1] || null });
  hdr.insertBefore = (kid, ref) => {
    hdr.children = hdr.children.filter((k) => k !== kid);
    const i = ref ? hdr.children.indexOf(ref) : -1;
    if (i < 0) hdr.children.push(kid); else hdr.children.splice(i, 0, kid);
    kid.parentNode = hdr;
    return kid;
  };
  let settingsBtn = null, stagedBtn = null;
  const win = loadUi(FILES, {
    hub: HUB,
    elements: { 'btn-health': health },
    floorplan: {
      addHeaderButton: ({ id, label, onClick }) => {
        const b = element('button');
        b.id = id; b.textContent = label; b.parentNode = hdr;
        Object.defineProperty(b, 'nextSibling', { get: () => hdr.children[hdr.children.indexOf(b) + 1] || null });
        hdr.appendChild(b);
        b.addEventListener('click', (ev) => onClick && onClick(ev, b));
        if (id === 'btn-settings') settingsBtn = b;
        if (id === 'btn-staged') stagedBtn = b;
        return b;
      },
    },
    fetch: (url, opts = {}) => {
      if (opts.method === 'POST') {
        const body = JSON.parse(opts.body);
        log.push({ url, body, headers: opts.headers || {} });
        const answer = save || { status: 200, data: { ok: true, preferences: { ...preferences, ...body, version: ++version } } };
        // hold: an array the test fills with a release function per save, to answer them in any order
        const wait = hold && /\/preferences$/.test(url) ? new Promise((r) => hold.push(r)) : null;
        return { ok: answer.status < 400, status: answer.status, json: async () => { if (wait) await wait; return answer.data; }, text: async () => JSON.stringify(answer.data) };
      }
      return { ok: true, status: 200, json: async () => p, text: async () => JSON.stringify(p) };
    },
  });
  await tick();
  const menu = () => all(win.document.body).find((x) => x.classList && x.classList.contains('hub-set'));
  const open = async () => { settingsBtn.dispatch('click'); await tick(); return menu(); };
  const stagedMenu = () => all(win.document.body).find((x) => x.classList && x.classList.contains('hub-stg'));
  return { win, H: win.FloorplanHub, hdr, health, settingsBtn, stagedBtn, stagedMenu, open, menu, log, payload: p };
}

test('the Settings button sits right after Health', async () => {
  const { hdr, health, settingsBtn } = await page();
  assert.ok(settingsBtn, 'a Settings button');
  assert.equal(settingsBtn.textContent, 'Settings');
  assert.equal(hdr.children.indexOf(settingsBtn), hdr.children.indexOf(health) + 1);
});

test('the saved choice sets whether a pick moves the map', async () => {
  const every = await page({ preferences: { follow: 'every' } });
  assert.equal(every.H.lib.follow, true);
  const button = await page({ preferences: { follow: 'button' } });
  assert.equal(button.H.lib.follow, false);
  const m = await button.open();
  const [goes, stays] = radios(m);
  assert.equal(goes.checked, false);
  assert.equal(stays.checked, true);
  assert.match(textOf(m), /When you pick something/);
  assert.match(textOf(m), /The map goes to its work/);
  assert.match(textOf(m), /The map stays until you press Review on map or Show on map/);
  // a change from another page arrives with the next payload
  button.win.__events[0].emit('plan', { ...button.payload, preferences: { follow: 'every' } });
  await tick();
  assert.equal(button.H.lib.follow, true);
  assert.equal(radios(button.menu())[0].checked, true, 'the open menu shows it too');
});

test('picking a choice saves it with the page key', async () => {
  const { open, log, H } = await page();
  const m = await open();
  const stays = radios(m)[1];
  stays.checked = true;
  stays.dispatch('change');
  await tick();
  const saves = log.filter((x) => /\/projects\/shop\/preferences$/.test(x.url));
  assert.deepEqual(plain(saves.map((x) => x.body)), [{ follow: 'button' }]);
  assert.equal(saves[0].headers['x-hub-page'], 'pk');
  assert.equal(H.lib.follow, false, 'in force at once, before the next payload');
});

test('a failed save keeps the old choice marked and says why', async () => {
  const { open, menu, H } = await page({ save: { status: 400, data: { ok: false, problems: ['follow must be every or button.'] } } });
  const m = await open();
  const stays = radios(m)[1];
  stays.checked = true;
  stays.dispatch('change');
  await tick();
  assert.equal(radios(menu())[0].checked, true);
  assert.equal(radios(menu())[1].checked, false);
  assert.equal(H.lib.follow, true);
  assert.match(textOf(menu()), /follow must be every or button\./);
});

test('the menu closes with Escape, with a click outside it, or with the button', async () => {
  const { win, open, menu, settingsBtn } = await page();
  await open();
  assert.equal(menu().classList.contains('open'), true);
  win.document.dispatch('keydown', { key: 'Escape', stopImmediatePropagation() {} });
  assert.equal(menu().classList.contains('open'), false);
  await open();
  win.document.dispatch('pointerdown', { target: element('div') });
  assert.equal(menu().classList.contains('open'), false);
  await open();
  settingsBtn.dispatch('click');
  await tick();
  assert.equal(menu().classList.contains('open'), false);
});

test('the Claude Code session picker is in Settings, and not in the Staged menu', async () => {
  const other = { ...SEEN, id: 's-2', started: '2026-12-07T14:00:00.000Z', lastPrompt: null };
  const { open, log, stagedBtn, stagedMenu } = await page({ pairing: { paired: { ...SEEN, remoteId: 'session_01abc' }, recent: [SEEN, other], items: [], armed: [] } });
  const m = await open();
  const text = textOf(m);
  assert.match(text, /Claude Code session/);
  assert.match(text, /Paired with the session started ([A-Z][a-z]{2} \d{1,2}, )?\d{1,2}:02 (AM|PM), last message ([A-Z][a-z]{2} \d{1,2}, )?\d{1,2}:14 (AM|PM)/);
  assert.match(text, /Other sessions here/);
  const link = all(m).find((x) => x.tagName === 'A' && x.textContent === 'Open in claude.ai');
  assert.equal(link.getAttribute('href'), 'https://claude.ai/code/session_01abc');
  buttons(m, 'Pair this one')[0].dispatch('click');
  await tick();
  assert.deepEqual(plain(log.filter((x) => /\/pair\/pick$/.test(x.url)).map((x) => x.body)), [{ sessionId: 's-2' }]);
  stagedBtn.dispatch('click');
  await tick();
  const tray = textOf(stagedMenu());
  assert.doesNotMatch(tray, /Paired with|Other sessions here|No session paired/);
  assert.match(tray, /Nothing is staged\./);
});

test('Staged sits right after Settings, and opening one menu closes the other', async () => {
  const { hdr, health, settingsBtn, stagedBtn, open, menu, stagedMenu } = await page();
  // the tray's file loads before Settings': its button moves once Settings is in the header, ahead of a button
  // added between them (the header's later button sat after Health before either was added)
  assert.deepEqual(hdr.children.slice(0, 3), [health, settingsBtn, stagedBtn]);
  assert.equal(hdr.children.length, 4, 'and the later button follows them');
  await open();
  assert.equal(menu().classList.contains('open'), true);
  stagedBtn.dispatch('click');
  await tick();
  assert.equal(stagedMenu().classList.contains('open'), true);
  assert.equal(menu().classList.contains('open'), false, 'Settings closed when Staged opened');
  await open();
  assert.equal(menu().classList.contains('open'), true);
  assert.equal(stagedMenu().classList.contains('open'), false, 'and the other way round');
});

test('Settings picks the focus the page opens in, saved like the other choice', async () => {
  const { open, log, H } = await page({ preferences: { follow: 'every', focus: 'open' } });
  const m = await open();
  assert.match(textOf(m), /The page opens on/);
  const focus = radios(m).filter((r) => r.name === 'hub-set-focus');
  assert.deepEqual(focus.map((r) => r.value), ['open', 'finished', 'all']);
  assert.deepEqual(focus.map((r) => r.checked), [true, false, false]);
  focus[2].checked = true; focus[2].dispatch('change');
  await tick();
  assert.deepEqual(plain(log.filter((x) => /\/preferences$/.test(x.url)).map((x) => x.body)), [{ focus: 'all' }]);
  assert.equal(radios(m).filter((r) => r.name === 'hub-set-focus')[2].checked, true);
  assert.equal(radios(m).filter((r) => r.name === 'hub-set-follow')[0].checked, true, 'the other choice is untouched');
  assert.equal(H.payload.preferences.focus, 'open', 'the page data changes when the hub sends it');
});

test('with no session paired, Settings says how to pair one', async () => {
  const { open } = await page({ pairing: { paired: null, recent: [], items: [], armed: [] } });
  const m = await open();
  assert.match(textOf(m), /No session paired\. Open Claude Code in .+ to pair one\./);
});

test('Escape closes only the menu: the map keeps its selection', async () => {
  const { win, open, menu } = await page();
  await open();
  let stopped = false;
  win.document.dispatch('keydown', { key: 'Escape', stopImmediatePropagation() { stopped = true; } });
  assert.equal(menu().classList.contains('open'), false);
  assert.equal(stopped, true, 'the viewer does not also clear its selection or go up a level');
  // closed, Escape is the viewer's again
  stopped = false;
  win.document.dispatch('keydown', { key: 'Escape', stopImmediatePropagation() { stopped = true; } });
  assert.equal(stopped, false);
});

test('a saved choice keeps the keyboard on it', async () => {
  const { open, menu } = await page();
  const m = await open();
  const stays = radios(m)[1];
  stays.focus(); // a click or an arrow key on a choice puts the keyboard on it
  stays.checked = true;
  stays.dispatch('change');
  await tick();
  assert.equal(radios(menu())[1].focused, true);
});

test('a press anywhere outside closes the menu, even on a map card that stops the click', async () => {
  const { win, open, menu } = await page();
  const m = await open();
  win.document.dispatch('pointerdown', { target: radios(m)[1] });
  assert.equal(menu().classList.contains('open'), true, 'a press inside keeps it open');
  win.document.dispatch('pointerdown', { target: element('div') });
  assert.equal(menu().classList.contains('open'), false);
});

test('while the menu is open, the viewer\'s keyboard shortcuts stay out of it', async () => {
  const { win, open } = await page();
  await open();
  let stopped = false;
  win.document.dispatch('keydown', { key: 'Enter', stopPropagation() { stopped = true; }, stopImmediatePropagation() {} });
  assert.equal(stopped, true);
});

test('opening moves the keyboard to the marked choice; Escape gives it back to the button', async () => {
  const { win, open, settingsBtn } = await page({ preferences: { follow: 'button' } });
  assert.equal(settingsBtn.getAttribute('aria-expanded'), 'false');
  const m = await open();
  assert.equal(radios(m)[1].focused, true);
  assert.equal(settingsBtn.getAttribute('aria-expanded'), 'true');
  win.document.dispatch('keydown', { key: 'Escape', stopImmediatePropagation() {}, stopPropagation() {} });
  assert.equal(settingsBtn.focused, true);
  assert.equal(settingsBtn.getAttribute('aria-expanded'), 'false');
});

test('new page data while the menu is open keeps the keyboard where it was', async () => {
  const { win, open, menu, payload } = await page();
  const m = await open();
  radios(m)[1].focus();
  win.__events[0].emit('plan', { ...payload, preferences: { follow: 'every' } });
  await tick();
  assert.equal(radios(menu())[1].focused, true);
});

test('the newest choice wins over a late answer and over page data from before it', async () => {
  const hold = [];
  const { win, open, menu, H, payload } = await page({ hold });
  const m = await open();
  const pick = (i) => { const r = radios(menu())[i]; r.checked = true; r.dispatch('change'); };
  pick(1); // stays
  await tick();
  // page data computed before the save lands says every: it does not undo the choice in flight
  win.__events[0].emit('plan', { ...payload, preferences: { follow: 'every' } });
  await tick();
  assert.equal(H.lib.follow, false);
  pick(0); // and back to goes, before the first answer
  await tick();
  hold[1](); await tick(); // the newer answer first
  hold[0](); await tick(); // then the older one, late
  assert.equal(H.lib.follow, true, 'the late answer does not put the older choice back');
  assert.equal(radios(menu())[0].checked, true);
  assert.ok(m);
});

test('focus moving outside closes the menu, and keys outside it are the page\'s again', async () => {
  const { win, open, menu, settingsBtn } = await page();
  await open();
  const outside = element('button');
  let stopped = false;
  win.document.dispatch('keydown', { key: 'Enter', target: outside, stopPropagation() { stopped = true; }, stopImmediatePropagation() {} });
  assert.equal(stopped, false, 'a key aimed outside the menu is left alone');
  win.document.dispatch('focusin', { target: outside });
  assert.equal(menu().classList.contains('open'), false);
  assert.equal(settingsBtn.focused, undefined, 'closing that way does not pull the keyboard back');
});

test('a click on the page itself (another menu opening) closes Settings', async () => {
  const { win, open, menu } = await page();
  await open();
  win.document.dispatch('click', { target: win.document.body });
  assert.equal(menu().classList.contains('open'), false);
});

test('after Pair this one, the keyboard stays in the menu', async () => {
  const other = { ...SEEN, id: 's-2', started: '2026-12-07T14:00:00.000Z', lastPrompt: null };
  const { win, open, menu, payload } = await page({ pairing: { paired: SEEN, recent: [SEEN, other], items: [], armed: [] } });
  const m = await open();
  const pair = buttons(m, 'Pair this one')[0];
  pair.focus();
  pair.dispatch('click');
  await tick();
  // the hub pairs it: its button is gone with the next payload
  win.__events[0].emit('plan', { ...payload, preferences: { follow: 'every' }, pairing: { paired: other, recent: [SEEN, other], items: [], armed: [] } });
  await tick();
  assert.equal(radios(menu())[0].focused, true);
});

test('the keyboard on Open in claude.ai stays there when new page data arrives', async () => {
  const pairing = { paired: { ...SEEN, remoteId: 'session_01abc' }, recent: [SEEN], items: [], armed: [] };
  const { win, open, menu, payload } = await page({ pairing });
  const m = await open();
  all(m).find((x) => x.tagName === 'A' && x.textContent === 'Open in claude.ai').focus();
  win.__events[0].emit('plan', { ...payload, preferences: { follow: 'every' }, pairing });
  await tick();
  assert.equal(all(menu()).find((x) => x.tagName === 'A').focused, true);
});

test('a newer save from another page wins over this page\'s slower answer', async () => {
  const hold = [];
  const { win, open, menu, H, payload } = await page({ hold, preferences: { follow: 'every', focus: 'open', version: 3 } });
  const m = await open();
  const r = radios(m)[1]; r.checked = true; r.dispatch('change'); // this page saves stays: its answer will be number 4
  await tick();
  // another page saved goes after it, number 5, and its page data arrives first
  win.__events[0].emit('plan', { ...payload, preferences: { follow: 'every', focus: 'open', version: 5 } });
  await tick();
  hold[0](); await tick(); // this page's answer (number 4) comes late
  assert.equal(H.lib.follow, true, 'the newer save stands');
  assert.equal(radios(menu())[0].checked, true);
});

test('after preferences.json is reset by hand, the page follows the hub again', async () => {
  const { win, open, menu, H, payload } = await page({ preferences: { follow: 'button', focus: 'open', version: 5 } });
  win.__events[0].emit('plan', { ...payload, preferences: { follow: 'every', focus: 'open', version: 0 } }); // the file was removed
  await tick();
  assert.equal(H.lib.follow, true, 'the hub\'s page data is taken as it comes');
  const m = await open();
  const r = radios(m)[1]; r.checked = true; r.dispatch('change'); // saved as number 1 now
  await tick();
  assert.equal(H.lib.follow, false, 'the click stands');
  assert.equal(radios(menu())[1].checked, true);
});

test('at the ceiling, another page\'s later save with the same number wins over this page\'s late answer', async () => {
  const hold = [];
  const CAP = 2 ** 52;
  const { win, open, menu, H, payload } = await page({ hold, save: { status: 200, data: { ok: true, preferences: { follow: 'button', focus: 'open', version: CAP } } }, preferences: { follow: 'every', focus: 'open', version: CAP } });
  const m = await open();
  const r = radios(m)[1]; r.checked = true; r.dispatch('change'); // this page saves stays: answered at the ceiling
  await tick();
  win.__events[0].emit('plan', { ...payload, preferences: { follow: 'button', focus: 'open', version: CAP } }); // its own save
  win.__events[0].emit('plan', { ...payload, preferences: { follow: 'every', focus: 'open', version: CAP } }); // then another page's
  await tick();
  hold[0](); await tick(); // this page's answer comes last
  assert.equal(H.lib.follow, true, 'the later save stands');
  assert.equal(radios(menu())[0].checked, true);
});
