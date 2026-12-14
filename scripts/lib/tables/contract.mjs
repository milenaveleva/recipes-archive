/**
 * The shared shape every food-composition table reader returns, so the combined food database
 * can be built from all of them by one merge step.
 *
 * A reader is `scripts/lib/tables/<id>.mjs` (ids as in scripts/food-tables.json) exporting
 * `readTable({ root })`, where `root` is the raw-data directory `scripts/data-raw/tables/<id>/`.
 * It returns every food the table publishes (no ingredient filtering: that is the review step
 * after reading), each as a TableFood:
 *
 *   {
 *     source:     SOURCES[id].source, e.g. "FR-CIQUAL"
 *     code:       the table's own food code, as a string
 *     fdcId:      SOURCES[id].band + a number derived from the code (USDA keeps its own fdcId);
 *                 unique within the table and below the next band
 *     name:       English name in the USDA "Head, qualifier, state" style when the table
 *                 publishes one, else null (curated later; never machine-translated)
 *     nameNative: the table's own-language name (null for English-only tables)
 *     group:      the table's own food group label (its own language is fine)
 *     category:   the closest USDA food category name (e.g. "Vegetables and Vegetable Products"),
 *                 mapped from `group`; null when no mapping fits
 *     kind:       "food" for a single food or ingredient, "dish" for a recipe or composite the
 *                 table marks as such, "unknown" when the table does not say
 *     per100g:    NutrientVector fields (below), per 100 g edible portion, as published values
 *                 converted to USDA's definitions; an unknown value is omitted, a trace is 0
 *     quality:    { field: "analytical" | "calculated" | "borrowed" | "estimated" } for the
 *                 fields whose provenance the table states (omit fields it does not state)
 *     energyBasis:"table" (the table's own published energy) or "EU-1169" (computed with
 *                 scripts/lib/eu-energy.mjs because the table publishes none on that basis)
 *     portions:   [{ label, grams }] household measures when the table publishes them, else []
 *   }
 *
 * USDA definitions every reader converts to (see the existing readers in scripts/lib/*.mjs for
 * worked conversions):
 *   - carbs_g: total carbohydrate by difference = available carbohydrate (as weight, not
 *     monosaccharide equivalents) + dietary fibre (AOAC total dietary fibre, not NSP)
 *   - sugar_g: total sugars by weight; polyol_g: sugar alcohols
 *   - vitA_ug: µg RAE = retinol + β-carotene/12 + other provitamin-A carotenoids/24
 *   - vitE_mg: α-tocopherol only; folate is not stored
 *   - satFat_g / monoFat_g / polyFat_g / transFat_g: total fatty-acid classes per 100 g food
 *     (convert per-100 g-fatty-acid tables with their conversion factor); epa_g C20:5 n-3,
 *     dha_g C22:6 n-3, ala_g C18:3 n-3
 *   - sodium_mg (from salt only when sodium is absent: salt / 2.5 × 1000)
 *   - FODMAP components, by weight: fructose_g, glucose_g and lactose_g are the free (mono- or
 *     di-)saccharides (lactose as anhydrous lactose; a monohydrate value / 1.05); sorbitol_g and
 *     mannitol_g the single polyols; fructan_g total fructans (inulin, oligofructose and FOS,
 *     kestose upward); gos_g the raffinose-family galacto-oligosaccharides (raffinose +
 *     stachyose + verbascose + ajugose), summed over the parts the table publishes.
 *   - energyKcal / energyKj: the table's own values when published (energyBasis "table")
 */

/** Source tag and fdcId band per table id. USDA records keep their own fdcIds (band 0). */
export const SOURCES = {
  usda: { source: 'US-FDC', band: 0 },
  mext: { source: 'JP-MEXT', band: 81_000_000 },
  ciqual: { source: 'FR-CIQUAL', band: 82_000_000 },
  cofid: { source: 'UK-COFID', band: 83_000_000 },
  afcd: { source: 'AU-AFCD', band: 84_000_000 },
  swiss: { source: 'CH-SWISS', band: 85_000_000 },
  cnf: { source: 'CA-CNF', band: 87_000_000 },
  taiwan: { source: 'TW-FDA', band: 88_000_000 },
  fineli: { source: 'FI-FINELI', band: 89_000_000 },
  sweden: { source: 'SE-SLV', band: 91_000_000 },
  norway: { source: 'NO-MVT', band: 92_000_000 },
  taco: { source: 'BR-TACO', band: 93_000_000 },
  bls: { source: 'DE-BLS', band: 94_000_000 },
  frida: { source: 'DK-FRIDA', band: 86_000_000 },
  tca: { source: 'PT-INSA', band: 95_000_000 },
  crea: { source: 'IT-CREA', band: 96_000_000 },
};

/** Every per100g field a reader may emit, with its unit in the name. */
export const NUTRIENT_FIELDS = [
  'energyKcal', 'energyKj', 'water_g', 'protein_g', 'fat_g', 'satFat_g', 'monoFat_g', 'polyFat_g', 'transFat_g',
  'epa_g', 'dha_g', 'ala_g', 'fa4_0_g', 'fa6_0_g', 'fa8_0_g', 'fa10_0_g', 'fa12_0_g', 'cholesterol_mg',
  'carbs_g', 'fiber_g', 'sugar_g', 'polyol_g', 'sodium_mg', 'potassium_mg', 'calcium_mg', 'magnesium_mg', 'iron_mg',
  'vitA_ug', 'vitC_mg', 'vitE_mg', 'betaCryptoxanthin_ug', 'lycopene_ug', 'luteinZeaxanthin_ug',
  'fructose_g', 'glucose_g', 'lactose_g', 'sorbitol_g', 'mannitol_g', 'fructan_g', 'gos_g',
];

const KINDS = new Set(['food', 'dish', 'unknown']);
const QUALITY = new Set(['analytical', 'calculated', 'borrowed', 'estimated']);

/** Problems with one TableFood (empty when it conforms); `id` is the table id. */
export function checkTableFood(food, id) {
  const out = [];
  const src = SOURCES[id];
  if (!src) return [`unknown table id ${id}`];
  if (food.source !== src.source) out.push(`source ${food.source} ≠ ${src.source}`);
  if (typeof food.code !== 'string' || !food.code) out.push('code must be a non-empty string');
  if (!Number.isInteger(food.fdcId)) out.push('fdcId must be an integer');
  else if (src.band && (food.fdcId < src.band || food.fdcId >= src.band + 1_000_000)) out.push(`fdcId ${food.fdcId} outside band ${src.band}`);
  if (food.name !== null && (typeof food.name !== 'string' || !food.name.trim())) out.push('name must be a string or null');
  if (food.name === null && !food.nameNative) out.push('a food needs name or nameNative');
  if (!KINDS.has(food.kind)) out.push(`kind ${food.kind}`);
  if (!['table', 'EU-1169'].includes(food.energyBasis)) out.push(`energyBasis ${food.energyBasis}`);
  if (!Array.isArray(food.portions)) out.push('portions must be an array');
  for (const [k, v] of Object.entries(food.per100g ?? {})) {
    if (!NUTRIENT_FIELDS.includes(k)) out.push(`unknown field ${k}`);
    else if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) out.push(`${k} = ${v}`);
  }
  for (const [k, v] of Object.entries(food.quality ?? {})) {
    if (!NUTRIENT_FIELDS.includes(k) || !QUALITY.has(v)) out.push(`quality ${k}=${v}`);
  }
  const p = food.per100g ?? {};
  const solids = ['water_g', 'protein_g', 'fat_g', 'carbs_g'].reduce((s, k) => s + (p[k] ?? 0), 0);
  if (solids > 105) out.push(`water + protein + fat + carbs = ${solids.toFixed(1)} g > 105 g`);
  return out;
}
