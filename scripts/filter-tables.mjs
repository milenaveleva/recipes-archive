#!/usr/bin/env node
/**
 * Run the plain-ingredient filter (scripts/lib/tables/filter.mjs) over every table and report what
 * it keeps and drops, per table and per rule.
 *
 *   node scripts/filter-tables.mjs                  # report to stderr
 *   node scripts/filter-tables.mjs --only cnf,bls   # just these tables
 *   node scripts/filter-tables.mjs --out <dir>      # also write <dir>/<id>.kept.tsv and .dropped.tsv
 *                                                   #   (code, name, category, rule) for review
 */
import { existsSync, mkdirSync, writeFileSync, writeSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SOURCES } from './lib/tables/contract.mjs';
import { filterFood } from './lib/tables/filter.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const log = (s) => writeSync(2, `${s}\n`);
const args = process.argv.slice(2);
const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const only = arg('--only')?.split(',');
const outDir = arg('--out');
let keptAll = 0;
let totalAll = 0;
for (const id of Object.keys(SOURCES)) {
  if (only && !only.includes(id)) continue;
  const reader = `${HERE}lib/tables/${id}.mjs`;
  if (!existsSync(reader)) continue;
  const { readTable } = await import(pathToFileURL(reader).href);
  const foods = await readTable({ root: `${HERE}data-raw/tables/${id}/` });
  const rows = foods.map((f) => ({ f, ...filterFood(f) }));
  const kept = rows.filter((r) => r.keep);
  const byRule = {};
  for (const r of rows) {
    const k = `${r.keep ? 'keep' : 'drop'} ${r.rule.split(':')[0]}`;
    byRule[k] = (byRule[k] ?? 0) + 1;
  }
  keptAll += kept.length;
  totalAll += foods.length;
  log(`[${id}] kept ${kept.length} of ${foods.length}: ${Object.entries(byRule).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ')}`);
  if (outDir) {
    mkdirSync(outDir, { recursive: true });
    const tsv = (list) => list.map((r) => [r.f.code, r.f.name ?? r.f.nameNative, r.f.category ?? '', r.rule].join('\t')).join('\n') + '\n';
    writeFileSync(`${outDir}/${id}.kept.tsv`, tsv(kept));
    writeFileSync(`${outDir}/${id}.dropped.tsv`, tsv(rows.filter((r) => !r.keep)));
  }
}
log(`all tables: kept ${keptAll} of ${totalAll}`);
