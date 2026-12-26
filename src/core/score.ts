/**
 * Orchestrates the recipe scoring engines: from resolved ingredients (cooked, as-eaten metric
 * weight + per-100g nutrients + a GI value and FVL flag for the matched food) it produces the glycemic, Nutri-Score and inflammation
 * block stored in recipe frontmatter and shown by the score medallions.
 *
 * GI/GL is carb-weighted and protein-adjusted, with GL banded on the course's basis
 * (gi.ts, course.ts); Nutri-Score is the 2023 algorithm in its general, beverage or fats/oils/
 * nuts/seeds variant, on the dish's per-100 g composition as eaten (nutriscoreDish.ts,
 * nutriscore.ts); inflammation scores the dish's pooled cooked composition per 100 kcal
 * (fii.ts + inflammation.ts) plus a bounded aromatic adjustment (aromatics.ts). All figures
 * are estimates.
 *
 * Nutri-Score's basis is the whole dish as eaten, retained water included (nutriscoreDish.ts).
 * NRF9.3 reads ratios per 100 kcal over the nutrition-contributing mass (`basisGrams`, the
 * cooked mass of foods carrying a usable energy value), so water never moves it. A food that
 * omits an encouraged nutrient contributes 0 to that sum; NRF's nutrients-to-limit (sat fat,
 * sugar, sodium) read a seen-mass concentration (over only the mass that reported them) so a
 * food omitting a limit datum imputes the typical amount instead of a 0 that would flatter the
 * score.
 */
import { availableCarbOf, energyKcalOf } from './nutrition';
import { round } from './num';
import { computeGlycemics, CARB_EPSILON_G, type Glycemics, type GiCarbSource } from './gi';
import { glBasisForCourse } from './course';
import type { NutriCategory, NutriGrade } from './nutriscore';
import { dishNutriScore, MIN_COVERAGE, negligibleZero, type NutriDishResult, type NutriFood } from './nutriscoreDish';
import { computeInflammation, type Inflammation } from './inflammation';
import { freeSugarFraction, type FiiItem, type Prep } from './fii';
import { aromaticAdjustment } from './aromatics';
import { computeBalance, type BalanceResult } from './balance';
import { computeProcessing, promoteNova, type ProcessingItem, type ProcessingResult, type NovaGroup } from './processing';
import type { NutrientVector } from './types';
import type { FodmapResult } from './fodmap';
import { addMicronutrients, emptyMicronutrientTotals, micronutrientHighlights } from './micronutrients';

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
  /** USDA fdcId of the matched food: its free-sugar, trans-origin and matrix class (fii.ts). */
  fdcId?: number | null;
  /** Whether the fruit or vegetable is blended or juiced (re-classifies its sugars as free). */
  prep?: Prep | null;
  /** Cooking method, read by the inflammation score's dietary-AGE adjustment. */
  cooking?: string | null;
  /** Published GI of the matched food, or null when unknown. */
  gi?: number | null;
  /** Whether that GI is a measured table match (giConfidence high|medium), not an estimate. */
  giMeasured?: boolean;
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
  /** The ingredient's name ("walnuts"), naming it among the dish's energy sources. */
  item?: string | null;
}

/** One ingredient's share of the dish's energy (a balance-score explanation). */
export interface EnergySource {
  name: string;
  /** Whole percent of the dish's energy. */
  pct: number;
}

/** The nutrient-balance result plus what explains it. */
export type BalanceDetail = BalanceResult & {
  /** Least-reported share of the basis across the nine encouraged nutrients (a missing one counts 0). */
  coverage: number;
  /** The ingredients supplying the most energy, largest first (at most three, each ≥ 5 %). */
  energySources: EnergySource[];
};

export interface ScoreResult {
  glycemic?: Glycemics & { gi_source: string };
  /** Nutri-Score plus `coverage`; no grade (`withheld`) when coverage is under MIN_COVERAGE. */
  nutriScore?: NutriScoreBlock;
  inflammation?: Inflammation;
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
};

/**
 * Scoring options for the recipe. The Nutri-Score category and flags are derived from the
 * course and the ingredients (nutriscoreDish.ts); `nutriCategory` overrides the category.
 */
export interface ScoreOptions {
  /** Nutri-Score category override (frontmatter `nutriCategory`); absent = derived. */
  nutriCategory?: NutriCategory;
  /** The recipe's course (free text); picks the GL banding basis and the Nutri-Score category. */
  course?: string | null;
  /** The recipe's title; picks the Bognár baking loss of a baked dough (nutriscoreDish.ts). */
  title?: string | null;
}

/**
 * Per-100g nutrient fields of the NRF9.3 nutrient-balance basis (energy, protein, fibre, the
 * limits and the 7 encouraged micronutrients). The array is the single source; `Field` is
 * derived from it.
 */
const FIELDS = [
  'energyKcal', 'sugar', 'freeSugar', 'satFat', 'protein', 'fiber',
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
  const sum = Object.fromEntries(FIELDS.map((f) => [f, 0])) as Record<Field, number>;
  const mass = Object.fromEntries(FIELDS.map((f) => [f, 0])) as Record<Field, number>;
  let basisGrams = 0; // mass of foods in the NRF basis (those with energy)
  const micros = emptyMicronutrientTotals();
  const energyByName = new Map<string, number>(); // dish energy (kcal) per ingredient name
  let addedProtein = 0; // protein not already inside the GI composite → the mixed-meal correction (isAddedProtein)

  for (const ing of ingredients) {
    if (ing.excludeFromNutrition) continue;
    const grams = ing.grams;
    if (grams == null || !(grams > 0)) continue;

    // The food's absolute energy contribution (kcal), shared by the two
    // energy-weighted scores below; null when the food carries no usable energy.
    const kcalPer100 = ing.nutrients ? energyKcalOf(ing.nutrients) : null;
    const energyKcal = kcalPer100 != null ? (kcalPer100 * grams) / 100 : null;

    // Processing: the food's NOVA group (raised by explicit markers in the original
    // line, e.g. "puff pastry"), energy-weighted into the recipe distribution and read by
    // the inflammation score's ultra-processing adjustment.
    const nova = promoteNova(ing.nova, ing.raw);
    // Inflammation: the dish's pooled cooked composition, read per 100 kcal (fii.ts) — the
    // per-kcal basis cancels the cooking water, so only retention losses move it.
    if (ing.nutrients) inflammationItems.push({ grams, nutrients: ing.nutrients, fdcId: ing.fdcId, prep: ing.prep, cooking: ing.cooking, nova });

    if (nova != null) processingItems.push({ energyKcal, nova });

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

    // A food enters the NRF basis only with a usable energy value;
    // without one it cannot be profiled and must not dilute the density.
    const kcal = energyKcalOf(n);
    if (kcal == null) continue;
    addField(sum, mass, 'energyKcal', kcal, grams, factor);
    const sugar = n.sugar_g ?? negligibleZero(n, 'sugar');
    addField(sum, mass, 'sugar', sugar, grams, factor);
    // WHO free sugars (fii.ts classification, after blending/juicing) → NRF's sugar to limit.
    addField(sum, mass, 'freeSugar', sugar != null ? sugar * freeSugarFraction(ing.fdcId, ing.prep) : undefined, grams, factor);
    addField(sum, mass, 'satFat', n.satFat_g ?? negligibleZero(n, 'satFat'), grams, factor);
    addField(sum, mass, 'protein', n.protein_g, grams, factor);
    addField(sum, mass, 'fiber', n.fiber_g ?? negligibleZero(n, 'fiber'), grams, factor);
    // Raw sodium + the 7 encouraged micronutrients feed the NRF9.3 balance score.
    addField(sum, mass, 'sodium', n.sodium_mg, grams, factor);
    addField(sum, mass, 'vitA', n.vitA_ug, grams, factor);
    addField(sum, mass, 'vitC', n.vitC_mg, grams, factor);
    addField(sum, mass, 'vitE', n.vitE_mg, grams, factor);
    addField(sum, mass, 'calcium', n.calcium_mg, grams, factor);
    addField(sum, mass, 'iron', n.iron_mg, grams, factor);
    addField(sum, mass, 'potassium', n.potassium_mg, grams, factor);
    addField(sum, mass, 'magnesium', n.magnesium_mg, grams, factor);
    const name = (ing.item ?? ing.raw ?? '').trim();
    if (name) energyByName.set(name, (energyByName.get(name) ?? 0) + kcal * factor);
    basisGrams += grams;
  }

  const result: ScoreResult = {};

  const glycemic = computeGlycemics(carbSources, servings, {
    addedProtein_g: addedProtein,
    glBasis: glBasisForCourse(options.course),
  });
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
      const { grade: _g, points: _p, ...rest } = nutri;
      result.nutriScore = { ...rest, withheld: true };
    }
  }

  if (basisGrams > 0) {
    const per100Basis = (f: Field) => (sum[f] / basisGrams) * 100;
    // Seen-mass concentration: a nutrient over only the mass that reported it — used
    // for NRF's nutrients-to-limit so a missing datum imputes the typical amount.
    const per100Seen = (f: Field) => (mass[f] > 0 ? (sum[f] / mass[f]) * 100 : 0);
    // Share of the basis that reported a nutrient (energy defines the basis → 1).
    const coverageOf = (f: Field) => (basisGrams > 0 ? mass[f] / basisGrams : 0);

    // NRF9.3 nutrient-balance is a per-100-kcal RATIO (nutrient ÷ energy). Encouraged
    // nutrients use the full basis, so a missing one dilutes (biases the score DOWN,
    // never up — we don't credit a nutrient no food confirms). The nutrients-to-limit
    // use seen-mass, so a food omitting sat-fat/sugar/sodium imputes the typical
    // concentration rather than a 0 that would shrink the penalty and inflate the score.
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
      satFat_g: per100Seen('satFat'),
      freeSugar_g: per100Seen('freeSugar'),
      sodium_mg: per100Seen('sodium'),
    });
    if (balance) {
      const encouraged = ['protein', 'fiber', 'vitA', 'vitC', 'vitE', 'calcium', 'iron', 'potassium', 'magnesium'] as const;
      const dishKcal = sum['energyKcal'];
      const energySources = [...energyByName]
        .map(([name, kcal]) => ({ name, pct: dishKcal > 0 ? Math.round((kcal / dishKcal) * 100) : 0 }))
        .filter((e) => e.pct >= 5)
        .sort((a, b) => b.pct - a.pct)
        .slice(0, 3);
      result.balance = { ...balance, coverage: round(Math.min(...encouraged.map(coverageOf)), 2), energySources };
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
 * Accumulate a per-100g nutrient `value` (scaled to an absolute amount by
 * `factor` = grams/100) into its running sum, recording the food's `grams`
 * as reporting mass — but only when the food actually carries the datum, so a
 * missing field is excluded rather than averaged in as zero.
 */
function addField(
  sum: Record<Field, number>,
  mass: Record<Field, number>,
  field: Field,
  value: number | null | undefined,
  grams: number,
  factor: number,
): void {
  if (value == null || !Number.isFinite(value)) return;
  sum[field] += value * factor;
  mass[field] += grams;
}
