#!/usr/bin/env node
/**
 * Set each frying bath's eaten share (`eatenFraction`) from the food fried in it, by Bognár
 * 2002's fat uptake per 100 g of raw food (`src/core/fryingOil.ts`). A bath is a fat line cooked
 * `fried` whose text says it is for (deep or shallow) frying and that weighs the whole pour; a
 * line that already weighs the eaten fat is left alone. Rewrites only the `eatenFraction:` line
 * of each bath ingredient block, in place; everything else in the file is kept byte for byte.
 *
 * Usage: node scripts/derive-frying-oil.mjs [--write]
 *   Without --write it prints the changes (TSV on stdout) and writes nothing.
 *   Then rescore-recipes.mjs.
 */
import { readFileSync, writeFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { parse as parseYaml } from 'yaml';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WRITE = process.argv.includes('--write');
const log = (...a) => process.stderr.write(a.join(' ') + '\n');

log('→ compiling src/core/fryingOil.ts to CommonJS…');
const outDir = mkdtempSync(join(tmpdir(), 'recipes-fry-'));
try {
  execFileSync(
    join(ROOT, 'node_modules/.bin/tsc'),
    ['src/core/fryingOil.ts', '--outDir', outDir, '--module', 'commonjs', '--target', 'es2022',
     '--moduleResolution', 'node', '--resolveJsonModule', '--esModuleInterop', '--skipLibCheck'],
    { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] },
  );
  const { fryingOilShares } = await import(pathToFileURL(join(outDir, 'core/fryingOil.js')).href);
  run(fryingOilShares);
} finally {
  rmSync(outDir, { recursive: true, force: true });
}

function run(fryingOilShares) {
  log('→ loading foods…');
  const foods = new Map(JSON.parse(readFileSync(join(ROOT, 'src/data/usda-foods.json'), 'utf8')).map((f) => [f.fdcId, f]));
  const dir = join(ROOT, 'src/content/recipes');
  const files = readdirSync(dir).filter((f) => f.endsWith('.md'));
  log(`→ deriving frying-bath shares over ${files.length} recipes${WRITE ? '' : ' (dry run)'}…`);
  let lines = 0;
  let recipes = 0;
  for (const file of files) {
    const path = join(dir, file);
    const text = readFileSync(path, 'utf8');
    const end = text.indexOf('\n---', 4);
    const data = parseYaml(text.slice(4, end));
    const ings = data.ingredients ?? [];
    const shares = fryingOilShares(ings, (id) => foods.get(id));
    const same = (s, i) => s == null || s === (ings[i].eatenFraction ?? 1);
    if (shares.every(same)) continue;
    // Ingredient blocks in file order; the i-th block is ingredient i.
    const blocks = text.slice(0, end).split(/\n(?=  - raw: )/);
    if (blocks.length - 1 !== ings.length) throw new Error(`${file}: ${blocks.length - 1} blocks for ${ings.length} ingredients`);
    let changed = false;
    shares.forEach((s, i) => {
      if (same(s, i)) return;
      const b = blocks[i + 1];
      // The whole bath eaten is the default (no field); a share sits before `cooking:`, as markdown.ts writes it.
      const next = s >= 1
        ? b.replace(/\n    eatenFraction: [^\n]*/, '')
        : /\n    eatenFraction: /.test(b)
          ? b.replace(/\n    eatenFraction: [^\n]*/, `\n    eatenFraction: ${s}`)
          : b.replace(/\n    cooking: /, `\n    eatenFraction: ${s}\n    cooking: `);
      if (next === b) return;
      blocks[i + 1] = next;
      changed = true;
      lines++;
      process.stdout.write([file.replace(/\.md$/, ''), ings[i].raw, ings[i].grams, ings[i].eatenFraction ?? '', s].join('\t') + '\n');
    });
    if (changed) {
      recipes++;
      if (WRITE) writeFileSync(path, blocks.join('\n') + text.slice(end));
    }
  }
  log(`✓ ${lines} frying-bath lines in ${recipes} recipes ${WRITE ? 'written' : 'would change'}`);
}
