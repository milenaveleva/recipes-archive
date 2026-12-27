import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import {
  checkHouseRules,
  normalizeRecipe,
  normalizeIngredient,
  forbiddenReason,
  isLowFodmapRecipe,
  isKitchenKit,
  meatSuggestions,
  findDuplicateRecipes,
  oliveOilAmount,
  HOUSE_FOODS,
  SAME_FOOD_RECORDS,
  VARIANT_RECORDS,
  UNFORTIFIED_PLANT_MILK,
  STAPLES,
  isPortionGrain,
  isStaple,
  type NormalizableLine,
  type NormalizableRecipe,
} from './houseRules';
import { validateRecipe, type IssueCode, type ValidatableIngredient, type ValidatableRecipe } from './validate';
import { parseIngredientLine, estimateMetric } from './parse';
import type { FoodRecord } from './match';
import usdaFoods from '../data/usda-foods.json';

const foods = usdaFoods as FoodRecord[];
const foodById = new Map(foods.map((f) => [f.fdcId as number, f]));

/** A stored ingredient for a line, as the importers store it (parsed fields + weight + food). */
function stored(line: NormalizableLine): ValidatableIngredient {
  const p = parseIngredientLine(line.raw);
  return {
    raw: line.raw,
    quantity: p.quantity,
    unit: p.unit,
    item: p.item,
    note: p.note,
    grams: line.grams ?? estimateMetric(p).grams ?? 10,
    fdcId: line.fdcId ?? null,
    excludeFromNutrition: line.exclude,
    proxyOk: line.proxyOk,
  };
}

function recipeOf(r: NormalizableRecipe, body = ''): ValidatableRecipe {
  return { title: r.title, course: r.course, servings: r.servings, ingredients: r.ingredients.map(stored), body };
}

const codes = (r: ValidatableRecipe) => checkHouseRules(r, foodById).map((i) => i.code);
const errorCodes = (r: ValidatableRecipe) =>
  checkHouseRules(r, foodById).filter((i) => i.severity === 'error').map((i) => i.code);

/** The gate flags `code` on the recipe, and after normalizeRecipe the code is gone. */
function flagsAndFixes(r: NormalizableRecipe, code: IssueCode, body = '') {
  expect(codes(recipeOf(r, body))).toContain(code);
  const fixed = normalizeRecipe(r, foodById);
  expect(fixed.changes.length).toBeGreaterThan(0);
  expect(codes(recipeOf(fixed.value, body))).not.toContain(code);
  return fixed;
}

const main = (ingredients: NormalizableLine[], extra: Partial<NormalizableRecipe> = {}): NormalizableRecipe => ({
  title: 'Test dish',
  course: 'Main Course',
  servings: 4,
  ingredients,
  steps: [],
  ...extra,
});

describe('house rules: each mistake the owner caught is flagged and auto-fixed', () => {
  it('butter in a stew → extra virgin olive oil at 75 % of the weight, in spoons', () => {
    const fixed = flagsAndFixes(
      main([{ raw: '40 g butter', fdcId: 84001971 }, { raw: '400 g potatoes' }], { steps: ['Melt the butter in a pot.'] }),
      'FORBIDDEN_INGREDIENT',
    );
    const oil = fixed.value.ingredients[0];
    expect(oil.raw).toBe('2 tbsp extra virgin olive oil'); // 30 g oil ≈ 2.2 tbsp → 2 tbsp
    expect(oil.fdcId).toBe(HOUSE_FOODS.extraVirginOliveOil);
    expect(fixed.value.steps).toEqual(['Heat the olive oil in a pot.']);
    expect(fixed.value.ingredients.some((l) => /butter/i.test(l.raw))).toBe(false);
  });

  it('vegan butter → olive oil, and the method drops the qualifier with the butter', () => {
    const fixed = flagsAndFixes(
      main([{ raw: '30 g vegan butter' }, { raw: '400 g potatoes' }], {
        steps: ['Melt the vegan butter in a pot.', 'Brush with the plant-based butter.'],
      }),
      'FORBIDDEN_INGREDIENT',
    );
    expect(fixed.value.ingredients[0].fdcId).toBe(HOUSE_FOODS.extraVirginOliveOil);
    expect(fixed.value.steps).toEqual(['Heat the olive oil in a pot.', 'Brush with the olive oil.']);
  });

  it("cow's milk → unsweetened oat milk at the same volume", () => {
    const fixed = flagsAndFixes(main([{ raw: '250 ml whole milk' }]), 'FORBIDDEN_INGREDIENT');
    expect(fixed.value.ingredients[0]).toMatchObject({ raw: '250 ml oat milk, unsweetened', fdcId: HOUSE_FOODS.oatMilk });
  });

  it('wine → vegetable broth plus lemon juice, and the method follows', () => {
    const fixed = flagsAndFixes(
      main([{ raw: '100 ml dry white wine' }], { steps: ['Deglaze with the wine.'] }),
      'FORBIDDEN_INGREDIENT',
    );
    expect(fixed.value.ingredients.map((l) => l.raw)).toEqual(['100 ml vegetable broth', '1 tbsp lemon juice']);
    expect(fixed.value.steps).toEqual(['Deglaze with the broth.']);
  });

  it('white rice → brown rice', () => {
    const fixed = flagsAndFixes(main([{ raw: '320 g white rice', fdcId: 169756 }]), 'FORBIDDEN_INGREDIENT');
    expect(fixed.value.ingredients[0].raw).toBe('320 g brown rice');
  });

  it('long-grain white rice → long-grain brown rice', () => {
    const fixed = flagsAndFixes(main([{ raw: '320 g long-grain rice, dry', fdcId: 169756 }]), 'FORBIDDEN_INGREDIENT');
    expect(fixed.value.ingredients[0].raw).toMatch(/^320 g long-grain brown rice\b/);
  });

  it('bread is not a portion grain, even when named after its grain', () => {
    expect(isPortionGrain('wholemeal spelt sourdough bread')).toBe(false);
    expect(isPortionGrain('rye bread')).toBe(false);
    expect(isPortionGrain('spelt')).toBe(true);
  });

  it('sugar → honey, by weight', () => {
    const fixed = flagsAndFixes(main([{ raw: '2 tbsp caster sugar' }]), 'FORBIDDEN_INGREDIENT');
    expect(fixed.value.ingredients[0]).toMatchObject({ raw: '1 tbsp honey', fdcId: HOUSE_FOODS.honey });
  });

  it('"1 handful parsley" → grams', () => {
    const fixed = flagsAndFixes(main([{ raw: '1 handful parsley' }]), 'FORBIDDEN_WORDING');
    expect(fixed.value.ingredients[0].raw).toBe('10 g parsley');
  });

  it('"240 g canned chickpeas (≈ 82 g uncooked)" → the dry record with a soaking step', () => {
    const r = main([{ raw: '240 g canned chickpeas (≈ 82 g uncooked)', fdcId: 173756, grams: 82 }]);
    expect(errorCodes(recipeOf(r))).toEqual(expect.arrayContaining(['FORBIDDEN_WORDING', 'NOT_DRY_STAPLE']));
    const fixed = normalizeRecipe(r, foodById);
    expect(fixed.value.ingredients[0]).toMatchObject({ raw: '82 g chickpeas, dry', fdcId: 173756, grams: 82 });
    expect(fixed.value.steps?.[0]).toMatch(/^Soak the chickpeas/);
    expect(errorCodes(recipeOf(fixed.value))).toEqual([]);
  });

  it('a canned staple without a note converts by dry matter from the two records', () => {
    const { value } = normalizeIngredient({ raw: '400 g canned chickpeas, drained and rinsed' }, { foodById });
    // 400 g × (100 − 66.9) / (100 − 11.5) dry matter of canned-drained vs raw chickpeas
    const dry = Math.round((400 * (100 - foodById.get(173801)!.n.water_g!)) / (100 - foodById.get(173756)!.n.water_g!));
    expect(value.raw).toBe(`${dry} g chickpeas, dry`);
  });

  it('marks a canned pulse converted to dry as canned, and a cooked one not', () => {
    expect(normalizeIngredient({ raw: '400 g canned chickpeas, drained and rinsed' }, { foodById }).value.canned).toBe(true);
    expect(normalizeIngredient({ raw: '1 can chickpeas' }, { foodById }).value.canned).toBe(true);
    expect(normalizeIngredient({ raw: '250 g cooked chickpeas' }, { foodById }).value.canned).toBeUndefined();
    expect(normalizeIngredient({ raw: '200 g dried chickpeas' }, { foodById }).value.canned).toBeUndefined();
  });

  it('"(in place of butter)" annotation is removed', () => {
    const fixed = flagsAndFixes(main([{ raw: '2 tbsp extra virgin olive oil (in place of butter)' }]), 'FORBIDDEN_WORDING');
    expect(fixed.value.ingredients[0].raw).toBe('2 tbsp extra virgin olive oil');
  });

  it('a "dried chickpeas" line says "dry" in the note', () => {
    const fixed = flagsAndFixes(main([{ raw: '200 g dried chickpeas', fdcId: 173756 }]), 'FORBIDDEN_WORDING');
    expect(fixed.value.ingredients[0].raw).toBe('200 g chickpeas, dry');
  });

  it('keeps "dried" on product names (dried oregano, dried apricots)', () => {
    const r = main([{ raw: '1 tsp dried oregano' }, { raw: '50 g dried apricots' }]);
    expect(codes(recipeOf(r))).not.toContain('FORBIDDEN_WORDING');
    expect(normalizeRecipe(r, foodById).changes).toEqual([]);
  });

  it('a prosciutto tip is a meat suggestion; fish and shellfish are fine', () => {
    expect(errorCodes(recipeOf(main([{ raw: '1 tbsp capers' }]), '## Tips\n\n- Add a few slices of prosciutto.'))).toContain('MEAT_SUGGESTION');
    expect(meatSuggestions('Serve with grilled salmon. Open the mussels and put the meat in a bowl.')).toEqual([]);
    expect(meatSuggestions('Serve as a side with meat or fish.')).toEqual(['meat']);
    expect(meatSuggestions('Use chicken stock or vegetable broth.')).toEqual([]);
  });

  it('a pasta main at 100 g per serving → 80 g dry per serving, servings unchanged', () => {
    const fixed = flagsAndFixes(main([{ raw: '400 g whole-wheat spaghetti, dry', fdcId: 169738 }]), 'PORTION_80');
    expect(fixed.value.servings).toBe(4);
    expect(fixed.value.ingredients[0]).toMatchObject({ raw: '320 g whole-wheat spaghetti, dry', grams: 320 });
  });

  it('a pasta frittata is exempt from the 80 g rule', () => {
    const r = main([{ raw: '110 g whole-wheat spaghetti, dry, cooked', fdcId: 169738 }], { title: 'Frittata di pasta' });
    expect(codes(recipeOf(r))).not.toContain('PORTION_80');
  });

  it('iced tea with excluded ice and tea bags → water counted, tea as the brewed record', () => {
    const tea: NormalizableRecipe = {
      title: 'Iced tea',
      course: 'Drink',
      servings: 2,
      ingredients: [
        { raw: '500 ml water', fdcId: HOUSE_FOODS.water, exclude: true },
        { raw: '4 tea bags', grams: 8 },
        { raw: '200 g ice', fdcId: HOUSE_FOODS.water, exclude: true },
        { raw: '1 cinnamon stick', grams: 3 },
      ],
      steps: ['Steep the tea bags and cinnamon in the hot water for 5 minutes, then strain.'],
    };
    expect(errorCodes(recipeOf(tea)).filter((c) => c === 'DRINK_WATER')).toHaveLength(3);
    const fixed = normalizeRecipe(tea, foodById);
    expect(fixed.value.ingredients).toEqual([
      expect.objectContaining({ raw: '500 ml black tea, brewed from 4 tea bags', fdcId: HOUSE_FOODS.blackTea, grams: 500, exclude: false }),
      expect.objectContaining({ raw: '200 g ice', fdcId: HOUSE_FOODS.water, exclude: false }),
      expect.objectContaining({ raw: '1 cinnamon stick', exclude: true }),
    ]);
    expect(codes(recipeOf(fixed.value))).not.toContain('DRINK_WATER');
  });

  it('alcohol in a drink is dropped', () => {
    const fixed = normalizeRecipe({ title: 'Spritz', course: 'Drink', servings: 1, ingredients: [{ raw: '100 ml prosecco' }, { raw: '200 ml soda water' }] }, foodById);
    expect(fixed.value.ingredients.map((l) => l.raw)).toEqual(['200 ml soda water']);
  });

  it('800 g eggs → a count', () => {
    const fixed = flagsAndFixes(main([{ raw: '800 g eggs', fdcId: 171287 }]), 'EGG_COUNT');
    expect(fixed.value.ingredients[0]).toMatchObject({ raw: '16 eggs', grams: 800 });
    expect(normalizeIngredient({ raw: '2 large eggs' }).value.raw).toBe('2 eggs');
  });

  it('pins an extra virgin olive oil line to the extra virgin record, a plain one to the generic record', () => {
    expect(normalizeIngredient({ raw: '2 tbsp extra virgin olive oil', fdcId: HOUSE_FOODS.oliveOil }).value.fdcId).toBe(HOUSE_FOODS.extraVirginOliveOil);
    expect(normalizeIngredient({ raw: '2 tbsp extra-virgin olive oil', fdcId: 84006177 }).value.fdcId).toBe(HOUSE_FOODS.extraVirginOliveOil);
    expect(normalizeIngredient({ raw: '2 tbsp olive oil', fdcId: 84006177 }).value.fdcId).toBe(HOUSE_FOODS.oliveOil);
  });

  it('olive oil in grams → tablespoons (13.5 g/tbsp, ½ steps; tsp under ½ tbsp)', () => {
    const fixed = flagsAndFixes(main([{ raw: '30 g extra virgin olive oil', fdcId: 84006177 }]), 'OLIVE_OIL_UNIT');
    expect(fixed.value.ingredients[0]).toMatchObject({ raw: '2 tbsp extra virgin olive oil', grams: 27 });
    expect(oliveOilAmount(5).amount).toBe('1 tsp');
    expect(oliveOilAmount(20).amount).toBe('1½ tbsp');
  });

  it('dairy cream, sour cream, crème fraîche and mayonnaise → the plant-based / yogurt records', () => {
    const fixed = normalizeRecipe(
      main([{ raw: '200 ml heavy cream' }, { raw: '150 g sour cream' }, { raw: '100 ml crème fraîche' }, { raw: '3 tbsp mayonnaise' }]),
      foodById,
    );
    expect(fixed.value.ingredients.map((l) => [l.raw, l.fdcId])).toEqual([
      ['200 ml plant-based cooking cream', HOUSE_FOODS.plantCream],
      ['150 g plant-based sour cream', HOUSE_FOODS.plantSourCream],
      ['100 ml plant-based crème fraîche', HOUSE_FOODS.plantCream],
      ['3 tbsp Greek yogurt', HOUSE_FOODS.greekYogurt],
    ]);
  });
});

describe('forbiddenReason allowlist (the documented exceptions)', () => {
  const ok = [
    'honey', 'Medjool dates', 'ketchup', 'no-added-sugar chocolate sauce', 'mirin', 'sake', 'red wine vinegar',
    'apple cider or white wine vinegar', 'rice vinegar', 'couscous', 'gnocchi', 'vegetable broth', 'chicken stock',
    'buttermilk', 'feta cheese', 'Greek yogurt', 'kefir', 'unsweetened oat milk', 'coconut milk', 'peanut butter',
    'butter beans', 'plant-based cooking cream', 'cream cheese', 'coconut cream', 'whole-wheat spaghetti', 'brown rice',
    'whole-wheat flour', 'chickpea flour', 'whole-wheat panko breadcrumbs', 'salmon', 'shrimp', 'sugar snap peas',
    'lamb\'s lettuce', 'soba noodles', 'rice paper sheets', 'salt, for the pasta water', 'ginger beer',
    '1 medium spaghetti squash',
  ];
  for (const t of ok) it(`allows ${t}`, () => expect(forbiddenReason(t)).toBeNull());

  const bad = [
    'chicken breast', 'prosciutto', 'whole milk', 'butter', 'vegan butter', 'plant-based butter', 'ghee', 'double cream', 'sour cream', 'crème fraîche',
    'mayonnaise', 'dry white wine', 'beer', 'rum', 'hard cider', 'white rice', 'arborio rice', 'spaghetti', 'egg noodles',
    'udon', 'plain flour', 'all-purpose flour', 'breadcrumbs', 'white bread', 'sugar', 'maple syrup', 'agave syrup',
    'erythritol', 'stevia', 'molasses', 'condensed milk', 'jaggery',
  ];
  for (const t of bad) it(`forbids ${t}`, () => expect(forbiddenReason(t)).not.toBeNull());

  it('reads the matched food too (a "rice" line matched to white rice)', () => {
    expect(forbiddenReason('long-grain', foodById.get(169756))).toMatch(/white rice/);
  });
});

describe('findDuplicateRecipes', () => {
  const ings = (pairs: [number, number][]): ValidatableIngredient[] => pairs.map(([fdcId, grams]) => ({ raw: String(fdcId), fdcId, grams }));
  it('pairs near-identical recipes and flags an excluded kifli id', () => {
    const a = { slug: 'a', ingredients: ings([[1, 100], [2, 50], [3, 20], [4, 10]]) };
    const b = { slug: 'b', ingredients: ings([[1, 110], [2, 50], [3, 20], [4, 12]]) };
    const c = { slug: 'c', kifliId: 99, ingredients: ings([[5, 100], [6, 100]]) };
    const found = findDuplicateRecipes([a, b, c], [a, b, c], { 99: 'kept-copy' });
    expect(found.map((f) => f.slug)).toEqual(['a', 'c']);
    expect(found[1].issue.message).toMatch(/kept-copy/);
  });
});

describe('validateRecipe runs the house rules', () => {
  it('reports a cooked staple once, as NOT_DRY_STAPLE (not also STATE_MISMATCH)', () => {
    const r: ValidatableRecipe = {
      title: 'Chickpea stew',
      course: 'Main Course',
      servings: 4,
      ingredients: [{ raw: '240 g cooked chickpeas', quantity: 240, unit: 'g', item: 'cooked chickpeas', grams: 240, fdcId: 173756 }],
    };
    const { errors } = validateRecipe(r, foodById);
    expect(errors.map((e) => e.code)).toContain('NOT_DRY_STAPLE');
    expect(errors.map((e) => e.code)).not.toContain('STATE_MISMATCH');
  });

  it('a normalized line is stable (normalizing twice changes nothing)', () => {
    const once = normalizeRecipe(main([{ raw: '50 g butter' }, { raw: '1 handful basil' }, { raw: '240 g canned chickpeas' }]), foodById);
    expect(normalizeRecipe(once.value, foodById).changes).toEqual([]);
  });
});

describe('review regressions', () => {
  it('converts every legume alternative without throwing', () => {
    for (const raw of [
      '400 g canned black-eyed peas', '300 g cooked mung beans', '250 g cooked split peas', '300 g cooked dal',
      '400 g canned adzuki beans', '400 g canned flageolet beans', '400 g canned great northern beans', '400 g canned navy beans',
    ]) {
      const { value } = normalizeIngredient({ raw }, { foodById });
      expect(value.raw, raw).toMatch(/, dry$/);
    }
    expect(normalizeIngredient({ raw: '250 g cooked split peas' }, { foodById }).value.raw).toMatch(/dry$/);
  });

  it('treats a can or tin unit as canned (flagged and converted)', () => {
    for (const raw of ['1 can chickpeas', '2 tins cannellini beans, rinsed']) {
      const r = main([{ raw }]);
      expect(errorCodes(recipeOf(r)), raw).toContain('NOT_DRY_STAPLE');
      const fixed = normalizeRecipe(r, foodById);
      expect(fixed.value.ingredients[0].raw, raw).toMatch(/^\d+ g (chickpeas|cannellini beans), dry$/);
    }
    // 1 can drains to 240 g of chickpeas
    const dry = Math.round((240 * (100 - foodById.get(173801)!.n.water_g!)) / (100 - foodById.get(173756)!.n.water_g!));
    expect(normalizeIngredient({ raw: '1 can chickpeas' }, { foodById }).value.raw).toBe(`${dry} g chickpeas, dry`);
  });

  it('does not read steaks or cutlets as meat on their own', () => {
    expect(meatSuggestions('Pat the tuna dry. Sear the steaks for 2 minutes a side.')).toEqual([]);
    expect(meatSuggestions('Cut the cauliflower into thick steaks.')).toEqual([]);
    expect(meatSuggestions('Serve with a beef steak.')).toEqual(['beef']);
  });

  it('allows pomegranate / date molasses and (non-alcoholic) apple cider; hard cider is alcohol', () => {
    expect(forbiddenReason('2 tbsp pomegranate molasses')).toBeNull();
    expect(forbiddenReason('1 tbsp date molasses')).toBeNull();
    expect(forbiddenReason('250 ml apple cider')).toBeNull();
    expect(forbiddenReason('250 ml hard cider')).toMatch(/alcohol/);
    expect(normalizeIngredient({ raw: '2 tbsp pomegranate molasses' }).changes).toEqual([]);
  });

  it('leaves another variety unpinned after the dry conversion', () => {
    const conv = (raw: string) => normalizeIngredient({ raw }, { foodById }).value;
    expect(conv('300 g cooked brown rice').fdcId).toBe(169703);
    expect(conv('300 g cooked brown basmati rice')).toMatchObject({ raw: expect.stringMatching(/^\d+ g brown basmati rice, dry$/), fdcId: null });
    expect(conv('300 g cooked wild rice').fdcId).toBe(169726);
    expect(conv('300 g cooked soba noodles').fdcId).toBe(168906);
    expect(conv('300 g cooked whole-wheat udon').fdcId).toBeNull();
    expect(conv('300 g cooked whole-wheat penne').fdcId).toBe(169738);
  });

  it('drops a drink\'s alcohol from the method too', () => {
    const fixed = normalizeRecipe(
      { title: 'Mojito', course: 'Drink', servings: 1, ingredients: [{ raw: '50 ml white rum' }, { raw: '200 ml soda water' }], steps: ['Muddle the mint. Stir in the rum.', 'Top with soda water.'] },
      foodById,
    );
    expect(fixed.value.ingredients.map((l) => l.raw)).toEqual(['200 ml soda water']);
    expect(fixed.value.steps).toEqual(['Muddle the mint.', 'Top with soda water.']);
  });

  it('swaps spirits and beer in the method of a dish, and butter matched by its food', () => {
    const fixed = normalizeRecipe(
      main([{ raw: '50 ml brandy' }, { raw: '30 g fat', fdcId: 84001971 }], { steps: ['Flambé with the brandy.', 'Melt the butter.'] }),
      foodById,
    );
    expect(fixed.value.steps).toEqual(['Flambé with the broth.', 'Heat the olive oil.']);
  });
});

describe('findDuplicateRecipes: removed ids', () => {
  it('says the owner removed the recipe', () => {
    const found = findDuplicateRecipes([{ slug: 'x', kifliId: 7, ingredients: [] }], [], { 7: 'removed: Nutri-Score E (fig-jam)' });
    expect(found[0].issue.message).toBe('kifli id 7 was removed by the owner (Nutri-Score E (fig-jam)) — listed in excluded-ids.json');
  });
});

describe('fresh ginger is stored in grams', () => {
  it('converts a spoon or length of fresh ginger to its grams, and leaves ground ginger in spoons', async () => {
    const { normalizeIngredient, isFreshGinger } = await import('./houseRules');
    expect(normalizeIngredient({ raw: '½ tbsp freshly grated ginger', grams: 3 }).value.raw).toBe('3 g freshly grated ginger');
    expect(normalizeIngredient({ raw: '5 cm fresh ginger', grams: 15 }).value.raw).toBe('15 g fresh ginger');
    expect(isFreshGinger('ground ginger')).toBe(false);
    expect(normalizeIngredient({ raw: '1 tsp ground ginger', grams: 1.7 }).value.raw).toBe('1 tsp ground ginger');
    // A bare "ginger" in spoons is the ground spice; to-taste lines and ginger tea are left alone.
    expect(normalizeIngredient({ raw: '1 tsp ginger', grams: 2 }).value.raw).toBe('1 tsp ginger');
    expect(normalizeIngredient({ raw: 'fresh ginger, to taste', grams: 5 }).value.raw).toBe('fresh ginger, to taste');
    expect(normalizeIngredient({ raw: '1 tbsp ginger tea', grams: 2 }).value.raw).toBe('1 tbsp ginger tea');
  });
});

describe('soy sauce is low-sodium soy sauce', () => {
  it('rewrites soy sauce and tamari to low-sodium soy sauce, keeping the amount', async () => {
    const { normalizeIngredient, HOUSE_FOODS } = await import('./houseRules');
    const a = normalizeIngredient({ raw: '2 tbsp soy sauce', fdcId: 174277, grams: 32 }).value;
    expect(a).toMatchObject({ raw: '2 tbsp low-sodium soy sauce', fdcId: HOUSE_FOODS.lowSodiumSoySauce });
    const b = normalizeIngredient({ raw: '2 tsp tamari (low sodium preferred), for the peanut sauce', fdcId: 174278, grams: 11 }).value;
    expect(b.raw).toBe('2 tsp low-sodium soy sauce, for the peanut sauce');
    expect(normalizeIngredient({ raw: '1 tbsp kecap manis (sweet soy sauce)', grams: 18 }).value.raw).toBe('1 tbsp kecap manis (sweet soy sauce)');
    const again = normalizeIngredient(a).value;
    expect(again.raw).toBe(a.raw);
  });
});

describe('coconut oil is extra virgin olive oil', () => {
  it('swaps coconut oil for the same weight of olive oil in spoons, and the method follows', () => {
    const fixed = flagsAndFixes(
      main([{ raw: '2 tbsp coconut oil, melted', fdcId: 171412, grams: 27.3 }, { raw: '400 g potatoes' }], { steps: ['Melt the coconut oil, then add the melted coconut oil to the coconut flakes.'] }),
      'FORBIDDEN_INGREDIENT',
    );
    expect(fixed.value.ingredients[0]).toMatchObject({ raw: '2 tbsp extra virgin olive oil', fdcId: HOUSE_FOODS.extraVirginOliveOil, grams: 27 });
    expect(fixed.value.steps).toEqual(['Heat the olive oil, then add the olive oil to the coconut flakes.']);
  });
});

describe('coconut milk is reduced-fat coconut milk', () => {
  it('rewrites coconut milk to reduced-fat coconut milk on its record, keeping the amount', async () => {
    const { normalizeIngredient } = await import('./houseRules');
    const a = normalizeIngredient({ raw: '400 ml full-fat coconut milk (canned)', fdcId: 170173, grams: 382 }).value;
    expect(a).toMatchObject({ raw: '400 ml reduced-fat coconut milk', fdcId: HOUSE_FOODS.coconutMilk });
    expect(normalizeIngredient(a).value.raw).toBe(a.raw);
    expect(normalizeIngredient({ raw: '200 ml coconut cream', grams: 200 }).value.raw).toBe('200 ml coconut cream');
    // A coconut yogurt on the coconut-milk record as a proxy stays a yogurt.
    expect(normalizeIngredient({ raw: '150 g coconut yogurt', fdcId: 170173, grams: 150 }).value).toMatchObject({ raw: '150 g coconut yogurt', fdcId: 170173 });
  });

  it('warns about coconut milk that is not the reduced-fat record', () => {
    expect(codes(recipeOf(main([{ raw: '400 ml coconut milk', fdcId: 170173, grams: 382 }])))).toContain('FULL_FAT_COCONUT_MILK');
    expect(codes(recipeOf(main([{ raw: '400 ml reduced-fat coconut milk', fdcId: HOUSE_FOODS.coconutMilk, grams: 400 }])))).not.toContain('FULL_FAT_COCONUT_MILK');
  });
});

describe('plant milks are unfortified', () => {
  it('re-points a fortified plant drink to its unfortified record', async () => {
    const { normalizeIngredient, HOUSE_FOODS } = await import('./houseRules');
    expect(normalizeIngredient({ raw: '250 ml unsweetened almond milk', fdcId: 174832, grams: 250 }).value.fdcId).toBe(HOUSE_FOODS.almondMilk);
    expect(normalizeIngredient({ raw: '200 ml unsweetened oat milk', fdcId: 9000103, grams: 200 }).value.fdcId).toBe(HOUSE_FOODS.oatMilk);    expect(normalizeIngredient({ raw: '200 ml soy milk', fdcId: 9000102, grams: 200 }).value.fdcId).toBe(HOUSE_FOODS.soyMilk);
    // The re-point keeps a reviewed proxy flag: the food is the same, only unfortified.
    expect(normalizeIngredient({ raw: '100 ml plant-based cooking cream', fdcId: 9000102, grams: 100, proxyOk: true }).value.proxyOk).toBe(true);
  });

  it('warns about a plant drink left on a fortified record', async () => {
    const { checkHouseRules } = await import('./houseRules');
    const issues = checkHouseRules({ ingredients: [{ raw: '250 ml almond milk', item: 'almond milk', fdcId: 174832, grams: 250 }] } as never, new Map());
    expect(issues.map((i) => i.code)).toContain('FORTIFIED_PLANT_MILK');
  });
});

describe('generic lines get the record they mean', () => {
  it('re-points a variety, form or namesake the matcher picks', async () => {
    const { normalizeIngredient } = await import('./houseRules');
    const to = (raw: string, fdcId: number) => normalizeIngredient({ raw, fdcId, grams: 100 }).value.fdcId;
    expect(to('1 avocado', 171707)).toBe(171705);
    expect(to('1 Florida avocado', 171707)).toBe(171707);
    expect(to('400 g tomatoes', 321360)).toBe(170457);
    expect(to('200 g grape tomatoes', 321360)).toBe(321360);
    expect(to('1 tbsp rapeseed oil', 171028)).toBe(84006159);
    expect(to('1 tbsp grapeseed oil', 171028)).toBe(171028);
    expect(to('1 tsp dried thyme', 173470)).toBe(170938);
    expect(to('200 g Greek yogurt', 170894)).toBe(171304);
    expect(to('200 g nonfat Greek yogurt', 170894)).toBe(170894);
    expect(to('80 g hemp hearts', 167714)).toBe(170148);
    expect(to('125 g peanut butter', 84001971)).toBe(172470);
    expect(to('170 g smooth peanut butter, unsalted', 174294)).toBe(172470);
    expect(to('5 g dried red chilies', 170053)).toBe(168570);
    expect(to('30 g unsalted roasted peanuts', 88078982)).toBe(172430);
    expect(to('200 g fresh peanuts in shell', 88078982)).toBe(88078982);
    expect(to('50 g yam', 88754614)).toBe(170071);
    expect(to('20 g dried Chinese yam (huai shan)', 88754614)).toBe(88754614);
    expect(to('230 g maize flour', 169698)).toBe(170290);
    expect(to('2 tbsp cornflour', 169698)).toBe(169698);
  });
});

describe('there is no Salad or Breakfast course', () => {
  it('files an imported salad as a main course, so the grain portion rule applies', async () => {
    const { normalizeRecipe } = await import('./houseRules');
    const r = normalizeRecipe({ title: 'Farro salad', course: 'Salad', servings: 4, ingredients: [{ raw: '200 g farro, dry', grams: 200 }], steps: [] });
    expect(r.value.course).toBe('Main Course');
    expect(r.changes.some((c) => /no Salad course/.test(c))).toBe(true);
    const b = normalizeRecipe({ title: 'Porridge', course: 'Breakfast', servings: 2, ingredients: [], steps: [] });
    expect(b.value.course).toBe('Main Course');
  });
});

describe('the house cooks without salt', () => {
  const salty: NormalizableRecipe = {
    title: 'Tomato soup',
    course: 'Soup',
    servings: 4,
    ingredients: [
      { raw: '800 g canned chopped tomatoes', fdcId: 170502 },
      { raw: '1 tsp salt', fdcId: 94402918 },
      { raw: 'salt and black pepper, to taste', fdcId: 94402918 },
    ],
    steps: ['Simmer the tomatoes with a pinch of salt for 20 minutes.', 'Season with salt and pepper.', 'Add salt to taste.'],
  };

  it('flags a salt line and the fix drops it, keeping the pepper', () => {
    const fixed = flagsAndFixes(salty, 'SALT');
    expect(fixed.value.ingredients.map((l) => l.raw)).toEqual(['800 g canned chopped tomatoes', 'black pepper, to taste']);
    expect(fixed.value.ingredients[1].fdcId).toBe(170931);
  });

  it('keeps the pepper of a combined line with its own amount, weighed from that amount', () => {
    const r = normalizeRecipe({ ...salty, ingredients: [{ raw: '1 tsp salt and ½ tsp black pepper', fdcId: 94402918 }] }, foodById);
    expect(r.value.ingredients.map((l) => l.raw)).toEqual(['½ tsp black pepper']);
    expect(r.value.ingredients[0].grams).toBeCloseTo(1.2, 0);
  });

  it('does not hand a shared amount to the pepper', () => {
    const r = normalizeRecipe({ ...salty, ingredients: [{ raw: '2 tbsp salt and pepper', fdcId: 94402918 }] }, foodById);
    expect(r.value.ingredients.map((l) => [l.raw, l.grams])).toEqual([['pepper', 0.5]]);
  });

  it('takes the salt out of the method and drops a salting-only step', () => {
    expect(normalizeRecipe(salty, foodById).value.steps).toEqual(['Simmer the tomatoes for 20 minutes.', 'Season with pepper.']);
  });

  const brined: NormalizableRecipe = {
    title: 'Whole roasted sea bass',
    course: 'Main Course',
    servings: 4,
    ingredients: [
      { raw: '2 whole sea bass' },
      { raw: '140 g salt, for the brine', fdcId: 94402918 },
      { raw: 'salt, to taste', fdcId: 94402918 },
    ],
    steps: [
      'Dissolve 140 g salt in 2 litres of water and leave the fish in it for 3 hours. Season the vegetables with salt.',
      'Season with salt and pepper and serve.',
    ],
  };
  const body = (steps: string[]) => `## Method\n\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n`;

  it('keeps the salt a technique uses: the brine line and sentence stay, the seasoning goes', () => {
    const r = normalizeRecipe(brined, foodById);
    expect(r.value.ingredients.map((l) => l.raw)).toEqual(['2 whole sea bass', '140 g salt, for the brine']);
    expect(r.value.steps).toEqual(['Dissolve 140 g salt in 2 litres of water and leave the fish in it for 3 hours.', 'Season with pepper and serve.']);
  });

  it('passes the gate for a technique salt line and flags a seasoning one beside it', () => {
    const issues = checkHouseRules(recipeOf(brined, body(brined.steps!)), foodById).filter((i) => i.code === 'SALT');
    expect(issues.map((i) => i.ingredientIndex)).toEqual([2]);
    const fixed = normalizeRecipe(brined, foodById).value;
    expect(codes(recipeOf(fixed, body(fixed.steps!)))).not.toContain('SALT');
  });

  it('flags the same line when the method only seasons', () => {
    const plain = { ...brined, steps: ['Season the fish with salt and roast it for 25 minutes.'] };
    expect(checkHouseRules(recipeOf(plain, body(plain.steps)), foodById).filter((i) => i.code === 'SALT')).toHaveLength(2);
  });

  it('cooks a dry staple in unsalted water', () => {
    const r = normalizeRecipe({ title: 'Bowl', course: 'Main Course', servings: 2, ingredients: [{ raw: '300 g cooked brown rice' }] }, foodById);
    expect(r.value.steps!.join(' ')).not.toMatch(/\bsalt/i);
  });
});

describe('kitchen kit is not an ingredient', () => {
  it.each(['sheet baking paper', 'baking parchment', 'cling film', 'plastic wrap', 'aluminium foil', 'kitchen string', 'preserving jar', 'glass jars', '1 piece aluminium foil'])('flags %s', (item) => {
    expect(isKitchenKit(item)).toBe(true);
  });
  it.each(['parchment-baked salmon', 'jarred roasted peppers', 'nori sheets', 'rice paper', 'string beans'])('keeps %s', (item) => {
    expect(isKitchenKit(item)).toBe(false);
  });
});

describe('every record a house rule names is bundled', () => {
  const ids: [string, number][] = [
    ...Object.entries(HOUSE_FOODS).map(([k, id]): [string, number] => [`HOUSE_FOODS.${k}`, id]),
    ...STAPLES.flatMap((s): [string, number][] => [[`${s.name} dry`, s.dryId], ...(s.cookedId != null ? [[`${s.name} cooked`, s.cookedId] as [string, number]] : [])]),
    ...Object.entries(SAME_FOOD_RECORDS).flatMap(([from, to]): [string, number][] => [[`same-food ${from}`, Number(from)], [`same-food → ${to}`, to]]),
    ...Object.entries(VARIANT_RECORDS).flatMap(([from, vs]): [string, number][] => [[`variant ${from}`, Number(from)], ...vs.map((v): [string, number] => [`variant ${from} →`, v.to])]),
    ...Object.entries(UNFORTIFIED_PLANT_MILK).flatMap(([from, to]): [string, number][] => [[`plant milk ${from}`, Number(from)], [`plant milk → ${to}`, to]]),
  ];
  it.each(ids)('%s (%i)', (_, id) => {
    expect(foodById.has(id)).toBe(true);
  });
});

describe('black salt stays', () => {
  it('keeps a kala namak line (an egg-free flavouring)', () => {
    expect(normalizeIngredient({ raw: '1 tsp black salt (kala namak)', fdcId: 9000159, grams: 5 }, { foodById }).value.drop).toBeFalsy();
  });
});

describe('the plain record over a same-name variant', () => {
  it.each([
    ['1 tsp salt', 89035555],
    ['1 tsp salt', 9000159],
  ])('%s on %i is dropped (no added salt)', (raw, from) => {
    expect(normalizeIngredient({ raw, fdcId: from, grams: 10 }, { foodById }).value.drop).toBe(true);
  });
  it.each([
    ['1 cup plain yogurt', 170887, 81013025],
    ['1 cup low-fat plain yogurt', 170886, 170886],
    ['100 g shiitake mushrooms', 168436, 91007034],
    ['2 dried shiitake mushrooms', 168436, 168436],
    ['50 g walnuts', 94413228, 170187],
    ['160 g red quinoa', 86001725, 86001725],
    ['80 g quinoa', 86001725, 81001167],
  ])('%s on %i → %i', (raw, from, to) => {
    expect(normalizeIngredient({ raw, fdcId: from, grams: 10 }, { foodById }).value.fdcId).toBe(to);
  });
});

describe('one record per food', () => {
  it('never chains: a same-food target is not itself swapped', () => {
    for (const to of Object.values(SAME_FOOD_RECORDS)) {
      expect(SAME_FOOD_RECORDS[to], String(to)).toBeUndefined();
      expect(VARIANT_RECORDS[to], String(to)).toBeUndefined();
    }
  });
  it('no recipe line sits on a record that has a same-food twin', () => {
    const used = new Set<number>();
    for (const f of readdirSync('src/content/recipes').filter((x) => x.endsWith('.md'))) {
      for (const m of readFileSync(`src/content/recipes/${f}`, 'utf8').matchAll(/fdcId: (\d+)/g)) used.add(Number(m[1]));
    }
    expect(Object.keys(SAME_FOOD_RECORDS).map(Number).filter((id) => used.has(id))).toEqual([]);
  });
});

describe('import-engine traps', () => {
  it('does not count non-grain noodles toward the 80 g grain portion', () => {
    for (const t of ['kelp noodles', 'zucchini noodles', 'zoodles', 'sweet potato noodles', 'konjac noodles', 'shirataki noodles']) {
      expect(isPortionGrain(t), t).toBe(false);
      expect(isStaple(t), t).toBe(false);
    }
    for (const t of ['rice noodles', 'mung bean noodles', 'glass noodles', 'brown rice noodles', 'soba noodles']) {
      expect(isPortionGrain(t), t).toBe(true);
    }
  });

  it('leaves a main course with kelp noodles at the source amount', () => {
    const r = normalizeRecipe({ title: 'Kelp noodle bowl', course: 'Main Course', servings: 2, ingredients: [{ raw: '340 g kelp noodles', grams: 340 }], steps: [] });
    expect(r.value.ingredients[0].raw).toBe('340 g kelp noodles');
  });

  it('allows hot dog buns and whole-grain noodles of a named grain', () => {
    expect(forbiddenReason('whole-grain hot dog buns')).toBeNull();
    expect(forbiddenReason('millet ramen')).toBeNull();
    expect(forbiddenReason('quinoa spaghetti')).toBeNull();
    expect(forbiddenReason('ramen')).not.toBeNull();
    expect(forbiddenReason('hot dogs')).not.toBeNull();
  });

  it('re-points generic mushrooms on the maitake record to white mushrooms', () => {
    const fix = (raw: string) => normalizeIngredient({ raw, fdcId: 169403, grams: 100 }, { foodById }).value.fdcId;
    expect(fix('100 g mushrooms, sliced')).toBe(169251);
    expect(fix('100 g maitake mushrooms')).toBe(169403);
    expect(fix('100 g wild mushrooms')).toBe(169403);
    expect(fix('100 g cremini mushrooms')).toBe(168434);
  });
});

describe('house rules read the ingredient, not its note or purpose', () => {
  const fix = (raw: string, extra: Partial<NormalizableLine> = {}) => normalizeIngredient({ raw, ...extra }, { course: 'Main Course', foodById }).value;

  it('never swaps on a cream, milk, syrup or caramel named in a note or purpose', () => {
    for (const raw of [
      '40 g dark chocolate (for the cream)',
      '1 tbsp honey, for the chocolate cream',
      '45 g plant-based cooking cream, for the cream',
      '80 ml coconut milk, for the syrup',
      '150 ml water, for the syrup',
      '5½ tbsp olive oil, for the caramel',
      '50 g honey, for the poaching syrup',
      '2 tbsp almonds, for the butter crumble',
    ]) {
      const p = parseIngredientLine(raw);
      expect(forbiddenReason(p.item), raw).toBeNull();
      expect(fix(raw).fdcId ?? null, raw).not.toBe(HOUSE_FOODS.honey);
      expect(fix(raw).fdcId ?? null, raw).not.toBe(HOUSE_FOODS.plantCream);
    }
    expect(fix('40 g dark chocolate (for the cream)').raw).toBe('40 g dark chocolate (for the cream)');
    expect(fix('150 ml water, for the syrup').raw).toBe('150 ml water, for the syrup');
  });

  it('leaves the method alone when no line was swapped', () => {
    const r = normalizeRecipe(main([{ raw: '80 ml coconut milk, for the syrup' }], { title: 'Rice pudding', course: 'Dessert', steps: ['Simmer the syrup until thick.'] }), foodById);
    expect(r.value.steps).toEqual(['Simmer the syrup until thick.']);
  });

  it('allows yogurt and cheese made from milk', () => {
    for (const t of ['plain whole-milk yogurt', 'whole-milk Greek yogurt', "sheep's milk feta", "goat's milk cheese", 'buffalo milk mozzarella', 'whole milk ricotta']) {
      expect(forbiddenReason(t), t).toBeNull();
    }
    expect(forbiddenReason('whole milk')).not.toBeNull();
    expect(fix('200 g plain whole-milk yogurt').raw).toBe('200 g plain whole-milk yogurt');
  });

  it('allows milk breads', () => {
    for (const t of ['whole-wheat milk bread', 'whole-wheat braided milk loaf', 'whole-wheat milk rolls']) expect(forbiddenReason(t), t).toBeNull();
  });

  it('allows fruit butters', () => {
    for (const t of ['plum butter', 'apricot butter', 'pear butter', 'pumpkin butter', 'apple butter']) expect(forbiddenReason(t), t).toBeNull();
    expect(forbiddenReason('butter')).not.toBeNull();
  });

  it('counts caramel as a sweetener only when it is the caramel itself, and passes honey syrups', () => {
    expect(forbiddenReason('caramel sauce')).not.toBeNull();
    expect(forbiddenReason('salted caramel')).not.toBeNull();
    expect(forbiddenReason('caramel-flavoured protein powder')).toBeNull();
    expect(forbiddenReason('caramelised onions')).toBeNull();
    for (const t of ['honey syrup for candying', 'honey caramel', 'honey glaze', 'syrup made with honey']) expect(forbiddenReason(t), t).toBeNull();
    expect(forbiddenReason('maple syrup')).not.toBeNull();
  });

  it('turns vanilla sugar into vanilla extract and drops a dusting sugar', () => {
    expect(fix('1 sachet (8 g) vanilla sugar')).toMatchObject({ raw: '1 tsp vanilla extract', fdcId: HOUSE_FOODS.vanillaExtract });
    expect(fix('20 g vanilla sugar').raw).toBe('2½ tsp vanilla extract');
    const r = normalizeRecipe(
      main([{ raw: '200 g flour, whole-wheat' }, { raw: 'icing sugar, for dusting' }], { title: 'Plum cake', course: 'Dessert', steps: ['Bake for 40 minutes.', 'Dust with icing sugar and serve.'] }),
      foodById,
    );
    expect(r.value.ingredients.map((l) => l.raw)).toEqual(['200 g flour, whole-wheat']);
    expect(r.value.steps).toEqual(['Bake for 40 minutes.', 'Drizzle with a little honey and serve.']);
  });

  it('does not treat starches, corn or rice pasta as refined wheat', () => {
    for (const t of ['potato starch', 'corn starch', 'tapioca starch', 'arrowroot', 'rice starch', 'corn spaghetti', 'corn breadcrumbs', 'gluten-free corn crumbs', 'maize pasta']) {
      expect(forbiddenReason(t), t).toBeNull();
    }
    expect(fix('200 g corn spaghetti').raw).toBe('200 g corn spaghetti');
    expect(fix('50 g corn breadcrumbs').raw).toBe('50 g corn breadcrumbs');
    // A starch line on a noodle record is never rewritten as whole-wheat.
    expect(fix('2 tbsp potato starch', { fdcId: 9000163 }).raw).toBe('2 tbsp potato starch');
  });

  it('keeps a greasing olive-oil line apart from a swapped butter', () => {
    const r = normalizeRecipe(main([{ raw: '1 tsp olive oil, for greasing the tin' }, { raw: '50 g butter' }], { title: 'Apple cake', course: 'Dessert' }), foodById);
    expect(r.value.ingredients.map((l) => l.raw)).toEqual(['1 tsp olive oil, for greasing the tin', '3 tbsp extra virgin olive oil']);
  });

  it('touches only a rice ingredient', () => {
    expect(forbiddenReason('Parmesan', undefined, 'for the risotto')).toBeNull();
    expect(fix('2 tbsp olive oil, for the risotto').raw).toBe('2 tbsp olive oil, for the risotto');
    expect(forbiddenReason('water for cooking the rice')).toBeNull();
    expect(fix('300 ml water for cooking the rice').raw).toBe('300 ml water for cooking the rice');
    expect(isStaple('water for cooking the rice')).toBe(false);
    expect(fix('100 g white rice').raw).toBe('100 g brown rice');
  });
});

describe('auto-fixes keep the line fields', () => {
  it('keeps eatenFraction, cooking, proxyOk and exclude through the olive-oil spoon fix', () => {
    const v = normalizeIngredient({ raw: '60 ml olive oil, for frying', eatenFraction: 0.3, cooking: 'fried', proxyOk: true, exclude: false, fdcId: HOUSE_FOODS.oliveOil }, { foodById }).value;
    expect(v).toMatchObject({ raw: '4 tbsp olive oil, for frying', grams: 54, eatenFraction: 0.3, cooking: 'fried', proxyOk: true, exclude: false });
  });

  it('keeps eatenFraction through a swap and the recipe-level fixes', () => {
    const r = normalizeRecipe(main([{ raw: '100 g butter, for frying', eatenFraction: 0.25, cooking: 'fried' }], { title: 'Fried fish' }), foodById);
    expect(r.value.ingredients[0]).toMatchObject({ fdcId: HOUSE_FOODS.extraVirginOliveOil, eatenFraction: 0.25, cooking: 'fried' });
  });

  it('merges a butter swapped onto olive oil into the existing olive-oil line', () => {
    const r = normalizeRecipe(
      main([{ raw: '2 tbsp olive oil' }, { raw: '1 onion' }, { raw: '20 g butter' }], { title: 'Onion sauce', steps: ['Heat the olive oil and the butter, add the onion.'] }),
      foodById,
    );
    const oils = r.value.ingredients.filter((l) => /olive oil/.test(l.raw));
    expect(oils).toHaveLength(1);
    expect(oils[0].raw).toBe('3 tbsp olive oil');
    expect(r.value.steps).toEqual(['Heat the olive oil, add the onion.']);
  });
});

describe('canned pulses convert by their drained weight', () => {
  const fix = (raw: string) => normalizeIngredient({ raw }, { foodById }).value;
  it('reads a weight under 320 g a can as drained and keeps the name intact', () => {
    const v = fix('510 g canned red kidney beans (2 cans), drained');
    expect(v.raw).toMatch(/^1[89]\d g red kidney beans, dry$/);
    expect(v.grams).toBeGreaterThan(175);
  });
  it('reads a 400 g can as its gross contents (240 g drained)', () => {
    expect(fix('1 can (400 g) chickpeas, drained').grams).toBeGreaterThan(80);
    expect(fix('1 can (400 g) chickpeas, drained').grams).toBeLessThan(95);
    expect(fix('800 g canned chickpeas (2 cans)').grams).toBeLessThan(190);
  });
});

describe('the 80 g grain rule applies when the grain is the base of the dish', () => {
  const recipe = (title: string, ingredients: NormalizableLine[]) => main(ingredients, { title });
  it('scales a grain dish, a grain salad and a lasagne', () => {
    expect(normalizeRecipe(recipe('Beetroot quinoa salad', [{ raw: '150 g quinoa, dry' }, { raw: '400 g beetroot' }]), foodById).value.ingredients[0].raw).toBe('320 g quinoa, dry');
    expect(normalizeRecipe(recipe('Lasagne', [{ raw: '250 g whole-wheat lasagne sheets, dry' }, { raw: '500 g tomatoes' }]), foodById).value.ingredients[0].raw).toBe('320 g whole-wheat lasagne sheets, dry');
    expect(normalizeRecipe(recipe('Mushroom stir-fry', [{ raw: '200 g brown rice, dry' }, { raw: '150 g mushrooms' }]), foodById).value.ingredients[0].raw).toBe('320 g brown rice, dry');
  });
  it('leaves a bake, fritters or a stuffed vegetable at the source amount', () => {
    expect(normalizeRecipe(recipe('Green bean and rice bake', [{ raw: '150 g brown rice, dry' }, { raw: '500 g green beans' }]), foodById).value.ingredients[0].raw).toBe('150 g brown rice, dry');
    expect(normalizeRecipe(recipe('Rice fritters', [{ raw: '150 g brown rice, dry' }]), foodById).value.ingredients[0].raw).toBe('150 g brown rice, dry');
    expect(normalizeRecipe(recipe('Stuffed peppers', [{ raw: '150 g bulgur, dry' }, { raw: '600 g peppers' }]), foodById).value.ingredients[0].raw).toBe('150 g bulgur, dry');
    expect(codes(recipeOf(recipe('Green bean and rice bake', [{ raw: '150 g brown rice, dry', fdcId: HOUSE_FOODS.brownRice }])))).not.toContain('PORTION_80');
  });
  it('counts bulgur, freekeh, farro and couscous as portion grains', () => {
    for (const t of ['bulgur', 'bulgur wheat', 'freekeh', 'farro', 'couscous', 'pearl couscous']) expect(isPortionGrain(t), t).toBe(true);
    expect(normalizeRecipe(recipe('Bulgur with roasted vegetables', [{ raw: '150 g bulgur, dry' }]), foodById).value.ingredients[0].raw).toBe('320 g bulgur, dry');
  });
});

describe('a namesake or wrong form → the record the line means', () => {
  it.each([
    ['32 g spring onion greens, chopped', 170005, 170006],
    ['2 spring onions, white and green parts, sliced', 170005, 170005],
    ['16 g spring onion greens, finely chopped', 82020267, 170006],
    ['54 g leek greens, finely chopped', 88608222, 81006308],
    ['2 green cardamom pods', 93000559, 170919],
    ['150 g fresh pineapple, very finely chopped, with its juice', 89000438, 169124],
    ['60 ml reserved juice from the canned pineapple', 89000438, 89000438],
    ['30 g vanilla protein powder', 81001071, 84007493],
    ['30 g vegan protein powder', 81001071, 81001071],
    ['240 ml plant-based whipping cream', 87000138, 82011214],
    ['135 g natural peanut butter', 172344, 172470],
    ['8 large sea scallops (225 g), patted dry', 88179650, 95236198],
  ])('%s on %i → %i', (raw, from, to) => {
    expect(normalizeIngredient({ raw, fdcId: from, grams: 10 }, { foodById }).value.fdcId).toBe(to);
  });
});

describe('one record per food keeps a distinct form', () => {
  it('keeps pomegranate arils on their own record', () => {
    for (const id of [83140226, 92006845]) {
      expect(SAME_FOOD_RECORDS[id], String(id)).toBeUndefined();
      expect(normalizeIngredient({ raw: '100 g pomegranate arils', fdcId: id, grams: 100 }, { foodById }).value.fdcId).toBe(id);
    }
  });
});

describe('the 80 g grain rule counts a separately cooked side grain', () => {
  it('scales a rice side in its own group, and leaves rice mixed into a soup', () => {
    const curry = normalizeRecipe(
      main([{ raw: '400 g eggplant', group: 'For the curry base' }, { raw: '400 g chickpeas, cooked', group: 'For the curry base' }, { raw: '200 g brown basmati rice, dry', group: 'Side' }], { title: 'Indian eggplant and chickpea curry' }),
      foodById,
    );
    expect(curry.value.ingredients.find((l) => /rice/.test(l.raw))!.raw).toBe('320 g brown basmati rice, dry');
    const soup = normalizeRecipe(main([{ raw: '150 g brown rice, dry' }, { raw: '800 g tomatoes' }], { title: 'Tomato and rice soup' }), foodById);
    expect(soup.value.ingredients[0].raw).toBe('150 g brown rice, dry');
    const cakes = normalizeRecipe(main([{ raw: '300 g shrimp', group: 'For the shrimp cakes' }, { raw: '100 g brown jasmine rice, dry', group: 'For serving and sides' }], { title: 'Thai shrimp cakes', servings: 2 }), foodById);
    expect(cakes.value.ingredients[1].raw).toBe('160 g brown jasmine rice, dry');
  });
});

describe('canned pulses given as N x 400 g cans', () => {
  it('convert to the dry weight at the drained share', () => {
    const v = normalizeIngredient({ raw: '2 x 400 g cans chickpeas, drained' }, { foodById }).value;
    expect(v.raw).toMatch(/^\d+ g chickpeas, dry$/);
    expect(v.grams).toBeGreaterThan(160);
    expect(v.grams).toBeLessThan(190);
  });
});

describe('a butter swapped to olive oil drops the butter-only state words', () => {
  it('keeps only the note words that fit oil', () => {
    expect(normalizeIngredient({ raw: '40 g butter, cold, diced' }, { foodById }).value.raw).toBe('2 tbsp extra virgin olive oil');
    const v = normalizeIngredient({ raw: '40 g butter, for the brown butter' }, { foodById }).value;
    const p = parseIngredientLine(v.raw);
    expect(forbiddenReason(p.item, foodById.get(v.fdcId!), p.note)).toBeNull();
  });
});

describe('sugar becomes honey by weight', () => {
  const fix = (raw: string) => normalizeIngredient({ raw }, { foodById }).value;
  it('uses ¾ of the sugar weight', () => {
    expect(fix('100 g sugar')).toMatchObject({ raw: '75 g honey', grams: 75 });
    const spoon = fix('1 tbsp powdered sugar');
    expect(spoon.raw).toBe('1 tsp honey');
    expect(spoon.grams).toBeLessThan(8);
    expect(fix('2 tbsp maple syrup').raw).toBe('2 tbsp honey');
  });
});

describe('low-FODMAP recipes keep their sugars as written', () => {
  const monash = { source: { name: 'monashfodmap.com', url: 'https://www.monashfodmap.com/recipe/anzac-biscuits/' }, lists: ['Monash FODMAP'] };
  it('defines a low-FODMAP recipe by its source, list, title or source page', () => {
    expect(isLowFodmapRecipe(monash)).toBe(true);
    expect(isLowFodmapRecipe({ source: { name: 'FODMAP Everyday' } })).toBe(true);
    expect(isLowFodmapRecipe({ lists: ['Desiree Nielsen'] })).toBe(true);
    expect(isLowFodmapRecipe({ lists: ['My low-FODMAP dinners'] })).toBe(true);
    expect(isLowFodmapRecipe({ title: 'Low FODMAP Pancakes' })).toBe(true);
    expect(isLowFodmapRecipe({ source: { name: 'x', url: 'https://example.com/vegan-low-fodmap-cookies/' } })).toBe(true);
    expect(isLowFodmapRecipe({ source: { name: 'kifli.hu', url: 'https://www.kifli.hu/sef/1' }, lists: ['Kifli favourites'], title: 'Pancakes' })).toBe(false);
  });
  it('swaps wine for a low-FODMAP broth in a low-FODMAP recipe, and for plain broth elsewhere', () => {
    const low = normalizeRecipe({ ...main([{ raw: '100 ml dry white wine' }]), ...monash }, foodById);
    expect(low.value.ingredients.map((l) => l.raw)).toEqual(['100 ml low-FODMAP vegetable broth', '1 tbsp lemon juice']);
    const plain = normalizeRecipe(main([{ raw: '100 ml dry white wine' }]), foodById);
    expect(plain.value.ingredients[0].raw).toBe('100 ml vegetable broth');
  });
  it('keeps sugar, maple, golden and rice malt syrup and molasses; still swaps agave and polyols', () => {
    for (const raw of ['100 g caster sugar', '2 tbsp pure maple syrup', '2½ tbsp golden syrup', '170 g rice malt syrup', '60 ml molasses', '2 tbsp light brown sugar, firmly packed', '1 tbsp icing sugar, for dusting', '60 ml light corn syrup']) {
      const r = normalizeRecipe(main([{ raw }], { title: 'Biscuits', course: 'Dessert', ...monash }), foodById);
      expect(r.value.ingredients.map((l) => l.raw), raw).toEqual([raw]);
    }
    for (const raw of ['2 tbsp agave syrup', '20 g xylitol']) {
      const r = normalizeRecipe(main([{ raw }], { title: 'Biscuits', course: 'Dessert', ...monash }), foodById);
      expect(r.value.ingredients[0]?.raw ?? '', raw).toMatch(/honey/);
    }
  });
  it('leaves the method sugar as written and passes the gate', () => {
    const r = normalizeRecipe(main([{ raw: '100 g brown sugar' }], { title: 'Biscuits', course: 'Dessert', steps: ['Melt the brown sugar.'], ...monash }), foodById);
    expect(r.value.steps).toEqual(['Melt the brown sugar.']);
    expect(forbiddenReason('caster sugar', undefined, null, { lowFodmap: true })).toBeNull();
    expect(forbiddenReason('caster sugar')).toMatch(/^sweetener/);
    expect(forbiddenReason('agave syrup', undefined, null, { lowFodmap: true })).toMatch(/^sweetener/);
  });
  it('swaps sugar to honey in every other recipe', () => {
    const r = normalizeRecipe(main([{ raw: '100 g sugar' }], { title: 'Sponge', course: 'Dessert' }), foodById);
    expect(r.value.ingredients[0].raw).toBe('75 g honey');
  });
});

describe('meat words in dish and shape names', () => {
  it('does not read goose foot or Lúdláb as meat', () => {
    expect(meatSuggestions('Cut into goose-foot shapes, as the Lúdláb cake is traditionally served. The goose foot pattern is the classic look.')).toEqual([]);
    expect(meatSuggestions('Serve with roast goose.')).toEqual(['goose']);
  });
});

describe('code-review regressions on the house-rule swaps', () => {
  const fix = (raw: string) => normalizeIngredient({ raw }, { foodById }).value;

  it('drops a sugar line only when all of it is for dusting', () => {
    expect(fix('100 g sugar, plus extra for dusting')).toMatchObject({ raw: '75 g honey', fdcId: HOUSE_FOODS.honey, grams: 75 });
    expect(fix('100 g sugar, plus extra for dusting').drop).toBeUndefined();
    expect(fix('icing sugar, for dusting').drop).toBe(true);
    const r = normalizeRecipe(
      main([{ raw: '100 g sugar, plus extra for dusting' }], { title: 'Sponge', course: 'Dessert', steps: ['Dust with icing sugar.'] }),
      foodById,
    );
    expect(r.value.ingredients.map((l) => l.raw)).toEqual(['75 g honey']);
    expect(r.value.steps).toEqual(['Drizzle with a little honey.']);
  });

  it('lets a bake or stuffed-vegetable title win over a grain group that is not a side', () => {
    const bake = normalizeRecipe(main([{ raw: '200 g whole-wheat penne, dry', group: 'Pasta' }, { raw: '300 g spinach', group: 'Sauce' }], { title: 'Spinach pasta bake' }), foodById);
    expect(bake.value.ingredients[0].raw).toBe('200 g whole-wheat penne, dry');
    const peppers = normalizeRecipe(main([{ raw: '150 g brown rice, dry', group: 'For the rice filling' }, { raw: '600 g peppers' }], { title: 'Stuffed peppers' }), foodById);
    expect(peppers.value.ingredients[0].raw).toBe('150 g brown rice, dry');
    expect(codes(recipeOf(main([{ raw: '150 g brown rice, dry', group: 'For the rice filling', fdcId: HOUSE_FOODS.brownRice }, { raw: '600 g peppers' }], { title: 'Stuffed peppers' })))).not.toContain('PORTION_80');
    // A side group still counts under a bake title.
    const side = normalizeRecipe(main([{ raw: '600 g aubergine' }, { raw: '200 g brown rice, dry', group: 'To serve' }], { title: 'Aubergine bake' }), foodById);
    expect(side.value.ingredients[1].raw).toBe('320 g brown rice, dry');
  });

  it('auto-fixes a white rice named only by its variety', () => {
    expect(fix('300 g basmati').raw).toBe('300 g brown basmati rice');
    expect(fix('250 g arborio').raw).toBe('250 g brown arborio rice');
    expect(fix('200 g jasmine').raw).toBe('200 g brown jasmine rice');
    expect(fix('250 g carnaroli').raw).toBe('250 g brown carnaroli rice');
    const p = parseIngredientLine(fix('300 g basmati').raw);
    expect(forbiddenReason(p.item, undefined, p.note)).toBeNull();
  });

  it('reads a note starting with a purpose-like word as descriptive ("organic", "toasted")', () => {
    expect(forbiddenReason('flour', undefined, 'organic whole-wheat')).toBeNull();
    expect(forbiddenReason('pasta', undefined, 'toasted wholegrain')).toBeNull();
    expect(fix('200 g flour, organic whole-wheat').raw).toBe('200 g flour, organic whole-wheat');
    expect(forbiddenReason('flour', undefined, 'for the whole-wheat dough')).not.toBeNull();
  });

  it('keeps a swapped butter apart from an olive-oil line scored differently', () => {
    const r = normalizeRecipe(main([{ raw: '2 tbsp olive oil' }, { raw: '20 g butter', eatenFraction: 0.25, cooking: 'fried' }], { title: 'Fried fish' }), foodById);
    const oils = r.value.ingredients.filter((l) => /olive oil/.test(l.raw));
    expect(oils).toHaveLength(2);
    expect(oils[1]).toMatchObject({ eatenFraction: 0.25, cooking: 'fried' });
    for (const [field, value] of [['cooking', 'boiled'], ['exclude', true], ['proxyOk', true]] as const) {
      const rr = normalizeRecipe(main([{ raw: '2 tbsp olive oil', [field]: value }, { raw: '20 g butter' }], { title: 'Onion sauce' }), foodById);
      expect(rr.value.ingredients.filter((l) => /olive oil/.test(l.raw)), field).toHaveLength(2);
    }
  });

  it('leaves an unmatched wet ingredient out of the heaviest-by-dry-weight test', () => {
    const r = normalizeRecipe(main([{ raw: '500 g spinach' }, { raw: '200 g whole-wheat penne, dry' }], { title: 'Green weeknight dinner' }), foodById);
    expect(r.value.ingredients[1].raw).toBe('320 g whole-wheat penne, dry');
  });

  it('reads a canned-pulse weight marked "drained" as drained, and infers the can count from a standard can', () => {
    const drained = fix('480 g canned chickpeas, drained');
    const plain240 = fix('480 g chickpeas, cooked');
    expect(drained.grams).toBe(plain240.grams);
    expect(fix('800 g canned chickpeas').grams).toBe(fix('480 g chickpeas, cooked').grams);
    expect(fix('480 g canned chickpeas').grams).toBe(plain240.grams);
  });
});

describe('olive oil spoons', () => {
  it('weighs a spoon line the record cannot weigh at the house 13.5 g tablespoon', () => {
    expect(normalizeIngredient({ raw: '28 tbsp extra virgin olive oil', fdcId: 92008112, grams: null }, { foodById }).value.grams).toBe(378);
    expect(normalizeIngredient({ raw: '1 1/2 tbsp extra virgin olive oil', fdcId: 92008112, grams: null }, { foodById }).value.grams).toBe(20.3);
    // A weighed spoon line keeps its grams.
    expect(normalizeIngredient({ raw: '2 tbsp extra virgin olive oil', fdcId: 92008112, grams: 27 }, { foodById }).value.grams).toBe(27);
  });
});

describe('vegetable stock in a low-FODMAP recipe', () => {
  it('keeps the low-FODMAP broth instead of the house cube broth (which holds onion and garlic)', () => {
    const line = { raw: '690 ml vegetable stock', fdcId: 171583, grams: 690 };
    expect(normalizeIngredient(line, { lowFodmap: true }).value.fdcId).toBe(HOUSE_FOODS.lowFodmapVegetableBroth);
    expect(normalizeIngredient(line, {}).value.fdcId).toBe(HOUSE_FOODS.vegetableBroth);
  });

  it('sends a reconstituted-broth record to the low-FODMAP broth in a low-FODMAP recipe', () => {
    expect(normalizeIngredient({ raw: '500 ml vegetable broth', fdcId: 82025948, grams: 500 }, { lowFodmap: true }).value.fdcId).toBe(HOUSE_FOODS.lowFodmapVegetableBroth);
  });
});

describe('low-sodium and salt-free stock', () => {
  it('takes the salt-free house broth or cube when the line asks for a low-sodium or salt-free stock', () => {
    expect(normalizeIngredient({ raw: '960 ml low-sodium vegetable broth', fdcId: 171583, grams: 960 }, {}).value.fdcId).toBe(HOUSE_FOODS.saltFreeVegetableBroth);
    expect(normalizeIngredient({ raw: '720 ml vegetable broth, low sodium', fdcId: 9000188, grams: 720 }, {}).value.fdcId).toBe(HOUSE_FOODS.saltFreeVegetableBroth);
    expect(normalizeIngredient({ raw: '1 low-sodium vegetable bouillon cube', fdcId: 9000187, grams: 11 }, {}).value.fdcId).toBe(HOUSE_FOODS.saltFreeStockCube);
  });

  it('keeps the salted house broth for a plain stock line and the low-FODMAP broth in a low-FODMAP recipe', () => {
    expect(normalizeIngredient({ raw: '960 ml vegetable broth', fdcId: 9000188, grams: 960 }, {}).value.fdcId).toBe(HOUSE_FOODS.vegetableBroth);
    expect(normalizeIngredient({ raw: '960 ml low-sodium vegetable broth', fdcId: 171583, grams: 960 }, { lowFodmap: true }).value.fdcId).toBe(HOUSE_FOODS.lowFodmapVegetableBroth);
  });
});
