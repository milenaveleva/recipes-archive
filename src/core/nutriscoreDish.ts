/**
 * The Nutri-Score 2023 inputs of a whole dish: its per-100 g composition as eaten, its category
 * and its flags, assembled from the cooked ingredient lines and the per-food table
 * src/data/nutriscore-foods.json (scripts/build-nutriscore-foods.mjs). nutriscore.ts then grades
 * the inputs. All figures are estimates.
 *
 * Basis. The FAQ (V11 pp. 10–11) scores a recipe per 100 g of the dish once its ingredients are
 * cooked, with the yield of each ingredient. So the mass is every cooked food line plus every
 * water line the dish keeps (`liquid` absent or `kept`; `liquid: drained` water is poured off),
 * the water with zero nutrients except its own sodium. A water line cooked `steamed` is the water
 * under a steamer basket or in a pressure cooker: it never touches the food and is poured off or
 * boiled dry, so it is never part of the dish whatever its `liquid`. Water that ends up eaten in a
 * steamed dish carries the cooking of its own state instead (raw in a dough or a sauce, boiled
 * for a pan liquor that simmers with the food). A grain, pulse or pasta line cooked in
 * the recipe's own listed liquid (`liquid: kept`) carries that liquid in the water line, so its
 * own yield counts no absorbed water (cooking.ts). Cooking then removes water at dish level:
 *
 *   - liquid simmered or fried in the pot loses SIMMER_LOSS of its mass to evaporation;
 *   - a baked dough or batter loses the Bognár 2002 Table 31 baking loss of its mass (bread,
 *     cake and tart dough 10 %, biscuits 24 %, pizza 14 %, waffles 21 %), taken from the dough
 *     lines whose own yield is 1 and the dough's water, and never more water than they hold. A
 *     dough is a baked flour, meal, starch or unbaked ready dough (`dough` in the table), never a
 *     whole grain, pasta or tuber.
 *
 * Category (FAQ V11 pp. 16–21). For a recipe the FAQ says only that "the algorithm for general
 * foods may be used" (p. 11); reading a drink or a fat-rich dish on the algorithm of its food
 * category, and the 50 % limit for fats, which the FAQ gives for nuts and seeds only, are our own
 * extension: a Drink is a beverage; a dish more than half nuts, peanuts,
 * oil seeds and their products (coconut included, added oil not counted) is in the fats, oils,
 * nuts and seeds category; the FAQ defines the fats by product type ("fats and oils …
 * including cream, margarines, butters and oils") and leaves "mayonnaise and other cold
 * emulsified sauces" out, so a dish more than half oils, butter, margarine or cream (dairy or
 * plant) by mass is a fat unless it holds an egg or aquafaba emulsifier or is a cold emulsified
 * sauce (a vinaigrette, dressing or mayonnaise: named so in its title, or an uncooked dish with
 * a vinegar, citrus-juice or mustard line). A frozen dessert is a general food whatever it is made
 * of, cream, nuts or coconut milk (the 2022 committee report lists ice cream, dairy or not, and
 * sorbet as a food group of its own among the general foods); so is everything else. `nutriCategory` overrides.
 *
 * Flags. A beverage made only of plain water is water (the only beverage graded A); a
 * beverage with a non-nutritive sweetener takes the sweetener penalty (polyols excluded); a
 * dish more than half dairy cheese with no cereal, egg, pulse, fish or meat component is a
 * cheese preparation (FAQ V11 p. 16: quark and plant-based alternatives are not cheese; cheese
 * inside a composite dish is not); red meat caps protein when it is at least 20 % of the dish
 * and its largest component and the dish is not a sauce or soup (FAQ V11 pp. 18–19).
 *
 * FVL share (FAQ V11 pp. 44–48): each line's grams × its table factor (1, or 2 for dried or
 * concentrated produce) × its counted share, with the doubled weight in the denominator too;
 * a dried food whose cooking yield rehydrates it counts once, and a line that names a powdered,
 * freeze-dried or candied form counts 0 whatever its food record. Olive, avocado and soybean oils
 * count in the fats category only (FAQ V11 p. 30). The share is rounded to 1 dp (CALC 2024).
 *
 * Energy is computed with the EU Annex XIV factors (Regulation 1169/2011: 17 kJ/g available
 * carbohydrate and protein, 37 fat, 8 fibre, 29 alcohol, 13 organic acids, 10 polyols) from each line's macros,
 * else its stored kJ, else its kcal × 4.184.
 *
 * Missing values. A food that omits sugar, saturated fat, total fat or sodium takes the mean
 * concentration of the dish's foods that report it (seen-mass imputation, as NRF9.3 does);
 * a missing protein or fibre counts 0, so nothing unconfirmed is credited. `coverage` is the
 * least-reported share of the food mass; below MIN_COVERAGE no grade is published.
 */
import { availableCarbOf, energyKcalOf, KJ_PER_KCAL } from './nutrition';
import { computeNutriScore, fvlShare, type NutriCategory, type NutriResult } from './nutriscore';
import type { NutrientVector } from './types';
import { normalizeCourse } from './course';

/** One food's entry in src/data/nutriscore-foods.json. */
export interface NutriFood {
  /** FVL weight factor: 1 whole/minimally processed, 2 dried or concentrated; absent = 0. */
  fvl?: number;
  /** Counted produce share of a composite product (jam 0.35); absent = 1. */
  share?: number;
  /** Olive, avocado, soybean oil: counts in the FVL share of the fats category. */
  oilFvl?: number;
  class?: 'oil' | 'nut' | 'cheese' | 'nns' | 'redmeat' | 'water' | 'egg' | 'fish';
  group?: string;
  rule?: string;
  /** A flour, meal, starch or ready dough: the base of a baked dough that takes the baking loss. */
  dough?: boolean;
}
export type NutriFoodTable = Record<string, NutriFood>;

/** One cooked ingredient line as the dish assembly reads it. */
export interface NutriLine {
  /** Cooked, as-eaten grams. */
  grams: number | null;
  /** Grams as written, before the cooking yield. */
  rawGrams?: number | null;
  excludeFromNutrition?: boolean;
  /** Cooked per-100 g composition. */
  nutrients?: NutrientVector | null;
  nutri?: NutriFood | null;
  cooking?: string | null;
  liquid?: 'kept' | 'drained' | null;
  /** The line as written: a powder or freeze-dried form it names does not count as FVL. */
  raw?: string | null;
}

export interface NutriDishOptions {
  course?: string | null;
  /** Dish title: picks the Bognár baking loss of a baked dough (biscuits, pizza, waffles). */
  title?: string | null;
  /** Category override (frontmatter `nutriCategory`); absent = derived. */
  nutriCategory?: NutriCategory;
}

export interface NutriDishResult extends NutriResult {
  coverage: number;
  nnsPresent?: boolean;
  isWater?: boolean;
  isCheese?: boolean;
  redMeat?: boolean;
}

/** Below this least-reported share of the food mass the grade is withheld. */
export const MIN_COVERAGE = 0.8;

/**
 * Evaporation from a liquid simmered or fried in the dish: the share of the listed water that
 * leaves as steam. This is a design estimate, not a published default: Bognár 2002 (Part 1, II)
 * finds evaporation depends on pot, time and heat rather than batch size (about 160 g from a
 * covered 4 l pot of risotto in 16 min, 11–32 % of its 495–1500 g of water) and leaves the water
 * out of the recipe for that reason, which a per-100 g-as-eaten grade cannot do. 10 % sits at the
 * low end of that range, since recipes top a soup up to its consistency.
 */
export const SIMMER_LOSS = 0.1;

/** Bognár 2002 Part 1 Table 31 whole-dish baking yields (edible part ÷ raw dough). */
export const BAKING_YIELD = {
  bread: 0.9, // rye, wheat, wholemeal and mixed breads, 0.90
  cake: 0.9, // spice, marble, short, lemon and almond cakes 0.89–0.92; yeast cake 0.86–0.88; tarts 0.83–0.92
  biscuit: 0.76, // biscuits, short crust 0.80, flaky 0.72
  pizza: 0.86, // pizza Margherita 0.86, with salami 0.85
  waffle: 0.79, // waffles 0.78–0.79
} as const;

/** A title naming a thin, dry bake (shared with the AGE dial's `bakeKindOf`). */
export const BISCUIT_TITLE = /\b(cookies?|biscuits?|crackers?|biscotti|shortbread|snickerdoodles?|macaroons?|amaretti|gingersnaps?|crispbread|grissini|breadsticks?|rusks?|florentines?|wafers?)\b/i;
const PIZZA = /\b(pizzas?|flatbreads?|focaccia|calzones?|panzerotti|pide|lahmacun)\b/i;
const WAFFLE = /\bwaffles?\b/i;

/** Bognár baking yield for a baked dough in a dish with this course and title. */
export function bakingYieldFor(course: string | null | undefined, title: string | null | undefined): number {
  const t = title ?? '';
  if (BISCUIT_TITLE.test(t)) return BAKING_YIELD.biscuit;
  if (PIZZA.test(t)) return BAKING_YIELD.pizza;
  if (WAFFLE.test(t)) return BAKING_YIELD.waffle;
  return normalizeCourse(course) === 'dessert' ? BAKING_YIELD.cake : BAKING_YIELD.bread;
}

/** A title that names a cold emulsified sauce (FAQ V11: not in the fats category). */
const COLD_EMULSION_TITLE = /\b(vinaigrettes?|dressings?|mayo|mayonnaise|aioli|aïoli|allioli|remoulade|rémoulade)\b/i;
/** A frozen dessert made mostly of cream is an ice cream, a general food, not a cream. */
const FROZEN_DESSERT = /\b(ice[- ]cream|gelato|semifreddo|sorbet|granita|kulfi|iced desserts?|nice cream|popsicles?|ice lollies|ice pops?|lollies)\b/i;
/** "Frozen" names a frozen dessert only beside a dessert word (frozen herb-butter cubes are a fat). */
const FROZEN = /\bfrozen\b/i;
const DESSERT_WORD = /\b(desserts?|yog(?:h)?urts?|creams?|custards?|bananas?|cheesecakes?|mousses?|cakes?|b[uû]che|pies?|bonbons?|treats?|bark|bites|drops|dots|bars?|slush(?:ies)?|sweets?)\b/i;
/** A parfait is a frozen dessert only when frozen (a chicken-liver or whipped-cream parfait is not). */
const PARFAIT = /\bparfaits?\b/i;
const FROZEN_CONTEXT = /\b(frozen|iced|glac[eé]e?|semifreddo)(?![a-z])/i;

/** What follows these words accompanies the dish or is what it is served on, not the dish. */
const ACCOMPANIMENT = /\s(?:for|with|on|over)\s.*$/i;

/** A title naming a frozen dessert as the dish itself (not a "topping for ice cream"). */
export function isFrozenDessertTitle(title: string | null | undefined): boolean {
  const t = (title ?? '').replace(ACCOMPANIMENT, '');
  if (FROZEN_DESSERT.test(t)) return true;
  if (FROZEN.test(t) && DESSERT_WORD.test(t)) return true;
  return PARFAIT.test(t) && FROZEN_CONTEXT.test(t);
}
/** An acid or emulsifying line that makes an uncooked oil mixture a vinaigrette. */
const EMULSION_ACID = /\b(vinegar|lemon juice|lime juice|juice of|juiced|mustard)\b/i;

/**
 * A cold emulsified sauce (vinaigrette, dressing, mayonnaise), which the FAQ keeps out of the
 * fats category: its title names one, or no line is cooked and one is vinegar, citrus juice or
 * mustard.
 */
export function isColdEmulsifiedSauce(lines: NutriLine[], title?: string | null): boolean {
  if (title && COLD_EMULSION_TITLE.test(title)) return true;
  const eaten = lines.filter((l) => !l.excludeFromNutrition && (l.grams ?? 0) > 0);
  // Only a liquid oil makes a vinaigrette: butter, margarine or cream with a squeeze of lemon
  // stays a fat (a compound butter, a lemon cream).
  const fatGrams = (pred: (rule: string) => boolean) => eaten.reduce((g, l) => g + (l.nutri?.class === 'oil' && pred(l.nutri.rule ?? '') ? l.grams ?? 0 : 0), 0);
  const solidOrCream = (r: string) => r === 'fat' || r === 'cream';
  const liquidOil = fatGrams((r) => !solidOrCream(r));
  const otherFat = fatGrams(solidOrCream);
  return liquidOil > 0 && liquidOil >= otherFat
    && eaten.every((l) => l.cooking == null || l.cooking === 'raw') && eaten.some((l) => l.raw != null && EMULSION_ACID.test(l.raw));
}

/** EU Annex XIV energy (kJ) per 100 g of a composition, or null without energy data. */
export function euEnergyKj(n: NutrientVector): number | null {
  const avail = availableCarbOf(n);
  if (n.protein_g != null && n.fat_g != null && avail != null) {
    return 17 * avail + 17 * n.protein_g + 37 * n.fat_g + 8 * (n.fiber_g ?? 0) + 29 * (n.alcohol_g ?? 0) + 13 * (n.organicAcids_g ?? 0) + 10 * (n.polyol_g ?? 0);
  }
  if (n.energyKj != null && Number.isFinite(n.energyKj)) return n.energyKj;
  const kcal = energyKcalOf(n);
  return kcal != null ? kcal * KJ_PER_KCAL : null;
}

const STARCH_BASE = new Set(['out:cereal', 'out:maize', 'out:tuber', 'out:chestnut-flour', 'nut:flour', 'out:soy-pulse-processed']);
const isWaterLine = (l: NutriLine) => l.nutri?.class === 'water';
const PROCESSED_FORM = /\b(powder(?:ed)?|freeze[- ]dried|lyophili[sz]ed|candied|crystalli[sz]ed|glac[eé])\b/i;
/** A food the table marks as a dough base (flour, meal, starch, ready dough): baked, it loses water. */
export const isDoughFood = (e: NutriFood | null | undefined) => e?.dough === true;
const isDough = (l: NutriLine) => l.cooking === 'baked' && isDoughFood(l.nutri);

/** The Nutri-Score of a dish from its cooked lines, or null when nothing can be profiled. */
export function dishNutriScore(lines: NutriLine[], options: NutriDishOptions = {}): NutriDishResult | null {
  type Neg = 'sugar' | 'satFat' | 'fat' | 'sodium';
  const neg: Record<Neg, { sum: number; seen: number }> = {
    sugar: { sum: 0, seen: 0 }, satFat: { sum: 0, seen: 0 }, fat: { sum: 0, seen: 0 }, sodium: { sum: 0, seen: 0 },
  };
  let kj = 0, protein = 0, proteinSeen = 0, fiber = 0, fiberSeen = 0;
  let foodMass = 0, waterMass = 0, waterSodium = 0;
  let fvlGrams = 0, oilFvlGrams = 0, fvlExtra = 0;
  let oil = 0, nut = 0, cheese = 0, redMeat = 0, largestOther = 0;
  let nns = false, emulsifier = false, compositeBase = false;
  let simmeredWater = 0, doughMass = 0, doughWater = 0, bakedWater = 0;
  const course = normalizeCourse(options.course);
  const hasDough = lines.some((l) => !l.excludeFromNutrition && isDough(l));

  for (const l of lines) {
    const g = l.grams;
    if (g == null || !(g > 0)) continue;
    const n = l.nutrients;
    if (l.excludeFromNutrition || isWaterLine(l)) {
      // A water line the dish keeps: mass, its sodium, and its share of the cooking loss.
      // Steamer water is never eaten (see the header).
      if (!isWaterLine(l) || l.liquid === 'drained' || l.cooking === 'steamed') continue;
      waterMass += g;
      if (n?.sodium_mg != null && Number.isFinite(n.sodium_mg)) waterSodium += (n.sodium_mg * g) / 100;
      // Water mixed into a baked dough or batter (written raw or baked) bakes off with it.
      if (hasDough && (l.cooking == null || l.cooking === 'raw' || l.cooking === 'baked')) bakedWater += g;
      else if (l.cooking === 'boiled' || l.cooking === 'fried' || l.cooking === 'microwaved') simmeredWater += g;
      continue;
    }
    if (!n) continue;
    const e = euEnergyKj(n);
    if (e == null) continue; // no energy value: cannot be profiled, must not dilute the density
    const f = g / 100;
    kj += e * f;
    foodMass += g;
    const add = (k: Neg, v: number | null | undefined) => {
      if (v == null || !Number.isFinite(v)) return;
      neg[k].sum += v * f;
      neg[k].seen += g;
    };
    add('sugar', n.sugar_g ?? negligibleZero(n, 'sugar'));
    add('satFat', n.satFat_g ?? negligibleZero(n, 'satFat'));
    add('fat', n.fat_g);
    add('sodium', n.sodium_mg);
    if (n.protein_g != null && Number.isFinite(n.protein_g)) { protein += n.protein_g * f; proteinSeen += g; }
    const fib = n.fiber_g ?? negligibleZero(n, 'fiber');
    if (fib != null && Number.isFinite(fib)) { fiber += fib * f; fiberSeen += g; }

    const nf = l.nutri ?? {};
    const share = nf.share ?? 1;
    let factor = nf.fvl ?? 0;
    // The form the line itself names wins over its food record (FAQ V11 p. 45: powders,
    // freeze-dried and candied produce do not count).
    if (factor > 0 && l.raw && PROCESSED_FORM.test(l.raw)) factor = 0;
    // A dried food whose cooking yield rehydrates it is counted once, at its cooked mass.
    if (factor === 2 && l.rawGrams != null && g > l.rawGrams * 1.05) factor = 1;
    if (factor > 0) {
      fvlGrams += g * share * factor;
      fvlExtra += g * share * (factor - 1);
    }
    if (nf.oilFvl) oilFvlGrams += g;
    switch (nf.class) {
      case 'oil': oil += g; break;
      case 'nut': nut += g; break;
      case 'cheese': cheese += g; break;
      case 'redmeat': redMeat += g; break;
      case 'nns': nns = true; break;
    }
    if (nf.class !== 'redmeat') largestOther = Math.max(largestOther, g);
    if (nf.class === 'egg') emulsifier = true;
    if (STARCH_BASE.has(nf.rule ?? '') || /^7\.10/.test(nf.group ?? '') || nf.class === 'redmeat' || nf.class === 'fish' || nf.class === 'egg') compositeBase = true;

    if (hasDough && l.cooking === 'baked' && Math.abs(g - (l.rawGrams ?? g)) < 1e-6) {
      doughMass += g;
      if (n.water_g != null && Number.isFinite(n.water_g)) doughWater += (n.water_g * g) / 100;
    }
  }
  if (!(foodMass > 0)) {
    // Plain water (and ice): the only beverage graded A.
    if (waterMass > 0 && (options.nutriCategory ?? (course === 'drink' ? 'beverage' : null)) === 'beverage') {
      return { ...computeNutriScore({ energyKj: 0, sugars_g: 0, satFat_g: 0, salt_g: ((waterSodium / waterMass) * 100 / 1000) * 2.5, protein_g: 0, fiber_g: 0, fvlPercent: 0, isWater: true }, 'beverage'), coverage: 1, isWater: true };
    }
    return null;
  }

  // Dish-level cooking loss: evaporation from simmered liquid, baking loss from the dough.
  const simmerLoss = simmeredWater * SIMMER_LOSS;
  const bakeLoss = doughMass + bakedWater > 0
    ? Math.min((1 - bakingYieldFor(options.course, options.title)) * (doughMass + bakedWater), doughWater + bakedWater)
    : 0;
  const mass = foodMass + waterMass - simmerLoss - bakeLoss;

  // Seen-mass imputation for the nutrients to limit; protein and fibre are never imputed.
  const imputed = (k: Neg) => (neg[k].seen > 0 ? neg[k].sum * (foodMass / neg[k].seen) : 0);
  const per100 = (v: number) => (v / mass) * 100;
  const fat = per100(imputed('fat'));
  const satRaw = per100(imputed('satFat'));
  const satFat = neg.fat.seen > 0 ? Math.min(satRaw, fat) : satRaw;
  const sodiumMg = imputed('sodium') + waterSodium;

  // Category and flags.
  let category: NutriCategory;
  if (options.nutriCategory) category = options.nutriCategory;
  else if (course === 'drink') category = 'beverage';
  else if (isFrozenDessertTitle(options.title)) category = 'general';
  else if (nut / mass > 0.5) category = 'fat-oil-nut-seed';
  else if (oil / mass > 0.5 && !emulsifier && !isColdEmulsifiedSauce(lines, options.title)) category = 'fat-oil-nut-seed';
  else category = 'general';

  const fvlNumerator = fvlGrams + (category === 'fat-oil-nut-seed' ? oilFvlGrams : 0);
  const fvlPct = fvlShare((fvlNumerator / (mass + fvlExtra)) * 100);

  const isWater = false; // a beverage holding any food is not plain water (flavoured water is not A)
  const isCheese = category === 'general' && cheese / mass > 0.5 && !compositeBase;
  const isRedMeat = category === 'general' && redMeat / mass >= 0.2 && redMeat >= largestOther && course !== 'sauce' && course !== 'soup';
  const nnsPresent = category === 'beverage' && nns;

  const coverage = Math.min(neg.sugar.seen, neg.satFat.seen, neg.sodium.seen, proteinSeen, fiberSeen) / foodMass;

  const r = computeNutriScore(
    {
      energyKj: per100(kj),
      sugars_g: per100(imputed('sugar')),
      satFat_g: satFat,
      salt_g: (per100(sodiumMg) / 1000) * 2.5,
      protein_g: per100(protein),
      fiber_g: per100(fiber),
      fvlPercent: fvlPct,
      totalFat_g: fat,
      nnsPresent,
      isWater,
      isCheese,
      isRedMeat,
    },
    category,
  );
  const out: NutriDishResult = { ...r, coverage: Math.round(coverage * 100) / 100 };
  if (nnsPresent) out.nnsPresent = true;
  if (isWater) out.isWater = true;
  if (isCheese) out.isCheese = true;
  if (isRedMeat) out.redMeat = true;
  return out;
}

/**
 * 0 for a field the food omits but a reported parent value caps below the amount EU labelling
 * lets a producer declare as zero (Regulation 1169/2011 tolerance guidance: < 0.5 g sugars or
 * fibre, < 0.1 g saturates per 100 g) — sugars cannot exceed the available carbohydrate,
 * saturates cannot exceed total fat, fibre cannot exceed carbohydrate — else undefined.
 */
export function negligibleZero(n: NutrientVector, f: 'sugar' | 'satFat' | 'fiber'): number | undefined {
  const below = (v: number | null | undefined, limit: number) => v != null && Number.isFinite(v) && v >= 0 && v < limit;
  if (f === 'sugar') return below(availableCarbOf(n), 0.5) ? 0 : undefined;
  if (f === 'satFat') return below(n.fat_g, 0.1) ? 0 : undefined;
  return below(n.carbs_g, 0.5) ? 0 : undefined;
}
