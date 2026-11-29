/**
 * Reader for the UK Composition of Foods Integrated Dataset (CoFID 2021, McCance and
 * Widdowson's The Composition of Foods; Open Government Licence): the git-ignored
 * workbook scripts/data-raw/cofid/CoFID_2021.xlsx, mapped to the NutrientVector field
 * names used by usda-foods.json. Used by fill-nutrient-gaps.mjs to borrow missing values.
 *
 * Value notation (sheet "1.1 Notes"): "Tr" is a trace → 0; "N" is "present in significant
 * quantities but no reliable figure" → unknown; a blank is not determined → unknown. An
 * unknown field is omitted.
 *
 * CoFID records its provenance per food, not per value: a "Description" of the sample
 * ("21 samples, autumn and winter, …", "Recipe", "Literature sources", "Calculated from
 * …") and the "Main data references". Only foods whose values come from UK analyses of
 * that food are kept: the description must name analysed samples, and neither field may
 * name a recipe, calculation, estimate, label/industry data, literature, or another
 * country's table (some UK values are copied from USDA handbooks, Souci-Fachmann-Kraut or
 * the FAO East Asia table — borrowing them would be circular). Every other food is dropped
 * whole.
 *
 * Units and definitions, aligned with USDA's:
 *   - sugars: CoFID expresses sugars as monosaccharide equivalents (white sugar reads
 *     105 g); `sugar_g` is the weight of sugars, glucose + fructose + galactose +
 *     (sucrose + maltose + lactose) / 1.05, only when every individual sugar is known;
 *   - fibre: the AOAC total dietary fibre column (comparable with USDA's), never the
 *     Englyst non-starch polysaccharide (NSP) column, which excludes lignin and resistant
 *     starch and reads lower;
 *   - vitamin A: µg RAE = retinol + β-carotene equivalents / 12 (IOM 2001); vitamin E:
 *     α-tocopherol (sheet 1.6), not CoFID's α-tocopherol-equivalent total; niacin:
 *     preformed niacin (not niacin equivalents); vitamin K: K1; folate: total folate;
 *   - vitamin D: CoFID's total counts 25-hydroxy-D3 with extra potency, so it is read only
 *     when the food has no 25-hydroxy-D3 (then it is D2 + D3, as USDA's);
 *   - fatty acids: total saturated / monounsaturated / polyunsaturated / trans per 100 g
 *     food; EPA and DHA from C20:5 and C22:6 per 100 g food;
 *   - carbohydrate and energy are not read by `loadCofid` (available carbohydrate as
 *     monosaccharide equivalents and UK energy factors are not USDA's definitions).
 *
 * `loadCofidFoods` turns the analytically sourced foods into primary food records for the
 * combined food database, filtered and named by the review file scripts/national/cofid.json
 * (plain ingredients only). Every nutrient is the analytical vector above; the core it adds:
 *   - sugars: when an individual sugar is unknown, `sugar_g` is the known sugars by weight
 *     plus the rest of CoFID's total sugars at the midpoint factor 1.025 (the rest is an
 *     unknown mono/disaccharide mix, so the error is at most ±2.5 % of that rest);
 *   - available carbohydrate by weight: sugars by weight + (CoFID carbohydrate − total
 *     sugars) ÷ 1.10, CoFID carbohydrate being starch + sugars + oligosaccharides as
 *     monosaccharide equivalents and the non-sugar part read as glucose polymers (starch
 *     ÷ 1.10); without a CoFID carbohydrate figure, (starch + oligosaccharides) ÷ 1.10; with
 *     no total sugars figure, the whole carbohydrate ÷ 1.10 and no `sugar_g`;
 *   - `carbs_g` is USDA's total carbohydrate by difference: available carbohydrate + AOAC
 *     fibre (an unknown fibre adds nothing);
 *   - energy: Regulation (EU) 1169/2011 factors (`euEnergy`), never CoFID's own kcal/kJ.
 * A food needs protein, fat and available carbohydrate to be returned (water is carried
 * whenever CoFID reports it). fdcId = 83 000 000 + code prefix × 10 000 + item number
 * ("13-145" → 83 130 145), unique and below the next band. CoFID gives one code, 13-669,
 * to two foods (aubergine roasted in rapeseed oil, and watercress): `loadCofid` keys by code
 * and so holds the first row's name with the last row's (watercress) values, while
 * `loadCofidFoods` reads the rows apart and keeps only the watercress row.
 */
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import XLSX from 'xlsx';
import { euEnergy } from './eu-energy.mjs';

export const COFID_FILE = fileURLToPath(new URL('../data-raw/cofid/CoFID_2021.xlsx', import.meta.url));
export const COFID_REVIEW_FILE = fileURLToPath(new URL('../national/cofid.json', import.meta.url));

// Sheet → { CoFID column code (row 2 of each sheet) → NutrientVector field }.
const FIELDS = {
  '1.3 Proximates': {
    WATER: 'water_g', PROT: 'protein_g', FAT: 'fat_g', ALCO: 'alcohol_g', AOACFIB: 'fiber_g',
    SATFOD: 'satFat_g', MONOFOD: 'monoFat_g', POLYFOD: 'polyFat_g', FODTRANS: 'transFat_g',
    CHOL: 'cholesterol_mg',
  },
  '1.4 Inorganics': {
    NA: 'sodium_mg', K: 'potassium_mg', CA: 'calcium_mg', MG: 'magnesium_mg', P: 'phosphorus_mg',
    FE: 'iron_mg', CU: 'copper_mg', ZN: 'zinc_mg', MN: 'manganese_mg', SE: 'selenium_ug',
  },
  '1.5 Vitamins': {
    VITK1: 'vitK_ug', THIA: 'thiamin_mg', RIBO: 'riboflavin_mg', NIAC: 'niacin_mg', VITB6: 'vitB6_mg',
    VITB12: 'vitB12_ug', FOLT: 'folate_ug', PANTO: 'pantothenicAcid_mg', VITC: 'vitC_mg',
  },
  '1.6 Vitamin Fractions': { ATOPH: 'vitE_mg' },
  '1.12 (PUFA per 100gFood)': { 'FOD20:5': 'epa_g', 'FOD22:6': 'dha_g' },
};
// Columns read for the derived fields.
const EXTRA = {
  '1.3 Proximates': ['TOTSUG', 'GLUC', 'FRUCT', 'GALACT', 'SUCR', 'MALT', 'LACT', 'CHO', 'STAR', 'OLIGO'],
  '1.5 Vitamins': ['RET', 'CAREQU', 'VITD'],
  '1.6 Vitamin Fractions': ['25OHD3'],
};

const ANALYSED_SAMPLE = /\bsamples?\b|\bsub-samples?\b|\banaly[sz]|\b\d+\s+(cans|brands|products|packs|loaves|jars|bottles)\b/i;
const NOT_ANALYTICAL = /recipe|literature|calculat|estimat|label|imput|assum|industry|manufactur|USDA|\bSR\s?\d|Haytowitz|Marsh\b|Wu Leung|Souci|Holland|Agriculture Handbook|food composition table|as for\b|\bas \d+-\d+/i;

/** Parse a CoFID cell: number, "Tr" → 0, "N"/blank → null. */
export function cv(x) {
  if (typeof x === 'number') return x;
  const s = String(x ?? '').trim();
  if (s === '' || s === 'N') return null;
  if (s === 'Tr') return 0;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** True when the food's documented provenance is UK analyses of that food. */
export const isAnalysedFood = (desc, refs) => ANALYSED_SAMPLE.test(desc) && !NOT_ANALYTICAL.test(`${desc} ${refs}`);

const round = (x) => Math.round(x * 1000) / 1000;

/** Every CoFID row in sheet order: { code, nameEn, desc, group, refs, v: column code → cell }. */
function readRows(log) {
  log('→ reading CoFID 2021 workbook…');
  const wb = XLSX.readFile(COFID_FILE, { sheets: Object.keys(FIELDS) });
  const out = [];
  for (const sheet of Object.keys(FIELDS)) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheet], { header: 1, defval: '' });
    const codes = rows[1];
    const wanted = new Set([...Object.keys(FIELDS[sheet]), ...(EXTRA[sheet] ?? [])]);
    for (const c of wanted) if (!codes.includes(c)) throw new Error(`CoFID ${sheet}: column ${c} missing`);
    let i = 0;
    for (const r of rows.slice(3)) {
      const code = String(r[0]).trim();
      if (!code) continue;
      const rec = out[i] ?? (out[i] = { code, nameEn: r[1], desc: String(r[2]), group: String(r[3]).trim(), refs: String(r[5]), v: {} });
      if (rec.code !== code) throw new Error(`CoFID ${sheet}: row ${i} is ${code}, expected ${rec.code}`);
      codes.forEach((c, j) => { if (wanted.has(c)) rec.v[c] = cv(r[j]); });
      i++;
    }
    if (i !== out.length) throw new Error(`CoFID ${sheet}: ${i} rows, expected ${out.length}`);
  }
  return out;
}

/** The analytical NutrientVector of one food's cells (see the header for each field). */
function analyticalVector(v) {
  const n = {};
  for (const map of Object.values(FIELDS)) {
    for (const [c, field] of Object.entries(map)) if (v[c] != null) n[field] = v[c];
  }
  const mono = ['GLUC', 'FRUCT', 'GALACT'].map((c) => v[c]);
  const di = ['SUCR', 'MALT', 'LACT'].map((c) => v[c]);
  if ([...mono, ...di].every((x) => x != null)) n.sugar_g = round(mono.reduce((a, b) => a + b, 0) + di.reduce((a, b) => a + b, 0) / 1.05);
  if (v.RET != null && v.CAREQU != null) n.vitA_ug = round(v.RET + v.CAREQU / 12);
  // Only when 25-hydroxy-D3 is a known zero/trace: an unknown ('N'/blank) metabolite may
  // be inside CoFID's potency-weighted total, which USDA's D2 + D3 does not weight.
  if (v.VITD != null && v['25OHD3'] === 0) n.vitD_ug = v.VITD;
  return n;
}

/**
 * Load every CoFID food; `n` holds the analytical values (empty for a food whose
 * provenance is not analytical). Returns Map<food code, { code, nameEn, desc, refs, analysed, n }>.
 */
export function loadCofid({ log = () => {} } = {}) {
  const raw = new Map(); // code → { meta of its first row, cells of its last row }
  for (const { code, nameEn, desc, refs, v } of readRows(log)) {
    const rec = raw.get(code) ?? raw.set(code, { nameEn, desc, refs, v: {} }).get(code);
    Object.assign(rec.v, v);
  }

  const foods = new Map();
  let analysed = 0;
  for (const [code, { nameEn, desc, refs, v }] of raw) {
    const ok = isAnalysedFood(desc, refs);
    if (ok) analysed++;
    foods.set(code, { code, nameEn, desc, refs, analysed: ok, n: ok ? analyticalVector(v) : {} });
  }
  log(`  ${foods.size} foods; ${analysed} with analytical provenance kept, ${foods.size - analysed} recipe/calculated/borrowed foods dropped`);
  return foods;
}

/** Sugars as weight from CoFID's monosaccharide-equivalent cells, or null when no total is known. */
function sugarsByWeight(v) {
  const mono = ['GLUC', 'FRUCT', 'GALACT'].map((c) => v[c]);
  const di = ['SUCR', 'MALT', 'LACT'].map((c) => v[c]);
  if ([...mono, ...di].every((x) => x != null)) return mono.reduce((a, b) => a + b, 0) + di.reduce((a, b) => a + b, 0) / 1.05;
  if (v.TOTSUG == null) return null;
  const knownMono = mono.reduce((a, b) => a + (b ?? 0), 0);
  const knownDi = di.reduce((a, b) => a + (b ?? 0), 0);
  return knownMono + knownDi / 1.05 + Math.max(0, v.TOTSUG - knownMono - knownDi) / 1.025;
}

/** Available carbohydrate as weight (see the header), or null when CoFID has no figure. */
function availableCarbByWeight(v, sugars) {
  if (v.TOTSUG == null) return v.CHO == null ? null : v.CHO / 1.1;
  if (v.CHO != null) return sugars + Math.max(0, v.CHO - v.TOTSUG) / 1.1;
  if (v.STAR == null) return null;
  return sugars + (v.STAR + (v.OLIGO ?? 0)) / 1.1;
}

/** fdcId of a CoFID food code: 83 000 000 + prefix × 10 000 + item. */
export function cofidFdcId(code) {
  const m = /^(\d{2})-(\d{1,4})$/.exec(code);
  if (!m) throw new Error(`CoFID code ${code}: not "<prefix>-<item>"`);
  return 83_000_000 + Number(m[1]) * 10_000 + Number(m[2]);
}

/**
 * Primary food records (source UK-COFID) for the analytically sourced CoFID foods the
 * review file keeps: { source, code, fdcId, description, category, n, energyBasis }.
 */
export function loadCofidFoods({ log = () => {} } = {}) {
  const review = JSON.parse(readFileSync(COFID_REVIEW_FILE, 'utf8'));
  const rows = readRows(log);
  const out = [];
  const ids = new Map();
  let kept = 0;
  let noCore = 0;
  for (const row of rows) {
    const group = review.groups[row.group];
    if (!group) throw new Error(`CoFID review: group ${row.group} (food ${row.code}) is not mapped`);
    if (!isAnalysedFood(row.desc, row.refs)) continue;
    // 13-669 names two rows; its review entry is the watercress row's, and the other row
    // (aubergine roasted in rapeseed oil, cooked in added fat) is never kept.
    if (row.code === '13-669' && !/^Watercress/.test(row.nameEn)) continue;
    const o = review.foods[row.code] ?? {};
    if (!(o.keep ?? group.keep)) continue;
    kept++;
    const { v } = row;
    const n = analyticalVector(v);
    const sugars = sugarsByWeight(v);
    if (sugars != null && n.sugar_g == null) n.sugar_g = round(sugars);
    const avail = availableCarbByWeight(v, sugars ?? 0);
    const e = avail == null ? null : euEnergy({ protein_g: n.protein_g, fat_g: n.fat_g, availableCarb_g: avail, fiber_g: n.fiber_g, alcohol_g: n.alcohol_g });
    if (e == null) { noCore++; log(`  ! ${row.code} ${row.nameEn}: core macros incomplete, dropped`); continue; }
    n.availableCarb_g = round(avail);
    n.carbs_g = round(avail + (n.fiber_g ?? 0));
    n.energyKcal = e.energyKcal;
    n.energyKj = e.energyKj;
    const category = o.category ?? group.category;
    if (!category) throw new Error(`CoFID review: kept food ${row.code} has no category`);
    const fdcId = cofidFdcId(row.code);
    if (fdcId >= 84_000_000) throw new Error(`CoFID ${row.code}: fdcId ${fdcId} outside its band`);
    if (ids.has(fdcId)) throw new Error(`CoFID ${row.code}: fdcId ${fdcId} collides with ${ids.get(fdcId)}`);
    ids.set(fdcId, row.code);
    out.push({ source: 'UK-COFID', code: row.code, fdcId, description: o.name ?? String(row.nameEn).replace(/\s+/g, ' ').trim(), category, n, energyBasis: 'EU-1169' });
  }
  log(`  ${rows.length} CoFID foods; ${kept} kept by the review, ${noCore} of them dropped for incomplete core macros → ${out.length} primary records`);
  return out;
}
