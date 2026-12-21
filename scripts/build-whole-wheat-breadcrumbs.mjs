#!/usr/bin/env node
/**
 * Build the dry whole-wheat breadcrumb record (also used for whole-wheat panko). No table
 * carries whole-wheat breadcrumbs, so the record is calculated from USDA 172688
 * (whole-wheat bread, commercially prepared) by water removal (Greenfield & Southgate 2003,
 * calculation by solids): every nutrient × k, where k = (100 − W_crumbs) / (100 − W_bread)
 * brings the water to 6.51 g, the analysed water of USDA SR 174928 (dry plain breadcrumbs).
 * The bread is already baked, so drying it into crumbs is treated as loss-free; the volume
 * portion is that of 174928 (108 g per cup).
 *
 * Writes the record into src/data/custom-foods.json (merged as a custom record by scripts/merge-tables.mjs on
 * every rebuild), adds or replaces it in src/data/usda-foods.json, records its NOVA group (4,
 * as the bread) in food-nova-overrides.json and copies the bread's GI entry. Idempotent.
 *
 * Usage: node scripts/build-whole-wheat-breadcrumbs.mjs
 *   Then fill-nutrient-gaps.mjs, build-fii-food-classes.mjs, build-inflammation-reference.mjs
 *   and rescore-recipes.mjs.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const log = (...a) => process.stderr.write(a.join(' ') + '\n');
const path = (p) => join(ROOT, 'src/data', p);
const r = (x, dp) => Math.round(x * 10 ** dp) / 10 ** dp;
const sig = (x) => (x ? Number(x.toPrecision(4)) : x);

const FDC_ID = 9000124;
const BASE = 172688;
const CRUMBS = 174928;
const DESCRIPTION = 'Bread crumbs, whole-wheat, dry';

log('→ reading USDA foods…');
const usdaText = readFileSync(path('usda-foods.json'), 'utf8');
const all = JSON.parse(usdaText);
const base = all.find((f) => f.fdcId === BASE);
const crumbs = all.find((f) => f.fdcId === CRUMBS);
if (!base || !crumbs) throw new Error(`missing USDA ${BASE} or ${CRUMBS}`);
// The bread's own values only: its gap fills are re-derived for the new record by fill-nutrient-gaps.mjs.
const own = Object.fromEntries(Object.entries(base.n).filter(([k]) => !base.gapFill?.[k]));
const k = (100 - crumbs.n.water_g) / (100 - own.water_g);
const n = Object.fromEntries(Object.entries(own).map(([key, v]) => [key, typeof v === 'number' ? sig(v * k) : v]));
n.water_g = crumbs.n.water_g;
log(`  water ${own.water_g}→${n.water_g} g (×${k.toFixed(3)}); energy ${n.energyKcal} kcal, fibre ${n.fiber_g} g`);

const source = `USDA ${BASE} (whole-wheat bread) dried to the ${crumbs.n.water_g} g water of USDA ${CRUMBS} (dry breadcrumbs) (×${r(k, 3)}); 108 g per cup as USDA ${CRUMBS}`;
const custom = { fdcId: FDC_ID, description: DESCRIPTION, category: base.category, nova: base.nova, portions: [{ label: '1 cup', grams: 108 }], n, source };
const usda = { fdcId: FDC_ID, description: DESCRIPTION, n, category: base.category, nova: base.nova, source, per100g: { cup: r(100 / 108, 4), flOz: r(800 / 108, 4), tbsp: r(1600 / 108, 4), tsp: r(4800 / 108, 4) } };

log('→ writing custom-foods.json…');
const customs = JSON.parse(readFileSync(path('custom-foods.json'), 'utf8')).filter((c) => c.fdcId !== FDC_ID);
writeFileSync(path('custom-foods.json'), '[\n' + [...customs, custom].map((c) => '  ' + JSON.stringify(c)).join(',\n') + '\n]\n');

log('→ writing usda-foods.json…');
const lines = usdaText.split('\n').filter((l) => !l.startsWith(`  {"fdcId":${FDC_ID},`));
const close = lines.lastIndexOf(']');
let prev = close - 1;
while (prev >= 0 && lines[prev].trim() === '') prev--;
if (!lines[prev].endsWith(',')) lines[prev] += ',';
lines.splice(close, 0, '  ' + JSON.stringify(usda));
const usdaNext = lines.join('\n');
JSON.parse(usdaNext);
writeFileSync(path('usda-foods.json'), usdaNext);

/** Insert one-line entries before an object file's closing brace, validating before writing. */
function addEntry(file, entry) {
  const text = readFileSync(path(file), 'utf8');
  const next = `${text.replace(/\s*\}\s*$/, '')},\n${entry}\n}\n`;
  JSON.parse(next);
  writeFileSync(path(file), next);
}
const fmt = (o) => JSON.stringify(o).replace(/,"/g, ', "').replace(/":/g, '": ').replace(/^\{/, '{ ').replace(/\}$/, ' }');

log('→ copying the GI entry and NOVA override…');
const scoring = JSON.parse(readFileSync(path('food-scoring.json'), 'utf8'));
if (scoring[BASE] && scoring[FDC_ID] == null) addEntry('food-scoring.json', `  "${FDC_ID}": ${fmt(scoring[BASE])}`);
const nova = JSON.parse(readFileSync(path('food-nova-overrides.json'), 'utf8'));
if (nova[FDC_ID] == null) addEntry('food-nova-overrides.json', `  "${FDC_ID}": ${fmt({ nova: base.nova, reason: `whole-wheat breadcrumbs — dried whole-wheat bread, as USDA ${BASE}` })}`);

log(`✓ whole-wheat breadcrumbs (fdcId ${FDC_ID})`);
