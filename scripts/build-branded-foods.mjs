#!/usr/bin/env node
/**
 * Build custom records from USDA FoodData Central Branded Foods label data. Each record in
 * scripts/branded-foods.json lists plain products; every value is the median per 100 g over
 * the products whose label states it (FDC Branded stores label values per 100 g). Energy in
 * kJ is the label kcal × 4.184. A `pureOil` record is scaled to 100 g fat, since oil labels
 * round a 14 g serving; its energy is then 9 kcal per g of fat (EU 1169/2011 Annex XIV).
 *
 * Reads the compact Branded index scripts/data-raw/fdc/branded-index.jsonl, written once from
 * the bulk Branded Foods JSON (FoodData_Central_branded_food_json_2025-04-24.json) with
 * --index. Writes the records into src/data/custom-foods.json (merged as custom records by
 * scripts/merge-tables.mjs on every rebuild), adds or replaces them in src/data/usda-foods.json
 * and records the spec's NOVA group in food-nova-overrides.json for a record that has no reviewed group there
 * yet (a reviewed group wins and is stamped into both records). Idempotent.
 *
 * Usage:
 *   node scripts/build-branded-foods.mjs --index   # (re)build the Branded index from the bulk JSON
 *   node scripts/build-branded-foods.mjs           # build the records
 *   Then fill-nutrient-gaps.mjs, match-gi.mjs --write --rematch-predicted,
 *   build-fii-food-classes.mjs, build-inflammation-reference.mjs and rescore-recipes.mjs.
 */
import { createReadStream, createWriteStream, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const log = (...a) => process.stderr.write(a.join(' ') + '\n');
const path = (p) => join(ROOT, 'src/data', p);
const FDC = join(ROOT, 'scripts/data-raw/fdc');
const BULK = join(FDC, 'FoodData_Central_branded_food_json_2025-04-24.json');
const INDEX = join(FDC, 'branded-index.jsonl');
const SPEC = join(ROOT, 'scripts/branded-foods.json');
const sig = (x) => (x ? Number(x.toPrecision(4)) : x);
const r = (x, dp) => Math.round(x * 10 ** dp) / 10 ** dp;

/** FDC nutrient id → NutrientVector field. */
const FIELDS = {
  1008: 'energyKcal', 1051: 'water_g', 1003: 'protein_g', 1004: 'fat_g', 1258: 'satFat_g', 1257: 'transFat_g',
  1253: 'cholesterol_mg', 1005: 'carbs_g', 1079: 'fiber_g', 2000: 'sugar_g', 1093: 'sodium_mg', 1092: 'potassium_mg',
  1087: 'calcium_mg', 1089: 'iron_mg', 1090: 'magnesium_mg', 1162: 'vitC_mg', 1106: 'vitA_ug', 1114: 'vitD_ug',
};

async function buildIndex() {
  if (!existsSync(BULK)) throw new Error(`missing ${BULK} (download the Branded Foods JSON from https://fdc.nal.usda.gov/download-datasets)`);
  log(`→ indexing ${BULK}…`);
  const w = createWriteStream(INDEX);
  const rl = createInterface({ input: createReadStream(BULK, { highWaterMark: 1 << 22 }), crlfDelay: Infinity });
  let n = 0;
  for await (let line of rl) {
    line = line.trim();
    if (!line.startsWith('{"foodClass"')) continue;
    if (line.endsWith(',')) line = line.slice(0, -1);
    let f;
    try { f = JSON.parse(line); } catch { continue; }
    const nu = {};
    for (const x of f.foodNutrients ?? []) { const k = FIELDS[x.nutrient?.id]; if (k && x.amount != null) nu[k] = x.amount; }
    w.write(JSON.stringify({ id: f.fdcId, d: f.description, b: f.brandOwner, c: f.brandedFoodCategory, i: f.ingredients, date: f.publicationDate, n: nu }) + '\n');
    if (++n % 50000 === 0) log(`  ${n} products…`);
  }
  await new Promise((res) => w.end(res));
  log(`✓ ${n} products → ${INDEX}`);
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

async function build() {
  const spec = JSON.parse(readFileSync(SPEC, 'utf8'));
  const entries = Object.entries(spec).filter(([k]) => k !== '_doc');
  const want = new Set(entries.flatMap(([, e]) => e.products));
  log(`→ reading ${want.size} products from the Branded index…`);
  const products = new Map();
  const rl = createInterface({ input: createReadStream(INDEX), crlfDelay: Infinity });
  for await (const line of rl) {
    const id = Number(/"id":(\d+)/.exec(line)?.[1]);
    if (want.has(id)) products.set(id, JSON.parse(line));
  }
  const missing = [...want].filter((id) => !products.has(id));
  if (missing.length) throw new Error(`Branded products not in the index: ${missing.join(', ')}`);

  const customs = JSON.parse(readFileSync(path('custom-foods.json'), 'utf8'));
  let usdaText = readFileSync(path('usda-foods.json'), 'utf8');
  const nova = JSON.parse(readFileSync(path('food-nova-overrides.json'), 'utf8'));
  for (const [key, e] of entries) {
    const fdcId = Number(key);
    // A reviewed group in food-nova-overrides.json wins over the spec's starting value.
    const group = nova[fdcId]?.nova ?? e.nova;
    const labels = e.products.map((id) => products.get(id));
    const n = {};
    for (const field of Object.values(FIELDS)) {
      const vals = labels.map((p) => p.n[field]).filter((v) => Number.isFinite(v));
      if (vals.length) n[field] = sig(median(vals));
    }
    if (e.pureOil) {
      const k = 100 / n.fat_g;
      for (const f of ['satFat_g', 'transFat_g']) if (n[f] != null) n[f] = sig(n[f] * k);
      Object.assign(n, { fat_g: 100, protein_g: 0, carbs_g: 0, sugar_g: 0, fiber_g: 0, energyKcal: 900 });
    }
    n.energyKj = sig(n.energyKcal * 4.184);
    const source = `${labels.length === 1 ? 'USDA FDC Branded' : 'Median of USDA FDC Branded'} ${labels.map((p) => `${p.id} (${p.b ?? ''}, ${p.d})`).join('; ')} (label data${labels[0].date ? `, ${labels.map((p) => p.date).sort().at(-1)}` : ''})${e.pureOil ? '; scaled to 100 g fat' : ''}`;
    const custom = { fdcId, description: e.description, category: e.category, nova: group, portions: e.portions, n, source };
    const idx = customs.findIndex((c) => c.fdcId === fdcId);
    if (idx >= 0) customs[idx] = custom; else customs.push(custom);
    const p = e.portions[0];
    const ml = /cup/.test(p.label) ? 236.588 * (parseFloat(p.label) || (p.label.includes('1/4') ? 0.25 : 1)) : /tbsp/.test(p.label) ? 14.787 : /tsp/.test(p.label) ? 4.929 : null;
    const usda = { fdcId, description: e.description, n, category: e.category, nova: group, source };
    if (ml) { const gPerMl = p.grams / ml; usda.per100g = { cup: r(100 / (gPerMl * 236.588), 4), flOz: r(100 / (gPerMl * 29.5735), 4), tbsp: r(100 / (gPerMl * 14.787), 4), tsp: r(100 / (gPerMl * 4.929), 4) }; }
    const lines = usdaText.split('\n').filter((l) => !l.startsWith(`  {"fdcId":${fdcId},`));
    const close = lines.lastIndexOf(']');
    let prev = close - 1;
    while (prev >= 0 && lines[prev].trim() === '') prev--;
    if (!lines[prev].endsWith(',')) lines[prev] += ',';
    lines.splice(close, 0, '  ' + JSON.stringify(usda));
    usdaText = lines.join('\n');
    nova[fdcId] ??= { nova: e.nova, reason: `${e.note} — label data (scripts/branded-foods.json)` };
    log(`  ${fdcId} ${e.description}: ${n.energyKcal} kcal, fat ${n.fat_g}, sugar ${n.sugar_g}, Na ${n.sodium_mg} (${labels.length} label${labels.length > 1 ? 's' : ''})`);
  }
  JSON.parse(usdaText);
  writeFileSync(path('usda-foods.json'), usdaText);
  writeFileSync(path('custom-foods.json'), '[\n' + customs.map((c) => '  ' + JSON.stringify(c)).join(',\n') + '\n]\n');
  const fmt = (o) => JSON.stringify(o).replace(/,"/g, ', "').replace(/":/g, '": ').replace(/^\{/, '{ ').replace(/\}$/, ' }');
  writeFileSync(path('food-nova-overrides.json'), '{\n' + Object.entries(nova).map(([k, v]) => `  ${JSON.stringify(k)}: ${k === '_doc' ? JSON.stringify(v) : fmt(v)}`).join(',\n') + '\n}\n');
  log(`✓ ${entries.length} label-data records`);
}

if (process.argv.includes('--index')) await buildIndex(); else await build();
