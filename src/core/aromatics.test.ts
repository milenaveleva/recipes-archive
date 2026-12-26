import { describe, it, expect } from 'vitest';
import { aromaticAdjustment, aromaticOf, AROMATIC_WEIGHT, AROMATIC_CAP, AROMATIC_MAX_TOTAL } from './aromatics';
import { PARAMS, totalWeight, foodClassOf, scoreComposition } from './fii';
import { computeScores } from './score';

const GINGER = 169231; // Ginger root, raw (dose 5 g / serving)
const GINGER_GROUND = 170926; // Spices, ginger, ground (dose 1.2 g / serving)
const TURMERIC = 172231; // Spices, turmeric, ground (dose 1 g / serving)
const GARLIC = 169230; // Garlic, raw (dose 3 g / serving)
const ONION = 170000; // Onions, raw — a vegetable, not an aromatic
const PEPPER = 170931; // Spices, pepper, black (dose 0.5 g / serving)
const OREGANO = 171328; // Spices, oregano, dried (dose 0.5 g / serving)

/** One unit of the aromatic term in score units. */
const UNIT = AROMATIC_WEIGHT / (totalWeight(PARAMS) * PARAMS.rawScale);

describe('aromaticAdjustment', () => {
  it('pins the evidence weight, the cap and the Shivappa 2014 effect scores', () => {
    expect(AROMATIC_WEIGHT).toBe(0.25);
    expect(AROMATIC_CAP).toBe(1);
    expect(AROMATIC_MAX_TOTAL).toBeCloseTo(AROMATIC_CAP * UNIT, 12);
    expect(aromaticOf(TURMERIC)?.effect).toBe(-0.785);
    expect(aromaticOf(GINGER)?.effect).toBe(-0.453);
    expect(aromaticOf(GARLIC)?.effect).toBe(-0.412);
    expect(aromaticOf(PEPPER)?.effect).toBe(-0.131);
    expect(aromaticOf(ONION)).toBeNull(); // a vegetable: its flavonols are composition
    expect(aromaticOf(84001971)).toBeNull(); // butter is not an aromatic
  });

  it('is 0 without aromatics, servings or weight', () => {
    expect(aromaticAdjustment([], 4)).toBe(0);
    expect(aromaticAdjustment([{ fdcId: 84001971, grams: 50 }], 4)).toBe(0);
    expect(aromaticAdjustment([{ fdcId: GINGER, grams: 20 }], 0)).toBe(0);
    expect(aromaticAdjustment([{ fdcId: GINGER, grams: null }], 4)).toBe(0);
  });

  it('scales with the dose per serving and saturates at one typical dose', () => {
    const at = (g: number) => aromaticAdjustment([{ fdcId: GINGER, grams: g }], 4);
    const ratio = 0.453 / 0.785; // ginger's effect relative to the strongest (turmeric)
    expect(at(10)).toBe(Math.round(-UNIT * ratio * 0.5 * 1000) / 1000); // ½ dose
    expect(at(20)).toBe(Math.round(-UNIT * ratio * 1000) / 1000); // one dose
    expect(at(400)).toBe(at(20));
    let prev = 0;
    for (let g = 0; g <= 40; g += 1) {
      const d = at(g);
      expect(d).toBeLessThanOrEqual(prev);
      prev = d;
    }
  });

  it('adds forms of one aromatic before saturating', () => {
    const half = aromaticAdjustment([{ fdcId: GINGER, grams: 10 }], 4);
    const both = aromaticAdjustment([{ fdcId: GINGER, grams: 10 }, { fdcId: GINGER_GROUND, grams: 2.4 }], 4);
    expect(both).toBeLessThan(half);
    expect(both).toBe(aromaticAdjustment([{ fdcId: GINGER, grams: 20 }], 4));
  });

  it('never exceeds the cap, however many aromatics: at most a few hundredths of a score unit', () => {
    const all = aromaticAdjustment([TURMERIC, GINGER, GARLIC, PEPPER, OREGANO].map((fdcId) => ({ fdcId, grams: 1000 })), 1);
    expect(all).toBe(Math.round(-AROMATIC_MAX_TOTAL * 1000) / 1000);
    expect(AROMATIC_MAX_TOTAL).toBeLessThan(0.1);
  });

  it('credits no aromatic twice: its flavonoids are left out of the polyphenol term', () => {
    expect(foodClassOf(OREGANO)?.aromatic).toBe(true);
    const n = { energyKcal: 265, fiber_g: 42.5, flavones_mg: 1000, flavonols_mg: 20 };
    const asAromatic = scoreComposition([{ grams: 100, nutrients: n, fdcId: OREGANO }])!;
    const asFood = scoreComposition([{ grams: 100, nutrients: n }])!;
    const poly = (s: typeof asFood) => s.contributions.find((c) => c.key === 'polyphenols')?.push ?? 0;
    expect(Math.abs(poly(asAromatic))).toBe(0);
    expect(poly(asFood)).toBeLessThan(0);
  });

  it('credits a ginger-sweetened drink without erasing its free-sugar load', () => {
    const HONEY = { energyKcal: 304, sugar_g: 82.1, fiber_g: 0.2, magnesium_mg: 2, vitC_mg: 0.5, vitE_mg: 0, satFat_g: 0 };
    const GINGER_N = { energyKcal: 80, sugar_g: 1.7, fiber_g: 2, magnesium_mg: 43, vitC_mg: 5, vitE_mg: 0.26, satFat_g: 0.2 };
    const drink = [
      { grams: 130, nutrients: HONEY, fdcId: 169640, gi: null },
      { grams: 200, nutrients: GINGER_N, fdcId: GINGER, gi: null },
    ];
    const withCredit = computeScores(drink, 4).inflammation!;
    expect(withCredit.aromaticAdjustment).toBeLessThan(0);
    expect(withCredit.score).toBeGreaterThan(0); // still pro: the honey dominates
  });

  it('reads the as-written weight (rawGrams), not the cooked mass', () => {
    const N = { energyKcal: 80, fiber_g: 2, sugar_g: 1.7 };
    const asWritten = computeScores([{ grams: 2, rawGrams: 5, nutrients: N, fdcId: GINGER, gi: null }], 1);
    expect(asWritten.inflammation!.aromaticAdjustment).toBe(aromaticAdjustment([{ fdcId: GINGER, grams: 5 }], 1));
  });
});
