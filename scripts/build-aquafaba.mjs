#!/usr/bin/env node
/**
 * Build the aquafaba record (the liquid of canned chickpeas). No table or label carries the
 * liquid alone, so it is calculated by mass balance from two USDA SR Legacy records of the same
 * canned chickpeas (Greenfield & Southgate 2003, calculation from the parts of a food):
 * 175206 (solids and liquids) is the can's whole contents, 173800 (drained solids) its solids,
 * and the solids are 253 g of the can's 448 g (USDA portions "1 can drained" and "1 can, total
 * can contents"), so for every nutrient
 *     liquid = (whole − f × solids) / (1 − f),   f = 253 / 448.
 * Only the proximates and the minerals are calculated this way (vitamins and fatty-acid
 * fractions of two separate analyses do not balance); a negative difference is stored as 0.
 * The liquid's fat is chickpea fat, so its saturated, mono- and polyunsaturated fat and ALA take
 * the drained solids' shares of fat. Energy in kJ is the kcal × 4.184; the remaining fields are
 * left to fill-nutrient-gaps.mjs.
 *
 * Reads the FoodData Central SR Legacy bulk JSON (scripts/lib/fdc.mjs, downloaded once into the
 * git-ignored scripts/data-raw/fdc/). Writes the record into src/data/custom-foods.json (merged
 * as a custom record by scripts/merge-tables.mjs on every rebuild), adds or replaces it in
 * src/data/usda-foods.json and records its NOVA group (3, as the canned chickpeas) in
 * food-nova-overrides.json. Idempotent.
 *
 * Usage: node scripts/build-aquafaba.mjs
 *   Then fill-nutrient-gaps.mjs, match-gi.mjs --write, build-fii-food-classes.mjs and
 *   rescore-recipes.mjs.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadFdc, fdcVector } from './lib/fdc.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const log = (...a) => process.stderr.write(a.join(' ') + '\n');
const path = (p) => join(ROOT, 'src/data', p);
const r = (x, dp) => Math.round(x * 10 ** dp) / 10 ** dp;
const sig = (x) => (x ? Number(x.toPrecision(4)) : x);

const FDC_ID = 9000184;
const WHOLE = 175206;
const SOLIDS = 173800;
const CAN_G = 448;
const SOLIDS_G = 253;
const DESCRIPTION = 'Aquafaba (chickpea cooking liquid)';
const CATEGORY = 'Legumes and Legume Products';
const NOVA = 3;

log('→ reading USDA SR Legacy…');
const fdc = loadFdc({ log });
const whole = fdc.get(WHOLE);
const solids = fdc.get(SOLIDS);
if (!whole || !solids) throw new Error(`missing USDA ${WHOLE} or ${SOLIDS}`);
const w = fdcVector(whole).n;
const s = fdcVector(solids).n;
const f = SOLIDS_G / CAN_G;
const BALANCED = ['energyKcal', 'water_g', 'protein_g', 'fat_g', 'carbs_g', 'fiber_g', 'sodium_mg', 'potassium_mg', 'calcium_mg', 'magnesium_mg', 'iron_mg', 'phosphorus_mg', 'zinc_mg', 'copper_mg', 'manganese_mg', 'cholesterol_mg'];
const FAT_SHARES = ['satFat_g', 'monoFat_g', 'polyFat_g', 'ala_g'];
const n = {};
for (const k of BALANCED) {
  if (!Number.isFinite(w[k]) || !Number.isFinite(s[k])) continue;
  n[k] = sig(Math.max(0, (w[k] - f * s[k]) / (1 - f)));
}
for (const k of FAT_SHARES) if (Number.isFinite(s[k])) n[k] = sig((n.fat_g * s[k]) / s.fat_g);
n.energyKj = sig(n.energyKcal * 4.184);
log(`  solids ${r(f * 100, 1)} % of the can; liquid: ${n.energyKcal} kcal, water ${n.water_g} g, protein ${n.protein_g} g, carbs ${n.carbs_g} g, sodium ${n.sodium_mg} mg`);

const source = `Calculated by mass balance from USDA SR Legacy ${WHOLE} (chickpeas, canned, solids and liquids) and ${SOLIDS} (canned, drained solids), solids ${SOLIDS_G} g of a ${CAN_G} g can (the USDA can portions)`;
const custom = { fdcId: FDC_ID, description: DESCRIPTION, category: CATEGORY, nova: NOVA, portions: [{ label: '1 tbsp', grams: 15 }], n, source };
const usda = { fdcId: FDC_ID, description: DESCRIPTION, n, category: CATEGORY, nova: NOVA, source, per100g: { cup: r(100 / (15 / 14.787 * 236.588), 4), flOz: r(100 / (15 / 14.787 * 29.5735), 4), tbsp: r(100 / 15, 4), tsp: r(100 / (15 / 14.787 * 4.929), 4) } };

log('→ writing custom-foods.json…');
const customs = JSON.parse(readFileSync(path('custom-foods.json'), 'utf8'));
const at = customs.findIndex((c) => c.fdcId === FDC_ID);
if (at >= 0) customs[at] = custom; else customs.push(custom);
writeFileSync(path('custom-foods.json'), '[\n' + customs.map((c) => '  ' + JSON.stringify(c)).join(',\n') + '\n]\n');

log('→ writing usda-foods.json…');
const usdaText = readFileSync(path('usda-foods.json'), 'utf8');
const old = usdaText.split('\n').find((l) => l.startsWith(`  {"fdcId":${FDC_ID},`));
let usdaNext;
if (old) {
  // Keep the record's place and its gap fills; replace the calculated values.
  const prev = JSON.parse(old.replace(/,$/, ''));
  const fills = Object.fromEntries(Object.entries(prev.n).filter(([k]) => prev.gapFill?.[k]));
  const rec = { ...prev, ...usda, n: { ...n, ...fills } };
  usdaNext = usdaText.replace(old, '  ' + JSON.stringify(rec) + (old.endsWith(',') ? ',' : ''));
} else {
  const lines = usdaText.split('\n');
  const close = lines.lastIndexOf(']');
  let prev = close - 1;
  while (prev >= 0 && lines[prev].trim() === '') prev--;
  if (!lines[prev].endsWith(',')) lines[prev] += ',';
  lines.splice(close, 0, '  ' + JSON.stringify(usda));
  usdaNext = lines.join('\n');
}
JSON.parse(usdaNext);
writeFileSync(path('usda-foods.json'), usdaNext);

log('→ recording the NOVA override…');
const novaText = readFileSync(path('food-nova-overrides.json'), 'utf8');
if (JSON.parse(novaText)[FDC_ID] == null) {
  const next = `${novaText.replace(/\s*\}\s*$/, '')},\n  "${FDC_ID}": { "nova": ${NOVA}, "reason": "aquafaba — the liquid of canned chickpeas, as USDA ${WHOLE}" }\n}\n`;
  JSON.parse(next);
  writeFileSync(path('food-nova-overrides.json'), next);
}

log(`✓ aquafaba (fdcId ${FDC_ID})`);
