#!/usr/bin/env node
/**
 * Give every food in usda-foods.json its GI, from the reviewed food-identity tables, and
 * write the GI fields of src/data/food-scoring.json. The file's GI fields are regenerated
 * in full on every run (any other field of an entry is kept as it is), so the
 * stored values are always a pure function of:
 *
 *   src/data/gi-reference.json      the parsed Atkinson 2021 / 2008 tables (build-gi.mjs)
 *   src/data/gi-identities.json     each food identity, its form and cooking variants, and
 *                                   the Atkinson rows or official means its GI is drawn from
 *   src/data/gi-food-identity.json  the reviewed identity of each food record (fdcId → identity)
 *   src/data/gi-overrides.json      cited per-food non-glycemic carbohydrate
 *   src/data/fodmap.json            fructans, GOS, sorbitol and mannitol per food
 *
 * The ladder follows Louie 2015 and Sluik 2016: a food's GI is the GI of its identity,
 * which is the measured food, a closely related tested food, or a subgroup median; herbs,
 * spices, seasonings, leavening, coffee and tea are minor carbohydrate sources at GI 0.
 * Records sharing an identity share a GI whatever table they come from. A food whose glycemic carbohydrate
 * (available carbohydrate less fructans, GOS and organic acids; gi-ngc.mjs) is below
 * LOW_CARB_G per 100 g takes GI 0. Polyols are their own carbohydrate source, at the
 * Livesey 2003 polyol GIs (sorbitol 9, mannitol 0, xylitol 13, maltitol 35 …).
 *
 * A record with no reviewed identity takes the identity suggested by its name
 * (gi-identity-rules.mjs) and is marked `giUnreviewed`; the tests require every food a
 * recipe uses to be reviewed. `--suggest` lists those records with the reference rows a
 * token match proposes (gi-suggest.mjs), to help the review.
 *
 * Usage: node scripts/match-gi.mjs [--write] [--suggest]   (default: dry-run summary on stderr)
 */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { indexReference, identityGi, variantKeys, identitySource } from './lib/gi-identities.mjs';
import { suggestIdentity } from './lib/gi-identity-rules.mjs';
import { nonGlycemicCarbOf, availableOf } from './lib/gi-ngc.mjs';
import { makeSuggester } from './lib/gi-suggest.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WRITE = process.argv.includes('--write');
const SUGGEST = process.argv.includes('--suggest');
const read = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const log = (...a) => process.stderr.write(a.join(' ') + '\n');

/** Glycemic carbohydrate (g / 100 g) below which a food takes GI 0 (Louie 2015). */
export const LOW_CARB_G = 2.5;

/**
 * Livesey 2003 polyol GIs. A food's polyols are weighted by its own sorbitol and mannitol
 * (fodmap.json); a polyol sweetener named in the record takes its own value.
 */
const POLYOL_GI = { sorbitol: 9, mannitol: 0, xylitol: 13, erythritol: 0, maltitol: 35, isomalt: 9, lactitol: 6 };
function polyolGiOf(food, fodmap) {
  const name = (food.description ?? '').toLowerCase();
  const named = Object.keys(POLYOL_GI).find((p) => name.includes(p));
  if (named) return POLYOL_GI[named];
  const [, , , , , sorbitol = 0, mannitol = 0] = fodmap?.v ?? [];
  if (sorbitol + mannitol > 0) return Math.round((sorbitol * POLYOL_GI.sorbitol + mannitol * POLYOL_GI.mannitol) / (sorbitol + mannitol));
  return POLYOL_GI.sorbitol;
}

log('Reading the reference, identity tables and food data…');
const foods = read('src/data/usda-foods.json');
// The Atkinson tables, then the reviewed literature rows (src/data/gi-literature.json).
const reference = [...read('src/data/gi-reference.json'), ...read('src/data/gi-literature.json').rows];
const identities = read('src/data/gi-identities.json');
const foodIdentity = read('src/data/gi-food-identity.json');
const overrides = read('src/data/gi-overrides.json');
const fodmap = read('src/data/fodmap.json');
const scoring = read('src/data/food-scoring.json');
const index = indexReference(reference);

// Resolve every identity once; a citation the reference does not hold stops the run.
const resolved = new Map();
for (const [key, id] of Object.entries(identities)) {
  resolved.set(key, { key, gi: identityGi(index, id, key), confidence: id.basis, source: identitySource(index, id) });
}
for (const [key, id] of Object.entries(identities)) {
  for (const v of variantKeys(id)) if (!resolved.has(v)) throw new Error(`GI identity ${key}: variant ${v} is not an identity`);
}
for (const [fdcId, key] of Object.entries(foodIdentity)) {
  if (!resolved.has(key)) throw new Error(`gi-food-identity.json: food ${fdcId} names unknown identity ${key}`);
}

const used = new Set();
for (const t of readdirSync(join(ROOT, 'src/content/recipes')).filter((f) => f.endsWith('.md'))) {
  const s = readFileSync(join(ROOT, 'src/content/recipes', t), 'utf8');
  for (const m of s.matchAll(/fdcId:\s*(\d+)/g)) used.add(Number(m[1]));
}

const entryOf = (r) => ({ gi: r.gi, giIdentity: r.key, giConfidence: r.confidence });
const isGiField = (k) => k.startsWith('gi') || k === 'ngc' || k === 'polyolGi';

const counts = {};
const unreviewed = [];
const out = {};
log(`Assigning a GI to ${foods.length} foods…`);
for (const food of foods) {
  const key = String(food.fdcId);
  const kept = Object.fromEntries(Object.entries(scoring[key] ?? {}).filter(([k]) => !isGiField(k)));
  const n = food.n ?? {};
  const avail = availableOf(n);
  const { ngc } = nonGlycemicCarbOf(food, fodmap[key], overrides[key]);
  const glycemic = avail - ngc;
  const gi = {};
  if (ngc > 0) gi.ngc = ngc;
  if ((n.polyol_g ?? 0) > 0) gi.polyolGi = polyolGiOf(food, fodmap[key]);

  if (avail <= 0 || glycemic <= 0) {
    Object.assign(gi, { gi: 0, giSource: avail <= 0 ? 'no available carbohydrate' : 'no glycemic carbohydrate', giConfidence: 'none' });
  } else if (glycemic < LOW_CARB_G) {
    Object.assign(gi, { gi: 0, giSource: `under ${LOW_CARB_G} g glycemic carbohydrate per 100 g (Louie 2015)`, giConfidence: 'low-carb' });
  } else {
    const reviewed = foodIdentity[key];
    const idKey = reviewed ?? suggestIdentity(food) ?? 'vegetables-other';
    const r = resolved.get(idKey);
    Object.assign(gi, { gi: r.gi, giSource: r.source, giConfidence: r.confidence, giIdentity: idKey });
    if (!reviewed) {
      gi.giUnreviewed = true;
      if (used.has(food.fdcId)) unreviewed.push(food);
    }
    const v = identities[idKey].variants ?? {};
    const forms = {};
    for (const form of ['dough', 'biscuit', 'mashed', 'juice', 'canned']) if (v[form]) forms[form] = entryOf(resolved.get(v[form]));
    if (Object.keys(forms).length) gi.giForms = forms;
    const cooking = {};
    for (const [method, target] of Object.entries(v.cooking ?? {})) cooking[method] = entryOf(resolved.get(target));
    if (Object.keys(cooking).length) gi.giCooking = cooking;
  }
  counts[gi.giConfidence] = (counts[gi.giConfidence] ?? 0) + 1;
  out[key] = { ...gi, ...kept };
}

log(`Assigned: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')}.`);
log(`Records used by a recipe with no reviewed identity: ${unreviewed.length}.`);
if (SUGGEST && unreviewed.length) {
  const suggest = makeSuggester(reference);
  for (const food of unreviewed) {
    log(`  ${food.fdcId} ${food.description} → suggested identity ${suggestIdentity(food) ?? '(none)'}`);
    for (const s of suggest(food)) log(`      ${s.ref}  GI ${s.gi}  ${s.food.slice(0, 70)}  (${s.score.toFixed(2)})`);
  }
}

if (WRITE) {
  const ordered = Object.entries(out).sort((a, b) => Number(a[0]) - Number(b[0]));
  writeFileSync(join(ROOT, 'src/data/food-scoring.json'),
    '{\n' + ordered.map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n') + '\n}\n');
  log('✓ wrote src/data/food-scoring.json');
} else {
  log('(dry-run — pass --write to persist)');
}
