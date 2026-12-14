/**
 * Reader for Matvaretabellen, the Norwegian Food Composition Table 2026 (Norwegian Food Safety
 * Authority), English edition: scripts/data-raw/tables/norway/Norwegian Food Composition Table 2026.xlsx.
 * Returns every food as a TableFood (see contract.mjs).
 *
 * Sheets read: "Foods (all nutrients)" (one row per food, decimal-comma text values, with a
 * header row naming each food group above its foods), "Sources (all nutrients)" (the same grid,
 * each cell holding the source code of that value) and "Source Lookup" (source code →
 * description). The workbook names foods in English only, so nameNative is null.
 *
 * code: "Matvare ID" ("GG.NNN", group and item); fdcId = 92_000_000 + GG × 1000 + NNN.
 *
 * kind: the table does not label dishes. A food whose protein or fat is a recipe calculation
 * (source MI0002 "EuroFIR recipe calculation procedure", or an in-house recipe source) is a
 * "dish" when it sits in the group "Other foods and dishes" or its name says "home-made";
 * every other food is a "food" (a cooked or aggregated single food, e.g. a boiled egg or raw
 * beef averaged over cuts, is calculated with the same recipe procedure).
 *
 * category: from the group header; the mixed groups "Meat and poultry", "Cereals, bread and
 * cakes" and "Beverages" are split by the head word of the English name.
 *
 * Quality per value, from the description of its source code (`sourceQuality`):
 *   - "borrowed": another food composition table or database (Swedish, Finnish, Danish, French,
 *     Icelandic, UK, US, Dutch, Swiss, Italian, Japanese, Spanish, Estonian), a value converted
 *     from one, or a value calculated or imputed from a similar or related food;
 *   - "analytical": Norwegian and Nordic analysis projects, published analytical reports and
 *     papers, the seafood database, an industry "analysed value", a mean of analysed values, and
 *     an analysed value below the limit of quantification set to zero;
 *   - "calculated": EuroFIR calculation procedures (recipe, energy, salt, water by difference,
 *     sums of fatty acids or sugars, vitamin A activity), in-house and industry recipes,
 *     aggregates and sales-weighted means, fatty acids from conversion factors;
 *   - "estimated": estimated values, naturally occurring zeros, unspecified industry data,
 *     product labels, personal communication, unknown method.
 * A field derived from several columns takes the weakest of their qualities
 * (analytical > calculated > borrowed > estimated).
 *
 * Conversions to USDA definitions:
 *   - energyKj / energyKcal: the table's own values (Regulation (EU) 1169/2011 factors);
 *   - carbs_g = Carbohydrate (available, sugar + starch) + Dietary fibre, omitted when it
 *     would put water + protein + fat + carbohydrate over 105 g;
 *   - fat classes (saturated, monounsaturated, polyunsaturated, trans), ALA C18:3n-3, EPA, DHA
 *     and C12:0 are g per 100 g food;
 *   - vitA_ug = "Vitamin A (RAE)" (retinol + β-carotene / 12);
 *   - vitamin E is published as α-tocopherol equivalents, not α-tocopherol, and is not read;
 *   - sodium_mg = Sodium, or Salt (g) / 2.5 × 1000 when sodium is absent.
 * The FODMAP components (single sugars, polyols, fructans, raffinose-family oligosaccharides) are
 * not published: sugars are given only as total, added and free sugar.
 */
import { join } from 'node:path';
import XLSX from 'xlsx';
import { SOURCES } from './contract.mjs';

const { source: SOURCE, band: BAND } = SOURCES.norway;
const FILE = 'Norwegian Food Composition Table 2026.xlsx';

const QUALITY_RANK = ['analytical', 'calculated', 'borrowed', 'estimated'];
const weakest = (...qs) => (qs.some((q) => !q) ? undefined : qs.reduce((a, b) => (QUALITY_RANK.indexOf(a) >= QUALITY_RANK.indexOf(b) ? a : b)));

/** Source codes whose description alone does not say how the value was obtained. */
const QUALITY_OVERRIDES = {
  '60a': 'analytical', '60b': 'analytical', // analysed, below the limit of quantification
  93: 'calculated', // KBS, the University of Oslo diet calculation system
  72: 'calculated', '224c': 'calculated', 286: 'calculated', 331: 'calculated',
  '321b': 'analytical', '321c': 'analytical', '321d': 'analytical', // NIFES Seafood Database (Norwegian analyses)
  211: 'analytical', 329: 'analytical', // analytical reports whose titles name a composition table
  328: 'borrowed', // a review article compiling other publications
  MI0232: 'borrowed', MIR003: 'estimated',
};
const TABLE_SOURCE = /food database|composition table|composition database|Composition of Foods|Standard Reference|FoodData Central|NEVO|Fineli|Frida|Ciqual|ISGEM|BEDCA|NutriData|Tabelle|Standard Tables|Food Databanks|Food Composition Database/i;

/** Quality of a value from its source code and that code's Source Lookup description. */
export function sourceQuality(code, description = '') {
  const d = description.trim();
  if (QUALITY_OVERRIDES[code]) return QUALITY_OVERRIDES[code];
  if (/similar food|related food/i.test(d)) return 'borrowed';
  if (/^Converted value from reference/i.test(d)) return 'borrowed';
  if (/^Calculated mean value from reference/i.test(d)) return 'analytical';
  if (/^Data from the industry/i.test(d)) return /analysed value/i.test(d) ? 'analytical' : /calculated/i.test(d) ? 'calculated' : 'estimated';
  if (/^MI/.test(code) || /^(Calculated|Value calculated|Aggregated)/i.test(d)) return 'calculated';
  if (/^(Estimated|Missing|Product information|Personal communication)|estimated\.?\s*$/i.test(d)) return 'estimated';
  if (TABLE_SOURCE.test(d)) return 'borrowed';
  return 'analytical';
}

/** Columns copied straight to a field: header → field. */
const DIRECT = {
  'Kilojoule (kJ)': 'energyKj', 'Kilokalorier (kcal)': 'energyKcal', 'Water (g)': 'water_g', 'Fat (g)': 'fat_g',
  'Saturated fatty acids (g)': 'satFat_g', 'Monounsaturated fatty acids (g)': 'monoFat_g',
  'Polyunsaturated fatty acids (g)': 'polyFat_g', 'Trans fatty acids (g)': 'transFat_g',
  'C12:0 (lauric acid) (g)': 'fa12_0_g', 'C18:3n-3 (alpha-linolenic acid) (g)': 'ala_g',
  'C20:5n-3 (eicosapentaenoic acid, EPA) (g)': 'epa_g', 'C22:6n-3 (docosahexaenoic acid, DHA) (g)': 'dha_g',
  'Cholesterol (mg)': 'cholesterol_mg', 'Sugar, total (g)': 'sugar_g', 'Dietary fibre (g)': 'fiber_g',
  'Protein (g)': 'protein_g', 'Vitamin A (RAE) (RAE)': 'vitA_ug', 'Vitamin C (askorbic acid) (mg)': 'vitC_mg',
  'Calcium (Ca) (mg)': 'calcium_mg', 'Iron (Fe) (mg)': 'iron_mg', 'Potassium (K) (mg)': 'potassium_mg',
  'Magnesium (Mg) (mg)': 'magnesium_mg',
};
const CARB = 'Carbohydrate (g)';
const FIBRE = 'Dietary fibre (g)';
const SODIUM = 'Sodium (Na) (mg)';
const SALT = 'Salt (NaCl) (g)';

const GROUP_CATEGORY = {
  'Dairy products': 'Dairy and Egg Products', Egg: 'Dairy and Egg Products', 'Fish and shellfish': 'Finfish and Shellfish Products',
  Legumes: 'Legumes and Legume Products', 'Fruit and berries': 'Fruits and Fruit Juices', 'Nuts and seeds': 'Nut and Seed Products',
  Potatoes: 'Vegetables and Vegetable Products', 'Herbs and spices': 'Spices and Herbs', Vegetables: 'Vegetables and Vegetable Products',
  'Infant food': 'Baby Foods', 'Sugar and sweet products': 'Sweets', 'Cooking fat': 'Fats and Oils',
};
/** Category for the mixed groups, by the English name. */
function mixedCategory(group, name) {
  if (group === 'Meat and poultry') {
    if (/sausage|salami|cold cuts?|ham\b|luncheon|frankfurter|wiener|pâté|liver paste|bacon/i.test(name)) return 'Sausages and Luncheon Meats';
    if (/^(chicken|hen|turkey|duck|goose|poultry|grouse|ptarmigan)/i.test(name)) return 'Poultry Products';
    if (/^(beef|veal|cattle)/i.test(name)) return /^veal/i.test(name) ? 'Lamb, Veal, and Game Products' : 'Beef Products';
    if (/^(pork|pig)/i.test(name)) return 'Pork Products';
    if (/^(lamb|mutton|reindeer|elk|moose|deer|roe deer|red deer|hare|game|goat|horse|whale|seal)/i.test(name)) return 'Lamb, Veal, and Game Products';
    return null;
  }
  if (group === 'Cereals, bread and cakes') {
    if (/^(breakfast cereal|muesli|granola|corn flakes|cornflakes|oat ?meal porridge)/i.test(name)) return 'Breakfast Cereals';
    if (/^(bread|cake|cookie|biscuit|bun|crispbread|danish|muffin|waffle|pastry|roll|pie|croissant|lefse|flatbread|tortilla|cracker|baguette|ciabatta|pizza base|pancake|doughnut|cinnamon|scone|brownie|cheesecake)/i.test(name)) return 'Baked Products';
    return 'Cereal Grains and Pasta';
  }
  if (group === 'Beverages') {
    return /\b(beer|lager|ale|wine|spirits?|cider|liqueur|vodka|whisky|whiskey|aquavit|akevitt|gin|rum|cognac|brandy|alcohol|alcopop)\b/i.test(name) && !/alcohol[- ]free|non-alcoholic/i.test(name)
      ? 'Alcoholic Beverages'
      : 'Beverages';
  }
  return null;
}

const RECIPE_SOURCE = /^(MI0002|13[0-9]|14[0-2])$/;

const num = (s) => {
  const t = String(s ?? '').trim();
  if (!t) return null;
  const v = Number(t.replace(',', '.'));
  return Number.isFinite(v) ? v : null;
};
const round = (x, d = 4) => Math.round(x * 10 ** d) / 10 ** d;

export async function readTable({ root }) {
  const wb = XLSX.readFile(join(root, FILE), { sheets: ['Foods (all nutrients)', 'Sources (all nutrients)', 'Source Lookup'] });
  const grid = (name) => XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '', raw: false });
  const values = grid('Foods (all nutrients)');
  const sources = grid('Sources (all nutrients)');
  const lookup = new Map(grid('Source Lookup').filter((r) => String(r[0]).trim()).map((r) => [String(r[0]).trim(), String(r[1])]));
  const header = values[0].map((h) => String(h).trim());
  if (JSON.stringify(header) !== JSON.stringify(sources[0].map((h) => String(h).trim()))) throw new Error('Norway: values and sources sheets differ in layout');
  const col = (h) => {
    const i = header.indexOf(h);
    if (i < 0) throw new Error(`Norway: column "${h}" missing`);
    return i;
  };
  const qualityOf = new Map();
  const quality = (code) => {
    if (!code) return undefined;
    if (!qualityOf.has(code)) qualityOf.set(code, sourceQuality(code, lookup.get(code)));
    return qualityOf.get(code);
  };

  const out = [];
  let group = null;
  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    const id = String(row[0]).trim();
    const name = String(row[1]).trim();
    if (id && !name) {
      group = id;
      continue;
    }
    if (!id || !name) continue;
    const m = /^(\d\d)\.(\d{3})$/.exec(id);
    if (!m) throw new Error(`Norway: unexpected food ID "${id}"`);
    const src = sources[r];
    if (String(src[0]).trim() !== id) throw new Error(`Norway: sources row ${r} is not food ${id}`);
    const cell = (h) => {
      const i = col(h);
      const v = num(row[i]);
      return v == null ? null : { v, q: quality(String(src[i]).trim()) };
    };

    const per100g = {};
    const q = {};
    const set = (field, v, qq) => {
      if (v == null || !Number.isFinite(v)) return;
      per100g[field] = round(Math.max(0, v));
      if (qq) q[field] = qq;
    };
    for (const [h, field] of Object.entries(DIRECT)) {
      const c = cell(h);
      if (c) set(field, c.v, c.q);
    }
    const carb = cell(CARB);
    const fibre = cell(FIBRE);
    if (carb) set('carbs_g', carb.v + (fibre?.v ?? 0), weakest(carb.q, fibre ? fibre.q : carb.q));
    const na = cell(SODIUM);
    const salt = cell(SALT);
    if (na) set('sodium_mg', na.v, na.q);
    else if (salt) set('sodium_mg', (salt.v / 2.5) * 1000, salt.q);

    const recipe = ['Protein (g)', 'Fat (g)'].some((h) => RECIPE_SOURCE.test(String(src[col(h)]).trim()));
    const dish = recipe && (group === 'Other foods and dishes' || /home-?made/i.test(name));
    // An available carbohydrate inconsistent with the other components (water, by difference,
    // already at 0) is omitted.
    if (['water_g', 'protein_g', 'fat_g', 'carbs_g'].reduce((s, k) => s + (per100g[k] ?? 0), 0) > 105) {
      delete per100g.carbs_g;
      delete q.carbs_g;
    }
    out.push({
      source: SOURCE,
      code: id,
      fdcId: BAND + Number(m[1]) * 1000 + Number(m[2]),
      name,
      nameNative: null,
      group,
      category: GROUP_CATEGORY[group] ?? mixedCategory(group, name),
      kind: dish ? 'dish' : 'food',
      per100g,
      quality: q,
      energyBasis: 'table',
      portions: [],
    });
  }
  return out;
}
