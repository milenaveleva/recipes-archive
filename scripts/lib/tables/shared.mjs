/**
 * Small helpers shared by the table readers in this directory: the USDA category of a meat
 * food by its English name, and the combined provenance of a value derived from several
 * published values.
 */

const POULTRY = /\b(chicken|hen|capon|turkey|duck|duckling|goose|quail|pheasant|partridge|grouse|pigeon|squab|guinea ?fowl|poultry|emu|ostrich)\b/i;
const PORK = /\b(pork|pig|bacon|ham|gammon|suckling)\b/i;
const BEEF = /\b(beef|steak|ox|oxtail|tripe|heifer|veal|calf|buffalo|bison|corned)\b/i;
const LAMB_GAME = /\b(lamb|mutton|sheep|goat|kid|rabbit|hare|venison|deer|boar|game|horse|kangaroo|crocodile|camel|frog|elk|moose)\b/i;
const SAUSAGE = /\b(sausage|salami|frankfurt\w*|saveloy|chorizo|pâté|pate|terrine|luncheon|black pudding|haggis|rillettes|cervelat|mortadella)\b/i;

/**
 * The USDA category of a meat food from its English name ("Sausages and Luncheon Meats" for
 * processed meat, else by species), or `fallback` when the name names none. Veal is tested
 * before beef because USDA files it under "Lamb, Veal, and Game Products".
 */
export function meatCategory(name, fallback = null) {
  const s = String(name ?? '');
  if (SAUSAGE.test(s)) return 'Sausages and Luncheon Meats';
  if (POULTRY.test(s)) return 'Poultry Products';
  if (/\b(veal|calf)\b/i.test(s)) return 'Lamb, Veal, and Game Products';
  if (PORK.test(s)) return 'Pork Products';
  if (BEEF.test(s)) return 'Beef Products';
  if (LAMB_GAME.test(s)) return 'Lamb, Veal, and Game Products';
  return fallback;
}

/** Provenance ranks, best first: a value derived from several takes the worst of theirs. */
const RANK = ['analytical', 'calculated', 'estimated', 'borrowed'];

/** The worst of the given qualities (undefined entries are ignored; undefined when none). */
export function worstQuality(...qs) {
  let worst;
  for (const q of qs) if (q && (worst === undefined || RANK.indexOf(q) > RANK.indexOf(worst))) worst = q;
  return worst;
}

/** Round to 6 decimals, dropping float noise from unit conversions. */
export const round6 = (x) => Math.round(x * 1e6) / 1e6;

/**
 * Keep a food's water + protein + fat + carbohydrate within 105 g per 100 g (the contract's
 * mass-balance bound) when a table publishes an impossible set: drop carbs_g (the least
 * directly measured of the four, derived by the reader) together with the energy the reader
 * computed from it (`energyComputed`), or water_g when water + protein + fat alone break the
 * bound. Mutates `per100g` and `quality`; returns the dropped fields.
 */
export function boundSolids(per100g, quality, { energyComputed = false } = {}) {
  const sum = (ks) => ks.reduce((s, k) => s + (per100g[k] ?? 0), 0);
  if (sum(['water_g', 'protein_g', 'fat_g', 'carbs_g']) <= 105) return [];
  const fields = sum(['water_g', 'protein_g', 'fat_g']) > 105 ? ['water_g'] : ['carbs_g', ...(energyComputed ? ['energyKcal', 'energyKj'] : [])];
  const dropped = fields.filter((f) => per100g[f] != null);
  for (const f of dropped) {
    delete per100g[f];
    delete quality[f];
  }
  return dropped;
}
