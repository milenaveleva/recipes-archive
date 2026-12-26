/**
 * One best value per nutrient for a food that several tables publish under the same name with
 * different values. The aggregation follows the compilers' practice for combining values of one
 * food in one state from several sources, weighted by data quality (Greenfield & Southgate 2003);
 * the per-nutrient median across national tables is the procedure of the Stance4Health unified
 * European database (Hinojosa-Nogueira 2021). A spread that comes from a definition rather than
 * from the food (fibre method, carbohydrate published another way) is not averaged: those values
 * come from one reference table (step 4b).
 *
 *   0. One vote per table: a table that publishes several records of the food (cultivars, two
 *      releases) shares one vote among them, so its records weigh as much as another table's one.
 *   1. Water basis: every record's nutrients are rescaled to the members' (table-weighted) median water,
 *      x × (100 − w_target) / (100 − w_record); records without water, and dry foods (record or
 *      target water below 15 g, where the water difference is small), are left as published.
 *   2. Quality weight per value from the table's stated provenance: analytical 1, calculated 0.75,
 *      borrowed 0.5, estimated 0.25; an unstated value takes the caller's default. A borrowed value
 *      equal to another member's value is the same measurement and counts once.
 *   3. Outliers: with at least three values, a value further than 3 × MAD from the median is
 *      dropped (median and MAD by table vote; MAD floored at 10 % of the median, so identical
 *      values do not reject every other).
 *   4. The weighted median of the remaining values.
 *   4b. Definition-driven fields: dietary fibre by AOAC 2011.25 (which counts resistant starch and
 *      low-molecular-weight fibre) is left out when another member publishes fibre by the classic
 *      AOAC 985.29/991.43 methods (Westenbrink 2013: keep the two apart). When carbohydrate,
 *      fibre or sugars still spread by a coefficient of variation above 30 %, the three come
 *      together from one reference member, the first in `referenceRank` order that publishes
 *      carbohydrate and fibre, so total carbohydrate and the fibre inside it stay one table's
 *      definition.
 *   5. Coherence: water is the members' table-weighted median; energy is recomputed from the chosen protein, fat,
 *      available carbohydrate, fibre and polyols with the general factors of scripts/lib/eu-energy.mjs
 *      (4/9/4/2, polyols 2.4); sugar is clamped to carbohydrate and sat + mono + poly to fat; the
 *      proximates (water + protein + fat + carbs, carbs already including fibre) are totalled for
 *      the caller to report when they are off 100 g by more than 5 g.
 *   6. Provenance: each value records how many tables support it and the range they span; a core
 *      nutrient whose supporting values still vary by a coefficient of variation above 30 % marks
 *      the food as contested.
 */
import { euEnergy } from '../eu-energy.mjs';
import { NUTRIENT_FIELDS } from './contract.mjs';

export const QUALITY_WEIGHT = { analytical: 1, calculated: 0.75, borrowed: 0.5, estimated: 0.25 };
/** Below this water (g/100 g) a food is dry and is not rescaled. */
export const DRY_WATER_G = 15;
export const OUTLIER_MADS = 3;
const MAD_FLOOR_REL = 0.1;
export const CONTESTED_CV = 0.3;
/** Core nutrients checked for a contested spread, each with the mean below which a spread is noise. */
export const CORE_FLOORS = { energyKcal: 20, protein_g: 1, fat_g: 1, carbs_g: 1, fiber_g: 1, sugar_g: 1, sodium_mg: 20 };
const NOT_SCALED = new Set(['water_g']);

export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Weighted median of [{ v, w }]: the value where the cumulative weight reaches half the total (the mean of the two values when it lands exactly on half). */
export function weightedMedian(items) {
  const s = items.filter((i) => i.w > 0).sort((a, b) => a.v - b.v);
  if (!s.length) return null;
  const half = s.reduce((t, i) => t + i.w, 0) / 2;
  let cum = 0;
  for (let i = 0; i < s.length; i++) {
    cum += s[i].w;
    if (Math.abs(cum - half) < 1e-9 && i + 1 < s.length) return (s[i].v + s[i + 1].v) / 2;
    if (cum > half) return s[i].v;
  }
  return s[s.length - 1].v;
}

/** A per-100 g vector moved from its own water to `target` water (water itself set to the target); unchanged for dry foods or unknown water. */
export function toWaterBasis(per100g, target) {
  const w = per100g.water_g;
  if (w == null || target == null || w < DRY_WATER_G || target < DRY_WATER_G || w >= 100) return { ...per100g };
  const f = (100 - target) / (100 - w);
  const out = {};
  for (const [k, v] of Object.entries(per100g)) out[k] = v == null ? v : NOT_SCALED.has(k) ? target : v * f;
  return out;
}

/**
 * The items within 3 × MAD of the median (all of them below three values). An item's `vote` (its
 * share of its table's one vote, default 1) weighs the median and the MAD, so a table with several
 * records of the food cannot outvote the others into calling them outliers.
 */
export function dropOutliers(items) {
  if (items.length < 3) return items;
  const vote = (i) => i.vote ?? 1;
  const med = weightedMedian(items.map((i) => ({ v: i.v, w: vote(i) })));
  const mad = Math.max(weightedMedian(items.map((i) => ({ v: Math.abs(i.v - med), w: vote(i) }))), MAD_FLOOR_REL * Math.abs(med));
  return items.filter((i) => Math.abs(i.v - med) <= OUTLIER_MADS * mad + 1e-9);
}

/** Energy (kcal, kJ) from protein, fat, available carbohydrate, fibre and polyols; null without protein, fat and carbs. */
export function atwaterEnergy(p) {
  if (p.protein_g == null || p.fat_g == null || p.carbs_g == null) return null;
  const availableCarb_g = Math.max(0, p.carbs_g - (p.fiber_g ?? 0) - (p.polyol_g ?? 0));
  return euEnergy({ protein_g: p.protein_g, fat_g: p.fat_g, availableCarb_g, fiber_g: p.fiber_g ?? 0, polyol_g: p.polyol_g ?? 0 });
}

const coefVar = (xs) => {
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
  if (!mean) return 0;
  return Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / xs.length) / mean;
};
const sameValue = (a, b) => Math.abs(a - b) <= 1e-6 + 1e-3 * Math.max(Math.abs(a), Math.abs(b));
const round = (x, dp = 3) => Math.round(x * 10 ** dp) / 10 ** dp;

/**
 * Resolve records ({ source, code, per100g, quality }) of one food into one per-100 g vector.
 * `defaultQuality(record)` is the provenance assumed for a value whose table states none.
 * `referenceRank(record)` orders the members for the definition-driven fields (step 4b; lower first).
 * Returns { per100g, sources, quality, resolved: { field: { n, lo, hi, reference? } }, contested: { field: cv },
 * proximates } where sources names the member whose value lies nearest the result.
 */
const DEFINITION_FIELDS = ['carbs_g', 'fiber_g', 'sugar_g'];
export const FIBRE_2011_25 = 'AOAC 2011.25';

export function resolveFood(records, { defaultQuality = () => 'calculated', referenceRank = () => 0 } = {}) {
  const tag = (r) => `${r.source}:${r.code}`;
  // How many of the records from each table publish a field: each takes that share of the table's vote.
  const share = (f, r) => 1 / records.filter((o) => o.source === r.source && o.per100g?.[f] != null).length;
  const waters = records.filter((r) => r.per100g?.water_g != null).map((r) => ({ v: r.per100g.water_g, w: share('water_g', r) }));
  const target = weightedMedian(waters);
  const scaled = records.map((r) => toWaterBasis(r.per100g ?? {}, target));
  const per100g = {};
  const sources = {};
  const quality = {};
  const resolved = {};
  const contested = {};
  for (const f of NUTRIENT_FIELDS) {
    let items = [];
    records.forEach((r, i) => {
      const raw = r.per100g?.[f];
      if (raw == null) return;
      const q = r.quality?.[f] ?? defaultQuality(r);
      const vote = share(f, r);
      items.push({ r, raw, v: f === 'water_g' ? raw : scaled[i][f], q, vote, w: (QUALITY_WEIGHT[q] ?? QUALITY_WEIGHT.calculated) * vote });
    });
    if (!items.length) continue;
    // Fibre by AOAC 2011.25 is another definition: left out beside a classic-method value.
    if (f === 'fiber_g' && items.some((it) => it.r.fiberMethod !== FIBRE_2011_25)) items = items.filter((it) => it.r.fiberMethod !== FIBRE_2011_25);
    // A borrowed value that repeats another member's value is that member's measurement again.
    items = items.filter((it) => it.q !== 'borrowed' || !items.some((o) => o !== it && sameValue(o.raw, it.raw) && (o.q !== 'borrowed' || items.indexOf(o) < items.indexOf(it))));
    const kept = f === 'water_g' ? items : dropOutliers(items);
    const value = f === 'water_g' ? target : weightedMedian(kept);
    const nearest = [...kept].sort((a, b) => Math.abs(a.v - value) - Math.abs(b.v - value) || b.w - a.w)[0];
    per100g[f] = round(value);
    sources[f] = tag(nearest.r);
    if (nearest.q === 'borrowed' || nearest.q === 'estimated') quality[f] = nearest.q;
    const vs = kept.map((i) => i.v);
    resolved[f] = { n: new Set(kept.map((i) => i.r.source)).size, lo: round(Math.min(...vs)), hi: round(Math.max(...vs)) };
    if (f in CORE_FLOORS && vs.length >= 2) {
      const mean = vs.reduce((s, x) => s + x, 0) / vs.length;
      const cv = coefVar(vs);
      if (mean >= CORE_FLOORS[f] && cv > CONTESTED_CV) contested[f] = round(cv, 2);
    }
  }
  // A definition-driven spread: carbohydrate, fibre and sugars from one reference member.
  if (DEFINITION_FIELDS.some((f) => contested[f] != null)) {
    const ref = records
      .map((r, i) => ({ r, i }))
      .filter(({ r }) => r.per100g?.carbs_g != null && r.per100g?.fiber_g != null && r.fiberMethod !== FIBRE_2011_25
        && !['borrowed', 'estimated'].includes(r.quality?.carbs_g) && !['borrowed', 'estimated'].includes(r.quality?.fiber_g))
      .sort((a, b) => referenceRank(a.r) - referenceRank(b.r) || a.i - b.i)[0];
    if (ref) {
      for (const f of DEFINITION_FIELDS) {
        const v = scaled[ref.i][f];
        if (v == null) continue;
        per100g[f] = round(v);
        sources[f] = tag(ref.r);
        delete quality[f];
        resolved[f] = { ...resolved[f], reference: tag(ref.r) };
      }
    }
  }
  if (per100g.fiber_g != null && per100g.carbs_g != null && per100g.fiber_g > per100g.carbs_g) per100g.fiber_g = per100g.carbs_g;
  if (per100g.sugar_g != null && per100g.carbs_g != null && per100g.sugar_g > per100g.carbs_g) per100g.sugar_g = per100g.carbs_g;
  const fats = ['satFat_g', 'monoFat_g', 'polyFat_g'].filter((k) => per100g[k] != null);
  const fatSum = fats.reduce((s, k) => s + per100g[k], 0);
  if (per100g.fat_g != null && fatSum > per100g.fat_g && fatSum > 0) for (const k of fats) per100g[k] = round(per100g[k] * (per100g.fat_g / fatSum));
  const energy = atwaterEnergy(per100g);
  if (energy) {
    per100g.energyKcal = energy.energyKcal;
    per100g.energyKj = energy.energyKj;
    for (const k of ['energyKcal', 'energyKj']) if (resolved[k]) resolved[k].computed = true; else resolved[k] = { n: 0, computed: true };
  }
  const prox = ['water_g', 'protein_g', 'fat_g', 'carbs_g'];
  const proximates = prox.every((k) => per100g[k] != null) ? round(prox.reduce((s, k) => s + per100g[k], 0), 1) : null;
  return { per100g, sources, quality, resolved, contested, proximates };
}
