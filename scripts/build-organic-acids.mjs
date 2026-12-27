#!/usr/bin/env node
/**
 * Build src/data/organic-acids.json: the organic acids (g per 100 g; citric, malic, acetic,
 * lactic and the other acids a table sums as its organic-acid total) of every bundled food
 * (src/data/usda-foods.json) that one of its source records publishes them for.
 *
 *   node scripts/build-organic-acids.mjs --merged <dir>/merged.json
 *
 * `--merged` is the merged food list of scripts/merge-tables.mjs; its `members` ("<SOURCE>:<code>")
 * name every table record folded into a merged food, and `source` / `code` its leading record.
 * The table readers (scripts/lib/tables/<id>.mjs) carry no organic acids, so the three tables
 * that publish an organic-acid total are read here from their raw files under
 * scripts/data-raw/tables/<id>/, the way their readers read them, for two values per record:
 * organic acids and water.
 *   - FR-CIQUAL (Ciqual 2025): const 65000 "Acides organiques" (INFOODS OA); "traces" and a
 *     value below the quantification limit ("< x") are 0;
 *   - FI-FINELI (Fineli Release 20): component OA "organic acids, total";
 *   - JP-MEXT (Standard Tables 2020, 2023 supplement): 有機酸 (OA), with the errata's whole-row
 *     corrections; "Tr" is 0 and a parenthesised value is read as the number it holds.
 *
 * Per bundled food: the value of its leading record when that record is one of these tables and
 * publishes one, else the median of its members' values. Each member value is first moved to
 * the food's water, value × (100 − food water) / (100 − member water), when both waters are
 * known. A food with no member value gets no entry (its organic acids are unknown and count
 * nothing). Values keep 4 significant figures.
 *
 * scripts/usda-brands.mjs (normalizeFood) layers the values onto every bundled food as
 * `n.organicAcids_g`, takes them out of a by-difference carbohydrate that already holds them
 * (scripts/lib/organic-acids.mjs) and counts them in the food's energy at the Regulation (EU)
 * 1169/2011 Annex XIV factor, 3 kcal / 13 kJ per g. Re-serialise the bundle afterwards with
 * `node scripts/fill-nutrient-gaps.mjs`.
 *
 * Progress and the summary go to stderr.
 */
import { readFileSync, readdirSync, writeFileSync, writeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import XLSX from 'xlsx';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TABLES = `${ROOT}scripts/data-raw/tables/`;
const OUT = `${ROOT}src/data/organic-acids.json`;
const log = (s) => writeSync(2, `${s}\n`);
const args = process.argv.slice(2);
const mergedFile = args.includes('--merged') ? args[args.indexOf('--merged') + 1] : null;
if (!mergedFile) throw new Error('--merged <dir>/merged.json is required');

const numText = (s, comma = false) => {
  const t = String(s ?? '').trim();
  if (!t) return null;
  const v = Number(comma ? t.replace(',', '.') : t);
  return Number.isFinite(v) ? v : null;
};
const sig4 = (x) => (x === 0 ? 0 : Number(x.toPrecision(4)));

// ---- per-table raw readers: code → { oa, water } (oa null when the record has no value) ----

function readCiqual(root) {
  const file = readdirSync(root).find((f) => /^compo_.*\.xml$/.test(f));
  const xml = readFileSync(path.join(root, file), 'utf8');
  const out = new Map();
  const tag = (body, t) => body.match(new RegExp(`<${t}>([^<]*)</${t}>`))?.[1]?.trim();
  for (const m of xml.matchAll(/<COMPO>([\s\S]*?)<\/COMPO>/g)) {
    const constCode = tag(m[1], 'const_code');
    if (constCode !== '65000' && constCode !== '400') continue;
    const t = tag(m[1], 'teneur') ?? '';
    let x = null;
    if (/^traces$/i.test(t) || t.startsWith('<')) x = 0;
    else if (t !== '' && t !== '-') x = numText(t, true);
    if (x == null) continue;
    const code = String(Number(tag(m[1], 'alim_code')));
    const r = out.get(code) ?? out.set(code, { oa: null, water: null }).get(code);
    if (constCode === '65000') r.oa = Math.max(0, x);
    else r.water = x;
  }
  return out;
}

function readFineli(root) {
  const lines = readFileSync(path.join(root, 'component_value.csv'), 'latin1').split(/\r?\n/).filter((l) => l.length);
  const head = lines[0].split(';');
  const at = Object.fromEntries(head.map((h, i) => [h, i]));
  const out = new Map();
  for (const l of lines.slice(1)) {
    const c = l.split(';');
    const comp = c[at.EUFDNAME];
    if (comp !== 'OA' && comp !== 'WATER') continue;
    const v = numText(c[at.BESTLOC], true);
    if (v == null) continue;
    const id = c[at.FOODID];
    const rec = out.get(id) ?? out.set(id, { oa: null, water: null }).get(id);
    if (comp === 'OA') rec.oa = Math.max(0, v);
    else rec.water = Math.max(0, v);
  }
  return out;
}

function readMext(root) {
  const files = readdirSync(root);
  const file = (suffix) => path.join(root, files.find((f) => f.endsWith(`_${suffix}.xlsx`)));
  const rows = XLSX.utils.sheet_to_json(XLSX.readFile(file('02')).Sheets['表全体'], { header: 1, blankrows: false, defval: null });
  const tags = rows.find((r) => r && r[3] === '成分識別子');
  const col = {};
  tags.forEach((t, i) => { if (t && i > 3 && !(String(t).trim() in col)) col[String(t).trim()] = i; });
  if (col.OA == null || col.WATER == null) throw new Error('MEXT: OA or WATER column missing');
  const byNo = new Map(rows.filter((r) => r && /^[0-9]{5}$/.test(String(r[1]))).map((r) => [String(r[1]), r]));
  // The errata's whole-row corrections (正 rows of sheet 本表), as the reader applies them.
  const errata = XLSX.readFile(file('16')).Sheets['本表'];
  if (errata) {
    for (const r of XLSX.utils.sheet_to_json(errata, { header: 1, blankrows: false, defval: null })) {
      if (r?.[0] === '正' && byNo.has(String(r[2]))) byNo.set(String(r[2]), r.slice(1));
    }
  }
  const cell = (x) => {
    if (x == null) return null;
    const s = String(x).trim();
    if (s === '' || s === '-' || s === '*') return null;
    const inner = /^\(.*\)$/.test(s) ? s.slice(1, -1).trim() : s;
    if (/^Tr$/i.test(inner)) return 0;
    return numText(inner);
  };
  const out = new Map();
  for (const [no, r] of byNo) out.set(no, { oa: cell(r[col.OA]), water: cell(r[col.WATER]) });
  return out;
}

const TABLE = {
  'FR-CIQUAL': { id: 'ciqual', read: readCiqual, label: (c) => `Ciqual 2025 ${c} (const 65000)` },
  'FI-FINELI': { id: 'fineli', read: readFineli, label: (c) => `Fineli R20 ${c} (OA)` },
  'JP-MEXT': { id: 'mext', read: readMext, label: (c) => `MEXT 2023 ${c} (有機酸)` },
};

// ---- main ----
log('→ reading the merged food list and the bundled foods…');
const merged = JSON.parse(readFileSync(mergedFile, 'utf8'));
const foods = JSON.parse(readFileSync(`${ROOT}src/data/usda-foods.json`, 'utf8'));
const waterOf = new Map(foods.map((f) => [f.fdcId, f.n?.water_g]));
const raw = {};
for (const [src, t] of Object.entries(TABLE)) {
  log(`→ reading ${src} organic acids…`);
  raw[src] = t.read(`${TABLES}${t.id}`);
  log(`  ${[...raw[src].values()].filter((r) => r.oa != null).length} records with a value`);
}

const out = {};
const bySource = { lead: {}, median: 0 };
for (const m of merged) {
  if (!waterOf.has(m.fdcId)) continue;
  const foodWater = waterOf.get(m.fdcId);
  const values = [];
  let lead = null;
  for (const tag of [...new Set(m.members)]) {
    const i = tag.indexOf(':');
    const src = tag.slice(0, i);
    const code = tag.slice(i + 1);
    const rec = raw[src]?.get(code);
    if (!rec || rec.oa == null) continue;
    const moved = Number.isFinite(foodWater) && Number.isFinite(rec.water) && rec.water < 100 && foodWater < 100
      ? rec.oa * (100 - foodWater) / (100 - rec.water)
      : rec.oa;
    const v = { value: moved, label: TABLE[src].label(code) };
    values.push(v);
    if (src === m.source && code === String(m.code)) lead = v;
  }
  if (!values.length) continue;
  if (lead) {
    out[m.fdcId] = { organicAcids_g: sig4(lead.value), source: lead.label };
    bySource.lead[m.source] = (bySource.lead[m.source] ?? 0) + 1;
    continue;
  }
  const sorted = values.map((x) => x.value).sort((a, b) => a - b);
  const mid = sorted.length / 2;
  const median = sorted.length % 2 ? sorted[Math.floor(mid)] : (sorted[mid - 1] + sorted[mid]) / 2;
  out[m.fdcId] = {
    organicAcids_g: sig4(median),
    source: values.length === 1 ? values[0].label : `median of ${values.map((x) => x.label).join('; ')}`,
  };
  bySource.median++;
}

const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => Number(a) - Number(b)));
writeFileSync(OUT, `${JSON.stringify({
  _doc: 'GENERATED by scripts/build-organic-acids.mjs — do not hand-edit. Organic acids (g per 100 g, the table\'s organic-acid total) per fdcId of src/data/usda-foods.json, from the food\'s own source records in Ciqual 2025 (const 65000), Fineli R20 (OA) and MEXT 2023 (有機酸): the leading record\'s value, else the median of its member records\' values, each moved to the food\'s water content. A food without an entry has unknown organic acids.',
  ...sorted,
}, null, 1)}\n`);
const nonzero = Object.values(sorted).filter((e) => e.organicAcids_g > 0).length;
log(`✓ wrote ${OUT}: ${Object.keys(sorted).length} foods (${nonzero} above 0); leading record ${JSON.stringify(bySource.lead)}, member median ${bySource.median}`);
