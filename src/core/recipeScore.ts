/**
 * Assemble a stored recipe's ingredients into the compute engine's shapes and
 * produce its full precomputed nutrition block (macros + the six scores). This is
 * the single source of the ingredient→score assembly, shared by:
 *   - the /add authoring island (addLib.ts imports `nutrientsFor`/`withNutriFoods`/`dataSourcesFor`),
 *   - the rescorer (scripts/rescore-recipes.mjs, via the compiled core),
 *   - the build-time reproducibility check (recipeScore.repro.test.ts).
 *
 * Ingredients are stored RAW (raw food record, raw weight) with a cooking method; this
 * assembly turns each into its cooked, as-eaten state (cooking.ts: per-nutrient retention
 * + mass yield) before any engine sees it, so macros and every score read the cooked dish.
 *
 * Because all three go through here, a stored block can always be regenerated from
 * the same food data + engine that authored it — the guarantee the reproducibility
 * test enforces. Framework-free: it takes the food lookup + curated scoring as
 * arguments rather than importing the datasets, so it runs in the browser, in Node,
 * and under Vitest unchanged.
 */
import { bakeKindOf, cmlFor, type AgeTable, type BakeKind, type CmlValue } from './dietaryAge';
import { availableCarbOf, computeMacros, type MacroComputation } from './nutrition';
import { computeScores, type ScoredIngredient, type ScoreResult, type ScoreOptions } from './score';
import type { FoodRecord } from './match';
import { applyCooking, cookingApplies, DEEP_FRY_LINE, isCookingMethod, type CookingContext, type CookingMethod } from './cooking';
import type { NutrientVector, ResolvedIngredient } from './types';
import { PREPS, type Prep } from './fii';
import { computeFodmap, fodmapKey, type FodmapLine, type FodmapResult, type FodmapTable } from './fodmap';
import { juiceIngredient, juicedGrams } from './juice';
import type { NutriFood, NutriFoodTable } from './nutriscoreDish';

const isPrep = (v: unknown): v is Prep => typeof v === 'string' && (PREPS as readonly string[]).includes(v);

/** The GI of a food in one form or cooking state (scripts/match-gi.mjs). */
export interface GiVariant {
  gi: number;
  giIdentity?: string;
  giConfidence?: string;
}

/** How a starch is eaten, when its form changes its GI. */
export const STARCH_FORMS = ['dough', 'biscuit', 'mashed'] as const;
export type StarchForm = (typeof STARCH_FORMS)[number];
export const isStarchForm = (v: unknown): v is StarchForm =>
  typeof v === 'string' && (STARCH_FORMS as readonly string[]).includes(v);

/** Per-food scoring metadata (GI, written by scripts/match-gi.mjs; Nutri-Score entry merged in by `withNutriFoods`). */
export interface FoodScoring {
  gi?: number;
  giSource?: string;
  /**
   * Basis of `gi` (Louie 2015 ladder): measured = the food's own Atkinson value;
   * related = a closely related tested food; subgroup = a subgroup median; minor = GI 0 for
   * herbs, spices and other minor carbohydrate sources (Sluik 2016); low-carb = GI 0 under
   * 2.5 g glycemic carbohydrate per 100 g; none = no glycemic carbohydrate.
   */
  giConfidence?: string;
  /** The reviewed food identity (src/data/gi-identities.json) the GI is drawn from. */
  giIdentity?: string;
  /** Set when the record has no reviewed identity and carries its name's suggestion. */
  giUnreviewed?: boolean;
  /** GI when eaten as boiled dough, baked into a biscuit, mashed, or juiced. */
  giForms?: Partial<Record<StarchForm | 'juice' | 'canned', GiVariant>>;
  /** GI by cooking method, where the method changes it (potato baked, fried …). */
  giCooking?: Partial<Record<CookingMethod, GiVariant>>;
  /** Non-glycemic carbohydrate inside available carbohydrate, g / 100 g raw (fructans, GOS, organic acids). */
  ngc?: number;
  /** GI of the food's polyols (Livesey 2003). */
  polyolGi?: number;
  /** The food's Nutri-Score entry (src/data/nutriscore-foods.json): FVL factor, class. */
  nutri?: NutriFood;
}

/**
 * The curated scoring map with each food's Nutri-Score entry merged in, so every reader of
 * `foodScoring` (rescorer, reproducibility test, recipe-page slice, /add island) passes one map.
 */
export function withNutriFoods(scoring: Record<string, FoodScoring>, nutriFoods: NutriFoodTable): Record<string, FoodScoring> {
  const out: Record<string, FoodScoring> = { ...scoring };
  for (const [id, e] of Object.entries(nutriFoods)) out[id] = { ...out[id], nutri: e };
  return out;
}

/** What an ingredient line says about how its food is eaten. */
export interface GiLine {
  starchForm?: string | null;
  cooking?: CookingMethod | string | null;
  prep?: string | null;
  /** The pulse was bought canned, stored as its dry equivalent. */
  canned?: boolean | null;
}

/**
 * The GI a food takes in one ingredient line. GI is a property of the food as eaten: a
 * flour rolled into pasta, baked into a biscuit or a potato mashed (`starchForm`), a
 * juiced fruit (`prep: juiced`), a pulse bought canned (`canned`), and a potato baked rather than boiled (`cooking`) each
 * take their own measured value when the food's identity has one; otherwise the line
 * takes the food's default as-eaten GI.
 */
export function giFor(scoring: FoodScoring | undefined, line: GiLine = {}): { gi: number | null; measured: boolean } {
  const form = isStarchForm(line.starchForm) ? scoring?.giForms?.[line.starchForm] : undefined;
  const juice = line.prep === 'juiced' ? scoring?.giForms?.juice : undefined;
  const canned = line.canned === true ? scoring?.giForms?.canned : undefined;
  // A line with no cooking method is raw, the stored convention.
  const cooked = scoring?.giCooking?.[(line.cooking || 'raw') as CookingMethod];
  const v = form ?? juice ?? canned ?? cooked ?? scoring;
  return { gi: v?.gi ?? null, measured: isMeasuredGi(v) };
}

/** Whether a GI is the food's own measured Atkinson value (not a related food, a median or a default). */
export function isMeasuredGi(scoring: { giConfidence?: string } | undefined): boolean {
  return scoring?.giConfidence === 'measured';
}

/**
 * Share of a food's available carbohydrate that is not glycemic (fructans, GOS and
 * organic acids a by-difference table counts as carbohydrate; scripts/lib/gi-ngc.mjs),
 * read against the raw record so it carries over to the cooked state unchanged.
 */
export function nonGlycemicShare(scoring: FoodScoring | undefined, food: FoodRecord | undefined): number {
  const ngc = scoring?.ngc;
  if (!ngc || !(ngc > 0) || !food?.n) return 0;
  const avail = availableCarbOf(food.n);
  return avail && avail > 0 ? Math.min(1, ngc / avail) : 0;
}

/** One food's polyphenol subclass contents (src/data/polyphenols.json) and β-carotene (src/data/beta-carotene.json). */
export type PolyphenolEntry = Partial<Record<(typeof BIOACTIVE_FIELDS)[number] | (typeof FILL_ONLY_FIELDS)[number], number>> & { source?: string };
/** The polyphenol subclass fields merged into a food's nutrient vector. */
export const POLYPHENOL_FIELDS = [
  'anthocyanidins_mg', 'flavan3ols_mg', 'flavanones_mg', 'flavones_mg', 'flavonols_mg', 'tyrosols_mg', 'isoflavones_mg',
] as const;
/** Every side-table field merged into a food's nutrient vector: the polyphenol subclasses and β-carotene. */
export const BIOACTIVE_FIELDS = [...POLYPHENOL_FIELDS, 'betaCarotene_ug'] as const;
/**
 * Carotenoids the food's own record carries; a side-table value (an assumed zero, polyphenols.json)
 * only fills a field the record leaves unreported, never replaces a measured one.
 */
export const FILL_ONLY_FIELDS = ['betaCryptoxanthin_ug', 'luteinZeaxanthin_ug', 'lycopene_ug'] as const;
/** Per-fdcId side-table values (bioactiveTable of polyphenols.json and beta-carotene.json). */
export type PolyphenolTable = Record<string, PolyphenolEntry | string>;

/**
 * One side table from polyphenols.json and beta-carotene.json, the shape nutrientsFor reads:
 * per fdcId the polyphenol subclasses plus `betaCarotene_ug` where the food has a value.
 */
export function bioactiveTable(polyphenols: unknown, betaCarotene: unknown): PolyphenolTable {
  const out: PolyphenolTable = {};
  for (const [k, v] of Object.entries(polyphenols as Record<string, unknown>)) if (!k.startsWith('_') && v && typeof v === 'object') out[k] = { ...(v as PolyphenolEntry) };
  for (const [k, v] of Object.entries(betaCarotene as Record<string, unknown>)) {
    if (k.startsWith('_') || !v || typeof v !== 'object') continue;
    const bc = (v as { betaCarotene_ug?: number }).betaCarotene_ug;
    if (!Number.isFinite(bc)) continue;
    const prev = out[k];
    out[k] = { ...(prev && typeof prev === 'object' ? prev : {}), betaCarotene_ug: bc };
  }
  return out;
}

/** Per-100g nutrients for a matched food, with its side-table bioactives merged in (inflammation input). */
export function nutrientsFor(food: FoodRecord | undefined, polyphenols: PolyphenolTable): NutrientVector | null {
  if (!food?.n) return null;
  const poly = food.fdcId != null ? polyphenols[String(food.fdcId)] : undefined;
  if (!poly || typeof poly !== 'object') return food.n;
  const extra: Partial<NutrientVector> = {};
  for (const f of BIOACTIVE_FIELDS) if (Number.isFinite(poly[f])) extra[f] = poly[f];
  for (const f of FILL_ONLY_FIELDS) if (Number.isFinite(poly[f]) && !Number.isFinite(food.n[f])) extra[f] = poly[f];
  return { ...food.n, ...extra };
}

/** The subset of a stored ingredient the assembly reads. */
export interface StoredScoringIngredient {
  grams?: number | null;
  fdcId?: number | null;
  excludeFromNutrition?: boolean;
  /** Original ingredient line — scanned for NOVA processing markers. */
  raw?: string | null;
  /** Parsed food name — the marker text when `raw` is empty. */
  item?: string | null;
  /** How the ingredient is cooked; missing = raw. */
  cooking?: CookingMethod | null;
  /** How the starch is eaten: 'dough' (boiled pasta dough), 'biscuit' (baked into a biscuit), 'mashed'. */
  starchForm?: StarchForm | null;
  /** Whether the fruit or vegetable is blended or juiced (re-classifies its sugars as free). */
  prep?: Prep | null;
  /**
   * Whether the line's cooking liquid is eaten with it (`kept`) or poured off (`drained`): a
   * water line counts in the Nutri-Score dish mass unless drained (nutriscoreDish.ts); a kept
   * line takes the liquid-eaten retention cell and, for a grain, pulse or pasta, no absorbed-water
   * yield (cooking.ts); FODMAP retention reads it too (fodmap.ts).
   */
  liquid?: 'kept' | 'drained' | null;
  /** The pulse was bought canned (FODMAP retention of a drained canned pulse). */
  canned?: boolean | null;
  /** An excluded aromatic simmered in the dish's liquid and lifted out: counted by the FODMAP estimate only. */
  infused?: boolean | null;
}

/** Pick the scoring fields from a stored frontmatter ingredient — shared by the
 *  rescorer and the reproducibility test so both feed the assembly identically. The
 *  grams are the eaten share (`eatenFraction`). */
export function storedScoringFields(ing: Record<string, unknown>): StoredScoringIngredient {
  const grams = ing.grams as number | null | undefined;
  const eaten = typeof ing.eatenFraction === 'number' ? ing.eatenFraction : 1;
  return {
    grams: grams != null ? grams * eaten : grams,
    fdcId: ing.fdcId as number | null | undefined,
    excludeFromNutrition: ing.excludeFromNutrition as boolean | undefined,
    raw: ing.raw as string | null | undefined,
    item: ing.item as string | null | undefined,
    cooking: isCookingMethod(ing.cooking) ? ing.cooking : undefined,
    starchForm: isStarchForm(ing.starchForm) ? ing.starchForm : undefined,
    prep: isPrep(ing.prep) ? ing.prep : undefined,
    liquid: ing.liquid === 'kept' || ing.liquid === 'drained' ? ing.liquid : undefined,
    canned: ing.canned === true ? true : undefined,
    infused: ing.infused === true ? true : undefined,
  };
}

/**
 * An ingredient's cooked, as-eaten view for the engines: the cooked mass and the cooked
 * composition per 100 g of that mass (so mass × concentration = the retained totals, and
 * the Nutri-Score / NRF per-100 g basis is the summed cooked mass). The Food Inflammation
 * Index reads the same composition per 100 kcal, which cancels the water change, so it
 * sees the nutrient losses but never a dilution (boiled pasta scores as dry pasta less
 * its retention losses). A juiced fruit or vegetable on its whole-food record is first taken
 * as the juice it yields (juice.ts). Excluded, weightless or unmatched ingredients pass through.
 * `line` is the ingredient text (a line naming the juice already weighs the juice); `ctx` carries
 * the line's `liquid` (whether the cooking liquid is eaten) and `starchForm` (cooking.ts).
 */
export function cookIngredient(
  grams: number | null,
  nutrients: NutrientVector | null,
  food: FoodRecord | undefined,
  cooking: CookingMethod | null | undefined,
  excluded?: boolean,
  prep?: Prep | null,
  line?: string | null,
  ctx: CookingContext = {},
): { grams: number | null; nutrients: NutrientVector | null } {
  if (excluded || grams == null || !(grams > 0) || !nutrients) return { grams, nutrients };
  ({ grams, nutrients } = juiceIngredient(grams, nutrients, food, prep, line));
  if (grams == null || !nutrients || !cooking || cooking === 'raw') return { grams, nutrients };
  const c = applyCooking(grams, nutrients, food, cooking, { ...ctx, deepFry: ctx.deepFry ?? DEEP_FRY_LINE.test(line ?? '') });
  return { grams: c.cookedGrams, nutrients: c.cookedPer100 };
}

/** Recipe-level scoring context (servings, course, title, Nutri-Score category override). */
export interface RecipeScoringOptions extends ScoreOptions {
  servings: number;
}

/** The AGE table and what the dish's flour is baked into. */
export interface LineAge {
  table: AgeTable;
  bake: BakeKind;
}

/**
 * The line's CML per 100 g of its scored mass. The table gives it per 100 g as eaten, water
 * absorbed. A line whose cooking liquid stays in the dish keeps its dry mass, because the liquid
 * line carries the water (cooking.ts `absorbedWaterYield`), so its value is scaled up to the mass
 * the food reaches with that water.
 */
export function lineCml(
  age: LineAge,
  grams: number | null,
  food: FoodRecord | undefined,
  line: Pick<StoredScoringIngredient, 'fdcId' | 'cooking' | 'prep' | 'liquid' | 'starchForm' | 'raw' | 'item'>,
  scoredGrams: number | null,
): CmlValue | undefined {
  const v = cmlFor(age.table, line.fdcId, line.cooking, line.prep, age.bake);
  if (!v || line.liquid !== 'kept' || !scoredGrams) return v;
  const soaked = cookIngredient(grams, food?.n ?? null, food, line.cooking, false, line.prep, line.raw || line.item, { starchForm: line.starchForm }).grams;
  return soaked != null && soaked > scoredGrams ? { ...v, mg: (v.mg * soaked) / scoredGrams } : v;
}

/** One matched ingredient → the scoring engine's shape, cooked (adds GI + FVL + NOVA + marker text). */
export function toScored(
  ing: StoredScoringIngredient,
  foodById: Map<number, FoodRecord>,
  foodScoring: Record<string, FoodScoring>,
  polyphenols: PolyphenolTable,
  age?: LineAge,
): ScoredIngredient {
  const food = ing.fdcId != null ? foodById.get(ing.fdcId) : undefined;
  const s = ing.fdcId != null ? foodScoring[String(ing.fdcId)] : undefined;
  const cooked = cookIngredient(ing.grams ?? null, nutrientsFor(food, polyphenols), food, ing.cooking, ing.excludeFromNutrition, ing.prep, ing.raw || ing.item, { liquid: ing.liquid, starchForm: ing.starchForm });
  const g = giFor(s, ing);
  const cml = age && !ing.excludeFromNutrition ? lineCml(age, ing.grams ?? null, food, ing, cooked.grams) : undefined;
  return {
    grams: cooked.grams,
    rawGrams: ing.grams ?? null,
    excludeFromNutrition: ing.excludeFromNutrition,
    fdcId: ing.fdcId ?? null,
    prep: ing.prep ?? null,
    cooking: ing.cooking ?? null,
    nutrients: cooked.nutrients,
    ...(cml ? { cml } : {}),
    gi: g.gi,
    giMeasured: g.measured,
    giNonGlycemicShare: nonGlycemicShare(s, food),
    polyolGi: s?.polyolGi ?? null,
    nutri: s?.nutri ?? null,
    liquid: ing.liquid ?? null,
    nova: food?.nova ?? null,
    raw: ing.raw || ing.item || null,
    item: ing.item || null,
    foodDescription: food?.description ?? null,
  };
}

/** One matched ingredient → the macro engine's shape (cooked mass + cooked per-100g nutrients). */
export function toResolved(
  ing: StoredScoringIngredient,
  foodById: Map<number, FoodRecord>,
): ResolvedIngredient {
  const food = ing.fdcId != null ? foodById.get(ing.fdcId) : undefined;
  const cooked = cookIngredient(ing.grams ?? null, food?.n ?? null, food, ing.cooking, ing.excludeFromNutrition, ing.prep, ing.raw || ing.item, { liquid: ing.liquid, starchForm: ing.starchForm });
  return {
    grams: cooked.grams,
    excludeFromNutrition: ing.excludeFromNutrition,
    nutrients: cooked.nutrients,
  };
}

export interface RecipeScore {
  macro: MacroComputation;
  scores: ScoreResult;
}

/**
 * The FODMAP estimate's ingredient lines: the raw grams (a juiced line's juice share, juice.ts)
 * with the food's FODMAP components (src/data/fodmap.json), its class and how it is cooked. A
 * matched food with no FODMAP entry leaves the dish without an estimate (null), so a gap never
 * reads as "low".
 */
export function fodmapFor(
  ingredients: StoredScoringIngredient[],
  servings: number,
  table: FodmapTable,
  foodById?: Map<number, FoodRecord>,
): FodmapResult | null {
  const lines: FodmapLine[] = [];
  for (const ing of ingredients) {
    if ((ing.excludeFromNutrition && !ing.infused) || ing.fdcId == null || !(ing.grams && ing.grams > 0)) continue;
    const e = table[fodmapKey(table, ing.fdcId, `${ing.raw ?? ''} ${ing.item ?? ''}`)];
    if (!e) return null;
    const [fructan_g, gos_g, fructose_g, glucose_g, lactose_g, sorbitol_g, mannitol_g] = e.v;
    lines.push({
      rawGrams: juicedGrams(ing.grams, foodById?.get(ing.fdcId), ing.prep, ing.raw || ing.item),
      fodmap: { fructan_g, gos_g, fructose_g, glucose_g, lactose_g, sorbitol_g, mannitol_g },
      foodClass: e.c,
      cooking: ing.cooking ?? null,
      liquid: ing.liquid ?? null,
      canned: ing.canned === true,
      quality: e.q,
    });
  }
  return computeFodmap(lines, servings);
}

/** Recompute a recipe's macros + eight scores from its stored ingredients + food data. */
export function scoreRecipe(
  ingredients: StoredScoringIngredient[],
  options: RecipeScoringOptions,
  foodById: Map<number, FoodRecord>,
  foodScoring: Record<string, FoodScoring>,
  polyphenols: PolyphenolTable,
  fodmapTable?: FodmapTable,
  ageTable?: AgeTable,
): RecipeScore {
  const { servings, ...scoreOptions } = options;
  const age = ageTable && { table: ageTable, bake: bakeKindOf(options.course, options.title) };
  const macro = computeMacros(
    ingredients.map((ing) => toResolved(ing, foodById)),
    servings,
  );
  const scores: ScoreResult = macro.contributingCount
    ? computeScores(
        ingredients.map((ing) => toScored(ing, foodById, foodScoring, polyphenols, age)),
        servings,
        scoreOptions,
      )
    : {};
  if (fodmapTable && macro.contributingCount) {
    const fodmap = fodmapFor(ingredients, servings, fodmapTable, foodById);
    if (fodmap) scores.fodmap = fodmap;
  }
  return { macro, scores };
}

/**
 * Credit line per national food-composition table, keyed by the table tag a matched food's
 * `source` or `src` names (scripts/build-food-db.mjs), in the merge's table order.
 */
export const NATIONAL_TABLE_CREDITS: Record<string, string> = {
  'UK-COFID': 'McCance and Widdowson\'s Composition of Foods Integrated Dataset 2021 (CoFID)',
  'FR-CIQUAL': 'ANSES Ciqual French food composition table 2025',
  'AU-AFCD': 'FSANZ Australian Food Composition Database Release 3',
  'CA-CNF': 'Canadian Nutrient File 2026 (Health Canada)',
  'DE-BLS': 'Bundeslebensmittelschlüssel (BLS) 4.0 (Max Rubner-Institut 2025)',
  'CH-SWISS': 'Swiss Food Composition Database (FSVO)',
  'SE-SLV': 'Livsmedelsverket Swedish food composition database',
  'NO-MVT': 'Matvaretabellen 2026 (Norwegian Food Safety Authority)',
  'FI-FINELI': 'Fineli Finnish food composition database Release 20 (THL)',
  'DK-FRIDA': 'Frida Danish Food Composition Database 6.1 (DTU Food Institute)',
  'PT-INSA': 'Fonte: Base de Dados da Composição de Alimentos. Instituto Nacional de Saúde Doutor Ricardo Jorge, I. P.- INSA. v 7.1 - 2026',
  'IT-CREA': 'Tabelle di composizione degli alimenti, Aggiornamento 2019 (CREA Centro di ricerca Alimenti e Nutrizione, L. Marletta e E. Camilli)',
  'JP-MEXT': 'MEXT Standard Tables of Food Composition in Japan 2020 (8th revised edition), 2023 supplement',
  'TW-FDA': 'Taiwan FDA Food Nutrition Database',
  'BR-TACO': 'TACO Tabela Brasileira de Composição de Alimentos, 4th ed. (NEPA/UNICAMP)',
};

/** Credit line for the inflammation score (inflammatory-potential estimate). */
export const INFLAMMATION_CREDIT = 'Inflammatory potential (estimate; pooled composition per 100 kcal); USDA Flavonoid Database R3.3; Phenol-Explorer';
/** Credit line for the aromatic adjustment, emitted only when it applies. */
export const AROMATIC_CREDIT = 'Aromatic adjustment (Shivappa 2014 effect scores, direction and relative size)';
/** Credit line for the dietary-AGE dial, emitted when a line has a measured CML. */
export const DIETARY_AGE_CREDIT = 'Dietary AGEs (estimate): CML values on the Scheijen 2016 scale (Scheijen 2016, Hull 2012 and others); Linkens 2022 low- and high-AGE diet arms';

/** Credit line for the cooking retention + yield tables (cooking.ts). */
export const FODMAP_CREDIT = 'FODMAP estimate (Varney 2017 cut-offs; per-food values from national food tables and published analyses, listed in scripts/lib/fodmap/README.md)';

/** Credit line for the GI tables every food identity cites. */
export const GI_CREDIT = 'GI: Atkinson 2021 and Atkinson 2008 international tables (ISO 26642 method); Livesey 2003 polyol GIs';

export const COOKING_FACTORS_CREDIT = 'USDA Nutrient Retention Factors Release 6 (2007); Bognár 2002 cooking yields';

/**
 * Provenance strings for a nutrition block: the base USDA table, each national table a
 * non-excluded ingredient's matched food comes from (in NATIONAL_TABLE_CREDITS order, so
 * the list is stable), the cooking factor tables when at least one contributing
 * ingredient actually had retention/yield applied (`cookingApplies`), and one line per
 * score present. Credits follow every table the matched food's values come from (its `src`,
 * else its own `source`); per-field gap-fill provenance is not a matched-food source and is
 * not credited here.
 */
export function dataSourcesFor(
  scores: ScoreResult,
  ingredients: StoredScoringIngredient[],
  foodById: Map<number, FoodRecord>,
): string[] {
  const sources = ['USDA FoodData Central'];
  const matched = ingredients
    .filter((i) => !i.excludeFromNutrition && i.fdcId != null)
    .map((i) => ({ ing: i, food: foodById.get(i.fdcId!) }));
  const used = new Set(matched.flatMap((m) => m.food?.src ?? [m.food?.source]));
  for (const [tag, credit] of Object.entries(NATIONAL_TABLE_CREDITS)) if (used.has(tag)) sources.push(credit);
  const cooked = matched.some(
    ({ ing, food }) => ing.grams != null && ing.grams > 0 && food?.n != null && cookingApplies(food, ing.cooking),
  );
  if (cooked) sources.push(COOKING_FACTORS_CREDIT);
  if (scores.glycemic) sources.push(GI_CREDIT);
  if (scores.nutriScore) sources.push('Nutri-Score 2023');
  if (scores.inflammation) sources.push(INFLAMMATION_CREDIT);
  if (scores.inflammation?.aromaticAdjustment) sources.push(AROMATIC_CREDIT);
  if (scores.dietaryAge) sources.push(DIETARY_AGE_CREDIT);
  if (scores.balance) sources.push('Nutrient-Rich Foods Index (NRF9.3)');
  if (scores.processing) sources.push('NOVA food classification (energy-weighted)');
  if (scores.fodmap) sources.push(FODMAP_CREDIT);
  return sources;
}
