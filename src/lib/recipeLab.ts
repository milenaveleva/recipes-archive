/**
 * The recipe page's live ingredient panel: serving scaling, switching ingredients off, and
 * each ingredient's share of every score dial. Pure and framework-free; the shared store
 * (src/components/recipe/labStore.ts) drives it from the two page islands.
 *
 * Scores come from the same engine and food data that wrote the stored nutrition block
 * (core/recipeScore.ts `scoreRecipe`), fed only the foods this recipe uses, so with every
 * ingredient on the live scores equal the stored ones (the repro test guarantees it).
 *
 * An ingredient's share of a dial is its Shapley value (Shapley 1953): its marginal effect on
 * the dial averaged over every order in which the dish could be assembled, so ingredients that
 * only push a dial over a limit together (two alliums past the FODMAP cut-off) split the blame
 * instead of each looking harmless alone. The values add up to the dial's reading less the
 * empty dish's, and each is shown as a percentage of everything that raises the dial: the
 * raising ingredients sum to 100 %, and a negative share is how much of that rise an
 * ingredient takes back. Up to `EXACT_MAX` scoring ingredients are enumerated exactly; larger
 * dishes sample permutations with a fixed seed, so a page reads the same on every visit.
 */
import { scoreRecipe, storedScoringFields, type FoodScoring, type PolyphenolTable, type RecipeScoringOptions, type StoredScoringIngredient } from '../core/recipeScore';
import { storedFodmap, type FodmapTable } from '../core/fodmap';
import type { AgeTable } from '../core/dietaryAge';
import type { FoodRecord } from '../core/match';
import type { ScoreResult } from '../core/score';
import type { MacroComputation } from '../core/nutrition';
import { processingLevel, type IngredientAmountSource } from './recipe';

export const DIAL_KEYS = ['gi', 'gl', 'nutri', 'balance', 'inflam', 'processing', 'age', 'fodmap'] as const;
export type DialKey = (typeof DIAL_KEYS)[number];

/** Short dial names for the per-ingredient chips. */
export const DIAL_SHORT: Record<DialKey, string> = {
  gi: 'GI',
  gl: 'GL',
  nutri: 'Nutri',
  balance: 'Balance',
  inflam: 'Inflam',
  processing: 'Proc',
  age: 'AGE',
  fodmap: 'FODMAP',
};

/** What the page hands the panel: the recipe's scoring inputs and only the food data it uses. */
export interface LabData {
  servings: number;
  options: Omit<RecipeScoringOptions, 'servings'>;
  /** Stored frontmatter ingredients (the scoring fields `storedScoringFields` reads). */
  ingredients: Record<string, unknown>[];
  foods: FoodRecord[];
  scoring: Record<string, FoodScoring>;
  polyphenols: PolyphenolTable;
  fodmap: FodmapTable;
  age: AgeTable;
}

/* ---- serving scaling ---- */

/** An ingredient's amounts multiplied by `factor` (target servings ÷ the recipe's own). */
export function scaleAmount<T extends IngredientAmountSource>(ing: T, factor: number): T {
  if (factor === 1) return ing;
  const mul = (v: number | null | undefined) => (v == null ? v : v * factor);
  return { ...ing, quantity: mul(ing.quantity), quantity2: mul(ing.quantity2), grams: mul(ing.grams), milliliters: mul(ing.milliliters) };
}

/* ---- the dials as continuous values ---- */

/**
 * Each dial as a continuous value that rises as the dial worsens, read from a score result:
 * the unrounded GI and GL, the Nutri-Score points, the negated NRF9.3, the inflammation score,
 * the processing dial position, the CML per 100 kcal and the FODMAP load. Null when the dish has no such score.
 * The attribution reads these rather than the whole-number dials, so a small ingredient's
 * share is not lost to rounding; percentages make the differing units irrelevant.
 *
 * A coalition whose Nutri-Score is withheld for low coverage is read on its computed points
 * (`withheldPoints`), so adding a line moves the dial by the nutrition it brings, not by the
 * coverage it lifts past the publishing threshold. `shown` reads only a published grade's points.
 */
export function dialMetrics(scores: ScoreResult, { shown = false }: { shown?: boolean } = {}): Record<DialKey, number | null> {
  const g = scores.glycemic;
  const p = scores.processing;
  const ns = scores.nutriScore;
  return {
    gi: g ? (g.exact?.gi ?? g.gi) : null,
    gl: g ? (g.exact?.gl ?? g.gl) : null,
    nutri: ns?.points ?? (shown ? null : ns?.withheldPoints) ?? null,
    balance: scores.balance ? -scores.balance.nrf : null,
    inflam: scores.inflammation?.score ?? null,
    processing: p ? processingLevel(p.minimallyProcessedPct, p.ultraProcessedPct, p.band) : null,
    age: scores.dietaryAge?.cmlPer100kcal ?? null,
    fodmap: scores.fodmap?.load ?? null,
  };
}

/** The empty dish's value per dial: nothing eaten carries no glycaemic, FODMAP, Nutri-Score,
 *  inflammation or AGE load, no nutrient density and nothing processed. */
const BASELINE: Record<DialKey, number> = { gi: 0, gl: 0, nutri: 0, balance: 0, inflam: 0, processing: 1, age: 0, fodmap: 0 };

/** Below this much total rise a dial has nothing worth apportioning, so it shows no shares. */
const MIN_RISE: Record<DialKey, number> = { gi: 1, gl: 0.5, nutri: 0.5, balance: 1, inflam: 0.05, processing: 0.1, age: 0.01, fodmap: 0.05 };

const vectorOf = (scores: ScoreResult): number[] => {
  const m = dialMetrics(scores);
  return DIAL_KEYS.map((k) => m[k] ?? BASELINE[k]);
};

/* ---- the engine bound to one recipe ---- */

export interface LabResult {
  macro: MacroComputation;
  scores: ScoreResult;
}

export interface Lab {
  /** The stored ingredients in the engine's shape. */
  base: StoredScoringIngredient[];
  /** Whether a line can move any score (matched, weighed, not excluded like water). */
  scoring: boolean[];
  /** Score the dish with only the lines marked on. */
  score(on: readonly boolean[]): LabResult;
}

export function createLab(data: LabData): Lab {
  const foodById = new Map<number, FoodRecord>();
  for (const f of data.foods) if (f.fdcId != null) foodById.set(f.fdcId, f);
  const base = data.ingredients.map(storedScoringFields);
  const options = { servings: data.servings, ...data.options };
  return {
    base,
    // An infused aromatic (excluded from nutrition, kept by the FODMAP estimate) is a scoring line too.
    scoring: base.map((x) => (!x.excludeFromNutrition || !!x.infused) && x.fdcId != null && !!(x.grams && x.grams > 0) && foodById.has(x.fdcId)),
    score: (on) =>
      scoreRecipe(
        base.map((x, i) => (on[i] ? x : { ...x, excludeFromNutrition: true, infused: undefined })),
        options,
        foodById,
        data.scoring,
        data.polyphenols,
        data.fodmap,
        data.age,
      ),
  };
}

/** The display block the dials and nutrition panel read, in the stored block's shape. */
export function liveNutrition({ macro, scores }: LabResult) {
  if (!macro.contributingCount) return { perServing: macro.perServing };
  return {
    perServing: macro.perServing,
    glycemic: scores.glycemic,
    nutriScore: scores.nutriScore,
    inflammation: scores.inflammation,
    dietaryAge: scores.dietaryAge,
    balance: scores.balance,
    micronutrients: scores.micronutrients,
    processing: scores.processing,
    fodmap: scores.fodmap ? storedFodmap(scores.fodmap) : undefined,
  };
}

/* ---- Shapley attribution ---- */

/** Scoring lines enumerated exactly (2^n scorings); larger dishes are sampled. */
export const EXACT_MAX = 9;
/** Scorings a sampled attribution spends (≈ 0.2 ms each). */
const SAMPLE_BUDGET = 1200;

/** Deterministic PRNG (mulberry32), so a sampled attribution is the same on every visit. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Shapley values of the `players` lines (indices into the recipe) on every dial, with every
 * other line held off. A generator: it yields between chunks of scoring so the page stays
 * responsive, and returns the values as `phi[player][dial]`.
 */
export function* shapley(lab: Lab, players: number[]): Generator<void, number[][], void> {
  const n = players.length;
  const D = DIAL_KEYS.length;
  const phi = players.map(() => new Array<number>(D).fill(0));
  if (!n) return phi;
  const on = new Array<boolean>(lab.base.length).fill(false);
  const evalMask = (mask: number): number[] => {
    on.fill(false);
    for (let j = 0; j < n; j++) if (mask & (1 << j)) on[players[j]] = true;
    return mask === 0 ? DIAL_KEYS.map((k) => BASELINE[k]) : vectorOf(lab.score(on).scores);
  };

  if (n <= EXACT_MAX) {
    const size = 1 << n;
    const v: number[][] = [];
    for (let mask = 0; mask < size; mask++) {
      v.push(evalMask(mask));
      if ((mask & 31) === 31) yield;
    }
    // Shapley weight of a coalition of s others: s!(n−s−1)!/n!.
    const fact = [1];
    for (let i = 1; i <= n; i++) fact.push(fact[i - 1] * i);
    const weight = (s: number) => (fact[s] * fact[n - s - 1]) / fact[n];
    const popcount = (x: number) => { let c = 0; while (x) { x &= x - 1; c++; } return c; };
    for (let mask = 0; mask < size; mask++) {
      const w = weight(popcount(mask));
      for (let j = 0; j < n; j++) {
        if (mask & (1 << j)) continue;
        const a = v[mask | (1 << j)];
        const b = v[mask];
        for (let d = 0; d < D; d++) phi[j][d] += w * (a[d] - b[d]);
      }
    }
    return phi;
  }

  // Sampled: antithetic pairs of random orders (each order and its reverse), so the estimate
  // stays balanced between early and late arrivals.
  const pairs = Math.max(10, Math.ceil(SAMPLE_BUDGET / n / 2));
  const random = rng(0x5eed + n);
  const cache = new Map<number, number[]>();
  const cached = (mask: number) => {
    let r = cache.get(mask);
    if (!r) cache.set(mask, (r = evalMask(mask)));
    return r;
  };
  const walk = (order: number[]) => {
    let mask = 0;
    let prev = cached(0);
    for (const j of order) {
      mask |= 1 << j;
      const next = cached(mask);
      for (let d = 0; d < D; d++) phi[j][d] += next[d] - prev[d];
      prev = next;
    }
  };
  const order = players.map((_, j) => j);
  for (let p = 0; p < pairs; p++) {
    for (let i = n - 1; i > 0; i--) {
      const k = Math.floor(random() * (i + 1));
      [order[i], order[k]] = [order[k], order[i]];
    }
    walk(order);
    walk([...order].reverse());
    yield;
  }
  for (const row of phi) for (let d = 0; d < D; d++) row[d] /= pairs * 2;
  return phi;
}

/** Scoring lines above this count are attributed by sampling (a bitmask holds 30). */
export const MAX_PLAYERS = 30;

/**
 * Each line's share of each dial in whole percent of the dial's total rise (null where the
 * line is not a player or the dial has nothing to apportion): `shares[dial][line]`.
 */
export function sharesOf(phi: number[][], players: number[], lineCount: number, full: ScoreResult): Record<DialKey, (number | null)[]> {
  // A dial the page does not show (a withheld Nutri-Score) gets no shares.
  const present = dialMetrics(full, { shown: true });
  const out = {} as Record<DialKey, (number | null)[]>;
  DIAL_KEYS.forEach((key, d) => {
    const row = new Array<number | null>(lineCount).fill(null);
    const rise = phi.reduce((t, p) => t + Math.max(0, p[d]), 0);
    if (present[key] != null && rise >= MIN_RISE[key]) {
      players.forEach((line, j) => {
        row[line] = Math.round((phi[j][d] / rise) * 100);
      });
    }
    out[key] = row;
  });
  return out;
}
