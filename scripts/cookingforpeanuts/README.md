# Cooking for Peanuts import

Imports the recipes of Nisha Melvani's site Cooking for Peanuts (`https://cookingforpeanuts.com`) into the list `Nisha Melvani`, built through the same authoring engine and house rules as the kifli, Medical Medium, Monash and Desiree Nielsen imports (`scripts/kifli/README.md`, `scripts/medicalmedium/README.md`, `scripts/monash/README.md`, `scripts/desireerd/README.md`). Intermediate data lives under `scripts/data-raw/cookingforpeanuts/` (git-ignored): `index.json`, `raw/<slug>.json` from the fetcher, `classes.json` from the classifier, `en/<id>.json` rewrites.

## Permission

The site's terms forbid republishing its content and automated access to it. This import rests on written permission from Nisha Melvani, held by the archive owner, dated 2026-12-25. Its scope: her recipes may be kept in this archive, deployed publicly with credit to her and a link back to each post, and Claude may do the copying by opening her recipe pages one at a time in a single polite pass. Nothing behind a login, a paywall or a member area is fetched. The fetcher keeps to those limits: one request at a time, at least 1.5 s apart, a User-Agent that names this client (`recipe-archive-importer/1.0`), and it stops the whole run on a 401 / 403 / 429 / 503 answer or a bot challenge rather than retrying around it. Any wider use (another pass, other content, a different publication) needs her permission again.

Within that permission an import still keeps only the facts of a recipe (its ingredients, quantities, servings and timings) and writes everything else fresh: the description and every method step are rewritten in our own words, never copied or closely paraphrased, and the source's health claims are left out. Her notes become the method's last steps, rewritten the same way. Photos are not copied: the recipe links the source image through `imageUrl`, `source.url` always points back to the post, and every recipe names Nisha Melvani as its `author`.

## Pipeline

1. **Index**: `node scripts/cookingforpeanuts/fetch.mjs --list` checks `robots.txt` (it stops when the post paths are disallowed, or when a group names ClaudeBot / anthropic-ai or this client), reads the Yoast `sitemap_index.xml` for its post sitemaps and writes `index.json` (`[{ slug, lastmod }]`). Pages and category archives are not indexed.
2. **Fetch**: `node scripts/cookingforpeanuts/fetch.mjs --all` (or `<slug,slug,...>`, `--force` to refetch) parses each post into `raw/<slug>.json`: post title, `og:image`, publish date, and `recipes[]`, one per WP Recipe Maker card in page order: its WPRM id, the schema.org Recipe JSON-LD that describes that card (name, description, image, yield, prep / cook / total minutes, course, cuisine, keywords; matched by the WPRM id in its step URLs), and the card's HTML (ingredient lines `{ text, amount, unit, name, notes }` and method steps in their groups, each step running to the next step or group heading so a step that holds a sub-list or a second paragraph keeps all its text, servings, card times, notes, the nutrition label). The WordPress REST API (`/wp-json/`, disallowed in robots.txt) is never used.
3. **Classify**: `node scripts/cookingforpeanuts/classify.mjs` writes `classes.json`, one entry per recipe card, `{ id, title, class, wprmId, lines, meatLines, dog, duplicateOf, imported, reason }` with `class` one of `recipe`, `duplicate` (the same WPRM card embedded in another post: only its own post, the one whose JSON-LD describes it, is imported), `meat-main` (not imported) or `no-recipe` (an article or guide without a card, or a card with no ingredients or method). Meat is read with the house rules' own lexicon (`src/core/houseRules.ts` `meatWord`); her plant analogues named after meat ("vegan beef", "tofu bacon", "vegan crab cakes") are not meat. `dog` marks a dog treat.
4. **Rewrite** each importable card into `en/<id>.json` (format below), applying the ingredient rules. The id is the post slug; a post holding several cards gives its second and later cards `<slug>--2`, `<slug>--3`, …, whose `source.url` carries `#recipe-<n>`. A card already in the archive from this source, or the same dish on two posts (a "best of" post repeating a recipe under a new card), is rewritten once, from the recipe's own post.
5. **Check / write / rescore**: as for kifli (`build.mjs --check`, `--write`, then `rescore-recipes.mjs`, `validate-recipes.mjs`, `score-diff.mjs`). `--check` prints our kcal per serving against the card's nutrition label (rescaled to the rewrite's servings). `--write` skips ids already imported and the recipes the owner removed, listed in `excluded-ids.json` (value: `removed: <reason>`); a slug taken by another recipe gets a `-nisha` suffix.

## `en/<id>.json`

Same shape as the Desiree Nielsen and Monash rewrites, with `id` the file name and the source line kept as `orig`:

```json
{
  "id": "vegan-sour-cream",
  "title": "Vegan Sour Cream",
  "description": "One or two sentences, written fresh.",
  "cuisine": "American",
  "course": "Condiment",
  "servings": 5,
  "nutriCategory": "general",
  "ingredients": [
    { "orig": "1 cup raw cashews soaked in boiling water …", "en": "140 g cashews, raw", "fdcId": 170162, "cooking": "raw" }
  ],
  "steps": ["One method step per entry, in our own words; her notes come last, rewritten the same way."]
}
```

`prepMin` / `cookMin` are optional: the build takes the card's minutes when the rewrite leaves them out. `dog: true` adds the recipe to the `For Dogs` list. Ingredient override fields (`food`, `fdcId`, `grams`, `forceGrams`, `cooking`, `exclude`, `proxyOk`, `eatenFraction`, `group`) work as in the kifli README.

## Ingredient rules

The kifli ingredient rules apply unchanged (`scripts/kifli/README.md` § Ingredient rules), including the house-rule swaps (dairy milk → unsweetened oat milk while a named plant milk stays, unsweetened; butter and coconut oil → olive oil, cream → plant-based cream, sugar and maple syrup → honey, refined grains → whole grain) and the salt rule (`src/core/saltFree.ts`: seasoning salt is dropped, salt that does a cooking job such as a brine, a draw-out, a crust, a rim or a pickle stays, and black salt / kala namak stays). Points specific to this source:

- **Weights**: the cards give US cups, spoons and ounces only. Spices stay in tsp/tbsp/pinch, juices in ml, olive oil in tablespoons; liquids stay in ml or spoons and are weighed by the engine. A solid given in cups is written in grams (USDA household weights); ounces become grams (a 15 oz can is 425 g).
- **Servings** are never changed from the source; a range takes the lower end.
- **Course**: a salad is `Main Course` (or `Side Dish` / `Appetizer` by size); there is no Salad or Breakfast course, so a sweet breakfast (pancakes, waffles, sweet porridge) is `Dessert` and a savoury one `Main Course`; a small plate or tapa is `Appetizer`; every dip is `Sauce`.
- **Grain portions**: the 80 g dry pasta / grain per serving rule applies only when the grain or pasta is the base of the dish (the gate decides this with `grainIsBase`).
- **Canned and cooked staples** ("1 can chickpeas", "2 cups cooked quinoa") are written as the source gives them; the build converts them to the dry record and prepends the soak / cook step, so the rewrite's method starts from the cooked staple.
- **"Or" alternatives and "of your choice" lines** keep the first-named ingredient; a plant milk of choice is unsweetened soy milk when she names soy first, else unsweetened oat milk.
- **Her own sub-recipes** (a sauce or dressing linked to another post) stay as one line when the card lists them that way; the linked post is imported as its own recipe.
- **Matches to watch**: "raw cashews" otherwise matches a cashew drink, so it is pinned to cashews `170162`; check every NOMATCH and every odd match in the `--check` report and pin the record by `fdcId`.
- **Dog treats** are imported with `dog: true`, faithfully: no human house-rule swap that could make them unsafe for dogs, and never onion, garlic, xylitol, chocolate, grapes, raisins, macadamia or added salt.
