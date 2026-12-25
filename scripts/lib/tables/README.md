# Food-composition tables

The combined food database is built from 16 national food-composition tables, each read into one shared record shape, filtered to plain ingredients, categorised, cut to common foods, then merged.

1. **Fetch.** `scripts/food-tables.json` lists every table (publisher, version, licence, files with sha256); `node scripts/fetch-food-tables.mjs [--only <id>]` downloads them into the git-ignored `scripts/data-raw/tables/<id>/`. Fineli refuses automated clients and is downloaded by hand; the Italian CREA tables exist only as one web page per food and are crawled by `node scripts/fetch-crea.mjs` (robots.txt checked, one request at a time, every page cached so a rerun resumes).
2. **Read.** `scripts/lib/tables/<id>.mjs` exports `readTable({ root })`, returning every food of the table as a TableFood (`contract.mjs`: USDA nutrient definitions, an fdcId band per table, English and native names, food/dish kind, per-value provenance). `node scripts/read-tables.mjs [--only <id>] [--out <dir>]` runs the readers and reports coverage and contract problems.
3. **Name.** Tables without English names get hand-written ones in `names/<id>.json` (MEXT, TACO, the Portuguese TCA, Taiwan's unnamed foods), and `names/crea.json` corrects the CREA site's English names where they are wrong or misleading for matching; the less certain ones are listed with a reason in `names/<id>-uncertain.json`. Taiwan, BLS and TCA food codes are assigned stable fdcIds kept in `ids/<id>.json`.
4. **Filter.** `filter.mjs` keeps plain ingredients and drops dishes, land-animal meat, offal, cooked forms, supplements, animal milk, branded, sweetened, flavoured and fortified products, desserts, snacks and drinks; dried and freeze-dried forms stay. Hand decisions per food are in `filter-overrides/<id>.json` (`"<source>:<code>"` → `{ keep, reason }`) and win over the rules. `node scripts/filter-tables.mjs [--only <id>] [--out <dir>]` reports what each rule keeps and drops, and writes the kept and dropped lists for review.

5. **Categorise and cut.** Foods a table publishes without a food group (Sweden ships none) get a reviewed USDA category in `category-overrides.json`, which the filter's category rules see too. `filter-overrides/breadth-*.json` hold the owner's cut to common breads, cheeses and widely sold fish and seafood; they load after the per-table files and win over them. Frida's, the TCA's and CREA's cut to the same common foods (CREA's also drops regional cultivars of a kept food) sits in their per-table files, each entry's reason starting "breadth:".
6. **Merge.** `node scripts/merge-tables.mjs --out <dir>` folds the kept foods of every table and the custom records (`src/data/custom-foods.json`) into one de-duplicated list (`merged.json`): foods whose names reduce to the same identity key and whose water, protein and fat agree within national sample spread become one food built from the most complete record (a record a recipe uses today first; USDA on ties; a record named as a packaged product, such as commercial, UHT or from concentrate, leads only when no twin is named raw or fresh), its gaps filled from the others, every value naming its source and `aliases` listing the folded records' fdcIds. Records whose core values are copied from another table never lead beside a measured twin, fold into the measured food with the same values under a name that shares an identity word (a refined oil's 900 kcal and 100 g fat alone do not tell palm oil from fish oil; among several such foods the copy's sodium, sugars, fibre and saturated fat pick the one it copies), and are otherwise dropped unless a recipe uses them. The uncertain names, and the clusters that share a name but not a form (dry matter more than a factor 2 apart, one dry below 15 g water and the other fresh above 30 g, or protein, fat or carbohydrate on a common water more than a factor 2 and 5 g apart: fresh and dried herbs, fresh and dried chestnuts or noodles, a fruit and its seeds), stay separate foods and are listed in `conflicts.json`. Identity keys fold accents and plurals, so "Gruyère" and "Gruyere", "purée" and "puree" or "Strawberries" and "Strawberry" are one name. Foods that are one food in one form but that the key or the values test keeps apart (another wording such as "Coffee (infusion)" and "Coffee, infusion", another sample such as Portugal's fresh thyme beside USDA's) are folded by the reviewed list in `merge-overrides.json` (`"<source>:<code>"` → `{ into, reason }`): the food holding the listed record folds into the food holding `into`, which keeps its own values and gains the folded fdcIds as aliases; the merge stops when a listed record is no kept food.
   - **Same-name foods with different values** are resolved into one food (`resolve.mjs`, after Schakel 1997): a table that publishes several records of the food (cultivars, two releases) shares one vote among them; every record is moved to the members' table-weighted median water (records and targets below 15 g water are left as published); each value is weighted by its stated quality (analytical 1, calculated 0.75, borrowed 0.5, estimated 0.25; unstated 0.75, and 0.5 for the TCA, which states none and copies), a borrowed value repeating another member's counts once, values beyond 3 × MAD of the median are dropped (median and MAD by table vote, MAD floored at 10 % of the median, from three values up), and the weighted median of the rest is taken. Energy is then recomputed from protein, fat, available carbohydrate, fibre and polyols with the general factors of `scripts/lib/eu-energy.mjs`, sugar is clamped to carbohydrate and saturated + mono + poly fat to total fat, and foods whose water + protein + fat + carbohydrate is off 100 g by more than 5 g are reported (not forced). The food keeps its first record's fdcId with every other record's fdcId as an alias; `resolved` gives each value's supporting-table count and range. Foods where a core nutrient (energy, protein, fat, carbohydrate, fibre, sugars, sodium) still varies across tables with a coefficient of variation above 30 % (above a small noise floor) are written to `contested.json` beside `merged.json` and to `src/data/contested-foods.json`, which the /data-sources/ page lists.
7. **FODMAP components.** Readers emit free fructose, glucose and lactose, sorbitol, mannitol, fructans and raffinose-family GOS where their table publishes them (`contract.mjs`). `node scripts/build-fodmap.mjs --merged <dir>/merged.json --out <dir>` gives every merged food all seven, each marked measured, borrowed or estimated with its source (method and literature sources in `scripts/lib/fodmap/README.md`), and `node scripts/bundle-fodmap.mjs --dir <dir>` writes them for the bundled foods to `src/data/fodmap.json`.
8. **Bundle.** `node scripts/build-food-db.mjs --merged <dir>/merged.json` writes the merged foods as the app's food database, `src/data/usda-foods.json`, and the map from every earlier or folded fdcId to its merged food (`id-map.json`, via `home.mjs`); `rekey-side-tables.mjs` and `repoint-recipes.mjs` move the fdcId-keyed data and the recipes onto it. The full rebuild order is in `src/data/README.md`.

## Tables

| id | Table | Licence |
|---|---|---|
| usda | USDA FoodData Central, SR Legacy (2018) + Foundation Foods (2026-10) | CC0 1.0 |
| mext | Standard Tables of Food Composition in Japan 2020, 8th ed. (2023 supplement) | MEXT terms (CC BY 4.0 compatible) |
| ciqual | ANSES Ciqual 2025 | Etalab Open Licence 2.0 |
| cofid | UK CoFID 2021 | Open Government Licence v3.0 |
| afcd | FSANZ Australian Food Composition Database, Release 3 | CC BY 4.0 |
| swiss | Swiss Food Composition Database | opendata.swiss BY terms |
| cnf | Canadian Nutrient File 2026 | Open Government Licence – Canada |
| taiwan | Taiwan FDA Food Nutrition Database | Open Government Data License v1.0 |
| fineli | Fineli, Release 20 | CC BY 4.0 |
| sweden | Livsmedelsverket food composition database | CC BY 4.0 |
| norway | Matvaretabellen 2026 | CC BY 4.0 |
| taco | TACO, 4th edition (NEPA/Unicamp) | reproduction with credit |
| bls | Bundeslebensmittelschlüssel (BLS) 4.0 | CC BY 4.0 |
| frida | Frida, the Danish Food Composition Database 6.1 (DTU Food) | CC BY 4.0 |
| tca | Tabela da Composição de Alimentos v 7.1 (INSA, Portugal) | reuse with visible source attribution (INSA conditions of use) |
| crea | Tabelle di composizione degli alimenti, Aggiornamento 2019 (CREA Alimenti e Nutrizione, Italy) | reuse for any purpose with the original source credited (site terms) |

## References

- **Poulsen A, Langwagen M, Jakobsen J**, 2026. *The Danish Food Composition Database, version 6.1*. Technical University of Denmark, National Food Institute. DOI: 10.11583/DTU.32312844
- **Instituto Nacional de Saúde Doutor Ricardo Jorge (INSA)**, 2026. *Base de Dados da Composição de Alimentos (Tabela da Composição de Alimentos), v 7.1*. Lisboa. https://portfir.insa.min-saude.pt/
- **Max Rubner-Institut**, 2025. *Bundeslebensmittelschlüssel (BLS), Version 4.0 — Deutsche Nährstoffdatenbank*. Karlsruhe. DOI: 10.25826/Data20251217-134202-0
- **ANSES**, 2025. *Ciqual French food composition table*. https://ciqual.anses.fr/
- **Health Canada**, 2026. *Canadian Nutrient File*. https://open.canada.ca/
- **USDA Agricultural Research Service**, 2026. *FoodData Central: Foundation Foods*; 2018. *SR Legacy*. https://fdc.nal.usda.gov/
- **Mattilsynet**, 2026. *Matvaretabellen (Norwegian Food Composition Table)*. https://www.matvaretabellen.no/
- **Livsmedelsverket**. *Swedish food composition database*. https://www.livsmedelsverket.se/
- **Taiwan Food and Drug Administration**. *Food Nutrition Database*. https://data.gov.tw/en/datasets/8543
- **MEXT**, 2023. *Standard Tables of Food Composition in Japan 2020 (Eighth Revised Edition), Supplement 2023*.
- **Public Health England**, 2021. *McCance and Widdowson's Composition of Foods Integrated Dataset (CoFID)*.
- **FSANZ**, 2025. *Australian Food Composition Database, Release 3*.
- **Federal Food Safety and Veterinary Office**. *Swiss Food Composition Database*. https://naehrwertdaten.ch/
- **Marletta L, Camilli E (eds.)**, 2019. *Tabelle di composizione degli alimenti, Aggiornamento 2019*. CREA Centro di ricerca Alimenti e Nutrizione, Roma. https://www.alimentinutrizione.it/sezioni/tabelle-nutrizionali
- **THL**, 2019. *Fineli, Finnish food composition database, Release 20*. https://fineli.fi/
- **FAO/INFOODS**, 2012. *FAO/INFOODS Guidelines for Converting Units, Denominators and Expressions, version 1.0* (fatty-acid conversion factors after Weihrauch 1977). FAO, Rome.
- **NEPA/UNICAMP**, 2011. *Tabela Brasileira de Composição de Alimentos (TACO), 4th ed.* Campinas.
- **Schakel SF, Buzzard IM, Gebhardt SE**, 1997. *Procedures for Estimating Nutrient Values for Food Composition Databases*. Journal of Food Composition and Analysis 10:102–114. DOI: 10.1006/jfca.1997.0527
