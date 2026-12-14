#!/usr/bin/env node
/**
 * Merge the plain-ingredient foods of every food-composition table (scripts/lib/tables/<id>.mjs,
 * filtered by scripts/lib/tables/filter.mjs) and the custom records (src/data/custom-foods.json)
 * into one de-duplicated food list.
 *
 * Two foods are the same food (twins) when their names reduce to the same identity key
 * (`nameKey` of scripts/build-national-foods.mjs after regional synonyms are unified, without the
 * merge's filler words) and their water, protein and fat agree (water within 6 g or 12 %, protein
 * and fat within 1.5 g or 30 %, the spread between national samples of one food). Each group of twins becomes one merged food built from its most complete record (the
 * most nutrient values; ties go to USDA, then the table order below); every value that record
 * lacks is filled from the other twins in table order, and every value names its source as
 * "<SOURCE>:<code>". The merged food keeps the primary record's fdcId; `aliases` lists the
 * twins' fdcIds, so a recipe line on any of them can be re-pointed to it. Custom records are
 * merged like any other food but always lead their group, being reviewed by hand. A record whose
 * core values are mostly copied from another table leads only when no twin measured its own, so
 * a copy never survives beside its original; a copy is also folded into the measured food with the
 * same core values under another name, and any other food led by a copy is dropped unless a recipe
 * uses it today.
 *
 * Foods with the same identity key whose water, protein or fat disagree are not merged: they are
 * written as conflicts for the owner's review, with every value side by side, as are names
 * flagged uncertain by the naming review.
 *
 *   node scripts/merge-tables.mjs --out <dir>   # writes <dir>/merged.json and <dir>/conflicts.json
 *
 * Progress and the summary go to stderr.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SOURCES, NUTRIENT_FIELDS } from './lib/tables/contract.mjs';
import { filterFood, categoryOf, isBorrowed } from './lib/tables/filter.mjs';
import { nameKey } from './build-national-foods.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const log = (s) => writeSync(2, `${s}\n`);
const args = process.argv.slice(2);
const outDir = args.includes('--out') ? args[args.indexOf('--out') + 1] : null;
if (!outDir) throw new Error('--out <dir> is required');

/** Table order: the tie-break for the primary record and the order twins lend values in. */
const ORDER = ['CUSTOM', 'US-FDC', 'UK-COFID', 'FR-CIQUAL', 'AU-AFCD', 'CA-CNF', 'DE-BLS', 'CH-SWISS', 'SE-SLV', 'NO-MVT', 'FI-FINELI', 'DK-FRIDA', 'PT-INSA', 'IT-CREA', 'JP-MEXT', 'TW-FDA', 'BR-TACO'];
const rank = (s) => (ORDER.includes(s) ? ORDER.indexOf(s) : ORDER.length);

// Words that carry no identity beyond nameKey's own filler: the default raw state, catalogue
// heads some tables put first ("Nuts, almonds", "Spices, cumin"), the part a table names for a
// food eaten whole ("Garlic, bulb", "Spinach, leaves"), harvest seasons and averaging notes, and
// peel state (a small difference the values test still guards).
const MERGE_FILLER = new Set([
  'raw', 'fresh', 'nut', 'spice', 'herb', 'unprepared', 'bulb', 'root', 'leaf', 'kernel', 'pulp', 'ripe', 'regular',
  'mature', 'year', 'round', 'summer', 'winter', 'spring', 'autumn', 'harvested', 'caught', 'season', 'domestic',
  'imported', 'peeled', 'unpeeled', 'untrimmed', 'trimmed', 'washed', 'grain', 'seed', 'bean', 'common', 'peel',
  'deep', 'product', 'hulled', 'split', 'prepacked', 'retail', 'industrial', 'organic', 'norwegian', 'english', 'swedish', 'finnish', 'danish',
]);
// Words that only mean "as sold" for foods that are always sold dry (nuts, seeds, pulses, grains,
// flours, spices, sugars), so "Lentils, dry" and "Lentils, raw" are one food.
const ALWAYS_DRY = /Legumes|Nut and Seed|Cereal Grains|Spices|Sugars|Baked/;
const DRY_STAPLE = /\b(lentils?|beans?|peas?|chickpeas?|nuts?|almonds?|hazelnuts?|walnuts?|cashews?|pistachios?|seeds?|rice|oats?|barley|wheat|rye|spelt|einkorn|flour|quinoa|millet|buckwheat|sorghum|teff|amaranth|polenta|semolina|couscous|bulgur|pasta|noodles?|macaroni|spaghetti)\b(?!.*\b(fresh|sprouted|sprouts?|green beans?|snow ?peas?|sugar snap)\b)/i;
// Regional names for the same food, rewritten to one word before the key is built.
const SYNONYMS = [
  [/\bcourgettes?\b/gi, 'zucchini'], [/\baubergines?\b/gi, 'eggplant'], [/\b(rocket|roquette|rucola)\b/gi, 'arugula'],
  [/\bcoriander (leaves|leaf)\b|\bchinese parsley\b/gi, 'cilantro'], [/\bswedes?\b/gi, 'rutabaga'], [/\b(scallions?|spring onions?|green onions?)\b/gi, 'scallion'],
  [/\bprawns?\b/gi, 'shrimp'], [/\bgarbanzo( beans?)?\b/gi, 'chickpea'], [/\b(capsicums?|sweet peppers?|bell peppers?)\b/gi, 'bellpepper'],
  [/\bmaize\b/gi, 'corn'], [/\bbeetroots?\b/gi, 'beet'], [/\b(mangetout|mange-tout|snow peas?)\b/gi, 'snowpea'], [/\b(haricot|navy) beans?\b/gi, 'navybean'],
  [/\b(broad|fava|faba) beans?\b/gi, 'favabean'], [/\b(icing|powdered|confectioners'?) sugar\b/gi, 'icingsugar'], [/\bwholemeal\b|\bwhole[- ]wheat\b/gi, 'wholewheat'],
  [/\bgroundnuts?\b/gi, 'peanut'], [/\blinseeds?\b/gi, 'flaxseed'], [/\b(cos|romaine) lettuce\b|\blettuce, (cos|romaine)\b/gi, 'romaine'], [/\bkumara\b/gi, 'sweet potato'],
  [/\bsilverbeet\b|\bswiss chard\b|\bchard\b/gi, 'chard'], [/\bspring greens\b/gi, 'collard'], [/\brapeseed oil\b|\bcanola oil\b|\boil, (rapeseed|canola)\b/gi, 'canolaoil'],
  [/\bgroundnut oil\b|\boil, peanut\b|\bpeanut oil\b/gi, 'peanutoil'], [/\bbicarbonate of soda\b|\bsodium bicarbonate\b/gi, 'baking soda'], [/\bsultanas?\b/gi, 'raisin golden'],
  [/\b(no added sugars?|without added sugars?|unsweetened|not fortified|unfortified|non-?fortified|shelf[- ]stable|refrigerated|ambient|uht|no added salt|not salted)\b/gi, ' '],
  [/\b(almond|oat|soy|soya|rice|coconut|cashew|hazelnut|hemp|pea|spelt|quinoa)[- ]?(based )?(milk|drink|beverage)s?\b|\b(milk|drink|beverage)s?, (almond|oat|soy|soya|rice|coconut|cashew|hazelnut|hemp|pea)\b/gi, (m) => `${m.match(/almond|oat|soya?|rice|coconut|cashew|hazelnut|hemp|pea|spelt|quinoa/i)[0]} plantmilk`],
  [/\bpak ?choi\b|\bbok ?choy\b|\bqing ?geng ?cai\b/gi, 'bokchoy'], [/\bdaikon\b|\bwhite radish\b|\bmooli\b/gi, 'daikon'], [/\bsoya\b/gi, 'soy'], [/\byoghurt|yogourt\b/gi, 'yogurt'],
];
const key = (name, category) => {
  let n = name;
  for (const [re, to] of SYNONYMS) n = n.replace(re, to);
  const drop = new Set(MERGE_FILLER);
  if (ALWAYS_DRY.test(category ?? '') || DRY_STAPLE.test(name)) drop.add('dry');
  const words = nameKey(n).split(' ').filter(Boolean);
  const kept = words.filter((w) => !drop.has(w));
  return (kept.length ? kept : words).join(' ');
};

// Same food across tables: national samples differ (garlic water reads 58–68 g), so water agrees
// within 6 g or 12 %, protein and fat within 1.5 g or 30 %; an unreported value does not block.
const near = (a, b, abs, rel) => a == null || b == null || Math.abs(a - b) <= Math.max(abs, rel * Math.max(a, b));
const sameFood = (a, b) => near(a.water_g, b.water_g, 6, 0.12) && near(a.protein_g, b.protein_g, 1.5, 0.3) && near(a.fat_g, b.fat_g, 1.5, 0.3);

const UNCERTAIN = {};
for (const id of ['mext', 'taco', 'taiwan', 'tca', 'crea']) {
  const f = `${HERE}lib/tables/names/${id}-uncertain.json`;
  if (existsSync(f)) for (const [code, why] of Object.entries(JSON.parse(readFileSync(f, 'utf8')))) UNCERTAIN[`${SOURCES[id].source}:${code}`] = why;
}

// 1. every kept food of every table, plus the custom records
const foods = [];
for (const id of Object.keys(SOURCES)) {
  const { readTable } = await import(pathToFileURL(`${HERE}lib/tables/${id}.mjs`).href);
  const all = await readTable({ root: `${HERE}data-raw/tables/${id}/` });
  const kept = all.filter((f) => filterFood(f).keep);
  for (const f of kept) f.category = categoryOf(f);
  foods.push(...kept);
  log(`[${id}] ${kept.length} plain ingredients`);
}
for (const c of JSON.parse(readFileSync(`${HERE}../src/data/custom-foods.json`, 'utf8'))) {
  foods.push({ source: 'CUSTOM', code: String(c.fdcId), fdcId: c.fdcId, name: c.description, nameNative: null, category: c.category ?? null, kind: 'food', per100g: c.per100g ?? c.n ?? {}, quality: {}, portions: c.portions ?? [] });
}
log(`→ ${foods.length} foods to merge`);

// 2. group by identity key, then split each group into twins by macros
const byKey = new Map();
for (const f of foods) {
  const k = key(f.name ?? f.nameNative, f.category);
  if (!byKey.has(k)) byKey.set(k, []);
  byKey.get(k).push(f);
}
const tag = (f) => `${f.source}:${f.code}`;
// Tables that publish no per-value provenance but are known to copy values from other tables
// (TCA): their records rank after a twin with stated provenance and are never taken as the
// measured original that copies fold into.
const UNSTATED = new Set(['PT-INSA']);
const unstated = (f) => (UNSTATED.has(f.source) ? 1 : 0);
const notMeasured = (f) => isBorrowed(f) || UNSTATED.has(f.source);
const filled = (f) => Object.values(f.per100g ?? {}).filter((v) => v != null).length;
const merged = [];
const conflicts = [];
for (const [k, group] of byKey) {
  const custom = (f) => (f.source === 'CUSTOM' ? 0 : 1);
  const ranked = [...group].sort((a, b) => custom(a) - custom(b) || isBorrowed(a) - isBorrowed(b) || unstated(a) - unstated(b) || filled(b) - filled(a) || rank(a.source) - rank(b.source) || a.fdcId - b.fdcId);
  const pending = [...ranked];
  const clusters = [];
  while (pending.length) {
    const lead = pending.shift();
    const twins = pending.filter((t) => sameFood(lead.per100g, t.per100g));
    for (const t of twins) pending.splice(pending.indexOf(t), 1);
    clusters.push([lead, ...twins]);
  }
  if (clusters.length > 1) {
    conflicts.push({
      key: k,
      kind: 'same name, different values',
      options: clusters.map((c) => ({ lead: tag(c[0]), name: c[0].name, members: c.map(tag), per100g: c[0].per100g })),
    });
  }
  for (const c of clusters) {
    const [lead, ...twins] = c;
    const per100g = { ...lead.per100g };
    const sources = Object.fromEntries(Object.entries(per100g).filter(([, v]) => v != null).map(([f]) => [f, tag(lead)]));
    // The provenance a table states for a value it did not measure itself (copied or estimated).
    const quality = {};
    const note = (t, f) => { const q = t.quality?.[f]; if (q === 'borrowed' || q === 'estimated') quality[f] = q; };
    for (const f of Object.keys(sources)) note(lead, f);
    for (const t of [...twins].sort((a, b) => rank(a.source) - rank(b.source) || a.fdcId - b.fdcId)) {
      for (const f of NUTRIENT_FIELDS) {
        if (per100g[f] != null || t.per100g?.[f] == null) continue;
        per100g[f] = t.per100g[f];
        sources[f] = tag(t);
        note(t, f);
      }
    }
    merged.push({
      fdcId: lead.fdcId,
      source: lead.source,
      code: lead.code,
      name: lead.name ?? lead.nameNative,
      nameNative: lead.nameNative ?? null,
      category: lead.category ?? c.find((t) => t.category)?.category ?? null,
      per100g,
      sources,
      ...(Object.keys(quality).length ? { quality } : {}),
      aliases: twins.map((t) => t.fdcId),
      members: c.map(tag),
      portions: c.flatMap((t) => t.portions ?? []).slice(0, 12),
      ...(c.some((t) => UNCERTAIN[tag(t)]) ? { uncertainName: c.map((t) => UNCERTAIN[tag(t)]).filter(Boolean).join('; ') } : {}),
    });
  }
}
// A food whose lead is a copy from another table is folded into the measured food carrying the
// same core values (the copy keeps the original's numbers under its own wording), whatever its name.
const signature = (n) => ['energyKcal', 'water_g', 'protein_g', 'fat_g', 'carbs_g'].map((k) => (n[k] == null ? '' : Math.round(n[k] * 10))).join('|');
const leadOf = new Map(foods.map((f) => [tag(f), f]));
const measured = new Map();
for (const m of merged) if (!notMeasured(leadOf.get(`${m.source}:${m.code}`)) && m.per100g.protein_g != null) measured.set(signature(m.per100g), m);
let copiesFolded = 0;
for (let i = merged.length - 1; i >= 0; i--) {
  const m = merged[i];
  if (!isBorrowed(leadOf.get(`${m.source}:${m.code}`))) continue;
  const original = measured.get(signature(m.per100g));
  if (!original) continue;
  original.aliases.push(m.fdcId, ...m.aliases);
  original.members.push(...m.members);
  merged.splice(i, 1);
  copiesFolded++;
}
log(`→ ${copiesFolded} copied records folded into the measured food with the same values`);
// Any other food led by a copied record is dropped (the owner keeps no copied duplicates), unless a
// recipe uses it today, so those lines keep a home until they are re-pointed. A copy with the same
// name as a measured record but different values is one of the reviewed conflicts.
const RECIPES_DIR = `${HERE}../src/content/recipes/`;
const usedIds = new Set();
for (const f of readdirSync(RECIPES_DIR).filter((x) => x.endsWith('.md'))) for (const mm of readFileSync(RECIPES_DIR + f, 'utf8').matchAll(/fdcId: (\d+)/g)) usedIds.add(Number(mm[1]));
let copiesDropped = 0;
for (let i = merged.length - 1; i >= 0; i--) {
  const m = merged[i];
  if (!isBorrowed(leadOf.get(`${m.source}:${m.code}`))) continue;
  if ([m.fdcId, ...m.aliases].some((id) => usedIds.has(id))) continue;
  merged.splice(i, 1);
  copiesDropped++;
}
log(`→ ${copiesDropped} foods known only from a copied record dropped`);

for (const m of merged.filter((x) => x.uncertainName)) conflicts.push({ key: key(m.name, m.category), kind: 'uncertain name', options: [{ lead: `${m.source}:${m.code}`, name: m.name, members: m.members, per100g: m.per100g, note: m.uncertainName }] });

mkdirSync(outDir, { recursive: true });
writeFileSync(`${outDir}/merged.json`, JSON.stringify(merged));
writeFileSync(`${outDir}/conflicts.json`, JSON.stringify(conflicts, null, 1));
const twinsMerged = merged.reduce((s, m) => s + m.aliases.length, 0);
const bySource = {};
for (const m of merged) bySource[m.source] = (bySource[m.source] ?? 0) + 1;
log(`→ ${merged.length} merged foods (${twinsMerged} twins folded in); primary record by table: ${JSON.stringify(bySource)}`);
log(`→ ${conflicts.length} conflicts for review (${conflicts.filter((c) => c.kind !== 'uncertain name').length} same-name value disagreements, ${conflicts.filter((c) => c.kind === 'uncertain name').length} uncertain names)`);
