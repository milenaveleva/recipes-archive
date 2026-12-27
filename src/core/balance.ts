/**
 * Nutrient-balance score: the Nutrient-Rich Foods Index NRF9.3 (Fulgoni 2009;
 * Drewnowski & Fulgoni 2014), vitamin E version, with WHO free sugars as the sugar to limit,
 * applied to the finished dish as one food and mapped to an integer 1–10 for the score
 * medallion, where higher means more nutrient-dense per calorie.
 *
 * NRF9.3 = Σ %DV of 9 nutrients to encourage (protein, fibre, vitamins A, C, E,
 * calcium, iron, potassium, magnesium), each capped at 100% DV, minus Σ %MRV of
 * 3 nutrients to limit (saturated fat, free sugars, sodium), computed PER 100 kcal.
 *
 * Validation. Sluik 2015 tested fifteen NRF variants against the Dutch Healthy Diet index:
 * NRF9.3 per 100 kcal explained the most variance (R² 0.32) ahead of NRF11.3 and NRF15.3
 * and of the uncapped and per-100-g forms, though the authors note that no large differences
 * existed between the variants, and their limit term used total sugar (90 g), not added or
 * free sugars (added sugar explained less there than total sugar, R² 0.24). Fulgoni 2009 found per 100 kcal and per serving equivalent. For the limit
 * subscore alone, Drewnowski, Maillot & Darmon 2009 found 100 g a better basis than 100 kcal;
 * the index keeps one basis, 100 kcal, as published. Every validation scores foods and then
 * whole diets against a diet-quality index: none validates a score for a dish, so the dish is
 * scored as one food and the score is not a validated dish rating.
 *
 * References. The FDA 2016 reference set throughout (21 CFR 101.9, 2,000 kcal): the Daily
 * Values of the nine nutrients, and as maximum recommended values the Daily Reference Values
 * for saturated fat (20 g) and sodium (2,300 mg) and the added-sugars Daily Reference Value
 * (50 g, also the WHO 10 %-of-energy free-sugar limit at 2,000 kcal) applied to free sugars.
 * This is the set Drewnowski & Fulgoni 2020 print; some later papers use Codex values. The USDA data
 * is already in µg RAE / mg α-tocopherol, the Daily Values' units.
 *
 * The sugar to limit. NRF9.3 limits added sugar; the food tables report none, so the limit
 * uses WHO free sugars as a stand-in: they contain all added sugars plus the sugars of honey,
 * syrups and fruit juices, classified per food and per preparation by the inflammation engine
 * (`freeSugarFraction`, fii.ts), so whole fruit, vegetables and milk are not charged for their
 * own sugar. Free sugar is one of the documented alternative LIM sugars (Drewnowski 2017), but
 * no study has validated NRF9.3 with it: Corriveau 2025 swapped total for free sugars in
 * NRF6.3, Nutri-Score and the Health Star Rating and found little to no effect on validity
 * against diet quality, not enough to support the swap as an improvement.
 *
 * The limit subtotal is not capped, which is our choice: the sources disagree (Drewnowski 2017
 * caps the %MRVs too, and Drewnowski & Fulgoni 2020 truncate the "percent DVs for nutrients"
 * without saying whether the limits count). An uncapped LIM keeps the penalty graded for a very salty or sugary dish, and the 1–10
 * score has its own floor at 1, so only the stored raw NRF can go far below zero.
 *
 * Other vitamins and minerals (folate, B12, zinc, vitamin D, …) are reported per serving
 * as highlights (micronutrients.ts), never added to the index.
 *
 * The 1–10 bands are fixed by the reference values alone (`SCORE_BREAKPOINTS`), never by
 * the archive's recipes or foods. 100 kcal is 5 % of the 2,000 kcal reference day, so a
 * dish that supplies exactly its energy share of every Daily Value (5 %DV of each of the 9,
 * NR = 45) and sits exactly at each limit (5 % of each MRV, LIM = 15) scores NRF = 30: a
 * whole day of it would just meet every Daily Value and just reach every limit (the
 * energy-standardised reference of the Nutrient Balance Concept's qualifying index of 1,
 * Fern 2015). Breakpoint j is the NRF of that reference dish with its nutrients to
 * encourage scaled to k = 2^((j − 5) / 2) times the energy share, the limits held at 1×:
 * nine half-octave steps from ¼× to 4×, so a dish at the reference reads 6 and the cap of
 * 100 %DV never binds on the ladder (4 × 5 % = 20 %). An estimate for comparison only —
 * never a clinical figure.
 */
import { round } from './num';

/** Share of the dish's energy reporting a nutrient under which the dial names it in a low-data note. */
export const BALANCE_LOW_DATA_COVERAGE = 0.9;

export type BalanceBand = 'poor' | 'low' | 'moderate' | 'high' | 'excellent';

/**
 * Per-100g aggregate nutrient concentrations of the finished dish plus its
 * energy density (kcal/100g), the basis the NRF9.3 per-100-kcal figure is
 * derived from. The caller (score.ts) applies one rule to missing data: it never raises
 * the score above what counting it as zero would give. A nutrient to encourage that a food does not report counts 0 for that food; a
 * nutrient to limit it does not report takes the dish's own per-kcal density of it from the
 * foods that do, which can still read below a food rich in a limit it does not report; the lowest
 * energy share reporting any one of the twelve is kept as the score's coverage.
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
  /** The fixed reference the 1–10 breakpoints are built on. */
  anchors: typeof BALANCE_ANCHORS;
}

/** The index variant: NRF9.3 with vitamin E, free sugars as the sugar to limit. */
export const BALANCE_VERSION = 'NRF9.3 (vitamin E, free sugars)';

/** FDA 2016 Daily Values (21 CFR 101.9) for the 9 nutrients to encourage. */
export const DV = {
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

/**
 * Maximum recommended values for the 3 nutrients to limit, from the same FDA 2016 set: the
 * saturated-fat and sodium Daily Reference Values and the added-sugars Daily Reference Value,
 * here applied to free sugars (module note).
 */
export const MRV = {
  satFat_g: 20,
  freeSugar_g: 50,
  sodium_mg: 2300,
} as const satisfies Partial<Record<keyof BalanceInput, number>>;

/** Energy of the reference day the Daily Values are set for (21 CFR 101.9), kcal. */
export const REFERENCE_DAY_KCAL = 2000;
/** The index's basis of calculation, kcal. */
const BASIS_KCAL = 100;
/** The basis's share of the reference day, in percent (5 %). */
const ENERGY_SHARE_PCT = (BASIS_KCAL / REFERENCE_DAY_KCAL) * 100;
/** NR of the reference dish: every nutrient to encourage at exactly its energy share (45). */
export const NR_REFERENCE = QUALIFYING_KEYS.length * ENERGY_SHARE_PCT;
/** LIM of the reference dish: every nutrient to limit exactly at its limit (15). */
export const LIM_REFERENCE = (Object.keys(MRV).length) * ENERGY_SHARE_PCT;

/**
 * The multiples of the energy-proportional share the nine breakpoints sit at:
 * k = 2^((j − 5) / 2) for j = 1…9, half-octave steps from ¼× to 4×, centred on 1×.
 */
export const BREAKPOINT_MULTIPLES = Array.from({ length: 9 }, (_, i) => 2 ** ((i + 1 - 5) / 2));

/**
 * Raw-NRF breakpoints for the integer score: the NRF of the reference dish whose nutrients to
 * encourage are at k × their energy share while it sits exactly at the three limits,
 * NR_REFERENCE × k − LIM_REFERENCE, rounded as the stored NRF is. Built from the reference
 * values only (see the module note): [−3.7, 0.9, 7.5, 16.8, 30, 48.6, 75, 112.3, 165].
 */
export const SCORE_BREAKPOINTS = BREAKPOINT_MULTIPLES.map((k) => round(NR_REFERENCE * k - LIM_REFERENCE, 1));

/** What the 1–10 bands are built on, stored with every score for provenance. */
export const BALANCE_ANCHORS = 'reference-dish FDA 2016, half-octave ladder';

/** Integer 1–10 from a raw NRF value: 1 + how many breakpoints it reaches. */
export function balanceScoreOf(nrf: number): number {
  if (!Number.isFinite(nrf)) return 1;
  let score = 1;
  for (const b of SCORE_BREAKPOINTS) if (nrf >= b) score++;
  return score; // bounded 1..10 by the breakpoint count
}

/**
 * 1–10 score → band word, on the reference ladder: 1–2 poor (under 0.35× the energy share),
 * 3–4 low (under 0.71×), 5–7 moderate (0.71× to 2×, the reference dish reads 6), 8–9 high
 * (2× to 4×), 10 excellent (4× or more). The bands meet the dial colours exactly (inverted
 * rating 1–3 green = score 8–10, 4–6 amber = 5–7, 7–10 red = 1–4), so word and colour agree.
 */
export function balanceBandOf(score: number): BalanceBand {
  if (score >= 10) return 'excellent';
  if (score >= 8) return 'high';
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
