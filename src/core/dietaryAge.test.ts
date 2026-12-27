import { describe, it, expect } from 'vitest';
import { bakeKindOf, cmlFor, withDietaryAge } from './dietaryAge';
import ageData from '../data/dietary-age.json';
import reviewed from '../../scripts/lib/fii/age-values.json';
import foodsData from '../data/usda-foods.json';

const foods = foodsData as unknown as { fdcId: number; description: string; n: Record<string, number> }[];
const id = (d: string) => foods.find((f) => f.description.startsWith(d))!.fdcId;
const EGG = id('Egg, whole, raw, fresh');
const FLOUR = id('Flour, whole wheat, unenriched');

describe('CML of a food in its cooking state', () => {
  it('reads the reviewed value per 100 g, and whether it is an estimate', () => {
    expect(cmlFor(EGG, 'fried')).toEqual({ mg: 0.42, estimated: false });
    expect(cmlFor(EGG, 'baked')).toEqual({ mg: 0.09, estimated: true });
    expect(cmlFor(id('Peanut butter, smooth'), null)).toEqual({ mg: 2.26, estimated: false });
    expect(cmlFor(id('Oil, olive, Extra Virgin'), 'fried')).toEqual({ mg: 0, estimated: false });
    expect(cmlFor(id('Lentils, raw'), 'boiled')).toEqual({ mg: 0.05, estimated: true });
  });

  it('is unknown, never zero, where nothing similar was measured', () => {
    for (const d of ['Noodles, japanese, soba, dry', 'Quinoa, whole grain, raw', 'Bulgur, uncooked', 'Couscous, uncooked', 'Dates, medjool', 'Raisins, dark']) expect(cmlFor(id(d), 'boiled'), d).toBeUndefined();
    expect(cmlFor(id('Oranges, raw, all commercial'), null, 'juiced')).toBeUndefined();
    expect(cmlFor(FLOUR, 'raw')).toBeUndefined();
    expect(cmlFor(null, 'boiled')).toBeUndefined();
  });

  it('reads a flour by what it is baked into: bread < cake < cookie, always an estimate', () => {
    const [bread, cake, cookie] = (['bread', 'cake', 'cookie'] as const).map((k) => cmlFor(FLOUR, 'baked', null, k)!);
    expect(bread.mg).toBeLessThan(cake.mg);
    expect(cake.mg).toBeLessThan(cookie.mg);
    expect(cookie.mg / bread.mg).toBeCloseTo(reviewed.bakes.cookie.perProtein / reviewed.bakes.bread.perProtein, 2);
    expect([bread, cake, cookie].every((v) => v.estimated)).toBe(true);
    expect(cmlFor(FLOUR, 'fried', null, 'cookie')).toEqual(cake);
    expect(cmlFor(FLOUR, 'microwaved', null, 'cake')).toEqual(bread);
  });

  it('names the bake from the course and title', () => {
    expect(bakeKindOf('Dessert', 'Lemon Drizzle Cake')).toBe('cake');
    expect(bakeKindOf('Dessert', 'Oat Cookies')).toBe('cookie');
    expect(bakeKindOf('Snack', 'Seed Crackers')).toBe('cookie');
    expect(bakeKindOf('Bread', 'Soda Bread')).toBe('bread');
    expect(bakeKindOf(null, null)).toBe('bread');
  });

  it('sets the value on a copy of the cooked vector and leaves an unknown food untouched', () => {
    const known = { grams: 100, nutrients: { energyKcal: 143 }, fdcId: EGG, cooking: 'fried' };
    const unknown = { grams: 100, nutrients: { energyKcal: 99 }, fdcId: id('Noodles, japanese, soba, dry'), cooking: 'boiled' };
    const [a, b] = withDietaryAge([known, unknown], 'bread');
    expect(a.nutrients).toEqual({ energyKcal: 143, cml_mg: 0.42 });
    expect(known.nutrients).toEqual({ energyKcal: 143 });
    expect(b).toBe(unknown);
  });

  it('gives every reviewed value a source and a quality', () => {
    for (const [k, v] of Object.entries(reviewed.values)) {
      expect(v.src.length, k).toBeGreaterThan(5);
      expect(['m', 'e'], k).toContain(v.q);
    }
    expect(Object.keys(ageData.flours).length).toBeGreaterThan(50);
  });
});
