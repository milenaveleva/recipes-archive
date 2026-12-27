#!/usr/bin/env node
/**
 * Convert the two open FODMAP compilations that ship as data files into source files of
 * scripts/lib/fodmap/sources/ (format: scripts/lib/fodmap/README.md):
 *
 *   - IFCT 2017 (Indian Food Composition Tables, ICMR-NIN), the machine-readable compositions
 *     table of github.com/nodef/ifct2017 → ifct-2017.json: the raffinose-family oligosaccharides
 *     (raffinose, stachyose, verbascose, ajugose) of every food that reports one; free sugars come
 *     from the national tables. IFCT writes 0 for components it did not analyse, so a food counts
 *     as analysed for the family when any member is above 0, and its zeros then mean not detected.
 *   - FiberTAG repertoire (Neyrinck 2020, Table S2, CC BY 4.0) → neyrinck-2020.json: medians of
 *     inulin-type fructans, fructo-oligosaccharides and galacto-oligosaccharides compiled from
 *     the literature; "nd" and "tr" are read as 0, "-" as not reported. Rows that repeat a primary
 *     paper's food in another state or under another name are corrected (FIBERTAG_FIXES).
 *
 *   node scripts/import-fodmap-open.mjs
 *
 * Raw inputs (git-ignored) are read from scripts/data-raw/fodmap/: ifct2017-compositions.csv
 * and neyrinck-2020-table-s2.xlsx. Progress goes to stderr.
 */
import { readFileSync, writeFileSync, writeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import XLSX from 'xlsx';
import { parseCsv } from './lib/tables/csv.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RAW = `${ROOT}scripts/data-raw/fodmap/`;
const OUT = `${ROOT}scripts/lib/fodmap/sources/`;
const log = (s) => writeSync(2, `${s}\n`);

// IFCT's Indian names → the merged list's English "Head, qualifier" names and state.
const IFCT_NAMES = {
  A003: ['Millet, pearl', 'dried'], A004: ['Barley', 'dried'], A005: ['Sorghum grain', 'dried'], A010: ['Millet, finger (ragi)', 'dried'],
  A013: ['Rice, brown', 'dried'], A014: ['Rice, parboiled, milled', 'dried'], A016: ['Millet, little (samai)', 'dried'],
  A017: ['Millet, foxtail (varagu)', 'dried'], A018: ['Wheat flour, white', 'flour'], A019: ['Wheat flour, wholemeal (atta)', 'flour'],
  A020: ['Wheat, whole grain', 'dried'], A021: ['Bulgur', 'dried'], A022: ['Semolina', 'flour'],
  B001: ['Chickpeas, split (chana dal)', 'dried'], B002: ['Chickpeas', 'dried'], B003: ['Urad beans, split (urad dal)', 'dried'],
  B004: ['Urad beans', 'dried'], B005: ['Cowpeas, brown', 'dried'], B006: ['Cowpeas, white', 'dried'],
  B007: ['Beans, black', 'dried'], B008: ['Beans, brown', 'dried'], B009: ['Beans, white', 'dried'],
  B010: ['Mung beans, split (moong dal)', 'dried'], B011: ['Mung beans', 'dried'], B012: ['Horse gram', 'dried'],
  B013: ['Lentils, red, split (masoor dal)', 'dried'], B014: ['Lentils, brown', 'dried'], B015: ['Lentils, yellowish', 'dried'],
  B016: ['Moth beans', 'dried'], B017: ['Peas, dried', 'dried'], B018: ['Beans, kidney, black (rajma)', 'dried'],
  B019: ['Beans, kidney, brown (rajma)', 'dried'], B020: ['Beans, kidney, red', 'dried'], B021: ['Pigeon peas, split (toor dal)', 'dried'],
  B022: ['Pigeon peas', 'dried'], B023: ['Rice beans', 'dried'], B024: ['Soybeans, brown', 'dried'], B025: ['Soybeans', 'dried'],
  C010: ['Betel leaves, large', 'raw'], C011: ['Betel leaves, small', 'raw'], C014: ['Collard greens', 'raw'],
  C017: ['Cauliflower leaves', 'raw'], C019: ['Moringa leaves', 'raw'], C020: ['Fenugreek leaves', 'raw'],
  C026: ['Mustard greens', 'raw'], C030: ['Pumpkin leaves', 'raw'], D002: ['Bamboo shoots', 'raw'], D042: ['Corn, baby', 'raw'],
  D047: ['Green beans, broad flat (tender pods)', 'raw'], D061: ['Peas, green', 'raw'], D065: ['Pumpkin, green', 'raw'],
  D066: ['Pumpkin, orange', 'raw'], D067: ['Pigeon peas, green', 'raw'], E005: ['Apricots, dried', 'dried'],
  E067: ['Wood apple', 'raw'], F001: ['Beetroot', 'raw'], F002: ['Carrots', 'raw'], F003: ['Carrots, red', 'raw'],
  F011: ['Radishes, red', 'raw'], F015: ['Cassava', 'raw'], F018: ['Yam', 'raw'], G009: ['Coriander leaves', 'raw'],
  G011: ['Garlic, large cloves', 'raw'], G012: ['Garlic, small cloves', 'raw'], G013: ['Garlic, single clove', 'raw'],
  G016: ['Spearmint', 'raw'], G017: ['Onions, large', 'raw'], G018: ['Onions, small', 'raw'], G024: ['Coriander seed', 'dried'],
  G025: ['Cumin seed', 'dried'], G026: ['Fenugreek seed', 'dried'], G030: ['Long pepper', 'dried'], G032: ['Poppy seed', 'dried'],
  H001: ['Almonds', 'dried'], H005: ['Cashew nuts', 'dried'], H008: ['Garden cress seed', 'dried'], H009: ['Sesame seeds, black', 'dried'],
  H010: ['Sesame seeds, brown', 'dried'], H011: ['Sesame seeds, white', 'dried'], H012: ['Peanuts', 'dried'],
  H013: ['Mustard seed', 'dried'], H014: ['Flaxseed', 'dried'], H015: ['Niger seed, black', 'dried'], H016: ['Niger seed, grey', 'dried'],
  H018: ['Pistachio nuts', 'dried'], H019: ['Safflower seed', 'dried'], H020: ['Sunflower seeds', 'dried'], I002: ['Sugarcane juice', 'raw'],
};
const GOS = { rafs: 'raffinose_g', stas: 'stachyose_g', vers: 'verbascose_g', ajgs: 'ajugose_g' };

function ifct() {
  const rows = parseCsv(readFileSync(`${RAW}ifct2017-compositions.csv`, 'utf8'));
  const head = rows[0];
  const at = (r, k) => r[head.indexOf(k)];
  const foods = [];
  for (const r of rows.slice(1)) {
    const parts = Object.entries(GOS).map(([k, f]) => [f, Number(at(r, k) || 0)]);
    if (!parts.some(([, v]) => v > 0)) continue;
    const code = at(r, 'code');
    const named = IFCT_NAMES[code];
    if (!named) throw new Error(`IFCT ${code} "${at(r, 'name')}" has oligosaccharides but no English name`);
    foods.push({
      name: named[0], nameOriginal: at(r, 'name'), scientific: at(r, 'scie'), code, state: named[1], basis: 'fresh', moisture_g: Number(at(r, 'water')),
      table: 'IFCT 2017, oligosaccharides', ...Object.fromEntries(parts),
    });
  }
  return {
    ref: {
      authors: 'Longvah T, Ananthan R, Bhaskarachary K, Venkaiah K', year: 2017, title: 'Indian Food Composition Tables 2017',
      journal: 'National Institute of Nutrition, Indian Council of Medical Research, Hyderabad', doi: null,
      url: 'https://www.nin.res.in/ebooks/IFCT2017.pdf', licence: '© ICMR-NIN; single values with citation (machine-readable copy: github.com/nodef/ifct2017)',
    },
    method: 'HPLC (oligosaccharides); 0 for a member of an analysed family means not detected',
    foods,
  };
}

// FiberTAG cell → number, 0 (nd / tr) or null (- / blank).
function cell(v) {
  if (typeof v === 'number') return v;
  const s = String(v).trim().toLowerCase();
  if (s === 'nd' || s === 'tr') return 0;
  return null;
}
const STATES = [[/freeze-dried/i, 'dried'], [/boiled|cooked/i, 'cooked-drained'], [/steamed/i, 'cooked'], [/roasted/i, 'roasted'], [/^dry$/i, 'dried'], [/raw|^$|with(out)? peel|without husk/i, 'raw']];

// Rows whose values are those of a primary paper's food in another state, or of another food: the
// repertoire prints them beside the fibre of the raw or generic food. GOS in the repertoire comes only
// from Biesiekierski 2011 and Muir 2009, so a row with a GOS cell names one of their foods.
// Table S2 name (and preparation) → [name, state, the primary's food].
const FIBERTAG_FIXES = {
  'Pasta, wheat': ['Pasta, wheat, boiled', 'cooked-drained', 'Biesiekierski 2011, boiled wheat pasta'],
  'Pasta, gnocchi': ['Gnocchi, potato, boiled', 'cooked-drained', 'Biesiekierski 2011, boiled potato gnocchi'],
  Quinoa: ['Pasta, quinoa, boiled', 'cooked-drained', 'Biesiekierski 2011, boiled quinoa pasta, not the grain'],
  semolina: ['Couscous, cooked', 'cooked', 'Biesiekierski 2011, cooked couscous'],
  'Noodles, rice stick': ['Noodles, rice stick, boiled', 'cooked-drained', 'Biesiekierski 2011, boiled rice stick noodles'],
  'Rice, polished': ['Rice, white, cooked', 'cooked', 'Biesiekierski 2011, cooked white rice'],
  'Corn, whole grain': ['Corn, sweet', 'raw', 'Muir 2007 and 2009, raw sweet corn, the only plain corn of the papers it draws on'],
  Mushroom: ['Mushroom, button', 'raw', 'Muir 2007 and 2009, raw button mushroom, the only mushroom of the papers it draws on'],
  'Beans, green|Cooked': ['Beans, haricot, boiled', 'cooked-drained', 'Biesiekierski 2011, boiled haricot beans, not green beans'],
};

function fibertag() {
  const rows = XLSX.utils.sheet_to_json(XLSX.readFile(`${RAW}neyrinck-2020-table-s2.xlsx`).Sheets['FiberTAG repertoire'], { header: 1, defval: '' });
  const foods = [];
  const fixed = new Set();
  for (const r of rows.slice(3)) {
    const name = String(r[2]).replace(/\s+/g, ' ').trim();
    if (!name || !String(r[0]).trim() || /^\d|^Values/.test(String(r[0]))) continue;
    const prep = String(r[4]).trim();
    const itf = cell(r[12]), fos = cell(r[14]), gos = cell(r[15]);
    if (itf == null && fos == null && gos == null) continue;
    const produce = /fruit|vegetable/i.test(String(r[0]));
    const state = !prep && !produce ? 'as-sold' : (STATES.find(([re]) => re.test(prep)) ?? [null, 'raw'])[1];
    const food = { name, state, basis: 'fresh', table: 'Table S2', category: `${String(r[0]).trim()} / ${String(r[1]).trim()}` };
    if (prep) food.note = prep;
    const fix = itf == null ? null : FIBERTAG_FIXES[prep ? `${name}|${prep}` : name];
    if (fix) {
      fixed.add(fix[0]);
      Object.assign(food, { name: fix[0], nameOriginal: name, state: fix[1], note: `${prep ? `${prep}. ` : ''}The values are those of ${fix[2]}.` });
    }
    if (itf != null) food.fructan_g = itf;
    if (/^tr\b/i.test(String(r[12]).trim())) food.fructanTrace = true; // printed "tr", entered as 0
    if (fos != null) food.fos_g = fos;
    if (gos != null) food.gos_g = gos;
    if (r[11]) food.rangeFructan = String(r[11]).trim();
    if (r[13]) food.rangeFos = String(r[13]).trim();
    foods.push(food);
  }
  const missed = Object.values(FIBERTAG_FIXES).filter(([n]) => !fixed.has(n));
  if (missed.length) throw new Error(`Table S2 rows to correct not found: ${missed.map(([n]) => n).join(', ')}`);
  return {
    ref: {
      authors: 'Neyrinck AM, Nazare JA, Rodriguez J, Jottard R, Dib S, Sothier M, Berger M, Laville M, Cani PD, Delzenne NM', year: 2020,
      title: 'Development of a repertoire and a food frequency questionnaire for estimating dietary fiber intake considering prebiotics: input from the FiberTAG project',
      journal: 'Nutrients 12(9):2824', doi: '10.3390/nu12092824', licence: 'CC BY 4.0',
    },
    method: 'Literature compilation (medians); inulin-type fructans from Van Loo 1995, Moshfegh 1999, Praznik 2014, Kalala 2017, Biesiekierski 2011, Muir 2007; FOS from Van Loo, Moshfegh, Biesiekierski, Muir 2009, Campbell 1997; GOS from Biesiekierski 2011, Muir 2009. nd and tr read as 0 (no range is given for a trace).',
    compiles: ['biesiekierski-2011', 'muir-2007', 'muir-2009'],
    foods,
  };
}

for (const [file, build] of [['ifct-2017.json', ifct], ['neyrinck-2020.json', fibertag]]) {
  log(`building ${file} …`);
  const src = build();
  writeFileSync(`${OUT}${file}`, `${JSON.stringify(src, null, 1)}\n`);
  log(`  ${src.foods.length} foods`);
}
