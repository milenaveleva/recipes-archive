#!/usr/bin/env node
/**
 * Build src/data/polyphenols.json — the polyphenol SUBCLASS contents (mg aglycone per 100 g)
 * per fdcId that the inflammation score reads (src/core/fii.ts). The randomised-trial signal
 * for polyphenols is subclass-specific (anthocyanins lower CRP, IL-6 and TNF-α across 32 RCTs,
 * Fallah 2020; cocoa and green-tea flavan-3-ols do not, Behzadi 2024, Dehzad 2025;
 * olive-oil phenolics lower CRP against oleic-matched low-phenolic oil, Damasceno 2026), so
 * the score credits subclasses, not a Folin-Ciocalteu total.
 *
 * Sources:
 *   - USDA Database for the Flavonoid Content of Selected Foods, Release 3.3 (Bhagwat &
 *     Haytowitz 2018): anthocyanidins, flavan-3-ols, flavanones, flavones and flavonols,
 *     as aglycones. Exported from the release's Access file to CSV by
 *     scripts/export-usda-flavonoid.py into the git-ignored scripts/data-raw/usda-flavonoid/.
 *     Joined to our foods by NDB number — an SR Legacy record's own `ndbNumber`, or a
 *     Foundation record's 5-digit `ndbNumber` (the SR food it supersedes), the record's own
 *     merged food first, then the merged food a folded USDA record lives in
 *     (scripts/lib/tables/id-map.json) — and otherwise by
 *     an identical USDA description (the food's own, then a folded USDA record's: the same food
 *     in the same state), then by the hand-reviewed src/data/flavonoid-crosswalk.json, and
 *     last, for recipe-used foods the database measures only in another form or state of the
 *     same species, by the hand-reviewed same-species borrowing of
 *     src/data/flavonoid-borrow.json (dry-matter basis, marked `borrowed`).
 *   - Phenol-Explorer (Neveu 2010) "Complete composition data": the tyrosols (hydroxytyrosol,
 *     tyrosol and their secoiridoid conjugates — the olive phenolics), each compound converted
 *     by molecular weight to the hydroxytyrosol or tyrosol it carries and summed per food (the
 *     free + bound basis of the EFSA olive-polyphenol claim), and the soy isoflavones as
 *     aglycone equivalents, from the chromatography rows, joined through the hand-audited
 *     src/data/phenol-crosswalk.json; for olive foods Phenol-Explorer does not describe as eaten
 *     (refined and blended oil, cured table olives), the reviewed literature values of
 *     src/data/olive-phenolics.json.
 *   - Assumed (logical) zeros: the hand-reviewed `_absent` rule lists of phenol-crosswalk.json
 *     (fish and shellfish, eggs, plain dairy, white sugar, refined oils, minerals) record zero
 *     for the fields no measured route placed, the USDA Expanded Flavonoid Database convention
 *     (Bhagwat 2015); white sugar and refined oils also take carotenoid zeros where their own
 *     record reports none. Each such entry lists its assumed fields in `assumed` and names its
 *     rule in `source` (Schakel 1997: an assumed zero must be flagged).
 *
 * A food absent from the output has no subclass data; the score treats its subclasses as
 * unknown (fii.ts credits a carrier only for what the reporting ingredients carry).
 *
 * Usage: node scripts/build-polyphenols.mjs
 *   (needs scripts/data-raw/usda-flavonoid/{FLAV_DAT,FOOD_DES,NUTR_DEF}.csv,
 *    scripts/data-raw/fdc/ and src/data/complete_composition_data.csv)
 */
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const log = (...a) => process.stderr.write(a.join(' ') + '\n');
const die = (m) => { log('✗ ' + m); process.exit(1); };
const read = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const FLAV_DIR = join(ROOT, 'scripts/data-raw/usda-flavonoid');
const PE_CSV = join(ROOT, 'src/data/complete_composition_data.csv');

/** Minimal RFC-4180 CSV parse (quoted fields, "" escapes). */
function parseCSV(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      if (field !== '' || row.length) { row.push(field); rows.push(row); row = []; field = ''; }
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const [h, ...rest] = rows;
  return rest.map((r) => Object.fromEntries(h.map((k, i) => [k.trim(), r[i]])));
}
const csv = (name) => {
  const p = join(FLAV_DIR, name);
  if (!existsSync(p)) die(`missing ${p} — run scripts/export-usda-flavonoid.py first`);
  return parseCSV(readFileSync(p, 'utf8'));
};

// ---- USDA flavonoid subclasses ----
const CLASS_FIELD = {
  Anthocyanidins: 'anthocyanidins_mg',
  'Flavan-3-ols': 'flavan3ols_mg',
  Flavanones: 'flavanones_mg',
  Flavones: 'flavones_mg',
  Flavonols: 'flavonols_mg',
};
log('→ reading USDA Flavonoid Database R3.3…');
const nutrClass = new Map(csv('NUTR_DEF.csv').map((r) => [r.Nutr_no, CLASS_FIELD[r.Flav_Class]]));
if ([...nutrClass.values()].some((v) => !v)) die('NUTR_DEF.csv has a flavonoid class this script does not map');
const flavDesc = new Map(csv('FOOD_DES.csv').map((r) => [r.NDB_No, r.Long_Desc]));
const byNdb = new Map(); // NDB → { field: mg }
for (const r of csv('FLAV_DAT.csv')) {
  const field = nutrClass.get(r.Nutr_no);
  const v = parseFloat(r.Flav_Val);
  if (!field || !Number.isFinite(v)) continue;
  const e = byNdb.get(r.NDB_No) ?? {};
  e[field] = (e[field] ?? 0) + v;
  byNdb.set(r.NDB_No, e);
}
log(`  ${byNdb.size} foods with flavonoid values`);

log('→ joining to USDA FDC by NDB number…');
const fdcFile = (key) => {
  const dir = join(ROOT, 'scripts/data-raw/fdc', key);
  const f = readdirSync(dir).find((x) => x.endsWith('.json'));
  if (!f) die(`no FDC JSON in ${dir} — run node scripts/fill-nutrient-gaps.mjs --dry-run once to download it`);
  return JSON.parse(readFileSync(join(dir, f), 'utf8'))[key];
};
const ndbToFdc = new Map(); // NDB → [fdcId]
const addNdb = (ndb, id) => {
  const k = String(ndb).padStart(5, '0');
  if (!byNdb.has(k)) return;
  ndbToFdc.set(k, [...(ndbToFdc.get(k) ?? []), id]);
};
const srFoods = fdcFile('SRLegacyFoods');
const foundationFoods = fdcFile('FoundationFoods');
for (const f of srFoods) if (f.ndbNumber != null) addNdb(f.ndbNumber, f.fdcId);
// A Foundation record's 5-digit ndbNumber names the SR Legacy food it supersedes.
for (const f of foundationFoods) if (f.ndbNumber != null && Number(f.ndbNumber) < 100000) addNdb(f.ndbNumber, f.fdcId);

const foods = read('src/data/usda-foods.json');
const corpus = new Map(foods.map((f) => [f.fdcId, f]));
const norm = (s) => (s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const out = {};
const owner = new Map();
const place = (id, entry, label) => {
  if (!corpus.has(id)) return false;
  if (owner.has(id)) return false; // first source wins (NDB joins run first)
  owner.set(id, label);
  out[String(id)] = entry;
  return true;
};
const round = (x) => Math.round(x * 100) / 100;
const entryOf = (vals, source) => ({ ...Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, round(v)])), source });
// A USDA record folded into a merged food lends its values to that food
// (scripts/lib/tables/id-map.json), after every food's own record has been joined.
const idMap = read('scripts/lib/tables/id-map.json');
let ndbJoined = 0;
for (const pass of ['own', 'folded']) {
  for (const [ndb, ids] of ndbToFdc) {
    for (const id of ids) {
      const to = pass === 'own' ? id : idMap[id];
      if (to == null || (pass === 'folded' && corpus.has(id))) continue;
      if (place(to, entryOf(byNdb.get(ndb), `USDA Flavonoid R3.3 NDB ${ndb} (${flavDesc.get(ndb)})`), `ndb:${ndb}`)) ndbJoined++;
    }
  }
}
// Identical-description twins: a corpus food whose description equals a flavonoid food's.
const flavByDesc = new Map([...flavDesc].map(([ndb, d]) => [norm(d), ndb]));
// A food's own description first, then the description of a USDA record folded into it.
let twinJoined = 0;
const twins = [
  ...foods.map((f) => [f.fdcId, f.description]),
  ...[...srFoods, ...foundationFoods].filter((f) => !corpus.has(f.fdcId) && idMap[f.fdcId] != null).map((f) => [idMap[f.fdcId], f.description]),
];
for (const [id, description] of twins) {
  if (owner.has(id)) continue;
  const ndb = flavByDesc.get(norm(description));
  if (ndb && byNdb.has(ndb) && place(id, entryOf(byNdb.get(ndb), `USDA Flavonoid R3.3 NDB ${ndb} (identical description)`), `twin:${ndb}`)) twinJoined++;
}
// Reviewed same-food joins for recipe-used foods the automatic joins miss.
const flavCrosswalk = read('src/data/flavonoid-crosswalk.json');
let reviewedJoined = 0;
for (const [id, { ndb, note }] of Object.entries(flavCrosswalk)) {
  if (id.startsWith('_')) continue;
  if (!byNdb.has(ndb)) die(`flavonoid-crosswalk.json: NDB ${ndb} (for ${id}) has no flavonoid values`);
  if (!corpus.has(Number(id))) die(`flavonoid-crosswalk.json: fdcId ${id} is not in usda-foods.json`);
  if (place(Number(id), entryOf(byNdb.get(ndb), `USDA Flavonoid R3.3 NDB ${ndb} (${flavDesc.get(ndb)}; reviewed: ${note})`), `reviewed:${ndb}`)) reviewedJoined++;
}
log(`  ${ndbJoined} foods joined by NDB number, ${twinJoined} by identical description, ${reviewedJoined} by the reviewed crosswalk`);

// Same-species borrowing (src/data/flavonoid-borrow.json) for foods no measured route reached,
// carried on dry matter (or on energy, for a record weighed with inedible parts).
const srByNdb = new Map(srFoods.filter((f) => f.ndbNumber != null).map((f) => [String(f.ndbNumber).padStart(5, '0'), f]));
const srValue = (ndb, number) => srByNdb.get(ndb)?.foodNutrients?.find((n) => String(n.nutrient?.number) === number)?.amount;
const borrow = read('src/data/flavonoid-borrow.json');
let borrowed = 0;
for (const [id, b] of Object.entries(borrow)) {
  if (id.startsWith('_')) continue;
  const target = corpus.get(Number(id));
  if (!target) die(`flavonoid-borrow.json: fdcId ${id} is not in usda-foods.json`);
  if (owner.has(Number(id))) continue;
  const parts = b.components ?? { [b.from]: 1 };
  const shares = Object.values(parts).reduce((s, x) => s + x, 0);
  if (Math.abs(shares - 1) > 1e-9) die(`flavonoid-borrow.json ${id}: component shares sum to ${shares}`);
  const vals = {};
  for (const [ndb, share] of Object.entries(parts)) {
    const src = byNdb.get(ndb);
    if (!src) die(`flavonoid-borrow.json ${id}: NDB ${ndb} has no flavonoid values`);
    let scale = 1;
    if (b.basis === 'energy') {
      const e = srValue(ndb, '208');
      if (!(e > 0) || !(target.n?.energyKcal > 0)) die(`flavonoid-borrow.json ${id}: energy basis needs both energies`);
      scale = target.n.energyKcal / e;
    } else {
      const w = srValue(ndb, '255');
      if (Number.isFinite(w) && Number.isFinite(target.n?.water_g) && w < 100) scale = (100 - target.n.water_g) / (100 - w);
    }
    for (const [k, v] of Object.entries(src)) vals[k] = (vals[k] ?? 0) + v * share * scale;
  }
  const from = Object.keys(parts).map((ndb) => `${ndb} (${flavDesc.get(ndb)})`).join(' + ');
  if (place(Number(id), { ...entryOf(vals, `USDA Flavonoid R3.3 NDB ${from}; borrowed: ${b.note}`), borrowed: true }, `borrowed:${id}`)) borrowed++;
}
log(`  ${borrowed} foods borrowed from the same species (flavonoid-borrow.json)`);

// ---- Phenol-Explorer tyrosols (olive phenolics), as hydroxytyrosol + tyrosol ----
// Each secoiridoid, ester and glycoside is converted by molecular weight to the hydroxytyrosol or
// tyrosol it carries, the free + bound basis of the EFSA olive-polyphenol claim (the forms an
// acid hydrolysis releases), so the compounds add as hydroxytyrosol + tyrosol.
const HT = 154.16, TY = 138.16;
const PHENOL_EQ = {
  Hydroxytyrosol: 1, Tyrosol: 1,
  '3,4-DHPEA-EA': HT / 378.37, 'Oleuropein-aglycone': HT / 378.37, '3,4-DHPEA-EDA': HT / 320.34,
  Oleuropein: HT / 540.51, Demethyloleuropein: HT / 526.49, '3,4-DHPEA-AC': HT / 196.2, 'Hydroxytyrosol 4-O-glucoside': HT / 316.3,
  'p-HPEA-EA': TY / 362.37, 'Ligstroside-aglycone': TY / 362.37, 'p-HPEA-EDA': TY / 304.34,
  Ligstroside: TY / 524.51, 'p-HPEA-AC': TY / 180.2,
};
// One compound under two names: the aldehydic aglycone of oleuropein is 3,4-DHPEA-EA and that of
// ligstroside p-HPEA-EA. The two rows of an oil rest on different papers, so they are one mean over
// all their samples, never a sum.
const SAME_COMPOUND = { 'Oleuropein-aglycone': '3,4-DHPEA-EA', 'Ligstroside-aglycone': 'p-HPEA-EA' };
log('→ reading Phenol-Explorer tyrosols…');
const crosswalk = read('src/data/phenol-crosswalk.json');
const betaCarotene = read('src/data/beta-carotene.json');
let tyrosolFoods = 0;
if (existsSync(PE_CSV)) {
  const num = (s) => parseFloat(String(s).replace(',', '.'));
  const tyr = new Map();
  const compounds = new Map(); // food → compound → [samples, sum of mean × samples]
  for (const r of parseCSV(readFileSync(PE_CSV, 'utf8'))) {
    if (r.compound_sub_group !== 'Tyrosols' || r.experimental_method_group !== 'Chromatography') continue;
    if (!/mg\/100\s*(g|ml)/i.test(r.units) || /dry/i.test(r.units)) continue;
    const f = PHENOL_EQ[r.compound];
    const v = num(r.mean);
    if (f == null || !Number.isFinite(v)) continue;
    const name = SAME_COMPOUND[r.compound] ?? r.compound;
    const of = compounds.get(r.food) ?? compounds.set(r.food, new Map()).get(r.food);
    const n = num(r.n) || 1;
    const [n0, sum] = of.get(name) ?? [0, 0];
    of.set(name, [n0 + n, sum + v * f * n]);
  }
  for (const [food, of] of compounds) tyr.set(food, [...of.values()].reduce((t, [n, sum]) => t + sum / n, 0));
  for (const [food, mg] of tyr) {
    for (const id of [crosswalk[food] ?? []].flat()) {
      const key = String(id);
      if (!corpus.has(Number(id))) continue;
      out[key] = { ...(out[key] ?? {}), tyrosols_mg: round(mg), source: [out[key]?.source, `Phenol-Explorer tyrosols as hydroxytyrosol + tyrosol (${food})`].filter(Boolean).join('; ') };
      tyrosolFoods++;
    }
  }
} else {
  log(`  (no ${PE_CSV} — tyrosols skipped)`);
}
// Reviewed literature values for olive foods Phenol-Explorer does not describe as eaten
// (refined and blended oil, cured table olives): src/data/olive-phenolics.json.
for (const [id, e] of Object.entries(read('src/data/olive-phenolics.json').foods)) {
  if (!corpus.has(Number(id))) die(`olive-phenolics.json: fdcId ${id} is not in usda-foods.json`);
  if (out[id]?.tyrosols_mg != null) die(`olive-phenolics.json: ${id} already has a Phenol-Explorer value`);
  out[id] = { ...(out[id] ?? {}), tyrosols_mg: e.tyrosols_mg, source: [out[id]?.source, `olive-phenolics.json: ${e.note}`].filter(Boolean).join('; ') };
  tyrosolFoods++;
}
log(`  ${tyrosolFoods} foods with tyrosols`);

// ---- Phenol-Explorer isoflavones (soy foods), as aglycone equivalents ----
// Each glycoside, malonyl- and acetyl-glycoside is converted to its aglycone by molecular weight
// (the USDA Isoflavone Database convention), so the forms add as daidzein + genistein + glycitein.
const AGLYCONE = {
  Daidzein: 1, Genistein: 1, Glycitein: 1,
  Daidzin: 254.24 / 416.38, Genistin: 270.24 / 432.38, Glycitin: 284.26 / 446.4,
  "6''-O-Malonyldaidzin": 254.24 / 502.43, "6''-O-Malonylgenistin": 270.24 / 518.42, "6''-O-Malonylglycitin": 284.26 / 532.45,
  "6''-O-Acetyldaidzin": 254.24 / 458.42, "6''-O-Acetylgenistin": 270.24 / 474.41, "6''-O-Acetylglycitin": 284.26 / 488.44,
};
// Soy yogurt is read from the rows measured after hydrolysis (Thompson 2006): its glycoside rows sum
// to 51 mg per 100 g, nearly five times the soy milk of the same protein content it is made from.
const HYDROLYSED = new Set(['Soy, yogurt']);
log('→ reading Phenol-Explorer isoflavones…');
let isoFoods = 0;
if (existsSync(PE_CSV)) {
  const num = (s) => parseFloat(String(s).replace(',', '.'));
  const iso = new Map();
  for (const r of parseCSV(readFileSync(PE_CSV, 'utf8'))) {
    if (r.compound_sub_group !== 'Isoflavonoids' || r.experimental_method_group !== (HYDROLYSED.has(r.food) ? 'Chromatography after hydrolysis' : 'Chromatography')) continue;
    if (!/mg\/100\s*(g|ml)/i.test(r.units) || /dry/i.test(r.units)) continue;
    const f = AGLYCONE[r.compound];
    const v = num(r.mean);
    if (f != null && Number.isFinite(v)) iso.set(r.food, (iso.get(r.food) ?? 0) + v * f);
  }
  for (const [food, mg] of iso) {
    for (const id of [crosswalk[food] ?? []].flat()) {
      const key = String(id);
      if (!corpus.has(Number(id))) continue;
      out[key] = { ...(out[key] ?? {}), isoflavones_mg: round(mg), source: [out[key]?.source, `Phenol-Explorer isoflavones as aglycones (${food}${HYDROLYSED.has(food) ? ', after hydrolysis' : ''})`].filter(Boolean).join('; ') };
      isoFoods++;
    }
  }
}
log(`  ${isoFoods} foods with isoflavones`);

// ---- assumed (logical) zeros, by rule ----
// The USDA Expanded Flavonoid Database convention (Bhagwat 2015): a food not expected to carry a
// compound is recorded as zero, and the zero is flagged as assumed (Schakel 1997) so it is never
// read as a measurement. A rule fills only the fields no measured route placed.
const ALL_POLY = [...Object.values(CLASS_FIELD), 'tyrosols_mg', 'isoflavones_mg'];
const CAROTENOIDS = ['betaCarotene_ug', 'betaCryptoxanthin_ug', 'luteinZeaxanthin_ug', 'lycopene_ug'];
const absentRules = crosswalk._absent ?? {};
const ruleFields = absentRules._fields ?? {};
const carotenoidRules = new Set(absentRules._carotenoids?.rules ?? []);
let absent = 0;
let carotenoidZeros = 0;
for (const [rule, ids] of Object.entries(absentRules)) {
  if (rule.startsWith('_')) continue;
  const fields = ruleFields[rule] ?? ALL_POLY;
  for (const id of ids) {
    const food = corpus.get(id);
    if (!food) continue;
    const key = String(id);
    const prev = out[key] ?? {};
    const zeros = Object.fromEntries(fields.filter((k) => prev[k] == null).map((k) => [k, 0]));
    // Carotenoids the food's own record (its nutrient vector or beta-carotene.json) does not report.
    if (carotenoidRules.has(rule)) {
      for (const k of CAROTENOIDS) {
        const own = k === 'betaCarotene_ug' ? betaCarotene[key]?.betaCarotene_ug : food.n?.[k];
        if (!Number.isFinite(own)) { zeros[k] = 0; carotenoidZeros++; }
      }
    }
    if (!Object.keys(zeros).length) continue;
    const note = `Assumed zero (logical zero, not measured; Bhagwat 2015, Schakel 1997): rule ${rule}`;
    out[key] = { ...prev, ...zeros, assumed: Object.keys(zeros), source: [prev.source, note].filter(Boolean).join('; ') };
    absent++;
  }
}
log(`  ${absent} foods with assumed zeros (${carotenoidZeros} carotenoid fields)`);

const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => Number(a) - Number(b)));
writeFileSync(
  join(ROOT, 'src/data/polyphenols.json'),
  JSON.stringify({
    _doc: 'GENERATED by scripts/build-polyphenols.mjs — do not hand-edit. Polyphenol subclass contents (mg aglycone per 100 g) per USDA fdcId, merged into the nutrient vector and read by the inflammation score (src/core/fii.ts): anthocyanidins, flavan-3-ols, flavanones, flavones and flavonols from the USDA Flavonoid Database R3.3, tyrosols (olive phenolics) and isoflavones (soy foods, as aglycone equivalents) from Phenol-Explorer, and assumed (logical) zeros by reviewed rule for foods not expected to carry them (fish, eggs, plain dairy, white sugar, refined oils, minerals; `assumed` lists the fields, `source` names the rule; white sugar and refined oils also carry carotenoid zeros). An entry marked `borrowed` carries the R3.3 values of the same species in another form or state (src/data/flavonoid-borrow.json); every other non-assumed value is measured for the food itself.',
    ...sorted,
  }, null, 1) + '\n',
);
log(`✓ wrote src/data/polyphenols.json (${Object.keys(sorted).length} foods)`);
