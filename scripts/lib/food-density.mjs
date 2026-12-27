/**
 * Pure helpers of scripts/build-food-density.mjs: reading a density from a USDA FDC portion label
 * and from a FAO/INFOODS Density Database value.
 */

/** Millilitres per volume word of a portion label (US customary, as src/core/units.ts). */
const ML = {
  cup: 236.588, cups: 236.588, tbsp: 14.7868, tablespoon: 14.7868, tablespoons: 14.7868,
  tsp: 4.92892, teaspoon: 4.92892, teaspoons: 4.92892, 'fl oz': 29.5735,
};
/** Fineli's unnumbered household measures (DL, RKL, TL) in millilitres. */
export const OWN_MEASURES = [['decilitre', 100], ['tablespoon', 15], ['teaspoon', 5]];
export const round4 = (x) => Math.round(x * 10000) / 10000;

/** Density (g/ml) of one FDC portion: its leading amount × the first volume word it names. */
export function portionDensity(label, grams) {
  const m = /^\s*([\d.]+)\s+(.*)$/.exec(label);
  if (!m || !(grams > 0)) return null;
  const amount = Number(m[1]);
  const words = m[2].toLowerCase();
  // "1 envelope (1 tbsp)": the measure in brackets is the volume.
  const inner = /\((\d+(?:\.\d+)?)\s*(tbsp|tsp|cup|fl oz)\)/.exec(words);
  if (inner) return grams / (Number(inner[1]) * ML[inner[2]]);
  const unit = /\bfl oz\b/.test(words) ? 'fl oz' : (/\b(cups?|tablespoons?|tbsp|teaspoons?|tsp)\b/.exec(words) ?? [])[1];
  if (!unit || !(amount > 0)) return null;
  return grams / (amount * ML[unit]);
}

/** A FAO value: a number, or "a-b" read at its midpoint. */
export function faoValue(v) {
  if (typeof v === 'number') return { value: v, spread: 0 };
  const s = String(v ?? '').trim();
  if (!s) return null;
  const r = /^([\d.]+)\s*-\s*([\d.]+)$/.exec(s);
  if (r) {
    const a = Number(r[1]), b = Number(r[2]);
    return { value: (a + b) / 2, spread: (b - a) / (a + b) };
  }
  const n = Number(s);
  return Number.isFinite(n) ? { value: n, spread: 0 } : null;
}

