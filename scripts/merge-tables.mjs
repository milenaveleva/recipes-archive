#!/usr/bin/env node
/**
 * Merge the plain-ingredient foods of every food-composition table (scripts/lib/tables/<id>.mjs,
 * filtered by scripts/lib/tables/filter.mjs) and the custom records (src/data/custom-foods.json)
 * into one de-duplicated food list.
 *
 * Two foods are the same food (twins) when their names reduce to the same identity key
 * (`nameKey` of scripts/lib/tables/shared.mjs after regional synonyms are unified, without the
 * merge's filler words) and their water, protein and fat agree (water within 6 g or 12 %, protein
 * and fat within 1.5 g or 30 %, the spread between national samples of one food). Each group of
 * twins becomes one merged food built from its best record: a custom record, else a record whose
 * table measured its values (not copied, with stated provenance), not named as a packaged product
 * while a twin is named raw or fresh, with the most nutrient values, ties going to the table order
 * below. Which records recipes use today never decides the lead: a recipe line follows its record
 * into the merged food through scripts/lib/tables/id-map.json. Every value the lead lacks is
 * filled from the other twins in table order under the rules of borrowing between tables (only
 * measured values, no selenium across countries for a plant food, dairy only from a twin of the
 * same fat within 10 %), and every value names its source as "<SOURCE>:<code>". Fibre by AOAC
 * 2011.25 (`fiberMethod`) gives way to a twin's classic-method fibre. The merged food keeps the
 * lead's fdcId; `aliases` lists the twins' fdcIds, so a recipe line on any of them can be
 * re-pointed to it. A record whose
 * core values are mostly copied from another table leads only when no twin measured its own, so
 * a copy never survives beside its original; a copy is also folded into the measured food with the
 * same core values under another name sharing an identity word, and any other food led by a copy is dropped unless a recipe
 * uses it today.
 *
 * Foods with the same identity key whose water, protein or fat disagree are resolved into one food
 * when they are one food in one form (sameForm below): each nutrient is the quality-weighted median
 * of the members' values on a common water content (scripts/lib/tables/resolve.mjs). Foods still
 * contested after resolution go to contested.json and src/data/contested-foods.json. Names flagged
 * uncertain by the naming review, and same-name foods of a different form, stay separate foods and
 * are written to conflicts.json.
 *
 * Reviewed same-food folds (scripts/lib/tables/merge-overrides.json) then join foods that are one
 * food in one form but that the identity key or the values test keeps apart (another wording,
 * another sample): the food holding a listed record folds into the food holding its `into` record,
 * which keeps its own values and gains the folded fdcIds as aliases.
 *
 *   node scripts/merge-tables.mjs --out <dir>   # writes <dir>/merged.json, conflicts.json, contested.json
 *
 * Progress and the summary go to stderr.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SOURCES, NUTRIENT_FIELDS } from './lib/tables/contract.mjs';
import { filterFood, categoryOf, isBorrowed } from './lib/tables/filter.mjs';
import { resolveFood, FIBRE_2011_25 } from './lib/tables/resolve.mjs';
import { nameKey } from './lib/tables/shared.mjs';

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
// peeled state (a small difference the values test still guards). "With peel" is the default state
// and is removed with the synonyms below; a peel itself ("Lemon peel", "Orange peel") is another
// food than its fruit, so "peel" stays a word of the name.
const MERGE_FILLER = new Set([
  'raw', 'fresh', 'nut', 'spice', 'herb', 'unprepared', 'bulb', 'root', 'leaf', 'kernel', 'pulp', 'ripe', 'regular',
  'mature', 'year', 'round', 'summer', 'winter', 'spring', 'autumn', 'harvested', 'caught', 'season', 'domestic',
  'imported', 'peeled', 'unpeeled', 'untrimmed', 'trimmed', 'washed', 'grain', 'seed', 'bean', 'common',
  'deep', 'product', 'hulled', 'split', 'prepacked', 'retail', 'industrial', 'organic', 'norwegian', 'english', 'swedish', 'finnish', 'danish',
]);
// Words that only mean "as sold" for foods that are always sold dry (nuts, seeds, pulses, grains,
// flours, spices, sugars), so "Lentils, dry" and "Lentils, raw" are one food. Chestnuts and coconut
// are sold fresh as well as dried, so their "dried" stays a word of the name.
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
  // "root" and "kernel" are part filler, but parsley root is another vegetable than the parsley
  // herb and palm-kernel oil another oil than palm oil
  [/\b(parsley,? root|root parsley|hamburg parsley)\b/gi, 'parsleyroot'], [/\bpalm[- ]kernel\b/gi, 'palmkernel'],
  // Canada's and USDA's "Vegetable oil, X" is the other tables' "Oil, X"
  [/\bvegetable oil, (?=[a-z])/gi, 'oil, '],
  // "summer" and "winter" are season filler, but in the generic squash records they name two squashes
  [/\bsquash, (summer|winter), all (varieties|types)\b|\b(summer|winter) squash, all (varieties|types)\b/gi, (m) => `${/summer/i.test(m) ? 'summer' : 'winter'}squash`],
  [/\bwith (the )?(peel|skin)\b/gi, ' '],
  // One food under several names: the cultivated button mushroom (Agaricus bisporus: white, button,
  // common, cultivated, champignon), rolled oats (oat flakes), tahini (tahini paste, sesame paste),
  // USDA's "Oil, olive, salad or cooking" (the other tables' "Oil, olive")
  [/\b(?:(?:white button|button|white|common|cultivated) mushrooms?|mushrooms?,? (?:white button|white|button|common|cultivated)|champignons?(?: de paris)?)\b(?: or (?:cultivated|button) mushrooms?)?/gi, 'buttonmushroom'],
  [/\boats?, rolled(?:, oat flakes)?\b|\b(?:rolled|old[- ]fashioned) oats\b|\boat flakes\b/gi, 'rolledoats'],
  [/\btahini(?: sesame)? paste\b|\bsesame paste \(neri-goma, tahini\)/gi, 'tahini'],
  [/\boil, olive, salad or cooking\b/gi, 'oil, olive'],
  [/\bpak ?choi\b|\bbok ?choy\b|\bqing ?geng ?cai\b/gi, 'bokchoy'], [/\bdaikon\b|\bwhite radish\b|\bmooli\b/gi, 'daikon'], [/\bsoya\b/gi, 'soy'], [/\byoghurt|yogourt\b/gi, 'yogurt'],
];
const FRESH_OR_DRIED = /\b(chestnuts?|coconuts?)\b/i;
const key = (name, category) => {
  let n = name;
  for (const [re, to] of SYNONYMS) n = n.replace(re, to);
  const drop = new Set(MERGE_FILLER);
  if ((ALWAYS_DRY.test(category ?? '') || DRY_STAPLE.test(name)) && !FRESH_OR_DRIED.test(name)) drop.add('dry');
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
// A record named as a packaged product (commercial, UHT, from concentrate …) does not lead when a
// twin is named raw or fresh, so a plain "orange juice" line lands on the fresh juice's values.
const PACKAGED = /\b(commercial(?! variet)|ambient|uht|long[- ]life|(?<!not )from concentrate|bottled|carton|cartoned)\b/i;
const RAW_OR_FRESH = /\b(raw|fresh|freshly squeezed)\b/i;
const isPackaged = (f) => PACKAGED.test(f.name ?? f.nameNative ?? '') && !RAW_OR_FRESH.test(f.name ?? f.nameNative ?? '');
// Plant foods: selenium follows the soil, so a plant food never takes selenium from another country.
const PLANT_CATEGORIES = new Set(['Fruits and Fruit Juices', 'Vegetables and Vegetable Products', 'Nut and Seed Products', 'Cereal Grains and Pasta', 'Legumes and Legume Products', 'Spices and Herbs', 'Mushrooms']);
// Tables whose carbs_g is built as available carbohydrate + fibre (scripts/lib/tables/<id>.mjs): with
// no fibre published their carbs_g holds none, so a fibre lent by a twin is added to it.
const CARBS_PLUS_FIBRE = new Set(['AU-AFCD', 'DE-BLS', 'FR-CIQUAL', 'UK-COFID', 'IT-CREA', 'FI-FINELI']);
/**
 * Whether a twin may lend `field` to a cluster led by `lead`: the rules of borrowing between
 * tables (scripts/fill-nutrient-gaps.mjs and src/data/README.md) hold for a twin as well. Only a
 * value the twin's table measured (not one it copied or estimated, and none from a table that
 * states no provenance), never selenium for a plant food across countries, and for dairy only
 * from a twin whose fat is within 10 % of the lead's (the fatty acids and fat-soluble vitamins
 * follow the milk fat).
 */
const mayLend = (lead, t, field) => {
  const q = t.quality?.[field];
  if (q === 'borrowed' || q === 'estimated' || UNSTATED.has(t.source)) return false;
  if (field === 'selenium_ug' && t.source !== lead.source && PLANT_CATEGORIES.has(lead.category ?? t.category)) return false;
  if (/Dairy/.test(lead.category ?? '') && !/\beggs?\b/i.test(lead.name ?? '')) {
    const a = lead.per100g?.fat_g;
    const b = t.per100g?.fat_g;
    if (a == null || b == null || Math.abs(a - b) > 0.1 * Math.max(a, b, 0.5)) return false;
  }
  return true;
};
/** One merged food from a cluster of twins: the lead's values, each gap filled from the twins in table order. */
const buildCluster = (c) => {
  const [lead, ...twins] = c;
  const per100g = { ...lead.per100g };
  const sources = Object.fromEntries(Object.entries(per100g).filter(([, v]) => v != null).map(([f]) => [f, tag(lead)]));
  // The provenance a table states for a value it did not measure itself (copied or estimated).
  const quality = {};
  const note = (t, f) => { const q = t.quality?.[f]; if (q === 'borrowed' || q === 'estimated') quality[f] = q; };
  for (const f of Object.keys(sources)) note(lead, f);
  let fiberMethod = per100g.fiber_g != null ? lead.fiberMethod ?? null : null;
  const ordered = [...twins].sort((a, b) => rank(a.source) - rank(b.source) || a.fdcId - b.fdcId);
  // Fibre by AOAC 2011.25 gives way to a twin's classic-method fibre (src/data/README.md).
  if (fiberMethod === FIBRE_2011_25) {
    const classic = ordered.find((t) => t.per100g?.fiber_g != null && t.fiberMethod !== FIBRE_2011_25 && mayLend(lead, t, 'fiber_g'));
    if (classic) {
      if (per100g.carbs_g != null) per100g.carbs_g = Math.max(0, per100g.carbs_g - per100g.fiber_g + classic.per100g.fiber_g);
      per100g.fiber_g = classic.per100g.fiber_g;
      sources.fiber_g = tag(classic);
      fiberMethod = null;
    }
  }
  for (const t of ordered) {
    for (const f of NUTRIENT_FIELDS) {
      if (per100g[f] != null || t.per100g?.[f] == null || !mayLend(lead, t, f)) continue;
      per100g[f] = t.per100g[f];
      sources[f] = tag(t);
      note(t, f);
      if (f === 'fiber_g') {
        fiberMethod = t.fiberMethod ?? null;
        if (CARBS_PLUS_FIBRE.has(lead.source) && per100g.carbs_g != null && sources.carbs_g === tag(lead)) per100g.carbs_g += t.per100g.fiber_g;
      }
    }
  }
  return {
    fdcId: lead.fdcId,
    source: lead.source,
    code: lead.code,
    name: lead.name ?? lead.nameNative,
    nameNative: lead.nameNative ?? null,
    category: lead.category ?? c.find((t) => t.category)?.category ?? null,
    per100g,
    sources,
    ...(Object.keys(quality).length ? { quality } : {}),
    ...(fiberMethod ? { fiberMethod } : {}),
    aliases: twins.map((t) => t.fdcId),
    members: c.map(tag),
    portions: c.flatMap((t) => t.portions ?? []).slice(0, 12),
    ...(c.some((t) => UNCERTAIN[tag(t)]) ? { uncertainName: c.map((t) => UNCERTAIN[tag(t)]).filter(Boolean).join('; ') } : {}),
  };
};
// Records sharing an identity key are sometimes different foods or forms: fresh and dried herbs,
// a fruit and its seeds, a root and its flour. Two clusters are one food when their dry matter
// (100 − water) is within a factor 2, they are not one dry (below 15 g water) and one fresh (above
// 30 g water), and, moved to the same water, their protein, fat and carbohydrate each agree within
// a factor 2 or 5 g; only such clusters are resolved together.
const DRY_BELOW_G = 15;
const FRESH_ABOVE_G = 30;
const sameForm = (a, b) => {
  const p = a[0].per100g ?? {};
  const q = b[0].per100g ?? {};
  const x = p.water_g == null ? null : 100 - p.water_g;
  const y = q.water_g == null ? null : 100 - q.water_g;
  if (x != null && y != null && Math.max(x, y) > 2 * Math.min(x, y)) return false;
  if (x != null && y != null && Math.min(p.water_g, q.water_g) < DRY_BELOW_G && Math.max(p.water_g, q.water_g) > FRESH_ABOVE_G) return false;
  const scale = x && y ? x / y : 1;
  return ['protein_g', 'fat_g', 'carbs_g'].every((k) => {
    if (p[k] == null || q[k] == null) return true;
    const u = p[k];
    const v = q[k] * scale;
    return Math.abs(u - v) <= Math.max(5, Math.min(u, v));
  });
};
// The fdcIds recipe lines use today: a food led by a copy survives while a recipe uses it. Which
// record leads a food never depends on them (recipes follow the lead through id-map.json).
const RECIPES_DIR = `${HERE}../src/content/recipes/`;
const usedIds = new Set();
for (const f of readdirSync(RECIPES_DIR).filter((x) => x.endsWith('.md'))) for (const mm of readFileSync(RECIPES_DIR + f, 'utf8').matchAll(/fdcId: (\d+)/g)) usedIds.add(Number(mm[1]));
const merged = [];
const conflicts = [];
const resolvedFoods = [];
for (const [k, group] of byKey) {
  const custom = (f) => (f.source === 'CUSTOM' ? 0 : 1);
  const plainTwin = group.some((f) => !isPackaged(f) && RAW_OR_FRESH.test(f.name ?? f.nameNative ?? ''));
  const packaged = (f) => (plainTwin && isPackaged(f) ? 1 : 0);
  const ranked = [...group].sort((a, b) => custom(a) - custom(b) || isBorrowed(a) - isBorrowed(b) || unstated(a) - unstated(b) || packaged(a) - packaged(b) || filled(b) - filled(a) || rank(a.source) - rank(b.source) || a.fdcId - b.fdcId);
  const pending = [...ranked];
  const clusters = [];
  while (pending.length) {
    const lead = pending.shift();
    const twins = pending.filter((t) => sameFood(lead.per100g, t.per100g));
    for (const t of twins) pending.splice(pending.indexOf(t), 1);
    clusters.push([lead, ...twins]);
  }
  // Clusters holding an uncertain name stay separate foods. The others of a same-name group with
  // different values join the first form they match (sameForm), and each form held by two or more
  // clusters is resolved into one food (scripts/lib/tables/resolve.mjs).
  if (clusters.length === 1) {
    merged.push(buildCluster(clusters[0]));
    continue;
  }
  // A cluster led by a copied record is never resolved: it folds into the measured food it copies,
  // or is dropped, below.
  const forms = [];
  for (const c of clusters) {
    if (c.some((t) => UNCERTAIN[tag(t)]) || isBorrowed(c[0])) forms.push([c]);
    else (forms.find((f) => !f[0].some((t) => UNCERTAIN[tag(t)]) && !isBorrowed(f[0][0]) && sameForm(f[0], c)) ?? forms[forms.push([]) - 1]).push(c);
  }
  for (const form of forms) {
    if (form.length === 1) {
      merged.push(buildCluster(form[0]));
      continue;
    }
    const all = form.flat();
    const [lead] = all;
    const r = resolveFood(all, { defaultQuality: (t) => (UNSTATED.has(t.source) ? 'borrowed' : 'calculated'), referenceRank: (t) => unstated(t) * ORDER.length + rank(t.source) });
    const food = {
      fdcId: lead.fdcId,
      source: lead.source,
      code: lead.code,
      name: lead.name ?? lead.nameNative,
      nameNative: lead.nameNative ?? null,
      category: lead.category ?? all.find((t) => t.category)?.category ?? null,
      per100g: r.per100g,
      sources: r.sources,
      ...(Object.keys(r.quality).length ? { quality: r.quality } : {}),
      aliases: all.slice(1).map((t) => t.fdcId),
      members: all.map(tag),
      portions: all.flatMap((t) => t.portions ?? []).slice(0, 12),
      resolved: r.resolved,
      ...(r.sources.fiber_g && all.find((t) => tag(t) === r.sources.fiber_g)?.fiberMethod === FIBRE_2011_25 ? { fiberMethod: FIBRE_2011_25 } : {}),
      ...(r.proximates != null && Math.abs(r.proximates - 100) > 5 ? { proximates_g: r.proximates } : {}),
    };
    merged.push(food);
    resolvedFoods.push({ food, contested: r.contested, clusters: form.map(buildCluster) });
  }
  const measuredForms = forms.filter((f) => !isBorrowed(f[0][0]));
  if (measuredForms.length > 1) {
    conflicts.push({
      key: k,
      kind: measuredForms.some((f) => f[0].some((t) => UNCERTAIN[tag(t)])) ? 'same name, uncertain identity' : 'same name, different form',
      options: measuredForms.map((f) => ({ lead: tag(f[0][0]), name: f[0][0].name, members: f.flat().map(tag), per100g: f[0][0].per100g })),
    });
  }
}
log(`→ ${resolvedFoods.length} same-name foods with different values resolved into one food each`);
// Reviewed same-food folds (scripts/lib/tables/merge-overrides.json): one food in one form that the
// identity key or the values test keeps apart, another wording or another sample of it. The food
// holding a listed record folds into the food holding its `into` record, which keeps its own values
// (the reviewed choice of the one record) and gains the folded fdcIds as aliases.
const OVERRIDES = JSON.parse(readFileSync(`${HERE}lib/tables/merge-overrides.json`, 'utf8'));
const foldedInto = new Map();
const liveFood = (m) => (foldedInto.has(m) ? liveFood(foldedInto.get(m)) : m);
let overrideFolds = 0;
for (const [from, { into }] of Object.entries(OVERRIDES.fold)) {
  const holder = (t) => merged.find((m) => m.members.includes(t));
  const a = holder(from);
  const b = holder(into);
  if (!a || !b) throw new Error(`merge-overrides.json: ${a ? into : from} is no kept food`);
  if (a === b) continue;
  if (a.source === 'CUSTOM') throw new Error(`merge-overrides.json: ${from} sits in custom record ${a.fdcId}, which always leads its group`);
  b.aliases.push(a.fdcId, ...a.aliases);
  b.members.push(...a.members);
  merged.splice(merged.indexOf(a), 1);
  foldedInto.set(a, b);
  overrideFolds++;
}
log(`→ ${overrideFolds} same-food folds from merge-overrides.json`);
// A food whose lead is a copy from another table is folded into the measured food carrying the
// same core values (the copy keeps the original's numbers under its own wording) when the two names
// share an identity word beyond the generic ones: every refined oil or fat reads 900 kcal and 100 g
// fat, so the values alone do not tell palm oil from fish oil.
const signature = (n) => ['energyKcal', 'water_g', 'protein_g', 'fat_g', 'carbs_g'].map((k) => (n[k] == null ? '' : Math.round(n[k] * 10))).join('|');
const GENERIC_WORDS = new Set(['oil', 'fat', 'vegetable', 'refined', 'unrefined', 'virgin', 'extra', 'pressed', 'cold', 'plain', 'natural', 'whole', 'mixed', 'powder', 'dry', 'salted', 'unsalted', 'frozen', 'canned']);
const identityWords = (f) => new Set(key(f.name ?? f.nameNative, f.category).split(' ').filter((w) => w && !GENERIC_WORDS.has(w)));
const leadOf = new Map(foods.map((f) => [tag(f), f]));
const measured = new Map();
const addMeasured = (values, record, food) => {
  const k = signature(values);
  if (!measured.has(k)) measured.set(k, []);
  measured.get(k).push({ words: identityWords(record), values, food });
};
for (const m of merged) if (!notMeasured(leadOf.get(`${m.source}:${m.code}`)) && m.per100g.protein_g != null) addMeasured(m.per100g, m, m);
// A resolved food also stands for each of its same-name clusters' published values.
for (const { food, clusters } of resolvedFoods) {
  for (const c of clusters) if (!notMeasured(leadOf.get(`${c.source}:${c.code}`)) && c.per100g.protein_g != null) addMeasured(c.per100g, c, liveFood(food));
}
const shared = (a, b) => [...a].filter((w) => b.has(w)).length;
// Among originals with the same core values, the copy's sodium, sugars, fibre and saturated fat
// pick the one it copies (the salted or unsalted twin), then the closest name.
const distance = (p, q) => ['sodium_mg', 'sugar_g', 'fiber_g', 'satFat_g'].reduce((s, k) => (p[k] == null || q[k] == null ? s : s + Math.abs(p[k] - q[k]) / Math.max(1, p[k], q[k])), 0);
let copiesFolded = 0;
for (let i = merged.length - 1; i >= 0; i--) {
  const m = merged[i];
  if (!isBorrowed(leadOf.get(`${m.source}:${m.code}`))) continue;
  const words = identityWords(m);
  const [best] = (measured.get(signature(m.per100g)) ?? [])
    .filter((o) => o.food !== m && shared(words, o.words) > 0)
    .sort((a, b) => distance(m.per100g, a.values) - distance(m.per100g, b.values) || shared(words, b.words) - shared(words, a.words) || a.words.size - b.words.size);
  if (!best) continue;
  const original = best.food;
  original.aliases.push(m.fdcId, ...m.aliases);
  original.members.push(...m.members);
  merged.splice(i, 1);
  copiesFolded++;
}
log(`→ ${copiesFolded} copied records folded into the measured food with the same values`);
// Any other food led by a copied record is dropped (the owner keeps no copied duplicates), unless a
// recipe uses it today (usedIds), so those lines keep a home until they are re-pointed.
let copiesDropped = 0;
for (let i = merged.length - 1; i >= 0; i--) {
  const m = merged[i];
  if (!isBorrowed(leadOf.get(`${m.source}:${m.code}`))) continue;
  if ([m.fdcId, ...m.aliases].some((id) => usedIds.has(id))) continue;
  merged.splice(i, 1);
  copiesDropped++;
}
log(`→ ${copiesDropped} foods known only from a copied record dropped`);

// Resolved foods whose supporting values still spread widely for a core nutrient, for the
// data-sources page (src/data/contested-foods.json) and beside merged.json.
const kept = new Set(merged);
const r1 = (x) => Math.round(x * 10) / 10;
const contested = resolvedFoods
  .filter((r) => kept.has(r.food) && Object.keys(r.contested).length)
  .map(({ food, contested: cv }) => ({
    fdcId: food.fdcId,
    name: food.name,
    tables: new Set(food.members.map((t) => t.split(':')[0])).size,
    nutrients: Object.entries(cv).map(([field, c]) => ({ field, cv: c, value: r1(food.per100g[field]), lo: r1(food.resolved[field].lo), hi: r1(food.resolved[field].hi) })),
  }))
  .sort((a, b) => a.name.localeCompare(b.name));
const offProximates = merged.filter((m) => m.proximates_g != null);
log(`→ ${contested.length} resolved foods still contested (a core nutrient's CV across tables above 30 %)`);
log(`→ ${offProximates.length} resolved foods whose water + protein + fat + carbs is off 100 g by more than 5 g:`);
for (const m of offProximates) log(`    ${m.name} (${m.fdcId}): ${m.proximates_g} g`);

// A conflict lists the separate foods a same-name group became; options folded into one food since
// (a reviewed fold, a copy) are one option.
const homeOf = new Map(merged.flatMap((m) => m.members.map((t) => [t, m.fdcId])));
for (let i = conflicts.length - 1; i >= 0; i--) {
  const seenHome = new Set();
  conflicts[i].options = conflicts[i].options.filter((o) => { const h = homeOf.get(o.lead) ?? o.lead; return !seenHome.has(h) && seenHome.add(h); });
  if (conflicts[i].options.length < 2) conflicts.splice(i, 1);
}
for (const m of merged.filter((x) => x.uncertainName)) conflicts.push({ key: key(m.name, m.category), kind: 'uncertain name', options: [{ lead: `${m.source}:${m.code}`, name: m.name, members: m.members, per100g: m.per100g, note: m.uncertainName }] });

mkdirSync(outDir, { recursive: true });
writeFileSync(`${outDir}/merged.json`, JSON.stringify(merged));
writeFileSync(`${outDir}/conflicts.json`, JSON.stringify(conflicts, null, 1));
writeFileSync(`${outDir}/contested.json`, JSON.stringify(contested, null, 1));
writeFileSync(`${HERE}../src/data/contested-foods.json`, `${JSON.stringify(contested, null, 1)}\n`);
const twinsMerged = merged.reduce((s, m) => s + m.aliases.length, 0);
const bySource = {};
for (const m of merged) bySource[m.source] = (bySource[m.source] ?? 0) + 1;
log(`→ ${merged.length} merged foods (${twinsMerged} twins folded in); primary record by table: ${JSON.stringify(bySource)}`);
log(`→ ${conflicts.length} same-name groups left as separate foods: ${conflicts.filter((c) => c.kind !== 'uncertain name').length} of a different form or an uncertain name, ${conflicts.filter((c) => c.kind === 'uncertain name').length} uncertain names`);
