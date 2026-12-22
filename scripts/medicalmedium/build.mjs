#!/usr/bin/env node
/**
 * Build recipe markdown from rewritten Medical Medium imports through the real authoring engine.
 *
 *   node scripts/medicalmedium/build.mjs [--check|--write] [--ids a,b,...]
 *
 * Reads scripts/data-raw/medicalmedium/en/<id>.json (the rewrite, format in
 * scripts/medicalmedium/README.md) together with raw/<page-slug>.json from fetch.mjs, where
 * the page slug is the id without a `--<n>` suffix. Every recipe runs through the house
 * rules' auto-fixes (src/core/houseRules.ts `normalizeRecipe`) and the /add island's engine
 * (scripts/lib/recipe-import.mjs), so an imported file is what /add would author. A recipe
 * that still breaks a house rule afterwards is refused, never written.
 *
 * Images are never copied: the recipe links the source photo through `imageUrl`.
 *
 *   --check (default)  print each ingredient's status (ok / NOMATCH / NOGRAMS / EXCL), the
 *                      auto-fixes and the validation gate's findings. Writes nothing.
 *   --write            write src/content/recipes/<slug>.md. Without --ids only ids not yet
 *                      imported and not listed in scripts/medicalmedium/excluded-ids.json are
 *                      written. A target file is replaced only when it is the
 *                      Medical Medium import of the same recipe; any other existing file is
 *                      never touched (the slug gets a -mm suffix, or the recipe is refused).
 *   --ids a,b          limit to these ids (default: every en/<id>.json).
 *
 * Progress and the check report go to stderr; stdout gets one summary JSON line.
 */
import path from 'node:path';
import {
  ROOT, log, readJson, chooseSlug, compileRecipe, runImportBuild, addDuplicateWarnings,
} from '../lib/recipe-import.mjs';
import { LIST, SOURCE, ID_RE, pageOf, blockOf, sourceIdOf } from './source.mjs';

const DATA = path.join(ROOT, 'scripts/data-raw/medicalmedium');
const rawPathOf = (id) => path.join(DATA, 'raw', `${pageOf(id)}.json`);

/** A positive whole number of minutes, else null. */
const minutes = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : null);

function buildOne(id, engine, foodById, existing, claimed, today) {
  const en = readJson(path.join(DATA, 'en', `${id}.json`));
  const raw = readJson(rawPathOf(id));
  const block = blockOf(id);
  // The source URL names the block for the second and later recipes of a page.
  const sourceUrl = block > 0 ? `${raw.link}#${block + 1}` : raw.link;
  const pick = chooseSlug(id, 'mm', en.title ?? '', existing, claimed, engine.markdown.slugifyRecipe);
  const form = {
    prepMin: minutes(en.prepMin),
    cookMin: minutes(en.cookMin),
    lists: LIST,
    imageUrl: raw.image ?? '',
    sourceName: SOURCE,
    sourceUrl,
    sourceKcalPerServing: null,
  };
  const r = compileRecipe(en, form, engine, foodById, { createdAt: pick.createdAt ?? today, replaces: !!pick.replaces, today });
  if (r.draft.imageUrl) r.draft.imageAlt = r.draft.title;
  addDuplicateWarnings(r, engine, existing, pick, `mm-${id}`);
  return { ...r, id, pick, hasImage: false };
}

runImportBuild({
  tag: 'medicalmedium',
  dataDir: DATA,
  idRe: ID_RE,
  rawPathOf,
  excludedPath: path.join(ROOT, 'scripts/medicalmedium/excluded-ids.json'),
  sourceIdOf,
  buildOne,
  argv: process.argv.slice(2),
}).catch((err) => {
  log(`error: ${err.message}`);
  process.exit(2);
});
