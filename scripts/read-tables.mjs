#!/usr/bin/env node
/**
 * Run the food-composition table readers (scripts/lib/tables/<id>.mjs) and report, per table:
 * foods read, kinds, how many have an English name, field coverage, and every food that breaks
 * the shared TableFood contract (scripts/lib/tables/contract.mjs).
 *
 *   node scripts/read-tables.mjs                # every table with a reader
 *   node scripts/read-tables.mjs --only cnf,bls # just these ids
 *   node scripts/read-tables.mjs --sample 3     # also print 3 example foods per table
 *   node scripts/read-tables.mjs --out <dir>    # write each table's foods to <dir>/<id>.json
 *
 * Progress and the report go to stderr; --json also prints a JSON summary (foods, English
 * names, kinds, contract problems per table) to stdout.
 */
import { existsSync, mkdirSync, writeFileSync, writeSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SOURCES, NUTRIENT_FIELDS, checkTableFood } from './lib/tables/contract.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const log = (s) => writeSync(2, `${s}\n`);
const args = process.argv.slice(2);
const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const only = arg('--only')?.split(',');
const sample = Number(arg('--sample') ?? 0);
const outDir = arg('--out');

const summary = {};
for (const id of Object.keys(SOURCES)) {
  if (only && !only.includes(id)) continue;
  const reader = `${HERE}lib/tables/${id}.mjs`;
  if (!existsSync(reader)) {
    log(`[${id}] no reader yet`);
    continue;
  }
  log(`[${id}] reading…`);
  const t0 = Date.now();
  const { readTable } = await import(pathToFileURL(reader).href);
  const foods = await readTable({ root: `${HERE}data-raw/tables/${id}/` });
  const bad = [];
  const ids = new Set();
  for (const f of foods) {
    const problems = checkTableFood(f, id);
    if (f.fdcId != null && ids.has(f.fdcId)) problems.push(`duplicate fdcId ${f.fdcId}`);
    ids.add(f.fdcId);
    if (problems.length) bad.push(`${f.code} ${f.name ?? f.nameNative}: ${problems.join('; ')}`);
  }
  const kinds = {};
  for (const f of foods) kinds[f.kind] = (kinds[f.kind] ?? 0) + 1;
  const coverage = Object.fromEntries(NUTRIENT_FIELDS.map((k) => [k, foods.filter((f) => f.per100g?.[k] != null).length]).filter(([, n]) => n));
  const named = foods.filter((f) => f.name).length;
  summary[id] = { foods: foods.length, named, kinds, bad: bad.length };
  log(`[${id}] ${foods.length} foods in ${((Date.now() - t0) / 1000).toFixed(1)} s; English names ${named}; kinds ${JSON.stringify(kinds)}`);
  log(`[${id}] coverage: ${Object.entries(coverage).map(([k, n]) => `${k} ${Math.round((n / foods.length) * 100)}%`).join(', ')}`);
  log(`[${id}] contract problems: ${bad.length}${bad.length ? '\n  ' + bad.slice(0, 15).join('\n  ') : ''}`);
  for (const f of foods.slice(0, sample)) log(JSON.stringify(f));
  if (outDir) {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(`${outDir}/${id}.json`, JSON.stringify(foods));
  }
}
if (args.includes('--json')) process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
