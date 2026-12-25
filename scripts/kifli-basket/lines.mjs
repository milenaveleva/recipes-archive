#!/usr/bin/env node
/**
 * Prints one recipe's shopping lines for the kifli basket, scaled to a number of servings:
 *
 *   node scripts/kifli-basket/lines.mjs <recipe-slug> [servings]
 *
 * stdout: JSON { title, baseServings, servings, lines: [{ name, raw, needGrams, terms }] },
 * where needGrams is the line's stored grams (millilitres read as grams) × servings ÷ the
 * recipe's servings, and terms is the line's src/data/kifli-terms.json entry (Hungarian
 * product words) or null. Used by the /kifli-basket Claude Code skill.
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
const lines = (fm.ingredients ?? []).map((ing) => {
  const g = ing.grams ?? ing.milliliters ?? null;
  return {
    name: ing.item,
    raw: ing.raw,
    needGrams: g != null && g > 0 ? Math.round(g * factor * 10) / 10 : null,
    terms: ing.fdcId != null ? terms[String(ing.fdcId)] ?? null : null,
  };
});
console.error(`${fm.title}: ${lines.length} lines at ${servings} servings (recipe: ${baseServings})`);
process.stdout.write(JSON.stringify({ title: fm.title, baseServings, servings, lines }, null, 2) + '\n');
