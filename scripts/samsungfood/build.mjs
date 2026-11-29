#!/usr/bin/env node
/**
 * Build recipe markdown from the owner's Samsung Food recipes through the real authoring engine.
 *
 *   node scripts/samsungfood/build.mjs [--check|--write] [--ids a,b,...]
 *
 * Reads scripts/data-raw/samsungfood/en/<id>.json (the rewrite, format in
 * scripts/samsungfood/README.md) together with raw/<id>.json, the recipe page's schema.org
 * Recipe JSON-LD. Every recipe runs through the house
 * rules' auto-fixes (src/core/houseRules.ts `normalizeRecipe`) and the /add island's engine
 * (scripts/lib/recipe-import.mjs), so an imported file is what /add would author. A recipe
 * that still breaks a house rule afterwards is refused, never written.
 *
 * The recipe photo (downloaded to scripts/data-raw/samsungfood/img/<id>.jpg) is copied to
 * src/content/recipes/images/<slug>.jpg; `imageUrl` keeps the page's image URL for provenance.
 *
 *   --check (default)  print each ingredient's status (ok / NOMATCH / NOGRAMS / EXCL), the
 *                      auto-fixes and the validation gate's findings. Writes nothing.
 *   --write            write src/content/recipes/<slug>.md. Without --ids only ids not yet
 *                      imported and not listed in scripts/samsungfood/excluded-ids.json are
 *                      written. A target file is replaced only when it is the
 *                      Samsung Food import of the same recipe; any other existing file is
 *                      never touched (the slug gets a -sf suffix, or the recipe is refused).
 *   --ids a,b          limit to these ids (default: every en/<id>.json).
 *
 * Progress and the check report go to stderr; stdout gets one summary JSON line.
 */
import { readdirSync, existsSync, writeFileSync, rmSync, copyFileSync } from 'node:fs';
import path from 'node:path';
import {
  ROOT, RECIPES, IMAGES, log, readJson, compileEngine, primeFoods, scanRecipes, chooseSlug, compileRecipe, report,
} from '../lib/recipe-import.mjs';
import { SOURCE, ID_RE, urlOf, sourceIdOf } from './source.mjs';

const DATA = path.join(ROOT, 'scripts/data-raw/samsungfood');

function parseArgs(argv) {
  const write = argv.includes('--write');
  if (write && argv.includes('--check')) throw new Error('pass --check or --write, not both');
  const i = argv.indexOf('--ids');
  let ids = null;
  if (i !== -1) {
    if (!argv[i + 1]) throw new Error('--ids needs a comma-separated list');
    ids = [...new Set(argv[i + 1].split(',').map((s) => s.trim()).filter(Boolean))];
    const bad = ids.filter((s) => !ID_RE.test(s));
    if (bad.length) throw new Error(`bad --ids: ${bad.join(', ')}`);
  }
  return { write, ids };
}

/** A positive whole number of minutes, else null. */
const minutes = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : null);

function buildOne(id, engine, foodById, existing, claimed, today) {
  const en = readJson(path.join(DATA, 'en', `${id}.json`));
  const raw = readJson(path.join(DATA, 'raw', `${id}.json`));
  // The page's nutrition block is for the whole recipe; per serving it feeds the SOURCE_KCAL check.
  const kcal = Number.parseFloat(raw.nutrition?.calories);
  const yieldN = Number([].concat(raw.recipeYield ?? [])[0]);
  const pick = chooseSlug(id, 'sf', en.title ?? '', existing, claimed, engine.markdown.slugifyRecipe);
  const form = {
    prepMin: minutes(en.prepMin),
    cookMin: minutes(en.cookMin),
    lists: '',
    imageUrl: [].concat(raw.image ?? [])[0] ?? '',
    sourceName: SOURCE,
    sourceUrl: urlOf(id),
    sourceKcalPerServing: kcal > 0 && yieldN > 0 ? Math.round(kcal / yieldN) : null,
  };
  const r = compileRecipe(en, form, engine, foodById, { createdAt: pick.createdAt ?? today, replaces: !!pick.replaces, today });
  const imgSrc = path.join(DATA, 'img', `${id}.jpg`);
  const hasImage = existsSync(imgSrc);
  // The file name is the route slug (src/lib/recipe.ts), so no frontmatter `slug` is needed.
  if (pick.slug && hasImage) r.draft.image = `./images/${pick.slug}.jpg`;
  if (r.draft.image || r.draft.imageUrl) r.draft.imageAlt = r.draft.title;

  const duplicates = engine.house
    .findDuplicateRecipes([{ slug: pick.slug ?? `sf-${id}`, kifliId: null, ingredients: r.draft.ingredients }], existing.corpus.filter((c) => c.slug !== pick.slug))
    .map((d) => d.issue);
  r.validation.warnings.push(...duplicates.map(({ severity, ...issue }) => issue));
  return { ...r, id, pick, imgSrc, hasImage };
}

async function main() {
  const { write, ids: only } = parseArgs(process.argv.slice(2));
  const enDir = path.join(DATA, 'en');
  const available = existsSync(enDir)
    ? readdirSync(enDir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).filter((s) => ID_RE.test(s)).sort()
    : [];
  const ids = only ?? available;
  const missing = ids.filter((id) => !available.includes(id) || !existsSync(path.join(DATA, 'raw', `${id}.json`)));
  if (missing.length) throw new Error(`no en/raw JSON for: ${missing.join(', ')}`);
  if (!ids.length) throw new Error(`nothing to build: ${path.relative(ROOT, enDir)}/ has no <id>.json`);

  const engine = compileEngine('samsungfood');
  try {
    const foodById = primeFoods(engine);
    const foodDesc = (fdcId) => foodById.get(fdcId)?.description ?? '?';
    const existing = scanRecipes(sourceIdOf);
    const today = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, local
    // Recipes the owner removed are never rebuilt (excluded-ids.json).
    const excluded = new Set(Object.keys(readJson(path.join(ROOT, 'scripts/samsungfood/excluded-ids.json')).ids));
    const targets = write && !only ? ids.filter((id) => !existing.byId.has(id) && !excluded.has(id)) : ids;
    if (write && !only) {
      const imported = ids.filter((id) => existing.byId.has(id)).length;
      const removed = ids.filter((id) => !existing.byId.has(id) && excluded.has(id)).length;
      if (imported) log(`→ ${imported} id(s) already imported — skipped (pass --ids to rebuild them)`);
      if (removed) log(`→ ${removed} id(s) listed in excluded-ids.json (removed) — skipped`);
    }
    log(`→ ${write ? 'writing' : 'checking'} ${targets.length} recipe(s)…`);

    const claimed = new Set();
    const summary = { built: 0, written: 0, refused: [], failed: [] };
    for (const [n, id] of targets.entries()) {
      const tag = `[${n + 1}/${targets.length}] ${id}`;
      let r;
      try {
        r = buildOne(id, engine, foodById, existing, claimed, today);
      } catch (err) {
        log(`\n■ ${id} FAILED: ${err.message}`);
        summary.failed.push(id);
        continue;
      }
      summary.built++;
      if (!write) {
        report(r, foodDesc, 'source');
        if (r.houseErrors.length) {
          log('  WOULD BE REFUSED: breaks the house rules after auto-fix');
          summary.refused.push(id);
        } else if (r.pick.slug) claimed.add(r.pick.slug);
        continue;
      }
      for (const f of r.fixes) log(`${tag} fixed: ${f}`);
      if (r.houseErrors.length) {
        log(`${tag} REFUSED: breaks the house rules after auto-fix`);
        for (const e of r.houseErrors) log(`    ${e.code}: ${e.message}`);
        summary.refused.push(id);
        continue;
      }
      if (!r.pick.slug) {
        log(`${tag} REFUSED: ${r.pick.reason}`);
        summary.refused.push(id);
        continue;
      }
      const mdPath = path.join(RECIPES, `${r.pick.slug}.md`);
      const imgPath = path.join(IMAGES, `${r.pick.slug}.jpg`);
      if (!r.pick.replaces && (existsSync(mdPath) || (r.hasImage && existsSync(imgPath)))) {
        log(`${tag} REFUSED: ${path.relative(ROOT, existsSync(mdPath) ? mdPath : imgPath)} exists`);
        summary.refused.push(id);
        continue;
      }
      claimed.add(r.pick.slug);
      writeFileSync(mdPath, engine.markdown.toRecipeMarkdown(r.draft));
      if (r.hasImage) copyFileSync(r.imgSrc, imgPath);
      summary.written++;
      log(`${tag} wrote ${path.relative(ROOT, mdPath)}${r.hasImage ? ' + image' : ''}`);
    }
    log(
      `\ndone: ${summary.built} built${write ? `, ${summary.written} written` : ''}, ${summary.refused.length} ${write ? 'refused' : 'would be refused'}, ${summary.failed.length} failed`,
    );
    process.stdout.write(JSON.stringify(summary) + '\n');
    if (summary.failed.length || summary.refused.length) process.exitCode = 1;
  } finally {
    rmSync(engine.outDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  log(`error: ${err.message}`);
  process.exit(2);
});
