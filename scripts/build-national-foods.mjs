#!/usr/bin/env node
/**
 * Build src/data/national-foods.json: the plain-ingredient foods of five national food
 * composition tables as primary, matchable records, so the authoring matcher can pick a
 * real record for an ingredient USDA lacks (mascarpone, halloumi, wild garlic, plant-based
 * cheese, pumpkin-seed oil…) instead of a stand-in.
 *
 *   ANSES Ciqual 2020 (FR-CIQUAL) · UK CoFID 2021 (UK-COFID) · FSANZ AFCD Release 3 (AU-AFCD)
 *   · Swiss FCDB V 7.1 (CH-SWISS) · DTU Frida 6.1 (DK-FRIDA)
 *
 * Each table's reader (scripts/lib/<table>.mjs `load<Table>Foods`) returns its kept foods —
 * the plain ingredients of the hand review in scripts/national/<table>.json, each with a
 * cleaned English name, a USDA category, its measured micronutrients and the core macros
 * (energy on the Regulation (EU) 1169/2011 basis). This script then removes duplicates:
 *
 *   1. A national food that is a twin of a food already in the matcher (USDA, custom, or a
 *      curated MEXT/Ciqual food in usda-foods.json) is left out: the existing record stays
 *      the food's one entry, so stored recipe matches, GI values and polyphenol links keep
 *      pointing at it. Its values reach that record only through the reviewed crosswalk of
 *      scripts/fill-nutrient-gaps.mjs.
 *   2. Twins across the national tables collapse to the most complete record (most fields;
 *      ties by the table order above). Its missing fields are filled from the other twins,
 *      in the same order, as `twinFill` (field → [value, 'BORROWED:<SOURCE>:<code>']);
 *      selenium is not borrowed between plant foods, since it follows the soil.
 *
 * Two records are twins when their names reduce to the same set of words (lower-cased,
 * singular, parentheses and filler words removed, state words such as raw/cooked/dried
 * kept) and their water, protein and fat agree (water within 3 g, protein and fat within
 * 1 g or 15 %). A pair that misses either test stays two foods, so a twin is never merged
 * on name alone.
 *
 * serializeFoods (scripts/usda-brands.mjs) merges every record of the output into
 * usda-foods.json, so re-run `node scripts/old/prune-branded.mjs` after this script, then
 * the scoring-data scripts (match-gi, build-fii-food-classes) and fill-nutrient-gaps.
 *
 * Usage: node scripts/build-national-foods.mjs [--dry-run] [--conflicts <file.tsv>]
 *   --conflicts writes the same-name foods whose values disagree between tables (USDA
 *   included): names whose macros differ, and twins with a value differing twofold or more.
 *   Inputs: the git-ignored raw tables in scripts/data-raw/ (see src/data/README.md).
 *   Progress goes to stderr; stdout gets one summary JSON line.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadCiqualFoods } from './lib/ciqual.mjs';
import { loadCofidFoods } from './lib/cofid.mjs';
import { loadAfcdFoods } from './lib/afcd.mjs';
import { loadSwissFoods } from './lib/swiss.mjs';
import { loadFridaFoods } from './lib/frida.mjs';

const P = (rel) => fileURLToPath(new URL(rel, import.meta.url));
const OUT = P('../src/data/national-foods.json');
const FOODS = P('../src/data/usda-foods.json');
const FRANCE = P('../src/data/france-foods.json');
const SCORING = P('../src/data/food-scoring.json');
/** The fdcId bands of the five tables (82M Ciqual … 86M Frida). */
const isNationalBand = (id) => id >= 82_000_000 && id < 87_000_000;
const log = (m) => process.stderr.write(`${m}\n`);
const DRY = process.argv.includes('--dry-run');
const CONFLICTS = process.argv.includes('--conflicts') ? process.argv[process.argv.indexOf('--conflicts') + 1] : null;
if (process.argv.includes('--conflicts') && (!CONFLICTS || CONFLICTS.startsWith('--'))) throw new Error('--conflicts needs an output file path');

/** Table order: the tie-break for the kept twin and the order twins lend values in. */
export const TABLES = [
  ['FR-CIQUAL', loadCiqualFoods],
  ['UK-COFID', loadCofidFoods],
  ['AU-AFCD', loadAfcdFoods],
  ['CH-SWISS', loadSwissFoods],
  ['DK-FRIDA', loadFridaFoods],
];
const NATIONAL_SOURCES = new Set(TABLES.map(([s]) => s));
const CORE = ['energyKcal', 'energyKj', 'protein_g', 'fat_g', 'carbs_g'];
// Fields a twin never lends: the core (every kept record has its own) and the available
// carbohydrate the core is built from.
const NOT_LENT = new Set([...CORE, 'availableCarb_g']);
const PLANT = /Fruits|Vegetables|Nut and Seed|Cereal|Legumes|Spices|Herbs|Mushrooms|Fats and Oils|Dairy substitutes/;

const FILLER = new Set([
  'and', 'or', 'with', 'without', 'of', 'in', 'the', 'a', 'all', 'type', 'types', 'variety', 'varieties',
  'commercial', 'average', 'plain', 'whole', 'edible', 'portion', 'flesh', 'only', 'nfs', 'ns', 'generic',
  'includes', 'foods', 'for', 'usda', 'food', 'distribution', 'program',
]);
const singular = (w) =>
  w.length > 4 && /(oes|ches|shes|sses|xes)$/.test(w) ? w.slice(0, -2) : w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w;

// Phrasings the tables use for the same state, rewritten to one word before the words are
// compared ("without skin" and "peeled" are one state; "with skin" another; salt words that
// only describe the cooking water carry no identity).
const PHRASES = [
  [/\b(without skin|skinless|flesh only|peeled)\b/g, ' peeled '],
  [/\b(with skin|unpeeled|flesh and skin|skin on)\b/g, ' unpeeled '],
  [/\b(without salt|no salt added|unsalted|in unsalted water|not salted)\b/g, ' '],
  [/\bwith salt\b/g, ' salted '],
  [/\b(dried|dry|uncooked)\b/g, ' dry '],
  [/\bmature seeds?\b/g, ' '],
  [/\bcooked,? (boiled|steamed|baked|roasted|grilled|fried)\b/g, ' $1 '],
];

/** A name's identity key: its words as a sorted set (see the header). */
export function nameKey(description) {
  // A bracket usually holds a synonym ("(ramsons)", "(capsicum)") and is dropped, but a
  // sweetened/salted qualifier inside one is kept; percentages ("70% cocoa", "3.5% fat")
  // and "without X" stay distinct words.
  let s = description.toLowerCase().replace(/\(([^)]*)\)/g, (_, inner) => ` ${(inner.match(/\b(un)?(sweetened|salted)\b/g) ?? []).join(' ')} `);
  for (const [re, to] of PHRASES) s = s.replace(re, to);
  s = s.replace(/(\d+(?:[.,]\d+)?)\s*%/g, (_, num) => ` pct${num.replace(/[.,]/, 'p')} `).replace(/\bwithout\s+([a-z]+)/g, ' no$1 ');
  const words = s
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !FILLER.has(w))
    .map(singular);
  return [...new Set(words)].sort().join(' ');
}

/** Four significant figures: a table mean (Frida averages its samples) carries no more. */
const sig = (v) => (typeof v === 'number' && v !== 0 ? Number(v.toPrecision(4)) : v);
const roundVector = (n) => Object.fromEntries(Object.entries(n).map(([k, v]) => [k, sig(v)]));

const close = (a, b, abs, rel) => a == null || b == null || Math.abs(a - b) <= Math.max(abs, rel * Math.max(a, b));
/** Water, protein and fat agree (an unreported water value does not block a twin). */
export function macrosAgree(a, b) {
  return close(a.water_g, b.water_g, 3, 0) && close(a.protein_g, b.protein_g, 1, 0.15) && close(a.fat_g, b.fat_g, 1, 0.15);
}

/** Smallest value of a field that counts in a conflict, by unit (a trace never conflicts). */
const floorOf = (k) => (k.endsWith('_g') ? 0.5 : k.endsWith('_mg') ? 1 : k.endsWith('_ug') ? 5 : 5);

/**
 * Same-name foods whose values disagree across tables, as TSV rows (header first):
 *   macros — same name, but water, protein or fat disagree, so they are not merged as twins;
 *   field  — twins (macros agree) whose other value differs at least twofold, the larger at
 *            least the field's floor (0.5 g, 1 mg, 5 µg, 5 kcal).
 */
export function conflicts(foods) {
  const byKey = new Map();
  for (const f of foods) {
    const k = nameKey(f.description);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(f);
  }
  const tag = (f) => `${f.source}:${f.code}`;
  const rows = [['kind', 'name key', 'field', 'food A', 'value A', 'food B', 'value B', 'name A', 'name B']];
  for (const [k, group] of byKey) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const [a, b] = [group[i], group[j]];
        if (a.source === b.source) continue;
        if (!macrosAgree(a.n, b.n)) {
          const f = ['water_g', 'protein_g', 'fat_g'].find((x) => !close(a.n[x], b.n[x], x === 'water_g' ? 3 : 1, x === 'water_g' ? 0 : 0.15));
          rows.push(['macros', k, f, tag(a), a.n[f], tag(b), b.n[f], a.description, b.description]);
          continue;
        }
        for (const f of Object.keys(a.n)) {
          const [x, y] = [a.n[f], b.n[f]];
          if (x == null || y == null || f === 'energyKj') continue;
          const [lo, hi] = x < y ? [x, y] : [y, x];
          if (hi >= floorOf(f) && hi >= 2 * lo) rows.push(['field', k, f, tag(a), x, tag(b), y, a.description, b.description]);
        }
      }
    }
  }
  return rows;
}

function main() {
  const france = new Set(JSON.parse(readFileSync(FRANCE, 'utf8')).map((f) => f.fdcId));
  const anchors = JSON.parse(readFileSync(FOODS, 'utf8')).filter((f) => !NATIONAL_SOURCES.has(f.source) || france.has(f.fdcId));
  const anchorByKey = new Map();
  for (const f of anchors) {
    const k = nameKey(f.description);
    if (!anchorByKey.has(k)) anchorByKey.set(k, []);
    anchorByKey.get(k).push(f);
  }
  log(`→ ${anchors.length} existing matcher foods (USDA, custom, curated national) are the twin anchors`);

  const all = [];
  for (const [source, load] of TABLES) {
    log(`→ loading ${source}…`);
    const foods = load({ log: (m) => log(`  ${m}`) });
    let missingCore = 0;
    for (const f of foods) {
      if (f.source !== source) throw new Error(`${source} reader returned a ${f.source} record (${f.code})`);
      if (CORE.some((k) => f.n?.[k] == null)) {
        missingCore++;
        continue;
      }
      if (france.has(f.fdcId)) continue; // a curated Ciqual food: france-foods.json carries it
      all.push(f);
    }
    log(`  ${source}: ${foods.length} kept by the review${missingCore ? `, ${missingCore} without the core macros left out` : ''}`);
  }
  const ids = new Set();
  for (const f of all) {
    if (ids.has(f.fdcId)) throw new Error(`duplicate fdcId ${f.fdcId} (${f.source}:${f.code})`);
    ids.add(f.fdcId);
  }

  // 1. twins of an existing matcher food are left out
  const fresh = [];
  const anchored = [];
  for (const f of all) {
    const twin = (anchorByKey.get(nameKey(f.description)) ?? []).find((a) => macrosAgree(a.n, f.n));
    if (twin) anchored.push([f, twin]);
    else fresh.push(f);
  }
  log(`→ ${anchored.length} national foods are twins of an existing matcher food — left out`);

  // 2. twins across the national tables collapse to the most complete record
  const order = new Map(TABLES.map(([s], i) => [s, i]));
  const byKey = new Map();
  for (const f of fresh) {
    const k = nameKey(f.description);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(f);
  }
  const out = [];
  let merged = 0;
  for (const group of byKey.values()) {
    const ranked = [...group].sort(
      (a, b) => Object.keys(b.n).length - Object.keys(a.n).length || order.get(a.source) - order.get(b.source) || a.fdcId - b.fdcId,
    );
    const pending = [...ranked];
    while (pending.length) {
      const keep = pending.shift();
      const twins = pending.filter((t) => macrosAgree(keep.n, t.n));
      for (const t of twins) pending.splice(pending.indexOf(t), 1);
      merged += twins.length;
      const twinFill = {};
      const plant = PLANT.test(keep.category ?? '');
      for (const t of [...twins].sort((a, b) => order.get(a.source) - order.get(b.source) || a.fdcId - b.fdcId)) {
        for (const [k, v] of Object.entries(t.n)) {
          if (keep.n[k] != null || twinFill[k] || v == null || NOT_LENT.has(k)) continue;
          if (k === 'selenium_ug' && plant) continue;
          twinFill[k] = [sig(v), `BORROWED:${t.source}:${t.code}`];
        }
      }
      const rec = {
        fdcId: keep.fdcId,
        source: keep.source,
        foodCode: String(keep.code),
        description: keep.description,
        ...(keep.nameNative ? { nameNative: keep.nameNative } : {}),
        category: keep.category,
        n: roundVector(keep.n),
        energyBasis: keep.energyBasis,
      };
      if (Object.keys(twinFill).length) rec.twinFill = twinFill;
      if (twins.length) rec.twins = twins.map((t) => `${t.source}:${t.code}`).sort();
      out.push(rec);
    }
  }
  out.sort((a, b) => a.fdcId - b.fdcId);
  const bySource = Object.fromEntries(TABLES.map(([s]) => [s, out.filter((f) => f.source === s).length]));
  log(`→ ${merged} national twins merged → ${out.length} foods ${JSON.stringify(bySource)}`);

  if (CONFLICTS) {
    const rows = conflicts([...anchors.map((f) => ({ ...f, source: f.source && !NATIONAL_SOURCES.has(f.source) && !f.foodCode ? 'CUSTOM' : f.source ?? 'USDA', code: f.foodCode ?? f.fdcId })), ...all]);
    writeFileSync(CONFLICTS, rows.map((r) => r.join('\t')).join('\n') + '\n');
    log(`→ ${rows.length - 1} conflicts → ${CONFLICTS}`);
  }

  if (!DRY) {
    writeFileSync(OUT, `[\n${out.map((f) => `  ${JSON.stringify(f)}`).join(',\n')}\n]\n`);
    log(`✓ wrote ${out.length} foods → src/data/national-foods.json`);
    // match-gi.mjs gives every food an automatic GI entry; one whose national food is gone
    // would orphan food-scoring.json, so it leaves with the food.
    const scoring = JSON.parse(readFileSync(SCORING, 'utf8'));
    const keep = new Set([...out.map((f) => f.fdcId), ...france]);
    const stale = Object.keys(scoring).filter((k) => isNationalBand(Number(k)) && !keep.has(Number(k)));
    if (stale.length) {
      for (const k of stale) delete scoring[k];
      const line = (v) => JSON.stringify(v, null, 1).replace(/\n\s*/g, ' '); // match-gi.mjs's one-line entries
      const ordered = Object.entries(scoring).sort((x, y) => Number(x[0]) - Number(y[0]));
      writeFileSync(SCORING, '{\n' + ordered.map(([k, v]) => `  ${JSON.stringify(k)}: ${line(v)}`).join(',\n') + '\n}\n');
      log(`→ removed ${stale.length} GI entries of national foods no longer kept from src/data/food-scoring.json`);
    }
  } else log('Dry run — no file written.');
  process.stdout.write(`${JSON.stringify({ kept: all.length, anchoredTwins: anchored.length, mergedTwins: merged, foods: out.length, bySource })}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
