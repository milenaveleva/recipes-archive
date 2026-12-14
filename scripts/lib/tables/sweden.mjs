/**
 * Reader for Livsmedelsdatabasen, the Swedish food composition database (Livsmedelsverket,
 * LivsmedelData API 1.0.0): the snapshot scripts/data-raw/tables/sweden/livsmedelsdatabasen.json
 * ({ apiInfo, livsmedel: [{ nummer, namn, livsmedelsTyp, naringsvarden: [...] }] }, Swedish)
 * joined on `nummer` with livsmedel-en.json, the API's food list in English (`sprak=2`), for
 * the English names. Returns every food as a TableFood (see contract.mjs).
 *
 * The snapshot carries no food group, so group and category are null.
 *
 * kind: livsmedelsTyp "Analyserat" (analysed) → "food"; "Beräknat" (calculated) → "dish": every
 * Beräknat food is a recipe calculation (method "Beräknad (Recept, NLG faktorer använda)"),
 * which includes plain cooked foods such as a boiled egg.
 *
 * Quality per value, from the EuroFIR codes the API gives each value: ursprungkod (origin) F
 * (another food composition table) → "borrowed"; otherwise by metodtypkod: A, AG, D (analytical
 * result, generic analysis, aggregation of analysed values) → "analytical"; I, IG, K, O (taken
 * over or estimated from a similar or other food) → "borrowed"; S, CG, G, P, R, T (summation,
 * generic calculation, aggregate, nutrient profile, recipe, conversion factors) → "calculated";
 * E, L, U, X (other, regulatory, logical deduction, unknown) → "estimated". A value without
 * either code has no stated quality. A derived field takes the weakest quality of its parts
 * (analytical > calculated > borrowed > estimated).
 *
 * Values: vardetyp TR (trace) and BQ (below the quantification limit) → 0; every other value as
 * published, per 100 g edible portion. Conversions to USDA definitions:
 *   - energyKj / energyKcal: the table's own ENERC in kJ and in kcal;
 *   - carbs_g = CHO (available carbohydrate, by weight) + FIBT (dietary fibre);
 *   - fat classes FASAT / FAMS / FAPU are g per 100 g food (no trans-fat value is published);
 *     epa_g F20:5, dha_g F22:6, ala_g F18:3 (published as total C18:3), fa12_0_g F12:0;
 *   - vitA_ug: the table's vitamin A is in retinol equivalents (β-carotene / 6), so µg RAE is
 *     rebuilt as RETOL + CARTBTOT / 12 (other provitamin-A carotenoids are not published);
 *   - vitE_mg = VITE (α-tocopherol); cholesterol_mg = CHORL;
 *   - sodium_mg = NA, or salt (NACL, g) / 2.5 × 1000 when NA is absent.
 * The snapshot publishes sugars only as totals (SUGAR, MNSAC monosaccharides, DISAC
 * disaccharides, SUCS sucrose, added and free sugar): no free fructose, glucose or lactose, no
 * polyols, fructans or raffinose-family sugars, so no FODMAP component field is read.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SOURCES } from './contract.mjs';

const { source: SOURCE, band: BAND } = SOURCES.sweden;

const QUALITY_RANK = ['analytical', 'calculated', 'borrowed', 'estimated'];
const weakest = (...qs) => (qs.some((q) => !q) ? undefined : qs.reduce((a, b) => (QUALITY_RANK.indexOf(a) >= QUALITY_RANK.indexOf(b) ? a : b)));

const METHOD_QUALITY = {
  A: 'analytical', AG: 'analytical', D: 'analytical',
  I: 'borrowed', IG: 'borrowed', K: 'borrowed', O: 'borrowed',
  S: 'calculated', CG: 'calculated', G: 'calculated', P: 'calculated', R: 'calculated', T: 'calculated',
  E: 'estimated', L: 'estimated', U: 'estimated', X: 'estimated',
};
/** The provenance of one value (see the header); undefined when the API states none. */
export function valueQuality(v) {
  if (v.ursprungkod === 'F') return 'borrowed';
  if (v.metodtypkod) return METHOD_QUALITY[v.metodtypkod] ?? 'estimated';
  return v.ursprungkod ? 'estimated' : undefined;
}

/** Components copied straight to a field: [euroFIRkod, unit, field]. */
const DIRECT = [
  ['WATER', 'g', 'water_g'], ['PROT', 'g', 'protein_g'], ['FAT', 'g', 'fat_g'],
  ['FASAT', 'g', 'satFat_g'], ['FAMS', 'g', 'monoFat_g'], ['FAPU', 'g', 'polyFat_g'],
  ['F20:5', 'g', 'epa_g'], ['F22:6', 'g', 'dha_g'], ['F18:3', 'g', 'ala_g'], ['F12:0', 'g', 'fa12_0_g'],
  ['CHORL', 'mg', 'cholesterol_mg'], ['FIBT', 'g', 'fiber_g'], ['SUGAR', 'g', 'sugar_g'],
  ['K', 'mg', 'potassium_mg'], ['CA', 'mg', 'calcium_mg'], ['MG', 'mg', 'magnesium_mg'], ['FE', 'mg', 'iron_mg'],
  ['VITC', 'mg', 'vitC_mg'], ['VITE', 'mg', 'vitE_mg'], ['ENERC', 'kJ', 'energyKj'], ['ENERC', 'kcal', 'energyKcal'],
];

const round = (x, d = 4) => Math.round(x * 10 ** d) / 10 ** d;

export async function readTable({ root }) {
  const snap = JSON.parse(readFileSync(join(root, 'livsmedelsdatabasen.json'), 'utf8'));
  const en = new Map(JSON.parse(readFileSync(join(root, 'livsmedel-en.json'), 'utf8')).livsmedel.map((f) => [f.nummer, f.namn]));

  return snap.livsmedel.map((f) => {
    /** `${euroFIRkod}|${enhet}` → { v, q } */
    const vals = new Map();
    for (const n of f.naringsvarden) {
      if (typeof n.varde !== 'number' || !Number.isFinite(n.varde)) continue;
      const v = n.vardetypkod === 'TR' || n.vardetypkod === 'BQ' ? 0 : n.varde;
      vals.set(`${n.euroFIRkod}|${n.enhet}`, { v, q: valueQuality(n) });
    }
    const per100g = {};
    const quality = {};
    const set = (field, v, q) => {
      if (v == null || !Number.isFinite(v)) return;
      per100g[field] = round(Math.max(0, v));
      if (q) quality[field] = q;
    };
    for (const [code, unit, field] of DIRECT) {
      const c = vals.get(`${code}|${unit}`);
      if (c) set(field, c.v, c.q);
    }
    const cho = vals.get('CHO|g');
    const fib = vals.get('FIBT|g');
    if (cho) set('carbs_g', cho.v + (fib?.v ?? 0), weakest(cho.q, fib ? fib.q : cho.q));
    const ret = vals.get('RETOL|µg');
    const bc = vals.get('CARTBTOT|µg');
    if (ret && bc) set('vitA_ug', ret.v + bc.v / 12, weakest(ret.q, bc.q));
    // A water content that leaves water + protein + fat + carbohydrate over 105 g (a
    // borrowed value that does not fit the food) is omitted.
    const solids = ['water_g', 'protein_g', 'fat_g', 'carbs_g'].reduce((s, k) => s + (per100g[k] ?? 0), 0);
    if (solids > 105) {
      delete per100g.water_g;
      delete quality.water_g;
    }
    const na = vals.get('NA|mg');
    const salt = vals.get('NACL|g');
    if (na) set('sodium_mg', na.v, na.q);
    else if (salt) set('sodium_mg', (salt.v / 2.5) * 1000, salt.q);

    const enName = en.get(f.nummer)?.trim();
    return {
      source: SOURCE,
      code: String(f.nummer),
      fdcId: BAND + f.nummer,
      name: enName || null,
      nameNative: f.namn?.trim() || null,
      group: null,
      category: null,
      kind: f.livsmedelsTyp === 'Analyserat' ? 'food' : f.livsmedelsTyp === 'Beräknat' ? 'dish' : 'unknown',
      per100g,
      quality,
      energyBasis: 'table',
      portions: [],
    };
  });
}
