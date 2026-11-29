/**
 * Reader for the Swiss Food Composition Database (Federal Food Safety and Veterinary
 * Office FSVO, generic foods, V 7.1): the git-ignored workbook
 * scripts/data-raw/swiss/Swiss_food_composition_database.xlsx, mapped to the
 * NutrientVector field names used by usda-foods.json. Used by fill-nutrient-gaps.mjs to
 * borrow missing values. Branded foods (label data) are not read.
 *
 * Every Swiss value carries a "Derivation of value" and a "Source" (one or more ids into
 * the Sources sheet). Only values whose derivation is "-" (taken unmodified from the cited
 * source; the other derivations are "Estimation", "Automated calculation" and "Calculation
 * on the basis of ingredients") AND whose every cited source is an analytical one are
 * kept. A source is analytical when it is an analysis report or laboratory/test report
 * (Swiss Vitamin Institute and FSVO determinations, UFAG test reports, the UK DH analytical
 * reports) or a journal article or thesis reporting analyses; it is rejected when it is
 * another food composition table or database (German BLS, Ciqual, Souci-Fachmann-Kraut,
 * Frida, USDA, McCance and Widdowson, Italian, Norwegian, Swedish, Finnish, Dutch,
 * Estonian, Canadian, Japanese, FAO/INFOODS tables — borrowing them would be circular),
 * a manufacturer specification or product information, a market label survey, or a
 * source without a recognisable analytical title. Values: "tr." → 0, "n.d." / "< x" /
 * blank → unknown (omitted).
 *
 * Units and definitions, aligned with USDA's: per 100 g edible portion; dietary fibre
 * total; sugars total; vitamin A as µg RAE = retinol + β-carotene activity / 12 (IOM
 * 2001), only when both are analytical; vitamin E as α-tocopherol; niacin preformed (not
 * niacin equivalents); total folate. The table's energy is a calculated value, so
 * `loadSwiss` reads neither it nor available carbohydrate.
 *
 * `loadSwissFoods` returns the plain ingredients of the hand review in
 * scripts/national/swiss.json as primary records (fdcId 85_000_000 + ID). Most Swiss core
 * macros are calculated from recipes or copied from other tables, so a food is returned only
 * when its core is its own (see `coreGate`); its energy is recomputed on the Regulation (EU)
 * 1169/2011 basis.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import XLSX from 'xlsx';
import { euEnergy } from './eu-energy.mjs';

export const SWISS_FILE = fileURLToPath(new URL('../data-raw/swiss/Swiss_food_composition_database.xlsx', import.meta.url));

const COLUMNS = {
  'Fat, total (g)': 'fat_g', 'Fatty acids, saturated (g)': 'satFat_g',
  'Fatty acids, monounsaturated (g)': 'monoFat_g', 'Fatty acids, polyunsaturated (g)': 'polyFat_g',
  'Eicosapentaenoic acid EPA (g)': 'epa_g', 'Docosahexaenoic acid (DHA) (g)': 'dha_g',
  'Cholesterol (mg)': 'cholesterol_mg', 'Sugars (g)': 'sugar_g', 'Dietary fibres (g)': 'fiber_g',
  'Protein (g)': 'protein_g', 'Alcohol (g)': 'alcohol_g', 'Water (g)': 'water_g',
  'Vitamin B1 (thiamine) (mg)': 'thiamin_mg', 'Vitamin B2 (riboflavin) (mg)': 'riboflavin_mg',
  'Vitamin B6 (pyridoxine) (mg)': 'vitB6_mg', 'Vitamin B12 (cobalamin) (µg)': 'vitB12_ug',
  'Niacin (mg)': 'niacin_mg', 'Folate (µg)': 'folate_ug', 'Pantothenic acid (mg)': 'pantothenicAcid_mg',
  'Vitamin C (ascorbic acid) (mg)': 'vitC_mg', 'Vitamin D (calciferol) (µg)': 'vitD_ug',
  'Vitamin E (α-tocopherol) (mg)': 'vitE_mg', 'Potassium (K) (mg)': 'potassium_mg', 'Sodium (Na) (mg)': 'sodium_mg',
  'Calcium (Ca) (mg)': 'calcium_mg', 'Magnesium (Mg) (mg)': 'magnesium_mg', 'Phosphorus (P) (mg)': 'phosphorus_mg',
  'Iron (Fe) (mg)': 'iron_mg', 'Zinc (Zn) (mg)': 'zinc_mg', 'Selenium (Se) (µg)': 'selenium_ug',
};
const RETINOL = 'Retinol (µg)';
const BCE = 'Beta- carotene activity (µg)';

const ANALYTICAL_SOURCE = /analys|analyse|analytical|bestimmung|determination|laborbericht|prüfbericht|untersuchung|beitrag zur kenntnis|zusammensetzung|composition of|content|journal|food chem|mitt\.|dissertation|scientific reports|\bet al\b/i;
const TABLE_SOURCE = /database|tablas? de|evaluation of analytic|lebensmittelschl|ciqual|r[ée]p[ée]rtoire|souci|banca dati|frida|composition data|composition table|composition databa|nährwerttabelle|nutrient database|usda|department of agriculture|fooddata|mccance|fichier canadien|\bfao\b|nevo|nutridata|livsmedel|fineli|standard tables|inran|datensammlung|spezifikation|produktinformation|matvaretabell|undefined/i;

/** True when a Sources-sheet title is an analytical source (not a table, label or company). */
export const isAnalyticalSource = (title) => ANALYTICAL_SOURCE.test(title ?? '') && !TABLE_SOURCE.test(title ?? '');

/** Parse a Swiss value: number, "tr." → 0, "n.d." / "< x" / blank → null. */
export function sv(x) {
  if (typeof x === 'number') return x;
  const s = String(x ?? '').trim();
  if (/^tr\.?$/i.test(s)) return 0;
  // A numeric cell stored as text; "<x" (below detection) and "n.d." stay unknown.
  if (/^\d+(?:[.,]\d+)?$/.test(s)) return Number(s.replace(',', '.'));
  return null;
}

/** Read the Generic Foods and Sources sheets once; `col(h)` checks a value column's layout. */
function readWorkbook() {
  const wb = XLSX.readFile(SWISS_FILE, { sheets: ['Generic Foods', 'Sources'] });
  const titles = new Map(XLSX.utils.sheet_to_json(wb.Sheets.Sources, { range: 2, defval: '' }).map((s) => [String(s.ID), String(s.Sources)]));
  const rows = XLSX.utils.sheet_to_json(wb.Sheets['Generic Foods'], { header: 1, defval: '' });
  const header = rows[2];
  const col = (h) => {
    const i = header.indexOf(h);
    if (i < 0 || header[i + 1] !== 'Derivation of value' || header[i + 2] !== 'Source') throw new Error(`Swiss column "${h}" missing`);
    return i;
  };
  return { titles, rows: rows.slice(3).filter((r) => r[0] !== ''), col };
}

/** The source ids a value cites. */
const sourceIds = (r, i) => String(r[i + 2]).split(';').map((s) => s.trim()).filter(Boolean);

/**
 * The analytical-only panel reader: `panel(r)` returns { n, dropped } for one food row,
 * keeping only values taken unmodified from analytical sources (see the header).
 */
function panelReader({ titles, col }) {
  const cols = Object.entries(COLUMNS).map(([h, field]) => [col(h), field]);
  const [iRet, iBce] = [col(RETINOL), col(BCE)];
  return (r) => {
    let dropped = 0;
    const accepted = (i) => {
      const v = sv(r[i]);
      if (v == null) return null;
      const ids = sourceIds(r, i);
      if (r[i + 1] !== '-' || !ids.length || !ids.every((id) => isAnalyticalSource(titles.get(id)))) { dropped++; return null; }
      return v;
    };
    const n = {};
    for (const [i, field] of cols) {
      const v = accepted(i);
      if (v != null) n[field] = v;
    }
    const ret = accepted(iRet), bce = accepted(iBce);
    if (ret != null && bce != null) n.vitA_ug = Math.round((ret + bce / 12) * 1000) / 1000;
    return { n, dropped };
  };
}

/**
 * Load every Swiss generic food with its analytical values. Returns
 * Map<ID, { code, nameEn, category, n }>.
 */
export function loadSwiss({ log = () => {} } = {}) {
  log('→ reading Swiss Food Composition Database workbook…');
  const wb = readWorkbook();
  const panel = panelReader(wb);
  const foods = new Map();
  let kept = 0, dropped = 0;
  for (const r of wb.rows) {
    const p = panel(r);
    dropped += p.dropped;
    kept += Object.keys(p.n).length;
    foods.set(String(r[0]), { code: String(r[0]), nameEn: r[3], category: r[5], n: p.n });
  }
  log(`  ${foods.size} foods; ${kept} analytical panel values kept, ${dropped} estimated/calculated/borrowed values dropped`);
  return foods;
}

// ── Primary records ─────────────────────────────────────────────────────────────────────

export const SWISS_REVIEW_FILE = fileURLToPath(new URL('../national/swiss.json', import.meta.url));
const SWISS_FDC_BASE = 85_000_000;
const NEXT_BAND = 86_000_000;

/**
 * Sources that count as a measurement of a core macro besides the analytical sources of
 * `isAnalyticalSource`: Swiss testing laboratories and two analytical journal articles whose
 * titles the panel classifier reads as tables. Used only by the core-ownership gate below.
 */
const CORE_LAB_SOURCE = /^Kantonales Labor|^Swiss Quality Testing Services|^UFAG Laboratorien|Front\. Nutr\.|Journal of Food Composition and Analysis/;
/** The Swiss compiler's own data (SGE for FSVO, SwissFIR, the ETH food-science institute), not a label survey. */
const SWISS_COMPILER_SOURCE = /^Schweizerische Gesellschaft für Ernährung SGE, Bern, Schweiz, \d{4}$|^SwissFIR\b|^Institut für Lebensmittel- und Ernährungswissenschaften, ETH Zürich/;

const CORE_COLUMNS = { protein: 'Protein (g)', fat: 'Fat, total (g)', carb: 'Carbohydrates, available (g)', water: 'Water (g)' };
const PUBLISHED = {
  protein_g: 'Protein (g)', fat_g: 'Fat, total (g)', water_g: 'Water (g)', fiber_g: 'Dietary fibres (g)',
  sugar_g: 'Sugars (g)', alcohol_g: 'Alcohol (g)', availableCarb_g: 'Carbohydrates, available (g)',
};

/**
 * Classify one core value's provenance: 'measured' (taken unmodified, every source an
 * analysis), 'own' (a Swiss compiler estimate or calculation resting only on analyses and
 * Swiss compiler data, citing no other table), 'borrowed' (any other food composition table,
 * manufacturer or label source, or a recipe calculation), or 'missing'.
 */
function coreProvenance(r, i, titles) {
  if (sv(r[i]) == null) return 'missing';
  const derivation = r[i + 1];
  if (derivation === 'Calculation on the basis of ingredients') return 'borrowed';
  const ids = sourceIds(r, i);
  const measured = (id) => isAnalyticalSource(titles.get(id)) || CORE_LAB_SOURCE.test(titles.get(id) ?? '');
  if (!ids.length) return derivation === 'Estimation' || derivation === 'Automated calculation' ? 'own' : 'borrowed';
  if (ids.every(measured)) return derivation === '-' ? 'measured' : 'own';
  if (ids.every((id) => measured(id) || SWISS_COMPILER_SOURCE.test(titles.get(id) ?? ''))) return 'own';
  return 'borrowed';
}

/**
 * The food's core is its own when protein, fat and available carbohydrate (and water when
 * reported) are each measured or a Swiss compiler value citing no other table, and protein
 * or fat is measured. Returns null when it is, else the reason it is not.
 */
function coreGate(r, idx, titles) {
  const p = Object.fromEntries(Object.entries(idx).map(([k, i]) => [k, coreProvenance(r, i, titles)]));
  for (const k of ['protein', 'fat', 'carb']) if (p[k] === 'missing') return 'core missing';
  for (const k of ['protein', 'fat', 'carb', 'water']) if (p[k] === 'borrowed') return 'core borrowed';
  if (p.protein !== 'measured' && p.fat !== 'measured') return 'core not measured';
  return null;
}

const round2 = (x) => Math.round(x * 100) / 100;

/**
 * Load the Swiss foods kept by the review in scripts/national/swiss.json as primary records
 * (see that file's `_doc` for the keep rule). Micronutrients and fatty-acid fractions are
 * the analytical-only panel of `loadSwiss`; the core macros (protein, fat, water, fibre,
 * sugars, alcohol, available carbohydrate) are read as published, once the food's core has
 * passed the ownership gate. `carbs_g` is total carbohydrate by difference in USDA's sense:
 * available carbohydrate (sugars + starch by weight) + fibre. Energy is Regulation (EU)
 * 1169/2011 from those components.
 */
export function loadSwissFoods({ log = () => {} } = {}) {
  const review = JSON.parse(readFileSync(SWISS_REVIEW_FILE, 'utf8'));
  log('→ reading Swiss Food Composition Database workbook (primary records)…');
  const wb = readWorkbook();
  const panel = panelReader(wb);
  const coreIdx = Object.fromEntries(Object.entries(CORE_COLUMNS).map(([k, h]) => [k, wb.col(h)]));
  const published = Object.entries(PUBLISHED).map(([field, h]) => [field, wb.col(h)]);

  const out = [];
  const counts = { review: 0, 'core missing': 0, 'core borrowed': 0, 'core not measured': 0 };
  const unknownGroups = new Set();
  for (const r of wb.rows) {
    const code = String(r[0]);
    const group = review.groups[r[5]];
    if (!group) { unknownGroups.add(r[5]); continue; }
    const over = review.foods[code] ?? {};
    if (!(over.keep ?? group.keep)) { counts.review++; continue; }
    const gate = coreGate(r, coreIdx, wb.titles);
    if (gate) { counts[gate]++; continue; }

    const n = { ...panel(r).n };
    for (const [field, i] of published) {
      const v = sv(r[i]);
      if (v == null) delete n[field];
      else n[field] = v;
    }
    const availableCarb = n.availableCarb_g;
    n.carbs_g = round2(availableCarb + (n.fiber_g ?? 0));
    const energy = euEnergy({ protein_g: n.protein_g, fat_g: n.fat_g, availableCarb_g: availableCarb, fiber_g: n.fiber_g, alcohol_g: n.alcohol_g });
    Object.assign(n, energy);

    const fdcId = SWISS_FDC_BASE + Number(r[0]);
    if (!Number.isInteger(fdcId) || fdcId >= NEXT_BAND) throw new Error(`Swiss ID ${code} leaves the CH-SWISS fdcId band`);
    const category = over.category ?? group.category;
    if (!category) throw new Error(`Swiss food ${code} is kept without a USDA category`);
    out.push({ source: 'CH-SWISS', code, fdcId, description: over.name ?? String(r[3]).trim(), category, n, energyBasis: 'EU-1169' });
  }
  if (unknownGroups.size) throw new Error(`Swiss categories missing from ${SWISS_REVIEW_FILE}: ${[...unknownGroups].join(' | ')}`);
  if (new Set(out.map((f) => f.fdcId)).size !== out.length) throw new Error('Swiss fdcId collision');
  log(`  ${wb.rows.length} foods; ${out.length} kept; dropped ${counts.review} by the review, ${counts['core borrowed']} with a core borrowed from other tables or recipes, ${counts['core not measured']} with no measured protein or fat, ${counts['core missing']} without the core`);
  return out;
}
