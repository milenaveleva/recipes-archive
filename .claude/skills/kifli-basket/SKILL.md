---
name: kifli-basket
description: Fill the owner's kifli.hu basket with one recipe's ingredients, scaled to a number of servings, picking products from their kifli favourites and warning about anything not found. Use when the user types /kifli-basket <recipe-slug> [servings] or asks to put a recipe's ingredients into the kifli basket.
---

# Fill the kifli basket for a recipe

Arguments: `<recipe-slug> [servings]` (servings default to the recipe's own). Uses the kifli MCP server (`mcp__kifli__*`), kifli's official interface; never the website itself.

1. Run `node scripts/kifli-basket/lines.mjs <slug> <servings>`. Each line has `needGrams` (metric, already scaled to the servings) and `terms` (Hungarian product words from `src/data/kifli-terms.json`: `any`, optional `also` AND-group, `not` exclusions, `skip` for water/ice).
2. Call `mcp__kifli__get_all_user_favorites` once.
3. Match every line that is not `skip` to one favourite. Compare accent-folded, lowercase names: a product needs one `any` word, one `also` word if given, and no `not` word; prefer in-stock, then the most specific word, then the shortest name. When a line has no `terms` entry, use the Hungarian name yourself. Lines that hit the same product are merged and their grams summed. Only favourites count — never search the catalogue to fill a gap.
4. Call `mcp__kifli__get_product_details` (include_description false) for the matched ids and read each `textualAmount` as the pack weight ("500 g", "kb. 120 g", "1 kg", "330 ml" read as grams). Packs = ceil(needGrams ÷ pack weight), at least 1; 1 when either is unknown. A line whose `terms.units` is set is bought as whole units (stock cubes of `unitGrams`; its `needGrams` is already the cubes' weight, a broth line one cube per `madeGrams`): sum the merged lines, round up to whole cubes, and read a pack given as a count ("6 db") as that many cubes.
5. Show the plan: `quantity × product — lines · needs X g · pack Y g`, then a **warning** listing lines with no favourite and lines whose favourite is sold out. Ask the user to confirm.
6. Only after a clear yes, call `mcp__kifli__add_items_to_cart` with `[{productId, quantity}]`. Report what was added. Never check out, change a timeslot or touch payment.
