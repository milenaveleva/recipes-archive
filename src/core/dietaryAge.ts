/**
 * Dietary advanced glycation end-products of a recipe line: the protein-bound
 * Nε-(carboxymethyl)lysine (CML) of the matched food in the line's cooking state, in mg per 100 g
 * as eaten (src/data/dietary-age.json, built by scripts/build-dietary-age.mjs from reviewed
 * laboratory values). The table is passed in, so a recipe page carries only its own foods.
 * A pair the table does not cover has no value: unknown, never zero.
 *
 * A baked or fried flour has no value of its own: the same flour forms four to five times more CML
 * in a cookie than in a loaf, because a cookie is dry, thin and sweet. `bakeKindOf` reads what the
 * dish is from its course and title.
 */
import { normalizeCourse } from './course';
import type { Prep } from './fii';
import { BISCUIT_TITLE } from './nutriscoreDish';

export type BakeKind = 'bread' | 'cake' | 'cookie';

/** mg CML per 100 g as eaten, per food id. */
export interface AgeTable {
  /** Per cooking method; `*` = every method. */
  foods: Record<string, Record<string, number>>;
  /** The methods of a food whose value is estimated from similar foods. */
  estimated: Record<string, string[]>;
  /** A baked or fried flour, by what the dish is; always estimated. */
  flours: Record<string, Record<BakeKind, number>>;
}

/** The part of the table a set of foods needs. */
export function sliceAgeTable(table: AgeTable, ids: Iterable<number>): AgeTable {
  const out: AgeTable = { foods: {}, estimated: {}, flours: {} };
  for (const n of ids) {
    const id = String(n);
    if (table.foods[id]) out.foods[id] = table.foods[id];
    if (table.estimated[id]) out.estimated[id] = table.estimated[id];
    if (table.flours[id]) out.flours[id] = table.flours[id];
  }
  return out;
}

/** Dry sweet bakes the baking-loss pattern does not name. */
const DRY_BAKE = /\b(cantuccini|gingerbread|granola|crumbles?|crumb crust)\b/i;
/** Words that make the dish a moist bake whatever else its title says. */
const MOIST_BAKE = /\b(cakes?|cheesecakes?|cupcakes?|muffins?|loaf|loaves|breads?|buns?|rolls?|pancakes?|waffles?|crêpes?|crepes?|doughnuts?|donuts?|puddings?|soft|pies?|tarts?)\b/i;

/**
 * What a flour in this dish is baked into: a dry cookie-like bake, another dessert, or bread. Only
 * the part of the title before "with" names the bake ("Cake with Cinnamon Crumble" is a cake), and
 * "biscuits" filed as Bread are the soft American ones.
 */
export function bakeKindOf(course?: string | null, title?: string | null): BakeKind {
  const name = (title ?? '').replace(/\bwith\b.*$/i, '');
  const c = normalizeCourse(course);
  // "Carrot Cake Cookies" are cookies: the plural names the bake, whatever flavours it.
  if (/\bcookies\b/i.test(name) && !/\bsoft\b/i.test(name)) return 'cookie';
  const soft = MOIST_BAKE.test(name) || (c === 'bread' && /\bbiscuits?\b/i.test(name));
  if (!soft && (BISCUIT_TITLE.test(name) || DRY_BAKE.test(name))) return 'cookie';
  return c === 'dessert' ? 'cake' : 'bread';
}

export interface CmlValue {
  /** mg per 100 g as eaten. */
  mg: number;
  /** Whether the value is estimated from similar foods rather than measured on this one. */
  estimated: boolean;
}

/**
 * The CML of a food in a cooking state, or undefined when it has no value. A juiced whole fruit or
 * vegetable is a different food, so it has none; a juice record, whose value is zero in every
 * state, keeps it.
 */
export function cmlFor(table: AgeTable, fdcId: number | null | undefined, cooking: string | null | undefined, prep?: Prep | null, bake: BakeKind = 'bread'): CmlValue | undefined {
  if (fdcId == null) return undefined;
  const id = String(fdcId);
  const method = cooking ?? 'raw';
  if (prep === 'juiced' && table.foods[id]?.['*'] !== 0) return undefined;
  const flour = table.flours[id];
  if (flour) {
    // A microwaved batter stays moist and pale, like a crumb; a fried one is a pancake, never a dry cookie.
    if (method === 'microwaved') return { mg: flour.bread, estimated: true };
    if (method === 'fried') return { mg: flour[bake === 'cookie' ? 'cake' : bake], estimated: true };
    return method === 'baked' || method === 'grilled' ? { mg: flour[bake], estimated: true } : undefined;
  }
  const food = table.foods[id];
  if (!food) return undefined;
  const key = food[method] != null ? method : '*';
  const mg = food[key];
  return mg == null ? undefined : { mg, estimated: table.estimated[id]?.includes(key) ?? false };
}
