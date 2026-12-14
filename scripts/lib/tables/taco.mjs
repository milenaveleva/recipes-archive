/**
 * Reader for TACO, the Brazilian food composition table (Tabela Brasileira de Composição de
 * Alimentos, NEPA/UNICAMP, 4th edition 2011): scripts/data-raw/tables/taco/Taco-4a-Edicao.xlsx.
 * Returns every food as a TableFood (see contract.mjs).
 *
 * Sheets read: "CMVCol taco3" (proximates, minerals, vitamins) and "AGtaco3" (fatty acids; 423 of
 * the 597 foods). Both are printed-page layouts: three header rows repeated on every page, and a
 * food-group header row (group name in the first column, nothing else) above each group's foods.
 * Each food row holds its number twice (columns 0 and 13 of the first sheet, 0 and 12 of the
 * second); rows are matched by that number. Food 540 is named "L" in the first sheet and
 * "Feijoada" in the second; a one- or two-letter name is replaced by the fatty-acid sheet's.
 *
 * name is the hand-written English name from names/taco.json (TACO is Portuguese only; the foods
 * named with less certainty are listed in names/taco-uncertain.json); nameNative is the
 * Portuguese description; fdcId = 93_000_000 + food number.
 *
 * kind: the group "Alimentos preparados" (prepared dishes, e.g. Feijoada, Vatapá, Yakisoba) and the
 * composite savouries elsewhere (pastel, coxinha, croquete, empada, quibe, almôndegas, omelete,
 * pão de queijo, nhoque, farofa, salada) are "dish"; every other food, cooked or raw, is "food".
 *
 * Values, per the sheet legend: "Tr" (trace, incl. below the quantification limit) → 0; "NA"
 * ("não aplicável", not applicable, e.g. cholesterol in a plant food, protein in an oil) → 0;
 * "*" (analysis under re-evaluation) and blank (not analysed) → omitted. One cell is typed
 * ",0,02" and is read as 0.02.
 *
 * Quality: TACO analysed every food itself, so measured components are "analytical"; energy
 * and carbohydrate by difference are "calculated"; vitamin A (RAE) is the analysed retinol plus
 * provitamin A from the carotenoid contents of a separate Brazilian carotenoid table, so it is
 * "borrowed".
 *
 * Conversions to USDA definitions:
 *   - energyKcal / energyKj: the table's own values;
 *   - carbs_g = "Carboidrato", which TACO computes by difference (100 − moisture − protein −
 *     lipids − ash), i.e. already total carbohydrate including fibre; fiber_g = "Fibra
 *     alimentar"; TACO publishes no sugars;
 *   - fatty acids are g per 100 g food: saturated, monounsaturated, polyunsaturated; ala_g
 *     18:3 n-3, epa_g 20:5, dha_g 22:6, fa12_0_g 12:0; transFat_g = 18:1t + 18:2t (when either
 *     is published);
 *   - vitA_ug = RAE; where TACO publishes no RAE, an animal food (meat, fish, milk, egg groups)
 *     takes its analysed retinol, its provitamin-A carotenoids being negligible in RAE;
 *   - vitamin E is not published.
 * The FODMAP components (single sugars, polyols, fructans, raffinose-family oligosaccharides) are
 * not published either.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import XLSX from 'xlsx';
import { SOURCES } from './contract.mjs';

const NAMES = JSON.parse(readFileSync(new URL('./names/taco.json', import.meta.url), 'utf8'));

const { source: SOURCE, band: BAND } = SOURCES.taco;
const FILE = 'Taco-4a-Edicao.xlsx';

/** CMVCol columns: index → field. */
const CMV = {
  2: 'water_g', 3: 'energyKcal', 4: 'energyKj', 5: 'protein_g', 6: 'fat_g', 7: 'cholesterol_mg', 8: 'carbs_g',
  9: 'fiber_g', 11: 'calcium_mg', 12: 'magnesium_mg', 16: 'iron_mg', 17: 'sodium_mg', 18: 'potassium_mg', 28: 'vitC_mg',
};
const CMV_ID2 = 13;
const RETINOL = 21;
const RAE = 23;
/** AGtaco3 columns: index → field. */
const AG = { 2: 'satFat_g', 3: 'monoFat_g', 4: 'polyFat_g', 5: 'fa12_0_g', 18: 'ala_g', 20: 'epa_g', 22: 'dha_g' };
const AG_ID2 = 12;
const TRANS = [23, 24];

const CALCULATED = new Set(['energyKcal', 'energyKj', 'carbs_g']);

const GROUP_CATEGORY = {
  'Cereais e derivados': 'Cereal Grains and Pasta', 'Verduras, hortaliças e derivados': 'Vegetables and Vegetable Products',
  'Frutas e derivados': 'Fruits and Fruit Juices', 'Gorduras e óleos': 'Fats and Oils',
  'Pescados e frutos do mar': 'Finfish and Shellfish Products', 'Leite e derivados': 'Dairy and Egg Products',
  'Ovos e derivados': 'Dairy and Egg Products', 'Produtos açucarados': 'Sweets',
  'Alimentos preparados': 'Meals, Entrees, and Side Dishes', 'Leguminosas e derivados': 'Legumes and Legume Products',
  'Nozes e sementes': 'Nut and Seed Products', 'Bebidas (alcoólicas e não alcoólicas)': 'Beverages',
};
const ANIMAL_GROUPS = new Set(['Carnes e derivados', 'Pescados e frutos do mar', 'Leite e derivados', 'Ovos e derivados']);
const DISH_NAME = /^(pastel|coxinha|croquete|empada|quibe|omelete|pão, de queijo|nhoque|mandioca, farofa|salada|carne, bovina, almôndegas)/i;

/** Category by group, split by the Portuguese head word for the mixed groups. */
function category(group, name) {
  if (group === 'Carnes e derivados') {
    if (/^(apresuntado|lingüiça|linguiça|mortadela|presunto|salame|toucinho)/i.test(name)) return 'Sausages and Luncheon Meats';
    if (/^carne, bovina|^hambúrguer, bovino/i.test(name)) return 'Beef Products';
    if (/^(frango|peru)/i.test(name)) return 'Poultry Products';
    if (/^porco/i.test(name)) return 'Pork Products';
    if (/^caldo/i.test(name)) return 'Soups, Sauces, and Gravies';
    return null;
  }
  if (group === 'Cereais e derivados' && /^(biscoito|bolo|pão|torrada|pastel)/i.test(name)) return 'Baked Products';
  if (group === 'Cereais e derivados' && /^(cereais|cereal matinal)/i.test(name)) return 'Breakfast Cereals';
  if (group === 'Bebidas (alcoólicas e não alcoólicas)' && /^(cana, aguardente|cerveja)/i.test(name)) return 'Alcoholic Beverages';
  if (group === 'Miscelâneas' && /^(sal|tempero|fermento)/i.test(name)) return 'Spices and Herbs';
  return GROUP_CATEGORY[group] ?? null;
}

/** Parse a TACO cell: number, "Tr"/"NA" → 0, "*" / blank → null. */
export function tacoValue(c) {
  if (typeof c === 'number') return Number.isFinite(c) ? c : null;
  const s = String(c ?? '').trim();
  if (!s || s === '*') return null;
  if (/^(tr|na)$/i.test(s)) return 0;
  const m = /^,?(\d+(?:[.,]\d+)?)$/.exec(s);
  return m ? Number(m[1].replace(',', '.')) : null;
}

const HEADER = /^(Número do|Alimento)$/;

/** Rows of one sheet as Map(number → { row, group }). */
function foodRows(ws, id2) {
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
  const out = new Map();
  let group = null;
  for (const row of rows) {
    const first = row[0];
    if (typeof first === 'number') {
      if (row[id2] !== first) throw new Error(`TACO: food ${first} has a second number ${row[id2]}`);
      out.set(first, { row, group });
    } else if (typeof first === 'string' && first.trim() && row.slice(1).every((c) => String(c).trim() === '') && !HEADER.test(first.trim())) {
      if (first.trim() === 'Legenda') break;
      group = first.trim();
    }
  }
  return out;
}

const round = (x, d = 4) => Math.round(x * 10 ** d) / 10 ** d;

export async function readTable({ root }) {
  const wb = XLSX.readFile(join(root, FILE), { sheets: ['CMVCol taco3', 'AGtaco3'] });
  const cmv = foodRows(wb.Sheets['CMVCol taco3'], CMV_ID2);
  const ag = foodRows(wb.Sheets.AGtaco3, AG_ID2);

  const out = [];
  for (const [n, { row, group }] of cmv) {
    const fa = ag.get(n)?.row;
    let nameNative = String(row[1]).replace(/\s+/g, ' ').trim();
    if (nameNative.length <= 2 && fa) nameNative = String(fa[1]).replace(/\s+/g, ' ').trim();
    const per100g = {};
    const quality = {};
    const set = (field, v, q) => {
      if (v == null) return;
      per100g[field] = round(Math.max(0, v));
      quality[field] = q;
    };
    for (const [i, field] of Object.entries(CMV)) set(field, tacoValue(row[i]), CALCULATED.has(field) ? 'calculated' : 'analytical');
    const rae = tacoValue(row[RAE]);
    const retinol = tacoValue(row[RETINOL]);
    if (rae != null) set('vitA_ug', rae, 'borrowed');
    else if (retinol != null && ANIMAL_GROUPS.has(group)) set('vitA_ug', retinol, 'analytical');
    if (fa) {
      for (const [i, field] of Object.entries(AG)) set(field, tacoValue(fa[i]), 'analytical');
      const trans = TRANS.map((i) => tacoValue(fa[i])).filter((v) => v != null);
      if (trans.length) set('transFat_g', trans.reduce((a, b) => a + b, 0), 'analytical');
    }
    out.push({
      source: SOURCE,
      code: String(n),
      fdcId: BAND + n,
      name: NAMES[String(n)] ?? null,
      nameNative,
      group,
      category: category(group, nameNative),
      kind: group === 'Alimentos preparados' || DISH_NAME.test(nameNative) ? 'dish' : 'food',
      per100g,
      quality,
      energyBasis: 'table',
      portions: [],
    });
  }
  return out;
}
