import { describe, it, expect } from 'vitest';
import { computeFodmap, fodmapRating, fodmapRetention, CUTOFF, type FodmapPer100, type FodmapLine } from './fodmap';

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

  it('applies the sole-fructose cut-off only when nothing else is present', () => {
    const alone = computeFodmap([line(10, { fructose_g: 3 })], 1)!;
    expect(alone.ratios.fructose).toBeCloseTo(0.3 / CUTOFF.fructoseSole);
    const mixed = computeFodmap([line(10, { fructose_g: 3, lactose_g: 5 })], 1)!;
    expect(mixed.ratios.fructose).toBeCloseTo(0.3 / CUTOFF.fructose);
  });

  it('uses the single-polyol cut-off when only one polyol is present', () => {
    const one = computeFodmap([line(10, { sorbitol_g: 2 })], 1)!;
    expect(one.ratios.polyols).toBeCloseTo(0.2 / CUTOFF.polyolSingle);
    const both = computeFodmap([line(10, { sorbitol_g: 2, mannitol_g: 2 })], 1)!;
    expect(both.ratios.polyols).toBeCloseTo(0.4 / CUTOFF.polyols);
  });

  it('pools fructose and polyols into one channel and adds half of the others', () => {
    const r = computeFodmap([line(10, { fructose_g: 1.5, sorbitol_g: 2, lactose_g: 10 })], 1)!;
    // fructose 0.15/0.15 = 1, polyols 0.2/0.2 = 1 → osmotic 2; lactose 1 → load 2 + 0.5.
    expect(r.load).toBeCloseTo(2.5);
    expect(r.lowFodmap).toBe(false);
    expect(r.rating).toBeGreaterThanOrEqual(4);
  });

  it('fails the low-FODMAP filter when groups within their cut-offs stack past the guard', () => {
    const r = computeFodmap([line(10, { fructan_g: 1.8, lactose_g: 9 })], 1)!;
    expect(r.ratios.oligos).toBeLessThanOrEqual(1);
    expect(r.ratios.lactose).toBeLessThanOrEqual(1);
    expect(r.lowFodmap).toBe(false);
    expect(r.band).not.toBe('low');
  });

  it('drops part of the fructans of pasta boiled and drained, none when the liquid is kept', () => {
    const drained = computeFodmap([line(80, { fructan_g: 1 }, { foodClass: 'pasta', cooking: 'boiled' })], 1)!;
    const kept = computeFodmap([line(80, { fructan_g: 1 }, { foodClass: 'pasta', cooking: 'boiled', liquid: 'kept' })], 1)!;
    expect(drained.perServing.fructan_g).toBeCloseTo(0.4);
    expect(kept.perServing.fructan_g).toBeCloseTo(0.8);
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
    expect(fodmapRetention('pulse', 'boiled', null).gos).toBe(0.75);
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
