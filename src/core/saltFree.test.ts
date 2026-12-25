import { describe, it, expect } from 'vitest';
import { isSaltLine, pepperOfSaltLine, saltFreeStep, SALT_RECORDS, BLACK_PEPPER_ID } from './saltFree';
import usdaFoods from '../data/usda-foods.json';

describe('salt lines', () => {
  it.each([
    ['1 tsp salt', 'salt', 94402918],
    ['sea salt, to taste (optional)', 'sea salt, to taste', 94402918],
    ['1 pinch flaky sea salt', 'flaky sea salt', 94402918],
    ['1 tsp celery salt', 'celery salt', null],
    ['salt and black pepper, to taste', 'salt and black pepper', 94402918],
  ])('drops %s', (raw, item, fdcId) => expect(isSaltLine({ raw, item, fdcId })).toBe(true));

  it.each([
    ['2 tbsp low-sodium soy sauce', 'low-sodium soy sauce', null],
    ['30 g salted peanuts', 'salted peanuts', 88494786],
    ['170 g smooth peanut butter, unsalted', 'smooth peanut butter', 172470],
    ['1 tbsp capers', 'capers', null],
    ['1 tsp baking soda', 'baking soda', null],
    ['2 tbsp dried ground saltbush leaves', 'dried ground saltbush leaves', null],
    ['croutons', 'croutons', 94730274],
    ['½ tsp kala namak black salt (optional)', 'kala namak black salt', 9000159],
    ['1 tsp black salt (kala namak)', 'black salt', 9000159],
  ])('keeps %s', (raw, item, fdcId) => expect(isSaltLine({ raw, item, fdcId })).toBe(false));

  it('keeps black salt in a step while salt leaves it', () => {
    expect(saltFreeStep('Season with salt and black salt (kala namak) to taste.')).toContain('black salt (kala namak)');
    expect(saltFreeStep('Add the potato flakes, turmeric, salt and black salt and stir.')).toBe('Add the potato flakes, turmeric and black salt and stir.');
    expect(saltFreeStep('Stir in the black salt (kala namak) just before serving.')).toBe('Stir in the black salt (kala namak) just before serving.');
  });

  it('keeps the pepper of a combined line', () => {
    expect(pepperOfSaltLine('salt and black pepper, to taste')).toBe('black pepper, to taste');
    expect(pepperOfSaltLine('pinch of sea salt and black pepper')).toBe('pinch of black pepper');
    expect(pepperOfSaltLine('1 tsp salt')).toBeNull();
    expect(pepperOfSaltLine('1 tsp salt and ½ tsp black pepper')).toBe('½ tsp black pepper');
    expect(pepperOfSaltLine('2 tbsp salt and pepper')).toBe('pepper');
    expect(isSaltLine({ raw: '1 tsp salt and ½ tsp black pepper', item: 'salt and ½ tsp black pepper' })).toBe(true);
  });

  it('names only bundled salt records and the house pepper', () => {
    const ids = new Set((usdaFoods as { fdcId: number; description: string }[]).map((f) => f.fdcId));
    for (const id of SALT_RECORDS) expect(ids.has(id), String(id)).toBe(true);
    expect(ids.has(BLACK_PEPPER_ID)).toBe(true);
  });
});

describe('method steps without salt', () => {
  it.each([
    ['Season with salt and pepper.', 'Season with pepper.'],
    ['Season with salt and freshly ground black pepper to taste.', 'Season with freshly ground black pepper to taste.'],
    ['Mix the flour, salt and baking powder in a bowl.', 'Mix the flour and baking powder in a bowl.'],
    ['Whisk the oat flour, baking soda, salt and cinnamon together.', 'Whisk the oat flour, baking soda and cinnamon together.'],
    ['Cook the pasta in plenty of boiling salted water until al dente.', 'Cook the pasta in plenty of boiling water until al dente.'],
    ['Bring a large pot of water to the boil and salt it well. Add the penne.', 'Bring a large pot of water to the boil. Add the penne.'],
    ['When the water boils, salt it, add the pasta and cook for 8 minutes.', 'When the water boils, add the pasta and cook for 8 minutes.'],
    ['Whisk the egg whites with a pinch of salt to stiff peaks.', 'Whisk the egg whites to stiff peaks.'],
    ['Add a pinch of salt to the whites and whisk to stiff peaks.', 'Whisk the whites to stiff peaks.'],
    ['Season with salt and stir well.', 'Stir well.'],
    ['Simmer for 5 minutes. Taste and add more salt if needed.', 'Simmer for 5 minutes.'],
    ['Season with salt, add the mussels and cover.', 'Add the mussels and cover.'],
    ['Add the lemon juice, a pinch of salt and pepper and mix.', 'Add the lemon juice and a pinch of pepper and mix.'],
    ['Taste and adjust with salt or fresh herbs if needed.', 'Taste and adjust with fresh herbs if needed.'],
    ['Put the flour in a bowl, mix in the salt, then add the oil.', 'Put the flour in a bowl, then add the oil.'],
  ])('%s', (step, want) => expect(saltFreeStep(step)).toBe(want));

  it.each(['Season with salt.', 'Salt the fish fillets on both sides.', 'Taste and add salt as needed.'])(
    'drops the step that only salts: %s',
    (step) => expect(saltFreeStep(step)).toBe(''),
  );

  it.each([
    'Top with chopped salted peanuts and berries.',
    'Spread the softened unsalted butter on the bread.',
    'Drizzle with the salted caramel and serve.',
    'Crumble over the salty feta.',
  ])('leaves salty foods and dish names: %s', (step) => expect(saltFreeStep(step)).toBe(step));

  it('leaves a salting it cannot rewrite safely for the author', () => {
    const step = 'Salt the milk in a pot and bring it to the boil.';
    expect(saltFreeStep(step)).toBe(step);
  });
});
