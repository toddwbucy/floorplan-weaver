# Code upkeep audit (t30)

Written 2026-12-09 for the overnight stack. Line counts are from this branch. Step t30 asked for two things: a list of the files that are hard to change safely, with splits proposed one at a time, and the Health checks that misjudge a repository by its name. The second is fixed in this pull request. The first is this report. The splits are proposed here, not made, and each would be its own branch.

## 1. Checks that misjudged a repository by its name (fixed here)

In a workspace of several repositories, a file's path starts with its repository's folder. About thirty-two places (24 in Health, 6 in route matching, one each for Serverless and for screens) judged "is this a test or an example?" by that whole path. So every file of a repository named `docs`, `demo`, `examples`, `tests`, `spec` or `mocks` was taken for a test or an example. PR 10 fixed one of those places, the Supabase check.

- **Health (`scripts/lib/health.mjs`).** A password or key in such a repository was not reported. The other checks skipped its files too: who may call each endpoint, a fixed localhost address, the PHP checks, credential files, keys in browser variables, the listing files, the very large files and the files nothing uses. Every check now uses the path inside the file's own repository. For files scanned, that path comes from `pathInRepo`. For the map's files and endpoints, which carry no repository, it comes from `inRepoPath(scan.repos, p)`. Both now live in `scripts/lib/common.mjs`, shared by every file below.
- **The map.** A repository named `tests` or `spec` lost every endpoint, because route matching (`scripts/lib/routes.mjs`) skips test files. A repository named `tests`, `spec`, `e2e` or `fixtures` lost its Serverless endpoints (`serverless.mjs`). A frontend repository named `tests`, `e2e`, `stories`, `cypress` or `playwright` got no screens (`screens.mjs`). All three use the path inside the repository now.
- **Tests:** `tests/health-repo-paths.test.mjs`. Each repository name gets a test, with a look-alike: the same folder inside a repository is still a test or an example. One more test builds the same app under the names `core` and `tests`, and requires the same Health findings from both. That test covers endpoint access, the very large files and the files nothing uses, not only passwords. Every test failed before the fix.

## 2. Files that are hard to change safely

The largest files (lines, `wc -l`), and the longest single functions in them:

| File | Lines | What makes it hard |
|---|---:|---|
| `skills/floorplan/scripts/lib/extract.mjs` | 2,413 | One file for 12 languages and frameworks. `laravelRoutes` is 247 lines and `extractJs` 198. Clear section seams already (`// ---------- JS / TS ----------` and so on). |
| `skills/floorplan/scripts/lib/health.mjs` | 2,342 | `buildHealth` is one function of **847 lines**, holding every check across the whole map. A change to one check is made inside all of them. |
| `skills/floorplan/assets/viewer.html` | 2,179 | The viewer template, one inline script. Its policy hashes are computed, so a split is safe, but it has no tests of its own apart from the page tests. |
| `hub/server.mjs` | 1,188 | Pages, pull-request reads, documents, the live events stream and every write route in one file. The request handler `handle` is 115 lines. |
| `hub/lib/record.mjs` | 1,099 | Questions, choices, document decisions, statuses, links and undo, all writing one record. |

Health already flags the first two as over 1,000 lines. You marked them Not a problem for now.

**Proposed splits, each on its own branch, with no change to behaviour (the existing tests stay as they are and must pass unchanged):**

- **A. `extract.mjs` by language,** into `scripts/lib/extract/<language>.mjs` (JS/TS, Python, C#, PHP and Laravel, JVM, Go/Swift/Rust, Liquid, docs), with `extract.mjs` left as the entry point that calls them. This is the most mechanical split, with natural seams and a test file per framework.
- **B. `buildHealth` by check,** into one function per check (secrets, endpoint access, platform mistakes, very large files, what was checked) that each take the same context. It is the most valuable split, because one check could then change without the other 800 lines in reach, and the riskiest, because the checks share maps built at the top.
- **C. `hub/server.mjs` by route group,** into `hub/lib/routes-*.mjs` (pages, pull requests, documents, events, writes). The hub's tests reach every route through HTTP, so they keep it honest.
- **D. `record.mjs`: choices and document decisions** move into `hub/lib/choices.mjs` and keep the record's queue.

My recommendation is A first. It sets the pattern (an entry point plus parts, tests unchanged) on the most mechanical case, and B can follow it.

```decision first-split
question: Which split should come first?
options:
- extract: split extract.mjs by language (A), the most mechanical
- health: split buildHealth by check (B), the most valuable and the riskiest
- server: split hub/server.mjs by route group (C)
- not yet: no split for now; keep the files as they are
recommend: extract
about: t30
```

## 3. Smaller things noticed

- Four files keep their own test-folder pattern, and they differ: `health.mjs`, `routes.mjs` (with a separate one for .NET test projects), `serverless.mjs` and `screens.mjs`. Health's covers `mocks/`, `testdata/` and `.stories.` files and ignores case; routes' does neither. Screens' adds `cypress/` and `playwright/`. One shared pattern in `common.mjs`, next to `pathInRepo`, would stop them drifting apart. That could go in split A or B.
- Some of Health's framework patterns still match a repository's name. A repository named `app` or `src` can look like a Next.js `app/` folder or a SvelteKit `src/routes/` folder to the unused-files check. This is harmless in practice, and it is left for the split of `buildHealth`.
- Old CHANGELOG entries run long. Nothing to do.
