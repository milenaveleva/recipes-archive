/**
 * Build-time assembly of the recipe page's live-panel inputs (recipeLab.ts `LabData`): the
 * recipe's scoring options and only the food records, GI/FVL entries, polyphenol, β-carotene, FODMAP and CML
 * values its own ingredients use, so each page ships a few kilobytes instead of the whole
 * food database. Imported by the Astro page only (never by a client island).
 */
import usdaFoods from '../data/usda-foods.json';
import foodScoringData from '../data/food-scoring.json';
import nutriFoodsData from '../data/nutriscore-foods.json';
import polyphenolData from '../data/polyphenols.json';
import betaCaroteneData from '../data/beta-carotene.json';
import fodmapData from '../data/fodmap.json';
import ageData from '../data/dietary-age.json';
import { sliceAgeTable, type AgeTable } from '../core/dietaryAge';
import type { FoodRecord } from '../core/match';
import { bioactiveTable, withNutriFoods, type FoodScoring, type PolyphenolTable } from '../core/recipeScore';
import type { NutriFoodTable } from '../core/nutriscoreDish';
import { FODMAP_VARIANTS, type FodmapTable } from '../core/fodmap';
import type { NutriCategory } from '../core/nutriscore';
import type { LabData } from './recipeLab';

const FOODS = new Map<number, FoodRecord>((usdaFoods as unknown as FoodRecord[]).map((f) => [f.fdcId!, f]));
const SCORING = withNutriFoods(foodScoringData as unknown as Record<string, FoodScoring>, nutriFoodsData as unknown as NutriFoodTable);
const POLYPHENOLS = bioactiveTable(polyphenolData, betaCaroteneData);
const FODMAP = fodmapData as unknown as FodmapTable;
const AGE = ageData as unknown as AgeTable;

interface RecipeLike {
  servings?: number | null;
  course?: string | null;
  title?: string | null;
  nutriCategory?: string | null;
  ingredients: Record<string, unknown>[];
  nutrition?: unknown;
}

/** The live panel's inputs for a recipe, or null when it carries no scores. */
export function labDataFor(recipe: RecipeLike): LabData | null {
  if (!recipe.nutrition) return null;
  const ids = new Set<number>();
  for (const ing of recipe.ingredients) if (typeof ing.fdcId === 'number') ids.add(ing.fdcId);
  const foods: FoodRecord[] = [];
  const scoring: Record<string, FoodScoring> = {};
  const polyphenols: PolyphenolTable = {};
  const fodmap: FodmapTable = {};
  for (const id of ids) {
    const f = FOODS.get(id);
    if (f) foods.push({ fdcId: f.fdcId, description: f.description, category: f.category, source: f.source, src: f.src, n: f.n, nova: f.nova });
    const k = String(id);
    if (SCORING[k]) scoring[k] = SCORING[k];
    if (POLYPHENOLS[k]) polyphenols[k] = POLYPHENOLS[k];
    if (FODMAP[k]) fodmap[k] = FODMAP[k];
    for (const [v] of FODMAP_VARIANTS) if (FODMAP[`${k}:${v}`]) fodmap[`${k}:${v}`] = FODMAP[`${k}:${v}`];
  }
  return {
    servings: recipe.servings ?? 4,
    options: {
      nutriCategory: (recipe.nutriCategory ?? undefined) as NutriCategory | undefined,
      course: recipe.course ?? undefined,
      title: recipe.title ?? undefined,
    },
    ingredients: recipe.ingredients,
    foods,
    scoring,
    polyphenols,
    fodmap,
    age: sliceAgeTable(AGE, ids),
  };
}
