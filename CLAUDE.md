# Claude Code Guidelines for Chronicle-Draw-Steel

## Large File Strategy

For any new file expected over ~200 lines (widget, module, config), don't write it in one Write call — it times out. Write a skeleton first (~100-200 lines, placeholder method bodies), fill in methods incrementally with Edit (under ~100 new lines per edit), then validate with `node -c <file>`.

## Project Structure

`widgets/` - Chronicle widget JS (ES5, `var` not `let/const`, no arrow functions), via `Chronicle.register()`. `data/` - reference JSON (creature keywords, org templates, role templates, etc.). `manifest.json` - package manifest: categories, entity presets, widget registrations. `book/` - the Rulebook book Chronicle renders on the Rules page (YAML; format in Chronicle's `docs/system-rulebook-book.md`). Chronicle checks it when the page opens; there is no YAML check in this repo's CI yet. `tools/` and `.github/` are `export-ignore` in `.gitattributes`, so the release zip leaves them out (Chronicle's package scan rejects `tools/*.sh`; `tools/test-release-archive.mjs` pins it): anything the package needs at run time lives outside those folders.

## Licensing — two positions, never flattened into one

This package is **not** one licence. Do not write "CC-BY-4.0" as though it
covered the whole thing; that misstatement shipped for months.

- **Draw Steel rules text in `data/`** is reproduced under MCDM's **DRAW STEEL
  Creator License**. Draw Steel has never been released under Creative Commons
  and there is no SRD. The licence's required notice, with this package's name:
  `Chronicle Draw Steel is an independent product published under the DRAW STEEL
  Creator License and is not affiliated with MCDM Productions, LLC. DRAW STEEL ©
  2026 MCDM Productions, LLC.`
  This package cannot sublicense it.
- **This package's own work** — `widgets/*.js`, `tools/*.mjs`, `docs/*`,
  `manifest.json`, and every entry flagged `"source": "custom"` — is CC-BY-4.0.

`LICENSE` states both; `data/NOTICE.md` is the file-by-file attribution and the
authoritative position. `tools/test-licence-claims.mjs` fails CI on an unscoped
Creative Commons mention anywhere in the tree, so a new doc or widget header
cannot quietly reintroduce the incorrect claim.

**The maintainer has read the Creator License** and confirmed it allows copying
Draw Steel rules text, the *Monsters* book's included, with that notice. Quote the
licence, never paraphrase it: `LICENSE` holds the lines quoted from it. The page
is still unreachable from the authoring environment, so a new question about its
terms goes to the maintainer.

## Widget Patterns

- Widgets use `Chronicle.register('slug', { init, destroy, ... })`, `Chronicle.apiFetch()` for API calls, `Chronicle.escapeHtml()` for XSS safety.
- Reference data comes only from `/campaigns/:id/systems/drawsteel/data/<file>.json` (Chronicle's `SystemDataAPI`) or, for the glossary, `/campaigns/:id/systems/drawsteel/rules-glossary`; `tools/test-widget-data-routes.mjs` forbids any other base. No campaign id → degrade honestly, don't fetch.
- Styles are an injected `<style>` tag, no separate CSS files. Use CSS custom properties with dark-mode fallbacks: `var(--bg-primary, #fff)`.
- Comments say why, briefly, in a few lines: the rule the code obeys and why. No incident stories, task IDs, dates or `file:line` pointers (those go in the PR); deferred work is `TODO(#issue)`. Licence and formula-provenance comments keep their meaning. CI checks new comments with `tools/check-comment-clutter.sh` (self-test `tools/test-comment-clutter.sh`).

## Data Format

- Every `data/*.json` file is a JSON array of ReferenceItem objects. Required: `slug` (unique string), `name` (string), `source` (provenance string, or the exact string `"custom"`). Optional: `description`, `summary`, `properties` (object), `tags` (array).
- Domain-specific fields go inside `properties`, not at root — the root carries only the keys ReferenceItem reads there (`slug`, `name`, `summary`, `description`, `properties`, `tags`, `source`). `summary`/`source` are root fields because the renderer reads them there, never inside `properties`.
- Full schemas: `docs/DATA-SCHEMA.md`.

## Rendering: data has to be shaped for the consumer

Chronicle (`internal/systems`) shows only the categories declared in `manifest.json`, and reads the same field in several places. An entry's own page resolves `{@category term}` markup and draws a structured value in place of its `_display` twin. Other places print the value as it is (`fmt.Sprintf("%v")`): tooltips show Go-syntax garbage (`map[…]`, `[…]`, `<nil>`) and raw markup, and the Rulebook's generated lists drop a value that isn't a scalar. Rules:

- A manifest field key must exist in the data and hold a scalar, or some of those places show it blank or broken.
- A data file with no manifest category is invisible entirely.
- Nested values get a generated scalar `<key>_display` twin; the manifest points at the twin, widgets keep reading the structured value.
- A key carrying `{@category term}` markup anywhere in its file gets a `_display` twin **even if already scalar**, and the manifest points at the twin. Only the twins (plus derived `summary`) are flattened; the structured value and root `description` keep their markers for the widgets' tooltips. The decision is per file, not per entry.

After editing `data/*.json` by hand, run `node tools/build-render-fields.mjs`: it regenerates the derived fields and `manifest.json`'s `categories` from the single `CATEGORIES` declaration in `tools/_render-fields.mjs`. `tools/test-render-contract.mjs` enforces all of the above in CI.

## The builder's math must carry its own provenance

The creature editor and stat block derive EV, Stamina, free strike, ability
damage, the highest characteristic and the encounter budget. Each comes from a
published formula, or, where none covers it, from the director, and the page
says which. This package invents no creature numbers.

- `DrawSteelFormulas` in `widgets/monster-engine.js` is the only place published formulas are evaluated. Every return is `{ value, sourced, source, notes }`; `sourced: false` means published data doesn't cover this input and `value` is `null` — never a plausible-looking guess.
- A figure no formula covers is left for the director, and the UI says so: `derive` in `widgets/monster-builder.js` records per-figure provenance on `st.pr`, each box's chip reads "Published formula", "From the Monsters book", "Changed by you (the formula gives N)" or "No published … Set it yourself.", the checks panel emits `severity: 'provenance'` rows, and the stat block's tick or pen comes from `DrawSteelStatblock.provenance` (no mark when the formulas didn't load). A number the director typed is never overwritten.
- The panel is titled "Completeness checks", never "Validation", with a standing, unconditional line saying it is not a balance check. A deviation warning fires only against a figure the published formulas can actually produce.
- Swarm is not a published organization (it's a creature keyword); its `organization_modifier` and `stamina_organization_modifier` are `null`, so a swarm's EV and Stamina are the director's.
- `data/creatures.json`'s figures must be what the formulas give (swarms excepted).
- Pinned by `tools/test-monster-formulas.mjs` (module vs. shipped `monster-building.json` / `encounter-building.json`), `tools/test-monster-builder-honesty.mjs` (the editor's claims), `tools/test-statblock-renderer.mjs` (the marks), `tools/test-creature-examples.mjs` (the examples, and no second evaluation site), `tools/test-creature-review-check.mjs` (the AI Import review's check, `Chronicle.sheetChecks.creature`) and `tools/test-creature-ai-figures.mjs` (the preset's notes telling the AI to leave figures to the formulas). Design: `docs/monster-builder.md`.

## The hero creator's suggestions and pictures

`creator_build` on the character preset (what a class, culture or career brings along in
Chronicle's hands-on hero creator, and the signs in its lists) is generated from the data's
quick builds: after changing those, run `node tools/build-hero-build.mjs`. `hero_pictures`
names the class pictures in `pictures/` and how they move; the sheet shows one (from
`data-hero-picture`) only for a hero with no picture of its own. Chronicle's
`docs/system-hero-builder.md` and `docs/system-hero-pictures.md` hold both formats.
`tools/test-hero-build.mjs` pins them.

## @Reference Syntax

`{@category term}` in text fields marks a rule cross-reference; categories are `condition`, `movement`, `duration`, `resource`, `action`, `combat`. (The glossary also files entries under `keyword` and `subclass`.) Every term needs a matching entry in `data/rules-glossary.json`. Display override: `{@condition taunted|taunts}` renders as "taunts". `widgets/reference-renderer.js` resolves it in the widgets; Chronicle resolves it on its own pages.

## Manifest

No `"version"` field (comes from GitHub release tags); `"api_version": "1"` is a separate API compatibility version. Widget entries use `"script_file"`, not `"file"`. `"text_renderers"` lists the scripts Chronicle loads as globals before the widgets (reference renderer, monster engine and party, fold engine, example player). Every script is `"on_sight"`: Chronicle fetches it only on pages that show the widget, so a widget lists in `"needs"` each script whose global it uses and in `"loads_with"` each Chronicle widget it adds to (`tools/test-widget-loading.mjs`). `"crafting"` is the project roll Chronicle's Crafting app uses: 2d10 plus one of the five characteristics, an edge +2 and a bane −2, tiers breaking at 11 and 16; `tools/test-manifest-caps.mjs` pins it.

## Working with this project

These rules come from the old coordination repo (Cordinator), which is now a
frozen archive. The same block is in the CLAUDE.md of Chronicle, the Foundry
module and the Draw Steel package; change all three together. The binding
tenets the PR templates name (T-B1 security first, T-B2 plugin isolation, T-B3
production-grade UI, T-B4 docs for humans and AI alike) are defined in
Cordinator's `decisions/2026-05-21-core-tenets.md`.

**With the operator** (the maintainer, who reviews and deploys):
- Explain things in plain language, without code. Give each trade-off in one sentence.
- Give live checks as click-paths: the exact URL, what to click, and what working
  and broken look like. Docker, OS and network commands are fine; never ask the
  operator to read code or run a test suite.
- The operator checks things later, not while you wait. Put checks in an issue
  labelled `needs-operator`, and when work is blocked on them, name the exact action.
- Decide and recommend. Don't offer a menu of options for things you can judge;
  ask only about real product, visual or scheduling choices.
- Stop at natural stopping points rather than interrupting with status questions.
- UI work gets a mockup first, and a mockup the operator signed stays the contract
  until they sign a new one. A decision about motion is shown as playable clips,
  never stills.

**Safety**
- Chronicle runs in production. Verify, then fix; back up before deploys; put
  anything risky behind an operator step. Security wins every tie.
- A merged PR is not a deployed fix. Deploy settings and gates are separate steps
  with their own checks.

**Verify before you claim**
- Read the source in the same turn before naming files, lines, identifiers or wire
  values. Verify a wire contract from the code that consumes it.
- Check any claim about state (open, merged, shipped, deployed) against git or
  GitHub first. A claim measured against another repo is true only on the day it
  was measured.
- A root cause is a guess until the code confirms it; a bug-fix PR says why the bug
  existed. When the scope is unclear, start by reading, not changing.
- CI red with local green on the same commit means an environment difference until
  proven otherwise.
- If a rule can't be followed or the task is wrong, stop and say so instead of
  pressing on.

**Scope and reporting**
- The PR description is what gets reviewed: what and why, the load-bearing lines,
  honest deviations, the exact test commands and their pass counts.
- Stay inside the task. Open an issue for anything else; ship the smallest useful
  change and split the follow-ups.

**Sessions**
- Big agent fleets are welcome for work that splits cleanly, but run them on a
  lighter model. Never fan a large fleet out on the most expensive model; keep
  that for the few agents that need it. Usage is a real limit.
- One session per piece of work, ended when it ships. Don't sit in a loop polling
  for CI or PR events.
- Work only on the branch you were given. Never push to another branch without
  explicit permission.
- File the issue before handing work on, and never point anyone at something that
  hasn't landed.
