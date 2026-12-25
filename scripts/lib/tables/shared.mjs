/**
 * Small helpers shared by the table readers in this directory: the USDA category of a meat
 * food by its English name, the combined provenance of a value derived from several
 * published values, and a food name's identity key for the merge's twin test.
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

const FILLER = new Set([
  'and', 'or', 'with', 'without', 'of', 'in', 'the', 'a', 'all', 'type', 'types', 'variety', 'varieties',
  'commercial', 'average', 'plain', 'whole', 'edible', 'portion', 'flesh', 'only', 'nfs', 'ns', 'generic',
  'includes', 'foods', 'for', 'usda', 'food', 'distribution', 'program',
]);
// "-ies" and "-ie" both end in "y" ("strawberries", "strawberry"; "cookies", "cookie").
const singular = (w) =>
  w.length > 4 && /ies$/.test(w) ? `${w.slice(0, -3)}y` : w.length > 4 && /ie$/.test(w) ? `${w.slice(0, -2)}y` : w.length > 4 && /(oes|ches|shes|sses|xes)$/.test(w) ? w.slice(0, -2) : w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w;

// Phrasings the tables use for the same state, rewritten to one word before the words are
// compared ("without skin" and "peeled" are one state; "with skin" another; salt words that
// only describe the cooking water carry no identity).
const PHRASES = [
  [/\b(without skin|skinless|flesh only|peeled)\b/g, ' peeled '],
  [/\b(with skin|unpeeled|flesh and skin|skin on)\b/g, ' unpeeled '],
  [/\b(without salt|no salt added|unsalted|in unsalted water|not salted)\b/g, ' '],
  [/\bwith salt\b/g, ' salted '],
  [/\b(dried|dry|uncooked)\b/g, ' dry '],
  [/\bmature seeds?\b/g, ' '],
  [/\bcooked,? (boiled|steamed|baked|roasted|grilled|fried)\b/g, ' $1 '],
];

/**
 * A name's identity key: its words as a sorted set (lower-cased, accents folded so "Gruyère"
 * and "Gruyere" are one word, singular ("strawberries" and "strawberry" alike), parentheses and filler words removed, state words such
 * as raw/cooked/dried kept), the name half of the twin test of scripts/merge-tables.mjs.
 */
export function nameKey(description) {
  // A bracket usually holds a synonym ("(ramsons)", "(capsicum)") and is dropped, but a
  // sweetened/salted qualifier inside one is kept; percentages ("70% cocoa", "3.5% fat")
  // and "without X" stay distinct words.
  let s = description.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\(([^)]*)\)/g, (_, inner) => ` ${(inner.match(/\b(un)?(sweetened|salted)\b/g) ?? []).join(' ')} `);
  for (const [re, to] of PHRASES) s = s.replace(re, to);
  s = s.replace(/(\d+(?:[.,]\d+)?)\s*%/g, (_, num) => ` pct${num.replace(/[.,]/, 'p')} `).replace(/\bwithout\s+([a-z]+)/g, ' no$1 ');
  const words = s
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !FILLER.has(w))
    .map(singular);
  return [...new Set(words)].sort().join(' ');
}
