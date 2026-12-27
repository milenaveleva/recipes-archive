import { describe, it, expect } from 'vitest';
import {
  AGE_BREAKPOINTS,
  AGE_METHOD,
  AGE_PARAMS,
  ageBandOf,
  ageBreakpoints,
  ageRatingOf,
  computeDietaryAge,
} from './ageDial';
import type { FiiItem } from './fii';

/** A food of `kcal` kcal/100 g carrying `cml` mg CML per 100 g (undefined = not measured). */
const food = (kcal: number, cml?: number, grams = 100): FiiItem => ({
  grams,
  nutrients: { energyKcal: kcal, protein_g: 10, ...(cml === undefined ? {} : { cml_mg: cml }) },
});

/** The shared dial colour bands (src/lib/recipe.ts ratingTone): 1–3 good, 4–6 mid, 7–10 bad. */
const ratingTone = (r: number) => (r <= 3 ? 'good' : r <= 6 ? 'mid' : 'bad');

const LOW = (2.63 * 100) / 2004; // Linkens 2022 low-AGE arm, mg CML per 100 kcal
const HIGH = (7.02 * 100) / 2138; // high-AGE arm

describe('age dial bands (from the Linkens 2022 arms alone)', () => {
  it('pins the two arms', () => {
    expect(AGE_PARAMS.lowArm).toEqual({ cmlMgPerDay: 2.63, kcalPerDay: 2004 });
    expect(AGE_PARAMS.highArm).toEqual({ cmlMgPerDay: 7.02, kcalPerDay: 2138 });
    expect(LOW).toBeCloseTo(0.131, 3);
    expect(HIGH).toBeCloseTo(0.328, 3);
  });

  it('puts the low arm at the green/amber edge and the high arm at the amber/red edge', () => {
    expect(AGE_BREAKPOINTS).toHaveLength(9);
    expect(AGE_BREAKPOINTS[AGE_PARAMS.lowArmRating - 2]).toBeCloseTo(LOW, 12);
    expect(AGE_BREAKPOINTS[AGE_PARAMS.highArmRating - 2]).toBeCloseTo(HIGH, 12);
    expect(ratingTone(ageRatingOf(LOW))).toBe('mid');
    expect(ratingTone(ageRatingOf(LOW * 0.999))).toBe('good');
    expect(ratingTone(ageRatingOf(HIGH))).toBe('bad');
    expect(ratingTone(ageRatingOf(HIGH * 0.999))).toBe('mid');
  });

  it('steps geometrically: every breakpoint is the same ratio above the last', () => {
    const step = (HIGH / LOW) ** (1 / 3);
    expect(step).toBeCloseTo(1.358, 3);
    for (let i = 1; i < AGE_BREAKPOINTS.length; i++) expect(AGE_BREAKPOINTS[i] / AGE_BREAKPOINTS[i - 1]).toBeCloseTo(step, 12);
    expect(AGE_BREAKPOINTS[0]).toBeCloseTo(LOW / step ** 2, 12);
    expect(AGE_BREAKPOINTS[8]).toBeCloseTo(HIGH * step ** 3, 12);
  });

  it('rates 1 + the breakpoints reached, bounded 1..10', () => {
    expect(ageRatingOf(0)).toBe(1);
    AGE_BREAKPOINTS.forEach((b, i) => {
      expect(ageRatingOf(b)).toBe(i + 2);
      expect(ageRatingOf(b * 0.999)).toBe(i + 1);
    });
    expect(ageRatingOf(100)).toBe(10);
  });

  it('names the bands where the dial colours change', () => {
    for (let r = 1; r <= 10; r++) {
      const tone = ratingTone(r);
      expect(ageBandOf(r)).toBe(tone === 'good' ? 'low' : tone === 'mid' ? 'moderate' : 'high');
    }
  });

  it('builds the bands from the parameters alone: moving an arm moves only its edge', () => {
    const moved = ageBreakpoints({ ...AGE_PARAMS, highArm: { cmlMgPerDay: 14.04, kcalPerDay: 2138 } });
    expect(moved[AGE_PARAMS.lowArmRating - 2]).toBeCloseTo(LOW, 12);
    expect(moved[AGE_PARAMS.highArmRating - 2]).toBeCloseTo(2 * HIGH, 12);
    expect(() => ageBreakpoints({ ...AGE_PARAMS, highArm: AGE_PARAMS.lowArm })).toThrow();
  });

  it('reads no recipe or food data: the module imports only the pooling, the rounding helper and its parameters', () => {
    const sources = import.meta.glob('./ageDial.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const src = Object.values(sources)[0];
    const imports = [...src.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
    expect(imports.sort()).toEqual(['../data/age-dial-parameters.json', './fii', './num']);
    expect(src).not.toMatch(/content\/recipes|usda-foods|dietary-age\.json|readFile/);
  });
});

describe('computeDietaryAge (a dish)', () => {
  it('is null when no ingredient has a measured CML — no fake best score', () => {
    expect(computeDietaryAge([])).toBeNull();
    expect(computeDietaryAge([food(200), food(100)])).toBeNull();
  });

  it('reads CML per 100 kcal of the dish and rates it', () => {
    // 100 g at 200 kcal carrying 0.5 mg CML: 0.25 mg per 100 kcal, between the arms (amber).
    const r = computeDietaryAge([food(200, 0.5)])!;
    expect(r.cmlPer100kcal).toBe(0.25);
    expect(r.coverage).toBe(1);
    expect(r.rating).toBe(ageRatingOf(0.25));
    expect(r.band).toBe('moderate');
    expect(r.method).toBe(AGE_METHOD);
    expect(computeDietaryAge([food(200, 0)])).toMatchObject({ rating: 1, band: 'low', cmlPer100kcal: 0 });
  });

  it('treats an unmeasured ingredient as unknown, not zero: same density, lower coverage', () => {
    const alone = computeDietaryAge([food(200, 2)])!;
    const withUnknown = computeDietaryAge([food(200, 2), food(200)])!;
    expect(withUnknown.cmlPer100kcal).toBe(alone.cmlPer100kcal);
    expect(withUnknown.coverage).toBe(0.5);
    // A measured zero dilutes it instead.
    const withZero = computeDietaryAge([food(200, 2), food(200, 0)])!;
    expect(withZero.cmlPer100kcal).toBeCloseTo(alone.cmlPer100kcal / 2, 3);
    expect(withZero.coverage).toBe(1);
  });

  it('rates the stored, rounded density, so the stored figure and rating always agree', () => {
    for (const cml of [0.13, 0.131, 0.1313, 0.33, 0.6]) {
      const r = computeDietaryAge([food(100, cml)])!;
      expect(r.rating).toBe(ageRatingOf(r.cmlPer100kcal));
    }
  });

  it('gives no value when under half the energy was measured, whatever the measured part reads', () => {
    expect(AGE_PARAMS.minCoverage).toBe(0.5);
    expect(computeDietaryAge([food(100, 0), food(300)])).toBeNull();
    expect(computeDietaryAge([food(100, 5), food(300)])).toBeNull();
    expect(computeDietaryAge([food(100, 0), food(100)])).toMatchObject({ rating: 1, coverage: 0.5 });
  });

  it('never counts pure fat or sugar as measured, and lets them dilute the density', () => {
    const oil = (cml?: number): FiiItem => ({ grams: 10, nutrients: { energyKcal: 900, protein_g: 0, fat_g: 100, carbs_g: 0, ...(cml === undefined ? {} : { cml_mg: cml }) } });
    const sugar: FiiItem = { grams: 10, nutrients: { energyKcal: 400, protein_g: 0, fat_g: 0, carbs_g: 100 } };
    expect(computeDietaryAge([oil(0), food(90)])).toBeNull();
    expect(computeDietaryAge([oil(0), sugar])).toBeNull();
    const plain = computeDietaryAge([food(90, 0.9)])!;
    const oiled = computeDietaryAge([food(90, 0.9), oil(0)])!;
    expect(oiled.coverage).toBe(1);
    expect(oiled.cmlPer100kcal).toBeCloseTo(plain.cmlPer100kcal / 2, 3);
    // Measured or not, the oil reads the same.
    expect(computeDietaryAge([food(90, 0.9), oil()])).toEqual(oiled);
  });

  it('reports the share of the CML that rests on estimated values', () => {
    const est = { ...food(100, 0.3), cmlEstimated: true };
    expect(computeDietaryAge([food(100, 0.1), est])!.estimatedShare).toBe(0.75);
    expect(computeDietaryAge([food(100, 0.1)])!.estimatedShare).toBe(0);
    expect(computeDietaryAge([{ ...food(100, 0), cmlEstimated: true }])!.estimatedShare).toBe(0);
  });
});
