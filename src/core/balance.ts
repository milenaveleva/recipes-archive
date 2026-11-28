/**
 * Nutrient-balance score: the Nutrient-Rich Foods Index NRF9.3 (Fulgoni 2009;
 * Drewnowski & Fulgoni 2014), vitamin E version, with WHO free sugars as the sugar to limit,
 * applied to the finished dish as one food and mapped to an integer 1–10 for the score
 * medallion, where higher means more nutrient-dense per calorie.
 *
 * NRF9.3 = Σ %DV of 9 nutrients to encourage (protein, fibre, vitamins A, C, E,
 * calcium, iron, potassium, magnesium), each capped at 100% DV, minus Σ %MRV of
 * 3 nutrients to limit (saturated fat, free sugars, sodium), uncapped, computed PER
 * 100 kcal. Nine nutrients validate better than longer lists (NRF11.3, NRF15.3) against
 * diet-quality indices, and the capped, per-100-kcal form better than the uncapped and
 * per-100-g forms (Fulgoni 2009; Sluik 2015). Reference amounts are the FDA 2016 Daily
 * Values (21 CFR 101.9); the USDA data is already in µg RAE / mg, matching them natively.
 *
 * The published index limits *added* sugar, which the food tables do not report. The
 * limit term uses the WHO free sugars instead, classified per food and per preparation
 * by the inflammation engine (`freeSugarFraction`, fii.ts), so whole fruit, vegetables
 * and milk are not charged for their own sugar. Swapping free for total sugars changes
 * the validity of NRF6.3 against diet quality little or not at all (Corriveau 2025).
 *
 * Other vitamins and minerals (folate, B12, zinc, vitamin D, …) are reported per serving
 * as highlights (score.ts `micronutrients`), never added to the index.
 *
 * The raw NRF value is kept for provenance with its encouraged (`nr`) and limit (`lim`)
 * subtotals; the 1–10 score bins it by breakpoints anchored to the per-100-kcal
 * distribution of the archive's dishes at one date (`BALANCE_ANCHORS`), so 5 ≈ a median
 * dish and 10 ≈ top-tier nutrient density, relative to this archive. An estimate for
 * comparison only — never a clinical figure.
 */
import { round } from './num';

export type BalanceBand = 'poor' | 'low' | 'moderate' | 'high' | 'excellent';

/**
 * Per-100g aggregate nutrient concentrations of the finished dish plus its
 * energy density (kcal/100g), the basis the NRF9.3 per-100-kcal figure is
 * derived from. The caller (score.ts) supplies encouraged nutrients over the
 * full dish mass (a nutrient no food carries arrives as 0, biasing the score
 * down, never up) and the nutrients-to-limit over their seen mass (a food that
 * omits one imputes the typical amount, so missing data can't inflate the score).
 */
export interface BalanceInput {
  energyKcalPer100g: number;
  protein_g: number;
  fiber_g: number;
  vitA_ug: number;
  vitC_mg: number;
  vitE_mg: number;
  calcium_mg: number;
  iron_mg: number;
  potassium_mg: number;
  magnesium_mg: number;
  satFat_g: number;
  /** WHO free sugars (the added-sugar substitute — see module note). */
  freeSugar_g: number;
  sodium_mg: number;
}

export interface BalanceResult {
  /** Integer 1–10; higher is more nutrient-dense per calorie. */
  score: number;
  band: BalanceBand;
  /** NRF9.3 per 100 kcal (rounded for display), retained for provenance: `nr` − `lim`. */
  nrf: number;
  /** Σ capped %DV of the nine encouraged nutrients per 100 kcal. */
  nr: number;
  /** Σ %MRV of the three limited nutrients per 100 kcal. */
  lim: number;
  /** Each limited nutrient's %MRV per 100 kcal (the parts of `lim`). */
  penalties: { satFat: number; freeSugar: number; sodium: number };
  version: typeof BALANCE_VERSION;
  /** The recipe distribution the 1–10 breakpoints are anchored to. */
  anchors: typeof BALANCE_ANCHORS;
}

/** The index variant: NRF9.3 with vitamin E, free sugars as the sugar to limit. */
export const BALANCE_VERSION = 'NRF9.3 (vitamin E, free sugars)';

/** FDA 2016 Daily Values (21 CFR 101.9) for the 9 nutrients to encourage. */
const DV = {
  protein_g: 50,
  fiber_g: 28,
  vitA_ug: 900,
  vitC_mg: 90,
  vitE_mg: 15,
  calcium_mg: 1300,
  iron_mg: 18,
  potassium_mg: 4700,
  magnesium_mg: 420,
} as const satisfies Partial<Record<keyof BalanceInput, number>>;
const QUALIFYING_KEYS = Object.keys(DV) as (keyof typeof DV)[];

/** Maximum recommended values for the 3 nutrients to limit. */
const MRV = {
  satFat_g: 20,
  freeSugar_g: 50,
  sodium_mg: 2300,
} as const satisfies Partial<Record<keyof BalanceInput, number>>;

/**
 * Raw-NRF breakpoints for the integer score, anchored to the per-100-kcal
 * distribution of the archive's own mixed dishes (whole recipes, not single
 * foods: a dish blends nutrient-dense vegetables with energy-dense staples and
 * fats, so single-food anchors would paint most dishes as poor). Breakpoints sit
 * at the recipe p5/p15/p30/p45/p60/p75/p90/p95/p98 of the `BALANCE_ANCHORS`
 * distribution, so a median dish scores 5, the top decile 8+, and only the top ~2 %
 * reaches 10. They are frozen: a rescore never moves them, so an unchanged recipe keeps
 * its score. Re-anchor only together with a change to the formula, with
 * `node scripts/build-nrf-anchors.mjs --recipes`, and bump `BALANCE_ANCHORS`.
 */
export const BALANCE_ANCHORS = 'recipes-2026-11-28';
const SCORE_BREAKPOINTS = [8.6, 20.4, 26.2, 32, 39.5, 46.6, 67.3, 86.2, 141.4];

/** Integer 1–10 from a raw NRF value: 1 + how many breakpoints it reaches. */
export function balanceScoreOf(nrf: number): number {
  if (!Number.isFinite(nrf)) return 1;
  let score = 1;
  for (const b of SCORE_BREAKPOINTS) if (nrf >= b) score++;
  return score; // bounded 1..10 by the breakpoint count
}

/** 1–10 score → band word: 1–2 poor, 3–4 low, 5–6 moderate, 7–8 high, 9–10 excellent. */
export function balanceBandOf(score: number): BalanceBand {
  if (score >= 9) return 'excellent';
  if (score >= 7) return 'high';
  if (score >= 5) return 'moderate';
  if (score >= 3) return 'low';
  return 'poor';
}

/**
 * The NRF9.3 nutrient-balance score for a dish, or null when there is no usable
 * energy basis (kcal/100g ≤ 0) — the per-100-kcal normalisation is undefined
 * without energy, so the medallion shows an em-dash rather than a fabricated
 * value. Per-100-kcal is invariant to dilution with water/stock (numerator and
 * denominator scale together), so excluding broth concentrates nothing here.
 */
export function computeBalance(input: BalanceInput): BalanceResult | null {
  const kcalPer100g = input.energyKcalPer100g;
  if (!Number.isFinite(kcalPer100g) || kcalPer100g <= 0) return null;
  const per100kcal = 100 / kcalPer100g; // scale per-100g concentrations → per-100-kcal

  let qualifying = 0;
  for (const key of QUALIFYING_KEYS) {
    const amount = input[key];
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const pctDV = ((amount * per100kcal) / DV[key]) * 100;
    qualifying += Math.min(pctDV, 100); // each encouraged nutrient capped at 100% DV
  }
  const pctMrv = (key: keyof typeof MRV) => {
    const amount = input[key];
    return Number.isFinite(amount) && amount > 0 ? ((amount * per100kcal) / MRV[key]) * 100 : 0;
  };
  const penalties = { satFat: pctMrv('satFat_g'), freeSugar: pctMrv('freeSugar_g'), sodium: pctMrv('sodium_mg') };
  const limit = penalties.satFat + penalties.freeSugar + penalties.sodium;

  // Round the NRF for display, then derive the score from that same value so the
  // stored score and stored NRF always agree for an auditor.
  const nrf = round(qualifying - limit, 1);
  const score = balanceScoreOf(nrf);
  return {
    score,
    band: balanceBandOf(score),
    nrf,
    nr: round(qualifying, 1),
    lim: round(limit, 1),
    penalties: { satFat: round(penalties.satFat, 1), freeSugar: round(penalties.freeSugar, 1), sodium: round(penalties.sodium, 1) },
    version: BALANCE_VERSION,
    anchors: BALANCE_ANCHORS,
  };
}
