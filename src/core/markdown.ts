/**
 * Recipe draft → committable markdown.
 *
 * Emits the exact frontmatter shape `src/content.config.ts` validates (so the
 * authored file round-trips through Zod on rebuild) plus prose method steps in
 * the body. YAML is produced with the `yaml` library for correct quoting of
 * titles/notes containing colons, quotes, or ampersands. Pure + isomorphic, so
 * it is unit-testable and runs in the authoring island.
 */
import type { storedFodmap } from './fodmap';
import type { Prep } from './fii';
import { Document, isScalar } from 'yaml';
import type { PerServingMacros } from './types';
import type { CookingMethod } from './cooking';

export interface DraftIngredient {
  raw: string;
  group?: string;
  quantity?: number | null;
  quantity2?: number | null;
  unit?: string | null;
  item: string;
  note?: string;
  grams?: number | null;
  milliliters?: number | null;
  fdcId?: number | null;
  matchConfidence?: 'high' | 'medium' | 'low' | 'none';
  excludeFromNutrition?: boolean;
  /** The eaten share of a mostly discarded ingredient (a wiped-off cure); emitted when set. */
  eatenFraction?: number;
  /** How the ingredient is cooked (absent = raw); emitted whenever set. */
  cooking?: CookingMethod;
  /** A reviewed stand-in match: silences the validation gate's identity/state checks. */
  proxyOk?: boolean;
  /** How the starch is eaten when that changes its GI: boiled pasta dough, a baked biscuit, mashed. */
  starchForm?: 'dough' | 'biscuit' | 'mashed';
  /** The fruit or vegetable is blended or juiced (re-classifies its sugars as free). */
  prep?: Prep;
  /** The line's cooking liquid is eaten with it (`kept`) or poured off (`drained`). */
  liquid?: 'kept' | 'drained';
  /** The pulse was bought canned (stored as its dry equivalent; FODMAP retention). */
  canned?: boolean;
  /** An excluded aromatic simmered in the dish's liquid: counted by the FODMAP estimate. */
  infused?: boolean;  /** The recipe's own yield (a stock scored as what it makes): scored and shown, never bought. */
  yieldLine?: boolean;
}

export interface DraftNutrition {
  perServing?: PerServingMacros;
  glycemic?: {
    gi: number | null;
    gl: number | null;
    giBand?: 'low' | 'medium' | 'high';
    glBand?: 'low' | 'medium' | 'high';
    gi_source?: string;
    /** % of the recipe's glycemic carbohydrate whose GI is the food's own measured value. */
    measuredGiPct?: number;
  };
  nutriScore?: {
    /** Absent when `withheld`: too little of the dish reports the profiling nutrients. */
    grade?: 'A' | 'B' | 'C' | 'D' | 'E';
    points?: number;
    withheld?: boolean;
    category?: 'general' | 'beverage' | 'fat-oil-nut-seed';
    version?: string;
    /** Derived flags that shaped the grade (nutriscoreDish.ts). */
    nnsPresent?: boolean;
    isWater?: boolean;
    isCheese?: boolean;
    redMeat?: boolean;
    /** Least-reported share (0–1) of the profiling basis behind the grade. */
    coverage?: number;
  };
  inflammation?: {
    score: number;
    band:
      | 'anti-inflammatory'
      | 'mildly-anti-inflammatory'
      | 'neutral'
      | 'mildly-pro-inflammatory'
      | 'pro-inflammatory';
    method?: string;
    /** Aromatic adjustment included in `score` (aromatics.ts); absent when none applies. */
    aromaticAdjustment?: number;
  };
  /** Dietary AGEs (ageDial.ts): 1–10 rating, band, CML per 100 kcal, measured energy share. */
  dietaryAge?: {
    rating: number;
    band: 'low' | 'moderate' | 'high';
    cmlPer100kcal: number;
    coverage: number;
    estimatedShare: number;
    method?: string;
  };
  balance?: {
    score: number;
    band: 'poor' | 'low' | 'moderate' | 'high' | 'excellent';
    nrf: number;
    nr?: number;
    lim?: number;
    penalties?: { satFat: number; freeSugar: number; sodium: number };
    coverage?: number;
    underReported?: string[];
    energySources?: { name: string; pct: number }[];
    version?: string;
    anchors?: string;
  };
  /** Per-serving % of the FDA Daily Value for each vitamin and mineral at 10 % or more. */
  micronutrients?: Record<string, number>;
  /** Food-processing score (NOVA, energy-weighted). */
  processing?: {
    minimallyProcessedPct: number;
    ultraProcessedPct: number;
    band: 'minimally-processed' | 'moderately-processed' | 'highly-processed';
    containsUltraProcessed?: boolean;
    ultraProcessedIngredients?: string[];
    unclassified?: string[];
    method?: string;
  };
  /** FODMAP estimate per serving (fodmap.ts `storedFodmap`). */
  fodmap?: ReturnType<typeof storedFodmap>;
  computedAt?: string;
  dataSources?: string[];
}

export interface RecipeDraft {
  title: string;
  slug?: string;
  description?: string;
  /** Local committed hero image, src-relative (e.g. "./images/<slug>.jpg"). */
  image?: string;
  imageUrl?: string;
  imageAlt?: string;
  /** `kcalPerServing` is the source's own published energy per serving (validation cross-check). */
  source?: { name?: string; url?: string; kcalPerServing?: number };
  author?: string;
  servings: number;
  yield?: string;
  prepTime?: string;
  cookTime?: string;
  totalTime?: string;
  difficulty?: 'easy' | 'medium' | 'hard';
  cuisine?: string;
  course?: string;
  category?: string;
  /** Nutri-Score category override; absent = derived from the course and ingredients. */
  nutriCategory?: 'general' | 'beverage' | 'fat-oil-nut-seed';
  lists?: string[];
  ingredients: DraftIngredient[];
  instructions: string[];
  /** Body markdown before the numbered method (intro prose) — preserved across an edit. */
  bodyBefore?: string;
  /** Body markdown after the numbered method ("## Notes", tips) — preserved across an edit. */
  bodyAfter?: string;
  nutrition?: DraftNutrition;
  /** ISO date (YYYY-MM-DD); supplied by the caller to stay deterministic. */
  createdAt?: string;
  /** ISO date (YYYY-MM-DD) of the last edit; set when re-committing an edit. */
  updatedAt?: string;
}

/** Slug for the recipe file/route, from an explicit slug or the title. */
export function slugifyRecipe(title: string, explicit?: string): string {
  const base = (explicit ?? title)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  return base || 'recipe';
}

/** Repo-relative path the recipe markdown should be committed to. */
export function recipeFilename(draft: RecipeDraft): string {
  return `src/content/recipes/${slugifyRecipe(draft.title, draft.slug)}.md`;
}

/** Recursively drop undefined/null, empty strings, empty arrays and objects. */
function prune<T>(value: T): T {
  if (Array.isArray(value)) {
    const arr = value.map(prune).filter((v) => !isEmpty(v));
    return arr as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      const pv = prune(v);
      if (!isEmpty(pv)) out[k] = pv;
    }
    return out as T;
  }
  return value;
}

function isEmpty(v: unknown): boolean {
  if (v == null || v === '') return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === 'object') return Object.keys(v).length === 0;
  return false;
}

function cleanIngredient(ing: DraftIngredient): Record<string, unknown> {
  const out: Record<string, unknown> = {
    raw: ing.raw,
    group: ing.group,
    quantity: ing.quantity,
    quantity2: ing.quantity2,
    unit: ing.unit,
    item: ing.item,
    note: ing.note,
    grams: ing.grams,
    milliliters: ing.milliliters,
    fdcId: ing.fdcId,
    matchConfidence: ing.matchConfidence,
  };
  // The schema defaults excludeFromNutrition to false — only emit when true.
  if (ing.excludeFromNutrition) out.excludeFromNutrition = true;
  if (ing.eatenFraction != null && ing.eatenFraction < 1) out.eatenFraction = ing.eatenFraction;
  if (ing.cooking) out.cooking = ing.cooking;
  if (ing.proxyOk) out.proxyOk = true;
  if (ing.starchForm) out.starchForm = ing.starchForm;
  if (ing.prep) out.prep = ing.prep;
  if (ing.liquid) out.liquid = ing.liquid;
  if (ing.canned) out.canned = true;
  if (ing.infused) out.infused = true;
  if (ing.yieldLine) out.yieldLine = true;
  return out;
}

function methodBody(instructions: string[]): string {
  const steps = instructions
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s, i) => `${i + 1}. ${s}`)
    .join('\n');
  return steps ? `## Method\n\n${steps}` : '## Method';
}

/** Serialize a draft to a complete markdown file (frontmatter + method body). */
export function toRecipeMarkdown(draft: RecipeDraft): string {
  const frontmatter: Record<string, unknown> = {
    title: draft.title,
    slug: draft.slug,
    description: draft.description,
    image: draft.image,
    imageUrl: draft.imageUrl,
    imageAlt: draft.imageAlt,
    source: draft.source,
    author: draft.author,
    servings: draft.servings,
    yield: draft.yield,
    prepTime: draft.prepTime,
    cookTime: draft.cookTime,
    totalTime: draft.totalTime,
    difficulty: draft.difficulty,
    cuisine: draft.cuisine,
    course: draft.course,
    category: draft.category,
    nutriCategory: draft.nutriCategory,
    lists: draft.lists,
    ingredients: draft.ingredients.map(cleanIngredient),
    nutrition: draft.nutrition,
    createdAt: draft.createdAt,
    updatedAt: draft.updatedAt,
  };
  const doc = new Document(prune(frontmatter));
  // A bare YYYY-MM-DD scalar is resolved back to a Date by the build's YAML
  // parser, which fails the string schema on rebuild; force the date fields to
  // quoted strings so they round-trip (matching the hand-authored recipes).
  for (const path of [['createdAt'], ['updatedAt'], ['nutrition', 'computedAt']]) {
    const node = doc.getIn(path, true);
    if (isScalar(node) && typeof node.value === 'string') node.type = 'QUOTE_DOUBLE';
  }
  const yaml = doc.toString({ lineWidth: 0 }).trimEnd();
  // Compose the body in order: preserved intro → method → preserved notes/tips.
  // The "## Method" block is included only when there are steps; otherwise a
  // preserved body (e.g. a prose-only method) stands on its own.
  const hasSteps = draft.instructions.some((s) => s.trim().length > 0);
  const segments = [draft.bodyBefore?.trim(), hasSteps ? methodBody(draft.instructions) : '', draft.bodyAfter?.trim()]
    .map((s) => s?.trim())
    .filter(Boolean);
  const body = segments.length ? segments.join('\n\n') : methodBody(draft.instructions);
  return `---\n${yaml}\n---\n\n${body}\n`;
}
