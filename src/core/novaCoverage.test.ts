/// <reference types="vite/client" />
import { describe, it, expect } from 'vitest';
import { parse as parseYaml } from 'yaml';
import usdaFoods from '../data/usda-foods.json';
import customFoods from '../data/custom-foods.json';
import novaOverrides from '../data/food-nova-overrides.json';

// Every recipe's markdown, loaded at build time like the reproducibility guard.
const RECIPE_FILES = import.meta.glob('../content/recipes/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

type Reviewed = Record<string, { nova?: number; reason?: string } | string>;
const reviewed = novaOverrides as Reviewed;
const entry = (id: number) => {
  const e = reviewed[String(id)];
  return typeof e === 'object' ? e : undefined;
};

function recipeFoodIds(): Map<number, string> {
  const used = new Map<number, string>(); // fdcId → first recipe that uses it
  for (const [path, text] of Object.entries(RECIPE_FILES)) {
    const m = /^---\n([\s\S]*?)\n---/.exec(text);
    if (!m) continue;
    const fm = parseYaml(m[1]) as { ingredients?: { fdcId?: number | null }[] };
    for (const ing of fm.ingredients ?? []) {
      if (typeof ing.fdcId === 'number' && !used.has(ing.fdcId)) used.set(ing.fdcId, path.split('/').pop()!);
    }
  }
  return used;
}

/**
 * NOVA coverage: every food a recipe uses carries a reviewed processing group with its
 * reason (src/data/food-nova-overrides.json, method in src/data/README.md), and that group
 * is the one stamped into the bundled food records, so no recipe food is classified by the
 * name rules of scripts/nova.mjs alone.
 */
describe('NOVA review coverage', () => {
  const used = recipeFoodIds();

  it('finds the recipe foods', () => {
    expect(used.size).toBeGreaterThan(500);
  });

  it('gives every recipe food a reviewed group (1–4) and a reason', () => {
    const missing: string[] = [];
    for (const [id, recipe] of used) {
      const e = entry(id);
      if (!e || ![1, 2, 3, 4].includes(e.nova as number) || !(typeof e.reason === 'string' && e.reason.trim().length >= 10)) {
        missing.push(`${id} (${recipe})`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('stamps the reviewed group into usda-foods.json and custom-foods.json', () => {
    const drift: string[] = [];
    for (const f of [...(usdaFoods as { fdcId: number; nova?: number; description: string }[]), ...(customFoods as { fdcId: number; nova?: number; description: string }[])]) {
      const e = entry(f.fdcId);
      if (e?.nova != null && f.nova !== e.nova) drift.push(`${f.fdcId} ${f.description}: stored ${f.nova}, reviewed ${e.nova}`);
    }
    expect(drift).toEqual([]);
  });
});
