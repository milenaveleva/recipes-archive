/**
 * Reader for Frida, the Danish Food Composition Database (DTU Food Institute, version 6.1, May
 * 2026, CC BY 4.0): scripts/data-raw/tables/frida/FCDB_6.1_Dataset.xlsx. Returns every food as a
 * TableFood (see contract.mjs).
 *
 * Sheets read: "Food" (FoodID, Danish and English names, food group), "Data_Normalised" (one row
 * per food × parameter: ResVal per 100 g edible part, Source — a SourceID or a comma-separated
 * list of them — and SourceFood, the FoodID a value was taken from) and "Source" (SourceID →
 * EuroFIR reference type and title). Frida publishes no household measures.
 *
 * code: FoodID; fdcId = 86_000_000 + FoodID (the DK-FRIDA ids the app's food records already use).
 * name: the reviewed head-first English name from scripts/national/frida.json `foods` where it has
 * one, else Frida's English name; nameNative: the Danish name.
 * category: that review's per-food category, else its group category; meat groups (which the
 * review leaves without one) by species from the English name, the composite, snack and infant
 * groups as filled below.
 * kind: "dish" for the groups under "Ready meals, fastfood and composite foods" and for a food
 * whose protein comes from a recipe calculation (sources 1004, 1005); "food" otherwise.
 *
 * Quality per value, from its sources (the weakest when several are cited):
 *   - a value taken from another Frida food (SourceFood) → "borrowed";
 *   - EuroFIR types B (book), F (food composition table), WW (web database) and AB (abstract
 *     or compilation), and a source whose title names a food table or nutrient database unless
 *     a Danish food authority or institute published it (those tables hold Danish analyses) →
 *     "borrowed";
 *   - type E: 1003 (calculated from analytical data: energy, sums, vitamin totals), 1004 and
 *     1005 (recipe calculation) → "calculated"; 1001, 1002 (from a similar product) → "borrowed";
 *     1655 (natural zero) and the other estimates → "estimated";
 *   - types R (report), AJ (journal article), PA, P (unpublished DTU analyses, industry quality
 *     control data) → "analytical", except titles that describe an estimate or a calculation
 *     (an estimate from similar foods → "borrowed", a model or regression → "calculated", a
 *     compiler's estimate → "estimated");
 *   - L (label) and X (unknown) → "estimated".
 *
 * Conversions to USDA definitions:
 *   - energyKj / energyKcal: Frida's own energy (parameters 137, 356), computed with the
 *     Regulation (EU) 1169/2011 factors from protein (N × Jones factor), available carbohydrate,
 *     fat, fibre, alcohol, organic acids and polyols;
 *   - carbs_g = "Carbohydrate by difference" (170): dry matter − protein − fat − ash − organic
 *     acids, so it already holds dietary fibre (USDA's total carbohydrate by difference);
 *     fiber_g = "Dietary fibre" (AOAC 2011.25 for Danish data from 2018, AOAC 985.29 before);
 *   - sugar_g = "Sum sugars" (245); polyol_g = "Sum sugar alcohols" (244);
 *   - fat classes (248, 247, 251, 261), C4:0–C12:0, ALA C18:3 n-3, EPA C20:5 n-3, DHA C22:6 n-3
 *     are g per 100 g food;
 *   - vitA_ug = retinol + β-carotene / 12 (µg RAE) when both are published; Frida's own vitamin A
 *     is retinol equivalents (β-carotene / 6) and is not read; vitE_mg = α-tocopherol (276);
 *   - sodium_mg = Sodium, or "Salt labelling" (g) / 2.5 × 1000 when sodium is absent.
 *   - FODMAP components: fructose_g (146), glucose_g (149), lactose_g (179; anhydrous, the table
 *     states no hydrate), sorbitol_g (237), mannitol_g (188), as published. Frida publishes no
 *     fructan. Its "Raffinose" parameter (51 foods) is not read: its vegetable values (onion
 *     1.3 g, Jerusalem artichoke 4.9 g per 100 g) are in the fructan range, not raffinose's,
 *     and its confectionery values come from glucose syrup; nor is the AOAC 2011.25
 *     low-molecular-weight soluble fibre fraction, which holds fructo-oligosaccharides together
 *     with other non-digestible oligosaccharides.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import XLSX from 'xlsx';
import { SOURCES } from './contract.mjs';
import { boundSolids, meatCategory, round6, worstQuality } from './shared.mjs';

const { source: SOURCE, band: BAND } = SOURCES.frida;
const FILE = 'FCDB_6.1_Dataset.xlsx';
const REVIEW = fileURLToPath(new URL('../../national/frida.json', import.meta.url));

/** ParameterID → TableFood field, units as published (g, mg, µg per 100 g). */
const FIELD = {
  137: 'energyKj', 356: 'energyKcal', 268: 'water_g', 218: 'protein_g', 141: 'fat_g',
  248: 'satFat_g', 247: 'monoFat_g', 251: 'polyFat_g', 261: 'transFat_g',
  87: 'epa_g', 99: 'dha_g', 74: 'ala_g', 103: 'fa4_0_g', 104: 'fa6_0_g', 105: 'fa8_0_g', 48: 'fa10_0_g', 49: 'fa12_0_g',
  115: 'cholesterol_mg', 170: 'carbs_g', 168: 'fiber_g', 245: 'sugar_g', 244: 'polyol_g',
  201: 'sodium_mg', 165: 'potassium_mg', 108: 'calcium_mg', 184: 'magnesium_mg', 162: 'iron_mg',
  47: 'vitC_mg', 276: 'vitE_mg',
  146: 'fructose_g', 149: 'glucose_g', 179: 'lactose_g', 237: 'sorbitol_g', 188: 'mannitol_g',
};
const P = { PROTEIN: 218, RETINOL: 225, BETA_CAROTENE: 303, SALT: 327 };
const RECIPE_SOURCES = new Set([1004, 1005]);

/** Food groups under "Ready meals, fastfood and composite foods" (FoodGroupID). */
const COMPOSITE_GROUPS = new Set([32, 33, 127, 128, 130, 131, 132, 133, 179, 180]);
/** USDA categories for the review groups that carry none (meat goes by species). */
const FILL = {
  'Potato chip and snacks': 'Snacks', 'Mayonnaise-Based Salad Spreads': 'Meals, Entrees, and Side Dishes',
  'Ready meals': 'Meals, Entrees, and Side Dishes', 'Other composite foods': 'Fast Foods', Pizza: 'Fast Foods',
  'Sandwich, burger, hotdog etc.': 'Fast Foods', 'Infant food': 'Baby Foods', 'Breast milk and  infant formula': 'Baby Foods',
  'Other aquatic animal products': 'Lamb, Veal, and Game Products', 'Marine mammals': 'Lamb, Veal, and Game Products',
  Chicken: 'Poultry Products', Turkey: 'Poultry Products', 'Duck and goose': 'Poultry Products', 'Game birds': 'Poultry Products',
  'Cold cuts': 'Sausages and Luncheon Meats', 'Boiled, smoked, cured or dried meat': 'Sausages and Luncheon Meats',
};
const MEAT_FALLBACK = { Beef: 'Beef Products', Veal: 'Lamb, Veal, and Game Products', Pork: 'Pork Products', 'Sheep and lamb': 'Lamb, Veal, and Game Products', Game: 'Lamb, Veal, and Game Products' };

const TABLE_TITLE = /\btables?\b|database|databank|nutrient data|composition of foods|foodfiles|fooddata/i;
// Danish food authorities and institutes: their own tables hold Danish analyses.
const DANISH_PUBLISHER = /levnedsmiddel|fødevare|statens|danmarks|danish|dtu|sundhed|veterinær|hygiejnisk|husholdningsråd/i;
const TYPE_QUALITY = {
  B: 'borrowed', F: 'borrowed', WW: 'borrowed', AB: 'borrowed', L: 'estimated', X: 'estimated',
  R: 'analytical', AJ: 'analytical', PA: 'analytical', P: 'analytical',
};
const E_QUALITY = { 1001: 'borrowed', 1002: 'borrowed', 1003: 'calculated', 1004: 'calculated', 1005: 'calculated' };

/** The provenance of one Frida source (see the header). */
export function sourceQuality(id, type, title, publisher) {
  if (type === 'E') return E_QUALITY[id] ?? 'estimated';
  const t = String(title ?? '');
  if (TABLE_TITLE.test(t) && !DANISH_PUBLISHER.test(String(publisher ?? ''))) return 'borrowed';
  if (type === 'P' || type === 'R' || type === 'AJ' || type === 'PA') {
    if (/estimated from similar|from similar data|similar foods/i.test(t)) return 'borrowed';
    if (/compilers? estimation/i.test(t)) return 'estimated';
    if (/\b(estimat|calculat|model|regression|empirical correlations)/i.test(t)) return 'calculated';
  }
  return TYPE_QUALITY[type] ?? 'estimated';
}

const ids = (s) => String(s).split(',').map((x) => Number(x.trim())).filter(Number.isFinite);
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').replace(/\s+,/g, ',').replace(/\.$/, '').trim();

export async function readTable({ root }) {
  const review = JSON.parse(readFileSync(REVIEW, 'utf8'));
  const wb = XLSX.readFile(join(root, FILE), { sheets: ['Food', 'Source', 'Data_Normalised'] });
  const sheet = (name) => XLSX.utils.sheet_to_json(wb.Sheets[name]);
  const srcQuality = new Map(sheet('Source').map((s) => [s.SourceID, sourceQuality(s.SourceID, s.EurofirRefType, s.TitleEnglish, s.Publisher)]));

  /** FoodID → Map<ParameterID, { v, q, src }> */
  const values = new Map();
  for (const r of sheet('Data_Normalised')) {
    if (typeof r.ResVal !== 'number' || !Number.isFinite(r.ResVal)) continue;
    const src = r.Source === 'NULL' ? [] : ids(r.Source);
    const q = r.SourceFood !== 'NULL' && r.SourceFood != null ? 'borrowed' : worstQuality(...src.map((id) => srcQuality.get(id) ?? 'estimated'));
    const m = values.get(r.FoodID) ?? values.set(r.FoodID, new Map()).get(r.FoodID);
    m.set(r.ParameterID, { v: r.ResVal, q, src });
  }

  const out = [];
  for (const f of sheet('Food')) {
    const vals = values.get(f.FoodID) ?? new Map();
    const get = (pid) => vals.get(pid) ?? null;
    const per100g = {};
    const quality = {};
    const set = (field, v, q) => {
      if (v == null || !Number.isFinite(v)) return;
      per100g[field] = round6(Math.max(0, v));
      if (q) quality[field] = q;
    };
    for (const [pid, field] of Object.entries(FIELD)) {
      const x = get(Number(pid));
      if (x) set(field, x.v, x.q);
    }
    const salt = get(P.SALT);
    if (per100g.sodium_mg == null && salt) set('sodium_mg', (salt.v / 2.5) * 1000, salt.q);
    const ret = get(P.RETINOL);
    const bc = get(P.BETA_CAROTENE);
    if (ret && bc) set('vitA_ug', ret.v + bc.v / 12, worstQuality(ret.q, bc.q));
    boundSolids(per100g, quality);

    const code = String(f.FoodID);
    const over = review.foods[code] ?? {};
    const nameEn = over.name ?? (clean(f.FoodName) || null);
    let category = over.category ?? review.groups[f.FoodGroup]?.category ?? FILL[f.FoodGroup] ?? null;
    if (!category && MEAT_FALLBACK[f.FoodGroup]) category = meatCategory(nameEn, MEAT_FALLBACK[f.FoodGroup]);
    if (!category && /meat|offal/i.test(f.FoodGroup)) category = meatCategory(nameEn, 'Sausages and Luncheon Meats');
    const recipeProtein = (get(P.PROTEIN)?.src ?? []).some((id) => RECIPE_SOURCES.has(id));
    out.push({
      source: SOURCE,
      code,
      fdcId: BAND + f.FoodID,
      name: nameEn,
      nameNative: clean(f['FødevareNavn']) || null,
      group: clean(f.FoodGroup),
      category,
      kind: COMPOSITE_GROUPS.has(f.FoodGroupID) || recipeProtein ? 'dish' : 'food',
      per100g,
      quality,
      energyBasis: 'table',
      portions: [],
    });
  }
  out.sort((a, b) => a.fdcId - b.fdcId);
  return out;
}
