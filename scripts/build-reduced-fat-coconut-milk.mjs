#!/usr/bin/env node
/**
 * Build the reduced-fat coconut milk record. The house coconut milk is the reduced-fat
 * ("light") canned kind, which is standard canned coconut milk made with more water. USDA
 * carries no reduced-fat record, so this one is USDA 170173 (canned coconut milk) diluted
 * with water to 40 % of its solids: every nutrient × 0.4 and water 100 − 0.4 × the solids,
 * which puts its fat at the typical label value of reduced-fat canned coconut milk (≈ 8.5 g
 * per 100 g against 21.3 g) and its water near the analysed reduced-fat milk of AFCD R3
 * (F002990, 89.7 g).
 *
 * Writes the record into src/data/custom-foods.json (the curated-foods file that
 * scripts/merge-tables.mjs merges as a custom record on every food-database rebuild; it carries its `nova`
 * and a volume portion so a rebuild keeps both, and its NOVA group is also recorded in
 * food-nova-overrides.json) and appends it to src/data/usda-foods.json, so no rebuild is
 * needed now. Copies the base record's GI entry in food-scoring.json. Idempotent.
 *
 * Usage: node scripts/build-reduced-fat-coconut-milk.mjs
 *   Then rebuild the classes (build-fii-food-classes.mjs), the inflammation reference
 *   (build-inflammation-reference.mjs) and rescore (rescore-recipes.mjs).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const log = (...a) => process.stderr.write(a.join(' ') + '\n');
const path = (p) => join(ROOT, 'src/data', p);
const r = (x, dp) => Math.round(x * 10 ** dp) / 10 ** dp;

const FDC_ID = 9000104;
const BASE = 170173;
/** Share of the canned coconut milk in the reduced-fat milk; the rest is water. */
const SHARE = 0.4;
const DESCRIPTION = 'Milk, coconut, canned, reduced fat';

log('→ reading USDA foods…');
const usdaText = readFileSync(path('usda-foods.json'), 'utf8');
const base = JSON.parse(usdaText).find((f) => f.fdcId === BASE);
if (!base) throw new Error(`missing USDA ${BASE}`);
const n = Object.fromEntries(Object.entries(base.n).map(([k, v]) => [k, typeof v === 'number' ? r(v * SHARE, 3) : v]));
// The added water dilutes the solids, so water is the rest of the 100 g, not water × SHARE.
if (base.n.water_g != null) n.water_g = r(100 - (100 - base.n.water_g) * SHARE, 3);
log(`  ${DESCRIPTION}: ${SHARE * 100} % canned coconut milk; fat ${base.n.fat_g}→${n.fat_g} g, energy ${base.n.energyKcal}→${n.energyKcal} kcal per 100 g`);
// Water dilution brings the density close to water's: one cup ≈ 240 g.
const custom = {
  fdcId: FDC_ID,
  description: DESCRIPTION,
  category: base.category,
  nova: base.nova,
  portions: [{ label: '1 cup', grams: 240 }],
  n,
  source: `USDA ${BASE} × ${SHARE} (diluted with water to reduced-fat canned coconut milk)`,
};
const usda = { fdcId: FDC_ID, description: DESCRIPTION, n, category: base.category, nova: base.nova, per100g: { cup: r(100 / 240, 4), flOz: r(800 / 240, 4), tbsp: r(1600 / 240, 4), tsp: r(4800 / 240, 4) } };

log('→ writing custom-foods.json…');
const customs = JSON.parse(readFileSync(path('custom-foods.json'), 'utf8')).filter((c) => c.fdcId !== FDC_ID);
writeFileSync(path('custom-foods.json'), '[\n' + [...customs, custom].map((c) => '  ' + JSON.stringify(c)).join(',\n') + '\n]\n');

log('→ appending to usda-foods.json…');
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
if (nova[FDC_ID] == null) addEntry('food-nova-overrides.json', `  "${FDC_ID}": ${fmt({ nova: base.nova, reason: `reduced-fat canned coconut milk — canned coconut milk with more water, as USDA ${BASE}` })}`);

log(`✓ reduced-fat coconut milk (fdcId ${FDC_ID})`);
