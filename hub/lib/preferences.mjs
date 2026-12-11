// @ts-check
// The hub's preferences (step t49): choices kept for the whole hub, the same on every project and in every
// browser, in <state folder>/preferences.json. Only the page changes them (the server's page-only "preferences"
// action). A missing or broken file, or a value this hub does not know, gives the default for that value; a value
// a newer hub saved under a key this one does not know is kept when a change is written. Each save is numbered
// (version), so a page can tell a newer save made on another page from its own slower answer. The number is the
// save's time in milliseconds, and always above the last one given out, so it keeps rising even after the file is
// deleted or reset by hand.
import fs from 'node:fs';
import path from 'node:path';
import { stateDir, writeJsonAtomic } from './state.mjs';

/** @typedef {import('./state.mjs').Env} Env */
/** @typedef {import('../types.js').Preferences} Preferences */
/** @typedef {import('../types.js').PreferencesResult} PreferencesResult */

/** The ceiling of the save numbers: about 140,000 years of milliseconds, so only a number edited by hand reaches
 * it. A number past it, up to the largest safe integer, counts as the ceiling; anything else that is not a safe
 * whole number counts as 0. Saves from the ceiling carry it, so the numbers never go back and stay safe integers
 * (ordinary saves, numbered by the time, rise far below it). At the ceiling two saves share a number; a page takes
 * its own answer only when strictly newer than what it knows, so the hub's page data, which comes in order, decides. */
const MAX_VERSION = 2 ** 52;
/** The last save number this hub gave out. */
let lastGiven = 0;

/** Each preference and the values it takes; the first is the default. */
const CHOICES = {
  // when you pick something: the map goes to its work, or stays until Review on map / Show on map
  follow: /** @type {const} */ (['every', 'button']),
  // the focus a page opens on (step t51): the open goals first, the finished ones first, or all of them
  focus: /** @type {const} */ (['open', 'finished', 'all']),
};
/** @param {readonly string[]} a */
const either = (a) => (a.length > 2 ? `${a.slice(0, -1).join(', ')} or ${a[a.length - 1]}` : a.join(' or '));

/**
 * @param {Env} [env]
 * @returns {string}
 */
export function preferencesFile(env = process.env) {
  return path.join(stateDir(env), 'preferences.json');
}

/**
 * The file as saved, an empty object when it is missing or is not a JSON object.
 * @param {Env} env
 * @returns {Record<string, unknown>}
 */
function saved(env) {
  try {
    /** @type {unknown} */
    const v = JSON.parse(fs.readFileSync(preferencesFile(env), 'utf8').replace(/^﻿/, ''));
    return v && typeof v === 'object' && !Array.isArray(v) ? /** @type {Record<string, unknown>} */ (v) : {};
  } catch { return {}; }
}

/**
 * @param {Record<string, unknown>} s
 * @returns {number}
 */
const versionOf = (s) => (Number.isSafeInteger(s.version) && /** @type {number} */ (s.version) >= 0 ? Math.min(/** @type {number} */ (s.version), MAX_VERSION) : 0);

/**
 * @param {Env} [env]
 * @returns {Preferences}
 */
export function readPreferences(env = process.env) {
  const s = saved(env);
  const follow = CHOICES.follow.find((c) => c === s.follow) || CHOICES.follow[0];
  const focus = CHOICES.focus.find((c) => c === s.focus) || CHOICES.focus[0];
  return { follow, focus, version: versionOf(s) };
}

/**
 * Saves a change: only the keys and values this hub knows, at least one of them.
 * @param {unknown} change
 * @param {Env} [env]
 * @returns {PreferencesResult}
 */
export function writePreferences(change, env = process.env) {
  if (!change || typeof change !== 'object' || Array.isArray(change)) return { ok: false, status: 400, problems: ['Send the preferences to change as a JSON object, such as {"follow": "button"}.'] };
  const c = /** @type {Record<string, unknown>} */ (change);
  /** @type {string[]} */
  const problems = [];
  const keys = Object.keys(c);
  if (!keys.length) problems.push('Name at least one preference to change.');
  for (const k of keys) {
    if (!Object.prototype.hasOwnProperty.call(CHOICES, k)) { problems.push(`The hub has no preference called ${JSON.stringify(k).slice(0, 80)}.`); continue; }
    const allowed = /** @type {readonly string[]} */ (CHOICES[/** @type {keyof typeof CHOICES} */ (k)]);
    if (!allowed.includes(/** @type {string} */ (c[k]))) problems.push(`${k} must be ${either(allowed)}.`);
  }
  if (problems.length) return { ok: false, status: 400, problems };
  const before = saved(env);
  const version = Math.min(Math.max(versionOf(before) + 1, Date.now(), lastGiven + 1), MAX_VERSION);
  writeJsonAtomic(preferencesFile(env), { ...before, ...c, version });
  lastGiven = version;
  return { ok: true, preferences: readPreferences(env) };
}
