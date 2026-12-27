import { describe, it, expect } from 'vitest';
import { speciesOf } from './species.mjs';

const id = (name, category = null) => speciesOf(name, category)?.id ?? null;

describe('FODMAP species resolution', () => {
  it('reads a tree tomato as tamarillo, not tomato', () => {
    expect(id('Tree tomato, raw')).toBe('tamarillo');
    expect(id('Tree tomatoes')).toBe('tamarillo');
    expect(id('Tree-tomato')).toBe('tamarillo');
    expect(id('Tamarillo')).toBe('tamarillo');
    expect(id('Tomatoes, red, ripe, raw')).toBe('tomato');
    expect(id('Cherry tomatoes')).toBe('tomato');
  });

  it('reads a sugar apple as custard apple, hyphenated or not', () => {
    expect(id('Sugar-apple, (sweetsop), raw')).toBe('custard-apple');
    expect(id('Sugar apple')).toBe('custard-apple');
    expect(id('Custard-apple, (bullock\'s-heart), raw')).toBe('custard-apple');
    expect(id('Apples, raw, with skin')).toBe('apple');
  });

  it('keeps cured ginger products, ginger sauces and dressings off fresh ginger', () => {
    for (const name of ['Candied ginger', 'Crystallised ginger', 'Crystallized ginger', 'Pickled ginger', 'Preserved ginger in syrup', 'Stem ginger', 'Sushi ginger', 'Ginger, candied', 'Ginger, crystallised', 'Ginger, pickled', 'Ginger, preserved', 'Ginger sauce', 'Sesame ginger dressing', 'Sauce, ginger']) {
      expect(id(name), name).not.toBe('ginger');
    }
    expect(id('Ginger root, raw')).toBe('ginger');
    expect(id('Ginger, ground')).toBe('ginger');
    expect(id('Fresh ginger')).toBe('ginger');
  });

  it('keeps the green parts of spring onion and leek apart from their bulbs', () => {
    for (const name of ['Onion, spring, leaves', 'Onions, young green, tops only', 'Scallion greens']) expect(id(name), name).toBe('spring-onion-green');
    expect(id('Leek, leaves')).toBe('leek-green');
    expect(id('Leek, white bulb')).toBe('leek');
    expect(id('Leek, bulb and leaves, raw')).toBe('leek');
  });

  it('limits the ripe-banana rule to the ripe fruit, raw or dried, in one species', () => {
    const prefer = (name) => speciesOf(name).prefer?.fructan_g ?? null;
    for (const name of ['Bananas, raw', 'Bananas, ripe and slightly ripe, raw', 'Banana', 'Banana, dried', 'Bananas, dehydrated, or banana powder', 'Banana, maçã (apple banana), raw']) {
      expect(id(name)).toBe('banana');
      expect(prefer(name), name).toEqual(['neyrinck-2020']);
    }
    for (const name of ['Plantains, yellow, raw', 'Plantain dried', 'Banana chip', 'Banana flour', 'Banana, common, firm', 'Green banana', 'Unripe bananas']) {
      expect(id(name), name).toBe('banana');
      expect(prefer(name), name).toBeNull();
    }
  });

  it('splits wholegrain, white and gluten-free breads, and leaves flours and pickles out', () => {
    for (const name of ['Bread, whole-wheat, commercially prepared', 'Bread, wheat, wholemeal', 'Crackers, whole-wheat', 'Bread, soda, brown', 'Tortilla, ready-to-bake / fry, whole grain (whole wheat)']) expect(id(name), name).toBe('bread-wholegrain');
    for (const name of ['Bread, white, commercial', 'Bread, wheat, multigrain', 'Tortillas, ready-to-bake or -fry, flour, shelf stable', 'Bread, flour type 0', 'Flour, breadcrumbs']) expect(id(name), name).toBe('bread');
    expect(id('Bread, gluten-free, whole grain, made with tapioca starch')).toBe('bread-gf');
    for (const name of ['Wheat flours, bread, unenriched', 'Flour, wheat, wholemeal, bread/strong', 'Flour, chapati, brown', 'Wheat flour, type 45 (for pastry)']) expect(id(name), name).toBe('wheat');
    expect(id('Pickles, cucumber, sweet (includes bread and butter pickles)')).toBe('cucumber');
  });

  it('reads mature pod beans as pulses and green pods as pods', () => {
    const pulses = 'Legumes and Legume Products', veg = 'Vegetables and Vegetable Products';
    for (const name of ['Flageolet bean, green, dried', 'Beans, french, mature seeds, raw', 'Runner beans, scarlet (benibana-ingen), mature, whole, dry, raw']) expect(id(name, pulses), name).toBe('bean-dried');
    expect(id('Yardlong beans, mature seeds, raw', pulses)).toBe('cowpea');
    expect(id('Green beans, dried', veg)).toBe('green-bean');
    expect(id('Beans, green')).toBe('green-bean');
    expect(id('Beans, continental')).toBe('bean-dried');
  });

  it('reads a head-first name as the food it names', () => {
    expect(id('Pasta, quinoa, boiled')).toBe('pasta-gf');
    expect(id('Quinoa')).toBe('quinoa');
    for (const name of ['Pasta, dry, gluten-free, raw', 'Macaroni, gluten-free', 'Pasta macaroni spaghetti dried gluten free']) expect(id(name), name).toBe('pasta-gf');
    expect(id('Beans, lima, boiled')).toBe('lima-bean');
    expect(id('Bean, broad, dried')).toBe('broad-bean');
    expect(id('Artichoke, Jerusalem')).toBe('jerusalem-artichoke');
    expect(id('Peas, snow')).toBe('snow-pea');
    expect(id('Peas, edible-podded, raw')).toBe('snow-pea');
  });
});
