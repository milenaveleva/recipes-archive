#!/usr/bin/env node
/**
 * Write src/data/fodmap.json, the FODMAP components the scoring engine reads (src/core/fodmap.ts),
 * for every food in the bundled food data (src/data/usda-foods.json): each bundled fdcId is
 * resolved to its merged food (scripts/lib/tables/home.mjs: the merged food itself, one of its
 * `aliases`, or the explicit target in scripts/lib/tables/repoint-orphans.json) and takes that
 * food's values from scripts/build-fodmap.mjs; a bundled food with no merged food takes its own
 * (build-fodmap.mjs --bundled).
 *
 *   node scripts/bundle-fodmap.mjs --dir <dir>   # reads <dir>/merged.json and <dir>/fodmap.json
 *
 * Output: { "<fdcId>": { v: [fructan, gos, fructose, glucose, lactose, sorbitol, mannitol] (g per
 * 100 g raw food), q: "mbe…" (one letter per value: m measured, l lower bound (a partial
 * measurement), b borrowed from two or more sources, s borrowed from a single source, e estimated),
 * c: class, m: merged fdcId when it differs } }, plus "<fdcId>:<variant>" entries for the variants
 * a line's words select (low-fodmap, sourdough, greens). The count of bundled foods without values goes to stderr.
 */
import { readFileSync, writeFileSync, writeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { homeMap } from './lib/tables/home.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const log = (s) => writeSync(2, `${s}\n`);
const args = process.argv.slice(2);
const dir = args.includes('--dir') ? args[args.indexOf('--dir') + 1] : null;
if (!dir) throw new Error('--dir <dir> is required');

const FIELDS = ['fructan_g', 'gos_g', 'fructose_g', 'glucose_g', 'lactose_g', 'sorbitol_g', 'mannitol_g'];
log('reading merged foods and FODMAP values …');
const merged = JSON.parse(readFileSync(`${dir}/merged.json`, 'utf8'));
const fodmap = JSON.parse(readFileSync(`${dir}/fodmap.json`, 'utf8'));
const home = homeMap(merged);

const bundled = JSON.parse(readFileSync(`${ROOT}src/data/usda-foods.json`, 'utf8'));
const out = {};
const missing = [];  // bundled foods build-fodmap.mjs was not given
for (const food of bundled) {
  const to = home.get(food.fdcId) ?? food.fdcId;
  const rec = fodmap[to];
  if (!rec) { missing.push(food); continue; }
  const pack = (r) => ({ v: FIELDS.map((k) => r.v[k]), q: FIELDS.map((k) => r.q[k][0]).join(''), c: r.c, ...(to !== food.fdcId ? { m: to } : {}) });
  out[food.fdcId] = pack(rec);
  // Variants a line's own words select (src/core/fodmap.ts FODMAP_VARIANTS): "<fdcId>:<variant>".
  for (const [name, variant] of Object.entries(rec.variants ?? {})) out[`${food.fdcId}:${name}`] = pack(variant);
}
writeFileSync(`${ROOT}src/data/fodmap.json`, `${JSON.stringify(out)}\n`);
log(`→ ${Object.keys(out).length} of ${bundled.length} bundled foods → src/data/fodmap.json; ${missing.length} without FODMAP values`);
