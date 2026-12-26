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
 *                  measurement. Literature values on cooked or canned food count only for
 *                  species with no uncooked value (cooking water leaches GOS and fructans).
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

const median = (xs) => {
  const a = [...xs].sort((x, y) => x - y);
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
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
for (const file of readdirSync(SRC).filter((x) => x.endsWith('.json')).sort()) {
  const src = JSON.parse(readFileSync(SRC + file, 'utf8'));
  const id = file.replace(/\.json$/, '');
  for (const food of src.foods) {
    const v = {};
    // Only a total-fructan assay counts: FOS or inulin alone understate wheat and onion
    // fructans, so a source giving only those lends no fructan value.
    if (food.fructan_g != null) v.fructan_g = food.fructan_g;
    const parts = ['raffinose_g', 'stachyose_g', 'verbascose_g', 'ajugose_g'].filter((k) => food[k] != null);
    const gos = food.gos_g ?? (parts.length ? parts.reduce((s, k) => s + food[k], 0) : null);
    if (gos != null) v.gos_g = gos;
    for (const k of ['fructose_g', 'glucose_g', 'lactose_g', 'sorbitol_g', 'mannitol_g']) if (food[k] != null) v[k] = food[k];
    if (!Object.keys(v).length) continue;
    lit.push({ ref: id, name: food.name, state: food.state ?? 'raw', basis: food.basis ?? 'fresh', moisture: food.moisture_g ?? null, v, sp: speciesOf(food.name, null) });
  }
}
log(`  ${lit.length} literature foods, ${lit.filter((l) => l.sp).length} resolved to a species`);

// --- water per species and state class, to put literature values on a dry-matter basis
const DRY_STATES = new Set(['dried', 'flour', 'roasted']);
const COOKED_STATES = new Set(['cooked', 'cooked-drained', 'canned']);
// Drinks, oils, pastes and sauces made from a species are not the species itself: they take its
// values but lend none, and their water says nothing about the plain food's.
const DERIVED = /\b(drink|beverage|milk|juice|nectar|oil|butter|paste|sauce|spread|syrup|molasses|jam|marmalade|jelly|soup|broth|stock|dashi|tea|vinegar|wine|beer|liqueur|cider|tsukudani)\b/i;
const DRY_NAME = /\b(dry|dried|flour|powder|powdered|instant|meal|flakes|molasses|concentrate)\b/i;
const DRINK = /\b(drink|beverage|milk|juice|broth|stock|tea)\b/i;
const plain = (f) => !DERIVED.test(f.name) || f.sp?.derived === true;
// Merged foods named cooked or canned count as cooked values, like the literature's cooked states.
const COOKED_NAME = /\b(cooked|boiled|canned|drained|steamed|simmered|stewed|fried|roasted|rehydrated|desalted)\b/i;
const SNACK = /\b(cakes?|crackers?|biscuits?|cookies?|chips|crisps|bars?|muesli|granola|cereal)\b/i;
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
    const e = { dm: v / (100 - w), ref: sourceOf(f, field), cooked: COOKED_NAME.test(f.name) };
    if (f.sp) { push(pools.species, f.sp.id, field, e); push(pools.family, f.sp.family, field, e); }
  }
}
for (const l of lit) {
  // A drink, sauce or snack made from a species says nothing about the plain species.
  if (!plain(l) || SNACK.test(l.name)) continue;
  const w = litWater(l);
  const cooked = COOKED_STATES.has(l.state);
  for (const [field, v] of Object.entries(l.v)) {
    const e = { dm: v / (100 - w), ref: l.ref, cooked };
    if (l.sp) { push(pools.species, l.sp.id, field, e); push(pools.family, l.sp.family, field, e); }
  }
}
/** Median per g dry matter of a pool, preferring uncooked values; null when empty. */
function pooled(entries) {
  if (!entries?.length) return null;
  const raw = entries.filter((e) => !e.cooked);
  const use = raw.length ? raw : entries;
  const refs = [...new Set(use.map((e) => e.ref.split(':')[0]))].sort();
  return { dm: median(use.map((e) => e.dm)), n: use.length, refs };
}

// --- none by nature
const ANIMAL = /Finfish|Shellfish|Pork|Beef|Poultry|Lamb|Sausages|Egg/;
const isDairy = (f) => /Dairy/.test(f.category ?? '') && !/substitute/i.test(f.category ?? '') && !/\beggs?\b/i.test(f.name);
const isEgg = (f) => /\beggs?\b|\byolk|\balbumen/i.test(f.name) && /Dairy|Egg/.test(f.category ?? '');
const MILKY = /\b(milk|cream|cheese|butter|yog(h)?urt|yogourt|whey|ghee|kefir|curd|quark|skyr|lactose)\b/i;
const INERT = /^((common|table|sea|kosher|rock|iodi[sz]ed|himalayan|flaky) )?salt\b|^(water|mineral water|beverages, water|sugar|white sugar|granulated sugar|cane sugar|caster sugar|icing sugar|powdered sugar|gelatin|baking soda|sodium bicarbonate|cream of tartar|vodka|gin|whisky|whiskey|rum|brandy|shochu|spirits?)\b/i;
// Purified compounds and starches: the extraction leaves no oligosaccharides or polyols.
const PURIFIED = /\b(protein isolate|collagen|creatine|liquid smoke|(arrowroot|tapioca) (flour|starch|powder)|psyllium)\b/i;
function zeroReason(f, field) {
  const cat = f.category ?? '';
  if (field === 'lactose_g' && !isDairy(f) && !MILKY.test(f.name)) return 'non-dairy';
  if (field === 'lactose_g' && /Dairy substitutes/.test(cat)) return 'non-dairy';
  if (!PLANT_ONLY.includes(field)) {
    if (field !== 'lactose_g' && (ANIMAL.test(cat) || isEgg(f) || /Fats and Oils/.test(cat))) return 'animal or fat';
    if (INERT.test(f.name) || /\b(collagen|creatine|liquid smoke)\b/i.test(f.name)) return 'inert';
    return null;
  }
  if (PURIFIED.test(f.name)) return 'purified';
  // Koji fermentation hydrolyses the soybean's raffinose and stachyose (fermented soybeans fall
  // below detection, Sarkar 1997), so miso and doenjang keep no GOS.
  if (field === 'gos_g' && FERMENTED_SOY_PASTE.test(f.name) && !/\bpickled\b/i.test(f.name)) return 'fermented';
  if (ANIMAL.test(cat) || isEgg(f) || isDairy(f)) return 'animal';
  if (/Fats and Oils/.test(cat)) return 'fat';
  if (INERT.test(f.name)) return 'inert';
  return null;
}

const FERMENTED_SOY_PASTE = /\b(miso|doenjang|soybean paste)\b/i;

const GRAIN_FAMILIES = new Set(['wheat', 'rice', 'oat', 'maize', 'millet', 'pseudocereal', 'gluten']);
/** pasta | grain | pulse | nut | other (src/core/fodmap.ts FodmapFoodClass). */
function classOf(f) {
  if (f.sp && (f.sp.id.startsWith('pasta') || f.sp.id === 'rice-noodle')) return 'pasta';
  if (f.sp && GRAIN_FAMILIES.has(f.sp.family)) return 'grain';
  if (f.sp && ['pulse', 'soy-product', 'soymilk', 'groundnut'].includes(f.sp.family)) return 'pulse';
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
  if (fl && fl.v > rec.v[field]) { rec.v[field] = fl.v; rec.q[field] = 'measured'; rec.s[field] = `${fl.s} (${PARTIAL_LABEL[field]}, lower bound)`; tally[field].floor++; }
}

// --- fill
const out = {};
const tally = Object.fromEntries(FIELDS.map((f) => [f, { measured: 0, sugars: 0, species: 0, family: 0, zero: 0, category: 0, floor: 0 }]));
for (const f of targets) {
  const dmShare = dryShareOf(f);
  const rec = { v: {}, q: {}, s: {}, c: classOf(f) };
  for (const field of FIELDS) {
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
      const p = pooled(pools.species.get(f.sp.id)?.[field]);
      if (p) hit = { v: p.dm * 100 * dmShare, s: `species:${f.sp.id} (n ${p.n}; ${p.refs.join(', ')})`, t: 'species' };
      let fam = f.sp.family;
      while (!hit && fam) {
        const q = pooled(pools.family.get(fam)?.[field]);
        if (q) hit = { v: q.dm * 100 * dmShare * (factorOf.get(f.sp.id) ?? 1), s: `family:${fam} (n ${q.n}; ${q.refs.join(', ')})`, t: 'family' };
        fam = FAMILY_FALLBACK[fam];
      }
    }
    if (hit) { rec.v[field] = r4(hit.v); rec.q[field] = 'borrowed'; rec.s[field] = hit.s; tally[field][hit.t]++; applyFloor(rec, field); continue; }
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

writeFileSync(`${outDir}/fodmap.json`, JSON.stringify(out));
log(`→ ${Object.keys(out).length} foods (${merged.length} merged) with all ${FIELDS.length} components → ${outDir}/fodmap.json`);
log(`  ${merged.filter((f) => f.sp).length} foods resolved to a species`);
for (const [field, t] of Object.entries(tally)) log(`  ${field.padEnd(11)} measured ${t.measured}, dairy sugars ${t.sugars}, species ${t.species}, family ${t.family}, none-by-nature ${t.zero}, category ${t.category}, lower bound kept ${t.floor}`);
