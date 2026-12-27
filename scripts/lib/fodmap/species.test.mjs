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
});
