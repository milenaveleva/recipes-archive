import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { freezeCategoryDefaults, categoryDefault, categoryKey } from './category.mjs';

const TABLE = JSON.parse(readFileSync(new URL('./category-defaults.json', import.meta.url), 'utf8')).categories;

const pool = (entries) => {
  const m = new Map();
  for (const [cat, field, fdcId, dm] of entries) {
    const f = m.get(cat) ?? m.set(cat, {}).get(cat);
    (f[field] ??= []).push({ dm, fdcId, name: `food ${fdcId}` });
  }
  return m;
};

describe('frozen FODMAP category defaults', () => {
  const base = [
    ['Vegetables', 'fructan_g', 1, 0.01],
    ['Vegetables', 'fructan_g', 2, 0.03],
    ['Vegetables', 'fructan_g', 3, 0.05],
    ['Fruits', 'sorbitol_g', 4, 0.02],
  ];

  it('freezes the median, the count and the exact foods of each category and component', () => {
    const t = freezeCategoryDefaults(pool(base));
    expect(t.Vegetables.fields.fructan_g).toEqual({ dm: 0.03, n: 3, from: [1, 2, 3] });
    expect(t.Vegetables.foods).toEqual({ 1: 'food 1', 2: 'food 2', 3: 'food 3' });
    expect(categoryDefault(t, 'Fruits', 'sorbitol_g')).toEqual({ dm: 0.02, n: 1 });
    expect(categoryDefault(t, 'Fruits', 'fructan_g')).toBeNull();
  });

  it('does not move other foods’ estimates when a food joins a category', () => {
    const frozen = freezeCategoryDefaults(pool(base));
    const before = categoryDefault(frozen, 'Vegetables', 'fructan_g');
    // A new vegetable with a high value arrives in the database: the build reads the frozen
    // table, so every other vegetable's estimate stays where it was.
    const grown = pool([...base, ['Vegetables', 'fructan_g', 99, 0.5]]);
    expect(grown.get('Vegetables').fructan_g).toHaveLength(4);
    expect(categoryDefault(frozen, 'Vegetables', 'fructan_g')).toEqual(before);
    // Only an explicit refreeze recomputes it.
    expect(categoryDefault(freezeCategoryDefaults(grown), 'Vegetables', 'fructan_g')).not.toEqual(before);
  });

  it('gives a food without a category the shared "(no category)" default', () => {
    const t = freezeCategoryDefaults(pool([[null, 'gos_g', 5, 0.1]]));
    expect(Object.keys(t)).toEqual([categoryKey(null)]);
    expect(categoryDefault(t, undefined, 'gos_g')).toEqual({ dm: 0.1, n: 1 });
  });

  it('commits a consistent table: every median lists the foods it was computed from', () => {
    expect(Object.keys(TABLE).length).toBeGreaterThan(0);
    for (const [cat, e] of Object.entries(TABLE)) {
      for (const [field, f] of Object.entries(e.fields)) {
        expect(f.n, `${cat} ${field}`).toBe(f.from.length);
        expect(f.dm, `${cat} ${field}`).toBeGreaterThanOrEqual(0);
        for (const id of f.from) expect(e.foods[id], `${cat} ${field} ${id}`).toBeTypeOf('string');
      }
    }
  });
});
