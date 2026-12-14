/**
 * Reader for the Portuguese food composition table (Tabela da Composição de Alimentos, TCA; INSA
 * Base de Dados da Composição de Alimentos v 7.1, 2026): scripts/data-raw/tables/tca/insa_tca.xlsx.
 * Returns every food as a TableFood (see contract.mjs).
 *
 * Sheet read: the first ("INSA - BDCA_v 7.1 - 2026"): two header rows, then one row per food —
 * code, Portuguese name, the FoodEx2 levels 1–3 group, and 48 components per 100 g edible part
 * (alcoholic drinks per 100 ml). A blank cell is unknown and omitted. The table publishes no
 * per-value provenance, so `quality` is empty, and no household measures.
 *
 * code: the table's food code (3 to 10 digits); fdcId = 95_000_000 + the code's slot from
 * code-ids.mjs, kept in ids/tca.json, since the longest codes do not fit the band by arithmetic.
 * name: the hand-written English name from names/tca.json (the table is Portuguese only; the
 * foods named with less certainty are listed in names/tca-uncertain.json); the composite dishes
 * and the meat group, which the filter drops as a whole, carry no English name. nameNative: the
 * Portuguese name.
 * kind: "dish" for level 1 "Pratos compostos" (composite dishes, soups and salads); "food" otherwise.
 * category: from the FoodEx2 levels (see `categoryOf` below); meat by species from the
 * Portuguese name.
 *
 * Conversions to USDA definitions:
 *   - energyKcal / energyKj: the table's own values (Regulation (EU) 1169/2011 factors);
 *   - carbs_g = "Hidratos de carbono" (available carbohydrate: sugars, oligosaccharides and
 *     starch, fibre excluded) + "Fibra"; sugar_g = "Açúcares" (mono- + disaccharides);
 *   - fat classes (saturated, monounsaturated, polyunsaturated, trans) are g per 100 g food;
 *     the table publishes linoleic acid but no n-3 fatty acid;
 *   - vitA_ug: the table's vitamin A is retinol equivalents (retinol + β-carotene equivalents
 *     / 6, where β-carotene equivalents = β-carotene + (α-carotene + β-cryptoxanthin) / 2), so
 *     retinol = vitamin A − β-carotene equivalents / 6 and µg RAE = retinol + β-carotene
 *     equivalents / 12, when both are published; vitE_mg = α-tocopherol;
 *   - betaCryptoxanthin_ug, lycopene_ug as published; luteinZeaxanthin_ug = lutein + zeaxanthin
 *     when both are published;
 *   - sodium_mg = Sodium, or Salt (g) / 2.5 × 1000 when sodium is absent.
 * The FODMAP components are not published: sugars come only as a total, and "Oligossacáridos"
 * is a single total of the available oligosaccharides (raffinose-family and fructo-oligosaccharides
 * together, e.g. 0.4 g in raw leek), which fits neither gos_g nor fructan_g.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import XLSX from 'xlsx';
import { SOURCES } from './contract.mjs';
import { codeIds } from './code-ids.mjs';
import { boundSolids, round6 } from './shared.mjs';

const NAMES = JSON.parse(readFileSync(new URL('./names/tca.json', import.meta.url), 'utf8'));

const { source: SOURCE, band: BAND } = SOURCES.tca;
const FILE = 'insa_tca.xlsx';

/** Column index → TableFood field, units as published (g, mg, µg per 100 g). */
const FIELD = {
  5: 'energyKcal', 6: 'energyKj', 7: 'fat_g', 8: 'satFat_g', 9: 'monoFat_g', 10: 'polyFat_g', 12: 'transFat_g',
  14: 'sugar_g', 18: 'fiber_g', 19: 'protein_g', 21: 'water_g', 23: 'cholesterol_mg',
  28: 'betaCryptoxanthin_ug', 29: 'lycopene_ug', 33: 'vitE_mg', 41: 'vitC_mg',
  44: 'sodium_mg', 45: 'potassium_mg', 46: 'calcium_mg', 48: 'magnesium_mg', 49: 'iron_mg',
};
const COL = { CODE: 0, NAME: 1, L1: 2, L2: 3, L3: 4, CARB: 13, SALT: 17, FIBRE: 18, VIT_A: 24, BETA_CAROTENE_EQ: 25, LUTEIN: 30, ZEAXANTHIN: 31 };
const HEADER = { CODE: 'Cod' };

const MEAT_CATEGORY = [
  [/\b(frango|galinha|peru|pato|ganso|codorniz|perdiz|faisão|pombo|avestruz|aves?)\b/i, 'Poultry Products'],
  [/\b(chouriç\w*|salsich\w*|fiambre|presunto|paio|alheira|morcela|farinheira|linguiça|mortadela|salpicão|bacon|toucinho|patê|enchid\w*)\b/i, 'Sausages and Luncheon Meats'],
  [/\b(vitela|cabrito|borrego|carneiro|ovelha|cabra|coelho|lebre|javali|veado|cavalo)\b/i, 'Lamb, Veal, and Game Products'],
  [/\b(porco|leitão|suín\w*)\b/i, 'Pork Products'],
  [/\b(vaca|novilho|boi|bovin\w*)\b/i, 'Beef Products'],
];

/** The USDA category of a TCA food from its FoodEx2 levels and, for a few, its English name. */
export function categoryOf(l1, l2, l3, name, nameNative) {
  const n = String(name ?? '');
  // Foods USDA files outside the table's FoodEx2 group.
  if (/^(melon|watermelon|goji|physalis)\b/i.test(n)) return 'Fruits and Fruit Juices';
  if (/^(tomato juice|tomato paste)\b/i.test(n)) return 'Vegetables and Vegetable Products';
  if (/^(carob flour|tamarind|miso)\b/i.test(n)) return 'Legumes and Legume Products';
  if (/^coconut milk\b/i.test(n)) return 'Nut and Seed Products';
  if (/^(oats, rolled|(rice|wheat|rye|barley) flakes)$/i.test(n)) return 'Cereal Grains and Pasta';
  if (l1.startsWith('Frutos')) return 'Fruits and Fruit Juices';
  if (l1.startsWith('Produtos hortícolas')) return 'Vegetables and Vegetable Products';
  if (l1.startsWith('Raízes amiláceas')) return 'Vegetables and Vegetable Products';
  if (l1.startsWith('Peixes')) return 'Finfish and Shellfish Products';
  if (l1.startsWith('Leguminosas')) {
    if (l2.startsWith('Especiarias')) return 'Spices and Herbs';
    if (l3.startsWith('Sementes de leguminosas frescas')) return 'Vegetables and Vegetable Products';
    if (l2 === 'Leguminosas' || /^peanuts\b/i.test(n)) return 'Legumes and Legume Products';
    return 'Nut and Seed Products';
  }
  if (l1.startsWith('Açúcar')) return 'Sweets';
  if (l1.startsWith('Pratos compostos')) {
    if (l3.startsWith('Sopas')) return 'Soups, Sauces, and Gravies';
    if (l2.startsWith('Produtos de cereais')) return 'Snacks';
    return 'Meals, Entrees, and Side Dishes';
  }
  if (l1.startsWith('Água')) return 'Beverages';
  if (l1.startsWith('Bebidas alcoólicas')) return 'Alcoholic Beverages';
  if (l1.startsWith('Café')) return 'Beverages';
  if (l1.startsWith('Sumos')) return 'Fruits and Fruit Juices';
  if (l1.startsWith('Cereais')) {
    if (l2.startsWith('Cereais de pequeno')) return 'Breakfast Cereals';
    if (l2.startsWith('Produtos de pastelaria') || l2.startsWith('Pão')) return 'Baked Products';
    return 'Cereal Grains and Pasta';
  }
  if (l1.startsWith('Leite')) return l2.startsWith('Sobremesa') ? 'Sweets' : 'Dairy and Egg Products';
  if (l1.startsWith('Ovos')) return 'Dairy and Egg Products';
  if (l1.startsWith('Óleos')) return 'Fats and Oils';
  if (l1.startsWith('Temperos')) return /^(Sal|Misturas de temperos|Vinagre)$/.test(l3) ? 'Spices and Herbs' : 'Soups, Sauces, and Gravies';
  if (l1.startsWith('Ingredientes principais')) {
    if (l2 === 'Amidos') return 'Cereal Grains and Pasta';
    if (l3 === 'Gelatina') return 'Sweets';
    if (l3 === 'Proteína de leite') return 'Dairy and Egg Products';
    if (l3 === 'Proteína de soja') return 'Legumes and Legume Products';
    return 'Baked Products';
  }
  if (l1.startsWith('Produtos para dietas')) return /\bdrink\b/i.test(n) ? 'Beverages' : 'Legumes and Legume Products';
  if (l1.startsWith('Produtos alimentares para a população jovem')) return 'Baby Foods';
  if (l1.startsWith('Anfíbios')) return 'Lamb, Veal, and Game Products';
  if (l1.startsWith('Carne')) {
    if (/\baves\b/i.test(l3)) return 'Poultry Products';
    if (/^(Enchidos|Produtos processados|Especialidades)/.test(l2)) return 'Sausages and Luncheon Meats';
    for (const [re, cat] of MEAT_CATEGORY) if (re.test(nameNative)) return cat;
    return 'Lamb, Veal, and Game Products';
  }
  return null;
}

const text = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export async function readTable({ root }) {
  const wb = XLSX.readFile(join(root, FILE));
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: null });
  const head = rows.findIndex((r) => text(r[COL.CODE]) === HEADER.CODE);
  if (head < 0) throw new Error(`${FILE}: header row with "${HEADER.CODE}" not found`);
  const data = rows.slice(head + 1).filter((r) => /^\d+$/.test(text(r[COL.CODE])));
  const ids = codeIds('tca', data.map((r) => text(r[COL.CODE])), BAND);

  return data.map((r) => {
    const code = text(r[COL.CODE]);
    const per100g = {};
    const set = (field, v) => {
      if (v == null) return;
      per100g[field] = round6(Math.max(0, v));
    };
    for (const [i, field] of Object.entries(FIELD)) set(field, num(r[i]));
    const carb = num(r[COL.CARB]);
    if (carb != null) set('carbs_g', carb + (num(r[COL.FIBRE]) ?? 0));
    if (per100g.sodium_mg == null && num(r[COL.SALT]) != null) set('sodium_mg', (num(r[COL.SALT]) / 2.5) * 1000);
    const vitA = num(r[COL.VIT_A]);
    const bce = num(r[COL.BETA_CAROTENE_EQ]);
    if (vitA != null && bce != null) set('vitA_ug', Math.max(0, vitA - bce / 6) + bce / 12);
    const lut = num(r[COL.LUTEIN]);
    const zea = num(r[COL.ZEAXANTHIN]);
    if (lut != null && zea != null) set('luteinZeaxanthin_ug', lut + zea);
    const quality = {};
    boundSolids(per100g, quality);

    const [l1, l2, l3] = [text(r[COL.L1]), text(r[COL.L2]), text(r[COL.L3])];
    const nameNative = text(r[COL.NAME]) || null;
    const name = NAMES[code] ?? null;
    return {
      source: SOURCE,
      code,
      fdcId: ids.get(code),
      name,
      nameNative,
      group: [l1, l2, l3].filter(Boolean).join(' / '),
      category: categoryOf(l1, l2, l3, name, nameNative),
      kind: l1.startsWith('Pratos compostos') ? 'dish' : 'food',
      per100g,
      quality,
      energyBasis: 'table',
      portions: [],
    };
  });
}
