/**
 * Reader for the German nutrient database Bundeslebensmittelschlüssel (BLS) 4.0 (Max Rubner-
 * Institut, 2025), the workbook BLS_4_0_2025_DE/BLS_4_0_Daten_2025_DE.xlsx under `root`,
 * returning every food as a TableFood (scripts/lib/tables/contract.mjs).
 *
 * The workbook has one row per food: BLS Code, Lebensmittelbezeichnung (German name), Food name
 * (English name), then three columns per component — "<CODE> <name> [<unit>/100g]" (value per
 * 100 g edible portion), "<CODE> Datenherkunft" (data origin) and "<CODE> Referenz" (source).
 * Component codes and formulas are listed in BLS_4_0_Components_DE_EN.xlsx and the
 * documentation PDF. Values: a number; "TR" (Spuren, present in traces) → 0; "<LOD", "<LOQ",
 * "<LOD or <LOQ" (below the detection or quantification limit) → 0; "-" or blank (no value) →
 * omitted.
 *
 * Components → USDA definitions:
 *   - energyKj / energyKcal: ENERCJ / ENERCC, always calculated by the table with the
 *     Regulation (EU) 1169/2011 factors (protein N × 6.25 and available carbohydrate at 17 kJ,
 *     fat 37, fibre 8, alcohol 29, organic acids 13, polyols 10); energyBasis "table".
 *   - carbs_g: CHO (available carbohydrate = sugars + starch + available oligosaccharides +
 *     polyols, by weight) + FIBT (total dietary fibre), only when both are known.
 *   - fiber_g FIBT, sugar_g SUGAR (glucose + fructose + galactose + sucrose + maltose + lactose),
 *     polyol_g POLYL, water_g WATER, protein_g PROT625, fat_g FAT, cholesterol_mg CHORL.
 *   - satFat_g FASAT, monoFat_g FAMS (cis isomers), polyFat_g FAPU, ala_g F18:3CN3,
 *     epa_g F20:5CN3, dha_g F22:6CN3, fa4_0_g … fa12_0_g F4:0 … F12:0 (all g per 100 g food);
 *     the table publishes no trans-fat total.
 *   - FODMAP components: fructose_g FRUS, glucose_g GLUS, lactose_g LACS (anhydrous; the table
 *     states no hydrate), sorbitol_g SORTL, mannitol_g MANTL. BLS publishes no fructan or
 *     raffinose-family component (OLSAC is undifferentiated available oligosaccharides), so no
 *     fructan_g or gos_g.
 *   - vitA_ug VITAA (RAE = retinol + β-carotene / 12 + other provitamin-A carotenoids / 24),
 *     vitE_mg VITE (= α-tocopherol), vitC_mg VITC, sodium_mg NA, potassium_mg K, calcium_mg CA,
 *     magnesium_mg MG, iron_mg FE.
 *
 * Quality from Datenherkunft (documentation chapter 4.2):
 *   - analytical: Analyse (the MRI's own or accredited-laboratory analyses).
 *   - calculated: Rezeptberechnung (recipe calculation from ingredients with weight and nutrient
 *     changes), Formelberechnung (sum formulas and equivalents), Musterberechnung (amino-acid,
 *     fatty-acid or fibre pattern scaled to the total), Reskalierung (rescaled to a fixed value,
 *     e.g. the water content of a dried food). carbs_g is a sum, so always calculated.
 *   - borrowed: Literatur (a published value), Aggregation (several published values combined),
 *     Nährstoffdatenbank (another food composition database), Übernommener Wert (copied from a
 *     similar BLS food), Labelangabe (a product label).
 *   - estimated: Logische Null (assumed absent), Logische Annahme (assumed from a general rule,
 *     e.g. 100 g fat in an oil), Spuren (traces).
 * A value whose origin is "-" carries no quality entry.
 *
 * About 40 foods (e.g. anchovy, duck leg, pumpkin, green peas and their cooked forms) combine
 * proximates from different sources so that water + protein + fat + carbohydrate exceeds 105 g;
 * their water_g is omitted, because the table computes energy from protein, fat, carbohydrate
 * and fibre and those stay consistent with it. Where protein + fat + carbohydrate alone still
 * exceed 105 g (full-fat soya flour), carbs_g is omitted too.
 *
 * The BLS code is a letter for the main food group plus six characters (mostly digits; a few
 * codes carry a letter in the second or third place). The group letters (the workbook publishes
 * no group names; `group` is the letter's German label below) map to USDA categories, refined
 * by subgroup digit or name where a letter spans several; letters X and Y are the composite
 * dishes (Gerichte) and are kind "dish", every other letter kind "food". fdcId = 94_000_000 +
 * the code's slot from scripts/lib/tables/code-ids.mjs, kept in scripts/lib/tables/ids/bls.json (first assigned as the FNV-1a hash of the code modulo
 * 1,000,000, unique by probing), since letter + six characters does not fit the band by
 * arithmetic. name = Food name, nameNative = Lebensmittelbezeichnung.
 */
import path from 'node:path';
import XLSX from 'xlsx';
import { SOURCES } from './contract.mjs';
import { codeIds } from './code-ids.mjs';

const FILE = 'BLS_4_0_2025_DE/BLS_4_0_Daten_2025_DE.xlsx';

const FIELDS = {
  ENERCJ: 'energyKj', ENERCC: 'energyKcal', WATER: 'water_g', PROT625: 'protein_g', FAT: 'fat_g',
  FIBT: 'fiber_g', SUGAR: 'sugar_g', POLYL: 'polyol_g', FASAT: 'satFat_g', FAMS: 'monoFat_g',
  FAPU: 'polyFat_g', 'F18:3CN3': 'ala_g', 'F20:5CN3': 'epa_g', 'F22:6CN3': 'dha_g',
  'F4:0': 'fa4_0_g', 'F6:0': 'fa6_0_g', 'F8:0': 'fa8_0_g', 'F10:0': 'fa10_0_g', 'F12:0': 'fa12_0_g',
  CHORL: 'cholesterol_mg', NA: 'sodium_mg', K: 'potassium_mg', CA: 'calcium_mg', MG: 'magnesium_mg',
  FE: 'iron_mg', VITAA: 'vitA_ug', VITE: 'vitE_mg', VITC: 'vitC_mg',
  FRUS: 'fructose_g', GLUS: 'glucose_g', LACS: 'lactose_g', SORTL: 'sorbitol_g', MANTL: 'mannitol_g',
};

const ORIGIN = {
  Analyse: 'analytical',
  Rezeptberechnung: 'calculated', Formelberechnung: 'calculated', Musterberechnung: 'calculated', Reskalierung: 'calculated',
  Literatur: 'borrowed', Aggregation: 'borrowed', 'Nährstoffdatenbank': 'borrowed', 'Übernommener Wert': 'borrowed', Labelangabe: 'borrowed',
  'Logische Null': 'estimated', 'Logische Annahme': 'estimated', Spuren: 'estimated',
};

const GROUPS = {
  B: 'Brot und Kleingebäck', C: 'Getreide und Getreideprodukte', D: 'Backwaren, Kuchen und Knabberartikel',
  E: 'Eier und Teigwaren', F: 'Obst und Obstprodukte', G: 'Gemüse und Gemüseprodukte',
  H: 'Hülsenfrüchte, Nüsse, Ölsamen und Sojaprodukte', K: 'Kartoffeln, Stärke und Pilze',
  M: 'Milch und Milchprodukte', N: 'Alkoholfreie Getränke', P: 'Alkoholische Getränke', Q: 'Fette und Öle',
  R: 'Würzmittel, Gewürze, Backzutaten und Saucen', S: 'Süßwaren und Speiseeis', T: 'Fische und Meeresfrüchte',
  U: 'Fleisch', V: 'Wild, Geflügel, Kaninchen und Innereien', W: 'Wurstwaren und Fleischerzeugnisse',
  X: 'Gerichte: Salate, Saucen, Suppen, Beilagen', Y: 'Gerichte: Fleisch, Fisch, Eier und Süßspeisen',
};

const POULTRY = /^(Hähnchen|Huhn|Hühner|Suppenhuhn|Pute|Truthahn|Ente|Wildente|Gans|Geflügel|Wachtel|Taube|Fasan|Rebhuhn|Perlhuhn|Strauß)/;

/** Closest USDA category from the code's letter, subgroup digit and German name. */
function category(code, de) {
  const [letter, sub] = code;
  switch (letter) {
    case 'B': case 'D': return 'Baked Products';
    case 'C': return /flakes|müsli|cerealien|crisp|pops/i.test(de) ? 'Breakfast Cereals' : 'Cereal Grains and Pasta';
    case 'E': return sub === '1' ? 'Dairy and Egg Products' : 'Cereal Grains and Pasta';
    case 'F': return 'Fruits and Fruit Juices';
    case 'G': return 'Vegetables and Vegetable Products';
    case 'H': return '1234'.includes(sub) ? 'Nut and Seed Products' : sub === '5' ? 'Vegetables and Vegetable Products' : 'Legumes and Legume Products';
    case 'K': return 'Vegetables and Vegetable Products';
    case 'M': return 'Dairy and Egg Products';
    case 'N': case 'P': return 'Beverages';
    case 'Q': return 'Fats and Oils';
    case 'R': return sub === '3' ? 'Sweets' : '89'.includes(sub) ? 'Soups, Sauces, and Gravies' : 'Spices and Herbs';
    case 'S': return 'Sweets';
    case 'T': return 'Finfish and Shellfish Products';
    case 'U': case 'V':
      if (letter === 'U' && sub === '9') return 'Soups, Sauces, and Gravies';
      if (POULTRY.test(de)) return 'Poultry Products';
      if (/^Rind/.test(de)) return 'Beef Products';
      if (/^Schwein/.test(de)) return 'Pork Products';
      return 'Lamb, Veal, and Game Products';
    case 'W': return 'Sausages and Luncheon Meats';
    case 'X': return '34'.includes(sub) ? 'Soups, Sauces, and Gravies' : 'Meals, Entrees, and Side Dishes';
    case 'Y': return 'Meals, Entrees, and Side Dishes';
    default: return null;
  }
}

/** A BLS value cell → number, 0 for traces and below-limit values, null when absent. */
function value(x) {
  if (typeof x === 'number') return Number.isFinite(x) ? x : null;
  const s = String(x ?? '').trim();
  if (s === 'TR' || /^<LO[DQ]/.test(s)) return 0;
  return null;
}

export async function readTable({ root }) {
  const wb = XLSX.readFile(path.join(root, FILE));
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: null, blankrows: false });
  const head = rows.shift();
  const col = {};
  head.forEach((h, i) => {
    const m = /^(\S+) .*\[[^\]]+\/100g\]$/.exec(String(h ?? ''));
    if (m && head[i + 1] === `${m[1]} Datenherkunft`) col[m[1]] = i;
  });
  for (const code of [...Object.keys(FIELDS), 'CHO']) if (col[code] == null) throw new Error(`BLS column ${code} not found`);

  const { source, band } = SOURCES.bls;
  const data = rows.filter((r) => r[0]);
  const ids = codeIds('bls', data.map((r) => String(r[0]).trim()), band);
  return data.map((r) => {
    const code = String(r[0]).trim();
    const nameNative = String(r[1] ?? '').trim() || null;
    const per100g = {};
    const quality = {};
    for (const [component, field] of Object.entries(FIELDS)) {
      const v = value(r[col[component]]);
      if (v == null) continue;
      per100g[field] = v;
      const q = ORIGIN[r[col[component] + 1]];
      if (q) quality[field] = q;
    }
    const cho = value(r[col.CHO]);
    if (cho != null && per100g.fiber_g != null) {
      per100g.carbs_g = Math.round((cho + per100g.fiber_g) * 1e6) / 1e6;
      quality.carbs_g = 'calculated';
    }
    const solids = () => ['water_g', 'protein_g', 'fat_g', 'carbs_g'].reduce((sum, k) => sum + (per100g[k] ?? 0), 0);
    for (const field of ['water_g', 'carbs_g']) {
      if (solids() <= 105) break;
      delete per100g[field];
      delete quality[field];
    }
    return {
      source,
      code,
      fdcId: ids.get(code),
      name: String(r[2] ?? '').replace(/\s+/g, ' ').trim() || null,
      nameNative,
      group: GROUPS[code[0]] ?? null,
      category: category(code, nameNative ?? ''),
      kind: code[0] === 'X' || code[0] === 'Y' ? 'dish' : 'food',
      per100g,
      quality,
      energyBasis: 'table',
      portions: [],
    };
  });
}
