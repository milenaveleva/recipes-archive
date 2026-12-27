# FODMAP values

Every merged food carries seven FODMAP components per 100 g raw food: fructans, galacto-oligosaccharides (GOS), free fructose and glucose (for fructose in excess of glucose), lactose, sorbitol and mannitol. The recipe FODMAP estimate (`src/core/fodmap.ts`) sums them per serving and reads each group against the Varney 2017 cut-offs.

## Where the values come from

`scripts/build-fodmap.mjs` fills each component of each food from the first source that has it:

1. **Measured**: the food's own national-table value (free sugars and lactose in most tables; sorbitol and mannitol in BLS, MEXT, AFCD, CNF and Frida; GOS as raffinose + stachyose, the Monash definition the Varney cut-off is set on, in AFCD and a few USDA records). Table fructan values that hold only inulin or named short-chain parts (AFCD, CNF, MEXT, CREA) are not total fructan: they lend no value to other foods and act only as a lower bound on the food's own borrowed value, except for a pulse whose own seed has a total-fructan assay: the inulin columns print 1.7–2.8 g per 100 g dry chickpea and lentil where those assays find none to a few tenths, so the direct measurement stands (a pulse with no such assay, or one of a protein isolate, concentrate or sprouted seed only, as lupin and broad bean, keeps the bound). CREA's oligosaccharide column is raffinose alone, so it is a lower bound on GOS in the same way. A plain dairy food without a lactose value takes its total sugars, else its carbohydrate, as lactose (estimated; sweetened and flavoured dairy excluded): milk sugar is lactose, and aged cheeses that fermented it away publish 0.
2. **Borrowed from the species**: the median, per gram of dry matter, over the sources (one vote per table or paper, each source's own rows of the food — cultivars, ripeness stages — reduced to their median first; a compilation row that repeats a paper it draws on has no vote, see [Compilations](#compilations)) of every measured value of the same food (`species.mjs` resolves a food name to a species), from the tables and the literature files in `sources/`, scaled to the food's own dry matter, so dried, fresh and flour forms share one measurement. Values measured on cooked or canned food, in the literature or a table food named so, count only when the species has no uncooked one above 0: cooking water takes fructans and GOS out and never makes them, so where every uncooked assay reads 0 and a cooked one does not (chickpeas, lentils, soybeans, green peas, buckwheat, gluten-free pasta), both vote; the cooked value is put on dry matter as it stands, without adding back what the water took, so it is on the low side. A literature value without a moisture figure takes the species' water for its state; a raw nut, seed, grain or dried pulse is taken as sold dry, and bread and gnocchi as sold moist. Species are split where one name covers foods with very different FODMAPs: Agaricus mushrooms from the other mushrooms, cashew and pistachio from the low-GOS tree nuts, sweet corn from maize grain, zucchini from winter squash, kabocha and the other dense Cucurbita maxima squashes from the watery pumpkins and butternut, brown kelps (mannitol) from red seaweeds, silken tofu (which keeps the soy milk's GOS) from pressed tofu, wholegrain wheat breads from white ones and gluten-free breads from both, the green parts of spring onion and leek from their bulbs, fenugreek (a legume) from the seed spices.
   Chive fructan comes from the direct assay alone, which finds none (Muir 2007) and agrees with Monash's low rating; the 6.5 g in Neyrinck 2020's compilation is the top of a range that starts at not detected. A line asking for the green part of a leek or spring onion takes the record's `greens` variant, whose fructan and GOS are the leaves' (none detected).

   Banana fructan is an owner policy: a ripe banana, raw or dried, follows Monash's rating of it as high in fructans and takes its value only from the source at that level (Neyrinck 2020's compilation, 0.7 g per 100 g). That is above most direct assays of banana, which find none (Muir 2007, detection limit about 0.1 g) to 0.1–0.2 g per 100 g (Chumpitazi 2018, Ferjančič 2024); it is a choice to follow the rating, not a finding that those assays missed the fructan. Plantain, firm or unripe banana, and banana chips and flour, which are made of unripe fruit, take the median of every source, as any other food does.
3. **Borrowed from the botanical family**: the same one-vote-per-source median over the species' family (onion family, wheat tribe, pulses, stone and pome fruit, mushrooms, …), scaled by a processing factor where the species has had a step its family has not (yeast bread keeps about half the flour's fructans). This and the species step are the compiler rules of Liljebo 2020.
4. **None by nature** (estimated): lactose outside dairy, and fructans, GOS and polyols in animal foods, fats and oils, plain sugars, salt, water and spirits, and purified isolates and starches (protein isolates, arrowroot, psyllium). Plant-based dairy substitutes are plant foods, not dairy. Miso, doenjang, other koji-fermented soybean pastes and soy sauce hold no GOS: the koji's α-galactosidase hydrolyses raffinose and stachyose, fermented soybeans fall below detection (Sarkar 1997), and Aspergillus oryzae removes 95 % of soybean stachyose and 87 % of its raffinose in 36 h (Chen 2025); no study measures the wheat fructans of soy sauce, so they keep the borrowed value. Miso named without its grain is rice miso; the kinzanji and hishio condiments are barley koji.
5. **Category default** (estimated): the median per gram of dry matter over the food's USDA category, the onion family and inulin roots left out as outliers, times the food's own dry matter. The medians are frozen in `category-defaults.json`, which lists per category and component the median, the number of foods and the exact foods (fdcId and name) it was computed from (`category.mjs`); the build reads that table, so adding or removing a food never moves another food's estimate, and only `node scripts/build-fodmap.mjs … --refreeze-categories` recomputes it from the current pool. A food the current pool holds but the frozen table does not is counted in the build log and lends nothing until a refreeze; a category or component the table does not list takes none (0).

Free fructose and glucose are taken as one pair, never mixed across sources, because their difference is the excess-fructose term: the food's own pair from one table, else the pair of one record of the same food in any table (the member records the merge joined), else the pair of the species or family donor at the median excess per gram of dry matter, else both from the category. A borrowed value is scaled to the food's own dry matter, but never above twice the donor's fresh value unless the food is a dried form (named dried, powder, flakes, or under 30 % water), so a watery food does not take a dried donor's concentration.

Leavening agents (baking soda and powder, cream of tartar, yeast) and purified starches (corn, potato, tapioca, rice and wheat starch) are none by nature; extracts (vanilla, almond, peppermint) are used by the drop and carry none; yeast is a fungus and carries no fructans or GOS. Tofu, soy milk and soy cream and peanuts take the pulse cut-off (class `pulse-product`) but are never drained.

Fresh cheeses are not ripened, so their whey lactose stays, yet several tables print 0 for them. A fresh cheese below its measured value takes it: fresh (high-moisture) mozzarella 0.354 g (Facioni 2021, Mozzarella di Bufala Campana), burrata 1.48 g (Natrella 2023, day 0), ricotta 4.29 g (Paskaš 2019, cow whey ricotta), and mascarpone, never measured, 2.05 g, the lowest fresh cheese of Dodevska 2025 (estimated). The green parts of spring onion and leek hold no detectable fructan (Muir 2007 measured the leaves of both, below 0.4 g per 100 g dry matter, against 6.3 and 7.1 g per 100 g fresh in the bulbs), in line with the greens replacing onion on the diet (Iacovou 2015), so they carry 0; the white part is onion.

### Variants a line selects

`src/core/fodmap.ts` `fodmapKey` picks `"<fdcId>:<variant>"` when the line's words name it and the record has it:

- `low-fodmap` (the line says low-FODMAP, onion-free or garlic-free): a mixed product without its onion and garlic share (below), and an onion-family seasoning or powder with no fructans or GOS (a certified replacer or an infused one).
- `sourdough` (the line says sourdough): a wheat or rye bread's fructans times the sourdough-to-yeast ratio of breads baked from one flour (Pejcz 2019 wheat, the median of white 0.23 / 0.38 and wholegrain 0.25 / 0.47 g per 100 g dry matter; Pejcz 2020 rye), its fructose and glucose the bread species' donor pair. The mannitol sourdough lactobacilli make from fructose is not modelled: no table gives it per bread.
- `lactose-free` (the line says lactose-free): a dairy food with its lactose split by lactase, so no lactose and the glucose share (180 / 342 by mass) added to its glucose.

### Quality letters

`src/data/fodmap.json` gives every value a letter: `m` measured on the food itself; `l` a lower bound (a table value that holds only part of the group, kept because the borrowed value is lower); `b` borrowed from the species or family with two or more independent sources (a compilation row that repeats a paper it draws on is not a second source); `s` borrowed from a single source; `e` estimated (none by nature, a category median, a composite or a variant).

### Literature states

Each source food carries the state it was analysed in. Ferjančič 2024 dried and ground its samples for the assay after cooking only the foods eaten cooked (Table 1 names them: cooked potato, rice, pasta and polenta, canned peas and beans); its fresh vegetables and fruit carry raw water contents (onion 88 %, carrot 88 %, banana 74 %) and are raw.

### Compilations

A source file that compiles other papers lists the source files it draws on in `compiles`. A row of it whose value equals, within 0.01 g, one of those papers' values of the same species in the same state (cooked or not), or that prints a trace (`fructanTrace`) where the paper prints one, is a repeat and has no vote; a row that prints the midpoint of a two-study range with a primary's value at one end votes with the other end, so a measurement counts once; any other row rests on papers without a file here and is an independent vote (`pool.mjs`). A species' `prefer` rule outranks this. Neyrinck 2020 is the one compilation here: it draws on Muir 2007, Muir 2009 and Biesiekierski 2011, and on older inulin reviews (Van Loo 1995, Moshfegh 1999) and papers that have no file of their own. It prints some of their values beside another food or state — its wheat pasta, gnocchi and rice are Biesiekierski's boiled ones, its quinoa is his boiled quinoa pasta, its semolina his cooked couscous, its cooked green beans his boiled haricot beans, its corn and mushroom Muir's sweet corn and button mushroom — and `scripts/import-fodmap-open.mjs` (`FIBERTAG_FIXES`) enters those rows as what was measured.

### Traces

A value a paper prints as "trace" (detected, not quantified) is entered as the midpoint of the range the paper gives for a trace, and as 0 when it gives none. Two papers give one: Muir 2007 (0.5–0.9 g fructan per 100 g dry matter, entered as 0.7) and Jovanovic-Malinovska 2014 for raffinose and stachyose (0.01–0.05 g per 100 g fresh, entered as 0.03). The food's `note` says which applies. A value below a detection or quantification limit is 0.

### Mixed products made with onion or garlic

No table or paper measures the fructans of sauces, broths and stocks, bouillon, curry pastes, pesto, salsa, ketchup or seasoning blends, yet their onion and garlic make them a main fructan source in a dish. `composites.mjs` estimates them by recipe calculation, the rule Liljebo 2020 uses for composite foods: after steps 1–5 give the product its own value, its fructan and GOS each add the product's assumed share of every allium ingredient times that ingredient's value in the pools (the species median per gram of dry matter, at the species' fresh water for a fresh bulb and its dry water for a powder). The values are marked estimated, with source `composite:<rule> (<shares>; base <step 1–5 source>)`. A mixed product never resolves to the onion or garlic species itself ("garlic sauce", "onion relish"), so it neither takes nor lends the plain bulb's value. Free sugars are not adjusted: the tables measure them on the product itself. Names that say the product is made without alliums (low-FODMAP, onion-free, garlic-free) dashi, noodle-soup base, passata and tomato paste, and dishes such as beans in tomato sauce are left out.

A chocolate-coated quark bar (túró rudi, Magija) is filed under sweets, which no dairy step reaches; its lactose is its quark share, about 63 g per 100 g by label, times the plain quark's lactose.

The shares (g of ingredient as it goes in, per 100 g product as sold) come from a typical recipe or from the ingredient order of product labels; each rule in `composites.mjs` names its basis. The main ones:

| Product | Onion | Garlic | Basis |
|---|---|---|---|
| Broth, stock, bouillon made up to strength; soup | 3 g | 0.3 g | recipe: about 1 part mirepoix (half onion) to 12 parts water, strained; the water-soluble fructans stay in the liquid |
| Bouillon cube, powder, paste | 4 g powder | 1 g powder | label: onion powder 2–5 % |
| House stock cube (Alnatura, yeast-free); the broth made from it | 8.5 g dried (6.5 % onion + about 2 g fried onion) and 3 g dried leek; × 11/511 in the broth | 0.5 g powder; × 11/511 in the broth | label: onion 6.5 %, carrot 3.7 %, then leek, fried onion, herbs, garlic; one 11 g cube per 500 ml |
| Thai curry paste | 12 g shallot | 8 g | recipe: chili, shallot, garlic, lemongrass, galangal |
| Indian curry paste | 5 g | 5 g | recipe |
| Indian curry and simmer sauces | 8 g | 1.5 g | recipe: onion-based gravy |
| Pesto | – | 2 g | recipe: 1–2 cloves per 100 g basil |
| Salsa, taco sauce | 8 g | 1 g | label |
| Ketchup | 0.4 g powder | 0.1 g powder | label: after salt and spices |
| Italian tomato and pasta sauces | 5 g | 1 g | recipe |
| US canned tomato sauce | 0.3 g powder | 0.1 g powder | label |
| Worcestershire, tonkatsu, okonomiyaki sauce | 3 g | 1 g | label |
| Barbecue, steak, burger sauce | 0.5 g powder | 0.3 g powder | label |
| Aioli, rouille, garlic sauce | – | 5 g | recipe: about 4 cloves per 250 g |
| Harissa; sriracha, sweet chili sauce | – | 5 g; 4 g | recipe; label |
| Hoisin; teriyaki; gochujang | –; –; 1 g | 2 g; 1 g; 1 g | label |
| Hummus, tzatziki | – | 1.5 g | recipe |
| Wine and shallot sauces, béarnaise | 3 g shallot | – | recipe |
| Taco seasoning; Cajun seasoning | 10 g powder | 8 g; 10 g powder | recipe |
| Peas and onions | 20 g | – | label: small whole onions, about one part to four of peas |
| Frozen vegetable mixes naming onion or leek | one equal part (20–33 g onion or leek) | – | label: the listed vegetables in equal parts; potato-onion 30 g onion |
| US chili powder blend | – | 5 g powder | label |
| Onion salt; garlic salt | 25 g powder; – | –; 25 g powder | recipe: 3 parts salt to 1 part powder |
| Ginger-garlic paste | – | 50 g | recipe: equal parts ginger and garlic |

`scripts/import-fodmap-open.mjs` converts the two compilations that ship as data files (IFCT 2017, the FiberTAG repertoire) into source files; the others are transcribed by hand from the papers' tables.

## Literature sources

Each file in `sources/` holds one publication's per-food values.

## Source file format

`sources/<first-author-year>.json`:

```json
{
  "ref": { "authors": "Muir JG, Rose R, …", "year": 2009, "title": "…", "journal": "J Agric Food Chem", "doi": "10.1021/jf802700e", "licence": "© ACS; single values with citation" },
  "method": "HPLC-ELSD (sugars, polyols, GOS); Megazyme K-FRUC (fructans)",
  "compiles": ["only-in-a-compilation"],
  "foods": [
    { "name": "Onion, white", "state": "raw", "table": "Table 2", "n": 3, "basis": "fresh",
      "fructan_g": 1.1, "raffinose_g": 0, "fructose_g": 0.9, "glucose_g": 1.2, "sorbitol_g": 0, "mannitol_g": 0 }
  ]
}
```

- `name`: English, in the "Head, qualifier" style of the merged list ("Beans, kidney, dried"); the paper's own name goes in `nameOriginal` when it differs.
- `state`: `raw`, `dried`, `flour`, `canned`, `frozen`, `cooked-drained`, `cooked`, `sprouted`, `fermented`, `roasted`, `as-sold` (a processed food such as bread or pasta, as bought), `unknown` (the paper does not say; it counts, like a cooked value, only when the species has no uncooked one).
- `basis`: `fresh` (per 100 g food as analysed) or `dry` (per 100 g dry matter, with `moisture_g` when the paper gives it).
- Components in g per 100 g, as published, converted from mg or per-serving values: `fructan_g` (total fructans), `fos_g` and `inulin_g` when only those are reported (recorded, but they lend no fructan value: only a total-fructan assay counts), `raffinose_g`, `stachyose_g`, `verbascose_g`, `ajugose_g`, `gos_g` when only a total is reported (a total that includes verbascose is entered less its verbascose when the paper prints that apart, as in Ispiryan 2020 Table 2), `fructose_g`, `glucose_g`, `lactose_g`, `sorbitol_g`, `mannitol_g`. A source's GOS is its `gos_g`, else raffinose + stachyose (the Monash definition the Varney cut-off is set on): verbascose and ajugose are recorded but not counted. A component below the detection limit is 0 and noted, a trace follows [Traces](#traces); a component not analysed is omitted.
- `compiles` (top level, a compilation only): the ids of the source files it draws on, see [Compilations](#compilations).
- `table` names where in the paper the value sits; `n` the number of samples; `note` anything a reader needs (variety, mean of several cultivars, range).

## References

- **Chen, Y., Weiss, T., Wang, D., et al.** (2025). *Optimizing Aspergillus oryzae inoculation dosage and fermentation duration for enhanced protein content in soybean meal and its influence on dog food extrusion*. Processes 13(8):2441. https://doi.org/10.3390/pr13082441 — koji fermentation removes soybean raffinose and stachyose (soy sauce GOS set to none).
- **Dodevska, M.** (2025). *Lactose content in dairy products and its importance for persons with lactose intolerance*. Glasnik javnog zdravlja. https://doi.org/10.5937/serbjph2504290d — enzymatic lactose of fresh cheeses, the mascarpone estimate.
- **FSANZ** (2025). *Australian Food Composition Database, Release 3* — inulin, raffinose, stachyose, sorbitol and mannitol columns.
- **Alowo, D., Olum, S., Mukisa, I.M., Ongeng, D.** (2025). *Effect of thermal and non-thermal processing on fermentable oligo-di-monosaccharides and polyols (FODMAPs) content in millet, sorghum, soybean and sesame varieties*. Frontiers in Nutrition 12:1520510. https://doi.org/10.3389/fnut.2025.1520510 — raw, roasted and malted grains and seeds, CC BY 4.0.
- **Torbica, A.M., Miljić, M., Radosavljević, M.** (2025). *FODMAP profile of wholegrain pasta*. Foods 14(4):667. https://doi.org/10.3390/foods14040667 — commercial dry pastas: short-chain FOS, GOS, sugars and polyols, CC BY 4.0.
- **Torbica, A.M., Vujasinović, V., Miljić, U., Radivojević, G., Filipčev, B., Miljić, M., Radosavljević, M.** (2025). *Successful strategy in creating low-FODMAP wholegrain bread — simple and global*. Foods 14(2):304. https://doi.org/10.3390/foods14020304 — control wholegrain wheat and rye breads, CC BY 4.0.
- **Natale, A., Fiori, F., Turati, F., La Vecchia, C., Parpinel, M., Rossi, M.** (2025). *Quantification of naturally occurring prebiotics in selected foods*. Nutrients 17(4):683. https://doi.org/10.3390/nu17040683
- **Ferjančič, B., Korošec, M., Kočevar Baloh, A., Bertoncelj, J.** (2024). *Fructan content in most commonly consumed Slovenian foods and estimation of daily fructan consumption*. Frontiers in Nutrition 11:1446771. https://doi.org/10.3389/fnut.2024.1446771
- **Pejcz, E., Wojciechowicz-Budzisz, A., Spychaj, R., Gil, Z., Harasym, J.** (2024). *Fructan concentrations in cooked cereal grains as a nutritional consideration for low-FODMAP diet*. Molecules 29(2):282. https://doi.org/10.3390/molecules29020282
- **Natrella, G., Gambacorta, G., Faccia, M.** (2023). *Application of commercial biopreservation starter in combination with MAP for shelf-life extension of burrata cheese*. Foods 12(9):1867. https://doi.org/10.3390/foods12091867 — burrata lactose at day 0.
- **Fiori, F., Concina, F., Turati, F., Meschiari, M., Gaboardi, G.C., Galli, F., La Vecchia, C., Parpinel, M.** (2022). *Quantification of naturally occurring prebiotic fiber in Italian foods*. J Food Compos Anal 112:104678. https://doi.org/10.1016/j.jfca.2022.104678 — FOS, inulin, raffinose and stachyose of 78 foods; its inulin assay lends no total-fructan value.
- **Facioni, M.S., et al.** (2021). *Lactose residual content in PDO cheeses*. Foods 10(9):2236. https://doi.org/10.3390/foods10092236 — Mozzarella di Bufala Campana lactose.
- **Pitsch, J., Sandner, G., Huemer, J., Huemer, M., Huemer, S., Weghuber, J.** (2021). *FODMAP fingerprinting of bakery products and sourdoughs: quantitative assessment and content reduction through fermentation*. Foods 10(4):894. https://doi.org/10.3390/foods10040894 — Austrian breads and flours (FOS fractions and free fructose), CC BY 4.0.
- **Liljebo, T., Störsrud, S., Andreasson, A.** (2020). *Presence of FODMAPs in commonly eaten foods: extension of a database to indicate dietary FODMAP content and calculation of intake in the general population from food diary data*. BMC Nutrition 6:47. https://doi.org/10.1186/s40795-020-00374-3 — the compiler rules (same food in another form, botanical family, none by nature, recipe calculation for composite foods).
- **Neyrinck, A.M., et al.** (2020). *Development of a repertoire and a food frequency questionnaire for estimating dietary fiber intake considering prebiotics: input from the FiberTAG project*. Nutrients 12(9):2824. https://doi.org/10.3390/nu12092824 — Table S2, CC BY 4.0.
- **Pejcz, E., Spychaj, R., Gil, Z.** (2020). *Technological methods for reducing the content of fructan in rye bread*. European Food Research and Technology 246:1839–1846. https://doi.org/10.1007/s00217-020-03537-5 — rye flours and breads, total fructan, CC BY 4.0.
- **Ispiryan, L., Zannini, E., Arendt, E.K.** (2020). *Characterization of the FODMAP-profile in cereal-product ingredients*. J Cereal Sci 92:102916. https://doi.org/10.1016/j.jcs.2020.102916 — grains, flours, pulses and products by HPAEC-PAD; cyclitols are not counted as sorbitol or verbascose; the ingredient GOS is raffinose + stachyose without verbascose, while the product GOS (Table 3) is printed only with verbascose included, which wheat does not hold (Table 2).
- **Kotha, R.R., Finley, J.W., Luthria, D.L.** (2020). *Determination of soluble mono, di, and oligosaccharide content in 23 dry beans (Phaseolus vulgaris L.)*. J Agric Food Chem 68(23):6412–6419. https://doi.org/10.1021/acs.jafc.0c00713 — sugars and raffinose-family oligosaccharides of dry pulses.
- **Paskaš, S., et al.** (2019). *Comparison of the chemical composition of whey cheeses: Urda and Ricotta*. Macedonian Veterinary Review 42(2). https://doi.org/10.2478/macvetrev-2019-0020 — cow whey ricotta lactose.
- **Pejcz, E., Spychaj, R., Gil, Z.** (2019). *Technological methods for reducing the content of fructan in wheat bread*. Foods 8(12):663. https://doi.org/10.3390/foods8120663 — wheat flours, yeast and sourdough breads, total fructan, CC BY 4.0.
- **Tuck, C.J., Ly, E., Bogatyrev, A., Costetsou, I., Gibson, P.R., Barrett, J.S., Muir, J.G.** (2018). *Fermentable short chain carbohydrate (FODMAP) content of common plant-based foods and processed foods suitable for vegetarian- and vegan-based eating patterns*. Journal of Human Nutrition and Dietetics. https://doi.org/10.1111/jhn.12546 — spirulina, agar and kelp noodles free of FODMAPs.
- **Chumpitazi, B.P., Lim, J., McMeans, A.R., Shulman, R.J., Hamaker, B.R.** (2018). *Evaluation of FODMAP carbohydrates content in selected foods in the United States*. J Pediatr 199:252–255. https://doi.org/10.1016/j.jpeds.2018.03.038 — 34 US foods, Megazyme total fructan.
- **Lisciani, S., Gambelli, L., Durazzo, A., Marconi, S., Camilli, E., Rossetti, C., Gabrielli, P., Aguzzi, A., Temperini, O., Marletta, L.** (2017). *Carbohydrates components of some Italian local landraces: garlic (Allium sativum L.)*. Sustainability 9(10):1922. https://doi.org/10.3390/su9101922 — garlic fructan and sugars per dry matter, CC BY 4.0.
- **Longvah, T., et al.** (2017). *Indian Food Composition Tables 2017*. National Institute of Nutrition, ICMR, Hyderabad — raffinose, stachyose, verbascose and ajugose.
- **Varney, J., et al.** (2017). *FODMAPs: food composition, defining cutoff values and international application*. Journal of Gastroenterology and Hepatology 32(S1):53–61. https://doi.org/10.1111/jgh.13698 — the per-serving cut-offs.
- **Prichard, R., Rossi, M., Muir, J., Yao, C., Whelan, K., Lomer, M.** (2016). *Fermentable oligosaccharide, disaccharide, monosaccharide and polyol content of foods commonly consumed by ethnic minority groups in the United Kingdom*. International Journal of Food Sciences and Nutrition. https://doi.org/10.3109/09637486.2016.1163328 — chana dal, fenugreek seed, guava, karela, tamarind.
- **Iacovou, M., et al.** (2015). *The low FODMAP diet and its application in East and Southeast Asia*. Journal of Neurogastroenterology and Motility 21(4):459–470. https://doi.org/10.5056/jnm15111 — spring-onion greens replace onion.
- **Mudannayake, D.C., Wimalasiri, K.M.S., Silva, K.F.S.T., Ajlouni, S.** (2015). *Selected Sri Lankan food plants and other herbs as potential sources of inulin-type fructans*. Journal of the National Science Foundation of Sri Lanka 43(1):35–43. https://doi.org/10.4038/jnsfsr.v43i1.7913 — total fructan (AOAC 999.03) in roots, tubers and alliums.
- **Yao, C.K., Tan, H.-L., van Langenberg, D.R., et al.** (2014). *Dietary sorbitol and mannitol: food content and distinct absorption patterns between healthy individuals and patients with irritable bowel syndrome*. J Hum Nutr Diet 27(Suppl 2):263–275. https://doi.org/10.1111/jhn.12144 — sorbitol and mannitol; only the study's own measurements are used.
- **Jovanović-Malinovska, R., Kuzmanova, S., Winkelhausen, E.** (2014). *Oligosaccharide profile in fruits and vegetables as sources of prebiotics and functional foods*. Int J Food Prop 17(5):949–965. https://doi.org/10.1080/10942912.2012.680221 — FOS, raffinose, stachyose, sugars and polyols of 73 fruits and vegetables; its by-difference fructan is not used.
- **Biesiekierski, J.R., Rosella, O., Rose, R., et al.** (2011). *Quantification of fructans, galacto-oligosacharides and other short-chain carbohydrates in processed grains and cereals*. J Hum Nutr Diet 24(2):154–176. https://doi.org/10.1111/j.1365-277X.2010.01139.x — breads, pasta, cereals, biscuits and pulses.
- **Muir, J.G., Rose, R., Rosella, O., Liels, K., Barrett, J.S., Shepherd, S.J., Gibson, P.R.** (2009). *Measurement of short-chain carbohydrates in common Australian vegetables and fruits by high-performance liquid chromatography (HPLC)*. J Agric Food Chem 57(2):554–565. https://doi.org/10.1021/jf802700e — free sugars, sorbitol, mannitol, raffinose, stachyose and FOS of 86 vegetables and fruits.
- **Muir, J.G., Shepherd, S.J., Rosella, O., Rose, R., Barrett, J.S., Gibson, P.R.** (2007). *Fructan and free fructose content of common Australian vegetables and fruit*. J Agric Food Chem 55(16):6619–6627. https://doi.org/10.1021/jf070623x — total fructans (Megazyme); its enzymatic free fructose is kept in the notes only, as Muir 2009's HPLC values of the same samples stand.
- **Sarkar, P.K., Jones, L.J., Craven, G.S., Somerset, S.M.** (1997). *Oligosaccharide profiles of soybeans during kinema production*. Letters in Applied Microbiology. https://doi.org/10.1046/j.1472-765x.1997.00035.x — fermenting soybeans (kinema) takes raffinose and stachyose below detection (1 g/kg dry matter) (miso and doenjang GOS set to none).
