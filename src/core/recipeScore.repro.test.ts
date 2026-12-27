/// <reference types="vite/client" />
import { describe, it, expect } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { scoreRecipe, storedScoringFields, bioactiveTable, withNutriFoods, type FoodScoring, type PolyphenolTable } from './recipeScore';
import nutriFoodsData from '../data/nutriscore-foods.json';
import type { NutriFoodTable } from './nutriscoreDish';
import type { FoodRecord } from './match';
import usdaFoods from '../data/usda-foods.json';
import foodScoringData from '../data/food-scoring.json';
import polyphenolData from '../data/polyphenols.json';
import betaCaroteneData from '../data/beta-carotene.json';
import fodmapData from '../data/fodmap.json';
import ageData from '../data/dietary-age.json';
import type { AgeTable } from './dietaryAge';
import { storedFodmap, type FodmapTable } from './fodmap';

// Load every recipe's raw markdown at build time (Vite transform — no Node fs), so the
// guard runs identically under Vitest and in the browser test environment.
const RECIPE_FILES = import.meta.glob('../content/recipes/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/**
 * Build-time reproducibility guard: every stored `nutrition` block must recompute
 * EXACTLY from the recipe's stored ingredients + the bundled food data + the current
 * engine. Because the site ships precomputed scores in frontmatter, a drift between a
 * stored block and the live engine (an engine/data/ingredient change without a rescore)
 * would silently mislead — this fails the build until `node scripts/rescore-recipes.mjs`
 * is re-run.
 */
const foods = usdaFoods as FoodRecord[];
const foodById = new Map(foods.map((f) => [f.fdcId as number, f]));
const foodScoring = withNutriFoods(foodScoringData as Record<string, FoodScoring>, nutriFoodsData as unknown as NutriFoodTable);
const polyphenols = bioactiveTable(polyphenolData, betaCaroteneData);

interface Frontmatter {
  servings?: number;
  course?: string;
  title?: string;
  nutriCategory?: 'general' | 'beverage' | 'fat-oil-nut-seed';
  ingredients?: Record<string, unknown>[];
  nutrition?: Record<string, any>;
}

function frontmatter(text: string): Frontmatter | null {
  const m = /^---\n([\s\S]*?)\n---/.exec(text);
  return m ? (parseYaml(m[1]) as Frontmatter) : null;
}

const files = Object.keys(RECIPE_FILES).sort();

describe('recipe nutrition blocks reproduce from the engine', () => {
  it('finds recipe files to check', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  for (const file of files) {
    const data = frontmatter(RECIPE_FILES[file]);
    if (!data?.nutrition) continue;

    it(`${file.split('/').pop()}`, () => {
      const stored = data.nutrition!;
      const { macro, scores } = scoreRecipe(
        (data.ingredients ?? []).map(storedScoringFields),
        { servings: data.servings ?? 4, nutriCategory: data.nutriCategory, course: data.course, title: data.title },
        foodById,
        foodScoring,
        polyphenols,
        fodmapData as unknown as FodmapTable,
        ageData as unknown as AgeTable,
      );

      // FODMAP: every scored recipe carries the block, and it reproduces exactly.
      expect(stored.fodmap, 'nutrition.fodmap').toBeDefined();
      expect(scores.fodmap ? storedFodmap(scores.fodmap) : undefined, 'nutrition.fodmap').toEqual(stored.fodmap);

      // perServing macros
      if (stored.perServing) {
        for (const [k, v] of Object.entries(stored.perServing)) {
          expect(macro.perServing[k as keyof typeof macro.perServing], `perServing.${k}`).toBe(v);
        }
      }
      // glycemic
      if (stored.glycemic) {
        expect(scores.glycemic?.gi).toBe(stored.glycemic.gi);
        expect(scores.glycemic?.gl).toBe(stored.glycemic.gl);
        expect(scores.glycemic?.glBand, 'glycemic.glBand').toBe(stored.glycemic.glBand);
        expect(scores.glycemic?.measuredGiPct).toBe(stored.glycemic.measuredGiPct);
      }
      // Nutri-Score
      if (stored.nutriScore) {
        expect(scores.nutriScore?.grade, 'nutriScore.grade').toBe(stored.nutriScore.grade);
        expect(scores.nutriScore?.points, 'nutriScore.points').toBe(stored.nutriScore.points);
        expect(scores.nutriScore?.category, 'nutriScore.category').toBe(stored.nutriScore.category);
        expect(scores.nutriScore?.coverage, 'nutriScore.coverage').toBe(stored.nutriScore.coverage);
        for (const k of ['withheld', 'nnsPresent', 'isWater', 'isCheese', 'redMeat'] as const) {
          expect(scores.nutriScore?.[k] ?? false, `nutriScore.${k}`).toBe(stored.nutriScore[k] ?? false);
        }
      }
      // inflammation
      if (stored.inflammation) {
        expect(scores.inflammation?.score).toBe(stored.inflammation.score);
        expect(scores.inflammation?.band).toBe(stored.inflammation.band);
        expect(scores.inflammation?.aromaticAdjustment, 'inflammation.aromaticAdjustment').toBe(stored.inflammation.aromaticAdjustment);
      }
      // dietary AGEs: present exactly when a line has a measured CML, and reproduced field for field
      expect(!!stored.dietaryAge, 'dietaryAge present').toBe(!!scores.dietaryAge);
      if (stored.dietaryAge) {
        expect(scores.dietaryAge?.rating, 'dietaryAge.rating').toBe(stored.dietaryAge.rating);
        expect(scores.dietaryAge?.band, 'dietaryAge.band').toBe(stored.dietaryAge.band);
        expect(scores.dietaryAge?.cmlPer100kcal, 'dietaryAge.cmlPer100kcal').toBe(stored.dietaryAge.cmlPer100kcal);
        expect(scores.dietaryAge?.coverage, 'dietaryAge.coverage').toBe(stored.dietaryAge.coverage);
        expect(scores.dietaryAge?.estimatedShare, 'dietaryAge.estimatedShare').toBe(stored.dietaryAge.estimatedShare);
        expect(scores.dietaryAge?.method, 'dietaryAge.method').toBe(stored.dietaryAge.method);
      }
      // balance (NRF9.3)
      if (stored.balance) {
        expect(scores.balance?.score).toBe(stored.balance.score);
        expect(scores.balance?.nrf).toBe(stored.balance.nrf);
        expect(scores.balance?.underReported, 'balance.underReported').toEqual(stored.balance.underReported);
      }
      // processing (NOVA)
      if (stored.processing) {
        expect(scores.processing?.minimallyProcessedPct).toBe(stored.processing.minimallyProcessedPct);
        expect(scores.processing?.ultraProcessedPct).toBe(stored.processing.ultraProcessedPct);
        expect(scores.processing?.band).toBe(stored.processing.band);
        expect(scores.processing?.containsUltraProcessed).toBe(stored.processing.containsUltraProcessed ?? false);
        expect(scores.processing?.ultraProcessedIngredients ?? []).toEqual(stored.processing.ultraProcessedIngredients ?? []);
        expect(scores.processing?.unclassified ?? []).toEqual(stored.processing.unclassified ?? []);
      }
    });
  }
});

/**
 * GI-coverage guard: a recipe with meaningful available carbohydrate MUST produce a
 * glycemic block. A blank GI/GL dial means a carbohydrate ingredient carries no GI in
 * food-scoring.json — the recurring "why is GI missing" bug. This fails the build so a
 * new recipe can't ship a blank dial silently: fix by adding the food's GI (run
 * scripts/build-gi.mjs + scripts/match-gi.mjs, or curate) then rescore.
 */
/**
 * Full-coverage guard: every food in the bundled USDA set must carry a GI in
 * food-scoring.json, so no recipe — present or future — can pull in an ingredient
 * that produces a blank GI/GL dial. `scripts/match-gi.mjs` assigns one to every food
 * (measured food → related food → subgroup median → GI 0 for minor and low-carb foods);
 * this fails the build if that invariant ever breaks (a new food added without a
 * re-run, or a matcher regression that drops a tier).
 */
describe('every USDA food carries a GI', () => {
  it('food-scoring.json has a GI for every bundled food', () => {
    const missing = foods
      .filter((f) => foodScoring[String(f.fdcId)]?.gi == null)
      .map((f) => f.fdcId);
    expect(missing).toEqual([]);
  });
});

describe('every carb-bearing recipe has a glycemic block', () => {
  const MIN_CARB_G = 5; // available carb / serving above which a GI is expected
  for (const file of files) {
    const data = frontmatter(RECIPE_FILES[file]);
    if (!data?.nutrition) continue;
    it(`${file.split('/').pop()}`, () => {
      const { macro, scores } = scoreRecipe(
        (data.ingredients ?? []).map(storedScoringFields),
        { servings: data.servings ?? 4, nutriCategory: data.nutriCategory, course: data.course, title: data.title },
        foodById, foodScoring, polyphenols,
      );
      if ((macro.perServing.availableCarb_g ?? 0) >= MIN_CARB_G) {
        expect(scores.glycemic, `${file.split('/').pop()} has ${macro.perServing.availableCarb_g} g available carb/serving but no GI — a carb ingredient is missing a GI in food-scoring.json`).toBeTruthy();
      }
    });
  }
});
