// @ts-check
// A report as a PDF: the hub prints an HTML report's page with headless Chromium (or Chrome), the program
// hub/lib/programs.mjs found, started with an argument list, never a shell. Each print gets a temporary folder of
// its own, removed afterwards: the page as a file, a throwaway profile (never the owner's) and the PDF. The browser
// is kept off the network (every name fails to resolve and every request goes to a proxy that is not there) and the
// page it is given carries the hub's policy, so a report prints with what it holds and loads nothing. One page is
// printed at a time; a print that takes too long is stopped.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { PROGRAMS } from './programs.mjs';

/** @typedef {import('../types.js').PdfResult} PdfResult */

const TIMEOUT_MS = 60000;
const NO_CHROMIUM = 'The hub found no Chromium or Chrome on this computer, so it cannot make a PDF. Install Chromium, or set FLOORPLAN_CHROMIUM to the browser\'s path, and restart the hub.';
const FAILED = 'Chromium could not make the PDF of this report.';

/** @type {Promise<unknown>} */
let queue = Promise.resolve();

/**
 * The arguments for one print, the page's file address last.
 * @param {string} work the temporary folder
 * @returns {string[]}
 */
function argsFor(work) {
  return [
    '--headless', '--disable-gpu', `--user-data-dir=${path.join(work, 'profile')}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-default-apps',
    '--disable-background-networking', '--disable-component-update', '--password-store=basic',
    // no network: no name resolves, and anything else goes to a proxy that is not there
    '--proxy-server=127.0.0.1:9', '--proxy-bypass-list=<-loopback>', '--host-resolver-rules=MAP * ~NOTFOUND',
    // a report's charts are drawn by its own scripts: give them time before the page is printed
    '--virtual-time-budget=5000',
    '--no-pdf-header-footer', `--print-to-pdf=${path.join(work, 'report.pdf')}`,
    pathToFileURL(path.join(work, 'report.html')).href,
  ];
}

/**
 * Prints one page; the queue runs these one at a time.
 * @param {string} html
 * @param {number} timeoutMs
 * @returns {Promise<PdfResult>}
 */
async function printOne(html, timeoutMs) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'floorplan-pdf-'));
  try {
    fs.writeFileSync(path.join(work, 'report.html'), html, { mode: 0o600 });
    /** @type {'done' | 'late' | 'unstarted' | 'failed'} */
    const how = await new Promise((resolve) => {
      if (!PROGRAMS.chromium) { resolve('unstarted'); return; }
      let child;
      try {
        child = spawn(PROGRAMS.chromium, argsFor(work), { stdio: 'ignore', windowsHide: true });
      } catch { resolve('unstarted'); return; }
      const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } resolve('late'); }, timeoutMs);
      child.once('error', () => { clearTimeout(timer); resolve('unstarted'); });
      child.once('exit', (code) => { clearTimeout(timer); resolve(code === 0 ? 'done' : 'failed'); });
    });
    if (how === 'unstarted') return { ok: false, status: 501, error: `The hub could not start Chromium (${PROGRAMS.chromium}), so it cannot make a PDF. Set FLOORPLAN_CHROMIUM to the browser's path and restart the hub.` };
    if (how === 'late') return { ok: false, status: 504, error: `${FAILED} It took too long and was stopped.` };
    const out = path.join(work, 'report.pdf');
    const pdf = how === 'done' && fs.existsSync(out) ? fs.readFileSync(out) : null;
    if (!pdf || pdf.subarray(0, 5).toString('latin1') !== '%PDF-') return { ok: false, status: 502, error: FAILED };
    return { ok: true, pdf };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/**
 * makePdf(html) -> the page printed as a PDF, or why not. One print at a time: a second waits for the first.
 * @param {string} html the page, as the hub serves it (with its policy)
 * @param {{ timeoutMs?: number }} [opts]
 * @returns {Promise<PdfResult>}
 */
export function makePdf(html, { timeoutMs = TIMEOUT_MS } = {}) {
  if (!PROGRAMS.chromium) return Promise.resolve({ ok: false, status: 501, error: NO_CHROMIUM });
  const run = queue.then(() => printOne(html, timeoutMs));
  queue = run.catch(() => undefined);
  return run;
}

/**
 * The PDF's file name, from the report's: its last part, without its extension, in letters, digits, dots and dashes.
 * @param {string} id a document id such as r:2026-12-11-wrap-up.html
 * @returns {string}
 */
export function pdfName(id) {
  const base = String(id).replace(/^[a-z]:/, '').split(/[\\/]/).pop() || '';
  const stem = base.replace(/\.html?$/i, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+/, '');
  return (stem || 'report') + '.pdf';
}
