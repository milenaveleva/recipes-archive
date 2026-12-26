import { describe, it, expect } from 'vitest';
import { giFor, isMeasuredGi, storedScoringFields, fvlFromCategory, type FoodScoring } from './recipeScore';
import foodScoring from '../data/food-scoring.json';

const scoring = foodScoring as Record<string, FoodScoring>;

describe('giFor (GI of the food as eaten)', () => {
  it('gives flour its bread GI by default, boiled pasta as dough and the measured biscuit baked into a cookie', () => {
    const flour = scoring['790085']; // Flour, whole wheat, unenriched
    expect(giFor(flour)).toEqual({ gi: flour.gi, measured: true });
    expect(giFor(flour, { starchForm: 'dough' })).toEqual({ gi: flour.giForms!.dough!.gi, measured: true });
    expect(giFor(flour, { starchForm: 'biscuit' }).gi).toBe(flour.giForms!.biscuit!.gi);
    expect(flour.giForms!.dough!.gi).toBeLessThan(flour.gi!);
  });

  it('gives potato its GI by cooking method and mashed', () => {
    const potato = scoring['170026'];
    expect(giFor(potato, { cooking: 'boiled' }).gi).toBe(potato.gi);
    expect(giFor(potato, { cooking: 'baked' }).gi).toBe(potato.giCooking!.baked!.gi);
    expect(giFor(potato, { cooking: 'fried' }).gi).toBe(potato.giCooking!.fried!.gi);
    expect(giFor(potato, { cooking: 'boiled', starchForm: 'mashed' }).gi).toBe(potato.giForms!.mashed!.gi);
  });

  it('reads a line with no cooking method as raw', () => {
    const carrot = scoring['168518'];
    expect(giFor(carrot).gi).toBe(carrot.giCooking!.raw!.gi);
    expect(giFor(carrot, { cooking: 'raw' }).gi).toBe(carrot.giCooking!.raw!.gi);
    expect(giFor(carrot, { cooking: 'boiled' }).gi).toBe(carrot.gi);
  });

  it('gives a juiced fruit its juice GI', () => {
    const orange = scoring['169097'];
    expect(giFor(orange, { prep: 'juiced' }).gi).toBe(orange.giForms!.juice!.gi);
    expect(giFor(orange).gi).toBe(orange.gi);
  });

  it('ignores a form the food carries no GI for', () => {
    const rice = { gi: 68, giConfidence: 'measured' };
    expect(giFor(rice, { starchForm: 'dough', cooking: 'baked' })).toEqual({ gi: 68, measured: true });
  });

  it('counts only the food\'s own measured value as measured', () => {
    expect(isMeasuredGi({ giConfidence: 'measured' })).toBe(true);
    for (const c of ['related', 'subgroup', 'default', 'low-carb', 'none']) expect(isMeasuredGi({ giConfidence: c })).toBe(false);
  });

  it('reads only a valid starchForm from stored frontmatter', () => {
    expect(storedScoringFields({ starchForm: 'dough' }).starchForm).toBe('dough');
    expect(storedScoringFields({ starchForm: 'biscuit' }).starchForm).toBe('biscuit');
    expect(storedScoringFields({ starchForm: 'mashed' }).starchForm).toBe('mashed');
    expect(storedScoringFields({ starchForm: 'batter' }).starchForm).toBeUndefined();
  });
});

describe('fvlFromCategory (Nutri-Score fruit/vegetable/legume share)', () => {
  const fruit = (description: string) => ({ fdcId: 1, description, category: 'Fruits and Fruit Juices', n: {} }) as never;
  it('counts a 100 % fruit or vegetable juice, fortified or not', () => {
    expect(fvlFromCategory(fruit('Orange juice, raw'))).toBe(true);
    expect(fvlFromCategory(fruit('Apple juice, canned or bottled, unsweetened, with added ascorbic acid'))).toBe(true);
  });
  it('leaves out nectars, juice drinks and sweetened juices', () => {
    expect(fvlFromCategory(fruit('Apricot nectar, canned'))).toBe(false);
    expect(fvlFromCategory(fruit('Cranberry juice cocktail, bottled'))).toBe(false);
    expect(fvlFromCategory(fruit('Pineapple juice, canned, sweetened'))).toBe(false);
  });
});
