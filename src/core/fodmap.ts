/**
 * FODMAP estimate for a dish, per serving, in the cooked, as-eaten state.
 *
 * Each ingredient brings its six FODMAP groups per 100 g of the raw food (fructans, galacto-
 * oligosaccharides, free fructose and glucose for the excess-fructose term, lactose, sorbitol,
 * mannitol; the food data's `fodmap` block). Grams per serving are the raw grams × the content ×
 * a retention factor for what water carries away and is poured off (pasta and pulses boiled and
 * drained, pulses bought canned); with the cooking liquid kept (soups, stews, grains that absorb
 * it) all of it stays in the dish. Dry heat, steaming and frying change no published FODMAP value
 * enough to model, so they keep everything.
 *
 * Every group is read against its per-serving cut-off (Varney 2017, Monash University, as quoted
 * by Galgano 2023 and Torbica 2025): oligosaccharides (fructans + GOS) 0.30 g from grains, pulses,
 * nuts and seeds and 0.20 g from other foods; excess fructose (fructose above glucose, per food)
 * 0.15 g, or 0.40 g for a single food whose only FODMAP it is; sorbitol 0.20 g and mannitol
 * 0.20 g each, and the two together 0.40 g; lactose 1.0 g. A group's ratio is its grams over
 * the cut-off, so 1 is at the limit.
 *
 * A food is high FODMAP when any one group exceeds its cut-off (Varney 2017), so the dish load is
 * the largest ratio, with one pooled term: excess fructose and sorbitol, which share the small
 * intestine's fructose transport and were malabsorbed more together than either alone (Rumessen
 * 1987, 1988), count as one channel, the sum of the fructose ratio and the sorbitol ratio.
 * Mannitol, the oligosaccharides and lactose are each their own full-weight channel: they were
 * the triggers of different patients in a blinded reintroduction (Van den Houte 2024), and no
 * rule for adding groups across a meal has been validated (Rej 2021), so none is assumed. The
 * total FODMAP grams per serving are kept as context next to the 0.5 g per meal of the Halmos
 * 2014 low-FODMAP diet, not as a cut-off. The dial mapping is a design choice.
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

/**
 * Variants of one record that the line's own words select, keyed "<fdcId>:<variant>" in the
 * table: a stock, sauce or seasoning the line names low-FODMAP (or onion- or garlic-free) takes
 * the record's values without its onion and garlic share; a bread the line names sourdough takes
 * the sourdough fermentation's values; the green part of a leek or spring onion takes the leaves'
 * values (not when the line keeps the white or throws the green away); a dairy food the line names lactose-free takes the
 * lactase-treated product's (scripts/build-fodmap.mjs).
 */
export const FODMAP_VARIANTS: [string, RegExp][] = [
  ['low-fodmap', /\blow[- ]?fodmap\b|\b(onion|garlic)[- ]free\b/i],
  ['sourdough', /\bsourdough\b/i],
  ['lactose-free', /\blactose[- ]free\b/i],
  ['greens', /^(?!.*\b(whites?|removed|discard(ed)?|trimmed|cut off|without|no|minus)\b).*(\b(leeks?|scallions?|spring onions?|green onions?),? (greens?|tops?|leaves|green (parts?|tops?))\b|\bgreen (parts?|tops?)( only)? of\b)/i],
];

/** The table key of a line: a variant its words name when the table has one, else the record. */
export function fodmapKey(table: FodmapTable, fdcId: number, text: string): string {
  for (const [v, re] of FODMAP_VARIANTS) if (re.test(text) && table[`${fdcId}:${v}`]) return `${fdcId}:${v}`;
  return String(fdcId);
}

/**
 * What the oligosaccharide cut-off and the drained-water retention depend on: pasta, grains,
 * whole pulses, pulse products (tofu, soy milk and cream, peanuts: the pulse cut-off, never
 * drained), nuts and seeds, or other foods.
 */
export type FodmapFoodClass = 'pasta' | 'grain' | 'pulse' | 'pulse-product' | 'nut' | 'other';

export interface FodmapLine {
  /** Raw grams of the ingredient in the whole recipe. */
  rawGrams: number | null;
  excluded?: boolean;
  fodmap: FodmapPer100 | null;
  foodClass: FodmapFoodClass;
  cooking?: string | null;
  /** Whether the water the food boiled in is kept in the dish or poured off. */
  liquid?: 'kept' | 'drained' | null;
  /** The pulse was bought canned (stored as its dry equivalent, `cooking: boiled`). */
  canned?: boolean;
  /** Left out of nutrition but simmered in the dish's water-based liquid and lifted out: its water-soluble FODMAPs stay. */
  infused?: boolean;
  /**
   * The table's quality letters, one per component in FodmapPer100 order (m measured, l lower
   * bound, b borrowed from two or more sources, s borrowed from one, e estimated).
   */
  quality?: string;
}

export type FodmapGroup = 'oligos' | 'fructose' | 'polyols' | 'lactose';

export interface FodmapResult {
  /** Grams per serving: fructans, GOS, excess fructose, lactose, sorbitol, mannitol, and their total. */
  perServing: { fructan_g: number; gos_g: number; excessFructose_g: number; lactose_g: number; sorbitol_g: number; mannitol_g: number; total_g: number };
  /** Each group's grams per serving over its cut-off (1 = at the limit). */
  ratios: Record<FodmapGroup, number>;
  /** The dish load: the largest channel ratio (excess fructose and sorbitol pooled). */
  load: number;
  /** 1–10 dial, 1 = least FODMAP (shared concern scale). */
  rating: number;
  band: 'low' | 'moderate' | 'high';
  /** Every group within its cut-off, and excess fructose with sorbitol within theirs. */
  lowFodmap: boolean;
  /**
   * The share of the leading channel's grams that rest on a single-source or estimated value
   * (quality s or e): 0 when every gram is measured or borrowed from two or more sources.
   */
  estimatedShare: number;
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

/**
 * The water a pulse's GOS leach into, as a share of the dry seed's: soaked, boiled and drained,
 * common bean keeps about three quarters of its raffinose and stachyose on a dry-weight basis
 * (Queiroz 2002; an upper estimate, since solids leach too); canned and drained, dry beans keep
 * 0.31–0.70 of their raffinose-family oligosaccharides across varieties (O'Leary 2026; Pedrosa
 * 2015 finds more than a quarter lost), and the midpoint is used. The fructans of a pulse take
 * the same share (no study measures their retention). Pasta boiled and drained loses about half
 * its fructans to the water (Gélinas 2016).
 */
export const RETENTION = { pasta: 0.5, pulseBoiled: 0.75, pulseCanned: 0.5 } as const;

/**
 * Retained fraction per group: pasta boiled and drained, pulses boiled and drained, and pulses
 * bought canned (drained of their brine whatever the dish does with its own liquid). Everything
 * else, and any food whose cooking liquid is kept, keeps all.
 */
export function fodmapRetention(
  foodClass: FodmapFoodClass,
  cooking: string | null | undefined,
  liquid: 'kept' | 'drained' | null | undefined,
  canned = false,
): { fructan: number; gos: number } {
  if (canned && foodClass === 'pulse') return { fructan: RETENTION.pulseCanned, gos: RETENTION.pulseCanned };
  if (cooking !== 'boiled' && cooking !== 'blanched') return { fructan: 1, gos: 1 };
  const drained = liquid ? liquid === 'drained' : foodClass === 'pasta' || foodClass === 'pulse';
  if (!drained) return { fructan: 1, gos: 1 };
  if (foodClass === 'pasta') return { fructan: RETENTION.pasta, gos: RETENTION.pasta };
  if (foodClass === 'pulse') return { fructan: RETENTION.pulseBoiled, gos: RETENTION.pulseBoiled };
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
  // Grams of each channel resting on a weak value (single source or estimated), and in all.
  const weak = { oligos: 0, lactose: 0, polyols: 0, pooled: 0 };
  const all = { oligos: 0, lactose: 0, polyols: 0, pooled: 0 };
  const foods: FodmapPer100[] = [];
  for (const l of lines) {
    if ((l.excluded && !l.infused) || !l.fodmap || !(l.rawGrams && l.rawGrams > 0)) continue;
    foods.push(l.fodmap);
    const k = l.rawGrams / 100 / per;
    const f = l.fodmap;
    const r = fodmapRetention(l.foodClass, l.cooking, l.liquid, l.canned);
    const oligo = (f.fructan_g * r.fructan + f.gos_g * r.gos) * k;
    fructan += f.fructan_g * r.fructan * k;
    gos += f.gos_g * r.gos * k;
    if (l.foodClass === 'other') oligosOther += oligo;
    else oligosGrain += oligo;
    const ex = Math.max(0, f.fructose_g - f.glucose_g) * k;
    excess += ex;
    lactose += f.lactose_g * k;
    sorbitol += f.sorbitol_g * k;
    mannitol += f.mannitol_g * k;
    const w = (i: number) => /[se]/.test(l.quality?.[i] ?? 'm');
    const add = (ch: keyof typeof weak, g: number, isWeak: boolean) => { all[ch] += g; if (isWeak) weak[ch] += g; };
    add('oligos', f.fructan_g * r.fructan * k, w(0));
    add('oligos', f.gos_g * r.gos * k, w(1));
    add('lactose', f.lactose_g * k, w(4));
    add('polyols', f.sorbitol_g * k, w(5));
    add('polyols', f.mannitol_g * k, w(6));
    add('pooled', ex, w(2) || w(3));
    add('pooled', f.sorbitol_g * k, w(5));
  }
  if (!foods.length) return null;

  const oligos = oligosGrain / CUTOFF.oligosGrain + oligosOther / CUTOFF.oligosOther;
  const lac = lactose / CUTOFF.lactose;
  const sorb = sorbitol / CUTOFF.polyolSingle;
  const polyols = Math.max(sorb, mannitol / CUTOFF.polyolSingle, (sorbitol + mannitol) / CUTOFF.polyols);
  // The 0.40 g cut-off is for a single fruit or vegetable whose only FODMAP is excess fructose,
  // a property of the food, so it holds for a dish whose only FODMAP-carrying food carries no other group.
  // Lines that carry no FODMAP at all (water, oil, ice, most spices) do not make it a mixed dish.
  const carriers = foods.filter((f) => f.fructan_g > 0 || f.gos_g > 0 || f.fructose_g > 0 || f.lactose_g > 0 || f.sorbitol_g > 0 || f.mannitol_g > 0);
  const f0 = carriers.length === 1 ? carriers[0] : null;
  const fructoseOnly = !!f0 && f0.fructan_g === 0 && f0.gos_g === 0 && f0.lactose_g === 0 && f0.sorbitol_g === 0 && f0.mannitol_g === 0;
  const fructose = excess / (fructoseOnly ? CUTOFF.fructoseSole : CUTOFF.fructose);

  const ratios: Record<FodmapGroup, number> = { oligos, fructose, polyols, lactose: lac };
  const load = Math.max(oligos, lac, polyols, fructose + sorb);
  const lowFodmap = load <= 1;
  const rating = fodmapRating(load);
  const channels: [keyof typeof weak, number][] = [['oligos', oligos], ['lactose', lac], ['polyols', polyols], ['pooled', fructose + sorb]];
  const lead = channels.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  const estimatedShare = all[lead] > 0 ? weak[lead] / all[lead] : 0;
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  return {
    perServing: {
      fructan_g: r3(fructan), gos_g: r3(gos), excessFructose_g: r3(excess), lactose_g: r3(lactose), sorbitol_g: r3(sorbitol), mannitol_g: r3(mannitol),
      total_g: r3(fructan + gos + excess + lactose + sorbitol + mannitol),
    },
    ratios: { oligos: r3(oligos), fructose: r3(fructose), polyols: r3(polyols), lactose: r3(lac) },
    load: r3(load),
    rating,
    band: rating <= 3 ? 'low' : rating <= 6 ? 'moderate' : 'high',
    lowFodmap,
    estimatedShare: r3(estimatedShare),
  };
}

export const FODMAP_METHOD = 'FODMAP v2 (Varney 2017 cut-offs)';

/** The committed nutrition.fodmap block, in the key order both serializers emit. */
export function storedFodmap(r: FodmapResult) {
  return {
    rating: r.rating,
    band: r.band,
    lowFodmap: r.lowFodmap,
    load: r.load,
    estimatedShare: r.estimatedShare,
    ratios: r.ratios,
    perServing: r.perServing,
    method: FODMAP_METHOD,
  };
}
