/**
 * Canadian Nutrient File (Health Canada) reader, from the CSV release unzipped in
 * scripts/data-raw/tables/cnf/ (Food_Name, Nutrient_Amount, CNF_Food_Group,
 * Measure_Weight_Conversion, Measure_Name; UTF-8 with a byte-order mark). Returns every food as
 * a TableFood (scripts/lib/tables/contract.mjs).
 *
 * CNF descends from USDA SR and keeps its nutrient numbers and definitions: carbohydrate (205)
 * is total by difference including fibre, fibre (291) is total dietary fibre, vitamin A (320)
 * is µg RAE, vitamin E (323) is α-tocopherol, fatty-acid classes are g per 100 g food, and
 * energy is published in both kcal (208) and kJ (268). Values are per 100 g edible portion.
 * FODMAP components: glucose_g (211), fructose_g (212), lactose_g (213, anhydrous as in SR),
 * mannitol_g (260), sorbitol_g (261) and fructan_g (1001, "Fructans (inulin)", analysed mainly
 * in foods with added inulin). CNF publishes no raffinose, stachyose or verbascose, so no gos_g.
 *
 * Household measures are the user-defined measures (Measure_Type_Code 6); each conversion
 * value is the measure's weight in grams (a bare gram measure such as "30 g" adds nothing and
 * is skipped). Refuse (3) and yield (9) values are not portions.
 */
import path from 'node:path';
import { readCsv } from './csv.mjs';
import { SOURCES } from './contract.mjs';

const { source, band } = SOURCES.cnf;

/** CNF nutrient code → TableFood per100g field (CNF codes are USDA SR nutrient numbers). */
const FIELD = {
  208: 'energyKcal', 268: 'energyKj', 255: 'water_g', 203: 'protein_g', 204: 'fat_g', 205: 'carbs_g',
  291: 'fiber_g', 269: 'sugar_g', 606: 'satFat_g', 645: 'monoFat_g', 646: 'polyFat_g', 605: 'transFat_g',
  629: 'epa_g', 621: 'dha_g', 851: 'ala_g', 607: 'fa4_0_g', 608: 'fa6_0_g', 609: 'fa8_0_g', 610: 'fa10_0_g',
  611: 'fa12_0_g', 601: 'cholesterol_mg', 307: 'sodium_mg', 306: 'potassium_mg', 301: 'calcium_mg',
  304: 'magnesium_mg', 303: 'iron_mg', 320: 'vitA_ug', 401: 'vitC_mg', 323: 'vitE_mg',
  334: 'betaCryptoxanthin_ug', 337: 'lycopene_ug', 338: 'luteinZeaxanthin_ug',
  211: 'glucose_g', 212: 'fructose_g', 213: 'lactose_g', 260: 'mannitol_g', 261: 'sorbitol_g', 1001: 'fructan_g',
};
// Undifferentiated 18:3 stands in for ALA when the n-3 isomer (851) is not reported.
const ALT_FIELD = { 619: 'ala_g' };
const RETINOL = '319';
const BETA_CAROTENE = '321';
const ALPHA_CAROTENE = '322';

/** Nutrient_Source_Code → contract quality. */
const QUALITY = {
  0: 'borrowed', // no change from USDA
  1: 'estimated', // levels changed to meet Canadian regulations
  2: 'calculated', // calculated from non-USDA data
  3: 'analytical', // Canadian government lab
  4: 'calculated', // calculated from USDA data
  5: 'borrowed', // imputed from a similar USDA food
  6: 'estimated', // Canadian industry, incomplete documentation
  7: 'analytical', // Canadian product, non-government lab, documented
  8: 'estimated', // food created for the Nutrition Canada Survey
  9: 'estimated', // label declaration
  10: 'borrowed', // scientific literature
  12: 'estimated', // assumed zero
  14: 'estimated', // provisional
  15: 'borrowed', // imputed from non-USDA data
  16: 'calculated', // calculated field
  17: 'calculated', // calculated from Canadian analytical data
  50: 'calculated', // calculated from literature, surveys only
  51: 'calculated', // recipe
  81: 'borrowed', // international database
  82: 'borrowed', // Danish food composition databank
  83: 'borrowed', // Fineli
};

/** CNF food group code → USDA food category name. */
const CATEGORY = {
  1: 'Dairy and Egg Products',
  2: 'Spices and Herbs',
  3: 'Baby Foods',
  4: 'Fats and Oils',
  5: 'Poultry Products',
  6: 'Soups, Sauces, and Gravies',
  7: 'Sausages and Luncheon Meats',
  8: 'Breakfast Cereals',
  9: 'Fruits and Fruit Juices',
  10: 'Pork Products',
  11: 'Vegetables and Vegetable Products',
  12: 'Nut and Seed Products',
  13: 'Beef Products',
  14: 'Beverages',
  15: 'Finfish and Shellfish Products',
  16: 'Legumes and Legume Products',
  17: 'Lamb, Veal, and Game Products',
  18: 'Baked Products',
  19: 'Sweets',
  20: 'Cereal Grains and Pasta',
  21: 'Fast Foods',
  22: 'Meals, Entrees, and Side Dishes',
  25: 'Snacks',
};

// Fast foods and mixed dishes are composites, as are the foods CNF compiled from recipes.
const DISH_GROUPS = new Set(['21', '22']);
const RECIPE_SOURCE = '35';

const num = (s) => (s === '' || s == null ? NaN : Number(s));
const round = (v, d = 3) => Math.round(v * 10 ** d) / 10 ** d;

export async function readTable({ root, log = (s) => process.stderr.write(`${s}\n`) }) {
  const file = (name) => path.join(root, `${name}.csv`);
  log('  [cnf] reading foods, groups and measures…');
  const foods = readCsv(file('Food_Name'));
  const groups = new Map(readCsv(file('CNF_Food_Group')).map((r) => [r.CNF_Food_Group_Code, r.CNF_Food_Group_Description_EN]));
  const measureNames = new Map(readCsv(file('Measure_Name')).map((r) => [r.Measure_Code, r.Measure_Description_and_Unit_EN.trim()]));

  const portions = new Map();
  for (const r of readCsv(file('Measure_Weight_Conversion'))) {
    if (r.Measure_Type_Code !== '6') continue;
    const grams = num(r.Measure_Weight_Conversion);
    const label = measureNames.get(r.Measure_Code);
    if (!(grams > 0) || !label || /^[\d.]+ ?g$/.test(label)) continue;
    if (!portions.has(r.Food_Code)) portions.set(r.Food_Code, []);
    portions.get(r.Food_Code).push({ label, grams: round(grams, 2) });
  }

  log('  [cnf] reading nutrient amounts…');
  const values = new Map(); // Food_Code → Map<nutrient code, { amount, src }>
  for (const r of readCsv(file('Nutrient_Amount'))) {
    const amount = num(r.Nutrient_Amount);
    if (!Number.isFinite(amount)) continue;
    let m = values.get(r.Food_Code);
    if (!m) values.set(r.Food_Code, (m = new Map()));
    m.set(r.Nutrient_Code, { amount, src: r.Nutrient_Source_Code });
  }

  return foods.map((r) => {
    const m = values.get(r.Food_Code) ?? new Map();
    const per100g = {};
    const quality = {};
    const set = (field, v) => {
      per100g[field] = round(v.amount);
      const q = QUALITY[v.src];
      if (q) quality[field] = q;
    };
    for (const [code, field] of Object.entries(FIELD)) {
      const v = m.get(code);
      if (v && v.amount >= 0) set(field, v);
    }
    for (const [code, field] of Object.entries(ALT_FIELD)) {
      const v = m.get(code);
      if (per100g[field] == null && v && v.amount >= 0) set(field, v);
    }
    // Undifferentiated 18:3 also counts gamma-linolenic acid (685, 18:3 n-6 c,c,c; borage,
    // evening-primrose, blackcurrant-seed and hemp oils): take it out of the ALA stand-in.
    if (!m.has('851') && m.get('619')?.amount >= 0 && m.get('685')?.amount >= 0) per100g.ala_g = round(Math.max(0, m.get('619').amount - m.get('685').amount));
    // RAE from its components when only the components are published.
    if (per100g.vitA_ug == null && m.has(RETINOL) && m.has(BETA_CAROTENE)) {
      per100g.vitA_ug = round(m.get(RETINOL).amount + m.get(BETA_CAROTENE).amount / 12 + (m.get(ALPHA_CAROTENE)?.amount ?? 0) / 24 + (m.get('334')?.amount ?? 0) / 24);
      quality.vitA_ug = 'calculated';
    }
    // A proximate panel that sums past 105 g mixes values from different foods (an imputed
    // moisture beside label macros); the moisture is then the unreliable one and is left out.
    const solids = ['water_g', 'protein_g', 'fat_g', 'carbs_g'].reduce((s, k) => s + (per100g[k] ?? 0), 0);
    if (solids > 105 && per100g.water_g != null) {
      log(`  [cnf] ${r.Food_Code} ${r.Food_Description_EN}: proximates sum to ${solids.toFixed(1)} g, moisture omitted`);
      delete per100g.water_g;
      delete quality.water_g;
    }
    const groupCode = r.CNF_Food_Group_Code;
    return {
      source,
      code: r.Food_Code,
      fdcId: band + Number(r.Food_Code),
      name: r.Food_Description_EN.trim() || null,
      nameNative: r.Food_Description_FR.trim() || null,
      group: groups.get(groupCode) ?? null,
      category: CATEGORY[groupCode] ?? null,
      kind: DISH_GROUPS.has(groupCode) || r.Food_Source_Code === RECIPE_SOURCE ? 'dish' : 'food',
      per100g,
      quality,
      energyBasis: 'table',
      portions: portions.get(r.Food_Code) ?? [],
    };
  });
}
