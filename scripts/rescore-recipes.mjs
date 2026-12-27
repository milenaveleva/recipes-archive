#!/usr/bin/env node
/**
 * Recompute the FULL precomputed nutrition block (perServing macros + all eight scores)
 * of every recipe from its stored ingredients and the bundled food data, using the
 * REAL compute engine (src/core, compiled to CommonJS on demand) via the shared
 * assembly in src/core/recipeScore.ts. The site is fully prerendered, so recipe scores
 * live in frontmatter and must be regenerated whenever the engine, the food data, or a
 * recipe's ingredients change — after which src/core/recipeScore.repro.test.ts verifies
 * every stored block still reproduces.
 *
 * The engine is compiled to a temp dir (removed on exit), so this always scores with the
 * exact TypeScript the site ships — no hand-maintained Node mirror to drift.
 *
 * Usage: node scripts/rescore-recipes.mjs
 */
import { readFileSync, writeFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { parse as parseYaml } from 'yaml';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const log = (...a) => process.stderr.write(a.join(' ') + '\n');
const read = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const FII_VERSION = read('src/data/fii-parameters.json').version;

// ---- compile the core to CommonJS in a temp dir ----
log('→ compiling compute engine (src/core) to CommonJS…');
const outDir = mkdtempSync(join(tmpdir(), 'recipes-core-'));
try {
  execFileSync(
    join(ROOT, 'node_modules/.bin/tsc'),
    ['src/core/recipeScore.ts', '--outDir', outDir, '--module', 'commonjs', '--target', 'es2022',
     '--moduleResolution', 'node', '--resolveJsonModule', '--esModuleInterop', '--skipLibCheck'],
    { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] },
  );
  const core = await import(pathToFileURL(join(outDir, 'core/recipeScore.js')).href);
  const { storedFodmap } = await import(pathToFileURL(join(outDir, 'core/fodmap.js')).href);
  await rescore({ ...core, storedFodmap });
} finally {
  rmSync(outDir, { recursive: true, force: true });
}

async function rescore({ scoreRecipe, storedScoringFields, dataSourcesFor, bioactiveTable, withNutriFoods, storedFodmap }) {
  log('→ loading food data…');
  const foods = read('src/data/usda-foods.json');
  const foodById = new Map(foods.map((f) => [f.fdcId, f]));
  const foodScoring = withNutriFoods(read('src/data/food-scoring.json'), read('src/data/nutriscore-foods.json'));
  const polyphenols = bioactiveTable(read('src/data/polyphenols.json'), read('src/data/beta-carotene.json'));
  const fodmapTable = read('src/data/fodmap.json');
  const ageTable = read('src/data/dietary-age.json');

  const dir = join(ROOT, 'src/content/recipes');
  let changed = 0;
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.md'))) {
    const path = join(dir, file);
    const text = readFileSync(path, 'utf8');
    const fm = /^---\n([\s\S]*?)\n---/.exec(text);
    if (!fm) continue;
    const data = parseYaml(fm[1]);
    if (!data?.nutrition) continue; // only recipes that carry a nutrition block

    // storedScoringFields carries each ingredient's `cooking` method, so the block is
    // scored on the cooked, as-eaten state (src/core/cooking.ts).
    const { macro, scores } = scoreRecipe(
      (data.ingredients ?? []).map(storedScoringFields),
      {
        servings: data.servings ?? 4,
        nutriCategory: data.nutriCategory,
        course: data.course,
        title: data.title,
      },
      foodById, foodScoring, polyphenols, fodmapTable, ageTable,
    );

    const sources = dataSourcesFor(scores, (data.ingredients ?? []).map(storedScoringFields), foodById);
    const block = serializeNutrition(macro, scores, data.nutrition.computedAt, sources, storedFodmap);
    const blockRe = /^nutrition:\n(?:  .*(?:\n|$))*/m;
    if (!blockRe.test(text)) { log(`  ${file}: ⚠ nutrition block not matched — skipped`); continue; }
    const updated = text.replace(blockRe, block);
    if (updated === text) { log(`  ${file}: unchanged`); continue; }
    writeFileSync(path, updated);
    changed++;
    log(`  ${file}: rescored (Nutri ${scores.nutriScore?.grade}, balance ${scores.balance?.score}, ` +
      `inflam ${scores.inflammation?.score}, UPF ${scores.processing?.ultraProcessedPct}%)`);
  }
  log(`✓ rescored ${changed} recipe(s)`);
}

/** Serialize the nutrition block to the committed YAML shape (2-space indent). */
function serializeNutrition(macro, scores, computedAt, sources, storedFodmap = null) {
  const L = ['nutrition:'];
  const kv = (indent, k, v) => L.push(`${' '.repeat(indent)}${k}: ${v}`);

  // perServing — only present macro fields, in the engine's field order.
  L.push('  perServing:');
  const ORDER = ['energyKcal', 'energyKj', 'protein_g', 'fat_g', 'satFat_g', 'carbs_g', 'fiber_g', 'sugar_g', 'sodium_mg', 'availableCarb_g'];
  for (const k of ORDER) if (macro.perServing[k] != null) kv(4, k, macro.perServing[k]);

  if (scores.glycemic) {
    L.push('  glycemic:');
    kv(4, 'gi', scores.glycemic.gi);
    kv(4, 'gl', scores.glycemic.gl);
    kv(4, 'giBand', scores.glycemic.giBand);
    kv(4, 'glBand', scores.glycemic.glBand);
    kv(4, 'gi_source', scores.glycemic.gi_source);
    kv(4, 'measuredGiPct', scores.glycemic.measuredGiPct);
  }
  if (scores.nutriScore) {
    const ns = scores.nutriScore;
    L.push('  nutriScore:');
    if (ns.grade != null) kv(4, 'grade', ns.grade);
    if (ns.points != null) kv(4, 'points', ns.points);
    if (ns.withheld) kv(4, 'withheld', true);
    kv(4, 'category', ns.category);
    kv(4, 'version', '"2023"');
    // The derived flags that shaped the grade (nutriscoreDish.ts), written only when set.
    for (const k of ['nnsPresent', 'isWater', 'isCheese', 'redMeat']) if (ns[k]) kv(4, k, true);
    if (ns.coverage != null) kv(4, 'coverage', ns.coverage);
  }
  if (scores.inflammation) {
    L.push('  inflammation:');
    kv(4, 'score', scores.inflammation.score);
    kv(4, 'band', scores.inflammation.band);
    kv(4, 'method', FII_VERSION);
    if (scores.inflammation.aromaticAdjustment != null) kv(4, 'aromaticAdjustment', scores.inflammation.aromaticAdjustment);
  }
  if (scores.dietaryAge) {
    L.push('  dietaryAge:');
    kv(4, 'rating', scores.dietaryAge.rating);
    kv(4, 'band', scores.dietaryAge.band);
    kv(4, 'cmlPer100kcal', scores.dietaryAge.cmlPer100kcal);
    kv(4, 'coverage', scores.dietaryAge.coverage);
    kv(4, 'estimatedShare', scores.dietaryAge.estimatedShare);
    kv(4, 'method', JSON.stringify(scores.dietaryAge.method));
  }
  if (scores.balance) {
    L.push('  balance:');
    kv(4, 'score', scores.balance.score);
    kv(4, 'band', scores.balance.band);
    kv(4, 'nrf', scores.balance.nrf);
    kv(4, 'nr', scores.balance.nr);
    kv(4, 'lim', scores.balance.lim);
    L.push('    penalties:');
    for (const [k, v] of Object.entries(scores.balance.penalties)) kv(6, k, v);
    kv(4, 'coverage', scores.balance.coverage);
    if (scores.balance.underReported) {
      L.push('    underReported:');
      for (const f of scores.balance.underReported) L.push(`      - ${f}`);
    }
    if (scores.balance.energySources.length) {
      L.push('    energySources:');
      for (const e of scores.balance.energySources) L.push(`      - name: ${JSON.stringify(e.name)}`, `        pct: ${e.pct}`);
    }
    kv(4, 'version', scores.balance.version);
    kv(4, 'anchors', scores.balance.anchors);
  }
  if (scores.micronutrients) {
    L.push('  micronutrients:');
    for (const [k, v] of Object.entries(scores.micronutrients)) kv(4, k, v);
  }
  if (scores.processing) {
    L.push('  processing:');
    kv(4, 'minimallyProcessedPct', scores.processing.minimallyProcessedPct);
    kv(4, 'ultraProcessedPct', scores.processing.ultraProcessedPct);
    kv(4, 'band', scores.processing.band);
    kv(4, 'containsUltraProcessed', scores.processing.containsUltraProcessed);
    if (scores.processing.ultraProcessedIngredients.length) {
      L.push('    ultraProcessedIngredients:');
      for (const n of scores.processing.ultraProcessedIngredients) L.push(`      - ${JSON.stringify(n)}`);
    }
    if (scores.processing.unclassified.length) {
      L.push('    unclassified:');
      for (const n of scores.processing.unclassified) L.push(`      - ${JSON.stringify(n)}`);
    }
    kv(4, 'method', 'NOVA (energy-weighted)');
  }
  if (scores.fodmap && storedFodmap) {
    const f = storedFodmap(scores.fodmap);
    L.push('  fodmap:');
    kv(4, 'rating', f.rating);
    kv(4, 'band', f.band);
    kv(4, 'lowFodmap', f.lowFodmap);
    kv(4, 'load', f.load);
    kv(4, 'estimatedShare', f.estimatedShare);
    L.push('    ratios:');
    for (const [k, v] of Object.entries(f.ratios)) kv(6, k, v);
    L.push('    perServing:');
    for (const [k, v] of Object.entries(f.perServing)) kv(6, k, v);
    kv(4, 'method', f.method);
  }
  kv(2, 'computedAt', `"${computedAt ?? new Date().toISOString().slice(0, 10)}"`);

  // dataSources — the shared recipeScore.dataSourcesFor (same list the /add island emits).
  // A credit holding ": " or " #" (a table's own wording, "Fonte: …") or a YAML indicator up front is
  // double-quoted so it stays a string.
  L.push('  dataSources:');
  for (const s of sources) L.push(`    - ${/: |\s#|^[-?:,[\]{}#&*!|>'"%@`]/.test(s) ? JSON.stringify(s) : s}`);

  return L.join('\n') + '\n';
}
