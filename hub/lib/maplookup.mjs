// Resolves a plan's card references against the project's built map (floorplan/graph.json).
// The plan stores routes as "METHOD /path", modules by node id and files by path, never by the map's
// own numbered ids, so a reference keeps its meaning when the map is rebuilt. A reference that no
// longer resolves is reported by the caller as "nothing on the map"; nothing here throws for it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// The map's own lookup code, read from this clone, as the map's server once did: the plain script has no exports.
const QUERY_SRC = path.join(REPO, 'skills', 'floorplan', 'assets', 'graph-query.js');

let factory = null;
function createGraphQuery(graph) {
  if (!factory) {
    const src = fs.readFileSync(QUERY_SRC, 'utf8').replace(/^import .*$/gm, '');
    factory = new Function(`${src}; return { createGraphQuery };`)().createGraphQuery;
  }
  return factory(graph);
}

export function loadMap(root) {
  let graph;
  try {
    graph = JSON.parse(fs.readFileSync(path.join(root, 'floorplan', 'graph.json'), 'utf8'));
    if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.files)) return null;
  } catch { return null; }
  const q = createGraphQuery(graph);
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const files = new Map(graph.files.map((f) => [f.p, f]));
  const routes = graph.routes || [];

  // module ids from the outermost down to the one that holds the item
  const chainOfNode = (id) => {
    const out = [];
    for (let n = nodes.get(id), seen = 0; n && seen < 100; n = n.parent ? nodes.get(n.parent) : null, seen++) out.unshift(n.id);
    return out;
  };
  const chain = (id) => {
    if (id.startsWith('n:')) return chainOfNode(id.slice(2));
    if (id.startsWith('f:')) { const f = files.get(id.slice(2)); return f ? chainOfNode(f.n) : []; }
    if (id.startsWith('r:')) { const r = routes[+id.slice(2)]; return r ? chain('f:' + r.f) : []; }
    if (id.startsWith('s:')) return chain('f:' + id.slice(2).replace(/#\d+$/, ''));
    return [];
  };

  function resolve(ref) {
    const text = String(ref || '').trim();
    if (!text) return null;
    try { return q.show(text).id; } catch { /* not a module, file, route or id: maybe a folder */ }
    const dir = text.replace(/^\.\//, '').replace(/\\/g, '/').replace(/\/+$/, '');
    const inside = dir ? graph.files.filter((f) => f.p.startsWith(dir + '/')) : [];
    if (!inside.length) return null;
    // a folder is the deepest module that holds every file in it
    const chains = inside.map((f) => chainOfNode(f.n));
    let common = [];
    for (let i = 0; chains.every((c) => c[i] && c[i] === chains[0][i]); i++) common.push(chains[0][i]);
    return common.length ? 'n:' + common.at(-1) : 'f:' + inside[0].p;
  }

  function name(id) {
    try { const b = q.brief(id); return (b && b.name) || String(id); } catch { return String(id); }
  }

  return { resolve, name, ownerChain: chain };
}
