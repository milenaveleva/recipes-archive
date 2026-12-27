/**
 * Dietary advanced glycation end-products of a recipe line: the protein-bound
 * Nε-(carboxymethyl)lysine (CML) Zhang 2024 measured for the matched food in the line's cooking
 * state, in mg per 100 g as eaten (src/data/dietary-age.json, built by
 * scripts/build-dietary-age.mjs from a hand-reviewed food × cooking-method mapping). The value
 * is a property of the cooked food, so it is set on the cooked nutrient vector, after the
 * retention and yield factors (cooking.ts), and the inflammation estimate pools it like any other
 * field (fii.ts). A pair the table does not cover has no value: unknown, never zero.
 */
import ageData from '../data/dietary-age.json';
import type { CookingMethod } from './cooking';
import type { Prep } from './fii';
import type { NutrientVector } from './types';

const FOODS = (ageData as unknown as { foods: Record<string, Record<string, number>> }).foods;

/**
 * CML (mg/100 g as eaten) of a food in a cooking state, or undefined when it was not measured.
 * A juiced line is a different food from the whole fruit the table measured, so it has none.
 */
export function cmlFor(fdcId: number | null | undefined, cooking: CookingMethod | null | undefined, prep?: Prep | null): number | undefined {
  if (fdcId == null || prep === 'juiced') return undefined;
  const e = FOODS[String(fdcId)];
  if (!e) return undefined;
  const v = e[cooking ?? 'raw'] ?? e['*'];
  return Number.isFinite(v) ? v : undefined;
}

/** The cooked nutrient vector with the line's CML set, or unchanged when the table has none. */
export function withDietaryAge(
  nutrients: NutrientVector | null,
  fdcId: number | null | undefined,
  cooking: CookingMethod | null | undefined,
  prep?: Prep | null,
): NutrientVector | null {
  if (!nutrients) return nutrients;
  const cml = cmlFor(fdcId, cooking, prep);
  return cml === undefined ? nutrients : { ...nutrients, cml_mg: cml };
}
