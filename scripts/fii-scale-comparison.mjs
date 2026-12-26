#!/usr/bin/env node
/**
 * Scale comparison of the inflammatory-potential score (src/core/fii.ts): re-scores every
 * recipe under three per-nutrient scales and reports how far their rankings and bands agree.
 * Report only: it never writes recipe files.
 *
 *   corpus — each protective nutrient scaled by the robust spread (IQR/1.349) of the per-food
 *            densities over the USDA-member bundled foods, each carrier component by its median
 *            density among the foods that carry it (ALA by its adequate-intake unit), and the
 *            raw score by the corpus spread of the raw score, with the dairy matrix deltas
 *            calibrated on that scale. Every one of these moves when the food database changes;
 *            kept here as the comparison baseline.
 *   A      — protective nutrients and carrier components scaled by Shivappa 2014 Table 2's
 *            global per-day SD ÷ its mean energy (2,056 kcal) × 100; the components the table
 *            lacks (carotenoids other than beta-carotene, olive tyrosols) keep the reference-value
 *            scale.
 *   B      — the shipped scale (fii-parameters.json): each daily reference value per 100 kcal
 *            of a 2,000 kcal diet, capped at `protectiveCap`, the raw score divided by `rawScale`.
 *
 * Each of A and B is calibrated by a raw-score constant chosen so the recipes' band
 * distribution matches the corpus scale's (three criteria are reported). The report covers
 * Kendall's τ-b between each pair, band-transition matrices, the largest movers, a sanity list
 * of known foods, and the sensitivity of B to its cap and calibration constant.
 *
 * Usage: node scripts/fii-scale-comparison.mjs [--json <file>]
 *   Progress goes to stderr; the Markdown report goes to stdout; --json writes the raw numbers.
 */
import { readFileSync, writeFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { parse as parseYaml } from 'yaml';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const log = (...a) => process.stderr.write(a.join(' ') + '\n');
const out = (s = '') => process.stdout.write(s + '\n');
const read = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const args = process.argv.slice(2);
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;

/** Shivappa 2014 Table 2: global daily mean and SD (11 populations), units/day. */
const SHIVAPPA_SD = {
  fiber: 4.9, // g
  vitC: 43.46, // mg
  vitE: 1.49, // mg
  magnesium: 139.4, // mg
  // n-3 fatty acids (g), applied to each omega-3 component
  epa_g: 1.06, dha_g: 1.06, ala_g: 1.06,
  flavan3ols_mg: 85.9, flavones_mg: 0.07, flavonols_mg: 6.79, flavanones_mg: 3.82, anthocyanidins_mg: 21.14,
};
const SHIVAPPA_ENERGY = 2056;

/** Known foods for the sanity ordering (description prefixes in usda-foods.json). */
const SANITY = [
  'Fish, salmon, Atlantic, farmed, raw', 'Fish, sardine, Atlantic, canned in oil', 'Fish, mackerel, Atlantic, raw',
  'Blueberries, raw', 'Strawberries, raw', 'Spinach, raw', 'Kale, raw', 'Broccoli, raw',
  'Lentils, raw', 'Chickpeas (garbanzo beans, bengal gram), mature seeds, raw', 'Beans, black, mature seeds, raw',
  'Nuts, walnuts, english', 'Seeds, flaxseed', 'Oats', 'Oil, olive, salad or cooking',
  'Orange juice, raw', 'Bananas, raw', 'Yogurt, whole milk, plain', 'Cheese, cheddar', 'Butter, plain, no added salt',
  'Bread, white, commercial', 'Honey', 'Syrups, maple', 'Sugars, granulated',
  'Croissant, ordinary', 'Crackers, cream', 'Puff pastry (with vegetable fat), raw', 'Cherry strudel', 'Fried shallots',
  'Satsuma-age', 'Candies, milk chocolate', 'Oil, coconut',
];

log('→ compiling compute engine (src/core) to CommonJS…');
const outDir = mkdtempSync(join(tmpdir(), 'recipes-core-'));
try {
  execFileSync(join(ROOT, 'node_modules/.bin/tsc'),
    ['src/core/recipeScore.ts', '--outDir', outDir, '--module', 'commonjs', '--target', 'es2022',
     '--moduleResolution', 'node', '--resolveJsonModule', '--esModuleInterop', '--skipLibCheck'],
    { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
  // require (not import) so the inflammation module's exports object can be wrapped to capture
  // each recipe's scored items.
  const require = createRequire(import.meta.url);
  const fii = require(join(outDir, 'core/fii.js'));
  const infl = require(join(outDir, 'core/inflammation.js'));
  const rs = require(join(outDir, 'core/recipeScore.js'));
  run(fii, infl, rs);
} finally {
  rmSync(outDir, { recursive: true, force: true });
}

function quantiles(values) {
  const xs = [...values].sort((a, b) => a - b);
  const n = xs.length;
  const q = (p) => { const i = (n - 1) * p; const lo = Math.floor(i); return xs[lo] + (xs[Math.ceil(i)] - xs[lo]) * (i - lo); };
  return { n, q };
}
function robustScale(vals) { const { q } = quantiles(vals); return (q(0.75) - q(0.25)) / 1.349; }

function kendallTauB(a, b) {
  let c = 0, d = 0, ta = 0, tb = 0;
  for (let i = 0; i < a.length; i++) {
    const ai = a[i], bi = b[i];
    for (let j = i + 1; j < a.length; j++) {
      const x = Math.sign(ai - a[j]);
      const y = Math.sign(bi - b[j]);
      if (x === 0 && y === 0) continue;
      if (x === 0) ta++;
      else if (y === 0) tb++;
      else if (x === y) c++;
      else d++;
    }
  }
  return (c - d) / Math.sqrt((c + d + ta) * (c + d + tb));
}

function run(fii, infl, rs) {
  const { PARAMS, pooledDensities, rawScore, scoreComposition, referenceFromParameters, ageAdjustment, upfAdjustment } = fii;
  const foods = read('src/data/usda-foods.json');
  const foodById = new Map(foods.map((f) => [f.fdcId, f]));
  const scoring = read('src/data/food-scoring.json');
  const poly = read('src/data/polyphenols.json');
  const fodmapTable = read('src/data/fodmap.json');

  // ---- capture each recipe's inflammation items (the exact ones the engine scores) ----
  log('→ assembling recipes through the real engine…');
  let captured = null;
  const origCompute = infl.computeInflammation;
  infl.computeInflammation = (items, aromatic) => { captured = { items, aromatic: aromatic ?? 0 }; return origCompute(items, aromatic); };
  const recipes = [];
  const dir = join(ROOT, 'src/content/recipes');
  const files = readdirSync(dir).filter((f) => f.endsWith('.md'));
  let done = 0;
  for (const file of files) {
    if (++done % 1000 === 0) log(`  ${done}/${files.length}`);
    const fm = /^---\n([\s\S]*?)\n---/.exec(readFileSync(join(dir, file), 'utf8'));
    const data = fm ? parseYaml(fm[1]) : null;
    if (!data?.nutrition) continue;
    const stored = data.nutrition.nutriScore ?? {};
    captured = null;
    rs.scoreRecipe((data.ingredients ?? []).map(rs.storedScoringFields), {
      servings: data.servings ?? 4, nutriCategory: stored.category ?? 'general', nnsPresent: stored.nnsPresent,
      isWater: stored.isWater, isCheese: stored.isCheese, redMeat: stored.redMeat, course: data.course,
    }, foodById, scoring, poly, fodmapTable);
    if (!captured) continue;
    recipes.push({ file, title: data.title ?? file, ...captured, stored: data.nutrition.inflammation?.score ?? null });
  }
  infl.computeInflammation = origCompute;
  log(`  ${recipes.length} recipes with an inflammation input`);

  // ---- the corpus scale, rebuilt from the food database ----
  log('→ corpus referent over the USDA-member foods…');
  const idMap = read('scripts/lib/tables/id-map.json');
  const usdaHomes = new Set(Object.entries(idMap).filter(([id, home]) => home != null && Number(id) < 9_000_000).map(([, home]) => home));
  const corpusFoods = foods.filter((f) => !f.source || f.src?.includes('US-FDC') || usdaHomes.has(f.fdcId) || (f.fdcId >= 9_000_000 && f.fdcId < 10_000_000));
  const corpusPooled = corpusFoods.map((f) => pooledDensities([{ grams: 100, nutrients: rs.nutrientsFor(f, poly), fdcId: f.fdcId }]));
  // The corpus scale ran with the z clamp on both sides and its own dairy calibration (each
  // class median at its target under that scale).
  const legacyParams = {
    ...PARAMS, protectiveCap: PARAMS.clampZ,
    matrixDeltas: { ...PARAMS.matrixDeltas, milk: { ...PARAMS.matrixDeltas.milk, delta: -1.0 }, cheese: { ...PARAMS.matrixDeltas.cheese, delta: -1.2 } },
  };
  const shipped = referenceFromParameters(PARAMS);
  const legacy = { protective: {}, carrier: {}, fiiRaw: { center: 0, scale: 1 } };
  for (const p of PARAMS.parameters) {
    if (p.scale === 'protective') {
      const vals = corpusPooled.map((d) => d?.densities.find((x) => x.key === p.key)).filter((d) => d?.present && d.density !== undefined).map((d) => d.density);
      legacy.protective[p.key] = { center: shipped.protective[p.key].center, scale: robustScale(vals) };
    } else if (p.scale === 'carrier') {
      for (const f of Object.keys(p.fields)) {
        if (f === 'ala_g') { legacy.carrier[f] = { unit: 0.0675 }; continue; } // IOM 2005 adequate intake, 1.35 g per 2,000 kcal
        const vals = corpusPooled.map((d) => d?.densities.find((x) => x.key === p.key)?.components?.[f]).filter((v) => v > 0);
        legacy.carrier[f] = { unit: quantiles(vals).q(0.5) };
      }
    }
  }
  legacy.fiiRaw.scale = robustScale(corpusPooled.map((d) => (d ? rawScore(d, legacy, legacyParams) : null)).filter(Boolean).map((r) => r.raw));
  log(`  ${corpusFoods.length} corpus foods; raw-score spread ${legacy.fiiRaw.scale.toFixed(4)}`);

  const optionA = (cap) => {
    const p = { ...PARAMS, protectiveCap: cap, rawScale: 1 };
    const r = referenceFromParameters(p);
    for (const k of Object.keys(r.protective)) if (SHIVAPPA_SD[k]) r.protective[k] = { ...r.protective[k], scale: (SHIVAPPA_SD[k] / SHIVAPPA_ENERGY) * 100 };
    for (const k of Object.keys(r.carrier)) if (SHIVAPPA_SD[k]) r.carrier[k] = { unit: (SHIVAPPA_SD[k] / SHIVAPPA_ENERGY) * 100 };
    return { ref: r, params: p };
  };
  const optionB = (cap) => { const p = { ...PARAMS, protectiveCap: cap, rawScale: 1 }; return { ref: referenceFromParameters(p), params: p }; };

  // ---- per-recipe unscaled terms: raw, quorum bound, and the additive adjustments ----
  const termsOf = ({ ref, params }) => recipes.map((r) => {
    const s = scoreComposition(r.items, ref, params);
    if (!s) return null;
    const adj = r.aromatic < 0 ? r.aromatic : 0;
    return {
      raw: s.raw, bound: 2 * Math.min(1, s.contributions.length / params.quorum),
      extra: s.matrixDelta + ageAdjustment(r.items, params) + upfAdjustment(r.items, params) + adj,
      contributions: s.contributions,
    };
  });
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const round1 = (x) => Math.round(x * 10) / 10;
  const finalScores = (terms, scale) => terms.map((t) => (t ? clamp(round1(clamp(t.raw / scale, -t.bound, t.bound) + t.extra), -2, 2) || 0 : null));
  const bandOf = (s) => (s <= PARAMS.bands.antiMax ? 0 : s <= PARAMS.bands.mildlyAntiMax ? 1 : s <= PARAMS.bands.neutralMax ? 2 : s <= PARAMS.bands.mildlyProMax ? 3 : 4);
  const BAND = ['anti', 'mildly anti', 'neutral', 'mildly pro', 'pro'];
  const shares = (sc) => { const c = [0, 0, 0, 0, 0]; let n = 0; for (const s of sc) if (s != null) { c[bandOf(s)]++; n++; } return c.map((x) => x / n); };

  log('→ scoring under the corpus scale…');
  const legacyTerms = termsOf({ ref: legacy, params: legacyParams });
  const current = finalScores(legacyTerms, legacy.fiiRaw.scale);
  const mismatch = recipes.filter((r, i) => r.stored != null && current[i] !== r.stored).length;
  log(`  corpus scale matches ${recipes.length - mismatch}/${recipes.length} stored scores`);
  const currentShares = shares(current);

  /** Calibrate the raw-score constant three ways against the corpus-scale scores. */
  const calibrate = (terms) => {
    const grid = []; for (let s = 0.1; s <= 3.0001; s += 0.005) grid.push(Math.round(s * 1000) / 1000);
    let best = { moves: Infinity }, bestShare = { d: Infinity };
    for (const s of grid) {
      const sc = finalScores(terms, s);
      let moves = 0; for (let i = 0; i < sc.length; i++) if (sc[i] != null && current[i] != null && bandOf(sc[i]) !== bandOf(current[i])) moves++;
      if (moves < best.moves) best = { scale: s, moves };
      const sh = shares(sc); const d = sh.reduce((a, x, k) => a + Math.abs(x - currentShares[k]), 0);
      if (d < bestShare.d) bestShare = { scale: s, d };
    }
    // Median absolute composition score matched.
    const medAbs = (xs) => quantiles(xs.filter((x) => x != null).map(Math.abs)).q(0.5);
    const target = medAbs(legacyTerms.map((t) => (t ? t.raw / legacy.fiiRaw.scale : null)));
    const rawMed = medAbs(terms.map((t) => (t ? t.raw : null)));
    return { minMoves: best, matchShares: bestShare, matchMedianAbs: { scale: Math.round((rawMed / target) * 1000) / 1000 } };
  };

  const evaluate = (name, opt, scale) => {
    const terms = termsOf(opt);
    const cal = calibrate(terms);
    const s = scale ?? cal.minMoves.scale;
    const scores = finalScores(terms, s);
    return { name, terms, cal, scale: s, scores };
  };

  log('→ option B under alternative caps…');
  const caps = [1, 2, 3, 5];
  const bByCap = caps.map((c) => evaluate(`B cap ${c}`, optionB(c)));
  log('→ option A…');
  const aShipCap = PARAMS.protectiveCap;
  const A = evaluate(`A cap ${aShipCap}`, optionA(aShipCap));
  const Bship = evaluate('B (shipped)', optionB(PARAMS.protectiveCap), PARAMS.rawScale);

  const idxAll = (x, y) => x.map((_, i) => i).filter((i) => x[i] != null && y[i] != null);
  const tau = (x, y) => { const ix = idxAll(x, y); return kendallTauB(ix.map((i) => x[i]), ix.map((i) => y[i])); };
  const moves = (x, y) => idxAll(x, y).filter((i) => bandOf(x[i]) !== bandOf(y[i])).length;
  const matrix = (x, y) => { const m = BAND.map(() => [0, 0, 0, 0, 0]); for (const i of idxAll(x, y)) m[bandOf(x[i])][bandOf(y[i])]++; return m; };

  // ---- food sanity list ----
  const foodScore = (f, ref, params, scale) => {
    const t = scoreComposition([{ grams: 100, nutrients: rs.nutrientsFor(f, poly), fdcId: f.fdcId }], ref, params);
    if (!t) return null;
    const bound = 2 * Math.min(1, t.contributions.length / params.quorum);
    return clamp(round1(clamp(t.raw / scale, -bound, bound) + t.matrixDelta), -2, 2);
  };
  const sanityFoods = SANITY.map((d) => ({ d, f: foods.find((x) => x.description.startsWith(d)) }));
  const optA = optionA(aShipCap), optB = optionB(PARAMS.protectiveCap);
  const sanity = sanityFoods.filter((x) => x.f).map(({ d, f }) => ({
    food: f.description,
    current: foodScore(f, legacy, legacyParams, legacy.fiiRaw.scale),
    A: foodScore(f, optA.ref, optA.params, A.scale),
    B: foodScore(f, optB.ref, optB.params, Bship.scale),
  }));
  const missingSanity = sanityFoods.filter((x) => !x.f).map((x) => x.d);

  // ---- report ----
  out('# Inflammation scale comparison');
  out();
  const storedIsB = recipes.filter((r, i) => r.stored != null && Bship.scores[i] === r.stored).length;
  out(`${recipes.length} recipes; stored scores equal to the corpus scale ${recipes.length - mismatch}, to the shipped scale B ${storedIsB} (${corpusFoods.length} corpus foods, raw-score spread ${legacy.fiiRaw.scale.toFixed(4)}).`);
  out();
  out('## Calibration constant (raw-score divisor)');
  out();
  out('| Scale | Minimise band changes vs corpus | Match band shares | Match median |score| | Used |');
  out('|---|---|---|---|---|');
  for (const e of [...bByCap, A, Bship]) out(`| ${e.name} | ${e.cal.minMoves.scale} (${e.cal.minMoves.moves} moves) | ${e.cal.matchShares.scale} | ${e.cal.matchMedianAbs.scale} | ${e.scale} |`);
  out();
  out('## Cap sensitivity (option B, each at its own band-preserving constant)');
  out();
  out('| Cap | Constant | τ-b vs corpus | Recipes changing band | τ-b vs shipped B |');
  out('|---|---|---|---|---|');
  for (const e of bByCap) out(`| ${e.name} | ${e.scale} | ${tau(current, e.scores).toFixed(3)} | ${moves(current, e.scores)} | ${tau(Bship.scores, e.scores).toFixed(3)} |`);
  out();
  out('## Calibration-constant sensitivity (shipped cap)');
  out();
  out('| Constant | Recipes changing band vs shipped B | Anti | Mildly anti | Neutral | Mildly pro | Pro |');
  out('|---|---|---|---|---|---|---|');
  for (const f of [0.8, 0.9, 1, 1.1, 1.25]) {
    const s = Math.round(Bship.scale * f * 1000) / 1000;
    const sc = finalScores(Bship.terms, s);
    out(`| ${s} (×${f}) | ${moves(Bship.scores, sc)} | ${shares(sc).map((x) => `${(100 * x).toFixed(1)} %`).join(' | ')} |`);
  }
  out(`| corpus scale | — | ${currentShares.map((x) => `${(100 * x).toFixed(1)} %`).join(' | ')} |`);
  out();
  out('## Rank agreement');
  out();
  out('| Pair | Kendall τ-b | Recipes changing band |');
  out('|---|---|---|');
  out(`| corpus vs B | ${tau(current, Bship.scores).toFixed(3)} | ${moves(current, Bship.scores)} |`);
  out(`| corpus vs A | ${tau(current, A.scores).toFixed(3)} | ${moves(current, A.scores)} |`);
  out(`| A vs B | ${tau(A.scores, Bship.scores).toFixed(3)} | ${moves(A.scores, Bship.scores)} |`);
  out();
  for (const [name, y] of [['corpus → B', Bship.scores], ['corpus → A', A.scores]]) {
    out(`### Band transitions, ${name} (rows corpus, columns ${name.slice(-1)})`);
    out();
    out(`| | ${BAND.join(' | ')} |`);
    out('|---|---|---|---|---|---|');
    matrix(current, y).forEach((row, k) => out(`| ${BAND[k]} | ${row.join(' | ')} |`));
    out();
  }
  out('## Largest movers under B');
  out();
  out('| Recipe | Corpus | B | Main driver (push corpus → B) |');
  out('|---|---|---|---|');
  const movers = recipes.map((r, i) => ({ r, i, d: Bship.scores[i] != null && current[i] != null ? Bship.scores[i] - current[i] : 0 }))
    .sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, 20);
  for (const { r, i } of movers) {
    const a = Object.fromEntries((legacyTerms[i]?.contributions ?? []).map((c) => [c.key, c.push / legacy.fiiRaw.scale]));
    const b = Object.fromEntries((Bship.terms[i]?.contributions ?? []).map((c) => [c.key, c.push / Bship.scale]));
    // Pushes are per weight; scale each by its share of the weighted mean.
    const wsum = (cs) => cs.reduce((s, c) => s + c.weight, 0) || 1;
    const wa = wsum(legacyTerms[i]?.contributions ?? []), wb = wsum(Bship.terms[i]?.contributions ?? []);
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
    const diff = keys.map((k) => ({ k, a: (a[k] ?? 0) / wa, b: (b[k] ?? 0) / wb })).sort((x, y) => Math.abs(y.b - y.a) - Math.abs(x.b - x.a));
    const why = diff.slice(0, 2).map((x) => `${x.k} ${x.a.toFixed(2)} → ${x.b.toFixed(2)}`).join('; ');
    out(`| ${r.title.replace(/\|/g, '/')} | ${current[i]} | ${Bship.scores[i]} | ${why} |`);
  }
  out();
  out('## Sanity list (single foods, 100 g, composition + matrix)');
  out();
  out('| Food | Corpus | A | B |');
  out('|---|---|---|---|');
  for (const s of [...sanity].sort((x, y) => (x.B ?? 9) - (y.B ?? 9))) out(`| ${s.food} | ${s.current} | ${s.A} | ${s.B} |`);
  if (missingSanity.length) { out(); out(`Not in the database: ${missingSanity.join('; ')}.`); }
  if (jsonOut) {
    writeFileSync(jsonOut, JSON.stringify({ legacy, shipped: referenceFromParameters(PARAMS), A: optA.ref, Ascale: A.scale, Bscale: Bship.scale,
      recipes: recipes.map((r, i) => ({ file: r.file, stored: r.stored, current: current[i], A: A.scores[i], B: Bship.scores[i] })), sanity }, null, 1));
    log(`✓ wrote ${jsonOut}`);
  }
  log('✓ done');
}
