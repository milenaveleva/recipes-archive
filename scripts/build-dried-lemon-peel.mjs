#!/usr/bin/env node
/**
 * Build the dried lemon peel record (ground dried peel, a spice). No food table carries it, so it
 * is calculated from USDA 167749 (lemon peel, raw) by water removal (Greenfield & Southgate 2003,
 * calculation by solids): every nutrient × k, where k = (100 − W_dried) / (100 − W_raw) brings
 * the water to 12.9 g, the analysed water of the one dried citrus peel in the combined tables
 * (TW-FDA P0201401, tangerine peel, chenpi). Vitamin C is left out: drying destroys an unknown
 * share of it and no dried-peel analysis gives the loss. Its volume weight is the raw peel's
 * (USDA 167749: 6 g per tablespoon of grated peel).
 *
 * Writes the record into src/data/custom-foods.json (merged as a custom record by
 * scripts/merge-tables.mjs on every rebuild). Idempotent; progress goes to stderr.
 *
 * Usage: node scripts/build-dried-lemon-peel.mjs
 *   Then rebuild the bundle in the order of src/data/README.md.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const log = (...a) => process.stderr.write(a.join(' ') + '\n');
const path = (p) => join(ROOT, 'src/data', p);
const r = (x, dp) => Math.round(x * 10 ** dp) / 10 ** dp;
const sig = (x) => (x ? Number(x.toPrecision(4)) : x);

const FDC_ID = 9000186;
const BASE = 167749;
const DESCRIPTION = 'Lemon peel, dried';
/** Analysed water of TW-FDA P0201401 (tangerine peel, chenpi, dried), g per 100 g. */
const WATER_DRIED = 12.9;
/** Heat-labile, with no measured drying loss for citrus peel: left unknown. */
const DROP = new Set(['vitC_mg']);

log('→ reading the bundled foods…');
const base = JSON.parse(readFileSync(path('usda-foods.json'), 'utf8')).find((f) => f.fdcId === BASE);
if (!base) throw new Error(`missing USDA ${BASE}`);
const k = (100 - WATER_DRIED) / (100 - base.n.water_g);
const n = {};
for (const [key, v] of Object.entries(base.n)) {
  if (DROP.has(key) || typeof v !== 'number') continue;
  // Energy is recomputed from the concentrated components when the bundle is written.
  n[key] = sig(v * k);
}
n.water_g = WATER_DRIED;
log(`  water ${base.n.water_g} → ${WATER_DRIED} g (×${k.toFixed(3)}); fibre ${n.fiber_g} g, potassium ${n.potassium_mg} mg`);

const custom = {
  fdcId: FDC_ID,
  description: DESCRIPTION,
  category: base.category,
  nova: 1,
  portions: [{ label: '1 tbsp', grams: 6 }],
  n,
  source: `USDA ${BASE} (lemon peel, raw) dried to the 12.9 g water of TW-FDA P0201401 (tangerine peel, chenpi, dried) (×${r(k, 3)}); vitamin C not given (drying loss unknown); 6 g per tablespoon as USDA ${BASE}`,
};

log('→ writing custom-foods.json…');
const text = readFileSync(path('custom-foods.json'), 'utf8');
const lines = text.split('\n');
const at = lines.findIndex((l) => l.startsWith(`  {"fdcId":${FDC_ID},`));
const line = '  ' + JSON.stringify(custom);
if (at >= 0) lines[at] = line + (lines[at].endsWith(',') ? ',' : '');
else {
  const last = lines.map((l, i) => [l, i]).filter(([l]) => l.startsWith('  {')).pop()[1];
  lines[last] = lines[last].endsWith(',') ? lines[last] : `${lines[last]},`;
  lines.splice(last + 1, 0, line);
}
const next = lines.join('\n');
JSON.parse(next);
writeFileSync(path('custom-foods.json'), next);
log(`✓ dried lemon peel (fdcId ${FDC_ID})`);
