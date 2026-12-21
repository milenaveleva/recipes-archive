/**
 * Reader for the Japanese national food composition table (MEXT, Standard Tables of Food
 * Composition in Japan 2020 / Eighth Revised Edition, Supplement 2023), with the full nutrient
 * panel the bundled foods carry (the food-table merge reads the table through
 * scripts/lib/tables/mext.mjs, on the table contract). Used by scripts/fill-nutrient-gaps.mjs
 * to borrow a reviewed same-food value (`JP-MEXT:<food number>` in
 * scripts/nutrient-gap-crosswalk.json and nutrient-gap-estimates.json).
 *
 * Inputs (git-ignored under scripts/data-raw/, downloaded from mext.go.jp; licence in
 * src/data/README.md), joined on the 5-digit food number (食品番号):
 *   - japan-mext-2023-ch2.xlsx  — main per-100g table (energy, macros, minerals, vitamins)
 *   - japan-mext-2023-_09.xlsx  — fatty-acids supplement (saturated / mono / poly, EPA, DHA)
 *   - japan-mext-2023-_13.xlsx  — carbohydrates supplement (component sugars)
 *
 * MEXT special values: "Tr" → 0 (trace), "(x)" → x (estimated), "-"/blank → unknown
 * (field omitted, the engine's contract for "not zero, just unmeasured").
 */
import { fileURLToPath } from 'node:url';
import XLSX from 'xlsx';

const RAW = (f) => fileURLToPath(new URL(`../data-raw/${f}`, import.meta.url));

/** Parse a MEXT cell to a number or null. "-"/blank → null (unmeasured), "Tr" → 0,
 *  "(12.3)" → 12.3 (estimated value, the parentheses are a provenance flag). */
function pv(x) {
  if (x == null) return null;
  let s = String(x).trim();
  if (s === '' || s === '-') return null;
  if (/^\(?Tr\)?$/i.test(s)) return 0;
  s = s.replace(/[()]/g, '');
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

/** Read a MEXT sheet "表全体" → array of data rows (food number in col 1). */
function readSheet(file) {
  const wb = XLSX.readFile(RAW(file));
  const rows = XLSX.utils.sheet_to_json(wb.Sheets['表全体'], { header: 1, blankrows: false, defval: null });
  return rows.filter((r) => r && /^[0-9]{5}$/.test(String(r[1])));
}

function buildVector(main, fat, carb) {
  // column index → NutrientVector field, per the validated MEXT 成分識別子 rows.
  const M = {
    energyKj: 5, energyKcal: 6, water_g: 7, protein_g: 9, fat_g: 12, cholesterol_mg: 11,
    carbs_g: 20, fiber_g: 18, sodium_mg: 23, potassium_mg: 24, calcium_mg: 25,
    magnesium_mg: 26, phosphorus_mg: 27, iron_mg: 28, zinc_mg: 29, copper_mg: 30,
    manganese_mg: 31, selenium_ug: 34, vitA_ug: 42, vitD_ug: 43, vitE_mg: 44,
    vitK_ug: 48, thiamin_mg: 49, riboflavin_mg: 50, niacin_mg: 51, vitB6_mg: 53,
    vitB12_ug: 54, folate_ug: 55, pantothenicAcid_mg: 56, vitC_mg: 58, alcohol_g: 59,
  };
  const n = {};
  for (const [field, col] of Object.entries(M)) {
    const v = pv(main[col]);
    if (v != null) n[field] = v;
  }
  // Fat breakdown from the fatty-acids supplement (FASAT 8, FAMS 9, FAPU 10, g/100 g).
  if (fat) {
    const sat = pv(fat[8]), mono = pv(fat[9]), poly = pv(fat[10]);
    if (sat != null) n.satFat_g = sat;
    if (mono != null) n.monoFat_g = mono;
    if (poly != null) n.polyFat_g = poly;
    // EPA (F20D5N3, col 54) and DHA (F22D6N3, col 60) are tabulated in mg/100 g.
    const epa = pv(fat[54]), dha = pv(fat[60]);
    if (epa != null) n.epa_g = epa / 1000;
    if (dha != null) n.dha_g = dha / 1000;
  }
  // Total sugars = sum of the component mono/di-saccharides from the carbohydrate
  // supplement (GLUS 7, FRUS 8, GALS 9, SUCS 10, MALS 11, LACS 12, TRES 13);
  // null only when none are reported (so an unmeasured food stays unknown).
  if (carb) {
    const cols = [7, 8, 9, 10, 11, 12, 13];
    let sum = 0, any = false;
    for (const c of cols) { const v = pv(carb[c]); if (v != null) { sum += v; any = true; } }
    if (any) n.sugar_g = Math.round(sum * 100) / 100;
  }
  return n;
}

/** Every MEXT food with an energy value → Map<food number, { code, nameJa, n }>. */
export function loadMext({ log = () => {} } = {}) {
  log('→ reading MEXT main + fatty-acids + carbohydrates tables…');
  const mainRows = readSheet('japan-mext-2023-ch2.xlsx');
  const fatBy = new Map(readSheet('japan-mext-2023-_09.xlsx').map((r) => [String(r[1]), r]));
  const carbBy = new Map(readSheet('japan-mext-2023-_13.xlsx').map((r) => [String(r[1]), r]));
  const out = new Map();
  for (const r of mainRows) {
    const code = String(r[1]);
    const n = buildVector(r, fatBy.get(code), carbBy.get(code));
    if (n.energyKcal == null && n.energyKj == null) continue; // no energy basis
    out.set(code, { code, nameJa: String(r[3] ?? '').replace(/\s+/g, ' ').trim(), n });
  }
  log(`  ${out.size} MEXT foods`);
  return out;
}
