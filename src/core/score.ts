/**
 * Orchestrates the recipe scoring engines: from resolved ingredients (cooked, as-eaten metric
 * weight + per-100g nutrients + a GI value and Nutri-Score entry for the matched food) it produces the glycemic, Nutri-Score and inflammation
 * block stored in recipe frontmatter and shown by the score medallions.
 *
 * GI/GL is the carb-weighted composite of each food identity's GI, with GL banded per serving
 * (gi.ts); Nutri-Score is the 2023 algorithm in its general, beverage or fats/oils/nuts/seeds
 * variant, on the dish's per-100 g composition as eaten (nutriscoreDish.ts, nutriscore.ts);
 * inflammation scores the dish's pooled cooked composition per 100 kcal (fii.ts +
 * inflammation.ts) plus a bounded aromatic adjustment (aromatics.ts); the dietary-AGE dial reads the
 * same pooled cooked composition's CML per 100 kcal (ageDial.ts). All figures are estimates.
 *
 * Nutri-Score's basis is the whole dish as eaten, retained water included (nutriscoreDish.ts).
 * NRF9.3 reads ratios per 100 kcal over the nutrition-contributing mass (`basisGrams`, the
 * cooked mass of foods carrying a usable energy value), so water never moves it. A food that
 * omits a field contributes 0 to that field's sum but still counts in the basis; NRF9.3
 * imputes each of its twelve nutrients a food omits from the dish's own per-kcal density of
 * it (see the balance block below). Foods flagged excludeFromNutrition are left out entirely.
 */
import { availableCarbOf, energyKcalOf } from './nutrition';
import { round } from './num';
import { computeGlycemics, CARB_EPSILON_G, type Glycemics, type GiCarbSource } from './gi';
import type { NutriCategory, NutriGrade } from './nutriscore';
import { dishNutriScore, MIN_COVERAGE, negligibleZero, type NutriDishResult, type NutriFood } from './nutriscoreDish';
import { computeInflammation, type Inflammation } from './inflammation';
import { freeSugarFraction, type FiiItem, type Prep } from './fii';
import { aromaticAdjustment } from './aromatics';
import { computeDietaryAge, type AgeItem, type DietaryAgeResult } from './ageDial';
import type { CmlValue } from './dietaryAge';
import { BALANCE_LOW_DATA_COVERAGE, computeBalance, type BalanceResult } from './balance';
import { computeProcessing, promoteNova, type ProcessingItem, type ProcessingResult, type NovaGroup } from './processing';
import type { NutrientVector } from './types';
import type { FodmapResult } from './fodmap';
import { addMicronutrients, emptyMicronutrientTotals, micronutrientHighlights } from './micronutrients';

/** GI source citation for the composite estimate (all GI values cite this). */
export const GI_SOURCE = 'Atkinson 2021 / 2008 GI tables by reviewed food identity; carb-weighted composite (estimate)';

/** Sorbitol's GI (Livesey 2003), for a polyol-bearing food with no polyol profile. */
export const POLYOL_DEFAULT_GI = 9;

/**
 * One recipe ingredient resolved for scoring: metric weight, the matched food's
 * per-100g nutrients, its published GI, and whether it counts toward Nutri-Score's
 * fruit/vegetables/legumes share. The inflammation score is computed from `nutrients`
 * (fii.ts), not carried here; `fdcId` lets it find the matched food's class (free sugar, trans origin, matrix).
 */
export interface ScoredIngredient {
  grams: number | null;
  excludeFromNutrition?: boolean;
  nutrients?: NutrientVector | null;
  /** USDA fdcId of the matched food: its free-sugar, trans-origin, dairy and aromatic class (fii.ts). */
  fdcId?: number | null;
  /** Whether the fruit or vegetable is blended or juiced (re-classifies its sugars as free). */
  prep?: Prep | null;
  /** Cooking method as stored on the ingredient (the nutrients are already cooked by it). */
  cooking?: string | null;
  /** Published GI of the matched food, or null when unknown. */
  gi?: number | null;
  /** Whether that GI is the food's own measured value (giConfidence measured), not a proxy. */
  giMeasured?: boolean;
  /** Share of the food's available carbohydrate that is not glycemic (fructans, GOS, organic acids). */
  giNonGlycemicShare?: number;
  /** GI of the food's polyols (Livesey 2003); null or absent = sorbitol's. */
  polyolGi?: number | null;
  /** The matched food's Nutri-Score entry (src/data/nutriscore-foods.json): FVL factor, class. */
  nutri?: NutriFood | null;
  /** Whether the line's cooking liquid stays in the dish (`kept`, the default for water) or is poured off. */
  liquid?: 'kept' | 'drained' | null;
  /**
   * The ingredient's weight as written, before any cooking yield (`grams` is the cooked,
   * as-eaten mass). The aromatic adjustment's culinary doses read it. Defaults to `grams`.
   */
  rawGrams?: number | null;
  /** Matched food's NOVA processing group, energy-weighted into the processing score. */
  nova?: NovaGroup | null;
  /** The ingredient's original line; its processing markers can raise `nova` (processing.ts). */
  raw?: string | null;
  /** Matched food's description: a marker naming the product that food already is defers to its reviewed `nova`. */
  foodDescription?: string | null;
  /** Protein-bound CML of the line per 100 g of `grams` (dietaryAge.ts); absent = unknown. */
  cml?: CmlValue;
  /** The ingredient's name ("walnuts"), naming it among the dish's energy sources. */
  item?: string | null;
}

/** The twelve fields the NRF9.3 nutrient-balance score reads (its coverage is the least reported). */
const BALANCE_FIELDS = [
  'protein', 'fiber', 'vitA', 'vitC', 'vitE', 'calcium', 'iron', 'potassium', 'magnesium',
  'satFat', 'freeSugar', 'sodium',
] as const satisfies readonly Field[];

export type BalanceField = (typeof BALANCE_FIELDS)[number];

/** One ingredient's share of the dish's energy (a balance-score explanation). */
export interface EnergySource {
  name: string;
  /** Whole percent of the dish's energy. */
  pct: number;
}

/** The nutrient-balance result plus what explains it. */
export type BalanceDetail = BalanceResult & {
  /** Least share of the dish's energy that reports a nutrient, across the twelve it reads. */
  coverage: number;
  /** The nutrients under BALANCE_LOW_DATA_COVERAGE of the dish's energy reports, when any. */
  underReported?: BalanceField[];
  /** The ingredients supplying the most energy, largest first (at most three, each ≥ 5 %). */
  energySources: EnergySource[];
};

export interface ScoreResult {
  glycemic?: Glycemics & { gi_source: string };
  /** Nutri-Score plus `coverage`; no grade (`withheld`) when coverage is under MIN_COVERAGE. */
  nutriScore?: NutriScoreBlock;
  inflammation?: Inflammation;
  /** Dietary AGEs: CML per 100 kcal over the measured ingredients, rated 1–10 (ageDial.ts). */
  dietaryAge?: DietaryAgeResult;
  balance?: BalanceDetail;
  processing?: ProcessingResult;
  /** Per-serving %DV of each vitamin and mineral at or above the good-source threshold (micronutrients.ts). */
  micronutrients?: Record<string, number>;
  /** FODMAP estimate per serving (fodmap.ts). */
  fodmap?: FodmapResult;
}

/** The stored Nutri-Score block: the dish result, or a withheld grade on too little data. */
export type NutriScoreBlock = Omit<NutriDishResult, 'grade' | 'points'> & {
  grade?: NutriGrade;
  points?: number;
  withheld?: boolean;
  /**
   * Internal, set only when `withheld`: the points computed on the low coverage. Never stored
   * nor shown as a grade; the ingredient-share attribution (src/lib/recipeLab.ts) reads it so a
   * line's share follows the nutrition it adds, not the coverage it lifts.
   */
  withheldPoints?: number;
};

/**
 * Scoring options for the recipe. The Nutri-Score category and flags are derived from the
 * course and the ingredients (nutriscoreDish.ts); `nutriCategory` overrides the category.
 */
export interface ScoreOptions {
  /** Nutri-Score category override (frontmatter `nutriCategory`); absent = derived. */
  nutriCategory?: NutriCategory;
  /** The recipe's course (free text); picks the Nutri-Score category. */
  course?: string | null;
  /** The recipe's title; picks the Bognár baking loss of a baked dough (nutriscoreDish.ts). */
  title?: string | null;
}

/**
 * Per-100g nutrient fields of the NRF9.3 nutrient-balance basis (energy, sugar, protein,
 * fibre, total fat for the saturated-fat clamp, the limits and the 7 encouraged
 * micronutrients). The array is the single source; `Field` is derived from it.
 */
const FIELDS = [
  'energyKcal', 'sugar', 'freeSugar', 'satFat', 'fat', 'protein', 'fiber',
  'sodium', 'vitA', 'vitC', 'vitE', 'calcium', 'iron', 'potassium', 'magnesium',
] as const;
type Field = (typeof FIELDS)[number];

/** Compute the glycemic, Nutri-Score and inflammation block for a recipe. */
export function computeScores(
  ingredients: ScoredIngredient[],
  servings: number,
  options: ScoreOptions = {},
): ScoreResult {
  const carbSources: GiCarbSource[] = [];
  const inflammationItems: FiiItem[] = [];
  const ageItems: AgeItem[] = [];
  const processingItems: ProcessingItem[] = [];

  // Per-nutrient sums, the mass of foods that reported each (so a missing field is
  // excluded rather than counted as zero), and for NRF's per-kcal imputation the energy
  // of the reporting foods and the part of the sum those energy-bearing foods carry.
  const zero = () => Object.fromEntries(FIELDS.map((f) => [f, 0])) as Record<Field, number>;
  const acc: Accumulator = { sum: zero(), mass: zero(), seenKcal: zero(), energeticSum: zero() };
  const { sum, mass } = acc;
  let basisGrams = 0; // mass of foods in the NRF basis (those with energy)
  const micros = emptyMicronutrientTotals();
  const energyByName = new Map<string, number>(); // dish energy (kcal) per ingredient name

  for (const ing of ingredients) {
    if (ing.excludeFromNutrition) continue;
    const grams = ing.grams;
    const weighed = grams != null && grams > 0;

    // The food's absolute energy contribution (kcal), shared by the two
    // energy-weighted scores below; null when the food carries no usable energy.
    const kcalPer100 = ing.nutrients ? energyKcalOf(ing.nutrients) : null;
    const energyKcal = weighed && kcalPer100 != null ? (kcalPer100 * grams) / 100 : null;

    // Processing: the food's NOVA group (raised by explicit markers in the original
    // line, e.g. "puff pastry"), energy-weighted into the recipe distribution. Every line
    // that is on is listed, weighed or not, so an energy-free ultra-processed ingredient
    // still flags the dish and a line with no group is reported rather than dropped.
    const nova = promoteNova(ing.nova, ing.raw, ing.foodDescription);
    processingItems.push({ energyKcal, nova, name: ing.item || ing.raw || null });
    if (!weighed) continue;
    // Inflammation: the dish's pooled cooked composition, read per 100 kcal (fii.ts) — the
    // per-kcal basis cancels the cooking water, so only retention losses move it.
    if (ing.nutrients) inflammationItems.push({ grams, nutrients: ing.nutrients, fdcId: ing.fdcId, prep: ing.prep });
    if (ing.nutrients) ageItems.push({ grams, nutrients: ing.cml ? { ...ing.nutrients, cml_mg: ing.cml.mg } : ing.nutrients, fdcId: ing.fdcId, prep: ing.prep, cmlEstimated: ing.cml?.estimated });

    const n = ing.nutrients;
    if (!n) continue;
    const factor = grams / 100;
    // Vitamins and minerals need no energy basis: every food that reports them counts.
    addMicronutrients(micros, n, grams);

    const avail = availableCarbOf(n);
    if (avail != null) {
      // Fructans, GOS and organic acids that a by-difference table counts as available
      // carbohydrate raise no blood glucose, so they leave the glycemic carbohydrate.
      const glycemicShare = 1 - Math.min(1, Math.max(0, ing.giNonGlycemicShare ?? 0));
      carbSources.push({ availableCarb_g: avail * glycemicShare * factor, gi: ing.gi ?? null, measured: ing.giMeasured === true });
    }
    // Polyols are partly absorbed and enter the composite at their own GI (Livesey 2003),
    // only for a food that has a GI and whose GI was not measured on the food itself: a
    // tested whole food (prunes, pear) already carries its sorbitol in its measured GI.
    if (n.polyol_g != null && n.polyol_g > 0 && ing.gi != null && ing.giMeasured !== true) {
      carbSources.push({ availableCarb_g: n.polyol_g * factor, gi: ing.polyolGi ?? POLYOL_DEFAULT_GI, measured: false });
    }

    // A food enters the NRF basis only with a usable energy value;
    // without one it cannot be profiled and must not dilute the density.
    const kcal = energyKcalOf(n);
    if (kcal == null) continue;
    addField(acc, 'energyKcal', kcal, grams, factor, kcal * factor);
    const sugar = n.sugar_g ?? negligibleZero(n, 'sugar');
    addField(acc, 'sugar', sugar, grams, factor, kcal * factor);
    // WHO free sugars (fii.ts classification, after blending/juicing) → NRF's sugar to limit.
    addField(acc, 'freeSugar', sugar != null ? sugar * freeSugarFraction(ing.fdcId, ing.prep) : undefined, grams, factor, kcal * factor);
    addField(acc, 'satFat', n.satFat_g ?? negligibleZero(n, 'satFat'), grams, factor, kcal * factor);
    addField(acc, 'fat', n.fat_g, grams, factor, kcal * factor); // total fat → caps NRF's saturated fat
    addField(acc, 'protein', n.protein_g, grams, factor, kcal * factor);
    addField(acc, 'fiber', n.fiber_g ?? negligibleZero(n, 'fiber'), grams, factor, kcal * factor);
    // Raw sodium + the 7 encouraged micronutrients feed the NRF9.3 balance score.
    addField(acc, 'sodium', n.sodium_mg, grams, factor, kcal * factor);
    addField(acc, 'vitA', n.vitA_ug, grams, factor, kcal * factor);
    addField(acc, 'vitC', n.vitC_mg, grams, factor, kcal * factor);
    addField(acc, 'vitE', n.vitE_mg, grams, factor, kcal * factor);
    addField(acc, 'calcium', n.calcium_mg, grams, factor, kcal * factor);
    addField(acc, 'iron', n.iron_mg, grams, factor, kcal * factor);
    addField(acc, 'potassium', n.potassium_mg, grams, factor, kcal * factor);
    addField(acc, 'magnesium', n.magnesium_mg, grams, factor, kcal * factor);
    const name = (ing.item ?? ing.raw ?? '').trim();
    if (name) energyByName.set(name, (energyByName.get(name) ?? 0) + kcal * factor);
    basisGrams += grams;
  }

  const result: ScoreResult = {};

  const glycemic = computeGlycemics(carbSources, servings);
  if (glycemic) result.glycemic = { ...glycemic, gi_source: GI_SOURCE };

  // Nutri-Score: the whole dish as eaten, retained water included (nutriscoreDish.ts).
  const nutri = dishNutriScore(
    ingredients.map((ing) => ({
      grams: ing.grams,
      rawGrams: ing.rawGrams,
      excludeFromNutrition: ing.excludeFromNutrition,
      nutrients: ing.nutrients,
      nutri: ing.nutri,
      cooking: ing.cooking,
      liquid: ing.liquid,
      raw: ing.raw,
    })),
    { course: options.course, title: options.title, nutriCategory: options.nutriCategory },
  );
  if (nutri) {
    if (nutri.coverage >= MIN_COVERAGE) result.nutriScore = nutri;
    else {
      const { grade: _g, points, ...rest } = nutri;
      result.nutriScore = { ...rest, withheld: true, withheldPoints: points };
    }
  }

  if (basisGrams > 0) {
    const per100Basis = (f: Field) => (sum[f] / basisGrams) * 100;

    // NRF9.3 nutrient-balance is a per-100-kcal RATIO (nutrient ÷ energy). Missing data may
    // never raise the score. A nutrient to encourage that a food does not report counts 0 for
    // that food (the score can only be understated); a nutrient to limit it does not report is
    // given the dish's own density of it per kcal, read over the energy-bearing foods that do
    // report it (a ratio estimate on the index's own basis, so a missing datum neither drops
    // the penalty nor charges a watery food the concentration of an energy-dense one).
    // Energy-free foods that report a limit (salt's sodium) add their amount as it is. The
    // least share of the dish's energy that reports any of the twelve nutrients is the
    // score's coverage, shown as a low-data note on the dial.
    const dishKcal = sum['energyKcal'];
    const imputedPer100Basis = (f: Field) => {
      const energyFree = sum[f] - acc.energeticSum[f];
      const missingKcal = Math.max(0, dishKcal - acc.seenKcal[f]);
      const imputed = acc.seenKcal[f] > 0 ? (acc.energeticSum[f] / acc.seenKcal[f]) * missingKcal : 0;
      return ((acc.energeticSum[f] + energyFree + imputed) / basisGrams) * 100;
    };
    const kcalCoverageOf = (f: Field) => (dishKcal > 0 ? Math.min(1, acc.seenKcal[f] / dishKcal) : 0);
    // Saturated fat can't exceed total fat, both read the same way (when fat is reported).
    const nrfFat = mass['fat'] > 0 ? imputedPer100Basis('fat') : Infinity;
    const balance = computeBalance({
      energyKcalPer100g: per100Basis('energyKcal'),
      protein_g: per100Basis('protein'),
      fiber_g: per100Basis('fiber'),
      vitA_ug: per100Basis('vitA'),
      vitC_mg: per100Basis('vitC'),
      vitE_mg: per100Basis('vitE'),
      calcium_mg: per100Basis('calcium'),
      iron_mg: per100Basis('iron'),
      potassium_mg: per100Basis('potassium'),
      magnesium_mg: per100Basis('magnesium'),
      satFat_g: Math.min(imputedPer100Basis('satFat'), nrfFat),
      freeSugar_g: imputedPer100Basis('freeSugar'),
      sodium_mg: imputedPer100Basis('sodium'),
    });
    if (balance) {
      const energySources = [...energyByName]
        .map(([name, kcal]) => ({ name, pct: dishKcal > 0 ? Math.round((kcal / dishKcal) * 100) : 0 }))
        .filter((e) => e.pct >= 5)
        .sort((a, b) => b.pct - a.pct)
        .slice(0, 3);
      const coverage = Math.min(...BALANCE_FIELDS.map(kcalCoverageOf));
      const underReported = BALANCE_FIELDS.filter((f) => round(kcalCoverageOf(f), 2) < BALANCE_LOW_DATA_COVERAGE);
      result.balance = { ...balance, coverage: round(coverage, 2), ...(underReported.length ? { underReported } : {}), energySources };
    }
  }

  // Aromatic adjustment: culinary doses per serving of the listed bioactive aromatics,
  // read from the as-written weights of the ingredients that count toward the dish.
  const aromatic = aromaticAdjustment(
    ingredients
      .filter((ing) => !ing.excludeFromNutrition)
      .map((ing) => ({ fdcId: ing.fdcId, grams: ing.rawGrams ?? ing.grams })),
    servings,
  );
  const inflammation = computeInflammation(inflammationItems, aromatic);
  if (inflammation) result.inflammation = inflammation;
  const dietaryAge = computeDietaryAge(ageItems);
  if (dietaryAge) result.dietaryAge = dietaryAge;
  const processing = computeProcessing(processingItems);
  if (processing) result.processing = processing;

  const micronutrients = micronutrientHighlights(micros, servings);
  if (Object.keys(micronutrients).length) result.micronutrients = micronutrients;

  return result;
}

/**
 * Accumulate a per-100g nutrient `value` (scaled to an absolute amount by
 * `factor` = grams/100) into its running sum, recording the food's `grams`
 * as reporting mass and its `kcal` as reporting energy — but only when the food
 * actually carries the datum, so a missing field is excluded rather than averaged in
 * as zero.
 */
function addField(
  acc: Accumulator,
  field: Field,
  value: number | null | undefined,
  grams: number,
  factor: number,
  kcal: number,
): void {
  if (value == null || !Number.isFinite(value)) return;
  acc.sum[field] += value * factor;
  acc.mass[field] += grams;
  if (kcal > 0) {
    acc.seenKcal[field] += kcal;
    acc.energeticSum[field] += value * factor;
  }
}

/** The running per-field totals of one dish (see addField). */
interface Accumulator {
  sum: Record<Field, number>;
  mass: Record<Field, number>;
  /** Energy (kcal) of the foods that reported the field. */
  seenKcal: Record<Field, number>;
  /** The part of `sum` carried by reporting foods that have energy. */
  energeticSum: Record<Field, number>;
}
