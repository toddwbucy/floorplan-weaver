// The map page: the viewer template filled in with the layout engine, the fonts, the shared map lookups, the logo,
// every ui extension and a graph. build.mjs writes it as index.html; the hub makes the same page from an empty map
// for a project that has none yet. It returns the page before any Content-Security-Policy: the caller adds the
// policy for where the page is served (withPolicy in assets/page-safety.mjs). This file only reads the skill's assets.

import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scriptJson, scriptCode } from '../../assets/page-safety.mjs';

const ASSETS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets');

const FONT_RANGES = {
  latin: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
  'latin-ext': 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF',
};

let parts = null;
// read once per process: the template and everything that goes into it except the title and the graph
function pageParts() {
  if (parts) return parts;
  const read = (...p) => fs.readFileSync(path.join(ASSETS, ...p), 'utf8');
  // The layout engine (elkjs 0.9.3) and fonts (Atkinson Hyperlegible Next and Mono) are bundled in assets/vendor/
  // and inlined, so the map makes no outside requests and works offline.
  const vendor = path.join(ASSETS, 'vendor');
  const fontCss = [['Atkinson Hyperlegible Next', 'atkinson-hyperlegible-next'], ['Atkinson Hyperlegible Mono', 'atkinson-hyperlegible-mono']].flatMap(([family, file]) => Object.entries(FONT_RANGES).map(([subset, range]) =>
    `@font-face{font-family:"${family}";font-style:normal;font-display:swap;font-weight:200 800;unicode-range:${range};src:url(data:font/woff2;base64,${fs.readFileSync(path.join(vendor, 'fonts', `${file}-${subset}-wght-normal.woff2`)).toString('base64')}) format("woff2")}`)).join('\n');
  // the logo and tab icon are inlined so the map stays one self-contained file
  const dataUri = (name) => 'data:image/png;base64,' + fs.readFileSync(path.join(ASSETS, name)).toString('base64');
  const uiDir = path.join(ASSETS, 'ui');
  const uiScripts = fs.existsSync(uiDir) ? fs.readdirSync(uiDir).filter((n) => n.endsWith('.js')).sort().map((n) => `<script>/* ui/${n} */\n${scriptCode(read('ui', n))}</script>`).join('\n') : '';
  parts = {
    template: read('viewer.html'),
    graphQuery: scriptCode(read('graph-query.js')),
    elkTag: `<script>${scriptCode(read('vendor', 'elk.bundled.js'))}</script>`,
    fontCss,
    logo: dataUri('logo.png'),
    favicon: dataUri('favicon.png'),
    uiScripts,
  };
  // the page code's own stamp: a sha256 of every part above, so a page says which code it carries (the hub makes a
  // project's page again when its stamp is not the hub's own)
  const hash = createHash('sha256');
  for (const k of Object.keys(parts).sort()) hash.update(`${k}\0${parts[k]}\0`);
  // and the code that puts the page together and makes its data safe, which is page code too
  hash.update(fs.readFileSync(fileURLToPath(import.meta.url)));
  hash.update(read('page-safety.mjs'));
  parts.stamp = hash.digest('hex');
  return parts;
}

/**
 * The stamp of the page code this process reads: what every page made now carries in its
 * <meta name="floorplan-page">.
 * @returns {string}
 */
export function pageStamp() {
  return pageParts().stamp;
}

/**
 * The stamp of the map a page carries: a sha256 of the graph as JSON. The hub makes a page again when it is not
 * the stamp of the graph.json beside it, so a page written over a newer build's is put right at the next start.
 * @param {object} graph
 * @returns {string}
 */
export function graphStamp(graph) {
  return createHash('sha256').update(JSON.stringify(graph)).digest('hex');
}

function escapeHtml(s) { return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]); }

/**
 * The filled viewer page for `graph`, titled `title`, before any policy.
 * Code goes in through scriptCode and the map's data through scriptJson (assets/page-safety.mjs), and the data
 * goes in last, so nothing in it can be taken for one of the page's own placeholders.
 * @param {object} graph
 * @param {{ title: string }} opts
 * @returns {string}
 */
export function renderPage(graph, { title }) {
  const p = pageParts();
  return p.template
    .replace('/*__GRAPH_QUERY__*/', () => p.graphQuery)
    .replace('<!--__ELK_SCRIPT__-->', () => p.elkTag)
    .replace('/*__FONTS__*/', () => p.fontCss)
    .replace(/__FLOORPLAN_TITLE__/g, () => escapeHtml(title))
    .replace(/__FLOORPLAN_LOGO__/g, () => p.logo)
    .replace(/__FLOORPLAN_FAVICON__/g, () => p.favicon)
    .replace('__FLOORPLAN_PAGE__', () => p.stamp)
    .replace('__FLOORPLAN_GRAPH__', () => graphStamp(graph))
    .replace('<!--__UI_EXTENSIONS__-->', () => p.uiScripts)
    .replace('/*__FLOORPLAN_DATA__*/null', () => scriptJson(graph));
}

/**
 * A map with nothing on it yet, for a project whose map is not drawn: no parts, files, endpoints, links, flows,
 * tour, screens or Health. `meta.empty` marks it, `meta.root` is the project's folder and `name` its name.
 * @param {string} name
 * @param {string} root
 * @returns {object}
 */
export function emptyGraph(name, root) {
  return {
    schema: 'floorplan/graph@1',
    meta: {
      generatedAt: null, scanAt: null, rootName: path.basename(root) || name, root,
      audience: 'everyone', agent: null, empty: true,
      repos: [], counts: { files: 0, loc: 0, unassigned: 0 },
    },
    project: { name, summary: '' },
    nodes: [], files: [], routes: [], links: [], flows: [], tour: [], screens: [],
  };
}
