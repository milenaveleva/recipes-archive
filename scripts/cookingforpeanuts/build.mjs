#!/usr/bin/env node
/**
 * Build recipe markdown from rewritten Cooking for Peanuts imports through the real authoring engine.
 *
 *   node scripts/cookingforpeanuts/build.mjs [--check|--write] [--ids a,b,...]
 *
 * Reads scripts/data-raw/cookingforpeanuts/en/<id>.json (the rewrite, format in
 * scripts/cookingforpeanuts/README.md) together with the post's raw/<slug>.json from fetch.mjs
 * (card `<slug>--<n>` reads the post's n-th recipe card). Every recipe runs through the house
 * rules' auto-fixes (src/core/houseRules.ts `normalizeRecipe`) and the /add island's engine
 * (scripts/lib/recipe-import.mjs `runImportBuild`), so an imported file is what /add would
 * author. A recipe that still breaks a house rule afterwards is refused, never written.
 *
 * Prep and cook minutes come from the rewrite when it sets them, else from the card. The card's
 * kcal per serving, when it states one, is stored rescaled to the rewrite's serving count. A
 * rewrite marked `dog: true` joins the "For Dogs" list as well. Every recipe credits Nisha Melvani
 * as its `author`. Images are never copied: the
 * recipe links the source photo through `imageUrl`.
 *
 *   --check (default)  print each ingredient's status (ok / NOMATCH / NOGRAMS / EXCL), our
 *                      kcal per serving against the source's, the auto-fixes and the
 *                      validation gate's findings. Writes nothing.
 *   --write            write src/content/recipes/<slug>.md. Without --ids only ids not yet
 *                      imported and not listed in scripts/cookingforpeanuts/excluded-ids.json
 *                      are written. A target file is replaced only when it is the Cooking for
 *                      Peanuts import of the same recipe; any other existing file is never
 *                      touched (the slug gets a -nisha suffix, or the recipe is refused).
 *   --ids a,b          limit to these ids (default: every en/<id>.json).
 *
 * Progress and the check report go to stderr; stdout gets one summary JSON line.
 */
import path from 'node:path';
import {
  ROOT, log, readJson, chooseSlug, compileRecipe, runImportBuild, addDuplicateWarnings,
} from '../lib/recipe-import.mjs';
import { LIST, SOURCE, ID_RE, splitId, sourceIdOf, sourceUrlOf } from './source.mjs';

const DATA = path.join(ROOT, 'scripts/data-raw/cookingforpeanuts');
const DOG_LIST = 'For Dogs';
const AUTHOR = 'Nisha Melvani';
const rawPathOf = (id) => path.join(DATA, 'raw', `${splitId(id).slug}.json`);

/** A positive whole number of minutes, else null. */
const minutes = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : null);

/** The card's kcal per serving, rescaled when the rewrite serves a different count. */
function sourceKcal(card, servings) {
  const kcal = card.nutrition?.calories;
  if (!kcal || !card.servings || !(Number(servings) > 0)) return null;
  return Math.round((kcal * card.servings) / Number(servings));
}

function buildOne(id, engine, foodById, existing, claimed, today) {
  const en = readJson(path.join(DATA, 'en', `${id}.json`));
  const raw = readJson(rawPathOf(id));
  const card = raw.recipes[splitId(id).card];
  if (!card) throw new Error(`raw/${raw.slug}.json has no recipe card ${splitId(id).card + 1}`);
  const pick = chooseSlug(id, 'nisha', en.title ?? '', existing, claimed, engine.markdown.slugifyRecipe);
  const form = {
    prepMin: minutes(en.prepMin ?? card.prepMin),
    cookMin: minutes(en.cookMin ?? card.cookMin),
    lists: en.dog ? `${LIST}, ${DOG_LIST}` : LIST,
    imageUrl: card.image ?? raw.image ?? '',
    sourceName: SOURCE,
    sourceUrl: sourceUrlOf(id),
    sourceKcalPerServing: sourceKcal(card, en.servings),
  };
  const r = compileRecipe(en, form, engine, foodById, { createdAt: pick.createdAt ?? today, replaces: !!pick.replaces, today });
  if (r.draft.imageUrl) r.draft.imageAlt = r.draft.title;
  r.draft.author = AUTHOR;
  addDuplicateWarnings(r, engine, existing, pick, `nisha-${id}`);
  return { ...r, id, pick, hasImage: false };
}

runImportBuild({
  tag: 'cookingforpeanuts',
  dataDir: DATA,
  idRe: ID_RE,
  rawPathOf,
  excludedPath: path.join(ROOT, 'scripts/cookingforpeanuts/excluded-ids.json'),
  sourceIdOf,
  buildOne,
  argv: process.argv.slice(2),
}).catch((err) => {
  log(`error: ${err.message}`);
  process.exit(2);
});
