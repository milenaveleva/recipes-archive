/**
 * Shared reader for the ANSES Ciqual 2020 XML release (git-ignored build inputs in
 * scripts/data-raw/): foods, constituents and per-100g composition, mapped to the
 * NutrientVector field names used by usda-foods.json. Used by build-ciqual.mjs (the
 * curated france-foods.json subset), fill-nutrient-gaps.mjs (borrowing missing values
 * for USDA foods) and build-national-foods.mjs (`loadCiqualFoods`, the reviewed plain
 * ingredients as primary records).
 *
 * The files are windows-1252 encoded and use decimal commas. Special values:
 * "traces" → 0, "-" → unknown, "< x" → unknown (below the quantification limit, value
 * not given) — an unknown field is omitted, the engine's contract for "not zero, just
 * unmeasured".
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { euEnergy } from './eu-energy.mjs';

const RAW = (f) => fileURLToPath(new URL(`../data-raw/${f}`, import.meta.url));

/** Read a Ciqual XML file (windows-1252) as a string. */
export const readXml = (f) => new TextDecoder('windows-1252').decode(readFileSync(RAW(f)));

/** Iterate the records of one element type → array of { tag: trimmed text }. */
export function records(xml, element) {
  const out = [];
  const re = new RegExp(`<${element}>([\\s\\S]*?)</${element}>`, 'g');
  for (const m of xml.matchAll(re)) {
    const rec = {};
    // Lazy body match: Ciqual writes "< 0,5" values with a raw, unescaped "<".
    for (const f of m[1].matchAll(/<(\w+)>([\s\S]*?)<\/\1>/g)) rec[f[1]] = f[2].trim();
    out.push(rec);
  }
  return out;
}

/** Parse a Ciqual `teneur` to a number or null. "-"/blank/"< x" → null (unknown),
 *  "traces" → 0, "12,3" → 12.3 (decimal comma). */
export function pv(x) {
  if (x == null) return null;
  const s = String(x).trim();
  if (s === '' || s === '-') return null;
  if (/^traces$/i.test(s)) return 0;
  if (/^</.test(s)) return null;
  const n = parseFloat(s.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

// Ciqual const_code → NutrientVector field (units already match: g, mg, µg per 100 g).
// Energy is the Regulation (EU) 1169/2011 value; protein is Ciqual's headline
// "N × Jones factor" value; vitamin K is K1 (phylloquinone, as USDA's vitK_ug).
export const FIELD = {
  327: 'energyKj', 328: 'energyKcal', 400: 'water_g', 25000: 'protein_g', 40000: 'fat_g',
  40302: 'satFat_g', 40303: 'monoFat_g', 40304: 'polyFat_g', 32000: 'sugar_g',
  34100: 'fiber_g', 34000: 'polyol_g', 10110: 'sodium_mg', 10190: 'potassium_mg',
  10200: 'calcium_mg', 10260: 'iron_mg', 10120: 'magnesium_mg', 10150: 'phosphorus_mg',
  10300: 'zinc_mg', 10290: 'copper_mg', 10251: 'manganese_mg', 10340: 'selenium_ug',
  55100: 'vitC_mg', 53100: 'vitE_mg', 54101: 'vitK_ug', 52100: 'vitD_ug',
  56100: 'thiamin_mg', 56200: 'riboflavin_mg', 56310: 'niacin_mg', 56400: 'pantothenicAcid_mg',
  56500: 'vitB6_mg', 56700: 'folate_ug', 56600: 'vitB12_ug', 75100: 'cholesterol_mg',
  60000: 'alcohol_g', 42053: 'epa_g', 42263: 'dha_g',
};
export const GLUCIDES = 31000; // available carbohydrate (sugars + starch + polyols)
export const ORGANIC_ACIDS = 65000;
export const RETINOL = 51200;
export const BETA_CAROTENE = 51330;

const round = (x) => Math.round(x * 1000) / 1000;

/** Build the per-100g NutrientVector from one food's const_code → value map. */
export function buildVector(v) {
  const n = {};
  for (const [code, field] of Object.entries(FIELD)) {
    const x = v.get(Number(code));
    if (x != null) n[field] = x;
  }
  // Ciqual reports *available* carbohydrate; the engine's carbs_g is total
  // carbohydrate (USDA "by difference", fibre included) from which it subtracts
  // fibre and polyols itself, so add the fibre back.
  const glu = v.get(GLUCIDES);
  if (glu != null) n.carbs_g = round(glu + (n.fiber_g ?? 0));
  // Vitamin A as µg RAE = retinol + β-carotene / 12 (IOM 2001); only when both are known.
  const ret = v.get(RETINOL), bc = v.get(BETA_CAROTENE);
  if (ret != null && bc != null) n.vitA_ug = round(ret + bc / 12);
  return n;
}

/**
 * Load Ciqual foods with their composition. `wanted` (a Set of alim_codes) limits the
 * composition scan to those foods; omit it to load the whole table (~3,200 foods).
 * Returns { constNames, foods: Map<alim_code, { code, nameFr, nameEn, grp, ssgrp, v, n }> },
 * where `v` is the raw const_code → value map and `n` the NutrientVector built from it.
 * With `belowLimit`, each food also carries `lt`, the Set of const_codes published as
 * "< x" (below the quantification limit), which `v` and `n` leave out.
 */
export function loadCiqual({ wanted = null, belowLimit = false, log = () => {} } = {}) {
  log('→ reading Ciqual 2020 constituents + foods…');
  const constNames = new Map(records(readXml('ciqual-2020-const.xml'), 'CONST').map((c) => [Number(c.const_code), c.const_nom_eng]));
  for (const code of [...Object.keys(FIELD).map(Number), GLUCIDES, ORGANIC_ACIDS, RETINOL, BETA_CAROTENE]) {
    if (!constNames.has(code)) throw new Error(`Ciqual constituent ${code} missing from const table`);
  }
  const alim = records(readXml('ciqual-2020-alim.xml'), 'ALIM');
  log(`  ${alim.length} foods, ${constNames.size} constituents`);

  log('→ reading Ciqual 2020 composition (≈57 MB)…');
  const values = new Map();
  const lt = new Map();
  let rows = 0;
  for (const c of records(readXml('ciqual-2020-compo.xml'), 'COMPO')) {
    rows++;
    const id = Number(c.alim_code);
    if (wanted && !wanted.has(id)) continue;
    const x = pv(c.teneur);
    if (belowLimit && /^</.test(String(c.teneur).trim())) (lt.get(id) ?? lt.set(id, new Set()).get(id)).add(Number(c.const_code));
    if (x == null) continue;
    (values.get(id) ?? values.set(id, new Map()).get(id)).set(Number(c.const_code), x);
  }
  log(`  ${rows} composition rows scanned`);

  const foods = new Map();
  for (const a of alim) {
    const code = Number(a.alim_code);
    if (wanted && !wanted.has(code)) continue;
    foods.set(code, {
      code,
      nameFr: a.alim_nom_fr,
      nameEn: a.alim_nom_eng,
      grp: a.alim_grp_code,
      ssgrp: a.alim_ssgrp_code,
      v: values.get(code) ?? new Map(),
      n: buildVector(values.get(code) ?? new Map()),
      ...(belowLimit && { lt: lt.get(code) ?? new Set() }),
    });
  }
  return { constNames, foods };
}

/**
 * Energy of a Ciqual food from its own components with the Regulation (EU) 1169/2011
 * factors (`euEnergy`), for a food Ciqual publishes without one. Ciqual's available
 * carbohydrate (31000) includes the polyols, which are scored at their own factor.
 */
export function ciqualEnergy(v, n) {
  return euEnergy({
    protein_g: n.protein_g, fat_g: n.fat_g, availableCarb_g: v.get(GLUCIDES), fiber_g: n.fiber_g,
    polyol_g: n.polyol_g, alcohol_g: n.alcohol_g, organicAcids_g: v.get(ORGANIC_ACIDS), polyolsIncluded: true,
  });
}

// ── Primary records ─────────────────────────────────────────────────────────────────────

export const CIQUAL_REVIEW_FILE = fileURLToPath(new URL('../national/ciqual.json', import.meta.url));
const CIQUAL_FDC_BASE = 82_000_000;
const NEXT_BAND = 83_000_000;
const CORE = ['protein_g', 'fat_g', 'carbs_g', 'energyKcal', 'energyKj'];
/** Water, protein, fat, available carbohydrate, fibre, sugars, polyols, alcohol. */
const CORE_CONSTITUENTS = [400, 25000, 40000, GLUCIDES, 34100, 32000, 34000, 60000];
const USDA_CATEGORIES = new Set([
  'Fruits and Fruit Juices', 'Vegetables and Vegetable Products', 'Nut and Seed Products', 'Cereal Grains and Pasta',
  'Fats and Oils', 'Baked Products', 'Sweets', 'Spices and Herbs', 'Legumes and Legume Products', 'Dairy and Egg Products',
  'Seasonings and Spices', 'Finfish and Shellfish Products', 'Beverages', 'Soups, Sauces, and Gravies', 'Dairy substitutes', 'Mushrooms',
]);

/**
 * The plain ingredients of Ciqual as primary food records, per the hand review in
 * scripts/national/ciqual.json (`groups` keyed `alim_grp_code/alim_ssgrp_code`, `foods`
 * keyed alim_code). Returns
 * [{ source: 'FR-CIQUAL', code, fdcId, description, nameNative, category, n, energyBasis }].
 *
 * `n` is the same vector `loadCiqual` builds, plus `availableCarb_g` (Ciqual's available
 * carbohydrate, sugars + starch + polyols), with one rule relaxed for the core macros only
 * (water, protein, fat, available carbohydrate, fibre, sugars, polyols, alcohol): a value
 * published as "< x", below the quantification limit, reads as 0 like "traces", so a food
 * analysed as fat-free or protein-free is not dropped as unmeasured; every other field
 * keeps "< x" as unknown. `carbs_g` is then available carbohydrate + fibre, as in
 * `buildVector`. Energy is Ciqual's published Regulation (EU) 1169/2011 value
 * (`energyBasis: 'table'`); a food published without kcal and kJ gets both from
 * `ciqualEnergy` (`'EU-1169'`). A kept food without protein, fat, carbohydrate and energy
 * is dropped and counted, so a partial record never contributes 0 kcal.
 */
export function loadCiqualFoods({ log = () => {} } = {}) {
  const review = JSON.parse(readFileSync(CIQUAL_REVIEW_FILE, 'utf8'));
  const { foods } = loadCiqual({ belowLimit: true, log });
  const groupKey = (a) => `${a.grp}/${a.ssgrp}`;

  const unmapped = new Set([...foods.values()].map(groupKey).filter((k) => !review.groups[k]));
  if (unmapped.size) throw new Error(`Ciqual groups missing from ciqual.json: ${[...unmapped].join(', ')}`);
  for (const code of Object.keys(review.foods)) if (!foods.has(Number(code))) throw new Error(`ciqual.json food ${code} is not in Ciqual`);

  const out = [];
  let reviewedOut = 0;
  const noCore = [];
  for (const a of foods.values()) {
    const g = review.groups[groupKey(a)];
    const o = review.foods[a.code] ?? {};
    if (!(o.keep ?? g.keep)) { reviewedOut++; continue; }
    const category = o.category ?? g.category;
    if (!USDA_CATEGORIES.has(category)) throw new Error(`Ciqual food ${a.code}: category "${category}" is not a USDA category`);

    const v = new Map(a.v);
    for (const c of CORE_CONSTITUENTS) if (a.lt.has(c) && !v.has(c)) v.set(c, 0);
    const n = buildVector(v);
    const glu = v.get(GLUCIDES);
    if (glu != null) n.availableCarb_g = glu;
    let energyBasis = 'table';
    if (n.energyKcal == null && n.energyKj == null) {
      const e = ciqualEnergy(v, n);
      if (e) { Object.assign(n, e); energyBasis = 'EU-1169'; }
    }
    if (CORE.some((k) => n[k] == null)) { noCore.push(a.code); continue; }

    const fdcId = CIQUAL_FDC_BASE + a.code;
    if (fdcId >= NEXT_BAND) throw new Error(`Ciqual food ${a.code}: fdcId ${fdcId} leaves the FR-CIQUAL band`);
    out.push({
      source: 'FR-CIQUAL',
      code: String(a.code),
      fdcId,
      description: o.name ?? a.nameEn.replace(/\s*->\s*ARCHIVE\s*$/, '').trim(),
      nameNative: a.nameFr,
      category,
      n,
      energyBasis,
    });
  }
  out.sort((x, y) => x.fdcId - y.fdcId);
  log(`  ${out.length} Ciqual foods kept; ${reviewedOut} dropped by review; ${noCore.length} kept foods dropped for an incomplete core${noCore.length ? ` (${noCore.join(', ')})` : ''}`);
  return out;
}
