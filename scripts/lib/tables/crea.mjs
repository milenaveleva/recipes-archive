/**
 * Reader for the Italian food composition tables (Tabelle di composizione degli alimenti, CREA
 * Centro di ricerca Alimenti e Nutrizione, update 2019), published only as one web page per food
 * on https://www.alimentinutrizione.it/: scripts/data-raw/tables/crea/pages/<code>.html, fetched by
 * scripts/fetch-crea.mjs. Returns every food as a TableFood (see contract.mjs).
 *
 * Page read: the head table (Categoria, Codice Alimento, English Name, Porzione) and the nutrient
 * table, one row per component: label with unit, value per 100 g edible part, min, max, value per
 * portion, and the origin of the value. The page is parsed as text, never run. A blank value is
 * unknown and omitted; "tr" (trace) is 0.
 *
 * code: the six-digit Codice Alimento; fdcId = 96_000_000 + the code as a number.
 * name: the page's English Name, or the hand-written one in names/crea.json where the page's is
 * wrong or misleading for matching (Bieta is chard, not beet; Fecola di patate is potato starch;
 * typos), the less certain ones listed with a reason in names/crea-uncertain.json;
 * nameNative: the Italian name (the page title).
 * group: Categoria (the site lists 832 foods in 17 of the table's food categories); category from
 * it and the English name (see `categoryOf`).
 * kind: "dish" for "Fast-food a base di carne" (and "Ricette italiane", should the site list it);
 * "food" otherwise.
 * portions: the page's Porzione when it is in grams, labelled "portion".
 *
 * Quality per value, from its origin code: A (dato analitico) → "analytical", C (calcolato) →
 * "calculated", S (stimato) and ZL (zero logico) → "estimated"; B (bibliografico) → "borrowed"
 * when a cited reference is itself a food table or compilation (McCance and Widdowson, a
 * cholesterol compilation), else "analytical" (a published analysis of the food, mostly Italian).
 *
 * Conversions to USDA definitions:
 *   - energyKcal / energyKj: the table's own values (Greenfield & Southgate 2003 factors: protein
 *     4, fat 9, available carbohydrate as monosaccharides 3.75, alcohol 7, fibre 2 kcal/g);
 *   - the table expresses soluble sugars ("Zuccheri solubili") and available carbohydrate
 *     ("Carboidrati disponibili") as monosaccharide equivalents and starch ("Amido") as
 *     polysaccharide weight; the single sugars (sucrose, glucose, fructose, lactose, maltose)
 *     are by weight. sugar_g = the sum of the single sugars when the page lists them and
 *     their monosaccharide equivalent (disaccharides × 1.05) matches the soluble sugars within
 *     10 % or 0.3 g, else the soluble sugars as published (at most 5 % above their weight);
 *     carbs_g = starch + sugar_g + "Fibra totale" (AOAC enzymatic-gravimetric), a missing starch
 *     or sugar figure recovered from the available carbohydrate (see the code);
 *   - fatty acids are published as % of total fatty acids; the classes (saturated,
 *     monounsaturated, polyunsaturated), C4:0–C12:0 where published singly, C18:3, EPA C20:5 and
 *     DHA C22:6 are converted to g per 100 g food as fat × % / 100 × the fatty-acid conversion
 *     factor of the food (Weihrauch 1977 factors as tabulated by FAO/INFOODS 2012; see
 *     `faFactor`). The pages publish one undifferentiated C18:3 ("acido linolenico"), read as
 *     ALA (the n-3 isomer is nearly all of C18:3 in common foods); the "C4:0-C10:0" sum most
 *     foods publish is not split;
 *   - vitA_ug = retinol + β-carotene / 12 (µg RAE) when both are published; otherwise from the
 *     table's vitamin A in retinol equivalents (retinol + β-carotene / 6): RE / 2 for fruit,
 *     vegetables, legumes and nuts (whose retinol is a logical zero; "calculated"), RE for meat,
 *     offal, fish and eggs (carotenoids negligible), omitted for the other groups; vitE_mg =
 *     α-tocopherol when published (the table's "Vitamina E" is tocopherol equivalents and is not
 *     read); betaCryptoxanthin_ug and lycopene_ug as published;
 *   - sodium_mg, potassium_mg, calcium_mg, magnesium_mg, iron_mg, vitC_mg, cholesterol_mg as
 *     published.
 *   - FODMAP components: fructose_g, glucose_g, lactose_g (anhydrous; the table states no
 *     hydrate) from the single sugars; for plain milk, yoghurt and cheese without single sugars,
 *     lactose_g = soluble sugars / 1.05 ("estimated": their sugar is lactose); fructan_g =
 *     "Fruttoligosaccaridi" (the table's fructan assay, e.g. 18.9 g in garlic, which the energy
 *     excludes); gos_g = raffinose where published (the pages list no stachyose or verbascose,
 *     so a lower bound). The table publishes no sorbitol, mannitol or other polyol.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SOURCES } from './contract.mjs';
import { boundSolids, meatCategory, round6, worstQuality } from './shared.mjs';

const NAMES = JSON.parse(readFileSync(new URL('./names/crea.json', import.meta.url), 'utf8'));

const { source: SOURCE, band: BAND } = SOURCES.crea;
const PAGES = 'pages';

/** Nutrient row label → TableFood field, units as published (g, mg, µg per 100 g). */
const FIELD = {
  'Acqua (g)': 'water_g', 'Energia (kcal)': 'energyKcal', 'Energia (kJ)': 'energyKj', 'Proteine (g)': 'protein_g',
  'Lipidi (g)': 'fat_g', 'Colesterolo (mg)': 'cholesterol_mg', 'Fibra totale (g)': 'fiber_g',
  'Sodio (mg)': 'sodium_mg', 'Potassio (mg)': 'potassium_mg', 'Calcio (mg)': 'calcium_mg', 'Magnesio (mg)': 'magnesium_mg',
  'Ferro (mg)': 'iron_mg', 'Vitamina C (mg)': 'vitC_mg', 'Fruttoligosaccaridi (g)': 'fructan_g',
  'Fruttosio (g)': 'fructose_g', 'Glucosio (g)': 'glucose_g', 'Lattosio (g)': 'lactose_g',
};
/** Rows read for derived fields. */
const L = {
  AVAILABLE: 'Carboidrati disponibili (g)', STARCH: 'Amido (g)', SUGARS: 'Zuccheri solubili (g)',
  RETINOL: 'Retinolo (μg)', BETA_CAROTENE: 'Carotene beta (μg)', ALPHA_TOCOPHEROL: 'Tocoferolo alfa (mg)',
  RAFFINOSE: 'Raffinosio (g)', VIT_A_RE: 'Vitamina A retinolo equivalente (μg)',
  CRYPTOXANTHIN: 'Criptoxantina (μg)', LYCOPENE: 'Licopene (μg)',
};
/** Plain milk, yoghurt and cheese groups, whose soluble sugars are lactose. */
const DAIRY_GROUPS = new Set(['Latte e yogurt', 'Formaggi e latticini']);
// Sweetened or flavoured dairy: its sugars are not all lactose.
const SWEETENED = /\b(sweeten\w*|sugar\w*|flavou?r\w*|fruit\w*|chocolate|cocoa|vanilla|honey|condensed|caramel|jam|dessert|pudding|custard|ice cream|cream cake|with \w+)\b/i;
/** Groups whose vitamin A is all provitamin A carotenoids (retinol a logical zero), and animal groups whose carotenoids are negligible. */
const PLANT_GROUPS = new Set(['Legumi', 'Verdure e ortaggi', 'Frutta', 'Frutta secca a guscio e semi oleaginosi']);
const ANIMAL_GROUPS = new Set(['Carni fresche', 'Carni trasformate e conservate', 'Frattaglie', 'Prodotti della pesca', 'Uova']);
const MONO_SUGARS = ['Glucosio (g)', 'Fruttosio (g)', 'Galattosio (g)'];
const DI_SUGARS = ['Saccarosio (g)', 'Lattosio (g)', 'Maltosio (g)'];
/** Fatty-acid row label (% of total fatty acids) → TableFood field. */
const FATTY = {
  'Acidi grassi Saturi (%)': 'satFat_g', 'Acidi grassi Monoinsaturi (%)': 'monoFat_g', 'Acidi grassi Polinsaturi (%)': 'polyFat_g',
  'C18:3 acido linolenico (%)': 'ala_g', 'C20:5 acido eicosapentenoico EPA (%)': 'epa_g', 'C22:6 acido docosaesenoico DHA (%)': 'dha_g',
  'C6:0 acido capronico (%)': 'fa6_0_g', 'C8:0 acido caprilico (%)': 'fa8_0_g', 'C10:0 acido caprinico (%)': 'fa10_0_g', 'C12:0 acido laurico (%)': 'fa12_0_g',
  'C4:0 acido butirrico (%)': 'fa4_0_g',
};
const ORIGIN = { A: 'analytical', C: 'calculated', S: 'estimated', ZL: 'estimated', LZ: 'estimated' };
/** A bibliographic reference that is itself a food composition table or compilation. */
const FOOD_TABLE_REF = /composition of foods|food composition|tabell[ae] di composizione|nutrient (data ?base|database)|content of foods|souci|ciqual|usda|handbook/i;

const DISH_GROUPS = new Set(['Ricette italiane', 'Fast-food a base di carne']);

/**
 * Fatty-acid conversion factor (g fatty acids per g total fat) of a food from its category, English
 * name and fat content (Weihrauch 1977, as tabulated by FAO/INFOODS 2012).
 */
export function faFactor(group, name, fat) {
  const n = String(name ?? '');
  if (group === 'Oli e grassi') return /\bcoconut\b/i.test(n) ? 0.942 : /\b(butter|cream|lard|suet|tallow)\b/i.test(n) ? 0.945 : 0.956;
  if (group === 'Latte e yogurt' || group === 'Formaggi e latticini') return 0.945;
  if (group === 'Uova') return 0.83;
  if (group === 'Prodotti della pesca') return fat >= 5 ? 0.9 : 0.7;
  if (group === 'Frattaglie') {
    if (/\bliver\b/i.test(n)) return 0.741;
    if (/\bkidneys?\b/i.test(n)) return 0.747;
    if (/\bheart\b/i.test(n)) return 0.789;
    if (/\bbrains?\b/i.test(n)) return 0.561;
    return 0.8;
  }
  if (group === 'Carni fresche' || group === 'Carni trasformate e conservate') {
    if (meatCategory(n) === 'Poultry Products') return 0.945;
    return fat >= 10 ? 0.953 : /\bpork\b/i.test(n) ? 0.91 : 0.916;
  }
  if (group === 'Frutta secca a guscio e semi oleaginosi') return 0.956;
  if (group === 'Frutta' || group === 'Verdure e ortaggi' || group === 'Legumi') return /\b(avocado|olives?|soy ?beans?|soya|soy)\b/i.test(n) ? 0.956 : 0.8;
  // Plain grains take their grain's factor at any fat content; other cereal products only when
  // lean (a fatty one is made with added fat).
  if (group === 'Cereali e derivati') {
    if (/\boats?\b|\boatmeal\b/i.test(n)) return 0.94;
    if (/\brice\b/i.test(n)) return 0.85;
    if (/\b(maize|corn|polenta)\b/i.test(n)) return 0.8;
    if (fat < 5) return /\bflour\b/i.test(n) && !/\bwhole/i.test(n) ? 0.67 : 0.72;
  }
  // Foods made with added fat (bakery, sweets, recipes, mixed products).
  return 0.9;
}

/** The USDA category of a CREA food from its Categoria and English name. */
export function categoryOf(group, name) {
  const n = String(name ?? '');
  switch (group) {
    case 'Cereali e derivati':
      if (/\b(corn ?flakes|muesli|breakfast cereal|puffed|rice krispies)\b/i.test(n)) return 'Breakfast Cereals';
      if (/\b(bread|breads|breadsticks?|grissini|crackers?|rusks?|biscuits?|cookies?|cakes?|croissants?|brioches?|panettone|pandoro|taralli|friselle|piadina|focaccia|crisp ?bread|pizza)\b/i.test(n)) return 'Baked Products';
      return 'Cereal Grains and Pasta';
    case 'Legumi':
      // Fresh and frozen green pods and seeds are vegetables to USDA; dried, canned and soy products are legumes.
      return /\b(fresh|frozen|green beans?)\b/i.test(n) && !/\b(dried|canned)\b/i.test(n) ? 'Vegetables and Vegetable Products' : 'Legumes and Legume Products';
    case 'Verdure e ortaggi':
      return /\b(basil|mint|rosemary|sage|oregano|thyme|marjoram|pepper, black|black pepper)\b/i.test(n) ? 'Spices and Herbs' : 'Vegetables and Vegetable Products';
    case 'Frutta': return 'Fruits and Fruit Juices';
    case 'Frutta secca a guscio e semi oleaginosi': return /\bpeanuts?\b/i.test(n) ? 'Legumes and Legume Products' : 'Nut and Seed Products';
    case 'Carni fresche': return meatCategory(n, 'Lamb, Veal, and Game Products');
    case 'Frattaglie': return meatCategory(n, 'Lamb, Veal, and Game Products');
    case 'Carni trasformate e conservate': return 'Sausages and Luncheon Meats';
    case 'Fast-food a base di carne': return 'Fast Foods';
    case 'Prodotti della pesca': return 'Finfish and Shellfish Products';
    case 'Latte e yogurt':
    case 'Formaggi e latticini':
    case 'Uova': return 'Dairy and Egg Products';
    case 'Oli e grassi': return 'Fats and Oils';
    case 'Dolci': return 'Sweets';
    case 'Bevande alcoliche': return 'Alcoholic Beverages';
    case 'Ricette italiane': return 'Meals, Entrees, and Side Dishes';
    default: return otherCategory(n);
  }
}

/** Category for the mixed groups ("Prodotti vari", "Alimenti Etnici", "Alimenti tradizionali"). */
function otherCategory(n) {
  if (/\b(sugar|honey|jam|marmalade|syrup|chocolate|cocoa|candies|nougat|torrone)\b/i.test(n)) return 'Sweets';
  if (/\b(salt|pepper|spice|herb|vinegar|oregano|basil|nutmeg|cinnamon|saffron|curry powder)\b/i.test(n)) return 'Spices and Herbs';
  if (/\b(sauce|ketchup|mayonnaise|mustard|stock|broth|bouillon|soup)\b/i.test(n)) return 'Soups, Sauces, and Gravies';
  if (/\b(coffee|tea|water|drink|juice|beverage)\b/i.test(n)) return 'Beverages';
  if (/\b(tofu|soy|soya|tempeh|seitan|miso)\b/i.test(n)) return 'Legumes and Legume Products';
  if (/\bstarch\b/i.test(n)) return 'Cereal Grains and Pasta';
  return null;
}

const decode = (s) => s
  .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&amp;/g, '&');
const text = (s) => decode(String(s ?? '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

/** A published value: a number, 0 for "tr", null when blank or not a number. */
function value(s) {
  const t = text(s).replace(',', '.');
  if (/^tr$/i.test(t)) return 0;
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

/** The head fields and nutrient rows of one cached food page. */
export function parsePage(html) {
  const head = {};
  const title = html.match(/<h1 class="article-title"[^>]*>([\s\S]*?)<\/h1>/);
  head.title = title ? text(title[1].replace(/<meta[^>]*>/g, '')) : null;
  const top = html.slice(html.indexOf('toptable'), html.indexOf('tblmain'));
  for (const m of top.matchAll(/<tr><td>([\s\S]*?)<\/td><td>([\s\S]*?)<\/td><\/tr>/g)) head[text(m[1])] = text(m[2]);
  const rows = new Map();
  const body = html.slice(html.indexOf('tblmain'));
  for (const m of body.matchAll(/<tr class="corpo(\w+)[^"]*">([\s\S]*?)<\/tr>/g)) {
    if (m[1] === 'aminoacidi') continue;
    const cells = [...m[2].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => c[1]);
    const label = text(cells[0]);
    if (!label || rows.has(label)) continue;
    const refs = [...String(cells[8] ?? '').matchAll(/data-content="([^"]*)"/g)].map((r) => decode(r[1]));
    rows.set(label, { value: value(cells[2]), origin: text(cells[6]), refs });
  }
  return { head, rows };
}

export async function readTable({ root }) {
  const dir = join(root, PAGES);
  if (!existsSync(dir)) throw new Error(`${dir}: run scripts/fetch-crea.mjs first`);
  const files = readdirSync(dir).filter((f) => /^\d{6}\.html$/.test(f)).sort();
  return files.map((file) => {
    const { head, rows } = parsePage(readFileSync(join(dir, file), 'utf8'));
    const code = head['Codice Alimento'];
    if (code !== file.slice(0, 6)) throw new Error(`${file}: page names code ${code}`);
    const group = head.Categoria ?? '';
    const name = NAMES[code] ?? (head['English Name'] || null);
    const per100g = {};
    const quality = {};
    const v = (label) => rows.get(label)?.value ?? null;
    const q = (label) => {
      const row = rows.get(label);
      if (row?.origin === 'B') return row.refs.some((r) => FOOD_TABLE_REF.test(r)) ? 'borrowed' : 'analytical';
      return ORIGIN[row?.origin];
    };
    const set = (field, x, ...labels) => {
      if (x == null) return;
      per100g[field] = round6(Math.max(0, x));
      const qq = worstQuality(...labels.map(q));
      if (qq) quality[field] = qq;
    };
    for (const [label, field] of Object.entries(FIELD)) set(field, v(label), label);

    // Sugars and carbohydrate by weight.
    const singles = [...MONO_SUGARS, ...DI_SUGARS].filter((l) => v(l) != null);
    const sugars = v(L.SUGARS);
    let sugarW = sugars;
    let sugarLabels = [L.SUGARS];
    if (singles.length) {
      const weight = singles.reduce((s, l) => s + v(l), 0);
      const mono = singles.reduce((s, l) => s + v(l) * (DI_SUGARS.includes(l) ? 1.05 : 1), 0);
      if (sugars == null || Math.abs(mono - sugars) <= Math.max(0.3, 0.1 * sugars)) {
        sugarW = weight;
        sugarLabels = singles;
      }
    }
    set('sugar_g', sugarW, ...sugarLabels);
    if (DAIRY_GROUPS.has(group) && per100g.lactose_g == null && !singles.length && sugars != null && !SWEETENED.test(name ?? '')) {
      set('lactose_g', sugars / 1.05, L.SUGARS);
      quality.lactose_g = 'estimated';
    }
    // A missing starch or sugar figure is recovered from available carbohydrate (monosaccharide
    // equivalents): starch = (available − sugars) / 1.10, sugars = (available − starch × 1.10) / 1.05;
    // with neither published, available carbohydrate is all read as starch.
    const avail = v(L.AVAILABLE);
    const fibre = v('Fibra totale (g)') ?? 0;
    let starch = v(L.STARCH);
    const carbLabels = [L.STARCH, ...sugarLabels, 'Fibra totale (g)'];
    if (starch == null && avail != null) {
      starch = Math.max(0, avail - (sugars ?? 0)) / 1.1;
      carbLabels.push(L.AVAILABLE);
    }
    let sugarPart = sugarW;
    if (sugarPart == null && avail != null && starch != null) {
      sugarPart = Math.max(0, avail - starch * 1.1) / 1.05;
      carbLabels.push(L.AVAILABLE);
    }
    if (starch != null && sugarPart != null) set('carbs_g', starch + sugarPart + fibre, ...carbLabels);

    // Fatty acids: % of total fatty acids → g per 100 g food.
    const fat = v('Lipidi (g)');
    if (fat != null) {
      const factor = faFactor(group, name, fat);
      for (const [label, field] of Object.entries(FATTY)) {
        const pct = v(label);
        if (pct != null) set(field, (fat * pct * factor) / 100, label, 'Lipidi (g)');
      }
    }

    const retinol = v(L.RETINOL);
    const beta = v(L.BETA_CAROTENE);
    const re = v(L.VIT_A_RE);
    if (retinol != null && beta != null) set('vitA_ug', retinol + beta / 12, L.RETINOL, L.BETA_CAROTENE);
    else if (re != null && PLANT_GROUPS.has(group)) {
      set('vitA_ug', re / 2, L.VIT_A_RE);
      if (quality.vitA_ug) quality.vitA_ug = worstQuality(quality.vitA_ug, 'calculated');
    } else if (re != null && ANIMAL_GROUPS.has(group)) set('vitA_ug', re, L.VIT_A_RE);
    set('betaCryptoxanthin_ug', v(L.CRYPTOXANTHIN), L.CRYPTOXANTHIN);
    set('lycopene_ug', v(L.LYCOPENE), L.LYCOPENE);
    set('vitE_mg', v(L.ALPHA_TOCOPHEROL), L.ALPHA_TOCOPHEROL);
    set('gos_g', v(L.RAFFINOSE), L.RAFFINOSE);
    boundSolids(per100g, quality);

    const portion = /^(\d+(?:[.,]\d+)?)\s*g$/.exec(head.Porzione ?? '');
    return {
      source: SOURCE,
      code,
      fdcId: BAND + Number(code),
      name,
      nameNative: head.title || null,
      group,
      category: categoryOf(group, name),
      kind: DISH_GROUPS.has(group) ? 'dish' : 'food',
      per100g,
      quality,
      energyBasis: 'table',
      portions: portion ? [{ label: 'portion', grams: Number(portion[1].replace(',', '.')) }] : [],
    };
  });
}
