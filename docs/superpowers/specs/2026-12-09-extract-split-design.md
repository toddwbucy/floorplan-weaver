# Split extract.mjs by language (t38)

Written 2026-12-09. This is split A of the code upkeep audit (`2026-12-09-code-upkeep-audit.md`), which Todd picked on the hub, and it became step t38.

## Why

`skills/floorplan/scripts/lib/extract.mjs` is 2,413 lines covering twelve languages and frameworks. A fix to one language is made in a file that holds all of them, and a reader looking for the PHP rules scrolls past C#. Splitting it into one file per language puts each change next to the code it touches, and sets the pattern (an entry point plus its parts, tests unchanged) for the larger split of `buildHealth`.

## What changes

- **The entry point stays where it is.** `scripts/lib/extract.mjs` keeps every name it exports today: `extract`, `callableCallsVia`, `phpPages`, `cleanDoc`, `flattenTemplates`, the C# helpers `routes.mjs` and `health-csharp.mjs` use, and the PHP helpers `health.mjs` uses. No caller changes. The entry point holds only the language switch (`extract` and `extractByLang`) and re-exports the rest.
- **The parts go in `scripts/lib/extract/`, one file per language:**

  | File | What it reads |
  |---|---|
  | `text.mjs` | shared text helpers: comment stripping that keeps offsets, line numbers |
  | `calls.mjs` | HTTP call literals, and URL-building methods (which use the call-literal helpers) |
  | `js.mjs` | JavaScript and TypeScript, route tables, Supabase Edge Functions, Firebase Cloud Functions, NestJS |
  | `python.mjs`, `go.mjs`, `swift.mjs`, `rust.mjs`, `jvm.mjs`, `csharp.mjs` | each language |
  | `php.mjs` | PHP and Laravel |
  | `liquid.mjs` | Shopify themes |
  | `simple.mjs` | the languages read only for imports and calls |
  | `docs.mjs` | descriptions: file headers, docstrings, JSDoc, and Liquid's doc comments |

- **The code moves as it is.** Each part gets the imports it needs and exports only what another part or the entry point uses. One function moves section: `liquidDoc` goes from the Shopify section to `docs.mjs`, next to the other doc readers, which breaks the only cycle between parts.
- **No change in behaviour.** Every existing test passes unchanged. A map built by this branch is the same, byte for byte (apart from its timestamps), as one built from `main`, checked on this repository and on the WeaverTools workspace.

## Approaches

1. **Entry point plus parts, moved by a script (chosen).** The cut is made by a small script that slices the file at its existing section headings and computes each part's imports and exports from the names it uses. That makes the move mechanical and repeatable, and no line is retyped.
2. **Moved by hand.** The same result, but 2,400 lines retyped by hand risk a dropped line that no test happens to catch.
3. **A deeper reshaping** (a shared interface per language, a registry). This is more than the audit asked for, and it changes behaviour risk for no gain now.

## Left as it is

- The four test-folder patterns the audit noted (Health, routes, Serverless, screens) stay separate. Sharing one belongs to the `buildHealth` split.
- `CLAUDE.md` and `docs/development.md` name the new folder in one line each.
