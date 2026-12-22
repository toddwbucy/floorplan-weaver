// @ts-check
// A report as a PDF: the hub prints an HTML report's page with headless Chromium (or Chrome), the program
// hub/lib/programs.mjs found, started with an argument list, never a shell.
//
// Chromium never opens the report as a file: a file:// page may send itself to any other file on this computer
// (a refresh, a link it follows), and that file would be printed. Instead each print serves the page from a
// server of its own on 127.0.0.1, on a port of its own, at an address no one can guess, with the hub's policy and
// sandbox as a header, as the page in the hub's frame has them. That server answers that page once and nothing
// else, and closes when the print is done. An http page cannot open a file:// one. The browser reaches nothing else:
// no name resolves (127.0.0.1 is left out of that rule, so the page's own address can be reached), every other
// request, other ports on this computer too, is sent as a proxy request to that same server, which refuses it, and
// WebRTC may not go around it.
//
// Each print gets a temporary folder of its own for a throwaway profile (never the owner's) and the PDF, removed
// afterwards. One page is printed at a time, at most three are accepted at once, and every process a print started is
// stopped when it ends (or when it takes too long). makePdf never rejects: a failure is said in words.
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { PROGRAMS } from './programs.mjs';

/** @typedef {import('../types.js').PdfResult} PdfResult */

const TIMEOUT_MS = 60000;
// prints accepted at once: the one being made and those waiting for it
const MAX_PRINTS = 3;
const NO_CHROMIUM = 'The hub found no Chromium or Chrome on this computer, so it cannot make a PDF. Install Chromium, or set FLOORPLAN_CHROMIUM to the browser\'s path, and restart the hub.';
const FAILED = 'Chromium could not make the PDF of this report.';

/** @type {Promise<unknown>} */
let queue = Promise.resolve();
let accepted = 0;

/**
 * The arguments for one print, the page's address last.
 * @param {string} work the temporary folder
 * @param {number} port the page's server
 * @param {string} page the page's address
 * @returns {string[]}
 */
function argsFor(work, port, page) {
  return [
    '--headless', '--disable-gpu', `--user-data-dir=${path.join(work, 'profile')}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-default-apps',
    '--disable-background-networking', '--disable-component-update', '--password-store=basic',
    // no network but the page's own address: no name resolves, and everything else goes as a proxy request to the
    // page's own server, which answers none (so no other program's port can stand in as a proxy)
    `--proxy-server=127.0.0.1:${port}`, `--proxy-bypass-list=<-loopback>;127.0.0.1:${port}`,
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    // a report's charts are drawn by its own scripts: give them time before the page is printed
    '--virtual-time-budget=5000',
    '--no-pdf-header-footer', `--print-to-pdf=${path.join(work, 'report.pdf')}`,
    page,
  ];
}

/**
 * Serves html once at one address no one can guess, under the policy given; anything else, the page again, a
 * proxy request (a full address) or a tunnel (CONNECT, which has no handler, so the connection is dropped) is refused.
 * @param {string} html
 * @param {string} policy
 * @returns {Promise<{ server: http.Server, port: number, page: string }>}
 */
function servePage(html, policy) {
  const name = '/' + crypto.randomBytes(16).toString('hex') + '.html';
  let served = false;
  const server = http.createServer((req, res) => {
    if (served || req.method !== 'GET' || req.url !== name) { res.writeHead(404); res.end(); return; }
    served = true;
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': policy, 'Referrer-Policy': 'no-referrer',
    });
    res.end(html);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const a = server.address();
      const port = a && typeof a === 'object' ? a.port : 0;
      resolve({ server, port, page: `http://127.0.0.1:${port}${name}` });
    });
  });
}

/**
 * Prints one page; the queue runs these one at a time.
 * @param {string} html
 * @param {string} policy
 * @param {number} timeoutMs
 * @returns {Promise<PdfResult>}
 */
async function printOne(html, policy, timeoutMs) {
  /** @type {string | null} the temporary folder, once made, to remove at the end */
  let made = null;
  /** @type {http.Server | null} */
  let server = null;
  try {
    const work = await fsp.mkdtemp(path.join(os.tmpdir(), 'floorplan-pdf-'));
    made = work;
    const served = await servePage(html, policy);
    server = served.server;
    const { port, page } = served;
    /** @type {'done' | 'late' | 'unstarted' | 'failed'} */
    const how = await new Promise((resolve) => {
      if (!PROGRAMS.chromium) { resolve('unstarted'); return; }
      const posix = process.platform !== 'win32';
      let child;
      try {
        // its own process group on POSIX, so a print stopped for taking too long takes every helper with it
        child = spawn(PROGRAMS.chromium, argsFor(work, port, page), { stdio: 'ignore', windowsHide: true, detached: posix });
      } catch { resolve('unstarted'); return; }
      const started = child;
      let late = false;
      const timer = setTimeout(() => {
        late = true;
        try {
          if (posix && started.pid) process.kill(-started.pid, 'SIGKILL');
          else started.kill('SIGKILL');
        } catch { try { started.kill('SIGKILL'); } catch { /* gone */ } }
      }, timeoutMs);
      started.once('error', () => { clearTimeout(timer); resolve('unstarted'); });
      started.once('exit', (code) => {
        clearTimeout(timer);
        // a helper still running in its group goes too
        if (posix && started.pid) { try { process.kill(-started.pid, 'SIGKILL'); } catch { /* none left */ } }
        resolve(late ? 'late' : code === 0 ? 'done' : 'failed');
      });
    });
    if (how === 'unstarted') return { ok: false, status: 501, error: `The hub could not start Chromium (${PROGRAMS.chromium}), so it cannot make a PDF. Set FLOORPLAN_CHROMIUM to the browser's path and restart the hub.` };
    if (how === 'late') return { ok: false, status: 504, error: `${FAILED} It took too long and was stopped.` };
    const out = path.join(work, 'report.pdf');
    const pdf = how === 'done' ? await fsp.readFile(out).catch(() => null) : null;
    if (!pdf || pdf.subarray(0, 5).toString('latin1') !== '%PDF-') return { ok: false, status: 502, error: FAILED };
    return { ok: true, pdf };
  } catch {
    return { ok: false, status: 500, error: FAILED };
  } finally {
    if (server) {
      const s = server;
      if (typeof s.closeAllConnections === 'function') s.closeAllConnections();
      await new Promise((r) => s.close(() => r(undefined)));
    }
    // a helper that lets go of the profile a moment late must not turn a good PDF into a failure; awaited, so a
    // locked file's retries wait without holding the hub's other requests
    if (made) { try { await fsp.rm(made, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left for the system to clear */ } }
  }
}

/**
 * makePdf(html, { policy }) -> the page printed as a PDF, or why not. One print at a time: the next waits for it,
 * and once three are accepted, another is refused until one is done.
 * @param {string} html the page, as the hub serves it (with its policy in the page)
 * @param {{ policy?: string, timeoutMs?: number }} [opts] policy: the Content-Security-Policy header it is served
 *   with, the hub's policy for the page with its sandbox
 * @returns {Promise<PdfResult>}
 */
export function makePdf(html, { policy, timeoutMs = TIMEOUT_MS } = {}) {
  if (typeof policy !== 'string' || !policy) return Promise.resolve({ ok: false, status: 500, error: 'A page is printed only under the hub\'s policy.' });
  if (!PROGRAMS.chromium) return Promise.resolve({ ok: false, status: 501, error: NO_CHROMIUM });
  if (accepted >= MAX_PRINTS) return Promise.resolve({ ok: false, status: 503, error: 'The hub is already making other PDFs. Try again in a minute.' });
  accepted++;
  const run = queue.then(() => printOne(html, policy, timeoutMs))
    .catch(() => /** @type {PdfResult} */ ({ ok: false, status: 500, error: FAILED }))
    .finally(() => { accepted--; });
  queue = run.catch(() => undefined);
  return run;
}

/**
 * The PDF's file name, from the report's: its last part, without its extension, in letters, digits, dots and dashes,
 * at most 120 of them.
 * @param {string} id a document id such as r:2026-12-11-wrap-up.html
 * @returns {string}
 */
export function pdfName(id) {
  const base = String(id).replace(/^[a-z]:/, '').split(/[\\/]/).pop() || '';
  const stem = base.replace(/\.html?$/i, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+/, '').slice(0, 120);
  return (stem || 'report') + '.pdf';
}
