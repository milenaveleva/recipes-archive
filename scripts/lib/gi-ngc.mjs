/**
 * Non-glycemic carbohydrate (g / 100 g) hidden inside a food's available carbohydrate:
 * the part of carbs − fibre − polyols that is not digested to glucose.
 *
 * - Fructans and galacto-oligosaccharides (src/data/fodmap.json), for tables whose
 *   carbohydrate is by difference and whose fibre method (AOAC 985.29 / 991.43) does not
 *   recover them: USDA and USDA-derived records, CA-CNF, TW-FDA, BR-TACO, AU-AFCD.
 *   Tables that report available carbohydrate as measured sugars + starch (BLS, Ciqual,
 *   CoFID, Fineli, Matvaretabellen, Livsmedelsverket, Swiss, CREA, INSA) never held them,
 *   and JP-MEXT / DK-FRIDA measure fibre by AOAC 2011.25, which includes them (Phillips
 *   2019), so neither is subtracted twice.
 * - Citric acid of lemon and lime, for the same by-difference tables (Penniston 2008), unless
 *   the food carries its measured organic acids (`organicAcids_g`, src/data/organic-acids.json),
 *   which the bundle has already taken out of a by-difference carbohydrate
 *   (scripts/lib/organic-acids.mjs).
 * - The reviewed per-food values of src/data/gi-overrides.json (organic-acid salts and
 *   carbohydrate a table counts by difference that is fibre).
 *
 * The subtraction never takes a food below its measured sugars, which are glycemic.
 */
const BY_DIFFERENCE = new Set([undefined, 'CA-CNF', 'TW-FDA', 'BR-TACO', 'AU-AFCD']);

const NATIONAL = /^[A-Z]{2}-[A-Z]+$/;

/**
 * The composition table whose carbohydrate method a record follows: a national record's
 * tag, the table a custom record (fdcId 9000xxx) copies its values from, else USDA
 * (FoundationFoods / SR Legacy / FNDDS / Branded label data, carbohydrate by difference).
 */
export function carbTableOf(food) {
  const source = food.source;
  if (source == null) return undefined;
  if (NATIONAL.test(source)) return source;
  if (/^MEXT\b|Standard Tables of Food Composition in Japan/.test(source)) return 'JP-MEXT';
  if (/^Taiwan FDA/.test(source)) return 'TW-FDA';
  return undefined;
}

// Penniston 2008 (ion chromatography): citric acid 1.44 g/oz lemon juice, 1.38 g/oz lime
// juice; 1 US fl oz = 29.57 ml and juice ≈ 1.03 g/ml, so g per 100 g.
const CITRIC_G = { lemon: (1.44 / 29.57 / 1.03) * 100, lime: (1.38 / 29.57 / 1.03) * 100 };

export function citricAcidOf(food) {
  const name = (food.description ?? '').toLowerCase();
  if (/lemon grass|lemongrass|peel|zest|lemonade|curd/.test(name)) return 0;
  if (/^lemons?\b|^lemon juice|^juice, lemon/.test(name)) return CITRIC_G.lemon;
  if (/^limes?\b|^lime juice|^juice, lime/.test(name)) return CITRIC_G.lime;
  return 0;
}

export const availableOf = (n) => Math.max(0, (n.carbs_g ?? 0) - (n.fiber_g ?? 0) - (n.polyol_g ?? 0));

/**
 * { ngc, parts } — the non-glycemic grams per 100 g and what they are made of.
 * `fodmap` is the food's fodmap.json entry, `override` its gi-overrides.json entry.
 */
export function nonGlycemicCarbOf(food, fodmap, override) {
  const n = food.n ?? {};
  const avail = availableOf(n);
  if (override?.ngc === 'all') return { ngc: avail, parts: { override: avail } };
  const parts = {};
  if (typeof override?.ngc === 'number') parts.override = override.ngc;
  if (BY_DIFFERENCE.has(carbTableOf(food))) {
    const [fructan = 0, gos = 0] = fodmap?.v ?? [];
    if (fructan + gos > 0) parts.oligosaccharides = fructan + gos;
    const citric = Number.isFinite(n.organicAcids_g) ? 0 : citricAcidOf(food);
    if (citric > 0) parts.organicAcids = citric;
  }
  const want = Object.values(parts).reduce((a, b) => a + b, 0);
  const floor = Math.min(avail, Math.max(0, n.sugar_g ?? 0));
  const ngc = Math.max(0, Math.min(want, avail - floor));
  return { ngc: Math.round(ngc * 1000) / 1000, parts };
}
