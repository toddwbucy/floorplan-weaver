// Per-language, regex-based extraction of imports, exported symbols, HTTP routes and HTTP calls.
// Deliberately approximate: good enough to draw the map, cheap enough to run on any repo.
// The parts are in extract/, one file per language; this file picks the part for a language and re-exports
// every name the rest of the plugin imports, so no caller changes.
import { extractJs } from './extract/js.mjs';
import { extractPy } from './extract/python.mjs';
import { extractGo } from './extract/go.mjs';
import { extractSwift } from './extract/swift.mjs';
import { extractRust } from './extract/rust.mjs';
import { extractJvm } from './extract/jvm.mjs';
import { extractCSharp } from './extract/csharp.mjs';
import { extractPhp } from './extract/php.mjs';
import { extractSimple } from './extract/simple.mjs';
import { extractLiquid } from './extract/liquid.mjs';
import { addDocs } from './extract/docs.mjs';

export { callableCallsVia } from './extract/js.mjs';
export { flattenTemplates } from './extract/calls.mjs';
export { csLastName, csAccess, csAttrNames, csRoutePath } from './extract/csharp.mjs';
export { phpPages, stripPhp, phpBare, phpBrackets, phpBudget, phpSplit, phpParts, phpStr, phpArrayBody, phpNamed, phpPairs } from './extract/php.mjs';
export { cleanDoc } from './extract/docs.mjs';

function extractByLang(src, lang, filePath) {
  switch (lang) {
    case 'liquid': return extractLiquid(src, filePath);
    case 'typescript': case 'javascript': case 'vue': case 'svelte': case 'astro': return extractJs(src, filePath);
    case 'python': return extractPy(src);
    case 'php': return /\.blade\.php$/i.test(filePath || '') ? extractSimple(src, lang) : extractPhp(src, filePath);
    case 'go': return extractGo(src);
    case 'rust': return extractRust(src);
    case 'swift': return extractSwift(src);
    case 'java': case 'kotlin': case 'scala': case 'groovy': return extractJvm(src);
    case 'csharp': return extractCSharp(src);
    default: return extractSimple(src, lang);
  }
}

export function extract(src, lang, filePath) {
  const r = extractByLang(src, lang, filePath);
  addDocs(src, lang, r);
  return r;
}
