/**
 * Inflammatory-potential score of a dish or a single food, computed from its pooled, cooked
 * composition. This is our own composition-derived index: it is not the licensed Dietary
 * Inflammatory Index (never labelled "DII"), and it is distinct from Wang 2025's published
 * Food Inflammation Index (per 100 g, 39 DII-derived components, 1–100 scale). The module
 * name `fii` is internal shorthand. Every figure is an estimate.
 *
 * Method (every parameter, reference value and calibration constant in src/data/fii-parameters.json;
 * nothing is read from the food database, so adding or removing foods never moves a score):
 *
 * 1. Each ingredient contributes its cooked per-100 g composition × grams. Four inputs are
 *    derived per ingredient before pooling, because they depend on what the food is, not only
 *    on its columns (src/data/fii-food-classes.json):
 *      - free sugar = total sugar × the food's WHO free-sugar fraction (Louie 2015 /
 *        Wanselius 2019 decision tree: whole, dried and cooked fruit 0, honey/syrups/juice 1),
 *        re-classified by the ingredient's `prep` (blended fruit/veg → the purée fraction,
 *        juiced → the juiced fraction);
 *      - saturated fat, of which a dairy food (milk, fermented milk, cheese) contributes only
 *        (1 − its class's `dairyMatrix` discount): the dairy matrix acts inside the
 *        composition, so it can at most cancel the dairy's own saturated-fat penalty, never
 *        add a credit;
 *      - industrial trans fat = trans fat unless the food's trans is natural (ruminant),
 *        capped at the legal maximum share of fat (`industrialTransMaxShareOfFat`);
 *      - flavonoid subclasses, left out for a food the aromatic term credits (aromatics.ts),
 *        so no food is credited twice.
 * 2. The dish is scored as ONE composition: each parameter's density per 100 kcal is the
 *    pooled amount over the pooled energy of the ingredients that report it (the E-DII
 *    aggregates a whole diet this way; Food Compass a mixed food). A single food is the
 *    one-item case, so food and dish scores share one code path.
 * 3. Each density is standardised by its parameter type against fixed published values:
 *    a protective nutrient as (density − the average diet's density) ÷ its reference density
 *    (an EFSA dietary reference value per 100 kcal of a 2,000 kcal diet), capped at
 *    ±`protectiveCap`; a carrier (EPA + DHA and ALA, carotenoids, polyphenol subclasses) as
 *    the evidence-weighted sum of its components' densities ÷ their reference densities
 *    (one-sided, absence the baseline), capped at `protectiveCap`; a limit nutrient in
 *    multiples of the WHO limit density, capped at `limitCap`.
 * 4. Each standardised term is weighted by the share of the dish's energy whose ingredients
 *    report it (the unreported share sits at the term's zero point: unknown, neither credit nor
 *    penalty), signed by its direction and multiplied by its evidence weight; the terms are
 *    SUMMED and divided by the fixed total weight of the parameter table, as the DII sums its
 *    parameter scores. A term therefore adds exactly its own push, an absent term adds
 *    nothing, and more of a protective nutrient never raises the score nor more of a limit
 *    nutrient lowers it. The result is divided by the fixed calibration constant `rawScale`
 *    onto −2 (most anti) … +2 (most pro).
 *
 * Two capped penalties sit outside the parameter table, so adding them leaves the table's total
 * weight, and with it every other term's push, unchanged (adjustmentsFor below): the dish's
 * dietary advanced glycation end-products (protein-bound CML per 100 kcal, measured per food
 * and cooking state, Zhang 2024, on the Linkens 2022 low- and high-AGE diet arms) and its
 * ultra-processed energy share (processing.ts). Each is evidence weight × capped standardised
 * value ÷ the table's total weight, as a table term would push, never negative.
 *
 * The recipe aggregate (inflammation.ts) adds the aromatic term and the two penalties and bands
 * the score.
 */
import type { NutrientVector } from './types';
import { round, clamp } from './num';
import { energyKcalOf } from './nutrition';
import paramsData from '../data/fii-parameters.json';
import classesData from '../data/fii-food-classes.json';

/** How an ingredient's structure is broken down before eating (re-classifies its sugars). */
export type Prep = 'blended' | 'juiced';
export const PREPS: readonly Prep[] = ['blended', 'juiced'];

type Scale = 'protective' | 'carrier' | { limit: number };
interface FiiParam {
  key: string;
  dir: 1 | -1;
  weight: number;
  scale: Scale;
  /** Source field → weight within the parameter (a carrier's evidence grade per component). */
  fields: Record<string, number>;
  /**
   * Daily reference value (per day, in the field's unit) that sets the scale: one number for a
   * protective parameter, one per component for a carrier (components may share a denominator).
   */
  drv?: number | Record<string, number>;
  /** DII overall effect score (Shivappa 2014) of the same parameter, read only by the sensitivity analysis. */
  dii?: number;
  /** Protective parameters: global mean daily intake (Shivappa 2014), the protective-nutrient zero point. */
  dietMean?: number;
}
interface DairyClass {
  /** Fraction of the class's saturated fat left out of the pooled composition (0..1). */
  sfaDiscount: number;
  /** Score the class's reference foods are calibrated toward (scripts/build-fii-dairy-matrix.mjs). */
  target: number;
}
/** Linkens 2022 diet arm: daily CML intake and energy intake (means of the 5-day food records). */
interface AgeArm {
  cmlMgPerDay: number;
  kcalPerDay: number;
}
/** The dietary-AGE penalty: one-sided above the low-AGE arm's CML density, in units of the arm contrast. */
export interface AgeAdjustmentParams {
  weight: number;
  cap: number;
  /** The nutrient-vector field carrying the food's CML (mg/100 g as eaten). */
  field: string;
  lowArm: AgeArm;
  highArm: AgeArm;
}
/** The ultra-processing penalty: linear in the dish's NOVA 4 energy share between two anchors. */
export interface UpfAdjustmentParams {
  weight: number;
  /** Standardised value at and above `highPct` (the penalty's cap). */
  cap: number;
  /** NOVA 4 energy share (%) at which the penalty starts. */
  lowPct: number;
  /** NOVA 4 energy share (%) at which it reaches the cap. */
  highPct: number;
}
export interface FiiParameters {
  version: string;
  minKcalPer100g: number;
  /** Cap on a limit term, in multiples of the WHO limit density. */
  limitCap: number;
  /** Cap on a protective or carrier term, in reference densities. */
  protectiveCap: number;
  pureeFreeSugarFraction: number;
  juicedFreeSugarFraction: number;
  /** Largest industrial trans fat as a share of total fat (EU Regulation 2019/649). */
  industrialTransMaxShareOfFat: number;
  dairyMatrix: Record<string, DairyClass>;
  bands: { antiMax: number; mildlyAntiMax: number; neutralMax: number; mildlyProMax: number };
  dietEnergyKcal: number;
  /** Energy of the reference diet the daily reference values are expressed against (kcal). */
  referenceDietKcal: number;
  /** Calibration constant: the weighted sum over the total weight is divided by it onto −2…+2. */
  rawScale: number;
  parameters: FiiParam[];
  /** The capped penalties outside the parameter table (not part of its total weight). */
  adjustments: { dietaryAge: AgeAdjustmentParams; ultraProcessing: UpfAdjustmentParams };
}
/**
 * The standardisation referent: every value per 100 kcal. Built from the parameter table alone
 * (referenceFromParameters); scripts/fii-sensitivity.mjs passes alternative referents.
 */
export interface FiiReference {
  /** Protective parameters: zero point (the average diet's density) and scale (the reference density). */
  protective: Record<string, { center: number; scale: number }>;
  /** Carrier components: the density that reads one unit. */
  carrier: Record<string, { unit: number }>;
  /** The raw score is divided by `scale` onto −2…+2 (zero point 0). */
  fiiRaw: { center: number; scale: number };
}
interface FoodClass {
  fs?: number;
  trans?: 'industrial' | 'natural';
  fv?: boolean;
  matrix?: string;
  aromatic?: boolean;
  /** The free-sugar rule that classified the food (`reviewed` for a hand-reviewed class). */
  fsRule?: string;
}

export const PARAMS = paramsData as unknown as FiiParameters;
const CLASSES = (classesData as unknown as { foods: Record<string, FoodClass> }).foods;
/** Free-sugar fraction for a sugar-bearing food the classifier has not seen (Louie step 10). */
const UNCLASSIFIED_FREE_SUGAR_FRACTION = 0.5;
/** The flavonoid subclass fields, which an aromatic-credited food leaves to the aromatic term. */
const FLAVONOID_FIELDS = new Set(['anthocyanidins_mg', 'flavanones_mg', 'flavonols_mg', 'flavones_mg', 'flavan3ols_mg']);

/** Energy floor (kcal/100 g) of the per-100-kcal conversion, shared with the recipe weight floor. */
export const MIN_KCAL_PER_100G: number = PARAMS.minKcalPer100g;
/** Below this energy density (kcal/100 g) a food with no measured bioactive is neutral (water). */
export const NEUTRAL_MAX_KCAL_PER_100G = 5;

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A daily reference value as a density per 100 kcal of the reference diet. */
const perHundredKcal = (perDay: number, params: FiiParameters): number => (perDay * 100) / params.referenceDietKcal;

/** The fixed denominator of the weighted sum: the total weight of the parameter table. */
export function totalWeight(params: FiiParameters = PARAMS): number {
  return params.parameters.reduce((s, p) => s + p.weight, 0);
}

/**
 * The referent, from the parameter table alone: each protective parameter centred on the average
 * diet's density (Shivappa 2014 global mean ÷ its mean energy) and scaled by its daily
 * reference value per 100 kcal; each carrier component in units of its reference density;
 * the raw score divided by the fixed calibration constant. Throws when a parameter lacks one.
 */
export function referenceFromParameters(params: FiiParameters = PARAMS): FiiReference {
  const protective: FiiReference['protective'] = {};
  const carrier: FiiReference['carrier'] = {};
  for (const p of params.parameters) {
    if (p.scale === 'protective') {
      if (!(typeof p.drv === 'number' && p.drv > 0) || !(p.dietMean! > 0)) throw new Error(`${p.key}: a protective parameter needs dietMean and a numeric drv`);
      protective[p.key] = { center: (p.dietMean! / params.dietEnergyKcal) * 100, scale: perHundredKcal(p.drv, params) };
    } else if (p.scale === 'carrier') {
      for (const f of Object.keys(p.fields)) {
        const v = typeof p.drv === 'object' ? p.drv[f] : undefined;
        if (!(v! > 0)) throw new Error(`${p.key}.${f}: a carrier component needs a drv`);
        carrier[f] = { unit: perHundredKcal(v!, params) };
      }
    }
  }
  if (!(params.rawScale > 0)) throw new Error('rawScale must be > 0');
  return { protective, carrier, fiiRaw: { center: 0, scale: params.rawScale } };
}

/** Check a referent covers every parameter the table names (missing keys listed). */
export function checkReference(ref: FiiReference, params: FiiParameters = PARAMS): string[] {
  const missing: string[] = [];
  for (const p of params.parameters) {
    if (p.scale === 'protective' && !ref.protective?.[p.key]) missing.push(p.key);
    if (p.scale === 'carrier') for (const f of Object.keys(p.fields)) if (!(ref.carrier?.[f]?.unit > 0)) missing.push(`${p.key}.${f}`);
  }
  if (!ref.fiiRaw || !(ref.fiiRaw.scale > 0)) missing.push('fiiRaw');
  return missing;
}
let bundled: FiiReference | null = null;
/** The shipped referent (referenceFromParameters of the bundled parameter table), built once. */
export function bundledReference(): FiiReference {
  return (bundled ??= referenceFromParameters(PARAMS));
}

/** The food class record (free-sugar fraction, trans origin, fruit/veg flag, dairy class, aromatic flag) for an fdcId. */
export function foodClassOf(fdcId: number | null | undefined): FoodClass | undefined {
  return fdcId == null ? undefined : CLASSES[String(fdcId)];
}

/** One ingredient (or food) as the score reads it. */
export interface FiiItem {
  /** Cooked, as-eaten mass (g). */
  grams: number;
  /** Cooked composition per 100 g of that mass. */
  nutrients: NutrientVector | null | undefined;
  fdcId?: number | null;
  prep?: Prep | null;
}

/** The WHO free-sugar fraction of an ingredient's sugars, after its `prep`. */
export function freeSugarFraction(fdcId: number | null | undefined, prep?: Prep | null, params: FiiParameters = PARAMS): number {
  const c = foodClassOf(fdcId);
  const base = c ? (c.fs ?? 0) : UNCLASSIFIED_FREE_SUGAR_FRACTION;
  if (c?.fv && prep === 'juiced') return Math.max(base, params.juicedFreeSugarFraction);
  if (c?.fv && prep === 'blended') return Math.max(base, params.pureeFreeSugarFraction);
  return base;
}

/**
 * Per-100 g value of a source field for one ingredient, derived where the field is not a
 * column; undefined when the food lacks the datum (unknown, never zero).
 */
function fieldValue(n: NutrientVector, field: string, item: FiiItem, params: FiiParameters): number | undefined {
  const v = n as Record<string, number | undefined>;
  const cls = foodClassOf(item.fdcId);
  switch (field) {
    case 'freeSugar_g':
      return fin(n.sugar_g) ? n.sugar_g * freeSugarFraction(item.fdcId, item.prep, params) : undefined;
    case 'satFat_g': {
      if (!fin(n.satFat_g)) return undefined;
      const d = cls?.matrix ? params.dairyMatrix[cls.matrix]?.sfaDiscount ?? 0 : 0;
      return n.satFat_g * (1 - d);
    }
    case 'transIndustrial_g': {
      if (!fin(n.transFat_g)) return undefined;
      if (cls?.trans === 'natural') return 0;
      return fin(n.fat_g) ? Math.min(n.transFat_g, params.industrialTransMaxShareOfFat * n.fat_g) : n.transFat_g;
    }
    default:
      if (cls?.aromatic && FLAVONOID_FIELDS.has(field)) return 0;
      return fin(v[field]) ? v[field] : undefined;
  }
}

/** True when an ingredient carries no inflammatory signal and is left out of the pool (water, salt). */
function isNeutral(n: NutrientVector, kcalPer100: number, params: FiiParameters): boolean {
  if (kcalPer100 >= NEUTRAL_MAX_KCAL_PER_100G) return false;
  // Brewed tea or coffee: energy-free but polyphenol-bearing, so it stays in the dish.
  for (const p of params.parameters) {
    if (p.scale !== 'carrier') continue;
    for (const f of Object.keys(p.fields)) if (((n as Record<string, number | undefined>)[f] ?? 0) > 0) return false;
  }
  return true;
}

/** One parameter's pooled density for a dish. */
export interface ParamDensity {
  key: string;
  /** Protective and limit parameters: pooled density per 100 kcal over the reporting ingredients. */
  density?: number;
  /** Carrier parameters: per component, the pooled density per 100 kcal over the reporting ingredients. */
  components?: Record<string, number>;
  /** Carrier parameters: per component, the energy share of the reporting ingredients. */
  componentCoverage?: Record<string, number>;
  /** Share of the dish's energy whose ingredients report this parameter (0..1). */
  coverage: number;
}

/**
 * Pool a set of ingredients into per-parameter densities per 100 kcal, without standardising.
 * null when nothing scorable carries energy.
 */
export function pooledDensities(items: FiiItem[], params: FiiParameters = PARAMS): { densities: ParamDensity[]; energyKcal: number } | null {
  const p = poolOf(items, params);
  if (!p) return null;
  const densities: ParamDensity[] = [];
  for (const prm of params.parameters) {
    if (prm.scale === 'carrier') {
      const components: Record<string, number> = {};
      const componentCoverage: Record<string, number> = {};
      let coverage = 0;
      for (const f of Object.keys(prm.fields)) {
        const r = p.pool(f);
        components[f] = r?.density ?? 0;
        componentCoverage[f] = r?.coverage ?? 0;
        coverage = Math.max(coverage, componentCoverage[f]);
      }
      densities.push({ key: prm.key, components, componentCoverage, coverage });
      continue;
    }
    const r = p.pool(Object.keys(prm.fields)[0]);
    densities.push({ key: prm.key, density: r?.density, coverage: r?.coverage ?? 0 });
  }
  return { densities, energyKcal: p.energy };
}

/**
 * The dish's pooling: its scorable ingredients and, per source field, the density per 100 kcal
 * over the ingredients that report it with their share of the dish's energy. null when nothing
 * scorable carries energy.
 */
function poolOf(items: FiiItem[], params: FiiParameters): { energy: number; pool: (field: string) => { density: number; coverage: number } | undefined } | null {
  let energy = 0;
  let grams = 0;
  const scored: { item: FiiItem; n: NutrientVector; kcal: number }[] = [];
  for (const it of items) {
    if (!it || !(it.grams > 0) || !it.nutrients) continue;
    const k100 = energyKcalOf(it.nutrients);
    if (k100 == null || k100 < 0) continue;
    if (isNeutral(it.nutrients, k100, params)) continue;
    const kcal = (k100 * it.grams) / 100;
    scored.push({ item: it, n: it.nutrients, kcal });
    energy += kcal;
    grams += it.grams;
  }
  if (scored.length === 0) return null;
  // The energy floor: a near-energy-free dish (tea, broth) is read against minKcalPer100g, so
  // it can't divide by ~0.
  const floor = params.minKcalPer100g / 100;
  const dishEnergy = Math.max(energy, floor * grams);
  if (!(dishEnergy > 0)) return null;
  /**
   * Density over the reporting ingredients and their share of the dish's floored energy, or
   * undefined when none reports. Both use the same floored energy, so density × coverage is the
   * reporting ingredients' amount over the whole dish's energy: a near-energy-free carrier (brewed
   * tea in a chai) keeps its full credit.
   */
  const pool = (field: string): { density: number; coverage: number } | undefined => {
    let sum = 0;
    let repEnergy = 0;
    let repGrams = 0;
    for (const s of scored) {
      const v = fieldValue(s.n, field, s.item, params);
      if (v === undefined) continue;
      sum += (v * s.item.grams) / 100;
      repEnergy += s.kcal;
      repGrams += s.item.grams;
    }
    if (!(repGrams > 0)) return undefined;
    const denom = Math.max(repEnergy, floor * repGrams);
    const coverage = Math.min(1, denom / dishEnergy);
    return denom > 0 ? { density: (sum * 100) / denom, coverage } : undefined;
  };
  return { energy, pool };
}

/** One parameter's contribution to a score. */
export interface ParamContribution {
  key: string;
  /** Standardised value over the reporting ingredients (reference densities or limit multiples), capped. */
  z: number;
  /** Energy share of the reporting ingredients (carriers: the evidence-weighted components already carry it). */
  coverage: number;
  /** dir × weight × coverage × z ÷ total weight — the parameter's push on the raw score (+ = pro). */
  push: number;
  weight: number;
}

export interface CompositionScore {
  /** Score on the −2 (anti) … +2 (pro) axis: raw ÷ rawScale, clamped. */
  composition: number;
  /** composition rounded to 0.1. */
  tag: number;
  /** Weighted sum of the parameter terms over the table's total weight, before the calibration constant. */
  raw: number;
  /** Every parameter the dish reports, with its push. */
  contributions: ParamContribution[];
  /** Share of the parameter table the dish reported (0..1). */
  coverage: number;
}

/**
 * Standardised value of one pooled parameter and the coverage it is weighted by, or undefined
 * when no ingredient reports it.
 */
function standardise(p: FiiParam, d: ParamDensity, ref: FiiReference, params: FiiParameters): { z: number; coverage: number } | undefined {
  const cap = params.protectiveCap;
  if (p.scale === 'carrier') {
    if (!d.components || !(d.coverage > 0)) return undefined;
    // Each component counts what its reporting ingredients carry over the dish's whole energy
    // (density × its coverage): an ingredient without the datum adds nothing.
    let z = 0;
    for (const [f, w] of Object.entries(p.fields)) {
      const u = ref.carrier[f]?.unit;
      if (u && u > 0) z += (w * (d.components[f] ?? 0) * (d.componentCoverage?.[f] ?? 0)) / u;
    }
    return { z: clamp(z, 0, cap), coverage: 1 };
  }
  if (d.density === undefined || !(d.coverage > 0)) return undefined;
  if (p.scale === 'protective') {
    const r = ref.protective[p.key];
    return r ? { z: clamp((d.density - r.center) / r.scale, -cap, cap), coverage: d.coverage } : undefined;
  }
  return { z: clamp(d.density / p.scale.limit, 0, params.limitCap), coverage: d.coverage };
}

/**
 * The raw score (+ = pro): each reported parameter's direction × weight × coverage × standardised
 * value, summed and divided by the table's total weight; null when no parameter is reported.
 */
export function rawScore(
  pooled: { densities: ParamDensity[] },
  ref: FiiReference,
  params: FiiParameters = PARAMS,
): { raw: number; contributions: ParamContribution[]; present: number } | null {
  const W = totalWeight(params);
  let sum = 0;
  let present = 0;
  const contributions: ParamContribution[] = [];
  for (const p of params.parameters) {
    const d = pooled.densities.find((x) => x.key === p.key);
    if (!d) continue;
    const s = standardise(p, d, ref, params);
    if (!s) continue;
    present += 1;
    const push = (p.dir * p.weight * s.coverage * s.z) / W;
    sum += push;
    contributions.push({ key: p.key, z: s.z, coverage: s.coverage, push, weight: p.weight });
  }
  return present > 0 ? { raw: sum, contributions, present } : null;
}

/**
 * Score a dish (or one food) from its ingredients' cooked compositions: the pooled
 * per-100-kcal profile, standardised, summed over the fixed total weight and scaled onto
 * −2…+2. null when nothing scorable carries energy or no parameter is reported.
 */
export function scoreComposition(
  items: FiiItem[],
  ref: FiiReference = bundledReference(),
  params: FiiParameters = PARAMS,
): CompositionScore | null {
  const pooled = pooledDensities(items, params);
  if (!pooled) return null;
  const r = rawScore(pooled, ref, params);
  if (!r) return null;
  const std = (r.raw - ref.fiiRaw.center) / ref.fiiRaw.scale;
  if (!Number.isFinite(std)) return null;
  const composition = clamp(std, -2, 2);
  return {
    composition,
    tag: round(composition, 1),
    raw: r.raw,
    contributions: r.contributions,
    coverage: r.present / params.parameters.length,
  };
}

/** The dietary-AGE penalty's zero point and unit (CML mg per 100 kcal), from the Linkens 2022 arms. */
export function ageAnchors(params: FiiParameters = PARAMS): { center: number; unit: number } {
  const a = params.adjustments.dietaryAge;
  const density = (arm: AgeArm) => (arm.cmlMgPerDay * 100) / arm.kcalPerDay;
  const center = density(a.lowArm);
  const unit = density(a.highArm) - center;
  if (!(unit > 0)) throw new Error('dietaryAge: the high-AGE arm must exceed the low-AGE arm');
  return { center, unit };
}

/** One penalty outside the parameter table, in score units (≥ 0). */
export interface Adjustment {
  /** Capped standardised value (0 at or below the anchor). */
  z: number;
  /** Energy share of the dish the value rests on (0..1). */
  coverage: number;
  /** weight × coverage × z ÷ (total table weight × rawScale), rounded to 0.001. */
  delta: number;
}

const toScore = (weight: number, coverage: number, z: number, params: FiiParameters): number =>
  round((weight * coverage * z) / (totalWeight(params) * params.rawScale), 3) || 0;

/**
 * The dietary-AGE penalty: the dish's pooled CML per 100 kcal over the ingredients whose food and
 * cooking state were measured, above the Linkens 2022 low-AGE arm in units of the low-to-high arm
 * contrast, capped, weighted by the energy share those ingredients carry (the rest is unknown and
 * sits at the zero point). null when no ingredient reports CML.
 */
export function ageAdjustment(items: FiiItem[], params: FiiParameters = PARAMS): Adjustment | null {
  const a = params.adjustments.dietaryAge;
  const r = poolOf(items, params)?.pool(a.field);
  if (!r || !(r.coverage > 0)) return null;
  const { center, unit } = ageAnchors(params);
  const z = clamp((r.density - center) / unit, 0, a.cap);
  return { z, coverage: r.coverage, delta: toScore(a.weight, r.coverage, z, params) };
}

/**
 * The ultra-processing penalty: 0 up to `lowPct` NOVA 4 energy share, rising linearly to the cap
 * at `highPct`, flat above. The share is the processing dial's (processing.ts), over every
 * classified energy-bearing line, so its coverage is 1. null when the share is unknown.
 */
export function upfAdjustment(ultraProcessedPct: number | null | undefined, params: FiiParameters = PARAMS): Adjustment | null {
  if (ultraProcessedPct == null || !Number.isFinite(ultraProcessedPct)) return null;
  const u = params.adjustments.ultraProcessing;
  const z = u.cap * clamp((ultraProcessedPct - u.lowPct) / (u.highPct - u.lowPct), 0, 1);
  return { z, coverage: 1, delta: toScore(u.weight, 1, z, params) };
}

export interface FoodFII {
  /** Per-food inflammatory potential on the −2 (anti) … +2 (pro) axis. */
  tag: number;
  /** Share of the parameter table the food reported (0..1). */
  coverage: number;
}

/** A single food's score (100 g of it, as one-item dish), or null when it can't be scored. */
export function foodFII(n: NutrientVector | null | undefined, fdcId?: number | null, prep?: Prep | null): FoodFII | null {
  const s = scoreComposition([{ grams: 100, nutrients: n, fdcId, prep }]);
  return s ? { tag: s.tag, coverage: s.coverage } : null;
}
