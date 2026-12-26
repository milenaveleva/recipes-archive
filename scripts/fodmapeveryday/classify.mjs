#!/usr/bin/env node
/**
 * Classify the fetched FODMAP Everyday pages for import.
 *
 *   node scripts/fodmapeveryday/classify.mjs
 *
 * Reads every scripts/data-raw/fodmapeveryday/raw/<slug>.json and writes classes.json: one entry
 * per recipe card (`id` = source.mjs `cardId`), plus one entry per page without a card,
 * `{ id, title, class, lines, meatLines, course, dog, imported, existing, reason }` with `class`
 *   pescatarian    no meat or poultry (fish, seafood, eggs and dairy are fine)
 *   optional-meat  meat only as a swappable stock or fat, on an optional / garnish line or one
 *                  with no amount, in an optional group, or as an alternative to a first-named
 *                  non-meat ingredient; or bacon as the flavouring of a fish or vegetable dish
 *                  (BACON_DROPPED), which the rewrite leaves out
 *   meat-main      meat or poultry is a main component (named in the title, or any other meat
 *                  line): not imported
 *   no-recipe      no card, or a card with no ingredient lines or no method
 *   gated          the page shows a login or membership prompt instead of the card: never imported
 * A plant analogue named after meat ("vegan bacon", "tempeh sausage") is read with the analogue
 * words removed. `dog` marks a dog treat or pet-food recipe (imported, listed under "For Dogs").
 * `imported` says the id is already in the archive (source.mjs), `existing` names another
 * archive recipe citing the same page. Progress goes to stderr; stdout gets one summary JSON
 * line.
 */
import { readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { cardId, sourceIdOf } from './source.mjs';
import { compileEngine } from '../lib/recipe-import.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'scripts/data-raw/fodmapeveryday');
const RECIPES = path.join(ROOT, 'src/content/recipes');
const log = (...a) => process.stderr.write(a.join(' ') + '\n');

/** A meat line the import can swap or drop: a stock / fat, or an optional / garnish line. */
const SWAPPABLE = /\b(stock|broth|bouillon|soup base|fat|lard|dripping|gelatine?)\b|\boptional\b|\bto serve\b|\bgarnish\b/i;
/** Plant analogues named after meat: the meat word is read as part of the analogue. */
const ANALOGUE = /\b(vegan|plant[- ]based|tempeh|tofu|mushroom|coconut|carrot|beyond|impossible|veggie|meatless|chick'n|no[- ]chicken|not[- ]chicken)\s+(?:\w+\s+){0,2}(bacon|chicken|beef|meat|sausage|burger|chorizo|pepperoni|jerky|ground round)\b|\bbeyond meat\b|\bveggie ground round\b|\bbouillon\b/gi;

const engine = compileEngine('fodmapeveryday-classify');
/** Beef cuts the house lexicon does not name. */
const EXTRA_MEAT = /\b(chuck|sirloin|brisket|short ribs?|baby[- ]back ribs|spare ?ribs|pork ribs|rib roast|prime rib|rib ?eye|hanger steak|skirt steak|flank steak|tenderloin|filet mignon)\b/i;
const meatWord = (t) => {
  const plain = String(t ?? '').replace(ANALOGUE, ' ');
  return engine.house.meatWord(plain) ?? EXTRA_MEAT.exec(plain)?.[1]?.toLowerCase() ?? null;
};
/**
 * Pages whose only meat is a bacon flavouring or topping on a fish, seafood or vegetable dish:
 * the import drops the bacon, as the Monash import does for its sides.
 */
const BACON_DROPPED = new Set(['low-fodmap-clam-chowder', 'low-fodmap-fish-chowder', 'loaded-low-fodmap-wedge-salad', 'low-fodmap-fully-loaded-stuffed-potato-skins']);
/** A meat line the cook may leave out: no amount at all ("Low FODMAP pepperoni"), or listed in an optional group. */
const optionalLine = (it, group) => /\boptional\b/i.test(group) || !/\d|½|¼|¾|⅓|⅔|⅛/.test(it.text);

/** A dog treat or pet-food recipe. */
const DOG = /\b(dogs?|doggy|doggie|puppy|pup|canine|pet)\b/i;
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
  const slug = /fodmapeveryday\.com\/recipes\/([a-z0-9-]+)/.exec(data?.source?.url ?? '')?.[1];
  if (slug && !id) cited.set(slug, f.slice(0, -3));
}

const files = readdirSync(path.join(DATA, 'raw')).filter((f) => f.endsWith('.json')).sort();
log(`→ classifying ${files.length} page(s); ${imported.size} imported, ${cited.size} page(s) cited by other recipes`);
const out = [];
for (const f of files) {
  const r = JSON.parse(readFileSync(path.join(DATA, 'raw', f), 'utf8'));
  const base = { existing: cited.get(r.slug) ?? null };
  if (r.gated || !r.recipes.length) {
    out.push({ id: r.slug, title: r.pageTitle, class: r.gated ? 'gated' : 'no-recipe', lines: 0, meatLines: [], course: [], dog: false, ...base, imported: false, reason: r.gated ? 'login / membership prompt' : 'no recipe card' });
    continue;
  }
  r.recipes.forEach((c, i) => {
    const id = cardId(r.slug, i);
    const items = c.ingredients.flatMap((g) => g.items);
    const steps = c.steps.flatMap((g) => g.items);
    const meatLines = items.filter((it) => meatWord(it.text)).map((it) => it.text);
    const optionalMeat = new Set(c.ingredients.flatMap((g) => g.items.filter((it) => meatWord(it.text) && optionalLine(it, g.group)).map((it) => it.text)));
    const mainMeat = (t) => !SWAPPABLE.test(t) && !optionalMeat.has(t) && meatWord(firstNamed(t));
    let cls;
    let reason = '';
    if (!items.length || !steps.length) {
      cls = 'no-recipe';
      reason = !items.length ? 'no ingredient lines' : 'no method';
    } else if (meatWord(c.name)) {
      cls = 'meat-main';
      reason = `title names ${meatWord(c.name)}`;
    } else if (BACON_DROPPED.has(id)) {
      cls = 'optional-meat';
      reason = `bacon dropped: ${meatLines.join(' | ')}`;
    } else if (meatLines.some(mainMeat)) {
      cls = 'meat-main';
      reason = `meat line: ${meatLines.find(mainMeat)}`;
    } else if (meatLines.length) {
      cls = 'optional-meat';
      reason = `swappable: ${meatLines.join(' | ')}`;
    } else cls = 'pescatarian';
    const dog = DOG.test(c.name ?? '') || DOG.test(r.pageTitle ?? '');
    out.push({ id, title: c.name, class: cls, lines: items.length, meatLines, course: c.course, dog, ...base, imported: imported.has(id), reason });
  });
}
rmSync(engine.outDir, { recursive: true, force: true });
writeFileSync(path.join(DATA, 'classes.json'), JSON.stringify(out, null, 2) + '\n');
const counts = Object.fromEntries(['pescatarian', 'optional-meat', 'meat-main', 'no-recipe', 'gated'].map((c) => [c, out.filter((x) => x.class === c).length]));
const importable = out.filter((x) => (x.class === 'pescatarian' || x.class === 'optional-meat') && !x.imported && !x.existing).length;
log(`done: ${JSON.stringify(counts)}, ${importable} importable → ${path.relative(ROOT, path.join(DATA, 'classes.json'))}`);
const dogs = out.filter((x) => x.dog).length;
log(`  ${dogs} dog recipe(s)`);
process.stdout.write(JSON.stringify({ ...counts, importable, dogs }) + '\n');
