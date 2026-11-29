# Food-composition tables

The combined food database is built from 13 national food-composition tables, each read into one shared record shape, filtered to plain ingredients, then merged.

1. **Fetch.** `scripts/food-tables.json` lists every table (publisher, version, licence, files with sha256); `node scripts/fetch-food-tables.mjs [--only <id>]` downloads them into the git-ignored `scripts/data-raw/tables/<id>/`. Fineli refuses automated clients and is downloaded by hand.
2. **Read.** `scripts/lib/tables/<id>.mjs` exports `readTable({ root })`, returning every food of the table as a TableFood (`contract.mjs`: USDA nutrient definitions, an fdcId band per table, English and native names, food/dish kind, per-value provenance). `node scripts/read-tables.mjs [--only <id>] [--out <dir>]` runs the readers and reports coverage and contract problems.
3. **Name.** Tables without English names get hand-written ones in `names/<id>.json` (MEXT, TACO, Taiwan's unnamed foods); the less certain ones are listed with a reason in `names/<id>-uncertain.json`. Taiwan and BLS food codes are assigned stable fdcIds kept in `ids/<id>.json`.
4. **Filter.** `filter.mjs` keeps plain ingredients and drops dishes, land-animal meat, offal, cooked forms, supplements, animal milk, branded, sweetened, flavoured and fortified products, desserts, snacks and drinks; dried and freeze-dried forms stay. Hand decisions per food are in `filter-overrides/<id>.json` (`"<source>:<code>"` → `{ keep, reason }`) and win over the rules. `node scripts/filter-tables.mjs [--only <id>] [--out <dir>]` reports what each rule keeps and drops, and writes the kept and dropped lists for review.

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

## References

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
- **THL**, 2019. *Fineli, Finnish food composition database, Release 20*. https://fineli.fi/
- **NEPA/UNICAMP**, 2011. *Tabela Brasileira de Composição de Alimentos (TACO), 4th ed.* Campinas.
