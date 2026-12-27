/**
 * Dietary advanced glycation end-products of a recipe line: the protein-bound
 * Nε-(carboxymethyl)lysine (CML) of the matched food in the line's cooking state, in mg per 100 g
 * as eaten (src/data/dietary-age.json, built by scripts/build-dietary-age.mjs from reviewed
 * laboratory values). The value belongs to the cooked food, so it is set on the cooked nutrient
 * vector, after the retention and yield factors (cooking.ts), for the AGE dial alone (score.ts).
 * A pair the table does not cover has no value: unknown, never zero.
 *
 * A baked or fried flour has no value of its own: the same flour forms four to five times more CML
 * in a cookie than in a loaf, because a cookie is dry, thin and sweet. `bakeKindOf` reads what the
 * dish is from its course and title.
 */
import ageData from '../data/dietary-age.json';
import type { FiiItem, Prep } from './fii';

export type BakeKind = 'bread' | 'cake' | 'cookie';

const DATA = ageData as unknown as {
  foods: Record<string, Record<string, number>>;
  estimated: Record<string, string[]>;
  flours: Record<string, Record<BakeKind, number>>;
};

const COOKIE_TITLE = /\b(cookies?|biscuits?|biscotti|cantuccini|crackers?|crispbreads?|shortbreads?|gingerbread|gingersnaps?|granola|crumbles?|amaretti|macaroons?)\b/i;

/** What a flour in this dish is baked into: a cookie-like dry bake, another dessert, or bread. */
export function bakeKindOf(course?: string | null, title?: string | null): BakeKind {
  if (COOKIE_TITLE.test(title ?? '')) return 'cookie';
  return course === 'Dessert' ? 'cake' : 'bread';
}

export interface CmlValue {
  /** mg per 100 g as eaten. */
  mg: number;
  /** Whether the value is estimated from similar foods rather than measured on this one. */
  estimated: boolean;
}

/**
 * The CML of a food in a cooking state, or undefined when it has no value. A juiced line is a
 * different food from the whole fruit, so it has none (a juice record carries its own).
 */
export function cmlFor(fdcId: number | null | undefined, cooking: string | null | undefined, prep?: Prep | null, bake: BakeKind = 'bread'): CmlValue | undefined {
  if (fdcId == null || prep === 'juiced') return undefined;
  const id = String(fdcId);
  const method = cooking ?? 'raw';
  const flour = DATA.flours[id];
  if (flour) {
    // A microwaved batter stays moist and pale, like a crumb; a fried one is a pancake, never a dry cookie.
    if (method === 'microwaved') return { mg: flour.bread, estimated: true };
    if (method === 'fried') return { mg: flour[bake === 'cookie' ? 'cake' : bake], estimated: true };
    return method === 'baked' || method === 'grilled' ? { mg: flour[bake], estimated: true } : undefined;
  }
  const food = DATA.foods[id];
  if (!food) return undefined;
  const key = food[method] != null ? method : '*';
  const mg = food[key];
  return mg == null ? undefined : { mg, estimated: DATA.estimated[id]?.includes(key) ?? false };
}

/** The dish's cooked items with each one's CML set on its vector, for the AGE dial. */
export function withDietaryAge<T extends FiiItem & { cooking?: string | null }>(items: T[], bake: BakeKind): (T & { cmlEstimated?: boolean })[] {
  return items.map((i) => {
    const v = i.nutrients ? cmlFor(i.fdcId, i.cooking, i.prep, bake) : undefined;
    return v ? { ...i, nutrients: { ...i.nutrients!, cml_mg: v.mg }, cmlEstimated: v.estimated } : i;
  });
}
