/**
 * Per-serving vitamin and mineral highlights: each nutrient's share of the FDA 2016
 * Daily Value (21 CFR 101.9) in one serving of the cooked dish. The nutrient-balance
 * index counts only its nine nutrients (balance.ts); these highlights show the rest —
 * folate, B12, zinc, vitamin D and the other vitamins and minerals — without changing the
 * index. The share is of one serving as the recipe divides it, shown beside that serving's
 * energy. 10 % and 20 % are display thresholds only: they are the levels of the FDA's
 * food-level "good source" and "high" nutrient-content claims (21 CFR 101.54), which are
 * defined per reference amount customarily consumed and, for meals and main dishes, per
 * named component food, so a recipe serving cannot carry those claims and the chips do not
 * make them.
 *
 * Niacin is read as niacin equivalents (preformed niacin + protein / 6). Vitamin A is the tables'
 * retinol activity equivalents: complete for USDA, CoFID and AFCD, whose carotene figures count
 * α-carotene and β-cryptoxanthin; Ciqual and Frida publish β-carotene alone, so their RAE omits
 * the minor provitamin carotenoids, a small understatement no table value can correct.
 *
 * Folate is read as dietary folate equivalents (`folateDfe_ug`), the Daily Value's unit,
 * and as total folate for a food without a DFE figure (equal for foods with no added
 * folic acid). A food that omits a nutrient adds nothing to it, so a highlight is never
 * overstated.
 */
import type { NutrientVector } from './types';

/** One highlighted nutrient: its vector field, label, unit and FDA 2016 Daily Value. */
export interface MicronutrientDef {
  key: string;
  label: string;
  dv: number;
  /** The per-100 g amount of this nutrient in a food, or undefined when unreported. */
  read: (n: NutrientVector) => number | undefined;
}

const field = (k: keyof NutrientVector) => (n: NutrientVector) => {
  const v = n[k];
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
};

/**
 * Niacin in mg niacin equivalents (NE), the Daily Value's unit: preformed niacin plus the niacin
 * made from tryptophan, 60 mg tryptophan = 1 mg NE. The tables do not report tryptophan, so it is
 * taken as 1 % of protein (Freese & Lysne 2023), giving NE = niacin + protein (g) / 6, the formula
 * Sugimoto 2024 applies to food-table data. An estimate: the 60 : 1 yield is an average that varies
 * between people. A food reporting neither adds nothing.
 */
function niacinEquivalents(n: NutrientVector): number | undefined {
  const niacin = field('niacin_mg')(n);
  const protein = field('protein_g')(n);
  if (niacin === undefined && protein === undefined) return undefined;
  return (niacin ?? 0) + (protein ?? 0) / 6;
}

/** The vitamins and minerals with an FDA Daily Value that the food tables report. */
export const MICRONUTRIENTS: readonly MicronutrientDef[] = [
  { key: 'vitA', label: 'Vitamin A', dv: 900, read: field('vitA_ug') },
  { key: 'vitC', label: 'Vitamin C', dv: 90, read: field('vitC_mg') },
  { key: 'vitD', label: 'Vitamin D', dv: 20, read: field('vitD_ug') },
  { key: 'vitE', label: 'Vitamin E', dv: 15, read: field('vitE_mg') },
  { key: 'vitK', label: 'Vitamin K', dv: 120, read: field('vitK_ug') },
  { key: 'thiamin', label: 'Thiamin (B1)', dv: 1.2, read: field('thiamin_mg') },
  { key: 'riboflavin', label: 'Riboflavin (B2)', dv: 1.3, read: field('riboflavin_mg') },
  { key: 'niacin', label: 'Niacin (B3)', dv: 16, read: niacinEquivalents },
  { key: 'pantothenicAcid', label: 'Pantothenic acid (B5)', dv: 5, read: field('pantothenicAcid_mg') },
  { key: 'vitB6', label: 'Vitamin B6', dv: 1.7, read: field('vitB6_mg') },
  { key: 'folate', label: 'Folate', dv: 400, read: (n) => field('folateDfe_ug')(n) ?? field('folate_ug')(n) },
  { key: 'vitB12', label: 'Vitamin B12', dv: 2.4, read: field('vitB12_ug') },
  { key: 'choline', label: 'Choline', dv: 550, read: field('choline_mg') },
  { key: 'calcium', label: 'Calcium', dv: 1300, read: field('calcium_mg') },
  { key: 'iron', label: 'Iron', dv: 18, read: field('iron_mg') },
  { key: 'magnesium', label: 'Magnesium', dv: 420, read: field('magnesium_mg') },
  { key: 'phosphorus', label: 'Phosphorus', dv: 1250, read: field('phosphorus_mg') },
  { key: 'potassium', label: 'Potassium', dv: 4700, read: field('potassium_mg') },
  { key: 'zinc', label: 'Zinc', dv: 11, read: field('zinc_mg') },
  { key: 'selenium', label: 'Selenium', dv: 55, read: field('selenium_ug') },
  { key: 'copper', label: 'Copper', dv: 0.9, read: field('copper_mg') },
  { key: 'manganese', label: 'Manganese', dv: 2.3, read: field('manganese_mg') },
];

/** Smallest share of the Daily Value per serving that is stored and shown (a display threshold). */
export const GOOD_SOURCE_PCT = 10;
/** Share of the Daily Value per serving from which a chip is emphasised (a display threshold). */
export const HIGH_SOURCE_PCT = 20;

/** Label of a highlighted nutrient key ("folate" → "Folate"), or the key itself. */
export function micronutrientLabel(key: string): string {
  return MICRONUTRIENTS.find((m) => m.key === key)?.label ?? key;
}

/** Running per-nutrient totals (absolute amounts) over a dish's ingredients. */
export function emptyMicronutrientTotals(): Record<string, number> {
  return Object.fromEntries(MICRONUTRIENTS.map((m) => [m.key, 0]));
}

/** Add one ingredient (`n` per 100 g, `grams` eaten) to the totals. */
export function addMicronutrients(totals: Record<string, number>, n: NutrientVector, grams: number): void {
  for (const m of MICRONUTRIENTS) {
    const v = m.read(n);
    if (v != null && v > 0) totals[m.key] += (v * grams) / 100;
  }
}

/**
 * The per-serving %DV of every nutrient at or above the good-source threshold, highest
 * first, rounded to whole percent: `{ vitK: 120, folate: 45, … }`.
 */
export function micronutrientHighlights(totals: Record<string, number>, servings: number): Record<string, number> {
  const per = servings > 0 ? servings : 1;
  return Object.fromEntries(
    MICRONUTRIENTS.map((m) => [m.key, Math.round(((totals[m.key] / per) / m.dv) * 100)] as const)
      .filter(([, pct]) => pct >= GOOD_SOURCE_PCT)
      .sort((a, b) => b[1] - a[1]),
  );
}
