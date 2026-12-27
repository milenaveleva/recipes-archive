/**
 * Recipe inflammatory-potential estimate: the score of the dish's pooled, cooked composition
 * (fii.ts scoreComposition — every ingredient's nutrients summed and read per 100 kcal, the
 * way the energy-adjusted DII scores a whole diet), plus the aromatic term (aromatics.ts) for
 * the spices whose bioactives no composition column carries, plus two capped penalties for the
 * dish's dietary advanced glycation end-products and its ultra-processed energy share (fii.ts
 * ageAdjustment, upfAdjustment), all on the same weighted-sum scale and outside the parameter
 * table, so none of them changes another term's push.
 *
 * The five bands are fixed edges on the score axis (fii-parameters.json `bands`), symmetric
 * about its zero point: protective nutrients at the average diet's density (Shivappa 2014
 * global means, approximated per kcal) and no free sugar, saturated or industrial trans fat.
 * The average diet itself reads mildly pro, because it exceeds the WHO saturated- and
 * trans-fat limits. Labels are relative — "anti-inflammatory" means a clearly better profile
 * than that reference, never a clinical category. Diet-level inflammation scores explain at
 * most ~2 % of biomarker variance (Lécuyer 2023), so this is an estimate for comparing dishes,
 * not a prediction of anyone's CRP.
 */
import { round, clamp } from './num';
import { scoreComposition, bundledReference, ageAdjustment, upfAdjustment, PARAMS, type FiiItem, type FiiReference, type FiiParameters, type ParamContribution } from './fii';

/** The five band edges on the score axis (fii-parameters.json `bands`). */
export interface InflammationBandEdges {
  antiMax: number;
  mildlyAntiMax: number;
  neutralMax: number;
  mildlyProMax: number;
}
const BANDS: InflammationBandEdges = PARAMS.bands;
/** The band edges, shared with the dial presentation so its colour follows the same cut-offs. */
export const INFLAMMATION_BAND_EDGES: Readonly<InflammationBandEdges> = BANDS;

export type InflammationBand =
  | 'anti-inflammatory'
  | 'mildly-anti-inflammatory'
  | 'neutral'
  | 'mildly-pro-inflammatory'
  | 'pro-inflammatory';

export interface Inflammation {
  /** Pooled-composition score plus the aromatic term, rounded to 0.1, within −2…+2. */
  score: number;
  band: InflammationBand;
  /** The aromatic adjustment already included in `score` (score units, < 0); absent when 0. */
  aromaticAdjustment?: number;
  /** The dietary-AGE penalty already included in `score` (score units, > 0); absent when 0. */
  ageAdjustment?: number;
  /** The ultra-processing penalty already included in `score` (score units, > 0); absent when 0. */
  upfAdjustment?: number;
}

/** A dish score with the per-parameter breakdown behind it, for explanation and diagnostics. */
export interface InflammationDetail extends Inflammation {
  contributions: ParamContribution[];
  /** The composition score before the aromatic term and the penalties (fii.ts scoreComposition). */
  composition: number;
  coverage: number;
  /** Share of the dish's energy whose food and cooking state have a measured CML (0 when none). */
  ageCoverage: number;
}

/** What the dish's processing contributes to the estimate: its NOVA 4 energy share (processing.ts). */
export interface InflammationContext {
  ultraProcessedPct?: number | null;
}

/**
 * Map a −2..+2 score to the five-band scale (fii-parameters.json `bands`).
 */
export function inflammationBandOf(score: number): InflammationBand {
  if (score <= BANDS.antiMax) return 'anti-inflammatory';
  if (score <= BANDS.mildlyAntiMax) return 'mildly-anti-inflammatory';
  if (score <= BANDS.neutralMax) return 'neutral';
  if (score <= BANDS.mildlyProMax) return 'mildly-pro-inflammatory';
  return 'pro-inflammatory';
}

/**
 * The dish's inflammatory-potential estimate from its cooked ingredients plus the recipe's
 * aromatic adjustment (aromatics.ts, ≤ 0) and the dietary-AGE and ultra-processing penalties
 * (≥ 0), with the per-parameter breakdown; null when no ingredient can be scored. `ref` and
 * `params` default to the shipped ones (the sensitivity script passes alternatives).
 */
export function computeInflammationDetail(
  items: FiiItem[],
  aromaticAdjustment = 0,
  ref: FiiReference = bundledReference(),
  params: FiiParameters = PARAMS,
  context: InflammationContext = {},
): InflammationDetail | null {
  const s = scoreComposition(items, ref, params);
  if (!s) return null;
  const adj = Number.isFinite(aromaticAdjustment) && aromaticAdjustment < 0 ? aromaticAdjustment : 0;
  const age = ageAdjustment(items, params);
  const upf = upfAdjustment(context.ultraProcessedPct, params);
  const ageDelta = age?.delta ?? 0;
  const upfDelta = upf?.delta ?? 0;
  const score = clamp(round(s.composition + adj + ageDelta + upfDelta, 1), -2, 2) || 0;
  const result: InflammationDetail = {
    score,
    band: inflammationBandOf(score),
    contributions: s.contributions,
    composition: s.composition,
    coverage: s.coverage,
    ageCoverage: age?.coverage ?? 0,
  };
  if (adj < 0) result.aromaticAdjustment = adj;
  if (ageDelta > 0) result.ageAdjustment = ageDelta;
  if (upfDelta > 0) result.upfAdjustment = upfDelta;
  return result;
}

/** The stored inflammation block for a dish (score, band, the adjustments that apply), or null. */
export function computeInflammation(items: FiiItem[], aromaticAdjustment = 0, context: InflammationContext = {}): Inflammation | null {
  const d = computeInflammationDetail(items, aromaticAdjustment, undefined, undefined, context);
  if (!d) return null;
  const result: Inflammation = { score: d.score, band: d.band };
  if (d.aromaticAdjustment != null) result.aromaticAdjustment = d.aromaticAdjustment;
  if (d.ageAdjustment != null) result.ageAdjustment = d.ageAdjustment;
  if (d.upfAdjustment != null) result.upfAdjustment = d.upfAdjustment;
  return result;
}
