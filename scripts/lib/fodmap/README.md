# FODMAP values

Every merged food carries seven FODMAP components per 100 g raw food: fructans, galacto-oligosaccharides (GOS), free fructose and glucose (for fructose in excess of glucose), lactose, sorbitol and mannitol. The recipe FODMAP estimate (`src/core/fodmap.ts`) sums them per serving and reads each group against the Varney 2017 cut-offs.

## Where the values come from

`scripts/build-fodmap.mjs` fills each component of each food from the first source that has it:

1. **Measured**: the food's own national-table value (free sugars and lactose in most tables; sorbitol and mannitol in BLS, MEXT, AFCD, CNF and Frida; GOS as raffinose + stachyose, the Monash definition the Varney cut-off is set on, in AFCD and a few USDA records). Table fructan values that hold only inulin or named short-chain parts (AFCD, CNF, MEXT, CREA) are not total fructan: they lend no value to other foods and act only as a lower bound on the food's own borrowed value. CREA's oligosaccharide column is raffinose alone, so it is a lower bound on GOS in the same way. A plain dairy food without a lactose value takes its total sugars, else its carbohydrate, as lactose (estimated; sweetened and flavoured dairy excluded): milk sugar is lactose, and aged cheeses that fermented it away publish 0.
2. **Borrowed from the species**: the median, per gram of dry matter, of every measured value of the same food (`species.mjs` resolves a food name to a species), from the tables and the literature files in `sources/`, scaled to the food's own dry matter, so dried, fresh and flour forms share one measurement. Values measured on cooked or canned food, in the literature or a table food named so, count only when the species has no uncooked one. A literature value without a moisture figure takes the species' water for its state; a raw nut, seed, grain or dried pulse is taken as sold dry, and bread and gnocchi as sold moist. Species are split where one name covers foods with very different FODMAPs: Agaricus mushrooms from the other mushrooms, cashew and pistachio from the low-GOS tree nuts, sweet corn from maize grain, zucchini from winter squash, brown kelps (mannitol) from red seaweeds, silken tofu (which keeps the soy milk's GOS) from pressed tofu, fenugreek (a legume) from the seed spices.
3. **Borrowed from the botanical family**: the same median over the species' family (onion family, wheat tribe, pulses, stone and pome fruit, mushrooms, …), scaled by a processing factor where the species has had a step its family has not (yeast bread keeps about half the flour's fructans). This and the species step are the compiler rules of Liljebo 2020.
4. **None by nature** (estimated): lactose outside dairy, and fructans, GOS and polyols in animal foods, fats and oils, plain sugars, salt, water and spirits, and purified isolates and starches (protein isolates, arrowroot, psyllium). Plant-based dairy substitutes are plant foods, not dairy.
5. **Category default** (estimated): the median per gram of dry matter over the food's USDA category, the onion family and inulin roots left out as outliers.

`scripts/import-fodmap-open.mjs` converts the two compilations that ship as data files (IFCT 2017, the FiberTAG repertoire) into source files; the others are transcribed by hand from the papers' tables.

## Literature sources

Each file in `sources/` holds one publication's per-food values.

## Source file format

`sources/<first-author-year>.json`:

```json
{
  "ref": { "authors": "Muir JG, Rose R, …", "year": 2009, "title": "…", "journal": "J Agric Food Chem", "doi": "10.1021/jf802700e", "licence": "© ACS; single values with citation" },
  "method": "HPLC-ELSD (sugars, polyols, GOS); Megazyme K-FRUC (fructans)",
  "foods": [
    { "name": "Onion, white", "state": "raw", "table": "Table 2", "n": 3, "basis": "fresh",
      "fructan_g": 1.1, "raffinose_g": 0, "fructose_g": 0.9, "glucose_g": 1.2, "sorbitol_g": 0, "mannitol_g": 0 }
  ]
}
```

- `name`: English, in the "Head, qualifier" style of the merged list ("Beans, kidney, dried"); the paper's own name goes in `nameOriginal` when it differs.
- `state`: `raw`, `dried`, `flour`, `canned`, `frozen`, `cooked-drained`, `cooked`, `sprouted`, `fermented`, `roasted`, `as-sold` (a processed food such as bread or pasta, as bought).
- `basis`: `fresh` (per 100 g food as analysed) or `dry` (per 100 g dry matter, with `moisture_g` when the paper gives it).
- Components in g per 100 g, as published, converted from mg or per-serving values: `fructan_g` (total fructans), `fos_g` and `inulin_g` when only those are reported (recorded, but they lend no fructan value: only a total-fructan assay counts), `raffinose_g`, `stachyose_g`, `verbascose_g`, `ajugose_g`, `gos_g` when only a total is reported, `fructose_g`, `glucose_g`, `lactose_g`, `sorbitol_g`, `mannitol_g`. A component below the detection limit is 0 and noted; a component not analysed is omitted.
- `table` names where in the paper the value sits; `n` the number of samples; `note` anything a reader needs (variety, mean of several cultivars, range).

## References

- **FSANZ** (2025). *Australian Food Composition Database, Release 3* — inulin, raffinose, stachyose, sorbitol and mannitol columns.
- **Alowo, D., Olum, S., Mukisa, I.M., Ongeng, D.** (2025). *Effect of thermal and non-thermal processing on fermentable oligo-di-monosaccharides and polyols (FODMAPs) content in millet, sorghum, soybean and sesame varieties*. Frontiers in Nutrition 12:1520510. https://doi.org/10.3389/fnut.2025.1520510 — raw, roasted and malted grains and seeds, CC BY 4.0.
- **Torbica, A.M., Miljić, M., Radosavljević, M.** (2025). *FODMAP profile of wholegrain pasta*. Foods 14(4):667. https://doi.org/10.3390/foods14040667 — commercial dry pastas: short-chain FOS, GOS, sugars and polyols, CC BY 4.0.
- **Torbica, A.M., Vujasinović, V., Miljić, U., Radivojević, G., Filipčev, B., Miljić, M., Radosavljević, M.** (2025). *Successful strategy in creating low-FODMAP wholegrain bread — simple and global*. Foods 14(2):304. https://doi.org/10.3390/foods14020304 — control wholegrain wheat and rye breads, CC BY 4.0.
- **Natale, A., Fiori, F., Turati, F., La Vecchia, C., Parpinel, M., Rossi, M.** (2025). *Quantification of naturally occurring prebiotics in selected foods*. Nutrients 17(4):683. https://doi.org/10.3390/nu17040683
- **Ferjančič, B., Korošec, M., Kočevar Baloh, A., Bertoncelj, J.** (2024). *Fructan content in most commonly consumed Slovenian foods and estimation of daily fructan consumption*. Frontiers in Nutrition 11:1446771. https://doi.org/10.3389/fnut.2024.1446771
- **Pejcz, E., Wojciechowicz-Budzisz, A., Spychaj, R., Gil, Z., Harasym, J.** (2024). *Fructan concentrations in cooked cereal grains as a nutritional consideration for low-FODMAP diet*. Molecules 29(2):282. https://doi.org/10.3390/molecules29020282
- **Pitsch, J., Sandner, G., Huemer, J., Huemer, M., Huemer, S., Weghuber, J.** (2021). *FODMAP fingerprinting of bakery products and sourdoughs: quantitative assessment and content reduction through fermentation*. Foods 10(4):894. https://doi.org/10.3390/foods10040894 — Austrian breads and flours (FOS fractions and free fructose), CC BY 4.0.
- **Liljebo, T., Störsrud, S., Andreasson, A.** (2020). *Presence of FODMAPs in commonly eaten foods: extension of a database to indicate dietary FODMAP content and calculation of intake in the general population from food diary data*. BMC Nutrition 6:47. https://doi.org/10.1186/s40795-020-00374-3 — the compiler rules (same food in another form, botanical family, none by nature).
- **Neyrinck, A.M., et al.** (2020). *Development of a repertoire and a food frequency questionnaire for estimating dietary fiber intake considering prebiotics: input from the FiberTAG project*. Nutrients 12(9):2824. https://doi.org/10.3390/nu12092824 — Table S2, CC BY 4.0.
- **Pejcz, E., Spychaj, R., Gil, Z.** (2020). *Technological methods for reducing the content of fructan in rye bread*. European Food Research and Technology 246:1839–1846. https://doi.org/10.1007/s00217-020-03537-5 — rye flours and breads, total fructan, CC BY 4.0.
- **Pejcz, E., Spychaj, R., Gil, Z.** (2019). *Technological methods for reducing the content of fructan in wheat bread*. Foods 8(12):663. https://doi.org/10.3390/foods8120663 — wheat flours, yeast and sourdough breads, total fructan, CC BY 4.0.
- **Tuck, C.J., Ly, E., Bogatyrev, A., Costetsou, I., Gibson, P.R., Barrett, J.S., Muir, J.G.** (2018). *Fermentable short chain carbohydrate (FODMAP) content of common plant-based foods and processed foods suitable for vegetarian- and vegan-based eating patterns*. Journal of Human Nutrition and Dietetics. https://doi.org/10.1111/jhn.12546 — spirulina, agar and kelp noodles free of FODMAPs.
- **Lisciani, S., Gambelli, L., Durazzo, A., Marconi, S., Camilli, E., Rossetti, C., Gabrielli, P., Aguzzi, A., Temperini, O., Marletta, L.** (2017). *Carbohydrates components of some Italian local landraces: garlic (Allium sativum L.)*. Sustainability 9(10):1922. https://doi.org/10.3390/su9101922 — garlic fructan and sugars per dry matter, CC BY 4.0.
- **Longvah, T., et al.** (2017). *Indian Food Composition Tables 2017*. National Institute of Nutrition, ICMR, Hyderabad — raffinose, stachyose, verbascose and ajugose.
- **Varney, J., et al.** (2017). *FODMAPs: food composition, defining cutoff values and international application*. Journal of Gastroenterology and Hepatology 32(S1):53–61. https://doi.org/10.1111/jgh.13698 — the per-serving cut-offs.
- **Prichard, R., Rossi, M., Muir, J., Yao, C., Whelan, K., Lomer, M.** (2016). *Fermentable oligosaccharide, disaccharide, monosaccharide and polyol content of foods commonly consumed by ethnic minority groups in the United Kingdom*. International Journal of Food Sciences and Nutrition. https://doi.org/10.3109/09637486.2016.1163328 — chana dal, fenugreek seed, guava, karela, tamarind.
- **Mudannayake, D.C., Wimalasiri, K.M.S., Silva, K.F.S.T., Ajlouni, S.** (2015). *Selected Sri Lankan food plants and other herbs as potential sources of inulin-type fructans*. Journal of the National Science Foundation of Sri Lanka 43(1):35–43. https://doi.org/10.4038/jnsfsr.v43i1.7913 — total fructan (AOAC 999.03) in roots, tubers and alliums.
