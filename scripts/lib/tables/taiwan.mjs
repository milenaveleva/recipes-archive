/**
 * Reader for the Taiwan Food Nutrition Database (TFDA open data set 20), the CSV `20_2.csv`
 * under `root`, returning every food as a TableFood (scripts/lib/tables/contract.mjs).
 *
 * The CSV is long: one row per food × analyte, columns 食品分類 (group), 資料類別 (record type:
 * 樣品基本資料 a sampled food, 樣品平均值 the mean of a family of samples), 整合編號 (code),
 * 樣品名稱 (Chinese name), 俗名 (common names), 樣品英文名稱 (English names, ";"-separated),
 * 內容物描述 (description), 廢棄率 (refuse %), 分析項分類 / 分析項 (analyte class / analyte),
 * 含量單位 (unit), 每100克含量 (value per 100 g edible portion), 樣本數 (sample count), 標準差
 * (SD), 每單位含量 / 每單位重 / 每單位重含量 (value per unit, unit weight, value per unit weight).
 * Rows are pivoted to one food per code; a blank value is unknown (omitted).
 *
 * Analytes → USDA definitions:
 *   - energyKcal: 修正熱量, the table's energy with fibre counted at 2 kcal/g (its 熱量 counts
 *     fibre as carbohydrate); both use food-specific Atwater factors (e.g. 8.84 kcal/g for oils).
 *     The table publishes no kJ.
 *   - water_g 水分, protein_g 粗蛋白 (N × factor), fat_g 粗脂肪 (crude fat).
 *   - carbs_g: 總碳水化合物 = 100 − water − protein − fat − ash (floored at 0), so it includes
 *     dietary fibre as USDA's by-difference value does; fiber_g: 膳食纖維 total dietary fibre.
 *   - sugar_g: 糖質總量, the sum of glucose, fructose, galactose, sucrose, maltose and lactose.
 *   - fructose_g 果糖, glucose_g 葡萄糖, lactose_g 乳糖: the analysed single sugars (糖質分析), g
 *     per 100 g as reported (lactose is not stated to be a monohydrate). The table publishes no
 *     polyols, fructans or raffinose-family oligosaccharides.
 *   - satFat_g / monoFat_g / polyFat_g: 脂肪酸S/M/P總量 (mg of fatty acids per 100 g food) / 1000;
 *     transFat_g: 反式脂肪 mg / 1000; epa_g 廿碳五烯酸(20:5), dha_g 廿二碳六烯酸(22:6),
 *     fa4_0_g … fa12_0_g from the single acids, all mg / 1000.
 *   - ala_g: 次亞麻油酸(18:3), the table's total C18:3; it does not separate n-3 from n-6
 *     (γ-linolenic acid), which is negligible in most foods.
 *   - vitA_ug: µg RAE = 視網醇 (retinol) + β-胡蘿蔔素 / 12 + α-胡蘿蔔素 / 24, computed whenever
 *     retinol or β-carotene is published (a missing term counts as 0); the table's own vitamin A
 *     is in RE (β-carotene / 6) and IU, neither of which is RAE.
 *   - vitE_mg: α-生育酚 (α-tocopherol) only, not α-TE.
 *   - cholesterol_mg 膽固醇, sodium_mg 鈉, potassium_mg 鉀, calcium_mg 鈣, magnesium_mg 鎂,
 *     iron_mg 鐵, vitC_mg 維生素C.
 * Quality: "analytical" for a value with a sample count ≥ 1; "calculated" for a value the table
 * derives (no sample count: energy, carbohydrate by difference, fatty-acid class totals, total
 * sugars, and the computed RAE).
 *
 * Names: `name` is the hand-written name from names/taiwan.json where the table gives none or a
 * wrong one (青蒜, green garlic, is published as "Garlic"), else the first English name the table
 * gives (less certain hand names listed in names/taiwan-uncertain.json); `nameNative` the
 * Chinese name. `portions` holds the table's unit weight (每單位重) when it is non-zero. fdcId =
 * 88_000_000 + the code's slot from scripts/lib/tables/code-ids.mjs, kept in scripts/lib/tables/ids/taiwan.json (first assigned as the FNV-1a hash of 整合編號
 * modulo 1,000,000, unique by probing). Foods of 加工調理食品及其他類 (processed, prepared and
 * other foods) mix plain processed foods with composite ones and are kind "unknown".
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { SOURCES } from './contract.mjs';
import { codeIds } from './code-ids.mjs';

const NAMES = JSON.parse(readFileSync(new URL('./names/taiwan.json', import.meta.url), 'utf8'));

/** Parse RFC 4180 CSV text (quoted fields with "" escapes, CRLF or LF) into rows of strings. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

/** Analyte → [field, scale] for the directly mapped analytes. */
const ANALYTES = {
  修正熱量: ['energyKcal', 1], 水分: ['water_g', 1], 粗蛋白: ['protein_g', 1], 粗脂肪: ['fat_g', 1],
  '脂肪酸S總量': ['satFat_g', 1e-3], '脂肪酸M總量': ['monoFat_g', 1e-3], '脂肪酸P總量': ['polyFat_g', 1e-3],
  反式脂肪: ['transFat_g', 1e-3], '廿碳五烯酸(20:5)': ['epa_g', 1e-3], '廿二碳六烯酸(22:6)': ['dha_g', 1e-3],
  '次亞麻油酸(18:3)': ['ala_g', 1e-3], '酪酸(4:0)': ['fa4_0_g', 1e-3], '己酸(6:0)': ['fa6_0_g', 1e-3],
  '辛酸(8:0)': ['fa8_0_g', 1e-3], '癸酸(10:0)': ['fa10_0_g', 1e-3], '月桂酸(12:0)': ['fa12_0_g', 1e-3],
  膽固醇: ['cholesterol_mg', 1], 總碳水化合物: ['carbs_g', 1], 膳食纖維: ['fiber_g', 1], 糖質總量: ['sugar_g', 1],
  鈉: ['sodium_mg', 1], 鉀: ['potassium_mg', 1], 鈣: ['calcium_mg', 1], 鎂: ['magnesium_mg', 1], 鐵: ['iron_mg', 1],
  維生素C: ['vitC_mg', 1], 'α-生育酚': ['vitE_mg', 1],
  果糖: ['fructose_g', 1], 葡萄糖: ['glucose_g', 1], 乳糖: ['lactose_g', 1],
};

const CATEGORY = {
  魚貝類: 'Finfish and Shellfish Products', 澱粉類: 'Vegetables and Vegetable Products',
  加工調理食品及其他類: null, 蛋類: 'Dairy and Egg Products',
  乳品類: 'Dairy and Egg Products', 油脂類: 'Fats and Oils', 糖類: 'Sweets', 糕餅點心類: 'Baked Products',
  飲料類: 'Beverages', 堅果及種子類: 'Nut and Seed Products', 穀物類: 'Cereal Grains and Pasta',
  水果類: 'Fruits and Fruit Juices', 蔬菜類: 'Vegetables and Vegetable Products',
  藻類: 'Vegetables and Vegetable Products', 豆類: 'Legumes and Legume Products',
  菇類: 'Vegetables and Vegetable Products',
};

/** Closest USDA category; meats and seasonings are split by name. */
function category(group, name) {
  if (group === '肉類') {
    if (/香腸|火腿|培根|熱狗|臘/.test(name)) return 'Sausages and Luncheon Meats';
    if (/雞|鴨|鵝|鴿|鵪鶉|火雞/.test(name)) return 'Poultry Products';
    if (/豬/.test(name)) return 'Pork Products';
    if (/牛/.test(name)) return 'Beef Products';
    return 'Lamb, Veal, and Game Products';
  }
  if (group === '調味料及香辛料類') return /醬|醋|味噌|沾|露|汁/.test(name) ? 'Soups, Sauces, and Gravies' : 'Spices and Herbs';
  return CATEGORY[group] ?? null;
}

const num = (s) => {
  const t = (s ?? '').trim();
  if (t === '') return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
};

export async function readTable({ root }) {
  const rows = parseCsv(readFileSync(path.join(root, '20_2.csv'), 'utf8').replace(/^\uFEFF/, ''));
  const head = rows.shift();
  const col = Object.fromEntries(head.map((h, i) => [h, i]));
  const byCode = new Map();
  for (const r of rows) {
    if (r.length < head.length) continue;
    const code = r[col['整合編號']].trim();
    let f = byCode.get(code);
    if (!f) {
      f = { code, row: r, values: {} };
      byCode.set(code, f);
    }
    f.values[r[col['分析項']]] = { v: num(r[col['每100克含量']]), n: r[col['樣本數']].trim(), unitWeight: r[col['每單位重']] };
  }

  const { source, band } = SOURCES.taiwan;
  const ids = codeIds('taiwan', byCode.keys(), band);
  const foods = [];
  for (const { code, row, values } of byCode.values()) {
    const per100g = {};
    const quality = {};
    const provenance = (n) => (n === '' ? 'calculated' : Number(n) >= 1 ? 'analytical' : null);
    for (const [analyte, [field, scale]] of Object.entries(ANALYTES)) {
      const a = values[analyte];
      if (a?.v == null) continue;
      per100g[field] = Math.round(a.v * scale * 1e6) / 1e6;
      const q = provenance(a.n);
      if (q) quality[field] = q;
    }
    const retinol = values['視網醇']?.v;
    const beta = values['β-胡蘿蔔素']?.v;
    if (retinol != null || beta != null) {
      const alpha = values['α-胡蘿蔔素']?.v ?? 0;
      per100g.vitA_ug = Math.round(((retinol ?? 0) + (beta ?? 0) / 12 + alpha / 24) * 1000) / 1000;
      quality.vitA_ug = 'calculated';
    }
    const group = row[col['食品分類']].trim();
    const nameNative = row[col['樣品名稱']].trim();
    const english = row[col['樣品英文名稱']].split(';').map((s) => s.replace(/\s+/g, ' ').trim()).find(Boolean) ?? null;
    const unitGrams = parseFloat(values['修正熱量']?.unitWeight ?? '');
    foods.push({
      source,
      code,
      fdcId: ids.get(code),
      name: NAMES[code] ?? english ?? null,
      nameNative,
      group,
      category: category(group, nameNative),
      kind: group === '加工調理食品及其他類' ? 'unknown' : 'food',
      per100g,
      quality,
      energyBasis: 'table',
      portions: unitGrams > 0 ? [{ label: '1 unit', grams: unitGrams }] : [],
    });
  }
  return foods;
}
