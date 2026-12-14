/**
 * Reader for Fineli, the Finnish food composition database (THL, Release 20, "basic package 2"):
 * the semicolon-separated, Latin-1, decimal-comma CSVs in scripts/data-raw/tables/fineli/
 * (descript.txt documents them). Returns every food as a TableFood (see contract.mjs).
 *
 * Files read: food.csv (FOODID, Finnish FOODNAME, FOODTYPE, IGCLASS/IGCLASSP ingredient class,
 * FUCLASS/FUCLASSP food-use class), foodname_EN.csv (English names, upper case in the source,
 * returned in sentence case), component_value.csv (one row per food × EuroFIR component, BESTLOC
 * value, ACQTYPE, METHTYPE), foodaddunit.csv + foodunit_EN.csv (household measures), and the
 * igclass_EN / fuclass_EN labels.
 *
 * kind: FOODTYPE FOOD → "food", DISH → "dish". Fineli files every recipe-calculated food as a
 * DISH, which includes plain cooked staples such as boiled rice.
 *
 * group: the English ingredient-class label for a FOOD, the English food-use-class label for a
 * DISH (every DISH has ingredient class "DISH"); category maps the same class codes to USDA.
 *
 * Quality per value, from ACQTYPE (where the value was acquired) and METHTYPE (how it was
 * obtained), with the EuroFIR thesaurus meanings in acqtype_EN.csv / methtype_EN.csv:
 *   - ACQTYPE F (food composition table) → "borrowed", whatever the method;
 *   - METHTYPE A (analytical result), AG (analytical, generic), D (aggregation of contributing
 *     analytical results) → "analytical";
 *   - METHTYPE I / IG (imputed from a related food), K (calculated from a related food),
 *     O (imputed from another food and component) → "borrowed";
 *   - METHTYPE S (summation of constituents), CG (calculated, generic), G (aggregate food),
 *     P (component profile), R (recipe), T (conversion factors) → "calculated";
 *   - METHTYPE E (other), L (regulatory estimate), U (logical deduction), X (unknown) →
 *     "estimated".
 * A field derived from several components takes the weakest of their qualities, in the order
 * analytical > calculated > borrowed > estimated.
 *
 * Conversions to USDA definitions:
 *   - energyKj = ENERC (kJ, the table's own energy); energyKcal = ENERC / 4.184;
 *   - carbs_g = CHOAVL (available carbohydrate, sugars + starch by weight) + FIBC (fibre,
 *     total; Fineli's published dietary fibre); sugar_g = SUGAR; polyol_g = SUGOH;
 *   - fat classes FASAT / FAMCIS (monounsaturated cis) / FAPU / FATRN are g per 100 g food;
 *     F20D5N3 (EPA), F22D6N3 (DHA), F18D3N3 (ALA) are mg per 100 g food → g;
 *   - vitA_ug = VITA (already µg retinol activity equivalents); vitE_mg = VITE (α-tocopherol);
 *   - sodium_mg = NA, or salt (NACL, mg) / 2.5 when NA is absent;
 *   - FODMAP components: fructose_g = FRUS, glucose_g = GLUS, lactose_g = LACS (anhydrous; the
 *     table states no hydrate). Fineli publishes polyols only as the SUGOH total and no fructan
 *     or raffinose-family component, so no sorbitol_g, mannitol_g, fructan_g or gos_g.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SOURCES } from './contract.mjs';

const { source: SOURCE, band: BAND } = SOURCES.fineli;

/** Parse one Fineli CSV (Latin-1, ";"-separated, no quoting) into objects keyed by header. */
function readCsv(root, file) {
  const lines = readFileSync(join(root, file), 'latin1').split(/\r?\n/).filter((l) => l.length);
  const head = lines[0].split(';');
  return lines.slice(1).map((l) => {
    const cells = l.split(';');
    return Object.fromEntries(head.map((h, i) => [h, cells[i] ?? '']));
  });
}

const num = (s) => {
  const t = String(s ?? '').trim();
  if (!t) return null;
  const v = Number(t.replace(',', '.'));
  return Number.isFinite(v) ? v : null;
};

const QUALITY_RANK = ['analytical', 'calculated', 'borrowed', 'estimated'];
const weakest = (...qs) => (qs.some((q) => !q) ? undefined : qs.reduce((a, b) => (QUALITY_RANK.indexOf(a) >= QUALITY_RANK.indexOf(b) ? a : b)));

const METHOD_QUALITY = {
  A: 'analytical', AG: 'analytical', D: 'analytical',
  I: 'borrowed', IG: 'borrowed', K: 'borrowed', O: 'borrowed',
  S: 'calculated', CG: 'calculated', G: 'calculated', P: 'calculated', R: 'calculated', T: 'calculated',
  E: 'estimated', L: 'estimated', U: 'estimated', X: 'estimated',
};
/** The provenance of one component value (see the header). */
export const valueQuality = (acqtype, methtype) => (acqtype === 'F' ? 'borrowed' : METHOD_QUALITY[methtype] ?? 'estimated');

/** Components copied straight to a field: [EuroFIR code, field, factor to the field's unit]. */
const DIRECT = [
  ['WATER', 'water_g', 1], ['PROT', 'protein_g', 1], ['FAT', 'fat_g', 1],
  ['FASAT', 'satFat_g', 1], ['FAMCIS', 'monoFat_g', 1], ['FAPU', 'polyFat_g', 1], ['FATRN', 'transFat_g', 1],
  ['F20D5N3', 'epa_g', 0.001], ['F22D6N3', 'dha_g', 0.001], ['F18D3N3', 'ala_g', 0.001],
  ['CHOLE', 'cholesterol_mg', 1], ['FIBC', 'fiber_g', 1], ['SUGAR', 'sugar_g', 1], ['SUGOH', 'polyol_g', 1],
  ['FRUS', 'fructose_g', 1], ['GLUS', 'glucose_g', 1], ['LACS', 'lactose_g', 1],
  ['K', 'potassium_mg', 1], ['CA', 'calcium_mg', 1], ['MG', 'magnesium_mg', 1], ['FE', 'iron_mg', 1],
  ['VITA', 'vitA_ug', 1], ['VITC', 'vitC_mg', 1], ['VITE', 'vitE_mg', 1],
];

/** USDA category per Fineli ingredient class (FOODs), most specific code first. */
const IG_CATEGORY = {
  FRUITTOT: 'Fruits and Fruit Juices', VEGTOT: 'Vegetables and Vegetable Products', POTATOT: 'Vegetables and Vegetable Products',
  NUTSEED: 'Nut and Seed Products', PEABEAN: 'Legumes and Legume Products', LEGUPROD: 'Legumes and Legume Products',
  SOYAPROD: 'Legumes and Legume Products', LEGULIQ: 'Legumes and Legume Products',
  CERTOT: 'Cereal Grains and Pasta', CERBAR: 'Snacks', MILKTOT: 'Dairy and Egg Products', EGGTOT: 'Dairy and Egg Products',
  FATTOT: 'Fats and Oils', FISH: 'Finfish and Shellfish Products', FISHPROD: 'Finfish and Shellfish Products',
  SHELLFIS: 'Finfish and Shellfish Products', BEEF: 'Beef Products', PORK: 'Pork Products',
  LAMM: 'Lamb, Veal, and Game Products', GAME: 'Lamb, Veal, and Game Products', POULTRY: 'Poultry Products',
  SAUSAGE: 'Sausages and Luncheon Meats', SAUSCUTS: 'Sausages and Luncheon Meats', MEATCUTS: 'Sausages and Luncheon Meats',
  BEVTOT: 'Beverages', ALCTOT: 'Alcoholic Beverages', SUGARTOT: 'Sweets', FLAVTOT: 'Spices and Herbs', SALT: 'Spices and Herbs',
  BABYFOOD: 'Baby Foods', MMILK: 'Baby Foods',
};

/** USDA category per Fineli food-use class (DISHes), most specific code first. */
const FU_CATEGORY = {
  FRUDITOT: 'Fruits and Fruit Juices', LEGUTOT: 'Legumes and Legume Products', LEGUSOUP: 'Soups, Sauces, and Gravies',
  LEGUSAUC: 'Soups, Sauces, and Gravies', VEGDITOT: 'Vegetables and Vegetable Products', VEGSOUP: 'Soups, Sauces, and Gravies',
  VEGSAUC: 'Soups, Sauces, and Gravies', SALADTOT: 'Meals, Entrees, and Side Dishes', POTATOT: 'Vegetables and Vegetable Products',
  BRMIX: 'Baked Products', BRWHITE: 'Baked Products', BRRYE: 'Baked Products', BUN: 'Baked Products', BAKSWEET: 'Baked Products',
  BAKSALT: 'Baked Products', PANCAKE: 'Baked Products', BISCUSWE: 'Baked Products', BISCUSAV: 'Baked Products',
  RICEADD: 'Cereal Grains and Pasta', PASTAADD: 'Cereal Grains and Pasta', PORR: 'Cereal Grains and Pasta', FLOUR: 'Cereal Grains and Pasta',
  CERBRKF: 'Breakfast Cereals', CERBAR: 'Snacks', SANDWICH: 'Fast Foods', PIZZA: 'Fast Foods',
  MILKDTOT: 'Dairy and Egg Products', MILKSAUC: 'Soups, Sauces, and Gravies', FATTOT: 'Fats and Oils', EGGDISH: 'Dairy and Egg Products',
  FISH: 'Finfish and Shellfish Products', FISHPROD: 'Finfish and Shellfish Products', SEAFOOD: 'Finfish and Shellfish Products',
  FISHSOUP: 'Soups, Sauces, and Gravies', SEAFSOUP: 'Soups, Sauces, and Gravies', FISHSAUC: 'Soups, Sauces, and Gravies',
  SEAFSAUC: 'Soups, Sauces, and Gravies', FISHDISH: 'Meals, Entrees, and Side Dishes', SEAFDISH: 'Meals, Entrees, and Side Dishes',
  MEATSOUP: 'Soups, Sauces, and Gravies', POULTSOU: 'Soups, Sauces, and Gravies', MEATSAUC: 'Soups, Sauces, and Gravies',
  POULSAUC: 'Soups, Sauces, and Gravies', MEATDISH: 'Meals, Entrees, and Side Dishes', POULTDIS: 'Meals, Entrees, and Side Dishes',
  OFFALDI: 'Meals, Entrees, and Side Dishes', POULTRY: 'Poultry Products', SAUSCUTS: 'Sausages and Luncheon Meats',
  MEATCUTS: 'Sausages and Luncheon Meats', SAUSAGE: 'Sausages and Luncheon Meats', BEVTOT: 'Beverages', ALCTOT: 'Alcoholic Beverages',
  SUGARTOT: 'Sweets', SPICES: 'Spices and Herbs', SPISAUCE: 'Soups, Sauces, and Gravies', SAVSAUCE: 'Soups, Sauces, and Gravies',
  DESSAUCE: 'Sweets', SNACKSAV: 'Snacks', BABYFTOT: 'Baby Foods',
};

/** Household measures read as portions (whole kilograms and the 1000 kJ / table portions are not). */
const PORTION_UNITS = new Set(['DL', 'RKL', 'TL', 'KPL_S', 'KPL_M', 'KPL_L', 'KPL_VALM', 'PORTS', 'PORTM', 'PORTL']);

/** Sentence case for Fineli's upper-case English names; tokens with digits keep their case. */
const sentenceCase = (s) => {
  const lower = s.trim().replace(/\S+/g, (w) => (/\d/.test(w) ? w : w.toLowerCase()));
  return lower.charAt(0).toUpperCase() + lower.slice(1);
};

const round = (x, d = 4) => Math.round(x * 10 ** d) / 10 ** d;

const solids = (p) => (p.water_g ?? 0) + (p.protein_g ?? 0) + (p.fat_g ?? 0) + (p.carbs_g ?? 0);

/**
 * Keep water + protein + fat + carbohydrate physically possible (≤ 105 g). Some foods publish an
 * available carbohydrate that already holds the fibre; there carbs_g falls back to Fineli's
 * carbohydrate by difference (CHOCDF) when that is the smaller. Many recipe-calculated dishes
 * publish a water content that does not take out the water lost in cooking while their other
 * components do; when the sum is still over 105 g that water value is omitted.
 */
function reconcileSolids(per100g, quality, byDifference) {
  if (solids(per100g) <= 105) return;
  if (byDifference && per100g.carbs_g != null && byDifference.v < per100g.carbs_g) {
    per100g.carbs_g = round(byDifference.v);
    quality.carbs_g = byDifference.q;
  }
  if (solids(per100g) <= 105) return;
  delete per100g.water_g;
  delete quality.water_g;
}

export async function readTable({ root }) {
  const foods = readCsv(root, 'food.csv');
  const en = new Map(readCsv(root, 'foodname_EN.csv').map((r) => [r.FOODID, r.FOODNAME]));
  const label = (file) => new Map(readCsv(root, file).map((r) => [r.THSCODE, r.DESCRIPT.trim()]));
  const igLabel = label('igclass_EN.csv');
  const fuLabel = label('fuclass_EN.csv');
  const unitLabel = label('foodunit_EN.csv');

  /** FOODID → Map(EUFDNAME → { v, q }) */
  const values = new Map();
  for (const r of readCsv(root, 'component_value.csv')) {
    const v = num(r.BESTLOC);
    if (v == null) continue;
    if (!values.has(r.FOODID)) values.set(r.FOODID, new Map());
    values.get(r.FOODID).set(r.EUFDNAME, { v, q: valueQuality(r.ACQTYPE, r.METHTYPE) });
  }
  const portions = new Map();
  for (const r of readCsv(root, 'foodaddunit.csv')) {
    const grams = num(r.MASS);
    if (!PORTION_UNITS.has(r.FOODUNIT) || !grams) continue;
    if (!portions.has(r.FOODID)) portions.set(r.FOODID, []);
    portions.get(r.FOODID).push({ label: unitLabel.get(r.FOODUNIT) ?? r.FOODUNIT, grams });
  }

  return foods.map((f) => {
    const vals = values.get(f.FOODID) ?? new Map();
    const per100g = {};
    const quality = {};
    const set = (field, v, q) => {
      if (v == null || !Number.isFinite(v)) return;
      per100g[field] = round(Math.max(0, v));
      if (q) quality[field] = q;
    };
    for (const [code, field, factor] of DIRECT) {
      const c = vals.get(code);
      if (c) set(field, c.v * factor, c.q);
    }
    const energy = vals.get('ENERC');
    if (energy) {
      set('energyKj', energy.v, energy.q);
      set('energyKcal', energy.v / 4.184, energy.q);
    }
    const avail = vals.get('CHOAVL');
    const fibre = vals.get('FIBC');
    if (avail) set('carbs_g', avail.v + (fibre?.v ?? 0), weakest(avail.q, fibre?.q ?? avail.q));
    reconcileSolids(per100g, quality, vals.get('CHOCDF'));
    const na = vals.get('NA');
    const salt = vals.get('NACL');
    if (na) set('sodium_mg', na.v, na.q);
    else if (salt) set('sodium_mg', salt.v / 2.5, salt.q);

    const isDish = f.FOODTYPE === 'DISH';
    const groupCode = isDish ? f.FUCLASS : f.IGCLASS;
    const group = (isDish ? fuLabel : igLabel).get(groupCode) ?? groupCode;
    const map = isDish ? FU_CATEGORY : IG_CATEGORY;
    const category = map[groupCode] ?? map[isDish ? f.FUCLASSP : f.IGCLASSP] ?? null;
    const enName = en.get(f.FOODID);
    return {
      source: SOURCE,
      code: f.FOODID,
      fdcId: BAND + Number(f.FOODID),
      name: enName ? sentenceCase(enName) : null,
      nameNative: f.FOODNAME.trim() ? sentenceCase(f.FOODNAME) : null,
      group,
      category,
      kind: isDish ? 'dish' : f.FOODTYPE === 'FOOD' ? 'food' : 'unknown',
      per100g,
      quality,
      energyBasis: 'table',
      portions: portions.get(f.FOODID) ?? [],
    };
  });
}
