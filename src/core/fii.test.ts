import { describe, it, expect } from 'vitest';
import {
  foodFII,
  scoreComposition,
  freeSugarFraction,
  foodClassOf,
  checkReference,
  bundledReference,
  referenceFromParameters,
  PARAMS,
  MIN_KCAL_PER_100G,
  totalWeight,
  ageAdjustment,
  ageAnchors,
  upfAdjustment,
  type FiiItem,
} from './fii';
import { computeInflammationDetail } from './inflammation';
import { cmlFor } from './dietaryAge';
import ageData from '../data/dietary-age.json';
import classesData from '../data/fii-food-classes.json';
import { nutrientsFor, bioactiveTable, type PolyphenolTable } from './recipeScore';
import type { NutrientVector } from './types';
import type { FoodRecord } from './match';
import usdaFoods from '../data/usda-foods.json';
import polyphenolData from '../data/polyphenols.json';
import betaCaroteneData from '../data/beta-carotene.json';

const FOODS = usdaFoods as unknown as FoodRecord[];
const POLY = bioactiveTable(polyphenolData, betaCaroteneData);
const byDesc = (prefix: string): FoodRecord => {
  const f = FOODS.find((x) => x.description.startsWith(prefix));
  if (!f) throw new Error(`no food ${prefix}`);
  return f;
};
/** A real food's score (100 g, raw record, polyphenol subclasses merged). */
const tagOf = (prefix: string): number => {
  const f = byDesc(prefix);
  return foodFII(nutrientsFor(f, POLY), f.fdcId)!.tag;
};
const item = (prefix: string, grams: number, prep?: 'blended' | 'juiced'): FiiItem => {
  const f = byDesc(prefix);
  return { grams, nutrients: nutrientsFor(f, POLY), fdcId: f.fdcId, prep };
};

describe('referent (fixed published values, independent of the food database)', () => {
  it('covers every parameter', () => {
    expect(checkReference(bundledReference())).toEqual([]);
  });

  it('is built from the parameter table alone: each reference value per 100 kcal of a 2,000 kcal diet', () => {
    const ref = referenceFromParameters(PARAMS);
    expect(bundledReference()).toEqual(ref);
    // Fibre: zero point at the Shivappa 2014 mean density, scale the EFSA 25 g/day AI.
    expect(ref.protective.fiber.center).toBeCloseTo((18.8 / 2056) * 100, 10);
    expect(ref.protective.fiber.scale).toBeCloseTo((25 * 100) / 2000, 10);
    // EPA and DHA share the EFSA 250 mg/day denominator; flavonoid subclasses share 250 mg/day.
    expect(ref.carrier.epa_g.unit).toBe(ref.carrier.dha_g.unit);
    expect(ref.carrier.anthocyanidins_mg.unit).toBe(ref.carrier.flavan3ols_mg.unit);
    expect(ref.fiiRaw.scale).toBe(PARAMS.rawScale);
  });

  it('reads no food database: the engine imports no food table or generated referent', () => {
    const sources = import.meta.glob(['./fii.ts', './inflammation.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    expect(Object.keys(sources)).toHaveLength(2);
    for (const [file, text] of Object.entries(sources)) {
      const imports = [...text.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
      expect(imports.filter((i) => i.startsWith('../data/')), file).toEqual(
        file.endsWith('fii.ts') ? ['../data/fii-parameters.json', '../data/fii-food-classes.json'] : [],
      );
    }
  });
});

describe('foodFII (one food as a one-item dish)', () => {
  it('returns null without energy or any parameter', () => {
    expect(foodFII(null)).toBeNull();
    expect(foodFII({ fiber_g: 5, sugar_g: 3 })).toBeNull();
    // Sodium is not a term of this score: a salty energy-bearing food with nothing else reads null.
    expect(foodFII({ energyKcal: 80, sodium_mg: 2000 })).toBeNull();
    expect(foodFII({ energyKcal: 80, protein_g: 10, carbs_g: 5 })).toBeNull();
  });

  it('scores per 100 kcal: pure water gain or loss leaves the score unchanged', () => {
    const dry: NutrientVector = { energyKcal: 352, fiber_g: 9.2, magnesium_mg: 143, satFat_g: 0.4, sugar_g: 2.7, sodium_mg: 8, vitE_mg: 0.4, vitC_mg: 0 };
    const cooked = Object.fromEntries(Object.entries(dry).map(([k, v]) => [k, (v as number) / 2.1])) as NutrientVector;
    expect(foodFII(cooked)).toEqual(foodFII(dry));
  });

  it('reads a near-energy-free food against the energy floor, and leaves water out', () => {
    expect(MIN_KCAL_PER_100G).toBe(20);
    const herb = { fiber_g: 1, vitC_mg: 10, magnesium_mg: 10, vitE_mg: 0.1, sodium_mg: 10 };
    expect(foodFII({ ...herb, energyKcal: 6 })).toEqual(foodFII({ ...herb, energyKcal: 10 }));
    expect(foodFII({ energyKcal: 0, magnesium_mg: 2, sodium_mg: 2, sugar_g: 0, vitC_mg: 0 })).toBeNull();
  });

  it('keeps every score within the −2…+2 axis', () => {
    const pro: NutrientVector = { energyKcal: 900, satFat_g: 100, transFat_g: 20, sugar_g: 100, sodium_mg: 40000, fiber_g: 0, vitC_mg: 0, vitE_mg: 0, magnesium_mg: 0 };
    const anti: NutrientVector = { energyKcal: 50, fiber_g: 20, vitC_mg: 300, vitE_mg: 10, magnesium_mg: 300, luteinZeaxanthin_ug: 20000, anthocyanidins_mg: 500 };
    expect(foodFII(pro)!.tag).toBeGreaterThan(0);
    expect(foodFII(pro)!.tag).toBeLessThanOrEqual(2);
    expect(foodFII(anti)!.tag).toBeLessThan(0);
    expect(foodFII(anti)!.tag).toBeGreaterThanOrEqual(-2);
  });

  it('does not let a zero one-sided signal dilute the signals a food carries', () => {
    // Pure sugar: its free-sugar penalty is not averaged down by its absent saturated fat,
    // and trans fat (absence is their baseline, not a credit).
    const sugar: NutrientVector = { energyKcal: 387, sugar_g: 99.8, fiber_g: 0, vitC_mg: 0, vitE_mg: 0, magnesium_mg: 0, satFat_g: 0, transFat_g: 0, sodium_mg: 1 };
    const withZeros = foodFII(sugar, 169655)!.tag; // granulated sugar
    const without = foodFII({ ...sugar, satFat_g: undefined, transFat_g: undefined }, 169655)!.tag;
    expect(withZeros).toBe(without);
  });

  it('scores a data-poor food on what it reports: the missing terms sit at their zero point', () => {
    const s = scoreComposition([{ grams: 100, nutrients: { energyKcal: 900, satFat_g: 90 } }])!;
    expect(s.contributions.map((c) => c.key)).toEqual(['saturatedFat']);
    const c = s.contributions[0];
    expect(s.raw).toBeCloseTo((c.weight * c.coverage * c.z) / totalWeight(), 12);
  });
});

describe('fixed-denominator sum (each term adds exactly its own push)', () => {
  const base: NutrientVector = { energyKcal: 200, fiber_g: 3, vitC_mg: 10, vitE_mg: 1, magnesium_mg: 40, satFat_g: 4, transFat_g: 0, fat_g: 10, sugar_g: 5, ala_g: 0.2 };
  const tag = (n: NutrientVector) => scoreComposition([{ grams: 100, nutrients: n }])!.composition;
  it('never reads more of a protective nutrient or carrier as more pro', () => {
    for (const k of ['fiber_g', 'vitC_mg', 'vitE_mg', 'magnesium_mg', 'ala_g', 'lycopene_ug', 'anthocyanidins_mg'] as const) {
      let prev = Infinity;
      for (let x = 0; x <= 60; x += 3) {
        const t = tag({ ...base, [k]: x * (k.endsWith('_ug') ? 500 : k === 'magnesium_mg' || k === 'vitC_mg' ? 20 : 1) });
        expect(t, k).toBeLessThanOrEqual(prev + 1e-12);
        prev = t;
      }
    }
  });

  it('never reads more of a limit nutrient as less pro', () => {
    for (const k of ['satFat_g', 'sugar_g', 'transFat_g'] as const) {
      let prev = -Infinity;
      for (let x = 0; x <= 40; x += 2) {
        const t = tag({ ...base, fat_g: 60, [k]: x });
        expect(t, k).toBeGreaterThanOrEqual(prev - 1e-12);
        prev = t;
      }
    }
  });

  it('adds a newly reported term without rescaling the others', () => {
    const without = scoreComposition([{ grams: 100, nutrients: base }])!;
    const withLyc = scoreComposition([{ grams: 100, nutrients: { ...base, lycopene_ug: 3000 } }])!;
    const push = (s: typeof without, key: string) => s.contributions.find((c) => c.key === key)?.push ?? 0;
    for (const c of without.contributions) if (c.key !== 'carotenoids') expect(push(withLyc, c.key)).toBeCloseTo(c.push, 12);
    expect(withLyc.raw - without.raw).toBeCloseTo(push(withLyc, 'carotenoids') - push(without, 'carotenoids'), 12);
  });

  it('keeps a near-energy-free carrier’s full credit in a dish (brewed tea with honey)', () => {
    const tea = FOODS.find((f) => /^Beverages, tea, black, brewed/.test(f.description))!;
    const teaItem: FiiItem = { grams: 250, nutrients: nutrientsFor(tea, POLY), fdcId: tea.fdcId };
    const honey = item('Honey', 20);
    const r = scoreComposition([teaItem, honey])!;
    const pp = r.contributions.find((c) => c.key === 'polyphenols')!;
    // Flavan-3-ols over the whole dish's energy, not diluted by the tea's ~0 kcal share.
    const kcal = (f: FiiItem) => ((f.nutrients?.energyKcal ?? 0) * f.grams) / 100;
    const energy = Math.max(kcal(teaItem) + kcal(honey), (PARAMS.minKcalPer100g / 100) * 270);
    const fl = ((teaItem.nutrients?.flavan3ols_mg ?? 0) * 250) / 100;
    expect(fl).toBeGreaterThan(0);
    const unit = (250 * 100) / 2000; // flavonoid reference, mg per 100 kcal
    expect(pp.z).toBeGreaterThanOrEqual(Math.min(PARAMS.protectiveCap, (0.99 * 0.25 * ((fl * 100) / energy)) / unit));
  });

  it('weights a term by the energy share of the ingredients that report it (unknown, not zero)', () => {
    const known: FiiItem = { grams: 100, nutrients: { energyKcal: 100, fiber_g: 10 } };
    const unknown: FiiItem = { grams: 100, nutrients: { energyKcal: 100, satFat_g: 0 } };
    const s = scoreComposition([known, unknown])!;
    const fiber = s.contributions.find((c) => c.key === 'fiber')!;
    expect(fiber.coverage).toBeCloseTo(0.5, 12);
    // Over the reporting half the fibre density is 10 g per 100 kcal, not 5.
    expect(fiber.z).toBe(scoreComposition([known])!.contributions.find((c) => c.key === 'fiber')!.z);
  });
});

describe('free sugar by food class (WHO definition, Louie/Wanselius tree)', () => {
  it('counts no free sugar in whole, frozen or dried fruit, or in plain dairy', () => {
    expect(freeSugarFraction(byDesc('Bananas, raw').fdcId)).toBe(0);
    expect(freeSugarFraction(byDesc('Dates, medjool').fdcId)).toBe(0);
    expect(freeSugarFraction(byDesc('Yogurt, whole milk, plain').fdcId)).toBe(0);
  });

  it('counts honey, syrups and juice as wholly free sugar', () => {
    expect(freeSugarFraction(byDesc('Honey').fdcId)).toBe(1);
    expect(freeSugarFraction(byDesc('Sugars, granulated').fdcId)).toBe(1);
    expect(freeSugarFraction(byDesc('Orange juice, raw').fdcId)).toBe(1);
  });

  it('re-classifies blended and juiced fruit by the ingredient’s prep', () => {
    const banana = byDesc('Bananas, raw').fdcId;
    expect(freeSugarFraction(banana, 'blended')).toBe(PARAMS.pureeFreeSugarFraction);
    expect(freeSugarFraction(banana, 'juiced')).toBe(PARAMS.juicedFreeSugarFraction);
    // A non-produce food is not re-classified by a prep.
    expect(freeSugarFraction(byDesc('Honey').fdcId, 'blended')).toBe(1);
  });

  it('counts the sugars of sweet sauces, glazes and sweetened fruit sauces as free (reviewed classes)', () => {
    // Sweet chilli sauce, balsamic glaze, coconut aminos: sugar or reduced must is the sweetener.
    for (const id of [9000126, 9000127, 9000122]) {
      expect(foodClassOf(id)?.fsRule).toBe('reviewed');
      expect(freeSugarFraction(id)).toBe(1);
    }
    // Cranberry-orange sauce: all but the fruit's own sugar is added.
    expect(freeSugarFraction(9000170)).toBeGreaterThanOrEqual(0.8);
  });

  it('falls back to half for a food the classifier has not seen (Louie step 10)', () => {
    expect(foodClassOf(123)).toBeUndefined();
    expect(freeSugarFraction(123)).toBe(0.5);
  });
});

describe('pooled dish composition', () => {
  it('scores a one-food dish exactly as the food', () => {
    const f = byDesc('Spinach, raw');
    expect(scoreComposition([item('Spinach, raw', 250)])!.tag).toBe(foodFII(nutrientsFor(f, POLY), f.fdcId)!.tag);
  });

  it('lets one ingredient’s protective nutrients offset another’s sugar (pooled, not averaged)', () => {
    const honeyOnly = scoreComposition([item('Honey', 20)])!.tag;
    const withOats = scoreComposition([item('Honey', 20), item('Oats', 80)])!.tag;
    expect(withOats).toBeLessThan(honeyOnly);
  });

  it('grades sugar by dose: a spoon of honey in a fruit bowl moves it less than a cup', () => {
    const spoon = scoreComposition([item('Strawberry, raw', 300), item('Honey', 7)])!.tag;
    const cup = scoreComposition([item('Strawberry, raw', 300), item('Honey', 340)])!.tag;
    expect(spoon).toBeLessThan(cup);
  });

  it('reads saturated fat by its amount, whatever its chain length', () => {
    const coconut = item('Oil, coconut', 25);
    const relabelled: FiiItem = { ...coconut, nutrients: { ...coconut.nutrients!, fa12_0_g: 0, fa10_0_g: 0, fa8_0_g: 0 } };
    const push = (it: FiiItem) => scoreComposition([it])!.contributions.find((c) => c.key === 'saturatedFat')!.push;
    expect(push(coconut)).toBe(push(relabelled));
  });

  it('lets the dairy matrix only cancel dairy saturated fat: never a net credit', () => {
    for (const cls of Object.keys(PARAMS.dairyMatrix)) {
      expect(PARAMS.dairyMatrix[cls].sfaDiscount).toBeGreaterThanOrEqual(0);
      expect(PARAMS.dairyMatrix[cls].sfaDiscount).toBeLessThanOrEqual(1);
    }
    const cheddar = item('Cheese, cheddar', 100);
    expect(foodClassOf(cheddar.fdcId)?.matrix).toBe('cheese');
    const asCheese = scoreComposition([cheddar])!;
    // The same composition outside the class (its trans fat ruminant and its lactose intact sugar either way).
    const outside = { ...cheddar.nutrients!, transFat_g: 0, sugar_g: 0 };
    const noSatFat = scoreComposition([{ ...cheddar, fdcId: null, nutrients: { ...outside, satFat_g: 0 } }])!;
    const asFood = scoreComposition([{ ...cheddar, fdcId: null, nutrients: outside }])!;
    expect(asCheese.composition).toBeGreaterThanOrEqual(noSatFat.composition - 1e-12);
    expect(asCheese.composition).toBeLessThanOrEqual(asFood.composition + 1e-12);
  });

  it('gives cream cheese, mascarpone, cream and butter no dairy matrix (milk fat, not the trials’ dairy)', () => {
    for (const prefix of ['Cheese, cream', 'Cheese, Mascarpone', 'Butter, plain, no added salt', 'Cream 30% fat, liquid, UHT']) {
      expect(foodClassOf(byDesc(prefix).fdcId)?.matrix, prefix).toBeUndefined();
    }
    expect(foodClassOf(byDesc('Yogurt, whole milk, plain').fdcId)?.matrix).toBe('fermented-milk');
  });

  it('caps industrial trans fat at the EU legal share of fat, and counts ruminant trans as none', () => {
    const n: NutrientVector = { energyKcal: 700, fat_g: 80, transFat_g: 15, satFat_g: 20 };
    const trans = (fdcId: number | null) => scoreComposition([{ grams: 100, nutrients: n, fdcId }])!.contributions.find((c) => c.key === 'industrialTrans')!;
    const capped = scoreComposition([{ grams: 100, nutrients: { ...n, transFat_g: PARAMS.industrialTransMaxShareOfFat * 80 } }])!.contributions.find((c) => c.key === 'industrialTrans')!;
    expect(trans(null).z).toBe(capped.z);
    const butter = byDesc('Butter, plain, no added salt');
    expect(foodClassOf(butter.fdcId)?.trans).toBe('natural');
    expect(trans(butter.fdcId!).z).toBe(0);
  });
});

describe('evidence-based orderings (face validity, the report’s golden pairs)', () => {
  // Each pair is ordered by human trial evidence; the score must agree (more anti first).
  const pairs: [string, string, string][] = [
    ['Fish, salmon, Atlantic, farmed, raw', 'Butter, plain, no added salt', 'oily fish < butter (EPA + DHA; saturated fat)'],
    ['Oil, olive', 'Butter, plain, no added salt', 'olive oil < butter'],
    ['Blueberries, raw', 'Bananas, raw', 'berries < banana (anthocyanins)'],
    ['Bananas, raw', 'Honey', 'whole fruit < honey (free sugar)'],
    ['Dates, medjool', 'Sugars, granulated', 'dates (intact sugar) < table sugar'],
    ['Orange juice, raw', 'Sugars, granulated', '100 % juice < sugar'],
    ['Yogurt, whole milk, plain', 'Butter, plain, no added salt', 'yogurt < butter (fermented-dairy matrix)'],
    ['Spinach, raw', 'Bread, white, commercial', 'leafy greens < white bread'],
    ['Nuts, almonds', 'Sugars, granulated', 'almonds < sugar'],
  ];
  for (const [anti, pro, why] of pairs) {
    it(why, () => {
      expect(tagOf(anti)).toBeLessThan(tagOf(pro));
    });
  }

  it('reads honey, maple syrup and table sugar alike', () => {
    const t = [tagOf('Honey'), tagOf('Syrups, maple'), tagOf('Sugars, granulated')];
    expect(Math.max(...t) - Math.min(...t)).toBeLessThanOrEqual(0.2);
  });

  it('reads extra virgin olive oil more anti than the generic, mostly refined olive oil: its phenolics', () => {
    const tyr = (id: number) => nutrientsFor(FOODS.find((f) => f.fdcId === id)!, POLY)?.tyrosols_mg ?? 0;
    const score = (id: number) => scoreComposition([{ grams: 100, nutrients: nutrientsFor(FOODS.find((f) => f.fdcId === id)!, POLY), fdcId: id }])!.composition!;
    expect(tyr(92008112)).toBeGreaterThan(20); // extra virgin: hydroxytyrosol + tyrosol, mg/100 g
    expect(tyr(84006177)).toBeLessThan(5); // generic olive oil (folds USDA 171413): refined oil blended with some virgin oil
    expect(score(92008112)).toBeLessThan(score(84006177) - 0.2);
  });

  it('credits whole soy foods through their isoflavones, not a matrix term', () => {
    const tofu = FOODS.find((f) => f.fdcId === 172475)!;
    expect(nutrientsFor(tofu, POLY)?.isoflavones_mg).toBeGreaterThan(10);
    expect(foodClassOf(172475)?.matrix).toBeUndefined();
  });

  it('reads coconut oil at least as pro as butter: more saturated fat per kcal, less vitamin E', () => {
    const satPush = (prefix: string) => scoreComposition([item(prefix, 100)])!.contributions.find((c) => c.key === 'saturatedFat')!.push;
    expect(satPush('Oil, coconut')).toBeGreaterThanOrEqual(satPush('Butter, plain, no added salt'));
    expect(tagOf('Oil, coconut')).toBeGreaterThanOrEqual(tagOf('Butter, plain, no added salt'));
  });
});

describe('food classes cover the recipes', () => {
  it('classifies every recipe-used food that carries sugar by a rule other than the last resort', () => {
    const classes = (classesData as unknown as { foods: Record<string, { fsRule?: string }> }).foods;
    const files = import.meta.glob('../content/recipes/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const lastResort = new Set<number>();
    for (const text of Object.values(files)) for (const m of text.matchAll(/fdcId:\s*(\d+)/g)) if (classes[m[1]]?.fsRule === 'last-resort') lastResort.add(Number(m[1]));
    expect([...lastResort]).toEqual([]);
  });

  it('classifies every recipe-used food that carries sugar (no silent step-10 fallback)', () => {
    const files = import.meta.glob('../content/recipes/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const byId = new Map(FOODS.map((f) => [f.fdcId, f]));
    const missing = new Set<number>();
    for (const text of Object.values(files)) {
      for (const m of text.matchAll(/fdcId:\s*(\d+)/g)) {
        const id = Number(m[1]);
        const f = byId.get(id);
        if (f && (f.n?.sugar_g ?? 0) > 0 && foodClassOf(id)?.fs === undefined) missing.add(id);
      }
    }
    expect([...missing]).toEqual([]);
  });
});

describe('zero point', () => {
  it('reads the average diet (Shivappa 2014 Table 2 global means) as neutral to mildly pro', () => {
    // A day's intake as one composition: 2,056 kcal with the table's global mean fibre,
    // vitamins C and E, magnesium, saturated and trans fat and n-3 (as ALA). Free sugar
    // and carotenoids are not in the table, so they are left unknown.
    const day: NutrientVector = {
      energyKcal: 2056, fiber_g: 18.8, vitC_mg: 118.2, vitE_mg: 8.73, magnesium_mg: 310.1,
      satFat_g: 28.6, transFat_g: 3.15, ala_g: 1.06,
    };
    const s = scoreComposition([{ grams: 100, nutrients: day }])!;
    // The zero point holds protective nutrients at the average diet's density with NO limit
    // nutrients; the average diet exceeds the WHO saturated- and trans-fat limits (12.5 % and
    // 1.4 % of energy), so it lands on the mildly pro side, not at zero.
    expect(s.tag).toBeGreaterThan(PARAMS.bands.mildlyAntiMax);
    expect(s.tag).toBeLessThanOrEqual(PARAMS.bands.mildlyProMax);
  });
});

describe('dietary-AGE and ultra-processing penalties (outside the parameter table)', () => {
  const W = totalWeight();
  const age = PARAMS.adjustments.dietaryAge;
  const upf = PARAMS.adjustments.ultraProcessing;
  /** A 100 g food of `kcal` kcal/100 g carrying `cml` mg CML per 100 g (undefined = not measured). */
  const food = (kcal: number, cml?: number, grams = 100): FiiItem => ({
    grams,
    nutrients: { energyKcal: kcal, fat_g: kcal / 9, satFat_g: kcal / 90, ...(cml === undefined ? {} : { cml_mg: cml }) },
  });

  it('anchors on the Linkens 2022 arms: 2.63 mg/day at 2,004 kcal and 7.02 mg/day at 2,138 kcal', () => {
    const { center, unit } = ageAnchors();
    expect(center).toBeCloseTo((2.63 * 100) / 2004, 10);
    expect(center).toBeCloseTo(0.131, 3);
    expect(unit).toBeCloseTo((7.02 * 100) / 2138 - (2.63 * 100) / 2004, 10);
    expect(unit).toBeCloseTo(0.197, 3);
  });

  it('leaves the table’s total weight to the table: the penalties are not parameters', () => {
    expect(W).toBe(PARAMS.parameters.reduce((s, p) => s + p.weight, 0));
    expect(W).toBe(5.75);
    expect(PARAMS.parameters.map((p) => p.key)).not.toContain('dietaryAge');
    expect(PARAMS.parameters.map((p) => p.key)).not.toContain('ultraProcessing');
  });

  it('is zero at and below the low-AGE arm, and null when no ingredient reports CML', () => {
    const { center } = ageAnchors();
    expect(ageAdjustment([food(100, 0)])!.delta).toBe(0);
    expect(ageAdjustment([food(100, center)])!.delta).toBe(0);
    expect(ageAdjustment([food(100, center * 0.5)])!.z).toBe(0);
    expect(ageAdjustment([food(100)])).toBeNull();
  });

  it('grows with the CML density above the anchor and stops at its cap (largest effect ≈ 0.11)', () => {
    const { center, unit } = ageAnchors();
    const one = ageAdjustment([food(100, center + unit)])!;
    expect(one.z).toBeCloseTo(1, 10);
    expect(one.delta).toBeCloseTo(age.weight / (W * PARAMS.rawScale), 3);
    const capped = ageAdjustment([food(100, center + 10 * unit)])!;
    expect(capped.z).toBe(age.cap);
    expect(capped.delta).toBeCloseTo((age.weight * age.cap) / (W * PARAMS.rawScale), 3);
    expect(capped.delta).toBeGreaterThan(0.1);
    expect(capped.delta).toBeLessThan(0.12);
  });

  it('weights the penalty by the energy share of the ingredients that report CML (unknown, not zero)', () => {
    const { center, unit } = ageAnchors();
    const hi = center + unit; // z = 1 over the reporting ingredient
    const alone = ageAdjustment([food(100, hi)])!;
    const withUnknown = ageAdjustment([food(100, hi), food(100)])!;
    const withZero = ageAdjustment([food(100, hi), food(100, 0)])!;
    expect(withUnknown.coverage).toBeCloseTo(0.5, 10);
    expect(withUnknown.z).toBeCloseTo(alone.z, 10);
    expect(withUnknown.delta).toBeCloseTo(alone.delta / 2, 2);
    // A measured zero dilutes the density instead: the reporting pool now holds twice the energy.
    expect(withZero.coverage).toBe(1);
    expect(withZero.z).toBeCloseTo((hi / 2 - center) / unit, 10);
  });

  it('reads the ultra-processed energy share linearly from 25 % to 55 %, zero below and capped above', () => {
    const at = (pct: number) => upfAdjustment(pct)!;
    expect(upf.lowPct).toBe(25);
    expect(upf.highPct).toBe(55);
    expect(at(0).delta).toBe(0);
    expect(at(25).delta).toBe(0);
    expect(at(40).z).toBeCloseTo(upf.cap / 2, 10);
    expect(at(55).z).toBe(upf.cap);
    expect(at(100).z).toBe(upf.cap);
    expect(at(40).delta).toBeCloseTo((upf.weight * upf.cap) / 2 / (W * PARAMS.rawScale), 3);
    expect(at(100).delta).toBeCloseTo((upf.weight * upf.cap) / (W * PARAMS.rawScale), 3);
    expect(at(100).delta).toBeLessThan(0.12);
    expect(upfAdjustment(null)).toBeNull();
  });

  it('adds both penalties to the dish score and leaves the composition score alone', () => {
    const { center, unit } = ageAnchors();
    const items = [food(200, center + 10 * unit)];
    const plain = computeInflammationDetail(items.map((i) => ({ ...i, nutrients: { ...i.nutrients, cml_mg: undefined } })))!;
    const both = computeInflammationDetail(items, 0, undefined, undefined, { ultraProcessedPct: 100 })!;
    expect(both.composition).toBeCloseTo(plain.composition, 10);
    expect(both.ageAdjustment).toBeGreaterThan(0);
    expect(both.upfAdjustment).toBeGreaterThan(0);
    expect(both.score).toBeCloseTo(Math.round((plain.composition + both.ageAdjustment! + both.upfAdjustment!) * 10) / 10, 10);
    expect(plain.ageAdjustment).toBeUndefined();
    expect(plain.upfAdjustment).toBeUndefined();
  });

  it('reaches the engine through the cooked nutrient vector: measured pairs only, unknown otherwise', () => {
    const foods = (ageData as unknown as { foods: Record<string, Record<string, number>> }).foods;
    const egg = byDesc('Egg, whole, raw, fresh').fdcId!;
    expect(cmlFor(egg, 'fried')).toBe(foods[String(egg)].fried);
    expect(cmlFor(egg, 'baked')).toBeUndefined();
    const oil = byDesc('Oil, olive, Extra Virgin').fdcId!;
    expect(cmlFor(oil, 'fried')).toBe(0);
    expect(cmlFor(oil, null)).toBe(0);
    expect(cmlFor(byDesc('Oranges, raw, all commercial varieties').fdcId!, null, 'juiced')).toBeUndefined();
    expect(cmlFor(null, 'boiled')).toBeUndefined();
  });
});
