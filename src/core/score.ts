/**
 * Orchestrates the recipe scoring engines: from resolved ingredients (cooked, as-eaten metric
 * weight + per-100g nutrients + a GI value and FVL flag for the matched food) it produces the glycemic, Nutri-Score and inflammation
 * block stored in recipe frontmatter and shown by the score medallions.
 *
 * GI/GL is carb-weighted and protein-adjusted, with GL banded on the course's basis
 * (gi.ts, course.ts); Nutri-Score is the general-foods 2023 algorithm computed per 100 g (nutriscore.ts); inflammation scores the dish's
 * pooled cooked composition per 100 kcal (fii.ts + inflammation.ts) plus a bounded
 * aromatic adjustment (aromatics.ts). All figures are estimates.
 *
 * Nutri-Score and NRF9.3 both profile the finished dish as one per-100 g
 * composition over the full nutrition-contributing mass (`basisGrams`, the cooked,
 * as-eaten mass of foods carrying a usable energy value) — the single-basis model Nutri-Score
 * applies to a labelled product. A food that omits a field contributes 0 to that
 * field's sum but still counts in the basis, so its concentration is diluted
 * rather than re-based per nutrient. The exception is NRF9.3, which imputes each of its
 * twelve nutrients a food omits from the dish's own per-kcal density of it (see the
 * balance block below). `nutriScore.coverage` records
 * how much of the basis actually reported the profiling nutrients, or provably holds
 * a negligible amount of them (see `negligibleZero`). Foods flagged
 * excludeFromNutrition (water, stock) are left out entirely; this slightly
 * concentrates brothy recipes versus an as-consumed basis, acceptable for an estimate.
 */
import { availableCarbOf, energyKcalOf, KJ_PER_KCAL } from './nutrition';
import { round } from './num';
import { computeGlycemics, CARB_EPSILON_G, type Glycemics, type GiCarbSource } from './gi';
import { glBasisForCourse } from './course';
import { computeNutriScore, type NutriResult, type NutriCategory } from './nutriscore';
import { computeInflammation, type Inflammation } from './inflammation';
import { freeSugarFraction, type FiiItem, type Prep } from './fii';
import { aromaticAdjustment } from './aromatics';
import { computeBalance, type BalanceResult } from './balance';
import { computeProcessing, promoteNova, type ProcessingItem, type ProcessingResult, type NovaGroup } from './processing';
import type { NutrientVector } from './types';
import type { FodmapResult } from './fodmap';
import { addMicronutrients, emptyMicronutrientTotals, micronutrientHighlights } from './micronutrients';

/** Sodium (g) → salt (g) conversion used by Nutri-Score. */
const SALT_PER_SODIUM = 2.5;

/** GI source citation for the composite estimate (all GI values cite this). */
export const GI_SOURCE = 'Atkinson 2021 GI tables; carb-weighted composite, protein-adjusted (estimate)';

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
  /** Whether that GI is a measured table match (giConfidence high|medium), not an estimate. */
  giMeasured?: boolean;
  /** Whether the matched food is a fruit/vegetable/legume (Nutri-Score FVL). */
  fvl?: boolean;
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
  /** The ingredient's name ("walnuts"), naming it among the dish's energy sources. */
  item?: string | null;
}

/** The twelve fields the NRF9.3 nutrient-balance score reads (its coverage is the least reported). */
const BALANCE_FIELDS = [
  'protein', 'fiber', 'vitA', 'vitC', 'vitE', 'calcium', 'iron', 'potassium', 'magnesium',
  'satFat', 'freeSugar', 'sodium',
] as const satisfies readonly Field[];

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
  /** The ingredients supplying the most energy, largest first (at most three, each ≥ 5 %). */
  energySources: EnergySource[];
};

export interface ScoreResult {
  glycemic?: Glycemics & { gi_source: string };
  /** Nutri-Score plus `coverage`: the least-reported share of the profiling basis. */
  nutriScore?: NutriResult & { coverage?: number };
  inflammation?: Inflammation;
  balance?: BalanceDetail;
  processing?: ProcessingResult;
  /** Per-serving %DV of each vitamin and mineral at or above the good-source threshold (micronutrients.ts). */
  micronutrients?: Record<string, number>;
  /** FODMAP estimate per serving (fodmap.ts). */
  fodmap?: FodmapResult;
}

/**
 * Nutri-Score options for the recipe. Nutri-Score is a per-product model, so the
 * category is a property of the *finished* dish, declared by the author (most
 * recipes are general foods; beverages and fats/oils/nuts/seeds score under their
 * own 2023 sub-algorithms). Defaults to general.
 */
export interface ScoreOptions {
  nutriCategory?: NutriCategory;
  /** Beverages: a non-nutritive sweetener is present. */
  nnsPresent?: boolean;
  /** Beverages: the dish is plain water (graded A). */
  isWater?: boolean;
  /** General foods: the dish is a cheese (keeps protein past the negative cap). */
  isCheese?: boolean;
  /** General foods: the dish is red meat (protein points capped at 2, 2023 rule). */
  redMeat?: boolean;
  /** The recipe's course (free text); picks the GL banding basis (course.ts). */
  course?: string | null;
}

/**
 * Per-100g nutrient fields aggregated once and read by both sub-scores: the
 * Nutri-Score basis (energy, sugar, satFat, total fat, salt, protein, fibre) and
 * the NRF9.3 nutrient-balance basis (which also needs raw sodium and the 7
 * encouraged micronutrients). One accumulation for both. The
 * array is the single source; `Field` is derived from it so the two can't drift.
 */
const FIELDS = [
  'energyKcal', 'sugar', 'freeSugar', 'satFat', 'fat', 'salt', 'protein', 'fiber',
  'sodium', 'vitA', 'vitC', 'vitE', 'calcium', 'iron', 'potassium', 'magnesium',
] as const;
type Field = (typeof FIELDS)[number];

/**
 * Whether a food's protein counts as ADDED protein for the GI mixed-meal correction
 * (gi.ts). It must be protein-dominant (protein ≥ available carb per 100 g) with known
 * carbohydrate data — a food with no carb figure can't be placed and is ignored — and its
 * protein must not already be inside the composite: a food that enters the carb-weighted
 * composite with a MEASURED GI (yogurt, milk) was tested on its own protein, so counting
 * that protein again would double-correct. A food left out of the composite (≤ 0.5 g
 * available carb in the dish, or no GI) or carrying only a nominal/estimated GI (eggs,
 * tofu, cheese — minor carb sources) adds its protein.
 */
export function isAddedProtein(
  protein_g: number | null | undefined,
  availPer100: number | null,
  availInDish_g: number | null,
  gi: number | null | undefined,
  giMeasured: boolean,
): boolean {
  if (protein_g == null || !Number.isFinite(protein_g) || protein_g <= 0) return false;
  if (availPer100 == null || availInDish_g == null) return false;
  if (protein_g < availPer100) return false;
  const inComposite = availInDish_g > CARB_EPSILON_G && gi != null && Number.isFinite(gi) && gi >= 0;
  return !(inComposite && giMeasured);
}

/** Compute the glycemic, Nutri-Score and inflammation block for a recipe. */
export function computeScores(
  ingredients: ScoredIngredient[],
  servings: number,
  options: ScoreOptions = {},
): ScoreResult {
  const carbSources: GiCarbSource[] = [];
  const inflammationItems: FiiItem[] = [];
  const processingItems: ProcessingItem[] = [];

  // Per-nutrient sums and the mass of foods that reported each (so a missing
  // field is excluded rather than counted as zero).
  // Per-nutrient sums, the mass of foods that reported each (so a missing field is
  // excluded rather than counted as zero), and for NRF's per-kcal imputation the energy
  // of the reporting foods and the part of the sum those energy-bearing foods carry.
  const zero = () => Object.fromEntries(FIELDS.map((f) => [f, 0])) as Record<Field, number>;
  const acc: Accumulator = { sum: zero(), mass: zero(), seenKcal: zero(), energeticSum: zero() };
  const { sum, mass } = acc;
  let basisGrams = 0; // mass of foods in the Nutri-Score basis (those with energy)
  let fvlGrams = 0;
  const micros = emptyMicronutrientTotals();
  const energyByName = new Map<string, number>(); // dish energy (kcal) per ingredient name
  let addedProtein = 0; // protein not already inside the GI composite → the mixed-meal correction (isAddedProtein)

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


    const n = ing.nutrients;
    if (!n) continue;
    const factor = grams / 100;
    // Vitamins and minerals need no energy basis: every food that reports them counts.
    addMicronutrients(micros, n, grams);

    const avail = availableCarbOf(n);
    if (avail != null) {
      carbSources.push({ availableCarb_g: avail * factor, gi: ing.gi ?? null, measured: ing.giMeasured === true });
    }
    if (isAddedProtein(n.protein_g, avail, avail != null ? avail * factor : null, ing.gi, ing.giMeasured === true)) {
      addedProtein += n.protein_g! * factor;
    }

    // A food enters the Nutri-Score basis only with a usable energy value;
    // without one it cannot be profiled and must not dilute the density.
    const kcal = energyKcalOf(n);
    if (kcal == null) continue;
    addField(acc, 'energyKcal', kcal, grams, factor, kcal * factor);
    const sugar = n.sugar_g ?? negligibleZero(n, 'sugar');
    addField(acc, 'sugar', sugar, grams, factor, kcal * factor);
    // WHO free sugars (fii.ts classification, after blending/juicing) → NRF's sugar to limit.
    addField(acc, 'freeSugar', sugar != null ? sugar * freeSugarFraction(ing.fdcId, ing.prep) : undefined, grams, factor, kcal * factor);
    addField(acc, 'satFat', n.satFat_g ?? negligibleZero(n, 'satFat'), grams, factor, kcal * factor);
    addField(acc, 'fat', n.fat_g, grams, factor, kcal * factor); // total fat → SFA/total-fat ratio (fats category)
    addField(acc, 'salt', saltGrams(n.sodium_mg), grams, factor, kcal * factor);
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
    if (ing.fvl) fvlGrams += grams;
  }

  const result: ScoreResult = {};

  const glycemic = computeGlycemics(carbSources, servings, {
    addedProtein_g: addedProtein,
    glBasis: glBasisForCourse(options.course),
  });
  if (glycemic) result.glycemic = { ...glycemic, gi_source: GI_SOURCE };

  if (basisGrams > 0) {
    // Single per-100 g basis over the full nutrition-contributing mass: the finished
    // dish profiled as one composition, the way Nutri-Score profiles a product.
    const per100Basis = (f: Field) => (sum[f] / basisGrams) * 100;
    // Share of the basis that reported a nutrient (energy defines the basis → 1).
    const coverageOf = (f: Field) => (basisGrams > 0 ? mass[f] / basisGrams : 0);

    const totalFat = per100Basis('fat');
    // Saturated fat can't exceed total fat; clamp to guard a data/rounding error, but
    // only when total fat is actually reported (else an unreported fat would zero it).
    const satFat = mass['fat'] > 0 ? Math.min(per100Basis('satFat'), totalFat) : per100Basis('satFat');

    const nutri = computeNutriScore(
      {
        energyKj: per100Basis('energyKcal') * KJ_PER_KCAL,
        sugars_g: per100Basis('sugar'),
        satFat_g: satFat,
        salt_g: per100Basis('salt'),
        protein_g: per100Basis('protein'),
        fiber_g: per100Basis('fiber'),
        fvlPercent: (fvlGrams / basisGrams) * 100,
        totalFat_g: totalFat,
        nnsPresent: options.nnsPresent,
        isWater: options.isWater,
        isCheese: options.isCheese,
        isRedMeat: options.redMeat,
      },
      options.nutriCategory ?? 'general',
    );
    // Weakest-link data completeness behind the grade (energy is always present).
    const coverage = Math.min(
      coverageOf('sugar'), coverageOf('satFat'), coverageOf('salt'),
      coverageOf('protein'), coverageOf('fiber'),
    );
    result.nutriScore = { ...nutri, coverage: round(coverage, 2) };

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
      result.balance = { ...balance, coverage: round(coverage, 2), energySources };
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

  const processing = computeProcessing(processingItems);
  if (processing) result.processing = processing;

  const micronutrients = micronutrientHighlights(micros, servings);
  if (Object.keys(micronutrients).length) result.micronutrients = micronutrients;

  return result;
}

/**
 * 0 for a field the food omits but a reported parent value caps below the amount EU
 * labelling lets a producer declare as zero (Regulation (EU) 1169/2011 tolerance
 * guidance: < 0.5 g sugars or fibre, < 0.1 g saturates per 100 g) — sugars cannot exceed
 * the available carbohydrate, saturates cannot exceed total fat, and fibre cannot exceed
 * carbohydrate by difference — else undefined (unknown). The food then counts as
 * reporting the field, so the score's sums and its `coverage` agree.
 */
function negligibleZero(n: NutrientVector, f: 'sugar' | 'satFat' | 'fiber'): number | undefined {
  const below = (v: number | null | undefined, limit: number) => v != null && Number.isFinite(v) && v >= 0 && v < limit;
  if (f === 'sugar') return below(availableCarbOf(n), 0.5) ? 0 : undefined;
  if (f === 'satFat') return below(n.fat_g, 0.1) ? 0 : undefined;
  return below(n.carbs_g, 0.5) ? 0 : undefined;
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

/** Salt (g/100g) from sodium (mg/100g), or null when sodium is unknown (not zero). */
function saltGrams(sodium_mg: number | undefined): number | null {
  if (sodium_mg == null || !Number.isFinite(sodium_mg)) return null;
  return (sodium_mg / 1000) * SALT_PER_SODIUM;
}
