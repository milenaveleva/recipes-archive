/**
 * Build-time assembly of the recipe page's live-panel inputs (recipeLab.ts `LabData`): the
 * recipe's scoring options and only the food records, GI/FVL entries, polyphenol, β-carotene and FODMAP
 * values its own ingredients use, so each page ships a few kilobytes instead of the whole
 * food database. Imported by the Astro page only (never by a client island).
 */
import usdaFoods from '../data/usda-foods.json';
import foodScoringData from '../data/food-scoring.json';
import polyphenolData from '../data/polyphenols.json';
import betaCaroteneData from '../data/beta-carotene.json';
import fodmapData from '../data/fodmap.json';
import type { FoodRecord } from '../core/match';
import { bioactiveTable, type FoodScoring, type PolyphenolTable } from '../core/recipeScore';
import { FODMAP_VARIANTS, type FodmapTable } from '../core/fodmap';
import type { NutriCategory } from '../core/nutriscore';
import type { LabData } from './recipeLab';

const FOODS = new Map<number, FoodRecord>((usdaFoods as unknown as FoodRecord[]).map((f) => [f.fdcId!, f]));
const SCORING = foodScoringData as unknown as Record<string, FoodScoring>;
const POLYPHENOLS = bioactiveTable(polyphenolData, betaCaroteneData);
const FODMAP = fodmapData as unknown as FodmapTable;

interface RecipeLike {
  servings?: number | null;
  course?: string | null;
  ingredients: Record<string, unknown>[];
  nutrition?: { nutriScore?: { category?: string | null; nnsPresent?: boolean; isWater?: boolean; isCheese?: boolean; redMeat?: boolean } | null } | null;
}

/** The live panel's inputs for a recipe, or null when it carries no scores. */
export function labDataFor(recipe: RecipeLike): LabData | null {
  if (!recipe.nutrition) return null;
  const ns = recipe.nutrition.nutriScore ?? {};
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
      nutriCategory: (ns.category ?? 'general') as NutriCategory,
      nnsPresent: ns.nnsPresent,
      isWater: ns.isWater,
      isCheese: ns.isCheese,
      redMeat: ns.redMeat,
      course: recipe.course ?? undefined,
    },
    ingredients: recipe.ingredients,
    foods,
    scoring,
    polyphenols,
    fodmap,
  };
}
