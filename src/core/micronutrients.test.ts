import { describe, it, expect } from 'vitest';
import { addMicronutrients, emptyMicronutrientTotals, micronutrientHighlights, micronutrientLabel } from './micronutrients';

describe('per-serving vitamin and mineral highlights', () => {
  it('keeps nutrients at 10 %+ of the Daily Value per serving, highest first', () => {
    const t = emptyMicronutrientTotals();
    // 400 g beetroot: folate 109 µg/100 g → 436 µg; over 2 servings 218 µg = 55 % DV.
    addMicronutrients(t, { folate_ug: 109, vitC_mg: 4.9, potassium_mg: 325 }, 400);
    const h = micronutrientHighlights(t, 2);
    expect(h).toEqual({ folate: 55, potassium: 14, vitC: 11 });
    expect(Object.keys(h)).toEqual(['folate', 'potassium', 'vitC']);
    expect(micronutrientLabel('folate')).toBe('Folate');
  });

  it('reads niacin as niacin equivalents: preformed niacin + protein / 6 (Freese & Lysne 2023)', () => {
    const t = emptyMicronutrientTotals();
    // 100 g chicken breast: niacin 9.6 mg + 24 g protein / 6 = 13.6 mg NE = 85 % of 16 mg NE.
    addMicronutrients(t, { niacin_mg: 9.6, protein_g: 24 }, 100);
    expect(micronutrientHighlights(t, 1).niacin).toBe(85);
    const none = emptyMicronutrientTotals();
    addMicronutrients(none, { vitC_mg: 50 }, 100);
    expect(micronutrientHighlights(none, 1).niacin).toBeUndefined();
  });

  it('reads folate as DFE where the food reports it', () => {
    const t = emptyMicronutrientTotals();
    addMicronutrients(t, { folate_ug: 100, folateDfe_ug: 200 }, 100); // enriched: folic acid × 1.7
    expect(micronutrientHighlights(t, 1).folate).toBe(50);
  });
});
