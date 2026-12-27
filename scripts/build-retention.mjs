#!/usr/bin/env node
/**
 * Build the cooking-factor tables the engine applies to every cooked ingredient
 * (src/core/cooking.ts):
 *
 *   - src/data/retention-factors.json — per cooking group × method, the fraction of
 *     each nutrient left after cooking (true retention). Primary source: the USDA Table
 *     of Nutrient Retention Factors, Release 6 (2007); the nutrients Release 6 does not
 *     tabulate (protein, fat, carbohydrate, dietary fibre, organic acids, vitamins D, E, K, pantothenic
 *     acid, Mn, Se) come from the Bognár 2002 Part 2 tables; any nutrient neither covers
 *     stays at 1.0 (Bognár's own recommendation for constituents without data). Each group
 *     may also carry `kept` cells (the cooking liquid is eaten: USDA "water used" codes and
 *     Bognár's whole-dish B column) and `frozen` cells (cooked from frozen: USDA's own codes).
 *   - src/data/cooking-yields.json — per cooking group × method, cooked mass / raw mass.
 *     Sources, in order: Bognár 2002 Part 1 weight-yield rows (mean when several rows are
 *     listed), USDA raw/cooked record pairs from USDA FoodData Central (scripts/lib/fdc.mjs; yield =
 *     (100 − water_raw) / (100 − water_cooked), assuming no dry-matter loss; the mean when
 *     several pairs are listed), the same water balance on a MEXT 2023 dry/boiled pair, or
 *     an explicit 1.0 assumption. `fatUptake` holds Bognár's
 *     fat uptake per 100 g raw food for frying, which the engine keeps out of the fried
 *     food's own mass (the frying fat is its own ingredient line).
 *
 * The group × method mapping is hand-curated in scripts/cooking-factor-map.json. A method
 * a group does not list borrows the nearest listed one along PROXY_CHAIN, and the output
 * records the borrowed method in `proxyOf`.
 *
 * Input (git-ignored, under scripts/data-raw/): usda-retn06.txt, the caret-delimited
 * Release 6 file (downloaded on first run from the USDA ARS Nutrient Data Laboratory).
 *
 * Usage: node scripts/build-retention.mjs
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadFdc, fdcVector } from './lib/fdc.mjs';
import { readTable as readMext } from './lib/tables/mext.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = path.join(ROOT, 'scripts/data-raw/usda-retn06.txt');
const RETN_URL = 'https://www.ars.usda.gov/ARSUserFiles/80400525/Data/retn/retn06.txt';
const log = (...a) => process.stderr.write(a.join(' ') + '\n');

const METHODS = ['boiled', 'steamed', 'baked', 'grilled', 'fried', 'blanched', 'microwaved'];
/** Where a method missing from a group borrows its factors, nearest first. */
const PROXY_CHAIN = {
  boiled: [],
  steamed: ['boiled'],
  baked: ['fried', 'boiled'],
  grilled: ['baked', 'fried', 'boiled'],
  fried: ['baked', 'boiled'],
  blanched: ['boiled'],
  microwaved: ['steamed', 'boiled'],
};

/** NutrientVector field → USDA Release 6 nutrient numbers (first present wins). */
const USDA_NUTRIENTS = {
  vitA_ug: ['392', '318'], // vitamin A RE, else IU
  vitC_mg: ['401'],
  betaCarotene_ug: ['321'],
  betaCryptoxanthin_ug: ['334'],
  lycopene_ug: ['337'],
  luteinZeaxanthin_ug: ['338'],
  thiamin_mg: ['404'],
  riboflavin_mg: ['405'],
  niacin_mg: ['406'],
  vitB6_mg: ['415'],
  folate_ug: ['417'],
  vitB12_ug: ['418'],
  choline_mg: ['421'],
  calcium_mg: ['301'],
  iron_mg: ['303'],
  magnesium_mg: ['304'],
  phosphorus_mg: ['305'],
  potassium_mg: ['306'],
  sodium_mg: ['307'],
  zinc_mg: ['309'],
  copper_mg: ['312'],
};
/** NutrientVector field → Bognár 2002 transcription key (scripts/cooking-factor-map.json). */
const BOGNAR_NUTRIENTS = {
  protein_g: 'protein_g',
  fat_g: 'fat_g',
  carbs_g: 'carbs_g',
  fiber_g: 'fiber_g',
  vitD_ug: 'vitD_ug',
  vitE_mg: 'vitE_mg',
  vitK_ug: 'vitK_ug',
  pantothenicAcid_mg: 'pantothenicAcid_mg',
  manganese_mg: 'otherMinerals',
  selenium_ug: 'otherMinerals',
  organicAcids_g: 'organicAcids_g',
};

async function ensureRaw() {
  if (existsSync(RAW)) return;
  log(`→ downloading USDA Release 6 retention factors from ${RETN_URL}…`);
  const res = await fetch(RETN_URL);
  if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
  mkdirSync(path.dirname(RAW), { recursive: true });
  writeFileSync(RAW, Buffer.from(await res.arrayBuffer()));
}

/** retn06.txt → Map(code → { description, factors: Map(nutrNo → fraction) }). */
function parseRetn(text) {
  const codes = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [code, , desc, nutrNo, , value] = line.split('^').map((s) => s.replace(/~/g, '').trim());
    if (!codes.has(code)) codes.set(code, { description: desc, factors: new Map() });
    codes.get(code).factors.set(nutrNo, Number(value) / 100);
  }
  return codes;
}

/** Resolve a `{ from: otherGroup }` indirection on a group's bognar/yield block. */
function resolveBlock(groups, gid, key) {
  let block = groups[gid][key] ?? {};
  const seen = new Set([gid]);
  while (block.from) {
    if (seen.has(block.from)) throw new Error(`${key} cycle at ${gid}`);
    seen.add(block.from);
    block = groups[block.from][key] ?? {};
  }
  return block;
}

/** The method entry for `method` in `table`, or the nearest along PROXY_CHAIN. */
function pick(table, method) {
  if (table?.[method] != null) return { entry: table[method], proxyOf: null };
  for (const alt of PROXY_CHAIN[method]) if (table?.[alt] != null) return { entry: table[alt], proxyOf: alt };
  return { entry: null, proxyOf: null };
}

const round = (v, dp) => Math.round(v * 10 ** dp) / 10 ** dp;

/** MEXT 2023 records by their bundle id (81 + five-digit food number), for `mextPair` yields. */
const mextById = new Map();

function yieldOf(spec, foodById) {
  if (spec.bognar) {
    const vals = spec.bognar.map((r) => r[2]);
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const rows = spec.bognar.map(([t, row, v, n]) => `${t} "${row}" ${v}${n ? ` (n=${n})` : ''}`).join('; ');
    return {
      yield: round(mean, 3),
      basis: 'bognar',
      source: `Bognár 2002 ${vals.length > 1 ? 'mean of ' : ''}${rows}`,
    };
  }
  if (spec.usdaPair || spec.usdaPairs) {
    const pairs = (spec.usdaPairs ?? [spec.usdaPair]).map(([rawId, cookedId]) => {
      const raw = foodById.get(rawId);
      const cooked = foodById.get(cookedId);
      const wr = raw?.n?.water_g;
      const wc = cooked?.n?.water_g;
      if (wr == null || wc == null) throw new Error(`USDA pair ${rawId}/${cookedId} missing from USDA FDC or lacks water`);
      return { y: (100 - wr) / (100 - wc), text: `${rawId} "${raw.description}" (water ${wr} g) → ${cookedId} "${cooked.description}" (water ${wc} g)` };
    });
    return {
      yield: round(pairs.reduce((s, p) => s + p.y, 0) / pairs.length, 3),
      basis: 'usda-pair',
      source: `USDA FDC water balance ${pairs.length > 1 ? 'mean of ' : ''}${pairs.map((p) => p.text).join('; ')}`,
    };
  }
  if (spec.mextPair) {
    const [rawId, cookedId] = spec.mextPair;
    const raw = mextById.get(rawId);
    const cooked = mextById.get(cookedId);
    const wr = raw?.water;
    const wc = cooked?.water;
    if (wr == null || wc == null) throw new Error(`MEXT pair ${rawId}/${cookedId} missing from the MEXT 2023 table or lacks water`);
    return {
      yield: round((100 - wr) / (100 - wc), 3),
      basis: 'mext-pair',
      source: `MEXT 2023 water balance ${raw.code} "${raw.name}" (water ${wr} g) → ${cooked.code} "${cooked.name}" (water ${wc} g)`,
    };
  }
  if (spec.assumed != null) return { yield: spec.assumed, basis: 'assumed', source: spec.note ?? 'no tabulated yield' };
  throw new Error(`unrecognised yield spec ${JSON.stringify(spec)}`);
}

async function main() {
  await ensureRaw();
  log('→ parsing USDA Release 6 retention table…');
  const retn = parseRetn(readFileSync(RAW, 'utf8'));
  log(`  ${retn.size} retention codes`);
  const map = JSON.parse(readFileSync(path.join(ROOT, 'scripts/cooking-factor-map.json'), 'utf8'));
  log('→ loading USDA FDC records (raw/cooked water pairs)…');
  // Water to three significant figures, the precision USDA publishes it to.
  const sig3 = (x) => (x == null ? x : Number(x.toPrecision(3)));
  const foodById = new Map([...loadFdc({ log })].map(([id, r]) => [id, { description: r.description, n: { water_g: sig3(fdcVector(r).n.water_g) } }]));
  log('→ loading the MEXT 2023 table (dry/boiled noodle water pairs)…');
  for (const r of await readMext({ root: path.join(ROOT, 'scripts/data-raw/tables/mext') })) {
    if (r.per100g.water_g != null) mextById.set(r.fdcId, { code: r.code, name: r.name, water: r.per100g.water_g });
  }

  const retention = {};
  const yields = {};
  const overrides = [];
  const counts = { usda: 0, bognar: 0, assumed: 0, proxied: 0 };
  const yieldCounts = { bognar: 0, 'usda-pair': 0, assumed: 0, proxied: 0 };

  for (const [gid, g] of Object.entries(map.groups)) {
    log(`→ ${gid}`);
    const bognar = resolveBlock(map.groups, gid, 'bognar');
    const yieldBlock = resolveBlock(map.groups, gid, 'yield');
    retention[gid] = { label: g.label, methods: {} };
    yields[gid] = { label: g.label, methods: {} };

    /** One retention cell: a USDA Release 6 code for its nutrients, a Bognár column for the rest. */
    const cell = (method, u, b, tally = true) => {
      const code = u.entry;
      const rec = code ? retn.get(code) : null;
      if (code && !rec) throw new Error(`${gid}/${method}: USDA code ${code} not in Release 6`);
      const rf = {};
      const from = {};
      for (const [field, nos] of Object.entries(USDA_NUTRIENTS)) {
        const no = nos.find((n) => rec?.factors.has(n));
        if (no) { rf[field] = round(rec.factors.get(no), 2); from[field] = 'usda'; if (tally) counts.usda++; }
        else { rf[field] = 1; from[field] = 'assumed'; if (tally) counts.assumed++; }
      }
      for (const [field, key] of Object.entries(BOGNAR_NUTRIENTS)) {
        const v = b.entry?.[key];
        if (v != null) { rf[field] = v; from[field] = 'bognar'; if (tally) counts.bognar++; }
        else { rf[field] = 1; from[field] = 'assumed'; if (tally) counts.assumed++; }
      }
      if (tally && (u.proxyOf || b.proxyOf)) counts.proxied++;
      const note = g.usdaNote?.[u.proxyOf ?? method] ?? g.usdaNote?.['*'];
      return {
        usda: code ? `${code} ${rec.description}` : null,
        ...(u.proxyOf ? { usdaProxyOf: u.proxyOf } : {}),
        ...(note && code ? { usdaNote: note } : {}),
        bognar: b.entry ? `${bognar.table}, ${b.entry.col}` : null,
        ...(b.proxyOf ? { bognarProxyOf: b.proxyOf } : {}),
        ...(b.entry?.fatNote ? { fatNote: b.entry.fatNote } : {}),
        rf,
        from,
      };
    };
    // The cooking liquid eaten with the food (a soup, stew or curry; `liquid: kept` on the line):
    // USDA's "water used" / "with drippings" / "not drained" code and Bognár's whole-dish (B) column.
    if (g.usdaKept) {
      retention[gid].kept = {};
      for (const [method, code] of Object.entries(g.usdaKept)) {
        const kb = bognar[`${method}Kept`] ? { entry: bognar[`${method}Kept`], proxyOf: null } : pick(bognar, method);
        retention[gid].kept[method] = cell(method, { entry: code, proxyOf: null }, kb, false);
      }
    }
    // A frozen vegetable cooked from frozen (drained): USDA's own codes; Bognár pools fresh and frozen.
    if (g.usdaFrozen) {
      retention[gid].frozen = {};
      for (const [method, code] of Object.entries(g.usdaFrozen)) retention[gid].frozen[method] = cell(method, { entry: code, proxyOf: null }, pick(bognar, method), false);
    }
    if (g.fatUptake) yields[gid].fatUptake = g.fatUptake;
    if (g.yieldNote) yields[gid].note = g.yieldNote;

    for (const method of METHODS) {
      // ---- retention ----
      retention[gid].methods[method] = cell(method, pick(g.usda, method), pick(bognar, method));

      // ---- yield ----
      const y = pick(yieldBlock, method);
      if (!y.entry) throw new Error(`${gid}/${method}: no yield entry along the proxy chain`);
      const yv = yieldOf(y.entry, foodById);
      yieldCounts[yv.basis]++;
      if (y.proxyOf) yieldCounts.proxied++;
      yields[gid].methods[method] = { ...yv, ...(y.proxyOf ? { proxyOf: y.proxyOf } : {}) };

      // Name-specific yields: an override written for this method, or for the method
      // this one proxies to.
      const base = y.proxyOf ?? method;
      for (const o of g.yieldOverrides ?? []) {
        if (o.method !== base) continue;
        overrides.push({ group: gid, method, match: o.match, ...yieldOf(o, foodById), ...(o.note ? { note: o.note } : {}), ...(y.proxyOf ? { proxyOf: base } : {}) });
      }
    }
  }

  const sources = [
    'USDA Table of Nutrient Retention Factors, Release 6 (2007), Nutrient Data Laboratory, ARS — retn06.txt',
    'Bognár A. (2002) Tables on weight yield of food and retention factors of food constituents for the calculation of nutrient composition of cooked foods (dishes). BFE-R-02-03, Bundesforschungsanstalt für Ernährung, Karlsruhe',
    'USDA FoodData Central SR Legacy raw/cooked record pairs (water balance)',
    'MEXT Standard Tables of Food Composition in Japan 2020 (8th revised edition), 2023 supplement — dry/boiled record pairs (water balance)',
  ];
  const retentionOut = {
    _doc: 'GENERATED by scripts/build-retention.mjs — do not edit. Nutrient retention factors (true retention: nutrient in the cooked food ÷ nutrient in the raw food, total amounts) per cooking group × method, read by src/core/cooking.ts. `rf` holds the factor per NutrientVector field and `from` its source: usda = USDA Release 6 code named in `usda`; bognar = Bognár 2002 Part 2 column named in `bognar`; assumed = no tabulated factor, 1.0. protein_g, fat_g, carbs_g and fiber_g are Bognár 2002 Part 2 macronutrient retention: the engine applies the fat factor to every fat fraction (fatty acids, EPA, DHA, ALA, cholesterol), the carbohydrate factor to the available carbohydrate, sugars and polyols and the fibre factor to fibre, and recomputes energy from the retained macronutrients with the Regulation (EU) 1169/2011 factors. Polyphenols take src/data/polyphenol-retention.json. `kept` holds the cells for a cooking liquid that is eaten (USDA water-used codes, Bognár B column); `frozen` the cells for a vegetable cooked from frozen. `usdaProxyOf` / `bognarProxyOf` name the method whose factors a method borrows when its own are not tabulated.',
    sources: sources.slice(0, 2),
    methods: METHODS,
    groups: retention,
  };
  const yieldsOut = {
    _doc: 'GENERATED by scripts/build-retention.mjs — do not edit. Cooking weight-yield factors (cooked mass ÷ raw mass) per cooking group × method, read by src/core/cooking.ts. `basis`: bognar = Bognár 2002 Part 1 row(s) (the mean when several are listed); usda-pair = USDA raw/cooked records\' water balance, (100 − water_raw) / (100 − water_cooked) (the mean when several pairs are listed); mext-pair = the same water balance on a MEXT 2023 dry/boiled pair; assumed = no tabulated yield. `proxyOf` names the method a method borrows from. `overrides` are name-specific yields (regex `match` on the food description, case-insensitive) that take precedence within their group.',
    sources: [sources[1], sources[2]],
    methods: METHODS,
    groups: yields,
    overrides,
  };
  writeFileSync(path.join(ROOT, 'src/data/retention-factors.json'), JSON.stringify(retentionOut, null, 1) + '\n');
  writeFileSync(path.join(ROOT, 'src/data/cooking-yields.json'), JSON.stringify(yieldsOut, null, 1) + '\n');

  const cells = Object.keys(map.groups).length * METHODS.length;
  log(`✓ retention-factors.json: ${Object.keys(map.groups).length} groups × ${METHODS.length} methods = ${cells} cells ` +
    `(${counts.proxied} borrow a neighbouring method); factors: ${counts.usda} USDA, ${counts.bognar} Bognár, ${counts.assumed} assumed 1.0`);
  log(`✓ cooking-yields.json: ${cells} cells — ${yieldCounts.bognar} Bognár, ${yieldCounts['usda-pair']} USDA pair, ` +
    `${yieldCounts.assumed} assumed (${yieldCounts.proxied} borrowed); ${overrides.length} name overrides`);
}

main().catch((err) => {
  log(`✗ ${err.message}`);
  process.exit(1);
});
