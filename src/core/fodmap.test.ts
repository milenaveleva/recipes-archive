import { describe, it, expect } from 'vitest';
import { computeFodmap, fodmapKey, fodmapRating, fodmapRetention, CUTOFF, RETENTION, type FodmapPer100, type FodmapLine, type FodmapTable } from './fodmap';

const zero: FodmapPer100 = { fructan_g: 0, gos_g: 0, fructose_g: 0, glucose_g: 0, lactose_g: 0, sorbitol_g: 0, mannitol_g: 0 };
const line = (grams: number, f: Partial<FodmapPer100>, over: Partial<FodmapLine> = {}): FodmapLine => ({
  rawGrams: grams, fodmap: { ...zero, ...f }, foodClass: 'other', ...over,
});

describe('computeFodmap', () => {
  it('returns null when no line carries FODMAP data', () => {
    expect(computeFodmap([{ rawGrams: 100, fodmap: null, foodClass: 'other' }], 1)).toBeNull();
  });

  it('reads each group against its Varney cut-off, per serving', () => {
    // 1 g lactose per serving = exactly at the limit.
    const r = computeFodmap([line(200, { lactose_g: 2 })], 4)!;
    expect(r.perServing.lactose_g).toBeCloseTo(1);
    expect(r.ratios.lactose).toBeCloseTo(1);
    expect(r.lowFodmap).toBe(true);
    expect(r.band).toBe('low');
  });

  it('uses the grain cut-off for oligosaccharides from grains and the other cut-off otherwise', () => {
    const grain = computeFodmap([line(100, { fructan_g: 0.3 }, { foodClass: 'grain' })], 1)!;
    const veg = computeFodmap([line(100, { fructan_g: 0.3 })], 1)!;
    expect(grain.ratios.oligos).toBeCloseTo(0.3 / CUTOFF.oligosGrain);
    expect(veg.ratios.oligos).toBeCloseTo(0.3 / CUTOFF.oligosOther);
  });

  it('counts fructose only in excess of glucose, per food', () => {
    const r = computeFodmap([line(10, { fructose_g: 6, glucose_g: 2 }), line(100, { glucose_g: 10 })], 1)!;
    expect(r.perServing.excessFructose_g).toBeCloseTo(0.4);
  });

  it('applies the sole-fructose cut-off only to a single food whose only FODMAP is fructose', () => {
    const alone = computeFodmap([line(10, { fructose_g: 3 })], 1)!;
    expect(alone.ratios.fructose).toBeCloseTo(0.3 / CUTOFF.fructoseSole);
    // The food's own other groups, however small, rule it out; so does a second food.
    const withTrace = computeFodmap([line(10, { fructose_g: 3, sorbitol_g: 0.001 })], 1)!;
    expect(withTrace.ratios.fructose).toBeCloseTo(0.3 / CUTOFF.fructose);
    const twoFoods = computeFodmap([line(10, { fructose_g: 3 }), line(100, { lactose_g: 0.01 })], 1)!;
    expect(twoFoods.ratios.fructose).toBeCloseTo(0.3 / CUTOFF.fructose);
    // A line with no FODMAP at all (water, oil, ice) leaves the fruit the dish's only one.
    const withWater = computeFodmap([line(10, { fructose_g: 3 }), line(200, {})], 1)!;
    expect(withWater.ratios.fructose).toBeCloseTo(0.3 / CUTOFF.fructoseSole);
  });

  it('reads each polyol against 0.2 g and the two together against 0.4 g', () => {
    // Sorbitol 0.35 g with a trace of mannitol is over the single-polyol cut-off.
    const sorb = computeFodmap([line(100, { sorbitol_g: 0.35, mannitol_g: 0.03 })], 1)!;
    expect(sorb.ratios.polyols).toBeCloseTo(0.35 / 0.2);
    expect(sorb.lowFodmap).toBe(false);
    // 0.15 g + 0.15 g: each within 0.2 g, together 0.3 g within 0.4 g.
    const both = computeFodmap([line(100, { sorbitol_g: 0.15, mannitol_g: 0.15 })], 1)!;
    expect(both.ratios.polyols).toBeCloseTo(0.75);
    // 0.19 g + 0.19 g: each within, together 0.38 g within; 0.2 + 0.25 over by the total.
    expect(computeFodmap([line(100, { sorbitol_g: 0.19, mannitol_g: 0.25 })], 1)!.ratios.polyols).toBeCloseTo(0.25 / 0.2);
  });

  it('has no jump where a second polyol appears', () => {
    const ratio = (m: number) => computeFodmap([line(100, { sorbitol_g: 0.1, mannitol_g: m })], 1)!.ratios.polyols;
    // Mannitol crossing 0.02 g used to halve the cut-off; the ratio now moves smoothly.
    expect(ratio(0.0199)).toBeCloseTo(ratio(0.0201), 3);
  });

  it('pools excess fructose with sorbitol and reads every other group on its own', () => {
    // Fructose 0.6 of its cut-off + sorbitol 0.6 of its cut-off: together 1.2, over.
    const pooled = computeFodmap([line(100, { fructose_g: 0.09, sorbitol_g: 0.12 })], 1)!;
    expect(pooled.load).toBeCloseTo(1.2);
    expect(pooled.lowFodmap).toBe(false);
    // Mannitol does not pool with fructose: 0.6 + 0.6 stays at 0.6.
    const mannitol = computeFodmap([line(100, { fructose_g: 0.09, mannitol_g: 0.12 })], 1)!;
    expect(mannitol.load).toBeCloseTo(0.6);
    expect(mannitol.lowFodmap).toBe(true);
  });

  it('takes the largest channel as the load, every group at full weight', () => {
    const r = computeFodmap([line(10, { fructan_g: 1.8, lactose_g: 9 })], 1)!;
    // oligos 0.18/0.2 = 0.9, lactose 0.9: neither over, no stacking.
    expect(r.load).toBeCloseTo(0.9);
    expect(r.lowFodmap).toBe(true);
    expect(r.band).toBe('low');
    const over = computeFodmap([line(10, { fructan_g: 3, lactose_g: 9 })], 1)!;
    expect(over.load).toBeCloseTo(1.5);
    expect(over.rating).toBeGreaterThanOrEqual(4);
  });

  it('keeps the total FODMAP grams per serving as context', () => {
    const r = computeFodmap([line(100, { fructan_g: 0.1, gos_g: 0.05, fructose_g: 0.3, glucose_g: 0.1, lactose_g: 0.2, sorbitol_g: 0.05, mannitol_g: 0.02 })], 1)!;
    expect(r.perServing.total_g).toBeCloseTo(0.1 + 0.05 + 0.2 + 0.2 + 0.05 + 0.02);
  });

  it('agrees with the dial: low FODMAP exactly when the load is at most 1', () => {
    for (const g of [0.1, 0.19, 0.2, 0.21, 0.5, 2]) {
      const r = computeFodmap([line(100, { fructan_g: g })], 1)!;
      expect(r.lowFodmap).toBe(r.load <= 1);
      expect(r.rating <= 3).toBe(r.lowFodmap);
    }
  });

  it('drops part of the fructans of pasta boiled and drained, none when the liquid is kept', () => {
    const drained = computeFodmap([line(80, { fructan_g: 1 }, { foodClass: 'pasta', cooking: 'boiled' })], 1)!;
    const kept = computeFodmap([line(80, { fructan_g: 1 }, { foodClass: 'pasta', cooking: 'boiled', liquid: 'kept' })], 1)!;
    expect(drained.perServing.fructan_g).toBeCloseTo(0.8 * RETENTION.pasta);
    expect(kept.perServing.fructan_g).toBeCloseTo(0.8);
  });

  it('reads the liquid field on synthetic pulse lines: kept, drained and absent', () => {
    const gos = (over: Partial<FodmapLine>) => computeFodmap([line(100, { gos_g: 1 }, { foodClass: 'pulse', cooking: 'boiled', ...over })], 1)!.perServing.gos_g;
    expect(gos({})).toBeCloseTo(RETENTION.pulseBoiled); // a pulse defaults to drained
    expect(gos({ liquid: 'drained' })).toBeCloseTo(RETENTION.pulseBoiled);
    expect(gos({ liquid: 'kept' })).toBeCloseTo(1); // a dal or soup keeps its GOS
    expect(gos({ cooking: 'baked', liquid: 'drained' })).toBeCloseTo(1); // only boiling leaches
    // A grain boiled and explicitly drained loses nothing (no drained-water factor for grains).
    expect(computeFodmap([line(100, { fructan_g: 1 }, { foodClass: 'grain', cooking: 'boiled', liquid: 'drained' })], 1)!.perServing.fructan_g).toBeCloseTo(1);
  });

  it('reads a canned pulse with the canned retention whatever the dish does with its liquid', () => {
    const gos = (over: Partial<FodmapLine>) => computeFodmap([line(100, { gos_g: 1 }, { foodClass: 'pulse', cooking: 'boiled', canned: true, ...over })], 1)!.perServing.gos_g;
    expect(gos({})).toBeCloseTo(RETENTION.pulseCanned);
    expect(gos({ liquid: 'kept' })).toBeCloseTo(RETENTION.pulseCanned);
    expect(RETENTION.pulseCanned).toBeLessThan(RETENTION.pulseBoiled);
  });

  it('never drains a pulse product (tofu, soy milk)', () => {
    expect(fodmapRetention('pulse-product', 'boiled', null)).toEqual({ fructan: 1, gos: 1 });
    expect(fodmapRetention('pulse-product', 'boiled', null, true)).toEqual({ fructan: 1, gos: 1 });
  });

  it('skips excluded and weightless lines', () => {
    const r = computeFodmap([line(100, { lactose_g: 5 }, { excluded: true }), line(0, { lactose_g: 5 }), line(10, { lactose_g: 1 })], 1)!;
    expect(r.perServing.lactose_g).toBeCloseTo(0.1);
  });
});

describe('fodmapRetention', () => {
  it('keeps everything without boiling', () => {
    expect(fodmapRetention('pulse', 'baked', null)).toEqual({ fructan: 1, gos: 1 });
  });
  it('takes pulses as drained by default and grains as kept', () => {
    expect(fodmapRetention('pulse', 'boiled', null).gos).toBe(RETENTION.pulseBoiled);
    expect(fodmapRetention('grain', 'boiled', null).gos).toBe(1);
  });
});

describe('fodmapRating', () => {
  it('puts the limit at the top of green and doubles add 2.25 steps', () => {
    expect(fodmapRating(0)).toBe(1);
    expect(fodmapRating(1)).toBe(3);
    expect(fodmapRating(2)).toBe(6);
    expect(fodmapRating(4)).toBe(8);
    expect(fodmapRating(100)).toBe(10);
  });
});

describe('src/data/fodmap.json', () => {
  it('gives every bundled food all seven components, so no dish loses its estimate to a gap', async () => {
    const foods = (await import('../data/usda-foods.json')).default as { fdcId: number }[];
    const table = (await import('../data/fodmap.json')).default as Record<string, { v: number[]; q: string }>;
    const missing = foods.filter((f) => !table[String(f.fdcId)] || table[String(f.fdcId)].v.length !== 7 || table[String(f.fdcId)].v.some((x) => !(x >= 0)));
    expect(missing.map((f) => f.fdcId)).toEqual([]);
  });
});

describe('stored canned and liquid fields', () => {
  it('reach the FODMAP lines from the stored frontmatter', async () => {
    const { fodmapFor, storedScoringFields } = await import('./recipeScore');
    const table = { '1': { v: [0, 1, 0, 0, 0, 0, 0], q: 'mmmmmmm', c: 'pulse' as const } };
    const gos = (ing: Record<string, unknown>) => fodmapFor([storedScoringFields({ grams: 100, fdcId: 1, cooking: 'boiled', ...ing })], 1, table)!.perServing.gos_g;
    expect(gos({})).toBeCloseTo(RETENTION.pulseBoiled);
    expect(gos({ canned: true })).toBeCloseTo(RETENTION.pulseCanned);
    expect(gos({ liquid: 'kept' })).toBeCloseTo(1);
    expect(gos({ liquid: 'bogus' })).toBeCloseTo(RETENTION.pulseBoiled);
  });
});

describe('infused aromatics and line variants', () => {
  it('counts an excluded line only when it was infused in the liquid', () => {
    const onion = line(100, { fructan_g: 1 });
    expect(computeFodmap([{ ...onion, excluded: true }, line(100, {})], 1)!.perServing.fructan_g).toBe(0);
    expect(computeFodmap([{ ...onion, excluded: true, infused: true }], 1)!.perServing.fructan_g).toBeCloseTo(1);
  });

  it('reads leek and spring-onion greens as the leaves, not the whole plant', async () => {
    const table = (await import('../data/fodmap.json')).default as unknown as FodmapTable;
    for (const line of ['36 g leek greens, finely chopped', '1 leek, green parts only']) expect(fodmapKey(table, 81006308, line), line).toBe('81006308:greens');
    for (const line of ['1 spring onion, green part only, thinly sliced', 'green part of 1 spring onion, to garnish']) expect(fodmapKey(table, 170005, line), line).toBe('170005:greens');
    for (const line of ['2 leeks (white and light green parts)', '125 g leeks, white and light green part, finely chopped', '2 leeks, sliced', '2 leeks, green tops removed', '3 leeks, tops trimmed', '1 leek without green parts']) expect(fodmapKey(table, 81006308, line), line).toBe('81006308');
    expect(fodmapKey(table, 170005, '4 scallions, sliced, whites and greens kept apart')).toBe('170005');
    expect(table['81006308:greens'].v[0]).toBe(0);
    // Chives follow the direct assay and their low Monash rating.
    expect(table['169994'].v[0]).toBe(0);
  });

  it('selects a variant only when the line names it and the table has it', () => {
    const table = {
      '7': { v: [1, 0, 0, 0, 0, 0, 0], q: 'eeeeeee', c: 'other' as const },
      '7:low-fodmap': { v: [0, 0, 0, 0, 0, 0, 0], q: 'eeeeeee', c: 'other' as const },
      '8': { v: [1, 0, 0, 0, 0, 0, 0], q: 'eeeeeee', c: 'grain' as const },
      '8:sourdough': { v: [0.5, 0, 0, 0, 0, 0, 0], q: 'eeeeeee', c: 'grain' as const },
    };
    expect(fodmapKey(table, 7, '500 ml low-FODMAP vegetable stock')).toBe('7:low-fodmap');
    expect(fodmapKey(table, 7, '1 tsp garlic-free seasoning')).toBe('7:low-fodmap');
    expect(fodmapKey(table, 7, '500 ml vegetable stock')).toBe('7');
    expect(fodmapKey(table, 8, '2 slices sourdough bread')).toBe('8:sourdough');
    expect(fodmapKey(table, 8, '2 slices low-FODMAP bread')).toBe('8');
    expect(fodmapKey(table, 9, 'low FODMAP stock')).toBe('9');
    expect(fodmapKey({ ...table, '7:lactose-free': table['7'] }, 7, '250 ml lactose-free milk')).toBe('7:lactose-free');
  });

  it('carries infused and the variant through the stored frontmatter', async () => {
    const { fodmapFor, storedScoringFields } = await import('./recipeScore');
    const table = {
      '7': { v: [1, 0, 0, 0, 0, 0, 0], q: 'eeeeeee', c: 'other' as const },
      '7:low-fodmap': { v: [0.1, 0, 0, 0, 0, 0, 0], q: 'eeeeeee', c: 'other' as const },
    };
    const fructan = (ing: Record<string, unknown>) =>
      fodmapFor([storedScoringFields({ grams: 100, fdcId: 7, raw: '100 g stock', item: 'stock', ...ing }), storedScoringFields({ grams: 1, fdcId: 7 })], 1, table)!.perServing.fructan_g;
    expect(fructan({})).toBeCloseTo(1.01);
    expect(fructan({ raw: '100 g low-FODMAP stock', item: 'low-FODMAP stock' })).toBeCloseTo(0.11);
    expect(fructan({ excludeFromNutrition: true })).toBeCloseTo(0.01);
    expect(fructan({ excludeFromNutrition: true, infused: true })).toBeCloseTo(1.01);
  });
});

describe('src/data/fodmap.json variants and fresh cheeses', () => {
  it('holds variants only for records it holds, and fresh cheeses keep their lactose', async () => {
    const table = (await import('../data/fodmap.json')).default as Record<string, { v: number[]; q: string }>;
    const variants = Object.keys(table).filter((k) => k.includes(':'));
    expect(variants.length).toBeGreaterThan(0);
    expect(variants.filter((k) => !table[k.split(':')[0]] || !/^\d+:(low-fodmap|sourdough|lactose-free|greens)$/.test(k))).toEqual([]);
    // A lactose-free dairy line counts no lactose.
    expect(table['171304:lactose-free']?.v[4]).toBe(0);
    // A variant never carries more oligosaccharides than its record.
    expect(variants.filter((k) => table[k].v[0] > table[k.split(':')[0]].v[0] + 1e-9)).toEqual([]);
    // Fresh mozzarella, burrata, whole-milk ricotta (Facioni 2021, Natrella 2023, Paskaš 2019).
    expect(table['83120360'].v[4]).toBeGreaterThanOrEqual(0.354);
    expect(table['9000128'].v[4]).toBeGreaterThanOrEqual(1.48);
    expect(table['170851'].v[4]).toBeGreaterThanOrEqual(4.29);
    // A fresh bulb keeps its fructans whatever its line says; only seasonings and powders have the replacer variant.
    for (const id of ['169230', '169246', '170000']) expect(table[`${id}:low-fodmap`]).toBeUndefined();
  });
});

describe('estimatedShare', () => {
  it('is the share of the leading channel resting on single-source or estimated values', () => {
    const measured = line(100, { fructan_g: 0.3 }, { quality: 'mmmmmmm' });
    const guessed = line(100, { fructan_g: 0.1 }, { quality: 'emmmmmm' });
    const lactose = line(100, { lactose_g: 0.5 }, { quality: 'mmmmemm' });
    expect(computeFodmap([measured, guessed, lactose], 1)!.estimatedShare).toBeCloseTo(0.25);
    expect(computeFodmap([lactose], 1)!.estimatedShare).toBe(1);
    expect(computeFodmap([line(100, { fructan_g: 0.3 })], 1)!.estimatedShare).toBe(0);
  });
});
