// @ts-check
// Shared copies: a reading copy of a document on a branch (a spec, a PRD, a report), kept in the project's state
// folder (<project state>/shared/) until its pull request is merged or closed. A session sends the text with
// propose.mjs share; the hub never reads a branch. Each copy is one file, and shared.json lists them all.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { writeJsonAtomic } from './state.mjs';
/** @typedef {import('../types.js').Share} Share */
/** @typedef {import('../types.js').PrsHeld} PrsHeld */

export const INDEX = 'shared.json';
/** A copy's file name: the document's base name, a short hash, its extension (one folder, nothing else). */
export const SHARE_NAME = /^[A-Za-z0-9._-]+-[0-9a-f]{8}\.(md|html)$/;

/**
 * The copy's file name: its source's base name made safe, then the first 8 hex of sha256(repo#number:source), so one
 * source shared for one pull request is always the same file.
 * @param {{ source: string, repo: string, number: number }} s
 * @returns {string}
 */
export function shareFileName({ source, repo, number }) {
  const ext = path.posix.extname(source).toLowerCase();
  const base = path.posix.basename(source, path.posix.extname(source)).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+/, '').slice(0, 80) || 'document';
  const hash = crypto.createHash('sha256').update(`${repo}#${number}:${source}`).digest('hex').slice(0, 8);
  return `${base}-${hash}${ext}`;
}

/**
 * readShares(dir) -> the copies listed in shared.json whose file is there. A missing or damaged index lists none.
 * @param {string} dir
 * @returns {Share[]}
 */
export function readShares(dir) {
  reads.n += 1;
  /** @type {unknown} */
  let raw;
  try { raw = JSON.parse(fs.readFileSync(path.join(dir, INDEX), 'utf8')); } catch { return []; }
  if (!Array.isArray(raw)) return [];
  return raw.filter(/** @returns {s is Share} */ (s) => !!s && typeof s === 'object'
    && typeof s.file === 'string' && SHARE_NAME.test(s.file)
    && typeof s.source === 'string' && typeof s.repo === 'string' && Number.isInteger(s.number)
    && isFile(path.join(dir, s.file)))
    .map((s) => ({ file: s.file, source: s.source, repo: s.repo, number: s.number, step: typeof s.step === 'string' ? s.step : null, at: typeof s.at === 'string' ? s.at : '', sha256: typeof s.sha256 === 'string' ? s.sha256 : '' }));
}

const reads = { n: 0 };
/** indexReads() -> how many times an index has been read (for tests). @returns {number} */
export const indexReads = () => reads.n;

/**
 * The listed copy of one source for one pull request, its repository matched by any capitals; undefined if none.
 * @param {Share[]} all
 * @param {{ source: string, repo: string, number: number }} which
 * @returns {Share | undefined}
 */
const entryOf = (all, { source, repo, number }) => all.find((s) => s.source === source && s.number === number && s.repo.toLowerCase() === repo.toLowerCase());

/** @param {string} file */
const isFile = (file) => { try { return fs.lstatSync(file).isFile(); } catch { return false; } };

/**
 * putShare(dir, copy) -> the copy as listed. Writes the text through a temporary file and a rename, then the index;
 * the same source for the same pull request replaces the copy there.
 * @param {string} dir
 * @param {{ source: string, repo: string, number: number, step?: string | null, text: string }} copy
 * @returns {Share}
 */
export function putShare(dir, { source, repo, number, step = null, text }) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // a copy already listed keeps its file, however its repository is spelled now
  const listed = entryOf(readShares(dir), { source, repo, number });
  const file = listed ? listed.file : shareFileName({ source, repo, number });
  const tmp = path.join(dir, `.${file}.tmp-${process.pid}`);
  try {
    fs.writeFileSync(tmp, text, { mode: 0o600 });
    fs.renameSync(tmp, path.join(dir, file));
  } finally { try { fs.rmSync(tmp, { force: true }); } catch {} }
  /** @type {Share} */
  const share = { file, source, repo, number, step: step || null, at: new Date().toISOString(), sha256: crypto.createHash('sha256').update(text).digest('hex') };
  writeJsonAtomic(path.join(dir, INDEX), [...readShares(dir).filter((s) => s.file !== file), share]);
  return share;
}

/**
 * dropShare(dir, which) -> whether a copy was there to take away (its file and its index entry). Throws when its
 * file cannot be removed: the copy stays listed, to try again.
 * @param {string} dir
 * @param {{ source: string, repo: string, number: number }} which
 * @returns {boolean}
 */
export function dropShare(dir, which) {
  const all = readShares(dir);
  const listed = entryOf(all, which);
  if (!listed) return false;
  const { failed } = removeFiles(dir, all, [listed.file]);
  if (failed.length) throw new Error(`The shared copy of ${listed.source} could not be removed: ${failed[0]}`);
  return true;
}

/**
 * settleShares(dir, prs) -> the files removed: every copy whose pull request the hub now reads merged or closed.
 * A copy whose pull request is not in what was read (a read that failed, a repository no longer the project's,
 * one outside the read window) stays. Repositories match by any capitals, as GitHub's names do.
 * @param {string} dir
 * @param {PrsHeld} prs
 * @returns {string[]}
 */
export function settleShares(dir, prs) {
  // only reads that succeeded: a failed one keeps the items of an earlier read, which may be out of date
  const ok = Object.keys(prs).filter((r) => prs[r] && prs[r].status === 'ok');
  const all = readShares(dir);
  const settled = all.filter((s) => {
    const repo = ok.find((r) => r.toLowerCase() === s.repo.toLowerCase());
    const p = repo ? prs[repo].items.find((x) => x.number === s.number) : null;
    return !!p && (p.state === 'merged' || p.state === 'closed');
  });
  // a file that cannot be removed now stays listed, and the next read tries again
  return settled.length ? removeFiles(dir, all, settled.map((s) => s.file)).gone : [];
}

/**
 * Removes the named copies' files, then the index entries of those removed: a file that cannot be removed keeps its
 * entry, so it is tried again. { gone: files removed, failed: why each other one could not be }.
 * @param {string} dir
 * @param {Share[]} all the index as read
 * @param {string[]} files
 * @returns {{ gone: string[], failed: string[] }}
 */
function removeFiles(dir, all, files) {
  /** @type {string[]} */
  const gone = [];
  /** @type {string[]} */
  const failed = [];
  for (const s of all.filter((x) => files.includes(x.file))) {
    try { fs.rmSync(path.join(dir, s.file), { force: true }); gone.push(s.file); } catch (e) { failed.push(e instanceof Error ? e.message : String(e)); }
  }
  if (gone.length) writeJsonAtomic(path.join(dir, INDEX), all.filter((s) => !gone.includes(s.file)));
  return { gone, failed };
}
