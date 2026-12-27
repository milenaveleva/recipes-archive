/**
 * Glycemic index (GI) and glycemic load (GL) for a whole recipe.
 *
 * Composite GI is the glycemic-carbohydrate-weighted mean of each food's GI:
 * GI = Σ(GIᵢ·carbᵢ) / Σ carbᵢ, the formula of the GI tables (Atkinson 2021). Each food's
 * GI is that of its reviewed food identity, in the form and cooking state the line eats it
 * (recipeScore.ts `giFor`); its carbohydrate is the available carbohydrate less the
 * fructans, GOS and organic acids that raise no blood glucose, and its polyols count as a
 * separate source at their own GI (score.ts). Foods under 2.5 g glycemic carbohydrate per
 * 100 g carry GI 0 (Louie 2015).
 *
 * The composite is not corrected for the protein or fat eaten with the carbohydrate.
 * The formula over-predicts measured meal GI (by 22–50 % for starch + chicken meals,
 * Dodd 2011; 103 calculated vs 54 measured for a mashed-potato meal, Hätönen 2011), and
 * protein and fat lowered the response of a rice meal (Sun 2014), but in composite
 * breakfasts with ordinary amounts their effect was negligible (Wolever 2006). Pooled trials
 * put the fall in glucose response per gram of protein per gram of carbohydrate at about half
 * for dairy and plant protein and a third for animal protein, the last without a dose-response
 * (Wolever 2024). A meal GI adjusted for fat and protein predicted 15 of 17 mixed meals
 * (Ballance 2019) but has not been validated by other groups, so none is applied. The GI shown is therefore the table formula's
 * estimate, which can read high for a dish rich in protein or fat.
 *
 * GL = GI × glycemic carbohydrate per serving / 100, banded on the classic per-serving
 * cut-offs (`glBandOf`). Every figure is an estimate for comparison, not a clinical
 * measurement (see README ## References).
 */

import { round } from './num';

/** A carbohydrate source's contribution to the recipe. */
export interface GiCarbSource {
  /** Grams of glycemic carbohydrate this food contributes to the whole recipe. */
  availableCarb_g: number;
  /** Published GI for the food, or null/absent when unknown (then ignored). */
  gi: number | null;
  /** Whether the GI is the food's own measured value (not a related food, median or default). */
  measured?: boolean;
}

export type Band = 'low' | 'medium' | 'high';

export interface Glycemics {
  /** Carb-weighted composite GI (0–100 scale), rounded. */
  gi: number;
  /** Per-serving glycemic load, rounded. */
  gl: number;
  giBand: Band;
  /** GL band of one serving (glBandOf). */
  glBand: Band;
  /** `gi` and `gl` before rounding: the recipe page's per-ingredient attribution reads these,
   *  so a small ingredient's share is not lost to the whole-number rounding. Never stored. */
  exact?: { gi: number; gl: number };
  /**
   * Share (%) of the recipe's glycemic carbohydrate whose GI is the food's own measured
   * value (giConfidence measured), not a related food, a subgroup median or a default.
   * Surfaced so a GI resting on proxies reads as the rougher estimate it is.
   */
  measuredGiPct: number;
}

/** Below this, a food carries too little available carbohydrate to affect GI. */
export const CARB_EPSILON_G = 0.5;

/** GI band: low ≤55, medium 56–69, high ≥70. */
export function giBandOf(gi: number): Band {
  return gi <= 55 ? 'low' : gi <= 69 ? 'medium' : 'high';
}

/**
 * Per-serving GL band on the classic cut-offs: low ≤ 10, medium 11–19, high ≥ 20. They
 * were drawn for one serving of one food and are arbitrary in that they relate to no
 * disease risk (Vega-López 2018); no meal-level cut-offs have been validated, so every
 * course is read on them, and a full main course will often band high.
 */
export function glBandOf(gl: number): Band {
  return gl <= 10 ? 'low' : gl < 20 ? 'medium' : 'high';
}

/**
 * Compute the composite GI and per-serving GL, or null when the recipe has no
 * carbohydrate source with a known GI.
 *
 * @param sources glycemic carbohydrate + GI for each food
 * @param servings divided into total GL; any positive count (a half serving divides by 0.5); 1 when missing or invalid
 */
export function computeGlycemics(
  sources: GiCarbSource[],
  servings: number,
): Glycemics | null {
  const perServings = Number.isFinite(servings) && servings > 0 ? servings : 1;

  let weightedGi = 0; // Σ(GIᵢ·availCarbᵢ)
  let carb = 0; // Σ availCarbᵢ (GI-known sources only)
  let totalCarb = 0; // Σ availCarbᵢ over ALL meaningful carb sources (GI known or not)
  let measuredCarb = 0; // Σ availCarbᵢ whose GI is the food's own measured value
  for (const s of sources) {
    const c = s.availableCarb_g;
    if (!Number.isFinite(c) || c <= CARB_EPSILON_G) continue;
    totalCarb += c;
    // GI is a 0–100+ scale; a negative value is invalid data, not a low GI — drop it
    // (its carbohydrate still counts toward totalCarb, so the measured share reflects the gap).
    if (s.gi == null || !Number.isFinite(s.gi) || s.gi < 0) continue;
    weightedGi += s.gi * c;
    carb += c;
    if (s.measured) measuredCarb += c;
  }
  if (carb <= 0) return null;

  const gi = round(weightedGi / carb, 0);
  const gl = round(weightedGi / 100 / perServings, 0);
  const measuredGiPct = round((measuredCarb / totalCarb) * 100, 0);
  return {
    gi, gl, giBand: giBandOf(gi), glBand: glBandOf(gl), measuredGiPct,
    exact: { gi: weightedGi / carb, gl: weightedGi / 100 / perServings },
  };
}
