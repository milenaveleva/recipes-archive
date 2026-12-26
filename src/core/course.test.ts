import { describe, it, expect } from 'vitest';
import { normalizeCourse } from './course';

describe('normalizeCourse', () => {
  it('normalises case, whitespace, accents and plurals', () => {
    expect(normalizeCourse('Main Course')).toBe('main');
    expect(normalizeCourse('  main   COURSE ')).toBe('main');
    expect(normalizeCourse('Mains')).toBe('main');
    expect(normalizeCourse('Entrée')).toBe('main');
    expect(normalizeCourse('Main dish')).toBe('main');
    expect(normalizeCourse('Side Dishes')).toBe('side');
    expect(normalizeCourse('Desserts')).toBe('dessert');
    expect(normalizeCourse('Soup')).toBe('soup');
    expect(normalizeCourse('Breakfast')).toBe('breakfast');
  });

  it('maps synonyms', () => {
    expect(normalizeCourse('Starter')).toBe('appetizer');
    expect(normalizeCourse('Appetiser')).toBe('appetizer');
    expect(normalizeCourse('Beverage')).toBe('drink');
    expect(normalizeCourse('Brunch')).toBe('breakfast');
    expect(normalizeCourse('Dip')).toBe('sauce');
    expect(normalizeCourse('Bread')).toBe('bread');
    expect(normalizeCourse('Breads')).toBe('bread');
  });

  it('takes the first recognised entry of a list, null for unknown/empty', () => {
    expect(normalizeCourse('Main Course, Side Dish')).toBe('main');
    expect(normalizeCourse('Party food; Snack')).toBe('snack');
    expect(normalizeCourse('Party food')).toBeNull();
    expect(normalizeCourse('')).toBeNull();
    expect(normalizeCourse(undefined)).toBeNull();
    expect(normalizeCourse(null)).toBeNull();
  });
});

describe('normalizeCourse synonyms (shared with the validation gate)', () => {
  it('maps the drink / dessert / soup / appetizer / condiment variants', () => {
    const cases: [string, string][] = [
      ['Mocktail', 'drink'], ['Mocktails', 'drink'], ['Juice', 'drink'], ['Cocktail', 'drink'],
      ['Baking', 'dessert'], ['Cakes', 'dessert'], ['Baked goods', 'dessert'],
      ['Broth', 'soup'], ['Stew', 'soup'],
      ['Mezze', 'appetizer'], ['Antipasti', 'appetizer'], ['Tapas', 'appetizer'],
      ['Jam', 'condiment'], ['Pickles', 'condiment'], ['Chutney', 'condiment'], ['Preserves', 'condiment'],
      ['Entrée', 'main'], ['Dinner', 'main'],
    ];
    for (const [text, key] of cases) expect(normalizeCourse(text), text).toBe(key);
  });
});
