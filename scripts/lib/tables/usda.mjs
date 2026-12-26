/**
 * USDA FoodData Central reader: Foundation Foods and SR Legacy, from the bulk CSV downloads
 * unzipped under scripts/data-raw/tables/usda/ (one FoodData_Central_<dataset>_csv_<date>/
 * folder each). Returns every generic food in both datasets as a TableFood
 * (scripts/lib/tables/contract.mjs); Foundation is read first, so it wins an fdc_id that
 * both datasets carry.
 *
 * Nutrients are keyed by USDA nutrient number (nutrient.csv `nutrient_nbr`), which the
 * food_nutrient rows reach through their `nutrient_id`. Energy precedence: Energy (208) →
 * Atwater specific factors (958) → Atwater general factors (957) → 4·protein + 9·fat +
 * 4·carbohydrate + 7·alcohol, the last only when protein, fat and carbohydrate are all present
 * so a partial analysis is not under-counted. Specific factors rank above general because they
 * are food-tailored and match SR Legacy's 208 basis.
 *
 * FODMAP components: fructose (212), glucose (211) and lactose (213) by weight; sorbitol (261)
 * and mannitol (260), which neither dataset currently fills; gos_g = raffinose (288) + stachyose
 * (289) + verbascose (nutrient id 2063, which has no nutrient number), summed over the parts a
 * food has, taking the worst quality of its parts. The datasets' inulin (806) and undifferentiated
 * oligosaccharides (281) are not read: neither is total fructans.
 *
 * Quality comes from each value's derivation code (food_nutrient.derivation_id, described in
 * SR Legacy's food_nutrient_derivation.csv; FDC shares the id space across datasets). A
 * Foundation value with no derivation is analytical; an SR Legacy value with none is omitted.
 */
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { readCsv } from './csv.mjs';
import { SOURCES } from './contract.mjs';
import { worstQuality } from './shared.mjs';
import { RAW_STARCHY_TUBER, FIBRE_2011_25_NUMBER } from '../fdc.mjs';

const { source } = SOURCES.usda;

/** USDA nutrient number → TableFood per100g field. */
const FIELD = {
  208: 'energyKcal', 268: 'energyKj', 255: 'water_g', 203: 'protein_g', 204: 'fat_g', 205: 'carbs_g',
  291: 'fiber_g', 269: 'sugar_g', 299: 'polyol_g', 606: 'satFat_g', 645: 'monoFat_g', 646: 'polyFat_g',
  605: 'transFat_g', 629: 'epa_g', 621: 'dha_g', 851: 'ala_g', 607: 'fa4_0_g', 608: 'fa6_0_g',
  609: 'fa8_0_g', 610: 'fa10_0_g', 611: 'fa12_0_g', 601: 'cholesterol_mg', 307: 'sodium_mg',
  306: 'potassium_mg', 301: 'calcium_mg', 304: 'magnesium_mg', 303: 'iron_mg', 320: 'vitA_ug',
  401: 'vitC_mg', 323: 'vitE_mg', 334: 'betaCryptoxanthin_ug', 337: 'lycopene_ug', 338: 'luteinZeaxanthin_ug',
  212: 'fructose_g', 211: 'glucose_g', 213: 'lactose_g', 261: 'sorbitol_g', 260: 'mannitol_g',
};

// Alternate numbers under which Foundation Foods report the same analyte: total sugars (269.3),
// total dietary fibre by AOAC 2011.25 (293), and undifferentiated 18:3 for ALA (619). Used only
// when the primary number is absent.
// A record whose fibre is the 2011.25 value carries `fiberMethod: 'AOAC 2011.25'`; a raw starchy
// tuber's 2011.25 value is not read at all (RAW_STARCHY_TUBER, scripts/lib/fdc.mjs).
const ALT_FIELD = { '269.3': 'sugar_g', 293: 'fiber_g', 619: 'ala_g' };

const ATWATER_SPECIFIC = '958';
const ATWATER_GENERAL = '957';
const ALCOHOL = '221';
// The raffinose-family parts summed into gos_g. Verbascose has no nutrient number, so it is keyed
// by its nutrient id (see `nbrById`).
const GOS_PARTS = ['288', '289', 'id2063'];

// SR derivation code → contract quality. Codes not listed are calculated (recipes, summed
// or by-difference values, concentration adjustments of the same food, formulations).
const ANALYTICAL = new Set(['A', 'AI', 'AR', 'AS', 'DA', 'PAK', 'RKA', 'RPA', 'JA', 'MA']);
const ESTIMATED = new Set(['Z', 'O', 'S', 'ML']);
function qualityOf(code) {
  if (!code) return undefined;
  if (ANALYTICAL.has(code)) return 'analytical';
  if (ESTIMATED.has(code) || code.startsWith('LC')) return 'estimated';
  if (code === 'T' || code.startsWith('B') || code.startsWith('CA')) return 'borrowed';
  return 'calculated';
}

const DATASETS = [
  { prefix: 'FoodData_Central_foundation_food_csv_', dataType: 'foundation_food', defaultQuality: 'analytical' },
  { prefix: 'FoodData_Central_sr_legacy_food_csv_', dataType: 'sr_legacy_food', defaultQuality: undefined },
];

const num = (s) => (s === '' || s == null ? NaN : Number(s));
const round = (v, d = 3) => Math.round(v * 10 ** d) / 10 ** d;

/** The newest unzipped folder for a dataset prefix. */
function datasetDir(root, prefix) {
  const dirs = readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name.startsWith(prefix))
    .map((e) => e.name)
    .sort();
  if (!dirs.length) throw new Error(`usda: no ${prefix}* folder in ${root}`);
  return path.join(root, dirs.at(-1));
}

/** A readable household-measure label from a food_portion row. */
function portionLabel(p, units) {
  const desc = p.portion_description?.trim();
  if (desc && desc !== 'Quantity not specified') return desc;
  const unit = units.get(p.measure_unit_id);
  const amount = num(p.amount);
  const parts = [
    Number.isFinite(amount) ? String(amount) : '',
    unit && unit !== 'undetermined' ? unit : '',
    p.modifier?.trim() ?? '',
  ].filter(Boolean);
  return parts.join(' ');
}

function readDataset(dir, ds, derivationCode, log) {
  const file = (name) => path.join(dir, `${name}.csv`);
  log(`  [usda] ${path.basename(dir)}: reading foods…`);
  const foods = readCsv(file('food')).filter((r) => r.data_type === ds.dataType);
  const wanted = new Set(foods.map((r) => r.fdc_id));
  const categories = new Map(readCsv(file('food_category')).map((r) => [r.id, r.description]));
  // A nutrient without a USDA number is keyed by its id, as `id<id>`.
  const nbrById = new Map(readCsv(file('nutrient')).map((r) => [r.id, r.nutrient_nbr || `id${r.id}`]));
  const units = new Map(readCsv(file('measure_unit')).map((r) => [r.id, r.name]));

  log(`  [usda] ${path.basename(dir)}: reading nutrient amounts for ${foods.length} foods…`);
  const values = new Map(); // fdc_id → Map<nutrient number, { amount, derivation }>
  for (const r of readCsv(file('food_nutrient'))) {
    if (!wanted.has(r.fdc_id)) continue;
    const amount = num(r.amount);
    const nbr = nbrById.get(r.nutrient_id);
    if (!nbr || !Number.isFinite(amount)) continue;
    let m = values.get(r.fdc_id);
    if (!m) values.set(r.fdc_id, (m = new Map()));
    m.set(nbr, { amount, derivation: derivationCode.get(r.derivation_id) });
  }

  const portions = new Map();
  if (existsSync(file('food_portion'))) {
    for (const p of readCsv(file('food_portion'))) {
      if (!wanted.has(p.fdc_id)) continue;
      const grams = num(p.gram_weight);
      const label = portionLabel(p, units);
      if (!(grams > 0) || !/[a-z]/i.test(label)) continue;
      if (!portions.has(p.fdc_id)) portions.set(p.fdc_id, []);
      portions.get(p.fdc_id).push({ seq: num(p.seq_num), label, grams: round(grams, 2) });
    }
  }

  return foods.map((r) => {
    const m = values.get(r.fdc_id) ?? new Map();
    const per100g = {};
    const quality = {};
    const set = (field, v) => {
      per100g[field] = round(v.amount);
      const q = qualityOf(v.derivation) ?? ds.defaultQuality;
      if (q) quality[field] = q;
    };
    for (const [nbr, field] of Object.entries(FIELD)) {
      const v = m.get(nbr);
      if (v && v.amount >= 0) set(field, v);
    }
    let fiberMethod = null;
    for (const [nbr, field] of Object.entries(ALT_FIELD)) {
      const v = m.get(nbr);
      if (nbr === FIBRE_2011_25_NUMBER && RAW_STARCHY_TUBER.test(r.description.trim())) continue;
      if (per100g[field] == null && v && v.amount >= 0) {
        set(field, v);
        if (nbr === FIBRE_2011_25_NUMBER) fiberMethod = 'AOAC 2011.25';
      }
    }
    // Undifferentiated 18:3 also counts gamma-linolenic acid (685, 18:3 n-6 c,c,c; borage,
    // evening-primrose, blackcurrant-seed and hemp oils): take it out of the ALA stand-in.
    if (!m.has('851') && m.get('619')?.amount >= 0 && m.get('685')?.amount >= 0) per100g.ala_g = round(Math.max(0, m.get('619').amount - m.get('685').amount));
    const gos = GOS_PARTS.map((k) => m.get(k)).filter((v) => v && v.amount >= 0);
    if (gos.length) {
      per100g.gos_g = round(gos.reduce((s, v) => s + v.amount, 0));
      const q = worstQuality(...gos.map((v) => qualityOf(v.derivation) ?? ds.defaultQuality));
      if (q) quality.gos_g = q;
    }
    if (per100g.energyKcal == null) {
      const atwater = m.get(ATWATER_SPECIFIC) ?? m.get(ATWATER_GENERAL);
      if (atwater) {
        per100g.energyKcal = round(atwater.amount);
        quality.energyKcal = 'calculated';
      } else if (per100g.protein_g != null && per100g.fat_g != null && per100g.carbs_g != null) {
        const alcohol = m.get(ALCOHOL)?.amount ?? 0;
        per100g.energyKcal = round(4 * per100g.protein_g + 9 * per100g.fat_g + 4 * per100g.carbs_g + 7 * alcohol);
        quality.energyKcal = 'calculated';
      }
    }
    const fdcId = Number(r.fdc_id);
    return {
      source,
      code: String(fdcId),
      fdcId,
      name: r.description.trim(),
      nameNative: null,
      group: categories.get(r.food_category_id) ?? null,
      category: categories.get(r.food_category_id) ?? null,
      kind: 'food',
      per100g,
      quality,
      energyBasis: 'table',
      ...(fiberMethod ? { fiberMethod } : {}),
      portions: (portions.get(r.fdc_id) ?? [])
        .sort((a, b) => (a.seq || 0) - (b.seq || 0))
        .map(({ label, grams }) => ({ label, grams })),
    };
  });
}

export async function readTable({ root, log = (s) => process.stderr.write(`${s}\n`) }) {
  const dirs = DATASETS.map((ds) => datasetDir(root, ds.prefix));
  // The derivation table ships with SR Legacy; its ids are shared by every FDC dataset.
  const srDir = dirs[1];
  const derivationCode = new Map(readCsv(path.join(srDir, 'food_nutrient_derivation.csv')).map((r) => [r.id, r.code]));
  const byId = new Map();
  DATASETS.forEach((ds, i) => {
    for (const f of readDataset(dirs[i], ds, derivationCode, log)) if (!byId.has(f.fdcId)) byId.set(f.fdcId, f);
  });
  return [...byId.values()];
}
