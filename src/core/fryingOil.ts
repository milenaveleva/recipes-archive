/**
 * The eaten share of a frying bath (deep or shallow frying oil), derived from the food fried
 * in it. Bognár 2002 leaves frying fat out of the base recipe and adds back the fat the food
 * absorbs, tabulated in grams per 100 g of the raw ready-to-fry food (Part 2, eq. 8): the
 * recipe line keeps the whole bath as written and stores this share as `eatenFraction`.
 *
 * Uptake per 100 g of raw food (Bognár 2002 Part 2):
 * - breaded (a crumb coating is fried with the food): fish and shellfish 6 (Tables 21, 23, 25),
 *   vegetables, potatoes and mushrooms 5 (Tables 27, 29, 34), everything else 5;
 * - batter (flour is fried with the food, no crumbs): 7, the pan-cake row (Table 38);
 * - plain: each food's own group uptake (`fatUptakeFor`, e.g. vegetables 1, potato fried in a
 *   pan 4), potatoes deep fried 5 (Table 31); a food with no tabulated group takes 5.
 *
 * Only a measured bath counts: a fat line cooked `fried` whose text says it is for (deep or
 * shallow) frying and states its amount. A line that already weighs the eaten fat (the source
 * states the absorbed amount, gives no amount, or the grams sit well below the poured volume)
 * keeps its weight; greasing fat and marinades keep their stored share.
 */
import { cookingGroupOf, fatUptakeTabulated, type CookableFood, type CookingGroup } from './cooking';

export interface FryingLine {
  raw: string;
  item?: string | null;
  quantity?: number | null;
  grams?: number | null;
  milliliters?: number | null;
  fdcId?: number | null;
  cooking?: string | null;
  excludeFromNutrition?: boolean;
}

/** A line that names a frying bath. */
const BATH = /\b(?:for (?:deep[- ]?|shallow[- ]?)?frying|(?:deep|shallow)[- ]?fr(?:y|ying|ied)|to (?:deep[- ]?|shallow[- ]?)?fry(?: in)?|frying oil|oil for the fryer)\b/i;
const DEEP = /\b(?:deep[- ]?fr\w*|for frying|fryer)\b/i;
const CRUMB = /\b(?:bread ?crumbs?|breadcrumbs|panko|crumbs?|cornflakes?|matzo meal)\b/i;
const BATTER_GROUPS: ReadonlySet<CookingGroup> = new Set(['flour']);
const FISH_GROUPS: ReadonlySet<CookingGroup> = new Set(['fish-lean', 'fish-fatty', 'shellfish']);

export const UPTAKE = {
  breadedFish: 6,
  breaded: 5,
  batter: 7,
  potatoDeep: 5,
  untabulated: 5,
} as const;

const isFat = (food: CookableFood | undefined) => /Fats and Oils/.test(food?.category ?? '');

/** Whether the line is a frying bath (a fried fat line whose text names frying). */
export function isFryingBath(line: FryingLine, food: CookableFood | undefined): boolean {
  return line.cooking === 'fried' && isFat(food) && BATH.test(`${line.raw} ${line.item ?? ''}`);
}

/** A fat's density is about 0.92 g/ml; grams under 80 % of that are an eaten amount, not the pour. */
const OIL_G_PER_ML = 0.92;

/** Whether a bath line weighs the whole poured bath (so its eaten share is derived). */
export function weighsWholeBath(line: FryingLine): boolean {
  if (line.quantity == null || /\babsorb/i.test(line.raw)) return false;
  if (line.milliliters != null && line.grams != null && line.grams < 0.8 * OIL_G_PER_ML * line.milliliters) return false;
  return true;
}

/**
 * The eaten share of each frying-bath line of a recipe, index-aligned with `lines` (null for a
 * line that is no bath, or a recipe with no food fried in it). The absorbed fat of every fried,
 * counted, non-fat line is summed and shared among the baths by their weight, capped at the bath.
 */
export function fryingOilShares(lines: FryingLine[], foodOf: (id: number) => CookableFood | undefined): (number | null)[] {
  const food = lines.map((l) => (l.fdcId != null ? foodOf(l.fdcId) : undefined));
  const bath = lines.map((l, i) => isFryingBath(l, food[i]) && weighsWholeBath(l) && (l.grams ?? 0) > 0);
  const bathGrams = lines.reduce((s, l, i) => s + (bath[i] ? (l.grams ?? 0) : 0), 0);
  if (!(bathGrams > 0)) return lines.map(() => null);
  const deep = lines.some((l, i) => bath[i] && DEEP.test(l.raw));
  const fried = lines
    .map((l, i) => ({ l, f: food[i], g: cookingGroupOf(food[i]) }))
    .filter(({ l, f }) => l.cooking === 'fried' && !l.excludeFromNutrition && (l.grams ?? 0) > 0 && f && !isFat(f));
  const crumbed = fried.some(({ l }) => CRUMB.test(`${l.item ?? ''} ${l.raw}`));
  const battered = !crumbed && fried.some(({ g }) => BATTER_GROUPS.has(g));
  const main = [...fried].sort((a, b) => (b.l.grams ?? 0) - (a.l.grams ?? 0)).find(({ l, g }) => !BATTER_GROUPS.has(g) && g !== 'egg' && !CRUMB.test(l.raw));
  const rate = (g: CookingGroup): number => {
    if (crumbed) return main && FISH_GROUPS.has(main.g) ? UPTAKE.breadedFish : UPTAKE.breaded;
    if (battered) return UPTAKE.batter;
    if (g === 'potato' && deep) return UPTAKE.potatoDeep;
    return fatUptakeTabulated(g, 'fried') ?? UPTAKE.untabulated;
  };
  const absorbed = fried.reduce((s, { l, g }) => s + ((l.grams ?? 0) * rate(g)) / 100, 0);
  if (!(absorbed > 0)) return lines.map(() => null);
  const share = Math.min(1, absorbed / bathGrams);
  return lines.map((_, i) => (bath[i] ? Math.round(share * 1000) / 1000 : null));
}
