import { describe, it, expect } from 'vitest';
// classifyNova lives in the build script (scripts/nova.mjs); it is pure + deterministic,
// so it unit-tests here even though the stamping runs at dataset-build time.
import { classifyNova } from '../../scripts/nova.mjs';

const nova = (description: string, category = '') => classifyNova({ description, category });

describe('classifyNova — NOVA processing group', () => {
  it('classifies whole/minimally-processed reference foods as 1', () => {
    expect(nova('Spinach, raw', 'Vegetables and Vegetable Products')).toBe(1);
    expect(nova('Apples, raw, with skin', 'Fruits and Fruit Juices')).toBe(1);
    expect(nova('Chicken, breast, raw')).toBe(1);
  });

  it('classifies culinary ingredients as 2 (oils, sugar, salt, dairy fats, vinegar)', () => {
    expect(nova('Oil, olive, salad or cooking', 'Fats and Oils')).toBe(2);
    expect(nova('Sugars, granulated')).toBe(2);
    expect(nova('Butter, salted', 'Dairy and Egg Products')).toBe(2); // culinary fat, not a "salted" ferment
    expect(nova('Vinegar, cider')).toBe(2);
  });

  it('classifies processed foods as 3 (preservation / salted fermentation / bread)', () => {
    expect(nova('Cheese, parmesan, hard')).toBe(3);
    expect(nova('Mozzarella, buffalo')).toBe(3); // a cheese named without the word "cheese"
    expect(nova('Tofu, firm')).toBe(3);
    expect(nova('Miso')).toBe(3);
    expect(nova('Bacon, cooked')).toBe(3);
    expect(nova('Bread, whole-wheat')).toBe(3);
    expect(nova('Pesto, green')).toBe(3);
    expect(nova('Mustard, prepared', 'Soups, Sauces, and Gravies')).toBe(3);
    expect(nova('Mayonnaise, home-made')).toBe(3);
    expect(nova('Nuts, almonds, dry roasted, with salt added')).toBe(3); // salted nuts (Monteiro 2016)
    expect(nova('Peanuts, all types, oil-roasted, with salt')).toBe(3);
    expect(nova('Corn flakes, sugar frosted, not fortified')).toBe(3);
  });

  it('reads the label majority for jams and pickles: most retail labels carry pectin, colour or sweetener (4)', () => {
    expect(nova('Jams and preserves')).toBe(4);
    expect(nova('Marmalade, orange')).toBe(4);
    expect(nova('Pickles, cucumber, dill')).toBe(4);
    expect(nova('Gherkin pickled in vinegar brine drained')).toBe(4);
    expect(nova('Cucumber, pickled')).toBe(3); // a pickle not named for a retail type
    expect(nova('Onion, pickled in vinegar')).toBe(3); // a vinegar pickle is not the vinegar (NOVA 2)
    expect(nova('Capers, pickled in vinegar')).toBe(3);
  });

  it('places substances of no or rare culinary use and industrial products in 4 (Monteiro 2016, 2019)', () => {
    for (const d of [
      'Soy protein isolate, sodium adjusted',
      'Soy protein, textured',
      'Whey protein concentrate',
      'Gluten',
      'Seitan, wheat gluten',
      'Soya bean lecithin',
      'Stock cubes',
      'Bouillon powder',
      'Broth or stock, poultry, dehydrated',
      'Gin',
      'Rum 37.5/40 % vol',
      'Whisky/whiskey',
      'Agave spirit (Mezcal/Tequila)',
      'Rolls, white, industrially produced',
      'Bagel, from white flour, commercial',
      'Croissant',
      'Pastry, puff, frozen, raw',
      'Cake, sponge, commercially prepared',
      'Mayonnaise',
      'Butter, light, 60-62% fat',
      'Caffe Latte, single, with oat based beverage', // a coffee drink carries its plant drink
    ]) {
      expect(nova(d), d).toBe(4);
    }
  });

  it('keeps plain fermentation, grinding and containers in group 1 (Monteiro 2016, 2019)', () => {
    expect(nova('Yogurt or fermented milk, plain')).toBe(1);
    expect(nova('Fermented milk plain 4.2% fat e.g. filmjölk')).toBe(1);
    expect(nova('Kefir, plain')).toBe(1);
    expect(nova('Adzuki bean paste, smooth, unsweetened (koshi nama-an)')).toBe(1); // no bare "paste" marker
    expect(nova('Orange juice, canned, unsweetened')).toBe(1); // 100 % juice in a container
    expect(nova('Orange juice, 100%, chilled')).toBe(1);
    expect(nova('Flour, arrowroot')).toBe(2); // a starch flour is a culinary ingredient
    expect(nova('Flour, wheat, all-purpose')).toBe(1);
    expect(nova('Apple juice, canned or bottled, unsweetened, with added ascorbic acid')).toBe(1);
    expect(nova('Tomato, whole, canned, no salt added')).toBe(1);
    expect(nova('Anchovy, fresh, raw')).toBe(1); // a raw sardine or anchovy is not canned fish
    expect(nova('Banana, ouro (lady finger), raw', 'Fruits and Fruit Juices')).toBe(1); // not ladyfinger biscuits
    expect(nova('Grains, wheat flour, white, cake flour')).toBe(1); // not a cake
  });

  it('fixes the instant, nut-butter and vinegar rule bugs', () => {
    expect(nova('Espresso coffee non instant coffee, no added sugars, ready-to-drink')).toBe(1);
    expect(nova('Coffee, non instant no added sugars, ready-to-drink')).toBe(1);
    expect(nova('Beverages, coffee, instant, regular, powder')).toBe(1); // soluble coffee only
    expect(nova('Soup, instant, chicken noodle')).toBe(4);
    expect(nova('Peanut butter, smooth & crunchy, no added sugar or salt')).toBe(1);
    expect(nova('Peanut butter without added salt')).toBe(1);
    expect(nova('Hazelnut butter (100 % pure)')).toBe(1);
    expect(nova('Peanut butter, reduced sodium')).toBe(3); // reduced sodium is not a UPF marker
    expect(nova('Peanut butter, smooth style, with salt')).toBe(3);
    expect(nova('Peanut butter, with added sugar')).toBe(4);
    expect(nova('Gari (pickled ginger in sweet vinegar)')).toBe(4);
    expect(nova('Gomazu (sesame vinegar dressing)')).toBe(3);
    expect(nova('Maple syrup')).toBe(2);
    expect(nova('Common salt')).toBe(2);
  });

  it('classifies confectionery and industrial condiments as ultra-processed (4)', () => {
    expect(nova('Chocolate, dark, 70% cacao')).toBe(4); // 88 % of plain 70–85 % dark labels carry lecithin or vanillin
    expect(nova('Cheese, cheddar')).toBe(3); // plain retail cheddar is mostly sold uncoloured
    expect(nova('Cheese, cheddar, reduced fat')).toBe(4);
    expect(nova('Candies, milk chocolate')).toBe(4);
    expect(nova('Ketchup, tomato')).toBe(4);
    expect(nova('Catsup')).toBe(4);
    expect(nova('Cheese, imitation')).toBe(4); // ultra-processed wins over the "cheese" NOVA-3 marker
  });

  it('keeps cocoa powder lower (chocolate marker is word-bounded)', () => {
    expect(nova('Cocoa, dry powder, unsweetened')).toBe(1);
  });

  it('splits chocolate by sweetened vs unsweetened — pure cocoa mass stays low, a sweetened tablet is a NOVA-4 confection', () => {
    expect(nova('Baking chocolate, unsweetened, squares')).toBe(1); // pure cocoa mass, culinary
    expect(nova('Baking chocolate, unsweetened, liquid')).toBe(1);
    expect(nova('Baking chocolate, mexican, squares')).toBe(4); // sugar-laden formulated tablet
  });

  it("does not promote confectioners' sugar (bounded confection marker) — it stays a NOVA-2 culinary sugar", () => {
    expect(nova('Sugars, confectioners, powdered')).toBe(2);
    expect(nova('Confectionery, hard candy')).toBe(4); // real confection still 4
  });
});
