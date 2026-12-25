#!/usr/bin/env node
/**
 * Classify the fetched Cooking for Peanuts posts for import.
 *
 *   node scripts/cookingforpeanuts/classify.mjs
 *
 * Reads every scripts/data-raw/cookingforpeanuts/raw/<slug>.json and writes classes.json: one
 * entry per recipe card (`id` = source.mjs `cardId`), plus one `no-recipe` entry per post without
 * a card, `{ id, title, class, wprmId, lines, meatLines, dog, duplicateOf, imported, reason }`
 * with `class`
 *   recipe       a card to import (`dog: true` for a dog treat, imported into "For Dogs" too)
 *   duplicate    the same WP Recipe Maker card shown again on another post (`duplicateOf` names
 *                the card's own post: the one whose JSON-LD describes it, else the first post)
 *   meat-main    meat or poultry is a main component: reported, not imported
 *   no-recipe    no card, or a card with no ingredient lines or no method (an article, a guide)
 * Her recipes are plant-based, so a meat word is usually a plant analogue ("vegan beef",
 * "tofu bacon"); those lines are read with the analogue words removed. `imported` says the id is
 * already in the archive. Progress goes to stderr; stdout gets one summary JSON line.
 */
import { readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { cardId, sourceIdOf } from './source.mjs';
import { compileEngine } from '../lib/recipe-import.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'scripts/data-raw/cookingforpeanuts');
const RECIPES = path.join(ROOT, 'src/content/recipes');
const log = (...a) => process.stderr.write(a.join(' ') + '\n');

/** Plant analogues named after meat: the meat word is read as part of the analogue. */
const ANALOGUE = /\b(vegan|plant[- ]based|tempeh|tofu|seitan|mushroom|jackfruit|lentil|walnut|coconut|carrot|rice paper|eggplant|beyond|impossible|veggie|meatless|chick'n|no[- ]chicken|not[- ]chicken)\s+(?:\w+\s+){0,2}(bacon|chicken|beef|turkey|ham|meat|meatballs?|sausages?|burgers?|chorizo|pepperoni|jerky|pulled pork|pork|tuna|salmon|fish|crab|shrimp|steak|nuggets?|wings?|meatloaf|bolognese)\b|\bground[- ]meat[- ]size\b|\bbouillon\b|\b(chicken|beef)[- ]style\b|\bvegan (?:\w+\s+)?(?:chicken|beef|turkey|ham|fish)\b|\bno[- ]beef\b/gi;
/** A title naming a plant base anywhere ("Tofu Meat (Ground Beef)") names an analogue, not meat. */
const PLANT_TITLE = /\b(vegan|plant[- ]based|tofu|tempeh|seitan|soy|lentils?|mushrooms?|jackfruit|chickpeas?|beans?|walnuts?|cauliflower|eggplant)\b/i;
const DOG = /\b(dogs?|pups?|puppy|canine|pet)\b/i;

const engine = compileEngine('cookingforpeanuts-classify');
const meatWord = (t) => engine.house.meatWord(String(t ?? '').replace(ANALOGUE, ' '));

const imported = new Set();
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
}

const files = readdirSync(path.join(DATA, 'raw')).filter((f) => f.endsWith('.json')).sort();
log(`→ classifying ${files.length} post(s); ${imported.size} already imported`);
const posts = files.map((f) => JSON.parse(readFileSync(path.join(DATA, 'raw', f), 'utf8')));

// A WPRM card's own post: the post whose JSON-LD describes it, else the first post showing it.
const home = new Map();
for (const r of posts) r.recipes.forEach((c, i) => {
  const prev = home.get(c.wprmId);
  if (!prev || (c.ld && !prev.ld)) home.set(c.wprmId, { id: cardId(r.slug, i), ld: c.ld });
});

const out = [];
for (const r of posts) {
  if (!r.recipes.length) {
    out.push({ id: r.slug, title: r.postTitle, class: 'no-recipe', wprmId: null, lines: 0, meatLines: [], dog: false, duplicateOf: null, imported: false, reason: 'no recipe card' });
    continue;
  }
  r.recipes.forEach((c, i) => {
    const id = cardId(r.slug, i);
    const items = c.ingredients.flatMap((g) => g.items);
    const steps = c.steps.flatMap((g) => g.items);
    const meatLines = items.filter((it) => meatWord(it.text)).map((it) => it.text);
    const dog = DOG.test(c.name ?? '') || (DOG.test(r.postTitle ?? '') && r.recipes.length === 1);
    const own = home.get(c.wprmId);
    let cls = 'recipe';
    let reason = '';
    if (own && own.id !== id) {
      cls = 'duplicate';
      reason = `card ${c.wprmId} belongs to ${own.id}`;
    } else if (!items.length || !steps.length) {
      cls = 'no-recipe';
      reason = !items.length ? 'no ingredient lines' : 'no method';
    } else if (meatWord(c.name) && !PLANT_TITLE.test(c.name)) {
      cls = 'meat-main';
      reason = `title names ${meatWord(c.name)}`;
    } else if (meatLines.length) {
      cls = 'meat-main';
      reason = `meat line: ${meatLines[0]}`;
    }
    out.push({ id, title: c.name, class: cls, wprmId: c.wprmId, lines: items.length, meatLines, dog, duplicateOf: cls === 'duplicate' ? own.id : null, imported: imported.has(id), reason });
  });
}
rmSync(engine.outDir, { recursive: true, force: true });
writeFileSync(path.join(DATA, 'classes.json'), JSON.stringify(out, null, 2) + '\n');
const counts = Object.fromEntries(['recipe', 'duplicate', 'meat-main', 'no-recipe'].map((c) => [c, out.filter((x) => x.class === c).length]));
const importable = out.filter((x) => x.class === 'recipe' && !x.imported).length;
const dogs = out.filter((x) => x.class === 'recipe' && x.dog).length;
log(`done: ${JSON.stringify(counts)}, ${importable} importable (${dogs} for dogs) → ${path.relative(ROOT, path.join(DATA, 'classes.json'))}`);
process.stdout.write(JSON.stringify({ ...counts, importable, dogs }) + '\n');
