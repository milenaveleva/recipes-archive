/**
 * The juice share of produce run through a juicer (`prep: juiced`).
 *
 * A juicer keeps the liquid and discards the pulp, so a juiced fruit or vegetable on its
 * whole-food record is scored as the juice it yields: its mass times the juice yield, at the
 * whole food's per-100 g composition (the sugars, acids, minerals and vitamins are dissolved
 * in the cell sap that becomes the juice) except dietary fibre, which stays mostly in the
 * pomace. Citrus with a USDA fresh-juice record is re-pointed to that record instead
 * (scripts/set-produce-prep.mjs, src/data/juice-yields.json), so this applies only to a
 * line still on a whole-food record.
 *
 * - Juice yield: a citrus record's USDA yield (src/data/juice-yields.json) when it has one;
 *   apple 0.67 (screw-press yield 61.9–71.6 %, Wilczyński 2019) and carrot 0.52 (mechanical
 *   pressing 48–55 %, Aliyev 2021); any other fruit or vegetable the median of the USDA
 *   citrus yields (0.66), USDA's household "fruit yields … juice" portions.
 * - Fibre: the juice keeps 12.5 % of the whole food's fibre per 100 g — the median ratio of
 *   juice to whole-food fibre over ten USDA FoodData Central pairs (apple 0.2/2.4, carrot
 *   0.8/2.8, grape 0.2/0.9, grapefruit 0.1/1.1, lemon 0.3/2.8, lime 0.4/2.8, orange 0.2/2.4,
 *   pineapple 0.2/1.4, pomegranate 0.1/4.0, tomato 0.4/1.2 g/100 g). The removed fibre's
 *   energy (2 kcal/g, Regulation (EU) 1169/2011) leaves with it.
 */
import type { FoodRecord } from './match';
import type { NutrientVector } from './types';
import type { Prep } from './fii';
import USDA_JUICE_YIELDS from '../data/juice-yields.json';

/** Juice yield by food, matched on the description (Wilczyński 2019, Aliyev 2021). */
const YIELDS: [RegExp, number][] = [
  [/^apples?\b/i, 0.67],
  [/^carrots?\b/i, 0.52],
];
/** Median of the USDA citrus juice yields (src/data/juice-yields.json), for other produce. */
export const DEFAULT_JUICE_YIELD = 0.66;
/** Share of the whole food's fibre (per 100 g) left in its juice (median of USDA pairs). */
export const JUICE_FIBRE_RETENTION = 0.125;
const FIBRE_KCAL_PER_G = 2;
const KJ_PER_KCAL = 4.184;

/** Whether a juiced line on this food is scored as its juice share (a whole fruit or vegetable record). */
export function juiceApplies(food: FoodRecord | undefined, prep: Prep | null | undefined): food is FoodRecord {
  return prep === 'juiced' && !!food && /^(Fruits|Vegetables)/.test(food.category ?? '') && !/\bjuices?\b/i.test(food.description);
}

const USDA = USDA_JUICE_YIELDS as unknown as Record<string, { yield?: number } | string>;

/** Juice yield (g juice per g produce) for a whole fruit or vegetable record. */
export function juiceYield(food: FoodRecord): number {
  const usda = food.fdcId != null ? USDA[String(food.fdcId)] : undefined;
  if (usda && typeof usda === 'object' && typeof usda.yield === 'number') return usda.yield;
  return YIELDS.find(([re]) => re.test(food.description))?.[1] ?? DEFAULT_JUICE_YIELD;
}

/** A line that already measures the juice ("60 ml celery juice") weighs the juice itself. */
const JUICE_LINE = /\bjuices?\b/i;

/**
 * The juice view of one ingredient: the juice mass and its per-100 g composition. `line` is
 * the ingredient text; when it names the juice itself its grams are the juice already.
 * Anything juiceApplies rejects passes through unchanged.
 */
export function juiceIngredient(
  grams: number | null,
  nutrients: NutrientVector | null,
  food: FoodRecord | undefined,
  prep: Prep | null | undefined,
  line?: string | null,
): { grams: number | null; nutrients: NutrientVector | null } {
  if (!juiceApplies(food, prep)) return { grams, nutrients };
  return { grams: juicedGrams(grams, food, prep, line), nutrients: nutrients ? juiceNutrients(nutrients) : nutrients };
}

/** The juice mass of a juiced line (its grams times the juice yield), else the grams unchanged. */
export function juicedGrams(grams: number | null, food: FoodRecord | undefined, prep: Prep | null | undefined, line?: string | null): number | null {
  if (grams == null || !juiceApplies(food, prep) || JUICE_LINE.test(line ?? '')) return grams;
  return grams * juiceYield(food);
}

function juiceNutrients(n: NutrientVector): NutrientVector {
  const fibre = n.fiber_g;
  if (fibre == null || !Number.isFinite(fibre) || fibre <= 0) return n;
  const removed = fibre * (1 - JUICE_FIBRE_RETENTION);
  const out: NutrientVector = { ...n, fiber_g: fibre - removed };
  if (n.carbs_g != null && Number.isFinite(n.carbs_g)) out.carbs_g = Math.max(0, n.carbs_g - removed);
  if (n.energyKcal != null && Number.isFinite(n.energyKcal)) out.energyKcal = Math.max(0, n.energyKcal - removed * FIBRE_KCAL_PER_G);
  if (n.energyKj != null && Number.isFinite(n.energyKj)) out.energyKj = Math.max(0, n.energyKj - removed * FIBRE_KCAL_PER_G * KJ_PER_KCAL);
  return out;
}
