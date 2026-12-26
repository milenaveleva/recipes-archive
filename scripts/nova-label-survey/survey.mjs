#!/usr/bin/env node
/**
 * NOVA label survey: for each product query, the share of USDA FoodData Central Branded
 * labels whose ingredient list carries a NOVA-4 marker — a substance of no or rare culinary
 * use or a cosmetic additive (Monteiro 2019), read as discriminative ingredients (Grilo
 * 2025). Phrases that name a preservative's job ("to protect flavor", "preserve color")
 * are removed first, since an additive that only preserves does not make a food
 * ultra-processed. The shares are the evidence the reviewed groups in
 * src/data/food-nova-overrides.json cite for generic retail products: a majority (> 50 %)
 * of labels with a marker puts the product in NOVA 4, otherwise the lower group its plain
 * recipe has; under 10 matching labels the definition papers' example decides.
 *
 * Input: the Branded index (one JSON line per product: d description, i ingredients),
 * written by `node scripts/build-branded-foods.mjs --index <bulk Branded JSON>` to
 * scripts/data-raw/fdc/branded-index.jsonl.
 *
 * Usage: node scripts/nova-label-survey/survey.mjs [--index <path>] [queries.mjs ...]
 *   With no query files, runs every queries-*.mjs beside this script. V=1 prints sample
 *   labels with and without a marker. Results go to stdout, progress to stderr.
 */
import { createReadStream, readdirSync, existsSync } from 'node:fs';
import readline from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const log = (...a) => process.stderr.write(a.join(' ') + '\n');
const args = process.argv.slice(2);
const at = args.indexOf('--index');
const INDEX = at >= 0 ? resolve(args.splice(at, 2)[1]) : join(HERE, '..', 'data-raw', 'fdc', 'branded-index.jsonl');
if (!existsSync(INDEX)) {
  log(`✗ Branded index not found: ${INDEX} (build it with scripts/build-branded-foods.mjs --index)`);
  process.exit(1);
}
const files = args.length ? args.map((a) => resolve(a)) : readdirSync(HERE).filter((f) => /^queries-.*\.mjs$/.test(f)).sort().map((f) => join(HERE, f));
/** Every query: { key, re (description), not?, ing? (ingredients must match), notIng?, pectin? }. */
const Q = [];
for (const f of files) Q.push(...(await import(pathToFileURL(f).href)).default);
log(`→ ${Q.length} queries from ${files.length} file(s) over ${INDEX}`);

const MARKERS = [
  ['flavour', /\b(?:natural|artificial|organic)?\s*flavou?r(?:s|ing|ings)?\b|\bvanillin\b|\bflavou?red\b/i],
  ['enhancer', /\bmonosodium glutamate\b|\bmsg\b|\bdisodium (?:inosinate|guanylate)|ribonucleotide|\byeast extract|autoly[sz]ed yeast|hydroly[sz]ed/i],
  ['colour', /\bcolou?r(?:s|ing)?\b|caramel colou?r|\bannatto\b/i],
  ['emulsifier', /emulsifier|lecithin|mono-? ?(?:and|&) ?di-? ?glycerides|monoglyceride|polysorbate|\bdatem\b|stearoyl lactylate|polyglycerol|pgpr|sucrose esters/i],
  ['thickener', /\b(?:xanthan|guar|gellan|locust bean|carob bean|tara|acacia|arabic|cellulose|konjac) gum\b|\bgum (?:arabic|acacia)\b|carrageenan|cellulose gum|carboxymethyl|methylcellulose|hydroxypropyl|modified (?:food |corn |maize |tapioca |potato |wheat )?starch|food starch[- ]+modified|sodium alginate|\balginate\b|thickener|stabili[sz]er|polydextrose/i],
  ['sweetener', /sucralose|aspartame|acesulfame|saccharin|stevia|steviol|rebaudioside|erythritol|xylitol|sorbitol|maltitol|monk fruit|allulose/i],
  ['sugars', /maltodextrin|dextrose|glucose syrup|corn syrup|high fructose|invert sugar|\bfructose\b|glucose-fructose|corn syrup solids|fruit juice concentrate/i],
  ['isolate', /protein isolate|soy protein|whey protein|milk protein|caseinate|wheat gluten|pea protein|protein concentrate|hydrogenated|interesterified/i],
  ['pectin', /\bpectin\b/i],
];
const PRESERVING_PHRASE =
  /\b(?:to\s+)?(?:help\s+)?(?:protect|preserve|maintain|retain|promote|keep|enhance|improve)s?\s+(?:the\s+)?(?:freshness(?:\s+(?:and|&)\s+)?)?(?:colou?r|flavou?r)(?:\s+(?:and|&)\s+(?:colou?r|flavou?r|freshness))?/gi;

const rl = readline.createInterface({ input: createReadStream(INDEX) });
const res = new Map(Q.map((q) => [q.key, { n: 0, m: 0, by: {}, clean: [], dirty: [] }]));
let lines = 0;
for await (const line of rl) {
  if (++lines % 50000 === 0) log(`  … ${lines} labels read`);
  const j = JSON.parse(line);
  const d = j.d || '';
  const ing = (j.i || '').replace(PRESERVING_PHRASE, ' ').replace(/\bflavou?r\s+protect\w*/gi, ' ');
  if (!ing) continue;
  for (const q of Q) {
    if (!q.re.test(d) || (q.not && q.not.test(d)) || (q.ing && !q.ing.test(ing)) || (q.notIng && q.notIng.test(ing))) continue;
    const r = res.get(q.key);
    r.n++;
    const hits = MARKERS.filter(([k]) => k !== 'pectin' || q.pectin).filter(([, re]) => re.test(ing)).map(([k]) => k);
    if (hits.length) {
      r.m++;
      for (const h of hits) r.by[h] = (r.by[h] || 0) + 1;
      if (r.dirty.length < 3) r.dirty.push(`${d.slice(0, 50)} :: ${ing.slice(0, 160)}`);
    } else if (r.clean.length < 3) r.clean.push(`${d.slice(0, 50)} :: ${ing.slice(0, 160)}`);
  }
}
log(`✓ ${lines} labels read`);
for (const q of Q) {
  const r = res.get(q.key);
  console.log(`## ${q.key}: n=${r.n} upf=${r.n ? ((100 * r.m) / r.n).toFixed(0) : '-'}% ${JSON.stringify(r.by)}`);
  if (process.env.V) {
    for (const x of r.clean) console.log('   clean: ' + x);
    for (const x of r.dirty) console.log('   upf:   ' + x);
  }
}
