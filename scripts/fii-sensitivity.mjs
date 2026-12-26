#!/usr/bin/env node
/**
 * Sensitivity analysis of the inflammatory-potential score (src/core/fii.ts): re-scores every
 * recipe and the evidence-ordered food pairs under alternative calibration choices and
 * reports, per variant, Kendall's τ-b of the recipe ranking against the shipped parameters,
 * the share of recipes whose band changes, and how many evidence-ordered food pairs keep
 * their order. A ranking that holds across the variants is not an artefact of one hand-set
 * choice (the validation plan of reports/Recipe inflammation score methods.md).
 *
 * Variants: equal weights (the eADI-17 precedent, Kałuża 2025); weights proportional to the
 * DII overall effect scores (Shivappa 2014) where the DII has the parameter; the blended-fruit
 * free-sugar fraction at 0 (WHO as operationalised by Wanselius 2019) and 1 (UK SACN); the
 * limit cap at 3 and 5 (shipped: 10, the physical bound of an all-sugar or all-fat food); the
 * protective cap at 2 and 5; the dairy saturated-fat discount at 0 and 0.5; the saturated-fat
 * weight at 0.75; the beta-carotene component weight at 0 and 0.5; the calibration constant
 * `rawScale` at ×0.9 and ×1.1. Every variant keeps the fixed referent
 * (reference values and calibration constant from fii-parameters.json), so none reads the
 * food database.
 *
 * The aromatic term is left out (it is identical across variants). A second table shows the share of recipes in each band, on those composition scores,
 * under alternative band edges.
 * Report only: it never writes files.
 *
 * Usage: node scripts/fii-sensitivity.mjs
 *   Progress goes to stderr; the table goes to stdout.
 */
import { readFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { parse as parseYaml } from 'yaml';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const log = (...a) => process.stderr.write(a.join(' ') + '\n');
const read = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));

/** Evidence-ordered pairs (more anti first), mirrored from src/core/fii.test.ts. */
const PAIRS = [
  ['Fish, salmon, Atlantic, farmed, raw', 'Butter, plain, no added salt'],
  ['Oil, olive, salad or cooking', 'Butter, plain, no added salt'],
  ['Blueberries, raw', 'Bananas, raw'],
  ['Bananas, raw', 'Honey'],
  ['Dates, medjool', 'Sugars, granulated'],
  ['Orange juice, raw', 'Sugars, granulated'],
  ['Yogurt, whole milk, plain', 'Butter, plain, no added salt'],
  ['Spinach, raw', 'Bread, white, commercial'],
  ['Nuts, almonds', 'Sugars, granulated'],
];

log('→ compiling compute engine (src/core) to CommonJS…');
const outDir = mkdtempSync(join(tmpdir(), 'recipes-core-'));
try {
  execFileSync(join(ROOT, 'node_modules/.bin/tsc'),
    ['src/core/recipeScore.ts', '--outDir', outDir, '--module', 'commonjs', '--target', 'es2022',
     '--moduleResolution', 'node', '--resolveJsonModule', '--esModuleInterop', '--skipLibCheck'],
    { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
  const fii = await import(pathToFileURL(join(outDir, 'core/fii.js')).href);
  const rs = await import(pathToFileURL(join(outDir, 'core/recipeScore.js')).href);
  run(fii, rs);
} finally {
  rmSync(outDir, { recursive: true, force: true });
}

function kendallTauB(a, b) {
  let c = 0, d = 0, ta = 0, tb = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = i + 1; j < a.length; j++) {
      const x = Math.sign(a[i] - a[j]);
      const y = Math.sign(b[i] - b[j]);
      if (x === 0 && y === 0) continue;
      if (x === 0) ta++;
      else if (y === 0) tb++;
      else if (x === y) c++;
      else d++;
    }
  }
  return (c - d) / Math.sqrt((c + d + ta) * (c + d + tb));
}

function run(fii, rs) {
  const { PARAMS, scoreComposition, referenceFromParameters } = fii;
  const foods = read('src/data/usda-foods.json');
  const foodById = new Map(foods.map((f) => [f.fdcId, f]));
  const scoring = read('src/data/food-scoring.json');
  const poly = rs.bioactiveTable(read('src/data/polyphenols.json'), read('src/data/beta-carotene.json'));

  log('→ assembling recipes…');
  const recipes = [];
  const dir = join(ROOT, 'src/content/recipes');
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.md'))) {
    const fm = /^---\n([\s\S]*?)\n---/.exec(readFileSync(join(dir, file), 'utf8'));
    const data = fm ? parseYaml(fm[1]) : null;
    if (!data?.ingredients?.length) continue;
    const items = data.ingredients.map(rs.storedScoringFields)
      .filter((i) => !i.excludeFromNutrition && i.grams > 0 && i.fdcId != null)
      .map((i) => rs.toScored(i, foodById, scoring, poly))
      .filter((s) => s.grams > 0 && s.nutrients)
      .map((s) => ({ grams: s.grams, nutrients: s.nutrients, fdcId: s.fdcId, prep: s.prep }));
    if (items.length) recipes.push({ file, items });
  }
  const byDesc = (d) => {
    const f = foods.find((x) => x.description.startsWith(d));
    if (!f) throw new Error(`no food ${d}`);
    return f;
  };
  log(`  ${recipes.length} recipes`);

  const withParams = (patch) => ({ ...PARAMS, ...patch, parameters: (patch.parameters ?? PARAMS.parameters) });
  const reweight = (fn) => PARAMS.parameters.map((p) => ({ ...p, weight: fn(p) }));
  const refield = (key, field, w) => PARAMS.parameters.map((p) => (p.key === key ? { ...p, fields: { ...p.fields, [field]: w } } : p));
  const dairy = (d) => Object.fromEntries(Object.entries(PARAMS.dairyMatrix).map(([k, v]) => [k, { ...v, sfaDiscount: d }]));
  const variants = [
    ['shipped', PARAMS],
    ['equal weights', withParams({ parameters: reweight(() => 1) })],
    ['DII-proportional weights', withParams({ parameters: reweight((p) => (p.dii != null ? Math.abs(p.dii) / 0.663 : p.weight)) })],
    ['blended fruit free sugar 0 (WHO)', withParams({ pureeFreeSugarFraction: 0 })],
    ['blended fruit free sugar 1 (UK)', withParams({ pureeFreeSugarFraction: 1 })],
    ['limit cap at 3', withParams({ limitCap: 3 })],
    ['limit cap at 5', withParams({ limitCap: 5 })],
    ['protective cap at 2', withParams({ protectiveCap: 2 })],
    ['protective cap at 5', withParams({ protectiveCap: 5 })],
    ['dairy discount 0', withParams({ dairyMatrix: dairy(0) })],
    ['dairy discount 0.5', withParams({ dairyMatrix: dairy(0.5) })],
    ['saturated-fat weight 0.75', withParams({ parameters: reweight((p) => (p.key === 'saturatedFat' ? 0.75 : p.weight)) })],
    ['beta-carotene weight 0', withParams({ parameters: refield('carotenoids', 'betaCarotene_ug', 0) })],
    ['beta-carotene weight 0.5', withParams({ parameters: refield('carotenoids', 'betaCarotene_ug', 0.5) })],
    ['rawScale ×0.9', withParams({ rawScale: PARAMS.rawScale * 0.9 })],
    ['rawScale ×1.1', withParams({ rawScale: PARAMS.rawScale * 1.1 })],
  ];

  const scoresFor = (params) => {
    const ref = referenceFromParameters(params);
    const recipe = recipes.map((r) => scoreComposition(r.items, ref, params)?.tag ?? null);
    const pairs = PAIRS.filter(([a, b]) => {
      const fa = byDesc(a), fb = byDesc(b);
      const ta = scoreComposition([{ grams: 100, nutrients: rs.nutrientsFor(fa, poly), fdcId: fa.fdcId }], ref, params)?.tag;
      const tb = scoreComposition([{ grams: 100, nutrients: rs.nutrientsFor(fb, poly), fdcId: fb.fdcId }], ref, params)?.tag;
      return ta < tb;
    }).length;
    return { recipe, pairs };
  };
  const bandOf = (s) => (s <= PARAMS.bands.antiMax ? 0 : s <= PARAMS.bands.mildlyAntiMax ? 1 : s <= PARAMS.bands.neutralMax ? 2 : s <= PARAMS.bands.mildlyProMax ? 3 : 4);

  log('→ scoring variants…');
  const baseline = scoresFor(PARAMS);
  const rows = [];
  for (const [name, params] of variants) {
    log(`  ${name}`);
    const v = name === 'shipped' ? baseline : scoresFor(params);
    const idx = v.recipe.map((s, i) => i).filter((i) => v.recipe[i] != null && baseline.recipe[i] != null);
    const tau = kendallTauB(idx.map((i) => baseline.recipe[i]), idx.map((i) => v.recipe[i]));
    const moved = idx.filter((i) => bandOf(v.recipe[i]) !== bandOf(baseline.recipe[i])).length;
    const median = [...idx.map((i) => v.recipe[i])].sort((a, b) => a - b)[idx.length >> 1];
    rows.push({ name, tau, moved: moved / idx.length, pairs: v.pairs, median });
  }
  process.stdout.write('| Variant | Kendall τ-b vs shipped | Recipes changing band | Evidence pairs in order | Median recipe score |\n|---|---|---|---|---|\n');
  for (const r of rows) {
    process.stdout.write(`| ${r.name} | ${r.tau.toFixed(3)} | ${(r.moved * 100).toFixed(1)} % | ${r.pairs}/${PAIRS.length} | ${r.median.toFixed(1)} |\n`);
  }
  // Band shares of the shipped composition scores (before the aromatic term) under
  // alternative band edges (the edges are a judgment).
  const shipped = baseline.recipe.filter((x) => x != null);
  const edgeSets = [['±0.2 / ±0.8', 0.2, 0.8], ['±0.3 / ±1 (shipped edges)', 0.3, 1], ['±0.4 / ±1.2', 0.4, 1.2], ['±0.5 / ±1.5', 0.5, 1.5]];
  process.stdout.write('\n| Band edges (neutral / mildly), composition scores | Anti | Mildly anti | Neutral | Mildly pro | Pro |\n|---|---|---|---|---|---|\n');
  for (const [name, n, m] of edgeSets) {
    const c = [0, 0, 0, 0, 0];
    for (const s of shipped) c[s <= -m ? 0 : s <= -n ? 1 : s <= n ? 2 : s <= m ? 3 : 4]++;
    process.stdout.write(`| ${name} | ${c.map((x) => `${((100 * x) / shipped.length).toFixed(0)} %`).join(' | ')} |\n`);
  }
  log('✓ done');
}
