/**
 * Shared types for the recipe compute engine.
 *
 * The engine is framework-agnostic and isomorphic: it runs in the browser
 * during in-app authoring and at build time for validation, with no Astro or
 * DOM dependencies. Field names mirror the `nutrition.perServing` block in
 * `src/content.config.ts` so computed results drop straight into frontmatter.
 */

/** Coarse physical dimension of a measurement unit. */
export type Dimension = 'mass' | 'volume' | 'temperature' | 'count';

/**
 * Per-100g nutrient values for a single matched food (the USDA FoodData
 * Central basis). Every field is optional — a missing field means the source
 * food has no datum for it (treated as unknown, never silently as zero).
 */
export interface NutrientVector {
  energyKcal?: number;
  energyKj?: number;
  protein_g?: number;
  fat_g?: number;
  satFat_g?: number;
  /** Monounsaturated fat (USDA #645). Anti-inflammatory fat-quality signal (fii.ts). */
  monoFat_g?: number;
  /** Long-chain omega-3 fatty acids: eicosapentaenoic (EPA, 20:5 n-3) and docosahexaenoic (DHA, 22:6 n-3). */
  epa_g?: number;
  dha_g?: number;
  /** Polyunsaturated fat (USDA #646). Anti-inflammatory fat-quality signal (fii.ts). */
  polyFat_g?: number;
  /** Trans fat (USDA #605). Pro-inflammatory fat-quality signal (fii.ts). */
  transFat_g?: number;
  /** Carbohydrate, by difference (USDA #205). */
  carbs_g?: number;
  fiber_g?: number;
  sugar_g?: number;
  /** Sugar alcohols / polyols; subtracted from available carbohydrate when present. */
  polyol_g?: number;
  /**
   * Organic acids (citric, malic, acetic, lactic …), the table's organic-acid total
   * (src/data/organic-acids.json: Ciqual, Fineli, MEXT). Never part of `carbs_g`; counted in
   * energy at 3 kcal / 13 kJ per g (Regulation (EU) 1169/2011 Annex XIV).
   */
  organicAcids_g?: number;
  sodium_mg?: number;
  /*
   * Polyphenol subclasses (mg aglycone/100g), merged by fdcId from src/data/polyphenols.json
   * (USDA Flavonoid Database R3.3; olive tyrosols from Phenol-Explorer) — NOT USDA nutrient
   * columns. Read by the inflammation score's carrier parameter (fii.ts).
   */
  anthocyanidins_mg?: number;
  flavan3ols_mg?: number;
  flavanones_mg?: number;
  flavones_mg?: number;
  flavonols_mg?: number;
  tyrosols_mg?: number;
  /** Soy isoflavones (daidzein + genistein + glycitein, aglycone equivalents; Phenol-Explorer). */
  isoflavones_mg?: number;
  /* Medium-chain saturated fatty acids (USDA #607–611). */
  fa4_0_g?: number;
  fa6_0_g?: number;
  fa8_0_g?: number;
  fa10_0_g?: number;
  fa12_0_g?: number;
  /* The carotenoids the inflammation score credits (USDA #334, #337, #338). */
  betaCryptoxanthin_ug?: number;
  lycopene_ug?: number;
  luteinZeaxanthin_ug?: number;
  /**
   * Beta-carotene (µg/100 g; USDA #321 and the other tables' pure β-carotene), merged by fdcId
   * from src/data/beta-carotene.json — not a food-database column. Read by the inflammation
   * score's carotenoid parameter (fii.ts).
   */
  betaCarotene_ug?: number;
  /**
   * Protein-bound Nε-(carboxymethyl)lysine (mg/100 g of the food as eaten), a dietary advanced
   * glycation end-product, measured for the food in its cooking state (Zhang 2024; set after
   * cooking by src/core/dietaryAge.ts from src/data/dietary-age.json) — not a food-database column.
   * Read by the dietary-AGE adjustment of the inflammation score (fii.ts).
   */
  cml_mg?: number;
  /** Alpha-linolenic acid (18:3 n-3, USDA #851, else #619), the plant omega-3 the inflammation score credits at low weight. */
  ala_g?: number;
  /* Micronutrients to encourage, read by the NRF9.3 nutrient-balance score
   * (src/core/balance.ts). Units match the USDA data and the FDA 2016 Daily
   * Values (vitamin A as µg RAE, vitamin E as mg α-tocopherol). */
  vitA_ug?: number;
  vitC_mg?: number;
  vitE_mg?: number;
  calcium_mg?: number;
  iron_mg?: number;
  potassium_mg?: number;
  magnesium_mg?: number;
  /* The remaining USDA columns the bundled foods carry. Not read by any score directly;
   * typed so the cooking step (cooking.ts) applies retention to — and books the cooked
   * mass change as — the full vector. */
  water_g?: number;
  cholesterol_mg?: number;
  alcohol_g?: number;
  caffeine_mg?: number;
  phosphorus_mg?: number;
  zinc_mg?: number;
  copper_mg?: number;
  manganese_mg?: number;
  selenium_ug?: number;
  vitD_ug?: number;
  vitK_ug?: number;
  thiamin_mg?: number;
  riboflavin_mg?: number;
  niacin_mg?: number;
  pantothenicAcid_mg?: number;
  vitB6_mg?: number;
  folate_ug?: number;
  /** Folate as dietary folate equivalents (µg DFE: food folate + 1.7 × folic acid), USDA nutrient 435. */
  folateDfe_ug?: number;
  vitB12_ug?: number;
  choline_mg?: number;
}

/**
 * Macro fields aggregated by simple mass-weighted summation into the per-serving
 * panel. Energy is summed separately (kcal/kJ reconciliation) and polyols are
 * read inline for the available-carbohydrate derivation; the micronutrients in
 * NutrientVector are aggregated by the scoring engine (score.ts), not here, so
 * this stays the explicit macro set the per-serving panel displays.
 */
export type SummableNutrient =
  | 'protein_g'
  | 'fat_g'
  | 'satFat_g'
  | 'carbs_g'
  | 'fiber_g'
  | 'sugar_g'
  | 'sodium_mg';

/**
 * One recipe ingredient resolved to a metric weight and (optionally) the
 * per-100g nutrients of its confirmed food match. `nutrients` is null/absent
 * when the ingredient has not been matched yet.
 */
export interface ResolvedIngredient {
  grams: number | null;
  excludeFromNutrition?: boolean;
  nutrients?: NutrientVector | null;
}

/**
 * Per-serving macros. Mirrors `nutrition.perServing` in the content schema.
 * A field is present only when at least one contributing food supplied it.
 */
export interface PerServingMacros {
  energyKcal?: number;
  energyKj?: number;
  protein_g?: number;
  carbs_g?: number;
  fiber_g?: number;
  availableCarb_g?: number;
  sugar_g?: number;
  fat_g?: number;
  satFat_g?: number;
  sodium_mg?: number;
}

/** Result of a metric-conversion attempt for a quantity + unit. */
export interface MetricAmount {
  /** Weight in grams, when the unit is a mass unit. Volume weight is resolved
   *  later from the matched food's USDA portion, not estimated here. */
  grams: number | null;
  /** Volume in millilitres, when the unit is a volume. */
  milliliters: number | null;
  dimension: Dimension | null;
}

/** A parsed ingredient line, before any food match. */
export interface ParsedLine {
  raw: string;
  quantity: number | null;
  quantity2: number | null;
  /** Unit exactly as written (provenance), e.g. "cups", "oz". */
  unit: string | null;
  /** Canonical unit id used for conversion, e.g. "cup", "ounce". */
  unitId: string | null;
  item: string;
  note?: string;
  isGroupHeader: boolean;
}

/** A recipe extracted from a web page, normalised to raw lines + step text. */
export interface ExtractedRecipe {
  title?: string;
  description?: string;
  imageUrl?: string;
  ingredients: string[];
  instructions: string[];
  prepTime?: string;
  cookTime?: string;
  totalTime?: string;
  servings?: number;
  yield?: string;
  author?: string;
  cuisine?: string;
  course?: string;
  sourceName?: string;
  sourceUrl?: string;
}
