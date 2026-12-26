import { describe, expect, it } from 'vitest';
import { atwaterEnergy, dropOutliers, FIBRE_2011_25, median, resolveFood, toWaterBasis, weightedMedian } from './resolve.mjs';

const rec = (source, per100g, quality = {}) => ({ source, code: '1', per100g, quality });

describe('toWaterBasis', () => {
  it('rescales every nutrient but water to the target water', () => {
    const out = toWaterBasis({ water_g: 80, protein_g: 2, sodium_mg: 10 }, 90);
    expect(out.water_g).toBe(90);
    expect(out.protein_g).toBeCloseTo(1);
    expect(out.sodium_mg).toBeCloseTo(5);
  });
  it('leaves dry foods and foods without water as published', () => {
    expect(toWaterBasis({ water_g: 10, protein_g: 20 }, 12)).toEqual({ water_g: 10, protein_g: 20 });
    expect(toWaterBasis({ water_g: 80, protein_g: 2 }, 12)).toEqual({ water_g: 80, protein_g: 2 });
    expect(toWaterBasis({ protein_g: 2 }, 80)).toEqual({ protein_g: 2 });
  });
});

describe('dropOutliers', () => {
  it('drops a value more than 3 × MAD from the median', () => {
    const kept = dropOutliers([1, 1.1, 1.2, 9].map((v) => ({ v })));
    expect(kept.map((i) => i.v)).toEqual([1, 1.1, 1.2]);
  });
  it('keeps everything below three values', () => {
    expect(dropOutliers([1, 9].map((v) => ({ v })))).toHaveLength(2);
  });
  it('floors a zero MAD at 10 % of the median', () => {
    const kept = dropOutliers([10, 10, 10, 12, 20].map((v) => ({ v })));
    expect(kept.map((i) => i.v)).toEqual([10, 10, 10, 12]);
  });
});

describe('weightedMedian', () => {
  it('is the value where cumulative weight passes half', () => {
    expect(weightedMedian([{ v: 1, w: 0.25 }, { v: 2, w: 0.25 }, { v: 3, w: 1 }])).toBe(3);
    expect(weightedMedian([{ v: 1, w: 1 }, { v: 2, w: 0.5 }, { v: 3, w: 0.25 }])).toBe(1);
  });
  it('averages the two middle values on an exact half', () => {
    expect(weightedMedian([{ v: 1, w: 1 }, { v: 3, w: 1 }])).toBe(2);
    expect(median([4, 1, 3])).toBe(3);
  });
});

describe('atwaterEnergy', () => {
  it('uses 4/9/4/2 on protein, fat, available carbohydrate and fibre', () => {
    // available carb = 20 − 4 = 16 → 4·10 + 9·5 + 4·16 + 2·4 = 157 kcal; 17·10 + 37·5 + 17·16 + 8·4 = 659 kJ
    expect(atwaterEnergy({ protein_g: 10, fat_g: 5, carbs_g: 20, fiber_g: 4 })).toEqual({ energyKcal: 157, energyKj: 659 });
    expect(atwaterEnergy({ protein_g: 10, fat_g: 5 })).toBeNull();
  });
});

describe('resolveFood', () => {
  it('resolves on the median water, recomputes energy and records provenance', () => {
    const r = resolveFood([
      rec('A', { water_g: 80, protein_g: 4, fat_g: 1, carbs_g: 14, fiber_g: 2, sugar_g: 20, energyKcal: 999 }, { protein_g: 'analytical' }),
      rec('B', { water_g: 90, protein_g: 1, fat_g: 0.5, carbs_g: 8, fiber_g: 1, energyKcal: 40 }, { protein_g: 'estimated' }),
      rec('C', { water_g: 85, protein_g: 3, fat_g: 0.6, carbs_g: 11, fiber_g: 1.5, energyKcal: 60 }, { protein_g: 'analytical' }),
    ]);
    expect(r.per100g.water_g).toBe(85);
    // protein on 85 g water: A 3, B 1.5, C 3; B lies beyond 3 × the floored MAD and is dropped
    expect(r.per100g.protein_g).toBe(3);
    expect(r.resolved.protein_g).toMatchObject({ n: 2, lo: 3, hi: 3 });
    // sugar is clamped to carbohydrate
    expect(r.per100g.sugar_g).toBe(r.per100g.carbs_g);
    expect(r.per100g.energyKcal).toBe(atwaterEnergy(r.per100g).energyKcal);
    expect(r.resolved.energyKcal.computed).toBe(true);
  });
  it('counts a borrowed value that repeats another member once', () => {
    const r = resolveFood([
      rec('A', { protein_g: 2 }, { protein_g: 'analytical' }),
      rec('B', { protein_g: 2 }, { protein_g: 'borrowed' }),
      rec('C', { protein_g: 3 }, { protein_g: 'analytical' }),
    ]);
    expect(r.resolved.protein_g.n).toBe(2);
    expect(r.per100g.protein_g).toBe(2.5);
  });
  it('gives a table with several records of the food one vote', () => {
    const r = resolveFood([
      rec('A', { water_g: 70, protein_g: 1 }),
      rec('A', { water_g: 70, protein_g: 1 }),
      rec('A', { water_g: 70, protein_g: 1 }),
      rec('B', { water_g: 80, protein_g: 2 }),
      rec('C', { water_g: 80, protein_g: 2 }),
    ]);
    // three A records against one B and one C: A weighs as one table, so B and C carry the median
    expect(r.per100g.water_g).toBe(80);
    expect(r.per100g.protein_g).toBe(2);
  });
  it('clamps the fatty-acid classes to total fat', () => {
    const r = resolveFood([
      rec('A', { fat_g: 4, satFat_g: 3, monoFat_g: 2, polyFat_g: 1 }),
      rec('B', { fat_g: 4.5, satFat_g: 3, monoFat_g: 2, polyFat_g: 1 }),
    ]);
    expect(r.per100g.fat_g).toBe(4.25);
    expect(r.per100g.satFat_g + r.per100g.monoFat_g + r.per100g.polyFat_g).toBeCloseTo(4.25, 2);
  });
  it('flags a core nutrient whose supporting values still vary by a CV above 30 %', () => {
    expect(resolveFood([rec('A', { fat_g: 4 }), rec('B', { fat_g: 10 })]).contested.fat_g).toBeCloseTo(0.43, 2);
    expect(resolveFood([rec('A', { fat_g: 4 }), rec('B', { fat_g: 4.5 })]).contested).toEqual({});
    // below the noise floor (1 g) a wide relative spread is not flagged
    expect(resolveFood([rec('A', { fat_g: 0.1 }), rec('B', { fat_g: 0.5 })]).contested).toEqual({});
  });
});

describe('resolveFood: definition-driven fields', () => {
  const withMethod = (r, fiberMethod) => ({ ...r, fiberMethod });
  it('leaves out an AOAC 2011.25 fibre beside a classic-method value', () => {
    const r = resolveFood([
      withMethod(rec('A', { water_g: 80, protein_g: 2, fat_g: 0.1, carbs_g: 16, fiber_g: 12 }), FIBRE_2011_25),
      rec('B', { water_g: 80, protein_g: 2, fat_g: 0.1, carbs_g: 16, fiber_g: 1.5 }),
      rec('C', { water_g: 80, protein_g: 2, fat_g: 0.1, carbs_g: 16, fiber_g: 1.7 }),
    ]);
    expect(r.per100g.fiber_g).toBeGreaterThanOrEqual(1.5);
    expect(r.per100g.fiber_g).toBeLessThanOrEqual(1.7);
  });
  it('takes carbohydrate, fibre and sugars together from one reference member when they spread by definition', () => {
    const r = resolveFood([
      rec('A', { water_g: 20, protein_g: 1.5, fat_g: 0.6, carbs_g: 78, fiber_g: 24, sugar_g: 28 }),
      rec('B', { water_g: 20, protein_g: 1.5, fat_g: 0.6, carbs_g: 78, fiber_g: 5.8, sugar_g: 60 }),
    ], { referenceRank: (t) => (t.source === 'A' ? 0 : 1) });
    expect(r.per100g).toMatchObject({ carbs_g: 78, fiber_g: 24, sugar_g: 28 });
    expect(r.resolved.fiber_g.reference).toBe('A:1');
  });
  it('clamps fibre to total carbohydrate', () => {
    const r = resolveFood([rec('A', { water_g: 80, protein_g: 1, fat_g: 0, carbs_g: 2, fiber_g: 3 })]);
    expect(r.per100g.fiber_g).toBe(r.per100g.carbs_g);
  });
});
