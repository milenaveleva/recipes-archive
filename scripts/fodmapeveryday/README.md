# FODMAP Everyday import

Imports the recipes of FODMAP Everyday (`https://www.fodmapeveryday.com/recipes/`) into the list `FODMAP Everyday`, built through the same authoring engine and house rules as the kifli, Medical Medium, Monash and Desiree Nielsen imports (`scripts/kifli/README.md`, `scripts/medicalmedium/README.md`, `scripts/monash/README.md`, `scripts/desireerd/README.md`). Intermediate data lives under `scripts/data-raw/fodmapeveryday/` (git-ignored): `index.json`, `raw/<slug>.json` from the fetcher, `classes.json` from the classifier, `en/<id>.json` rewrites.

## Permission

FODMAP Everyday's Terms of Use (§4) forbid automated or AI access to the site, and copying its content, without written consent. The archive holds that consent: written consent from FODMAP Everyday, held by the archive owner, given on 2026-12-25. Its scope:

- Their recipes may be kept in the archive, which deploys publicly, credited "FODMAP Everyday" with a link back to the recipe page on every recipe (`source.name`, `source.url`); photos are only hotlinked (`imageUrl`), never copied.
- Claude may do the importing: one page at a time, slowly (the owner's condition: at least 10 s between requests plus a random jitter, or robots.txt's Crawl-delay when longer, User-Agent `recipe-archive-importer/1.0`), and nothing behind a login, membership or paywall.

The fetcher stops on a 401 / 403 or a bot-protection challenge and never works around one. A 429 or 503 pauses it for the response's Retry-After (15 minutes when there is none), after which it resumes once at 20 s or more between requests; a second 429 / 503 stops it for good. The index lists 1,039 pages; 1,034 are fetched. The five not fetched are meat mains by title (pork nachos, short ribs, pulled pork, pot roast, chicken wings) whose requests failed on a network error and were not retried. The site has not answered 429 to the slow pace. A page whose card is replaced by a login or membership prompt is recorded as `gated` and never imported. Any other use of their content needs the owner to confirm it falls inside this consent first.

The import still keeps only the facts of a recipe (its ingredients, quantities, servings and timings) and writes everything else fresh: the description and every method step are written in our own words, never copied or closely paraphrased, and the source's health claims are left out. The source's FODMAP notes (serving-size guidance, "If you can tolerate" options, certification text) are not imported: the archive's FODMAP dial is its own estimate. Tips become the method's last steps only when rewritten the same way.

## Pipeline

1. **Index**: `node scripts/fodmapeveryday/fetch.mjs --list` checks `robots.txt` (it stops when `/recipes/` is disallowed, or when a group names ClaudeBot / anthropic-ai), reads `sitemap_index.xml` for the recipe sitemaps (`recipe-sitemap.xml`, `recipe-sitemap2.xml`) and writes `index.json` (`[{ slug, lastmod }]`, one entry per `/recipes/<slug>/` page).
2. **Fetch**: `node scripts/fodmapeveryday/fetch.mjs --all` (or `<slug,slug,...>`, `--force` to refetch) parses each page into `raw/<slug>.json`: page title, `og:image`, publish date, and `recipes[]`, one per WP Recipe Maker card, from the schema.org Recipe JSON-LD (name, description, image, yield, prep / cook / total minutes, course, cuisine, keywords, nutrition) and the card's HTML (ingredient lines `{ text, amount, unit, name, notes }` and method steps in their groups, servings, notes with their sub-headings as `# Tips`, `# FODMAP Information`, …). One request at a time, at least 10 s apart plus up to 3 s of jitter (longer when robots.txt sets a Crawl-delay); pages already in `raw/` are skipped.
3. **Classify**: `node scripts/fodmapeveryday/classify.mjs` writes `classes.json`, one entry per recipe card, `{ id, title, class, lines, meatLines, course, dog, imported, existing, reason }` with `class` one of `pescatarian`, `optional-meat` (meat only as a stock, fat, optional or garnish line, or as an alternative to a first-named non-meat ingredient), `meat-main` (not imported: land-animal meat is out of the archive), `no-recipe` (no card, or no lines or method) or `gated`. Meat is read with the house rules' own lexicon (`src/core/houseRules.ts` `meatWord`); plant analogues named after meat ("vegan bacon") are not meat. `dog` marks a dog treat or pet-food recipe.
4. **Rewrite** each importable card into `en/<id>.json` (format below), applying the ingredient rules. The id is the page slug; a page holding several cards gives its second and later cards `<slug>--2`, `<slug>--3`, …, whose `source.url` carries `#recipe-<n>`.
5. **Check / write / rescore**: as for kifli (`build.mjs --check`, `--write`, then `rescore-recipes.mjs`, `validate-recipes.mjs`, `score-diff.mjs`). `--check` prints our kcal per serving against the card's (rescaled to the rewrite's servings). `--write` skips ids already imported and the recipes the owner removed, listed in `excluded-ids.json` (value: `removed: <reason>`); a slug taken by another recipe gets a `-fodmap-everyday` suffix.

## `en/<id>.json`

Same shape as the Monash and Desiree Nielsen rewrites, with `id` the file name and the source line kept as `orig`:

```json
{
  "id": "pan-seared-scallops",
  "title": "Pan-Seared Scallops",
  "description": "One or two sentences, written fresh.",
  "cuisine": "American",
  "course": "Main Course",
  "servings": 2,
  "nutriCategory": "general",
  "ingredients": [
    { "orig": "1 pound (455 g) large dry pack sea scallops", "en": "455 g sea scallops", "cooking": "fried" }
  ],
  "steps": ["One method step per entry, in our own words."],
  "tips": ["Optional; rendered as the method's last steps."]
}
```

`prepMin` / `cookMin` are optional: the build takes the card's minutes when the rewrite leaves them out. `"dog": true` lists the recipe under `For Dogs` as well. Ingredient override fields (`food`, `fdcId`, `grams`, `forceGrams`, `cooking`, `exclude`, `proxyOk`, `eatenFraction`, `group`) work as in the kifli README.

## Ingredient rules

The kifli ingredient rules apply unchanged (`scripts/kifli/README.md` § Ingredient rules), including the house-rule swaps (dairy milk → unsweetened oat milk, butter → olive oil, cream → plant-based cream, sugar and maple syrup → honey, refined grains → whole grain, wine → broth). Points specific to this source:

- **Weights**: the cards give US measures with the metric amount in brackets ("1 pound (455 g)", "1/2 cup (120 ml)"); the rewrite uses the bracketed metric amount. Spices stay in tsp/tbsp/pinch, juices in ml, olive oil in tablespoons; liquids stay in ml or spoons and are weighed by the engine.
- **Salt**: seasoning salt is dropped on import and salt that does a cooking job (a brine, drawing water out of vegetables, a salt crust or rim, pickling) stays, both by `src/core/saltFree.ts` through `normalizeRecipe`; black salt (kala namak) stays.
- **Servings** are never changed from the source; a range takes the lower end. A whole cake, tray bake or batch the card gives as 1 gets a sensible slice count; a dressing, sauce or spice blend given as one batch is counted in 2-tbsp servings.
- **Course**: the archive's courses (`Main Course`, `Side Dish`, `Soup`, `Dessert`, `Snack`, `Appetizer`, `Bread`, `Sauce`, `Condiment`, `Drink`); there is no Salad or Breakfast course. A light salad (vegetable, tomato, fruit, leafy, cheese-only) is `Appetizer`, a hearty one (grain, bean, pasta, potato, fish, egg) `Main Course`, a side salad or slaw `Side Dish`; a sweet breakfast (pancakes, waffles, French toast, porridge, granola, muffins) or sweet snack is `Dessert`, a savoury breakfast `Main Course`; every dip (hummus, guacamole, salsa) is `Sauce`; small plates and tapas are `Appetizer`; chillis and stews are `Soup`.
- **Grain portions**: the 80 g dry pasta / grain per serving rule applies only when the grain or pasta is the base of the dish (the gate decides this with `grainIsBase`).
- **Canned and cooked staples** ("1 can chickpeas", "2 cups cooked rice") are written as the source gives them; the build converts them to the dry record and prepends the soak / cook step, so the rewrite's method starts from the cooked staple.
- **Meat**: `meat-main` cards are not imported. Chicken or beef stock becomes vegetable stock, an optional meat line (one with no amount, such as a "pepperoni" topping, or one in an "Optional add-ins" group) is dropped, and a meat alternative keeps the first-named non-meat ingredient. The bacon in the clam and fish chowders, the wedge salad and the potato skins is dropped too (`BACON_DROPPED` in `classify.mjs`). Fish, seafood, fish sauce and anchovies stay. Beef and pork cuts the house lexicon does not name (chuck, rib eye, hanger or skirt steak, baby-back ribs, rib roast, …) are read as meat by the classifier; the rewrite still checks each card, since a steak offered in two cuts or a chicken stock can slip past it.
- **Alcohol**: wine, beer and spirits follow the house rules; where the build's broth swap would spoil a sweet dish, the rewrite uses a fitting liquid instead (coffee in a stout cake, orange juice in chocolate pecan balls or a fruitcake soak, sparkling grape juice in a sparkling-wine jelly) or leaves the splash out, and the title loses the drink's name. A recipe that is only a liqueur or a cocktail whose point is the alcohol, or whose texture depends on an excluded fat or on dairy milk (coconut-oil chocolate shell, Italian, Swiss and French meringue buttercreams, a cow's-milk ricotta), is not imported; nor is a sourdough starter. A recipe the house swaps break is not imported either: olive oil cannot stand in for solid butter in a frosting or buttercream, shortbread, toffee or a rolled pastry crust (a crumb crust bound with melted butter is fine), and honey cannot stand in for sugar that has to set or caramelise (meringue, pavlova, brittle, toffee, caramel, fudge); the owner-removed ones are listed in `excluded-ids.json`. Vegan and plant-based butter is swapped to olive oil like butter.
- **Sub-recipes** ("1 batch All-Butter Pie Crust"): written out as their own lines in a group, at the share used, from the sub-recipe's raw page when it was fetched, otherwise as a plain standard version.
- **Low-FODMAP products**: "lactose-free" milk products are the plain product under the house rules (lactose-free milk → unsweetened oat milk, lactose-free cream → plant-based cream, lactose-free yogurt → plain yogurt); "gluten-free" flour blends are brown rice flour, gluten-free pasta and bread are the whole-grain ones. Branded FODMAP products (FODY sauces, low-FODMAP stock) are the plain sauce or vegetable stock.
- **Garlic-infused oil** is written as `garlic-infused olive oil` in tablespoons; it scores as olive oil. Their own recipe for it is imported as a condiment.
- **Dog recipes** (`dog` in classes.json) are imported with `"dog": true`, described as a treat for dogs, and keep the source's dog-safe ingredients: no onion, garlic, xylitol, chocolate, grapes or raisins, macadamia, or added salt, and no human house-rule swap that would make them unsafe for dogs.
- **Duplicates**: a card that repeats a recipe already in the archive (the same lines at the same proportions, from this source or another import, such as a one-bowl version of a cookie already imported, or a second identical card on a page) gets no rewrite; the build's `DUPLICATE_RECIPE` warnings on the rest are near-twins kept on purpose.
