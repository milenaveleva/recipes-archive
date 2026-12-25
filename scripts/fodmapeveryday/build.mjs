#!/usr/bin/env node
/**
 * Build recipe markdown from rewritten FODMAP Everyday imports through the real authoring engine.
 *
 *   node scripts/fodmapeveryday/build.mjs [--check|--write] [--ids a,b,...]
 *
 * Reads scripts/data-raw/fodmapeveryday/en/<id>.json (the rewrite, format in
 * scripts/fodmapeveryday/README.md)
 * together with the page's raw/<slug>.json from fetch.mjs (card `<slug>--<n>` reads the page's
 * n-th recipe card). A rewrite with `"dog": true` is also listed under "For Dogs". Every recipe runs through the house rules' auto-fixes
 * (src/core/houseRules.ts `normalizeRecipe`) and the /add island's engine
 * (scripts/lib/recipe-import.mjs `runImportBuild`), so an imported file is what /add would
 * author. A recipe that still breaks a house rule afterwards is refused, never written.
 *
 * Prep and cook minutes come from the rewrite when it sets them, else from the card. The card's
 * kcal per serving, when it states one, is stored rescaled to the rewrite's serving count.
 * Images are never copied: the recipe links the source photo through `imageUrl`.
 *
 *   --check (default)  print each ingredient's status (ok / NOMATCH / NOGRAMS / EXCL), our
 *                      kcal per serving against the source's, the auto-fixes and the
 *                      validation gate's findings. Writes nothing.
 *   --write            write src/content/recipes/<slug>.md. Without --ids only ids not yet
 *                      imported and not listed in scripts/fodmapeveryday/excluded-ids.json
 *                      are written. A target file is replaced only when it is the FODMAP
 *                      Everyday import of the same recipe; any other existing file is never
 *                      touched (the slug gets a -fodmap-everyday suffix, or the recipe is refused).
 *   --ids a,b          limit to these ids (default: every en/<id>.json).
 *
 * Progress and the check report go to stderr; stdout gets one summary JSON line.
 */
import path from 'node:path';
import {
  ROOT, log, readJson, chooseSlug, compileRecipe, runImportBuild, addDuplicateWarnings,
} from '../lib/recipe-import.mjs';
import { LIST, SOURCE, ID_RE, splitId, sourceIdOf, sourceUrlOf } from './source.mjs';

/** The list every dog treat and pet-food recipe carries. */
const DOG_LIST = 'For Dogs';

const DATA = path.join(ROOT, 'scripts/data-raw/fodmapeveryday');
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
  const pick = chooseSlug(id, 'fodmap-everyday', en.title ?? '', existing, claimed, engine.markdown.slugifyRecipe);
  const form = {
    prepMin: minutes(en.prepMin ?? card.prepMin),
    cookMin: minutes(en.cookMin ?? card.cookMin),
    lists: [LIST, ...(en.dog ? [DOG_LIST] : [])].join(', '),
    imageUrl: card.image ?? raw.image ?? '',
    sourceName: SOURCE,
    sourceUrl: sourceUrlOf(id),
    sourceKcalPerServing: sourceKcal(card, en.servings),
  };
  const r = compileRecipe(en, form, engine, foodById, { createdAt: pick.createdAt ?? today, replaces: !!pick.replaces, today });
  if (r.draft.imageUrl) r.draft.imageAlt = r.draft.title;
  addDuplicateWarnings(r, engine, existing, pick, `fodmap-everyday-${id}`);
  return { ...r, id, pick, hasImage: false };
}

runImportBuild({
  tag: 'fodmapeveryday',
  dataDir: DATA,
  idRe: ID_RE,
  rawPathOf,
  excludedPath: path.join(ROOT, 'scripts/fodmapeveryday/excluded-ids.json'),
  sourceIdOf,
  buildOne,
  argv: process.argv.slice(2),
}).catch((err) => {
  log(`error: ${err.message}`);
  process.exit(2);
});
