import { describe, it, expect } from 'vitest';
import { choppedDensityFor, densityFor } from './density';
import densityData from '../data/food-density.json';
import sourcesData from '../data/food-density-sources.json';
import foodsData from '../data/usda-foods.json';

const table = Object.entries(densityData as Record<string, unknown>).filter(([k]) => !k.startsWith('_')) as [string, { gPerMl: number; confidence: string; low?: string; source: string }][];
const foods = new Map((foodsData as { fdcId: number; per100g?: unknown }[]).map((f) => [f.fdcId, f]));

describe('density table', () => {
  it('covers only bundled foods that carry no density of their own', () => {
    for (const [id] of table) {
      const f = foods.get(Number(id));
      expect(f, id).toBeDefined();
      expect(f!.per100g, id).toBeUndefined();
    }
  });

  it('holds plausible food densities, each with a source, and a reason for every low-confidence one', () => {
    for (const [id, e] of table) {
      expect(e.gPerMl, id).toBeGreaterThan(0.02);
      expect(e.gPerMl, id).toBeLessThan(2.5);
      expect(e.source, id).toMatch(/^(own household measure|USDA FDC|FAO\/INFOODS)/);
      expect(['high', 'low'], id).toContain(e.confidence);
      if (e.confidence === 'low') expect(e.low, id).toBeTruthy();
    }
  });

  it('writes every reviewed source into the table', () => {
    for (const id of Object.keys((sourcesData as { foods: Record<string, unknown> }).foods)) expect(densityFor(Number(id)), id).not.toBeNull();
  });

  it('reads a preparation word on the line', () => {
    // Red bell pepper: chopped by default, sliced when the line says so (USDA SR 170108).
    expect(densityFor(2258590, '1 cup red bell pepper, chopped')!.gPerMl).toBeCloseTo(149 / 236.588, 3);
    expect(densityFor(2258590, '1 cup red bell pepper, sliced')!.gPerMl).toBeCloseTo(92 / 236.588, 3);
    expect(densityFor(2258590)!.confidence).toBe('low');
    // Brown sugar is measured packed unless the line says unpacked.
    expect(densityFor(81003004, '1 cup brown sugar')!.gPerMl).toBeCloseTo(220 / 236.588, 3);
    expect(densityFor(81003004, '1 cup brown sugar, unpacked')!.gPerMl).toBeCloseTo(145 / 236.588, 3);
  });

  it('weighs olive oil at the house 13.5 g per tablespoon', () => {
    expect(densityFor(92008112)!.gPerMl * 14.7868).toBeCloseTo(13.5, 2);
  });

  it('weighs chopped dill and coriander as a chopped herb, whole sprigs by their own record', () => {
    for (const id of [172233, 169997]) {
      expect(choppedDensityFor(id, '2 tbsp chopped fresh dill')!.gPerMl).toBeCloseTo(60 / 236.588, 3);
      expect(choppedDensityFor(id, '2 tbsp, minced')!.confidence).toBe('low');
      expect(choppedDensityFor(id, '1 cup fresh sprigs')).toBeNull();
    }
    expect(choppedDensityFor(170416, '1 cup chopped parsley')).toBeNull();
  });

  it('gives no water-based sauce or broth a density below water', () => {
    // g per ml from the record's cup volume per 100 g.
    const own = (id: number) => 100 / ((foods.get(id)!.per100g as { cup: number }).cup * 236.588);
    expect(own(172473)).toBeCloseTo(1.078, 3);
    expect(own(171583)).toBeCloseTo(1, 3);
  });

  it('has nothing for an unknown food', () => {
    expect(densityFor(1)).toBeNull();
    expect(densityFor(null)).toBeNull();
  });
});

describe('post-measure form words', () => {
  it('weighs icing sugar sifted after measuring at the unsifted cup', () => {
    expect(densityFor(83170062, '2 cups icing sugar, sifted')?.gPerMl).toBeCloseTo(0.5072, 4);
    expect(densityFor(83170062, '2 cups icing sugar (sifted)')?.gPerMl).toBeCloseTo(0.5072, 4);
    expect(densityFor(83170062, '2 cups icing sugar sifted')?.gPerMl).toBeCloseTo(0.5072, 4);
    // Callers pass the line with its note appended (`${raw} ${note}`).
    expect(densityFor(83170062, '2 cups icing sugar sifted, plus extra for dusting')?.gPerMl).toBeCloseTo(0.5072, 4);
    expect(densityFor(83170062, '2 cups icing sugar sifted and divided')?.gPerMl).toBeCloseTo(0.5072, 4);
  });
  it('weighs a cup of sifted icing sugar at the sifted density', () => {
    expect(densityFor(83170062, '2 cups sifted icing sugar')?.gPerMl).toBeCloseTo(0.4227, 4);
    expect(densityFor(83170062, '2 cups sifted icing sugar (powdered sugar)')?.gPerMl).toBeCloseTo(0.4227, 4);
  });
});
