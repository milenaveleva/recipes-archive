import { describe, it, expect } from 'vitest';
import { classify, isDoughBase } from './build-nutriscore-foods.mjs';

const c = (description, n = { water_g: 80 }) => classify({ description, n });

describe('Nutri-Score food classification', () => {
  it('treats stevia and other authorised sweeteners as non-nutritive sweeteners, polyols not', () => {
    expect(c('Sweetener, stevia, granulated').class).toBe('nns');
    expect(c('Sucralose tablets').class).toBe('nns');
    expect(c('Sweetener, erythritol, granulated').class).toBeUndefined();
    expect(c('Xylitol').class).toBeUndefined();
  });

  it('keeps quark and plant-based cheese out of the cheese class', () => {
    expect(c('Cheese, cheddar').class).toBe('cheese');
    expect(c('Cheese, Quark').class).toBeUndefined();
    expect(c('Plant-based cheese alternative, cashew-based, vegan').class).toBeUndefined();
    expect(c('Cheese, hard, dairy alternative').class).toBeUndefined();
  });

  it('classes nut butters, tahini and coconut milk as nuts and seeds, chestnuts and nut drinks not', () => {
    expect(c('Peanut butter, smooth style, without salt').class).toBe('nut');
    expect(c('Seeds, sesame butter, tahini, from roasted and toasted kernels').class).toBe('nut');
    expect(c('Coconut milk').class).toBe('nut');
    expect(c('Chestnuts, european, roasted').class).toBeUndefined();
    expect(c('Chestnut flour').class).toBeUndefined();
    expect(c('Almond flour').class).toBe('nut');
    expect(c('Milk, almond, unsweetened').class).toBeUndefined();
  });

  it('gives olive, avocado and soybean oil the fats-category FVL credit, other oils not', () => {
    expect(c('Oil, olive, salad or cooking')).toMatchObject({ class: 'oil', oilFvl: 1 });
    expect(c('Oil, avocado')).toMatchObject({ class: 'oil', oilFvl: 1 });
    expect(c('Oil, canola').oilFvl).toBeUndefined();
    expect(c('Sardines, canned in olive oil').class).not.toBe('oil');
  });

  it('decides soy and pulse products per the FAQ', () => {
    expect(c('Tempeh').fvl).toBe(1);
    expect(c('Tofu').fvl).toBeUndefined();
    expect(c('Milk, soy, unsweetened, unfortified').fvl).toBeUndefined();
    expect(c('Miso').fvl).toBeUndefined();
    expect(c('Hummus, commercial').fvl).toBeUndefined();
    expect(c('Lentils, mature seeds, cooked, boiled').fvl).toBe(1);
  });

  it('counts herbs per food: fresh once, dried twice, ground not', () => {
    expect(c('Basil, fresh').fvl).toBe(1);
    expect(c('Spices, oregano, dried', { water_g: 9 }).fvl).toBe(2);
    expect(c('Basil, dried, ground', { water_g: 9 }).fvl).toBeUndefined();
    expect(c('Parsley, fresh').fvl).toBe(1);
  });

  it('counts a 100 % juice, from concentrate or not, but no concentrate or juice drink', () => {
    for (const d of ['Orange juice, from concentrate', 'Orange juice, not from concentrate', 'Orange juice, chilled, includes from concentrate', 'Cranberry juice, not fortified, from concentrate, shelf stable', 'Apple juice, frozen concentrate, unsweetened, diluted with 3 volume water, with added ascorbic acid', 'Pomegranate juice, bottled']) {
      expect(c(d), d).toMatchObject({ fvl: 1, rule: 'fvl:juice' });
    }
    for (const d of ['Orange juice, concentrated', 'Raspberry juice concentrate', 'Apple juice, frozen concentrate, unsweetened, undiluted, with added ascorbic acid', 'Cranberry juice cocktail, from concentrate', 'Pear nectar, from concentrate', 'Tomato juice, with added ingredients, from concentrate, shelf stable']) {
      expect(c(d).fvl, d).toBeUndefined();
    }
  });

  it('reads za\'atar as a seasoning blend, thyme as a herb', () => {
    expect(c('Za\'atar (thyme, sumac and sesame blend)').fvl).toBeUndefined();
    expect(c('Thyme, fresh').fvl).toBe(1);
  });

  it('counts dried and concentrated produce twice, powders and tubers not', () => {
    expect(c('Raisins, golden, seedless', { water_g: 15 }).fvl).toBe(2);
    expect(c('Tomato products, canned, paste, without salt added', { water_g: 74 }).fvl).toBe(2);
    expect(c('Potatoes, flesh and skin, raw').fvl).toBeUndefined();
    expect(c('Beets, powder', { water_g: 5 }).fvl).toBeUndefined();
  });

  it('counts bread-and-butter pickles as cucumber pickles, not as bread or butter', () => {
    const sweet = c('Pickles, cucumber, sweet (includes bread and butter pickles)', { water_g: 79 });
    expect(sweet.fvl).toBe(1);
    expect(sweet.class).toBeUndefined();
    expect(c('Pickles, cucumber, sweet, low sodium (includes bread and butter pickles)', { water_g: 79 }).fvl).toBe(1);
    expect(c('Pickles, cucumber, dill or kosher dill', { water_g: 94 }).fvl).toBe(1);
  });

  it('counts 100 % juice, not nectars, drinks or undiluted concentrate', () => {
    expect(c('Orange juice, raw').fvl).toBe(1);
    expect(c('Apricot nectar, canned').fvl).toBeUndefined();
    expect(c('Cranberry juice cocktail, bottled').fvl).toBeUndefined();
    expect(c('Pineapple juice, concentrated').fvl).toBeUndefined();
  });

  it('leaves dashi, stocks and broths out as water extracts', () => {
    expect(c('Dashi, kombu, simmered').fvl).toBeUndefined();
    expect(c('Soup, vegetable broth, ready to serve').fvl).toBeUndefined();
  });

  it('marks plain water, eggs and fish', () => {
    expect(c('Water, bottled, generic').class).toBe('water');
    expect(c('Egg, whole, raw, fresh').class).toBe('egg');
    expect(c('Fish, salmon, Atlantic, wild, raw').class).toBe('fish');
  });

  it('marks flours, starches and unbaked doughs as dough bases, never whole grains, pasta or tubers', () => {
    const dough = (description) => isDoughBase({ description }, classify({ description, n: {} }));
    expect(dough('Wheat flour, Type 550')).toBe(true);
    expect(dough('Potato starch')).toBe(true);
    expect(dough('Chestnut flour')).toBe(true);
    expect(dough('Pastry, puff, frozen, raw')).toBe(true);
    expect(dough('Pizza dough with yeast, raw')).toBe(true);
    expect(dough('Rice, white, long-grain, raw')).toBe(false);
    expect(dough('Potatoes, flesh and skin, raw')).toBe(false);
    expect(dough('Pasta, white wheat flour & spinach, dry')).toBe(false);
    expect(dough('Oats, rolled')).toBe(false);
    expect(dough('Apple strudel (shortcrust pastry)')).toBe(false);
  });
});
