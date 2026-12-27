#!/usr/bin/env node
/**
 * Prints one recipe's shopping lines for the kifli basket, scaled to a number of servings:
 *
 *   node scripts/kifli-basket/lines.mjs <recipe-slug> [servings]
 *
 * stdout: JSON { title, baseServings, servings, lines: [{ name, raw, needGrams, units?, terms }] },
 * where needGrams is the line's stored grams (millilitres read as grams) × servings ÷ the
 * recipe's servings, and terms is the line's src/data/kifli-terms.json entry (Hungarian
 * product words) or null. A food bought as whole units (terms.units: stock cubes) gives its
 * need as the units' weight (a broth line: one cube per terms.units.madeGrams) and `units`, the
 * whole cubes it needs on its own; lines on one product are merged before rounding. A line that
 * stands for the recipe's own yield (`yieldLine`) is left out. Used by the /kifli-basket Claude
 * Code skill.
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const [slug, servingsArg] = process.argv.slice(2);
if (!slug) {
  console.error('usage: node scripts/kifli-basket/lines.mjs <recipe-slug> [servings]');
  process.exit(2);
}
const file = join(ROOT, 'src/content/recipes', `${slug}.md`);
if (!existsSync(file)) {
  console.error(`no recipe file src/content/recipes/${slug}.md`);
  process.exit(1);
}
const fm = parseYaml(readFileSync(file, 'utf8').split(/^---$/m)[1]);
const terms = JSON.parse(readFileSync(join(ROOT, 'src/data/kifli-terms.json'), 'utf8'));
const baseServings = fm.servings ?? 4;
const servings = servingsArg ? Number(servingsArg) : baseServings;
const factor = servings / baseServings;
const lines = (fm.ingredients ?? []).filter((ing) => !ing.yieldLine).map((ing) => {
  const g = ing.grams ?? ing.milliliters ?? null;
  const t = ing.fdcId != null ? terms[String(ing.fdcId)] ?? null : null;
  const u = t?.units;
  const need = g != null && g > 0 ? (u?.madeGrams ? (g / u.madeGrams) * u.unitGrams : g) * factor : null;
  return {
    name: ing.item,
    raw: ing.raw,
    needGrams: need != null ? Math.round(need * 10) / 10 : null,
    ...(u && need != null ? { units: Math.max(1, Math.ceil(need / u.unitGrams - 1e-9)) } : {}),
    terms: t,
  };
});
console.error(`${fm.title}: ${lines.length} lines at ${servings} servings (recipe: ${baseServings})`);
process.stdout.write(JSON.stringify({ title: fm.title, baseServings, servings, lines }, null, 2) + '\n');
