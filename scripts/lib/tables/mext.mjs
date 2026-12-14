/**
 * Reader for the Standard Tables of Food Composition in Japan 2020 (8th revised edition), 2023
 * supplement (MEXT), files revised 2026-03-27, returning every food as a TableFood
 * (scripts/lib/tables/contract.mjs). Four workbooks under `root`, sheet 表全体 of each:
 *   - …_02.xlsx  main table (energy, proximates, minerals, vitamins)
 *   - …_09.xlsx  fatty-acid table, part 1 (per 100 g food: classes in g, single acids in mg)
 *   - …_13.xlsx  carbohydrate table (available carbohydrates and polyols, g per 100 g)
 *   - …_16.xlsx  errata (正誤) for all of the above
 * joined on the 5-digit food number (食品番号). Columns are found by their 成分識別子
 * (INFOODS tagname) row, not by position.
 *
 * Errata: the 2026-03-27 data files already carry every value correction listed in the errata
 * workbook (each field-level correction in its 本表第2章 / 脂第2章 / 炭第2章 sheets checks out
 * against the data files). The errata's whole-row corrections (sheets 本表 and 炭本表, a 誤 row
 * followed by its 正 row) are still applied over the main and carbohydrate rows, so a data file
 * that lags its errata is corrected; on the current files that leaves every row unchanged.
 *
 * Values: "Tr" / "(Tr)" → 0 (trace); "(x)" → x with quality "estimated" (MEXT's parentheses mark
 * values estimated from similar foods or calculated from a recipe); "-" / blank → omitted. MEXT
 * states no other provenance, so unparenthesised values carry no quality entry.
 *
 * Conversions to the USDA definitions:
 *   - carbs_g: 炭水化物 (CHOCDF-), the table's carbohydrate by difference (100 g minus water,
 *     protein, fat and ash, and minus alcohol, organic acids and similar where the food has
 *     them); it includes dietary fibre and polyols, as USDA's does.
 *   - fiber_g: 食物繊維総量 (FIB-), AOAC 2011.25 or modified Prosky total dietary fibre.
 *   - protein_g / fat_g: たんぱく質 (PROT-, N × factor) and 脂質 (FAT-, solvent extract), the
 *     USDA-comparable totals rather than amino-acid protein or fatty-acid TAG equivalents.
 *   - sugar_g: sum of glucose, fructose, galactose, sucrose, maltose, lactose and trehalose by
 *     weight from the carbohydrate table (unknown when none is reported; estimated when a non-zero
 *     component is); polyol_g: 糖アルコール.
 *   - FODMAP components from the carbohydrate table, g by weight: fructose_g 果糖 (FRUS),
 *     glucose_g ぶどう糖 (GLUS), lactose_g 乳糖 (LACS, as reported; the table does not call it a
 *     monohydrate), sorbitol_g ソルビトール (SORTL), mannitol_g マンニトール (MANTL). The table has
 *     no oligosaccharide columns; where its 備考 (remarks) column states one ("ラフィノース： 4.7 g"),
 *     gos_g is the sum of the raffinose, stachyose and verbascose it names and fructan_g the sum of
 *     the kestose, nystose, inulin and fructo-oligosaccharide it names.
 *   - vitA_ug: レチノール活性当量 (VITA_RAE) = retinol + β-carotene equivalents / 12, where
 *     β-carotene equivalents = β-carotene + α-carotene / 2 + β-cryptoxanthin / 2, i.e. USDA RAE.
 *   - vitE_mg: α-トコフェロール only.
 *   - fatty acids from the fatty-acid table (fatty-acid weight per 100 g food): FASAT / FAMS /
 *     FAPU in g; EPA (F20D5N3), DHA (F22D6N3), ALA (F18D3N3) and C4:0–C12:0 in mg → g. MEXT
 *     publishes no trans-fat total.
 * Energy is the table's own (energyBasis "table"): the 8th edition computes it from components
 * with FAO/INFOODS factors — amino-acid protein, fatty-acid TAG equivalents and available
 * carbohydrate in monosaccharide equivalents (or available carbohydrate by difference where the
 * table marks it), fibre at 8 kJ/g, polyols, organic acids and alcohol each with its own factor.
 * That is an available-carbohydrate basis close to, but not identical with, Regulation (EU)
 * 1169/2011.
 *
 * Names: MEXT ships Japanese names only. `name` is the hand-written English name (CURATED_EN for
 * the foods recipes use, else names/mext.json), or for a food in neither the Hepburn romanisation
 * of the kana (scripts/lib/romaji.mjs; kanji pass through unchanged); `nameSource` says which
 * ("curated" | "romaji"). `nameNative` is the
 * Japanese name. fdcId = 81_000_000 + food number.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import XLSX from 'xlsx';
import { kanaToRomaji } from '../romaji.mjs';
import { SOURCES } from './contract.mjs';

// English names for every MEXT food, written by hand from the Japanese name and food group
// (names/mext.json; the foods named with less certainty are listed with a reason in
// names/mext-uncertain.json). CURATED_EN takes precedence for the foods recipes use.
const NAMES = JSON.parse(readFileSync(new URL('./names/mext.json', import.meta.url), 'utf8'));

// Hand-verified English names for the foods recipes use (and close pantry staples), keyed by
// MEXT food number. Kept in step with CURATED_EN in scripts/build-japan.mjs, which runs on import
// and so cannot be imported from.
const CURATED_EN = {
  '16025': 'Mirin, hon-mirin (sweet rice seasoning)',
  '02045': 'Sweet potato, Japanese (satsumaimo), with skin, raw',
  '08016': 'Shimeji, buna-shimeji mushroom, raw',
  '08017': 'Shimeji, buna-shimeji mushroom, boiled',
  '08015': 'Shimeji, hatake-shimeji mushroom, raw',
  '10091': 'Katsuobushi (dried bonito)',
  '10092': 'Katsuobushi, shaved flakes (kezuribushi)',
  '17016': 'Rice vinegar',
  '17015': 'Grain vinegar',
  '04040': 'Tofu, aburaage (deep-fried), raw',
  '16001': 'Sake, refined (seishu, futsūshu)',
  '16023': 'Sake, synthetic (gōsei seishu)',
  '17007': 'Soy sauce, koikuchi (dark)',
  '17008': 'Soy sauce, usukuchi (light)',
  '17044': 'Miso, rice, light (shiro)',
  '17045': 'Miso, rice, red (aka)',
  '17082': "Yeast, baker's, fresh (compressed)",
  '17083': "Yeast, baker's, active dry",
  '01169': 'Rice paper (rice spring roll wrappers), dry',
  '06019': 'Pea shoots (tōmyō), stems and leaves, raw',
  '07111': 'Dragon fruit (pitaya), raw',
  '16035': 'Matcha (powdered green tea)',
  '17004': 'Doubanjiang (chili bean paste)',
};

/** MEXT food group (first two digits of the food number) → its own label. */
const GROUPS = {
  '01': '穀類', '02': 'いも及びでん粉類', '03': '砂糖及び甘味類', '04': '豆類', '05': '種実類',
  '06': '野菜類', '07': '果実類', '08': 'きのこ類', '09': '藻類', '10': '魚介類', '11': '肉類',
  '12': '卵類', '13': '乳類', '14': '油脂類', '15': '菓子類', '16': 'し好飲料類',
  '17': '調味料及び香辛料類', '18': '調理済み流通食品類',
};

/** Closest USDA food category for a food, from its group and (for a few groups) its name. */
function category(no, name) {
  const g = no.slice(0, 2);
  if (g === '01') return /［パン類］/.test(name) ? 'Baked Products' : 'Cereal Grains and Pasta';
  if (g === '11') {
    if (/［(ハム|プレスハム|ソーセージ|ベーコン)類］/.test(name)) return 'Sausages and Luncheon Meats';
    if (/＜鳥肉類＞/.test(name)) return 'Poultry Products';
    if (/＜畜肉類＞\s*うし/.test(name)) return 'Beef Products';
    if (/＜畜肉類＞\s*ぶた/.test(name)) return 'Pork Products';
    return 'Lamb, Veal, and Game Products';
  }
  if (g === '17') return /＜香辛料類＞/.test(name) ? 'Spices and Herbs' : 'Soups, Sauces, and Gravies';
  return {
    '02': 'Vegetables and Vegetable Products', '03': 'Sweets', '04': 'Legumes and Legume Products',
    '05': 'Nut and Seed Products', '06': 'Vegetables and Vegetable Products', '07': 'Fruits and Fruit Juices',
    '08': 'Vegetables and Vegetable Products', '09': 'Vegetables and Vegetable Products',
    '10': 'Finfish and Shellfish Products', '12': 'Dairy and Egg Products', '13': 'Dairy and Egg Products',
    '14': 'Fats and Oils', '15': 'Sweets', '16': 'Beverages', '18': 'Meals, Entrees, and Side Dishes',
  }[g] ?? null;
}

/** A MEXT cell → { v, est } ("-" / blank → null; "Tr" → 0; "(x)" → x, estimated). */
function cell(x) {
  if (x == null) return null;
  const s = String(x).trim();
  if (s === '' || s === '-' || s === '*') return null;
  const est = /^\(.*\)$/.test(s);
  const inner = est ? s.slice(1, -1).trim() : s;
  if (/^Tr$/i.test(inner)) return { v: 0, est };
  const v = Number(inner);
  return Number.isFinite(v) ? { v, est } : null;
}

/**
 * Sheet 表全体 of a workbook → { col: tagname → column index, rows: food number → row }; the
 * remarks column, which has no tagname, is col['備考'].
 */
function readSheet(file) {
  const rows = XLSX.utils.sheet_to_json(XLSX.readFile(file).Sheets['表全体'], { header: 1, blankrows: false, defval: null });
  const tags = rows.find((r) => r && r[3] === '成分識別子');
  const col = {};
  tags.forEach((t, i) => { if (t && i > 3 && !(String(t).trim() in col)) col[String(t).trim()] = i; });
  const remarks = rows.find((r) => r?.includes('備考'))?.indexOf('備考');
  if (remarks != null) col['備考'] = remarks;
  const byNo = new Map(rows.filter((r) => r && /^[0-9]{5}$/.test(String(r[1]))).map((r) => [String(r[1]), r]));
  return { col, rows: byNo };
}

/** Apply the errata's whole-row corrections (正 rows of an errata sheet) over a table's rows. */
function applyRowErrata(errataBook, sheet, table) {
  const ws = errataBook.Sheets[sheet];
  if (!ws) return;
  for (const r of XLSX.utils.sheet_to_json(ws, { header: 1, blankrows: false, defval: null })) {
    if (r?.[0] === '正' && table.rows.has(String(r[2]))) table.rows.set(String(r[2]), r.slice(1));
  }
}

const MAIN = {
  energyKj: 'ENERC', energyKcal: 'ENERC_KCAL', water_g: 'WATER', protein_g: 'PROT-', fat_g: 'FAT-',
  cholesterol_mg: 'CHOLE', carbs_g: 'CHOCDF-', fiber_g: 'FIB-', polyol_g: 'POLYL', sodium_mg: 'NA',
  potassium_mg: 'K', calcium_mg: 'CA', magnesium_mg: 'MG', iron_mg: 'FE', vitA_ug: 'VITA_RAE',
  vitC_mg: 'VITC', vitE_mg: 'TOCPHA', betaCryptoxanthin_ug: 'CRYPXB',
};
const FAT_G = { satFat_g: 'FASAT', monoFat_g: 'FAMS', polyFat_g: 'FAPU' };
const FAT_MG = {
  epa_g: 'F20D5N3', dha_g: 'F22D6N3', ala_g: 'F18D3N3',
  fa4_0_g: 'F4D0', fa6_0_g: 'F6D0', fa8_0_g: 'F8D0', fa10_0_g: 'F10D0', fa12_0_g: 'F12D0',
};
const SUGARS = ['GLUS', 'FRUS', 'GALS', 'SUCS', 'MALS', 'LACS', 'TRES'];
const FODMAP = { fructose_g: 'FRUS', glucose_g: 'GLUS', lactose_g: 'LACS', sorbitol_g: 'SORTL', mannitol_g: 'MANTL' };
/** Oligosaccharides the carbohydrate table's remarks state as "name： x g": field → name pattern. */
const REMARK_OLIGOS = {
  gos_g: /(?:ラフィノース|スタキオース|ベルバスコース)：\s*([0-9.]+)\s*g/g,
  fructan_g: /(?:ケストース|ニストース|イヌリン|フラクトオリゴ糖)：\s*([0-9.]+)\s*g/g,
};

export async function readTable({ root }) {
  const files = readdirSync(root);
  const file = (suffix) => path.join(root, files.find((f) => f.endsWith(`_${suffix}.xlsx`)));
  const main = readSheet(file('02'));
  const fat = readSheet(file('09'));
  const carb = readSheet(file('13'));
  const errata = XLSX.readFile(file('16'));
  applyRowErrata(errata, '本表', main);
  applyRowErrata(errata, '炭本表', carb);

  const { source, band } = SOURCES.mext;
  const foods = [];
  for (const [no, r] of main.rows) {
    const per100g = {};
    const quality = {};
    const put = (field, c, scale = 1) => {
      if (!c) return;
      per100g[field] = Math.round(c.v * scale * 1e6) / 1e6;
      if (c.est) quality[field] = 'estimated';
    };
    for (const [field, tag] of Object.entries(MAIN)) put(field, cell(r[main.col[tag]]));
    const f = fat.rows.get(no);
    if (f) {
      for (const [field, tag] of Object.entries(FAT_G)) put(field, cell(f[fat.col[tag]]));
      for (const [field, tag] of Object.entries(FAT_MG)) put(field, cell(f[fat.col[tag]]), 1 / 1000);
    }
    const c = carb.rows.get(no);
    if (c) {
      const parts = SUGARS.map((tag) => cell(c[carb.col[tag]])).filter(Boolean);
      if (parts.length) put('sugar_g', { v: parts.reduce((s, p) => s + p.v, 0), est: parts.some((p) => p.est && p.v > 0) });
      for (const [field, tag] of Object.entries(FODMAP)) put(field, cell(c[carb.col[tag]]));
      const remark = String(c[carb.col['備考']] ?? '');
      for (const [field, re] of Object.entries(REMARK_OLIGOS)) {
        const amounts = [...remark.matchAll(re)].map((m) => Number(m[1]));
        if (amounts.length) put(field, { v: amounts.reduce((s, v) => s + v, 0), est: false });
      }
    }
    const nameNative = String(r[3] ?? '').replace(/\s+/g, ' ').trim();
    const curated = CURATED_EN[no] ?? NAMES[no];
    foods.push({
      source,
      code: no,
      fdcId: band + Number(no),
      name: curated ?? (kanaToRomaji(nameNative) || null),
      nameNative,
      nameSource: curated ? 'curated' : 'romaji',
      group: GROUPS[no.slice(0, 2)] ?? null,
      category: category(no, nameNative),
      kind: no.startsWith('18') ? 'dish' : 'food',
      per100g,
      quality,
      energyBasis: 'table',
      portions: [],
    });
  }
  return foods;
}
