#!/usr/bin/env node
/**
 * Build src/data/food-density.json — a volume density (g/ml) for every bundled food whose record
 * carries no burnt-in density (`per100g` in src/data/usda-foods.json), read by the weighing of
 * volume lines (`initialGrams` in src/components/add/addLib.ts) after the food's own matching
 * portion and its own `per100g`.
 *
 * Sources, in order (the first that gives a density wins):
 *   1. src/data/food-density-sources.json, hand-reviewed: the volume portion of a USDA FoodData
 *      Central SR Legacy or Foundation record of the same food (public domain), read from the
 *      FDC bulk JSON in the git-ignored scripts/data-raw/fdc/ (scripts/lib/fdc.mjs downloads it);
 *      else a row of the FAO/INFOODS Density Database 2.0 (FAO/INFOODS 2012; CC BY 4.0), read
 *      from scripts/data-raw/fao-density/density_DB_v2_0.xlsx: its density in g/ml, else its
 *      specific gravity, a range at its midpoint. A source entry may add a density per
 *      preparation word (`forms`) and marks a low-confidence density (`low`).
 *      Its `chopped` list gives chopped fresh herbs whose own density was measured on whole sprigs
 *      a density for lines that say chopped or minced (written under `_chopped`).
 *   2. The food's own household measures that carry no leading number, so the portion reader
 *      never reads them as a volume: Fineli's `decilitre` (100 ml), `tablespoon` (15 ml) and
 *      `teaspoon` (5 ml), the largest first (Fineli rounds them to 5 g, so a reviewed USDA or
 *      FAO density of the same food takes their place).
 * Low-confidence: an own measure of whole or cut fruit, vegetables, nuts or seeds, a reviewed
 * source marked `low`, and a FAO range wider than ±10 % of its midpoint.
 *
 * Usage: node scripts/build-food-density.mjs
 */
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import XLSX from 'xlsx';
import { portionDensity, faoValue, OWN_MEASURES as OWN, round4 as round } from './lib/food-density.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const log = (...a) => process.stderr.write(a.join(' ') + '\n');
const die = (m) => { log('✗ ' + m); process.exit(1); };
const read = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const FAO_FILE = join(ROOT, 'scripts/data-raw/fao-density/density_DB_v2_0.xlsx');
const FDC_DIR = join(ROOT, 'scripts/data-raw/fdc');

const foods = read('src/data/usda-foods.json');
const byId = new Map(foods.map((f) => [f.fdcId, f]));
const { foods: sources, chopped: choppedSources } = read('src/data/food-density-sources.json');
const out = {};

// ---- the food's own unnumbered household measures (a reviewed source below takes their place) ----
// Whole or cut fruit, vegetables, nuts and seeds fill a cup with air between the pieces, so their
// volume weights are low-confidence (Partridge 2018); a juice, powder, purée or sauce pours.
const PIECE_CATEGORIES = new Set(['Nut and Seed Products', 'Vegetables and Vegetable Products', 'Fruits and Fruit Juices']);
const POURED = /\b(juice|powder|pur[ée]e|sauce|flakes?|paste|butter|mash(ed)?|smoothie|nectar|drink|oil)\b/i;
log('→ reading the foods\' own household measures…');
let own = 0;
for (const f of foods) {
  if (f.per100g) continue;
  const p = Object.fromEntries((f.portions ?? []).map((x) => [x.label, x.grams]));
  for (const [label, ml] of OWN) {
    if (!(p[label] > 0)) continue;
    const pieces = PIECE_CATEGORIES.has(f.category) && !POURED.test(f.description);
    out[f.fdcId] = {
      gPerMl: round(p[label] / ml),
      confidence: pieces ? 'low' : 'high',
      source: `own household measure: ${label} (${ml} ml) = ${p[label]} g`,
      ...(pieces ? { low: 'a solid in pieces in a cup (Partridge 2018)' } : {}),
    };
    own++;
    break;
  }
}
log(`  ${own} foods weighed by their own measures`);

// ---- reviewed sources: USDA FDC portions, then FAO/INFOODS ----
log('→ reading USDA FDC SR Legacy + Foundation portions…');
const fdcFile = (key) => {
  const dir = join(FDC_DIR, key);
  if (!existsSync(dir)) die(`missing ${dir} — run node scripts/fill-nutrient-gaps.mjs --dry-run once to download it`);
  const f = readdirSync(dir).find((x) => x.endsWith('.json'));
  if (!f) die(`no FDC JSON in ${dir}`);
  return JSON.parse(readFileSync(join(dir, f), 'utf8'))[key];
};
const fdc = new Map();
for (const [key, tag] of [['SRLegacyFoods', 'SR Legacy'], ['FoundationFoods', 'Foundation']]) {
  for (const r of fdcFile(key)) {
    const portions = (r.foodPortions ?? []).map((p) => {
      const unit = p.measureUnit?.name && p.measureUnit.name !== 'undetermined' ? p.measureUnit.name : '';
      return { label: `${p.amount ?? p.value ?? ''} ${unit} ${p.modifier ?? ''} ${p.portionDescription ?? ''}`.replace(/\s+/g, ' ').trim(), grams: p.gramWeight };
    });
    fdc.set(r.fdcId, { description: r.description, tag, portions });
  }
}
log(`  ${fdc.size} FDC records`);

log('→ reading the FAO/INFOODS Density Database 2.0…');
if (!existsSync(FAO_FILE)) die(`missing ${FAO_FILE}`);
const rows = XLSX.utils.sheet_to_json(XLSX.readFile(FAO_FILE).Sheets['Density DB'], { header: 1, defval: '' });
const fao = new Map();
for (const r of rows.slice(1)) {
  const [name, density, gravity, biblio] = r;
  if (!name || (density === '' && gravity === '')) continue;
  fao.set(`${String(name).trim()}|${String(biblio).trim()}`, { density, gravity });
}
log(`  ${fao.size} FAO rows`);

const fdcDensity = (id, label, ctx) => {
  const rec = fdc.get(id);
  if (!rec) die(`${ctx}: FDC ${id} is not in the SR Legacy or Foundation download`);
  const p = rec.portions.find((x) => x.label === label);
  if (!p) die(`${ctx}: FDC ${id} (${rec.description}) has no portion "${label}" — it has: ${rec.portions.map((x) => x.label).join('; ')}`);
  const d = portionDensity(p.label, p.grams);
  if (!(d > 0)) die(`${ctx}: portion "${label}" names no volume`);
  return { gPerMl: round(d), source: `USDA FDC ${rec.tag} ${id} (${rec.description}): ${p.label} = ${p.grams} g` };
};

let reviewed = 0;
let ownReplaced = 0;
for (const [id, s] of Object.entries(sources)) {
  const food = byId.get(Number(id));
  if (!food) die(`food-density-sources.json: ${id} is not in usda-foods.json`);
  if (food.per100g) die(`food-density-sources.json: ${id} (${food.description}) already carries its own density`);
  if (out[id]) ownReplaced++;
  let entry;
  if (s.fdc != null) {
    entry = { ...fdcDensity(s.fdc, s.portion, id), confidence: s.low ? 'low' : 'high' };
    if (s.forms) entry.forms = Object.fromEntries(Object.entries(s.forms).map(([w, label]) => [w, fdcDensity(s.fdc, label, `${id} ${w}`)]));
  } else if (s.fao) {
    const row = fao.get(`${s.fao}|${s.biblio}`);
    if (!row) die(`food-density-sources.json ${id}: no FAO row "${s.fao}" (${s.biblio})`);
    const v = faoValue(row.density) ?? faoValue(row.gravity);
    if (!v) die(`food-density-sources.json ${id}: FAO row "${s.fao}" has no value`);
    const basis = faoValue(row.density) ? 'density' : 'specific gravity';
    entry = {
      gPerMl: round(v.value),
      confidence: s.low || v.spread > 0.1 ? 'low' : 'high',
      source: `FAO/INFOODS Density Database 2.0: ${s.fao} (${s.biblio}), ${basis} ${typeof row.density === 'number' || typeof row.gravity === 'number' ? round(v.value) : (row.density || row.gravity)}`,
    };
  } else die(`food-density-sources.json ${id}: needs fdc or fao`);
  if (s.low) entry.low = s.low;
  else if (entry.confidence === 'low') entry.low = 'a FAO range wider than ±10 % of its midpoint';
  entry.note = s.note;
  out[id] = entry;
  reviewed++;
}
log(`  ${reviewed} foods from the reviewed sources (${ownReplaced} of them over the food's own measure)`);
own -= ownReplaced;

const chopped = {};
for (const [id, s] of Object.entries(choppedSources)) {
  if (!byId.get(Number(id))?.per100g) die(`food-density-sources.json chopped ${id}: not a bundled food with a density of its own`);
  chopped[id] = { ...fdcDensity(s.fdc, s.portion, `chopped ${id}`), confidence: s.low ? 'low' : 'high', ...(s.low ? { low: s.low } : {}), note: s.note };
}

const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => Number(a) - Number(b)));
writeFileSync(
  join(ROOT, 'src/data/food-density.json'),
  JSON.stringify({
    _doc: 'GENERATED by scripts/build-food-density.mjs — do not hand-edit. Volume density (g/ml) per fdcId for foods whose record carries no burnt-in density (`per100g`), read by initialGrams (src/components/add/addLib.ts) after the food\'s own matching portion and its own `per100g`: the reviewed source of src/data/food-density-sources.json (a USDA FDC portion of the same food, else the FAO/INFOODS Density Database 2.0), else the food\'s own Fineli household measure (decilitre 100 ml, tablespoon 15 ml, teaspoon 5 ml). `forms` holds the density of a preparation word on the line; `confidence: low` marks a cut, grated or whole-piece solid poured into a cup, or a wide FAO range. `_chopped` holds the density of chopped fresh herbs whose own `per100g` was measured on whole sprigs or leaves.',
    _chopped: chopped,
    ...sorted,
  }, null, 1) + '\n',
);
log(`✓ wrote src/data/food-density.json (${Object.keys(sorted).length} foods: ${own} own measures, ${reviewed} reviewed)`);
