/**
 * FODMAP estimate for a dish, per serving, in the cooked, as-eaten state.
 *
 * Each ingredient brings its six FODMAP groups per 100 g of the raw food (fructans, galacto-
 * oligosaccharides, free fructose and glucose for the excess-fructose term, lactose, sorbitol,
 * mannitol; the food data's `fodmap` block). Grams per serving are the raw grams × the content ×
 * a retention factor for what boiling water carries away and is poured off (pasta and pulses
 * cooked and drained); with the cooking liquid kept (soups, stews, grains that absorb it) all of
 * it stays in the dish. Dry heat, steaming and frying change no published FODMAP value enough to
 * model, so they keep everything.
 *
 * Every group is read against its per-serving cut-off (Varney 2017, Monash University):
 * oligosaccharides (fructans + GOS) 0.30 g from grains, pulses, nuts and seeds and 0.20 g from
 * other foods; excess fructose (fructose above glucose, per food) 0.15 g, or 0.40 g when it is the
 * only FODMAP present; polyols (sorbitol + mannitol) 0.40 g, or 0.20 g when only one of them is
 * present; lactose 1.0 g. A group's ratio is its grams over the cut-off, so 1 is at the limit.
 *
 * Groups that act the same way add up: excess fructose and polyols both draw water into the
 * small intestine, and eaten together they are malabsorbed more than either alone (Rumessen
 * 1987, 1988), so they form one osmotic channel (the sum of their ratios); fructans and GOS form
 * the oligosaccharide channel, as Monash pools them; lactose is its own channel. The dish load
 * is the worst channel plus half of the other two, as groups with different mechanisms add
 * partly at most (Shepherd 2008; Murray 2014). The cross-channel weight, the dial mapping and the
 * low-FODMAP stacking guard are design choices; no combination rule is validated.
 *
 * Every figure is an estimate, never a clinical verdict: tolerance differs a lot between people
 * and groups, so the per-group ratios are kept for the per-group chips.
 */

export interface FodmapPer100 {
  fructan_g: number;
  gos_g: number;
  fructose_g: number;
  glucose_g: number;
  lactose_g: number;
  sorbitol_g: number;
  mannitol_g: number;
}

/**
 * src/data/fodmap.json, by fdcId: `v` the seven components per 100 g raw food in FodmapPer100
 * order (fructans, GOS, fructose, glucose, lactose, sorbitol, mannitol), `q` one provenance
 * letter per value (measured, borrowed, estimated), `c` the food class, `m` the merged food the
 * values come from when it is another record (scripts/bundle-fodmap.mjs).
 */
export type FodmapTable = Record<string, { v: number[]; q: string; c: FodmapFoodClass; m?: number }>;

/** What the oligosaccharide cut-off and the drained-water retention depend on. */
export type FodmapFoodClass = 'pasta' | 'grain' | 'pulse' | 'nut' | 'other';

export interface FodmapLine {
  /** Raw grams of the ingredient in the whole recipe. */
  rawGrams: number | null;
  excluded?: boolean;
  fodmap: FodmapPer100 | null;
  foodClass: FodmapFoodClass;
  cooking?: string | null;
  /** Whether the water the food boiled in is kept in the dish or poured off. */
  liquid?: 'kept' | 'drained' | null;
}

export type FodmapGroup = 'oligos' | 'fructose' | 'polyols' | 'lactose';

export interface FodmapResult {
  /** Grams per serving: fructans, GOS, excess fructose, lactose, sorbitol, mannitol. */
  perServing: { fructan_g: number; gos_g: number; excessFructose_g: number; lactose_g: number; sorbitol_g: number; mannitol_g: number };
  /** Each group's grams per serving over its cut-off (1 = at the limit). */
  ratios: Record<FodmapGroup, number>;
  /** The dish load: worst channel + half of the others. */
  load: number;
  /** 1–10 dial, 1 = least FODMAP (shared concern scale). */
  rating: number;
  band: 'low' | 'moderate' | 'high';
  /** Every group within its cut-off and the groups together within the stacking guard. */
  lowFodmap: boolean;
}

export const CUTOFF = {
  oligosGrain: 0.3,
  oligosOther: 0.2,
  fructose: 0.15,
  fructoseSole: 0.4,
  polyols: 0.4,
  polyolSingle: 0.2,
  lactose: 1.0,
} as const;

/** Sum of the group ratios a low-FODMAP dish may reach (design choice). */
export const STACKING_GUARD = 1.5;
/** A ratio at or below this counts as "absent" for the sole-FODMAP and single-polyol cut-offs. */
const ABSENT = 0.1;

/**
 * Retained fraction per group when the food boils and its water is poured off: pasta loses about
 * half its fructans to the water (Torbica 2025); pulses lose about a quarter of their GOS when
 * boiled and drained (Njoumi 2019). Everything else, and any food whose liquid is kept, keeps all.
 */
export function fodmapRetention(foodClass: FodmapFoodClass, cooking: string | null | undefined, liquid: 'kept' | 'drained' | null | undefined): { fructan: number; gos: number } {
  if (cooking !== 'boiled' && cooking !== 'blanched') return { fructan: 1, gos: 1 };
  const drained = liquid ? liquid === 'drained' : foodClass === 'pasta' || foodClass === 'pulse';
  if (!drained) return { fructan: 1, gos: 1 };
  if (foodClass === 'pasta') return { fructan: 0.5, gos: 0.5 };
  if (foodClass === 'pulse') return { fructan: 0.75, gos: 0.75 };
  return { fructan: 1, gos: 1 };
}

/** Load → 1–10: at the limit (load 1) is the top of green, doubling the load adds 2.25 steps. */
export function fodmapRating(load: number): number {
  if (!(load > 0)) return 1;
  return Math.min(10, Math.max(1, Math.ceil(3 + 2.25 * Math.log2(load))));
}

export function computeFodmap(lines: FodmapLine[], servings: number): FodmapResult | null {
  const per = servings > 0 ? servings : 1;
  let oligosGrain = 0, oligosOther = 0, fructan = 0, gos = 0, excess = 0, lactose = 0, sorbitol = 0, mannitol = 0;
  let any = false;
  for (const l of lines) {
    if (l.excluded || !l.fodmap || !(l.rawGrams && l.rawGrams > 0)) continue;
    any = true;
    const k = l.rawGrams / 100 / per;
    const f = l.fodmap;
    const r = fodmapRetention(l.foodClass, l.cooking, l.liquid);
    const oligo = (f.fructan_g * r.fructan + f.gos_g * r.gos) * k;
    fructan += f.fructan_g * r.fructan * k;
    gos += f.gos_g * r.gos * k;
    if (l.foodClass === 'other') oligosOther += oligo;
    else oligosGrain += oligo;
    excess += Math.max(0, f.fructose_g - f.glucose_g) * k;
    lactose += f.lactose_g * k;
    sorbitol += f.sorbitol_g * k;
    mannitol += f.mannitol_g * k;
  }
  if (!any) return null;

  const oligos = oligosGrain / CUTOFF.oligosGrain + oligosOther / CUTOFF.oligosOther;
  const lac = lactose / CUTOFF.lactose;
  const singlePolyol = Math.min(sorbitol, mannitol) <= ABSENT * CUTOFF.polyolSingle;
  const polyols = (sorbitol + mannitol) / (singlePolyol ? CUTOFF.polyolSingle : CUTOFF.polyols);
  const fructoseOnly = Math.max(oligos, lac, polyols) <= ABSENT;
  const fructose = excess / (fructoseOnly ? CUTOFF.fructoseSole : CUTOFF.fructose);

  const ratios: Record<FodmapGroup, number> = { oligos, fructose, polyols, lactose: lac };
  const channels = [fructose + polyols, oligos, lac].sort((a, b) => b - a);
  const load = channels[0] + 0.5 * (channels[1] + channels[2]);
  const sum = oligos + fructose + polyols + lac;
  const lowFodmap = Object.values(ratios).every((x) => x <= 1) && sum <= STACKING_GUARD;
  // The dial agrees with the filter: a low-FODMAP dish is green, any other dish is not.
  const rating = lowFodmap ? Math.min(3, fodmapRating(load)) : Math.max(4, fodmapRating(load));
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  return {
    perServing: {
      fructan_g: r3(fructan), gos_g: r3(gos), excessFructose_g: r3(excess), lactose_g: r3(lactose), sorbitol_g: r3(sorbitol), mannitol_g: r3(mannitol),
    },
    ratios: { oligos: r3(oligos), fructose: r3(fructose), polyols: r3(polyols), lactose: r3(lac) },
    load: r3(load),
    rating,
    band: rating <= 3 ? 'low' : rating <= 6 ? 'moderate' : 'high',
    lowFodmap,
  };
}

export const FODMAP_METHOD = 'FODMAP v1 (Varney 2017 cut-offs)';

/** The committed nutrition.fodmap block, in the key order both serializers emit. */
export function storedFodmap(r: FodmapResult) {
  return {
    rating: r.rating,
    band: r.band,
    lowFodmap: r.lowFodmap,
    load: r.load,
    ratios: r.ratios,
    perServing: r.perServing,
    method: FODMAP_METHOD,
  };
}
