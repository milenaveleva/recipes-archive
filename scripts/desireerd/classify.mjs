#!/usr/bin/env node
/**
 * Classify the fetched Desiree Nielsen RD posts for import.
 *
 *   node scripts/desireerd/classify.mjs
 *
 * Reads every scripts/data-raw/desireerd/raw/<slug>.json and writes classes.json: one entry per
 * recipe card (`id` = source.mjs `cardId`), plus one `no-recipe` entry per post without a card,
 * `{ id, title, class, lines, meatLines, via, roundup, imported, existing, reason }` with `class`
 *   pescatarian    no meat or poultry (fish, seafood, eggs and dairy are fine)
 *   optional-meat  meat only as a swappable stock or fat, on an optional / garnish line, or as
 *                  an alternative to a first-named non-meat ingredient
 *   meat-main      meat or poultry is a main component (named in the title, or any other meat
 *                  line): not imported
 *   no-recipe      no card, or a card with no ingredient lines or no method (an article or a
 *                  roundup's own page)
 * Her recipes are plant-based, so a meat word is usually a plant analogue ("tempeh bacon",
 * "Beyond Meat", "vegan buffalo chicken dip"); those lines are read with the analogue words
 * removed. `imported` says the id is already in the archive (source.mjs), `existing` names a
 * hand-written recipe citing the same post. Progress goes to stderr; stdout gets one summary
 * JSON line.
 */
import { readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { cardId, sourceIdOf } from './source.mjs';
import { compileEngine } from '../lib/recipe-import.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'scripts/data-raw/desireerd');
const RECIPES = path.join(ROOT, 'src/content/recipes');
const log = (...a) => process.stderr.write(a.join(' ') + '\n');

/** A meat line the import can swap or drop: a stock / fat, or an optional / garnish line. */
const SWAPPABLE = /\b(stock|broth|bouillon|fat|lard|dripping|gelatine?)\b|\boptional\b|\bto serve\b|\bgarnish\b/i;
/** Plant analogues named after meat: the meat word is read as part of the analogue. */
const ANALOGUE = /\b(vegan|plant[- ]based|tempeh|tofu|mushroom|coconut|carrot|beyond|impossible|veggie|meatless|chick'n|no[- ]chicken|not[- ]chicken)\s+(?:\w+\s+){0,2}(bacon|chicken|beef|meat|sausage|burger|chorizo|pepperoni|jerky|ground round)\b|\bbeyond meat\b|\bveggie ground round\b|\bbouillon\b/gi;

const engine = compileEngine('desireerd-classify');
const meatWord = (t) => engine.house.meatWord(String(t ?? '').replace(ANALOGUE, ' '));
const firstNamed = (t) => t.replace(/\([^)]*\)?/g, ' ').replace(/\s(?:or|OR)\s[\s\S]*$/, ' ');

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
  const slug = /desireerd\.com\/([a-z0-9-]+)/.exec(data?.source?.url ?? '')?.[1];
  if (slug && !id) cited.set(slug, f.slice(0, -3));
}

const files = readdirSync(path.join(DATA, 'raw')).filter((f) => f.endsWith('.json')).sort();
log(`→ classifying ${files.length} post(s); ${imported.size} imported, ${cited.size} post(s) cited by other recipes`);
const out = [];
for (const f of files) {
  const r = JSON.parse(readFileSync(path.join(DATA, 'raw', f), 'utf8'));
  const base = { via: r.via, roundup: !!r.roundup, existing: cited.get(r.slug) ?? null };
  if (!r.recipes.length) {
    out.push({ id: r.slug, title: r.postTitle, class: 'no-recipe', lines: 0, meatLines: [], ...base, imported: false, reason: /\brecipes\b/i.test(r.postTitle ?? '') ? `roundup, ${r.links?.length ?? 0} link(s)` : 'article, no recipe card' });
    continue;
  }
  r.recipes.forEach((c, i) => {
    const id = cardId(r.slug, i);
    const items = c.ingredients.flatMap((g) => g.items);
    const steps = c.steps.flatMap((g) => g.items);
    const meatLines = items.filter((it) => meatWord(it.text)).map((it) => it.text);
    let cls;
    let reason = '';
    if (!items.length || !steps.length) {
      cls = 'no-recipe';
      reason = !items.length ? 'no ingredient lines' : 'no method';
    } else if (meatWord(c.name)) {
      cls = 'meat-main';
      reason = `title names ${meatWord(c.name)}`;
    } else if (meatLines.some((t) => !SWAPPABLE.test(t) && meatWord(firstNamed(t)))) {
      cls = 'meat-main';
      reason = `meat line: ${meatLines.find((t) => !SWAPPABLE.test(t) && meatWord(firstNamed(t)))}`;
    } else if (meatLines.length) {
      cls = 'optional-meat';
      reason = `swappable: ${meatLines.join(' | ')}`;
    } else cls = 'pescatarian';
    out.push({ id, title: c.name, class: cls, lines: items.length, meatLines, ...base, imported: imported.has(id), reason });
  });
}
rmSync(engine.outDir, { recursive: true, force: true });
writeFileSync(path.join(DATA, 'classes.json'), JSON.stringify(out, null, 2) + '\n');
const counts = Object.fromEntries(['pescatarian', 'optional-meat', 'meat-main', 'no-recipe'].map((c) => [c, out.filter((x) => x.class === c).length]));
const importable = out.filter((x) => (x.class === 'pescatarian' || x.class === 'optional-meat') && !x.imported && !x.existing).length;
log(`done: ${JSON.stringify(counts)}, ${importable} importable → ${path.relative(ROOT, path.join(DATA, 'classes.json'))}`);
process.stdout.write(JSON.stringify({ ...counts, importable }) + '\n');
