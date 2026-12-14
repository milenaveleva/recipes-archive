#!/usr/bin/env node
/**
 * Write src/data/fodmap.json, the FODMAP components the scoring engine reads (src/core/fodmap.ts),
 * for every food in the bundled food data (src/data/usda-foods.json): each bundled fdcId is
 * resolved to its merged food (scripts/merge-tables.mjs; the merged food itself, one of its
 * `aliases`, or the explicit target in scripts/lib/tables/repoint-orphans.json) and takes that
 * food's values from scripts/build-fodmap.mjs; a bundled food with no merged food takes its own
 * (build-fodmap.mjs --bundled).
 *
 *   node scripts/bundle-fodmap.mjs --dir <dir>   # reads <dir>/merged.json and <dir>/fodmap.json
 *
 * Output: { "<fdcId>": { v: [fructan, gos, fructose, glucose, lactose, sorbitol, mannitol] (g per
 * 100 g raw food), q: "mbe…" (one letter per value: measured, borrowed, estimated), c: class,
 * m: merged fdcId when it differs } }. The count of bundled foods without values goes to stderr.
 */
import { readFileSync, writeFileSync, writeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const log = (s) => writeSync(2, `${s}\n`);
const args = process.argv.slice(2);
const dir = args.includes('--dir') ? args[args.indexOf('--dir') + 1] : null;
if (!dir) throw new Error('--dir <dir> is required');

const FIELDS = ['fructan_g', 'gos_g', 'fructose_g', 'glucose_g', 'lactose_g', 'sorbitol_g', 'mannitol_g'];
log('reading merged foods and FODMAP values …');
const merged = JSON.parse(readFileSync(`${dir}/merged.json`, 'utf8'));
const fodmap = JSON.parse(readFileSync(`${dir}/fodmap.json`, 'utf8'));
const orphans = JSON.parse(readFileSync(`${ROOT}scripts/lib/tables/repoint-orphans.json`, 'utf8'));
const home = new Map();
for (const f of merged) {
  home.set(f.fdcId, f.fdcId);
  for (const a of f.aliases ?? []) if (!home.has(a)) home.set(a, f.fdcId);
}
// An orphan that has since gained a merged home keeps it; an orphan's target may itself be folded
// into another merged food: follow it to that food.
for (const [id, o] of Object.entries(orphans)) if (id !== '_doc' && !home.has(Number(id))) home.set(Number(id), home.get(o.to) ?? o.to);

const bundled = JSON.parse(readFileSync(`${ROOT}src/data/usda-foods.json`, 'utf8'));
const out = {};
const missing = [];  // bundled foods build-fodmap.mjs was not given
for (const food of bundled) {
  const to = home.get(food.fdcId) ?? food.fdcId;
  const rec = fodmap[to];
  if (!rec) { missing.push(food); continue; }
  const entry = { v: FIELDS.map((k) => rec.v[k]), q: FIELDS.map((k) => rec.q[k][0]).join(''), c: rec.c };
  if (to !== food.fdcId) entry.m = to;
  out[food.fdcId] = entry;
}
writeFileSync(`${ROOT}src/data/fodmap.json`, `${JSON.stringify(out)}\n`);
log(`→ ${Object.keys(out).length} of ${bundled.length} bundled foods → src/data/fodmap.json; ${missing.length} without FODMAP values`);
