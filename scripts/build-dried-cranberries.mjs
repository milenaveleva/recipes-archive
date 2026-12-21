#!/usr/bin/env node
/**
 * Build the unsweetened dried cranberry record (the chewy kind, dried whole without sugar
 * infusion). No food table or label carries it, so it is calculated from USDA 171722 (raw
 * cranberries) by water removal (Greenfield & Southgate 2003, calculation by solids): every
 * nutrient × k, where k = (100 − W_dried) / (100 − W_raw) brings the water to 15.8 g, the
 * analysed water of USDA SR 171723 (dried sweetened cranberries).
 *
 * Drying destroys part of the heat-labile vitamins. Their retention comes from the same pair
 * of USDA records: 171723 is fruit infused with syrup, so each vitamin is read per gram of
 * fibre (fibre stays with the fruit solids), R = (V_dried / fibre_dried) / (V_raw / fibre_raw),
 * capped at 1. Minerals are not given this loss: in 171723 they also leach into the syrup,
 * which plain drying does not do.
 *
 * Writes the record into src/data/custom-foods.json (merged as a custom record by
 * scripts/merge-tables.mjs on every rebuild) and replaces it in src/data/usda-foods.json, so no rebuild is needed now.
 * Idempotent.
 *
 * Usage: node scripts/build-dried-cranberries.mjs
 *   Then fill-nutrient-gaps.mjs, match-gi.mjs --write --rematch-predicted,
 *   build-fii-food-classes.mjs, build-inflammation-reference.mjs and rescore-recipes.mjs.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const log = (...a) => process.stderr.write(a.join(' ') + '\n');
const path = (p) => join(ROOT, 'src/data', p);
const r = (x, dp) => Math.round(x * 10 ** dp) / 10 ** dp;
const sig = (x) => (x ? Number(x.toPrecision(4)) : x);

const FDC_ID = 9000120;
const BASE = 171722;
const DESCRIPTION = 'Cranberries, dried, unsweetened';
/** Analysed water of USDA SR 171723 (cranberries, dried, sweetened), g per 100 g. */
const WATER_DRIED = 15.8;
/** USDA SR 171723 per 100 g: the vitamins and the fibre that sets its fruit share. */
const SR_DRIED = { fiber_g: 5.3, vitC_mg: 0.2, thiamin_mg: 0.013, riboflavin_mg: 0.028, niacin_mg: 0.548, vitB6_mg: 0.038, folate_ug: 0, folateDfe_ug: 0, vitA_ug: 2, vitE_mg: 2.1, vitK_ug: 7.6, luteinZeaxanthin_ug: 138, choline_mg: 8.3 };

log('→ reading USDA foods…');
const usdaText = readFileSync(path('usda-foods.json'), 'utf8');
const base = JSON.parse(usdaText).find((f) => f.fdcId === BASE);
if (!base) throw new Error(`missing USDA ${BASE}`);
const k = (100 - WATER_DRIED) / (100 - base.n.water_g);
const retention = {};
for (const [key, v] of Object.entries(SR_DRIED)) {
  if (key === 'fiber_g' || !base.n[key]) continue;
  retention[key] = Math.min(1, v / SR_DRIED.fiber_g / (base.n[key] / base.n.fiber_g));
}
const n = Object.fromEntries(
  Object.entries(base.n).map(([key, v]) => [key, typeof v === 'number' ? sig(v * k * (retention[key] ?? 1)) : v]),
);
n.water_g = WATER_DRIED;
log(`  water ${base.n.water_g}→${WATER_DRIED} g (×${k.toFixed(3)}); energy ${n.energyKcal} kcal, sugar ${n.sugar_g} g, fibre ${n.fiber_g} g`);
log(`  drying retention: ${Object.entries(retention).filter(([, v]) => v < 1).map(([key, v]) => `${key} ${v.toFixed(3)}`).join(', ')}`);

const losses = Object.entries(retention).filter(([, v]) => v < 1).map(([key]) => key.replace(/_.*$/, '')).join(', ');
const custom = {
  fdcId: FDC_ID,
  description: DESCRIPTION,
  category: base.category,
  nova: 1,
  portions: [{ label: '1/4 cup', grams: 40 }],
  n,
  source: `USDA ${BASE} (raw cranberries) dried to the 15.8 g water of USDA 171723 (×${r(k, 3)}); ${losses} lowered by the drying losses of USDA 171723 per gram of fibre; 40 g per 1/4 cup as USDA 171723`,
};
const usda = { fdcId: FDC_ID, description: DESCRIPTION, n, category: base.category, nova: 1, source: custom.source, per100g: { cup: r(100 / 160, 4), flOz: r(800 / 160, 4), tbsp: r(1600 / 160, 4), tsp: r(4800 / 160, 4) } };

log('→ writing custom-foods.json…');
const customLines = readFileSync(path('custom-foods.json'), 'utf8').split('\n');
const at = customLines.findIndex((l) => l.startsWith(`  {"fdcId":${FDC_ID},`));
const line = '  ' + JSON.stringify(custom);
if (at >= 0) customLines[at] = line + (customLines[at].endsWith(',') ? ',' : '');
else throw new Error(`custom-foods.json has no ${FDC_ID} line to replace`);
const customNext = customLines.join('\n');
JSON.parse(customNext);
writeFileSync(path('custom-foods.json'), customNext);

log('→ replacing the usda-foods.json record…');
const lines = usdaText.split('\n');
const ui = lines.findIndex((l) => l.startsWith(`  {"fdcId":${FDC_ID},`));
if (ui < 0) throw new Error(`usda-foods.json has no ${FDC_ID} line to replace`);
lines[ui] = '  ' + JSON.stringify(usda) + (lines[ui].endsWith(',') ? ',' : '');
const usdaNext = lines.join('\n');
JSON.parse(usdaNext);
writeFileSync(path('usda-foods.json'), usdaNext);

log(`✓ unsweetened dried cranberries (fdcId ${FDC_ID})`);
