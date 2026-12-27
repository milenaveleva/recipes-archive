import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { euEnergy } from './lib/eu-energy.mjs';
import { classifyNova } from './nova.mjs';
import { layerOrganicAcids } from './lib/organic-acids.mjs';

/**
 * Commercial-brand filter and food-record normaliser for the bundled food database.
 *
 * USDA SR Legacy mixes manufacturer-branded products (candy bars, named
 * smoothies, restaurant dishes, infant formula) in with generic reference
 * foods. They pollute ingredient matching — an "apple" query should never land
 * on "Candies, NESTLE …". The plain-ingredient filter of the food-table merge
 * (scripts/lib/tables/filter.mjs) drops them with the rules here, and
 * `serializeFoods` writes the merged foods in the bundled shape
 * (scripts/build-food-db.mjs, scripts/fill-nutrient-gaps.mjs).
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

// Plant-milk fdcIds, renamed to "Milk, <plant>, …" so they group with (and are
// findable as) milk. USDA names them plant-first ("Soymilk", "Oat milk",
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

// Bulk curation-sweep removals: finished/processed/composite foods (specific
// alcoholic drinks, ice creams, prepared dishes, candied/cured items) with no
// clean reusable pattern of their own. Kept in usda-curation-drop.json with each
// food's description + sweep group for provenance and auditability, like
// usda-exclude.json. Foods that DO share a clean pattern (carbonated, nectar,
// imitation, breaded, drink mixes) are dropped by the filter's rules
// (scripts/lib/tables/filter.mjs), not listed here.
const CURATION_DROP_PATH = fileURLToPath(new URL('./usda-curation-drop.json', import.meta.url));
const SWEEP_DROP_IDS = JSON.parse(readFileSync(CURATION_DROP_PATH, 'utf8')).map((r) => r.fdcId);

// Hand-curated removals: generic-table entries that aren't cooking ingredients —
// spinach pasta, hydrolyzed-vegetable-protein soy sauce, the processed
// broth / bouillon / stock / consommé soup products (canned, condensed, dry,
// cubed, powdered, ready-to-serve, and home-prepared stock), and one-off
// finished/processed products with no clean leading-noun group of their own.
// Ready-to-serve vegetable broth used by recipes (e.g. 171583) is deliberately
// NOT here. (Snacks and toaster pastries are dropped by the filter's rules, not by id.)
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
export function portionDimension(label) {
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
  // "Peanut butter, creamy" (2758989, Foundation) lists no USDA volume portion, so
  // a tbsp/cup amount can't be weighed; use the density its 10 SR Legacy peanut-
  // butter siblings share (~1.082 g/ml ≈ 258 g/cup, e.g. 172471).
  [2758989, 1.082],
  // "Cream, heavy" (2346386, Foundation) lists no usable volume portion, so a "1 cup"
  // amount can't be weighed and defaulted far too light (whipped-cream density). Heavy
  // cream (~36% fat) is a fluid ~0.994 g/ml ≈ 235 g/cup (USDA SR "Cream, fluid, heavy
  // whipping" 170859; engineeringtoolbox); use the fluid density, not the whipped one.
  [2346386, 0.994],
  // Low-sodium soy sauce (172473): its first volume portion, "1 tsp = 4.5 g" (0.913 g/ml), is
  // lighter than water; the same record's "1 cup = 255 g" gives 1.078.
  [172473, 1.078],
  // Vegetable broth, ready to serve (171583): "1 cup = 221 g" (0.934 g/ml) is lighter than water.
  // A broth is water with about 2 % solids (FAO/INFOODS lists vegetable soup at 0.99).
  [171583, 1.0],
]);

/**
 * Compact food record with a deterministic key order, a burnt-in `per100g`
 * density (when derivable), and only the COUNT portions retained — volume is
 * carried by per100g and mass portions are never read, so dropping them sheds
 * redundant data without losing any capability. Idempotent: on a food whose
 * volume portions were already dropped, the stored per100g is carried through
 * verbatim (re-deriving it from the rounded cup would drift the other fields).
 */
export function normalizeFood(f) {
  const description = PLANT_MILK_IDS.has(f.fdcId) ? renamePlantMilk(f.description) : f.description;
  const { n, gapFill } = applyGapFills(f);
  // Total carbohydrate holds the fibre: a table whose carbohydrate reads below its own fibre
  // (rounding, or carbohydrate published without the fibre) gets the fibre as its total.
  if (n.carbs_g != null && n.fiber_g != null && n.fiber_g > n.carbs_g) n.carbs_g = n.fiber_g;
  // Organic acids (src/data/organic-acids.json), out of a by-difference carbohydrate that holds them.
  const carbsWithOrganicAcids = layerOrganicAcids(f, n, ORGANIC_ACIDS, gapFill?.carbs_g != null);
  euEnergyOf(n, gapFill);
  const out = { fdcId: f.fdcId, description, n };
  if (f.category) out.category = f.category;
  if (f.source) out.source = f.source; // the leading table of a non-USDA food, or a custom record's provenance
  if (f.src?.length) out.src = f.src; // every food table that lent the food a value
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
  if (f.fiberMethod) out.fiberMethod = f.fiberMethod; // fibre by AOAC 2011.25, not the classic methods
  if (carbsWithOrganicAcids != null) out.carbsWithOrganicAcids_g = carbsWithOrganicAcids; // the carbohydrate as published, organic acids in
  if (gapFill && Object.keys(gapFill).length) out.gapFill = gapFill;
  return out;
}

/**
 * Every food's energy on one basis: recomputed from its own protein, fat, available carbohydrate
 * (total carbohydrate − fibre − polyols), fibre, polyols, alcohol and organic acids with the Regulation (EU)
 * 1169/2011 Annex XIV factors (scripts/lib/eu-energy.mjs), the basis Nutri-Score 2023 is defined
 * on, whatever conversion the leading table used (USDA's Atwater specific factors, MEXT's
 * composition-based energy …). A food missing protein, fat or carbohydrate keeps its table energy.
 * An energy gap fill gives way to the computed value. Writes into `n` (and `gapFill`) in place.
 */
function euEnergyOf(n, gapFill) {
  if (n.protein_g == null || n.fat_g == null || n.carbs_g == null) return;
  const fibre = n.fiber_g ?? 0;
  const polyol = n.polyol_g ?? 0;
  const e = euEnergy({ protein_g: n.protein_g, fat_g: n.fat_g, availableCarb_g: Math.max(0, n.carbs_g - fibre - polyol), fiber_g: fibre, polyol_g: polyol, alcohol_g: n.alcohol_g ?? 0, organicAcids_g: n.organicAcids_g ?? 0 });
  if (!e) return;
  const sig = (x) => (x === 0 ? 0 : Number(x.toPrecision(4)));
  n.energyKcal = sig(e.energyKcal);
  n.energyKj = sig(e.energyKj);
  if (gapFill) { delete gapFill.energyKcal; delete gapFill.energyKj; }
}

// Organic acids per 100 g (fdcId → { organicAcids_g, source }), generated by
// scripts/build-organic-acids.mjs from the food's Ciqual, Fineli and MEXT records.
const ORGANIC_ACIDS_PATH = fileURLToPath(new URL('../src/data/organic-acids.json', import.meta.url));
const ORGANIC_ACIDS = existsSync(ORGANIC_ACIDS_PATH) ? JSON.parse(readFileSync(ORGANIC_ACIDS_PATH, 'utf8')) : {};

// Gap-filled nutrient values (fdcId → field → [value, provenance]), generated by
// scripts/fill-nutrient-gaps.mjs from analysed same-food sources and exact rules.
// Layered on here so every rebuild of the bundle re-applies them.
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
  for (const [k, [v, prov]] of Object.entries(GAP_FILLS[f.fdcId] ?? {})) {
    if (n[k] != null) continue;
    n[k] = v;
    gapFill[k] = prov;
  }
  return Object.keys(gapFill).length ? { n, gapFill } : { n };
}

// Reviewed NOVA groups (fdcId → { nova, reason }), layered over the rule-based estimate
// in nova.mjs: every food a recipe uses has one (src/core/novaCoverage.test.ts), plus a
// few curated records. The `_doc` meta key is ignored — its value has no `nova`.
const NOVA_OVERRIDE_PATH = fileURLToPath(new URL('../src/data/food-nova-overrides.json', import.meta.url));
const NOVA_OVERRIDES = JSON.parse(readFileSync(NOVA_OVERRIDE_PATH, 'utf8'));

/**
 * Serialize the food list to the committed JSON shape (src/data/usda-foods.json): every food
 * normalised (gap fills layered on, NOVA group and burnt-in density attached) and sorted
 * alphabetically by name (fdcId tiebreaker), one food object per line so the (large) diff stays
 * scannable. Shared by every write path (scripts/build-food-db.mjs, scripts/fill-nutrient-gaps.mjs)
 * so they produce identical output.
 */
export function serializeFoods(foods) {
  const normalized = foods
    .map(normalizeFood)
    .sort((a, b) => (a.description || '').localeCompare(b.description || '', 'en') || (a.fdcId ?? 0) - (b.fdcId ?? 0));
  return `[\n${normalized.map((f) => `  ${JSON.stringify(f)}`).join(',\n')}\n]\n`;
}
