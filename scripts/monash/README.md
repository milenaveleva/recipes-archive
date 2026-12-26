# Monash FODMAP import

Imports recipes from the Monash FODMAP recipe collection (`https://www.monashfodmap.com/recipe/`) into the list `Monash FODMAP`, built through the same authoring engine and house rules as the kifli and Medical Medium imports (`scripts/kifli/README.md`, `scripts/medicalmedium/README.md`). Intermediate data lives under `scripts/data-raw/monash/` (git-ignored): `index.json`, `raw/<id>.json` from the fetcher, `classes.json` from the classifier, `en/<id>.json` rewrites.

The source pages are copyrighted, and the archive deploys publicly, so an import keeps only the facts of a recipe (its ingredients, quantities, servings and timings) and writes everything else fresh: the description and every method step are rewritten in our own words, never copied or closely paraphrased, and the source's health claims are left out. Hints become tips only when rewritten the same way. Photos are not copied: the recipe links the source image through `imageUrl`, and `source.url` always points back to the page.

## Pipeline

1. **Index**: `node scripts/monash/fetch.mjs --list` reads `sitemap.xml` for the `/recipe/<segment>/` pages, then walks the recipe listing once per category (Breakfast, Desserts, Mains, Sides, Snacks, Vegetarian & Vegan, Certified) and writes `index.json` (`[{ slug, path, lastmod, categories }]`). The id `slug` is the URL segment decoded and folded to ASCII (`kartoffelkn%C3%B6del-…` → `kartoffelknodel-…`); `path` keeps the segment for the URL.
2. **Fetch**: `node scripts/monash/fetch.mjs --all` (or `<id,id,...>`, `--force` to refetch) parses each page into `raw/<id>.json`: title, JSON-LD description, image URL (`og:image`, 720×400; `imageOriginal` is the full-size photo), `serves` / `servings`, `prep` / `cook` texts and `prepMin` / `cookMin`, intro paragraphs, `ingredients` (groups of `{ text, grams, metric, imperial }`: `text` is the line with its metric quantity, `grams` the source's metric weight or null), `steps`, `hints`, the per-serve `nutrition` table (`energyKcal`, `energyKj`, `protein`, …) and the categories (`certified` when one is "Certified"). One request at a time, at least 1.5 s apart.
3. **Classify**: `node scripts/monash/classify.mjs` writes `classes.json`, per page `{ id, title, class, lines, noGrams, meatLines, categories, imported, existing, reason }` with `class` one of `pescatarian`, `optional-meat` (meat only as a stock, fat, optional or garnish line, or as an alternative to a first-named non-meat ingredient), `meat-main` (not imported) or `no-recipe` (an index page). Meat is read with the house rules' own lexicon (`src/core/houseRules.ts` `meatWord`).
4. **Rewrite** each importable page into `en/<id>.json` (format below), applying the ingredient rules.
5. **Check / write / rescore**: as for kifli (`build.mjs --check`, `--write`, then `rescore-recipes.mjs`, `validate-recipes.mjs`, `score-diff.mjs`). `--check` prints our kcal per serving against the source's (`nutrition.energyKcal`, rescaled to the rewrite's servings). `--write` skips ids already imported and the recipes the owner removed, listed in `excluded-ids.json` (value: `removed: <reason>`); a slug taken by another recipe gets a `-monash` suffix.

## `en/<id>.json`

Same shape as the Medical Medium `en/<slug>.json`, with `id` the file name and the source line kept as `orig`:

```json
{
  "id": "overnight-oats",
  "title": "Overnight Oats",
  "description": "One or two sentences, written fresh.",
  "cuisine": "Australian",
  "course": "Main Course",
  "servings": 2,
  "ingredients": [
    { "orig": "1 cup rolled (traditional) oats", "en": "83 g rolled oats", "cooking": "raw" }
  ],
  "steps": ["One method step per entry, in our own words."],
  "tips": ["Optional; rendered as a ## Tips list."]
}
```

`prepMin` / `cookMin` are optional: the build takes the source page's minutes when the rewrite leaves them out. Ingredient override fields (`food`, `fdcId`, `grams`, `forceGrams`, `cooking`, `exclude`, `proxyOk`, `eatenFraction`, `group`) work as in the kifli README.

## Ingredient rules

The kifli ingredient rules apply unchanged (`scripts/kifli/README.md` § Ingredient rules), including the house-rule swaps (milk → oat milk, butter → olive oil, cream → plant-based cream, refined grains → whole grain). Points specific to this source:

- **Weights**: use the source's metric grams (`grams` in the raw line): write mass lines in grams, and give a spoon or count line the engine cannot weigh (miso, rice vinegar) the source's weight as `grams`. Volume lines of liquids stay in ml or spoons and are weighed by the engine. The source is Australian, so its tablespoon is the 20 ml Australian tablespoon (four 5 ml teaspoons; the source's own weights show it, e.g. 1 tbsp lime juice = 20 g) and its cup is 250 ml: keep a source tablespoon as `tbsp` in the `en` line and `build.mjs` stores it as the `AU tbsp` unit, weighed at 20 ml and shown as teaspoons (source.mjs `SPOON`; only a line whose `orig` is itself in tablespoons, so a tablespoon chosen for a cup, teaspoons or a weight stays the US 15 ml tablespoon). Convert a source cup to ml at 250 ml. Spices stay in tsp/tbsp/pinch, juices in ml, olive oil in tablespoons. Recipes do not season with salt (`src/core/saltFree.ts`): "salt and pepper" to taste becomes one line, `black pepper, to taste` (`fdcId: 170931`, `grams: 0.5`), and a salt line stays only when the salt does a cooking job (a brine, a cure, salt that draws water out).
- **Servings** are never changed from the source; a "6-8" range takes the lower end. The one exception is a whole cake, tray bake or batch the source gives as 1 serve: it gets a sensible slice count.
- **Course**: a salad is `Main Course` (or `Side Dish` / `Appetizer` by size); there is no Salad or Breakfast course, so a sweet breakfast (pancakes, waffles, sweet porridge) is `Dessert` and a savoury one `Main Course`; a small plate or tapa is `Appetizer`; every dip is `Sauce`.
- **Grain portions**: the 80 g dry pasta / grain per serving rule applies only when the grain or pasta is the base of the dish (the gate decides this with `grainIsBase`).
- **Canned and cooked staples** ("canned chickpeas 400 g", "rice noodles, cooked") are written as the source gives them; the build converts them to the dry record and prepends the soak / cook step, so the rewrite's method starts from the cooked staple and never adds its own cook-from-dry step.
- **Meat**: `meat-main` pages are not imported. Chicken or beef stock becomes vegetable stock on every page (the gate allows meat stock, so the rewrite swaps it), an optional meat line is dropped, and a meat alternative ("tofu (or chicken)") keeps the first-named ingredient. Fish, seafood, fish sauce and anchovies stay.
- **"Of your choice" lines** ("milk of your choice", "low FODMAP fruit e.g. banana, kiwi") name one concrete ingredient the source suggests, at the source's weight; milk is unsweetened oat milk.
- **Free-from notes** ("lactose free if required", "gluten free") are dropped from the line and the dish uses the plain ingredient under the house rules: gluten-free pasta, bread or gnocchi are the ordinary ones (refined grains → whole grain), and a gluten-free plain flour blend (rice, potato and tapioca) is brown rice flour.
- **Garlic-infused oil** is written as `garlic-infused olive oil` in tablespoons; it scores as olive oil.
- **Sugars and syrups stay as written**: a Monash recipe is low FODMAP, so it keeps its sugar, maple syrup, golden syrup, rice malt syrup and molasses (`isLowFodmapRecipe`; honey, the house sweetener elsewhere, is high in excess fructose). A dry sugar is written in the source's metric grams (`100 g brown sugar`), a spoon line keeps its spoons, and the method names the sweetener the source names.
