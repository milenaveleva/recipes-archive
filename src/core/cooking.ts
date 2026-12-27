/**
 * Cooking: from an ingredient's RAW weight and raw per-100 g composition to the cooked,
 * as-eaten state every score is computed on — the ingredient-based recipe calculation
 * with yield and retention factors (Reinivuo & Laitinen 2007; EuroFIR standardised
 * recipe calculation):
 *
 *   nutrient total (cooked) = raw grams / 100 × raw per-100 g value × retention factor
 *   cooked mass             = raw grams × yield factor
 *
 * Retention factors (src/data/retention-factors.json) come from the USDA Table of
 * Nutrient Retention Factors Release 6 (2007) for the vitamins and minerals it tabulates,
 * and from Bognár 2002 Part 2 for protein, fat, carbohydrate, dietary fibre and organic acids and the
 * vitamins and trace minerals Release 6 does not tabulate; yield factors
 * (src/data/cooking-yields.json) come from Bognár 2002 weight-yield tables or USDA
 * raw/cooked record pairs. Both are built by scripts/build-retention.mjs. The fat factor
 * also applies to every fat fraction (fatty acids, EPA, DHA, ALA, cholesterol), the
 * carbohydrate factor to the available carbohydrate, sugars and polyols, and energy is
 * recomputed from the retained macronutrients with the Regulation (EU) 1169/2011 factors.
 * Polyphenols take the Phenol-Explorer retention factors (polyphenolRetention) in every heated
 * food, also one with no factor group (olive oil, cocoa, fresh herbs, tofu, honey). The mass
 * change is booked as water, and never below zero water: a food cannot lose more water
 * than it has.
 *
 * Two kinds of cell depend on the line, not only on the food:
 *   - `liquid: kept` (the cooking liquid is eaten, as in a soup, stew or curry) takes the
 *     group's `kept` cell for boiling: USDA's "water used" codes and Bognár's whole-dish
 *     (B) column, so what leaches into the liquid stays in the dish. A food that absorbs its
 *     cooking water (grains, pasta, pulses, porridge meals, dried produce) then takes no
 *     absorbed water into its own mass, because the recipe's counted liquid line carries
 *     that mass (`absorbedWaterYield`).
 *   - a frozen vegetable cooked from frozen takes the group's `frozen` cell (USDA's
 *     "cooked from frozen" codes).
 *
 * Frying: the cooking fat is its own recipe ingredient (oil, butter), so the fat a fried
 * food absorbs is counted on that line; a frying bath carries its eaten share as
 * `eatenFraction`, derived from the fried food's Bognár fat uptake (fryingOil.ts). Bognár's fried-food yields include the absorbed fat, so the fat uptake of
 * the food's category (Bognár 2002 Part 2, `fatUptake`) is taken out of its own cooked
 * mass, which would otherwise count the absorbed fat twice as mass. The eaten frying fat
 * loses vitamin E to oxidation at frying heat (`FRYING_OIL_VITAMIN_E`).
 *
 * A food whose matched record is already a cooked/prepared form ("Pasta, cooked",
 * "Lentils, canned") is returned unchanged whatever its method — its composition is
 * already as-eaten, so applying factors again would count the cooking twice.
 *
 * Every figure is an estimate.
 */
import retentionData from '../data/retention-factors.json';
import polyphenolRetentionData from '../data/polyphenol-retention.json';
import yieldData from '../data/cooking-yields.json';
import type { NutrientVector } from './types';

export const COOKING_METHODS = [
  'raw',
  'boiled',
  'steamed',
  'baked',
  'grilled',
  'fried',
  'blanched',
  'microwaved',
] as const;
/**
 * How an ingredient is cooked. `boiled` covers simmered / poached / cooked in liquid;
 * `baked` covers oven-roasted; `fried` covers pan-fried / sautéed / stir-fried /
 * deep-fried. A missing method means `raw`.
 */
export type CookingMethod = (typeof COOKING_METHODS)[number];

/** Whether a value is one of the cooking-method enum strings. */
export function isCookingMethod(v: unknown): v is CookingMethod {
  return typeof v === 'string' && (COOKING_METHODS as readonly string[]).includes(v);
}

/**
 * Factor groups of retention-factors.json / cooking-yields.json, plus `none` — foods with
 * no vitamin, mineral or yield factors (fats and oils, spices, sweets, beverages, baked products,
 * sauces, soy products), which keep everything but their polyphenols.
 *
 * There is no meat or poultry group: the bundled food dataset carries no land meat (beef,
 * pork, lamb, poultry, sausages), so the factor tables hold none either. A meat-category
 * record falls through to `none` and is scored as-is; adding meat foods means adding a
 * `meat` group with USDA Release 6 meat retention and yield factors.
 */
export type CookingGroup =
  | 'leafy-veg' | 'root-veg' | 'other-veg' | 'tomato' | 'potato' | 'sweet-potato' | 'mushroom' | 'dried-veg'
  | 'legume-dry' | 'grain' | 'oats' | 'pasta' | 'flour'
  | 'egg' | 'milk' | 'cheese' | 'plant-milk'
  | 'fish-lean' | 'fish-fatty' | 'shellfish'
  | 'fruit' | 'citrus' | 'dried-fruit' | 'nuts-seeds'
  | 'none';

/** The food fields the group lookup reads (a FoodRecord satisfies this). */
export interface CookableFood {
  fdcId?: number | null;
  description: string;
  category?: string;
  n?: NutrientVector | null;
}

// A matched record that is already a cooked or otherwise prepared form. A tofu "prepared with
// calcium sulfate" or nigari is raw: the words name its coagulant.
const PREPARED =
  /\b(cooked|boiled|baked|roasted|dry-roasted|oil-roasted|fried|stir-fried|deep-fried|sauteed|sautéed|steamed|grilled|broiled|toasted|canned|stewed|microwaved|poached|scrambled|omelet|hard-boiled|braised|blanched|heated|prepared(?! with (?:calcium|nigari)))\b/i;

/** Whether a food record's composition is already as-eaten (cooked/canned/prepared). */
export function isPreparedFood(description: string): boolean {
  return PREPARED.test(description);
}

const SHELLFISH = /\b(crustaceans?|mollusks?|molluscs?|shrimps?|prawns?|crabs?|lobsters?|mussels?|clams?|oysters?|scallops?|squid|octopus|crayfish|crawfish|cuttlefish|langoustines?)\b/i;
const MUSHROOM = /\b(mushrooms?|shiitake|chanterelles?|morels?|enoki|portabella|portobello|shimeji|maitake|truffles?|fungi)\b/i;
const LEAFY =
  /\b(spinach|kale|chard|collards?|lettuce|cabbage|bok choy|pak[- ]?choi|pak choy|arugula|rocket|greens|watercress|cress|endive|escarole|radicchio|amaranth leaves|dandelion|sorrel|purslane|lambsquarters|leaves|nettles?|mizuna|komatsuna|tatsoi)\b/i;
const ROOT =
  /\b(carrots?|beets?|beetroots?|turnips?|parsnips?|radish(es)?|daikon|celeriac|rutabagas?|onions?|shallots?|garlic|leeks?|kohlrabi|ginger ?root|horseradish|jicama|salsify|fennel|scallions?|spring onions?|taro|cassava|burdock|lotus root|water ?chestnuts?|celery)\b/i;
const CITRUS = /\b(oranges?|lemons?|limes?|grapefruits?|tangerines?|mandarins?|clementines?|pomelos?|kumquats?|yuzu|citrus)\b/i;
const PASTA = /\b(pasta|noodles?|spaghetti|macaroni|lasagna|lasagne|vermicelli|udon|soba|ramen|somen|orzo|gnocchi|fettuccine|linguine|penne|fusilli|harusame|kuzukiri|bean threads?)\b/i;
/** Starch noodles filed under vegetables or legumes (glass noodles, harusame, kuzukiri, bean threads). */
const STARCH_NOODLE = /\b(noodles?|vermicelli|harusame|kuzukiri|bean threads?)\b/i;
const FLOUR = /\b(flour|meal|bran|germ|starch|cornstarch|semolina|cornmeal|masa|breadcrumbs?|wheat gluten|dough|rice paper)\b/i;
/**
 * Cereal foods that are ready to eat, or already hold their water: baked, popped or puffed
 * grain, pastry, seitan and set polenta take up no cooking water, so they carry no factors.
 */
const READY_CEREAL = /\b((?<!for )pastry|gingersnaps?|cookies?|biscuits?|crackers?|taco shells?|corn ?flakes|puffed|popcorn|unpopped|seitan|polenta, hydrated)\b/i;
/** A plant drink (oat, soy, almond … milk or drink), heated like milk. */
const PLANT_MILK = /\b(almond|oat|soy|soya|rice|coconut|cashew|hazelnut|hemp|pea|macadamia|spelt|quinoa)[- ]?(based )?(milk|drink|beverage)s?\b|\b(milk|drink|beverage)s?, (almond|oat|soy|soya|rice|coconut|cashew|hazelnut|hemp|pea|macadamia)\b|\bsoymilk\b/i;
const NOT_PLANT_DRINK = /\b(canned|cream|powder|condensed|yogh?urt|dessert|cheese)\b/i;
/**
 * Below this water (g / 100 g) a fruit, vegetable, mushroom or seaweed record is a dried
 * form (raisins, dried apricots, sun-dried tomatoes, dried shiitake, kombu, onion flakes):
 * fresh produce carries well above it, and a fresh-food yield on a dried food would book
 * more water lost than the food holds.
 */
export const DRIED_WATER_G = 30;
const LEGUME_NON_PULSE = /\b(tofu|tempeh|soymilk|soy milk|miso|natto|hummus|sauce|butter|flour|protein|meat|burger|okara|yuba|spread|sprouted|frankfurter|bacon|sausage)\b/i;

/**
 * The cooking factor group for a food: by its USDA category string first, then name
 * rules within the category (leafy / root / tomato / potato within vegetables; pasta /
 * flour / oats within cereals; shellfish vs fish by fat; dry pulses vs soy products
 * within legumes). Category strings are FoodData Central's food groups, which the
 * national-table records (MEXT, Ciqual) reuse.
 */
export function cookingGroupOf(food: CookableFood | null | undefined): CookingGroup {
  if (!food) return 'none';
  const d = food.description;
  const c = food.category ?? '';
  if (/Fats and Oils/.test(c)) return 'none';
  if (PLANT_MILK.test(d) && !NOT_PLANT_DRINK.test(d)) return 'plant-milk';
  if (/Dairy and Egg/.test(c)) {
    if (/^egg\b|\beggs?,/i.test(d)) return 'egg';
    if (/\b(butter|ghee)\b/i.test(d)) return 'none';
    if (/\bcheese\b/i.test(d)) return 'cheese';
    return 'milk';
  }
  if (/Fish|Shellfish/.test(c)) {
    if (SHELLFISH.test(d)) return 'shellfish';
    return (food.n?.fat_g ?? 0) > 5 ? 'fish-fatty' : 'fish-lean';
  }
  if (/Nut and Seed/.test(c)) return 'nuts-seeds';
  if (/Vegetables|Legumes/.test(c) && STARCH_NOODLE.test(d)) return 'pasta';
  if (/Legumes/.test(c)) {
    if (/\bpeanuts?\b/i.test(d)) return 'nuts-seeds';
    if (LEGUME_NON_PULSE.test(d)) return 'none';
    return /\b(mature seeds|dry|dried|raw|lentils?|split)\b/i.test(d) ? 'legume-dry' : 'none';
  }
  if (/Cereal Grains/.test(c)) {
    if (READY_CEREAL.test(d)) return 'none';
    if (PASTA.test(d)) return 'pasta';
    if (/\boats?\b|\boatmeal\b/i.test(d) && !FLOUR.test(d)) return 'oats';
    if (FLOUR.test(d)) return 'flour';
    return 'grain';
  }
  const water = food.n?.water_g;
  const dried = water != null && Number.isFinite(water) && water < DRIED_WATER_G;
  if (/Vegetables|Mushrooms/.test(c)) {
    if (dried) return 'dried-veg';
    if (/Mushrooms/.test(c) || MUSHROOM.test(d)) return 'mushroom';
    if (/\bsweet ?potato(es)?\b|\byams?\b/i.test(d)) return 'sweet-potato';
    if (/^potato(es)?\b/i.test(d)) return 'potato';
    if (/\btomato(es)?\b/i.test(d)) return 'tomato';
    if (LEAFY.test(d)) return 'leafy-veg';
    if (ROOT.test(d)) return 'root-veg';
    return 'other-veg';
  }
  if (/Fruits/.test(c)) {
    if (dried) return 'dried-fruit';
    return CITRUS.test(d) ? 'citrus' : 'fruit';
  }
  return 'none';
}

/** NutrientVector fields that carry a retention factor; every other field is kept whole. */
type RetainedField = keyof NutrientVector;

interface RetentionEntry {
  rf: Partial<Record<RetainedField, number>>;
}
interface YieldEntry {
  yield: number;
}
interface YieldOverride {
  group: string;
  method: string;
  match: string;
  yield: number;
}

type RetentionCells = Record<string, RetentionEntry>;
const RETENTION = (retentionData as unknown as {
  groups: Record<string, { methods: RetentionCells; kept?: RetentionCells; frozen?: RetentionCells }>;
}).groups;
const YIELDS = (yieldData as unknown as {
  groups: Record<string, { methods: Record<string, YieldEntry>; fatUptake?: Record<string, { g: number }> }>;
}).groups;
const OVERRIDES = ((yieldData as unknown as { overrides: YieldOverride[] }).overrides).map((o) => ({
  ...o,
  re: new RegExp(o.match, 'i'),
}));

/** Whether the water a food cooked in stays in the dish (`kept`) or is poured off (`drained`). */
export type CookingLiquid = 'kept' | 'drained';

/** What a recipe line adds to the food and method: whether its cooking liquid is eaten, and its starch form. */
export interface CookingContext {
  liquid?: CookingLiquid | null;
  /** 'dough': flour shaped into dough (pasta, dumplings) rather than stirred into a porridge or sauce. */
  starchForm?: string | null;
  /** A frying fat used as a deep-frying bath (the line says so), not a pan or sauté fat. */
  deepFry?: boolean;
}

/** A line that names deep frying (a fryer or a deep bath), as against pan or shallow frying. */
export const DEEP_FRY_LINE = /\b(?:deep[- ]?fr\w*|fryer)\b/i;

const FROZEN = /\bfrozen\b/i;

/**
 * Which retention cell a food × method × line takes: `kept` when the line's cooking liquid is
 * eaten and the group tabulates a liquid-eaten cell for the method, else `frozen` for a frozen
 * record the group tabulates a cooked-from-frozen cell for, else the group's own cell.
 */
export function retentionVariant(
  food: CookableFood | null | undefined,
  group: CookingGroup,
  method: CookingMethod,
  ctx: CookingContext = {},
): 'kept' | 'frozen' | 'methods' {
  if (ctx.liquid === 'kept' && RETENTION[group]?.kept?.[method]) return 'kept';
  if (FROZEN.test(food?.description ?? '') && RETENTION[group]?.frozen?.[method]) return 'frozen';
  return 'methods';
}

/** Retention factor per nutrient for a group × method ({} = full retention); `variant` picks a kept-liquid or cooked-from-frozen cell. */
export function retentionFor(
  group: CookingGroup,
  method: CookingMethod,
  variant: 'kept' | 'frozen' | 'methods' = 'methods',
): Partial<Record<RetainedField, number>> {
  if (method === 'raw' || group === 'none') return {};
  return RETENTION[group]?.[variant]?.[method]?.rf ?? RETENTION[group]?.methods[method]?.rf ?? {};
}

/** The polyphenol subclass fields that take a cooking retention factor. */
export const POLYPHENOL_FIELDS = ['anthocyanidins_mg', 'flavan3ols_mg', 'flavanones_mg', 'flavones_mg', 'flavonols_mg', 'tyrosols_mg', 'isoflavones_mg'] as const;
type PolyRetention = {
  fallback: number;
  classMethod: Record<string, Record<string, { rf: number; foods: number }>>;
  foods: Record<string, Record<string, Record<string, number>>>;
};
const POLY_RF = polyphenolRetentionData as unknown as PolyRetention;

/**
 * Retention of one polyphenol subclass when a food is cooked by a method, in three tiers
 * (src/data/polyphenol-retention.json, from the Phenol-Explorer retention-factor tables): the
 * factor measured for this food, the match on food and polyphenol Rothwell 2015 asks for; where
 * there is none, our own extension: the subclass × method median across foods, else the median
 * domestic-cooking retention (0.45–0.70, midpoint 0.575). For extra virgin olive oil the last
 * agrees with the 0.60 of its phenolics left at 120 °C; at 170 °C 0.25 is left (Lozano-Castellón 2020).
 */
export function polyphenolRetention(fdcId: number | null | undefined, field: string, method: CookingMethod): number {
  if (method === 'raw') return 1;
  const food = fdcId != null ? POLY_RF.foods[String(fdcId)]?.[field]?.[method] : undefined;
  if (food != null) return food;
  return POLY_RF.classMethod[field]?.[method]?.rf ?? POLY_RF.fallback;
}

/** Groups whose boiled yield is water the food absorbs from its cooking liquid. */
const ABSORBING: ReadonlySet<CookingGroup> = new Set(['grain', 'oats', 'pasta', 'legume-dry', 'flour', 'dried-fruit', 'dried-veg']);

/**
 * The yield of a food that absorbs its cooking liquid, given where that liquid is counted. With
 * the liquid poured off or left out of the recipe (a drained or unset line, the water line
 * excluded), the absorbed water enters the dish only through the yield, so the full yield
 * applies. With `liquid: kept` the recipe's counted liquid line already carries that mass, so
 * the absorbed part of the yield is 1; a mass loss for another reason (a yield below 1) stays.
 */
export function absorbedWaterYield(group: CookingGroup, tabulated: number, liquid: CookingLiquid | null | undefined): number {
  if (liquid !== 'kept' || !ABSORBING.has(group)) return tabulated;
  return Math.min(1, tabulated);
}

/**
 * Cooked mass ÷ raw mass for a food × method (1 = no change); name overrides win. A porridge
 * override (cornmeal, semolina) does not apply to flour shaped into dough (`starchForm: dough`),
 * which takes the group's own yield.
 */
export function yieldFor(
  food: CookableFood | null | undefined,
  group: CookingGroup,
  method: CookingMethod,
  ctx: CookingContext = {},
): number {
  if (method === 'raw' || group === 'none') return 1;
  const desc = food?.description ?? '';
  const dough = group === 'flour' && ctx.starchForm === 'dough';
  const o = dough ? undefined : OVERRIDES.find((x) => x.group === group && x.method === method && x.re.test(desc));
  const tabulated = o ? o.yield : YIELDS[group]?.methods[method]?.yield ?? 1;
  return absorbedWaterYield(group, tabulated, ctx.liquid);
}

/** Fat a food absorbs when fried, g per 100 g raw food (Bognár 2002 Part 2), 0 for another method. */
export function fatUptakeFor(group: CookingGroup, method: CookingMethod): number {
  return fatUptakeTabulated(group, method) ?? 0;
}

/** The tabulated fat uptake (g per 100 g raw food), or null when Bognár gives none for the group. */
export function fatUptakeTabulated(group: CookingGroup, method: CookingMethod): number | null {
  return YIELDS[group]?.fatUptake?.[method]?.g ?? null;
}

export interface CookedIngredient {
  /** Cooking group the factors came from (`none` = passed through). */
  group: CookingGroup;
  /** Cooked mass ÷ raw mass applied. */
  yieldFactor: number;
  /** As-eaten mass (g). */
  cookedGrams: number;
  /** Absolute nutrient amounts in the cooked ingredient (per-100 g fields × grams/100, retained). */
  nutrientsTotal: NutrientVector;
  /** The cooked composition per 100 g of cooked mass. */
  cookedPer100: NutrientVector;
  /** The retained nutrients per 100 g of RAW mass (losses applied, no water change). */
  retainedPer100Raw: NutrientVector;
}

/**
 * Apply a cooking method to one ingredient: per-nutrient retention on the totals, the
 * group's (or the food's name-specific) yield on the mass. `raw`, a missing method, a
 * already-prepared food record are the identity; a `none`-group food only loses polyphenols.
 */
/**
 * Whether cooking factors actually change a food: a cooked method on a food that has a
 * factor group and is not already a prepared record. False means `applyCooking` is the
 * identity — the test behind crediting the retention/yield tables as a data source.
 */
export function cookingApplies(
  food: CookableFood | null | undefined,
  method: CookingMethod | null | undefined,
): boolean {
  if (!food || !method || method === 'raw') return false;
  if (isPreparedFood(food.description)) return false;
  return cookingGroupOf(food) !== 'none' || fryingFatApplies(food, method);
}

/** Whether a line's polyphenols are heated: any cooked food whose record is not already the cooked form. */
export function heatsPolyphenols(food: CookableFood | null | undefined, method: CookingMethod | null | undefined): boolean {
  return !!food && !!method && method !== 'raw' && !isPreparedFood(food.description);
}

export function applyCooking(
  grams: number,
  per100Raw: NutrientVector,
  food: CookableFood | null | undefined,
  method: CookingMethod | null | undefined,
  ctx: CookingContext = {},
): CookedIngredient {
  const m: CookingMethod = method ?? 'raw';
  const group: CookingGroup = cookingApplies(food, m) ? cookingGroupOf(food) : 'none';
  const rf: Partial<Record<RetainedField, number>> = { ...retentionFor(group, m, retentionVariant(food, group, m, ctx)) };
  // Folate as DFE takes the folate factor (the tables tabulate folate once).
  if (rf.folate_ug != null && rf.folateDfe_ug == null) rf.folateDfe_ug = rf.folate_ug;
  if (heatsPolyphenols(food, m)) {
    for (const f of POLYPHENOL_FIELDS) if (per100Raw[f] != null) rf[f] = polyphenolRetention(food?.fdcId, f, m);
  }
  // The eaten share of a frying fat loses part of its vitamin E at frying heat.
  if (fryingFatApplies(food, m)) rf.vitE_mg = ctx.deepFry ? FRYING_OIL_VITAMIN_E.deep : FRYING_OIL_VITAMIN_E.pan;
  // The fat factor holds for every fat fraction; sugars and polyols go with the carbohydrate.
  if (rf.fat_g != null) for (const f of FAT_FRACTIONS) if (rf[f] == null) rf[f] = rf.fat_g;
  if (rf.carbs_g != null) for (const f of ['sugar_g', 'polyol_g'] as const) if (rf[f] == null) rf[f] = rf.carbs_g;

  const retainedPer100Raw: NutrientVector = {};
  for (const [k, v] of Object.entries(per100Raw) as [RetainedField, number | undefined][]) {
    if (v == null) continue;
    retainedPer100Raw[k] = Number.isFinite(v) ? v * (rf[k] ?? 1) : v;
  }
  // Carbohydrate is stored as total carbohydrate (available + fibre): each part takes its own factor.
  const carbs = per100Raw.carbs_g;
  if (carbs != null && Number.isFinite(carbs) && (rf.carbs_g != null || rf.fiber_g != null)) {
    const fibre = Math.min(carbs, Number.isFinite(per100Raw.fiber_g) ? (per100Raw.fiber_g as number) : 0);
    retainedPer100Raw.carbs_g = (carbs - fibre) * (rf.carbs_g ?? 1) + fibre * (rf.fiber_g ?? 1);
  }
  // Energy follows the macronutrients lost (Regulation (EU) 1169/2011 factors).
  const lost = macroEnergyLost(per100Raw, retainedPer100Raw);
  if (lost.kcal > 0) {
    if (Number.isFinite(per100Raw.energyKcal)) retainedPer100Raw.energyKcal = Math.max(0, (per100Raw.energyKcal as number) - lost.kcal);
    if (Number.isFinite(per100Raw.energyKj)) retainedPer100Raw.energyKj = Math.max(0, (per100Raw.energyKj as number) - lost.kj);
  }

  // Bognár's fried-food yield includes the fat the food absorbs, which the frying-fat line counts.
  let yieldFactor = yieldFor(food, group, m, ctx) - fatUptakeFor(group, m) / 100;
  // A food cannot lose more water than it holds: the yield never drops below its retained solids.
  const water = per100Raw.water_g;
  if (water != null && Number.isFinite(water) && group !== 'none') {
    const solids = (Object.entries(retainedPer100Raw) as [RetainedField, number][])
      .filter(([k]) => MASS_FIELDS.has(k))
      .reduce((t, [, v]) => t + (Number.isFinite(v) ? v : 0), 0);
    const drySolids = Math.min(100 - water, solids > 0 ? solids : 100 - water);
    yieldFactor = Math.max(yieldFactor, drySolids / 100);
  }
  const cookedGrams = grams * yieldFactor;
  // The mass change is water (evaporated or absorbed); never below zero.
  if (water != null && Number.isFinite(water) && grams > 0) {
    retainedPer100Raw.water_g = Math.max(0, water + (100 * (cookedGrams - grams)) / grams);
  }

  const nutrientsTotal: NutrientVector = {};
  const cookedPer100: NutrientVector = {};
  for (const [k, v] of Object.entries(retainedPer100Raw) as [RetainedField, number][]) {
    nutrientsTotal[k] = (v * grams) / 100;
    cookedPer100[k] = cookedGrams > 0 ? (v * grams) / cookedGrams : v;
  }
  return { group, yieldFactor, cookedGrams, nutrientsTotal, cookedPer100, retainedPer100Raw };
}

/**
 * Vitamin E (α-tocopherol) left in a fat used once for frying, by kind of frying. Deep frying
 * 0.85: the low end of the 85–90 % of α-tocopherol olive and sunflower oils kept after their first
 * domestic deep frying of potatoes, where deep frying kept more than pan frying (Andrikopoulos
 * 2002). Pan or shallow frying and sautéing 0.75: pan-frying bread lost at most 30 % of the oil's
 * tocopherols (Fišnar 2014) and stir-frying rapeseed oil 24.5 % of its α-tocopherol (Zhou 2019).
 * Oven roasting has no measured retention and takes none; reused frying oil loses far more (15–40 %
 * left by the eighth use, Andrikopoulos 2002), which a single recipe does not model. Bognár 2002
 * tabulates no frying-fat factors.
 */
export const FRYING_OIL_VITAMIN_E = { deep: 0.85, pan: 0.75 } as const;

/** Whether a line is a fat or oil heated as the frying medium (fried, sautéed, stir-fried). */
export function fryingFatApplies(food: CookableFood | null | undefined, method: CookingMethod | null | undefined): boolean {
  return !!food && method === 'fried' && /Fats and Oils/.test(food.category ?? '') && !isPreparedFood(food.description);
}

/** Fields carried in the lipid fraction: they take the fat retention factor. */
const FAT_FRACTIONS = [
  'satFat_g', 'monoFat_g', 'polyFat_g', 'transFat_g', 'epa_g', 'dha_g', 'ala_g',
  'fa4_0_g', 'fa6_0_g', 'fa8_0_g', 'fa10_0_g', 'fa12_0_g', 'cholesterol_mg',
] as const satisfies readonly RetainedField[];
/** The proximate solids (g / 100 g) besides water, for the no-negative-water floor. */
const MASS_FIELDS: ReadonlySet<RetainedField> = new Set(['protein_g', 'fat_g', 'carbs_g', 'alcohol_g']);

/** Energy (kcal, kJ per 100 g raw) of the protein, fat, available carbohydrate, fibre and organic acids a cooking step lost. */
function macroEnergyLost(raw: NutrientVector, kept: NutrientVector): { kcal: number; kj: number } {
  const d = (k: RetainedField) => {
    const a = raw[k];
    const b = kept[k];
    return Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, (a as number) - (b as number)) : 0;
  };
  const fibreLost = d('fiber_g');
  const availLost = Math.max(0, d('carbs_g') - fibreLost);
  const protein = d('protein_g');
  const fat = d('fat_g');
  const acids = d('organicAcids_g');
  return {
    kcal: protein * 4 + fat * 9 + availLost * 4 + fibreLost * 2 + acids * 3,
    kj: protein * 17 + fat * 37 + availLost * 17 + fibreLost * 8 + acids * 13,
  };
}

/** Line text saying the ingredient is added already cooked ("cooked rice", "leftover pasta", "1 can beans"). */
const ALREADY_COOKED_TEXT =
  /\b(?:cooked|pre-?cooked|leftover|left-over|canned|tinned)\b|\b\d+(?:[.,]\d+)?\s*(?:x\s*)?(?:cans?|tins?)\b|\b(?:cans?|tins?)\s+of\b/;

/**
 * Suggested method for a freshly matched ingredient. A line that says the ingredient is
 * already cooked or canned starts `raw`: its written weight is the as-eaten weight, so a
 * yield factor (which converts a RAW weight) must not apply on top — the author should
 * pick a cooked record for it. Otherwise dry staples (dry pulses, grains, oats, pasta)
 * are boiled unless the line says they are drained (a canned/pre-cooked form), an
 * explicit cooking word in the line names its method, and everything else starts raw.
 */
export function suggestCooking(text: string, food: CookableFood | null | undefined): CookingMethod {
  const t = text.toLowerCase();
  if (ALREADY_COOKED_TEXT.test(t)) return 'raw';
  if (food && !isPreparedFood(food.description) && !/\bdrained\b/.test(t)) {
    const g = cookingGroupOf(food);
    if (g === 'legume-dry' || g === 'grain' || g === 'oats' || g === 'pasta') return 'boiled';
  }
  if (/\bblanched\b/.test(t)) return 'blanched';
  if (/\bsteamed\b/.test(t)) return 'steamed';
  if (/\b(boiled|simmered|poached)\b/.test(t)) return 'boiled';
  if (/\b(grilled|broiled|charred)\b/.test(t)) return 'grilled';
  if (/\b(roasted|baked)\b/.test(t)) return 'baked';
  if (/\b(fried|sauteed|sautéed|stir-fried)\b/.test(t)) return 'fried';
  if (/\bmicrowaved\b/.test(t)) return 'microwaved';
  return 'raw';
}
