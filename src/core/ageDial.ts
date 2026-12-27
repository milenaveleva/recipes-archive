/**
 * Dietary advanced glycation end-products (AGEs, browning by-products) of a dish: its
 * protein-bound Nε-(carboxymethyl)lysine (CML) per 100 kcal of the pooled, cooked composition,
 * read over the ingredients whose food and cooking state have a value (dietaryAge.ts sets
 * each line's CML on its cooked nutrient vector; fii.ts `pooledField` pools it exactly as the
 * inflammation score pools its parameters). An ingredient without a value is unknown,
 * never zero: it neither dilutes nor raises the density, and the energy share that does report
 * is kept as the dial's coverage. Pure fat and pure sugar hold no protein, so they carry no
 * protein-bound CML: their energy counts in the dish's density but never as measured coverage, so
 * a dish cannot look measured because of its oil. The unmeasured protein-bearing foods are taken at
 * the density of the measured ones. Below `minCoverage` the dish has no AGE value: the unmeasured
 * foods could carry most of its CML, and missing data must never read as a good score.
 *
 * The food values sit on the scale of the Maastricht laboratory, whose table the trial's intakes
 * were computed with, so values and bands compare like with like. `estimatedShare` is the part of
 * the dish's CML that rests on values estimated from similar foods.
 *
 * The 1–10 rating (1 = fewest AGEs) is fixed by the two diet arms of Linkens 2022 alone
 * (src/data/age-dial-parameters.json), never by the archive's recipes or foods: the low-AGE
 * arm's CML density is the green/amber edge, the high-AGE arm's the amber/red edge, and the
 * steps between and beyond them are geometric (`AGE_BREAKPOINTS`). The trials changed no
 * inflammation marker, so the dial reports how much of these compounds a dish carries, not a
 * health effect. An estimate, never a clinical figure.
 */
import { round } from './num';
import { pooledField, type FiiItem } from './fii';
import paramsData from '../data/age-dial-parameters.json';

interface AgeArm {
  cmlMgPerDay: number;
  kcalPerDay: number;
}

export interface AgeDialParameters {
  /** The nutrient-vector field carrying the food's CML (mg/100 g as eaten). */
  field: string;
  lowArm: AgeArm;
  highArm: AgeArm;
  /** The rating a dish at the low-AGE arm's density reads (the first amber rating). */
  lowArmRating: number;
  /** The rating a dish at the high-AGE arm's density reads (the first red rating). */
  highArmRating: number;
  /** Measured share of the protein-bearing foods' energy below which the dish gets no value. */
  minCoverage: number;
}

export const AGE_PARAMS = paramsData as unknown as AgeDialParameters;

export type AgeBand = 'low' | 'moderate' | 'high';

export interface DietaryAgeResult {
  /** Integer 1–10; 1 = fewest AGEs per calorie. */
  rating: number;
  band: AgeBand;
  /** Pooled CML (mg per 100 kcal) over the ingredients that report it, rounded to 0.001. */
  cmlPer100kcal: number;
  /** Share of the energy of the dish's protein-bearing foods that has a value (0..1). */
  coverage: number;
  /** Share of the dish's CML resting on estimated values (0..1). */
  estimatedShare: number;
  method: typeof AGE_METHOD;
}

/** What the stored block's figure is. */
export const AGE_METHOD = 'protein-bound CML per 100 kcal (Scheijen 2016 scale; Linkens 2022 arms)';

/** A cooked ingredient, with whether its CML value is an estimate. */
export type AgeItem = FiiItem & { cmlEstimated?: boolean };

/** An arm's CML density, mg per 100 kcal. */
const densityOf = (arm: AgeArm): number => (arm.cmlMgPerDay * 100) / arm.kcalPerDay;

/**
 * The nine breakpoints, in mg CML per 100 kcal: breakpoint k is the density at and above which
 * a dish reads at least rating k + 2. The low arm sits at `lowArmRating`, the high arm at
 * `highArmRating`, and every step is the same ratio, (high ÷ low)^(1 ÷ the ratings between
 * them). Built from the parameters alone.
 */
export function ageBreakpoints(params: AgeDialParameters = AGE_PARAMS): number[] {
  const low = densityOf(params.lowArm);
  const high = densityOf(params.highArm);
  const span = params.highArmRating - params.lowArmRating;
  if (!(low > 0) || !(high > low) || !(span > 0)) throw new Error('age dial: the high-AGE arm must exceed the low-AGE arm');
  const step = (high / low) ** (1 / span);
  return Array.from({ length: 9 }, (_, i) => low * step ** (i + 2 - params.lowArmRating));
}

/** The shipped breakpoints, mg CML per 100 kcal. */
export const AGE_BREAKPOINTS: readonly number[] = ageBreakpoints();

/** Integer 1–10 from a CML density: 1 + how many breakpoints it reaches. */
export function ageRatingOf(cmlPer100kcal: number, breakpoints: readonly number[] = AGE_BREAKPOINTS): number {
  let rating = 1;
  for (const b of breakpoints) if (cmlPer100kcal >= b) rating++;
  return rating;
}

/** Rating → band word, cut at the two arms so the word meets the dial colour (1–3, 4–6, 7–10). */
export function ageBandOf(rating: number, params: AgeDialParameters = AGE_PARAMS): AgeBand {
  if (rating < params.lowArmRating) return 'low';
  if (rating < params.highArmRating) return 'moderate';
  return 'high';
}

/** Pure fat or pure sugar (oil, table sugar): no protein to bind an AGE to. */
function isProteinFree({ nutrients: n }: FiiItem): boolean {
  return !!n && n.protein_g != null && n.protein_g <= 0.1 && ((n.fat_g ?? 0) >= 98 || (n.carbs_g ?? 0) >= 96);
}

const energyOf = (items: FiiItem[]): number => items.reduce((s, i) => s + (i.grams * (i.nutrients?.energyKcal ?? 0)) / 100, 0);

/**
 * The dish's dietary-AGE dial from its cooked ingredients (the inflammation score's items), or
 * null when foods with a CML value supply less than `minCoverage` of the energy of its protein-bearing foods.
 */
export function computeDietaryAge(items: AgeItem[], params: AgeDialParameters = AGE_PARAMS): DietaryAgeResult | null {
  const bearing = items.filter((i) => !isProteinFree(i));
  const r = pooledField(bearing, params.field);
  if (!r || !Number.isFinite(r.density)) return null;
  const coverage = round(r.coverage, 2);
  if (!(coverage > 0) || coverage < params.minCoverage) return null;
  // Round first and rate the rounded figure, so the stored density and rating always agree.
  const total = energyOf(items);
  const cmlPer100kcal = round(total > 0 ? r.density * (energyOf(bearing) / total) : r.density, 3);
  const rating = ageRatingOf(cmlPer100kcal, params === AGE_PARAMS ? AGE_BREAKPOINTS : ageBreakpoints(params));
  const cmlOf = (list: AgeItem[]) => list.reduce((s, i) => s + (i.grams * ((i.nutrients as Record<string, number | undefined> | null)?.[params.field] ?? 0)) / 100, 0);
  const cml = cmlOf(bearing);
  const estimatedShare = cml > 0 ? round(cmlOf(bearing.filter((i) => i.cmlEstimated)) / cml, 2) : 0;
  return { rating, band: ageBandOf(rating, params), cmlPer100kcal, coverage, estimatedShare, method: AGE_METHOD };
}
