/**
 * Reader for the Swiss Food Composition Database (FSVO, generic foods, V 7.1), the workbook in
 * scripts/data-raw/tables/swiss/ (sheets Generic Foods and Sources; the Branded foods sheet,
 * label data, is not read). Returns every generic food as a TableFood
 * (scripts/lib/tables/contract.mjs). The workbook publishes English names only, so nameNative
 * is null.
 *
 * Values: "tr." → 0; "n.d.", "< x" and blank → unknown, omitted.
 *
 * Definitions, aligned with USDA's:
 *   - energy: the table's kJ and kcal (computed by FSVO from the components on the Regulation
 *     (EU) 1169/2011 factors; energyBasis "table"); a food published without both gets them
 *     from `euEnergy` (energyBasis "EU-1169");
 *   - carbs_g: available carbohydrate (sugars + starch, by weight) + dietary fibre;
 *   - vitA_ug: the table's "Vitamin A activity, RAE" (retinol + β-carotene activity / 12, the
 *     activity counting other provitamin-A carotenoids at half), else retinol + β-carotene
 *     activity / 12 when both are known; vitE_mg: α-tocopherol;
 *   - ala_g: α-linolenic acid; EPA, DHA and fatty-acid classes per 100 g food;
 *   - sodium_mg: sodium, else salt (NaCl) / 2.5 × 1000.
 * The table publishes total sugars and starch only: no single sugars, polyols, fructans or
 * raffinose-family sugars, so no FODMAP component field is read.
 *
 * Provenance per value from its "Derivation of value" and cited Sources: "Calculation on the
 * basis of ingredients" and "Automated calculation" → "calculated"; "Estimation" →
 * "estimated"; "-" (taken unmodified from the cited source) → "analytical" when every cited
 * source is an analysis (scripts/lib/swiss.mjs `isAnalyticalSource`, or a Swiss testing
 * laboratory), "borrowed" when any cited source is another food composition table or
 * database, else "estimated" (manufacturer, label or uncited data). A derived field takes the
 * worst quality of its inputs; energy computed here is "calculated".
 *
 * kind: "dish" under Prepared dishes, else "food". group: the Swiss category path; category
 * from scripts/national/swiss.json (`groups` by path, `foods` overrides by ID), with the paths
 * it leaves without a USDA category filled below. fdcId = 85 000 000 + ID.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import XLSX from 'xlsx';
import { euEnergy } from '../eu-energy.mjs';
import { isAnalyticalSource } from '../swiss.mjs';
import { SOURCES } from './contract.mjs';
import { meatCategory, worstQuality, round6, boundSolids } from './shared.mjs';

const REVIEW = fileURLToPath(new URL('../../national/swiss.json', import.meta.url));

const COLUMNS = {
  'Energy, kilojoules (kJ)': 'energyKj', 'Energy, kilocalories (kcal)': 'energyKcal',
  'Fat, total (g)': 'fat_g', 'Fatty acids, saturated (g)': 'satFat_g', 'Fatty acids, monounsaturated (g)': 'monoFat_g',
  'Fatty acids, polyunsaturated (g)': 'polyFat_g', 'Alpha-linolenic acid (g)': 'ala_g',
  'Eicosapentaenoic acid EPA (g)': 'epa_g', 'Docosahexaenoic acid (DHA) (g)': 'dha_g', 'Cholesterol (mg)': 'cholesterol_mg',
  'Sugars (g)': 'sugar_g', 'Dietary fibres (g)': 'fiber_g', 'Protein (g)': 'protein_g', 'Water (g)': 'water_g',
  'Vitamin C (ascorbic acid) (mg)': 'vitC_mg', 'Vitamin E (α-tocopherol) (mg)': 'vitE_mg',
  'Potassium (K) (mg)': 'potassium_mg', 'Sodium (Na) (mg)': 'sodium_mg', 'Calcium (Ca) (mg)': 'calcium_mg',
  'Magnesium (Mg) (mg)': 'magnesium_mg', 'Iron (Fe) (mg)': 'iron_mg',
};
const H = {
  carb: 'Carbohydrates, available (g)', rae: 'Vitamin A activity, RAE (µg)', retinol: 'Retinol (µg)',
  bca: 'Beta- carotene activity (µg)', salt: 'Salt (NaCl) (g)', alcohol: 'Alcohol (g)',
};

const TABLE_SOURCE = /database|tablas? de|lebensmittelschl|ciqual|r[ée]p[ée]rtoire|souci|banca dati|frida|composition data|composition table|composition databa|nährwerttabelle|nutrient database|usda|department of agriculture|fooddata|mccance|fichier canadien|\bfao\b|nevo|nutridata|livsmedel|fineli|standard tables|inran|datensammlung|matvaretabell/i;
const LAB_SOURCE = /^Kantonales Labor|^Swiss Quality Testing Services|^UFAG Laboratorien|Front\. Nutr\.|Journal of Food Composition and Analysis/;

// USDA categories for the review paths that carry none (the bare meat path goes by name).
const FILL = {
  'Meat and offal/Beef': 'Beef Products', 'Meat and offal/Game': 'Lamb, Veal, and Game Products',
  'Meat and offal/Lamb, mutton': 'Lamb, Veal, and Game Products', 'Meat and offal/Other animal species': 'Lamb, Veal, and Game Products',
  'Meat and offal/Pork': 'Pork Products', 'Meat and offal/Poultry': 'Poultry Products', 'Meat and offal/Veal': 'Lamb, Veal, and Game Products',
  'Meat and offal/Veal;Meat and offal/Beef': 'Beef Products',
  'Prepared dishes/Fast Food': 'Fast Foods',
  'Sausages and cold meats/Boiled sausage products': 'Sausages and Luncheon Meats',
  'Sausages and cold meats/Cooked sausage products': 'Sausages and Luncheon Meats',
  'Sausages and cold meats/Raw sausage products': 'Sausages and Luncheon Meats',
  'Savoury snacks/Chips/Crisps': 'Snacks', 'Savoury snacks/Other savoury snacks': 'Snacks',
};

/** Parse a Swiss value: number, "tr." → 0, "n.d." / "< x" / blank → null. */
function sv(x) {
  if (typeof x === 'number') return x;
  const s = String(x ?? '').trim();
  if (/^tr\.?$/i.test(s)) return 0;
  if (/^\d+(?:[.,]\d+)?$/.test(s)) return Number(s.replace(',', '.'));
  return null;
}

export async function readTable({ root }) {
  const { band, source } = SOURCES.swiss;
  const file = readdirSync(root).find((f) => f.endsWith('.xlsx'));
  if (!file) throw new Error(`no Swiss workbook in ${root}`);
  const review = JSON.parse(readFileSync(REVIEW, 'utf8'));
  const wb = XLSX.readFile(`${root}${file}`, { sheets: ['Generic Foods', 'Sources'] });
  const titles = new Map(XLSX.utils.sheet_to_json(wb.Sheets.Sources, { range: 2, defval: '' }).map((s) => [String(s.ID), String(s.Sources)]));
  const rows = XLSX.utils.sheet_to_json(wb.Sheets['Generic Foods'], { header: 1, defval: '' });
  const header = rows[2];
  const col = (h) => {
    const i = header.indexOf(h);
    if (i < 0 || header[i + 1] !== 'Derivation of value' || header[i + 2] !== 'Source') throw new Error(`Swiss column "${h}" missing`);
    return i;
  };
  const cols = Object.entries(COLUMNS).map(([h, field]) => [col(h), field]);
  const idx = Object.fromEntries(Object.entries(H).map(([k, h]) => [k, col(h)]));

  /** Provenance of the value in column i (see the header). */
  const valueQuality = (r, i) => {
    const derivation = String(r[i + 1]).trim();
    if (derivation === 'Calculation on the basis of ingredients' || derivation === 'Automated calculation') return 'calculated';
    if (derivation === 'Estimation') return 'estimated';
    const ids = String(r[i + 2]).split(';').map((s) => s.trim()).filter(Boolean);
    const cites = ids.map((id) => titles.get(id) ?? '');
    if (cites.some((t) => TABLE_SOURCE.test(t))) return 'borrowed';
    if (cites.length && cites.every((t) => isAnalyticalSource(t) || LAB_SOURCE.test(t))) return 'analytical';
    return 'estimated';
  };

  const out = [];
  for (const r of rows.slice(3)) {
    if (r[0] === '') continue;
    const code = String(r[0]);
    const per100g = {};
    const quality = {};
    const val = (i) => sv(r[i]);
    for (const [i, field] of cols) {
      if (val(i) == null) continue;
      per100g[field] = val(i);
      quality[field] = valueQuality(r, i);
    }
    if (per100g.sodium_mg == null && val(idx.salt) != null) {
      per100g.sodium_mg = round6((val(idx.salt) / 2.5) * 1000);
      quality.sodium_mg = valueQuality(r, idx.salt);
    }
    if (val(idx.rae) != null) {
      per100g.vitA_ug = val(idx.rae);
      quality.vitA_ug = valueQuality(r, idx.rae);
    } else if (val(idx.retinol) != null && val(idx.bca) != null) {
      per100g.vitA_ug = round6(val(idx.retinol) + val(idx.bca) / 12);
      quality.vitA_ug = worstQuality(valueQuality(r, idx.retinol), valueQuality(r, idx.bca));
    }
    const avail = val(idx.carb);
    if (avail != null) {
      per100g.carbs_g = round6(avail + (per100g.fiber_g ?? 0));
      quality.carbs_g = worstQuality(valueQuality(r, idx.carb), quality.fiber_g);
    }
    let energyBasis = 'table';
    let energyComputed = false;
    if (per100g.energyKj == null || per100g.energyKcal == null) {
      const e = euEnergy({ protein_g: per100g.protein_g, fat_g: per100g.fat_g, availableCarb_g: avail, fiber_g: per100g.fiber_g, alcohol_g: val(idx.alcohol) });
      if (e) {
        Object.assign(per100g, e);
        quality.energyKcal = quality.energyKj = 'calculated';
        energyBasis = 'EU-1169';
        energyComputed = true;
      }
    }
    boundSolids(per100g, quality, { energyComputed });

    const fdcId = band + Number(code);
    if (!Number.isInteger(fdcId) || fdcId >= band + 1_000_000) throw new Error(`Swiss ID ${code} leaves the CH-SWISS fdcId band`);
    const path = String(r[5]).trim();
    const name = String(r[3]).replace(/\s+/g, ' ').trim();
    let category = review.foods[code]?.category ?? review.groups[path]?.category ?? FILL[path] ?? null;
    if (!category && path.startsWith('Prepared dishes')) category = 'Meals, Entrees, and Side Dishes';
    if (!category && path === 'Meat and offal') category = meatCategory(name);
    out.push({
      source, code, fdcId, name: name || null, nameNative: null, group: path, category,
      kind: path.split(';').some((p) => p.startsWith('Prepared dishes')) ? 'dish' : 'food',
      per100g, quality, energyBasis, portions: [],
    });
  }
  return out;
}
