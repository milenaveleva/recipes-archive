import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';
import { COOKING_METHODS } from './core/cooking';
import { PREPS, type Prep } from './core/fii';

/**
 * The recipe archive's single source of truth.
 *
 * Each recipe is one markdown file in `src/content/recipes/`: rich YAML
 * frontmatter (uniform, machine-readable) + prose instructions in the body.
 * The same schema is written by the in-app import/manual authoring flow
 * (Phase 1) and validated here at build time. Ingredients are kept fully
 * structured (not just prose) so nutrition math, serving-scaling, and future
 * shopping-list / kifli.hu integration need no re-parsing.
 *
 * All quantities are stored in METRIC (grams precomputed); the original
 * `raw` line is always retained for provenance/auditability. Weights and food
 * matches describe the RAW ingredient; its `cooking` method turns it into the
 * cooked, as-eaten state every score is computed on (src/core/cooking.ts).
 */

// ISO-8601 duration (e.g. PT30M, PT1H15M, P1DT2H) — keeps schema.org JSON-LD clean.
const duration = z
  .string()
  .regex(
    /^P(?:\d+D)?(?:T(?:\d+H)?(?:\d+M)?(?:\d+S)?)?$/,
    'Expected an ISO-8601 duration like "PT30M" or "PT1H15M"',
  )
  .refine((v) => v !== 'P' && v !== 'PT', 'Duration must not be empty');

const band3 = z.enum(['low', 'medium', 'high']);
const nutriGrade = z.enum(['A', 'B', 'C', 'D', 'E']);
const inflammationBand = z.enum([
  'anti-inflammatory',
  'mildly-anti-inflammatory',
  'neutral',
  'mildly-pro-inflammatory',
  'pro-inflammatory',
]);
const balanceBand = z.enum(['poor', 'low', 'moderate', 'high', 'excellent']);
const processingBand = z.enum([
  'minimally-processed',
  'moderately-processed',
  'highly-processed',
]);
const matchConfidence = z.enum(['high', 'medium', 'low', 'none']);

const ingredient = z.object({
  /** Original ingredient line exactly as written/imported. Always present. */
  raw: z.string(),
  /** Optional group header this ingredient belongs to, e.g. "For the sauce". */
  group: z.string().optional(),
  /** Parsed amount (null when not numeric, e.g. "to taste"). */
  quantity: z.number().nullable().optional(),
  /** Upper bound for ranges, e.g. "2–3 cloves". */
  quantity2: z.number().nullable().optional(),
  /** Original unit token before metric conversion (e.g. "cup", "oz"). */
  unit: z.string().nullable().optional(),
  /** The food itself, e.g. "red lentils". */
  item: z.string(),
  /** Prep/notes, e.g. "rinsed", "finely chopped". */
  note: z.string().optional(),
  /** Metric weight used for all nutrition math. Approximate; see `raw`. */
  grams: z.number().nonnegative().nullable().optional(),
  /** Metric volume in ml when the item is genuinely measured by volume. */
  milliliters: z.number().nonnegative().nullable().optional(),
  /** Confirmed USDA FoodData Central id for the matched food. */
  fdcId: z.number().int().nullable().optional(),
  /** Confidence of the ingredient→food match (drives review flags). */
  matchConfidence: matchConfidence.optional(),
  /** Whether this item is excluded from nutrition totals (e.g. "water"). */
  excludeFromNutrition: z.boolean().default(false),
  /**
   * The share of the ingredient that ends up eaten, when most of it is discarded: a salt-sugar
   * cure wiped off gravlax leaves about 0.3 of it in the fish (Namiq 2017: 6.85 % salt in the
   * flesh after a 20 % cure). Scores count `grams` × this share; absent = all of it.
   */
  eatenFraction: z.number().gt(0).lte(1).optional(),
  /**
   * How the ingredient is cooked; absent = raw. `boiled` covers simmered / poached /
   * cooked in liquid, `baked` covers oven-roasted, `fried` covers pan-fried / sautéed /
   * stir-fried / deep-fried. Scores apply the method's nutrient retention and mass yield.
   */
  cooking: z.enum(COOKING_METHODS).optional(),
  /**
   * The matched food is a reviewed stand-in for the item (e.g. leeks for ramsons): silences
   * the validation gate's identity and state checks for this line (src/core/validate.ts).
   */
  proxyOk: z.boolean().optional(),
  /**
   * How the starch is eaten, when that changes its GI (the food's `giForms`,
   * src/data/food-scoring.json): 'dough' — a flour rolled or pinched into pasta or noodles
   * and boiled (homemade tagliatelle, csipetke; not gnocchi), which takes boiled pasta;
   * 'biscuit' — a flour or oats baked into a biscuit or cookie, which takes the measured
   * biscuit; 'mashed' — a mashed potato. Absent, the food takes its default as-eaten GI
   * for its cooking method (a flour baked into a cake or bread keeps the bread value).
   */
  starchForm: z.enum(['dough', 'biscuit', 'mashed']).optional(),
  /**
   * The fruit or vegetable is blended (smoothie, purée) or juiced before eating: its sugars
   * then count partly (blended) or wholly (juiced) as free sugars in the inflammation score
   * (src/core/fii.ts; WHO 2015 free-sugar definition).
   */
  prep: z.enum(PREPS as unknown as [Prep, ...Prep[]]).optional(),
  /**
   * Whether the line's cooking liquid is eaten with it or poured off.
   *   - `kept`: the liquid is served in the dish — every ingredient of a soup, stew, curry or
   *     braise whose liquid is eaten, and a grain, pasta or pulse cooked in the recipe's own
   *     listed liquid (that liquid is the water line, so the food's own yield adds no water);
   *     a water line marked `kept` counts in the Nutri-Score dish mass.
   *   - `drained`: the liquid is poured off — soaking, blanching or pasta water, a steamer or
   *     bain-marie; a water line marked `drained` is not part of the dish. A water line cooked
   *     `steamed` is steamer water: it is always `drained` (the validation gate requires it) and
   *     never part of the dish.
   * Absent on a water line: kept. Absent on any other line: pasta and pulses are taken as
   * drained for FODMAP, everything else as kept. Drained pasta and pulses lose part of their
   * fructans and GOS to the water (src/core/fodmap.ts); the Nutri-Score dish mass reads the
   * water lines (src/core/nutriscoreDish.ts).
   */
  liquid: z.enum(['kept', 'drained']).optional(),
  /**
   * The pulse was bought canned: the line holds its dry equivalent (`cooking: boiled`, the house
   * rule for staples), and the FODMAP estimate reads it with the GOS a canned pulse keeps after
   * its brine is poured off (src/core/fodmap.ts).
   */
  canned: z.literal(true).optional(),
  /**
   * An aromatic left out of nutrition (`excludeFromNutrition`) because it is lifted out, but
   * simmered in the dish's water-based liquid first (an onion in a stock, garlic in a broth): its
   * water-soluble fructans stay in the dish, so the FODMAP estimate counts it.
   */
  infused: z.literal(true).optional(),
  /**
   * The line stands for what the recipe itself makes (a strained stock, scored as the broth it
   * is), in place of the lines strained out of it, which are `excludeFromNutrition`. It is scored
   * and shown like any line but never bought: the kifli basket skips it.
   */
  yieldLine: z.literal(true).optional(),
});

const perServing = z
  .object({
    energyKcal: z.number().optional(),
    energyKj: z.number().optional(),
    protein_g: z.number().optional(),
    carbs_g: z.number().optional(),
    fiber_g: z.number().optional(),
    availableCarb_g: z.number().optional(),
    sugar_g: z.number().optional(),
    fat_g: z.number().optional(),
    satFat_g: z.number().optional(),
    sodium_mg: z.number().optional(),
  })
  .partial();

const nutrition = z.object({
  perServing: perServing.optional(),
  glycemic: z
    .object({
      gi: z.number().nullable().optional(),
      gl: z.number().nullable().optional(),
      giBand: band3.optional(),
      glBand: band3.optional(),
      gi_source: z.string().optional(),
      /** % of the recipe's glycemic carbohydrate whose GI is the food's own measured value
       *  (giConfidence measured) rather than a related food, subgroup median or minor-source 0. */
      measuredGiPct: z.number().optional(),
    })
    .optional(),
  nutriScore: z
    .object({
      /** Absent when `withheld`. */
      grade: nutriGrade.optional(),
      points: z.number().optional(),
      /** No grade: under 80 % of the dish's food mass reports the profiling nutrients. */
      withheld: z.boolean().optional(),
      version: z.string().default('2023'),
      /** The 2023 algorithm used: derived from the course and ingredients, or the recipe's `nutriCategory`. */
      category: z
        .enum(['general', 'beverage', 'fat-oil-nut-seed'])
        .default('general'),
      /** Derived: a beverage holds a non-nutritive sweetener (polyols excluded). */
      nnsPresent: z.boolean().optional(),
      /** Derived: the beverage is plain water (the only beverage graded A). */
      isWater: z.boolean().optional(),
      /** Derived: the dish is a cheese preparation (protein kept past the negative cap). */
      isCheese: z.boolean().optional(),
      /** Derived: red meat is the dish's main component (protein capped at 2 points). */
      redMeat: z.boolean().optional(),
      /** Least-reported share (0–1) of the dish's food mass behind the grade. */
      coverage: z.number().optional(),
    })
    .optional(),
  inflammation: z
    .object({
      score: z.number(),
      band: inflammationBand,
      method: z.string().default('fii v10'),
      /** The aromatic adjustment included in `score` (src/core/aromatics.ts); absent when none applies. */
      aromaticAdjustment: z.number().optional(),
    })
    .optional(),
  /** Dietary AGEs (src/core/ageDial.ts): protein-bound CML per 100 kcal over the ingredients whose
   *  food and cooking state have a value, its 1–10 rating (1 = fewest) and band from the Linkens
   *  2022 diet arms, and the share of the dish's energy carrying a value, and the part of the CML that
   *  rests on estimated values. Absent when under half of that energy has one. */
  dietaryAge: z
    .object({
      rating: z.number().int().min(1).max(10),
      band: z.enum(['low', 'moderate', 'high']),
      cmlPer100kcal: z.number().min(0),
      coverage: z.number().min(0).max(1),
      estimatedShare: z.number().min(0).max(1),
      method: z.string().optional(),
    })
    .optional(),
  /** Nutrient-balance score (NRF9.3 nutrient density, 1–10, higher = healthier; src/core/balance.ts). */
  balance: z
    .object({
      score: z.number().int().min(1).max(10),
      band: balanceBand,
      /** Raw NRF9.3 per-100-kcal value retained for provenance: `nr` − `lim`. */
      nrf: z.number(),
      /** Σ capped %DV of the nine encouraged nutrients per 100 kcal. */
      nr: z.number().optional(),
      /** Σ %MRV of saturated fat, free sugars and sodium per 100 kcal. */
      lim: z.number().optional(),
      penalties: z.object({ satFat: z.number(), freeSugar: z.number(), sodium: z.number() }).optional(),
      /** Least share of the dish's energy that reports a scored nutrient, across all twelve (src/core/score.ts). */
      coverage: z.number().optional(),
      /** The nutrients reported for under 0.9 of the dish's energy, named in the low-data note. */
      underReported: z.array(z.enum(['protein', 'fiber', 'vitA', 'vitC', 'vitE', 'calcium', 'iron', 'potassium', 'magnesium', 'satFat', 'freeSugar', 'sodium'])).optional(),
      /** The ingredients supplying the most energy (whole % of the dish's energy). */
      energySources: z.array(z.object({ name: z.string(), pct: z.number() })).optional(),
      version: z.string().default('NRF9.3'),
      /** The fixed reference the 1–10 breakpoints are built on (src/core/balance.ts). */
      anchors: z.string().optional(),
    })
    .optional(),
  /** Per-serving % of the FDA Daily Value for each vitamin and mineral at 10 % or more, a display threshold (src/core/micronutrients.ts). */
  micronutrients: z.record(z.string(), z.number()).optional(),
  /** Food-processing score (NOVA, energy-weighted, src/core/processing.ts): % of dish energy
   *  from ultra-processed foods (group 4) and from minimally processed foods + culinary
   *  ingredients (groups 1+2), the band, whether any line is ultra-processed (energy-free
   *  ones included) with their names, and the lines that could not be classified. */
  processing: z
    .object({
      minimallyProcessedPct: z.number(),
      ultraProcessedPct: z.number(),
      band: processingBand,
      containsUltraProcessed: z.boolean().default(false),
      ultraProcessedIngredients: z.array(z.string()).optional(),
      unclassified: z.array(z.string()).optional(),
      method: z.string().default('NOVA (energy-weighted)'),
    })
    .optional(),
  /** FODMAP estimate per serving (src/core/fodmap.ts): 1–10 rating, band, the low-FODMAP
   *  verdict, the dish load, each group's ratio to its Varney 2017 cut-off, and the grams of each
   *  group and of all of them together. */
  fodmap: z
    .object({
      rating: z.number().int().min(1).max(10),
      band: z.enum(['low', 'moderate', 'high']),
      lowFodmap: z.boolean(),
      load: z.number(),
      /** Share of the leading channel's grams resting on a single-source or estimated food value. */
      estimatedShare: z.number().min(0).max(1),
      ratios: z.object({ oligos: z.number(), fructose: z.number(), polyols: z.number(), lactose: z.number() }),
      perServing: z.object({
        fructan_g: z.number(),
        gos_g: z.number(),
        excessFructose_g: z.number(),
        lactose_g: z.number(),
        sorbitol_g: z.number(),
        mannitol_g: z.number(),
        total_g: z.number(),
      }),
      method: z.string(),
    })
    .optional(),
  /** ISO date (YYYY-MM-DD) the values were computed. */
  computedAt: z.string().optional(),
  /** Provenance of the data behind the numbers. */
  dataSources: z.array(z.string()).default([]),
});

const recipes = defineCollection({
  loader: glob({ pattern: '**/[^_]*.md', base: './src/content/recipes' }),
  schema: ({ image }) =>
    z.object({
      title: z.string(),
      /** Optional explicit slug; routing falls back to the file id otherwise. */
      slug: z.string().optional(),
      description: z.string().optional(),

      /** Local committed hero image (optimized by Astro at build). */
      image: image().optional(),
      /** Remote image URL fallback when no local image is committed. */
      imageUrl: z.string().url().optional(),
      imageAlt: z.string().optional(),

      source: z
        .object({
          name: z.string().optional(),
          url: z.string().url().optional(),
          /** Energy per serving the source itself published — cross-checked by the validation gate. */
          kcalPerServing: z.number().positive().optional(),
        })
        .optional(),
      author: z.string().optional(),

      servings: z.number().int().positive().default(4),
      yield: z.string().optional(),
      prepTime: duration.optional(),
      cookTime: duration.optional(),
      totalTime: duration.optional(),

      difficulty: z.enum(['easy', 'medium', 'hard']).optional(),
      cuisine: z.string().optional(),
      course: z.string().optional(),

      category: z.string().optional(),
      /**
       * Nutri-Score 2023 category override. Absent: derived from the course and the
       * ingredients (src/core/nutriscoreDish.ts) — a Drink is a beverage; a dish more than half
       * nuts or seeds, or more than half oils, butter, margarine or cream without an egg or
       * aquafaba emulsifier and not a cold emulsified sauce (vinaigrette, mayonnaise), is a fat;
       * everything else is a general food.
       */
      nutriCategory: z.enum(['general', 'beverage', 'fat-oil-nut-seed']).optional(),
      /** Curated user lists this recipe belongs to. */
      lists: z.array(z.string()).default([]),

      ingredients: z.array(ingredient).default([]),
      nutrition: nutrition.optional(),

      createdAt: z.coerce.date().optional(),
      updatedAt: z.coerce.date().optional(),
      draft: z.boolean().default(false),
    }),
});

export const collections = { recipes };
