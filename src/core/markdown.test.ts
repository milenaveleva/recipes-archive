import { describe, it, expect } from 'vitest';
import { parse } from 'yaml';
import { toRecipeMarkdown, recipeFilename, slugifyRecipe, type RecipeDraft } from './markdown';

const draft: RecipeDraft = {
  title: 'Spinach & Lentil Dahl',
  description: 'Cozy: a weeknight dahl.',
  servings: 4,
  prepTime: 'PT10M',
  lists: ['weeknight'],
  ingredients: [
    {
      raw: '1 cup red lentils, rinsed',
      quantity: 1,
      unit: 'cup',
      item: 'red lentils',
      note: 'rinsed',
      grams: 192,
      fdcId: 172420,
      matchConfidence: 'high',
    },
    { raw: 'water', item: 'water', excludeFromNutrition: true },
    { raw: '80 g salt', item: 'salt', grams: 80, eatenFraction: 0.3 },
  ],
  instructions: ['Rinse the lentils.', 'Simmer until soft.'],
  nutrition: {
    perServing: { energyKcal: 310, protein_g: 18 },
    computedAt: '2026-06-19',
    dataSources: ['USDA FoodData Central'],
  },
  createdAt: '2026-06-19',
};

function frontmatter(md: string): Record<string, any> {
  const m = /^---\n([\s\S]*?)\n---/.exec(md);
  if (!m) throw new Error('no frontmatter');
  return parse(m[1]);
}

describe('toRecipeMarkdown', () => {
  const md = toRecipeMarkdown(draft);

  it('keeps the eaten share of a discarded cure', () => {
    expect(frontmatter(md).ingredients[2].eatenFraction).toBe(0.3);
    expect(frontmatter(md).ingredients[1].eatenFraction).toBeUndefined();
  });

  it('wraps frontmatter in --- fences and a method body', () => {
    expect(md.startsWith('---\n')).toBe(true);
    expect(md).toContain('\n---\n');
    expect(md).toContain('## Method');
    expect(md).toContain('1. Rinse the lentils.');
    expect(md).toContain('2. Simmer until soft.');
  });

  it('round-trips through YAML, preserving special characters', () => {
    const fm = frontmatter(md);
    expect(fm.title).toBe('Spinach & Lentil Dahl');
    expect(fm.description).toBe('Cozy: a weeknight dahl.');
    expect(fm.servings).toBe(4);
    expect(fm.lists).toEqual(['weeknight']);
    expect(fm).not.toHaveProperty('tags');
    expect(fm.ingredients).toHaveLength(3);
    expect(fm.nutrition.perServing.energyKcal).toBe(310);
  });

  it('round-trips the dietary-AGE block with its schema fields', () => {
    const dietaryAge = { rating: 5, band: 'moderate' as const, cmlPer100kcal: 0.214, coverage: 0.62, estimatedShare: 0.3, method: 'protein-bound CML per 100 kcal (Scheijen 2016 scale; Linkens 2022 arms)' };
    const fm = frontmatter(toRecipeMarkdown({ ...draft, nutrition: { ...draft.nutrition!, dietaryAge } }));
    expect(fm.nutrition.dietaryAge).toEqual(dietaryAge);
  });

  it('quotes date fields so they round-trip as strings, not YAML timestamps', () => {
    // A bare YYYY-MM-DD is resolved to a Date by the build's frontmatter parser,
    // which fails nutrition.computedAt's string schema — so they must be quoted.
    expect(md).toContain('computedAt: "2026-06-19"');
    expect(md).toContain('createdAt: "2026-06-19"');
  });

  it('only emits excludeFromNutrition when true (schema default is false)', () => {
    const fm = frontmatter(md);
    expect('excludeFromNutrition' in fm.ingredients[0]).toBe(false);
    expect(fm.ingredients[1].excludeFromNutrition).toBe(true);
  });

  it('emits an ingredient cooking method whenever set and round-trips it', () => {
    const cooked = toRecipeMarkdown({
      ...draft,
      ingredients: [{ ...draft.ingredients[0], cooking: 'boiled' }, { ...draft.ingredients[1], cooking: 'raw' }],
    });
    const fm = frontmatter(cooked);
    expect(fm.ingredients[0].cooking).toBe('boiled');
    expect(fm.ingredients[1].cooking).toBe('raw');
    expect('cooking' in frontmatter(md).ingredients[0]).toBe(false); // unset → omitted
  });

  it('emits a local image path when set, and omits it otherwise', () => {
    expect('image' in frontmatter(md)).toBe(false); // base draft has no local image
    const withImage = toRecipeMarkdown({ ...draft, image: './images/spinach-lentil-dahl.jpg' });
    expect(frontmatter(withImage).image).toBe('./images/spinach-lentil-dahl.jpg');
  });

  it('prunes absent optional fields rather than emitting nulls', () => {
    const fm = frontmatter(md);
    expect('cuisine' in fm).toBe(false);
    expect('cookTime' in fm).toBe(false);
    // the water ingredient keeps only its meaningful fields
    expect(Object.keys(fm.ingredients[1]).sort()).toEqual(['excludeFromNutrition', 'item', 'raw']);
  });
});

describe('slugifyRecipe / recipeFilename', () => {
  it('slugifies the title', () => {
    expect(slugifyRecipe('Spinach & Lentil Dahl')).toBe('spinach-lentil-dahl');
    expect(slugifyRecipe('Title', 'custom-slug')).toBe('custom-slug');
  });
  it('builds the content path', () => {
    expect(recipeFilename(draft)).toBe('src/content/recipes/spinach-lentil-dahl.md');
  });
});

describe('canned pulse lines', () => {
  it('emit canned: true only when set', () => {
    const md = toRecipeMarkdown({ ...draft, ingredients: [{ raw: '82 g chickpeas, dry', item: 'chickpeas', grams: 82, fdcId: 173756, cooking: 'boiled', canned: true }, { raw: '50 g lentils, dry', item: 'lentils', grams: 50, cooking: 'boiled' }] });
    const fm = parse(md.split('---')[1]);
    expect(fm.ingredients[0].canned).toBe(true);
    expect('canned' in fm.ingredients[1]).toBe(false);
  });
});
