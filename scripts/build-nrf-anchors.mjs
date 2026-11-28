#!/usr/bin/env node
/**
 * Report the per-100-kcal NRF9.3 distribution that the integer-score breakpoints in
 * src/core/balance.ts (SCORE_BREAKPOINTS) are read from.
 *
 * `--recipes` is the anchor source: the distribution of the stored per-recipe NRF values
 * (rescore first so they are current). The breakpoints are frozen at one such
 * distribution (BALANCE_ANCHORS); re-anchor only together with a change to the formula,
 * set the breakpoints to the printed p5…p98 and bump BALANCE_ANCHORS.
 *
 * Without the flag it reports the distribution across the shipped single foods
 * (src/data/usda-foods.json), scored with the real engine (src/core/balance.ts compiled
 * to CommonJS on demand). That is a reference only: single foods carry no preparation
 * context, so their total sugar stands in for free sugars.
 *
 * Prints percentiles to stderr; does NOT write any file.
 *
 * Usage: node scripts/build-nrf-anchors.mjs [--recipes]
 */
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const log = (...a) => process.stderr.write(a.join(' ') + '\n');
const read = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));

const KJ_PER_KCAL = 4.184;
const energyKcalOf = (n) =>
  Number.isFinite(n?.energyKcal) ? n.energyKcal
  : Number.isFinite(n?.energyKj) ? n.energyKj / KJ_PER_KCAL
  : null;

// `--recipes`: report the distribution of the stored per-recipe NRF values instead —
// the corpus the balance breakpoints are anchored to (rescore first so they're current).
if (process.argv.includes('--recipes')) {
  const { readdirSync } = await import('node:fs');
  const dir = join(ROOT, 'src/content/recipes');
  const vals = readdirSync(dir).filter((f) => f.endsWith('.md'))
    .map((f) => /^    nrf: (-?[0-9.]+)/m.exec(readFileSync(join(dir, f), 'utf8'))?.[1])
    .filter((v) => v != null).map(Number).sort((a, b) => a - b);
  const pct = (p) => vals[Math.min(vals.length - 1, Math.round((p / 100) * (vals.length - 1)))];
  log(`→ ${vals.length} recipes with an NRF value`);
  for (const p of [5, 15, 30, 45, 60, 75, 90, 95, 98]) log(`  p${p}: ${pct(p).toFixed(1)}`);
  process.exit(0);
}

// ---- compile the balance engine to CommonJS in a temp dir ----
log('→ compiling NRF9.3 engine (src/core/balance.ts) to CommonJS…');
const outDir = mkdtempSync(join(tmpdir(), 'recipes-nrf-'));
try {
  execFileSync(
    join(ROOT, 'node_modules/.bin/tsc'),
    ['src/core/balance.ts', '--rootDir', 'src', '--outDir', outDir, '--module', 'commonjs',
     '--target', 'es2022', '--moduleResolution', 'node', '--esModuleInterop', '--skipLibCheck'],
    { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] },
  );
  const { computeBalance } = await import(pathToFileURL(join(outDir, 'core/balance.js')).href);
  await anchors(computeBalance);
} finally {
  rmSync(outDir, { recursive: true, force: true });
}

async function anchors(computeBalance) {
  log('→ loading shipped food corpus (usda-foods.json)…');
  const foods = read('src/data/usda-foods.json');
  const values = [];
  for (const f of foods) {
    const n = f.n ?? {};
    const energyKcalPer100g = energyKcalOf(n);
    if (energyKcalPer100g == null) continue; // no energy basis → no per-100-kcal NRF
    const bal = computeBalance({
      energyKcalPer100g,
      protein_g: n.protein_g,
      fiber_g: n.fiber_g,
      vitA_ug: n.vitA_ug,
      vitC_mg: n.vitC_mg,
      vitE_mg: n.vitE_mg,
      calcium_mg: n.calcium_mg,
      iron_mg: n.iron_mg,
      potassium_mg: n.potassium_mg,
      magnesium_mg: n.magnesium_mg,
      satFat_g: n.satFat_g,
      freeSugar_g: n.sugar_g, // single foods carry no preparation context: their total sugar
      sodium_mg: n.sodium_mg,
    });
    if (bal) values.push(bal.nrf);
  }
  log(`  usda-foods.json: ${values.length} foods with an NRF value`);

  values.sort((a, b) => a - b);
  const pct = (p) => {
    const i = (values.length - 1) * p;
    const lo = Math.floor(i);
    const hi = Math.ceil(i);
    return values[lo] + (values[hi] - values[lo]) * (i - lo);
  };
  const r1 = (x) => Math.round(x * 10) / 10;

  log(`\n→ per-100-kcal NRF9.3 distribution (n=${values.length}):`);
  for (const p of [0.05, 0.1, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.7, 0.75, 0.8, 0.9, 0.95, 0.99]) {
    log(`  p${String(Math.round(p * 100)).padStart(2)} = ${r1(pct(p))}`);
  }
  const negShare = values.filter((v) => v < 0).length / values.length;
  log(`  share net-negative (→ score 1): ${(negShare * 100).toFixed(1)}%`);
}
