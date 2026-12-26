#!/usr/bin/env node
/**
 * Build src/data/beta-carotene.json: the β-carotene content (µg per 100 g; total or all-trans
 * β-carotene as the table publishes it, never β-carotene equivalents) of every bundled food
 * (src/data/usda-foods.json), read from the food's own source records, or a record that its
 * sources publish none.
 *
 *   node scripts/build-beta-carotene.mjs --merged <dir>/merged.json
 *
 * `--merged` is the merged food list of scripts/merge-tables.mjs; its `members` ("<SOURCE>:<code>")
 * name every table record folded into a merged food, and `source` / `code` its leading record.
 * The table readers (scripts/lib/tables/<id>.mjs) carry no β-carotene, so each table's raw files
 * under scripts/data-raw/tables/<id>/ are read here the way its reader reads them, for two values
 * per record: β-carotene and water. The columns read:
 *   - US-FDC: nutrient 321 (beta-carotene), else 321.2 (trans-beta-carotene); Foundation before
 *     SR Legacy, as scripts/lib/tables/usda.mjs; a record missing from the CSV downloads is looked
 *     up in the FDC JSON of scripts/lib/fdc.mjs;
 *   - FR-CIQUAL: const 51330 (Beta-carotene, CARTB); a value below the quantification limit is 0;
 *   - CA-CNF: nutrient 321 (Beta carotene, CARTB);
 *   - JP-MEXT: β-カロテン (CARTB), not β-カロテン当量 (CARTBEQ);
 *   - AU-AFCD: "Beta-carotene (ug)", not "Beta-carotene equivalents (provitamin A) (ug)";
 *   - DK-FRIDA: parameter 303 (beta-Carotene, CARTBTRANS);
 *   - IT-CREA: "Carotene beta (μg)";
 *   - NO-MVT: "Beta-carotene (µg)";
 *   - SE-SLV: CARTBTOT (β-carotene, total);
 *   - FI-FINELI: CARTB (beta-carotene, total);
 *   - DE-BLS: CARTB (Beta-Carotin);
 *   - CH-SWISS: "Beta-carotene (µg)", not "Beta- carotene activity (µg)";
 *   - PT-INSA: "β-caroteno, total", not "Equivalentes de β-caroteno";
 *   - TW-FDA: β-胡蘿蔔素;
 *   - UK-COFID: BCAR (Beta-carotene, sheet 1.6 Vitamin Fractions), not CAREQU (Carotene, the
 *     β-carotene equivalents of sheet 1.5 Vitamins);
 *   - BR-TACO publishes no β-carotene (its vitamin A comes from a separate carotenoid table).
 *
 * Per bundled food: the value of its leading record when that record publishes one, else the
 * median of its members' values. Each member value is first moved to the food's water,
 * value × (100 − food water) / (100 − member water), when both waters are known. Custom records
 * (fdcId 9,000,000–9,999,999) carry label data and no β-carotene; they take a value only from table
 * records the merge folded into them. A food with no member value is written as
 * { "missing": reason }, unless scripts/lib/fii/beta-carotene-borrow.json names a reviewed record of
 * the same food, whose value it takes on dry matter (marked `borrowed`). Values keep 4
 * significant figures.
 *
 * Progress and the summary (foods with a value, foods missing by reason, recipe-use coverage) go
 * to stderr.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import XLSX from 'xlsx';
import { readCsv } from './lib/tables/csv.mjs';
import { parsePage } from './lib/tables/crea.mjs';
import { loadFdc } from './lib/fdc.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TABLES = `${ROOT}scripts/data-raw/tables/`;
const OUT = `${ROOT}src/data/beta-carotene.json`;
const log = (s) => writeSync(2, `${s}\n`);
const args = process.argv.slice(2);
const mergedFile = args.includes('--merged') ? args[args.indexOf('--merged') + 1] : null;
if (!mergedFile) throw new Error('--merged <dir>/merged.json is required');

const finite = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const numText = (s, comma = false) => {
  const t = String(s ?? '').trim();
  if (!t) return null;
  const v = Number(comma ? t.replace(',', '.') : t);
  return Number.isFinite(v) ? v : null;
};
const sig4 = (x) => (x === 0 ? 0 : Number(x.toPrecision(4)));

// ---- per-table raw readers: code → { bc, water } (bc null when the record has no value) ----

function readUsda(root) {
  const DATASETS = ['FoodData_Central_foundation_food_csv_', 'FoodData_Central_sr_legacy_food_csv_'];
  const out = new Map();
  for (const prefix of DATASETS) {
    const dirs = readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name.startsWith(prefix)).map((e) => e.name).sort();
    if (!dirs.length) throw new Error(`usda: no ${prefix}* folder in ${root}`);
    const dir = path.join(root, dirs.at(-1));
    log(`  [usda] ${dirs.at(-1)}…`);
    const nbrById = new Map(readCsv(path.join(dir, 'nutrient.csv')).map((r) => [r.id, r.nutrient_nbr]));
    const wanted = new Set(['321', '321.2', '255']);
    const rec = new Map();
    for (const r of readCsv(path.join(dir, 'food.csv'))) rec.set(r.fdc_id, {});
    for (const r of readCsv(path.join(dir, 'food_nutrient.csv'))) {
      const nbr = nbrById.get(r.nutrient_id);
      if (!wanted.has(nbr)) continue;
      const v = numText(r.amount);
      const m = rec.get(r.fdc_id);
      if (m && v != null && v >= 0) m[nbr] = v;
    }
    for (const [id, m] of rec) {
      if (out.has(id)) continue;
      out.set(id, { bc: m['321'] ?? m['321.2'] ?? null, water: m['255'] ?? null });
    }
  }
  return out;
}

function readCiqual(root) {
  const file = readdirSync(root).find((f) => /^compo_.*\.xml$/.test(f));
  const xml = readFileSync(path.join(root, file), 'utf8');
  const out = new Map();
  const tag = (body, t) => body.match(new RegExp(`<${t}>([^<]*)</${t}>`))?.[1]?.trim();
  for (const m of xml.matchAll(/<COMPO>([\s\S]*?)<\/COMPO>/g)) {
    const constCode = tag(m[1], 'const_code');
    if (constCode !== '51330' && constCode !== '400') continue;
    const t = tag(m[1], 'teneur') ?? '';
    let x = null;
    if (/^traces$/i.test(t) || t.startsWith('<')) x = 0;
    else if (t !== '' && t !== '-') x = numText(t, true);
    if (x == null) continue;
    const code = String(Number(tag(m[1], 'alim_code')));
    const r = out.get(code) ?? out.set(code, { bc: null, water: null }).get(code);
    if (constCode === '51330') r.bc = x;
    else r.water = x;
  }
  return out;
}

function readCnf(root) {
  const out = new Map();
  for (const r of readCsv(path.join(root, 'Nutrient_Amount.csv'))) {
    if (r.Nutrient_Code !== '321' && r.Nutrient_Code !== '255') continue;
    const v = numText(r.Nutrient_Amount);
    if (v == null || v < 0) continue;
    const rec = out.get(r.Food_Code) ?? out.set(r.Food_Code, { bc: null, water: null }).get(r.Food_Code);
    if (r.Nutrient_Code === '321') rec.bc = v;
    else rec.water = v;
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
  for (const [no, r] of byNo) out.set(no, { bc: cell(r[col.CARTB]), water: cell(r[col.WATER]) });
  return out;
}

function readAfcd(root) {
  const file = path.join(root, 'AFCD Release 3 - Nutrient profiles.xlsx');
  const rows = XLSX.utils.sheet_to_json(XLSX.readFile(file).Sheets['All solids & liquids per 100 g'], { header: 1, defval: '' });
  const header = rows[2].map((h) => String(h).replace(/\s+/g, ' ').trim());
  const bcCol = header.indexOf('Beta-carotene (ug)');
  const waterCol = header.indexOf('Moisture (water) (g)');
  if (bcCol < 0 || waterCol < 0) throw new Error('AFCD: beta-carotene or moisture column missing');
  const out = new Map();
  for (const r of rows.slice(3)) {
    const code = String(r[0]).trim();
    if (code) out.set(code, { bc: finite(r[bcCol]), water: finite(r[waterCol]) });
  }
  return out;
}

function readFrida(root) {
  const wb = XLSX.readFile(path.join(root, 'FCDB_6.1_Dataset.xlsx'), { sheets: ['Data_Normalised'] });
  const out = new Map();
  for (const r of XLSX.utils.sheet_to_json(wb.Sheets.Data_Normalised)) {
    if (r.ParameterID !== 303 && r.ParameterID !== 268) continue;
    const v = finite(r.ResVal);
    if (v == null) continue;
    const code = String(r.FoodID);
    const rec = out.get(code) ?? out.set(code, { bc: null, water: null }).get(code);
    if (r.ParameterID === 303) rec.bc = Math.max(0, v);
    else rec.water = Math.max(0, v);
  }
  return out;
}

function readCrea(root) {
  const dir = path.join(root, 'pages');
  const out = new Map();
  for (const file of readdirSync(dir).filter((f) => /^\d{6}\.html$/.test(f))) {
    const { head, rows } = parsePage(readFileSync(path.join(dir, file), 'utf8'));
    const code = head['Codice Alimento'] ?? file.slice(0, 6);
    out.set(code, { bc: rows.get('Carotene beta (μg)')?.value ?? null, water: rows.get('Acqua (g)')?.value ?? null });
  }
  return out;
}

function readNorway(root) {
  const wb = XLSX.readFile(path.join(root, 'Norwegian Food Composition Table 2026.xlsx'), { sheets: ['Foods (all nutrients)'] });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets['Foods (all nutrients)'], { header: 1, defval: '', raw: false });
  const header = rows[0].map((h) => String(h).trim());
  const bcCol = header.indexOf('Beta-carotene (µg)');
  const waterCol = header.indexOf('Water (g)');
  if (bcCol < 0 || waterCol < 0) throw new Error('Norway: beta-carotene or water column missing');
  const out = new Map();
  for (const r of rows.slice(1)) {
    const id = String(r[0]).trim();
    if (/^\d\d\.\d{3}$/.test(id) && String(r[1]).trim()) out.set(id, { bc: numText(r[bcCol], true), water: numText(r[waterCol], true) });
  }
  return out;
}

function readSweden(root) {
  const snap = JSON.parse(readFileSync(path.join(root, 'livsmedelsdatabasen.json'), 'utf8'));
  const out = new Map();
  for (const f of snap.livsmedel) {
    const val = (code, unit) => {
      const n = f.naringsvarden.find((x) => x.euroFIRkod === code && x.enhet === unit);
      if (!n || typeof n.varde !== 'number' || !Number.isFinite(n.varde)) return null;
      return n.vardetypkod === 'TR' || n.vardetypkod === 'BQ' ? 0 : Math.max(0, n.varde);
    };
    out.set(String(f.nummer), { bc: val('CARTBTOT', 'µg'), water: val('WATER', 'g') });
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
    if (comp !== 'CARTB' && comp !== 'WATER') continue;
    const v = numText(c[at.BESTLOC], true);
    if (v == null) continue;
    const id = c[at.FOODID];
    const rec = out.get(id) ?? out.set(id, { bc: null, water: null }).get(id);
    if (comp === 'CARTB') rec.bc = Math.max(0, v);
    else rec.water = Math.max(0, v);
  }
  return out;
}

function readBls(root) {
  const wb = XLSX.readFile(path.join(root, 'BLS_4_0_2025_DE/BLS_4_0_Daten_2025_DE.xlsx'));
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: null, blankrows: false });
  const head = rows.shift();
  const col = {};
  head.forEach((h, i) => {
    const m = /^(\S+) .*\[[^\]]+\/100g\]$/.exec(String(h ?? ''));
    if (m && head[i + 1] === `${m[1]} Datenherkunft`) col[m[1]] = i;
  });
  if (col.CARTB == null || col.WATER == null) throw new Error('BLS: CARTB or WATER column missing');
  const value = (x) => {
    if (typeof x === 'number') return Number.isFinite(x) ? x : null;
    const s = String(x ?? '').trim();
    return s === 'TR' || /^<LO[DQ]/.test(s) ? 0 : null;
  };
  const out = new Map();
  for (const r of rows.filter((x) => x[0])) out.set(String(r[0]).trim(), { bc: value(r[col.CARTB]), water: value(r[col.WATER]) });
  return out;
}

function readSwiss(root) {
  const file = readdirSync(root).find((f) => f.endsWith('.xlsx'));
  const wb = XLSX.readFile(path.join(root, file), { sheets: ['Generic Foods'] });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets['Generic Foods'], { header: 1, defval: '' });
  const header = rows[2];
  const bcCol = header.indexOf('Beta-carotene (µg)');
  const waterCol = header.indexOf('Water (g)');
  if (bcCol < 0 || waterCol < 0) throw new Error('Swiss: beta-carotene or water column missing');
  const sv = (x) => {
    if (typeof x === 'number') return x;
    const s = String(x ?? '').trim();
    if (/^tr\.?$/i.test(s)) return 0;
    return /^\d+(?:[.,]\d+)?$/.test(s) ? Number(s.replace(',', '.')) : null;
  };
  const out = new Map();
  for (const r of rows.slice(3)) if (r[0] !== '') out.set(String(r[0]), { bc: sv(r[bcCol]), water: sv(r[waterCol]) });
  return out;
}

function readTca(root) {
  const wb = XLSX.readFile(path.join(root, 'insa_tca.xlsx'));
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: null });
  const text = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
  const head = rows.findIndex((r) => text(r[0]) === 'Cod');
  if (head < 0) throw new Error('TCA: header row not found');
  const names = rows[head].map(text);
  const bcCol = names.indexOf('β-caroteno, total [µg]');
  const waterCol = names.indexOf('Água [g]');
  if (bcCol < 0 || waterCol < 0) throw new Error('TCA: β-caroteno, total or Água column missing');
  const out = new Map();
  for (const r of rows.slice(head + 1)) {
    const code = text(r[0]);
    if (/^\d+$/.test(code)) out.set(code, { bc: finite(r[bcCol]), water: finite(r[waterCol]) });
  }
  return out;
}

function readTaiwan(root) {
  const text = readFileSync(path.join(root, '20_2.csv'), 'utf8').replace(/^\uFEFF/, '');
  const out = new Map();
  let head = null;
  // RFC 4180 rows, as the reader parses them; only the β-carotene and water rows are kept.
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  head = rows.shift();
  const col = Object.fromEntries(head.map((h, i) => [h, i]));
  for (const r of rows) {
    if (r.length < head.length) continue;
    const analyte = r[col['分析項']];
    if (analyte !== 'β-胡蘿蔔素' && analyte !== '水分') continue;
    const code = r[col['整合編號']].trim();
    const rec = out.get(code) ?? out.set(code, { bc: null, water: null }).get(code);
    const v = numText(r[col['每100克含量']]);
    if (analyte === '水分') rec.water = v;
    else rec.bc = v;
  }
  return out;
}

function readCofid(root) {
  const file = readdirSync(root).find((f) => f.endsWith('.xlsx'));
  const wb = XLSX.readFile(path.join(root, file), { sheets: ['1.3 Proximates', '1.6 Vitamin Fractions'] });
  const cv = (x) => {
    if (typeof x === 'number') return x;
    const s = String(x ?? '').trim();
    if (s === '' || s === 'N') return null;
    if (s === 'Tr') return 0;
    return numText(s);
  };
  const column = (sheet, code) => {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheet], { header: 1, defval: '' });
    const j = rows[1].indexOf(code);
    if (j < 0) throw new Error(`CoFID ${sheet}: column ${code} missing`);
    return rows.slice(3).filter((r) => String(r[0]).trim()).map((r) => [String(r[0]).trim(), cv(r[j])]);
  };
  const bc = column('1.6 Vitamin Fractions', 'BCAR');
  const water = column('1.3 Proximates', 'WATER');
  const out = new Map();
  // A code the table uses twice (13-669: aubergine and watercress) cannot be told apart by the
  // merge's "<SOURCE>:<code>" tag, so it is left out.
  const seen = new Map();
  for (const [code] of bc) seen.set(code, (seen.get(code) ?? 0) + 1);
  bc.forEach(([code, v], i) => {
    if (seen.get(code) > 1) return;
    out.set(code, { bc: v, water: water[i]?.[0] === code ? water[i][1] : null });
  });
  return out;
}

/** Merge source tag → its raw reader, table directory and the label of its β-carotene column. */
const TABLE = {
  'US-FDC': { id: 'usda', read: readUsda, label: (c) => `USDA FDC ${c} (nutrient 321)` },
  'FR-CIQUAL': { id: 'ciqual', read: readCiqual, label: (c) => `Ciqual 2025 ${c} (const 51330)` },
  'CA-CNF': { id: 'cnf', read: readCnf, label: (c) => `CNF 2026 ${c} (nutrient 321)` },
  'JP-MEXT': { id: 'mext', read: readMext, label: (c) => `MEXT 2023 ${c} (β-カロテン)` },
  'AU-AFCD': { id: 'afcd', read: readAfcd, label: (c) => `AFCD R3 ${c} (Beta-carotene)` },
  'DK-FRIDA': { id: 'frida', read: readFrida, label: (c) => `Frida 6.1 ${c} (parameter 303)` },
  'IT-CREA': { id: 'crea', read: readCrea, label: (c) => `CREA 2019 ${c} (Carotene beta)` },
  'NO-MVT': { id: 'norway', read: readNorway, label: (c) => `Matvaretabellen 2026 ${c} (Beta-carotene)` },
  'SE-SLV': { id: 'sweden', read: readSweden, label: (c) => `Livsmedelsverket ${c} (CARTBTOT)` },
  'FI-FINELI': { id: 'fineli', read: readFineli, label: (c) => `Fineli R20 ${c} (CARTB)` },
  'DE-BLS': { id: 'bls', read: readBls, label: (c) => `BLS 4.0 ${c} (CARTB)` },
  'CH-SWISS': { id: 'swiss', read: readSwiss, label: (c) => `Swiss FCDB ${c} (Beta-carotene)` },
  'PT-INSA': { id: 'tca', read: readTca, label: (c) => `TCA 7.1 ${c} (β-caroteno, total)` },
  'TW-FDA': { id: 'taiwan', read: readTaiwan, label: (c) => `Taiwan FDA ${c} (β-胡蘿蔔素)` },
  'UK-COFID': { id: 'cofid', read: readCofid, label: (c) => `CoFID 2021 ${c} (BCAR)` },
};
/** Tables that publish no β-carotene of their own. */
const NONE = { 'BR-TACO': 'TACO publishes no beta-carotene' };

// ---- read ----
log(`→ reading merged foods from ${mergedFile}…`);
const merged = JSON.parse(readFileSync(mergedFile, 'utf8'));
const byId = new Map(merged.map((m) => [m.fdcId, m]));
const foods = JSON.parse(readFileSync(`${ROOT}src/data/usda-foods.json`, 'utf8'));

const raw = {};
for (const [src, t] of Object.entries(TABLE)) {
  log(`→ reading ${src} β-carotene and water (scripts/data-raw/tables/${t.id}/)…`);
  const root = `${TABLES}${t.id}/`;
  if (!existsSync(root)) throw new Error(`${root} missing: fetch the table first (scripts/fetch-food-tables.mjs)`);
  raw[src] = t.read(root);
  const withValue = [...raw[src].values()].filter((r) => r.bc != null).length;
  log(`  ${raw[src].size} records, ${withValue} with β-carotene`);
}

// USDA members absent from the CSV downloads are looked up in the FDC JSON.
const fdcMissing = merged.flatMap((m) => m.members).filter((t) => t.startsWith('US-FDC:') && !raw['US-FDC'].has(t.slice(7)));
if (fdcMissing.length) {
  log(`→ ${fdcMissing.length} USDA member(s) not in the CSV downloads: reading the FDC JSON…`);
  const fdc = loadFdc({ log });
  for (const t of fdcMissing) {
    const r = fdc.get(Number(t.slice(7)));
    if (r) raw['US-FDC'].set(t.slice(7), { bc: r.nutrients.get('321') ?? r.nutrients.get('321.2') ?? null, water: r.nutrients.get('255') ?? null });
  }
}

// ---- per food ----
log('→ joining every bundled food to its member records…');
const out = {};
const reasons = new Map();
const isCustom = (id) => id >= 9_000_000 && id < 10_000_000;
for (const f of foods) {
  const m = byId.get(f.fdcId);
  if (!m) throw new Error(`food ${f.fdcId} ${f.description} is not in ${mergedFile}`);
  const water = f.n?.water_g ?? null;
  const lead = `${m.source}:${m.code}`;
  const values = [];
  const noValue = [];
  for (const tag of [...new Set(m.members)]) {
    const i = tag.indexOf(':');
    const src = tag.slice(0, i);
    const code = tag.slice(i + 1);
    if (src === 'CUSTOM') continue;
    if (NONE[src]) { noValue.push(`${src} ${code} (${NONE[src]})`); continue; }
    const r = raw[src]?.get(code);
    if (!r || r.bc == null) { noValue.push(`${src} ${code} (no value)`); continue; }
    let v = r.bc;
    if (water != null && r.water != null && r.water < 100 && water < 100) v *= (100 - water) / (100 - r.water);
    values.push({ tag, v, label: TABLE[src].label(code) });
  }
  if (!values.length) {
    let reason;
    if (isCustom(f.fdcId) && !noValue.length) reason = 'custom record: label data carry no beta-carotene';
    else reason = `no member record publishes beta-carotene: ${noValue.join('; ')}`;
    out[f.fdcId] = { missing: reason };
    const kind = isCustom(f.fdcId) && !noValue.length ? 'custom record, no table member'
      : noValue.every((s) => s.startsWith('BR-TACO')) ? 'TACO only (publishes none)'
        : 'members publish no value';
    reasons.set(kind, (reasons.get(kind) ?? 0) + 1);
    continue;
  }
  const own = values.find((x) => x.tag === lead);
  let entry;
  if (own) entry = { betaCarotene_ug: sig4(own.v), source: own.label };
  else {
    const sorted = values.map((x) => x.v).sort((a, b) => a - b);
    const mid = sorted.length / 2;
    const median = sorted.length % 2 ? sorted[Math.floor(mid)] : (sorted[mid - 1] + sorted[mid]) / 2;
    entry = {
      betaCarotene_ug: sig4(median),
      source: values.length === 1 ? values[0].label : `median of ${values.map((x) => x.label).join('; ')}`,
    };
  }
  out[f.fdcId] = entry;
}

// Same-food borrowing (scripts/lib/fii/beta-carotene-borrow.json) for a food still missing.
const borrow = JSON.parse(readFileSync(`${ROOT}scripts/lib/fii/beta-carotene-borrow.json`, 'utf8'));
const waterOf = new Map(foods.map((f) => [f.fdcId, f.n?.water_g]));
let borrowed = 0;
for (const [id, b] of Object.entries(borrow)) {
  if (id.startsWith('_')) continue;
  const src = out[b.from];
  if (!waterOf.has(Number(id))) throw new Error(`beta-carotene-borrow.json: ${id} is not a bundled food`);
  if (!src || !Number.isFinite(src.betaCarotene_ug)) throw new Error(`beta-carotene-borrow.json: ${id} borrows from ${b.from}, which has no value`);
  if (!out[id]?.missing) continue;
  const w = waterOf.get(Number(id)), ws = waterOf.get(b.from);
  const scale = Number.isFinite(w) && Number.isFinite(ws) && ws < 100 ? (100 - w) / (100 - ws) : 1;
  out[id] = { betaCarotene_ug: Number((src.betaCarotene_ug * scale).toPrecision(4)), source: `borrowed from ${b.from}: ${b.note} (${src.source})`, borrowed: true };
  borrowed++;
}
log(`  ${borrowed} foods borrowed from the same food (beta-carotene-borrow.json)`);

const ordered = Object.fromEntries(Object.entries(out).sort((a, b) => Number(a[0]) - Number(b[0])));
writeFileSync(OUT, `${JSON.stringify({
  _doc: 'GENERATED by scripts/build-beta-carotene.mjs — do not hand-edit. Beta-carotene (µg per 100 g; total or all-trans beta-carotene as published, not beta-carotene equivalents) per fdcId of src/data/usda-foods.json, from the food\'s own source records: the leading record\'s value, else the median of its member records\' values, each moved to the food\'s water content; `borrowed` marks the value of another record of the same food (scripts/lib/fii/beta-carotene-borrow.json). "missing" names why a food has none.',
  ...ordered,
}, null, 1)}\n`);

// ---- summary ----
const valued = Object.values(out).filter((e) => e.betaCarotene_ug != null).length;
log(`✓ wrote ${path.relative(ROOT, OUT)}: ${foods.length} foods, ${valued} with a value, ${foods.length - valued} missing`);
for (const [kind, n] of [...reasons].sort((a, b) => b[1] - a[1])) log(`  missing — ${kind}: ${n}`);

const recipeDir = `${ROOT}src/content/recipes/`;
let uses = 0;
let usesValued = 0;
let usesUnknown = 0;
const missingUsed = new Map();
for (const file of readdirSync(recipeDir).filter((x) => x.endsWith('.md'))) {
  const text = readFileSync(recipeDir + file, 'utf8');
  const front = text.startsWith('---') ? text.slice(3, text.indexOf('\n---', 3)) : '';
  for (const mm of front.matchAll(/^\s*fdcId:\s*(\d+)\s*$/gm)) {
    uses++;
    const e = out[mm[1]];
    if (!e) usesUnknown++;
    else if (e.betaCarotene_ug != null) usesValued++;
    else missingUsed.set(mm[1], (missingUsed.get(mm[1]) ?? 0) + 1);
  }
}
log(`  recipe uses: ${uses} fdcId lines, ${usesValued} with a value (${((100 * usesValued) / uses).toFixed(1)} %), ${uses - usesValued - usesUnknown} missing, ${usesUnknown} not in the food database`);
const top = [...missingUsed].sort((a, b) => b[1] - a[1]).slice(0, 10);
if (top.length) log(`  most-used missing: ${top.map(([id, n]) => `${id} ${foods.find((x) => x.fdcId === Number(id))?.description ?? '?'} (${n})`).join('; ')}`);
