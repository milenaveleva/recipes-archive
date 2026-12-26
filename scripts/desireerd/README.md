# Desiree Nielsen RD import

Imports the low-FODMAP recipes of Desiree Nielsen RD (`https://desireerd.com`, the "Low FODMAP Recipes" category `/category/special-diets/low-fodmap-recipes/`) into the list `Desiree Nielsen`, built through the same authoring engine and house rules as the kifli, Medical Medium and Monash imports (`scripts/kifli/README.md`, `scripts/medicalmedium/README.md`, `scripts/monash/README.md`). Intermediate data lives under `scripts/data-raw/desireerd/` (git-ignored): `index.json`, `raw/<slug>.json` from the fetcher, `classes.json` from the classifier, `en/<id>.json` rewrites.

The source pages are copyrighted (footer ©; the site has no terms page), and the archive deploys publicly, so an import keeps only the facts of a recipe (its ingredients, quantities, servings and timings) and writes everything else fresh: the description and every method step are rewritten in our own words, never copied or closely paraphrased, and the source's health claims are left out. Notes become tips only when rewritten the same way. Photos are not copied: the recipe links the source image through `imageUrl`, and `source.url` always points back to the post.

## Pipeline

1. **Index**: `node scripts/desireerd/fetch.mjs --list` checks `robots.txt` (it stops when the post or category paths are disallowed, or when a group names ClaudeBot / anthropic-ai), reads `post-sitemap.xml` for the posts' `lastmod`, walks the category listing (`page/<n>/`) and writes `index.json` (`[{ slug, lastmod, via }]`, `via` = `category`).
2. **Fetch**: `node scripts/desireerd/fetch.mjs --all` (or `<slug,slug,...>`, `--force` to refetch) parses each post into `raw/<slug>.json`: post title, `og:image`, publish date, and `recipes[]`, one per WP Recipe Maker card, from the schema.org Recipe JSON-LD (name, description, image, yield, prep / cook / total minutes, course, cuisine, keywords, nutrition) and the card's HTML (ingredient lines `{ text, amount, unit, name, notes }` and method steps in their groups, servings, notes). A roundup (no card, or a listicle title such as "18+ Vegan Low FODMAP Dessert Recipes") is marked `roundup: true` and keeps `links`, the desireerd.com posts its body links to; `--all` adds those posts to `index.json` (`via` = `roundup:<slug>`) and fetches them too, one level deep, since a roundup's links are her low-FODMAP picks. Links to other sites are ignored. One request at a time, at least 1.5 s apart, with a plain browser User-Agent; the WordPress REST API (`/wp-json/`, disallowed in robots.txt) is never used.
3. **Classify**: `node scripts/desireerd/classify.mjs` writes `classes.json`, one entry per recipe card, `{ id, title, class, lines, meatLines, via, roundup, imported, existing, reason }` with `class` one of `pescatarian`, `optional-meat`, `meat-main` (not imported) or `no-recipe` (an article, or a roundup without a card of its own). Meat is read with the house rules' own lexicon (`src/core/houseRules.ts` `meatWord`); plant analogues named after meat ("tempeh bacon", "Beyond Meat", "vegan buffalo chicken dip") are not meat.
4. **Rewrite** each importable card into `en/<id>.json` (format below), applying the ingredient rules. The id is the post slug; a post holding several cards gives its second and later cards `<slug>--2`, `<slug>--3`, …, whose `source.url` carries `#recipe-<n>`. When two posts carry the same recipe (a roundup repeating a card, or a redirect such as `vegan-low-fodmap-dinners` → `25-nutritious-low-fodmap-recipes`), only one is rewritten: the self-contained low-FODMAP version (`25-nutritious-low-fodmap-recipes` for the cobb salad, not `vegan-cobb-salad-with-tempeh-bacon`, whose dressing has garlic and whose tempeh is a separate batch), else the recipe's own post (`coconut-lime-cilantro-paletas-…`, not `12-low-fodmap-desserts`).
5. **Check / write / rescore**: as for kifli (`build.mjs --check`, `--write`, then `rescore-recipes.mjs`, `validate-recipes.mjs`, `score-diff.mjs`). `--check` prints our kcal per serving against the card's when the card states nutrition (rescaled to the rewrite's servings). `--write` skips ids already imported and the recipes the owner removed, listed in `excluded-ids.json` (value: `removed: <reason>`); a slug taken by another recipe gets a `-desiree` suffix.

## `en/<id>.json`

Same shape as the Monash and Medical Medium rewrites, with `id` the file name and the source line kept as `orig`:

```json
{
  "id": "vegan-low-fodmap-peanut-butter-cookies",
  "title": "Peanut Butter Cookies",
  "description": "One or two sentences, written fresh.",
  "cuisine": "American",
  "course": "Dessert",
  "servings": 18,
  "nutriCategory": "general",
  "ingredients": [
    { "orig": "1 cup creamy natural peanut butter", "en": "1 cup natural peanut butter", "fdcId": 2758989, "grams": 258, "cooking": "baked" }
  ],
  "steps": ["One method step per entry, in our own words."],
  "tips": ["Optional; rendered as a ## Tips list."]
}
```

`prepMin` / `cookMin` are optional: the build takes the card's minutes when the rewrite leaves them out. Ingredient override fields (`food`, `fdcId`, `grams`, `forceGrams`, `cooking`, `exclude`, `proxyOk`, `eatenFraction`, `group`) work as in the kifli README.

## Ingredient rules

The kifli ingredient rules apply unchanged (`scripts/kifli/README.md` § Ingredient rules), including the house-rule swaps (dairy milk → unsweetened oat milk while a named plant milk stays, unsweetened; butter and coconut oil → olive oil, cream → plant-based cream, refined grains → whole grain); her recipes come from her low-FODMAP category, so their sugars and syrups stay as written (`isLowFodmapRecipe`). Points specific to this source:

- **Weights**: the cards give US cups, spoons and ounces only. Spices and salt stay in tsp/tbsp/pinch, juices in ml, olive oil in tablespoons; liquids stay in ml or spoons and are weighed by the engine. A solid given in cups is written in grams (USDA household weights), or keeps its cup line with the weight as `grams` when the cup reads better; ounces become grams (a 14 oz / 398 ml can is 400 g).
- **Servings** are never changed from the source; a range takes the lower end. A whole cake, tray bake or batch the card gives as 1 gets a sensible slice count; a dressing, sauce or spice blend given as one batch is counted in 2-tbsp servings.
- **Course**: a salad is `Main Course` (or `Side Dish` / `Appetizer` by size); there is no Salad or Breakfast course, so a sweet breakfast (pancakes, waffles, sweet porridge) is `Dessert` and a savoury one `Main Course`; a small plate or tapa is `Appetizer`; every dip is `Sauce`.
- **Grain portions**: the 80 g dry pasta / grain per serving rule applies only when the grain or pasta is the base of the dish (the gate decides this with `grainIsBase`).
- **Canned and cooked staples** ("1 can chickpeas", "2 cups cooked quinoa") are written as the source gives them; the build converts them to the dry record and prepends the soak / cook step, so the rewrite's method starts from the cooked staple.
- **Low-FODMAP alternatives**: where the card offers a regular and a low-FODMAP option, the rewrite keeps the low-FODMAP one (garlic-infused oil for garlic, spring onion greens for onion, firm tofu, canned and rinsed pulses).
- **"Of your choice" lines** name one concrete ingredient the source suggests; milk is unsweetened oat milk.
- **Garlic-infused oil** is written as `garlic-infused olive oil` in tablespoons; it scores as olive oil.
- **Pinned records** where the matcher misfires: spring onion greens → `170005`; natural peanut butter → `2758989`; lemon or lime zest → orange peel `169103` with `proxyOk`; vanilla bean → vanilla; plant-based cream, coconut-free whipping or cashew cream lines → `82011214`; cacao powder → cocoa `169593`.
