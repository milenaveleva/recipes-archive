import { describe, it, expect } from 'vitest';
import {
  computeGlycemics,
  giBandOf,
  glBandOf,
} from './gi';

describe('GI / GL bands', () => {
  it('classifies GI: low ≤55, medium 56–69, high ≥70', () => {
    expect(giBandOf(55)).toBe('low');
    expect(giBandOf(56)).toBe('medium');
    expect(giBandOf(69)).toBe('medium');
    expect(giBandOf(70)).toBe('high');
  });
  it('classifies per-serving GL on the classic bands for every course: low ≤10, medium 11–19, high ≥20', () => {
    expect(glBandOf(0)).toBe('low');
    expect(glBandOf(10)).toBe('low');
    expect(glBandOf(11)).toBe('medium');
    expect(glBandOf(19)).toBe('medium');
    expect(glBandOf(20)).toBe('high');
    expect(glBandOf(45)).toBe('high');
  });
});

describe('computeGlycemics', () => {
  it('carb-weights the composite GI and divides GL per serving', () => {
    // potato: 30 g avail carb @ GI 78; lentils: 20 g @ GI 32.
    const g = computeGlycemics(
      [
        { availableCarb_g: 30, gi: 78 },
        { availableCarb_g: 20, gi: 32 },
      ],
      2,
    )!;
    // Σ(GI·carb)=2980, carb=50 → GI 59.6→60; total GL 29.8 ÷ 2 = 14.9→15.
    expect(g.gi).toBe(60);
    expect(g.gl).toBe(15);
    expect(g.giBand).toBe('medium');
    expect(g.glBand).toBe('medium'); // 15 per serving
  });

  it('ignores carbohydrate from foods without a published GI', () => {
    const g = computeGlycemics(
      [
        { availableCarb_g: 25, gi: 70 },
        { availableCarb_g: 100, gi: null }, // unknown GI → excluded entirely
      ],
      1,
    )!;
    expect(g.gi).toBe(70); // composite is only the GI-known source
    expect(g.gl).toBe(18); // 70×25/100 = 17.5 → 18
  });

  it('returns null when no carbohydrate source has a known GI', () => {
    expect(computeGlycemics([{ availableCarb_g: 50, gi: null }], 4)).toBeNull();
    expect(computeGlycemics([], 4)).toBeNull();
  });

  it('excludes near-carb-free foods from the denominator', () => {
    const g = computeGlycemics(
      [
        { availableCarb_g: 0.2, gi: 15 }, // below epsilon → ignored
        { availableCarb_g: 40, gi: 50 },
      ],
      1,
    )!;
    expect(g.gi).toBe(50);
  });

  it('rejects a negative GI as invalid data but still counts its carb in the denominator', () => {
    const g = computeGlycemics(
      [
        { availableCarb_g: 40, gi: 50, measured: true },
        { availableCarb_g: 60, gi: -5, measured: true }, // invalid → dropped from the composite
      ],
      1,
    )!;
    expect(g.gi).toBe(50); // composite ignores the negative-GI source
    expect(g.measuredGiPct).toBe(40); // its 60 g of carb has no usable GI → 40/100 measured
  });

  it('reports measuredGiPct: the carb share whose GI is a measured table match', () => {
    expect(
      computeGlycemics([{ availableCarb_g: 30, gi: 78, measured: true }, { availableCarb_g: 20, gi: 32, measured: true }], 2)!
        .measuredGiPct,
    ).toBe(100);
    // Predicted / category-median GIs still feed the composite but are not "measured".
    const g = computeGlycemics([{ availableCarb_g: 25, gi: 70, measured: true }, { availableCarb_g: 75, gi: 55 }], 1)!;
    expect(g.measuredGiPct).toBe(25);
    expect(g.gi).toBe(59); // (70·25 + 55·75)/100 = 58.75 — both GIs count
    expect(computeGlycemics([{ availableCarb_g: 40, gi: 60, measured: false }], 1)!.measuredGiPct).toBe(0);
  });
});

describe('servings', () => {
  it('divides GL by the actual serving count, a half serving included', () => {
    const src = [{ availableCarb_g: 100, gi: 70 }];
    expect(computeGlycemics(src, 2)!.gl).toBe(35);
    expect(computeGlycemics(src, 0.5)!.gl).toBe(140);
    expect(computeGlycemics(src, 2.5)!.gl).toBe(28);
    expect(computeGlycemics(src, 0)!.gl).toBe(70); // invalid → 1
  });
});
