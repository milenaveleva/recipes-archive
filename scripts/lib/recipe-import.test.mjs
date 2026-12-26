import { describe, it, expect } from 'vitest';
import { normalizeEn } from './recipe-import.mjs';
import * as house from '../../src/core/houseRules';
import foods from '../../src/data/usda-foods.json';

const foodById = new Map(foods.map((f) => [f.fdcId, f]));
const en = (ingredients, extra = {}) => ({ title: 'Fried fish', course: 'Main Course', servings: 2, steps: [], ingredients, ...extra });

describe('normalizeEn keeps the entry fields on a line the house rules rewrite', () => {
  it('carries eatenFraction, cooking, exclude and the weight through a swap', () => {
    const out = normalizeEn(en([{ en: '100 g butter, for frying', eatenFraction: 0.25, cooking: 'fried', hu: '10 dkg vaj' }]), house, foodById, null).en;
    expect(out.ingredients[0]).toMatchObject({ hu: '10 dkg vaj', fdcId: house.HOUSE_FOODS.extraVirginOliveOil, eatenFraction: 0.25, cooking: 'fried' });
    expect(out.ingredients[0].forceGrams).toBeGreaterThan(0);
  });

  it('carries eatenFraction and proxyOk through a re-pin and a spoon fix', () => {
    const out = normalizeEn(
      en([
        { en: '200 ml oat drink', fdcId: 95353467, eatenFraction: 0.5, proxyOk: true },
        { en: '60 ml olive oil, for frying', eatenFraction: 0.3, forceGrams: 55 },
      ]),
      house,
      foodById,
      null,
    ).en;
    expect(out.ingredients[0]).toMatchObject({ fdcId: house.HOUSE_FOODS.oatMilk, eatenFraction: 0.5, proxyOk: true });
    expect(out.ingredients[1]).toMatchObject({ en: '4 tbsp olive oil, for frying', eatenFraction: 0.3 });
    expect(out.ingredients[1].forceGrams).toBeGreaterThan(0);
  });
});

describe('normalizeEn reads a reworded line by its item and note', () => {
  it('keeps the food hint on "200 g flour, whole-wheat (≈ 1½ cups)"', () => {
    const out = normalizeEn(en([{ en: '200 g flour, whole-wheat (≈ 1½ cups)', food: 'whole-wheat flour' }], { title: 'Bread', course: 'Side Dish' }), house, foodById, null).en;
    expect(out.ingredients[0]).toMatchObject({ en: '200 g flour, whole-wheat', food: 'whole-wheat flour' });
  });
});
