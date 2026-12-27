#!/usr/bin/env node
/**
 * Transcribe Supplementary Table 1 of Zhang 2024 (Food Science and Human Wellness 13(4):1917,
 * doi 10.26599/FSHW.2022.9250159, CC BY-NC-ND 4.0) into scripts/data-raw/age-zhang/age-zhang-2024.json:
 * the ten protein-bound advanced glycation end-products of 334 foods, in mg per kg of the food
 * as eaten (fresh weight; prepared by the label instructions or bought cooked from a
 * restaurant, inedible parts removed), by isotope-dilution UHPLC-QqQ-MS/MS after acid
 * hydrolysis of the protein fraction. The output stays in the git-ignored folder (the licence allows no
 * committed adapted copy); only the mapped per-food values of src/data/dietary-age.json are committed.
 *
 *   node scripts/build-age-zhang.mjs [--check]
 *
 * Two readings of the supplement must agree cell for cell before anything is written: the table
 * of the .docx itself (word/document.xml, read with `unzip -p`) and its plain-text export
 * (esm.txt: one cell per line, a blank line between foods, the category name on the line before
 * a category's first food). The first column of the table names the category only on the first
 * food of its block; every food carries it here. `--check` compares the written file with a
 * fresh transcription and writes nothing.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RAW = join(ROOT, 'scripts/data-raw/age-zhang');
const OUT = join(ROOT, 'scripts/data-raw/age-zhang/age-zhang-2024.json');
const COLUMNS = ['CML', 'CEL', 'GOLD', 'G-H1', 'MOLD', 'MG-H2', 'MG-H1/3', 'Pentosidine', 'Argpyrimidine'];
const log = (...a) => process.stderr.write(a.join(' ') + '\n');
const NUM = /^\d+(\.\d+)?$/;

/** The rows of the supplement's first table, from the .docx XML. */
function fromDocx() {
  log('→ reading Supplementary Table 1 from the .docx…');
  const xml = execFileSync('unzip', ['-p', join(RAW, 'fshw-13-4-1917_ESM.docx'), 'word/document.xml'], { encoding: 'utf8', maxBuffer: 64 << 20 });
  const table = /<w:tbl>[\s\S]*?<\/w:tbl>/.exec(xml)[0];
  const text = (cell) => [...cell.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join('');
  const rows = [...table.matchAll(/<w:tr[ >][\s\S]*?<\/w:tr>/g)].map((r) => [...r[0].matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g)].map((c) => text(c[0]).trim()));
  const [head, ...body] = rows;
  if (head.slice(2).join('|') !== COLUMNS.join('|')) throw new Error(`unexpected header: ${head.join(' | ')}`);
  let category = null;
  return body.map((cells, i) => {
    if (cells.length !== 11) throw new Error(`docx row ${i + 1}: ${cells.length} cells`);
    if (cells[0]) category = cells[0];
    if (!category) throw new Error(`docx row ${i + 1}: no category`);
    return { category, food: cells[1], values: cells.slice(2) };
  });
}

/** The same rows from the plain-text export. */
function fromText() {
  log('→ reading the plain-text export (esm.txt)…');
  const lines = readFileSync(join(RAW, 'esm.txt'), 'utf8').split('\n').map((l) => l.trim());
  const start = lines.indexOf('Argpyrimidine') + 1;
  const end = lines.findIndex((l) => l.startsWith('Supplementary Table 2'));
  const tokens = lines.slice(start, end).filter((l) => l !== '');
  const rows = [];
  let category = null;
  for (let i = 0; i < tokens.length; ) {
    const names = [];
    while (i < tokens.length && !NUM.test(tokens[i])) names.push(tokens[i++]);
    const values = tokens.slice(i, i + COLUMNS.length);
    i += COLUMNS.length;
    if (names.length === 2) category = names[0];
    else if (names.length !== 1) throw new Error(`text: ${names.length} label lines before ${values.join(' ')}: ${names.join(' | ')}`);
    if (values.length !== COLUMNS.length || !values.every((v) => NUM.test(v))) throw new Error(`text: bad values for ${names.at(-1)}`);
    rows.push({ category, food: names.at(-1), values });
  }
  return rows;
}

const docx = fromDocx();
const text = fromText();
if (docx.length !== text.length) throw new Error(`row counts differ: docx ${docx.length}, text ${text.length}`);
for (let i = 0; i < docx.length; i++) {
  const a = docx[i];
  const b = text[i];
  const norm = (s) => s.replace(/\s+/g, ' ');
  if (a.category !== b.category || norm(a.food) !== norm(b.food) || a.values.join('|') !== b.values.join('|')) {
    throw new Error(`row ${i + 1} differs:\n  docx ${a.category} | ${a.food} | ${a.values.join(' ')}\n  text ${b.category} | ${b.food} | ${b.values.join(' ')}`);
  }
}
log(`  ${docx.length} foods in ${new Set(docx.map((r) => r.category)).size} categories; the two readings agree cell for cell`);
const names = new Set();
for (const r of docx) {
  const key = r.food.replace(/\s+/g, ' ');
  if (names.has(key)) throw new Error(`duplicate food name: ${key}`);
  names.add(key);
}

const out = {
  _doc: 'Zhang 2024 Supplementary Table 1, transcribed cell for cell by scripts/build-age-zhang.mjs (the .docx table and its plain-text export agree). Protein-bound advanced glycation end-products in mg per kg of the food as eaten (fresh weight; prepared by the label instructions or bought cooked, inedible parts removed; isotope-dilution UHPLC-QqQ-MS/MS after acid hydrolysis). `food` is the table\'s Specification column verbatim, the row key that scripts/lib/fii/age-mapping.json names. Values are facts reported by the source, never edited here.',
  source: 'Zhang Q, Li H, Zheng R, Cao L, Zhang S, Zhang S, Sheng H, Jiang Y, Wang Y, Fu L. Comprehensive analysis of advanced glycation end-products in commonly consumed foods: presenting a database for dietary AGEs and associated exposure assessment. Food Science and Human Wellness 2024;13(4):1917-1928. doi:10.26599/FSHW.2022.9250159. CC BY-NC-ND 4.0.',
  unit: 'mg/kg fresh weight',
  columns: COLUMNS,
  foods: docx.map((r) => ({ category: r.category, food: r.food.replace(/\s+/g, ' '), values: r.values.map(Number) })),
};
const json = JSON.stringify(out, null, 2) + '\n';
// One line per food keeps the file reviewable against the supplement.
const compact = json.replace(/"values": \[\n\s+([\s\S]*?)\n\s+\]/g, (_, v) => `"values": [${v.split(/,\n\s+/).join(', ')}]`);
if (process.argv.includes('--check')) {
  const current = readFileSync(OUT, 'utf8');
  if (current !== compact) {
    log('✗ scripts/data-raw/age-zhang/age-zhang-2024.json differs from a fresh transcription');
    process.exit(1);
  }
  log('✓ scripts/data-raw/age-zhang/age-zhang-2024.json matches the supplement');
} else {
  writeFileSync(OUT, compact);
  log(`✓ wrote ${OUT.replace(ROOT + '/', '')}`);
}
