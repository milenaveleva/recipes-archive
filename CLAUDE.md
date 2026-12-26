# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

- `npm run dev` — dev server at `http://localhost:4321/recipes-archive/` (mind the base path).
- `npm run build` — production build to `dist/` (also type-checks content collections & components).
- `npm run preview` — serve the production build locally.
- Tests (Vitest, for the `src/core/` compute engine) are added in Phase 1 alongside the engine.

## Critical setup constraints

- **Base path.** This deploys to a GitHub Pages *project* site, served under `/recipes-archive/`. `astro.config.mjs` sets `site` + `base`, and **every internal link or asset path must go through `withBase()`** (`src/lib/url.ts`). A missing base prefix is the #1 cause of broken styles/links after deploy — never hand-write root-absolute internal paths.
- **Single Vite version.** `package.json` `overrides.vite` pins one Vite version. Astro 6 uses Vite 7, but the Tailwind plugin (and the React plugin once added in Phase 1) otherwise pull in Vite 8 (Rolldown) and the build fails with a `tsconfigPaths`/resolver error. Keep the override when bumping dependencies.
- **Tailwind v4** is configured CSS-first via `@tailwindcss/vite` + `@import "tailwindcss"` in `src/styles/global.css`. Design tokens live in the `@theme` block (fonts, palette, score band colors) — there is no `tailwind.config.js`.

## Architecture

A fully static, **markdown-backed** recipe archive. Recipes are the source of truth; the deployed site is 100% prerendered — there is no server or database.

- **The content model is central.** Every recipe is one markdown file in `src/content/recipes/`: Zod-validated YAML frontmatter (structured, *metric* ingredients + a *precomputed* `nutrition` block holding macros, GI/GL, Nutri-Score, inflammation) plus prose method steps in the body. The schema in `src/content.config.ts` is the contract shared by the renderer and (Phase 1+) the in-app authoring flow. Ingredients are stored **structured, not just prose**, so nutrition math, serving-scaling, and future shopping lists need no re-parsing; the original `raw` line is always retained for provenance.
- **Pages** (`src/pages/`) read the collection via `getCollection('recipes')` and `getStaticPaths`: `index` (card grid), `recipes/[slug]`, and `{categories,lists}/` (index + `[term]`). `src/lib/recipe.ts` holds all shared logic — slug resolution, ISO-8601 duration formatting, score→tone (color band) mapping, taxonomy grouping, step extraction.
- **Components** (`src/components/`): `RecipeCard` with its `ScoreMedallions` score strip, `JsonLd` (schema.org Recipe structured data), plus `RecipeGrid`/`TermCloud`/`PageHeader`. The detail page's ingredients and score rail are two React islands in `src/components/recipe/` sharing one store (`labStore.ts`): `IngredientPanel` (servings stepper that scales amounts, a switch per line that takes it out of the scores, and each line's share of every dial) and `LiveScores` (two islands: `part="dials"`, the seven dials as one row of equal dials under the recipe photo, and `part="facts"`, `NutritionFacts` in the right rail), both server-rendered from the stored block and re-scored in the browser by the real engine on the recipe's own food slice (`src/lib/recipeLabData.ts`). Each line's dial share is its Shapley value (`src/lib/recipeLab.ts`): exact up to 9 scoring lines, seeded permutation sampling above.
- **kifli basket:** `KifliBasket` (a round floating button on top of Edit / Delete in `RecipeActions`, shown only when GitHub confirms the signed-in token belongs to the repo owner) fills the owner's kifli.hu basket through kifli's official MCP server (`src/lib/kifliMcp.ts`, OAuth + PKCE as public client `uUFD169o…`). Each line that is on, scaled to the chosen servings in metric, is matched to one of the owner's live favourites via `src/data/kifli-terms.json` (every food record → Hungarian product words; `kifliBasket.test.ts` requires full coverage) and turned into whole packs from kifli's pack label; the plan, with warnings for lines with no favourite or a sold-out one, is shown before anything is added. kifli's login server accepts only loopback redirect URIs for self-registered apps, so sign-in works from `npm run dev` on localhost:4321 / 127.0.0.1:4321 (its token call goes through the dev server's `/kifli-token` relay in `astro.config.mjs`); on every other device the button opens Claude (`claude.ai/new?q=`, a client kifli supports, with the kifli connector) prefilled with the same scaled request (`claudeBasketPrompt`), and names the `/kifli-basket <slug> <servings>` Claude Code skill (`.claude/skills/kifli-basket/`, `scripts/kifli-basket/lines.mjs`). Automated access to the kifli website itself is forbidden by its terms (ÁSZF 2.3(c)); only the MCP server is used.
- **Deploy:** `.github/workflows/deploy.yml` builds with `withastro/action@v6` and publishes to Pages on push to `main`. Adding/editing a recipe = committing markdown → auto-redeploy.

### Roadmap (so changes land in the right layer)

Phase 0: static recipe book. Phase 1: in-browser authoring — a React island that imports a URL (via a Cloudflare Worker CORS proxy in `worker/`), reviews each ingredient's USDA match, converts to metric, computes macros, and commits markdown via the GitHub API; the shared compute engine lives in `src/core/`. Phase 2: GI/GL + Nutri-Score 2023 + inflammation scoring. Phase 3: client-side fuzzy search (Fuse.js) + faceted filtering on the index, filtering the pre-rendered card grid in place (`src/lib/search.ts` engine + `SearchFilter.astro`). Later: shopping lists + kifli.hu. See `README.md` for the full plan.

### Domain conventions

- Scores are **estimates** — never imply medical/clinical precision. Don't ship the official Nutri-Score *logo* (trademark); don't label the inflammation score "DII" (a licensed methodology) and don't call it the "Food Inflammation Index" (Wang 2025's published, different method) — it is our own inflammatory-potential estimate (`src/core/fii.ts`; `fii` is internal shorthand): the dish's pooled cooked composition read per 100 kcal (a single food is the one-item case), scored on protective nutrients centred on an approximation of the average diet's density (Shivappa 2014 global means per kcal) and one-sided carrier credits (EPA + DHA, plant ALA at low weight, carotenoids, flavonoid subclasses from the USDA Flavonoid Database), each in units of a fixed daily reference value per 100 kcal of a 2,000 kcal diet (EFSA dietary reference values; Drewnowski 2024 for carotenoids and flavonoids) and capped, and one-sided limit penalties in multiples of the WHO limit density (free sugars classified per food by the WHO definition and the ingredient's `prep`, saturated fat, industrial trans fat capped at the EU legal share of fat), each term weighted by its RCT evidence grade and by the energy share of the ingredients that report it (missing data is unknown, not zero) and summed over the fixed total weight of the parameter table, as the DII sums its parameters; plain milk, yogurt and cheese leave their own saturated fat out of the pool (a dairy matrix that can cancel that penalty, never add a credit), a small capped aromatic credit is added, and the sum is divided by a fixed calibration constant (`rawScale`) and read on fixed bands about that zero point (no limit nutrients; an average diet itself reads mildly pro). Sodium, cooking method (dietary AGEs) and ultra-processing are deliberately not terms of this score. Every scale, constant and band is in `src/data/fii-parameters.json`: nothing in the score is derived from the food database, so adding or removing foods never moves another dish's score (`fii.test.ts` enforces that the engine reads no food table), and the free-sugar classifier's class references are frozen in `scripts/lib/fii/free-sugar-references.json`. Water and other energy-free, sodium-free foods are left out of the pool. All scores run on the cooked, as-eaten state: ingredients are stored raw with a per-ingredient `cooking` method and scored through USDA retention + Bognár yield factors.
- The FODMAP dial (`src/core/fodmap.ts`) is an estimate too, never a diagnosis or a Monash certification: each group per serving against the Varney 2017 cut-offs (sorbitol and mannitol each 0.2 g and together 0.4 g), the load the largest group ratio with only excess fructose + sorbitol pooled (no other combination rule is validated); pulses keep a `canned: true` line flag through the dry-equivalent house rule, excluded aromatics simmered in an eaten liquid carry `infused: true`, and a line naming low-FODMAP or sourdough selects the record's `<fdcId>:low-fodmap` / `<fdcId>:sourdough` / `<fdcId>:lactose-free` variant; `estimatedShare` (the leading group's share on single-source or estimated values) marks the caption "(estimated)". Its per-food values (`src/data/fodmap.json`, built by `scripts/build-fodmap.mjs` + `scripts/bundle-fodmap.mjs`) are measured, borrowed from the same species or botanical family, or estimated (the category-median estimates come from the frozen `scripts/lib/fodmap/category-defaults.json`, which lists the foods each median was computed from and is recomputed only with `--refreeze-categories`, so a new food never moves another food's estimate); every bundled food has an entry (`fodmap.test.ts` enforces it) and the repro test requires every scored recipe's stored `nutrition.fodmap` block to reproduce.
- The processing dial (`src/core/processing.ts`) is a NOVA estimate (Monteiro 2019): the dish's energy share from each NOVA group, every recipe food carrying a group reviewed by hand in `src/data/food-nova-overrides.json` from its stated recipe or the majority of its US retail labels (`scripts/nova-label-survey/survey.mjs`; `novaCoverage.test.ts` requires one per recipe food), the name rules in `scripts/nova.mjs` only for foods no recipe uses. Highly processed at ≥ 20 % ultra-processed energy, minimally processed under 10 % with a NOVA 1+2 majority (design choices on the 10 % dose-response steps, no threshold known), moderately otherwise; any ultra-processed line, energy-free ones included, flags the dish. Ingredient-line markers only raise a line matched to a less processed proxy and defer to a matched food that already is the named product, so they never contradict a reviewed group (the agreement tests in `processing.test.ts`).
- Store all quantities in metric; keep each ingredient's `raw` original line.
- Recipes do not season with salt (owner rule): `src/core/saltFree.ts` drops seasoning salt lines (keeping the pepper of a combined line) and takes seasoning salt out of the method on import, and the validation gate's SALT code flags a salt line the method does not use for a job. Salt that does a cooking job stays, line and sentence: `saltTechnique` finds a brine or cure, salt that draws water out of a vegetable before it rests and is squeezed, blotted or drained (zucchini, aubergine, cucumber, cabbage, a labneh hung with salt), a salt crust or the salt layer of papas arrugadas, a salted glass rim, a salt-water glaze, a pickling liquid, and every non-seasoning salt sentence of a recipe whose title names a salt preservation (fermented, cured, gravlax, preserved, salt crust); `saltFreeMethod` keeps those sentences as written, and `saltLinesToKeep` keeps the lines that name their job (brine, crust, rim, salting…), else the measured salt lines, else the first one. A sentence that seasons ("season", "to taste", "salt and pepper") is never a technique. Black salt (kala namak) stays: it is the eggy flavouring of egg-free scrambles. Salty ingredients that are not salt itself (soy sauce, cheese, capers, stock) are fine. The food database carries no salted foods: the table filter (`scripts/lib/tables/filter.mjs`) drops every record named salted (salted butter, nuts, cod, eggs, corn tortillas …) except one the name also calls desalted (desalted salt cod, wakame, menma and Japanese seaweeds, most of whose salt is soaked out), and a recipe line takes the unsalted twin of the same form or has no home.

## Always Use consensus MCP for Research

Any task that involves **research, literature review, methodology comparison, citation, "what does the literature say", "is this sound?", algorithm selection, or nutrition-science questions (glycemic index/load, Nutri-Score, inflammation scoring, food-composition data)** MUST query the `consensus` MCP server (`mcp__consensus__search`) BEFORE drafting the answer. This is non-optional and applies whether or not the answer "feels" like it needs a citation.

**How to apply:**

1. **Before** drafting any methodology / research response, issue at least one `mcp__consensus__search` call with a focused query covering the specific claim or technique under review. Use the returned numbered references inline (`[1]`, `[2]`, …) and list them at the bottom per the consensus MCP server instructions (full title hyperlinked to the exact URL returned by the tool — do not regenerate URLs).
2. **Compose with [[feedback_cite_research_from_2020_onward]]**: the 2020+ filter applies AFTER consensus returns. Reject pre-2020 hits unless a carve-out applies; re-search with a refined query if the first batch is dominated by older work.
3. **Batch at most 3 search calls at a time** to avoid rate limits. On a rate-limit error, wait 30 s before retrying.
4. **Do NOT apply consensus filter parameters** (`year_min`, `year_max`, `study_types`, `human`, `sample_size_min`, `sjr_max`) unless the user explicitly asks to narrow the result set.
5. **End-of-response block**: include the consensus tool's sign-up / upgrade / usage message verbatim per the MCP server's stated requirement.

This rule is universal — it applies even when context7 (library docs) or WebSearch would also be useful. Library docs and academic-research queries are different channels; consensus is the academic channel and must be hit for any research-flavoured task.

## Current-State-Only Doctrine — Committed Docs AND Code Comments

Every committed Markdown doc (`README.md`, `CLAUDE.md`, anything under `docs/`) AND every code comment (`//` / `/* … */` in `src/**`, plus shell/JS script comments) MUST describe **only the latest state** of the system. The sole out-of-scope surface is operator working-planning notes under `~/.claude/plans/*.md` (machine-local, not committed) — those are deliberately *temporal* artefacts that track open follow-ups and dated landings as a tracker for the operator. The current-state-only doctrine kicks in when content graduates from a plan into any committed surface. Forbidden in prose AND in comments (in the in-scope surfaces above):

1. **Historical migration language** — "retired in PR-X", "previously lived at", "moved in commit Y", "formerly known as", "was X until PR-Y", "renamed from", "replaces the legacy …", "post-cutover".
2. **PR-landings tables, "## Deferred work" stanzas for already-landed work, "## Timeline" / "## Changes" tables** in docs.
3. **Audit-finding codenames** — internal review/task-tracker tags like `(H1)`, `F5e closure`, `Task #23`, `closes Finding #4`. No one outside the review cares — the resulting design is what matters.
4. **Delta annotations** — "+6 tests since last week", "(was X pre-refactor)", "(name preserved for grep)". Keep the current value; drop the "was X, now Y" history.
5. **Postmortem narratives in comments** — `// pre-fix this was wrong because of <incident>; now it's right`. The current code is right; that's all the comment needs to convey. If a non-obvious WHY needs to stay, write it as a present-tense rationale ("Use `floor + 1` rather than `ceil` because …") without anchoring to the date or change that introduced it.

### What IS allowed

- A one- or two-sentence summary of major architectural shape at the TOP of a doc when it materially helps a fresh reader build a mental model. Anything longer belongs in `git log`.
- Active deferrals / `TODO` markers for genuinely-pending future work.
- "Why we chose X over Y" stanzas where Y is a real alternative considered (NOT "Y was the previous impl that we ripped out").
- Current schema/version pins, current test counts, `file:line` refs.
- Load-bearing literal values — e.g. a stored field's exact string stays because it's the actual byte sequence in the file; an upstream library's official name that contains "legacy" stays.

### Markdown paragraph formatting — no hard wrap

Prose paragraphs in any Markdown file (`README.md`, `CLAUDE.md`, `docs/`, etc.) MUST be a single source line per paragraph. Do NOT hard-wrap sentences at 80 cols or any other column. The Markdown renderer reflows soft-wrapped text for the reader; the source authoring convention is one line per paragraph so search / grep / diff stay sentence-aligned and edits don't have to re-wrap.

Exceptions (preserved verbatim, not unwrapped):
- Fenced code blocks (```` ``` ````/`~~~`).
- Tables (lines starting with `|`).
- Headings, blockquotes (`> ...`), HTML.
- List items: each item is one line. Indented continuation lines belong to the preceding item; keep continuation on the SAME line, not wrapped underneath.
- YAML front-matter (between two `---` lines at the start of a file).

### Methodology references — cite what you use

When a committed doc relies on a published methodology, dataset, or algorithm actually used in the code (e.g. the Nutri-Score 2023 algorithm, the Atkinson et al. glycemic-index tables, USDA FoodData Central), record the full citation in a `## References` section at the bottom of that doc — one bullet per work: **bold authors**, year, *italic title*, source, DOI/URL if available, sorted newest-first. Inline mentions and code comments use a short author-year tag only ("Atkinson 2021", "Nutri-Score 2023"), never the full bibliographic detail. Cite only methodologies actually used in code today; remove a reference when its last code use goes away.

## After Every Change Round

After each set of code changes, work through these steps in order — skip a step only when the change demonstrably doesn't affect that artifact:

1. **Update MEMORY.md** — reflect only architecture/config/strategy changes worth persisting across sessions.
2. **Run the `code-review` skill** — review all changes before committing. Invoke the actual `code-review` skill as a standalone Skill invocation; a multi-agent Workflow may *complement* it (parallel adversarial coverage) but never *substitute* for it.
3. **Validate MEMORY.md** — verify any claims affected by the change are still accurate (field counts, file lists, defaults, names). Fix stale entries.
4. **Git commit + push** — stage and commit all changes, then push. Commit and push immediately after verifying the build passes; do not wait to be asked.
5. **Prune the tasklist** — delete (set status `deleted`) every `completed` task from the in-session TaskCreate tracker so it shows only open / in-progress work. The done-work record lives in MEMORY.md + git history, not the live tracker.
6. **Clean up temporary worktrees** — if the change used an isolated `git worktree`, remove it once the commit is pushed: confirm it's clean (`git -C <wt> status --porcelain` empty) as a SEPARATE step, then `git worktree remove <wt>`. If it's DIRTY, STOP and surface — never `git worktree remove --force` away uncommitted work.

## Scripts & Progress

Scripts must show real-time visual feedback in every run scenario. Never let the user think a script is hanging:

- Print what's about to happen before every long operation.
- Stream progress for long tasks (downloads, dataset pruning, batch imports) rather than going silent until the end; flush output so it isn't block-buffered when piped.
- Separate human-readable status messages (stderr) from machine-readable output (stdout) so a script stays pipeable.
- Test output visibility both interactively and when piped.
