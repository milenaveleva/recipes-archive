import { describe, it, expect } from 'vitest';
import {
  absorbedWaterYield,
  applyCooking,
  fatUptakeFor,
  retentionVariant,
  cookingApplies,
  cookingGroupOf,
  isPreparedFood,
  retentionFor,
  suggestCooking,
  yieldFor,
  COOKING_METHODS,
  FRYING_OIL_VITAMIN_E,
  type CookingGroup,
} from './cooking';
import { cookIngredient, scoreRecipe, storedScoringFields, toScored, dataSourcesFor, COOKING_FACTORS_CREDIT, NATIONAL_TABLE_CREDITS, type FoodScoring } from './recipeScore';
import type { FoodRecord } from './match';
import { computeScores } from './score';
import { foodFII } from './fii';
import usdaFoods from '../data/usda-foods.json';
import retentionData from '../data/retention-factors.json';
import yieldData from '../data/cooking-yields.json';

const foods = usdaFoods as FoodRecord[];
const foodById = new Map(foods.map((f) => [f.fdcId as number, f]));
const food = (id: number) => {
  const f = foodById.get(id);
  if (!f) throw new Error(`fixture food ${id} missing from usda-foods.json`);
  return f;
};

const BROCCOLI = 170379; // Broccoli, raw
const PASTA_DRY = 168927; // Pasta, dry, unenriched
const BEANS_COOKED = 86001814; // Beans, black, boiled, canned
const LENTILS_RAW = 172420; // Lentils, raw

describe('applyCooking', () => {
  it('is the identity for raw (and for a missing method)', () => {
    const b = food(BROCCOLI);
    for (const m of ['raw', undefined, null] as const) {
      const c = applyCooking(100, b.n, b, m);
      expect(c.cookedGrams).toBe(100);
      expect(c.yieldFactor).toBe(1);
      for (const [k, v] of Object.entries(b.n)) expect(c.cookedPer100[k as keyof typeof b.n], k).toBeCloseTo(v as number, 10);
      expect(Object.keys(c.cookedPer100).sort()).toEqual(Object.keys(b.n).sort());
      expect(c.nutrientsTotal.vitC_mg).toBeCloseTo(b.n.vitC_mg!, 10);
    }
  });

  it('boiled broccoli keeps less vitamin C and gains mass by the Bognár yield', () => {
    const b = food(BROCCOLI);
    const c = applyCooking(100, b.n, b, 'boiled');
    expect(c.group).toBe('other-veg');
    expect(c.nutrientsTotal.vitC_mg!).toBeLessThan(b.n.vitC_mg!);
    expect(c.nutrientsTotal.vitC_mg! / b.n.vitC_mg!).toBeCloseTo(0.8, 5); // USDA RF6 3774
    expect(c.cookedGrams).toBeCloseTo(111, 5); // Bognár 2002 Table 19 "Broccoli, boiled" 1.11
  });

  it('leaves minerals near-unchanged and takes the Bognár Part 2 macronutrient losses of boiling', () => {
    const b = food(BROCCOLI);
    const c = applyCooking(100, b.n, b, 'boiled');
    for (const k of ['calcium_mg', 'iron_mg', 'magnesium_mg'] as const) {
      expect(c.nutrientsTotal[k]! / b.n[k]!).toBeGreaterThanOrEqual(0.9);
    }
    // Bognár 2002 Part 2 Table 28, boil A: protein, fat, carbohydrate 0.90, fibre 0.93.
    expect(c.nutrientsTotal.protein_g! / b.n.protein_g!).toBeCloseTo(0.9, 10);
    expect(c.nutrientsTotal.fat_g! / b.n.fat_g!).toBeCloseTo(0.9, 10);
    expect(c.nutrientsTotal.sugar_g! / b.n.sugar_g!).toBeCloseTo(0.9, 10);
    expect(c.nutrientsTotal.fiber_g! / b.n.fiber_g!).toBeCloseTo(0.93, 10);
    const avail = b.n.carbs_g! - b.n.fiber_g!;
    expect(c.nutrientsTotal.carbs_g).toBeCloseTo(avail * 0.9 + b.n.fiber_g! * 0.93, 10);
    // Energy loses exactly what the lost macronutrients carry (EU 1169/2011 factors).
    const lost = b.n.protein_g! * 0.1 * 4 + b.n.fat_g! * 0.1 * 9 + avail * 0.1 * 4 + b.n.fiber_g! * 0.07 * 2;
    // Table 28, boil A: organic acids 0.50, at 3 kcal per g.
    const acids = b.n.organicAcids_g ?? 0;
    expect(c.nutrientsTotal.organicAcids_g ?? 0).toBeCloseTo(acids * 0.5, 10);
    expect(c.nutrientsTotal.energyKcal).toBeCloseTo(b.n.energyKcal! - lost - acids * 0.5 * 3, 8);
  });

  it('keeps organic acids in a dish that eats its cooking liquid, and loses them to poured-off water (Bognár Tables 26–36)', () => {
    const lost = (desc: RegExp, method: 'boiled' | 'steamed' | 'baked', liquid?: 'kept') => {
      const f = foods.find((x) => desc.test(x.description) && (x.n.organicAcids_g ?? 0) > 0 && !isPreparedFood(x.description))!;
      return applyCooking(100, f.n, f, method, { liquid }).nutrientsTotal.organicAcids_g! / f.n.organicAcids_g!;
    };
    expect(lost(/^Carrots?, raw/, 'boiled')).toBeCloseTo(0.5, 10);
    expect(lost(/^Carrots?, raw/, 'steamed')).toBeCloseTo(0.85, 10);
    expect(lost(/^Carrots?, raw/, 'baked')).toBe(1);
    expect(lost(/^Carrots?, raw/, 'boiled', 'kept')).toBe(1);
    expect(lost(/^Potato(es)?,.*raw/, 'boiled')).toBeCloseTo(0.7, 10);
  });

  it('heats the polyphenols of foods with no factor group (olive oil, tofu), and nothing else in them', () => {
    // "Prepared with calcium sulfate" names the coagulant of a raw tofu, not a cooked record.
    const tofu = food(172475);
    expect(isPreparedFood(tofu.description)).toBe(false);
    expect(applyCooking(100, { ...tofu.n, isoflavones_mg: 20 }, tofu, 'fried').nutrientsTotal.isoflavones_mg).toBeLessThan(20);
    expect(isPreparedFood('Tofu, fried, prepared with calcium sulfate')).toBe(true);
    expect(isPreparedFood('Beverages, coffee, brewed, prepared with tap water')).toBe(true);
    const oil = food(92008112);
    const raw = { ...oil.n, tyrosols_mg: 20 };
    for (const m of ['fried', 'baked'] as const) {
      const c = applyCooking(100, raw, oil, m);
      expect(c.nutrientsTotal.tyrosols_mg).toBeCloseTo(20 * 0.575, 8);
      expect(c.nutrientsTotal.fat_g).toBeCloseTo(oil.n.fat_g!, 8);
      expect(c.cookedGrams).toBe(100);
    }
    expect(applyCooking(100, raw, oil, 'raw').nutrientsTotal.tyrosols_mg).toBe(20);
    const cooked = foods.find((f) => isPreparedFood(f.description))!;
    expect(applyCooking(100, { ...cooked.n, flavonols_mg: 5 }, cooked, 'boiled').nutrientsTotal.flavonols_mg).toBe(5);
  });

  it('takes the factor Phenol-Explorer measured for black beans, not the class median', () => {
    const b = food(175186);
    const c = applyCooking(100, { ...b.n, anthocyanidins_mg: 10, flavonols_mg: 10 }, b, 'boiled');
    expect(c.nutrientsTotal.anthocyanidins_mg).toBeCloseTo(0.7, 8);
    expect(c.nutrientsTotal.flavonols_mg).toBeCloseTo(4.2, 8);
  });

  it('gives starch, dough, pastry, popcorn, seitan, set polenta and raw gnocchi no cooking water of their own', () => {
    for (const id of [169698, 95021788, 95748661, 81001169, 89000167, 82025598, 83110905, 92005198, 92005382, 82032014, 2779248, 168147, 82026264]) {
      const f = food(id);
      for (const m of ['boiled', 'baked', 'fried', 'steamed'] as const) expect(yieldFor(f, cookingGroupOf(f), m), `${f.description} ${m}`).toBe(1);
    }
    expect(yieldFor(food(169703), 'grain', 'boiled')).toBeGreaterThan(2);
    expect(yieldFor(food(169738), 'pasta', 'boiled')).toBeGreaterThan(2);
  });

  it('takes the fat factor for every fat fraction of a baked fatty fish (Bognár Table 22, 0.80)', () => {
    const salmon = foods.find((f) => cookingGroupOf(f) === 'fish-fatty' && cookingApplies(f, 'baked') && f.n.epa_g && f.n.satFat_g && f.n.cholesterol_mg)!;
    const c = applyCooking(100, salmon.n, salmon, 'baked');
    for (const k of ['fat_g', 'satFat_g', 'epa_g', 'dha_g', 'cholesterol_mg'] as const) {
      if (salmon.n[k]) expect(c.nutrientsTotal[k]! / salmon.n[k]!, k).toBeCloseTo(0.8, 10);
    }
    // Fried in its own frying fat, the fish keeps its fat (footnote 2 of the table).
    expect(applyCooking(100, salmon.n, salmon, 'fried').nutrientsTotal.fat_g).toBeCloseTo(salmon.n.fat_g!, 10);
  });

  it('books the mass change as water and dilutes the per-100 g composition', () => {
    const p = food(PASTA_DRY);
    const c = applyCooking(100, p.n, p, 'boiled');
    expect(c.cookedGrams).toBeCloseTo(210, 5); // Bognár 2002 Table 30 egg-free pasta 2.10
    expect(c.cookedPer100.protein_g!).toBeCloseTo(p.n.protein_g! / 2.1, 5); // Table 38 pasta boil A: protein 1.00
    expect(c.nutrientsTotal.water_g!).toBeCloseTo(p.n.water_g! + 110, 5);
    expect(c.retainedPer100Raw.protein_g).toBeCloseTo(p.n.protein_g!, 10);
    const avail = p.n.carbs_g! - (p.n.fiber_g ?? 0);
    expect(c.retainedPer100Raw.carbs_g).toBeCloseTo(avail * 0.95 + (p.n.fiber_g ?? 0), 8); // carbohydrate 0.95
  });

  it('is the identity for an already-cooked record, whatever the method', () => {
    const p = food(BEANS_COOKED);
    expect(isPreparedFood(p.description)).toBe(true);
    const c = applyCooking(100, p.n, p, 'boiled');
    expect(c.group).toBe('none');
    expect(c.cookedGrams).toBe(100);
  });

  it('adds no fat to a fried food and keeps its absorbed fat out of its own mass', () => {
    const b = food(BROCCOLI);
    const c = applyCooking(100, b.n, b, 'fried');
    expect(c.nutrientsTotal.fat_g).toBeCloseTo(b.n.fat_g!, 10);
    // Bognár Part 2 Table 28: 1 g fat uptake per 100 g, carried by the frying-oil line instead.
    expect(c.yieldFactor).toBeCloseTo(yieldFor(b, 'other-veg', 'fried') - 0.01, 10);
  });
});

describe('the cooking liquid of a line', () => {
  const lentils = () => food(LENTILS_RAW);
  it('absorbedWaterYield: drained or unset keeps the full yield, kept takes no absorbed water into the food', () => {
    for (const g of ['grain', 'oats', 'pasta', 'legume-dry', 'flour', 'dried-fruit', 'dried-veg'] as const) {
      expect(absorbedWaterYield(g, 2.5, undefined)).toBe(2.5);
      expect(absorbedWaterYield(g, 2.5, null)).toBe(2.5);
      expect(absorbedWaterYield(g, 2.5, 'drained')).toBe(2.5);
      expect(absorbedWaterYield(g, 2.5, 'kept')).toBe(1);
      // A loss of mass for another reason stays.
      expect(absorbedWaterYield(g, 0.9, 'kept')).toBe(0.9);
    }
    // A food that does not absorb its liquid keeps its yield either way.
    expect(absorbedWaterYield('leafy-veg', 0.8, 'kept')).toBe(0.8);
    expect(absorbedWaterYield('other-veg', 1.11, 'kept')).toBe(1.11);
  });

  it('kept takes the liquid-eaten cell (USDA water used, Bognár B), drained the drained cell', () => {
    const l = lentils();
    expect(retentionVariant(l, 'legume-dry', 'boiled', { liquid: 'kept' })).toBe('kept');
    expect(retentionVariant(l, 'legume-dry', 'boiled', { liquid: 'drained' })).toBe('methods');
    expect(retentionVariant(l, 'legume-dry', 'boiled', {})).toBe('methods');
    const kept = applyCooking(100, l.n, l, 'boiled', { liquid: 'kept' });
    const drained = applyCooking(100, l.n, l, 'boiled', { liquid: 'drained' });
    const unset = applyCooking(100, l.n, l, 'boiled');
    expect(unset).toEqual(drained);
    // Release 6: 0522 water used keeps more folate and potassium than 0521 drained.
    expect(kept.nutrientsTotal.folate_ug!).toBeGreaterThan(drained.nutrientsTotal.folate_ug!);
    expect(kept.nutrientsTotal.potassium_mg!).toBeGreaterThanOrEqual(drained.nutrientsTotal.potassium_mg!);
    // Bognár B: the macronutrients stay in the dish.
    expect(kept.nutrientsTotal.protein_g).toBeCloseTo(l.n.protein_g!, 10);
    expect(drained.nutrientsTotal.protein_g!).toBeLessThan(l.n.protein_g!);
    expect(kept.yieldFactor).toBe(1);
    expect(drained.yieldFactor).toBeGreaterThan(2);
  });

  it("a kept recipe's dish mass is the dry food plus its liquid, the absorbed water not added again", () => {
    const WATER = 175103; // Beverages, water, tap, municipal
    const lines = [
      { grams: 100, fdcId: LENTILS_RAW, cooking: 'boiled' as const, liquid: 'kept' as const },
      { grams: 400, fdcId: WATER },
    ];
    const kept = scoreRecipe(lines, { servings: 2 }, foodById, {}, {});
    expect(kept.macro.totalGrams).toBeCloseTo(500, 6);
    const drained = scoreRecipe([{ grams: 100, fdcId: LENTILS_RAW, cooking: 'boiled', liquid: 'drained' }], { servings: 2 }, foodById, {}, {});
    expect(drained.macro.totalGrams).toBeCloseTo(100 * yieldFor(food(LENTILS_RAW), 'legume-dry', 'boiled'), 6);
  });

  it('a frozen vegetable cooked from frozen takes the USDA cooked-from-frozen cell', () => {
    const frozen = { description: 'Spinach, frozen, chopped or leaf, unprepared', category: 'Vegetables and Vegetable Products', n: { water_g: 90, vitC_mg: 10, folate_ug: 100 } };
    expect(retentionVariant(frozen, 'leafy-veg', 'boiled')).toBe('frozen');
    expect(retentionVariant(frozen, 'leafy-veg', 'boiled', { liquid: 'kept' })).toBe('kept');
    expect(retentionFor('leafy-veg', 'boiled', 'frozen')).not.toEqual(retentionFor('leafy-veg', 'boiled'));
  });

  it('a porridge meal takes its USDA yield, the same meal shaped into dough the flour yield', () => {
    const polenta = { description: 'Cornmeal, whole-grain, yellow', category: 'Cereal Grains and Pasta', n: { water_g: 10, carbs_g: 77, protein_g: 8, fat_g: 3.6 } };
    expect(cookingGroupOf(polenta)).toBe('flour');
    expect(yieldFor(polenta, 'flour', 'boiled')).toBeGreaterThan(5);
    expect(yieldFor(polenta, 'flour', 'boiled', { starchForm: 'dough' })).toBe(yieldFor({ description: 'Wheat flour', category: 'Cereal Grains and Pasta', n: {} }, 'flour', 'boiled'));
    expect(yieldFor(polenta, 'flour', 'boiled', { liquid: 'kept' })).toBe(1);
  });

  it('oats take the porridge water when boiled, none when baked, grilled or fried in a dough or granola', () => {
    const oats = { description: 'Oats, whole grain, rolled, old fashioned', category: 'Cereal Grains and Pasta', n: { water_g: 10 } };
    expect(cookingGroupOf(oats)).toBe('oats');
    expect(yieldFor(oats, 'oats', 'boiled')).toBeGreaterThan(5);
    for (const m of ['baked', 'grilled', 'fried'] as const) expect(yieldFor(oats, 'oats', m)).toBe(1);
  });
});

describe('no food loses more water than it holds', () => {
  it('every bundled food × cooked method keeps water ≥ 0 and a positive mass', () => {
    for (const f of foods) {
      for (const m of COOKING_METHODS) {
        for (const liquid of [undefined, 'kept'] as const) {
          const c = applyCooking(100, f.n, f, m, { liquid });
          expect(c.cookedGrams, `${f.fdcId} ${m}`).toBeGreaterThan(0);
          if (c.retainedPer100Raw.water_g != null) expect(c.retainedPer100Raw.water_g, `${f.fdcId} ${f.description} ${m}`).toBeGreaterThanOrEqual(0);
          expect(c.nutrientsTotal.energyKcal ?? 0, `${f.fdcId} ${m}`).toBeGreaterThanOrEqual(0);
        }
      }
    }
  }, 60_000);

  it('dried produce takes its own group, so a fresh-food yield never dries it further', () => {
    const dried = foods.filter((f) => ['dried-fruit', 'dried-veg'].includes(cookingGroupOf(f)));
    expect(dried.length).toBeGreaterThan(20);
    for (const f of dried) for (const m of ['baked', 'fried', 'grilled'] as const) expect(yieldFor(f, cookingGroupOf(f), m), `${f.description} ${m}`).toBeGreaterThanOrEqual(1);
  });
});

describe('frying', () => {
  it('fat uptake is tabulated per category and is 0 for other methods', () => {
    expect(fatUptakeFor('potato', 'fried')).toBe(4);
    expect(fatUptakeFor('fish-fatty', 'fried')).toBe(0);
    expect(fatUptakeFor('potato', 'boiled')).toBe(0);
    expect(fatUptakeFor('leafy-veg', 'fried')).toBe(0);
  });
});

describe('cookingGroupOf', () => {
  const g = (description: string, category: string, fat_g?: number): CookingGroup =>
    cookingGroupOf({ description, category, n: { fat_g } });
  it('maps USDA categories + name rules to factor groups', () => {
    expect(g('Spinach, raw', 'Vegetables and Vegetable Products')).toBe('leafy-veg');
    expect(g('Carrots, raw', 'Vegetables and Vegetable Products')).toBe('root-veg');
    expect(g('Potatoes, flesh and skin, raw', 'Vegetables and Vegetable Products')).toBe('potato');
    expect(g('Sweet potato, raw, unprepared', 'Vegetables and Vegetable Products')).toBe('sweet-potato');
    expect(g('Tomatoes, red, ripe, raw', 'Vegetables and Vegetable Products')).toBe('tomato');
    expect(g('Pasta, dry, unenriched', 'Cereal Grains and Pasta')).toBe('pasta');
    expect(g('Wheat flour, white, all-purpose', 'Cereal Grains and Pasta')).toBe('flour');
    expect(g('Wheat flour, type 45 (for pastry)', 'Cereal Grains and Pasta')).toBe('flour');
    expect(g('Rice, white, long-grain, regular, raw', 'Cereal Grains and Pasta')).toBe('grain');
    expect(g('Lentils, raw', 'Legumes and Legume Products')).toBe('legume-dry');
    expect(g('Tofu, raw, firm', 'Legumes and Legume Products')).toBe('none');
    expect(g('Fish, salmon, Atlantic, farmed, raw', 'Finfish and Shellfish Products', 13)).toBe('fish-fatty');
    expect(g('Fish, cod, Atlantic, raw', 'Finfish and Shellfish Products', 0.7)).toBe('fish-lean');
    expect(g('Crustaceans, shrimp, raw', 'Finfish and Shellfish Products', 1)).toBe('shellfish');
    expect(g('Egg, whole, raw, fresh', 'Dairy and Egg Products')).toBe('egg');
    expect(g('Cheese, parmesan, hard', 'Dairy and Egg Products')).toBe('cheese');
    expect(g('Butter, without salt', 'Dairy and Egg Products')).toBe('none');
    expect(g('Oil, olive, salad or cooking', 'Fats and Oils')).toBe('none');
    expect(g('Lemons, raw, without peel', 'Fruits and Fruit Juices')).toBe('citrus');
    expect(g('Apples, raw, with skin', 'Fruits and Fruit Juices')).toBe('fruit');
    const dry = (description: string, category: string, water_g: number) => cookingGroupOf({ description, category, n: { water_g } });
    expect(dry('Tomatoes, sun-dried', 'Vegetables and Vegetable Products', 14.6)).toBe('dried-veg');
    expect(dry('Mushrooms, shiitake, dried', 'Vegetables and Vegetable Products', 9.5)).toBe('dried-veg');
    expect(dry('Apricots, dried, sulfured, uncooked', 'Fruits and Fruit Juices', 30.9 - 1)).toBe('dried-fruit');
    expect(dry('Mushrooms, shiitake, raw', 'Vegetables and Vegetable Products', 89.7)).toBe('mushroom');
    expect(g('Milk, oat, unsweetened, unfortified', 'Beverages')).toBe('plant-milk');
    expect(g('Soymilk (all flavors), unsweetened', 'Legumes and Legume Products')).toBe('plant-milk');
    expect(g('Milk, coconut, canned, reduced fat', 'Nut and Seed Products')).toBe('nuts-seeds');
  });
});

describe('suggestCooking', () => {
  it('boils dry staples, reads an explicit cooking word, else raw', () => {
    expect(suggestCooking('200 g red lentils', food(LENTILS_RAW))).toBe('boiled');
    expect(suggestCooking('2 carrots, roasted', null)).toBe('baked');
    expect(suggestCooking('1 head broccoli', food(BROCCOLI))).toBe('raw');
  });
});

describe('factor tables', () => {
  it('cover every group × cooked method with provenance', () => {
    const r = retentionData as unknown as { groups: Record<string, { methods: Record<string, { usda: string | null; from: Record<string, string> }> }> };
    const y = yieldData as unknown as { groups: Record<string, { methods: Record<string, { yield: number; basis: string; source: string }> }> };
    const cooked = COOKING_METHODS.filter((m) => m !== 'raw');
    for (const [gid, grp] of Object.entries(r.groups)) {
      for (const m of cooked) {
        expect(grp.methods[m], `${gid}/${m} retention`).toBeTruthy();
        expect(Object.keys(grp.methods[m].from).length).toBeGreaterThan(0);
        const ye = y.groups[gid].methods[m];
        expect(ye.yield, `${gid}/${m} yield`).toBeGreaterThan(0);
        expect(ye.source.length).toBeGreaterThan(0);
        expect(['bognar', 'usda-pair', 'mext-pair', 'assumed']).toContain(ye.basis);
      }
    }
    expect(retentionFor('none', 'boiled')).toEqual({});
    expect(yieldFor(null, 'none', 'boiled')).toBe(1);
  });
});

describe('scores read the cooked state', () => {
  const noScoring: Record<string, FoodScoring> = {};
  const opts = { servings: 2 };

  it('Nutri-Score per 100 g uses the summed cooked mass; macros keep the retained totals', () => {
    const asRaw = scoreRecipe([{ grams: 200, fdcId: PASTA_DRY }], opts, foodById, noScoring, {});
    const boiled = scoreRecipe([{ grams: 200, fdcId: PASTA_DRY, cooking: 'boiled' }], opts, foodById, noScoring, {});
    expect(boiled.macro.totalGrams).toBeCloseTo(420, 1);
    expect(boiled.macro.perServing.energyKcal).toBeLessThan(asRaw.macro.perServing.energyKcal!);
    expect(boiled.macro.perServing.protein_g).toBe(asRaw.macro.perServing.protein_g);
    // The grade is that of 420 g of a food with the cooked composition (retained ÷ 2.1).
    const p = food(PASTA_DRY);
    const cookedN = applyCooking(100, p.n, p, 'boiled').cookedPer100;
    const reference = computeScores([{ grams: 420, nutrients: cookedN }], 2);
    expect(boiled.scores.nutriScore!.points).toBe(reference.nutriScore!.points);
    expect(boiled.scores.nutriScore!.points).not.toBe(asRaw.scores.nutriScore!.points);
  });

  it('the inflammation score reads the cooked composition per kcal: the water change cancels, losses remain', () => {
    const s = toScored({ grams: 100, fdcId: BROCCOLI, cooking: 'boiled' }, foodById, noScoring, {});
    const b = food(BROCCOLI);
    expect(s.grams).toBeCloseTo(111, 5);
    expect(s.rawGrams).toBe(100);
    const c = applyCooking(100, b.n, b, 'boiled');
    const perKcal = (n: { energyKcal?: number }, v: number) => v / n.energyKcal!;
    // Per kcal the water change cancels; what is left are the losses of each nutrient and of energy.
    expect(perKcal(s.nutrients!, s.nutrients!.fiber_g!)).toBeCloseTo(perKcal(c.retainedPer100Raw, b.n.fiber_g! * 0.93), 10);
    expect(perKcal(s.nutrients!, s.nutrients!.vitC_mg!)).toBeCloseTo(perKcal(c.retainedPer100Raw, b.n.vitC_mg! * 0.8), 10);
    expect(s.nutrients!.fiber_g).toBeCloseTo((b.n.fiber_g! * 0.93) / 1.11, 10);
  });

  it('boiling dry pasta leaves its inflammation score at the dry record\'s value up to retention losses', () => {
    const dry = toScored({ grams: 100, fdcId: PASTA_DRY }, foodById, noScoring, {});
    const boiled = toScored({ grams: 100, fdcId: PASTA_DRY, cooking: 'boiled' }, foodById, noScoring, {});
    expect(boiled.grams).toBeCloseTo(210, 5);
    expect(Math.abs(foodFII(boiled.nutrients)!.tag - foodFII(dry.nutrients)!.tag)).toBeLessThanOrEqual(0.2);
  });

  it('excluded ingredients are untouched by cooking', () => {
    const s = toScored({ grams: 100, fdcId: PASTA_DRY, cooking: 'boiled', excludeFromNutrition: true }, foodById, noScoring, {});
    expect(s.grams).toBe(100);
  });

  it('storedScoringFields scores only the eaten share of a discarded cure', () => {
    expect(storedScoringFields({ grams: 80, eatenFraction: 0.3 }).grams).toBeCloseTo(24);
    expect(storedScoringFields({ grams: 80 }).grams).toBe(80);
  });

  it('storedScoringFields passes a valid method through and drops an unknown one', () => {
    expect(storedScoringFields({ cooking: 'steamed' }).cooking).toBe('steamed');
    expect(storedScoringFields({ cooking: 'sous-vide' }).cooking).toBeUndefined();
  });
});

describe('meat and poultry pass through unchanged', () => {
  it('has no meat group: land-meat categories map to none and cook as the identity', () => {
    for (const category of ['Beef Products', 'Pork Products', 'Poultry Products', 'Lamb, Veal, and Game Products', 'Sausages and Luncheon Meats']) {
      const meat = { description: 'Some meat, raw', category, n: { energyKcal: 200, protein_g: 20, fat_g: 12, water_g: 65 } };
      expect(cookingGroupOf(meat), category).toBe('none');
      expect(cookingApplies(meat, 'fried')).toBe(false);
      const c = applyCooking(150, meat.n, meat, 'fried');
      expect(c.yieldFactor).toBe(1);
      expect(c.cookedPer100).toEqual(meat.n);
    }
  });

  it('the bundled dataset carries no land meat (so the missing group loses nothing)', () => {
    const meat = foods.filter((f) => /Beef|Pork|Poultry|Lamb|Veal|Game|Sausage|Luncheon/.test(f.category ?? ''));
    expect(meat.map((f) => f.description)).toEqual([]);
  });
});

describe('suggestCooking for already-cooked lines', () => {
  it('starts raw (no yield on an as-eaten weight) when the line says cooked/leftover/canned/drained', () => {
    const rice = foods.find((f) => /^Rice, white, long-grain, regular, raw/.test(f.description));
    expect(rice).toBeTruthy();
    expect(suggestCooking('300 g basmati rice', rice)).toBe('boiled');
    expect(suggestCooking('300 g cooked basmati rice', rice)).toBe('raw');
    expect(suggestCooking('200 g leftover cooked pasta', food(PASTA_DRY))).toBe('raw');
    expect(suggestCooking('250 g pre-cooked lentils', food(LENTILS_RAW))).toBe('raw');
    expect(suggestCooking('1 can lentils', food(LENTILS_RAW))).toBe('raw');
    expect(suggestCooking('400 g lentils, drained', food(LENTILS_RAW))).toBe('raw');
    expect(suggestCooking('200 g uncooked lentils', food(LENTILS_RAW))).toBe('boiled');
  });
});

describe('dataSourcesFor', () => {
  const TOFU = 172475; // Tofu, raw, firm — no cooking group
  const credit = (ings: Parameters<typeof dataSourcesFor>[1]) => dataSourcesFor({}, ings, foodById);

  it('credits the cooking factor tables only when a factor was actually applied', () => {
    expect(credit([{ fdcId: LENTILS_RAW, grams: 200, cooking: 'boiled' }])).toContain(COOKING_FACTORS_CREDIT);
    expect(credit([{ fdcId: TOFU, grams: 200, cooking: 'fried' }])).not.toContain(COOKING_FACTORS_CREDIT);
    expect(credit([{ fdcId: BEANS_COOKED, grams: 200, cooking: 'boiled' }])).not.toContain(COOKING_FACTORS_CREDIT);
    expect(credit([{ fdcId: LENTILS_RAW, grams: 200, cooking: 'boiled', excludeFromNutrition: true }])).not.toContain(COOKING_FACTORS_CREDIT);
    expect(credit([{ fdcId: LENTILS_RAW, grams: null, cooking: 'boiled' }])).not.toContain(COOKING_FACTORS_CREDIT);
    expect(credit([{ fdcId: LENTILS_RAW, grams: 200, cooking: 'raw' }])).not.toContain(COOKING_FACTORS_CREDIT);
  });

  it('credits the national table a matched food comes from, in a stable order', () => {
    // Foods with no lending table beside their own, so each credits exactly its source.
    const bySource = (tag: string) => foods.find((f) => f.source === tag && !f.src)!;
    const jp = bySource('JP-MEXT');
    const fr = bySource('FR-CIQUAL');
    const out = credit([{ fdcId: jp.fdcId, grams: 50 }, { fdcId: fr.fdcId, grams: 50 }]);
    expect(out.slice(0, 3)).toEqual(['USDA FoodData Central', NATIONAL_TABLE_CREDITS['FR-CIQUAL'], NATIONAL_TABLE_CREDITS['JP-MEXT']]);
  });

  it('credits every table that lent a matched food a value', () => {
    const lent = foods.find((f) => !f.source && f.src && f.src.length > 2)!;
    const out = credit([{ fdcId: lent.fdcId, grams: 100 }]);
    for (const tag of lent.src!.filter((t) => t !== 'US-FDC')) expect(out).toContain(NATIONAL_TABLE_CREDITS[tag]);
  });
});

describe('polyphenol retention (Phenol-Explorer tiers)', () => {
  it('is full when raw, and the generic midpoint where nothing was measured', async () => {
    const { polyphenolRetention } = await import('./cooking');
    expect(polyphenolRetention(null, 'flavonols_mg', 'raw')).toBe(1);
    expect(polyphenolRetention(null, 'flavanones_mg', 'grilled')).toBe(0.575);
  });

  it('uses the subclass × method median where enough foods back it', async () => {
    const { polyphenolRetention } = await import('./cooking');
    const data = (await import('../data/polyphenol-retention.json')).default as unknown as {
      classMethod: Record<string, Record<string, { rf: number }>>;
    };
    expect(polyphenolRetention(123, 'flavonols_mg', 'boiled')).toBe(data.classMethod.flavonols_mg.boiled.rf);
    // Boiling loses more flavonols than steaming (water leaching).
    expect(data.classMethod.flavonols_mg.boiled.rf).toBeLessThan(data.classMethod.flavonols_mg.steamed.rf);
  });
});

describe('frying fat vitamin E (Andrikopoulos 2002; Fišnar 2014; Zhou 2019)', () => {
  const oil = (usdaFoods as FoodRecord[]).find((f) => f.fdcId === 84006189)!; // sunflower oil
  it('a deep-frying bath keeps 85 % of its vitamin E, a pan fat 75 %, and both keep all their fat', () => {
    expect(FRYING_OIL_VITAMIN_E).toEqual({ deep: 0.85, pan: 0.75 });
    const deep = applyCooking(100, oil.n, oil, 'fried', { deepFry: true });
    expect(deep.nutrientsTotal.vitE_mg).toBeCloseTo(oil.n.vitE_mg! * 0.85, 5);
    expect(deep.nutrientsTotal.fat_g).toBeCloseTo(oil.n.fat_g!, 5);
    expect(deep.cookedGrams).toBe(100);
    expect(applyCooking(100, oil.n, oil, 'fried').nutrientsTotal.vitE_mg).toBeCloseTo(oil.n.vitE_mg! * 0.75, 5);
  });
  it('reads deep frying from the line text', () => {
    const line = (raw: string) => cookIngredient(100, oil.n, oil, 'fried', false, null, raw).nutrients!.vitE_mg! / oil.n.vitE_mg!;
    expect(line('1 l sunflower oil, for deep-frying')).toBeCloseTo(0.85, 5);
    expect(line('2 tbsp sunflower oil')).toBeCloseTo(0.75, 5);
  });
  it('oven roasting has no measured loss, and a raw dressing oil none either', () => {
    expect(applyCooking(100, oil.n, oil, 'baked').nutrientsTotal.vitE_mg).toBeCloseTo(oil.n.vitE_mg!, 5);
    expect(applyCooking(100, oil.n, oil, 'raw').nutrientsTotal.vitE_mg).toBeCloseTo(oil.n.vitE_mg!, 5);
  });
});
