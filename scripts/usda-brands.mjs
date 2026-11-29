import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { classifyNova } from './nova.mjs';

/**
 * Commercial-brand filter for the USDA generic-ingredient dataset.
 *
 * USDA SR Legacy mixes manufacturer-branded products (candy bars, named
 * smoothies, restaurant dishes, infant formula) in with generic reference
 * foods. They pollute ingredient matching — an "apple" query should never land
 * on "Candies, NESTLE …". This module is the single source of truth for
 * dropping them, shared by `build-usda.mjs` (fresh ingest) and
 * `prune-branded.mjs` (re-clean the committed file without re-downloading), so a
 * re-ingest reproduces the cleaned dataset instead of reintroducing brands.
 *
 * Signal: SR Legacy uppercases brand names ("Candies, NESTLE, BUTTERFINGER Bar"),
 * so an uppercase run of ≥3 letters that is not a known generic acronym is a
 * strong brand marker. Two curated overrides handle the long tail the heuristic
 * can't see: EXCLUDE_IDS for Title-Case brands it misses (recall), KEEP_IDS for
 * the rare ALL-CAPS non-brand it would wrongly flag (precision).
 */

// Legit ALL-CAPS tokens that appear in generic foods and must NOT mark a brand:
// nutrient/diet acronyms, units, Roman numerals, and NFSMI (a USDA standardized
// recipe identifier — "NFSMI Recipe No. C-32", not a manufacturer).
const NON_BRAND_TOKENS = new Set([
  'USDA', 'DHA', 'ARA', 'EPA', 'NFS', 'NFSMI', 'RTE', 'RTH', 'UHT', 'USA', 'GTIN',
  'UPC', 'BBQ', 'RTD', 'CSFP', 'HDL', 'LDL',
  'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII',
]);

// An uppercase run bounded by uppercase letters; & ' . - may sit inside it (so
// "T.G.I.", "REESE'S", "UNCLE BEN'S" stay single tokens). There is no
// leading-boundary anchor, so a run glued to a lowercase prefix is still seen
// ("McDONALD'S" → "DONALD'S"). A ≥3-letter threshold is applied below.
const BRAND_TOKEN_RE = /[A-Z][A-Z&'.\-]*[A-Z]/g;

/** Uppercase brand-marker tokens (≥3 letters) in a description, minus acronyms. */
export function brandTokens(description) {
  const out = [];
  let m;
  BRAND_TOKEN_RE.lastIndex = 0;
  while ((m = BRAND_TOKEN_RE.exec(description))) {
    const t = m[0];
    const letters = (t.match(/[A-Z]/g) || []).length;
    if (letters >= 3 && !NON_BRAND_TOKENS.has(t)) out.push(t);
  }
  return out;
}

/** Heuristic: does this food's description carry a brand marker? */
export function isBranded(food) {
  return brandTokens(food.description || '').length > 0;
}

// Title-Case brand stragglers the ALL-CAPS heuristic cannot see (Pillsbury,
// McDonald's, Udi's, Oscar Mayer, Archway, …). Curated + adversarially verified;
// usda-exclude.json keeps the brand + original description for provenance.
const EXCLUDE_PATH = fileURLToPath(new URL('./usda-exclude.json', import.meta.url));
export const EXCLUDE_IDS = new Set(
  JSON.parse(readFileSync(EXCLUDE_PATH, 'utf8')).map((r) => r.fdcId),
);

// ALL-CAPS non-brands the heuristic would otherwise flag: "EMI-TSUNOMATA" is a
// cultivated-seaweed variety name, not a manufacturer.
export const KEEP_IDS = new Set([167602, 167603]);

// USDA categories with no place in this archive. "Fast Foods" / composite dishes
// pollute ingredient matching; all land-animal meat is excluded (the archive is
// plant- and seafood-based) — only "Finfish and Shellfish Products" (seafood of
// any kind) is kept among animal flesh, while eggs/dairy stay (not meat).
// "Breakfast Cereals" (ready-to-eat boxed + instant hot cereals) are finished
// products, not cooking ingredients; the raw grains they're milled from live in
// "Cereal Grains and Pasta" (oats, rice, wheat, flour, …), which stays.
const EXCLUDED_CATEGORIES = new Set([
  'Fast Foods',
  'Restaurant Foods',
  'Meals, Entrees, and Side Dishes',
  'Baby Foods',
  'Breakfast Cereals',
  'Beef Products',
  'Pork Products',
  'Poultry Products',
  'Lamb, Veal, and Game Products',
  'Sausages and Luncheon Meats',
  'American Indian/Alaska Native Foods',
  'Snacks',
]);
// Products/dishes dropped wherever they sit (matched anywhere in the name):
//  - macaroni and cheese (filed under Baby Foods / Meals / Luncheon Meats)
//  - fast-food items miscategorised outside "Fast Foods" (e.g. "Shake, fast food")
//  - frog legs (the archive is plant + seafood; frog is neither)
//  - lemonade (sugar-water drink / mix, incl. hard lemonade — not an ingredient)
//  - meatless analogues (processed fake-meat: meatless bacon/sausage/chicken/…)
//  - french fries (white + sweet potato; whole/baked/boiled potatoes stay)
const EXCLUDED_DESCRIPTION_RE = /macaroni and cheese|\bfast food\b|frog legs?|lemonade|meatless|french fried/i;

// "Snacks, …" finished products (chips, granola bars, fruit leather). The
// `Snacks` category above catches most; a few (fruit leather) are mis-filed
// under `Sweets`, so this leading-noun rule closes that gap regardless of category.
const SNACK_LEAD_RE = /^snacks?,/i;

// Processing/form descriptors that mark a non-ingredient variant wherever they
// appear: microwaved and UV-light-treated lab forms, overripe produce,
// restaurant-prepared dishes, instant (processed drink/mix) powders, flavoured
// products (flavour mixes, flavoured drinks/crackers/creamers), and imitation
// substitutes (cream/egg/meat substitutes) — the base food is kept. The `flavor`
// lookbehind spares an "un"-attached base ("unflavored"), matching the
// sweetened/fortified/enriched rules below.
const EXCLUDED_PREP_RE =
  /microwaved|exposed to ultraviolet light|overripe|restaurant|(?<![a-z])instant\b|(?<![a-z])flavor|substitute/i;

// Added-sugar / added-nutrient forms. The lookbehind spares an "un"-attached
// base ("unsweetened", "unfortified"); the "not sweetened" / "not fortified"
// guards in isExcludedFood spare the separated phrasing too — both are kept.
const SWEETENED_RE = /(?<![a-z])sweetened\b/i;
const FORTIFIED_RE = /(?<![a-z])fortified/i;

// Finished/processed product forms from the curation sweep: carbonated drinks,
// sweetened fruit nectars, imitation products (surimi seafood, imitation
// vanilla), breaded/batter-dipped/par-fried items, and drink/cocktail mixes.
// `\bnectar\b` spares "nectarine"; none of these collide with a kept base food.
const EXCLUDED_FORM_RE =
  /\bcarbonated\b|\bnectar\b|\bimitation\b|onion rings|breaded|batter-dipped|\bpar fried\b|energy drink|sports drink|soft drink|cocktail mix|drink mix/i;

// Industrial fat products: margarine & margarine-like spreads (dropped wherever
// the word appears, including foods made with margarine — banana bread, mashed
// potatoes), and shortenings (dropped by leading noun, so a cooking oil that only
// lists "tortilla shortening" as a use stays).
const EXCLUDED_FAT_RE = /margarine|^shortening/i;

// Foods carrying the standalone word "enriched" (fortified): flour, bread,
// cornmeal, pasta, rice — and processed foods made with enriched flour — all with
// iron/folate/niacin/thiamin added back. The archive keeps the base food rather
// than the fortified form, so the added synthetic micronutrients don't stand in
// for intrinsic nutrient density. Matching is component-blind (a snack "made with
// enriched masa flour" is dropped too). The negative lookbehind spares the
// concatenated "unenriched" (its "enriched" is preceded by a letter), a distinct
// food; the corpus carries no separated-negation forms ("un-enriched"/"not enriched").
const ENRICHED_RE = /(?<![a-z])enriched\b/i;

// Animal/dairy milk: any name leading with "Milk" (fluid/dry/canned/condensed/
// evaporated/shakes/desserts/filled/imitation) plus every buttermilk entry
// (biscuits, dressings, waffles included). Plant milks are exempt by id — they're
// renamed to "Milk, <plant>" for findability (see renamePlantMilk) and must
// survive this rule even after the rename makes them lead with "Milk".
const MILK_DROP_RE = /^milk\b|buttermilk/i;

// Processed / prepared potato products (only applied to "Potato…" entries): hash
// browns, tots/puffs, chips, frozen wedges, frozen-roasted, o'brien, au gratin,
// scalloped, potato salad/pancakes, and instant dehydrated/granule/flake/ready-to-eat
// mash. French fries are handled by EXCLUDED_DESCRIPTION_RE. Whole potato stays —
// raw, baked, boiled, microwaved, canned, plain frozen-boiled, home-prepared mash,
// and potato flour.
const POTATO_PRODUCT_RE =
  /\b(hash brown|o'?brien|au gratin|scalloped|puffs?|chips?|tots?|roasted|pancakes?|salad)\b|\bwedges,\s*frozen|\bmashed,\s*(dehydrated|granules|flakes|ready-to-eat)/i;

// Plant-milk fdcIds: kept, and renamed to "Milk, <plant>, …" so they group with
// (and are findable as) milk. USDA names them plant-first ("Soymilk", "Oat milk",
// "Beverages, almond/rice/coconut milk", "Nuts, coconut milk"); the fdcId is the
// stable provenance key, so renaming the display label loses nothing traceable.
const PLANT_MILK_IDS = new Set([
  2257045, 1999631, 174820, 174832, // almond (unsweetened/plain + chocolate RTD)
  171942, // rice
  170173, 169409, 170172, // coconut (raw/canned/frozen)
  2257046, // oat
  1999630, // soy (plain, unsweetened, shelf stable — the one kept variant)
]);

// Plant words the rename anchors on. Only consulted for the curated PLANT_MILK_IDS,
// so the plant is always one of these; listing a few extra is harmless.
const PLANT_WORDS = ['soy', 'almond', 'oat', 'rice', 'coconut', 'cashew', 'hemp', 'flax'];

/**
 * Reorder a plant-milk name to "Milk, <plant>, <rest>" (e.g. "Oat milk, unsweetened,
 * plain" → "Milk, oat, unsweetened, plain"; "Beverages, chocolate almond milk, …" →
 * "Milk, almond, chocolate, …"). Drops the "Beverages,"/"Nuts," catalog prefix, keys
 * off the real plant word (so a leading flavour like "chocolate" lands in <rest>, not
 * the plant slot), and folds any leftover head descriptor (e.g. "(All flavors)") into
 * <rest>. Idempotent: after reorder the head segment is "Milk", which holds no plant
 * word, so a re-run finds none and returns the name unchanged.
 */
function renamePlantMilk(desc) {
  const s = desc.replace(/^(beverages|nuts),\s*/i, '').replace(/soymilk/gi, 'soy milk');
  const segs = s.split(',').map((seg) => seg.trim());
  const plant = PLANT_WORDS.find((p) => new RegExp(`\\b${p}\\b`, 'i').test(segs[0]));
  if (!plant) return desc;
  // Strip the plant word, the "milk" word and any parens from the head segment; what
  // remains is a flavour/qualifier (e.g. "chocolate", "All flavors") that joins <rest>.
  const headRest = segs[0]
    .replace(new RegExp(`\\b${plant}\\b`, 'i'), '')
    .replace(/\bmilk\b/i, '')
    .replace(/[()]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  const rest = [headRest, ...segs.slice(1)].filter(Boolean).join(', ');
  return rest ? `Milk, ${plant}, ${rest}` : `Milk, ${plant}`;
}

// Within Sweets / Baked Products, drop finished-dessert/junk leading-noun groups
// (the noun before the first comma) — they are products, not cooking ingredients.
// Scoped to those two categories so a "Pie"/"Cake"/"Rolls" elsewhere is untouched.
const GROUP_PRUNE_CATEGORIES = new Set(['Sweets', 'Baked Products']);
const EXCLUDED_GROUPS = new Set([
  // Sweets
  'candies', 'puddings', 'pudding', 'syrups', 'syrup', 'fruit syrup', 'frostings',
  'frozen novelties', 'frozen yogurts', 'desserts', 'gelatin desserts', 'gelatins',
  'pectin', 'chewing gum', 'gums', 'sherbet', 'pie fillings', 'jellies',
  // Baked Products
  'cake', 'cookies', 'doughnuts', 'leavening agents', 'rolls', 'sweet rolls', 'pie', 'pie crust',
  'toaster pastries', 'pancakes',
]);
function isExcludedGroup(desc) {
  const g = desc.split(/[,(]/)[0].trim().toLowerCase();
  if (/\bmuffins?\b/.test(g)) return true; // Muffins / Muffin / English muffins / …Muffin Mix
  if (!EXCLUDED_GROUPS.has(g)) return false;
  // Keep real maple syrup — a cooking ingredient (used in recipes) — but not the
  // "table blends, pancake, with 2% maple" imitations or other syrups.
  if (/^syrups,\s*maple\b/i.test(desc)) return false;
  return true;
}

// Hand-removed foods whose only USDA volume portion can't parse to a usable
// density (labels like "1 serving 2 tbsp" or the broken "0 cup") — instant drink
// powders, dry-mix flan/rennin, a few ice creams, ready-to-serve marinara — so
// they would carry no per100g.
const SCRAPPED_IDS = new Set([
  174135, 173235, 174872, 173230, 168000, 169621, 168796, 169633, 167575,
  167572, 169631, 167576, 168789, 169617, 168790, 171192, 332282,
]);

// Generic USDA foods dropped because a national table carries a more complete
// record of the same food. 2003603 "Mushroom, beech" (no energy, sparse vector)
// is superseded by MEXT's buna-shimeji (81008016), which carries energy, fibre,
// fatty-acid breakdown and sugars.
export const SUPERSEDED_IDS = new Set([2003603]);

// Bulk curation-sweep removals: finished/processed/composite foods (specific
// alcoholic drinks, ice creams, prepared dishes, candied/cured items) with no
// clean reusable pattern of their own. Kept in usda-curation-drop.json with each
// food's description + sweep group for provenance and auditability, like
// usda-exclude.json. Foods that DO share a clean pattern (carbonated, nectar,
// imitation, breaded, drink mixes) are dropped by EXCLUDED_FORM_RE, not listed here.
const CURATION_DROP_PATH = fileURLToPath(new URL('./usda-curation-drop.json', import.meta.url));
const SWEEP_DROP_IDS = JSON.parse(readFileSync(CURATION_DROP_PATH, 'utf8')).map((r) => r.fdcId);

// Hand-curated removals: generic-table entries that aren't cooking ingredients —
// spinach pasta, hydrolyzed-vegetable-protein soy sauce, the processed
// broth / bouillon / stock / consommé soup products (canned, condensed, dry,
// cubed, powdered, ready-to-serve, and home-prepared stock), and one-off
// finished/processed products with no clean leading-noun group of their own.
// Ready-to-serve vegetable broth used by recipes (e.g. 171583) is deliberately
// NOT here. (Snacks and toaster pastries are dropped by rule above, not by id.)
export const CURATION_DROP_IDS = new Set([
  168911, 168912, // Spaghetti, spinach (dry, cooked)
  172474, // Soy sauce, reduced sodium, from hydrolyzed vegetable protein
  171548, 171538, 171560, 172922, 174557, 171561, 172923, 172889, 171613, 171563,
  174566, 171562, 172924, 171542, 174551, 172888, 171609, 174536, 171156, 174558,
  172883, 172884, 171164, 172921, // processed broth / bouillon / stock soups
  171409, // Sandwich spread, with chopped pickle
  174869, // Strawberry-flavor beverage mix, powder
  175032, // Strudel, apple
  168175, // Sugar-apples (sweetsop), raw
  173730, // Yokan (adzuki-bean-and-sugar jelly)
  168478, 168479, 170540, 168477, 170131, 168481, 168480, 169300, // Succotash (corn + limas)
  173765, 173769, 175216, 175215, 173767, 175217, 174293, 174295,
  173768, 173766, 172446, 172456, 2257044, // soy milk (flavour/fortification variants; plain unsweetened 1999630 kept)
  ...SWEEP_DROP_IDS, // curation-sweep removals (usda-curation-drop.json)
]);

export function isExcludedFood(food) {
  if (SCRAPPED_IDS.has(food.fdcId)) return true;
  if (EXCLUDED_CATEGORIES.has(food.category)) return true;
  const desc = food.description || '';
  if (EXCLUDED_DESCRIPTION_RE.test(desc)) return true;
  if (SNACK_LEAD_RE.test(desc)) return true;
  if (EXCLUDED_PREP_RE.test(desc)) return true;
  if (SWEETENED_RE.test(desc) && !/not\s+sweetened/i.test(desc)) return true;
  if (FORTIFIED_RE.test(desc) && !/not\s+fortified/i.test(desc)) return true;
  if (EXCLUDED_FORM_RE.test(desc)) return true;
  if (EXCLUDED_FAT_RE.test(desc)) return true;
  if (ENRICHED_RE.test(desc)) return true;
  // Drop dairy milk + all buttermilk, but keep curated plant milks (which are
  // renamed to lead with "Milk", so they would otherwise match here).
  if (MILK_DROP_RE.test(desc) && !PLANT_MILK_IDS.has(food.fdcId)) return true;
  if (/^potato/i.test(desc) && POTATO_PRODUCT_RE.test(desc)) return true;
  if (GROUP_PRUNE_CATEGORIES.has(food.category) && isExcludedGroup(desc)) return true;
  // In "Soups, Sauces, and Gravies": drop gravies (often meat-based) and soups
  // (composite dishes) — but keep soup broths/stocks/bouillon (real cooking
  // liquids). Sauces and dips stay.
  if (food.category === 'Soups, Sauces, and Gravies') {
    const lead = desc.split(/[,(]/)[0];
    if (/\bgrav(y|ies)\b/i.test(lead)) return true;
    if (/\bsoups?\b/i.test(lead) && !/\b(broth|stock|bouillon|consomm)/i.test(desc)) return true;
  }
  return false;
}

/** Final decision: drop this food from the generic dataset? */
export function shouldDrop(food) {
  if (KEEP_IDS.has(food.fdcId)) return false;
  // Curated national-table records (`source` set) are hand-picked and re-injected by
  // serializeFoods; the USDA-name rules (e.g. the dairy-milk filter) don't apply to them.
  if (food.source) return false;
  if (EXCLUDE_IDS.has(food.fdcId)) return true;
  if (SUPERSEDED_IDS.has(food.fdcId)) return true;
  if (CURATION_DROP_IDS.has(food.fdcId)) return true;
  if (isExcludedFood(food)) return true;
  return isBranded(food);
}

const SCORING_PATH = fileURLToPath(new URL('../src/data/food-scoring.json', import.meta.url));
const POLYPHENOL_PATH = fileURLToPath(new URL('../src/data/polyphenols.json', import.meta.url));
const CROSSWALK_PATH = fileURLToPath(new URL('../src/data/phenol-crosswalk.json', import.meta.url));

/** fdcIds carrying a curated score datum — GI/FVL (food-scoring.json) or a polyphenol
 *  value (polyphenols.json, and the phenol-crosswalk.json that generates it) — which the
 *  branded/category filter must never drop, or that datum would be orphaned. The data
 *  files also hold `_doc`/`_source` meta keys; those are non-integer and skipped. */
export function curatedIds() {
  const ids = new Set();
  const add = (path, fromValues) => {
    let obj;
    try { obj = JSON.parse(readFileSync(path, 'utf8')); } catch { return; }
    // Crosswalk values are an fdcId or a list of them; `_absent` holds rule → [fdcId] lists.
    const vals = fromValues
      ? [...Object.values(obj), ...Object.values(obj._absent ?? {})].flat()
      : Object.keys(obj);
    for (const x of vals) {
      const n = Number(x);
      if (Number.isInteger(n)) ids.add(n);
    }
  };
  add(SCORING_PATH, false);    // keys: fdcId → { gi, fvl }
  add(POLYPHENOL_PATH, false); // keys: fdcId → { polyphenol subclasses }
  add(CROSSWALK_PATH, true);   // values: Phenol-Explorer name → fdcId | [fdcId]
  return ids;
}

// Volume unit → millilitres (mirror of src/core/units.ts ML_PER, US customary)
// plus the volume aliases that appear in USDA portion labels. Density work only
// ever concerns volume; a mass portion's grams are already absolute.
const ML_PER = {
  milliliter: 1, centiliter: 10, deciliter: 100, liter: 1000,
  teaspoon: 4.92892, tablespoon: 14.7868, 'fluid ounce': 29.5735,
  cup: 236.588, pint: 473.176, quart: 946.353, gallon: 3785.41,
};
const VOL_ALIASES = {
  ml: 'milliliter', millilitre: 'milliliter', milliliters: 'milliliter', millilitres: 'milliliter',
  cl: 'centiliter', dl: 'deciliter', l: 'liter', litre: 'liter', liters: 'liter', litres: 'liter',
  tsp: 'teaspoon', teaspoons: 'teaspoon', tbsp: 'tablespoon', tbs: 'tablespoon', tablespoons: 'tablespoon',
  c: 'cup', cups: 'cup', 'fl oz': 'fluid ounce', 'fl-oz': 'fluid ounce', 'fluid ounces': 'fluid ounce',
  pt: 'pint', pints: 'pint', qt: 'quart', quarts: 'quart', gal: 'gallon', gallons: 'gallon',
};

/** Canonical volume-unit id for a portion-label phrase, or null when not a volume. */
function canonVolUnit(phrase) {
  const u = phrase.trim().toLowerCase().replace(/\.+$/, '');
  const c = VOL_ALIASES[u] ?? u;
  return c in ML_PER ? c : null;
}

const MASS_CANON = new Set(['gram', 'kilogram', 'ounce', 'pound', 'milligram', 'microgram']);
const MASS_ALIASES = {
  g: 'gram', grams: 'gram', gr: 'gram', gramme: 'gram', grammes: 'gram',
  kg: 'kilogram', kilograms: 'kilogram', kilo: 'kilogram',
  oz: 'ounce', ounces: 'ounce', lb: 'pound', lbs: 'pound', pounds: 'pound',
  mg: 'milligram', milligrams: 'milligram', mcg: 'microgram', micrograms: 'microgram',
};
function isMassUnit(phrase) {
  const u = phrase.trim().toLowerCase().replace(/\.+$/, '');
  return MASS_CANON.has(MASS_ALIASES[u] ?? u);
}

/**
 * Classify a portion label: 'volume' (cup/tbsp/…), 'mass' (oz/lb/…), or 'count'
 * (everything else — "1 large", "1 clove", "1 slice"). Only count portions are
 * kept in the dataset: volume is carried by the derived per100g density and mass
 * portions are never read (a mass ingredient weighs straight from its unit).
 */
function portionDimension(label) {
  const m = /^\s*([\d.]+(?:\s*\/\s*[\d.]+)?)\s+(.+?)\s*$/.exec(label);
  if (!m) return 'count';
  const phrase = m[2].split(/[,(]/)[0].trim();
  // Scan the whole phrase and each word, so a unit anywhere is caught ("fl oz"
  // as a phrase; "cup" inside "serving 1/4 cup"). Volume is tested before mass so
  // "fl oz" reads as volume, not the "oz" → mass it also contains.
  const tokens = [phrase, ...phrase.split(/\s+/)];
  if (tokens.some((t) => canonVolUnit(t))) return 'volume';
  if (tokens.some((t) => isMassUnit(t))) return 'mass';
  return 'count';
}

/**
 * A portion label that measures a different basis than the food's own volume — a
 * yield/conversion reference ("1 cup, dry, yields"=cooked weight; "1 cup in shell,
 * edible yield"; "1 pint as purchased, yields"; "1 cup, with pits, yields") rather
 * than "X volume of THIS food weighs Y". These give wrong densities, so they're
 * skipped in favour of a clean volume portion. A "dry" measure is a mismatch only
 * for a food that is itself cooked/prepared — a genuinely-dry food's "dry" cup is
 * its real density (crispy chow-mein noodles, instant-coffee powder).
 */
function isBasisMismatch(label, description) {
  if (/\byields?\b|\bas purchased\b|\bin shell\b|\bwith pits\b/i.test(label)) return true;
  if (/\bdry\b/i.test(label) && /\b(cooked|prepared)\b/i.test(description ?? '')) return true;
  return false;
}

/**
 * Density (g/ml) from a food's own USDA portions: the first portion that parses
 * to an amount + a volume unit fixes it (volume↔volume is exact, so the food's
 * reference portion supplies the density for every other volume unit). Yield/basis
 * references are skipped (see isBasisMismatch). Never guessed — returns null when
 * the food lists no usable volume portion.
 */
function volumeDensity(portions, description) {
  for (const p of portions ?? []) {
    if (isBasisMismatch(p.label, description)) continue;
    const m = /^\s*([\d.]+(?:\s*\/\s*[\d.]+)?)\s+(.+?)\s*$/.exec(p.label);
    if (!m || !Number.isFinite(p.grams) || p.grams <= 0) continue;
    const raw = m[1].replace(/\s/g, '');
    const amount = raw.includes('/') ? Number(raw.split('/')[0]) / Number(raw.split('/')[1]) : Number(raw);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    // Drop a trailing descriptor ("cup, packed", "cup slices (1\" dia)") then,
    // if the whole phrase isn't a unit, retry on its first word ("cup").
    const phrase = m[2].split(/[,(]/)[0].trim();
    const unit = canonVolUnit(phrase) ?? canonVolUnit(phrase.split(/\s+/)[0]);
    if (unit) return p.grams / (amount * ML_PER[unit]);
  }
  return null;
}

/**
 * Volume that 100 g occupies, in cup/fl-oz/tsp/tbsp (a burnt-in density table).
 * Stored at full precision — data is never rounded; any rounding happens only at
 * display time. (Rounding here would both lose precision and drift the fields
 * against each other on re-derivation.)
 */
function per100gFields(gPerMl) {
  const mlPer100g = 100 / gPerMl;
  return {
    cup: mlPer100g / ML_PER.cup,
    flOz: mlPer100g / ML_PER['fluid ounce'],
    tsp: mlPer100g / ML_PER.teaspoon,
    tbsp: mlPer100g / ML_PER.tablespoon,
  };
}

// Curated density overrides (g/ml) for the rare food whose only USDA volume
// portion is a known-bad measure that volumeDensity can't otherwise avoid. Unlike
// a derived density these come from external references, so each carries a source —
// the one sanctioned exception to "density only from the food's own USDA portion".
const DENSITY_OVERRIDES = new Map([
  // Spearmint, fresh (173475): USDA's only volume portion, "2 tbsp = 11.4 g"
  // (≈91 g/cup, 0.385 g/ml), is a packed/minced measure ~3× too dense for fresh
  // mint. Chopped fresh mint is ~25 g/cup, matching peppermint (0.108 g/ml) and
  // culinary references (cookitsimply, coolconversion); use that.
  [173475, 0.108],
  // "Peanut butter, creamy" (2262072, Foundation) lists no USDA volume portion, so
  // a tbsp/cup amount can't be weighed; use the density its 10 SR Legacy peanut-
  // butter siblings share (~1.082 g/ml ≈ 258 g/cup, e.g. 172471).
  [2262072, 1.082],
  // "Cream, heavy" (2346386, Foundation) lists no usable volume portion, so a "1 cup"
  // amount can't be weighed and defaulted far too light (whipped-cream density). Heavy
  // cream (~36% fat) is a fluid ~0.994 g/ml ≈ 235 g/cup (USDA SR "Cream, fluid, heavy
  // whipping" 170859; engineeringtoolbox); use the fluid density, not the whipped one.
  [2346386, 0.994],
]);

/**
 * Compact food record with a deterministic key order, a burnt-in `per100g`
 * density (when derivable), and only the COUNT portions retained — volume is
 * carried by per100g and mass portions are never read, so dropping them sheds
 * redundant data without losing any capability. Idempotent: on a food whose
 * volume portions were already dropped, the stored per100g is carried through
 * verbatim (re-deriving it from the rounded cup would drift the other fields).
 */
function normalizeFood(f) {
  const description = PLANT_MILK_IDS.has(f.fdcId) ? renamePlantMilk(f.description) : f.description;
  const { n, gapFill } = applyGapFills(f);
  const out = { fdcId: f.fdcId, description, n };
  if (f.category) out.category = f.category;
  if (f.source) out.source = f.source; // provenance for a non-USDA (national-table) record
  if (f.secondary) out.secondary = true; // a supplementary national record (national-foods.json)
  // Burnt-in NOVA processing group (1–4): a curated override, else the rule-based
  // estimate from the (possibly renamed) name + category. Always present so the
  // recipe processing score can energy-weight every matched food.
  out.nova = NOVA_OVERRIDES[f.fdcId]?.nova ?? classifyNova(out);
  const d = DENSITY_OVERRIDES.get(f.fdcId) ?? volumeDensity(f.portions, f.description);
  if (d && Number.isFinite(d) && d > 0) out.per100g = per100gFields(d);
  // Once volume portions have been dropped there is nothing to re-derive from, so
  // carry a previously-computed density through verbatim (keeps re-cleans idempotent
  // and avoids precision loss from reconstructing it via the rounded cup value).
  else if (f.per100g) out.per100g = f.per100g;
  const counts = (f.portions ?? []).filter((p) => portionDimension(p.label) === 'count');
  if (counts.length) out.portions = counts;
  if (gapFill) out.gapFill = gapFill;
  return out;
}

// Gap-filled nutrient values (fdcId → field → [value, provenance]), generated by
// scripts/fill-nutrient-gaps.mjs from analysed same-food sources and exact rules.
// Layered on here so every write path (re-clean, fresh ingest) re-applies them.
const GAP_FILLS_PATH = fileURLToPath(new URL('../src/data/nutrient-gap-fills.json', import.meta.url));
const GAP_FILLS = existsSync(GAP_FILLS_PATH) ? JSON.parse(readFileSync(GAP_FILLS_PATH, 'utf8')) : {};

/**
 * A food's nutrient vector with its gap fills applied: previously filled fields (listed
 * in `gapFill`) are stripped back to the original values first, then each fill is
 * written only where the original value is missing — a measured value is never
 * overwritten. Returns the vector and the `gapFill` provenance map (field → source), or
 * no `gapFill` when nothing was filled.
 */
function applyGapFills(f) {
  const n = { ...f.n };
  for (const k of Object.keys(f.gapFill ?? {})) delete n[k];
  const gapFill = {};
  // A national food's values borrowed from its twins in other tables (twinFill, written by
  // build-national-foods.mjs) come after the reviewed fills.
  for (const [k, [v, prov]] of [...Object.entries(GAP_FILLS[f.fdcId] ?? {}), ...Object.entries(f.twinFill ?? {})]) {
    if (n[k] != null) continue;
    n[k] = v;
    gapFill[k] = prov;
  }
  return Object.keys(gapFill).length ? { n, gapFill } : { n };
}

// Curated non-USDA foods (synthetic fdcId ≥ 9_000_000, well above USDA's range):
// composite ingredients USDA has no generic entry for, e.g. a "seafood mix" whose
// nutrients are the equal-parts mean of real USDA components. They aren't in the
// bulk archives, so serializeFoods re-injects them on every write — otherwise a
// fresh build-usda ingest would drop them.
const CUSTOM_PATH = fileURLToPath(new URL('../src/data/custom-foods.json', import.meta.url));
const CUSTOM_FOODS = JSON.parse(readFileSync(CUSTOM_PATH, 'utf8'));

// Per-food NOVA processing-group corrections (fdcId → { nova }), layered over the
// rule-based estimate in nova.mjs. Only foods whose name carries no marker the
// rules can see are listed (national-table ferments, plant-milk drink substitutes,
// prepared condiments). The `_doc` meta key is ignored — its value has no `nova`.
const NOVA_OVERRIDE_PATH = fileURLToPath(new URL('../src/data/food-nova-overrides.json', import.meta.url));
const NOVA_OVERRIDES = JSON.parse(readFileSync(NOVA_OVERRIDE_PATH, 'utf8'));

// National-table foods merged into the bundled matcher dataset so the authoring
// picker can match ingredients USDA lacks or proxies badly (mirin, shimeji,
// mascarpone, halloumi, wild garlic, nutritional yeast…) against real national
// composition data:
//   - the `enCurated` subsets of the Japanese MEXT table (japan-foods.json) and the
//     French Ciqual table (france-foods.json), the foods with a hand-curated English
//     name; MEXT's romanised siblings carry no reliable English identity and stay out
//     (a short romaji name that collides with an English word would out-rank the
//     clean USDA generic);
//   - every food of national-foods.json (scripts/build-national-foods.mjs): the
//     reviewed plain ingredients of Ciqual, CoFID, AFCD, the Swiss FCDB and Frida,
//     twins of an existing food already left out.
// They live outside the USDA bulk archives, so serializeFoods drops every
// national-table record it is handed and re-injects these on every write: a food
// removed from a source file leaves the dataset on the next write.
const CURATED_TABLES = ['japan-foods.json', 'france-foods.json'];
const readData = (f) => JSON.parse(readFileSync(fileURLToPath(new URL(`../src/data/${f}`, import.meta.url)), 'utf8'));
const NATIONAL_PATH = fileURLToPath(new URL('../src/data/national-foods.json', import.meta.url));
const REGIONAL_FOODS = [
  // `secondary` marks them for the matcher's supplementary-record penalty (src/core/match.ts).
  ...(existsSync(NATIONAL_PATH) ? readData('national-foods.json').map((f) => ({ ...f, secondary: true })) : []),
  ...CURATED_TABLES.flatMap((f) => readData(f).filter((x) => x.enCurated)),
];

/**
 * Collapse exact-duplicate descriptions to a single record. USDA's newer
 * Foundation analyses re-use the SR Legacy name of the same food (e.g.
 * "Garlic, raw" ships as both 169230 and a Foundation twin), so without this the
 * authoring picker lists the food twice. Keep the most useful twin, ranked:
 *   1. a curated/scored food (never orphan its GI/FVL or a polyphenol value);
 *   2. one carrying energy (a no-energy match silently contributes 0 kcal);
 *   3. the fuller nutrient vector (more fields);
 *   4. a weighable record (burnt-in per100g density);
 *   5. the higher fdcId (Foundation's newer, more complete analysis).
 * Descriptions compare case- and whitespace-insensitively; byte-identical USDA
 * descriptions are the same food, so collapsing them loses no distinct food.
 */
export function dedupeByDescription(foods) {
  const curated = curatedIds();
  const norm = (s) => (s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const rank = (f) => [
    curated.has(f.fdcId) ? 1 : 0,
    f.n?.energyKcal != null ? 1 : 0,
    Object.keys(f.n || {}).length,
    f.per100g ? 1 : 0,
    f.fdcId || 0,
  ];
  const best = new Map();
  for (const f of foods) {
    const k = norm(f.description);
    const cur = best.get(k);
    if (!cur) {
      best.set(k, f);
      continue;
    }
    const a = rank(f);
    const b = rank(cur);
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) {
        if (a[i] > b[i]) best.set(k, f);
        break;
      }
    }
  }
  return [...best.values()];
}

/**
 * Drop records left with no energy even after the Atwater fallback in
 * build-usda — specialised analytical references (a fatty-acid-only oil profile,
 * "0% moisture" dry-basis lab entries) that carry no usable energy and would
 * silently contribute 0 kcal if matched. Their complete sibling stays (e.g.
 * "Oil, olive, salad or cooking" 171413 for olive oil), so no real food is lost.
 * A curated/scored food is never dropped here (it would orphan its GI/FVL or
 * polyphenol datum and abort the build); if one lacks energy, that is a data
 * issue to surface, not a reason to silently remove a hand-chosen reference.
 */
export function dropEnergyless(foods) {
  const curated = curatedIds();
  return foods.filter((f) => f.n?.energyKcal != null || curated.has(f.fdcId));
}

/**
 * Serialize the food list to the committed JSON shape — curated custom foods and
 * curated national-table foods merged in (by fdcId, so a re-clean dedups against
 * custom-foods.json / the regional subset), normalised (burnt-in density attached)
 * and sorted alphabetically by name (fdcId tiebreaker), one food object per line so
 * the (large) diff stays scannable. Shared by both write paths (build-usda.mjs,
 * prune-branded.mjs) so they produce identical output.
 */
export function serializeFoods(foods) {
  const byId = new Map(foods.filter((f) => !f.source).map((f) => [f.fdcId, f]));
  for (const c of CUSTOM_FOODS) byId.set(c.fdcId, c);
  for (const r of REGIONAL_FOODS) byId.set(r.fdcId, r); // national-table foods

  const normalized = [...byId.values()]
    .map(normalizeFood)
    .sort((a, b) => (a.description || '').localeCompare(b.description || '', 'en') || (a.fdcId ?? 0) - (b.fdcId ?? 0));
  return `[\n${normalized.map((f) => `  ${JSON.stringify(f)}`).join(',\n')}\n]\n`;
}

/** The custom and national-table foods serializeFoods injects on every write. */
export const injectedFoods = () => [...CUSTOM_FOODS, ...REGIONAL_FOODS];

/** Throw if the filtered set, plus the foods serializeFoods injects, would orphan any curated/scored entry. */
export function assertCuratedPresent(foods) {
  const have = new Set([...foods, ...injectedFoods()].map((f) => f.fdcId));
  const missing = [...curatedIds()].filter((id) => !have.has(id));
  if (missing.length) {
    throw new Error(
      `branded filter would orphan curated ids: ${missing.join(', ')} — add them to ` +
        `KEEP_IDS in scripts/usda-brands.mjs, or remove them from ` +
        `food-scoring.json / polyphenols.json / phenol-crosswalk.json`,
    );
  }
}
