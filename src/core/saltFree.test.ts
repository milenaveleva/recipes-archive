import { describe, it, expect } from 'vitest';
import { isSaltLine, pepperOfSaltLine, saltFreeMethod, saltFreeStep, saltLinesToKeep, saltTechnique, SALT_RECORDS, BLACK_PEPPER_ID } from './saltFree';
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

describe('salt that does a job', () => {
  const kinds = (steps: string[], title = '') => saltTechnique(steps, title).map((u) => u.kind);

  it.each([
    ['Put the fish fillets into a brine of 2 litres of water and 120 g salt for 2 hours, then pat dry.', 'brine'],
    ['Place the salmon fillets in a mixture of 60 g salt and 1 litre water for 2 hours.', 'brine'],
    ['Cut the salmon into 4 pieces and soak in a mixture of 2 litres of water and 120 g salt for 1.5 hours.', 'brine'],
    ['Grate the zucchini, salt it lightly and leave for 10 minutes, then squeeze out the excess liquid.', 'draw'],
    ['Lay out the slices, salt them and let rest for 15 minutes to draw out moisture.', 'draw'],
    ['Mix them, salt lightly and pour into a sieve lined with cheesecloth; leave to drain in the fridge.', 'draw'],
    ['Salt them with half the salt and squeeze out as much water as possible.', 'draw'],
    ['Dip the rim of the glass in water, then in sea salt.', 'rim'],
    ['Stir a tablespoon of salt into 100 ml of water and brush the crescents with it.', 'glaze'],
    ['Serve with the hot, salt-crusted new potatoes.', 'crust'],
    ['Toss them with the rice vinegar, a pinch of salt, and set aside to pickle.', 'pickle'],
  ])('%s → %s', (step, kind) => expect(kinds([step])).toEqual([kind]));

  it('reads a rest and its squeeze across two sentences', () => {
    expect(kinds(['Grate the cucumber, salt it lightly and leave for 10 minutes. Then squeeze out the excess moisture.'])).toEqual(['draw']);
    expect(kinds(['Bring the water to the boil and stir in the salt until it dissolves.', 'Lay the tofu in a dish.', 'Pour the hot brine over the tofu.'])).toEqual(['brine']);
  });

  it.each([
    'Season with salt and pepper and leave for 10 minutes for the flavours to come together.',
    'Season with salt and cook until the mushrooms release their juices.',
    'Cook the spaghetti in plenty of salted water (about 4 litres of water and 40 g salt).',
    'Pour boiling water over the noodles, salt, cover and leave for 3 minutes, then drain.',
    "Don't salt the mushrooms at the start, so they don't release their water.",
    'Squeeze out the water thoroughly, put in a small bowl, salt lightly and set aside.',
    'Pour in the pickle brine and the olive oil, season with a little salt and blend.',
    'Whisk the tahini with the freshly squeezed lemon juice and a pinch of salt.',
  ])('seasoning is no technique: %s', (step) => expect(kinds([step])).toEqual([]));

  it('counts a step\'s other non-seasoning salt sentences in its job', () => {
    const steps = ['Mix the cucumber and onion with the salt. Toss well. The salt draws excess water out of the vegetables. Season the dressing with salt and pepper.'];
    expect(saltTechnique(steps).map((u) => u.sentence)).toEqual([0, 2]);
  });

  it('keeps every non-seasoning salt sentence of a salt preservation the title names', () => {
    expect(kinds(['Rub the salmon with the coarse sea salt and the honey.'], 'Beetroot-Cured Gravlax')).toEqual(['preserve']);
    expect(kinds(['Beat the eggs with a pinch of salt.'], 'Kimchi Scrambled Eggs')).toEqual([]);
  });

  it('rewrites a method around its technique sentences', () => {
    expect(
      saltFreeMethod(['Grate the zucchini, salt lightly and leave for 10 minutes, then squeeze out the liquid. Add the eggs, flour, salt and pepper.', 'Season with salt.']),
    ).toEqual(['Grate the zucchini, salt lightly and leave for 10 minutes, then squeeze out the liquid. Add the eggs, flour and pepper.', '']);
  });

  it('keeps the lines a technique uses', () => {
    const steps = ['Dissolve 140 g salt in 2 litres of water and leave the fish in it for 3 hours.'];
    const line = (raw: string) => ({ raw, item: raw.replace(/^[\d\s]+(g|tsp)?\s*/, '').replace(/,.*$/, '') });
    expect([...saltLinesToKeep([line('140 g salt, for the brine'), line('salt, to taste')], steps)]).toEqual([0]);
    expect([...saltLinesToKeep([line('1 tsp salt'), line('salt, to taste')], steps)]).toEqual([0]);
    expect([...saltLinesToKeep([line('2 fish'), line('salt, to taste')], steps)]).toEqual([1]);
    expect([...saltLinesToKeep([line('1 tsp salt')], ['Season the fish with salt.'])]).toEqual([]);
  });
});
