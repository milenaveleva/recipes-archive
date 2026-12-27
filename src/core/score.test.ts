import { describe, it, expect } from 'vitest';
import { computeScores, type ScoredIngredient } from './score';
import { foodClassOf } from './fii';

const INFLAMMATION_BANDS = [
  'anti-inflammatory', 'mildly-anti-inflammatory', 'neutral',
  'mildly-pro-inflammatory', 'pro-inflammatory',
];

// Per-100g nutrient vectors mirroring the USDA seed data.
const LENTILS = { energyKcal: 116, protein_g: 9.02, fat_g: 0.38, satFat_g: 0.05, carbs_g: 20.13, fiber_g: 7.9, sugar_g: 1.8, sodium_mg: 2 };
const SPINACH = { energyKcal: 23, protein_g: 2.86, fat_g: 0.39, satFat_g: 0.06, carbs_g: 3.63, fiber_g: 2.2, sugar_g: 0.42, sodium_mg: 79 };

describe('computeScores (orchestration)', () => {
  const ingredients: ScoredIngredient[] = [
    { grams: 100, nutrients: LENTILS, gi: 32, nutri: { fvl: 1 } },
    { grams: 100, nutrients: SPINACH, gi: null, nutri: { fvl: 1 } },
  ];

  it('produces glycemic, Nutri-Score and inflammation together', () => {
    const r = computeScores(ingredients, 2);

    // GI: only lentils carry a GI; spinach carbohydrate is excluded.
    expect(r.glycemic?.gi).toBe(32);
    expect(r.glycemic?.giBand).toBe('low');
    expect(r.glycemic?.gi_source).toContain('Atkinson 2021');

    // Nutri-Score: high FVL + protein/fibre, negligible negatives → A.
    expect(r.nutriScore?.grade).toBe('A');
    expect(r.nutriScore?.points).toBe(-9); // pinned so a basis-math regression can't hide in grade A
    expect(r.nutriScore?.category).toBe('general');

    // Inflammation: the pooled composition score (fii.ts) — present,
    // on the −2..+2 axis, with a valid band (exact values are pinned in fii.test.ts /
    // inflammation.test.ts; here we assert the block is produced alongside the others).
    expect(r.inflammation).toBeDefined();
    expect(r.inflammation!.score).toBeGreaterThanOrEqual(-2);
    expect(r.inflammation!.score).toBeLessThanOrEqual(2);
    expect(INFLAMMATION_BANDS).toContain(r.inflammation!.band);

    // Balance (NRF9.3): macro-only vectors carry no micronutrients, so only
    // protein + fibre earn points (a missing nutrient to encourage counts 0, never
    // fabricated) → a moderate, conservative score just above the reference dish's 30.
    expect(r.balance?.nrf).toBeCloseTo(38.5, 1); // free sugars only: the vegetables' own sugar is not limited
    expect(r.balance?.score).toBe(6);
    expect(r.balance?.band).toBe('moderate');
  });

  it('omits glycemic when no carbohydrate source has a GI, but still scores the rest', () => {
    const r = computeScores([{ grams: 100, nutrients: SPINACH, gi: null, nutri: { fvl: 1 } }], 2);
    expect(r.glycemic).toBeUndefined();
    expect(r.nutriScore).toBeDefined(); // glycemic omission must not suppress Nutri-Score
    expect(r.inflammation).toBeDefined();
  });

  it('reads the matched food’s class: plain yogurt’s lactose is not free sugar and its matrix correction applies', () => {
    // Without an fdcId the sugar is unclassified (Louie step 10: half free) and no matrix
    // correction applies; as fdcId 81013025 (plain whole-milk yogurt) the lactose is intrinsic
    // and the fermented-milk correction applies, so the score moves anti.
    const YOGURT = { energyKcal: 61, protein_g: 3.5, fat_g: 3.25, satFat_g: 2.1, monoFat_g: 0.9, polyFat_g: 0.1, carbs_g: 4.66, sugar_g: 4.66, sodium_mg: 46 };
    const plain = computeScores([{ grams: 150, nutrients: YOGURT, gi: null }], 1);
    const classified = computeScores([{ grams: 150, nutrients: YOGURT, gi: null, fdcId: 81013025 }], 1);
    expect(foodClassOf(81013025)).toMatchObject({ fs: 0, matrix: 'fermented-milk' });
    expect(classified.inflammation!.score).toBeLessThan(plain.inflammation!.score);
  });

  it('skips excluded ingredients (e.g. water) from every score', () => {
    const lentils: ScoredIngredient = { grams: 100, nutrients: LENTILS, gi: 32, nutri: { fvl: 1 } };
    const lentilsOnly = computeScores([lentils], 2);
    const withWater = computeScores(
      [lentils, { grams: 600, excludeFromNutrition: true, nutrients: null, gi: null }],
      2,
    );
    expect(withWater.glycemic?.gi).toBe(32);
    // Excluded water contributes to no score, so inflammation matches lentils alone.
    expect(lentilsOnly.inflammation).toBeDefined();
    expect(withWater.inflammation).toEqual(lentilsOnly.inflammation);
  });
});

// Per-100g/mL vectors for non-general categories.
const COLA = { energyKcal: 43, protein_g: 0, fat_g: 0, satFat_g: 0, carbs_g: 10.6, fiber_g: 0, sugar_g: 10.6, sodium_mg: 4 };
const DIET_DRINK = { energyKcal: 0.4, protein_g: 0, fat_g: 0, satFat_g: 0, carbs_g: 0, fiber_g: 0, sugar_g: 0, sodium_mg: 5 };
const OLIVE_OIL = { energyKcal: 884, protein_g: 0, fat_g: 100, satFat_g: 13.8, carbs_g: 0, fiber_g: 0, sugar_g: 0, sodium_mg: 0 };

describe('computeScores — Nutri-Score category dispatch', () => {
  it('defaults to the general sub-algorithm', () => {
    const r = computeScores([{ grams: 100, nutrients: COLA, gi: null }], 1);
    expect(r.nutriScore?.category).toBe('general');
  });

  it('scores a Drink as a beverage, far more strictly than a general food', () => {
    const ing: ScoredIngredient[] = [{ grams: 100, nutrients: COLA, gi: null }];
    expect(computeScores(ing, 1).nutriScore?.grade).toBe('C'); // general default
    const bev = computeScores(ing, 1, { course: 'Drink' });
    expect(bev.nutriScore?.category).toBe('beverage');
    expect(bev.nutriScore?.grade).toBe('E'); // stricter beverage energy/sugar scales
    expect(bev.nutriScore?.points).toBe(12);
  });

  it('applies the non-nutritive-sweetener penalty to a beverage holding one', () => {
    const plain: ScoredIngredient[] = [{ grams: 100, nutrients: DIET_DRINK, gi: null }];
    const sweet: ScoredIngredient[] = [{ grams: 100, nutrients: DIET_DRINK, gi: null }, { grams: 0.05, nutrients: DIET_DRINK, gi: null, nutri: { class: 'nns' } }];
    expect(computeScores(plain, 1, { course: 'Drink' }).nutriScore?.grade).toBe('B');
    const r = computeScores(sweet, 1, { course: 'Drink' }).nutriScore;
    expect(r?.nnsPresent).toBe(true);
    expect(r?.grade).toBe('C');
  });

  it('scores an oil as a fat on the SFA/total-fat ratio (olive oil B, not the general-food E)', () => {
    const oil: ScoredIngredient[] = [{ grams: 100, nutrients: OLIVE_OIL, gi: null, nutri: { class: 'oil', oilFvl: 1 } }];
    expect(computeScores(oil, 1, { nutriCategory: 'general' }).nutriScore?.grade).toBe('E'); // energy + absolute satfat, and its oil earns no FVL outside the fats category
    const fat = computeScores(oil, 1);
    expect(fat.nutriScore?.category).toBe('fat-oil-nut-seed');
    expect(fat.nutriScore?.points).toBe(0);
    expect(fat.nutriScore?.grade).toBe('B'); // ratio-based scoring + olive-oil FVL credit
  });
});

describe('computeScores — mixed-meal GI and NOVA markers', () => {
  // Per-100 g vectors (USDA-like): cooked white rice and grilled chicken breast.
  const RICE = { energyKcal: 130, protein_g: 2.7, fat_g: 0.3, satFat_g: 0.1, carbs_g: 28.2, fiber_g: 0.4, sugar_g: 0.1, sodium_mg: 1 };
  const CHICKEN = { energyKcal: 165, protein_g: 31, fat_g: 3.6, satFat_g: 1, carbs_g: 0, fiber_g: 0, sugar_g: 0, sodium_mg: 74 };

  it('applies no protein correction: chicken beside rice leaves the composite unchanged', () => {
    const riceOnly = computeScores([{ grams: 300, nutrients: RICE, gi: 73 }], 2);
    expect(riceOnly.glycemic?.gi).toBe(73);
    const withChicken = computeScores(
      [{ grams: 300, nutrients: RICE, gi: 73 }, { grams: 300, nutrients: CHICKEN, gi: 0 }],
      2,
    );
    expect(withChicken.glycemic!.gi).toBe(73);
    expect(withChicken.glycemic!.gl).toBe(riceOnly.glycemic!.gl);
    expect(withChicken.glycemic!.gi_source).toContain('reviewed food identity');
  });

  it('takes non-glycemic carbohydrate out and scores polyols at their own GI', () => {
    const ONION = { energyKcal: 40, protein_g: 1.1, fat_g: 0.1, carbs_g: 9.3, fiber_g: 1.7, sugar_g: 4.2 };
    const plain = computeScores([{ grams: 100, nutrients: RICE, gi: 73 }, { grams: 200, nutrients: ONION, gi: 32 }], 1);
    const lessFructan = computeScores([{ grams: 100, nutrients: RICE, gi: 73 }, { grams: 200, nutrients: ONION, gi: 32, giNonGlycemicShare: 0.45 }], 1);
    expect(lessFructan.glycemic!.gl).toBeLessThan(plain.glycemic!.gl);
    expect(lessFructan.glycemic!.gi).toBeGreaterThan(plain.glycemic!.gi); // less low-GI onion carbohydrate in the mean
    const PEAR = { energyKcal: 57, protein_g: 0.4, fat_g: 0.1, carbs_g: 15.2, fiber_g: 3.1, sugar_g: 9.8, polyol_g: 2 };
    const pear = computeScores([{ grams: 100, nutrients: PEAR, gi: 29, polyolGi: 9 }], 1);
    // (29 × 10.1 + 9 × 2) / 12.1 = 25.7
    expect(pear.glycemic!.gi).toBe(26);
    expect(pear.glycemic!.measuredGiPct).toBe(0);
    // A GI measured on the whole food already carries its sorbitol: no second polyol source.
    const testedPear = computeScores([{ grams: 100, nutrients: PEAR, gi: 29, giMeasured: true, polyolGi: 9 }], 1);
    expect(testedPear.glycemic!.gi).toBe(29);
    expect(testedPear.glycemic!.measuredGiPct).toBe(100);
    // A food with no GI gives polyols no source of their own.
    expect(computeScores([{ grams: 100, nutrients: PEAR, polyolGi: 9 }], 1).glycemic).toBeUndefined();
  });

  it('does not add the protein of a food whose measured GI already includes it (yogurt + fruit)', () => {
    const YOGURT = { energyKcal: 73, protein_g: 9.95, fat_g: 1.9, satFat_g: 1.2, carbs_g: 3.94, fiber_g: 0, sugar_g: 3.6, sodium_mg: 34 };
    const BERRIES = { energyKcal: 57, protein_g: 0.7, fat_g: 0.3, satFat_g: 0, carbs_g: 14.5, fiber_g: 2.4, sugar_g: 10, sodium_mg: 1 };
    const bowl = computeScores(
      [{ grams: 200, nutrients: YOGURT, gi: 11, giMeasured: true }, { grams: 150, nutrients: BERRIES, gi: 40, giMeasured: true }],
      1,
    );
    const noYogurtProtein = computeScores(
      [{ grams: 200, nutrients: { ...YOGURT, protein_g: 0 }, gi: 11, giMeasured: true }, { grams: 150, nutrients: BERRIES, gi: 40, giMeasured: true }],
      1,
    );
    expect(bowl.glycemic!.gi).toBe(noYogurtProtein.glycemic!.gi);
    expect(bowl.glycemic!.gi).toBe(31); // plain carb-weighted composite (11·7.9 + 40·18.2) / 26.0
  });

  it('ignores the protein of a food with no carbohydrate data', () => {
    const rice = computeScores([{ grams: 300, nutrients: RICE, gi: 73 }], 2).glycemic!.gi;
    const { carbs_g: _c, ...noCarb } = CHICKEN;
    const r = computeScores([{ grams: 300, nutrients: RICE, gi: 73 }, { grams: 300, nutrients: noCarb, gi: null }], 2);
    expect(r.glycemic!.gi).toBe(rice);
  });

  it('reports the measured-GI share from the per-food giMeasured flag', () => {
    const r = computeScores(
      [
        { grams: 300, nutrients: RICE, gi: 73, giMeasured: true },
        { grams: 100, nutrients: RICE, gi: 60, giMeasured: false },
      ],
      2,
    );
    expect(r.glycemic?.measuredGiPct).toBe(75);
  });

  it('promotes a food to a higher NOVA group from processing markers in its original line', () => {
    const plain = computeScores([{ grams: 200, nutrients: RICE, nova: 1, raw: '200 g rice' }], 1);
    expect(plain.processing?.ultraProcessedPct).toBe(0);
    const marked = computeScores([{ grams: 200, nutrients: RICE, nova: 1, raw: '200 g instant noodles' }], 1);
    expect(marked.processing?.ultraProcessedPct).toBe(100);
    expect(marked.processing?.band).toBe('highly-processed');
  });
});

describe('computeScores — nutrient-balance missing data never raises the score', () => {
  // A dense food that reports everything it is asked for, and a watery one (400 g, 20 kcal/100 g)
  // that omits vitamin C and sodium.
  const MINERALS = { vitA_ug: 1, vitE_mg: 0.1, calcium_mg: 10, iron_mg: 0.5, potassium_mg: 100, magnesium_mg: 10 };
  const DENSE = { energyKcal: 400, protein_g: 10, fat_g: 10, satFat_g: 2, carbs_g: 60, sugar_g: 0, fiber_g: 5, sodium_mg: 400, vitC_mg: 9, ...MINERALS };
  const WATERY = { energyKcal: 20, protein_g: 1, fat_g: 0, satFat_g: 0, carbs_g: 4, sugar_g: 0, fiber_g: 1, ...MINERALS };
  const r = computeScores([{ grams: 100, nutrients: DENSE }, { grams: 400, nutrients: WATERY }], 1).balance!;

  it('counts a missing nutrient to encourage as 0 for that food', () => {
    // 9 mg vitamin C over the dish's 480 kcal = 1.875 mg per 100 kcal = 2.08 %DV: not imputed.
    const withoutC = computeScores([{ grams: 100, nutrients: { ...DENSE, vitC_mg: undefined } }, { grams: 400, nutrients: WATERY }], 1).balance!;
    expect(r.nr - withoutC.nr).toBeCloseTo(2.1, 1);
  });

  it('imputes a missing limit from the dish’s per-kcal density, not its per-gram concentration', () => {
    // 400 mg over the 400 kcal that report sodium = 1 mg/kcal, given to the watery food's 80 kcal:
    // 480 mg over 480 kcal = 100 mg per 100 kcal = 4.3 % MRV. A per-gram imputation would charge the
    // watery food the dense food's 400 mg/100 g (2,000 mg in all, 18.1 %).
    expect(r.penalties.sodium).toBeCloseTo(4.3, 1);
  });

  it('stores the least energy share that reports a scored nutrient as coverage', () => {
    expect(r.coverage).toBeCloseTo(400 / 480, 2); // the watery food's 80 kcal report neither vitamin C nor sodium
    expect(r.underReported).toEqual(['vitC', 'sodium']);
    expect(computeScores([{ grams: 100, nutrients: DENSE }], 1).balance!.underReported).toBeUndefined();
  });

  it('clamps saturated fat to total fat on the imputation path', () => {
    const bad = computeScores([{ grams: 100, nutrients: { ...DENSE, fat_g: 1, satFat_g: 5 } }], 1).balance!;
    expect(bad.penalties.satFat).toBeCloseTo(1.3, 1); // 1 g fat per 400 kcal → 0.25 g per 100 kcal → 1.25 % MRV
  });
});
