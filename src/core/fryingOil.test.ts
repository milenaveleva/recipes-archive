import { describe, expect, it } from 'vitest';
import foods from '../data/usda-foods.json';
import { fryingOilShares, isFryingBath, UPTAKE, weighsWholeBath, type FryingLine } from './fryingOil';
import { validateRecipe, type ValidatableIngredient } from './validate';
import type { FoodRecord } from './match';

const byId = new Map((foods as FoodRecord[]).map((f) => [f.fdcId as number, f]));
/** A recipe line both the frying helper and the validation gate read. */
type Line = FryingLine & ValidatableIngredient;
const foodOf = (id: number) => byId.get(id);
const OIL = 84006189; // sunflower oil
const bath = (ml: number, extra: Partial<Line> = {}): Line => ({ raw: `${ml} ml sunflower oil, for frying`, quantity: ml, grams: ml * 0.92, milliliters: ml, fdcId: OIL, cooking: 'fried', ...extra });
const line = (raw: string, grams: number, fdcId: number, cooking = 'fried'): Line => ({ raw, grams, fdcId, cooking });

describe('frying-bath eaten share (Bognár 2002 fat uptake)', () => {
  it('recognises a measured bath and leaves a pan spoon, greasing and stated absorption alone', () => {
    expect(isFryingBath(bath(500), foodOf(OIL))).toBe(true);
    expect(isFryingBath({ ...bath(15), raw: '1 tbsp sunflower oil' }, foodOf(OIL))).toBe(false);
    expect(isFryingBath({ ...bath(15), raw: '1 tbsp oil, for greasing', cooking: 'baked' }, foodOf(OIL))).toBe(false);
    expect(weighsWholeBath({ ...bath(500), raw: '500 ml sunflower oil, for frying (about 60 g absorbed)', grams: 60 })).toBe(false);
    expect(weighsWholeBath({ ...bath(500), grams: 60 })).toBe(false);
    expect(weighsWholeBath({ ...bath(500), quantity: null })).toBe(false);
  });

  it('breaded vegetables absorb 5 g per 100 g of the whole breaded food', () => {
    const lines = [line('600 g cauliflower florets', 600, 169986), line('100 g flour', 100, 169761), line('2 eggs', 100, 171287), line('150 g breadcrumbs', 150, 174928), bath(500)];
    const s = fryingOilShares(lines, foodOf);
    expect(s.slice(0, 4)).toEqual([null, null, null, null]);
    expect(s[4]).toBeCloseTo((950 * UPTAKE.breaded) / 100 / 460, 3);
  });

  it('breaded fish absorbs 6 g per 100 g', () => {
    const lines = [line('500 g cod fillets', 500, 171955), line('50 g flour', 50, 169761), line('1 egg', 50, 171287), line('100 g breadcrumbs', 100, 174928), bath(300)];
    expect(fryingOilShares(lines, foodOf)[4]).toBeCloseTo((700 * UPTAKE.breadedFish) / 100 / 276, 3);
  });

  it('a batter (flour fried, no crumbs) takes the pan-cake uptake of 7 g per 100 g', () => {
    const lines = [line('400 g grated zucchini', 400, 169291), line('100 g flour', 100, 169761), line('1 egg', 50, 171287), bath(200)];
    expect(fryingOilShares(lines, foodOf)[3]).toBeCloseTo((550 * UPTAKE.batter) / 100 / 184, 3);
  });

  it('deep-fried potatoes take 5 g per 100 g; the share never exceeds the bath', () => {
    const chips = [line('1 kg potatoes', 1000, 170026), { ...bath(1000), raw: '1 l sunflower oil, for deep-frying' }];
    expect(fryingOilShares(chips, foodOf)[1]).toBeCloseTo(50 / 920, 3);
    const small = [line('1 kg potatoes', 1000, 170026), { ...bath(20), raw: '20 ml sunflower oil, for deep-frying' }];
    expect(fryingOilShares(small, foodOf)[1]).toBe(1);
  });

  it('the gate reports a bath share that is off the derived one', () => {
    const ingredients: Line[] = [line('600 g cauliflower florets', 600, 169986), line('100 g flour', 100, 169761), line('2 eggs', 100, 171287), line('150 g breadcrumbs', 150, 174928), { ...bath(500), eatenFraction: 0.5 }];
    const { warnings } = validateRecipe({ title: 'Breaded cauliflower', servings: 4, ingredients }, byId);
    expect(warnings.some((w) => w.code === 'FRYING_OIL' && w.ingredientIndex === 4)).toBe(true);
    ingredients[4] = { ...bath(500), eatenFraction: fryingOilShares(ingredients, foodOf)[4] ?? undefined };
    expect(validateRecipe({ title: 'Breaded cauliflower', servings: 4, ingredients }, byId).warnings.some((w) => w.code === 'FRYING_OIL')).toBe(false);
  });
});
