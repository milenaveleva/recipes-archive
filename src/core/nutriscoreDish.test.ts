import { describe, it, expect } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { bakingYieldFor, dishNutriScore, euEnergyKj, isColdEmulsifiedSauce, isFrozenDessertTitle, SIMMER_LOSS, BAKING_YIELD, type NutriLine, type NutriFood } from './nutriscoreDish';
import { computeNutriScore, fvlShare } from './nutriscore';
import { computeScores } from './score';
import type { NutrientVector } from './types';
import usdaFoods from '../data/usda-foods.json';
import nutriFoods from '../data/nutriscore-foods.json';

const TABLE = nutriFoods as unknown as Record<string, NutriFood>;
const RECIPE_FILES = import.meta.glob('../content/recipes/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

// Per-100 g compositions.
const LENTILS: NutrientVector = { energyKcal: 116, protein_g: 9, fat_g: 0.4, satFat_g: 0.05, carbs_g: 20, fiber_g: 8, sugar_g: 1.8, sodium_mg: 2 };
const OATS: NutrientVector = { energyKcal: 380, protein_g: 13, fat_g: 7, satFat_g: 1.2, carbs_g: 67, fiber_g: 10, sugar_g: 1, sodium_mg: 2 };
const RAISINS: NutrientVector = { energyKcal: 299, protein_g: 3, fat_g: 0.5, satFat_g: 0.1, carbs_g: 79, fiber_g: 3.7, sugar_g: 59, sodium_mg: 11 };
const OLIVE_OIL: NutrientVector = { energyKcal: 884, protein_g: 0, fat_g: 100, satFat_g: 13.8, carbs_g: 0, fiber_g: 0, sugar_g: 0, sodium_mg: 0 };
const GARLIC: NutrientVector = { energyKcal: 149, protein_g: 6.4, fat_g: 0.5, satFat_g: 0.09, carbs_g: 33, fiber_g: 2.1, sugar_g: 1, sodium_mg: 17 };
const VINEGAR: NutrientVector = { energyKcal: 18, protein_g: 0, fat_g: 0, satFat_g: 0, carbs_g: 0.04, fiber_g: 0, sugar_g: 0.04, sodium_mg: 2 };
const EGG_YOLK: NutrientVector = { energyKcal: 322, protein_g: 16, fat_g: 27, satFat_g: 9.6, carbs_g: 3.6, fiber_g: 0, sugar_g: 0.6, sodium_mg: 48 };
const PEANUT_BUTTER: NutrientVector = { energyKcal: 588, protein_g: 25, fat_g: 50, satFat_g: 10, carbs_g: 20, fiber_g: 6, sugar_g: 9, sodium_mg: 17 };
const TEA: NutrientVector = { energyKcal: 1, protein_g: 0, fat_g: 0, satFat_g: 0, carbs_g: 0.3, fiber_g: 0, sugar_g: 0, sodium_mg: 3 };
const FETA: NutrientVector = { energyKcal: 264, protein_g: 14, fat_g: 21, satFat_g: 15, carbs_g: 4, fiber_g: 0, sugar_g: 4, sodium_mg: 1100 };
const TOMATO: NutrientVector = { energyKcal: 18, protein_g: 0.9, fat_g: 0.2, satFat_g: 0.03, carbs_g: 3.9, fiber_g: 1.2, sugar_g: 2.6, sodium_mg: 5 };
const PASTA: NutrientVector = { energyKcal: 157, protein_g: 5.8, fat_g: 0.9, satFat_g: 0.2, carbs_g: 31, fiber_g: 1.8, sugar_g: 0.6, sodium_mg: 1 };
const BEEF: NutrientVector = { energyKcal: 250, protein_g: 26, fat_g: 15, satFat_g: 6, carbs_g: 0, fiber_g: 0, sugar_g: 0, sodium_mg: 72 };
const WATER: NutrientVector = { energyKcal: 0, protein_g: 0, fat_g: 0, satFat_g: 0, carbs_g: 0, fiber_g: 0, sugar_g: 0, sodium_mg: 4 };

const line = (grams: number, nutrients: NutrientVector, nutri: NutriFood = {}, extra: Partial<NutriLine> = {}): NutriLine => ({ grams, rawGrams: grams, nutrients, nutri, ...extra });
const water = (grams: number, extra: Partial<NutriLine> = {}): NutriLine => ({ grams, rawGrams: grams, nutrients: WATER, nutri: { class: 'water' }, excludeFromNutrition: true, ...extra });

describe('nutriscore-foods.json', () => {
  it('has an entry for every bundled food', () => {
    const missing = (usdaFoods as { fdcId: number }[]).filter((f) => !TABLE[String(f.fdcId)]).map((f) => f.fdcId);
    expect(missing).toEqual([]);
  });

  it('has an entry for every food a recipe uses', () => {
    const missing = new Set<number>();
    for (const text of Object.values(RECIPE_FILES)) {
      const m = /^---\n([\s\S]*?)\n---/.exec(text);
      const data = m ? (parseYaml(m[1]) as { ingredients?: { fdcId?: number | null }[] }) : null;
      for (const ing of data?.ingredients ?? []) if (ing.fdcId != null && !TABLE[String(ing.fdcId)]) missing.add(ing.fdcId);
    }
    expect([...missing]).toEqual([]);
  }, 60_000);
});

describe('energy (EU Annex XIV factors)', () => {
  it('computes kJ from the macros at 17 / 37 / 17 / 8 kJ per g', () => {
    // available carbohydrate 10 g, protein 10 g, fat 10 g, fibre 5 g → 170 + 170 + 370 + 40.
    expect(euEnergyKj({ protein_g: 10, fat_g: 10, carbs_g: 15, fiber_g: 5 })).toBe(750);
  });
  it('falls back to the stored kJ, then to kcal × 4.184', () => {
    // Organic acids at 13 kJ/g (vinegar: 6 g acetic acid, no other macros → 78 kJ).
    expect(euEnergyKj({ protein_g: 0, fat_g: 0, carbs_g: 0, organicAcids_g: 6 })).toBe(78);
    expect(euEnergyKj({ energyKj: 123 })).toBe(123);
    expect(euEnergyKj({ energyKcal: 100 })).toBeCloseTo(418.4, 5);
  });
});

describe('FVL share', () => {
  it('rounds to one decimal before banding (CALC 2024)', () => {
    expect(fvlShare(40.04)).toBe(40);
    expect(fvlShare(40.05)).toBe(40.1);
    const base = { energyKj: 0, sugars_g: 0, satFat_g: 0, salt_g: 0, protein_g: 0, fiber_g: 0 };
    expect(computeNutriScore({ ...base, fvlPercent: 40.04 }, 'general').points).toBe(0);
    expect(computeNutriScore({ ...base, fvlPercent: 40.05 }, 'general').points).toBe(-1);
  });

  it('counts dried produce twice, in the numerator and the denominator (FAQ V11 p. 47)', () => {
    // 50 g raisins (×2) + 50 g oats: (2 × 50) / (2 × 50 + 50) = 66.7 % → 2 points.
    const r = dishNutriScore([line(50, RAISINS, { fvl: 2 }), line(50, OATS)])!;
    const once = dishNutriScore([line(50, RAISINS, { fvl: 1 }), line(50, OATS)])!;
    expect(r.points).toBe(once.points - 1); // 66.7 % (2 points) vs 50 % (1 point)
  });

  it('counts a dried food once when its cooking yield rehydrates it', () => {
    const rehydrated = dishNutriScore([{ ...line(250, LENTILS, { fvl: 2 }), rawGrams: 100 }, line(250, OATS)])!;
    const asWhole = dishNutriScore([line(250, LENTILS, { fvl: 1 }), line(250, OATS)])!;
    expect(rehydrated.points).toBe(asWhole.points);
  });

  it('counts a line that names a powder or freeze-dried form as 0, whatever its food record', () => {
    const powder = dishNutriScore([line(50, RAISINS, { fvl: 2 }, { raw: '1 tbsp freeze-dried strawberry powder' }), line(50, OATS)])!;
    const none = dishNutriScore([line(50, RAISINS, {}), line(50, OATS)])!;
    expect(powder.points).toBe(none.points);
  });

  it('counts a composite product by its produce share (jam 35 %)', () => {
    const jam = dishNutriScore([line(100, RAISINS, { fvl: 1, share: 0.35 })])!;
    const fruit = dishNutriScore([line(100, RAISINS, { fvl: 1 })])!;
    expect(jam.points).toBeGreaterThan(fruit.points);
  });

  it('counts olive oil in the FVL share of the fats category only (FAQ V11 p. 30)', () => {
    const oil = dishNutriScore([line(100, OLIVE_OIL, { class: 'oil', oilFvl: 1 })])!;
    expect(oil.category).toBe('fat-oil-nut-seed');
    expect(oil.grade).toBe('B');
    const asGeneral = dishNutriScore([line(100, OLIVE_OIL, { class: 'oil', oilFvl: 1 })], { nutriCategory: 'general' })!;
    const plainOil = dishNutriScore([line(100, OLIVE_OIL, { class: 'oil' })], { nutriCategory: 'general' })!;
    expect(asGeneral.points).toBe(plainOil.points);
  });
});

describe('basis: the dish as eaten', () => {
  it('counts kept water in the mass with zero nutrients and its own sodium', () => {
    const dry = dishNutriScore([line(200, LENTILS, { fvl: 1 })])!;
    const soup = dishNutriScore([line(200, LENTILS, { fvl: 1 }), water(800)])!;
    const drained = dishNutriScore([line(200, LENTILS, { fvl: 1 }), water(800, { liquid: 'drained' })])!;
    expect(drained.points).toBe(dry.points);
    // A fifth of the density: the lentils' protein, fibre and FVL points shrink with everything else.
    expect(soup.points).toBeGreaterThan(dry.points);
  });

  it('never counts steamer water (a water line cooked steamed), even marked kept', () => {
    const dry = dishNutriScore([line(200, LENTILS, { fvl: 1 }, { cooking: 'steamed' })])!;
    const steamer = dishNutriScore([line(200, LENTILS, { fvl: 1 }, { cooking: 'steamed' }), water(800, { cooking: 'steamed', liquid: 'kept' })])!;
    expect(steamer.points).toBe(dry.points);
  });

  it('takes no baking loss from baked whole grains or tubers: only a flour or ready dough is a dough', () => {
    const SUGAR: NutrientVector = { energyKcal: 400, protein_g: 0, fat_g: 0, satFat_g: 0, carbs_g: 100, fiber_g: 0, sugar_g: 100, sodium_mg: 0, water_g: 0 };
    const rice = dishNutriScore([line(100, SUGAR, { rule: 'out:cereal' }, { cooking: 'baked' }), water(900)], { course: 'Main Course', title: 'Baked rice' })!;
    const riceRaw = dishNutriScore([line(100, SUGAR, { rule: 'out:cereal' }), water(900)], { course: 'Main Course', title: 'Baked rice' })!;
    expect(rice.points).toBe(riceRaw.points);
  });

  it('evaporates a tenth of the water simmered in the pot', () => {
    expect(SIMMER_LOSS).toBe(0.1);
    // 100 g oats in 900 g boiled water: mass 100 + 900 − 90 = 910 g, so sugar is 1 g per 910 g.
    const boiled = dishNutriScore([line(100, OATS), water(900, { cooking: 'boiled' })])!;
    const raw = dishNutriScore([line(100, OATS), water(900)])!;
    expect(boiled).toBeDefined();
    expect(raw).toBeDefined();
    // Test the mass directly through a sugar-only composition that crosses a band.
    const SUGAR: NutrientVector = { energyKcal: 400, protein_g: 0, fat_g: 0, satFat_g: 0, carbs_g: 100, fiber_g: 0, sugar_g: 100, sodium_mg: 0 };
    // 100 g sugar in 900 g water: 10.0 g / 100 g raw (sugar points 3 at > 9, ≤ 10.8) vs 10.99 boiled (4).
    const sRaw = dishNutriScore([line(100, SUGAR), water(900)])!;
    const sBoiled = dishNutriScore([line(100, SUGAR), water(900, { cooking: 'boiled' })])!;
    expect(sBoiled.points).toBe(sRaw.points + 1);
  });

  it('takes the Bognár baking loss from a baked dough and its water', () => {
    expect(bakingYieldFor('Bread', 'Rye loaf')).toBe(BAKING_YIELD.bread);
    expect(bakingYieldFor('Dessert', 'Lemon cake')).toBe(BAKING_YIELD.cake);
    expect(bakingYieldFor('Dessert', 'Oat cookies')).toBe(BAKING_YIELD.biscuit);
    expect(bakingYieldFor('Main Course', 'Pizza Margherita')).toBe(BAKING_YIELD.pizza);
    expect(bakingYieldFor('Dessert', 'Waffles')).toBe(BAKING_YIELD.waffle);
    // 100 g of a sugar-only dough + 900 g water, baked as a loaf: 10 % of the 1000 g bakes off,
    // so sugar goes from 10.0 to 11.1 g per 100 g and crosses the > 10 g band.
    const SUGAR: NutrientVector = { energyKcal: 400, protein_g: 0, fat_g: 0, satFat_g: 0, carbs_g: 100, fiber_g: 0, sugar_g: 100, sodium_mg: 0, water_g: 0 };
    const baked = dishNutriScore([line(100, SUGAR, { rule: 'out:cereal', dough: true }, { cooking: 'baked' }), water(900)], { course: 'Bread', title: 'Loaf' })!;
    const unbaked = dishNutriScore([line(100, SUGAR, { rule: 'out:cereal', dough: true }), water(900)], { course: 'Bread', title: 'Loaf' })!;
    expect(baked.points).toBe(unbaked.points + 1);
    // The loss never takes more water than the dough holds: a dry baked dough loses nothing.
    const dry = dishNutriScore([line(100, SUGAR, { rule: 'out:cereal', dough: true }, { cooking: 'baked' })], { course: 'Bread', title: 'Loaf' })!;
    const dryRaw = dishNutriScore([line(100, SUGAR, { rule: 'out:cereal', dough: true })], { course: 'Bread', title: 'Loaf' })!;
    expect(dry.points).toBe(dryRaw.points);
  });
});

describe('category', () => {
  it('scores a Drink as a beverage; a tea is B, only plain water is A', () => {
    const tea = dishNutriScore([line(250, TEA)], { course: 'Drink' })!;
    expect(tea.category).toBe('beverage');
    expect(tea.grade).toBe('B');
    const plain = dishNutriScore([{ ...water(500), excludeFromNutrition: false }], { course: 'Drink' })!;
    expect(plain.grade).toBe('A');
    expect(plain.isWater).toBe(true);
    const flavoured = dishNutriScore([{ ...water(500), excludeFromNutrition: false }, line(10, RAISINS, { fvl: 2 })], { course: 'Drink' })!;
    expect(flavoured.isWater).toBeUndefined();
    expect(flavoured.grade).not.toBe('A');
  });

  it('scores a nut butter (more than half nuts) and an infused oil as fats', () => {
    expect(dishNutriScore([line(300, PEANUT_BUTTER, { class: 'nut' })], { course: 'Condiment' })!.category).toBe('fat-oil-nut-seed');
    expect(dishNutriScore([line(240, OLIVE_OIL, { class: 'oil', oilFvl: 1 }), line(12, GARLIC, { fvl: 1 })], { course: 'Condiment' })!.category).toBe('fat-oil-nut-seed');
  });

  it('scores a dish more than half oil, butter or cream as a fat, by product type (FAQ V11)', () => {
    const CREAM: NutrientVector = { energyKcal: 340, protein_g: 2, fat_g: 36, satFat_g: 23, carbs_g: 3, fiber_g: 0, sugar_g: 3, sodium_mg: 30 };
    // Whipped cream with a little sugar: 90 % cream, far below 80 % fat, still a cream product.
    expect(dishNutriScore([line(270, CREAM, { class: 'oil', rule: 'cream' }), line(30, RAISINS)], { course: 'Dessert', title: 'Whipped cream' })!.category).toBe('fat-oil-nut-seed');
    // A garlic-infused oil and a herb butter, cooked or not.
    expect(dishNutriScore([line(60, OLIVE_OIL, { class: 'oil' }, { cooking: 'fried' }), line(40, GARLIC, { fvl: 1 }, { cooking: 'fried' })], { course: 'Condiment' })!.category).toBe('fat-oil-nut-seed');
    // An ice cream is a general food, however much cream it holds.
    expect(dishNutriScore([line(270, CREAM, { class: 'oil', rule: 'cream' }), line(30, RAISINS)], { course: 'Dessert', title: 'No-churn vanilla ice cream' })!.category).toBe('general');
    // Frozen desserts stay general; a frozen fat, an unfrozen parfait and a liver parfait stay fats.
    const creamy = (title: string) => dishNutriScore([line(270, CREAM, { class: 'oil', rule: 'cream' }), line(30, RAISINS)], { course: 'Dessert', title })!.category;
    for (const title of ['Frozen Peanut Butter Cheesecake', 'Frozen Yogurt Drops', 'Banana Frozen Yoghurt Bark', 'Frozen Raspberry Parfait', 'Parfait glacé', 'Iced dessert', 'Kulfi']) expect(creamy(title), title).toBe('general');
    for (const title of ['Frozen herb-butter cubes', 'Whipped Cream Parfait', 'Chicken Liver Parfait', 'Frozen garlic butter']) expect(creamy(title), title).toBe('fat-oil-nut-seed');
    // Coconut milk or nuts instead of cream: still a frozen dessert; the same mix unfrozen is a nut product.
    const nutty = (title: string) => dishNutriScore([line(270, PEANUT_BUTTER, { class: 'nut' }), line(30, RAISINS)], { course: 'Dessert', title })!.category;
    for (const title of ['Coconut Lime Ice Pops', 'Coconut Popsicles', 'Cashew Ice Cream']) expect(nutty(title), title).toBe('general');
    expect(nutty('Coconut Lime Bars')).toBe('fat-oil-nut-seed');
    expect(isFrozenDessertTitle('Frozen Chocolate Cherry Bonbons')).toBe(true);
    expect(isFrozenDessertTitle('Baked Frozen Tofu')).toBe(false);
    expect(isFrozenDessertTitle('Berry Parfait Cups')).toBe(false);
    expect(isFrozenDessertTitle('Candied Walnut Topping for Ice Cream')).toBe(false);
    expect(isFrozenDessertTitle('Pear Crumble with Vanilla Ice Cream')).toBe(false);
    expect(isFrozenDessertTitle('Banana Ice Cream with Tahini and Sea Salt')).toBe(true);
    // Exactly half is not more than half.
    expect(dishNutriScore([line(50, OLIVE_OIL, { class: 'oil' }, { cooking: 'baked' }), line(50, TOMATO, { fvl: 1 }, { cooking: 'baked' })], { course: 'Side Dish' })!.category).toBe('general');
  });

  it('keeps a vinaigrette, a mayonnaise and a nut-light dish general', () => {
    expect(dishNutriScore([line(60, OLIVE_OIL, { class: 'oil' }, { raw: '60 g olive oil' }), line(40, VINEGAR, {}, { raw: '40 ml red wine vinegar' })], { course: 'Sauce' })!.category).toBe('general');
    expect(dishNutriScore([line(70, OLIVE_OIL, { class: 'oil' }), line(30, TOMATO, { fvl: 1 })], { course: 'Sauce', title: 'Tomato dressing' })!.category).toBe('general');
    expect(dishNutriScore([line(85, OLIVE_OIL, { class: 'oil' }), line(15, EGG_YOLK, { class: 'egg' })], { course: 'Sauce' })!.category).toBe('general');
    expect(dishNutriScore([line(40, PEANUT_BUTTER, { class: 'nut' }), line(60, PASTA, { rule: 'out:cereal' })], { course: 'Main Course' })!.category).toBe('general');
  });

  it('obeys the recipe override', () => {
    expect(dishNutriScore([line(300, PEANUT_BUTTER, { class: 'nut' })], { nutriCategory: 'general' })!.category).toBe('general');
  });
});

describe('flags', () => {
  it('marks a dish more than half dairy cheese with no composite base as a cheese', () => {
    expect(dishNutriScore([line(200, FETA, { class: 'cheese' }), line(50, TOMATO, { fvl: 1 })])!.isCheese).toBe(true);
    expect(dishNutriScore([line(200, FETA, { class: 'cheese' }), line(150, PASTA, { rule: 'out:cereal' })])!.isCheese).toBeUndefined();
  });

  it('leaves quark and plant-based cheese out of the cheese rule (table)', () => {
    const quark = Object.entries(TABLE).filter(([, e]) => /quark/i.test(e.group ?? '') || false);
    expect(quark).toEqual([]); // no table group names quark as cheese
    const desc = new Map((usdaFoods as { fdcId: number; description: string }[]).map((f) => [f.description, String(f.fdcId)]));
    expect(TABLE[desc.get('Cheese, Quark')!].class).toBeUndefined();
    expect(TABLE[desc.get('Plant-based cheese alternative, cashew-based, vegan')!].class).toBeUndefined();
  });

  it('caps red meat only when it is the main component of a non-sauce, non-soup dish', () => {
    expect(dishNutriScore([line(300, BEEF, { class: 'redmeat' }), line(200, TOMATO, { fvl: 1 })], { course: 'Main Course' })!.redMeat).toBe(true);
    expect(dishNutriScore([line(300, BEEF, { class: 'redmeat' }), line(200, TOMATO, { fvl: 1 })], { course: 'Sauce' })!.redMeat).toBeUndefined();
    expect(dishNutriScore([line(100, BEEF, { class: 'redmeat' }), line(400, PASTA, { rule: 'out:cereal' })], { course: 'Main Course' })!.redMeat).toBeUndefined();
  });

  it('applies the sweetener penalty to a beverage holding a non-nutritive sweetener only', () => {
    const drink = dishNutriScore([line(250, TEA), line(0.1, TEA, { class: 'nns' })], { course: 'Drink' })!;
    expect(drink.nnsPresent).toBe(true);
    expect(drink.grade).toBe('C');
    const dessert = dishNutriScore([line(250, OATS), line(0.1, TEA, { class: 'nns' })], { course: 'Dessert' })!;
    expect(dessert.nnsPresent).toBeUndefined();
  });
});

describe('missing values', () => {
  it('imputes a missing sugar at the mean of the reporting foods, not 0', () => {
    const noSugar: NutrientVector = { ...OATS, sugar_g: undefined, carbs_g: 67 };
    const SWEET: NutrientVector = { ...OATS, sugar_g: 20 };
    const r = dishNutriScore([line(100, SWEET), line(100, noSugar)])!;
    const both = dishNutriScore([line(100, SWEET), line(100, SWEET)])!;
    expect(r.points).toBe(both.points);
    expect(r.coverage).toBe(0.5);
  });

  it('withholds the grade below 80 % coverage', () => {
    const noSugar: NutrientVector = { ...OATS, sugar_g: undefined };
    const r = computeScores([{ grams: 100, nutrients: OATS, gi: null }, { grams: 400, nutrients: noSugar, gi: null }], 1);
    expect(r.nutriScore?.withheld).toBe(true);
    expect(r.nutriScore?.grade).toBeUndefined();
    expect(r.nutriScore?.coverage).toBe(0.2);
  });
});

describe('isColdEmulsifiedSauce', () => {
  const line = (raw: string, grams: number, nutri?: NutriFood): NutriLine => ({ raw, grams, nutri } as NutriLine);
  it('reads an uncooked oil with vinegar as a vinaigrette', () => {
    expect(isColdEmulsifiedSauce([line('120 ml olive oil', 108, { class: 'oil', rule: 'oil:fvl-source' }), line('2 tbsp red wine vinegar', 30)])).toBe(true);
  });
  it('keeps a compound butter with lemon juice a fat', () => {
    expect(isColdEmulsifiedSauce([line('200 g butter, softened', 200, { class: 'oil', rule: 'fat' }), line('1 tbsp lemon juice', 15)])).toBe(false);
  });
  it('keeps a lemon cream a fat', () => {
    expect(isColdEmulsifiedSauce([line('250 ml whipping cream', 250, { class: 'oil', rule: 'cream' }), line('1 tbsp lemon juice', 15)])).toBe(false);
  });
});
