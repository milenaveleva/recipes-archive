import { describe, it, expect, beforeAll } from 'vitest';
import type { FoodRecord } from '../../core/match';
import foodsData from '../../data/usda-foods.json';
import {
  primeFoods,
  buildRow,
  buildDraft,
  computeNutrition,
  splitCsv,
  minutesToIso,
  isoToMinutes,
  clampServings,
  safeUrl,
  linesToRows,
  reparseRows,
  selectedConfidence,
  formFromRecipe,
  rowsFromIngredients,
  splitMethodBody,
  initialGrams,
  selectMatch,
  rowsToScored,
  rowsToResolved,
  validateRows,
  validateMethod,
  normalizeRows,
  withInferredPrep,
  EMPTY_FORM,
} from './addLib';
import { validateRecipe } from '../../core/validate';
import { NATIONAL_TABLE_CREDITS } from '../../core/recipeScore';
import { toRecipeMarkdown } from '../../core/markdown';
import { parse as parseYaml } from 'yaml';
import type { CollectionEntry } from 'astro:content';
import type { MetricAmount, ParsedLine } from '../../core/types';

// The browser fetches the food dataset lazily; in Node prime the cache directly.
beforeAll(() => primeFoods(foodsData as FoodRecord[]));

describe('buildRow', () => {
  it('parses, matches, and weighs a mass-measured ingredient', () => {
    const row = buildRow('200 g red lentils');
    expect(row.parsed.item).toBe('red lentils');
    expect(row.grams).toBe(200);
    expect(row.selectedFdcId).toBe(174284); // pre-selected USDA "Lentils, pink or red, raw"
  });

  it('weighs a count-unit ingredient from the matched food portion', () => {
    const row = buildRow('2 cloves garlic, minced');
    expect(row.selectedFdcId).toBe(169230);
    expect(row.grams).toBe(6); // 3 g per clove × 2
  });

  it('matches a mass ingredient with a multi-word name', () => {
    const row = buildRow('8 ounces blue crab');
    expect(row.selectedFdcId).toBe(174204); // "Crustaceans, crab, blue, raw"
    expect(row.grams).toBeCloseTo(226.8, 1);
  });

  it('uses a descriptive note to disambiguate the match (flour → all-purpose)', () => {
    const row = buildRow('1/3 cup flour (all-purpose)');
    expect(row.parsed.item).toBe('flour');
    expect(row.parsed.note).toBe('all-purpose');
    // bare "flour" ranks specialty flours first; the note steers it to all-purpose.
    const desc = (foodsData as FoodRecord[]).find((f) => f.fdcId === row.selectedFdcId)?.description ?? '';
    expect(desc.toLowerCase()).toContain('all-purpose');
  });

  it('matches the curated "seafood mix" custom food and weighs it by mass', () => {
    const row = buildRow('650g seafood mix');
    expect(row.selectedFdcId).toBe(9000001); // src/data/custom-foods.json
    expect(row.grams).toBe(650);
  });

  it('weighs an unquantified "pinch" of a spice via its density', () => {
    const row = buildRow('Pinch white pepper');
    expect(row.parsed.item).toBe('white pepper');
    expect(row.parsed.quantity).toBe(1); // unquantified unit defaults to 1
    expect(row.grams).not.toBeNull();
    expect(row.grams).toBeGreaterThan(0);
    expect(row.grams).toBeLessThan(1); // a pinch is tiny
  });

  it('weighs a volume of peanut butter via its density', () => {
    const row = buildRow('2 tbsp peanut butter');
    const desc = (foodsData as FoodRecord[]).find((f) => f.fdcId === row.selectedFdcId)?.description ?? '';
    expect(desc.toLowerCase()).toContain('peanut butter');
    expect(row.grams).toBeCloseTo(32, 0); // ~16 g/tbsp
  });
});

describe('initialGrams (household measures and the density table, no guessing)', () => {
  const parsed = (over: Partial<ParsedLine>): ParsedLine => ({
    raw: '', quantity: 1, quantity2: null, unit: null, unitId: null, item: 'x', isGroupHeader: false, ...over,
  });
  const food = (portions: { label: string; grams: number }[]) =>
    ({ fdcId: 1, description: 'x', portions } as unknown as FoodRecord);
  const volEst: MetricAmount = { grams: null, milliliters: 29.6, dimension: 'volume' };
  const noEst: MetricAmount = { grams: null, milliliters: null, dimension: null };

  it('takes grams directly from a mass estimate', () => {
    expect(initialGrams({ grams: 200, milliliters: null, dimension: 'mass' }, parsed({ unit: 'g' }), null)).toBe(200);
  });

  it('normalises a non-1 volume portion and matches across label forms', () => {
    // "2 tablespoon" = 30 g → 15 g per tbsp × 1
    expect(
      initialGrams(volEst, parsed({ quantity: 1, unit: 'tbsp', unitId: 'tablespoon' }), food([{ label: '2 tablespoon', grams: 30 }])),
    ).toBe(15);
    // canonicalises both sides: a "teaspoon" ingredient matches a "1 tsp" label
    expect(
      initialGrams(volEst, parsed({ quantity: 2, unit: 'tsp', unitId: 'teaspoon' }), food([{ label: '1 tsp', grams: 5 }])),
    ).toBe(10);
  });

  it('weighs a volume line on a food with no density of its own from the density table', () => {
    // Light rice miso (MEXT, no household measure) → USDA SR Miso 172442, 1 cup = 275 g.
    const miso = { fdcId: 81017044, description: 'Miso, rice, light (shiro)' } as unknown as FoodRecord;
    const tbsp: MetricAmount = { grams: null, milliliters: 14.7868, dimension: 'volume' };
    expect(initialGrams(tbsp, parsed({ raw: '1 tbsp white miso', unit: 'tbsp', unitId: 'tablespoon' }), miso)).toBeCloseTo((14.7868 * 275) / 236.588, 1);
  });

  it('returns null for a volume unit with no matching portion (manual entry, no guess)', () => {
    expect(
      initialGrams(volEst, parsed({ quantity: 1, unit: 'cup', unitId: 'cup' }), food([{ label: '1 slice', grams: 30 }])),
    ).toBeNull();
  });

  it('uses the first count-style portion for count units, skipping volume/mass ones', () => {
    expect(
      initialGrams(noEst, parsed({ quantity: 1, unit: 'egg', item: 'egg' }), food([{ label: '1 large', grams: 50 }])),
    ).toBe(50);
    // skips the leading cup portion and uses the count portion deeper in the list
    expect(
      initialGrams(
        noEst,
        parsed({ quantity: 2, unit: 'egg', item: 'egg' }),
        food([{ label: '1 cup', grams: 240 }, { label: '1 large', grams: 50 }]),
      ),
    ).toBe(100);
  });

  it('never weighs a count unit from a volume/mass portion (no dimension mismatch)', () => {
    expect(
      initialGrams(noEst, parsed({ quantity: 2, unit: 'can', item: 'tomatoes' }), food([{ label: '1 cup', grams: 240 }])),
    ).toBeNull();
  });

  it('matches a volume portion despite a trailing descriptor or parenthetical', () => {
    expect(
      initialGrams(volEst, parsed({ quantity: 1, unit: 'cup', unitId: 'cup' }), food([{ label: '1 cup, chopped', grams: 120 }])),
    ).toBe(120);
    expect(
      initialGrams(volEst, parsed({ quantity: 1, unit: 'cup', unitId: 'cup' }), food([{ label: '1 cup (8 fl oz)', grams: 236 }])),
    ).toBe(236);
  });

  const foodWithDensity = (
    per100g: { cup: number; flOz: number; tsp: number; tbsp: number },
    portions: { label: string; grams: number }[] = [],
  ) => ({ fdcId: 1, description: 'x', portions, per100g } as unknown as FoodRecord);

  it('weighs a volume unit from the burnt-in density when no exact portion matches', () => {
    // maple syrup: 100 g ≈ 5 tbsp / 15 tsp (~1.353 g/ml); no tsp portion listed.
    const maple = foodWithDensity({ cup: 0.3125, flOz: 2.5, tsp: 15, tbsp: 5 }, [{ label: '1 tbsp', grams: 20 }]);
    const tsp2: MetricAmount = { grams: null, milliliters: 9.85784, dimension: 'volume' };
    expect(initialGrams(tsp2, parsed({ quantity: 2, unit: 'tsp', unitId: 'teaspoon' }), maple)).toBeCloseTo(13.3, 1);
    // …but an exact USDA-measured portion still wins over the derived density.
    const tbsp1: MetricAmount = { grams: null, milliliters: 14.7868, dimension: 'volume' };
    expect(initialGrams(tbsp1, parsed({ quantity: 1, unit: 'tbsp', unitId: 'tablespoon' }), maple)).toBe(20);
  });

  it('derives a volume weight from density even with no volume portion present', () => {
    // ginger: ~0.406 g/ml; 1 tbsp → ~6 g, weighed purely from the density.
    const ginger = foodWithDensity({ cup: 1.042, flOz: 8.333, tsp: 50, tbsp: 16.67 });
    const tbsp1: MetricAmount = { grams: null, milliliters: 14.7868, dimension: 'volume' };
    expect(initialGrams(tbsp1, parsed({ quantity: 1, unit: 'tbsp', unitId: 'tablespoon' }), ginger)).toBeCloseTo(6, 1);
  });
});

describe('selectMatch (re-derives weight when the match changes)', () => {
  it('replaces a stale weight with one recomputed from the new match', () => {
    // The bug: changing the match left grams untouched. A stale 999 must be
    // recomputed from quantity + unit + the chosen food, not carried over.
    const row = { ...buildRow('200 g red lentils'), grams: 999 };
    const patch = selectMatch(row, 174284);
    expect(patch.selectedFdcId).toBe(174284);
    expect(patch.grams).toBe(200);
  });

  it('keeps absolute grams for a mass-unit ingredient across a match change', () => {
    const row = buildRow('200 g red lentils');
    const patch = selectMatch(row, 169230); // switch to garlic — mass is food-independent
    expect(patch.selectedFdcId).toBe(169230);
    expect(patch.grams).toBe(200);
  });

  it('clears the weight to null when the match is removed', () => {
    const row = buildRow('2 cloves garlic, minced'); // 6 g from the clove portion
    expect(row.grams).toBe(6);
    const patch = selectMatch(row, null);
    expect(patch.selectedFdcId).toBeNull();
    expect(patch.grams).toBeNull(); // no food → no count-portion weight to derive
  });
});

describe('selectMatch re-suggests cooking for the new food', () => {
  it('re-runs the suggestion when the author has not set the method', () => {
    const row = buildRow('200 g red lentils');
    expect(row.cooking).toBe('boiled');
    expect(selectMatch(row, 169230).cooking).toBe('raw'); // garlic — not a dry staple
  });

  it('keeps a method the author set', () => {
    const row = { ...buildRow('200 g red lentils'), cooking: 'steamed' as const, userSetCooking: true };
    expect(selectMatch(row, 169230).cooking).toBeUndefined();
  });

  it('treats a stored method as author-set when editing', () => {
    const [row] = rowsFromIngredients([{ raw: '200 g red lentils', fdcId: 172420, grams: 200, cooking: 'raw' }]);
    expect(row.userSetCooking).toBe(true);
    expect(selectMatch(row, 174284).cooking).toBeUndefined();
  });
});

describe('buildDraft → markdown', () => {
  it('assembles a draft with computed macros and serialises it', () => {
    const form = { ...EMPTY_FORM, title: 'Test Dahl', servings: 2, prepMin: 10, lists: 'weeknight, batch' };
    const rows = [buildRow('200 g red lentils'), buildRow('100 g spinach')];
    const macro = computeNutrition(rows, form.servings);
    const draft = buildDraft(form, rows, macro, '2026-06-19');

    expect(draft.title).toBe('Test Dahl');
    expect(draft.lists).toEqual(['weeknight', 'batch']);
    expect(draft.prepTime).toBe('PT10M');
    expect(draft.ingredients).toHaveLength(2);
    expect(draft.nutrition?.perServing?.energyKcal).toBeGreaterThan(0);

    expect(toRecipeMarkdown(draft)).toContain('title: Test Dahl');
  });

  it('computes the glycemic, Nutri-Score and inflammation block from the matches', () => {
    const form = { ...EMPTY_FORM, title: 'Scored Dahl', servings: 2 };
    const rows = [buildRow('200 g lentils'), buildRow('100 g spinach')];
    const macro = computeNutrition(rows, form.servings);
    const draft = buildDraft(form, rows, macro, '2026-06-19');

    expect(draft.nutrition?.glycemic?.gi).toBe(16); // only lentils carry a GI: Atkinson 2021 boiled-lentil mean
    expect(draft.nutrition?.glycemic?.giBand).toBe('low');
    expect(draft.nutrition?.nutriScore?.grade).toMatch(/^[A-E]$/);
    expect(typeof draft.nutrition?.nutriScore?.points).toBe('number');
    expect(draft.nutrition?.inflammation?.band).toContain('anti'); // fibre-rich lentils + spinach
    expect(draft.nutrition?.inflammation?.method).toBe('fii v11');
    expect(Object.keys(draft.nutrition?.inflammation ?? {})).not.toContain('ageAdjustment');
    expect(draft.nutrition?.dataSources).toContain('Nutri-Score 2023');

    // The score block round-trips into the serialized markdown.
    expect(toRecipeMarkdown(draft)).toContain('nutriScore:');
  });

  it('omits the nutrition block when nothing is matched', () => {
    const rows = [buildRow('1 pinch of zzznope')];
    const macro = computeNutrition(rows, 4);
    const draft = buildDraft({ ...EMPTY_FORM, title: 'X' }, rows, macro, '2026-06-19');
    expect(draft.nutrition).toBeUndefined();
  });

  it('credits the national table a contributing ingredient draws on', () => {
    const rows = [buildRow('30 g mirin')];
    expect(rows[0].selectedFdcId).toBe(88433061); // the TW-FDA mirin record, with AFCD values lent
    const draft = buildDraft({ ...EMPTY_FORM, title: 'Mirin test', servings: 2 }, rows, computeNutrition(rows, 2), '2026-06-27');
    expect(draft.nutrition?.dataSources).toContain(NATIONAL_TABLE_CREDITS['TW-FDA']);
    expect(draft.nutrition?.dataSources).toContain(NATIONAL_TABLE_CREDITS['AU-AFCD']);
  });

  it('omits every national table when no contributing ingredient draws on one', () => {
    const rows = [buildRow('200 g lentils')];
    expect(rows[0].selectedFdcId).toBe(172420); // Lentils, raw: USDA values only
    const draft = buildDraft({ ...EMPTY_FORM, title: 'Lentils', servings: 2 }, rows, computeNutrition(rows, 2), '2026-06-27');
    const national = new Set(Object.values(NATIONAL_TABLE_CREDITS));
    expect((draft.nutrition?.dataSources ?? []).filter((s) => national.has(s))).toEqual([]);
  });

  it('credits each national table used, once, in a stable order', () => {
    const rows = [buildRow('200 g gnocchi'), buildRow('30 g mirin'), buildRow('400 g gnocchi')];
    expect(rows[0].selectedFdcId).toBe(94197661); // the DE-BLS gnocchi record
    const draft = buildDraft({ ...EMPTY_FORM, title: 'Gnocchi test', servings: 2 }, rows, computeNutrition(rows, 2), '2026-11-13');
    const national = new Set(Object.values(NATIONAL_TABLE_CREDITS));
    expect((draft.nutrition?.dataSources ?? []).filter((s) => national.has(s))).toEqual([
      NATIONAL_TABLE_CREDITS['AU-AFCD'],
      NATIONAL_TABLE_CREDITS['DE-BLS'],
      NATIONAL_TABLE_CREDITS['TW-FDA'],
    ]);
  });

  it('does not credit a national table for an excluded ingredient', () => {
    const rows = [{ ...buildRow('200 g gnocchi'), excludeFromNutrition: true }, buildRow('200 g lentils')];
    const draft = buildDraft({ ...EMPTY_FORM, title: 'Excluded', servings: 2 }, rows, computeNutrition(rows, 2), '2026-11-13');
    expect(draft.nutrition?.dataSources ?? []).not.toContain(NATIONAL_TABLE_CREDITS['DE-BLS']);
  });
});

describe('buildDraft dates (edit)', () => {
  it('keeps the original createdAt while stamping updatedAt and computedAt on an edit', () => {
    const rows = [buildRow('200 g red lentils')];
    const macro = computeNutrition(rows, 2);
    const draft = buildDraft({ ...EMPTY_FORM, title: 'X', servings: 2 }, rows, macro, '2026-01-01', {
      computedAt: '2026-06-20',
      updatedAt: '2026-06-20',
    });
    expect(draft.createdAt).toBe('2026-01-01');
    expect(draft.updatedAt).toBe('2026-06-20');
    expect(draft.nutrition?.computedAt).toBe('2026-06-20');
    // updatedAt round-trips quoted (z.coerce.date would otherwise see a bare scalar).
    expect(toRecipeMarkdown(draft)).toContain('updatedAt: "2026-06-20"');
  });

  it('leaves updatedAt unset for a fresh recipe', () => {
    const rows = [buildRow('200 g red lentils')];
    const draft = buildDraft({ ...EMPTY_FORM, title: 'X' }, rows, computeNutrition(rows, 4), '2026-06-20');
    expect(draft.updatedAt).toBeUndefined();
    expect(toRecipeMarkdown(draft)).not.toContain('updatedAt:');
  });
});

describe('edit round-trip keeps proxyOk and the source kcal', () => {
  it('keeps a stored eatenFraction and scores only the eaten share', () => {
    const stored = [{ raw: '80 g salt', item: 'salt', fdcId: 94402918, grams: 80, eatenFraction: 0.3 }];
    const rows = rowsFromIngredients(stored);
    expect(rows[0].eatenFraction).toBe(0.3);
    const whole = rowsFromIngredients([{ ...stored[0], eatenFraction: undefined }]);
    expect(computeNutrition(rows, 1).perServing.sodium_mg).toBeCloseTo(computeNutrition(whole, 1).perServing.sodium_mg! * 0.3, 0);
    const draft = buildDraft({ ...EMPTY_FORM, title: 'R' }, rows, computeNutrition(rows, 1), '2026-06-20');
    expect(toRecipeMarkdown(draft)).toMatch(/eatenFraction: 0.3/);
  });

  it('keeps eatenFraction on a row the house-rule fixes rewrite', () => {
    const rows = linesToRows('60 ml olive oil, for frying');
    rows[0] = { ...rows[0], eatenFraction: 0.3 };
    const fixed = normalizeRows(rows, { ...EMPTY_FORM, title: 'Fried fish', servings: 2, course: 'Main Course' });
    expect(fixed.rows[0]).toMatchObject({ raw: '4 tbsp olive oil, for frying', grams: 54, eatenFraction: 0.3 });
  });

  it('weighs an oat-milk line given in ml', () => {
    const row = buildRow('250 ml oat milk, unsweetened');
    Object.assign(row, selectMatch(row, 9000103));
    expect(row.grams).toBeCloseTo(257.5, 0);
  });

  it('re-emits a stored proxyOk while the reviewed match stays selected', () => {
    // leeks (169246) as a reviewed stand-in for ramsons
    const stored = [{ raw: '100 g ramsons', item: 'ramsons', fdcId: 169246, grams: 100, proxyOk: true }];
    const rows = rowsFromIngredients(stored);
    expect(rows[0].proxyFdcId).toBe(169246);
    const draft = buildDraft({ ...EMPTY_FORM, title: 'R' }, rows, computeNutrition(rows, 4), '2026-06-20');
    expect(draft.ingredients[0].proxyOk).toBe(true);
    expect(toRecipeMarkdown(draft)).toMatch(/proxyOk: true/);
    // The approval covers that one match: choosing another food drops it.
    const moved = [{ ...rows[0], ...selectMatch(rows[0], 169230) }];
    const redrafted = buildDraft({ ...EMPTY_FORM, title: 'R' }, moved, computeNutrition(moved, 4), '2026-06-20');
    expect(redrafted.ingredients[0].proxyOk).toBeUndefined();
    // A line never marked stays unmarked.
    const [plain] = rowsFromIngredients([{ raw: '100 g leeks', fdcId: 169246, grams: 100 }]);
    expect(plain.proxyFdcId).toBeNull();
  });

  it('keeps source.kcalPerServing through formFromRecipe → buildDraft → markdown', () => {
    const form = formFromRecipe(
      { title: 'Bowl', source: { name: 'kifli.hu', url: 'https://ex.com/r', kcalPerServing: 485 } },
      [],
    );
    expect(form.sourceKcalPerServing).toBe(485);
    const draft = buildDraft(form, [], computeNutrition([], 4), '2026-06-20');
    expect(draft.source).toEqual({ name: 'kifli.hu', url: 'https://ex.com/r', kcalPerServing: 485 });
    expect(toRecipeMarkdown(draft)).toMatch(/source:\n  name: kifli.hu\n  url: https:\/\/ex.com\/r\n  kcalPerServing: 485\n/);
    // No source fields at all → no source block.
    expect(buildDraft({ ...EMPTY_FORM, title: 'X' }, [], computeNutrition([], 4), '2026-06-20').source).toBeUndefined();
  });
});

describe('editing round-trip (formFromRecipe / rowsFromIngredients)', () => {
  it('re-seeds the form fields from stored frontmatter', () => {
    const form = formFromRecipe(
      {
        title: 'Lentil Dahl',
        description: 'cosy',
        servings: 3,
        prepTime: 'PT15M',
        cookTime: 'PT30M',
        cuisine: 'Indian',
        course: 'Main',
        category: 'Mains',
        lists: ['weeknight'],
        imageUrl: 'https://ex.com/x.jpg',
        source: { name: 'Blog', url: 'https://ex.com/r' },
        nutriCategory: 'beverage',
      },
      ['Rinse the lentils.', 'Simmer until soft.'],
    );
    expect(form.title).toBe('Lentil Dahl');
    expect(form.prepMin).toBe(15);
    expect(form.cookMin).toBe(30);
    expect(form.lists).toBe('weeknight');
    expect(form.nutriCategory).toBe('beverage');
    expect(form.sourceName).toBe('Blog');
    expect(form.instructions).toBe('Rinse the lentils.\nSimmer until soft.');
  });

  it('restores each ingredient row’s confirmed match, weight and exclusion', () => {
    const rows = rowsFromIngredients([
      { raw: '200 g red lentils', fdcId: 172420, grams: 200, matchConfidence: 'high', excludeFromNutrition: false },
      { raw: '1 cup water', fdcId: null, grams: 240, excludeFromNutrition: true },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0].selectedFdcId).toBe(172420);
    expect(rows[0].grams).toBe(200);
    expect(rows[1].selectedFdcId).toBeNull();
    expect(rows[1].excludeFromNutrition).toBe(true);
  });

  it('keeps a stored match selectable even when search would not surface it', () => {
    // garlic 169230 is not a plausible search hit for "mystery powder".
    const [row] = rowsFromIngredients([
      { raw: '10 g mystery powder', fdcId: 169230, grams: 10, matchConfidence: 'low' },
    ]);
    expect(row.selectedFdcId).toBe(169230);
    expect(row.candidates.some((c) => c.food.fdcId === 169230)).toBe(true);
    expect(selectedConfidence(row)).toBe('low');
  });

  it('a draft → stored → draft round-trip preserves the match and metric weight', () => {
    const original = [buildRow('2 cloves garlic, minced')];
    const draft = buildDraft({ ...EMPTY_FORM, title: 'G', servings: 2 }, original, computeNutrition(original, 2), '2026-06-20');
    const restored = rowsFromIngredients(draft.ingredients);
    expect(restored[0].selectedFdcId).toBe(169230);
    expect(restored[0].grams).toBe(6);
  });

  it('a stored line with every schema field survives load and save unchanged', () => {
    // `satisfies Required<…>` makes tsc fail when the schema gains a field this line does not set.
    const stored = {
      raw: '200 g chickpeas, dry',
      group: 'For the stew',
      quantity: 200,
      quantity2: 250,
      unit: 'g',
      item: 'chickpeas',
      note: 'dry',
      grams: 200,
      milliliters: 240,
      fdcId: 173756,
      matchConfidence: 'high',
      excludeFromNutrition: true,
      eatenFraction: 0.5,
      cooking: 'boiled',
      proxyOk: true,
      starchForm: 'mashed',
      prep: 'blended',
      liquid: 'drained',
      canned: true,
      infused: true,
      yieldLine: true,
    } satisfies Required<CollectionEntry<'recipes'>['data']['ingredients'][number]>;
    // Load: the /recipe-data JSON projection; save: the draft serialized to markdown.
    const loaded = JSON.parse(JSON.stringify({ ...stored }));
    const rows = rowsFromIngredients([loaded]);
    const form = { ...EMPTY_FORM, title: 'Round trip', servings: 2, course: 'Main Course' };
    const md = toRecipeMarkdown(buildDraft(form, rows, computeNutrition(rows, 2), '2026-12-27'));
    const saved = parseYaml(md.split('---')[1]).ingredients;
    expect(saved).toEqual([stored]);
  });

  it('restores stored structured fields instead of re-parsing the raw line', () => {
    // Author hand-converted "1 tbsp" → 14 g; a fresh parse would revert it.
    const [row] = rowsFromIngredients([
      { raw: '1 tbsp coconut oil', quantity: 14, unit: 'g', item: 'coconut oil', grams: 14, fdcId: null },
    ]);
    expect(row.parsed.quantity).toBe(14);
    expect(row.parsed.unit).toBe('g');
    expect(row.grams).toBe(14);
  });

  it('leaves the Nutri-Score category automatic when the recipe sets no override', () => {
    expect(formFromRecipe({ title: 'Diet Cola' }, []).nutriCategory).toBe('');
  });
});

describe('splitMethodBody', () => {
  it('keeps numbered steps verbatim and preserves trailing notes', () => {
    const body = '## Method\n\n1. **Sear** the chicken.\n2. Rest 5 min.\n\n## Notes\n\n- Use thighs.\n- Serve hot.';
    const { steps, before, after } = splitMethodBody(body);
    expect(steps).toEqual(['**Sear** the chicken.', 'Rest 5 min.']);
    expect(before).toBe('');
    expect(after).toBe('## Notes\n\n- Use thighs.\n- Serve hot.');
  });

  it('returns empty before/after for a pure numbered method', () => {
    const { steps, before, after } = splitMethodBody('## Method\n\n1. Mix.\n2. Bake.');
    expect(steps).toEqual(['Mix.', 'Bake.']);
    expect(before).toBe('');
    expect(after).toBe('');
  });

  it('keeps intro prose before the method (no reordering)', () => {
    const { steps, before, after } = splitMethodBody('A family favourite.\n\n1. Step one.\n2. Step two.');
    expect(before).toBe('A family favourite.');
    expect(steps).toEqual(['Step one.', 'Step two.']);
    expect(after).toBe('');
  });

  it('does not promote a numbered line inside a later section to a step', () => {
    const body = '## Method\n\n1. Cook.\n\n## Notes\n\n1. This numbered note is NOT a step.';
    const { steps, after } = splitMethodBody(body);
    expect(steps).toEqual(['Cook.']);
    expect(after).toBe('## Notes\n\n1. This numbered note is NOT a step.');
  });

  it('keeps a prose-only body intact when there is no numbered method', () => {
    const { steps, before, after } = splitMethodBody('Just simmer everything until done.');
    expect(steps).toEqual([]);
    expect(before).toBe('Just simmer everything until done.');
    expect(after).toBe('');
  });
});

describe('edit preserves the category override + surrounding body through serialization', () => {
  it('persists the nutriCategory override and keeps intro + notes in order', () => {
    const rows = [buildRow('200 g red lentils')];
    const draft = buildDraft(
      {
        ...EMPTY_FORM,
        title: 'Diet Drink',
        servings: 1,
        nutriCategory: 'beverage',
        instructions: 'Stir and chill.',
      },
      rows,
      computeNutrition(rows, 1),
      '2026-06-20',
    );
    draft.bodyBefore = 'An intro line.';
    draft.bodyAfter = '## Notes\n\n- Shake well.';
    const md = toRecipeMarkdown(draft);
    expect(md).toContain('nutriCategory: beverage');
    expect(md).toContain('category: beverage');
    // Order preserved: intro → method → notes.
    const body = md.split('---').slice(2).join('---');
    expect(body.indexOf('An intro line.')).toBeLessThan(body.indexOf('## Method'));
    expect(body.indexOf('## Method')).toBeLessThan(body.indexOf('## Notes'));
    expect(md.trimEnd().endsWith('- Shake well.')).toBe(true);
  });

  it('derives the category from the course when no override is set', () => {
    const rows = [buildRow('200 g red lentils')];
    const draft = buildDraft({ ...EMPTY_FORM, title: 'Lentil drink', course: 'Drink', servings: 2 }, rows, computeNutrition(rows, 2), '2026-06-20');
    expect(draft.nutriCategory).toBeUndefined();
    expect(draft.nutrition?.nutriScore?.category).toBe('beverage');
  });
});

describe('value sanitizers', () => {
  it('clampServings yields a positive integer', () => {
    expect(clampServings(4)).toBe(4);
    expect(clampServings(0)).toBe(1);
    expect(clampServings(-3)).toBe(1);
    expect(clampServings(2.5)).toBe(3); // rounded, never a float in frontmatter
    expect(clampServings(Number.NaN)).toBe(1);
  });

  it('safeUrl accepts only absolute http(s), resolving relatives against a base', () => {
    expect(safeUrl('https://ex.com/a')).toBe('https://ex.com/a');
    expect(safeUrl('/img.jpg', 'https://ex.com/r')).toBe('https://ex.com/img.jpg');
    expect(safeUrl('relative.jpg')).toBeUndefined();
    expect(safeUrl('ftp://ex.com')).toBeUndefined();
    expect(safeUrl('')).toBeUndefined();
  });

  it('buildDraft sanitises servings, urls and negative grams to schema-valid values', () => {
    const rows = linesToRows('100 g spinach');
    rows[0].grams = -5; // user typo
    const draft = buildDraft(
      { ...EMPTY_FORM, title: 'X', servings: 2.5, imageUrl: '/x.jpg', sourceUrl: 'https://ex.com/r' },
      rows,
      computeNutrition(rows, 2.5),
      '2026-06-19',
    );
    expect(Number.isInteger(draft.servings) && draft.servings >= 1).toBe(true);
    expect(draft.imageUrl).toBe('https://ex.com/x.jpg'); // resolved against source
    expect(draft.source?.url).toBe('https://ex.com/r');
    expect(draft.ingredients[0].grams).toBeNull(); // negative dropped
  });
});

describe('reparseRows', () => {
  it('preserves per-row edits for unchanged lines', () => {
    const text = '8 ounces chicken breast\n100 g spinach';
    let rows = linesToRows(text);
    rows = rows.map((r) => (r.raw.startsWith('8') ? { ...r, grams: 999, selectedFdcId: null } : r));
    const reparsed = reparseRows(text, rows);
    const chicken = reparsed.find((r) => r.raw.startsWith('8'))!;
    expect(chicken.grams).toBe(999);
    expect(chicken.selectedFdcId).toBeNull();
  });
  it('builds fresh rows for newly added lines', () => {
    const reparsed = reparseRows('100 g spinach\n200 g red lentils', linesToRows('100 g spinach'));
    expect(reparsed).toHaveLength(2);
  });
});

describe('selectedConfidence', () => {
  it('is none when unmatched', () => {
    const row = buildRow('1 pinch of magic');
    expect(selectedConfidence({ ...row, selectedFdcId: null })).toBe('none');
  });
});

describe('helpers', () => {
  it('splitCsv trims and drops empties', () => {
    expect(splitCsv('a, b ,,c')).toEqual(['a', 'b', 'c']);
  });
  it('converts minutes ⇄ ISO duration, rolling minutes into hours', () => {
    expect(minutesToIso(90)).toBe('PT1H30M');
    expect(minutesToIso(30)).toBe('PT30M');
    expect(minutesToIso(60)).toBe('PT1H');
    expect(minutesToIso(119.7)).toBe('PT2H'); // rounds, no 'PT1H60M'
    expect(minutesToIso(0.3)).toBeUndefined(); // never the empty 'PT'
    expect(minutesToIso(0)).toBeUndefined();
    expect(minutesToIso(null)).toBeUndefined();
    expect(isoToMinutes('PT1H30M')).toBe(90);
    expect(isoToMinutes('P1DT30M')).toBe(1470); // days included
    expect(isoToMinutes(undefined)).toBeNull();
  });
});

describe('cooking method plumbing', () => {
  it('suggests boiled for a dry staple and raw otherwise', () => {
    expect(buildRow('200 g red lentils').cooking).toBe('boiled');
    expect(buildRow('2 cloves garlic, minced').cooking).toBe('raw');
  });

  it('restores a stored method, defaults an absent one to raw, and round-trips through the draft', () => {
    const rows = rowsFromIngredients([
      { raw: '200 g red lentils', fdcId: 172420, grams: 200, matchConfidence: 'high', cooking: 'boiled' },
      { raw: '2 cloves garlic, minced', fdcId: 169230, grams: 6, matchConfidence: 'high' },
    ]);
    expect(rows.map((r) => r.cooking)).toEqual(['boiled', 'raw']);
    const draft = buildDraft({ ...EMPTY_FORM, title: 'D', servings: 2 }, rows, computeNutrition(rows, 2), '2026-06-20');
    expect(draft.ingredients.map((i) => i.cooking)).toEqual(['boiled', 'raw']);
    expect(rowsFromIngredients(draft.ingredients).map((r) => r.cooking)).toEqual(['boiled', 'raw']);
  });

  it('scores the cooked mass: boiled dry lentils weigh in at the Bognár yield', () => {
    const [row] = rowsFromIngredients([
      { raw: '200 g red lentils', fdcId: 172420, grams: 200, matchConfidence: 'high', cooking: 'boiled' },
    ]);
    expect(rowsToScored([row])[0].grams).toBeCloseTo(200 * 2.73, 5); // Bognár 2002 Table 20 lentils
    expect(rowsToResolved([row])[0].grams).toBeCloseTo(200 * 2.73, 5);
    expect(rowsToScored([{ ...row, cooking: 'raw' }])[0].grams).toBe(200);
  });
});

describe('validateRows (the /add live validation gate)', () => {
  it('matches a full validation of the committed draft while reusing the island\'s macros', () => {
    const rows = linesToRows('800 g beef mince\n400 g carrots\n200 g onion\n1 T olive oil');
    const form = { ...EMPTY_FORM, title: 'Stew', servings: 4, course: 'Main Course', sourceKcalPerServing: 150 };
    const resolved = rowsToResolved(rows);
    const macro = computeNutrition(rows, form.servings, resolved);
    const live = validateRows(rows, form, resolved, macro);
    const draft = buildDraft(form, rows, macro, '2026-06-20');
    const foodById = new Map((foodsData as FoodRecord[]).filter((f) => f.fdcId != null).map((f) => [f.fdcId as number, f]));
    expect(live).toEqual(validateRecipe(draft, foodById));
    expect(live.warnings.map((w) => w.code)).toContain('SOURCE_KCAL'); // the source kcal reaches the gate
  });

  it('reads the precomputed macro instead of recomputing it', () => {
    const rows = linesToRows('800 g beef mince\n400 g carrots\n200 g onion');
    const resolved = rowsToResolved(rows);
    const fake = { ...computeNutrition(rows, 4, resolved), perServing: { energyKcal: 9000 } } as ReturnType<typeof computeNutrition>;
    const r = validateRows(rows, { title: '', servings: 4, course: 'Main Course', sourceKcalPerServing: null }, resolved, fake);
    expect(r.errors.map((e) => e.code)).toContain('KCAL_PER_SERVING');
  });

  it('judges a low-FODMAP source as normalizeRows does, so the sugar it keeps is not flagged', () => {
    const f = { title: 'Brown sugar cookies', servings: 4, course: 'Dessert', sourceKcalPerServing: null, sourceName: 'FODMAP Everyday', sourceUrl: 'https://www.fodmapeveryday.com/recipes/cookies/' };
    const rows = normalizeRows(linesToRows('100 g brown sugar\n200 g oat flour'), { ...EMPTY_FORM, ...f }).rows;
    const resolved = rowsToResolved(rows);
    const r = validateRows(rows, f, resolved, computeNutrition(rows, 4, resolved));
    expect(r.errors.filter((e) => e.code === 'FORBIDDEN_INGREDIENT')).toEqual([]);
  });

  it('gates the Nutri-Score category picked in the form', () => {
    const rows = linesToRows('400 g carrots\n200 g onion');
    const resolved = rowsToResolved(rows);
    const macro = computeNutrition(rows, 4, resolved);
    const fields = { title: 'Carrot stew', servings: 4, course: 'Main Course', sourceKcalPerServing: null };
    expect(validateRows(rows, { ...fields, nutriCategory: 'beverage' }, resolved, macro).errors.map((e) => e.code)).toContain('NUTRI_CATEGORY');
    expect(validateRows(rows, { ...fields, nutriCategory: '' }, resolved, macro).errors.map((e) => e.code)).not.toContain('NUTRI_CATEGORY');
  });
});

describe('normalizeRows (house-rule auto-fixes on /add import, paste and manual entry)', () => {
  const form = (extra: Partial<typeof EMPTY_FORM> = {}) => ({ ...EMPTY_FORM, title: 'Pasta with greens', servings: 4, course: 'Main Course', ...extra });
  const gate = (rows: ReturnType<typeof linesToRows>, f: typeof EMPTY_FORM) => {
    const resolved = rowsToResolved(rows);
    return validateRows(rows, f, resolved, computeNutrition(rows, f.servings, resolved));
  };
  const houseErrors = (rows: ReturnType<typeof linesToRows>, f: typeof EMPTY_FORM) =>
    gate(rows, f).errors.filter((e) => /FORBIDDEN|NOT_DRY|PORTION|DRINK/.test(e.code)).map((e) => e.code);

  it('swaps forbidden ingredients, rewrites wording and pins the house foods; the gate is then clean', () => {
    const f = form({ instructions: 'Melt the butter.\nAdd the wine and simmer.' });
    const rows = linesToRows('40 g butter\n250 ml whole milk\n100 ml dry white wine\n1 handful parsley\n400 g whole-wheat penne, dry\n240 g canned chickpeas (≈ 82 g uncooked)');
    expect(houseErrors(rows, f).length).toBeGreaterThan(0);
    const fixed = normalizeRows(rows, f);
    expect(fixed.rows.map((r) => r.raw)).toEqual([
      '2 tbsp extra virgin olive oil',
      '250 ml oat milk, unsweetened',
      '100 ml vegetable broth',
      '1 tbsp lemon juice',
      '10 g parsley',
      '320 g whole-wheat penne, dry',
      '82 g chickpeas, dry',
    ]);
    expect(fixed.rows[0].selectedFdcId).toBe(92008112); // the extra virgin olive oil record
    expect(fixed.rows[0].grams).toBe(27);
    expect(fixed.rows[1].selectedFdcId).toBe(9000103); // the unfortified house oat milk
    expect(fixed.rows[6]).toMatchObject({ selectedFdcId: 173756, grams: 82, cooking: 'boiled' });
    expect(fixed.instructions.split('\n')).toEqual([
      expect.stringMatching(/^Soak the chickpeas/),
      'Heat the olive oil.',
      'Add the broth and simmer.',
    ]);
    expect(fixed.changes.length).toBeGreaterThanOrEqual(7);
    expect(houseErrors(fixed.rows, { ...f, instructions: fixed.instructions })).toEqual([]);
  });

  it('keeps an untouched row as the same object (review edits survive) and is idempotent', () => {
    const rows = linesToRows('320 g whole-wheat penne, dry\n2 cloves garlic');
    rows[1] = { ...rows[1], grams: 9, userSetCooking: true, cooking: 'fried' };
    const fixed = normalizeRows(rows, form());
    expect(fixed.changes).toEqual([]);
    expect(fixed.rows[0]).toBe(rows[0]);
    expect(fixed.rows[1]).toBe(rows[1]);
    const once = normalizeRows(linesToRows('800 g eggs\n30 g olive oil'), form());
    expect(once.rows.map((r) => r.raw)).toEqual(['16 eggs', '2 tbsp olive oil']);
    expect(normalizeRows(once.rows, form({ instructions: once.instructions })).changes).toEqual([]);
  });

  it('counts the water in a drink and brews the tea', () => {
    const f = form({ title: 'Iced tea', course: 'Drink', servings: 2, instructions: 'Steep, then strain over the ice.' });
    const rows = linesToRows('500 ml water\n4 tea bags\n200 g ice');
    rows[0] = { ...rows[0], excludeFromNutrition: true };
    const fixed = normalizeRows(rows, f);
    expect(fixed.rows.map((r) => [r.raw, r.selectedFdcId, r.excludeFromNutrition])).toEqual([
      ['500 ml black tea, brewed from 4 tea bags', 173227, false],
      ['200 g ice', 174158, false],
    ]);
    expect(houseErrors(fixed.rows, f)).toEqual([]);
  });

  it('never changes the servings', () => {
    const f = form({ servings: 3 });
    const fixed = normalizeRows(linesToRows('400 g whole-wheat spaghetti, dry'), f);
    expect(fixed.rows[0].raw).toBe('240 g whole-wheat spaghetti, dry');
  });
});

describe('validateMethod (house rules on the method and tips)', () => {
  it('flags a meat suggestion and passes fish', () => {
    expect(validateMethod('Top with crisp pancetta.').errors.map((e) => e.code)).toEqual(['MEAT_SUGGESTION']);
    expect(validateMethod('Serve with grilled salmon.').errors).toEqual([]);
  });
});

describe('normalizeRows keeps the method text when no step changed', () => {
  it('returns the instructions untouched (blank lines included)', () => {
    const f = { ...EMPTY_FORM, title: 'Salad', course: 'Salad', servings: 2, instructions: 'Chop.\n\nToss.' };
    const fixed = normalizeRows(linesToRows('1 handful parsley'), f);
    expect(fixed.changes.length).toBeGreaterThan(0);
    expect(fixed.instructions).toBe('Chop.\n\nToss.');
  });
});

describe('matcher traps: a plain line lands on the plain food', () => {
  const cases: [string, number][] = [
    ['2 potatoes', 170026], // not potato flour
    ['3 apples', 171688], // not boiled apples
    ['1 tsp dried thyme', 170938], // not fresh thyme
    ['1 tsp dried basil', 171317],
    ['1 tsp dried oregano', 171328],
    ['2 tbsp sesame seeds', 169412], // not sesame paste
    ['¼ tsp black pepper (optional)', 170931], // not serrano
    ['1 tsp mustard powder', 170929], // ground mustard seed, not mustard greens
    ['1 tsp ground mustard', 170929],
    ['1 tsp ground ginger', 170926], // not ginger root
    ['2 tsp ground coriander', 92006194], // the seed
    ['1 sweet potato', 168482], // not sweet potato leaves
    ['1 cup kidney beans', 173744], // not the bean liquid
    ['117 g black beans, dry', 173734],
    ['1 cup water', 174158], // not water convolvulus
    ['1 cup ice', 174158], // not ice-cream cones
    ['1 cup sparkling water', 174158],
    ['2 tangerines', 169105], // not tangerine juice
    ['4 figs', 81007015], // not stewed dried figs
    ['1 bunch asparagus', 168389], // not boiled
    ['1 jalapeño', 168576], // accent folded
    ['2 portobello mushrooms', 169255],
    ['½ tsp red pepper flakes', 170932],
    ['4 cups mixed greens', 84009788],
    ['1 head butter lettuce', 168429],
    ['600 g cauliflower rice', 169986],
    ['4 whole-grain hot dog buns', 82007262],
    ['45 ml lemon juice, freshly squeezed', 167747], // the weighable record
  ];
  for (const [line, fdcId] of cases) {
    it(line, () => expect(buildRow(line).selectedFdcId).toBe(fdcId));
  }

  it('weighs a note-narrowed juice line', () => {
    expect(buildRow('45 ml lemon juice, freshly squeezed').grams).toBeCloseTo(46.4, 1);
  });
});

describe('withInferredPrep: juiced lines', () => {
  it('marks a fruit line that says it is juiced, in any course', () => {
    const rows = withInferredPrep([buildRow('1 lemon, juiced'), buildRow('200 g spinach')], 'Main Course', 'Toss everything.');
    expect(rows[0].prep).toBe('juiced');
    expect(rows[1].prep).toBeNull();
  });

  it('marks a juicer drink and counts only the juice share in the macros', () => {
    const rows = withInferredPrep([buildRow('500 g celery'), buildRow('300 g apples')], 'Drink', 'Run the celery and apples through a juicer.');
    expect(rows.map((r) => r.prep)).toEqual(['juiced', 'juiced']);
    const whole = computeNutrition([buildRow('500 g celery'), buildRow('300 g apples')], 1);
    const juice = computeNutrition(rows, 1);
    expect(juice.perServing.energyKcal!).toBeLessThan(whole.perServing.energyKcal! * 0.75);
    expect(juice.perServing.fiber_g!).toBeLessThan(whole.perServing.fiber_g! * 0.15);
  });

  it('does not juice a recipe that names a juicer only as an alternative', () => {
    const rows = withInferredPrep([buildRow('480 g peaches')], 'Dessert', 'Blend the peaches until smooth, or press them through a juicer.');
    expect(rows[0].prep).toBe('blended');
  });
});

describe('reparseRows keeps an edited line in its group', () => {
  it('gives a rewritten grouped line the group of the row it replaces', () => {
    const rows = [buildRow('200 g pasta'), { ...buildRow('2 tbsp tahini'), group: 'For the dressing' }, { ...buildRow('1 lemon, juiced'), group: 'For the dressing' }];
    const next = reparseRows('200 g pasta\n3 tbsp tahini\n1 lemon, juiced', rows);
    expect(next.map((r) => r.group)).toEqual([undefined, 'For the dressing', 'For the dressing']);
  });

  it('puts a line added at the end of a group into that group', () => {
    const rows = [{ ...buildRow('2 tbsp tahini'), group: 'For the dressing' }];
    const next = reparseRows('2 tbsp tahini\n1 tsp maple syrup', rows);
    expect(next[1].group).toBe('For the dressing');
  });
});
