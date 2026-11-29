# Samsung Food import

Imports the owner's own recipes from her public Samsung Food collections (the "{Favs}", "{To try}" and "{Trying rn}" collections and her Blueprint collection `https://s.samsungfood.com/UTLUj`) as ordinary recipes in no list, built through the same authoring engine and house rules as the kifli import (`scripts/kifli/README.md`). Intermediate data lives under `scripts/data-raw/samsungfood/` (git-ignored): `raw/<id>.json`, each recipe page's schema.org Recipe JSON-LD, and `en/<id>.json` rewrites. The id is the hex Samsung Food recipe id of `https://app.samsungfood.com/recipes/<id>`, which becomes the recipe's `source.url`.

The collection page is a script-rendered app, so its recipe ids are read in a browser (the page lists every recipe as a `/recipes/<id>` link); each recipe page is public and carries its Recipe JSON-LD, fetched with `curl`. Each recipe page's photo is public; it is downloaded to `img/<id>.jpg` and `build.mjs --write` copies it to `src/content/recipes/images/<slug>.jpg`, keeping the page's image URL as `imageUrl`. The page's nutrition block is for the whole recipe, so `build.mjs` divides its calories by the yield for the `SOURCE_KCAL` check.

## Steps

1. **List ids** from each collection page in a browser — the page loads more recipes as its own scroll container (not the window) scrolls, so scroll until the number of `/recipes/<id>` links equals the count shown after the collection name — then save each recipe page's Recipe JSON-LD (the `<script type="application/ld+json">` whose `@type` is `Recipe`) to `raw/<id>.json` and its `image` to `img/<id>.jpg` (a WebP photo is converted to JPEG). A page without Recipe JSON-LD is an ingredient list the owner keeps in a collection ("Blueprint/Spices & Herbs", "Fermented food"), not a recipe, and is skipped. A recipe in several collections is imported once, and one that is already on the site from the same original source (same title and source site) is skipped.
2. **Rewrite** each recipe into `en/<id>.json` (format below), applying the ingredient rules. The description and method are written fresh in our own words, and health claims are left out, as for the Medical Medium import.
3. **Check / write / rescore**: `node scripts/samsungfood/build.mjs --check`, then `--write`, then `rescore-recipes.mjs`, `validate-recipes.mjs`, `score-diff.mjs`. `--write` skips ids already imported and the recipes the owner removed, listed in `excluded-ids.json` (value: `removed: <reason>`).

## `en/<id>.json`

Same shape as the Medical Medium `en/<slug>.json` (`scripts/medicalmedium/README.md`), with `id` the Samsung Food recipe id and the original line kept as `orig`. The title drops the "- Brian/Bryan Johnson's Blueprint" suffix.

## Ingredient rules

The kifli ingredient rules apply unchanged (`scripts/kifli/README.md` § Ingredient rules). Points that come up in these recipes:

- Supplements (pea protein, collagen peptides, creatine, sunflower lecithin) stay when they are a real ingredient of the dish: matched to the closest food record and marked `proxyOk` when the record is a stand-in, or excluded from nutrition when nothing comparable exists and the amount is a few grams.
- An "… or …" alternative keeps the first-named ingredient only; the alternative may become a tip.
- A range ("30-60 g") takes its lower end.
