/**
 * Reader for the UK Composition of Foods Integrated Dataset 2021 (CoFID, McCance and
 * Widdowson's The Composition of Foods; Open Government Licence), the workbook in
 * scripts/data-raw/tables/cofid/. Returns every CoFID food as a TableFood
 * (scripts/lib/tables/contract.mjs); names are CoFID's English names (nameNative null).
 *
 * Values: "Tr" → 0; "N" (present, no reliable figure) and blank → unknown, omitted.
 *
 * Definitions, aligned with USDA's (the conversions of scripts/lib/cofid.mjs):
 *   - sugar_g: sugars by weight = glucose + fructose + galactose + (sucrose + maltose +
 *     lactose) / 1.05 when every sugar is known, else the known sugars by weight plus the rest
 *     of CoFID's total sugars (monosaccharide equivalents) / 1.025;
 *   - carbs_g: available carbohydrate by weight (sugars by weight + (CoFID carbohydrate − total
 *     sugars) / 1.10, the non-sugar part read as glucose polymers; without a carbohydrate
 *     figure, (starch + oligosaccharides) / 1.10; without total sugars, carbohydrate / 1.10)
 *     + AOAC total dietary fibre (never the Englyst NSP column);
 *   - energy: CoFID's own kcal/kJ use UK factors on monosaccharide equivalents, so energy is
 *     computed from the components with the Regulation (EU) 1169/2011 factors (`euEnergy`,
 *     energyBasis "EU-1169");
 *   - vitA_ug: µg RAE = retinol + β-carotene equivalents / 12 (CoFID's carotene column is
 *     β-carotene + α-carotene/2 + cryptoxanthins/2, so /12 gives the RAE carotenoid term);
 *     vitE_mg: α-tocopherol (sheet 1.6), not CoFID's α-tocopherol-equivalent total;
 *   - fatty-acid classes, trans, C4:0–C12:0, EPA (C20:5), DHA (C22:6) per 100 g food; ala_g:
 *     cis n-3 C18:3, else total C18:3 when its n-6 isomer is a known zero;
 *   - betaCryptoxanthin_ug, luteinZeaxanthin_ug, lycopene_ug: CoFID's cryptoxanthins, lutein
 *     and lycopene;
 *   - fructose_g, glucose_g: CoFID's fructose and glucose; lactose_g: CoFID's lactose
 *     (monosaccharide equivalents) / 1.05, anhydrous lactose by weight. CoFID's oligosaccharide
 *     column lumps fructans with the raffinose family, so it feeds neither fructan_g nor gos_g.
 * A food whose published water + protein + fat + carbohydrate exceeds 105 g loses carbs_g and
 * its energy, or water_g when the other three alone exceed it (`boundSolids`).
 *
 * Provenance is stated per food, not per value (the "Description" and "Main data references"
 * columns), so every published field of a food carries the same quality: "analytical" when
 * scripts/lib/cofid.mjs `isAnalysedFood` accepts it (UK analyses of that food); else
 * "calculated" for recipes and calculated foods; else "borrowed" when the description or
 * references name another table or another food ("as for 13-145"); else "estimated"
 * (literature, label or industry data, estimates). Energy computed here is "calculated".
 *
 * kind: "dish" when the description names a recipe, else "food". group: CoFID's food-group
 * code; category from scripts/national/cofid.json (`groups` by code, `foods` overrides by
 * code), with the groups it leaves without a USDA category filled below. fdcId = 83 000 000 +
 * prefix × 10 000 + item ("13-145" → 83 130 145). CoFID gives code 13-669 to two foods
 * (aubergine roasted in rapeseed oil, then watercress): watercress keeps 83 130 669 and the
 * aubergine row takes item + 9000 (83 139 669), above every published item number.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import XLSX from 'xlsx';
import { euEnergy } from '../eu-energy.mjs';
import { isAnalysedFood, cofidFdcId } from '../cofid.mjs';
import { SOURCES } from './contract.mjs';
import { meatCategory, round6, boundSolids } from './shared.mjs';

const REVIEW = fileURLToPath(new URL('../../national/cofid.json', import.meta.url));

// Sheet → { CoFID column code (row 2) → TableFood field }.
const FIELDS = {
  '1.3 Proximates': {
    WATER: 'water_g', PROT: 'protein_g', FAT: 'fat_g', AOACFIB: 'fiber_g', SATFOD: 'satFat_g', MONOFOD: 'monoFat_g',
    POLYFOD: 'polyFat_g', FODTRANS: 'transFat_g', CHOL: 'cholesterol_mg',
  },
  '1.4 Inorganics': { NA: 'sodium_mg', K: 'potassium_mg', CA: 'calcium_mg', MG: 'magnesium_mg', FE: 'iron_mg' },
  '1.5 Vitamins': { VITC: 'vitC_mg' },
  '1.6 Vitamin Fractions': { ATOPH: 'vitE_mg', CRYPT: 'betaCryptoxanthin_ug', LUT: 'luteinZeaxanthin_ug', LYCO: 'lycopene_ug' },
  '1.8 (SFA per 100gFood)': { 'FOD4:0': 'fa4_0_g', 'FOD6:0': 'fa6_0_g', 'FOD8:0': 'fa8_0_g', 'FOD10:0': 'fa10_0_g', 'FOD12:0': 'fa12_0_g' },
  '1.12 (PUFA per 100gFood)': { 'FOD20:5': 'epa_g', 'FOD22:6': 'dha_g' },
};
// Columns read for the derived fields.
const EXTRA = {
  '1.3 Proximates': ['TOTSUG', 'GLUC', 'FRUCT', 'GALACT', 'SUCR', 'MALT', 'LACT', 'CHO', 'STAR', 'OLIGO', 'ALCO'],
  '1.5 Vitamins': ['RET', 'CAREQU'],
  '1.12 (PUFA per 100gFood)': ['FOD18:3', 'FOD18:3cn3', 'FOD18:3cn6'],
};

// USDA categories for the review groups that carry none (meat groups go by name first).
const FILL = {
  AB: 'Meals, Entrees, and Side Dishes', AE: 'Meals, Entrees, and Side Dishes', BV: 'Meals, Entrees, and Side Dishes',
  CD: 'Meals, Entrees, and Side Dishes', CDE: 'Meals, Entrees, and Side Dishes', CDH: 'Sweets', DR: 'Meals, Entrees, and Side Dishes',
  MAA: 'Pork Products', MAC: 'Beef Products', MAE: 'Lamb, Veal, and Game Products', MAG: 'Pork Products',
  MAI: 'Lamb, Veal, and Game Products', MCA: 'Poultry Products', MCC: 'Poultry Products', MCE: 'Poultry Products',
  MCG: 'Poultry Products', MCI: 'Poultry Products', MCK: 'Poultry Products', MCM: 'Poultry Products', MCO: 'Poultry Products',
  MEA: 'Lamb, Veal, and Game Products', MEC: 'Lamb, Veal, and Game Products', MEE: 'Lamb, Veal, and Game Products',
  MI: 'Sausages and Luncheon Meats', MIG: 'Meals, Entrees, and Side Dishes', MR: 'Meals, Entrees, and Side Dishes',
  SN: 'Snacks', SNA: 'Snacks', SNC: 'Snacks',
};
const BY_NAME = new Set(['MBG', 'MG']); // burgers and offal: species from the name

const TABLE_REF = /USDA|\bSR\s?\d|Haytowitz|Marsh\b|Wu Leung|Souci|Holland|Agriculture Handbook|food composition table|as for\b|\bas \d+-\d+/i;
const CALCULATED = /recipe|calculat/i;

/** Parse a CoFID cell: number, "Tr" → 0, "N"/blank → null. */
function cv(x) {
  if (typeof x === 'number') return x;
  const s = String(x ?? '').trim();
  if (s === '' || s === 'N') return null;
  if (s === 'Tr') return 0;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Every CoFID row in sheet order: { code, nameEn, desc, group, refs, v: column code → value }. */
function readRows(file) {
  const wb = XLSX.readFile(file, { sheets: Object.keys(FIELDS) });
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
      const rec = out[i] ?? (out[i] = { code, nameEn: String(r[1]).replace(/\s+/g, ' ').trim(), desc: String(r[2]), group: String(r[3]).trim(), refs: String(r[5]), v: {} });
      if (rec.code !== code) throw new Error(`CoFID ${sheet}: row ${i} is ${code}, expected ${rec.code}`);
      codes.forEach((c, j) => { if (wanted.has(c)) rec.v[c] = cv(r[j]); });
      i++;
    }
    if (i !== out.length) throw new Error(`CoFID ${sheet}: ${i} rows, expected ${out.length}`);
  }
  return out;
}

/** Sugars by weight from CoFID's monosaccharide-equivalent cells, or null without a total. */
function sugarsByWeight(v) {
  const mono = ['GLUC', 'FRUCT', 'GALACT'].map((c) => v[c]);
  const di = ['SUCR', 'MALT', 'LACT'].map((c) => v[c]);
  const sum = (a) => a.reduce((s, x) => s + (x ?? 0), 0);
  if ([...mono, ...di].every((x) => x != null)) return sum(mono) + sum(di) / 1.05;
  if (v.TOTSUG == null) return null;
  return sum(mono) + sum(di) / 1.05 + Math.max(0, v.TOTSUG - sum(mono) - sum(di)) / 1.025;
}

/** Available carbohydrate by weight (see the header), or null when CoFID has no figure. */
function availableCarbByWeight(v, sugars) {
  if (v.TOTSUG == null) return v.CHO == null ? null : v.CHO / 1.1;
  if (v.CHO != null) return sugars + Math.max(0, v.CHO - v.TOTSUG) / 1.1;
  if (v.STAR == null) return null;
  return sugars + (v.STAR + (v.OLIGO ?? 0)) / 1.1;
}

/** The food's provenance (see the header). */
function foodQuality(desc, refs) {
  if (isAnalysedFood(desc, refs)) return 'analytical';
  if (CALCULATED.test(desc)) return 'calculated';
  if (TABLE_REF.test(`${desc} ${refs}`)) return 'borrowed';
  return 'estimated';
}

export async function readTable({ root }) {
  const { band, source } = SOURCES.cofid;
  const file = readdirSync(root).find((f) => f.endsWith('.xlsx'));
  if (!file) throw new Error(`no CoFID workbook in ${root}`);
  const review = JSON.parse(readFileSync(REVIEW, 'utf8'));
  const rows = readRows(`${root}${file}`);
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    const { v } = row;
    const qual = foodQuality(row.desc, row.refs);
    const per100g = {};
    for (const map of Object.values(FIELDS)) for (const [c, field] of Object.entries(map)) if (v[c] != null) per100g[field] = v[c];
    const ala = v['FOD18:3cn3'] ?? (v['FOD18:3cn6'] === 0 ? v['FOD18:3'] : null);
    if (ala != null) per100g.ala_g = ala;
    if (v.RET != null && v.CAREQU != null) per100g.vitA_ug = round6(v.RET + v.CAREQU / 12);
    const sugars = sugarsByWeight(v);
    if (sugars != null) per100g.sugar_g = round6(sugars);
    if (v.FRUCT != null) per100g.fructose_g = v.FRUCT;
    if (v.GLUC != null) per100g.glucose_g = v.GLUC;
    if (v.LACT != null) per100g.lactose_g = round6(v.LACT / 1.05);
    const avail = availableCarbByWeight(v, sugars ?? 0);
    if (avail != null) per100g.carbs_g = round6(avail + (per100g.fiber_g ?? 0));
    const quality = Object.fromEntries(Object.keys(per100g).map((k) => [k, qual]));
    const e = avail == null ? null : euEnergy({ protein_g: per100g.protein_g, fat_g: per100g.fat_g, availableCarb_g: avail, fiber_g: per100g.fiber_g, alcohol_g: v.ALCO });
    if (e) {
      Object.assign(per100g, e);
      quality.energyKcal = quality.energyKj = 'calculated';
    }
    boundSolids(per100g, quality, { energyComputed: true });

    // 13-669: the first row (aubergine) takes the offset id, the watercress row the code's own.
    let fdcId = cofidFdcId(row.code);
    if (row.code === '13-669' && !/^Watercress/.test(row.nameEn)) fdcId += 9000;
    if (seen.has(fdcId)) throw new Error(`CoFID ${row.code}: fdcId ${fdcId} collides`);
    seen.add(fdcId);
    if (fdcId < band || fdcId >= band + 1_000_000) throw new Error(`CoFID ${row.code}: fdcId ${fdcId} outside its band`);

    const override = row.code === '13-669' && !/^Watercress/.test(row.nameEn) ? undefined : review.foods[row.code];
    let category = override?.category ?? review.groups[row.group]?.category ?? null;
    if (!category && BY_NAME.has(row.group)) category = meatCategory(row.nameEn, row.group === 'MBG' ? 'Meals, Entrees, and Side Dishes' : null);
    category ??= FILL[row.group] ?? null;
    out.push({
      source, code: row.code, fdcId, name: row.nameEn || null, nameNative: null, group: row.group, category,
      kind: /\brecipe\b/i.test(row.desc) ? 'dish' : 'food',
      per100g, quality, energyBasis: 'EU-1169', portions: [],
    });
  }
  return out;
}
