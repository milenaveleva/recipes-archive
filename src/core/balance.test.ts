import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  computeBalance, balanceScoreOf, balanceBandOf, type BalanceInput,
  DV, MRV, NR_REFERENCE, LIM_REFERENCE, BREAKPOINT_MULTIPLES, SCORE_BREAKPOINTS, BALANCE_ANCHORS,
} from './balance';

/** A zero-filled per-100g basis; tests set only the fields they exercise. */
const base = (over: Partial<BalanceInput>): BalanceInput => ({
  energyKcalPer100g: 100,
  protein_g: 0,
  fiber_g: 0,
  vitA_ug: 0,
  vitC_mg: 0,
  vitE_mg: 0,
  calcium_mg: 0,
  iron_mg: 0,
  potassium_mg: 0,
  magnesium_mg: 0,
  satFat_g: 0,
  freeSugar_g: 0,
  sodium_mg: 0,
  ...over,
});

describe('fixed bands built on the reference values only', () => {
  it('derives the nine breakpoints from the Daily Value / limit counts and the 2,000 kcal day', () => {
    expect(NR_REFERENCE).toBe(45); // 9 nutrients × 5 %DV (100 kcal of a 2,000 kcal day)
    expect(LIM_REFERENCE).toBe(15); // 3 limits × 5 % MRV
    expect(BREAKPOINT_MULTIPLES.map((k) => Math.round(k * 1000) / 1000)).toEqual([0.25, 0.354, 0.5, 0.707, 1, 1.414, 2, 2.828, 4]);
    expect(SCORE_BREAKPOINTS).toEqual([-3.7, 0.9, 7.5, 16.8, 30, 48.6, 75, 112.3, 165]);
  });

  it('places the reference dish on its own ladder: k × every DV share at exactly every limit', () => {
    // A synthetic dish at 100 kcal/100 g holding k × 5 % of each Daily Value and exactly
    // 5 % of each limit: its NRF is the breakpoint, so it reaches score j + 1, and a dish
    // 2 % short of it does not. No recipe or food record enters.
    const dish = (k: number): BalanceInput => {
      const enc = Object.fromEntries(Object.entries(DV).map(([key, dv]) => [key, dv * 0.05 * k]));
      const lim = Object.fromEntries(Object.entries(MRV).map(([key, mrv]) => [key, mrv * 0.05]));
      return { energyKcalPer100g: 100, ...enc, ...lim } as BalanceInput;
    };
    BREAKPOINT_MULTIPLES.forEach((k, i) => {
      expect(computeBalance(dish(k))!.score).toBe(i + 2);
      expect(computeBalance(dish(k * 0.98))!.score).toBe(i + 1);
    });
    expect(computeBalance(dish(1))!.nrf).toBe(30); // the energy-proportional reference
  });

  it('reads no recipe or food data: the module imports only the rounding helper', () => {
    const src = readFileSync(fileURLToPath(new URL('./balance.ts', import.meta.url)), 'utf8');
    const imports = [...src.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
    expect(imports).toEqual(['./num']);
    expect(src).not.toMatch(/\.json|readFile|content\/recipes|usda-foods/);
    expect(BALANCE_ANCHORS).toBe('reference-dish FDA 2016, half-octave ladder');
  });

  it('pins the FDA 2016 reference set (21 CFR 101.9) the bands are defined on', () => {
    expect(DV).toEqual({ protein_g: 50, fiber_g: 28, vitA_ug: 900, vitC_mg: 90, vitE_mg: 15, calcium_mg: 1300, iron_mg: 18, potassium_mg: 4700, magnesium_mg: 420 });
    expect(MRV).toEqual({ satFat_g: 20, freeSugar_g: 50, sodium_mg: 2300 }); // sodium is the 2016 DRV, not the older 2,400 mg
  });
});

describe('balanceScoreOf (NRF → 1–10 on the fixed breakpoints)', () => {
  it('maps NRF to 1–10 by the breakpoints, inclusive at each', () => {
    expect(balanceScoreOf(-500)).toBe(1);
    expect(balanceScoreOf(-3.8)).toBe(1);
    expect(balanceScoreOf(-3.7)).toBe(2);
    expect(balanceScoreOf(0.9)).toBe(3);
    expect(balanceScoreOf(7.5)).toBe(4);
    expect(balanceScoreOf(16.8)).toBe(5);
    expect(balanceScoreOf(29.9)).toBe(5);
    expect(balanceScoreOf(30)).toBe(6); // the energy-proportional reference dish
    expect(balanceScoreOf(48.6)).toBe(7);
    expect(balanceScoreOf(75)).toBe(8);
    expect(balanceScoreOf(112.3)).toBe(9);
    expect(balanceScoreOf(164.9)).toBe(9);
    expect(balanceScoreOf(165)).toBe(10);
    expect(balanceScoreOf(10_000)).toBe(10); // clamped by the breakpoint count
  });

  it('treats a non-finite NRF as the floor', () => {
    expect(balanceScoreOf(NaN)).toBe(1);
  });
});

describe('balanceBandOf', () => {
  it('bands on the reference ladder, aligned with the dial colours', () => {
    expect([1, 2].map(balanceBandOf)).toEqual(['poor', 'poor']);
    expect([3, 4].map(balanceBandOf)).toEqual(['low', 'low']);
    expect([5, 6, 7].map(balanceBandOf)).toEqual(['moderate', 'moderate', 'moderate']);
    expect([8, 9].map(balanceBandOf)).toEqual(['high', 'high']);
    expect(balanceBandOf(10)).toBe('excellent');
  });
});

describe('computeBalance — NRF9.3 per 100 kcal', () => {
  it('scores raw spinach (nutrient-dense, low-energy) at the top of the scale', () => {
    const r = computeBalance(
      base({
        energyKcalPer100g: 23,
        protein_g: 2.86,
        fiber_g: 2.2,
        vitA_ug: 469,
        vitC_mg: 28.1,
        vitE_mg: 2.03,
        calcium_mg: 99,
        iron_mg: 2.71,
        potassium_mg: 558,
        magnesium_mg: 79,
        satFat_g: 0.063,
        freeSugar_g: 0.42,
        sodium_mg: 79,
      }),
    );
    expect(r).not.toBeNull();
    expect(r!.nrf).toBeCloseTo(529.9, 0); // qualifying ~550 − LIM ~20
    expect(r!.score).toBe(10);
    expect(r!.band).toBe('excellent');
    expect(r!.version).toBe('NRF9.3 (vitamin E, free sugars)');
    expect(r!.nrf).toBeCloseTo(r!.nr - r!.lim, 0);
  });

  it('scores olive oil (energy-dense, sat-fat) poorly', () => {
    const r = computeBalance(
      base({ energyKcalPer100g: 884, vitE_mg: 14.35, satFat_g: 13.8 }),
    );
    expect(r!.nrf).toBeCloseTo(3, 0); // vitamin E 10.8 %DV − saturated fat 7.8 % MRV per 100 kcal
    expect(r!.score).toBe(3); // little nutrient density per kcal, sat-fat limit bites
    expect(r!.band).toBe('low');
  });

  it('caps each encouraged nutrient at 100% DV', () => {
    const oneDv = computeBalance(base({ protein_g: 50 })); // 100% DV protein at 100 kcal/100g
    const tenDv = computeBalance(base({ protein_g: 500 })); // 1000% DV — must not exceed the cap
    expect(oneDv!.nrf).toBeCloseTo(100, 5);
    expect(tenDv!.nrf).toBeCloseTo(100, 5); // capped, identical to a single DV
    expect(oneDv!.score).toBe(8);
  });

  it('normalises by energy density (per 100 kcal, not per 100 g)', () => {
    // Same protein per 100 g, but twice the energy density → half the %DV per 100 kcal.
    const lean = computeBalance(base({ energyKcalPer100g: 100, protein_g: 50 }));
    const rich = computeBalance(base({ energyKcalPer100g: 200, protein_g: 50 }));
    expect(lean!.nrf).toBeCloseTo(100, 5);
    expect(rich!.nrf).toBeCloseTo(50, 5);
  });

  it('penalises the limited nutrients (sat fat, free sugars, sodium) and reports each part', () => {
    // 5000 mg sodium per 100 kcal = 217% MRV → net negative → floor score.
    const r = computeBalance(base({ sodium_mg: 5000 }));
    expect(r!.nrf).toBeCloseTo(-217.4, 0);
    expect(r!.penalties).toEqual({ satFat: 0, freeSugar: 0, sodium: 217.4 });
    expect(r!.score).toBe(1);
    expect(r!.band).toBe('poor');
  });

  it('reproduces a published single-food NRF9.3: white bread ≈ 11.3 (Drewnowski 2017, Table 2)', () => {
    // USDA SR Legacy 174924 "Bread, white, commercially prepared", its sugar all added. The
    // published scores used the pre-2016 Daily Values (vitamin A in IU, potassium 3,500 mg,
    // vitamin C 60 mg), which barely touch bread, so it is the cleanest benchmark; vegetables
    // and fruit (broccoli 422, strawberries 376 there) read lower on the 2016 values.
    const r = computeBalance(base({
      energyKcalPer100g: 266, protein_g: 7.64, fiber_g: 2.7, vitE_mg: 0.22, calcium_mg: 144, iron_mg: 3.61,
      potassium_mg: 126, magnesium_mg: 23, satFat_g: 0.698, freeSugar_g: 5.67, sodium_mg: 490,
    }))!;
    expect(r.nrf).toBeGreaterThan(11.3 - 1.5);
    expect(r.nrf).toBeLessThan(11.3 + 1.5);
  });

  it('leaves the limit subtotal uncapped, so a very salty dish keeps a graded penalty', () => {
    expect(computeBalance(base({ sodium_mg: 5000 }))!.lim).toBeGreaterThan(100);
    expect(computeBalance(base({ sodium_mg: 10000 }))!.nrf).toBeLessThan(computeBalance(base({ sodium_mg: 5000 }))!.nrf);
  });

  it('is unchanged by dilution with water (per 100 kcal)', () => {
    const dish = base({ energyKcalPer100g: 100, protein_g: 5, vitC_mg: 9, sodium_mg: 200 });
    const watered = base({ energyKcalPer100g: 50, protein_g: 2.5, vitC_mg: 4.5, sodium_mg: 100 });
    expect(computeBalance(watered)!.nrf).toBe(computeBalance(dish)!.nrf);
  });

  it('returns null when there is no usable energy basis', () => {
    expect(computeBalance(base({ energyKcalPer100g: 0 }))).toBeNull();
    expect(computeBalance(base({ energyKcalPer100g: -5 }))).toBeNull();
    expect(computeBalance(base({ energyKcalPer100g: NaN }))).toBeNull();
  });
});
