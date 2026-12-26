/**
 * Aromatic bioactive term of a recipe's inflammatory-potential score.
 *
 * The score (fii.ts) reads the dish's pooled composition per 100 kcal — so turmeric, ginger,
 * garlic, saffron, black pepper, thyme/oregano and rosemary, whose characteristic bioactives
 * (curcumin, gingerols, organosulfur compounds, crocin, piperine, thymol/carvacrol, carnosic
 * and rosmarinic acids) are not composition columns and whose culinary amounts carry almost
 * no energy, are barely seen. This module adds them as one more one-sided term of the same
 * weighted sum (src/data/fii-aromatics.json):
 *
 *   z = min(cap, Σ_aromatic (effect ÷ strongest effect) · min(1, grams per serving / doseG))
 *   Δ = −weight · z ÷ (total weight of the parameter table × rawScale)
 *
 * `effect` is the aromatic's overall inflammatory effect score from Shivappa 2014, used only
 * for direction and relative size; `doseG` is a typical culinary amount per serving of the
 * matched form, so the term grows with the amount used and saturates at one typical dose.
 * Several forms of one aromatic (fresh + ground ginger) add their dose fractions before
 * saturating. `weight` is the evidence grade of the culinary-dose evidence, so Δ is never
 * positive and stays small. An aromatic food's flavonoid subclasses are left out of the
 * polyphenol term (fii-food-classes.json `aromatic`), so no food is credited twice.
 */
import { round } from './num';
import { PARAMS, totalWeight } from './fii';
import aromaticsData from '../data/fii-aromatics.json';

interface AromaticFood {
  form: string;
  doseG: number;
}
interface Aromatic {
  effect: number;
  foods: Record<string, AromaticFood>;
}
const DATA = aromaticsData as { weight: number; cap: number; aromatics: Record<string, Aromatic> };

/** Evidence weight of the aromatic term in the weighted sum (fii-parameters.json weights). */
export const AROMATIC_WEIGHT: number = DATA.weight;
/** Cap on the aromatic term's standardised value (one typical dose of the strongest aromatic = 1). */
export const AROMATIC_CAP: number = DATA.cap;
/** Score units per unit of the aromatic term: weight ÷ (total parameter weight × rawScale). */
const SCORE_PER_UNIT = DATA.weight / (totalWeight(PARAMS) * PARAMS.rawScale);
/** Largest credit (score units) the aromatic term may apply to one recipe. */
export const AROMATIC_MAX_TOTAL: number = DATA.cap * SCORE_PER_UNIT;

interface AromaticMatch {
  key: string;
  effect: number;
  doseG: number;
}
const BY_FDC = new Map<number, AromaticMatch>();
const STRONGEST = Math.max(...Object.values(DATA.aromatics).map((a) => Math.abs(a.effect)));
for (const [key, a] of Object.entries(DATA.aromatics)) {
  // Every listed aromatic is anti-inflammatory in the source; a non-negative effect or a
  // non-positive dose would turn the bounded credit into a penalty or a division by zero.
  if (!(a.effect < 0)) throw new Error(`fii-aromatics.json: ${key} effect must be negative`);
  for (const [fdcId, f] of Object.entries(a.foods)) {
    if (!(f.doseG > 0)) throw new Error(`fii-aromatics.json: ${key} ${fdcId} doseG must be positive`);
    if (BY_FDC.has(Number(fdcId))) throw new Error(`fii-aromatics.json: fdcId ${fdcId} listed twice`);
    BY_FDC.set(Number(fdcId), { key, effect: a.effect, doseG: f.doseG });
  }
}

/** The aromatic a matched food counts as, or null when it is not one. */
export function aromaticOf(fdcId: number | null | undefined): AromaticMatch | null {
  return fdcId == null ? null : BY_FDC.get(fdcId) ?? null;
}

export interface AromaticItem {
  fdcId?: number | null;
  /** The ingredient's weight as written (g, whole recipe). */
  grams: number | null | undefined;
}

/**
 * The recipe's aromatic adjustment in score units: ≤ 0, ≥ −AROMATIC_MAX_TOTAL, rounded to
 * 0.001; 0 when the recipe uses none of the listed aromatics.
 */
export function aromaticAdjustment(items: AromaticItem[], servings: number): number {
  if (!(servings > 0)) return 0;
  const fraction = new Map<string, { effect: number; f: number }>();
  for (const it of items) {
    const a = aromaticOf(it.fdcId);
    if (!a || it.grams == null || !(it.grams > 0)) continue;
    const prev = fraction.get(a.key) ?? { effect: a.effect, f: 0 };
    prev.f += it.grams / servings / a.doseG;
    fraction.set(a.key, prev);
  }
  let z = 0;
  for (const { effect, f } of fraction.values()) z += (Math.abs(effect) / STRONGEST) * Math.min(1, f);
  return round(-SCORE_PER_UNIT * Math.min(AROMATIC_CAP, z), 3) || 0;
}
