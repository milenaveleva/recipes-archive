#!/usr/bin/env node
/**
 * Give every merged food (scripts/merge-tables.mjs output) all seven FODMAP components per 100 g:
 * fructan_g, gos_g, fructose_g, glucose_g (for the excess-fructose term), lactose_g, sorbitol_g
 * and mannitol_g, each with its provenance.
 *
 * Fill order per food and component, first hit wins:
 *   1. measured  — the food's own table value (the merged record names its "<SOURCE>:<code>").
 *   1b. estimated — lactose of a plain dairy food without one: its total sugars, else its
 *                  carbohydrate (milk sugar is lactose; aged cheeses that fermented it away
 *                  publish 0).
 *   2. borrowed  — the median, per gram of dry matter, of every measured value of the food's
 *                  species (scripts/lib/fodmap/species.mjs): the table values of the merged foods
 *                  of that species and the literature values of scripts/lib/fodmap/sources/,
 *                  scaled to this food's dry matter, so dried, fresh and flour forms share one
 *                  measurement; a compilation row that repeats a paper it draws on has no vote
 *                  (scripts/lib/fodmap/pool.mjs). Literature values on cooked or canned food count
 *                  only for species with no uncooked value above 0 (cooking water leaches GOS and
 *                  fructans, and makes none).
 *   3. borrowed  — the same median over the species' botanical family (then the family's
 *                  fallback family), times the species' processing factor.
 *   4. estimated — none by nature: lactose outside dairy foods, and every plant-only component
 *                  in animal foods, fats and oils, plain sugars and salt, water and spirits, and
 *                  purified isolates and starches (protein isolates, arrowroot and tapioca starch, psyllium).
 *   5. estimated — the median per gram of dry matter over the food's USDA category: every food
 *                  of the category with a measured or species value (the onion family and the
 *                  inulin roots left out as outliers); 0 when the category has none. The
 *                  medians are frozen in scripts/lib/fodmap/category-defaults.json (with the
 *                  foods each was computed from), so a database change never moves them;
 *                  --refreeze-categories recomputes and rewrites that table.
 *
 * A mixed product made with onion or garlic (scripts/lib/fodmap/composites.mjs: sauces, broths,
 * bouillon, curry pastes, pesto, salsa, ketchup, seasoning blends) then adds, to its fructan and
 * GOS from steps 1b–5 (a value measured on the product itself already holds them), its assumed
 * share of each allium ingredient times that ingredient's species value (estimated, source
 * "composite:<rule>"). Such a product never resolves to the allium species itself, so it neither
 * takes nor lends the plain bulb's value.
 *
 *   node scripts/build-fodmap.mjs --merged <dir>/merged.json --out <dir> [--bundled src/data/usda-foods.json] [--refreeze-categories]
 *
 * With --bundled, the bundled foods that have no merged food are filled too (as targets only).
 * A food without a water value takes its species' or category's median water for the
 * dry-matter scaling.
 *     → <dir>/fodmap.json: { "<fdcId>": { v: {field: g/100 g}, q: {field: quality}, s: {field: source}, c: class } }
 *
 * `c` is the food's class for the oligosaccharide cut-off and the drained-water retention of
 * src/core/fodmap.ts: pasta, grain, pulse, nut or other.
 *
 * Progress and the coverage summary go to stderr.
 */
import { readdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { speciesOf, FAMILY_FALLBACK, SPECIES } from './lib/fodmap/species.mjs';
import { compositeOf, INGREDIENTS } from './lib/fodmap/composites.mjs';
import { freezeCategoryDefaults, categoryDefault, categoryKey, serializeCategoryDefaults } from './lib/fodmap/category.mjs';
import { median, COOKED_STATES, supersededBy, ownValue, pooled, borrowQuality, floorHolds, hasDirect, FRACTION } from './lib/fodmap/pool.mjs';
import { SOURCES } from './lib/tables/contract.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const log = (s) => writeSync(2, `${s}\n`);
const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : null);
const mergedFile = opt('--merged');
const outDir = opt('--out');
if (!mergedFile || !outDir) throw new Error('--merged <file> and --out <dir> are required');

export const FIELDS = ['fructan_g', 'gos_g', 'fructose_g', 'glucose_g', 'lactose_g', 'sorbitol_g', 'mannitol_g'];
const PLANT_ONLY = ['fructan_g', 'gos_g', 'sorbitol_g', 'mannitol_g'];
// Tables whose fructan_g holds only inulin or named short-chain parts, not total fructan
// (AFCD's Inulin column, CNF's "Fructans (inulin)", MEXT's kestose/nystose/inulin remarks,
// CREA's "Fruttoligosaccaridi", named FOS):
// a lower bound for the food, never a donor. GOS as raffinose + stachyose is the Monash
// definition the Varney cut-off is set on, so table GOS sums count in full.
const PARTIAL_FRUCTAN = /^(AU-AFCD|CA-CNF|JP-MEXT|IT-CREA):/;
const sourceOf = (f, field) => f.sources?.[field] ?? `${f.source}:${f.code}`;
// CREA publishes raffinose alone as its oligosaccharide (no stachyose or verbascose): a lower
// bound on GOS in the same way.
const PARTIAL_GOS = /^IT-CREA:/;
const isPartial = (f, field) => (field === 'fructan_g' && PARTIAL_FRUCTAN.test(sourceOf(f, field)))
  || (field === 'gos_g' && PARTIAL_GOS.test(sourceOf(f, field)));
const PARTIAL_LABEL = { fructan_g: 'inulin or FOS only', gos_g: 'raffinose only' };
// A value its own table states it copied from another food or estimated (Frida's provenance):
// kept as the food's value under that label, never a donor.
const statedQuality = (f, field) => f.quality?.[field] ?? null;
const FIELDS_ALL = [...FIELDS, 'water_g'];
const factorOf = new Map(SPECIES.map(([id, , , o = {}]) => [id, o.factor ?? 1]));

const r4 = (x) => Math.round(x * 1e4) / 1e4;

log('reading merged foods …');
const merged = JSON.parse(readFileSync(mergedFile, 'utf8'));
/** The food's species, and its composite rule when it is a mixed product made with onion or garlic. */
function resolve(f) {
  f.sp = speciesOf(f.name, f.category);
  f.comp = compositeOf(f.name);
  if (f.comp && f.sp?.family === 'allium') f.sp = null;
  return f;
}
for (const f of merged) resolve(f);

// Bundled foods the merged list does not hold (src/data/usda-foods.json records with no merged
// home: cooked forms, branded and custom records) are filled the same way, as targets only: they
// take values from the pools but lend none.
const bundledFile = opt('--bundled');
const targets = [...merged];
if (bundledFile) {
  const home = new Set(merged.flatMap((f) => [f.fdcId, ...(f.aliases ?? [])]));
  const orphans = JSON.parse(readFileSync(`${HERE}lib/tables/repoint-orphans.json`, 'utf8'));
  for (const id of Object.keys(orphans)) home.add(Number(id));
  for (const b of JSON.parse(readFileSync(bundledFile, 'utf8'))) {
    if (home.has(b.fdcId)) continue;
    const per100g = Object.fromEntries([...FIELDS_ALL, 'sugar_g', 'carbs_g'].filter((k) => b.n?.[k] != null).map((k) => [k, b.n[k]]));
    targets.push(resolve({ fdcId: b.fdcId, source: b.source ?? 'US-FDC', code: String(b.fdcId), name: b.description, category: b.category ?? null, per100g, sources: {} }));
  }
  log(`  ${targets.length - merged.length} bundled foods outside the merged list to fill`);
}

// --- literature sources → normalised components
const SRC = `${HERE}lib/fodmap/sources/`;
const lit = [];
/** A printed range "[0,1 - 0,27]" as [0.1, 0.27]; null when an end is not a number (nd, tr). */
const numericRange = (s) => {
  const m = /^\[\s*(\d+(?:[.,]\d+)?)\s*-\s*(\d+(?:[.,]\d+)?)\s*\]$/.exec(s ?? '');
  return m ? [m[1], m[2]].map((x) => Number(x.replace(',', '.'))) : null;
};
const compiles = {};  // compilation → the source files it draws on
for (const file of readdirSync(SRC).filter((x) => x.endsWith('.json')).sort()) {
  const src = JSON.parse(readFileSync(SRC + file, 'utf8'));
  const id = file.replace(/\.json$/, '');
  if (src.compiles) compiles[id] = src.compiles;
  for (const food of src.foods) {
    const v = {};
    // Only a total-fructan assay counts: FOS or inulin alone understate wheat and onion
    // fructans, so a source giving only those lends no fructan value.
    if (food.fructan_g != null) v.fructan_g = food.fructan_g;
    // GOS is raffinose + stachyose, the Monash definition the Varney cut-off is set on: verbascose
    // and ajugose are recorded in the sources but not counted.
    const parts = ['raffinose_g', 'stachyose_g'].filter((k) => food[k] != null);
    const gos = food.gos_g ?? (parts.length ? parts.reduce((s, k) => s + food[k], 0) : null);
    if (gos != null) v.gos_g = gos;
    for (const k of ['fructose_g', 'glucose_g', 'lactose_g', 'sorbitol_g', 'mannitol_g']) if (food[k] != null) v[k] = food[k];
    if (!Object.keys(v).length) continue;
    lit.push({ ref: id, name: food.name, state: food.state ?? 'raw', basis: food.basis ?? 'fresh', moisture: food.moisture_g ?? null, v, sp: speciesOf(food.name, null),
      // Components the source prints as a trace: two sources printing one print the same value.
      trace: food.fructanTrace || /Fructan "tr"/.test(food.note ?? '') ? ['fructan_g'] : [],
      range: { fructan_g: numericRange(food.rangeFructan) } });
  }
}
for (const [id, primaries] of Object.entries(compiles)) {
  for (const p of primaries) if (!lit.some((l) => l.ref === p)) throw new Error(`${id}.json compiles "${p}", which is not a source file`);
}
log(`  ${lit.length} literature foods, ${lit.filter((l) => l.sp).length} resolved to a species`);

// --- water per species and state class, to put literature values on a dry-matter basis
const DRY_STATES = new Set(['dried', 'flour', 'roasted']);
// Drinks, oils, pastes and sauces made from a species are not the species itself: they take its
// values but lend none, and their water says nothing about the plain food's.
const DERIVED = /\b(drink|beverage|milk|juice|nectar|oil|butter|paste|sauce|spread|syrup|molasses|jam|marmalade|jelly|soup|broth|stock|dashi|tea|vinegar|wine|beer|liqueur|cider|tsukudani)\b/i;
const DRY_NAME = /\b(dry|dried|flour|powder|powdered|instant|meal|flakes|molasses|concentrate)\b/i;
const DRINK = /\b(drink|beverage|milk|juice|broth|stock|tea)\b/i;
const plain = (f) => !DERIVED.test(f.name) || f.sp?.derived === true;
// Merged foods named cooked or canned count as cooked values, like the literature's cooked states.
const COOKED_NAME = /\b(cooked|boiled|canned|drained|steamed|simmered|stewed|fried|roasted|rehydrated|desalted)\b/i;
const SNACK = /\b(cakes?|thins|crackers?|biscuits?|cookies?|chips|crisps|bars?|muesli|granola|cereal)\b/i;
const waterBy = new Map();
for (const f of merged) {
  if (!f.sp || f.per100g.water_g == null || !plain(f)) continue;
  const cls = f.per100g.water_g < 30 ? 'dry' : COOKED_NAME.test(f.name) ? 'cooked' : 'fresh';
  const k = `${f.sp.id}|${cls}`;
  if (!waterBy.has(k)) waterBy.set(k, []);
  waterBy.get(k).push(f.per100g.water_g);
}
const DEFAULT_WATER = { dry: 10, fresh: 85, cooked: 70 };
// Families whose plain "raw" food is sold dry: nuts, seeds, grains and dried pulses.
const DRY_FAMILIES = new Set(['nut', 'nut-gos', 'seed', 'groundnut', 'coconut', 'pulse', 'wheat', 'rice', 'oat', 'maize', 'millet', 'pseudocereal', 'gluten', 'spice']);
function litWater(l) {
  if (l.basis === 'dry') return 0;
  if (l.moisture != null) return l.moisture;
  // Bread and gnocchi are sold moist; every other "as sold" food in the sources is a dry grain product.
  const cls = l.state === 'as-sold' ? (/^(bread|gnocchi)/.test(l.sp?.id ?? '') ? 'fresh' : 'dry')
    : DRY_STATES.has(l.state) ? 'dry' : COOKED_STATES.has(l.state) ? 'cooked'
    : DRY_FAMILIES.has(l.sp?.family) ? 'dry' : 'fresh';
  for (const c of [cls, 'dry', 'fresh', 'cooked']) {
    const ws = l.sp && waterBy.get(`${l.sp.id}|${c}`);
    if (ws?.length) return median(ws);
  }
  return DEFAULT_WATER[cls];
}

// --- pools of measured values per gram of dry matter: species, family, category
const pools = { species: new Map(), family: new Map() };
const push = (map, key, field, entry) => {
  if (!key) return;
  const m = map.get(key) ?? map.set(key, {}).get(key);
  (m[field] ??= []).push(entry);
};
for (const f of merged) {
  const w = f.per100g.water_g;
  if (w == null || w >= 99.5 || !plain(f)) continue;
  for (const field of FIELDS) {
    const v = f.per100g[field];
    if (v == null || isPartial(f, field) || statedQuality(f, field)) continue;
    const e = { dm: v / (100 - w), share: (100 - w) / 100, ref: sourceOf(f, field), cooked: COOKED_NAME.test(f.name) };
    if (f.sp) { push(pools.species, f.sp.id, field, e); push(pools.family, f.sp.family, field, e); }
  }
  // Fructose and glucose lend only as a pair measured on one sample.
  const pf = f.per100g.fructose_g, pg = f.per100g.glucose_g;
  if (f.sp && pf != null && pg != null && sourceOf(f, 'fructose_g') === sourceOf(f, 'glucose_g') && !statedQuality(f, 'fructose_g') && !statedQuality(f, 'glucose_g')) {
    const e = { f: pf / (100 - w), g: pg / (100 - w), share: (100 - w) / 100, ref: sourceOf(f, 'fructose_g'), cooked: COOKED_NAME.test(f.name) };
    push(pools.species, f.sp.id, 'sugars', e); push(pools.family, f.sp.family, 'sugars', e);
  }
}
// A drink, sauce or snack made from a species says nothing about the plain species.
const lenders = lit.filter((l) => plain(l) && !SNACK.test(l.name));
const superseded = supersededBy(lenders, compiles);
for (const l of lenders) l.own = Object.fromEntries(Object.keys(l.v).map((field) => [field, ownValue(l, field, lenders, compiles)]));
for (const l of lenders) {
  const w = litWater(l);
  const cooked = COOKED_STATES.has(l.state);
  for (const [field, v] of Object.entries(l.own)) {
    const e = { dm: v / (100 - w), share: (100 - w) / 100, ref: l.ref, cooked, superseded: superseded(l, field), fraction: FRACTION.test(l.name) };
    if (l.sp) { push(pools.species, l.sp.id, field, e); push(pools.family, l.sp.family, field, e); }
  }
  if (l.sp && l.v.fructose_g != null && l.v.glucose_g != null) {
    const e = { f: l.v.fructose_g / (100 - w), g: l.v.glucose_g / (100 - w), share: (100 - w) / 100, ref: l.ref, cooked };
    push(pools.species, l.sp.id, 'sugars', e); push(pools.family, l.sp.family, 'sugars', e);
  }
}
/**
 * The donor pair of a fructose + glucose pool: the one donor whose excess fructose per g dry
 * matter is the median (the lower middle one of an even count), so the two values come from one
 * sample and the excess is one that was measured.
 */
function pooledPair(entries) {
  if (!entries?.length) return null;
  const raw = entries.filter((e) => !e.cooked);
  const use = (raw.length ? raw : entries).slice().sort((a, b) => (a.f - a.g) - (b.f - b.g) || a.ref.localeCompare(b.ref));
  const e = use[(use.length - 1) >> 1];
  const refs = [...new Set(use.map((x) => x.ref.split(':')[0]))].sort();
  return { f: e.f, g: e.g, share: e.share, n: use.length, refs, donor: e.ref };
}
/**
 * The dry share a borrowed value is scaled to: the food's own, except that a fresh food borrowing
 * from a wetter relative is lifted at most twice the donors' dry share (a high-dry-matter variety
 * does not hold proportionally more of every component); a dried, flour or powder form of the
 * same food scales fully.
 */
const DM_CAP = 2;
function scaledShare(f, dmShare, donorShare) {
  const dryForm = DRY_NAME.test(f.name) || (f.per100g.water_g != null && f.per100g.water_g < 30);
  return !dryForm && donorShare > 0 && dmShare > DM_CAP * donorShare ? DM_CAP * donorShare : dmShare;
}

// --- none by nature
const ANIMAL = /Finfish|Shellfish|Pork|Beef|Poultry|Lamb|Sausages|Egg/;
const isDairy = (f) => /Dairy/.test(f.category ?? '') && !/substitute/i.test(f.category ?? '') && !/\beggs?\b/i.test(f.name);
const isEgg = (f) => /\beggs?\b|\byolk|\balbumen/i.test(f.name) && /Dairy|Egg/.test(f.category ?? '');
const MILKY = /\b(milk|cream|cheese|butter|yog(h)?urt|yogourt|whey|ghee|kefir|curd|quark|skyr|lactose)\b/i;
const INERT = /^((common|table|sea|kosher|rock|iodi[sz]ed|himalayan|flaky) )?salt\b|^(water|mineral water|beverages, water|sugar|white sugar|granulated sugar|cane sugar|caster sugar|icing sugar|powdered sugar|gelatin|vodka|gin|whisky|whiskey|rum|brandy|shochu|spirits?)\b|^(leavening agents?, )?(baking soda|bicarbonate of soda|sodium bicarbonate|baking powder|cream of tartar)\b/i;
// Purified compounds and starches: the extraction leaves no oligosaccharides or polyols. Baking
// powder's starch carrier is such a starch.
const PURIFIED = /\b(protein isolate|collagen|creatine|liquid smoke|(arrowroot|tapioca) (flour|starch|powder)|corn ?starch|(maize|corn|potato|rice|wheat|pea) starch|psyllium)\b/i;
// A flavouring extract (vanilla, almond, peppermint) is the flavour taken up in alcohol and water,
// used by the teaspoon: it carries none of the plant's oligosaccharides or polyols, and its sugars
// are the sugar added to it.
const EXTRACT = /\b(vanilla|almond|peppermint|mint|lemon|orange|coffee|rum|anise) (extract|essence)\b|\bextract, (vanilla|almond|peppermint)\b|^vanilla extract\b/i;
function zeroReason(f, field) {
  const cat = f.category ?? '';
  if (field === 'lactose_g' && !isDairy(f) && !MILKY.test(f.name)) return 'non-dairy';
  if (field === 'lactose_g' && /Dairy substitutes/.test(cat)) return 'non-dairy';
  if (!PLANT_ONLY.includes(field)) {
    if (field !== 'lactose_g' && (ANIMAL.test(cat) || isEgg(f) || /Fats and Oils/.test(cat))) return 'animal or fat';
    if (INERT.test(f.name) || /\b(collagen|creatine|liquid smoke)\b/i.test(f.name)) return 'inert';
    if (EXTRACT.test(f.name) && (field === 'fructose_g' || field === 'glucose_g')) return 'extract';
    return null;
  }
  if (PURIFIED.test(f.name)) return 'purified';
  if (EXTRACT.test(f.name)) return 'extract';
  // Yeast is a fungus: it makes no fructans or raffinose-family oligosaccharides (its invertase
  // and the brewing break the plant ones down).
  if ((field === 'fructan_g' || field === 'gos_g') && f.sp?.id === 'yeast') return 'fungal';
  // Koji fermentation hydrolyses the soybean's raffinose and stachyose (fermented soybeans fall
  // below detection, Sarkar 1997; Aspergillus oryzae removes 95 % of soybean stachyose and 87 %
  // of its raffinose in 36 h, Chen 2025), so miso, doenjang and soy sauce, brewed from the same
  // koji over months, keep no GOS. Their wheat's fructans are not known to go, so they stay.
  if (field === 'gos_g' && FERMENTED_SOY_PASTE.test(f.name) && !/\bpickled\b/i.test(f.name)) return 'fermented';
  if (ANIMAL.test(cat) || isEgg(f) || isDairy(f)) return 'animal';
  if (/Fats and Oils/.test(cat)) return 'fat';
  if (INERT.test(f.name)) return 'inert';
  return null;
}

const FERMENTED_SOY_PASTE = /\b(miso|doenjang|soybean paste|soy sauce|shoyu|tamari)\b/i;

const GRAIN_FAMILIES = new Set(['wheat', 'rice', 'oat', 'maize', 'millet', 'pseudocereal', 'gluten']);
/** pasta | grain | pulse | pulse-product | nut | other (src/core/fodmap.ts FodmapFoodClass). */
function classOf(f) {
  if (f.sp && (f.sp.id.startsWith('pasta') || f.sp.id === 'rice-noodle')) return 'pasta';
  if (f.sp && GRAIN_FAMILIES.has(f.sp.family)) return 'grain';
  if (f.sp && f.sp.family === 'pulse') return 'pulse';
  if (f.sp && ['soy-product', 'soymilk', 'groundnut'].includes(f.sp.family)) return 'pulse-product';
  if (f.sp && ['nut', 'nut-gos', 'seed', 'coconut'].includes(f.sp.family)) return 'nut';
  if (f.sp) return 'other';
  const cat = f.category ?? '';
  if (/Cereal|Baked|Breakfast/.test(cat)) return 'grain';
  if (/Legumes/.test(cat)) return 'pulse';
  if (/Nut and Seed/.test(cat)) return 'nut';
  return 'other';
}

// --- category defaults: the median per gram of dry matter over every food of the category with a
// measured or species value (first pass below), leaving out the onion family and the inulin roots,
// whose fructans are exceptional and would lift every unknown herb or vegetable.
const OUTLIER_FAMILIES = new Set(['allium', 'inulin-root']);
const JAM = /\b(jams?|preserves|marmalades?|fruit spreads?)\b/i;
const categoryPool = new Map();

// Water for a food that publishes none: its species' median (the dry class for a food named
// dry, dried, flour or powder), else its category's median, so it still scales by dry matter.
const categoryWater = new Map();
for (const f of merged) {
  if (f.per100g.water_g == null || !plain(f)) continue;
  if (!categoryWater.has(f.category)) categoryWater.set(f.category, []);
  categoryWater.get(f.category).push(f.per100g.water_g);
}
function dryShareOf(f) {
  let w = f.per100g.water_g;
  // A drink made from a species is mostly water: its category's water first.
  if (w == null && DRINK.test(f.name) && !DRY_NAME.test(f.name) && !f.sp?.derived && categoryWater.get(f.category)?.length) w = median(categoryWater.get(f.category));
  if (w == null && f.sp) {
    // A food named dry or concentrated takes only a dry species water, else its category's.
    const order = DRY_NAME.test(f.name) ? ['dry'] : ['fresh', 'dry', 'cooked'];
    for (const c of order) {
      const ws = waterBy.get(`${f.sp.id}|${c}`);
      if (ws?.length) { w = median(ws); break; }
    }
  }
  if (w == null && categoryWater.get(f.category)?.length) w = median(categoryWater.get(f.category));
  return w != null && w < 100 ? (100 - w) / 100 : null;
}

// Sweetened or flavoured dairy: its sugars are not all lactose.
const SWEETENED = /\b(sweeten\w*|sugar\w*|flavou?r\w*|fruit\w*|chocolate|cocoa|vanilla|honey|maple|ice cream|dessert|pudding|custard|eggnog|shakes?|smoothie|frozen yog\w*|condensed|caramel|dulce|jam|strawberr\w*|raspberr\w*|blueberr\w*|cherr\w*|peach\w*|banana|mango|apple|lemon|coffee|mocha|cereal|granola)\b/i;

/** A partial table value (inulin only, or raffinose alone) is a floor: it wins when the borrowed total is lower. */
function applyFloor(rec, field) {
  const fl = rec.floor?.[field];
  if (fl && fl.v > rec.v[field]) { rec.v[field] = fl.v; rec.q[field] = 'lower-bound'; rec.s[field] = `${fl.s} (${PARTIAL_LABEL[field]}, lower bound)`; tally[field].floor++; }
}

// --- fructose and glucose as one pair. Excess fructose is the difference of the two, so they are
// taken from one analysis: the food's own pair when one table gave both, else the pair of one of
// its member records (the table that gave its fructose first), else a donor's pair.
log('reading the member tables\' fructose and glucose pairs …');
const SUGAR_PAIRS = new Map();
for (const id of Object.keys(SOURCES)) {
  const { readTable } = await import(new URL(`./lib/tables/${id}.mjs`, import.meta.url).href);
  for (const r of await readTable({ root: `${HERE}data-raw/tables/${id}/` })) {
    const p = r.per100g ?? {};
    if (p.fructose_g != null && p.glucose_g != null) SUGAR_PAIRS.set(`${r.source}:${r.code}`, { f: p.fructose_g, g: p.glucose_g, w: p.water_g ?? null });
  }
}
for (const c of JSON.parse(readFileSync(`${HERE}../src/data/custom-foods.json`, 'utf8'))) {
  const p = c.per100g ?? c.n ?? {};
  if (p.fructose_g != null && p.glucose_g != null) SUGAR_PAIRS.set(`CUSTOM:${c.fdcId}`, { f: p.fructose_g, g: p.glucose_g, w: p.water_g ?? null });
}
log(`  ${SUGAR_PAIRS.size} table records with both fructose and glucose`);
/** The food's measured fructose + glucose pair from one record, on its own water; null when none. */
function sugarPair(f) {
  const p = f.per100g;
  const sf = sourceOf(f, 'fructose_g'), sg = sourceOf(f, 'glucose_g');
  if (p.fructose_g != null && p.glucose_g != null && sf === sg) {
    return { f: p.fructose_g, g: p.glucose_g, s: sf, q: statedQuality(f, 'fructose_g') ?? statedQuality(f, 'glucose_g') ?? 'measured' };
  }
  const tags = [...new Set([p.fructose_g != null ? sf : null, p.glucose_g != null ? sg : null, `${f.source}:${f.code}`, ...(f.members ?? [])].filter(Boolean))];
  for (const tag of tags) {
    const m = SUGAR_PAIRS.get(tag);
    if (!m) continue;
    const k = m.w != null && p.water_g != null && m.w < 100 ? (100 - p.water_g) / (100 - m.w) : 1;
    return { f: r4(m.f * k), g: r4(m.g * k), s: tag, q: 'measured' };
  }
  return null;
}
let pairedFromMember = 0;

// --- fill
const out = {};
const tally = Object.fromEntries(FIELDS.map((f) => [f, { measured: 0, sugars: 0, species: 0, family: 0, zero: 0, category: 0, floor: 0 }]));
for (const f of targets) {
  const dmShare = dryShareOf(f);
  const rec = { v: {}, q: {}, s: {}, c: classOf(f) };
  const pair = sugarPair(f);
  if (pair && !(f.per100g.fructose_g != null && f.per100g.glucose_g != null && sourceOf(f, 'fructose_g') === sourceOf(f, 'glucose_g'))) pairedFromMember++;
  for (const field of FIELDS) {
    if (field === 'fructose_g' || field === 'glucose_g') {
      if (pair) {
        rec.v[field] = field === 'fructose_g' ? pair.f : pair.g; rec.q[field] = pair.q; rec.s[field] = pair.s;
        tally[field].measured++; continue;
      }
      const zero = zeroReason(f, field);
      if (zero) { rec.v[field] = 0; rec.q[field] = 'estimated'; rec.s[field] = `none:${zero}`; tally[field].zero++; continue; }
      // No pair of its own: both from one donor of the species, else of the family.
      let hit = null;
      if (f.sp && dmShare != null) {
        const p = pooledPair(pools.species.get(f.sp.id)?.sugars);
        if (p) hit = { p, s: `species:${f.sp.id} (n ${p.n}; ${p.refs.join(', ')}; pair of ${p.donor})`, t: 'species' };
        let fam = f.sp.family;
        while (!hit && fam) {
          const q = pooledPair(pools.family.get(fam)?.sugars);
          if (q) hit = { p: q, s: `family:${fam} (n ${q.n}; ${q.refs.join(', ')}; pair of ${q.donor})`, t: 'family' };
          fam = FAMILY_FALLBACK[fam];
        }
      }
      if (hit) {
        const share = scaledShare(f, dmShare, hit.p.share);
        rec.v[field] = r4((field === 'fructose_g' ? hit.p.f : hit.p.g) * 100 * share);
        rec.q[field] = borrowQuality(hit.p.refs); rec.s[field] = hit.s; tally[field][hit.t]++; continue;
      }
      rec.v[field] = null; // category default (both from the category), second pass
      continue;
    }
    const own = f.per100g[field];
    if (own != null && !isPartial(f, field)) {
      rec.v[field] = own; rec.q[field] = statedQuality(f, field) ?? 'measured'; rec.s[field] = sourceOf(f, field);
      tally[field].measured++; continue;
    }
    if (own != null) (rec.floor ??= {})[field] = { v: own, s: sourceOf(f, field) };
    // A plain dairy food's sugars (else its carbohydrate) are its lactose; aged cheeses have none left.
    const sug = f.per100g.sugar_g ?? f.per100g.carbs_g ?? null;
    if (field === 'lactose_g' && isDairy(f) && sug != null && !SWEETENED.test(f.name)) {
      rec.v[field] = sug; rec.q[field] = 'estimated'; rec.s[field] = `sugars:${sourceOf(f, 'sugar_g')}`; tally[field].sugars++; continue;
    }
    const zero = zeroReason(f, field);
    // A zero by nature outranks borrowing for components the food cannot hold.
    if (zero) { rec.v[field] = 0; rec.q[field] = 'estimated'; rec.s[field] = `none:${zero}`; tally[field].zero++; continue; }
    let hit = null;
    if (f.sp && dmShare != null) {
      const only = f.sp.prefer?.[field];
      const p = pooled(pools.species.get(f.sp.id)?.[field], only);
      if (p) hit = { v: p.dm * 100 * scaledShare(f, dmShare, p.share), s: `species:${f.sp.id} (n ${p.n}; ${p.refs.join(', ')}${only ? `; ${f.sp.preferNote}` : ''})`, t: 'species', refs: p.refs };
      for (const b of f.sp.borrow) {
        const q = !hit && pooled(pools.species.get(b)?.[field]);
        if (q) hit = { v: q.dm * 100 * scaledShare(f, dmShare, q.share), s: `species:${b} (n ${q.n}; ${q.refs.join(', ')}; borrowed by ${f.sp.id})`, t: 'species', refs: q.refs };
      }
      let fam = f.sp.family;
      while (!hit && fam) {
        const q = pooled(pools.family.get(fam)?.[field]);
        if (q) hit = { v: q.dm * 100 * scaledShare(f, dmShare, q.share) * (factorOf.get(f.sp.id) ?? 1), s: `family:${fam} (n ${q.n}; ${q.refs.join(', ')})`, t: 'family', refs: q.refs };
        fam = FAMILY_FALLBACK[fam];
      }
    }
    if (hit) { rec.v[field] = r4(hit.v); rec.q[field] = borrowQuality(hit.refs); rec.s[field] = hit.s; tally[field][hit.t]++; if (floorHolds(field, f.sp.family, hit.t === 'species' && hasDirect(pools.species.get(f.sp.id)?.[field]))) applyFloor(rec, field); continue; }
    rec.v[field] = null; // category default, second pass
  }
  out[f.fdcId] = rec;
  // A jam borrows its fruit's values over a dry matter that is mostly added sugar, so its
  // borrowed values do not stand for the category's other sweets (sugar, honey, chocolate).
  if (dmShare && !(f.sp && OUTLIER_FAMILIES.has(f.sp.family)) && !(f.sp && JAM.test(f.name))) {
    for (const field of FIELDS) {
      if (rec.v[field] == null || statedQuality(f, field) || rec.s[field]?.startsWith('none:') || rec.s[field]?.startsWith('family:') || rec.s[field]?.endsWith('lower bound)')) continue;
      push(categoryPool, f.category, field, { dm: rec.v[field] / (100 * dmShare), ref: rec.s[field].split(/[: ]/)[0], cooked: false, fdcId: f.fdcId, name: f.name });
    }
  }
}
// The category defaults come from the frozen table, so adding or removing a food never moves
// another food's estimate; --refreeze-categories recomputes the table from this run's pool.
const CATEGORY_FILE = `${HERE}lib/fodmap/category-defaults.json`;
let categoryTable;
if (args.includes('--refreeze-categories')) {
  categoryTable = freezeCategoryDefaults(categoryPool);
  writeFileSync(CATEGORY_FILE, serializeCategoryDefaults(
    'GENERATED by scripts/build-fodmap.mjs --refreeze-categories — the frozen category defaults of the FODMAP build (step 5): per USDA category and component, the median per gram of dry matter (dm), the number of foods (n) and the fdcIds they were computed from (from; names in foods). A food with no measured, species, family or by-nature value takes its category\'s dm × its own dry matter; a category or component not listed takes none (0).',
    categoryTable,
  ));
  log(`  category defaults refrozen → ${CATEGORY_FILE} (${Object.keys(categoryTable).length} categories)`);
} else {
  categoryTable = JSON.parse(readFileSync(CATEGORY_FILE, 'utf8')).categories;
  // Foods this run would add to a category pool: reported, never used until a refreeze.
  let joiners = 0;
  for (const [cat, fields] of categoryPool) {
    const known = new Set(Object.keys(categoryTable[categoryKey(cat)]?.foods ?? {}).map(Number));
    joiners += new Set(Object.values(fields).flat().filter((e) => !known.has(e.fdcId)).map((e) => e.fdcId)).size;
  }
  log(`  category defaults read from the frozen table (${Object.keys(categoryTable).length} categories); ${joiners} foods outside it are not used until --refreeze-categories`);
}
for (const f of targets) {
  const rec = out[f.fdcId];
  const dmShare = dryShareOf(f);
  for (const field of FIELDS) {
    if (rec.v[field] != null) continue;
    const c = categoryDefault(categoryTable, f.category, field);
    rec.v[field] = c && dmShare != null ? r4(c.dm * 100 * dmShare) : 0;
    rec.q[field] = 'estimated';
    rec.s[field] = c ? `category:${f.category} (median of ${c.n})` : 'category:none';
    tally[field].category++;
    applyFloor(rec, field);
  }
  delete rec.floor;
}

// --- a chocolate-coated quark bar (túró rudi, Magija) is filed under sweets, so no dairy step
// reaches it: its lactose is its quark share (about 63 % by label) times the plain quark's.
const CURD_BAR = /\bquark bar\b|\bcurd snack\b|\btúró rudi\b|\bmagija\b/i;
const QUARK_ID = 91000076;
const QUARK_SHARE = 0.63;
for (const f of targets) {
  if (!CURD_BAR.test(f.name) || f.per100g.lactose_g != null || !out[QUARK_ID]) continue;
  const rec = out[f.fdcId];
  rec.v.lactose_g = r4(QUARK_SHARE * out[QUARK_ID].v.lactose_g);
  rec.q.lactose_g = 'estimated';
  rec.s.lactose_g = `composite:curd-bar (quark ${QUARK_SHARE * 100} g per 100 g; quark ${QUARK_ID})`;
}

// --- fresh cheeses keep lactose: they are not ripened, so their whey sugar is not fermented away,
// yet several tables print 0 for them (an aged-cheese convention). A fresh cheese whose value is
// with no non-zero value of its own below what it was measured to hold takes the measurement: fresh (high-moisture) mozzarella the
// Mozzarella di Bufala Campana mean of Facioni 2021 (0.354 g, n 4, HPAEC-PAD), burrata the day-0
// mean of Natrella 2023 (1.48 g, HPLC), ricotta the cow whey ricotta of Paskaš 2019 (4.29 g, n 15).
// Mascarpone has no measured value: it takes the lowest of the fresh cheeses Dodevska 2025 measured
// (2.05 g, enzymatic), an estimate. Low-moisture, part-skim and grated mozzarella are ripened and
// keep their own values.
const FRESH_CHEESE = [
  [/\bburrata\b|\bstracciatella\b/i, 1.48, 'single-source', 'literature:natrella-2023 (burrata, day 0)'],
  [/^(?!.*\b(low[- ]moisture|part[- ]skim|grated|shredded|pizza|smoked|sticks?)\b).*\bmozzarella\b|\bfior di latte\b/i, 0.354, 'single-source', 'literature:facioni-2021 (Mozzarella di Bufala Campana)'],
  [/\bricotta\b/i, 4.29, 'single-source', 'literature:paskas-2019 (cow whey ricotta)'],
  [/\bmascarpone\b/i, 2.05, 'estimated', 'literature:dodevska-2025 (lowest fresh cheese measured)'],
];
let freshCheese = 0;
for (const f of targets) {
  if (!isDairy(f)) continue;
  if (/\b(plant[- ]based|vegan|almond|cashew|soy|lactose[- ]free|filling|pasta|tortellon|ravioli|pizza|sauce|dip)\b/i.test(f.name)) continue;
  const rule = FRESH_CHEESE.find(([re]) => re.test(f.name));
  const rec = out[f.fdcId];
  // A table's own non-zero measurement of the cheese stands; a 0 or a borrowed value below the measurement does not.
  if (!rule || rec.v.lactose_g >= rule[1] || (rec.q.lactose_g === 'measured' && rec.v.lactose_g > 0)) continue;
  rec.v.lactose_g = rule[1]; rec.q.lactose_g = rule[2]; rec.s.lactose_g = rule[3]; freshCheese++;
}
log(`  ${freshCheese} fresh cheeses given their measured lactose (Facioni 2021, Natrella 2023, Paskaš 2019, Dodevska 2025)`);

// --- mixed products with onion or garlic: add the allium ingredients' share
const COMPOSITE_FIELDS = ['fructan_g', 'gos_g'];
/** g of a field per 100 g of an allium ingredient (composites.mjs INGREDIENTS), from its species pool, else the onion family's. */
function ingredientValue(key, field) {
  const [sp, cls] = INGREDIENTS[key];
  const p = pooled(pools.species.get(sp)?.[field]) ?? pooled(pools.family.get('allium')?.[field]);
  if (!p) throw new Error(`no ${field} value for the composite ingredient ${key} (species ${sp})`);
  const ws = waterBy.get(`${sp}|${cls}`);
  return p.dm * (100 - (ws?.length ? median(ws) : DEFAULT_WATER[cls]));
}
let composites = 0;
for (const f of targets) {
  if (!f.comp) continue;
  const rec = out[f.fdcId];
  // The low-FODMAP product (a stock, sauce or seasoning made without onion and garlic) is the
  // product without its allium share: the line that names it low-FODMAP takes this variant.
  (rec.variants ??= {})['low-fodmap'] = { v: { ...rec.v }, q: { ...rec.q }, s: Object.fromEntries(Object.entries(rec.s).map(([k, x]) => [k, `${x} (low-FODMAP product: no onion or garlic share)`])), c: rec.c };
  const shares = Object.entries(f.comp.shares).map(([k, g]) => `${k} ${g} g`).join(' + ');
  for (const field of COMPOSITE_FIELDS) {
    // A value measured on the product itself already holds its onion and garlic.
    if (rec.q[field] === 'measured' && !rec.s[field].endsWith('lower bound)')) continue;
    const add = Object.entries(f.comp.shares).reduce((sum, [k, g]) => sum + (g / 100) * ingredientValue(k, field), 0);
    rec.v[field] = r4(rec.v[field] + add);
    rec.q[field] = 'estimated';
    rec.s[field] = `composite:${f.comp.id} (${shares} per 100 g; base ${rec.s[field]})`;
  }
  composites++;
}
log(`  ${composites} mixed products given their onion and garlic share (composites.mjs)`);

// A bread the line names sourdough: the same bread made with a sourdough stage. Its fructans are
// the record's times the sourdough-to-yeast ratio of breads baked from one flour (Pejcz 2019,
// wheat: white 0.23 / 0.38 and wholegrain 0.25 / 0.47 g per 100 g dry matter; Pejcz 2020, rye:
// 1.90 / 2.61), and its fructose and glucose one pair from the bread species' donors, never a
// sweetened commercial loaf's own sugars. The mannitol sourdough lactobacilli make from fructose
// (Schmidt & Sciurba 2020) is not modelled: no table gives it per bread.
const lit2 = (ref, name) => lit.find((l) => l.ref === ref && l.name === name)?.v.fructan_g;
const SOURDOUGH = {
  wheat: median([lit2('pejcz-2019', 'Bread, wheat, white, sourdough') / lit2('pejcz-2019', 'Bread, wheat, white, yeast-leavened'),
    lit2('pejcz-2019', 'Bread, wheat, wholegrain, sourdough') / lit2('pejcz-2019', 'Bread, wheat, wholegrain, yeast-leavened')]),
  rye: lit2('pejcz-2020', 'Bread, rye, sourdough') / lit2('pejcz-2020', 'Bread, rye, yeast (dry leaven)'),
};
if (!(SOURDOUGH.wheat > 0 && SOURDOUGH.rye > 0)) throw new Error('sourdough ratios: Pejcz 2019/2020 rows not found');
for (const f of targets) {
  if (!['bread', 'bread-wholegrain', 'bread-rye'].includes(f.sp?.id)) continue;
  const rec = out[f.fdcId];
  const k = f.sp.id === 'bread-rye' ? SOURDOUGH.rye : SOURDOUGH.wheat;
  const v = { ...rec.v, fructan_g: r4(rec.v.fructan_g * k) };
  const q = { ...rec.q, fructan_g: 'estimated' };
  const s = { ...rec.s, fructan_g: `sourdough:${f.sp.id === 'bread-rye' ? 'pejcz-2020' : 'pejcz-2019'} (× ${r4(k)} of ${rec.s.fructan_g})` };
  const donor = f.sp.id === 'bread-wholegrain' ? 'bread-wholegrain' : 'bread';
  const breadPair = pooledPair(pools.species.get(donor)?.sugars);
  const share = dryShareOf(f);
  if (breadPair && share != null) {
    const sh = scaledShare(f, share, breadPair.share);
    v.fructose_g = r4(breadPair.f * 100 * sh); v.glucose_g = r4(breadPair.g * 100 * sh);
    q.fructose_g = q.glucose_g = borrowQuality(breadPair.refs);
    s.fructose_g = s.glucose_g = `species:${donor} (n ${breadPair.n}; ${breadPair.refs.join(', ')}; pair of ${breadPair.donor})`;
  }
  (rec.variants ??= {}).sourdough = { v, q, s, c: rec.c };
}
log(`  sourdough variants: wheat × ${r4(SOURDOUGH.wheat)}, rye × ${r4(SOURDOUGH.rye)} of the yeast bread's fructans`);

// A dairy food the line names lactose-free: lactase has split its lactose into glucose and
// galactose (lactose-free products hold under 0.1 g per 100 g by EU labelling practice, so none is
// counted), which adds the glucose share of the lactose (180 / 342 by mass) to its glucose.
for (const f of targets) {
  const rec = out[f.fdcId];
  if (!isDairy(f) || !(rec.v.lactose_g > 0)) continue;
  const v = { ...rec.v, lactose_g: 0, glucose_g: r4(rec.v.glucose_g + rec.v.lactose_g * (180.16 / 342.3)) };
  const q = { ...rec.q, lactose_g: 'estimated', glucose_g: 'estimated' };
  const s = { ...rec.s, lactose_g: 'none:lactose-free (lactase-treated)', glucose_g: `${rec.s.glucose_g} + lactase glucose` };
  (rec.variants ??= {})['lactose-free'] = { v, q, s, c: rec.c };
}

// The green part of a leek or spring onion the line asks for ("leek greens"): the leaves hold no
// detectable fructan or GOS (Muir 2007, 2009), unlike the whole plant the record measures.
for (const f of targets) {
  if (!['leek', 'spring-onion'].includes(f.sp?.id)) continue;
  const rec = out[f.fdcId];
  const v = { ...rec.v, fructan_g: 0, gos_g: 0 };
  const q = { ...rec.q, fructan_g: 'estimated', gos_g: 'estimated' };
  const s = { ...rec.s, fructan_g: 'species:leek-green / spring-onion-green (muir-2007)', gos_g: 'species:leek-green / spring-onion-green' };
  (rec.variants ??= {}).greens = { v, q, s, c: rec.c };
}

// A seasoning or powder of the onion family that the line names low-FODMAP is a certified
// onion- or garlic-free replacer (or an enzyme-treated one): it carries none of the allium's
// fructans or GOS, its other values those of the record.
const ALLIUM_SEASONING = /\b(powder|seasoning|granul\w*|flakes|dehydrated|replacer)\b/i;
for (const f of targets) {
  // Only a seasoning or powder: a fresh bulb the line calls low-FODMAP ("omit for low FODMAP") keeps its fructans.
  if (f.sp?.family !== 'allium' || !ALLIUM_SEASONING.test(f.name)) continue;
  const rec = out[f.fdcId];
  const v = { ...rec.v, fructan_g: 0, gos_g: 0 };
  const q = { ...rec.q, fructan_g: 'estimated', gos_g: 'estimated' };
  const s = { ...rec.s, fructan_g: 'none:low-FODMAP replacer', gos_g: 'none:low-FODMAP replacer' };
  (rec.variants ??= {})['low-fodmap'] = { v, q, s, c: rec.c };
}
log(`  ${pairedFromMember} foods take fructose and glucose as one member record's pair`);

writeFileSync(`${outDir}/fodmap.json`, JSON.stringify(out));
log(`→ ${Object.keys(out).length} foods (${merged.length} merged) with all ${FIELDS.length} components → ${outDir}/fodmap.json`);
log(`  ${merged.filter((f) => f.sp).length} foods resolved to a species`);
for (const [field, t] of Object.entries(tally)) log(`  ${field.padEnd(11)} measured ${t.measured}, dairy sugars ${t.sugars}, species ${t.species}, family ${t.family}, none-by-nature ${t.zero}, category ${t.category}, lower bound kept ${t.floor}`);
