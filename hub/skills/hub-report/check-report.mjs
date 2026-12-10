#!/usr/bin/env node
// @ts-check
// Checks a hub report against the rules in SKILL.md that a machine can check.
//
//   node check-report.mjs report.html [--json] [--draft-words N]
//
// Exit status: 0 no errors, 1 at least one error, 2 the file could not be read.
//
// An error is a broken rule. A warning needs a human look. The rules cover the text a reader sees: the title,
// headings, prose, table cells, chart labels and hover text. They do not cover markup or CSS. Text inside <code> and
// <pre> is exempt from the semicolon rule only.
//
// --draft-words N   N is the word count before the cut. The check warns if the report is still longer than two
//                   thirds of N.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
/** @typedef {import('../../types.js').ReportCheck} ReportCheck */
/** @typedef {import('../../types.js').ReportNote} ReportNote */

const USAGE = `Checks a hub report against the rules in SKILL.md that a machine can check.

    node check-report.mjs report.html [--json] [--draft-words N]

Exit status: 0 no errors, 1 at least one error, 2 the file could not be read.
--draft-words N: the word count before the cut; warns while the report is longer than two thirds of N.`;

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const BLOCK = new Set(['p', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'td', 'th', 'caption', 'figcaption',
  'dt', 'dd', 'blockquote', 'pre', 'div', 'section', 'article', 'main', 'header',
  'footer', 'nav', 'aside', 'text', 'title', 'desc', 'summary', 'label', 'button',
  'figure', 'table', 'tr', 'ul', 'ol', 'svg', 'body', 'details']);
const PROSE = new Set(['p', 'li', 'figcaption', 'dd', 'blockquote']);
const CODE = new Set(['code', 'pre', 'kbd', 'samp']);
// elements whose insides are raw text, and those whose insides are text with references (Python's parser's lists)
const RAW = new Set(['script', 'style', 'xmp', 'iframe', 'noembed', 'noframes', 'plaintext']);
const RCDATA = new Set(['textarea', 'title']);
const NET = /^\s*(https?:)?\/\//i;
// Python's \w and \b count every letter and digit in Unicode, so these rules do too
const BANNED = /(?<![\p{L}\p{N}_])(genuinely|honestly|actually)(?![\p{L}\p{N}_])/giu;
const REPEAT = /(?<![\p{L}\p{N}_])([A-Za-z0-9][\p{L}\p{N}_'-]*)\s+\1(?![\p{L}\p{N}_])/giu;
const TOKEN = /[A-Za-z0-9_]+(?:[./:-][A-Za-z0-9_]+)*/g;
const QUANTITY = /^\d+(?:\.\d+)?[A-Za-z%]{1,4}$/;
const WORD = /[A-Za-z0-9][A-Za-z0-9'._:/%-]*/g;
const SHAPE_BAN = /^(background|introduction|intro|overview|context|summary|executive summary|in summary|conclusions?|recap|tl ?dr|key takeaways?|takeaways?)$/i;
const HEDGE = /\b(may|might|could|perhaps|possibly|probably|likely|presumably|apparently|seems?|appears?|suggests?|roughly|approximately|somewhat|fairly|relatively|potentially|arguably|tends? to|in general|more or less|sort of|kind of)\b|\b(?:about|around|nearly|almost)\s+(?=\d)/gi;
const OPENER = /^(in this report|this report|this document|this page|it is worth noting|it should be noted|it is important to note|note that|as (mentioned|noted|discussed|stated)|as you (know|can see)|overall,|in summary|in conclusion|to summari[sz]e|in short|basically|essentially|first of all|let me|here is|here are|below is|below are|the following)\b/i;
const PASSIVE = /\b(?:is|are|was|were|be|been|being|gets?|got)\s+(?:\w+ly\s+)?(?:\w+(?:ed|en)|built|done|made|run|set|shown|taken|found|given|held|kept|known|left|lost|put|read|seen|sent|written|drawn|cut|fed|paid|sold|told|hit)\b/i;
const SCRIPT_NET = /\bfetch\s*\(|XMLHttpRequest|WebSocket\s*\(|EventSource\s*\(|\bimport\s*\(|importScripts|sendBeacon/;
const CSS_NET = /@import|url\(\s*['"]?\s*(https?:)?\/\//i;

// The HTML5 named character references, as Python's html.entities.html5 has them (names with and without the
// closing semicolon), generated once from Python 3.14.
/** @type {Record<string, string>} */
const HTML5 = {
  "AElig":"\u00c6","AElig;":"\u00c6","AMP":"&","AMP;":"&","Aacute":"\u00c1","Aacute;":"\u00c1","Abreve;":"\u0102",
  "Acirc":"\u00c2","Acirc;":"\u00c2","Acy;":"\u0410","Afr;":"\ud835\udd04","Agrave":"\u00c0","Agrave;":"\u00c0",
  "Alpha;":"\u0391","Amacr;":"\u0100","And;":"\u2a53","Aogon;":"\u0104","Aopf;":"\ud835\udd38",
  "ApplyFunction;":"\u2061","Aring":"\u00c5","Aring;":"\u00c5","Ascr;":"\ud835\udc9c","Assign;":"\u2254",
  "Atilde":"\u00c3","Atilde;":"\u00c3","Auml":"\u00c4","Auml;":"\u00c4","Backslash;":"\u2216","Barv;":"\u2ae7",
  "Barwed;":"\u2306","Bcy;":"\u0411","Because;":"\u2235","Bernoullis;":"\u212c","Beta;":"\u0392",
  "Bfr;":"\ud835\udd05","Bopf;":"\ud835\udd39","Breve;":"\u02d8","Bscr;":"\u212c","Bumpeq;":"\u224e","CHcy;":"\u0427",
  "COPY":"\u00a9","COPY;":"\u00a9","Cacute;":"\u0106","Cap;":"\u22d2","CapitalDifferentialD;":"\u2145",
  "Cayleys;":"\u212d","Ccaron;":"\u010c","Ccedil":"\u00c7","Ccedil;":"\u00c7","Ccirc;":"\u0108","Cconint;":"\u2230",
  "Cdot;":"\u010a","Cedilla;":"\u00b8","CenterDot;":"\u00b7","Cfr;":"\u212d","Chi;":"\u03a7","CircleDot;":"\u2299",
  "CircleMinus;":"\u2296","CirclePlus;":"\u2295","CircleTimes;":"\u2297","ClockwiseContourIntegral;":"\u2232",
  "CloseCurlyDoubleQuote;":"\u201d","CloseCurlyQuote;":"\u2019","Colon;":"\u2237","Colone;":"\u2a74",
  "Congruent;":"\u2261","Conint;":"\u222f","ContourIntegral;":"\u222e","Copf;":"\u2102","Coproduct;":"\u2210",
  "CounterClockwiseContourIntegral;":"\u2233","Cross;":"\u2a2f","Cscr;":"\ud835\udc9e","Cup;":"\u22d3",
  "CupCap;":"\u224d","DD;":"\u2145","DDotrahd;":"\u2911","DJcy;":"\u0402","DScy;":"\u0405","DZcy;":"\u040f",
  "Dagger;":"\u2021","Darr;":"\u21a1","Dashv;":"\u2ae4","Dcaron;":"\u010e","Dcy;":"\u0414","Del;":"\u2207",
  "Delta;":"\u0394","Dfr;":"\ud835\udd07","DiacriticalAcute;":"\u00b4","DiacriticalDot;":"\u02d9",
  "DiacriticalDoubleAcute;":"\u02dd","DiacriticalGrave;":"`","DiacriticalTilde;":"\u02dc","Diamond;":"\u22c4",
  "DifferentialD;":"\u2146","Dopf;":"\ud835\udd3b","Dot;":"\u00a8","DotDot;":"\u20dc","DotEqual;":"\u2250",
  "DoubleContourIntegral;":"\u222f","DoubleDot;":"\u00a8","DoubleDownArrow;":"\u21d3","DoubleLeftArrow;":"\u21d0",
  "DoubleLeftRightArrow;":"\u21d4","DoubleLeftTee;":"\u2ae4","DoubleLongLeftArrow;":"\u27f8",
  "DoubleLongLeftRightArrow;":"\u27fa","DoubleLongRightArrow;":"\u27f9","DoubleRightArrow;":"\u21d2",
  "DoubleRightTee;":"\u22a8","DoubleUpArrow;":"\u21d1","DoubleUpDownArrow;":"\u21d5","DoubleVerticalBar;":"\u2225",
  "DownArrow;":"\u2193","DownArrowBar;":"\u2913","DownArrowUpArrow;":"\u21f5","DownBreve;":"\u0311",
  "DownLeftRightVector;":"\u2950","DownLeftTeeVector;":"\u295e","DownLeftVector;":"\u21bd",
  "DownLeftVectorBar;":"\u2956","DownRightTeeVector;":"\u295f","DownRightVector;":"\u21c1",
  "DownRightVectorBar;":"\u2957","DownTee;":"\u22a4","DownTeeArrow;":"\u21a7","Downarrow;":"\u21d3",
  "Dscr;":"\ud835\udc9f","Dstrok;":"\u0110","ENG;":"\u014a","ETH":"\u00d0","ETH;":"\u00d0","Eacute":"\u00c9",
  "Eacute;":"\u00c9","Ecaron;":"\u011a","Ecirc":"\u00ca","Ecirc;":"\u00ca","Ecy;":"\u042d","Edot;":"\u0116",
  "Efr;":"\ud835\udd08","Egrave":"\u00c8","Egrave;":"\u00c8","Element;":"\u2208","Emacr;":"\u0112",
  "EmptySmallSquare;":"\u25fb","EmptyVerySmallSquare;":"\u25ab","Eogon;":"\u0118","Eopf;":"\ud835\udd3c",
  "Epsilon;":"\u0395","Equal;":"\u2a75","EqualTilde;":"\u2242","Equilibrium;":"\u21cc","Escr;":"\u2130",
  "Esim;":"\u2a73","Eta;":"\u0397","Euml":"\u00cb","Euml;":"\u00cb","Exists;":"\u2203","ExponentialE;":"\u2147",
  "Fcy;":"\u0424","Ffr;":"\ud835\udd09","FilledSmallSquare;":"\u25fc","FilledVerySmallSquare;":"\u25aa",
  "Fopf;":"\ud835\udd3d","ForAll;":"\u2200","Fouriertrf;":"\u2131","Fscr;":"\u2131","GJcy;":"\u0403","GT":">",
  "GT;":">","Gamma;":"\u0393","Gammad;":"\u03dc","Gbreve;":"\u011e","Gcedil;":"\u0122","Gcirc;":"\u011c",
  "Gcy;":"\u0413","Gdot;":"\u0120","Gfr;":"\ud835\udd0a","Gg;":"\u22d9","Gopf;":"\ud835\udd3e",
  "GreaterEqual;":"\u2265","GreaterEqualLess;":"\u22db","GreaterFullEqual;":"\u2267","GreaterGreater;":"\u2aa2",
  "GreaterLess;":"\u2277","GreaterSlantEqual;":"\u2a7e","GreaterTilde;":"\u2273","Gscr;":"\ud835\udca2",
  "Gt;":"\u226b","HARDcy;":"\u042a","Hacek;":"\u02c7","Hat;":"^","Hcirc;":"\u0124","Hfr;":"\u210c",
  "HilbertSpace;":"\u210b","Hopf;":"\u210d","HorizontalLine;":"\u2500","Hscr;":"\u210b","Hstrok;":"\u0126",
  "HumpDownHump;":"\u224e","HumpEqual;":"\u224f","IEcy;":"\u0415","IJlig;":"\u0132","IOcy;":"\u0401",
  "Iacute":"\u00cd","Iacute;":"\u00cd","Icirc":"\u00ce","Icirc;":"\u00ce","Icy;":"\u0418","Idot;":"\u0130",
  "Ifr;":"\u2111","Igrave":"\u00cc","Igrave;":"\u00cc","Im;":"\u2111","Imacr;":"\u012a","ImaginaryI;":"\u2148",
  "Implies;":"\u21d2","Int;":"\u222c","Integral;":"\u222b","Intersection;":"\u22c2","InvisibleComma;":"\u2063",
  "InvisibleTimes;":"\u2062","Iogon;":"\u012e","Iopf;":"\ud835\udd40","Iota;":"\u0399","Iscr;":"\u2110",
  "Itilde;":"\u0128","Iukcy;":"\u0406","Iuml":"\u00cf","Iuml;":"\u00cf","Jcirc;":"\u0134","Jcy;":"\u0419",
  "Jfr;":"\ud835\udd0d","Jopf;":"\ud835\udd41","Jscr;":"\ud835\udca5","Jsercy;":"\u0408","Jukcy;":"\u0404",
  "KHcy;":"\u0425","KJcy;":"\u040c","Kappa;":"\u039a","Kcedil;":"\u0136","Kcy;":"\u041a","Kfr;":"\ud835\udd0e",
  "Kopf;":"\ud835\udd42","Kscr;":"\ud835\udca6","LJcy;":"\u0409","LT":"<","LT;":"<","Lacute;":"\u0139",
  "Lambda;":"\u039b","Lang;":"\u27ea","Laplacetrf;":"\u2112","Larr;":"\u219e","Lcaron;":"\u013d","Lcedil;":"\u013b",
  "Lcy;":"\u041b","LeftAngleBracket;":"\u27e8","LeftArrow;":"\u2190","LeftArrowBar;":"\u21e4",
  "LeftArrowRightArrow;":"\u21c6","LeftCeiling;":"\u2308","LeftDoubleBracket;":"\u27e6","LeftDownTeeVector;":"\u2961",
  "LeftDownVector;":"\u21c3","LeftDownVectorBar;":"\u2959","LeftFloor;":"\u230a","LeftRightArrow;":"\u2194",
  "LeftRightVector;":"\u294e","LeftTee;":"\u22a3","LeftTeeArrow;":"\u21a4","LeftTeeVector;":"\u295a",
  "LeftTriangle;":"\u22b2","LeftTriangleBar;":"\u29cf","LeftTriangleEqual;":"\u22b4","LeftUpDownVector;":"\u2951",
  "LeftUpTeeVector;":"\u2960","LeftUpVector;":"\u21bf","LeftUpVectorBar;":"\u2958","LeftVector;":"\u21bc",
  "LeftVectorBar;":"\u2952","Leftarrow;":"\u21d0","Leftrightarrow;":"\u21d4","LessEqualGreater;":"\u22da",
  "LessFullEqual;":"\u2266","LessGreater;":"\u2276","LessLess;":"\u2aa1","LessSlantEqual;":"\u2a7d",
  "LessTilde;":"\u2272","Lfr;":"\ud835\udd0f","Ll;":"\u22d8","Lleftarrow;":"\u21da","Lmidot;":"\u013f",
  "LongLeftArrow;":"\u27f5","LongLeftRightArrow;":"\u27f7","LongRightArrow;":"\u27f6","Longleftarrow;":"\u27f8",
  "Longleftrightarrow;":"\u27fa","Longrightarrow;":"\u27f9","Lopf;":"\ud835\udd43","LowerLeftArrow;":"\u2199",
  "LowerRightArrow;":"\u2198","Lscr;":"\u2112","Lsh;":"\u21b0","Lstrok;":"\u0141","Lt;":"\u226a","Map;":"\u2905",
  "Mcy;":"\u041c","MediumSpace;":"\u205f","Mellintrf;":"\u2133","Mfr;":"\ud835\udd10","MinusPlus;":"\u2213",
  "Mopf;":"\ud835\udd44","Mscr;":"\u2133","Mu;":"\u039c","NJcy;":"\u040a","Nacute;":"\u0143","Ncaron;":"\u0147",
  "Ncedil;":"\u0145","Ncy;":"\u041d","NegativeMediumSpace;":"\u200b","NegativeThickSpace;":"\u200b",
  "NegativeThinSpace;":"\u200b","NegativeVeryThinSpace;":"\u200b","NestedGreaterGreater;":"\u226b",
  "NestedLessLess;":"\u226a","NewLine;":"\n","Nfr;":"\ud835\udd11","NoBreak;":"\u2060","NonBreakingSpace;":"\u00a0",
  "Nopf;":"\u2115","Not;":"\u2aec","NotCongruent;":"\u2262","NotCupCap;":"\u226d","NotDoubleVerticalBar;":"\u2226",
  "NotElement;":"\u2209","NotEqual;":"\u2260","NotEqualTilde;":"\u2242\u0338","NotExists;":"\u2204",
  "NotGreater;":"\u226f","NotGreaterEqual;":"\u2271","NotGreaterFullEqual;":"\u2267\u0338",
  "NotGreaterGreater;":"\u226b\u0338","NotGreaterLess;":"\u2279","NotGreaterSlantEqual;":"\u2a7e\u0338",
  "NotGreaterTilde;":"\u2275","NotHumpDownHump;":"\u224e\u0338","NotHumpEqual;":"\u224f\u0338",
  "NotLeftTriangle;":"\u22ea","NotLeftTriangleBar;":"\u29cf\u0338","NotLeftTriangleEqual;":"\u22ec",
  "NotLess;":"\u226e","NotLessEqual;":"\u2270","NotLessGreater;":"\u2278","NotLessLess;":"\u226a\u0338",
  "NotLessSlantEqual;":"\u2a7d\u0338","NotLessTilde;":"\u2274","NotNestedGreaterGreater;":"\u2aa2\u0338",
  "NotNestedLessLess;":"\u2aa1\u0338","NotPrecedes;":"\u2280","NotPrecedesEqual;":"\u2aaf\u0338",
  "NotPrecedesSlantEqual;":"\u22e0","NotReverseElement;":"\u220c","NotRightTriangle;":"\u22eb",
  "NotRightTriangleBar;":"\u29d0\u0338","NotRightTriangleEqual;":"\u22ed","NotSquareSubset;":"\u228f\u0338",
  "NotSquareSubsetEqual;":"\u22e2","NotSquareSuperset;":"\u2290\u0338","NotSquareSupersetEqual;":"\u22e3",
  "NotSubset;":"\u2282\u20d2","NotSubsetEqual;":"\u2288","NotSucceeds;":"\u2281","NotSucceedsEqual;":"\u2ab0\u0338",
  "NotSucceedsSlantEqual;":"\u22e1","NotSucceedsTilde;":"\u227f\u0338","NotSuperset;":"\u2283\u20d2",
  "NotSupersetEqual;":"\u2289","NotTilde;":"\u2241","NotTildeEqual;":"\u2244","NotTildeFullEqual;":"\u2247",
  "NotTildeTilde;":"\u2249","NotVerticalBar;":"\u2224","Nscr;":"\ud835\udca9","Ntilde":"\u00d1","Ntilde;":"\u00d1",
  "Nu;":"\u039d","OElig;":"\u0152","Oacute":"\u00d3","Oacute;":"\u00d3","Ocirc":"\u00d4","Ocirc;":"\u00d4",
  "Ocy;":"\u041e","Odblac;":"\u0150","Ofr;":"\ud835\udd12","Ograve":"\u00d2","Ograve;":"\u00d2","Omacr;":"\u014c",
  "Omega;":"\u03a9","Omicron;":"\u039f","Oopf;":"\ud835\udd46","OpenCurlyDoubleQuote;":"\u201c",
  "OpenCurlyQuote;":"\u2018","Or;":"\u2a54","Oscr;":"\ud835\udcaa","Oslash":"\u00d8","Oslash;":"\u00d8",
  "Otilde":"\u00d5","Otilde;":"\u00d5","Otimes;":"\u2a37","Ouml":"\u00d6","Ouml;":"\u00d6","OverBar;":"\u203e",
  "OverBrace;":"\u23de","OverBracket;":"\u23b4","OverParenthesis;":"\u23dc","PartialD;":"\u2202","Pcy;":"\u041f",
  "Pfr;":"\ud835\udd13","Phi;":"\u03a6","Pi;":"\u03a0","PlusMinus;":"\u00b1","Poincareplane;":"\u210c",
  "Popf;":"\u2119","Pr;":"\u2abb","Precedes;":"\u227a","PrecedesEqual;":"\u2aaf","PrecedesSlantEqual;":"\u227c",
  "PrecedesTilde;":"\u227e","Prime;":"\u2033","Product;":"\u220f","Proportion;":"\u2237","Proportional;":"\u221d",
  "Pscr;":"\ud835\udcab","Psi;":"\u03a8","QUOT":"\"","QUOT;":"\"","Qfr;":"\ud835\udd14","Qopf;":"\u211a",
  "Qscr;":"\ud835\udcac","RBarr;":"\u2910","REG":"\u00ae","REG;":"\u00ae","Racute;":"\u0154","Rang;":"\u27eb",
  "Rarr;":"\u21a0","Rarrtl;":"\u2916","Rcaron;":"\u0158","Rcedil;":"\u0156","Rcy;":"\u0420","Re;":"\u211c",
  "ReverseElement;":"\u220b","ReverseEquilibrium;":"\u21cb","ReverseUpEquilibrium;":"\u296f","Rfr;":"\u211c",
  "Rho;":"\u03a1","RightAngleBracket;":"\u27e9","RightArrow;":"\u2192","RightArrowBar;":"\u21e5",
  "RightArrowLeftArrow;":"\u21c4","RightCeiling;":"\u2309","RightDoubleBracket;":"\u27e7",
  "RightDownTeeVector;":"\u295d","RightDownVector;":"\u21c2","RightDownVectorBar;":"\u2955","RightFloor;":"\u230b",
  "RightTee;":"\u22a2","RightTeeArrow;":"\u21a6","RightTeeVector;":"\u295b","RightTriangle;":"\u22b3",
  "RightTriangleBar;":"\u29d0","RightTriangleEqual;":"\u22b5","RightUpDownVector;":"\u294f",
  "RightUpTeeVector;":"\u295c","RightUpVector;":"\u21be","RightUpVectorBar;":"\u2954","RightVector;":"\u21c0",
  "RightVectorBar;":"\u2953","Rightarrow;":"\u21d2","Ropf;":"\u211d","RoundImplies;":"\u2970","Rrightarrow;":"\u21db",
  "Rscr;":"\u211b","Rsh;":"\u21b1","RuleDelayed;":"\u29f4","SHCHcy;":"\u0429","SHcy;":"\u0428","SOFTcy;":"\u042c",
  "Sacute;":"\u015a","Sc;":"\u2abc","Scaron;":"\u0160","Scedil;":"\u015e","Scirc;":"\u015c","Scy;":"\u0421",
  "Sfr;":"\ud835\udd16","ShortDownArrow;":"\u2193","ShortLeftArrow;":"\u2190","ShortRightArrow;":"\u2192",
  "ShortUpArrow;":"\u2191","Sigma;":"\u03a3","SmallCircle;":"\u2218","Sopf;":"\ud835\udd4a","Sqrt;":"\u221a",
  "Square;":"\u25a1","SquareIntersection;":"\u2293","SquareSubset;":"\u228f","SquareSubsetEqual;":"\u2291",
  "SquareSuperset;":"\u2290","SquareSupersetEqual;":"\u2292","SquareUnion;":"\u2294","Sscr;":"\ud835\udcae",
  "Star;":"\u22c6","Sub;":"\u22d0","Subset;":"\u22d0","SubsetEqual;":"\u2286","Succeeds;":"\u227b",
  "SucceedsEqual;":"\u2ab0","SucceedsSlantEqual;":"\u227d","SucceedsTilde;":"\u227f","SuchThat;":"\u220b",
  "Sum;":"\u2211","Sup;":"\u22d1","Superset;":"\u2283","SupersetEqual;":"\u2287","Supset;":"\u22d1","THORN":"\u00de",
  "THORN;":"\u00de","TRADE;":"\u2122","TSHcy;":"\u040b","TScy;":"\u0426","Tab;":"\t","Tau;":"\u03a4",
  "Tcaron;":"\u0164","Tcedil;":"\u0162","Tcy;":"\u0422","Tfr;":"\ud835\udd17","Therefore;":"\u2234","Theta;":"\u0398",
  "ThickSpace;":"\u205f\u200a","ThinSpace;":"\u2009","Tilde;":"\u223c","TildeEqual;":"\u2243",
  "TildeFullEqual;":"\u2245","TildeTilde;":"\u2248","Topf;":"\ud835\udd4b","TripleDot;":"\u20db",
  "Tscr;":"\ud835\udcaf","Tstrok;":"\u0166","Uacute":"\u00da","Uacute;":"\u00da","Uarr;":"\u219f",
  "Uarrocir;":"\u2949","Ubrcy;":"\u040e","Ubreve;":"\u016c","Ucirc":"\u00db","Ucirc;":"\u00db","Ucy;":"\u0423",
  "Udblac;":"\u0170","Ufr;":"\ud835\udd18","Ugrave":"\u00d9","Ugrave;":"\u00d9","Umacr;":"\u016a","UnderBar;":"_",
  "UnderBrace;":"\u23df","UnderBracket;":"\u23b5","UnderParenthesis;":"\u23dd","Union;":"\u22c3",
  "UnionPlus;":"\u228e","Uogon;":"\u0172","Uopf;":"\ud835\udd4c","UpArrow;":"\u2191","UpArrowBar;":"\u2912",
  "UpArrowDownArrow;":"\u21c5","UpDownArrow;":"\u2195","UpEquilibrium;":"\u296e","UpTee;":"\u22a5",
  "UpTeeArrow;":"\u21a5","Uparrow;":"\u21d1","Updownarrow;":"\u21d5","UpperLeftArrow;":"\u2196",
  "UpperRightArrow;":"\u2197","Upsi;":"\u03d2","Upsilon;":"\u03a5","Uring;":"\u016e","Uscr;":"\ud835\udcb0",
  "Utilde;":"\u0168","Uuml":"\u00dc","Uuml;":"\u00dc","VDash;":"\u22ab","Vbar;":"\u2aeb","Vcy;":"\u0412",
  "Vdash;":"\u22a9","Vdashl;":"\u2ae6","Vee;":"\u22c1","Verbar;":"\u2016","Vert;":"\u2016","VerticalBar;":"\u2223",
  "VerticalLine;":"|","VerticalSeparator;":"\u2758","VerticalTilde;":"\u2240","VeryThinSpace;":"\u200a",
  "Vfr;":"\ud835\udd19","Vopf;":"\ud835\udd4d","Vscr;":"\ud835\udcb1","Vvdash;":"\u22aa","Wcirc;":"\u0174",
  "Wedge;":"\u22c0","Wfr;":"\ud835\udd1a","Wopf;":"\ud835\udd4e","Wscr;":"\ud835\udcb2","Xfr;":"\ud835\udd1b",
  "Xi;":"\u039e","Xopf;":"\ud835\udd4f","Xscr;":"\ud835\udcb3","YAcy;":"\u042f","YIcy;":"\u0407","YUcy;":"\u042e",
  "Yacute":"\u00dd","Yacute;":"\u00dd","Ycirc;":"\u0176","Ycy;":"\u042b","Yfr;":"\ud835\udd1c","Yopf;":"\ud835\udd50",
  "Yscr;":"\ud835\udcb4","Yuml;":"\u0178","ZHcy;":"\u0416","Zacute;":"\u0179","Zcaron;":"\u017d","Zcy;":"\u0417",
  "Zdot;":"\u017b","ZeroWidthSpace;":"\u200b","Zeta;":"\u0396","Zfr;":"\u2128","Zopf;":"\u2124",
  "Zscr;":"\ud835\udcb5","aacute":"\u00e1","aacute;":"\u00e1","abreve;":"\u0103","ac;":"\u223e","acE;":"\u223e\u0333",
  "acd;":"\u223f","acirc":"\u00e2","acirc;":"\u00e2","acute":"\u00b4","acute;":"\u00b4","acy;":"\u0430",
  "aelig":"\u00e6","aelig;":"\u00e6","af;":"\u2061","afr;":"\ud835\udd1e","agrave":"\u00e0","agrave;":"\u00e0",
  "alefsym;":"\u2135","aleph;":"\u2135","alpha;":"\u03b1","amacr;":"\u0101","amalg;":"\u2a3f","amp":"&","amp;":"&",
  "and;":"\u2227","andand;":"\u2a55","andd;":"\u2a5c","andslope;":"\u2a58","andv;":"\u2a5a","ang;":"\u2220",
  "ange;":"\u29a4","angle;":"\u2220","angmsd;":"\u2221","angmsdaa;":"\u29a8","angmsdab;":"\u29a9",
  "angmsdac;":"\u29aa","angmsdad;":"\u29ab","angmsdae;":"\u29ac","angmsdaf;":"\u29ad","angmsdag;":"\u29ae",
  "angmsdah;":"\u29af","angrt;":"\u221f","angrtvb;":"\u22be","angrtvbd;":"\u299d","angsph;":"\u2222",
  "angst;":"\u00c5","angzarr;":"\u237c","aogon;":"\u0105","aopf;":"\ud835\udd52","ap;":"\u2248","apE;":"\u2a70",
  "apacir;":"\u2a6f","ape;":"\u224a","apid;":"\u224b","apos;":"'","approx;":"\u2248","approxeq;":"\u224a",
  "aring":"\u00e5","aring;":"\u00e5","ascr;":"\ud835\udcb6","ast;":"*","asymp;":"\u2248","asympeq;":"\u224d",
  "atilde":"\u00e3","atilde;":"\u00e3","auml":"\u00e4","auml;":"\u00e4","awconint;":"\u2233","awint;":"\u2a11",
  "bNot;":"\u2aed","backcong;":"\u224c","backepsilon;":"\u03f6","backprime;":"\u2035","backsim;":"\u223d",
  "backsimeq;":"\u22cd","barvee;":"\u22bd","barwed;":"\u2305","barwedge;":"\u2305","bbrk;":"\u23b5",
  "bbrktbrk;":"\u23b6","bcong;":"\u224c","bcy;":"\u0431","bdquo;":"\u201e","becaus;":"\u2235","because;":"\u2235",
  "bemptyv;":"\u29b0","bepsi;":"\u03f6","bernou;":"\u212c","beta;":"\u03b2","beth;":"\u2136","between;":"\u226c",
  "bfr;":"\ud835\udd1f","bigcap;":"\u22c2","bigcirc;":"\u25ef","bigcup;":"\u22c3","bigodot;":"\u2a00",
  "bigoplus;":"\u2a01","bigotimes;":"\u2a02","bigsqcup;":"\u2a06","bigstar;":"\u2605","bigtriangledown;":"\u25bd",
  "bigtriangleup;":"\u25b3","biguplus;":"\u2a04","bigvee;":"\u22c1","bigwedge;":"\u22c0","bkarow;":"\u290d",
  "blacklozenge;":"\u29eb","blacksquare;":"\u25aa","blacktriangle;":"\u25b4","blacktriangledown;":"\u25be",
  "blacktriangleleft;":"\u25c2","blacktriangleright;":"\u25b8","blank;":"\u2423","blk12;":"\u2592","blk14;":"\u2591",
  "blk34;":"\u2593","block;":"\u2588","bne;":"=\u20e5","bnequiv;":"\u2261\u20e5","bnot;":"\u2310",
  "bopf;":"\ud835\udd53","bot;":"\u22a5","bottom;":"\u22a5","bowtie;":"\u22c8","boxDL;":"\u2557","boxDR;":"\u2554",
  "boxDl;":"\u2556","boxDr;":"\u2553","boxH;":"\u2550","boxHD;":"\u2566","boxHU;":"\u2569","boxHd;":"\u2564",
  "boxHu;":"\u2567","boxUL;":"\u255d","boxUR;":"\u255a","boxUl;":"\u255c","boxUr;":"\u2559","boxV;":"\u2551",
  "boxVH;":"\u256c","boxVL;":"\u2563","boxVR;":"\u2560","boxVh;":"\u256b","boxVl;":"\u2562","boxVr;":"\u255f",
  "boxbox;":"\u29c9","boxdL;":"\u2555","boxdR;":"\u2552","boxdl;":"\u2510","boxdr;":"\u250c","boxh;":"\u2500",
  "boxhD;":"\u2565","boxhU;":"\u2568","boxhd;":"\u252c","boxhu;":"\u2534","boxminus;":"\u229f","boxplus;":"\u229e",
  "boxtimes;":"\u22a0","boxuL;":"\u255b","boxuR;":"\u2558","boxul;":"\u2518","boxur;":"\u2514","boxv;":"\u2502",
  "boxvH;":"\u256a","boxvL;":"\u2561","boxvR;":"\u255e","boxvh;":"\u253c","boxvl;":"\u2524","boxvr;":"\u251c",
  "bprime;":"\u2035","breve;":"\u02d8","brvbar":"\u00a6","brvbar;":"\u00a6","bscr;":"\ud835\udcb7","bsemi;":"\u204f",
  "bsim;":"\u223d","bsime;":"\u22cd","bsol;":"\\","bsolb;":"\u29c5","bsolhsub;":"\u27c8","bull;":"\u2022",
  "bullet;":"\u2022","bump;":"\u224e","bumpE;":"\u2aae","bumpe;":"\u224f","bumpeq;":"\u224f","cacute;":"\u0107",
  "cap;":"\u2229","capand;":"\u2a44","capbrcup;":"\u2a49","capcap;":"\u2a4b","capcup;":"\u2a47","capdot;":"\u2a40",
  "caps;":"\u2229\ufe00","caret;":"\u2041","caron;":"\u02c7","ccaps;":"\u2a4d","ccaron;":"\u010d","ccedil":"\u00e7",
  "ccedil;":"\u00e7","ccirc;":"\u0109","ccups;":"\u2a4c","ccupssm;":"\u2a50","cdot;":"\u010b","cedil":"\u00b8",
  "cedil;":"\u00b8","cemptyv;":"\u29b2","cent":"\u00a2","cent;":"\u00a2","centerdot;":"\u00b7","cfr;":"\ud835\udd20",
  "chcy;":"\u0447","check;":"\u2713","checkmark;":"\u2713","chi;":"\u03c7","cir;":"\u25cb","cirE;":"\u29c3",
  "circ;":"\u02c6","circeq;":"\u2257","circlearrowleft;":"\u21ba","circlearrowright;":"\u21bb","circledR;":"\u00ae",
  "circledS;":"\u24c8","circledast;":"\u229b","circledcirc;":"\u229a","circleddash;":"\u229d","cire;":"\u2257",
  "cirfnint;":"\u2a10","cirmid;":"\u2aef","cirscir;":"\u29c2","clubs;":"\u2663","clubsuit;":"\u2663","colon;":":",
  "colone;":"\u2254","coloneq;":"\u2254","comma;":",","commat;":"@","comp;":"\u2201","compfn;":"\u2218",
  "complement;":"\u2201","complexes;":"\u2102","cong;":"\u2245","congdot;":"\u2a6d","conint;":"\u222e",
  "copf;":"\ud835\udd54","coprod;":"\u2210","copy":"\u00a9","copy;":"\u00a9","copysr;":"\u2117","crarr;":"\u21b5",
  "cross;":"\u2717","cscr;":"\ud835\udcb8","csub;":"\u2acf","csube;":"\u2ad1","csup;":"\u2ad0","csupe;":"\u2ad2",
  "ctdot;":"\u22ef","cudarrl;":"\u2938","cudarrr;":"\u2935","cuepr;":"\u22de","cuesc;":"\u22df","cularr;":"\u21b6",
  "cularrp;":"\u293d","cup;":"\u222a","cupbrcap;":"\u2a48","cupcap;":"\u2a46","cupcup;":"\u2a4a","cupdot;":"\u228d",
  "cupor;":"\u2a45","cups;":"\u222a\ufe00","curarr;":"\u21b7","curarrm;":"\u293c","curlyeqprec;":"\u22de",
  "curlyeqsucc;":"\u22df","curlyvee;":"\u22ce","curlywedge;":"\u22cf","curren":"\u00a4","curren;":"\u00a4",
  "curvearrowleft;":"\u21b6","curvearrowright;":"\u21b7","cuvee;":"\u22ce","cuwed;":"\u22cf","cwconint;":"\u2232",
  "cwint;":"\u2231","cylcty;":"\u232d","dArr;":"\u21d3","dHar;":"\u2965","dagger;":"\u2020","daleth;":"\u2138",
  "darr;":"\u2193","dash;":"\u2010","dashv;":"\u22a3","dbkarow;":"\u290f","dblac;":"\u02dd","dcaron;":"\u010f",
  "dcy;":"\u0434","dd;":"\u2146","ddagger;":"\u2021","ddarr;":"\u21ca","ddotseq;":"\u2a77","deg":"\u00b0",
  "deg;":"\u00b0","delta;":"\u03b4","demptyv;":"\u29b1","dfisht;":"\u297f","dfr;":"\ud835\udd21","dharl;":"\u21c3",
  "dharr;":"\u21c2","diam;":"\u22c4","diamond;":"\u22c4","diamondsuit;":"\u2666","diams;":"\u2666","die;":"\u00a8",
  "digamma;":"\u03dd","disin;":"\u22f2","div;":"\u00f7","divide":"\u00f7","divide;":"\u00f7",
  "divideontimes;":"\u22c7","divonx;":"\u22c7","djcy;":"\u0452","dlcorn;":"\u231e","dlcrop;":"\u230d","dollar;":"$",
  "dopf;":"\ud835\udd55","dot;":"\u02d9","doteq;":"\u2250","doteqdot;":"\u2251","dotminus;":"\u2238",
  "dotplus;":"\u2214","dotsquare;":"\u22a1","doublebarwedge;":"\u2306","downarrow;":"\u2193",
  "downdownarrows;":"\u21ca","downharpoonleft;":"\u21c3","downharpoonright;":"\u21c2","drbkarow;":"\u2910",
  "drcorn;":"\u231f","drcrop;":"\u230c","dscr;":"\ud835\udcb9","dscy;":"\u0455","dsol;":"\u29f6","dstrok;":"\u0111",
  "dtdot;":"\u22f1","dtri;":"\u25bf","dtrif;":"\u25be","duarr;":"\u21f5","duhar;":"\u296f","dwangle;":"\u29a6",
  "dzcy;":"\u045f","dzigrarr;":"\u27ff","eDDot;":"\u2a77","eDot;":"\u2251","eacute":"\u00e9","eacute;":"\u00e9",
  "easter;":"\u2a6e","ecaron;":"\u011b","ecir;":"\u2256","ecirc":"\u00ea","ecirc;":"\u00ea","ecolon;":"\u2255",
  "ecy;":"\u044d","edot;":"\u0117","ee;":"\u2147","efDot;":"\u2252","efr;":"\ud835\udd22","eg;":"\u2a9a",
  "egrave":"\u00e8","egrave;":"\u00e8","egs;":"\u2a96","egsdot;":"\u2a98","el;":"\u2a99","elinters;":"\u23e7",
  "ell;":"\u2113","els;":"\u2a95","elsdot;":"\u2a97","emacr;":"\u0113","empty;":"\u2205","emptyset;":"\u2205",
  "emptyv;":"\u2205","emsp13;":"\u2004","emsp14;":"\u2005","emsp;":"\u2003","eng;":"\u014b","ensp;":"\u2002",
  "eogon;":"\u0119","eopf;":"\ud835\udd56","epar;":"\u22d5","eparsl;":"\u29e3","eplus;":"\u2a71","epsi;":"\u03b5",
  "epsilon;":"\u03b5","epsiv;":"\u03f5","eqcirc;":"\u2256","eqcolon;":"\u2255","eqsim;":"\u2242",
  "eqslantgtr;":"\u2a96","eqslantless;":"\u2a95","equals;":"=","equest;":"\u225f","equiv;":"\u2261",
  "equivDD;":"\u2a78","eqvparsl;":"\u29e5","erDot;":"\u2253","erarr;":"\u2971","escr;":"\u212f","esdot;":"\u2250",
  "esim;":"\u2242","eta;":"\u03b7","eth":"\u00f0","eth;":"\u00f0","euml":"\u00eb","euml;":"\u00eb","euro;":"\u20ac",
  "excl;":"!","exist;":"\u2203","expectation;":"\u2130","exponentiale;":"\u2147","fallingdotseq;":"\u2252",
  "fcy;":"\u0444","female;":"\u2640","ffilig;":"\ufb03","fflig;":"\ufb00","ffllig;":"\ufb04","ffr;":"\ud835\udd23",
  "filig;":"\ufb01","fjlig;":"fj","flat;":"\u266d","fllig;":"\ufb02","fltns;":"\u25b1","fnof;":"\u0192",
  "fopf;":"\ud835\udd57","forall;":"\u2200","fork;":"\u22d4","forkv;":"\u2ad9","fpartint;":"\u2a0d","frac12":"\u00bd",
  "frac12;":"\u00bd","frac13;":"\u2153","frac14":"\u00bc","frac14;":"\u00bc","frac15;":"\u2155","frac16;":"\u2159",
  "frac18;":"\u215b","frac23;":"\u2154","frac25;":"\u2156","frac34":"\u00be","frac34;":"\u00be","frac35;":"\u2157",
  "frac38;":"\u215c","frac45;":"\u2158","frac56;":"\u215a","frac58;":"\u215d","frac78;":"\u215e","frasl;":"\u2044",
  "frown;":"\u2322","fscr;":"\ud835\udcbb","gE;":"\u2267","gEl;":"\u2a8c","gacute;":"\u01f5","gamma;":"\u03b3",
  "gammad;":"\u03dd","gap;":"\u2a86","gbreve;":"\u011f","gcirc;":"\u011d","gcy;":"\u0433","gdot;":"\u0121",
  "ge;":"\u2265","gel;":"\u22db","geq;":"\u2265","geqq;":"\u2267","geqslant;":"\u2a7e","ges;":"\u2a7e",
  "gescc;":"\u2aa9","gesdot;":"\u2a80","gesdoto;":"\u2a82","gesdotol;":"\u2a84","gesl;":"\u22db\ufe00",
  "gesles;":"\u2a94","gfr;":"\ud835\udd24","gg;":"\u226b","ggg;":"\u22d9","gimel;":"\u2137","gjcy;":"\u0453",
  "gl;":"\u2277","glE;":"\u2a92","gla;":"\u2aa5","glj;":"\u2aa4","gnE;":"\u2269","gnap;":"\u2a8a",
  "gnapprox;":"\u2a8a","gne;":"\u2a88","gneq;":"\u2a88","gneqq;":"\u2269","gnsim;":"\u22e7","gopf;":"\ud835\udd58",
  "grave;":"`","gscr;":"\u210a","gsim;":"\u2273","gsime;":"\u2a8e","gsiml;":"\u2a90","gt":">","gt;":">",
  "gtcc;":"\u2aa7","gtcir;":"\u2a7a","gtdot;":"\u22d7","gtlPar;":"\u2995","gtquest;":"\u2a7c","gtrapprox;":"\u2a86",
  "gtrarr;":"\u2978","gtrdot;":"\u22d7","gtreqless;":"\u22db","gtreqqless;":"\u2a8c","gtrless;":"\u2277",
  "gtrsim;":"\u2273","gvertneqq;":"\u2269\ufe00","gvnE;":"\u2269\ufe00","hArr;":"\u21d4","hairsp;":"\u200a",
  "half;":"\u00bd","hamilt;":"\u210b","hardcy;":"\u044a","harr;":"\u2194","harrcir;":"\u2948","harrw;":"\u21ad",
  "hbar;":"\u210f","hcirc;":"\u0125","hearts;":"\u2665","heartsuit;":"\u2665","hellip;":"\u2026","hercon;":"\u22b9",
  "hfr;":"\ud835\udd25","hksearow;":"\u2925","hkswarow;":"\u2926","hoarr;":"\u21ff","homtht;":"\u223b",
  "hookleftarrow;":"\u21a9","hookrightarrow;":"\u21aa","hopf;":"\ud835\udd59","horbar;":"\u2015",
  "hscr;":"\ud835\udcbd","hslash;":"\u210f","hstrok;":"\u0127","hybull;":"\u2043","hyphen;":"\u2010",
  "iacute":"\u00ed","iacute;":"\u00ed","ic;":"\u2063","icirc":"\u00ee","icirc;":"\u00ee","icy;":"\u0438",
  "iecy;":"\u0435","iexcl":"\u00a1","iexcl;":"\u00a1","iff;":"\u21d4","ifr;":"\ud835\udd26","igrave":"\u00ec",
  "igrave;":"\u00ec","ii;":"\u2148","iiiint;":"\u2a0c","iiint;":"\u222d","iinfin;":"\u29dc","iiota;":"\u2129",
  "ijlig;":"\u0133","imacr;":"\u012b","image;":"\u2111","imagline;":"\u2110","imagpart;":"\u2111","imath;":"\u0131",
  "imof;":"\u22b7","imped;":"\u01b5","in;":"\u2208","incare;":"\u2105","infin;":"\u221e","infintie;":"\u29dd",
  "inodot;":"\u0131","int;":"\u222b","intcal;":"\u22ba","integers;":"\u2124","intercal;":"\u22ba",
  "intlarhk;":"\u2a17","intprod;":"\u2a3c","iocy;":"\u0451","iogon;":"\u012f","iopf;":"\ud835\udd5a","iota;":"\u03b9",
  "iprod;":"\u2a3c","iquest":"\u00bf","iquest;":"\u00bf","iscr;":"\ud835\udcbe","isin;":"\u2208","isinE;":"\u22f9",
  "isindot;":"\u22f5","isins;":"\u22f4","isinsv;":"\u22f3","isinv;":"\u2208","it;":"\u2062","itilde;":"\u0129",
  "iukcy;":"\u0456","iuml":"\u00ef","iuml;":"\u00ef","jcirc;":"\u0135","jcy;":"\u0439","jfr;":"\ud835\udd27",
  "jmath;":"\u0237","jopf;":"\ud835\udd5b","jscr;":"\ud835\udcbf","jsercy;":"\u0458","jukcy;":"\u0454",
  "kappa;":"\u03ba","kappav;":"\u03f0","kcedil;":"\u0137","kcy;":"\u043a","kfr;":"\ud835\udd28","kgreen;":"\u0138",
  "khcy;":"\u0445","kjcy;":"\u045c","kopf;":"\ud835\udd5c","kscr;":"\ud835\udcc0","lAarr;":"\u21da","lArr;":"\u21d0",
  "lAtail;":"\u291b","lBarr;":"\u290e","lE;":"\u2266","lEg;":"\u2a8b","lHar;":"\u2962","lacute;":"\u013a",
  "laemptyv;":"\u29b4","lagran;":"\u2112","lambda;":"\u03bb","lang;":"\u27e8","langd;":"\u2991","langle;":"\u27e8",
  "lap;":"\u2a85","laquo":"\u00ab","laquo;":"\u00ab","larr;":"\u2190","larrb;":"\u21e4","larrbfs;":"\u291f",
  "larrfs;":"\u291d","larrhk;":"\u21a9","larrlp;":"\u21ab","larrpl;":"\u2939","larrsim;":"\u2973","larrtl;":"\u21a2",
  "lat;":"\u2aab","latail;":"\u2919","late;":"\u2aad","lates;":"\u2aad\ufe00","lbarr;":"\u290c","lbbrk;":"\u2772",
  "lbrace;":"{","lbrack;":"[","lbrke;":"\u298b","lbrksld;":"\u298f","lbrkslu;":"\u298d","lcaron;":"\u013e",
  "lcedil;":"\u013c","lceil;":"\u2308","lcub;":"{","lcy;":"\u043b","ldca;":"\u2936","ldquo;":"\u201c",
  "ldquor;":"\u201e","ldrdhar;":"\u2967","ldrushar;":"\u294b","ldsh;":"\u21b2","le;":"\u2264","leftarrow;":"\u2190",
  "leftarrowtail;":"\u21a2","leftharpoondown;":"\u21bd","leftharpoonup;":"\u21bc","leftleftarrows;":"\u21c7",
  "leftrightarrow;":"\u2194","leftrightarrows;":"\u21c6","leftrightharpoons;":"\u21cb",
  "leftrightsquigarrow;":"\u21ad","leftthreetimes;":"\u22cb","leg;":"\u22da","leq;":"\u2264","leqq;":"\u2266",
  "leqslant;":"\u2a7d","les;":"\u2a7d","lescc;":"\u2aa8","lesdot;":"\u2a7f","lesdoto;":"\u2a81","lesdotor;":"\u2a83",
  "lesg;":"\u22da\ufe00","lesges;":"\u2a93","lessapprox;":"\u2a85","lessdot;":"\u22d6","lesseqgtr;":"\u22da",
  "lesseqqgtr;":"\u2a8b","lessgtr;":"\u2276","lesssim;":"\u2272","lfisht;":"\u297c","lfloor;":"\u230a",
  "lfr;":"\ud835\udd29","lg;":"\u2276","lgE;":"\u2a91","lhard;":"\u21bd","lharu;":"\u21bc","lharul;":"\u296a",
  "lhblk;":"\u2584","ljcy;":"\u0459","ll;":"\u226a","llarr;":"\u21c7","llcorner;":"\u231e","llhard;":"\u296b",
  "lltri;":"\u25fa","lmidot;":"\u0140","lmoust;":"\u23b0","lmoustache;":"\u23b0","lnE;":"\u2268","lnap;":"\u2a89",
  "lnapprox;":"\u2a89","lne;":"\u2a87","lneq;":"\u2a87","lneqq;":"\u2268","lnsim;":"\u22e6","loang;":"\u27ec",
  "loarr;":"\u21fd","lobrk;":"\u27e6","longleftarrow;":"\u27f5","longleftrightarrow;":"\u27f7","longmapsto;":"\u27fc",
  "longrightarrow;":"\u27f6","looparrowleft;":"\u21ab","looparrowright;":"\u21ac","lopar;":"\u2985",
  "lopf;":"\ud835\udd5d","loplus;":"\u2a2d","lotimes;":"\u2a34","lowast;":"\u2217","lowbar;":"_","loz;":"\u25ca",
  "lozenge;":"\u25ca","lozf;":"\u29eb","lpar;":"(","lparlt;":"\u2993","lrarr;":"\u21c6","lrcorner;":"\u231f",
  "lrhar;":"\u21cb","lrhard;":"\u296d","lrm;":"\u200e","lrtri;":"\u22bf","lsaquo;":"\u2039","lscr;":"\ud835\udcc1",
  "lsh;":"\u21b0","lsim;":"\u2272","lsime;":"\u2a8d","lsimg;":"\u2a8f","lsqb;":"[","lsquo;":"\u2018",
  "lsquor;":"\u201a","lstrok;":"\u0142","lt":"<","lt;":"<","ltcc;":"\u2aa6","ltcir;":"\u2a79","ltdot;":"\u22d6",
  "lthree;":"\u22cb","ltimes;":"\u22c9","ltlarr;":"\u2976","ltquest;":"\u2a7b","ltrPar;":"\u2996","ltri;":"\u25c3",
  "ltrie;":"\u22b4","ltrif;":"\u25c2","lurdshar;":"\u294a","luruhar;":"\u2966","lvertneqq;":"\u2268\ufe00",
  "lvnE;":"\u2268\ufe00","mDDot;":"\u223a","macr":"\u00af","macr;":"\u00af","male;":"\u2642","malt;":"\u2720",
  "maltese;":"\u2720","map;":"\u21a6","mapsto;":"\u21a6","mapstodown;":"\u21a7","mapstoleft;":"\u21a4",
  "mapstoup;":"\u21a5","marker;":"\u25ae","mcomma;":"\u2a29","mcy;":"\u043c","mdash;":"\u2014",
  "measuredangle;":"\u2221","mfr;":"\ud835\udd2a","mho;":"\u2127","micro":"\u00b5","micro;":"\u00b5","mid;":"\u2223",
  "midast;":"*","midcir;":"\u2af0","middot":"\u00b7","middot;":"\u00b7","minus;":"\u2212","minusb;":"\u229f",
  "minusd;":"\u2238","minusdu;":"\u2a2a","mlcp;":"\u2adb","mldr;":"\u2026","mnplus;":"\u2213","models;":"\u22a7",
  "mopf;":"\ud835\udd5e","mp;":"\u2213","mscr;":"\ud835\udcc2","mstpos;":"\u223e","mu;":"\u03bc","multimap;":"\u22b8",
  "mumap;":"\u22b8","nGg;":"\u22d9\u0338","nGt;":"\u226b\u20d2","nGtv;":"\u226b\u0338","nLeftarrow;":"\u21cd",
  "nLeftrightarrow;":"\u21ce","nLl;":"\u22d8\u0338","nLt;":"\u226a\u20d2","nLtv;":"\u226a\u0338",
  "nRightarrow;":"\u21cf","nVDash;":"\u22af","nVdash;":"\u22ae","nabla;":"\u2207","nacute;":"\u0144",
  "nang;":"\u2220\u20d2","nap;":"\u2249","napE;":"\u2a70\u0338","napid;":"\u224b\u0338","napos;":"\u0149",
  "napprox;":"\u2249","natur;":"\u266e","natural;":"\u266e","naturals;":"\u2115","nbsp":"\u00a0","nbsp;":"\u00a0",
  "nbump;":"\u224e\u0338","nbumpe;":"\u224f\u0338","ncap;":"\u2a43","ncaron;":"\u0148","ncedil;":"\u0146",
  "ncong;":"\u2247","ncongdot;":"\u2a6d\u0338","ncup;":"\u2a42","ncy;":"\u043d","ndash;":"\u2013","ne;":"\u2260",
  "neArr;":"\u21d7","nearhk;":"\u2924","nearr;":"\u2197","nearrow;":"\u2197","nedot;":"\u2250\u0338",
  "nequiv;":"\u2262","nesear;":"\u2928","nesim;":"\u2242\u0338","nexist;":"\u2204","nexists;":"\u2204",
  "nfr;":"\ud835\udd2b","ngE;":"\u2267\u0338","nge;":"\u2271","ngeq;":"\u2271","ngeqq;":"\u2267\u0338",
  "ngeqslant;":"\u2a7e\u0338","nges;":"\u2a7e\u0338","ngsim;":"\u2275","ngt;":"\u226f","ngtr;":"\u226f",
  "nhArr;":"\u21ce","nharr;":"\u21ae","nhpar;":"\u2af2","ni;":"\u220b","nis;":"\u22fc","nisd;":"\u22fa",
  "niv;":"\u220b","njcy;":"\u045a","nlArr;":"\u21cd","nlE;":"\u2266\u0338","nlarr;":"\u219a","nldr;":"\u2025",
  "nle;":"\u2270","nleftarrow;":"\u219a","nleftrightarrow;":"\u21ae","nleq;":"\u2270","nleqq;":"\u2266\u0338",
  "nleqslant;":"\u2a7d\u0338","nles;":"\u2a7d\u0338","nless;":"\u226e","nlsim;":"\u2274","nlt;":"\u226e",
  "nltri;":"\u22ea","nltrie;":"\u22ec","nmid;":"\u2224","nopf;":"\ud835\udd5f","not":"\u00ac","not;":"\u00ac",
  "notin;":"\u2209","notinE;":"\u22f9\u0338","notindot;":"\u22f5\u0338","notinva;":"\u2209","notinvb;":"\u22f7",
  "notinvc;":"\u22f6","notni;":"\u220c","notniva;":"\u220c","notnivb;":"\u22fe","notnivc;":"\u22fd","npar;":"\u2226",
  "nparallel;":"\u2226","nparsl;":"\u2afd\u20e5","npart;":"\u2202\u0338","npolint;":"\u2a14","npr;":"\u2280",
  "nprcue;":"\u22e0","npre;":"\u2aaf\u0338","nprec;":"\u2280","npreceq;":"\u2aaf\u0338","nrArr;":"\u21cf",
  "nrarr;":"\u219b","nrarrc;":"\u2933\u0338","nrarrw;":"\u219d\u0338","nrightarrow;":"\u219b","nrtri;":"\u22eb",
  "nrtrie;":"\u22ed","nsc;":"\u2281","nsccue;":"\u22e1","nsce;":"\u2ab0\u0338","nscr;":"\ud835\udcc3",
  "nshortmid;":"\u2224","nshortparallel;":"\u2226","nsim;":"\u2241","nsime;":"\u2244","nsimeq;":"\u2244",
  "nsmid;":"\u2224","nspar;":"\u2226","nsqsube;":"\u22e2","nsqsupe;":"\u22e3","nsub;":"\u2284",
  "nsubE;":"\u2ac5\u0338","nsube;":"\u2288","nsubset;":"\u2282\u20d2","nsubseteq;":"\u2288",
  "nsubseteqq;":"\u2ac5\u0338","nsucc;":"\u2281","nsucceq;":"\u2ab0\u0338","nsup;":"\u2285","nsupE;":"\u2ac6\u0338",
  "nsupe;":"\u2289","nsupset;":"\u2283\u20d2","nsupseteq;":"\u2289","nsupseteqq;":"\u2ac6\u0338","ntgl;":"\u2279",
  "ntilde":"\u00f1","ntilde;":"\u00f1","ntlg;":"\u2278","ntriangleleft;":"\u22ea","ntrianglelefteq;":"\u22ec",
  "ntriangleright;":"\u22eb","ntrianglerighteq;":"\u22ed","nu;":"\u03bd","num;":"#","numero;":"\u2116",
  "numsp;":"\u2007","nvDash;":"\u22ad","nvHarr;":"\u2904","nvap;":"\u224d\u20d2","nvdash;":"\u22ac",
  "nvge;":"\u2265\u20d2","nvgt;":">\u20d2","nvinfin;":"\u29de","nvlArr;":"\u2902","nvle;":"\u2264\u20d2",
  "nvlt;":"<\u20d2","nvltrie;":"\u22b4\u20d2","nvrArr;":"\u2903","nvrtrie;":"\u22b5\u20d2","nvsim;":"\u223c\u20d2",
  "nwArr;":"\u21d6","nwarhk;":"\u2923","nwarr;":"\u2196","nwarrow;":"\u2196","nwnear;":"\u2927","oS;":"\u24c8",
  "oacute":"\u00f3","oacute;":"\u00f3","oast;":"\u229b","ocir;":"\u229a","ocirc":"\u00f4","ocirc;":"\u00f4",
  "ocy;":"\u043e","odash;":"\u229d","odblac;":"\u0151","odiv;":"\u2a38","odot;":"\u2299","odsold;":"\u29bc",
  "oelig;":"\u0153","ofcir;":"\u29bf","ofr;":"\ud835\udd2c","ogon;":"\u02db","ograve":"\u00f2","ograve;":"\u00f2",
  "ogt;":"\u29c1","ohbar;":"\u29b5","ohm;":"\u03a9","oint;":"\u222e","olarr;":"\u21ba","olcir;":"\u29be",
  "olcross;":"\u29bb","oline;":"\u203e","olt;":"\u29c0","omacr;":"\u014d","omega;":"\u03c9","omicron;":"\u03bf",
  "omid;":"\u29b6","ominus;":"\u2296","oopf;":"\ud835\udd60","opar;":"\u29b7","operp;":"\u29b9","oplus;":"\u2295",
  "or;":"\u2228","orarr;":"\u21bb","ord;":"\u2a5d","order;":"\u2134","orderof;":"\u2134","ordf":"\u00aa",
  "ordf;":"\u00aa","ordm":"\u00ba","ordm;":"\u00ba","origof;":"\u22b6","oror;":"\u2a56","orslope;":"\u2a57",
  "orv;":"\u2a5b","oscr;":"\u2134","oslash":"\u00f8","oslash;":"\u00f8","osol;":"\u2298","otilde":"\u00f5",
  "otilde;":"\u00f5","otimes;":"\u2297","otimesas;":"\u2a36","ouml":"\u00f6","ouml;":"\u00f6","ovbar;":"\u233d",
  "par;":"\u2225","para":"\u00b6","para;":"\u00b6","parallel;":"\u2225","parsim;":"\u2af3","parsl;":"\u2afd",
  "part;":"\u2202","pcy;":"\u043f","percnt;":"%","period;":".","permil;":"\u2030","perp;":"\u22a5",
  "pertenk;":"\u2031","pfr;":"\ud835\udd2d","phi;":"\u03c6","phiv;":"\u03d5","phmmat;":"\u2133","phone;":"\u260e",
  "pi;":"\u03c0","pitchfork;":"\u22d4","piv;":"\u03d6","planck;":"\u210f","planckh;":"\u210e","plankv;":"\u210f",
  "plus;":"+","plusacir;":"\u2a23","plusb;":"\u229e","pluscir;":"\u2a22","plusdo;":"\u2214","plusdu;":"\u2a25",
  "pluse;":"\u2a72","plusmn":"\u00b1","plusmn;":"\u00b1","plussim;":"\u2a26","plustwo;":"\u2a27","pm;":"\u00b1",
  "pointint;":"\u2a15","popf;":"\ud835\udd61","pound":"\u00a3","pound;":"\u00a3","pr;":"\u227a","prE;":"\u2ab3",
  "prap;":"\u2ab7","prcue;":"\u227c","pre;":"\u2aaf","prec;":"\u227a","precapprox;":"\u2ab7","preccurlyeq;":"\u227c",
  "preceq;":"\u2aaf","precnapprox;":"\u2ab9","precneqq;":"\u2ab5","precnsim;":"\u22e8","precsim;":"\u227e",
  "prime;":"\u2032","primes;":"\u2119","prnE;":"\u2ab5","prnap;":"\u2ab9","prnsim;":"\u22e8","prod;":"\u220f",
  "profalar;":"\u232e","profline;":"\u2312","profsurf;":"\u2313","prop;":"\u221d","propto;":"\u221d",
  "prsim;":"\u227e","prurel;":"\u22b0","pscr;":"\ud835\udcc5","psi;":"\u03c8","puncsp;":"\u2008",
  "qfr;":"\ud835\udd2e","qint;":"\u2a0c","qopf;":"\ud835\udd62","qprime;":"\u2057","qscr;":"\ud835\udcc6",
  "quaternions;":"\u210d","quatint;":"\u2a16","quest;":"?","questeq;":"\u225f","quot":"\"","quot;":"\"",
  "rAarr;":"\u21db","rArr;":"\u21d2","rAtail;":"\u291c","rBarr;":"\u290f","rHar;":"\u2964","race;":"\u223d\u0331",
  "racute;":"\u0155","radic;":"\u221a","raemptyv;":"\u29b3","rang;":"\u27e9","rangd;":"\u2992","range;":"\u29a5",
  "rangle;":"\u27e9","raquo":"\u00bb","raquo;":"\u00bb","rarr;":"\u2192","rarrap;":"\u2975","rarrb;":"\u21e5",
  "rarrbfs;":"\u2920","rarrc;":"\u2933","rarrfs;":"\u291e","rarrhk;":"\u21aa","rarrlp;":"\u21ac","rarrpl;":"\u2945",
  "rarrsim;":"\u2974","rarrtl;":"\u21a3","rarrw;":"\u219d","ratail;":"\u291a","ratio;":"\u2236","rationals;":"\u211a",
  "rbarr;":"\u290d","rbbrk;":"\u2773","rbrace;":"}","rbrack;":"]","rbrke;":"\u298c","rbrksld;":"\u298e",
  "rbrkslu;":"\u2990","rcaron;":"\u0159","rcedil;":"\u0157","rceil;":"\u2309","rcub;":"}","rcy;":"\u0440",
  "rdca;":"\u2937","rdldhar;":"\u2969","rdquo;":"\u201d","rdquor;":"\u201d","rdsh;":"\u21b3","real;":"\u211c",
  "realine;":"\u211b","realpart;":"\u211c","reals;":"\u211d","rect;":"\u25ad","reg":"\u00ae","reg;":"\u00ae",
  "rfisht;":"\u297d","rfloor;":"\u230b","rfr;":"\ud835\udd2f","rhard;":"\u21c1","rharu;":"\u21c0","rharul;":"\u296c",
  "rho;":"\u03c1","rhov;":"\u03f1","rightarrow;":"\u2192","rightarrowtail;":"\u21a3","rightharpoondown;":"\u21c1",
  "rightharpoonup;":"\u21c0","rightleftarrows;":"\u21c4","rightleftharpoons;":"\u21cc","rightrightarrows;":"\u21c9",
  "rightsquigarrow;":"\u219d","rightthreetimes;":"\u22cc","ring;":"\u02da","risingdotseq;":"\u2253","rlarr;":"\u21c4",
  "rlhar;":"\u21cc","rlm;":"\u200f","rmoust;":"\u23b1","rmoustache;":"\u23b1","rnmid;":"\u2aee","roang;":"\u27ed",
  "roarr;":"\u21fe","robrk;":"\u27e7","ropar;":"\u2986","ropf;":"\ud835\udd63","roplus;":"\u2a2e","rotimes;":"\u2a35",
  "rpar;":")","rpargt;":"\u2994","rppolint;":"\u2a12","rrarr;":"\u21c9","rsaquo;":"\u203a","rscr;":"\ud835\udcc7",
  "rsh;":"\u21b1","rsqb;":"]","rsquo;":"\u2019","rsquor;":"\u2019","rthree;":"\u22cc","rtimes;":"\u22ca",
  "rtri;":"\u25b9","rtrie;":"\u22b5","rtrif;":"\u25b8","rtriltri;":"\u29ce","ruluhar;":"\u2968","rx;":"\u211e",
  "sacute;":"\u015b","sbquo;":"\u201a","sc;":"\u227b","scE;":"\u2ab4","scap;":"\u2ab8","scaron;":"\u0161",
  "sccue;":"\u227d","sce;":"\u2ab0","scedil;":"\u015f","scirc;":"\u015d","scnE;":"\u2ab6","scnap;":"\u2aba",
  "scnsim;":"\u22e9","scpolint;":"\u2a13","scsim;":"\u227f","scy;":"\u0441","sdot;":"\u22c5","sdotb;":"\u22a1",
  "sdote;":"\u2a66","seArr;":"\u21d8","searhk;":"\u2925","searr;":"\u2198","searrow;":"\u2198","sect":"\u00a7",
  "sect;":"\u00a7","semi;":";","seswar;":"\u2929","setminus;":"\u2216","setmn;":"\u2216","sext;":"\u2736",
  "sfr;":"\ud835\udd30","sfrown;":"\u2322","sharp;":"\u266f","shchcy;":"\u0449","shcy;":"\u0448","shortmid;":"\u2223",
  "shortparallel;":"\u2225","shy":"\u00ad","shy;":"\u00ad","sigma;":"\u03c3","sigmaf;":"\u03c2","sigmav;":"\u03c2",
  "sim;":"\u223c","simdot;":"\u2a6a","sime;":"\u2243","simeq;":"\u2243","simg;":"\u2a9e","simgE;":"\u2aa0",
  "siml;":"\u2a9d","simlE;":"\u2a9f","simne;":"\u2246","simplus;":"\u2a24","simrarr;":"\u2972","slarr;":"\u2190",
  "smallsetminus;":"\u2216","smashp;":"\u2a33","smeparsl;":"\u29e4","smid;":"\u2223","smile;":"\u2323",
  "smt;":"\u2aaa","smte;":"\u2aac","smtes;":"\u2aac\ufe00","softcy;":"\u044c","sol;":"/","solb;":"\u29c4",
  "solbar;":"\u233f","sopf;":"\ud835\udd64","spades;":"\u2660","spadesuit;":"\u2660","spar;":"\u2225",
  "sqcap;":"\u2293","sqcaps;":"\u2293\ufe00","sqcup;":"\u2294","sqcups;":"\u2294\ufe00","sqsub;":"\u228f",
  "sqsube;":"\u2291","sqsubset;":"\u228f","sqsubseteq;":"\u2291","sqsup;":"\u2290","sqsupe;":"\u2292",
  "sqsupset;":"\u2290","sqsupseteq;":"\u2292","squ;":"\u25a1","square;":"\u25a1","squarf;":"\u25aa","squf;":"\u25aa",
  "srarr;":"\u2192","sscr;":"\ud835\udcc8","ssetmn;":"\u2216","ssmile;":"\u2323","sstarf;":"\u22c6","star;":"\u2606",
  "starf;":"\u2605","straightepsilon;":"\u03f5","straightphi;":"\u03d5","strns;":"\u00af","sub;":"\u2282",
  "subE;":"\u2ac5","subdot;":"\u2abd","sube;":"\u2286","subedot;":"\u2ac3","submult;":"\u2ac1","subnE;":"\u2acb",
  "subne;":"\u228a","subplus;":"\u2abf","subrarr;":"\u2979","subset;":"\u2282","subseteq;":"\u2286",
  "subseteqq;":"\u2ac5","subsetneq;":"\u228a","subsetneqq;":"\u2acb","subsim;":"\u2ac7","subsub;":"\u2ad5",
  "subsup;":"\u2ad3","succ;":"\u227b","succapprox;":"\u2ab8","succcurlyeq;":"\u227d","succeq;":"\u2ab0",
  "succnapprox;":"\u2aba","succneqq;":"\u2ab6","succnsim;":"\u22e9","succsim;":"\u227f","sum;":"\u2211",
  "sung;":"\u266a","sup1":"\u00b9","sup1;":"\u00b9","sup2":"\u00b2","sup2;":"\u00b2","sup3":"\u00b3","sup3;":"\u00b3",
  "sup;":"\u2283","supE;":"\u2ac6","supdot;":"\u2abe","supdsub;":"\u2ad8","supe;":"\u2287","supedot;":"\u2ac4",
  "suphsol;":"\u27c9","suphsub;":"\u2ad7","suplarr;":"\u297b","supmult;":"\u2ac2","supnE;":"\u2acc","supne;":"\u228b",
  "supplus;":"\u2ac0","supset;":"\u2283","supseteq;":"\u2287","supseteqq;":"\u2ac6","supsetneq;":"\u228b",
  "supsetneqq;":"\u2acc","supsim;":"\u2ac8","supsub;":"\u2ad4","supsup;":"\u2ad6","swArr;":"\u21d9",
  "swarhk;":"\u2926","swarr;":"\u2199","swarrow;":"\u2199","swnwar;":"\u292a","szlig":"\u00df","szlig;":"\u00df",
  "target;":"\u2316","tau;":"\u03c4","tbrk;":"\u23b4","tcaron;":"\u0165","tcedil;":"\u0163","tcy;":"\u0442",
  "tdot;":"\u20db","telrec;":"\u2315","tfr;":"\ud835\udd31","there4;":"\u2234","therefore;":"\u2234",
  "theta;":"\u03b8","thetasym;":"\u03d1","thetav;":"\u03d1","thickapprox;":"\u2248","thicksim;":"\u223c",
  "thinsp;":"\u2009","thkap;":"\u2248","thksim;":"\u223c","thorn":"\u00fe","thorn;":"\u00fe","tilde;":"\u02dc",
  "times":"\u00d7","times;":"\u00d7","timesb;":"\u22a0","timesbar;":"\u2a31","timesd;":"\u2a30","tint;":"\u222d",
  "toea;":"\u2928","top;":"\u22a4","topbot;":"\u2336","topcir;":"\u2af1","topf;":"\ud835\udd65","topfork;":"\u2ada",
  "tosa;":"\u2929","tprime;":"\u2034","trade;":"\u2122","triangle;":"\u25b5","triangledown;":"\u25bf",
  "triangleleft;":"\u25c3","trianglelefteq;":"\u22b4","triangleq;":"\u225c","triangleright;":"\u25b9",
  "trianglerighteq;":"\u22b5","tridot;":"\u25ec","trie;":"\u225c","triminus;":"\u2a3a","triplus;":"\u2a39",
  "trisb;":"\u29cd","tritime;":"\u2a3b","trpezium;":"\u23e2","tscr;":"\ud835\udcc9","tscy;":"\u0446",
  "tshcy;":"\u045b","tstrok;":"\u0167","twixt;":"\u226c","twoheadleftarrow;":"\u219e","twoheadrightarrow;":"\u21a0",
  "uArr;":"\u21d1","uHar;":"\u2963","uacute":"\u00fa","uacute;":"\u00fa","uarr;":"\u2191","ubrcy;":"\u045e",
  "ubreve;":"\u016d","ucirc":"\u00fb","ucirc;":"\u00fb","ucy;":"\u0443","udarr;":"\u21c5","udblac;":"\u0171",
  "udhar;":"\u296e","ufisht;":"\u297e","ufr;":"\ud835\udd32","ugrave":"\u00f9","ugrave;":"\u00f9","uharl;":"\u21bf",
  "uharr;":"\u21be","uhblk;":"\u2580","ulcorn;":"\u231c","ulcorner;":"\u231c","ulcrop;":"\u230f","ultri;":"\u25f8",
  "umacr;":"\u016b","uml":"\u00a8","uml;":"\u00a8","uogon;":"\u0173","uopf;":"\ud835\udd66","uparrow;":"\u2191",
  "updownarrow;":"\u2195","upharpoonleft;":"\u21bf","upharpoonright;":"\u21be","uplus;":"\u228e","upsi;":"\u03c5",
  "upsih;":"\u03d2","upsilon;":"\u03c5","upuparrows;":"\u21c8","urcorn;":"\u231d","urcorner;":"\u231d",
  "urcrop;":"\u230e","uring;":"\u016f","urtri;":"\u25f9","uscr;":"\ud835\udcca","utdot;":"\u22f0","utilde;":"\u0169",
  "utri;":"\u25b5","utrif;":"\u25b4","uuarr;":"\u21c8","uuml":"\u00fc","uuml;":"\u00fc","uwangle;":"\u29a7",
  "vArr;":"\u21d5","vBar;":"\u2ae8","vBarv;":"\u2ae9","vDash;":"\u22a8","vangrt;":"\u299c","varepsilon;":"\u03f5",
  "varkappa;":"\u03f0","varnothing;":"\u2205","varphi;":"\u03d5","varpi;":"\u03d6","varpropto;":"\u221d",
  "varr;":"\u2195","varrho;":"\u03f1","varsigma;":"\u03c2","varsubsetneq;":"\u228a\ufe00",
  "varsubsetneqq;":"\u2acb\ufe00","varsupsetneq;":"\u228b\ufe00","varsupsetneqq;":"\u2acc\ufe00","vartheta;":"\u03d1",
  "vartriangleleft;":"\u22b2","vartriangleright;":"\u22b3","vcy;":"\u0432","vdash;":"\u22a2","vee;":"\u2228",
  "veebar;":"\u22bb","veeeq;":"\u225a","vellip;":"\u22ee","verbar;":"|","vert;":"|","vfr;":"\ud835\udd33",
  "vltri;":"\u22b2","vnsub;":"\u2282\u20d2","vnsup;":"\u2283\u20d2","vopf;":"\ud835\udd67","vprop;":"\u221d",
  "vrtri;":"\u22b3","vscr;":"\ud835\udccb","vsubnE;":"\u2acb\ufe00","vsubne;":"\u228a\ufe00","vsupnE;":"\u2acc\ufe00",
  "vsupne;":"\u228b\ufe00","vzigzag;":"\u299a","wcirc;":"\u0175","wedbar;":"\u2a5f","wedge;":"\u2227",
  "wedgeq;":"\u2259","weierp;":"\u2118","wfr;":"\ud835\udd34","wopf;":"\ud835\udd68","wp;":"\u2118","wr;":"\u2240",
  "wreath;":"\u2240","wscr;":"\ud835\udccc","xcap;":"\u22c2","xcirc;":"\u25ef","xcup;":"\u22c3","xdtri;":"\u25bd",
  "xfr;":"\ud835\udd35","xhArr;":"\u27fa","xharr;":"\u27f7","xi;":"\u03be","xlArr;":"\u27f8","xlarr;":"\u27f5",
  "xmap;":"\u27fc","xnis;":"\u22fb","xodot;":"\u2a00","xopf;":"\ud835\udd69","xoplus;":"\u2a01","xotime;":"\u2a02",
  "xrArr;":"\u27f9","xrarr;":"\u27f6","xscr;":"\ud835\udccd","xsqcup;":"\u2a06","xuplus;":"\u2a04","xutri;":"\u25b3",
  "xvee;":"\u22c1","xwedge;":"\u22c0","yacute":"\u00fd","yacute;":"\u00fd","yacy;":"\u044f","ycirc;":"\u0177",
  "ycy;":"\u044b","yen":"\u00a5","yen;":"\u00a5","yfr;":"\ud835\udd36","yicy;":"\u0457","yopf;":"\ud835\udd6a",
  "yscr;":"\ud835\udcce","yucy;":"\u044e","yuml":"\u00ff","yuml;":"\u00ff","zacute;":"\u017a","zcaron;":"\u017e",
  "zcy;":"\u0437","zdot;":"\u017c","zeetrf;":"\u2128","zeta;":"\u03b6","zfr;":"\ud835\udd37","zhcy;":"\u0436",
  "zigrarr;":"\u21dd","zopf;":"\ud835\udd6b","zscr;":"\ud835\udccf","zwj;":"\u200d","zwnj;":"\u200c",
};
// Numeric references the HTML5 standard maps to another character (Python's html._invalid_charrefs).
/** @type {Record<number, string>} */
const INVALID_CHARREFS = {0:"\ufffd",13:"\r",128:"\u20ac",129:"\u0081",130:"\u201a",131:"\u0192",132:"\u201e",133:"\u2026",134:"\u2020",135:"\u2021",136:"\u02c6",137:"\u2030",138:"\u0160",139:"\u2039",140:"\u0152",141:"\u008d",142:"\u017d",143:"\u008f",144:"\u0090",145:"\u2018",146:"\u2019",147:"\u201c",148:"\u201d",149:"\u2022",150:"\u2013",151:"\u2014",152:"\u02dc",153:"\u2122",154:"\u0161",155:"\u203a",156:"\u0153",157:"\u009d",158:"\u017e",159:"\u0178"};
// Code points a numeric reference turns into nothing (Python's html._invalid_codepoints), as ranges.
const INVALID_CODEPOINTS = [[1,8],[11,11],[14,31],[127,159],[64976,65007],[65534,65535],[131070,131071],[196606,196607],[262142,262143],[327678,327679],[393214,393215],[458750,458751],[524286,524287],[589822,589823],[655358,655359],[720894,720895],[786430,786431],[851966,851967],[917502,917503],[983038,983039],[1048574,1048575],[1114110,1114111]];
// Unicode's names for every character a named reference or the cp1252 range gives; any other is named by its code point, in hex.
/** @type {Record<string, string>} */
const CHAR_NAMES = {
  "\u00a0":"NO-BREAK SPACE","\u00a1":"INVERTED EXCLAMATION MARK","\u00a2":"CENT SIGN","\u00a3":"POUND SIGN",
  "\u00a4":"CURRENCY SIGN","\u00a5":"YEN SIGN","\u00a6":"BROKEN BAR","\u00a7":"SECTION SIGN","\u00a8":"DIAERESIS",
  "\u00a9":"COPYRIGHT SIGN","\u00aa":"FEMININE ORDINAL INDICATOR",
  "\u00ab":"LEFT-POINTING DOUBLE ANGLE QUOTATION MARK","\u00ac":"NOT SIGN","\u00ad":"SOFT HYPHEN",
  "\u00ae":"REGISTERED SIGN","\u00af":"MACRON","\u00b0":"DEGREE SIGN","\u00b1":"PLUS-MINUS SIGN",
  "\u00b2":"SUPERSCRIPT TWO","\u00b3":"SUPERSCRIPT THREE","\u00b4":"ACUTE ACCENT","\u00b5":"MICRO SIGN",
  "\u00b6":"PILCROW SIGN","\u00b7":"MIDDLE DOT","\u00b8":"CEDILLA","\u00b9":"SUPERSCRIPT ONE",
  "\u00ba":"MASCULINE ORDINAL INDICATOR","\u00bb":"RIGHT-POINTING DOUBLE ANGLE QUOTATION MARK",
  "\u00bc":"VULGAR FRACTION ONE QUARTER","\u00bd":"VULGAR FRACTION ONE HALF",
  "\u00be":"VULGAR FRACTION THREE QUARTERS","\u00bf":"INVERTED QUESTION MARK",
  "\u00c0":"LATIN CAPITAL LETTER A WITH GRAVE","\u00c1":"LATIN CAPITAL LETTER A WITH ACUTE",
  "\u00c2":"LATIN CAPITAL LETTER A WITH CIRCUMFLEX","\u00c3":"LATIN CAPITAL LETTER A WITH TILDE",
  "\u00c4":"LATIN CAPITAL LETTER A WITH DIAERESIS","\u00c5":"LATIN CAPITAL LETTER A WITH RING ABOVE",
  "\u00c6":"LATIN CAPITAL LETTER AE","\u00c7":"LATIN CAPITAL LETTER C WITH CEDILLA",
  "\u00c8":"LATIN CAPITAL LETTER E WITH GRAVE","\u00c9":"LATIN CAPITAL LETTER E WITH ACUTE",
  "\u00ca":"LATIN CAPITAL LETTER E WITH CIRCUMFLEX","\u00cb":"LATIN CAPITAL LETTER E WITH DIAERESIS",
  "\u00cc":"LATIN CAPITAL LETTER I WITH GRAVE","\u00cd":"LATIN CAPITAL LETTER I WITH ACUTE",
  "\u00ce":"LATIN CAPITAL LETTER I WITH CIRCUMFLEX","\u00cf":"LATIN CAPITAL LETTER I WITH DIAERESIS",
  "\u00d0":"LATIN CAPITAL LETTER ETH","\u00d1":"LATIN CAPITAL LETTER N WITH TILDE",
  "\u00d2":"LATIN CAPITAL LETTER O WITH GRAVE","\u00d3":"LATIN CAPITAL LETTER O WITH ACUTE",
  "\u00d4":"LATIN CAPITAL LETTER O WITH CIRCUMFLEX","\u00d5":"LATIN CAPITAL LETTER O WITH TILDE",
  "\u00d6":"LATIN CAPITAL LETTER O WITH DIAERESIS","\u00d7":"MULTIPLICATION SIGN",
  "\u00d8":"LATIN CAPITAL LETTER O WITH STROKE","\u00d9":"LATIN CAPITAL LETTER U WITH GRAVE",
  "\u00da":"LATIN CAPITAL LETTER U WITH ACUTE","\u00db":"LATIN CAPITAL LETTER U WITH CIRCUMFLEX",
  "\u00dc":"LATIN CAPITAL LETTER U WITH DIAERESIS","\u00dd":"LATIN CAPITAL LETTER Y WITH ACUTE",
  "\u00de":"LATIN CAPITAL LETTER THORN","\u00df":"LATIN SMALL LETTER SHARP S",
  "\u00e0":"LATIN SMALL LETTER A WITH GRAVE","\u00e1":"LATIN SMALL LETTER A WITH ACUTE",
  "\u00e2":"LATIN SMALL LETTER A WITH CIRCUMFLEX","\u00e3":"LATIN SMALL LETTER A WITH TILDE",
  "\u00e4":"LATIN SMALL LETTER A WITH DIAERESIS","\u00e5":"LATIN SMALL LETTER A WITH RING ABOVE",
  "\u00e6":"LATIN SMALL LETTER AE","\u00e7":"LATIN SMALL LETTER C WITH CEDILLA",
  "\u00e8":"LATIN SMALL LETTER E WITH GRAVE","\u00e9":"LATIN SMALL LETTER E WITH ACUTE",
  "\u00ea":"LATIN SMALL LETTER E WITH CIRCUMFLEX","\u00eb":"LATIN SMALL LETTER E WITH DIAERESIS",
  "\u00ec":"LATIN SMALL LETTER I WITH GRAVE","\u00ed":"LATIN SMALL LETTER I WITH ACUTE",
  "\u00ee":"LATIN SMALL LETTER I WITH CIRCUMFLEX","\u00ef":"LATIN SMALL LETTER I WITH DIAERESIS",
  "\u00f0":"LATIN SMALL LETTER ETH","\u00f1":"LATIN SMALL LETTER N WITH TILDE",
  "\u00f2":"LATIN SMALL LETTER O WITH GRAVE","\u00f3":"LATIN SMALL LETTER O WITH ACUTE",
  "\u00f4":"LATIN SMALL LETTER O WITH CIRCUMFLEX","\u00f5":"LATIN SMALL LETTER O WITH TILDE",
  "\u00f6":"LATIN SMALL LETTER O WITH DIAERESIS","\u00f7":"DIVISION SIGN","\u00f8":"LATIN SMALL LETTER O WITH STROKE",
  "\u00f9":"LATIN SMALL LETTER U WITH GRAVE","\u00fa":"LATIN SMALL LETTER U WITH ACUTE",
  "\u00fb":"LATIN SMALL LETTER U WITH CIRCUMFLEX","\u00fc":"LATIN SMALL LETTER U WITH DIAERESIS",
  "\u00fd":"LATIN SMALL LETTER Y WITH ACUTE","\u00fe":"LATIN SMALL LETTER THORN",
  "\u00ff":"LATIN SMALL LETTER Y WITH DIAERESIS","\u0100":"LATIN CAPITAL LETTER A WITH MACRON",
  "\u0101":"LATIN SMALL LETTER A WITH MACRON","\u0102":"LATIN CAPITAL LETTER A WITH BREVE",
  "\u0103":"LATIN SMALL LETTER A WITH BREVE","\u0104":"LATIN CAPITAL LETTER A WITH OGONEK",
  "\u0105":"LATIN SMALL LETTER A WITH OGONEK","\u0106":"LATIN CAPITAL LETTER C WITH ACUTE",
  "\u0107":"LATIN SMALL LETTER C WITH ACUTE","\u0108":"LATIN CAPITAL LETTER C WITH CIRCUMFLEX",
  "\u0109":"LATIN SMALL LETTER C WITH CIRCUMFLEX","\u010a":"LATIN CAPITAL LETTER C WITH DOT ABOVE",
  "\u010b":"LATIN SMALL LETTER C WITH DOT ABOVE","\u010c":"LATIN CAPITAL LETTER C WITH CARON",
  "\u010d":"LATIN SMALL LETTER C WITH CARON","\u010e":"LATIN CAPITAL LETTER D WITH CARON",
  "\u010f":"LATIN SMALL LETTER D WITH CARON","\u0110":"LATIN CAPITAL LETTER D WITH STROKE",
  "\u0111":"LATIN SMALL LETTER D WITH STROKE","\u0112":"LATIN CAPITAL LETTER E WITH MACRON",
  "\u0113":"LATIN SMALL LETTER E WITH MACRON","\u0116":"LATIN CAPITAL LETTER E WITH DOT ABOVE",
  "\u0117":"LATIN SMALL LETTER E WITH DOT ABOVE","\u0118":"LATIN CAPITAL LETTER E WITH OGONEK",
  "\u0119":"LATIN SMALL LETTER E WITH OGONEK","\u011a":"LATIN CAPITAL LETTER E WITH CARON",
  "\u011b":"LATIN SMALL LETTER E WITH CARON","\u011c":"LATIN CAPITAL LETTER G WITH CIRCUMFLEX",
  "\u011d":"LATIN SMALL LETTER G WITH CIRCUMFLEX","\u011e":"LATIN CAPITAL LETTER G WITH BREVE",
  "\u011f":"LATIN SMALL LETTER G WITH BREVE","\u0120":"LATIN CAPITAL LETTER G WITH DOT ABOVE",
  "\u0121":"LATIN SMALL LETTER G WITH DOT ABOVE","\u0122":"LATIN CAPITAL LETTER G WITH CEDILLA",
  "\u0124":"LATIN CAPITAL LETTER H WITH CIRCUMFLEX","\u0125":"LATIN SMALL LETTER H WITH CIRCUMFLEX",
  "\u0126":"LATIN CAPITAL LETTER H WITH STROKE","\u0127":"LATIN SMALL LETTER H WITH STROKE",
  "\u0128":"LATIN CAPITAL LETTER I WITH TILDE","\u0129":"LATIN SMALL LETTER I WITH TILDE",
  "\u012a":"LATIN CAPITAL LETTER I WITH MACRON","\u012b":"LATIN SMALL LETTER I WITH MACRON",
  "\u012e":"LATIN CAPITAL LETTER I WITH OGONEK","\u012f":"LATIN SMALL LETTER I WITH OGONEK",
  "\u0130":"LATIN CAPITAL LETTER I WITH DOT ABOVE","\u0131":"LATIN SMALL LETTER DOTLESS I",
  "\u0132":"LATIN CAPITAL LIGATURE IJ","\u0133":"LATIN SMALL LIGATURE IJ",
  "\u0134":"LATIN CAPITAL LETTER J WITH CIRCUMFLEX","\u0135":"LATIN SMALL LETTER J WITH CIRCUMFLEX",
  "\u0136":"LATIN CAPITAL LETTER K WITH CEDILLA","\u0137":"LATIN SMALL LETTER K WITH CEDILLA",
  "\u0138":"LATIN SMALL LETTER KRA","\u0139":"LATIN CAPITAL LETTER L WITH ACUTE",
  "\u013a":"LATIN SMALL LETTER L WITH ACUTE","\u013b":"LATIN CAPITAL LETTER L WITH CEDILLA",
  "\u013c":"LATIN SMALL LETTER L WITH CEDILLA","\u013d":"LATIN CAPITAL LETTER L WITH CARON",
  "\u013e":"LATIN SMALL LETTER L WITH CARON","\u013f":"LATIN CAPITAL LETTER L WITH MIDDLE DOT",
  "\u0140":"LATIN SMALL LETTER L WITH MIDDLE DOT","\u0141":"LATIN CAPITAL LETTER L WITH STROKE",
  "\u0142":"LATIN SMALL LETTER L WITH STROKE","\u0143":"LATIN CAPITAL LETTER N WITH ACUTE",
  "\u0144":"LATIN SMALL LETTER N WITH ACUTE","\u0145":"LATIN CAPITAL LETTER N WITH CEDILLA",
  "\u0146":"LATIN SMALL LETTER N WITH CEDILLA","\u0147":"LATIN CAPITAL LETTER N WITH CARON",
  "\u0148":"LATIN SMALL LETTER N WITH CARON","\u0149":"LATIN SMALL LETTER N PRECEDED BY APOSTROPHE",
  "\u014a":"LATIN CAPITAL LETTER ENG","\u014b":"LATIN SMALL LETTER ENG","\u014c":"LATIN CAPITAL LETTER O WITH MACRON",
  "\u014d":"LATIN SMALL LETTER O WITH MACRON","\u0150":"LATIN CAPITAL LETTER O WITH DOUBLE ACUTE",
  "\u0151":"LATIN SMALL LETTER O WITH DOUBLE ACUTE","\u0152":"LATIN CAPITAL LIGATURE OE",
  "\u0153":"LATIN SMALL LIGATURE OE","\u0154":"LATIN CAPITAL LETTER R WITH ACUTE",
  "\u0155":"LATIN SMALL LETTER R WITH ACUTE","\u0156":"LATIN CAPITAL LETTER R WITH CEDILLA",
  "\u0157":"LATIN SMALL LETTER R WITH CEDILLA","\u0158":"LATIN CAPITAL LETTER R WITH CARON",
  "\u0159":"LATIN SMALL LETTER R WITH CARON","\u015a":"LATIN CAPITAL LETTER S WITH ACUTE",
  "\u015b":"LATIN SMALL LETTER S WITH ACUTE","\u015c":"LATIN CAPITAL LETTER S WITH CIRCUMFLEX",
  "\u015d":"LATIN SMALL LETTER S WITH CIRCUMFLEX","\u015e":"LATIN CAPITAL LETTER S WITH CEDILLA",
  "\u015f":"LATIN SMALL LETTER S WITH CEDILLA","\u0160":"LATIN CAPITAL LETTER S WITH CARON",
  "\u0161":"LATIN SMALL LETTER S WITH CARON","\u0162":"LATIN CAPITAL LETTER T WITH CEDILLA",
  "\u0163":"LATIN SMALL LETTER T WITH CEDILLA","\u0164":"LATIN CAPITAL LETTER T WITH CARON",
  "\u0165":"LATIN SMALL LETTER T WITH CARON","\u0166":"LATIN CAPITAL LETTER T WITH STROKE",
  "\u0167":"LATIN SMALL LETTER T WITH STROKE","\u0168":"LATIN CAPITAL LETTER U WITH TILDE",
  "\u0169":"LATIN SMALL LETTER U WITH TILDE","\u016a":"LATIN CAPITAL LETTER U WITH MACRON",
  "\u016b":"LATIN SMALL LETTER U WITH MACRON","\u016c":"LATIN CAPITAL LETTER U WITH BREVE",
  "\u016d":"LATIN SMALL LETTER U WITH BREVE","\u016e":"LATIN CAPITAL LETTER U WITH RING ABOVE",
  "\u016f":"LATIN SMALL LETTER U WITH RING ABOVE","\u0170":"LATIN CAPITAL LETTER U WITH DOUBLE ACUTE",
  "\u0171":"LATIN SMALL LETTER U WITH DOUBLE ACUTE","\u0172":"LATIN CAPITAL LETTER U WITH OGONEK",
  "\u0173":"LATIN SMALL LETTER U WITH OGONEK","\u0174":"LATIN CAPITAL LETTER W WITH CIRCUMFLEX",
  "\u0175":"LATIN SMALL LETTER W WITH CIRCUMFLEX","\u0176":"LATIN CAPITAL LETTER Y WITH CIRCUMFLEX",
  "\u0177":"LATIN SMALL LETTER Y WITH CIRCUMFLEX","\u0178":"LATIN CAPITAL LETTER Y WITH DIAERESIS",
  "\u0179":"LATIN CAPITAL LETTER Z WITH ACUTE","\u017a":"LATIN SMALL LETTER Z WITH ACUTE",
  "\u017b":"LATIN CAPITAL LETTER Z WITH DOT ABOVE","\u017c":"LATIN SMALL LETTER Z WITH DOT ABOVE",
  "\u017d":"LATIN CAPITAL LETTER Z WITH CARON","\u017e":"LATIN SMALL LETTER Z WITH CARON",
  "\u0192":"LATIN SMALL LETTER F WITH HOOK","\u01b5":"LATIN CAPITAL LETTER Z WITH STROKE",
  "\u01f5":"LATIN SMALL LETTER G WITH ACUTE","\u0237":"LATIN SMALL LETTER DOTLESS J",
  "\u02c6":"MODIFIER LETTER CIRCUMFLEX ACCENT","\u02c7":"CARON","\u02d8":"BREVE","\u02d9":"DOT ABOVE",
  "\u02da":"RING ABOVE","\u02db":"OGONEK","\u02dc":"SMALL TILDE","\u02dd":"DOUBLE ACUTE ACCENT",
  "\u0311":"COMBINING INVERTED BREVE","\u0331":"COMBINING MACRON BELOW","\u0333":"COMBINING DOUBLE LOW LINE",
  "\u0338":"COMBINING LONG SOLIDUS OVERLAY","\u0391":"GREEK CAPITAL LETTER ALPHA",
  "\u0392":"GREEK CAPITAL LETTER BETA","\u0393":"GREEK CAPITAL LETTER GAMMA","\u0394":"GREEK CAPITAL LETTER DELTA",
  "\u0395":"GREEK CAPITAL LETTER EPSILON","\u0396":"GREEK CAPITAL LETTER ZETA","\u0397":"GREEK CAPITAL LETTER ETA",
  "\u0398":"GREEK CAPITAL LETTER THETA","\u0399":"GREEK CAPITAL LETTER IOTA","\u039a":"GREEK CAPITAL LETTER KAPPA",
  "\u039b":"GREEK CAPITAL LETTER LAMDA","\u039c":"GREEK CAPITAL LETTER MU","\u039d":"GREEK CAPITAL LETTER NU",
  "\u039e":"GREEK CAPITAL LETTER XI","\u039f":"GREEK CAPITAL LETTER OMICRON","\u03a0":"GREEK CAPITAL LETTER PI",
  "\u03a1":"GREEK CAPITAL LETTER RHO","\u03a3":"GREEK CAPITAL LETTER SIGMA","\u03a4":"GREEK CAPITAL LETTER TAU",
  "\u03a5":"GREEK CAPITAL LETTER UPSILON","\u03a6":"GREEK CAPITAL LETTER PHI","\u03a7":"GREEK CAPITAL LETTER CHI",
  "\u03a8":"GREEK CAPITAL LETTER PSI","\u03a9":"GREEK CAPITAL LETTER OMEGA","\u03b1":"GREEK SMALL LETTER ALPHA",
  "\u03b2":"GREEK SMALL LETTER BETA","\u03b3":"GREEK SMALL LETTER GAMMA","\u03b4":"GREEK SMALL LETTER DELTA",
  "\u03b5":"GREEK SMALL LETTER EPSILON","\u03b6":"GREEK SMALL LETTER ZETA","\u03b7":"GREEK SMALL LETTER ETA",
  "\u03b8":"GREEK SMALL LETTER THETA","\u03b9":"GREEK SMALL LETTER IOTA","\u03ba":"GREEK SMALL LETTER KAPPA",
  "\u03bb":"GREEK SMALL LETTER LAMDA","\u03bc":"GREEK SMALL LETTER MU","\u03bd":"GREEK SMALL LETTER NU",
  "\u03be":"GREEK SMALL LETTER XI","\u03bf":"GREEK SMALL LETTER OMICRON","\u03c0":"GREEK SMALL LETTER PI",
  "\u03c1":"GREEK SMALL LETTER RHO","\u03c2":"GREEK SMALL LETTER FINAL SIGMA","\u03c3":"GREEK SMALL LETTER SIGMA",
  "\u03c4":"GREEK SMALL LETTER TAU","\u03c5":"GREEK SMALL LETTER UPSILON","\u03c6":"GREEK SMALL LETTER PHI",
  "\u03c7":"GREEK SMALL LETTER CHI","\u03c8":"GREEK SMALL LETTER PSI","\u03c9":"GREEK SMALL LETTER OMEGA",
  "\u03d1":"GREEK THETA SYMBOL","\u03d2":"GREEK UPSILON WITH HOOK SYMBOL","\u03d5":"GREEK PHI SYMBOL",
  "\u03d6":"GREEK PI SYMBOL","\u03dc":"GREEK LETTER DIGAMMA","\u03dd":"GREEK SMALL LETTER DIGAMMA",
  "\u03f0":"GREEK KAPPA SYMBOL","\u03f1":"GREEK RHO SYMBOL","\u03f5":"GREEK LUNATE EPSILON SYMBOL",
  "\u03f6":"GREEK REVERSED LUNATE EPSILON SYMBOL","\u0401":"CYRILLIC CAPITAL LETTER IO",
  "\u0402":"CYRILLIC CAPITAL LETTER DJE","\u0403":"CYRILLIC CAPITAL LETTER GJE",
  "\u0404":"CYRILLIC CAPITAL LETTER UKRAINIAN IE","\u0405":"CYRILLIC CAPITAL LETTER DZE",
  "\u0406":"CYRILLIC CAPITAL LETTER BYELORUSSIAN-UKRAINIAN I","\u0407":"CYRILLIC CAPITAL LETTER YI",
  "\u0408":"CYRILLIC CAPITAL LETTER JE","\u0409":"CYRILLIC CAPITAL LETTER LJE","\u040a":"CYRILLIC CAPITAL LETTER NJE",
  "\u040b":"CYRILLIC CAPITAL LETTER TSHE","\u040c":"CYRILLIC CAPITAL LETTER KJE",
  "\u040e":"CYRILLIC CAPITAL LETTER SHORT U","\u040f":"CYRILLIC CAPITAL LETTER DZHE",
  "\u0410":"CYRILLIC CAPITAL LETTER A","\u0411":"CYRILLIC CAPITAL LETTER BE","\u0412":"CYRILLIC CAPITAL LETTER VE",
  "\u0413":"CYRILLIC CAPITAL LETTER GHE","\u0414":"CYRILLIC CAPITAL LETTER DE","\u0415":"CYRILLIC CAPITAL LETTER IE",
  "\u0416":"CYRILLIC CAPITAL LETTER ZHE","\u0417":"CYRILLIC CAPITAL LETTER ZE","\u0418":"CYRILLIC CAPITAL LETTER I",
  "\u0419":"CYRILLIC CAPITAL LETTER SHORT I","\u041a":"CYRILLIC CAPITAL LETTER KA",
  "\u041b":"CYRILLIC CAPITAL LETTER EL","\u041c":"CYRILLIC CAPITAL LETTER EM","\u041d":"CYRILLIC CAPITAL LETTER EN",
  "\u041e":"CYRILLIC CAPITAL LETTER O","\u041f":"CYRILLIC CAPITAL LETTER PE","\u0420":"CYRILLIC CAPITAL LETTER ER",
  "\u0421":"CYRILLIC CAPITAL LETTER ES","\u0422":"CYRILLIC CAPITAL LETTER TE","\u0423":"CYRILLIC CAPITAL LETTER U",
  "\u0424":"CYRILLIC CAPITAL LETTER EF","\u0425":"CYRILLIC CAPITAL LETTER HA","\u0426":"CYRILLIC CAPITAL LETTER TSE",
  "\u0427":"CYRILLIC CAPITAL LETTER CHE","\u0428":"CYRILLIC CAPITAL LETTER SHA",
  "\u0429":"CYRILLIC CAPITAL LETTER SHCHA","\u042a":"CYRILLIC CAPITAL LETTER HARD SIGN",
  "\u042b":"CYRILLIC CAPITAL LETTER YERU","\u042c":"CYRILLIC CAPITAL LETTER SOFT SIGN",
  "\u042d":"CYRILLIC CAPITAL LETTER E","\u042e":"CYRILLIC CAPITAL LETTER YU","\u042f":"CYRILLIC CAPITAL LETTER YA",
  "\u0430":"CYRILLIC SMALL LETTER A","\u0431":"CYRILLIC SMALL LETTER BE","\u0432":"CYRILLIC SMALL LETTER VE",
  "\u0433":"CYRILLIC SMALL LETTER GHE","\u0434":"CYRILLIC SMALL LETTER DE","\u0435":"CYRILLIC SMALL LETTER IE",
  "\u0436":"CYRILLIC SMALL LETTER ZHE","\u0437":"CYRILLIC SMALL LETTER ZE","\u0438":"CYRILLIC SMALL LETTER I",
  "\u0439":"CYRILLIC SMALL LETTER SHORT I","\u043a":"CYRILLIC SMALL LETTER KA","\u043b":"CYRILLIC SMALL LETTER EL",
  "\u043c":"CYRILLIC SMALL LETTER EM","\u043d":"CYRILLIC SMALL LETTER EN","\u043e":"CYRILLIC SMALL LETTER O",
  "\u043f":"CYRILLIC SMALL LETTER PE","\u0440":"CYRILLIC SMALL LETTER ER","\u0441":"CYRILLIC SMALL LETTER ES",
  "\u0442":"CYRILLIC SMALL LETTER TE","\u0443":"CYRILLIC SMALL LETTER U","\u0444":"CYRILLIC SMALL LETTER EF",
  "\u0445":"CYRILLIC SMALL LETTER HA","\u0446":"CYRILLIC SMALL LETTER TSE","\u0447":"CYRILLIC SMALL LETTER CHE",
  "\u0448":"CYRILLIC SMALL LETTER SHA","\u0449":"CYRILLIC SMALL LETTER SHCHA",
  "\u044a":"CYRILLIC SMALL LETTER HARD SIGN","\u044b":"CYRILLIC SMALL LETTER YERU",
  "\u044c":"CYRILLIC SMALL LETTER SOFT SIGN","\u044d":"CYRILLIC SMALL LETTER E","\u044e":"CYRILLIC SMALL LETTER YU",
  "\u044f":"CYRILLIC SMALL LETTER YA","\u0451":"CYRILLIC SMALL LETTER IO","\u0452":"CYRILLIC SMALL LETTER DJE",
  "\u0453":"CYRILLIC SMALL LETTER GJE","\u0454":"CYRILLIC SMALL LETTER UKRAINIAN IE",
  "\u0455":"CYRILLIC SMALL LETTER DZE","\u0456":"CYRILLIC SMALL LETTER BYELORUSSIAN-UKRAINIAN I",
  "\u0457":"CYRILLIC SMALL LETTER YI","\u0458":"CYRILLIC SMALL LETTER JE","\u0459":"CYRILLIC SMALL LETTER LJE",
  "\u045a":"CYRILLIC SMALL LETTER NJE","\u045b":"CYRILLIC SMALL LETTER TSHE","\u045c":"CYRILLIC SMALL LETTER KJE",
  "\u045e":"CYRILLIC SMALL LETTER SHORT U","\u045f":"CYRILLIC SMALL LETTER DZHE","\u2002":"EN SPACE",
  "\u2003":"EM SPACE","\u2004":"THREE-PER-EM SPACE","\u2005":"FOUR-PER-EM SPACE","\u2007":"FIGURE SPACE",
  "\u2008":"PUNCTUATION SPACE","\u2009":"THIN SPACE","\u200a":"HAIR SPACE","\u200b":"ZERO WIDTH SPACE",
  "\u200c":"ZERO WIDTH NON-JOINER","\u200d":"ZERO WIDTH JOINER","\u200e":"LEFT-TO-RIGHT MARK",
  "\u200f":"RIGHT-TO-LEFT MARK","\u2010":"HYPHEN","\u2013":"EN DASH","\u2014":"EM DASH","\u2015":"HORIZONTAL BAR",
  "\u2016":"DOUBLE VERTICAL LINE","\u2018":"LEFT SINGLE QUOTATION MARK","\u2019":"RIGHT SINGLE QUOTATION MARK",
  "\u201a":"SINGLE LOW-9 QUOTATION MARK","\u201c":"LEFT DOUBLE QUOTATION MARK","\u201d":"RIGHT DOUBLE QUOTATION MARK",
  "\u201e":"DOUBLE LOW-9 QUOTATION MARK","\u2020":"DAGGER","\u2021":"DOUBLE DAGGER","\u2022":"BULLET",
  "\u2025":"TWO DOT LEADER","\u2026":"HORIZONTAL ELLIPSIS","\u2030":"PER MILLE SIGN","\u2031":"PER TEN THOUSAND SIGN",
  "\u2032":"PRIME","\u2033":"DOUBLE PRIME","\u2034":"TRIPLE PRIME","\u2035":"REVERSED PRIME",
  "\u2039":"SINGLE LEFT-POINTING ANGLE QUOTATION MARK","\u203a":"SINGLE RIGHT-POINTING ANGLE QUOTATION MARK",
  "\u203e":"OVERLINE","\u2041":"CARET INSERTION POINT","\u2043":"HYPHEN BULLET","\u2044":"FRACTION SLASH",
  "\u204f":"REVERSED SEMICOLON","\u2057":"QUADRUPLE PRIME","\u205f":"MEDIUM MATHEMATICAL SPACE",
  "\u2060":"WORD JOINER","\u2061":"FUNCTION APPLICATION","\u2062":"INVISIBLE TIMES","\u2063":"INVISIBLE SEPARATOR",
  "\u20ac":"EURO SIGN","\u20d2":"COMBINING LONG VERTICAL LINE OVERLAY","\u20db":"COMBINING THREE DOTS ABOVE",
  "\u20dc":"COMBINING FOUR DOTS ABOVE","\u20e5":"COMBINING REVERSE SOLIDUS OVERLAY",
  "\u2102":"DOUBLE-STRUCK CAPITAL C","\u2105":"CARE OF","\u210a":"SCRIPT SMALL G","\u210b":"SCRIPT CAPITAL H",
  "\u210c":"BLACK-LETTER CAPITAL H","\u210d":"DOUBLE-STRUCK CAPITAL H","\u210e":"PLANCK CONSTANT",
  "\u210f":"PLANCK CONSTANT OVER TWO PI","\u2110":"SCRIPT CAPITAL I","\u2111":"BLACK-LETTER CAPITAL I",
  "\u2112":"SCRIPT CAPITAL L","\u2113":"SCRIPT SMALL L","\u2115":"DOUBLE-STRUCK CAPITAL N","\u2116":"NUMERO SIGN",
  "\u2117":"SOUND RECORDING COPYRIGHT","\u2118":"SCRIPT CAPITAL P","\u2119":"DOUBLE-STRUCK CAPITAL P",
  "\u211a":"DOUBLE-STRUCK CAPITAL Q","\u211b":"SCRIPT CAPITAL R","\u211c":"BLACK-LETTER CAPITAL R",
  "\u211d":"DOUBLE-STRUCK CAPITAL R","\u211e":"PRESCRIPTION TAKE","\u2122":"TRADE MARK SIGN",
  "\u2124":"DOUBLE-STRUCK CAPITAL Z","\u2127":"INVERTED OHM SIGN","\u2128":"BLACK-LETTER CAPITAL Z",
  "\u2129":"TURNED GREEK SMALL LETTER IOTA","\u212c":"SCRIPT CAPITAL B","\u212d":"BLACK-LETTER CAPITAL C",
  "\u212f":"SCRIPT SMALL E","\u2130":"SCRIPT CAPITAL E","\u2131":"SCRIPT CAPITAL F","\u2133":"SCRIPT CAPITAL M",
  "\u2134":"SCRIPT SMALL O","\u2135":"ALEF SYMBOL","\u2136":"BET SYMBOL","\u2137":"GIMEL SYMBOL",
  "\u2138":"DALET SYMBOL","\u2145":"DOUBLE-STRUCK ITALIC CAPITAL D","\u2146":"DOUBLE-STRUCK ITALIC SMALL D",
  "\u2147":"DOUBLE-STRUCK ITALIC SMALL E","\u2148":"DOUBLE-STRUCK ITALIC SMALL I",
  "\u2153":"VULGAR FRACTION ONE THIRD","\u2154":"VULGAR FRACTION TWO THIRDS","\u2155":"VULGAR FRACTION ONE FIFTH",
  "\u2156":"VULGAR FRACTION TWO FIFTHS","\u2157":"VULGAR FRACTION THREE FIFTHS",
  "\u2158":"VULGAR FRACTION FOUR FIFTHS","\u2159":"VULGAR FRACTION ONE SIXTH","\u215a":"VULGAR FRACTION FIVE SIXTHS",
  "\u215b":"VULGAR FRACTION ONE EIGHTH","\u215c":"VULGAR FRACTION THREE EIGHTHS",
  "\u215d":"VULGAR FRACTION FIVE EIGHTHS","\u215e":"VULGAR FRACTION SEVEN EIGHTHS","\u2190":"LEFTWARDS ARROW",
  "\u2191":"UPWARDS ARROW","\u2192":"RIGHTWARDS ARROW","\u2193":"DOWNWARDS ARROW","\u2194":"LEFT RIGHT ARROW",
  "\u2195":"UP DOWN ARROW","\u2196":"NORTH WEST ARROW","\u2197":"NORTH EAST ARROW","\u2198":"SOUTH EAST ARROW",
  "\u2199":"SOUTH WEST ARROW","\u219a":"LEFTWARDS ARROW WITH STROKE","\u219b":"RIGHTWARDS ARROW WITH STROKE",
  "\u219d":"RIGHTWARDS WAVE ARROW","\u219e":"LEFTWARDS TWO HEADED ARROW","\u219f":"UPWARDS TWO HEADED ARROW",
  "\u21a0":"RIGHTWARDS TWO HEADED ARROW","\u21a1":"DOWNWARDS TWO HEADED ARROW","\u21a2":"LEFTWARDS ARROW WITH TAIL",
  "\u21a3":"RIGHTWARDS ARROW WITH TAIL","\u21a4":"LEFTWARDS ARROW FROM BAR","\u21a5":"UPWARDS ARROW FROM BAR",
  "\u21a6":"RIGHTWARDS ARROW FROM BAR","\u21a7":"DOWNWARDS ARROW FROM BAR","\u21a9":"LEFTWARDS ARROW WITH HOOK",
  "\u21aa":"RIGHTWARDS ARROW WITH HOOK","\u21ab":"LEFTWARDS ARROW WITH LOOP","\u21ac":"RIGHTWARDS ARROW WITH LOOP",
  "\u21ad":"LEFT RIGHT WAVE ARROW","\u21ae":"LEFT RIGHT ARROW WITH STROKE",
  "\u21b0":"UPWARDS ARROW WITH TIP LEFTWARDS","\u21b1":"UPWARDS ARROW WITH TIP RIGHTWARDS",
  "\u21b2":"DOWNWARDS ARROW WITH TIP LEFTWARDS","\u21b3":"DOWNWARDS ARROW WITH TIP RIGHTWARDS",
  "\u21b5":"DOWNWARDS ARROW WITH CORNER LEFTWARDS","\u21b6":"ANTICLOCKWISE TOP SEMICIRCLE ARROW",
  "\u21b7":"CLOCKWISE TOP SEMICIRCLE ARROW","\u21ba":"ANTICLOCKWISE OPEN CIRCLE ARROW",
  "\u21bb":"CLOCKWISE OPEN CIRCLE ARROW","\u21bc":"LEFTWARDS HARPOON WITH BARB UPWARDS",
  "\u21bd":"LEFTWARDS HARPOON WITH BARB DOWNWARDS","\u21be":"UPWARDS HARPOON WITH BARB RIGHTWARDS",
  "\u21bf":"UPWARDS HARPOON WITH BARB LEFTWARDS","\u21c0":"RIGHTWARDS HARPOON WITH BARB UPWARDS",
  "\u21c1":"RIGHTWARDS HARPOON WITH BARB DOWNWARDS","\u21c2":"DOWNWARDS HARPOON WITH BARB RIGHTWARDS",
  "\u21c3":"DOWNWARDS HARPOON WITH BARB LEFTWARDS","\u21c4":"RIGHTWARDS ARROW OVER LEFTWARDS ARROW",
  "\u21c5":"UPWARDS ARROW LEFTWARDS OF DOWNWARDS ARROW","\u21c6":"LEFTWARDS ARROW OVER RIGHTWARDS ARROW",
  "\u21c7":"LEFTWARDS PAIRED ARROWS","\u21c8":"UPWARDS PAIRED ARROWS","\u21c9":"RIGHTWARDS PAIRED ARROWS",
  "\u21ca":"DOWNWARDS PAIRED ARROWS","\u21cb":"LEFTWARDS HARPOON OVER RIGHTWARDS HARPOON",
  "\u21cc":"RIGHTWARDS HARPOON OVER LEFTWARDS HARPOON","\u21cd":"LEFTWARDS DOUBLE ARROW WITH STROKE",
  "\u21ce":"LEFT RIGHT DOUBLE ARROW WITH STROKE","\u21cf":"RIGHTWARDS DOUBLE ARROW WITH STROKE",
  "\u21d0":"LEFTWARDS DOUBLE ARROW","\u21d1":"UPWARDS DOUBLE ARROW","\u21d2":"RIGHTWARDS DOUBLE ARROW",
  "\u21d3":"DOWNWARDS DOUBLE ARROW","\u21d4":"LEFT RIGHT DOUBLE ARROW","\u21d5":"UP DOWN DOUBLE ARROW",
  "\u21d6":"NORTH WEST DOUBLE ARROW","\u21d7":"NORTH EAST DOUBLE ARROW","\u21d8":"SOUTH EAST DOUBLE ARROW",
  "\u21d9":"SOUTH WEST DOUBLE ARROW","\u21da":"LEFTWARDS TRIPLE ARROW","\u21db":"RIGHTWARDS TRIPLE ARROW",
  "\u21dd":"RIGHTWARDS SQUIGGLE ARROW","\u21e4":"LEFTWARDS ARROW TO BAR","\u21e5":"RIGHTWARDS ARROW TO BAR",
  "\u21f5":"DOWNWARDS ARROW LEFTWARDS OF UPWARDS ARROW","\u21fd":"LEFTWARDS OPEN-HEADED ARROW",
  "\u21fe":"RIGHTWARDS OPEN-HEADED ARROW","\u21ff":"LEFT RIGHT OPEN-HEADED ARROW","\u2200":"FOR ALL",
  "\u2201":"COMPLEMENT","\u2202":"PARTIAL DIFFERENTIAL","\u2203":"THERE EXISTS","\u2204":"THERE DOES NOT EXIST",
  "\u2205":"EMPTY SET","\u2207":"NABLA","\u2208":"ELEMENT OF","\u2209":"NOT AN ELEMENT OF",
  "\u220b":"CONTAINS AS MEMBER","\u220c":"DOES NOT CONTAIN AS MEMBER","\u220f":"N-ARY PRODUCT",
  "\u2210":"N-ARY COPRODUCT","\u2211":"N-ARY SUMMATION","\u2212":"MINUS SIGN","\u2213":"MINUS-OR-PLUS SIGN",
  "\u2214":"DOT PLUS","\u2216":"SET MINUS","\u2217":"ASTERISK OPERATOR","\u2218":"RING OPERATOR",
  "\u221a":"SQUARE ROOT","\u221d":"PROPORTIONAL TO","\u221e":"INFINITY","\u221f":"RIGHT ANGLE","\u2220":"ANGLE",
  "\u2221":"MEASURED ANGLE","\u2222":"SPHERICAL ANGLE","\u2223":"DIVIDES","\u2224":"DOES NOT DIVIDE",
  "\u2225":"PARALLEL TO","\u2226":"NOT PARALLEL TO","\u2227":"LOGICAL AND","\u2228":"LOGICAL OR",
  "\u2229":"INTERSECTION","\u222a":"UNION","\u222b":"INTEGRAL","\u222c":"DOUBLE INTEGRAL","\u222d":"TRIPLE INTEGRAL",
  "\u222e":"CONTOUR INTEGRAL","\u222f":"SURFACE INTEGRAL","\u2230":"VOLUME INTEGRAL","\u2231":"CLOCKWISE INTEGRAL",
  "\u2232":"CLOCKWISE CONTOUR INTEGRAL","\u2233":"ANTICLOCKWISE CONTOUR INTEGRAL","\u2234":"THEREFORE",
  "\u2235":"BECAUSE","\u2236":"RATIO","\u2237":"PROPORTION","\u2238":"DOT MINUS","\u223a":"GEOMETRIC PROPORTION",
  "\u223b":"HOMOTHETIC","\u223c":"TILDE OPERATOR","\u223d":"REVERSED TILDE","\u223e":"INVERTED LAZY S",
  "\u223f":"SINE WAVE","\u2240":"WREATH PRODUCT","\u2241":"NOT TILDE","\u2242":"MINUS TILDE",
  "\u2243":"ASYMPTOTICALLY EQUAL TO","\u2244":"NOT ASYMPTOTICALLY EQUAL TO","\u2245":"APPROXIMATELY EQUAL TO",
  "\u2246":"APPROXIMATELY BUT NOT ACTUALLY EQUAL TO","\u2247":"NEITHER APPROXIMATELY NOR ACTUALLY EQUAL TO",
  "\u2248":"ALMOST EQUAL TO","\u2249":"NOT ALMOST EQUAL TO","\u224a":"ALMOST EQUAL OR EQUAL TO",
  "\u224b":"TRIPLE TILDE","\u224c":"ALL EQUAL TO","\u224d":"EQUIVALENT TO","\u224e":"GEOMETRICALLY EQUIVALENT TO",
  "\u224f":"DIFFERENCE BETWEEN","\u2250":"APPROACHES THE LIMIT","\u2251":"GEOMETRICALLY EQUAL TO",
  "\u2252":"APPROXIMATELY EQUAL TO OR THE IMAGE OF","\u2253":"IMAGE OF OR APPROXIMATELY EQUAL TO",
  "\u2254":"COLON EQUALS","\u2255":"EQUALS COLON","\u2256":"RING IN EQUAL TO","\u2257":"RING EQUAL TO",
  "\u2259":"ESTIMATES","\u225a":"EQUIANGULAR TO","\u225c":"DELTA EQUAL TO","\u225f":"QUESTIONED EQUAL TO",
  "\u2260":"NOT EQUAL TO","\u2261":"IDENTICAL TO","\u2262":"NOT IDENTICAL TO","\u2264":"LESS-THAN OR EQUAL TO",
  "\u2265":"GREATER-THAN OR EQUAL TO","\u2266":"LESS-THAN OVER EQUAL TO","\u2267":"GREATER-THAN OVER EQUAL TO",
  "\u2268":"LESS-THAN BUT NOT EQUAL TO","\u2269":"GREATER-THAN BUT NOT EQUAL TO","\u226a":"MUCH LESS-THAN",
  "\u226b":"MUCH GREATER-THAN","\u226c":"BETWEEN","\u226d":"NOT EQUIVALENT TO","\u226e":"NOT LESS-THAN",
  "\u226f":"NOT GREATER-THAN","\u2270":"NEITHER LESS-THAN NOR EQUAL TO","\u2271":"NEITHER GREATER-THAN NOR EQUAL TO",
  "\u2272":"LESS-THAN OR EQUIVALENT TO","\u2273":"GREATER-THAN OR EQUIVALENT TO",
  "\u2274":"NEITHER LESS-THAN NOR EQUIVALENT TO","\u2275":"NEITHER GREATER-THAN NOR EQUIVALENT TO",
  "\u2276":"LESS-THAN OR GREATER-THAN","\u2277":"GREATER-THAN OR LESS-THAN",
  "\u2278":"NEITHER LESS-THAN NOR GREATER-THAN","\u2279":"NEITHER GREATER-THAN NOR LESS-THAN","\u227a":"PRECEDES",
  "\u227b":"SUCCEEDS","\u227c":"PRECEDES OR EQUAL TO","\u227d":"SUCCEEDS OR EQUAL TO",
  "\u227e":"PRECEDES OR EQUIVALENT TO","\u227f":"SUCCEEDS OR EQUIVALENT TO","\u2280":"DOES NOT PRECEDE",
  "\u2281":"DOES NOT SUCCEED","\u2282":"SUBSET OF","\u2283":"SUPERSET OF","\u2284":"NOT A SUBSET OF",
  "\u2285":"NOT A SUPERSET OF","\u2286":"SUBSET OF OR EQUAL TO","\u2287":"SUPERSET OF OR EQUAL TO",
  "\u2288":"NEITHER A SUBSET OF NOR EQUAL TO","\u2289":"NEITHER A SUPERSET OF NOR EQUAL TO",
  "\u228a":"SUBSET OF WITH NOT EQUAL TO","\u228b":"SUPERSET OF WITH NOT EQUAL TO","\u228d":"MULTISET MULTIPLICATION",
  "\u228e":"MULTISET UNION","\u228f":"SQUARE IMAGE OF","\u2290":"SQUARE ORIGINAL OF",
  "\u2291":"SQUARE IMAGE OF OR EQUAL TO","\u2292":"SQUARE ORIGINAL OF OR EQUAL TO","\u2293":"SQUARE CAP",
  "\u2294":"SQUARE CUP","\u2295":"CIRCLED PLUS","\u2296":"CIRCLED MINUS","\u2297":"CIRCLED TIMES",
  "\u2298":"CIRCLED DIVISION SLASH","\u2299":"CIRCLED DOT OPERATOR","\u229a":"CIRCLED RING OPERATOR",
  "\u229b":"CIRCLED ASTERISK OPERATOR","\u229d":"CIRCLED DASH","\u229e":"SQUARED PLUS","\u229f":"SQUARED MINUS",
  "\u22a0":"SQUARED TIMES","\u22a1":"SQUARED DOT OPERATOR","\u22a2":"RIGHT TACK","\u22a3":"LEFT TACK",
  "\u22a4":"DOWN TACK","\u22a5":"UP TACK","\u22a7":"MODELS","\u22a8":"TRUE","\u22a9":"FORCES",
  "\u22aa":"TRIPLE VERTICAL BAR RIGHT TURNSTILE","\u22ab":"DOUBLE VERTICAL BAR DOUBLE RIGHT TURNSTILE",
  "\u22ac":"DOES NOT PROVE","\u22ad":"NOT TRUE","\u22ae":"DOES NOT FORCE",
  "\u22af":"NEGATED DOUBLE VERTICAL BAR DOUBLE RIGHT TURNSTILE","\u22b0":"PRECEDES UNDER RELATION",
  "\u22b2":"NORMAL SUBGROUP OF","\u22b3":"CONTAINS AS NORMAL SUBGROUP","\u22b4":"NORMAL SUBGROUP OF OR EQUAL TO",
  "\u22b5":"CONTAINS AS NORMAL SUBGROUP OR EQUAL TO","\u22b6":"ORIGINAL OF","\u22b7":"IMAGE OF","\u22b8":"MULTIMAP",
  "\u22b9":"HERMITIAN CONJUGATE MATRIX","\u22ba":"INTERCALATE","\u22bb":"XOR","\u22bd":"NOR",
  "\u22be":"RIGHT ANGLE WITH ARC","\u22bf":"RIGHT TRIANGLE","\u22c0":"N-ARY LOGICAL AND","\u22c1":"N-ARY LOGICAL OR",
  "\u22c2":"N-ARY INTERSECTION","\u22c3":"N-ARY UNION","\u22c4":"DIAMOND OPERATOR","\u22c5":"DOT OPERATOR",
  "\u22c6":"STAR OPERATOR","\u22c7":"DIVISION TIMES","\u22c8":"BOWTIE",
  "\u22c9":"LEFT NORMAL FACTOR SEMIDIRECT PRODUCT","\u22ca":"RIGHT NORMAL FACTOR SEMIDIRECT PRODUCT",
  "\u22cb":"LEFT SEMIDIRECT PRODUCT","\u22cc":"RIGHT SEMIDIRECT PRODUCT","\u22cd":"REVERSED TILDE EQUALS",
  "\u22ce":"CURLY LOGICAL OR","\u22cf":"CURLY LOGICAL AND","\u22d0":"DOUBLE SUBSET","\u22d1":"DOUBLE SUPERSET",
  "\u22d2":"DOUBLE INTERSECTION","\u22d3":"DOUBLE UNION","\u22d4":"PITCHFORK","\u22d5":"EQUAL AND PARALLEL TO",
  "\u22d6":"LESS-THAN WITH DOT","\u22d7":"GREATER-THAN WITH DOT","\u22d8":"VERY MUCH LESS-THAN",
  "\u22d9":"VERY MUCH GREATER-THAN","\u22da":"LESS-THAN EQUAL TO OR GREATER-THAN",
  "\u22db":"GREATER-THAN EQUAL TO OR LESS-THAN","\u22de":"EQUAL TO OR PRECEDES","\u22df":"EQUAL TO OR SUCCEEDS",
  "\u22e0":"DOES NOT PRECEDE OR EQUAL","\u22e1":"DOES NOT SUCCEED OR EQUAL",
  "\u22e2":"NOT SQUARE IMAGE OF OR EQUAL TO","\u22e3":"NOT SQUARE ORIGINAL OF OR EQUAL TO",
  "\u22e6":"LESS-THAN BUT NOT EQUIVALENT TO","\u22e7":"GREATER-THAN BUT NOT EQUIVALENT TO",
  "\u22e8":"PRECEDES BUT NOT EQUIVALENT TO","\u22e9":"SUCCEEDS BUT NOT EQUIVALENT TO",
  "\u22ea":"NOT NORMAL SUBGROUP OF","\u22eb":"DOES NOT CONTAIN AS NORMAL SUBGROUP",
  "\u22ec":"NOT NORMAL SUBGROUP OF OR EQUAL TO","\u22ed":"DOES NOT CONTAIN AS NORMAL SUBGROUP OR EQUAL",
  "\u22ee":"VERTICAL ELLIPSIS","\u22ef":"MIDLINE HORIZONTAL ELLIPSIS","\u22f0":"UP RIGHT DIAGONAL ELLIPSIS",
  "\u22f1":"DOWN RIGHT DIAGONAL ELLIPSIS","\u22f2":"ELEMENT OF WITH LONG HORIZONTAL STROKE",
  "\u22f3":"ELEMENT OF WITH VERTICAL BAR AT END OF HORIZONTAL STROKE",
  "\u22f4":"SMALL ELEMENT OF WITH VERTICAL BAR AT END OF HORIZONTAL STROKE","\u22f5":"ELEMENT OF WITH DOT ABOVE",
  "\u22f6":"ELEMENT OF WITH OVERBAR","\u22f7":"SMALL ELEMENT OF WITH OVERBAR",
  "\u22f9":"ELEMENT OF WITH TWO HORIZONTAL STROKES","\u22fa":"CONTAINS WITH LONG HORIZONTAL STROKE",
  "\u22fb":"CONTAINS WITH VERTICAL BAR AT END OF HORIZONTAL STROKE",
  "\u22fc":"SMALL CONTAINS WITH VERTICAL BAR AT END OF HORIZONTAL STROKE","\u22fd":"CONTAINS WITH OVERBAR",
  "\u22fe":"SMALL CONTAINS WITH OVERBAR","\u2305":"PROJECTIVE","\u2306":"PERSPECTIVE","\u2308":"LEFT CEILING",
  "\u2309":"RIGHT CEILING","\u230a":"LEFT FLOOR","\u230b":"RIGHT FLOOR","\u230c":"BOTTOM RIGHT CROP",
  "\u230d":"BOTTOM LEFT CROP","\u230e":"TOP RIGHT CROP","\u230f":"TOP LEFT CROP","\u2310":"REVERSED NOT SIGN",
  "\u2312":"ARC","\u2313":"SEGMENT","\u2315":"TELEPHONE RECORDER","\u2316":"POSITION INDICATOR",
  "\u231c":"TOP LEFT CORNER","\u231d":"TOP RIGHT CORNER","\u231e":"BOTTOM LEFT CORNER","\u231f":"BOTTOM RIGHT CORNER",
  "\u2322":"FROWN","\u2323":"SMILE","\u232d":"CYLINDRICITY","\u232e":"ALL AROUND-PROFILE",
  "\u2336":"APL FUNCTIONAL SYMBOL I-BEAM","\u233d":"APL FUNCTIONAL SYMBOL CIRCLE STILE",
  "\u233f":"APL FUNCTIONAL SYMBOL SLASH BAR","\u237c":"RIGHT ANGLE WITH DOWNWARDS ZIGZAG ARROW",
  "\u23b0":"UPPER LEFT OR LOWER RIGHT CURLY BRACKET SECTION",
  "\u23b1":"UPPER RIGHT OR LOWER LEFT CURLY BRACKET SECTION","\u23b4":"TOP SQUARE BRACKET",
  "\u23b5":"BOTTOM SQUARE BRACKET","\u23b6":"BOTTOM SQUARE BRACKET OVER TOP SQUARE BRACKET",
  "\u23dc":"TOP PARENTHESIS","\u23dd":"BOTTOM PARENTHESIS","\u23de":"TOP CURLY BRACKET",
  "\u23df":"BOTTOM CURLY BRACKET","\u23e2":"WHITE TRAPEZIUM","\u23e7":"ELECTRICAL INTERSECTION","\u2423":"OPEN BOX",
  "\u24c8":"CIRCLED LATIN CAPITAL LETTER S","\u2500":"BOX DRAWINGS LIGHT HORIZONTAL",
  "\u2502":"BOX DRAWINGS LIGHT VERTICAL","\u250c":"BOX DRAWINGS LIGHT DOWN AND RIGHT",
  "\u2510":"BOX DRAWINGS LIGHT DOWN AND LEFT","\u2514":"BOX DRAWINGS LIGHT UP AND RIGHT",
  "\u2518":"BOX DRAWINGS LIGHT UP AND LEFT","\u251c":"BOX DRAWINGS LIGHT VERTICAL AND RIGHT",
  "\u2524":"BOX DRAWINGS LIGHT VERTICAL AND LEFT","\u252c":"BOX DRAWINGS LIGHT DOWN AND HORIZONTAL",
  "\u2534":"BOX DRAWINGS LIGHT UP AND HORIZONTAL","\u253c":"BOX DRAWINGS LIGHT VERTICAL AND HORIZONTAL",
  "\u2550":"BOX DRAWINGS DOUBLE HORIZONTAL","\u2551":"BOX DRAWINGS DOUBLE VERTICAL",
  "\u2552":"BOX DRAWINGS DOWN SINGLE AND RIGHT DOUBLE","\u2553":"BOX DRAWINGS DOWN DOUBLE AND RIGHT SINGLE",
  "\u2554":"BOX DRAWINGS DOUBLE DOWN AND RIGHT","\u2555":"BOX DRAWINGS DOWN SINGLE AND LEFT DOUBLE",
  "\u2556":"BOX DRAWINGS DOWN DOUBLE AND LEFT SINGLE","\u2557":"BOX DRAWINGS DOUBLE DOWN AND LEFT",
  "\u2558":"BOX DRAWINGS UP SINGLE AND RIGHT DOUBLE","\u2559":"BOX DRAWINGS UP DOUBLE AND RIGHT SINGLE",
  "\u255a":"BOX DRAWINGS DOUBLE UP AND RIGHT","\u255b":"BOX DRAWINGS UP SINGLE AND LEFT DOUBLE",
  "\u255c":"BOX DRAWINGS UP DOUBLE AND LEFT SINGLE","\u255d":"BOX DRAWINGS DOUBLE UP AND LEFT",
  "\u255e":"BOX DRAWINGS VERTICAL SINGLE AND RIGHT DOUBLE","\u255f":"BOX DRAWINGS VERTICAL DOUBLE AND RIGHT SINGLE",
  "\u2560":"BOX DRAWINGS DOUBLE VERTICAL AND RIGHT","\u2561":"BOX DRAWINGS VERTICAL SINGLE AND LEFT DOUBLE",
  "\u2562":"BOX DRAWINGS VERTICAL DOUBLE AND LEFT SINGLE","\u2563":"BOX DRAWINGS DOUBLE VERTICAL AND LEFT",
  "\u2564":"BOX DRAWINGS DOWN SINGLE AND HORIZONTAL DOUBLE","\u2565":"BOX DRAWINGS DOWN DOUBLE AND HORIZONTAL SINGLE",
  "\u2566":"BOX DRAWINGS DOUBLE DOWN AND HORIZONTAL","\u2567":"BOX DRAWINGS UP SINGLE AND HORIZONTAL DOUBLE",
  "\u2568":"BOX DRAWINGS UP DOUBLE AND HORIZONTAL SINGLE","\u2569":"BOX DRAWINGS DOUBLE UP AND HORIZONTAL",
  "\u256a":"BOX DRAWINGS VERTICAL SINGLE AND HORIZONTAL DOUBLE",
  "\u256b":"BOX DRAWINGS VERTICAL DOUBLE AND HORIZONTAL SINGLE",
  "\u256c":"BOX DRAWINGS DOUBLE VERTICAL AND HORIZONTAL","\u2580":"UPPER HALF BLOCK","\u2584":"LOWER HALF BLOCK",
  "\u2588":"FULL BLOCK","\u2591":"LIGHT SHADE","\u2592":"MEDIUM SHADE","\u2593":"DARK SHADE","\u25a1":"WHITE SQUARE",
  "\u25aa":"BLACK SMALL SQUARE","\u25ab":"WHITE SMALL SQUARE","\u25ad":"WHITE RECTANGLE",
  "\u25ae":"BLACK VERTICAL RECTANGLE","\u25b1":"WHITE PARALLELOGRAM","\u25b3":"WHITE UP-POINTING TRIANGLE",
  "\u25b4":"BLACK UP-POINTING SMALL TRIANGLE","\u25b5":"WHITE UP-POINTING SMALL TRIANGLE",
  "\u25b8":"BLACK RIGHT-POINTING SMALL TRIANGLE","\u25b9":"WHITE RIGHT-POINTING SMALL TRIANGLE",
  "\u25bd":"WHITE DOWN-POINTING TRIANGLE","\u25be":"BLACK DOWN-POINTING SMALL TRIANGLE",
  "\u25bf":"WHITE DOWN-POINTING SMALL TRIANGLE","\u25c2":"BLACK LEFT-POINTING SMALL TRIANGLE",
  "\u25c3":"WHITE LEFT-POINTING SMALL TRIANGLE","\u25ca":"LOZENGE","\u25cb":"WHITE CIRCLE",
  "\u25ec":"WHITE UP-POINTING TRIANGLE WITH DOT","\u25ef":"LARGE CIRCLE","\u25f8":"UPPER LEFT TRIANGLE",
  "\u25f9":"UPPER RIGHT TRIANGLE","\u25fa":"LOWER LEFT TRIANGLE","\u25fb":"WHITE MEDIUM SQUARE",
  "\u25fc":"BLACK MEDIUM SQUARE","\u2605":"BLACK STAR","\u2606":"WHITE STAR","\u260e":"BLACK TELEPHONE",
  "\u2640":"FEMALE SIGN","\u2642":"MALE SIGN","\u2660":"BLACK SPADE SUIT","\u2663":"BLACK CLUB SUIT",
  "\u2665":"BLACK HEART SUIT","\u2666":"BLACK DIAMOND SUIT","\u266a":"EIGHTH NOTE","\u266d":"MUSIC FLAT SIGN",
  "\u266e":"MUSIC NATURAL SIGN","\u266f":"MUSIC SHARP SIGN","\u2713":"CHECK MARK","\u2717":"BALLOT X",
  "\u2720":"MALTESE CROSS","\u2736":"SIX POINTED BLACK STAR","\u2758":"LIGHT VERTICAL BAR",
  "\u2772":"LIGHT LEFT TORTOISE SHELL BRACKET ORNAMENT","\u2773":"LIGHT RIGHT TORTOISE SHELL BRACKET ORNAMENT",
  "\u27c8":"REVERSE SOLIDUS PRECEDING SUBSET","\u27c9":"SUPERSET PRECEDING SOLIDUS",
  "\u27e6":"MATHEMATICAL LEFT WHITE SQUARE BRACKET","\u27e7":"MATHEMATICAL RIGHT WHITE SQUARE BRACKET",
  "\u27e8":"MATHEMATICAL LEFT ANGLE BRACKET","\u27e9":"MATHEMATICAL RIGHT ANGLE BRACKET",
  "\u27ea":"MATHEMATICAL LEFT DOUBLE ANGLE BRACKET","\u27eb":"MATHEMATICAL RIGHT DOUBLE ANGLE BRACKET",
  "\u27ec":"MATHEMATICAL LEFT WHITE TORTOISE SHELL BRACKET",
  "\u27ed":"MATHEMATICAL RIGHT WHITE TORTOISE SHELL BRACKET","\u27f5":"LONG LEFTWARDS ARROW",
  "\u27f6":"LONG RIGHTWARDS ARROW","\u27f7":"LONG LEFT RIGHT ARROW","\u27f8":"LONG LEFTWARDS DOUBLE ARROW",
  "\u27f9":"LONG RIGHTWARDS DOUBLE ARROW","\u27fa":"LONG LEFT RIGHT DOUBLE ARROW",
  "\u27fc":"LONG RIGHTWARDS ARROW FROM BAR","\u27ff":"LONG RIGHTWARDS SQUIGGLE ARROW",
  "\u2902":"LEFTWARDS DOUBLE ARROW WITH VERTICAL STROKE","\u2903":"RIGHTWARDS DOUBLE ARROW WITH VERTICAL STROKE",
  "\u2904":"LEFT RIGHT DOUBLE ARROW WITH VERTICAL STROKE","\u2905":"RIGHTWARDS TWO-HEADED ARROW FROM BAR",
  "\u290c":"LEFTWARDS DOUBLE DASH ARROW","\u290d":"RIGHTWARDS DOUBLE DASH ARROW",
  "\u290e":"LEFTWARDS TRIPLE DASH ARROW","\u290f":"RIGHTWARDS TRIPLE DASH ARROW",
  "\u2910":"RIGHTWARDS TWO-HEADED TRIPLE DASH ARROW","\u2911":"RIGHTWARDS ARROW WITH DOTTED STEM",
  "\u2912":"UPWARDS ARROW TO BAR","\u2913":"DOWNWARDS ARROW TO BAR","\u2916":"RIGHTWARDS TWO-HEADED ARROW WITH TAIL",
  "\u2919":"LEFTWARDS ARROW-TAIL","\u291a":"RIGHTWARDS ARROW-TAIL","\u291b":"LEFTWARDS DOUBLE ARROW-TAIL",
  "\u291c":"RIGHTWARDS DOUBLE ARROW-TAIL","\u291d":"LEFTWARDS ARROW TO BLACK DIAMOND",
  "\u291e":"RIGHTWARDS ARROW TO BLACK DIAMOND","\u291f":"LEFTWARDS ARROW FROM BAR TO BLACK DIAMOND",
  "\u2920":"RIGHTWARDS ARROW FROM BAR TO BLACK DIAMOND","\u2923":"NORTH WEST ARROW WITH HOOK",
  "\u2924":"NORTH EAST ARROW WITH HOOK","\u2925":"SOUTH EAST ARROW WITH HOOK","\u2926":"SOUTH WEST ARROW WITH HOOK",
  "\u2927":"NORTH WEST ARROW AND NORTH EAST ARROW","\u2928":"NORTH EAST ARROW AND SOUTH EAST ARROW",
  "\u2929":"SOUTH EAST ARROW AND SOUTH WEST ARROW","\u292a":"SOUTH WEST ARROW AND NORTH WEST ARROW",
  "\u2933":"WAVE ARROW POINTING DIRECTLY RIGHT","\u2935":"ARROW POINTING RIGHTWARDS THEN CURVING DOWNWARDS",
  "\u2936":"ARROW POINTING DOWNWARDS THEN CURVING LEFTWARDS",
  "\u2937":"ARROW POINTING DOWNWARDS THEN CURVING RIGHTWARDS","\u2938":"RIGHT-SIDE ARC CLOCKWISE ARROW",
  "\u2939":"LEFT-SIDE ARC ANTICLOCKWISE ARROW","\u293c":"TOP ARC CLOCKWISE ARROW WITH MINUS",
  "\u293d":"TOP ARC ANTICLOCKWISE ARROW WITH PLUS","\u2945":"RIGHTWARDS ARROW WITH PLUS BELOW",
  "\u2948":"LEFT RIGHT ARROW THROUGH SMALL CIRCLE","\u2949":"UPWARDS TWO-HEADED ARROW FROM SMALL CIRCLE",
  "\u294a":"LEFT BARB UP RIGHT BARB DOWN HARPOON","\u294b":"LEFT BARB DOWN RIGHT BARB UP HARPOON",
  "\u294e":"LEFT BARB UP RIGHT BARB UP HARPOON","\u294f":"UP BARB RIGHT DOWN BARB RIGHT HARPOON",
  "\u2950":"LEFT BARB DOWN RIGHT BARB DOWN HARPOON","\u2951":"UP BARB LEFT DOWN BARB LEFT HARPOON",
  "\u2952":"LEFTWARDS HARPOON WITH BARB UP TO BAR","\u2953":"RIGHTWARDS HARPOON WITH BARB UP TO BAR",
  "\u2954":"UPWARDS HARPOON WITH BARB RIGHT TO BAR","\u2955":"DOWNWARDS HARPOON WITH BARB RIGHT TO BAR",
  "\u2956":"LEFTWARDS HARPOON WITH BARB DOWN TO BAR","\u2957":"RIGHTWARDS HARPOON WITH BARB DOWN TO BAR",
  "\u2958":"UPWARDS HARPOON WITH BARB LEFT TO BAR","\u2959":"DOWNWARDS HARPOON WITH BARB LEFT TO BAR",
  "\u295a":"LEFTWARDS HARPOON WITH BARB UP FROM BAR","\u295b":"RIGHTWARDS HARPOON WITH BARB UP FROM BAR",
  "\u295c":"UPWARDS HARPOON WITH BARB RIGHT FROM BAR","\u295d":"DOWNWARDS HARPOON WITH BARB RIGHT FROM BAR",
  "\u295e":"LEFTWARDS HARPOON WITH BARB DOWN FROM BAR","\u295f":"RIGHTWARDS HARPOON WITH BARB DOWN FROM BAR",
  "\u2960":"UPWARDS HARPOON WITH BARB LEFT FROM BAR","\u2961":"DOWNWARDS HARPOON WITH BARB LEFT FROM BAR",
  "\u2962":"LEFTWARDS HARPOON WITH BARB UP ABOVE LEFTWARDS HARPOON WITH BARB DOWN",
  "\u2963":"UPWARDS HARPOON WITH BARB LEFT BESIDE UPWARDS HARPOON WITH BARB RIGHT",
  "\u2964":"RIGHTWARDS HARPOON WITH BARB UP ABOVE RIGHTWARDS HARPOON WITH BARB DOWN",
  "\u2965":"DOWNWARDS HARPOON WITH BARB LEFT BESIDE DOWNWARDS HARPOON WITH BARB RIGHT",
  "\u2966":"LEFTWARDS HARPOON WITH BARB UP ABOVE RIGHTWARDS HARPOON WITH BARB UP",
  "\u2967":"LEFTWARDS HARPOON WITH BARB DOWN ABOVE RIGHTWARDS HARPOON WITH BARB DOWN",
  "\u2968":"RIGHTWARDS HARPOON WITH BARB UP ABOVE LEFTWARDS HARPOON WITH BARB UP",
  "\u2969":"RIGHTWARDS HARPOON WITH BARB DOWN ABOVE LEFTWARDS HARPOON WITH BARB DOWN",
  "\u296a":"LEFTWARDS HARPOON WITH BARB UP ABOVE LONG DASH",
  "\u296b":"LEFTWARDS HARPOON WITH BARB DOWN BELOW LONG DASH",
  "\u296c":"RIGHTWARDS HARPOON WITH BARB UP ABOVE LONG DASH",
  "\u296d":"RIGHTWARDS HARPOON WITH BARB DOWN BELOW LONG DASH",
  "\u296e":"UPWARDS HARPOON WITH BARB LEFT BESIDE DOWNWARDS HARPOON WITH BARB RIGHT",
  "\u296f":"DOWNWARDS HARPOON WITH BARB LEFT BESIDE UPWARDS HARPOON WITH BARB RIGHT",
  "\u2970":"RIGHT DOUBLE ARROW WITH ROUNDED HEAD","\u2971":"EQUALS SIGN ABOVE RIGHTWARDS ARROW",
  "\u2972":"TILDE OPERATOR ABOVE RIGHTWARDS ARROW","\u2973":"LEFTWARDS ARROW ABOVE TILDE OPERATOR",
  "\u2974":"RIGHTWARDS ARROW ABOVE TILDE OPERATOR","\u2975":"RIGHTWARDS ARROW ABOVE ALMOST EQUAL TO",
  "\u2976":"LESS-THAN ABOVE LEFTWARDS ARROW","\u2978":"GREATER-THAN ABOVE RIGHTWARDS ARROW",
  "\u2979":"SUBSET ABOVE RIGHTWARDS ARROW","\u297b":"SUPERSET ABOVE LEFTWARDS ARROW","\u297c":"LEFT FISH TAIL",
  "\u297d":"RIGHT FISH TAIL","\u297e":"UP FISH TAIL","\u297f":"DOWN FISH TAIL","\u2985":"LEFT WHITE PARENTHESIS",
  "\u2986":"RIGHT WHITE PARENTHESIS","\u298b":"LEFT SQUARE BRACKET WITH UNDERBAR",
  "\u298c":"RIGHT SQUARE BRACKET WITH UNDERBAR","\u298d":"LEFT SQUARE BRACKET WITH TICK IN TOP CORNER",
  "\u298e":"RIGHT SQUARE BRACKET WITH TICK IN BOTTOM CORNER",
  "\u298f":"LEFT SQUARE BRACKET WITH TICK IN BOTTOM CORNER","\u2990":"RIGHT SQUARE BRACKET WITH TICK IN TOP CORNER",
  "\u2991":"LEFT ANGLE BRACKET WITH DOT","\u2992":"RIGHT ANGLE BRACKET WITH DOT",
  "\u2993":"LEFT ARC LESS-THAN BRACKET","\u2994":"RIGHT ARC GREATER-THAN BRACKET",
  "\u2995":"DOUBLE LEFT ARC GREATER-THAN BRACKET","\u2996":"DOUBLE RIGHT ARC LESS-THAN BRACKET",
  "\u299a":"VERTICAL ZIGZAG LINE","\u299c":"RIGHT ANGLE VARIANT WITH SQUARE","\u299d":"MEASURED RIGHT ANGLE WITH DOT",
  "\u29a4":"ANGLE WITH UNDERBAR","\u29a5":"REVERSED ANGLE WITH UNDERBAR","\u29a6":"OBLIQUE ANGLE OPENING UP",
  "\u29a7":"OBLIQUE ANGLE OPENING DOWN","\u29a8":"MEASURED ANGLE WITH OPEN ARM ENDING IN ARROW POINTING UP AND RIGHT",
  "\u29a9":"MEASURED ANGLE WITH OPEN ARM ENDING IN ARROW POINTING UP AND LEFT",
  "\u29aa":"MEASURED ANGLE WITH OPEN ARM ENDING IN ARROW POINTING DOWN AND RIGHT",
  "\u29ab":"MEASURED ANGLE WITH OPEN ARM ENDING IN ARROW POINTING DOWN AND LEFT",
  "\u29ac":"MEASURED ANGLE WITH OPEN ARM ENDING IN ARROW POINTING RIGHT AND UP",
  "\u29ad":"MEASURED ANGLE WITH OPEN ARM ENDING IN ARROW POINTING LEFT AND UP",
  "\u29ae":"MEASURED ANGLE WITH OPEN ARM ENDING IN ARROW POINTING RIGHT AND DOWN",
  "\u29af":"MEASURED ANGLE WITH OPEN ARM ENDING IN ARROW POINTING LEFT AND DOWN","\u29b0":"REVERSED EMPTY SET",
  "\u29b1":"EMPTY SET WITH OVERBAR","\u29b2":"EMPTY SET WITH SMALL CIRCLE ABOVE",
  "\u29b3":"EMPTY SET WITH RIGHT ARROW ABOVE","\u29b4":"EMPTY SET WITH LEFT ARROW ABOVE",
  "\u29b5":"CIRCLE WITH HORIZONTAL BAR","\u29b6":"CIRCLED VERTICAL BAR","\u29b7":"CIRCLED PARALLEL",
  "\u29b9":"CIRCLED PERPENDICULAR","\u29bb":"CIRCLE WITH SUPERIMPOSED X",
  "\u29bc":"CIRCLED ANTICLOCKWISE-ROTATED DIVISION SIGN","\u29be":"CIRCLED WHITE BULLET","\u29bf":"CIRCLED BULLET",
  "\u29c0":"CIRCLED LESS-THAN","\u29c1":"CIRCLED GREATER-THAN","\u29c2":"CIRCLE WITH SMALL CIRCLE TO THE RIGHT",
  "\u29c3":"CIRCLE WITH TWO HORIZONTAL STROKES TO THE RIGHT","\u29c4":"SQUARED RISING DIAGONAL SLASH",
  "\u29c5":"SQUARED FALLING DIAGONAL SLASH","\u29c9":"TWO JOINED SQUARES","\u29cd":"TRIANGLE WITH SERIFS AT BOTTOM",
  "\u29ce":"RIGHT TRIANGLE ABOVE LEFT TRIANGLE","\u29cf":"LEFT TRIANGLE BESIDE VERTICAL BAR",
  "\u29d0":"VERTICAL BAR BESIDE RIGHT TRIANGLE","\u29dc":"INCOMPLETE INFINITY","\u29dd":"TIE OVER INFINITY",
  "\u29de":"INFINITY NEGATED WITH VERTICAL BAR","\u29e3":"EQUALS SIGN AND SLANTED PARALLEL",
  "\u29e4":"EQUALS SIGN AND SLANTED PARALLEL WITH TILDE ABOVE","\u29e5":"IDENTICAL TO AND SLANTED PARALLEL",
  "\u29eb":"BLACK LOZENGE","\u29f4":"RULE-DELAYED","\u29f6":"SOLIDUS WITH OVERBAR",
  "\u2a00":"N-ARY CIRCLED DOT OPERATOR","\u2a01":"N-ARY CIRCLED PLUS OPERATOR",
  "\u2a02":"N-ARY CIRCLED TIMES OPERATOR","\u2a04":"N-ARY UNION OPERATOR WITH PLUS",
  "\u2a06":"N-ARY SQUARE UNION OPERATOR","\u2a0c":"QUADRUPLE INTEGRAL OPERATOR","\u2a0d":"FINITE PART INTEGRAL",
  "\u2a10":"CIRCULATION FUNCTION","\u2a11":"ANTICLOCKWISE INTEGRATION",
  "\u2a12":"LINE INTEGRATION WITH RECTANGULAR PATH AROUND POLE",
  "\u2a13":"LINE INTEGRATION WITH SEMICIRCULAR PATH AROUND POLE","\u2a14":"LINE INTEGRATION NOT INCLUDING THE POLE",
  "\u2a15":"INTEGRAL AROUND A POINT OPERATOR","\u2a16":"QUATERNION INTEGRAL OPERATOR",
  "\u2a17":"INTEGRAL WITH LEFTWARDS ARROW WITH HOOK","\u2a22":"PLUS SIGN WITH SMALL CIRCLE ABOVE",
  "\u2a23":"PLUS SIGN WITH CIRCUMFLEX ACCENT ABOVE","\u2a24":"PLUS SIGN WITH TILDE ABOVE",
  "\u2a25":"PLUS SIGN WITH DOT BELOW","\u2a26":"PLUS SIGN WITH TILDE BELOW","\u2a27":"PLUS SIGN WITH SUBSCRIPT TWO",
  "\u2a29":"MINUS SIGN WITH COMMA ABOVE","\u2a2a":"MINUS SIGN WITH DOT BELOW",
  "\u2a2d":"PLUS SIGN IN LEFT HALF CIRCLE","\u2a2e":"PLUS SIGN IN RIGHT HALF CIRCLE",
  "\u2a2f":"VECTOR OR CROSS PRODUCT","\u2a30":"MULTIPLICATION SIGN WITH DOT ABOVE",
  "\u2a31":"MULTIPLICATION SIGN WITH UNDERBAR","\u2a33":"SMASH PRODUCT",
  "\u2a34":"MULTIPLICATION SIGN IN LEFT HALF CIRCLE","\u2a35":"MULTIPLICATION SIGN IN RIGHT HALF CIRCLE",
  "\u2a36":"CIRCLED MULTIPLICATION SIGN WITH CIRCUMFLEX ACCENT","\u2a37":"MULTIPLICATION SIGN IN DOUBLE CIRCLE",
  "\u2a38":"CIRCLED DIVISION SIGN","\u2a39":"PLUS SIGN IN TRIANGLE","\u2a3a":"MINUS SIGN IN TRIANGLE",
  "\u2a3b":"MULTIPLICATION SIGN IN TRIANGLE","\u2a3c":"INTERIOR PRODUCT","\u2a3f":"AMALGAMATION OR COPRODUCT",
  "\u2a40":"INTERSECTION WITH DOT","\u2a42":"UNION WITH OVERBAR","\u2a43":"INTERSECTION WITH OVERBAR",
  "\u2a44":"INTERSECTION WITH LOGICAL AND","\u2a45":"UNION WITH LOGICAL OR","\u2a46":"UNION ABOVE INTERSECTION",
  "\u2a47":"INTERSECTION ABOVE UNION","\u2a48":"UNION ABOVE BAR ABOVE INTERSECTION",
  "\u2a49":"INTERSECTION ABOVE BAR ABOVE UNION","\u2a4a":"UNION BESIDE AND JOINED WITH UNION",
  "\u2a4b":"INTERSECTION BESIDE AND JOINED WITH INTERSECTION","\u2a4c":"CLOSED UNION WITH SERIFS",
  "\u2a4d":"CLOSED INTERSECTION WITH SERIFS","\u2a50":"CLOSED UNION WITH SERIFS AND SMASH PRODUCT",
  "\u2a53":"DOUBLE LOGICAL AND","\u2a54":"DOUBLE LOGICAL OR","\u2a55":"TWO INTERSECTING LOGICAL AND",
  "\u2a56":"TWO INTERSECTING LOGICAL OR","\u2a57":"SLOPING LARGE OR","\u2a58":"SLOPING LARGE AND",
  "\u2a5a":"LOGICAL AND WITH MIDDLE STEM","\u2a5b":"LOGICAL OR WITH MIDDLE STEM",
  "\u2a5c":"LOGICAL AND WITH HORIZONTAL DASH","\u2a5d":"LOGICAL OR WITH HORIZONTAL DASH",
  "\u2a5f":"LOGICAL AND WITH UNDERBAR","\u2a66":"EQUALS SIGN WITH DOT BELOW","\u2a6a":"TILDE OPERATOR WITH DOT ABOVE",
  "\u2a6d":"CONGRUENT WITH DOT ABOVE","\u2a6e":"EQUALS WITH ASTERISK",
  "\u2a6f":"ALMOST EQUAL TO WITH CIRCUMFLEX ACCENT","\u2a70":"APPROXIMATELY EQUAL OR EQUAL TO",
  "\u2a71":"EQUALS SIGN ABOVE PLUS SIGN","\u2a72":"PLUS SIGN ABOVE EQUALS SIGN",
  "\u2a73":"EQUALS SIGN ABOVE TILDE OPERATOR","\u2a74":"DOUBLE COLON EQUAL","\u2a75":"TWO CONSECUTIVE EQUALS SIGNS",
  "\u2a77":"EQUALS SIGN WITH TWO DOTS ABOVE AND TWO DOTS BELOW","\u2a78":"EQUIVALENT WITH FOUR DOTS ABOVE",
  "\u2a79":"LESS-THAN WITH CIRCLE INSIDE","\u2a7a":"GREATER-THAN WITH CIRCLE INSIDE",
  "\u2a7b":"LESS-THAN WITH QUESTION MARK ABOVE","\u2a7c":"GREATER-THAN WITH QUESTION MARK ABOVE",
  "\u2a7d":"LESS-THAN OR SLANTED EQUAL TO","\u2a7e":"GREATER-THAN OR SLANTED EQUAL TO",
  "\u2a7f":"LESS-THAN OR SLANTED EQUAL TO WITH DOT INSIDE",
  "\u2a80":"GREATER-THAN OR SLANTED EQUAL TO WITH DOT INSIDE","\u2a81":"LESS-THAN OR SLANTED EQUAL TO WITH DOT ABOVE",
  "\u2a82":"GREATER-THAN OR SLANTED EQUAL TO WITH DOT ABOVE",
  "\u2a83":"LESS-THAN OR SLANTED EQUAL TO WITH DOT ABOVE RIGHT",
  "\u2a84":"GREATER-THAN OR SLANTED EQUAL TO WITH DOT ABOVE LEFT","\u2a85":"LESS-THAN OR APPROXIMATE",
  "\u2a86":"GREATER-THAN OR APPROXIMATE","\u2a87":"LESS-THAN AND SINGLE-LINE NOT EQUAL TO",
  "\u2a88":"GREATER-THAN AND SINGLE-LINE NOT EQUAL TO","\u2a89":"LESS-THAN AND NOT APPROXIMATE",
  "\u2a8a":"GREATER-THAN AND NOT APPROXIMATE","\u2a8b":"LESS-THAN ABOVE DOUBLE-LINE EQUAL ABOVE GREATER-THAN",
  "\u2a8c":"GREATER-THAN ABOVE DOUBLE-LINE EQUAL ABOVE LESS-THAN","\u2a8d":"LESS-THAN ABOVE SIMILAR OR EQUAL",
  "\u2a8e":"GREATER-THAN ABOVE SIMILAR OR EQUAL","\u2a8f":"LESS-THAN ABOVE SIMILAR ABOVE GREATER-THAN",
  "\u2a90":"GREATER-THAN ABOVE SIMILAR ABOVE LESS-THAN",
  "\u2a91":"LESS-THAN ABOVE GREATER-THAN ABOVE DOUBLE-LINE EQUAL",
  "\u2a92":"GREATER-THAN ABOVE LESS-THAN ABOVE DOUBLE-LINE EQUAL",
  "\u2a93":"LESS-THAN ABOVE SLANTED EQUAL ABOVE GREATER-THAN ABOVE SLANTED EQUAL",
  "\u2a94":"GREATER-THAN ABOVE SLANTED EQUAL ABOVE LESS-THAN ABOVE SLANTED EQUAL",
  "\u2a95":"SLANTED EQUAL TO OR LESS-THAN","\u2a96":"SLANTED EQUAL TO OR GREATER-THAN",
  "\u2a97":"SLANTED EQUAL TO OR LESS-THAN WITH DOT INSIDE",
  "\u2a98":"SLANTED EQUAL TO OR GREATER-THAN WITH DOT INSIDE","\u2a99":"DOUBLE-LINE EQUAL TO OR LESS-THAN",
  "\u2a9a":"DOUBLE-LINE EQUAL TO OR GREATER-THAN","\u2a9d":"SIMILAR OR LESS-THAN","\u2a9e":"SIMILAR OR GREATER-THAN",
  "\u2a9f":"SIMILAR ABOVE LESS-THAN ABOVE EQUALS SIGN","\u2aa0":"SIMILAR ABOVE GREATER-THAN ABOVE EQUALS SIGN",
  "\u2aa1":"DOUBLE NESTED LESS-THAN","\u2aa2":"DOUBLE NESTED GREATER-THAN",
  "\u2aa4":"GREATER-THAN OVERLAPPING LESS-THAN","\u2aa5":"GREATER-THAN BESIDE LESS-THAN",
  "\u2aa6":"LESS-THAN CLOSED BY CURVE","\u2aa7":"GREATER-THAN CLOSED BY CURVE",
  "\u2aa8":"LESS-THAN CLOSED BY CURVE ABOVE SLANTED EQUAL",
  "\u2aa9":"GREATER-THAN CLOSED BY CURVE ABOVE SLANTED EQUAL","\u2aaa":"SMALLER THAN","\u2aab":"LARGER THAN",
  "\u2aac":"SMALLER THAN OR EQUAL TO","\u2aad":"LARGER THAN OR EQUAL TO","\u2aae":"EQUALS SIGN WITH BUMPY ABOVE",
  "\u2aaf":"PRECEDES ABOVE SINGLE-LINE EQUALS SIGN","\u2ab0":"SUCCEEDS ABOVE SINGLE-LINE EQUALS SIGN",
  "\u2ab3":"PRECEDES ABOVE EQUALS SIGN","\u2ab4":"SUCCEEDS ABOVE EQUALS SIGN","\u2ab5":"PRECEDES ABOVE NOT EQUAL TO",
  "\u2ab6":"SUCCEEDS ABOVE NOT EQUAL TO","\u2ab7":"PRECEDES ABOVE ALMOST EQUAL TO",
  "\u2ab8":"SUCCEEDS ABOVE ALMOST EQUAL TO","\u2ab9":"PRECEDES ABOVE NOT ALMOST EQUAL TO",
  "\u2aba":"SUCCEEDS ABOVE NOT ALMOST EQUAL TO","\u2abb":"DOUBLE PRECEDES","\u2abc":"DOUBLE SUCCEEDS",
  "\u2abd":"SUBSET WITH DOT","\u2abe":"SUPERSET WITH DOT","\u2abf":"SUBSET WITH PLUS SIGN BELOW",
  "\u2ac0":"SUPERSET WITH PLUS SIGN BELOW","\u2ac1":"SUBSET WITH MULTIPLICATION SIGN BELOW",
  "\u2ac2":"SUPERSET WITH MULTIPLICATION SIGN BELOW","\u2ac3":"SUBSET OF OR EQUAL TO WITH DOT ABOVE",
  "\u2ac4":"SUPERSET OF OR EQUAL TO WITH DOT ABOVE","\u2ac5":"SUBSET OF ABOVE EQUALS SIGN",
  "\u2ac6":"SUPERSET OF ABOVE EQUALS SIGN","\u2ac7":"SUBSET OF ABOVE TILDE OPERATOR",
  "\u2ac8":"SUPERSET OF ABOVE TILDE OPERATOR","\u2acb":"SUBSET OF ABOVE NOT EQUAL TO",
  "\u2acc":"SUPERSET OF ABOVE NOT EQUAL TO","\u2acf":"CLOSED SUBSET","\u2ad0":"CLOSED SUPERSET",
  "\u2ad1":"CLOSED SUBSET OR EQUAL TO","\u2ad2":"CLOSED SUPERSET OR EQUAL TO","\u2ad3":"SUBSET ABOVE SUPERSET",
  "\u2ad4":"SUPERSET ABOVE SUBSET","\u2ad5":"SUBSET ABOVE SUBSET","\u2ad6":"SUPERSET ABOVE SUPERSET",
  "\u2ad7":"SUPERSET BESIDE SUBSET","\u2ad8":"SUPERSET BESIDE AND JOINED BY DASH WITH SUBSET",
  "\u2ad9":"ELEMENT OF OPENING DOWNWARDS","\u2ada":"PITCHFORK WITH TEE TOP","\u2adb":"TRANSVERSAL INTERSECTION",
  "\u2ae4":"VERTICAL BAR DOUBLE LEFT TURNSTILE","\u2ae6":"LONG DASH FROM LEFT MEMBER OF DOUBLE VERTICAL",
  "\u2ae7":"SHORT DOWN TACK WITH OVERBAR","\u2ae8":"SHORT UP TACK WITH UNDERBAR",
  "\u2ae9":"SHORT UP TACK ABOVE SHORT DOWN TACK","\u2aeb":"DOUBLE UP TACK","\u2aec":"DOUBLE STROKE NOT SIGN",
  "\u2aed":"REVERSED DOUBLE STROKE NOT SIGN","\u2aee":"DOES NOT DIVIDE WITH REVERSED NEGATION SLASH",
  "\u2aef":"VERTICAL LINE WITH CIRCLE ABOVE","\u2af0":"VERTICAL LINE WITH CIRCLE BELOW",
  "\u2af1":"DOWN TACK WITH CIRCLE BELOW","\u2af2":"PARALLEL WITH HORIZONTAL STROKE",
  "\u2af3":"PARALLEL WITH TILDE OPERATOR","\u2afd":"DOUBLE SOLIDUS OPERATOR","\ufb00":"LATIN SMALL LIGATURE FF",
  "\ufb01":"LATIN SMALL LIGATURE FI","\ufb02":"LATIN SMALL LIGATURE FL","\ufb03":"LATIN SMALL LIGATURE FFI",
  "\ufb04":"LATIN SMALL LIGATURE FFL","\ufe00":"VARIATION SELECTOR-1","\ufffd":"REPLACEMENT CHARACTER",
  "\ud835\udc9c":"MATHEMATICAL SCRIPT CAPITAL A","\ud835\udc9e":"MATHEMATICAL SCRIPT CAPITAL C",
  "\ud835\udc9f":"MATHEMATICAL SCRIPT CAPITAL D","\ud835\udca2":"MATHEMATICAL SCRIPT CAPITAL G",
  "\ud835\udca5":"MATHEMATICAL SCRIPT CAPITAL J","\ud835\udca6":"MATHEMATICAL SCRIPT CAPITAL K",
  "\ud835\udca9":"MATHEMATICAL SCRIPT CAPITAL N","\ud835\udcaa":"MATHEMATICAL SCRIPT CAPITAL O",
  "\ud835\udcab":"MATHEMATICAL SCRIPT CAPITAL P","\ud835\udcac":"MATHEMATICAL SCRIPT CAPITAL Q",
  "\ud835\udcae":"MATHEMATICAL SCRIPT CAPITAL S","\ud835\udcaf":"MATHEMATICAL SCRIPT CAPITAL T",
  "\ud835\udcb0":"MATHEMATICAL SCRIPT CAPITAL U","\ud835\udcb1":"MATHEMATICAL SCRIPT CAPITAL V",
  "\ud835\udcb2":"MATHEMATICAL SCRIPT CAPITAL W","\ud835\udcb3":"MATHEMATICAL SCRIPT CAPITAL X",
  "\ud835\udcb4":"MATHEMATICAL SCRIPT CAPITAL Y","\ud835\udcb5":"MATHEMATICAL SCRIPT CAPITAL Z",
  "\ud835\udcb6":"MATHEMATICAL SCRIPT SMALL A","\ud835\udcb7":"MATHEMATICAL SCRIPT SMALL B",
  "\ud835\udcb8":"MATHEMATICAL SCRIPT SMALL C","\ud835\udcb9":"MATHEMATICAL SCRIPT SMALL D",
  "\ud835\udcbb":"MATHEMATICAL SCRIPT SMALL F","\ud835\udcbd":"MATHEMATICAL SCRIPT SMALL H",
  "\ud835\udcbe":"MATHEMATICAL SCRIPT SMALL I","\ud835\udcbf":"MATHEMATICAL SCRIPT SMALL J",
  "\ud835\udcc0":"MATHEMATICAL SCRIPT SMALL K","\ud835\udcc1":"MATHEMATICAL SCRIPT SMALL L",
  "\ud835\udcc2":"MATHEMATICAL SCRIPT SMALL M","\ud835\udcc3":"MATHEMATICAL SCRIPT SMALL N",
  "\ud835\udcc5":"MATHEMATICAL SCRIPT SMALL P","\ud835\udcc6":"MATHEMATICAL SCRIPT SMALL Q",
  "\ud835\udcc7":"MATHEMATICAL SCRIPT SMALL R","\ud835\udcc8":"MATHEMATICAL SCRIPT SMALL S",
  "\ud835\udcc9":"MATHEMATICAL SCRIPT SMALL T","\ud835\udcca":"MATHEMATICAL SCRIPT SMALL U",
  "\ud835\udccb":"MATHEMATICAL SCRIPT SMALL V","\ud835\udccc":"MATHEMATICAL SCRIPT SMALL W",
  "\ud835\udccd":"MATHEMATICAL SCRIPT SMALL X","\ud835\udcce":"MATHEMATICAL SCRIPT SMALL Y",
  "\ud835\udccf":"MATHEMATICAL SCRIPT SMALL Z","\ud835\udd04":"MATHEMATICAL FRAKTUR CAPITAL A",
  "\ud835\udd05":"MATHEMATICAL FRAKTUR CAPITAL B","\ud835\udd07":"MATHEMATICAL FRAKTUR CAPITAL D",
  "\ud835\udd08":"MATHEMATICAL FRAKTUR CAPITAL E","\ud835\udd09":"MATHEMATICAL FRAKTUR CAPITAL F",
  "\ud835\udd0a":"MATHEMATICAL FRAKTUR CAPITAL G","\ud835\udd0d":"MATHEMATICAL FRAKTUR CAPITAL J",
  "\ud835\udd0e":"MATHEMATICAL FRAKTUR CAPITAL K","\ud835\udd0f":"MATHEMATICAL FRAKTUR CAPITAL L",
  "\ud835\udd10":"MATHEMATICAL FRAKTUR CAPITAL M","\ud835\udd11":"MATHEMATICAL FRAKTUR CAPITAL N",
  "\ud835\udd12":"MATHEMATICAL FRAKTUR CAPITAL O","\ud835\udd13":"MATHEMATICAL FRAKTUR CAPITAL P",
  "\ud835\udd14":"MATHEMATICAL FRAKTUR CAPITAL Q","\ud835\udd16":"MATHEMATICAL FRAKTUR CAPITAL S",
  "\ud835\udd17":"MATHEMATICAL FRAKTUR CAPITAL T","\ud835\udd18":"MATHEMATICAL FRAKTUR CAPITAL U",
  "\ud835\udd19":"MATHEMATICAL FRAKTUR CAPITAL V","\ud835\udd1a":"MATHEMATICAL FRAKTUR CAPITAL W",
  "\ud835\udd1b":"MATHEMATICAL FRAKTUR CAPITAL X","\ud835\udd1c":"MATHEMATICAL FRAKTUR CAPITAL Y",
  "\ud835\udd1e":"MATHEMATICAL FRAKTUR SMALL A","\ud835\udd1f":"MATHEMATICAL FRAKTUR SMALL B",
  "\ud835\udd20":"MATHEMATICAL FRAKTUR SMALL C","\ud835\udd21":"MATHEMATICAL FRAKTUR SMALL D",
  "\ud835\udd22":"MATHEMATICAL FRAKTUR SMALL E","\ud835\udd23":"MATHEMATICAL FRAKTUR SMALL F",
  "\ud835\udd24":"MATHEMATICAL FRAKTUR SMALL G","\ud835\udd25":"MATHEMATICAL FRAKTUR SMALL H",
  "\ud835\udd26":"MATHEMATICAL FRAKTUR SMALL I","\ud835\udd27":"MATHEMATICAL FRAKTUR SMALL J",
  "\ud835\udd28":"MATHEMATICAL FRAKTUR SMALL K","\ud835\udd29":"MATHEMATICAL FRAKTUR SMALL L",
  "\ud835\udd2a":"MATHEMATICAL FRAKTUR SMALL M","\ud835\udd2b":"MATHEMATICAL FRAKTUR SMALL N",
  "\ud835\udd2c":"MATHEMATICAL FRAKTUR SMALL O","\ud835\udd2d":"MATHEMATICAL FRAKTUR SMALL P",
  "\ud835\udd2e":"MATHEMATICAL FRAKTUR SMALL Q","\ud835\udd2f":"MATHEMATICAL FRAKTUR SMALL R",
  "\ud835\udd30":"MATHEMATICAL FRAKTUR SMALL S","\ud835\udd31":"MATHEMATICAL FRAKTUR SMALL T",
  "\ud835\udd32":"MATHEMATICAL FRAKTUR SMALL U","\ud835\udd33":"MATHEMATICAL FRAKTUR SMALL V",
  "\ud835\udd34":"MATHEMATICAL FRAKTUR SMALL W","\ud835\udd35":"MATHEMATICAL FRAKTUR SMALL X",
  "\ud835\udd36":"MATHEMATICAL FRAKTUR SMALL Y","\ud835\udd37":"MATHEMATICAL FRAKTUR SMALL Z",
  "\ud835\udd38":"MATHEMATICAL DOUBLE-STRUCK CAPITAL A","\ud835\udd39":"MATHEMATICAL DOUBLE-STRUCK CAPITAL B",
  "\ud835\udd3b":"MATHEMATICAL DOUBLE-STRUCK CAPITAL D","\ud835\udd3c":"MATHEMATICAL DOUBLE-STRUCK CAPITAL E",
  "\ud835\udd3d":"MATHEMATICAL DOUBLE-STRUCK CAPITAL F","\ud835\udd3e":"MATHEMATICAL DOUBLE-STRUCK CAPITAL G",
  "\ud835\udd40":"MATHEMATICAL DOUBLE-STRUCK CAPITAL I","\ud835\udd41":"MATHEMATICAL DOUBLE-STRUCK CAPITAL J",
  "\ud835\udd42":"MATHEMATICAL DOUBLE-STRUCK CAPITAL K","\ud835\udd43":"MATHEMATICAL DOUBLE-STRUCK CAPITAL L",
  "\ud835\udd44":"MATHEMATICAL DOUBLE-STRUCK CAPITAL M","\ud835\udd46":"MATHEMATICAL DOUBLE-STRUCK CAPITAL O",
  "\ud835\udd4a":"MATHEMATICAL DOUBLE-STRUCK CAPITAL S","\ud835\udd4b":"MATHEMATICAL DOUBLE-STRUCK CAPITAL T",
  "\ud835\udd4c":"MATHEMATICAL DOUBLE-STRUCK CAPITAL U","\ud835\udd4d":"MATHEMATICAL DOUBLE-STRUCK CAPITAL V",
  "\ud835\udd4e":"MATHEMATICAL DOUBLE-STRUCK CAPITAL W","\ud835\udd4f":"MATHEMATICAL DOUBLE-STRUCK CAPITAL X",
  "\ud835\udd50":"MATHEMATICAL DOUBLE-STRUCK CAPITAL Y","\ud835\udd52":"MATHEMATICAL DOUBLE-STRUCK SMALL A",
  "\ud835\udd53":"MATHEMATICAL DOUBLE-STRUCK SMALL B","\ud835\udd54":"MATHEMATICAL DOUBLE-STRUCK SMALL C",
  "\ud835\udd55":"MATHEMATICAL DOUBLE-STRUCK SMALL D","\ud835\udd56":"MATHEMATICAL DOUBLE-STRUCK SMALL E",
  "\ud835\udd57":"MATHEMATICAL DOUBLE-STRUCK SMALL F","\ud835\udd58":"MATHEMATICAL DOUBLE-STRUCK SMALL G",
  "\ud835\udd59":"MATHEMATICAL DOUBLE-STRUCK SMALL H","\ud835\udd5a":"MATHEMATICAL DOUBLE-STRUCK SMALL I",
  "\ud835\udd5b":"MATHEMATICAL DOUBLE-STRUCK SMALL J","\ud835\udd5c":"MATHEMATICAL DOUBLE-STRUCK SMALL K",
  "\ud835\udd5d":"MATHEMATICAL DOUBLE-STRUCK SMALL L","\ud835\udd5e":"MATHEMATICAL DOUBLE-STRUCK SMALL M",
  "\ud835\udd5f":"MATHEMATICAL DOUBLE-STRUCK SMALL N","\ud835\udd60":"MATHEMATICAL DOUBLE-STRUCK SMALL O",
  "\ud835\udd61":"MATHEMATICAL DOUBLE-STRUCK SMALL P","\ud835\udd62":"MATHEMATICAL DOUBLE-STRUCK SMALL Q",
  "\ud835\udd63":"MATHEMATICAL DOUBLE-STRUCK SMALL R","\ud835\udd64":"MATHEMATICAL DOUBLE-STRUCK SMALL S",
  "\ud835\udd65":"MATHEMATICAL DOUBLE-STRUCK SMALL T","\ud835\udd66":"MATHEMATICAL DOUBLE-STRUCK SMALL U",
  "\ud835\udd67":"MATHEMATICAL DOUBLE-STRUCK SMALL V","\ud835\udd68":"MATHEMATICAL DOUBLE-STRUCK SMALL W",
  "\ud835\udd69":"MATHEMATICAL DOUBLE-STRUCK SMALL X","\ud835\udd6a":"MATHEMATICAL DOUBLE-STRUCK SMALL Y",
  "\ud835\udd6b":"MATHEMATICAL DOUBLE-STRUCK SMALL Z",
};

/** @param {number} n */
const inInvalid = (n) => INVALID_CODEPOINTS.some(([a, b]) => n >= a && n <= b);
/** @param {string} s */
const hasName = (s) => Object.hasOwn(HTML5, s);

/**
 * One character reference as Python's html.unescape turns it into text (its _replace_charref): numbers by the HTML5
 * rules (cp1252 for 0x80 to 0x9F, U+FFFD for 0, surrogates and past U+10FFFF, nothing for a non-character), names
 * from the table, a name with no exact match by its longest known start.
 * @param {string} s the reference without its &
 * @returns {string}
 */
function charref(s) {
  if (s[0] === '#') {
    const hex = s[1] === 'x' || s[1] === 'X';
    const digits = (hex ? s.slice(2) : s.slice(1)).replace(/;+$/, '');
    const n = hex ? parseInt(digits, 16) : Number(digits);
    if (Object.hasOwn(INVALID_CHARREFS, n)) return INVALID_CHARREFS[n];
    if ((n >= 0xd800 && n <= 0xdfff) || n > 0x10ffff || !Number.isFinite(n)) return '\ufffd';
    if (inInvalid(n)) return '';
    return String.fromCodePoint(n);
  }
  if (hasName(s)) return HTML5[s];
  for (let x = s.length - 1; x > 1; x--) if (hasName(s.slice(0, x))) return HTML5[s.slice(0, x)] + s.slice(x);
  return '&' + s;
}

/**
 * Text with its character references turned into characters, as Python's html.unescape does.
 * @param {string} s
 * @returns {string}
 */
function unescape(s) {
  if (!s.includes('&')) return s;
  return s.replace(/&(#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[^\t\n\f <&#;]{1,32};?)/g, (_m, ref) => charref(ref));
}

/**
 * An attribute's value with its references turned into characters, as Python's parser does: numbers always, a name
 * only when it matches exactly and no = follows it.
 * @param {string} s
 * @returns {string}
 */
function unescapeAttr(s) {
  return s.replace(/&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*)[;=]?/g, (ref) => {
    if (ref.startsWith('&#')) return unescape(ref);
    if (!ref.endsWith('=') && hasName(ref.slice(1))) return unescape(ref);
    return ref;
  });
}

/** @param {string[]} parts */
const squash = (parts) => parts.join('').replace(/\s+/g, ' ').trim();
/** @param {string} text */
const words = (text) => (text.match(WORD) || []).length;
/** @param {string} c */
const isOdd = (c) => (c.codePointAt(0) || 0) > 127;
/** @param {string} text @returns {Set<string>} */
const oddChars = (text) => new Set([...text].filter(isOdd));

/**
 * The sentences of a text: split after . ! or ?, before a capital, digit, quote or bracket.
 * @param {string} text
 * @returns {string[]}
 */
function sentences(text) {
  const t = text.replace(/\b(e\.g|i\.e|vs|etc)\./gi, (m) => m.replace(/\./g, '\0'));
  return t.split(/(?<=[.!?])["')\]]*\s+(?=[A-Z0-9"'([])/).map((p) => p.replace(/\0/g, '.').trim()).filter(Boolean);
}

/**
 * Whether a and b differ by exactly one character.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function near(a, b) {
  if (a === b) return false;
  if (a.length === b.length) { let d = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++; return d === 1; }
  if (Math.abs(a.length - b.length) !== 1) return false;
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  for (let i = 0; i < l.length; i++) if (l.slice(0, i) + l.slice(i + 1) === s) return true;
  return false;
}

/**
 * @typedef {{ kind: string, text: string, prose: string, line: number, svg: boolean, hover: boolean, odd: Set<string> }} Block
 * @typedef {{ line: number, texts: number, named: boolean }} Svg
 */

/** Reads a page as Python's html.parser does, keeping what the rules look at. */
class Reader {
  constructor() {
    /** @type {string[]} */ this.stack = [];
    /** @type {Block[]} */ this.blocks = [];
    /** @type {string[]} */ this.buf = [];
    /** @type {string[]} */ this.pbuf = [];
    this.kind = 'body';
    this.line = 1;
    /** @type {Record<'style' | 'script', string[]>} */ this.raw = { style: [], script: [] };
    /** @type {'style' | 'script' | null} */ this.skip = null;
    this.code = 0;
    this.svg = 0;
    /** @type {Svg[]} */ this.svgs = [];
    /** @type {Set<string>} */ this.codeTokens = new Set();
    /** @type {Array<[number, string, number]>} */ this.headings = [];
    /** @type {Array<['error' | 'warning', string, string]>} */ this.found = [];
  }

  /** @param {'error' | 'warning'} level @param {string} rule @param {string} msg */
  note(level, rule, msg) { this.found.push([level, rule, msg]); }

  flush() {
    const odd = oddChars(this.buf.join(''));
    const text = squash(this.buf), prose = squash(this.pbuf);
    this.buf = []; this.pbuf = [];
    if (!text) return;
    const hover = !!this.svg && (this.kind === 'title' || this.kind === 'desc');
    this.blocks.push({ kind: this.kind, text, prose, line: this.line, svg: !!this.svg, hover, odd });
    if (/^h[1-6]$/.test(this.kind)) this.headings.push([Number(this.kind[1]), text, this.blocks.length - 1]);
  }

  /** @param {string} kind @param {string} text @param {number} line */
  extra(kind, text, line) {
    const odd = oddChars(text);
    const t = squash([text]);
    if (t) this.blocks.push({ kind, text: t, prose: t, line, svg: !!this.svg, hover: true, odd });
  }

  /** @param {string} tag @param {Record<string, string>} a @param {number} line */
  start(tag, a, line) {
    const ref = a.src || a.href || a['xlink:href'] || a.data || '';
    if (tag === 'script' && a.src) this.note('error', 'resource', `line ${line}: a script loaded from a file or the network (${a.src.slice(0, 60)})`);
    if (tag === 'link') {
      const rel = (a.rel || '').toLowerCase();
      if (['stylesheet', 'preload', 'prefetch', 'preconnect', 'dns-prefetch', 'modulepreload'].some((w) => rel.includes(w))) this.note('error', 'resource', `line ${line}: <link rel="${rel}"> loads from outside the page`);
      else if (NET.test(ref)) this.note('error', 'resource', `line ${line}: <link> to the network (${ref.slice(0, 60)})`);
    }
    if (['img', 'image', 'iframe', 'embed', 'object', 'video', 'audio', 'source', 'use', 'track'].includes(tag)) {
      if (NET.test(ref)) this.note('error', 'resource', `line ${line}: <${tag}> fetches from the network (${ref.slice(0, 60)})`);
      else if (tag === 'iframe') this.note('error', 'resource', `line ${line}: an <iframe> is not part of a self-contained page`);
      else if (tag === 'img') this.note('warning', 'chart-inline', `line ${line}: <img> found. A chart must be inline SVG`);
    }
    if (tag === 'canvas') this.note('warning', 'chart-inline', `line ${line}: <canvas> found. A chart must be inline SVG`);
    if (CSS_NET.test(a.style || '')) this.note('error', 'resource', `line ${line}: a style attribute fetches from the network`);
    if ((a.class || '').toLowerCase().includes('legend') || tag === 'legend') this.note('error', 'legend', `line ${line}: a separate legend. Label each series directly`);
    if (tag === 'meta' && (a.name || '').toLowerCase() === 'description') this.extra('meta', a.content || '', line);
    for (const k of ['alt', 'aria-label', 'title', 'placeholder']) if (a[k]) this.extra('attr', a[k], line);
    if (tag === 'svg') {
      this.svg += 1;
      if (this.svg === 1) this.svgs.push({ line, texts: 0, named: !!(a['aria-label'] || a['aria-labelledby']) });
    } else if (this.svg && this.svgs.length) {
      if (tag === 'text') this.svgs[this.svgs.length - 1].texts += 1;
      if (tag === 'title' && this.stack.length && this.stack[this.stack.length - 1] === 'svg') this.svgs[this.svgs.length - 1].named = true;
    }
    if (tag === 'script' || tag === 'style') { this.flush(); this.skip = tag; }
    if (CODE.has(tag)) this.code += 1;
    if (tag === 'br') { this.buf.push(' '); this.pbuf.push(' '); }
    if (BLOCK.has(tag)) { this.flush(); this.kind = tag; this.line = line; }
    if (!VOID.has(tag)) this.stack.push(tag);
  }

  /** @param {string} tag */
  end(tag) {
    if (tag === 'script' || tag === 'style') this.skip = null;
    if (CODE.has(tag)) this.code = Math.max(0, this.code - 1);
    if (BLOCK.has(tag)) this.flush();
    if (tag === 'svg' && this.svg) this.svg -= 1;
    const i = this.stack.lastIndexOf(tag);
    if (i >= 0) this.stack.length = i;
    this.kind = [...this.stack].reverse().find((t) => BLOCK.has(t)) || 'body';
  }

  /** @param {string} data */
  data(data) {
    if (this.skip) { this.raw[this.skip].push(data); return; }
    this.buf.push(data);
    if (this.code) {
      this.pbuf.push(' code ');
      for (const t of data.match(TOKEN) || []) this.codeTokens.add(t);
    } else this.pbuf.push(data);
  }

  /**
   * Reads the whole page as Python's html.parser does (3.14, with convert_charrefs): text with its references turned
   * into characters, tags found by the HTML5 tag rules in one pass (no backtracking, so no page can stall it),
   * comments, declarations and CDATA left out, and the insides of script, style and the other raw elements kept as
   * they are. A tag still open at the end of the page is dropped, as Python drops it.
   * @param {string} src
   */
  feed(src) {
    const n = src.length;
    const WS = '\t\n\r\f ';
    const ws = (/** @type {number} */ p) => p < n && WS.includes(src[p]);
    const letter = (/** @type {number} */ p) => p < n && /[a-zA-Z]/.test(src[p]);
    let i = 0;
    let line = 1;
    /** @param {number} j */
    const to = (j) => { for (let k = i; k < j; k++) if (src.charCodeAt(k) === 10) line++; i = j; };
    /** @type {string | null} */
    let cdata = null;
    let escapable = true;
    /**
     * Where an attribute's value ends, from just past its name: the end of `[ws]*=[ws]*value`, or null when there is
     * no value (no =, or a quote that never closes).
     * @param {number} p
     * @returns {number | null}
     */
    const valueEnd = (p) => {
      let q = p;
      while (ws(q)) q++;
      if (src[q] !== '=') return null;
      q++;
      while (ws(q)) q++;
      if (src[q] === '"' || src[q] === "'") { const e = src.indexOf(src[q], q + 1); return e < 0 ? null : e + 1; }
      while (q < n && !'>\t\n\r\f '.includes(src[q])) q++;
      return q;
    };
    /** Python's locatetagend from a tag's name: the index just past its >, or -1 when it never closes. */
    const tagEnd = (/** @type {number} */ from) => {
      let p = from + 1;
      while (p < n && !'\t\n\r\f />'.includes(src[p])) p++;
      while (p < n && '\t\n\r\f /'.includes(src[p])) p++;
      while (p < n && '\'"\t\n\r\f /'.includes(src[p - 1]) && src[p] !== '>') {
        p++;
        while (p < n && !'\t\n\r\f /=>'.includes(src[p])) p++;
        const v = valueEnd(p);
        if (v !== null) p = v;
        while (p < n && '\t\n\r\f /'.includes(src[p])) p++;
      }
      return src[p] === '>' ? p + 1 : -1;
    };
    /** A start tag at i: the index after it, or -1 when it never closes. */
    const startTag = (/** @type {number} */ at) => {
      const endpos = tagEnd(i + 1);
      if (endpos < 0) return -1;
      let k = i + 2;
      while (k < n && !'\t\n\r\f />'.includes(src[k])) k++;
      const tag = src.slice(i + 1, k).toLowerCase();
      const gap = (/** @type {number} */ p) => { while (p < endpos && (ws(p) || (src[p] === '/' && src[p + 1] !== '>'))) p++; return p; };
      k = gap(k);
      /** @type {Record<string, string>} */
      const attrs = {};
      while (k < endpos && '\'"\t\n\r\f /'.includes(src[k - 1]) && !'\t\n\r\f />'.includes(src[k])) {
        let e = k + 1;
        while (e < n && !'\t\n\r\f /=>'.includes(src[e])) e++;
        const name = src.slice(k, e).toLowerCase();
        const v = valueEnd(e);
        let value = '';
        if (v !== null) {
          let q = e;
          while (ws(q)) q++;
          q++;
          while (ws(q)) q++;
          value = src.slice(q, v);
          if ((value[0] === '"' || value[0] === "'") && value.length > 1 && value[value.length - 1] === value[0]) value = value.slice(1, -1);
          if (value) value = unescapeAttr(value);
        }
        attrs[name] = value; // a name given twice keeps the last value, as Python's dict(attrs) does
        k = gap(v === null ? e : v);
      }
      const rest = src.slice(k, endpos).trim();
      if (rest !== '>' && rest !== '/>') { this.data(src.slice(i, endpos)); return endpos; }
      this.start(tag, attrs, at);
      if (rest === '/>') this.end(tag);
      else if (RAW.has(tag)) { cdata = tag; escapable = false; } else if (RCDATA.has(tag)) { cdata = tag; escapable = true; }
      return endpos;
    };
    /** An end tag at i: the index after it, or -1. */
    const endTag = () => {
      if (src.indexOf('>', i + 2) < 0) return -1;
      if (!letter(i + 2)) return src[i + 2] === '>' ? i + 3 : src.indexOf('>', i + 2) + 1;
      const j = tagEnd(i + 2);
      if (j < 0) return -1;
      let k = i + 3;
      while (k < n && !'\t\n\r\f />'.includes(src[k])) k++;
      this.end(src.slice(i + 2, k).toLowerCase());
      cdata = null;
      escapable = true;
      return j;
    };
    /** A comment at i: the index after it, or -1. */
    const comment = () => {
      if (src[i + 4] === '>') return i + 5;
      if (src[i + 4] === '-' && src[i + 5] === '>') return i + 6;
      // the first -- followed by > or !>, found by walking the -- in order, so each comment costs only its own length
      for (let p = src.indexOf('--', i + 4); p >= 0; p = src.indexOf('--', p + 1)) {
        if (src[p + 2] === '>') return p + 3;
        if (src[p + 2] === '!' && src[p + 3] === '>') return p + 4;
      }
      return -1;
    };
    /** A declaration, CDATA or bogus comment (<!...) at i: the index after it, or -1. */
    const decl = () => {
      if (src.startsWith('<![CDATA[', i)) { const e = src.indexOf(']]>', i + 9); return e < 0 ? -1 : e + 3; }
      const e = src.indexOf('>', src.slice(i, i + 9).toLowerCase() === '<!doctype' ? i + 9 : i + 2);
      return e < 0 ? -1 : e + 1;
    };
    while (i < n) {
      let j;
      if (!cdata) { j = src.indexOf('<', i); if (j < 0) j = n; } else if (cdata === 'plaintext') j = n;
      else {
        const re = new RegExp(`</${cdata}(?=[\\t\\n\\r\\f />])`, 'ig');
        re.lastIndex = i;
        const m = re.exec(src);
        if (!m) break;
        j = m.index;
      }
      if (i < j) this.data(escapable ? unescape(src.slice(i, j)) : src.slice(i, j));
      to(j);
      if (i >= n) break;
      const at = line;
      let k;
      if (letter(i + 1)) k = startTag(at);
      else if (src.startsWith('</', i)) k = endTag();
      else if (src.startsWith('<!--', i)) k = comment();
      else if (src.startsWith('<?', i)) { const e = src.indexOf('>', i + 2); k = e < 0 ? -1 : e + 1; } else if (src.startsWith('<!', i)) k = decl();
      else { this.data('<'); k = i + 1; }
      if (k < 0) {
        // the page ends inside it: a lone "</" is text, anything else is a comment, a declaration or a dropped tag
        if (src.startsWith('</', i) && i + 2 === n) this.data('</');
        k = n;
      }
      to(k);
    }
    if (i < n) this.data(escapable ? unescape(src.slice(i)) : src.slice(i));
  }
}

/**
 * check(path, draftWords?) -> { file, errors, warnings, info } for one report.
 * @param {string} file
 * @param {number | null} [draftWords]
 * @returns {ReportCheck}
 */
export function check(file, draftWords = null) {
  const raw = fs.readFileSync(file);
  /** @type {ReportNote[]} */
  const errors = [];
  /** @type {ReportNote[]} */
  const warnings = [];
  /** @param {string} rule @param {string} msg */
  const err = (rule, msg) => { errors.push({ rule, msg }); };
  /** @param {string} rule @param {string} msg */
  const warn = (rule, msg) => { warnings.push({ rule, msg }); };

  /** @type {string[]} */
  const badLines = [];
  let lineNo = 1, bad = false;
  for (const b of raw) {
    if (b === 10) { if (bad) badLines.push(String(lineNo)); lineNo++; bad = false; } else if (b > 127) bad = true;
  }
  if (bad) badLines.push(String(lineNo));
  if (badLines.length) err('ascii', `non-ASCII bytes in the file on line(s) ${badLines.slice(0, 8).join(', ')}${badLines.length > 8 ? ' and more' : ''}`);
  const source = raw.toString('utf8');
  const inSource = oddChars(source);

  const r = new Reader();
  r.feed(source);
  r.flush();
  for (const [level, rule, msg] of r.found) (level === 'error' ? err : warn)(rule, msg);
  if (CSS_NET.test(r.raw.style.join(''))) err('resource', 'the CSS fetches from the network (@import or a url() with a host)');
  if (SCRIPT_NET.test(r.raw.script.join(''))) err('resource', 'a script on the page can fetch from the network');

  /** @param {Block} b */
  const where = (b) => `line ${b.line}`;
  /** @param {string} t @param {number} [n] */
  const clip = (t, n = 70) => (t.length <= n ? t : t.slice(0, n).replace(/ [^ ]*$/, '') + ' ...');

  /** @type {Map<string, string>} */
  const idents = new Map();
  for (const b of r.blocks) {
    const t = b.text;
    const ent = [...b.odd].filter((c) => !inSource.has(c)).sort((x, y) => (x.codePointAt(0) || 0) - (y.codePointAt(0) || 0));
    if (ent.length) err('ascii', `${where(b)}: an entity renders a non-ASCII character (${ent.map((c) => CHAR_NAMES[c] || '0x' + (c.codePointAt(0) || 0).toString(16)).join(', ')})`);
    if (b.kind !== 'pre' && b.prose.includes(';')) err('semicolon', `${where(b)}: semicolon in "${clip(b.prose)}"`);
    for (const m of t.matchAll(BANNED)) err('banned-word', `${where(b)}: the word "${m[0]}"`);
    for (const m of t.matchAll(REPEAT)) err('repeat', `${where(b)}: repeated adjacent token "${m[0]}"`);
    if (/[\p{L}\p{N}_] ?-- ?[\p{L}\p{N}_]/u.test(b.prose)) warn('dash', `${where(b)}: "--" reads as an em-dash in "${clip(b.prose)}"`);
    else if (/[A-Za-z] - [A-Za-z]/.test(b.prose)) warn('dash', `${where(b)}: a spaced hyphen reads as a dash in "${clip(b.prose)}"`);
    for (const tok of t.match(TOKEN) || []) {
      if (tok.length < 3 || !/[A-Za-z]/.test(tok) || QUANTITY.test(tok)) continue;
      const seps = (tok.match(/[./:-]/g) || []).length;
      if (/\d/.test(tok) || tok.includes('_') || seps >= 2 || r.codeTokens.has(tok)) {
        const key = tok.toLowerCase();
        if (!idents.has(key)) idents.set(key, tok);
      }
    }
  }
  const keys = [...idents.keys()].sort();
  for (let i = 0; i < keys.length; i++) {
    for (const y of keys.slice(i + 1)) if (near(keys[i], y)) err('collision', `identifiers differ by one character: ${idents.get(keys[i])} / ${idents.get(y)}`);
  }

  // shape
  for (const [, text] of r.headings) if (SHAPE_BAN.test(text.replace(/^[ :.]+|[ :.]+$/g, ''))) err('shape', `section "${text}": the shape has no background section and no summary at the end`);
  /** @type {Record<string, [number, number]>} */
  const pos = {};
  r.headings.forEach(([, text, idx], n) => {
    for (const [key, pat] of /** @type {Array<[string, RegExp]>} */ ([['finding', /^findings?\b/i], ['evidence', /^evidence\b/i], ['open', /^open questions?\b/i]])) {
      if (!(key in pos) && pat.test(text.trim())) pos[key] = [n, idx];
    }
  });
  if (Object.keys(pos).length < 3) {
    const names = { finding: 'Finding', evidence: 'Evidence', open: 'Open questions' };
    warn('shape', 'no heading found for: ' + /** @type {Array<keyof typeof names>} */ (['finding', 'evidence', 'open']).filter((k) => !(k in pos)).map((k) => names[k]).join(', '));
  } else if (!(pos.finding[0] < pos.evidence[0] && pos.evidence[0] < pos.open[0])) err('shape', 'the parts are out of order. Finding, then Evidence, then Open questions');
  if (pos.finding) {
    const [n, idx] = pos.finding;
    const endAt = n + 1 < r.headings.length ? r.headings[n + 1][2] : r.blocks.length;
    const body = r.blocks.slice(idx + 1, endAt).filter((b) => !b.hover).map((b) => b.prose).join(' ');
    const count = sentences(body).length;
    if (count > 2) err('finding-length', `the Finding has ${count} sentences. Two at most`);
    if (count === 0) err('finding-length', 'the Finding is empty');
  }

  // charts
  const charts = r.svgs.filter((s) => s.texts >= 2);
  for (const s of charts) if (!s.named) warn('chart-name', `line ${s.line}: the chart has no accessible name (aria-labelledby, aria-label or <title>)`);

  // prose warnings
  /** @type {string[]} */
  const allSent = [];
  /** @type {Array<[number, string]>} */
  const longSent = [];
  /** @type {string[]} */
  const hedged = [];
  /** @type {string[]} */
  const passive = [];
  for (const b of r.blocks) {
    if (!PROSE.has(b.kind) || b.svg || b.hover) continue;
    for (const s of sentences(b.prose)) {
      const n = words(s);
      allSent.push(s);
      if (n > 20) longSent.push([n, s]);
      if ([...s.matchAll(HEDGE)].map((m) => m[0]).filter((h) => h !== 'May').length >= 2) hedged.push(s);
      if (OPENER.test(s)) warn('opener', `${where(b)}: filler opener in "${clip(s)}"`);
      if (PASSIVE.test(s)) passive.push(s);
    }
  }
  if (longSent.length) {
    longSent.sort((a, b) => (b[0] - a[0]) || (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0));
    warn('long-sentence', `${longSent.length} of ${allSent.length} prose sentences are over 20 words. Longest: ` + longSent.slice(0, 4).map(([n, s]) => `${n} words: "${clip(s, 50)}"`).join(' | '));
  }
  for (const s of hedged.slice(0, 6)) warn('hedge', `more than one hedge in "${clip(s)}"`);
  if (passive.length) warn('passive', `${passive.length} sentence(s) may be passive. Check that each names its actor: ` + passive.slice(0, 4).map((s) => `"${clip(s, 50)}"`).join(' | '));

  const total = r.blocks.filter((b) => !b.hover && !(b.kind === 'title' && !b.svg)).reduce((sum, b) => sum + words(b.text), 0);
  if (draftWords !== null && total > draftWords * 2 / 3) warn('cut', `${total} words now, ${draftWords} in the draft. A cut of one third leaves ${Math.trunc(draftWords * 2 / 3)} or fewer`);

  return {
    file, errors, warnings,
    info: { words: total, prose_sentences: allSent.length, long_sentences: longSent.length, charts: charts.length, svgs: r.svgs.length, headings: r.headings.map(([, t]) => t) },
  };
}

/**
 * @param {string[]} argv the words after the script's name
 * @returns {number} the exit status
 */
export function main(argv) {
  const asJson = argv.includes('--json');
  let args = argv.filter((a) => !a.startsWith('--'));
  /** @type {number | null} */
  let draft = null;
  const d = argv.indexOf('--draft-words');
  if (d >= 0) {
    const v = argv[d + 1];
    if (v === undefined || !/^-?\d+$/.test(v)) { console.error('--draft-words needs a number'); return 2; }
    draft = Number(v);
    args = args.filter((a) => a !== v);
  }
  if (args.length !== 1) { console.error(USAGE); return 2; }
  /** @type {ReportCheck} */
  let res;
  try { res = check(args[0], draft); } catch (e) { console.error(`cannot read ${args[0]}: ${e instanceof Error ? e.message : String(e)}`); return 2; }
  if (asJson) console.log(JSON.stringify(res, null, 2));
  else {
    const i = res.info;
    console.log(res.file);
    console.log(`  words ${i.words}, prose sentences ${i.prose_sentences}, charts ${i.charts}`);
    console.log(`ERRORS (${res.errors.length})`);
    for (const e of res.errors) console.log(`  [${e.rule}] ${e.msg}`);
    console.log(`WARNINGS (${res.warnings.length})`);
    for (const w of res.warnings) console.log(`  [${w.rule}] ${w.msg}`);
  }
  return res.errors.length ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2));
