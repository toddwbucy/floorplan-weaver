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

/** The last save number this hub gave out. */
let lastGiven = 0;

/** Each preference and the values it takes; the first is the default. */
const CHOICES = {
  // when you pick something: the map goes to its work, or stays until Review on map / Show on map
  follow: /** @type {const} */ (['every', 'button']),
};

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
const versionOf = (s) => (Number.isSafeInteger(s.version) && /** @type {number} */ (s.version) >= 0 ? /** @type {number} */ (s.version) : 0);

/**
 * @param {Env} [env]
 * @returns {Preferences}
 */
export function readPreferences(env = process.env) {
  const s = saved(env);
  const follow = CHOICES.follow.find((c) => c === s.follow) || CHOICES.follow[0];
  return { follow, version: versionOf(s) };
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
    if (!allowed.includes(/** @type {string} */ (c[k]))) problems.push(`${k} must be ${allowed.join(' or ')}.`);
  }
  if (problems.length) return { ok: false, status: 400, problems };
  const before = saved(env);
  // a term past the largest safe number (a number edited by hand) is left out, so the number falls back to the time once
  const safe = (/** @type {number} */ n) => (Number.isSafeInteger(n) ? n : 0);
  const version = Math.max(safe(versionOf(before) + 1), Date.now(), safe(lastGiven + 1));
  writeJsonAtomic(preferencesFile(env), { ...before, ...c, version });
  lastGiven = version;
  return { ok: true, preferences: readPreferences(env) };
}
