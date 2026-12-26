#!/usr/bin/env node
/**
 * Write the bundled food database, src/data/usda-foods.json (the FoodRecord list of
 * src/core/match.ts), from the merged food list of scripts/merge-tables.mjs: one record per
 * merged food, under the merged food's fdcId.
 *
 *   node scripts/build-food-db.mjs --merged <dir>/merged.json [--previous <usda-foods.json>]
 *
 * `--previous` is the bundle the build starts from (default: the current
 * src/data/usda-foods.json); its own values, densities and ids carry over as described below.
 *
 * Each record carries the merged food's name (`description`), USDA category, per-100 g nutrient
 * values (`n`, four significant figures), the count portions and burnt-in volume density
 * (`per100g`) that scripts/usda-brands.mjs `normalizeFood` derives from its portions, its NOVA
 * group and its gap fills (src/data/nutrient-gap-fills.json). `source` names the leading table of
 * a food that USDA does not lead (a custom record keeps its own provenance line from
 * src/data/custom-foods.json), and `src` every table that lent it a value, so a recipe credits
 * each one (src/core/recipeScore.ts `dataSourcesFor`).
 *
 * The merge carries the nutrients of the table contract (scripts/lib/tables/contract.mjs); the
 * rest of the panel (B vitamins, zinc, selenium, vitamins D and K, choline, caffeine, alcohol …)
 * comes, field by field, from the bundled record the food had before (its own fdcId, then the
 * records folded into it), then from the USDA FoodData Central record of a USDA member
 * (scripts/lib/fdc.mjs). A bundled volume density is kept over a re-derived one, so a weighed
 * volume does not move.
 *
 * Also writes scripts/lib/tables/id-map.json: every fdcId of the previous bundle or the previous
 * id map that is not a merged food, and every USDA record folded into a merged food, → the
 * merged food it lives in (scripts/lib/tables/home.mjs; null when it has none). Scripts that
 * join USDA data by fdcId (scripts/build-polyphenols.mjs) read it.
 */
import { existsSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NUTRIENT_FIELDS } from './lib/tables/contract.mjs';
import { homeMap } from './lib/tables/home.mjs';
import { loadFdc, fdcVector } from './lib/fdc.mjs';
import { portionDimension, serializeFoods } from './usda-brands.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const log = (s) => writeSync(2, `${s}\n`);
const args = process.argv.slice(2);
const mergedFile = args.includes('--merged') ? args[args.indexOf('--merged') + 1] : null;
if (!mergedFile) throw new Error('--merged <dir>/merged.json is required');

const FOODS_PATH = `${ROOT}src/data/usda-foods.json`;
const previousFile = args.includes('--previous') ? args[args.indexOf('--previous') + 1] : FOODS_PATH;
const ID_MAP_PATH = `${ROOT}scripts/lib/tables/id-map.json`;

/** The nutrient panel a bundled food carries (scripts/fill-nutrient-gaps.mjs PANEL). */
const PANEL = [
  'energyKcal', 'energyKj', 'water_g', 'protein_g', 'fat_g', 'satFat_g', 'monoFat_g', 'polyFat_g',
  'transFat_g', 'cholesterol_mg', 'carbs_g', 'fiber_g', 'sugar_g', 'polyol_g', 'alcohol_g',
  'caffeine_mg', 'sodium_mg', 'potassium_mg', 'calcium_mg', 'iron_mg', 'magnesium_mg',
  'phosphorus_mg', 'zinc_mg', 'copper_mg', 'manganese_mg', 'selenium_ug', 'vitA_ug', 'vitC_mg',
  'vitD_ug', 'vitE_mg', 'vitK_ug', 'thiamin_mg', 'riboflavin_mg', 'niacin_mg', 'vitB6_mg',
  'folate_ug', 'folateDfe_ug', 'vitB12_ug', 'pantothenicAcid_mg', 'choline_mg', 'epa_g', 'dha_g',
  'fa4_0_g', 'fa6_0_g', 'fa8_0_g', 'fa10_0_g', 'fa12_0_g',
  'betaCryptoxanthin_ug', 'lycopene_ug', 'luteinZeaxanthin_ug', 'ala_g',
];
const CONTRACT = new Set(NUTRIENT_FIELDS);
/** Tables in credit order (scripts/merge-tables.mjs ORDER without the custom records). */
const TABLES = ['US-FDC', 'UK-COFID', 'FR-CIQUAL', 'AU-AFCD', 'CA-CNF', 'DE-BLS', 'CH-SWISS', 'SE-SLV', 'NO-MVT', 'FI-FINELI', 'DK-FRIDA', 'PT-INSA', 'IT-CREA', 'JP-MEXT', 'TW-FDA', 'BR-TACO'];
const sig = (x) => (x === 0 ? 0 : Number(x.toPrecision(4)));

log(`reading ${mergedFile} …`);
const merged = JSON.parse(readFileSync(mergedFile, 'utf8'));
const home = homeMap(merged);
const before = existsSync(previousFile) ? JSON.parse(readFileSync(previousFile, 'utf8')) : [];
const beforeById = new Map(before.map((f) => [f.fdcId, f]));
const custom = new Map(JSON.parse(readFileSync(`${ROOT}src/data/custom-foods.json`, 'utf8')).map((c) => [c.fdcId, c]));
log(`  ${merged.length} merged foods; ${before.length} foods in the previous bundle (${previousFile})`);

const fdc = loadFdc({ log });

/** A bundled record's own values: its `n` without the fields its gap fills added. */
const originals = (f) => {
  const n = { ...f.n };
  for (const k of Object.keys(f.gapFill ?? {})) delete n[k];
  return n;
};
const idOf = (member) => {
  const [source, code] = [member.slice(0, member.indexOf(':')), member.slice(member.indexOf(':') + 1)];
  return { source, code };
};

const counts = { extrasFromBundle: 0, extrasFromFdc: 0, keptDensity: 0 };
const foods = merged.map((m) => {
  const n = {};
  for (const [k, v] of Object.entries(m.per100g)) if (PANEL.includes(k) && Number.isFinite(v)) n[k] = sig(v);
  // The rest of the panel: the food's own bundled record, the records folded into it, then USDA.
  const bundled = [m.fdcId, ...m.aliases].map((id) => beforeById.get(id)).filter(Boolean);
  for (const b of bundled) {
    for (const [k, v] of Object.entries(originals(b))) {
      if (!PANEL.includes(k) || CONTRACT.has(k) || n[k] != null || !Number.isFinite(v)) continue;
      n[k] = sig(v);
      counts.extrasFromBundle++;
    }
  }
  for (const member of m.members) {
    const { source, code } = idOf(member);
    const rec = source === 'US-FDC' ? fdc.get(Number(code)) : null;
    if (!rec) continue;
    for (const [k, v] of Object.entries(fdcVector(rec).n)) {
      if (!PANEL.includes(k) || CONTRACT.has(k) || n[k] != null) continue;
      n[k] = sig(v);
      counts.extrasFromFdc++;
    }
  }
  const out = { fdcId: m.fdcId, description: m.name, n };
  if (m.fiberMethod) out.fiberMethod = m.fiberMethod;
  if (m.category) out.category = m.category;
  if (m.source === 'CUSTOM') {
    const own = custom.get(m.fdcId)?.source;
    if (own) out.source = own;
  } else if (m.source !== 'US-FDC') out.source = m.source;
  const lenders = new Set(Object.values(m.sources ?? {}).map((s) => s.slice(0, s.indexOf(':'))));
  lenders.add(m.source);
  const src = TABLES.filter((t) => lenders.has(t));
  if (src.length && !(src.length === 1 && src[0] === (m.source === 'CUSTOM' ? null : m.source))) out.src = src;
  // A density the food already had stays; otherwise normalizeFood derives one from the portions.
  const density = bundled.find((b) => b.fdcId === m.fdcId)?.per100g;
  if (density) {
    out.per100g = density;
    out.portions = (m.portions ?? []).filter((p) => portionDimension(p.label) !== 'volume');
    counts.keptDensity++;
  } else {
    out.portions = m.portions ?? [];
    const lent = bundled.find((b) => b.per100g)?.per100g;
    if (lent) out.per100g = lent; // used only when the portions give no density
  }
  return out;
});

log(`writing ${foods.length} foods → src/data/usda-foods.json …`);
writeFileSync(FOODS_PATH, serializeFoods(foods));
log(`  panel values beyond the merge: ${counts.extrasFromBundle} from the bundled records, ${counts.extrasFromFdc} from USDA FDC; ${counts.keptDensity} bundled densities kept`);

// id-map.json: where every earlier bundled id and every folded USDA record lives.
const ids = new Set(merged.map((f) => f.fdcId));
const previousMap = existsSync(ID_MAP_PATH) ? JSON.parse(readFileSync(ID_MAP_PATH, 'utf8')) : {};
const map = {};
for (const [id, to] of Object.entries(previousMap)) {
  if (id !== '_doc' && !ids.has(Number(id))) map[id] = home.get(Number(id)) ?? (ids.has(to) ? to : null);
}
for (const f of before) if (!ids.has(f.fdcId)) map[f.fdcId] = home.get(f.fdcId) ?? null;
for (const [id, to] of home) if (id !== to && id < 9_000_000) map[id] = to;
const keys = Object.keys(map).sort((a, b) => Number(a) - Number(b));
writeFileSync(ID_MAP_PATH, `{\n  "_doc": "GENERATED by scripts/build-food-db.mjs — do not hand-edit. fdcId of a record that is not a merged food (an earlier bundled food, or a USDA record folded into a merged food) → the merged food it lives in (scripts/lib/tables/home.mjs), or null when no merged food carries it.",\n${keys.map((k) => `  ${JSON.stringify(k)}: ${map[k]}`).join(',\n')}\n}\n`);
const lost = keys.filter((k) => map[k] === null).length;
log(`  ${keys.length} ids → scripts/lib/tables/id-map.json (${lost} with no merged home)`);
