import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { layerOrganicAcids, ORGANIC_ACIDS_IN_CARBS } from './organic-acids.mjs';
import { euEnergy } from './eu-energy.mjs';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const TABLE = { 1: { organicAcids_g: 5 }, 2: { organicAcids_g: 3 } };

describe('layerOrganicAcids', () => {
  it('takes organic acids out of a by-difference (USDA) carbohydrate, never below fibre, polyols and sugars', () => {
    const n = { carbs_g: 9, fiber_g: 1, sugar_g: 2 };
    const published = layerOrganicAcids({ fdcId: 1 }, n, TABLE);
    expect(published).toBe(9);
    expect(n).toMatchObject({ carbs_g: 4, organicAcids_g: 5 });
    const low = { carbs_g: 4, fiber_g: 1, sugar_g: 2 };
    layerOrganicAcids({ fdcId: 1 }, low, TABLE);
    expect(low.carbs_g).toBe(3);
  });

  it('leaves the carbohydrate of a table that never held the acids (Ciqual, Fineli, MEXT …)', () => {
    for (const source of ['FR-CIQUAL', 'FI-FINELI', 'JP-MEXT', 'DE-BLS', 'AU-AFCD']) {
      const n = { carbs_g: 9 };
      expect(layerOrganicAcids({ fdcId: 2, source }, n, TABLE)).toBeUndefined();
      expect(n).toEqual({ carbs_g: 9, organicAcids_g: 3 });
    }
    expect(ORGANIC_ACIDS_IN_CARBS.has('CA-CNF')).toBe(true);
  });

  it('is idempotent: a re-normalised record restores its published carbohydrate first', () => {
    const n1 = { carbs_g: 9, fiber_g: 1 };
    const published = layerOrganicAcids({ fdcId: 1 }, n1, TABLE);
    const n2 = { ...n1 };
    layerOrganicAcids({ fdcId: 1, carbsWithOrganicAcids_g: published }, n2, TABLE);
    expect(n2).toEqual(n1);
  });

  it('drops a stale value when the table no longer lists the food', () => {
    const n = { carbs_g: 4, organicAcids_g: 5 };
    layerOrganicAcids({ fdcId: 99, carbsWithOrganicAcids_g: 9 }, n, TABLE);
    expect(n).toEqual({ carbs_g: 9 });
  });
});

describe('organic acids in the bundled foods', () => {
  const foods = new Map(read('../../src/data/usda-foods.json').map((f) => [f.fdcId, f]));
  const table = read('../../src/data/organic-acids.json');

  it('every bundled value comes from the side table, with its source', () => {
    for (const f of foods.values()) {
      const e = table[f.fdcId];
      if (f.n.organicAcids_g == null) expect(e).toBeUndefined();
      else expect(e).toMatchObject({ organicAcids_g: f.n.organicAcids_g, source: expect.stringMatching(/Ciqual 2025|Fineli R20|MEXT 2023/) });
    }
  });

  it('counts organic acids in energy at 3 kcal / 13 kJ per g (EU 1169/2011 Annex XIV)', () => {
    expect(euEnergy({ protein_g: 0, fat_g: 0, availableCarb_g: 0, organicAcids_g: 6 })).toEqual({ energyKcal: 18, energyKj: 78 });
    // Wine vinegar (Fineli 929, OA 6 g): about 20 kcal per 100 g, so a 15 ml tablespoon gains 2–3 kcal.
    const vinegar = foods.get(89000929);
    expect(vinegar.n.organicAcids_g).toBe(6);
    expect(vinegar.n.energyKcal).toBeGreaterThan(18);
    expect((vinegar.n.energyKcal * 15) / 100).toBeGreaterThan(2.5);
  });

  it('lemon juice: the total organic acids sit at or above its citric acid (Penniston 2008, about 4.8 g / 100 g)', () => {
    const lemon = foods.get(167747);
    expect(lemon.n.organicAcids_g).toBeGreaterThan(4.6);
    expect(lemon.n.organicAcids_g).toBeLessThan(7);
    // USDA carbohydrate by difference held the acids: they are out of carbs_g, counted once.
    expect(lemon.carbsWithOrganicAcids_g).toBeGreaterThan(lemon.n.carbs_g);
  });
});
