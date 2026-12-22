import { describe, it, expect } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { createLab, dialMetrics, scaleAmount, shapley, sharesOf, DIAL_KEYS, EXACT_MAX } from './recipeLab';
import { labDataFor } from './recipeLabData';

const FILES = import.meta.glob('../content/recipes/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const recipes = Object.entries(FILES)
  .map(([path, text]) => ({ path, data: parseYaml(/^---\n([\s\S]*?)\n---/.exec(text)![1]) }))
  .filter((r) => r.data?.nutrition);

const drain = <T>(gen: Generator<void, T, void>): T => {
  for (;;) {
    const r = gen.next();
    if (r.done) return r.value;
  }
};

describe('recipe page live panel', { timeout: 30_000 }, () => {
  it('scales every amount by the servings factor', () => {
    expect(scaleAmount({ quantity: 1, quantity2: 2, grams: 50, milliliters: null, item: 'eggs' }, 1.5)).toEqual({
      quantity: 1.5, quantity2: 3, grams: 75, milliliters: null, item: 'eggs',
    });
  });

  // The page ships only the recipe's own food slice; with every line on it must score the
  // dish exactly as the stored block (which the repro test ties to the full database).
  it('reproduces the stored scores from the per-recipe food slice', () => {
    const sample = recipes.filter((_, i) => i % 25 === 0);
    for (const { path, data } of sample) {
      const lab = createLab(labDataFor(data)!);
      const { macro, scores } = lab.score(lab.base.map(() => true));
      const n = data.nutrition;
      expect(macro.perServing.energyKcal, path).toBe(n.perServing?.energyKcal);
      expect(scores.glycemic?.gl ?? null, path).toBe(n.glycemic?.gl ?? null);
      expect(scores.nutriScore?.grade ?? null, path).toBe(n.nutriScore?.grade ?? null);
      expect(scores.inflammation?.score ?? null, path).toBe(n.inflammation?.score ?? null);
      expect(scores.balance?.score ?? null, path).toBe(n.balance?.score ?? null);
      expect(scores.fodmap?.load ?? null, path).toBe(n.fodmap?.load ?? null);
    }
  });

  it('gives each scoring line a Shapley share that adds up to the dial reading', () => {
    const small = recipes.find((r) => {
      const lab = createLab(labDataFor(r.data)!);
      const k = lab.scoring.filter(Boolean).length;
      return k >= 4 && k <= EXACT_MAX && r.data.nutrition.fodmap?.load > 0.5;
    })!;
    const lab = createLab(labDataFor(small.data)!);
    const players = lab.scoring.map((s, i) => (s ? i : -1)).filter((i) => i >= 0);
    const phi = drain(shapley(lab, players));
    const full = dialMetrics(lab.score(lab.base.map(() => true)).scores);
    // Efficiency: the values sum to the full dish's reading less the empty dish's (0 for FODMAP).
    const d = DIAL_KEYS.indexOf('fodmap');
    expect(phi.reduce((t, p) => t + p[d], 0)).toBeCloseTo(full.fodmap!, 6);
    const shares = sharesOf(phi, players, lab.base.length, lab.score(lab.base.map(() => true)).scores);
    const raising = shares.fodmap.filter((v): v is number => v != null && v > 0);
    expect(Math.abs(raising.reduce((t, v) => t + v, 0) - 100)).toBeLessThanOrEqual(players.length);
  });

  it('samples large dishes deterministically', () => {
    const big = recipes.find((r) => createLab(labDataFor(r.data)!).scoring.filter(Boolean).length > EXACT_MAX + 3)!;
    const lab = createLab(labDataFor(big.data)!);
    const players = lab.scoring.map((s, i) => (s ? i : -1)).filter((i) => i >= 0);
    const a = drain(shapley(lab, players));
    const b = drain(shapley(lab, players));
    expect(a).toEqual(b);
    // A sampled estimate keeps efficiency too: every order walks from empty to the full dish.
    const full = dialMetrics(lab.score(lab.base.map(() => true)).scores);
    const d = DIAL_KEYS.indexOf('gl');
    if (full.gl != null) expect(a.reduce((t, p) => t + p[d], 0)).toBeCloseTo(full.gl, 6);
  });
});
