import { describe, it, expect } from 'vitest';
import { juiceIngredient, juiceYield, juicedGrams, DEFAULT_JUICE_YIELD, JUICE_FIBRE_RETENTION } from './juice';
import type { FoodRecord } from './match';

const apple: FoodRecord = { fdcId: 171688, description: 'Apples, raw, with skin', category: 'Fruits and Fruit Juices', n: { fiber_g: 2.4, carbs_g: 13.8, sugar_g: 10.4, energyKcal: 52 } };
const celery: FoodRecord = { fdcId: 169988, description: 'Celery, raw', category: 'Vegetables and Vegetable Products', n: { fiber_g: 1.6, carbs_g: 3, energyKcal: 14 } };
const lemon: FoodRecord = { fdcId: 167746, description: 'Lemons, raw, without peel', category: 'Fruits and Fruit Juices', n: { fiber_g: 2.8 } };
const appleJuice: FoodRecord = { fdcId: 173933, description: 'Apple juice, canned or bottled, unsweetened', category: 'Fruits and Fruit Juices', n: { fiber_g: 0.2 } };
const almonds: FoodRecord = { fdcId: 170567, description: 'Nuts, almonds', category: 'Nut and Seed Products', n: { fiber_g: 12.5 } };

describe('juice share of juiced produce', () => {
  it('takes the cited yield per food, the USDA citrus yield, else the default', () => {
    expect(juiceYield(apple)).toBe(0.67);
    expect(juiceYield(lemon)).toBe(0.571);
    expect(juiceYield(celery)).toBe(DEFAULT_JUICE_YIELD);
  });

  it('scales the mass and keeps only the juice share of the fibre and its energy', () => {
    const j = juiceIngredient(300, apple.n, apple, 'juiced', '300 g apples');
    expect(j.grams).toBeCloseTo(201, 5);
    const removed = 2.4 * (1 - JUICE_FIBRE_RETENTION);
    expect(j.nutrients!.fiber_g).toBeCloseTo(2.4 * JUICE_FIBRE_RETENTION, 5);
    expect(j.nutrients!.sugar_g).toBe(10.4);
    expect(j.nutrients!.carbs_g).toBeCloseTo(13.8 - removed, 5);
    expect(j.nutrients!.energyKcal).toBeCloseTo(52 - removed * 2, 5);
  });

  it('keeps the grams of a line that already measures the juice', () => {
    expect(juicedGrams(250, celery, 'juiced', '250 ml celery juice')).toBe(250);
  });

  it('leaves blended, unprepped, juice-record and non-produce lines alone', () => {
    expect(juiceIngredient(300, apple.n, apple, 'blended').grams).toBe(300);
    expect(juiceIngredient(300, apple.n, apple, null).grams).toBe(300);
    expect(juiceIngredient(300, appleJuice.n, appleJuice, 'juiced').grams).toBe(300);
    expect(juiceIngredient(100, almonds.n, almonds, 'juiced').grams).toBe(100);
  });
});
