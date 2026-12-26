#!/usr/bin/env node
/**
 * Build recipe markdown from rewritten Monash FODMAP imports through the real authoring engine.
 *
 *   node scripts/monash/build.mjs [--check|--write] [--ids a,b,...]
 *
 * Reads scripts/data-raw/monash/en/<id>.json (the rewrite, format in scripts/monash/README.md)
 * together with raw/<id>.json from fetch.mjs. Every recipe runs through the house rules'
 * auto-fixes (src/core/houseRules.ts `normalizeRecipe`) and the /add island's engine
 * (scripts/lib/recipe-import.mjs `runImportBuild`), so an imported file is what /add would
 * author. A recipe that still breaks a house rule afterwards is refused, never written.
 *
 * Prep and cook minutes come from the rewrite when it sets them, else from the source page.
 * The source's tablespoons are 20 ml Australian tablespoons: they are stored as the `AU tbsp`
 * unit and weighed at 20 ml (source.mjs `SPOON`); a line that carries the source's own weight
 * as `grams` keeps it. The source's kcal per serve is stored rescaled to the rewrite's serving count. Images are
 * never copied: the recipe links the source photo through `imageUrl`.
 *
 *   --check (default)  print each ingredient's status (ok / NOMATCH / NOGRAMS / EXCL), our
 *                      kcal per serving against the source's, the auto-fixes and the
 *                      validation gate's findings. Writes nothing.
 *   --write            write src/content/recipes/<slug>.md. Without --ids only ids not yet
 *                      imported and not listed in scripts/monash/excluded-ids.json are written.
 *                      A target file is replaced only when it is the Monash FODMAP import of
 *                      the same recipe; any other existing file is never touched (the slug gets
 *                      a -monash suffix, or the recipe is refused).
 *   --ids a,b          limit to these ids (default: every en/<id>.json).
 *
 * Progress and the check report go to stderr; stdout gets one summary JSON line.
 */
import path from 'node:path';
import {
  ROOT, log, readJson, chooseSlug, compileRecipe, runImportBuild, addDuplicateWarnings,
} from '../lib/recipe-import.mjs';
import { LIST, SOURCE, ID_RE, SPOON, sourceIdOf } from './source.mjs';

const DATA = path.join(ROOT, 'scripts/data-raw/monash');
const rawPathOf = (id) => path.join(DATA, 'raw', `${id}.json`);

/** A positive whole number of minutes, else null. */
const minutes = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : null);

/** The source's kcal per serve, rescaled when the rewrite serves a different count. */
function sourceKcal(raw, servings) {
  const kcal = raw.nutrition?.energyKcal;
  if (!kcal || !raw.servings || !(Number(servings) > 0)) return null;
  return Math.round((kcal * raw.servings) / Number(servings));
}

function buildOne(id, engine, foodById, existing, claimed, today) {
  const en = readJson(path.join(DATA, 'en', `${id}.json`));
  const raw = readJson(rawPathOf(id));
  const pick = chooseSlug(id, 'monash', en.title ?? '', existing, claimed, engine.markdown.slugifyRecipe);
  const form = {
    prepMin: minutes(en.prepMin ?? raw.prepMin),
    cookMin: minutes(en.cookMin ?? raw.cookMin),
    lists: LIST,
    imageUrl: raw.image ?? '',
    sourceName: SOURCE,
    sourceUrl: raw.link,
    sourceKcalPerServing: sourceKcal(raw, en.servings),
  };
  const r = compileRecipe(en, form, engine, foodById, { createdAt: pick.createdAt ?? today, replaces: !!pick.replaces, today, spoon: SPOON });
  if (r.draft.imageUrl) r.draft.imageAlt = r.draft.title;
  addDuplicateWarnings(r, engine, existing, pick, `monash-${id}`);
  return { ...r, id, pick, hasImage: false };
}

runImportBuild({
  tag: 'monash',
  dataDir: DATA,
  idRe: ID_RE,
  rawPathOf,
  excludedPath: path.join(ROOT, 'scripts/monash/excluded-ids.json'),
  sourceIdOf,
  buildOne,
  argv: process.argv.slice(2),
}).catch((err) => {
  log(`error: ${err.message}`);
  process.exit(2);
});
