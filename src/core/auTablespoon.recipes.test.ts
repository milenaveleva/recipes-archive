/// <reference types="vite/client" />
import { describe, it, expect } from 'vitest';
import { parse as parseYaml } from 'yaml';
import type { FoodRecord } from './match';
import usdaFoods from '../data/usda-foods.json';
import { initialGrams } from '../components/add/addLib';
import { AU_TABLESPOON, AU_TABLESPOON_ML, canonicalUnit, toMetric } from './units';

// Every recipe's raw markdown, loaded at build time (Vite transform — no Node fs).
const RECIPE_FILES = import.meta.glob('../content/recipes/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

const foodById = new Map((usdaFoods as FoodRecord[]).map((f) => [f.fdcId as number, f]));

interface Line { raw: string; quantity?: number | null; quantity2?: number | null; unit?: string | null; grams?: number | null; milliliters?: number | null; fdcId?: number | null }
interface Recipe { source?: { name?: string }; ingredients?: Line[] }
const recipes = Object.entries(RECIPE_FILES).map(([file, text]) => {
  const m = /^---\n([\s\S]*?)\n---/.exec(text);
  return { file, fm: (m ? parseYaml(m[1]) : {}) as Recipe };
});

/**
 * Monash FODMAP recipes are Australian, where a tablespoon is 20 ml: a tablespoon line the
 * source wrote is stored as the `AU tbsp` unit, holds 20 ml per spoon and weighs at 20 ml
 * from the food's own tablespoon portion or density (a food with neither keeps the source's
 * stated weight). scripts/monash/build.mjs writes new imports the same way.
 */
describe('Australian tablespoons in Monash FODMAP recipes', () => {
  const au = recipes.flatMap(({ file, fm }) => (fm.ingredients ?? []).filter((l) => canonicalUnit(l.unit) === AU_TABLESPOON).map((l) => ({ file, fm, l })));

  it('every Australian tablespoon line belongs to a Monash FODMAP recipe', () => {
    expect(au.length).toBeGreaterThanOrEqual(140);
    for (const { file, fm } of au) expect(fm.source?.name, file).toBe('monashfodmap.com');
  });

  it('every Monash tablespoon line holds 20 ml per spoon and weighs at 20 ml', () => {
    for (const { file, l } of au) {
      const q = l.quantity2 != null ? (l.quantity! + l.quantity2) / 2 : l.quantity!;
      expect(l.milliliters, `${file}: ${l.raw}`).toBeCloseTo(q * AU_TABLESPOON_ML, 3);
      const food = l.fdcId != null ? foodById.get(l.fdcId) ?? null : null;
      const want = initialGrams(toMetric(q, 'AU tbsp'), { quantity: l.quantity ?? null, quantity2: l.quantity2 ?? null, unit: 'AU tbsp', unitId: AU_TABLESPOON } as never, food);
      if (want != null) expect(l.grams, `${file}: ${l.raw}`).toBeCloseTo(want, 1);
    }
  });

  it('weighs a tablespoon of oil at 20 ml: about 18 g, not the US 13.5 g', () => {
    const oil = au.filter(({ l }) => /\bolive oil\b/i.test(l.raw) && l.quantity === 1);
    expect(oil.length).toBeGreaterThan(0);
    for (const { l } of oil) expect(l.grams).toBeGreaterThan(17.5);
  });
});
