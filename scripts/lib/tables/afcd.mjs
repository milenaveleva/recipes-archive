/**
 * Reader for the FSANZ Australian Food Composition Database, Release 3 (AFCD R3), the
 * workbooks in scripts/data-raw/tables/afcd/: Food Details (derivation, sampling details),
 * Nutrient profiles (per 100 g sheet), Food group information (sub-major group names) and
 * Recipes (the foods computed from ingredients). Returns every AFCD food as a TableFood
 * (scripts/lib/tables/contract.mjs); names are AFCD's English names (nameNative null). Blank
 * cells are unknown and omitted.
 *
 * Definitions, aligned with USDA's (the conversions of scripts/lib/afcd.mjs):
 *   - AFCD's energy and available carbohydrate use FSANZ factors and definitions (raffinose and
 *     stachyose counted as available), so neither is read. From the components, as weights:
 *     available carbohydrate = total sugars + starch + dextrin + glycogen + maltodextrin;
 *     polyol_g = sorbitol + mannitol + xylitol + erythritol + maltitol + glycerol; carbs_g (total
 *     carbohydrate by difference) = available carbohydrate + the oligosaccharides AOAC fibre
 *     misses (raffinose, stachyose, inulin, undifferentiated oligosaccharides, polydextrose) +
 *     polyols + total dietary fibre. Energy uses the Regulation (EU) 1169/2011 factors
 *     (`euEnergy`, energyBasis "EU-1169"), the oligosaccharides scored as fibre and organic
 *     acids included; a food without sugars, starch, protein or fat gets no carbs_g or energy;
 *   - vitA_ug: µg RAE = retinol + β-carotene equivalents / 12 (AFCD's equivalents are
 *     β-carotene + α-carotene/2 + cryptoxanthin/2); vitE_mg: α-tocopherol;
 *   - fatty-acid class totals, C4–C12 and ALA (C18:3w3) per 100 g food; EPA (C20:5w3), DHA
 *     (C22:6w3) and trans fatty acids (AFCD's imputed total) from mg to g;
 *   - betaCryptoxanthin_ug, luteinZeaxanthin_ug, lycopene_ug: AFCD's cryptoxanthin, lutein and
 *     lycopene;
 *   - FODMAP components: fructose_g, glucose_g, lactose_g (anhydrous; AFCD states no hydrate),
 *     sorbitol_g and mannitol_g as published; fructan_g = Inulin (AFCD's only fructan column);
 *     gos_g = Raffinose + Stachyose (the raffinose-family parts AFCD publishes; it has no
 *     verbascose), when at least one is published. The undifferentiated Oligosaccharides column
 *     is not a GOS value and feeds neither.
 *
 * Provenance: each food has one Derivation (Analysed → "analytical", Recipe → "calculated",
 * Borrowed → "borrowed", Imputed / Estimated / Label Data → "estimated"), and its Sampling
 * Details name the components sourced differently. Each sentence that scripts/lib/afcd.mjs
 * `nonAnalysedFields` reads as disowning components sets those fields to the sentence's
 * quality (borrowed or taken from another table/database → "borrowed"; calculated or recipe →
 * "calculated"; imputed, estimated, adjusted, assumed or label → "estimated"); a sentence that
 * disowns the bulk of the food ("The majority of nutrient data were borrowed …") sets the
 * food's default instead. Trans fatty acids are always at best "estimated" (imputed by AFCD);
 * fructose_g, glucose_g and lactose_g share the quality of sugar_g; gos_g takes the default;
 * carbs_g takes the worst of the sugars, fibre and default qualities; energy computed here is
 * "calculated".
 *
 * kind: "dish" for foods in the Recipes workbook and the mixed-dish groups (a food derived by
 * Recipe alone is often a plain frozen or canned fruit or vegetable, so it stays "food")
 * (187, 189); else "food". group: the 3-digit AUSNUT sub-major group as AFCD names it
 * ("121 - Flours and other cereal grains and starches"); category from
 * scripts/national/afcd.json (`groups` by sub-major code, `foods` overrides by Public Food
 * Key), with the groups it leaves without a USDA category filled below. fdcId = 84 000 000 +
 * the digits of the Public Food Key (F002258 → 84 002 258).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import XLSX from 'xlsx';
import { euEnergy } from '../eu-energy.mjs';
import { nonAnalysedFields } from '../afcd.mjs';
import { SOURCES } from './contract.mjs';
import { meatCategory, worstQuality, round6, boundSolids } from './shared.mjs';

const REVIEW = fileURLToPath(new URL('../../national/afcd.json', import.meta.url));
const FILE = (root, part) => `${root}AFCD Release 3 - ${part}.xlsx`;

// Normalised Nutrient profiles header → [field, scale to the field's unit].
const COLUMNS = {
  'Moisture (water) (g)': ['water_g', 1], 'Protein (g)': ['protein_g', 1], 'Fat, total (g)': ['fat_g', 1],
  'Total dietary fibre (g)': ['fiber_g', 1], 'Total sugars (g)': ['sugar_g', 1],
  'Total saturated fatty acids, equated (g)': ['satFat_g', 1], 'Total monounsaturated fatty acids, equated (g)': ['monoFat_g', 1],
  'Total polyunsaturated fatty acids, equated (g)': ['polyFat_g', 1], 'Total trans fatty acids, imputed (mg)': ['transFat_g', 0.001],
  'C20:5w3 (mg)': ['epa_g', 0.001], 'C22:6w3 (mg)': ['dha_g', 0.001], 'C18:3w3 (g)': ['ala_g', 1],
  'C4 (g)': ['fa4_0_g', 1], 'C6 (g)': ['fa6_0_g', 1], 'C8 (g)': ['fa8_0_g', 1], 'C10 (g)': ['fa10_0_g', 1], 'C12 (g)': ['fa12_0_g', 1],
  'Cholesterol (mg)': ['cholesterol_mg', 1], 'Sodium (Na) (mg)': ['sodium_mg', 1], 'Potassium (K) (mg)': ['potassium_mg', 1],
  'Calcium (Ca) (mg)': ['calcium_mg', 1], 'Magnesium (Mg) (mg)': ['magnesium_mg', 1], 'Iron (Fe) (mg)': ['iron_mg', 1],
  'Vitamin C (mg)': ['vitC_mg', 1], 'Alpha tocopherol (mg)': ['vitE_mg', 1],
  'Cryptoxanthin (ug)': ['betaCryptoxanthin_ug', 1], 'Lutein (ug)': ['luteinZeaxanthin_ug', 1], 'Lycopene (ug)': ['lycopene_ug', 1],
  'Fructose (g)': ['fructose_g', 1], 'Glucose (g)': ['glucose_g', 1], 'Lactose (g)': ['lactose_g', 1],
  'Sorbitol (g)': ['sorbitol_g', 1], 'Mannitol (g)': ['mannitol_g', 1], 'Inulin (g)': ['fructan_g', 1],
};
const RETINOL = 'Retinol (preformed vitamin A) (ug)';
const BCE = 'Beta-carotene equivalents (provitamin A) (ug)';
const ALCOHOL = 'Alcohol (g)';
const STARCH = 'Starch (g)';
const GLUCANS = ['Dextrin (g)', 'Glycogen (g)', 'Maltodextrin (g)'];
const OLIGOS = ['Raffinose (g)', 'Stachyose (g)', 'Inulin (g)', 'Oligosaccharides (g)', 'Polydextrose (g)'];
const GOS = ['Raffinose (g)', 'Stachyose (g)'];
const POLYOLS = ['Sorbitol (g)', 'Mannitol (g)', 'Xylitol (g)', 'Erythritol (g)', 'Maltitol (g)', 'Glycerol (g)'];
const ORGANIC_ACIDS = ['Acetic', 'Citric', 'Fumaric', 'Lactic', 'Malic', 'Oxalic', 'Propionic', 'Quinic', 'Shikimic', 'Succinic', 'Tartaric'].map((a) => `${a} acid (g)`);

const DERIVATION = { Analysed: 'analytical', Recipe: 'calculated', Borrowed: 'borrowed', Imputed: 'estimated', Estimated: 'estimated', 'Label Data': 'estimated' };
// Fields `nonAnalysedFields` names → the further TableFood fields the same wording covers.
const ALSO = {
  satFat_g: ['ala_g', 'fa4_0_g', 'fa6_0_g', 'fa8_0_g', 'fa10_0_g', 'fa12_0_g'],
  vitA_ug: ['betaCryptoxanthin_ug', 'luteinZeaxanthin_ug', 'lycopene_ug'],
  sugar_g: ['fructose_g', 'glucose_g', 'lactose_g'],
};
// USDA categories for the review groups that carry none (181 and 184 go by name first).
const FILL = {
  181: 'Beef Products', 182: 'Lamb, Veal, and Game Products', 183: 'Poultry Products', 184: null,
  185: 'Sausages and Luncheon Meats', 186: 'Sausages and Luncheon Meats', 187: 'Meals, Entrees, and Side Dishes',
  189: 'Meals, Entrees, and Side Dishes', 261: 'Snacks', 262: 'Snacks', 263: 'Snacks', 264: 'Snacks',
  321: 'Dairy and Egg Products', 331: 'Lamb, Veal, and Game Products',
};
const MIXED_DISHES = new Set(['187', '189']);

const norm = (h) => String(h).replace(/\s+/g, ' ').trim();
const num = (x) => (typeof x === 'number' ? x : null);

/** The quality a sampling-details sentence gives the components it disowns. */
function sentenceQuality(s) {
  if (/borrowed|\b(taken|sourced|derived) from\b.*\b(USDA|database|table|NUTTAB|composition)\b/i.test(s)) return 'borrowed';
  if (/\bcalculated\b|\brecipe\b/i.test(s)) return 'calculated';
  return 'estimated';
}

/** { default, fields: Map<field, quality> } from a food's derivation and sampling details. */
function provenance(derivation, sampling) {
  let def = DERIVATION[derivation] ?? 'estimated';
  const fields = new Map();
  for (const sentence of String(sampling ?? '').split(/(?<=\.)\s+|\r?\n+|;\s*/)) {
    const named = nonAnalysedFields(sentence);
    if (named && !named.size) continue;
    const q = sentenceQuality(sentence);
    if (named === null) { def = worstQuality(def, q); continue; }
    for (const f of named) for (const g of [f, ...(ALSO[f] ?? [])]) fields.set(g, worstQuality(fields.get(g), q));
  }
  return { def, fields };
}

/** "111 - Tea " lines of the Food group information sheet → Map<"111", "111 - Tea">. */
function groupNames(root) {
  const rows = XLSX.utils.sheet_to_json(XLSX.readFile(FILE(root, 'Food group information')).Sheets['Food group information'], { header: 1, defval: '' });
  const out = new Map();
  for (const r of rows) {
    const m = /^(\d{3})\s*-\s*(.+)$/.exec(String(r[2]).trim());
    if (m) out.set(m[1], `${m[1]} - ${m[2].trim()}`);
  }
  return out;
}

export async function readTable({ root }) {
  const { band, source } = SOURCES.afcd;
  const review = JSON.parse(readFileSync(REVIEW, 'utf8'));
  const details = new Map(XLSX.utils.sheet_to_json(XLSX.readFile(FILE(root, 'Food Details')).Sheets['Food details'], { range: 2, defval: '' }).map((d) => [d['Public Food Key'], d]));
  const recipes = new Set(XLSX.utils.sheet_to_json(XLSX.readFile(FILE(root, 'Recipes')).Sheets['AFCD - Release 3'], { range: 2, defval: '' }).map((r) => r['Public Food Key']));
  const groups = groupNames(root);
  const rows = XLSX.utils.sheet_to_json(XLSX.readFile(FILE(root, 'Nutrient profiles')).Sheets['All solids & liquids per 100 g'], { header: 1, defval: '' });
  const header = rows[2].map(norm);
  const col = (h) => {
    const i = header.indexOf(h);
    if (i < 0) throw new Error(`AFCD column "${h}" missing`);
    return i;
  };
  const cols = Object.entries(COLUMNS).map(([h, [field, k]]) => [col(h), field, k]);
  for (const h of [RETINOL, BCE, ALCOHOL, STARCH, ...GLUCANS, ...OLIGOS, ...POLYOLS, ...ORGANIC_ACIDS]) col(h);

  const out = [];
  const ids = new Set();
  for (const r of rows.slice(3)) {
    const code = String(r[0]).trim();
    if (!code) continue;
    const d = details.get(code) ?? {};
    const derivation = String(d.Derivation ?? r[2]);
    const classification = String(d.Classification ?? r[1]);
    const sub = classification.slice(0, 3);
    const at = (h) => num(r[col(h)]);
    const sum = (hs) => {
      const v = hs.map(at).filter((x) => x != null);
      return v.length ? v.reduce((a, b) => a + b, 0) : null;
    };
    const { def, fields } = provenance(derivation, d['Sampling Details']);
    const qOf = (f) => worstQuality(def, fields.get(f));

    const per100g = {};
    const quality = {};
    for (const [i, field, k] of cols) {
      if (num(r[i]) == null) continue;
      per100g[field] = round6(r[i] * k);
      quality[field] = qOf(field);
    }
    if (quality.transFat_g) quality.transFat_g = worstQuality(quality.transFat_g, 'estimated');
    if (at(RETINOL) != null && at(BCE) != null) {
      per100g.vitA_ug = round6(at(RETINOL) + at(BCE) / 12);
      quality.vitA_ug = qOf('vitA_ug');
    }
    const polyol = sum(POLYOLS);
    if (polyol != null) {
      per100g.polyol_g = round6(polyol);
      quality.polyol_g = def;
    }
    const gos = sum(GOS);
    if (gos != null) {
      per100g.gos_g = round6(gos);
      quality.gos_g = def;
    }
    const sugars = at('Total sugars (g)'), starch = at(STARCH);
    let energyComputed = false;
    if (sugars != null && starch != null && per100g.protein_g != null && per100g.fat_g != null) {
      const availableCarb = sugars + starch + (sum(GLUCANS) ?? 0);
      const oligos = sum(OLIGOS) ?? 0;
      per100g.carbs_g = round6(availableCarb + oligos + (per100g.polyol_g ?? 0) + (per100g.fiber_g ?? 0));
      quality.carbs_g = worstQuality(def, quality.sugar_g, quality.fiber_g);
      const e = euEnergy({
        protein_g: per100g.protein_g, fat_g: per100g.fat_g, availableCarb_g: availableCarb, fiber_g: (per100g.fiber_g ?? 0) + oligos,
        polyol_g: per100g.polyol_g, alcohol_g: at(ALCOHOL), organicAcids_g: sum(ORGANIC_ACIDS) ?? 0,
      });
      Object.assign(per100g, e);
      quality.energyKcal = quality.energyKj = 'calculated';
      energyComputed = true;
    }
    boundSolids(per100g, quality, { energyComputed });

    const fdcId = band + Number(code.replace(/\D/g, ''));
    if (ids.has(fdcId)) throw new Error(`AFCD fdcId collision ${fdcId} (${code})`);
    ids.add(fdcId);
    const nameEn = norm(d['Food Name'] ?? r[3]);
    let category = review.foods[code]?.category ?? review.groups[sub]?.category ?? null;
    if (!category && (sub === '181' || sub === '184')) category = meatCategory(nameEn);
    if (!category) category = FILL[sub] ?? null;
    out.push({
      source, code, fdcId, name: nameEn || null, nameNative: null, group: groups.get(sub) ?? sub, category,
      kind: recipes.has(code) || MIXED_DISHES.has(sub) ? 'dish' : 'food',
      per100g, quality, energyBasis: 'EU-1169', portions: [],
    });
  }
  return out;
}
