import { describe, it, expect } from 'vitest';
import { parse as parseYaml } from 'yaml';
import usdaFoods from '../data/usda-foods.json';
import { availableCarbOf } from './nutrition';
import type { NutrientVector } from './types';

/**
 * Every food a recipe scores must carry the twelve fields the nutrient-density score reads,
 * measured or as a reviewed estimate (scripts/nutrient-gap-estimates.json), so no dish's score
 * rests on a silent zero or a dish-level guess. A field counts as present when the engine reads
 * it as a provable zero too (score.ts `negligibleZero`: sugar with < 0.5 g available
 * carbohydrate, saturated fat with < 0.1 g fat, fibre with < 0.5 g carbohydrate).
 */
const FIELDS = [
  'protein_g', 'fiber_g', 'vitA_ug', 'vitC_mg', 'vitE_mg', 'calcium_mg', 'iron_mg',
  'potassium_mg', 'magnesium_mg', 'satFat_g', 'sugar_g', 'sodium_mg',
] as const;

/** Foods for which no defensible estimate exists, with the fields left missing and why. */
const ALLOWLIST: Record<number, { fields: string[]; reason: string }> = {
  88713412: { fields: ["vitC_mg", "sugar_g"], reason: "Star anise: star anise (Illicium verum): no supported table carries it (USDA anise seed is Pimpinella, another family); dried spice with ~20 g available carbohydrate, so sugars and some vitamin C are plausible" },
  9000148: { fields: ["vitA_ug", "vitC_mg"], reason: "Barley grass juice powder: barley grass juice powder: young barley leaf is rich in carotenes and vitamin C; no supported table has barley grass (TW-FDA wheatgrass 9000179 is the nearest, another genus and not a lookup source)" },
  9000159: { fields: ["magnesium_mg"], reason: "Salt, black (kala namak): kala namak is an unrefined mineral salt whose magnesium is not trace; refined table salt (Mg 0) would understate it and no supported table analyses black or rock salt magnesium (CH-SWISS Himalaya salt reports iron only)" },
  9000160: { fields: ["vitA_ug", "vitC_mg", "magnesium_mg"], reason: "Chaga mushroom powder: chaga (Inonotus obliquus) powder: no fungus of its family in any supported table; the sclerotium is mineral-rich, so magnesium is not trace, and vitamins A and C are unanalysed" },
  170095: { fields: ["sugar_g"], reason: "Radish seeds, sprouted, raw: radish seed sprouts: no Brassicaceae sprout in a supported table reports sugars (MEXT kaiware has none); garden cress or radish root would exceed the 1.1 g available carbohydrate" },
  83130243: { fields: ["fiber_g", "vitE_mg", "satFat_g", "sugar_g"], reason: "Fenugreek leaves, raw: no table carries fresh fenugreek leaves with these fields; the only fenugreek records are the seed (a different part, 24.6 g fibre, 6.4 g fat), and no same-species leaf relative exists" },
  170483: { fields: ["vitE_mg", "sugar_g"], reason: "Drumstick pods, raw: drumstick (moringa) pods: no analysed record of the pods carries either field (cooked pods miss both); the leaves are a different organ" },
  81006105: { fields: ["sugar_g"], reason: "Ginger, pickled in sweet vinegar (gari): gari (ginger pickled in sweet vinegar): sweetened pickle, sugar plausibly 5-9 g; no analysed sugar-sweetened pickled ginger (USDA's is artificially sweetened, 0 g; raw ginger lacks the added sugar)" },
  9000155: { fields: ["vitA_ug", "vitE_mg"], reason: "Tiger nuts (chufa), dried: tiger nuts (Cyperus esculentus tuber): no analysed record in any loadable table; oil-rich tuber plausibly carries tocopherols, no defensible relative" },
  9000181: { fields: ["sugar_g"], reason: "Wasabi powder: wasabi powder (horseradish, mustard and starch): no analysed powder reports sugars; prepared horseradish scaled to the powder's solids would give ~50 g, beyond any plausible sugar in a starch-bound powder" },
  173475: { fields: ["vitE_mg"], reason: "Spearmint, fresh: no fresh Mentha record in a supported table analyses vitamin E (AFCD fresh mint, USDA peppermint and spearmint all lack it); dried thyme is too weak a relative to lend it" },
  173474: { fields: ["vitE_mg"], reason: "Peppermint, fresh: no fresh Mentha record in a supported table analyses vitamin E; dried Lamiaceae herbs are another state and too weak a relative to lend it" },
  85000372: { fields: ["vitE_mg"], reason: "Lamb's lettuce, raw: no supported table analyses vitamin E in corn salad (Valerianella); other salad leaves are another family and their tocopherols vary several-fold" },
  96000030: { fields: ["vitE_mg"], reason: "Durum wheat, grain: no supported table analyses the whole durum grain's vitamin E as a lookup source (the bundled DE-BLS wholemeal durum flour is a calculated record, not an analysed one)" },
  9000112: { fields: ["vitA_ug", "vitC_mg", "calcium_mg", "iron_mg", "potassium_mg", "magnesium_mg"], reason: "Umami seasoning (mushroom and onion blend): a branded blend whose label gives only sodium; onion powder alone is too weak a relative for a salt, mushroom and onion mix of unknown proportions" },
  171315: { fields: ["vitE_mg", "sugar_g"], reason: "Spices, allspice, ground: no supported table analyses allspice (Pimenta dioica) sugars or vitamin E; cloves are another genus and too weak a relative" },
  168573: { fields: ["fiber_g", "vitE_mg", "sugar_g"], reason: "Lemon grass (citronella), raw: no supported table analyses these fields in lemongrass (a grass stem); ginger root is another family and organ, too weak a relative" },
  171322: { fields: ["sugar_g"], reason: "Spices, dill weed, dried: no analysed sugars for dill in any supported table, fresh or dried; another dried herb's sugars vary from 0 to 40 g and would not be defensible" },
  9000113: { fields: ["vitA_ug"], reason: "Microgreens, mixed, raw: label-data blend of sunflower, radish, beet and basil shoots with no vitamin A on the label; arugula leaf is another species and growth stage, too weak a relative" },
  82011077: { fields: ["vitE_mg"], reason: "Fenugreek, seed: no supported table analyses fenugreek seed vitamin E (the coriander-seed estimate's relative lacks it too); another seed spice's tocopherols are not defensible" },
  9000187: { fields: ["vitA_ug", "vitC_mg", "vitE_mg", "calcium_mg", "iron_mg", "potassium_mg", "magnesium_mg"], reason: "Stock cube, vegetable (Alnatura): the house cube is built from its label, which declares only the energy nutrients and salt; only two of its ingredient shares are declared (onion 6.5 %, carrot 3.7 %), so a recipe calculation of its vitamins and minerals would rest on guessed shares of rice flour, leek, herbs and spices" },
  9000188: { fields: ["vitA_ug", "vitC_mg", "vitE_mg", "calcium_mg", "iron_mg", "potassium_mg", "magnesium_mg"], reason: "Vegetable broth from the house stock cube: the cube diluted 11 in 511, so it carries the cube's label fields only; the cube's vitamins and minerals are not declared and are not estimated" },
  9000186: { fields: ["vitC_mg"], reason: "Lemon peel, dried: derived from raw lemon peel by water loss; the ascorbic acid lost in drying is unknown, so vitamin C is left out rather than concentrated" },
  171250: { fields: ["vitE_mg"], reason: "Cheese, roquefort: no supported table analyses Roquefort vitamin E; a cow's-milk blue cheese is another milk (Roquefort is ewe's milk) with a different fat-soluble vitamin profile" },
  170422: { fields: ["fiber_g"], reason: "Peas, mature seeds, sprouted, raw: no analysed fibre for sprouted peas in a supported table; unsprouted dry or boiled peas carry several times the sprouts' fibre per 100 g" },
};

const RECIPE_FILES = import.meta.glob('../content/recipes/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const foodById = new Map((usdaFoods as { fdcId: number; description: string; n: NutrientVector }[]).map((f) => [f.fdcId, f]));

const below = (v: number | null | undefined, limit: number) => v != null && Number.isFinite(v) && v >= 0 && v < limit;
function present(n: NutrientVector, k: (typeof FIELDS)[number]): boolean {
  const v = n[k];
  if (typeof v === 'number' && Number.isFinite(v)) return true;
  if (k === 'sugar_g') return below(availableCarbOf(n), 0.5);
  if (k === 'satFat_g') return below(n.fat_g, 0.1);
  if (k === 'fiber_g') return below(n.carbs_g, 0.5);
  return false;
}

describe('nutrient-density data coverage', () => {
  const used = new Set<number>();
  for (const raw of Object.values(RECIPE_FILES)) {
    const fm = parseYaml(/^---\n([\s\S]*?)\n---/.exec(raw)?.[1] ?? '') as { ingredients?: { fdcId?: number; excludeFromNutrition?: boolean }[] };
    for (const ing of fm.ingredients ?? []) if (ing.fdcId != null && !ing.excludeFromNutrition) used.add(ing.fdcId);
  }

  it('every recipe food carries all twelve NRF9.3 fields, or is allowlisted with a reason', () => {
    const gaps: string[] = [];
    for (const id of used) {
      const f = foodById.get(id);
      if (!f) continue;
      const missing = FIELDS.filter((k) => !present(f.n, k) && !ALLOWLIST[id]?.fields.includes(k));
      if (missing.length) gaps.push(`${id} ${f.description}: ${missing.join(', ')}`);
    }
    expect(gaps).toEqual([]);
  });

  it('allowlists only real, still-missing gaps', () => {
    for (const [id, a] of Object.entries(ALLOWLIST)) {
      const f = foodById.get(Number(id));
      expect(f, `allowlisted ${id} is a bundled food`).toBeDefined();
      expect(a.reason.length).toBeGreaterThan(40);
      for (const k of a.fields) expect(present(f!.n, k as (typeof FIELDS)[number]), `${id} ${k} is no longer missing: drop it from the allowlist`).toBe(false);
    }
  });
});
