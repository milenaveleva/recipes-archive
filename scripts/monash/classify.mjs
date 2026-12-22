#!/usr/bin/env node
/**
 * Classify the fetched Monash FODMAP pages for import.
 *
 *   node scripts/monash/classify.mjs
 *
 * Reads every scripts/data-raw/monash/raw/<id>.json and writes classes.json: per page
 * `{ id, title, class, lines, noGrams, meatLines, categories, imported, existing, reason }`
 * with `class` one of
 *   pescatarian    no meat or poultry (fish, seafood, eggs and dairy are fine)
 *   optional-meat  meat only as a swappable stock or fat, on an optional / garnish line, or
 *                  as an alternative to a first-named non-meat ingredient ("tofu (or chicken)")
 *   meat-main      meat or poultry is a main component (named in the title, or any other
 *                  meat line): not imported
 *   no-recipe      no ingredient lines or no method (an index or article page)
 * `noGrams` counts the ingredient lines the source gives no metric weight for; `imported`
 * says the id is already in the archive (source.mjs), `existing` names a hand-written recipe
 * citing the same page. Progress goes to stderr; stdout gets one summary JSON line.
 */
import { readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { idOf, sourceIdOf } from './source.mjs';
import { compileEngine } from '../lib/recipe-import.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'scripts/data-raw/monash');
const RECIPES = path.join(ROOT, 'src/content/recipes');
const log = (...a) => process.stderr.write(a.join(' ') + '\n');

/** A meat line the import can swap or drop: a stock / fat, or an optional / garnish line. */
const SWAPPABLE = /\b(stock|broth|bouillon|fat|lard|dripping|gelatine?)\b|\boptional\b|\bto serve\b|\bgarnish\b/i;

// The house rules' own meat lexicon (src/core/houseRules.ts `meatWord`), so a page is
// classed exactly as the import gate will judge its lines.
const engine = compileEngine('monash-classify');
const meatWord = (t) => engine.house.meatWord(t);
/** A line's first-named ingredient: parentheses and an "or …" alternative dropped. */
const firstNamed = (t) => t.replace(/\([^)]*\)?/g, ' ').replace(/\s(?:or|OR)\s[\s\S]*$/, ' ');

// Archive recipes already sourced from a page: this importer's own imports by id, and any
// other recipe citing the page.
const imported = new Set();
const cited = new Map();
for (const f of readdirSync(RECIPES).filter((x) => x.endsWith('.md'))) {
  const fm = /^---\n([\s\S]*?)\n---/.exec(readFileSync(path.join(RECIPES, f), 'utf8'));
  let data = null;
  try {
    data = fm ? parseYaml(fm[1]) : null;
  } catch {
    data = null;
  }
  const id = sourceIdOf(data);
  if (id) imported.add(id);
  const seg = /monashfodmap\.com\/recipe\/([^/?#]+)/.exec(data?.source?.url ?? '')?.[1];
  if (seg && !id) cited.set(idOf(seg), f.slice(0, -3));
}

const files = readdirSync(path.join(DATA, 'raw')).filter((f) => f.endsWith('.json')).sort();
log(`→ classifying ${files.length} page(s); ${imported.size} imported, ${cited.size} page(s) cited by other recipes`);
const out = files.map((f) => {
  const r = JSON.parse(readFileSync(path.join(DATA, 'raw', f), 'utf8'));
  const items = r.ingredients.flatMap((g) => g.items);
  const meatLines = items.filter((i) => meatWord(i.text)).map((i) => i.text);
  let cls;
  let reason = '';
  if (!items.length || !r.steps.length) {
    cls = 'no-recipe';
    reason = !items.length ? 'no ingredient lines' : 'no method';
  } else if (meatWord(r.title)) {
    cls = 'meat-main';
    reason = `title names ${meatWord(r.title)}`;
  } else if (meatLines.some((t) => !SWAPPABLE.test(t) && meatWord(firstNamed(t)))) {
    cls = 'meat-main';
    reason = `meat line: ${meatLines.find((t) => !SWAPPABLE.test(t) && meatWord(firstNamed(t)))}`;
  } else if (meatLines.length) {
    cls = 'optional-meat';
    reason = `swappable: ${meatLines.join(' | ')}`;
  } else cls = 'pescatarian';
  return {
    id: r.slug,
    title: r.title,
    class: cls,
    lines: items.length,
    noGrams: items.filter((i) => i.grams == null).length,
    meatLines,
    categories: r.categories,
    imported: imported.has(r.slug),
    existing: cited.get(r.slug) ?? null,
    reason,
  };
});
rmSync(engine.outDir, { recursive: true, force: true });
writeFileSync(path.join(DATA, 'classes.json'), JSON.stringify(out, null, 2) + '\n');
const counts = Object.fromEntries(['pescatarian', 'optional-meat', 'meat-main', 'no-recipe'].map((c) => [c, out.filter((x) => x.class === c).length]));
const importable = out.filter((x) => (x.class === 'pescatarian' || x.class === 'optional-meat') && !x.imported && !x.existing).length;
log(`done: ${JSON.stringify(counts)}, ${importable} importable → ${path.relative(ROOT, path.join(DATA, 'classes.json'))}`);
process.stdout.write(JSON.stringify({ ...counts, importable }) + '\n');
