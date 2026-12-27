import { describe, it, expect } from 'vitest';
import { bakeKindOf, cmlFor as cmlIn, sliceAgeTable, type AgeTable, type BakeKind } from './dietaryAge';
import { toScored } from './recipeScore';
import type { FoodRecord } from './match';
import ageData from '../data/dietary-age.json';
import reviewed from '../../scripts/lib/fii/age-values.json';
import foodsData from '../data/usda-foods.json';

const foods = foodsData as unknown as { fdcId: number; description: string; n: Record<string, number> }[];
const id = (d: string) => foods.find((f) => f.description.startsWith(d))!.fdcId;
const TABLE = ageData as unknown as AgeTable;
const cmlFor = (f: number | null, c: string | null, p?: 'juiced' | null, b?: BakeKind) => cmlIn(TABLE, f, c, p, b);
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

  it('names the bake from the course and the title before "with"', () => {
    const cases: [string | null, string | null, BakeKind][] = [
      ['Dessert', 'Lemon Drizzle Cake', 'cake'],
      ['dessert', 'Plum Pudding', 'cake'],
      ['Dessert', 'Oat Cookies', 'cookie'],
      ['Snack', 'Seed Crackers', 'cookie'],
      ['Snack', 'Rosemary Grissini', 'cookie'],
      ['Dessert', 'Gingerbread Cookies', 'cookie'],
      ['Dessert', 'Carrot Cake Oatmeal Cookies with Cream Cheese Drizzle', 'cookie'],
      ['Dessert', 'Soft Pumpkin Cookies', 'cake'],
      ['Dessert', 'Mini Gingerbread Muffins', 'cake'],
      ['Dessert', 'Blueberry Buttermilk Cake with Cinnamon Crumble', 'cake'],
      ['Bread', 'Cheddar Scallion Biscuits', 'bread'],
      ['Bread', 'Soda Bread', 'bread'],
      [null, null, 'bread'],
    ];
    for (const [c, t, want] of cases) expect(bakeKindOf(c, t), `${c} / ${t}`).toBe(want);
  });

  it('keeps the measured zero of a juice record on a juiced line', () => {
    expect(cmlFor(id('Orange juice, raw'), null, 'juiced')).toEqual({ mg: 0, estimated: false });
  });

  it('marks a value measured on a sister food as an estimate, and follows the order of trust', () => {
    expect(cmlFor(id('Pasta, whole-wheat, dry'), 'boiled')!.estimated).toBe(true);
    expect(cmlFor(id('Croissant'), null)).toEqual({ mg: 1.04, estimated: false });
    expect(cmlFor(id('Bread, French bread, baguette'), 'baked')).toEqual({ mg: 0.23, estimated: false });
    expect(cmlFor(id('Yogurt, goat milk'), null)!.mg).toBe(0.01);
    expect(cmlFor(id('Soy milk powder'), null)).toBeUndefined();
  });

  it('gives a grain the same CML whether its water is drained or stays in the dish', () => {
    const oats = id('Oats, rolled, uncooked');
    const byId = new Map(foods.map((f) => [f.fdcId, f as unknown as FoodRecord]));
    const line = (liquid: 'kept' | 'drained') => {
      const s = toScored({ grams: 80, fdcId: oats, cooking: 'boiled', liquid }, byId, {}, {}, { table: TABLE, bake: 'bread' });
      return (s.grams! * s.cml!.mg) / 100;
    };
    expect(line('kept')).toBeCloseTo(line('drained'), 6);
    expect(line('kept')).toBeGreaterThan(0.3);
  });

  it('slices the table to the foods a recipe uses', () => {
    const s = sliceAgeTable(TABLE, [EGG, FLOUR]);
    expect(Object.keys(s.foods)).toEqual([String(EGG)]);
    expect(Object.keys(s.flours)).toEqual([String(FLOUR)]);
  });

  it('gives every reviewed value a source and a quality', () => {
    for (const [k, v] of Object.entries(reviewed.values)) {
      expect(v.src.length, k).toBeGreaterThan(5);
      expect(['m', 'e'], k).toContain(v.q);
    }
    expect(Object.keys(ageData.flours).length).toBeGreaterThan(50);
  });
});
