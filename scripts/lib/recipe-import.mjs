/**
 * Shared plumbing for the recipe importers (scripts/kifli/build.mjs,
 * scripts/medicalmedium/build.mjs, scripts/monash/build.mjs): compile the /add authoring
 * engine to CommonJS, scan the archive, run a translated recipe through the house rules,
 * build engine rows from its ingredient entries, print the per-recipe check report, and the
 * check/write driver of the page-source importers (`runImportBuild`).
 *
 * An importer's translated recipe (`en`) has the shape documented in scripts/kifli/README.md:
 * `{ title, description, cuisine, course, servings, nutriCategory?, ingredients: [{ en, group,
 * food, fdcId, grams, forceGrams, cooking, exclude, proxyOk, ...original-line field }], steps,
 * tips }`.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import Module from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

/** The schema's cooking methods, and the everyday words translations use for them. */
const COOKING_METHODS = new Set(['raw', 'boiled', 'steamed', 'baked', 'grilled', 'fried', 'blanched', 'microwaved']);
const COOKING_SYNONYMS = {
  'pan-fried': 'fried', sauteed: 'fried', 'sautéed': 'fried', 'stir-fried': 'fried', 'deep-fried': 'fried',
  roasted: 'baked', toasted: 'baked', simmered: 'boiled', stewed: 'boiled', poached: 'boiled',
};

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const RECIPES = path.join(ROOT, 'src/content/recipes');
export const IMAGES = path.join(RECIPES, 'images');

export const log = (...a) => process.stderr.write(a.join(' ') + '\n');
export const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

/** The kifli recipe id in a kifli.hu source URL, or null. */
export const kifliId = (url) => {
  const m = /kifli\.hu\/sef\/(\d+)/.exec(url ?? '');
  return m ? Number(m[1]) : null;
};

/* ---- compile the authoring engine (addLib + markdown) to CommonJS ---- */

export function compileEngine(tag) {
  const outDir = path.join(ROOT, 'node_modules/.cache', `${tag}-build-${randomBytes(4).toString('hex')}`);
  mkdirSync(outDir, { recursive: true });
  log('→ compiling authoring engine (addLib.ts + core/markdown.ts) to CommonJS…');
  try {
    execFileSync(
      path.join(ROOT, 'node_modules/.bin/tsc'),
      ['src/components/add/addLib.ts', 'src/core/markdown.ts', '--outDir', outDir, '--module', 'commonjs',
       '--target', 'es2022', '--moduleResolution', 'node', '--resolveJsonModule', '--esModuleInterop',
       '--skipLibCheck'],
      { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] },
    );
  } catch (err) {
    // tsc still emits on type errors. The Vite-only `?url` import never resolves under
    // tsc; report anything else but carry on as long as the output exists.
    const lines = String(err.stdout ?? '').split('\n').filter((l) => l.includes('error TS') && !l.includes('?url'));
    for (const l of lines) log(`  tsc: ${l}`);
  }
  const addLibJs = path.join(outDir, 'components/add/addLib.js');
  const markdownJs = path.join(outDir, 'core/markdown.js');
  if (!existsSync(addLibJs) || !existsSync(markdownJs)) throw new Error('engine compile produced no output');

  // Resolve every `?url` asset import to an empty stub (the dataset is primed directly).
  const stub = path.join(outDir, 'url-stub.js');
  writeFileSync(stub, 'module.exports = { __esModule: true, default: "" };\n');
  const resolve = Module._resolveFilename;
  Module._resolveFilename = function (request, ...rest) {
    if (typeof request === 'string' && request.endsWith('?url')) return stub;
    return resolve.call(this, request, ...rest);
  };
  const req = createRequire(import.meta.url);
  return {
    outDir,
    addLib: req(addLibJs),
    markdown: req(markdownJs),
    units: req(path.join(outDir, 'core/units.js')),
    house: req(path.join(outDir, 'core/houseRules.js')),
  };
}

/** Load the food dataset into the compiled engine; returns the fdcId → food map. */
export function primeFoods(engine) {
  log('→ loading food data (usda-foods.json)…');
  const foods = readJson(path.join(ROOT, 'src/data/usda-foods.json'));
  engine.addLib.primeFoods(foods);
  return new Map(foods.map((f) => [f.fdcId, f]));
}

/* ---- existing recipes (for slug collisions and already-imported ids) ---- */

/**
 * Scan the archive. `sourceIdOf(frontmatter)` returns the importer's own id for a recipe it
 * imported (else null). Returns `bySlug` (slug → that id or null), `byId` (id → { slug,
 * createdAt }) and `corpus` ({ slug, kifliId, ingredients }) for the near-duplicate check.
 */
export function scanRecipes(sourceIdOf) {
  const bySlug = new Map();
  const byId = new Map();
  const corpus = [];
  for (const file of readdirSync(RECIPES).filter((f) => f.endsWith('.md'))) {
    const slug = file.slice(0, -3);
    const fm = /^---\n([\s\S]*?)\n---/.exec(readFileSync(path.join(RECIPES, file), 'utf8'));
    let data = null;
    try {
      data = fm ? parseYaml(fm[1]) : null;
    } catch {
      data = null;
    }
    const id = data ? sourceIdOf(data) : null;
    bySlug.set(slug, id);
    if (id != null) byId.set(id, { slug, createdAt: data?.createdAt });
    const kid = data?.source?.name === 'kifli.hu' ? kifliId(data?.source?.url) : null;
    corpus.push({ slug, kifliId: kid, ingredients: data?.ingredients ?? [] });
  }
  return { bySlug, byId, corpus };
}

function baseSlug(slugifyRecipe, title) {
  const ascii = title.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss');
  return slugifyRecipe(ascii);
}

/** Pick the file slug: the recipe's existing import, else the title slug, else title-<suffix>. */
export function chooseSlug(id, suffix, title, existing, claimed, slugifyRecipe) {
  const prior = existing.byId.get(id);
  if (prior) return { slug: prior.slug, replaces: true, createdAt: prior.createdAt };
  const free = (s) => !existing.bySlug.has(s) && !claimed.has(s);
  const base = baseSlug(slugifyRecipe, title);
  if (free(base)) return { slug: base, replaces: false };
  const suffixed = `${base}-${suffix}`;
  if (free(suffixed)) return { slug: suffixed, replaces: false };
  return { slug: null, reason: `both ${base}.md and ${suffixed}.md are taken by other recipes` };
}

/* ---- house-rule auto-fixes ---- */

/** Fields an importer uses to keep the source's original line on an ingredient entry. */
const ORIGINAL_FIELDS = ['hu', 'orig'];

/**
 * Run the translation through houseRules.normalizeRecipe and map the fixed lines back onto
 * en ingredient entries: an untouched line keeps its entry (and its `food` / `grams` hints);
 * a changed one becomes a new entry with the pinned food (`fdcId`) and weight (`forceGrams`).
 */
export function normalizeEn(en, house, foodById, addLib, form = {}) {
  // The list and source decide whether the recipe is low FODMAP (it keeps its sugars as written).
  const lists = (form.lists ?? '').split(',').map((l) => l.trim()).filter(Boolean);
  const source = { name: form.sourceName || undefined, url: form.sourceUrl || undefined };
  const lowFodmap = house.isLowFodmapRecipe({ title: en.title, lists, source });
  // The rules see the food each line will match (its pin, else the matcher's pick with the
  // `food` hint), as in /add, so a generic line's variant record is re-pointed too.
  const matched = addLib ? buildRows(en, addLib, null) : null;
  const lines = en.ingredients.map((ing, src) => ({
    src, // origin entry, carried through the fixes
    raw: ing.en,
    fdcId: ing.fdcId ?? matched?.[src]?.selectedFdcId ?? null,
    grams: ing.forceGrams ?? ing.grams ?? null,
    exclude: !!ing.exclude,
    cooking: ing.cooking ?? null,
    proxyOk: !!ing.proxyOk,
    eatenFraction: typeof ing.eatenFraction === 'number' ? ing.eatenFraction : null,
    group: ing.group,
    canned: !!ing.canned,
  }));
  const { value, changes } = house.normalizeRecipe(
    { title: en.title, course: en.course, servings: Number(en.servings), ingredients: lines, steps: en.steps ?? [], tips: en.tips ?? [], lists, source },
    foodById,
  );
  const same = (a, b) =>
    a.raw === b.raw && (a.fdcId ?? null) === (b.fdcId ?? null) && (a.grams ?? null) === (b.grams ?? null) && !!a.exclude === !!b.exclude;
  const used = new Set();
  const ingredients = value.ingredients.map((line) => {
    const i = lines.findIndex((l, k) => !used.has(k) && same(l, line));
    if (i >= 0) {
      used.add(i);
      return en.ingredients[i];
    }
    // A reworded line keeps its search hint; a swapped ingredient (a forbidden original) does not.
    const orig = line.src != null ? en.ingredients[line.src] : null;
    const entry = {};
    for (const f of ORIGINAL_FIELDS) if (orig?.[f]) entry[f] = orig[f];
    Object.assign(entry, { en: line.raw, group: line.group });
    if (orig?.food && line.fdcId == null && !house.lineForbiddenReason(orig.en, foodById.get(orig.fdcId), { lowFodmap })) entry.food = orig.food;
    if (line.fdcId != null) entry.fdcId = line.fdcId;
    if (line.grams != null) entry.forceGrams = line.grams;
    if (line.cooking) entry.cooking = line.cooking;
    if (line.exclude) entry.exclude = true;
    if (line.proxyOk) entry.proxyOk = true;
    if (typeof line.eatenFraction === 'number') entry.eatenFraction = line.eatenFraction;
    if (line.canned) entry.canned = true;
    if (orig?.infused) entry.infused = true;
    return entry;
  });
  return { en: { ...en, course: value.course ?? en.course, ingredients, steps: value.steps ?? en.steps, tips: value.tips ?? en.tips }, changes };
}

/** Gate codes the house rules own: an import still carrying one of these errors is refused. */
export const HOUSE_CODES = new Set([
  'FORBIDDEN_INGREDIENT', 'FORBIDDEN_WORDING', 'MEAT_SUGGESTION', 'NOT_DRY_STAPLE', 'PORTION_80', 'DRINK_WATER',
]);

/* ---- engine rows ---- */

/** A source line measured in tablespoons ("2 Tbsp", "1 tbs", "2 tblsps", "3 tablespoons"). */
const SOURCE_TABLESPOON = /\b(?:tbsps?|tbs|tblsps?|tablespoons?)\b/i;
export const isSourceTablespoon = (orig) => typeof orig === 'string' && SOURCE_TABLESPOON.test(orig);

/**
 * Engine rows for the en ingredient entries; without `units` only the food match is resolved.
 * `spoon: 'AU'` reads a tablespoon line whose source line (`orig`) is itself in tablespoons as
 * the source's 20 ml Australian tablespoon (stored as the `AU tbsp` unit and weighed at 20 ml);
 * a tablespoon the rewrite chose for another source measure (a cup, teaspoons, a weight) stays
 * the US tablespoon. `foodById` weighs the line.
 */
export function buildRows(en, addLib, units, { spoon = null, foodById = null } = {}) {
  const { buildRow, selectMatch } = addLib;
  return en.ingredients.map((ing, i) => {
    if (!ing.en) throw new Error(`ingredient ${i + 1} has no "en" line`);
    const row = buildRow(ing.en);
    const scoreOf = (r) => r.candidates.find((c) => c.food.fdcId === r.selectedFdcId)?.score ?? -Infinity;
    if (ing.food) {
      const best = buildRow(ing.food).candidates[0];
      if (best && best.confidence !== 'low' && best.score >= scoreOf(row) && best.food.fdcId != null) {
        if (!row.candidates.some((c) => c.food.fdcId === best.food.fdcId)) row.candidates = [best, ...row.candidates];
        Object.assign(row, selectMatch(row, best.food.fdcId));
      }
    }
    if (ing.fdcId != null) Object.assign(row, selectMatch(row, ing.fdcId));
    if (!units) return row;
    if (spoon === 'AU' && isSourceTablespoon(ing.orig) && units.canonicalUnit(row.parsed.unitId ?? row.parsed.unit) === 'tablespoon') {
      row.parsed = { ...row.parsed, unit: 'AU tbsp', unitId: units.AU_TABLESPOON };
      const q = row.parsed.quantity2 != null ? (row.parsed.quantity + row.parsed.quantity2) / 2 : row.parsed.quantity;
      const est = units.toMetric(q, 'AU tbsp');
      row.milliliters = est.milliliters;
      row.grams = addLib.initialGrams(est, row.parsed, foodById?.get(row.selectedFdcId) ?? null);
    }
    const dim = units.classifyUnit(row.parsed.unitId ?? row.parsed.unit);
    // A mass line weighs itself; a volume line (a juice, a brine) takes the entry's own weight
    // over the engine's density estimate, and a count line takes it over the portion guess.
    if (ing.grams != null && (row.grams == null || dim !== 'mass')) row.grams = ing.grams;
    if (ing.forceGrams != null) row.grams = ing.forceGrams;
    if (ing.cooking) {
      const cooking = COOKING_SYNONYMS[ing.cooking] ?? ing.cooking;
      if (!COOKING_METHODS.has(cooking)) throw new Error(`unknown cooking method "${ing.cooking}" on "${ing.en ?? ing.raw}"`);
      row.cooking = cooking;
      row.userSetCooking = true;
    }
    if (ing.exclude) row.excludeFromNutrition = true;
    if (ing.proxyOk) row.proxyFdcId = row.selectedFdcId;
    if (ing.canned) row.canned = true;
    if (ing.infused) row.infused = true;
    // A line none of which is eaten (e.g. vinegar in poaching water) is left out of nutrition.
    if (ing.eatenFraction === 0) row.excludeFromNutrition = true;
    else if (typeof ing.eatenFraction === 'number') row.eatenFraction = ing.eatenFraction;
    return row;
  });
}

/**
 * Compile one translated recipe: house-rule fixes, engine rows, nutrition, validation and the
 * draft. `form` holds the importer's own fields (source, list, image, times); groups ride along
 * on the stored lines and `tips` follow the steps as the method's last steps. `spoon: 'AU'`
 * weighs the source's tablespoons as 20 ml Australian tablespoons (buildRows).
 */
export function compileRecipe(enIn, form, engine, foodById, { createdAt, replaces, today, spoon = null }) {
  const { addLib, house, units } = engine;
  const fixed = normalizeEn(enIn, house, foodById, addLib, form);
  const en = fixed.en;
  if (!en.title) throw new Error('en JSON has no title');
  const servings = addLib.clampServings(Number(en.servings));
  // The draft's inferred prep (a juiced line counts its juice share) feeds the macros too.
  const rows = addLib.withInferredPrep(buildRows(en, addLib, units, { spoon, foodById }), en.course ?? '', (en.steps ?? []).join('\n'));
  const fullForm = {
    ...addLib.EMPTY_FORM,
    title: en.title,
    description: en.description ?? '',
    cuisine: en.cuisine ?? '',
    course: en.course ?? '',
    servings,
    // The category derives from the course and ingredients; a translated recipe sets one only
    // to override that (a spoonable Drink), so a plain 'general' carries no information.
    nutriCategory: en.nutriCategory && en.nutriCategory !== 'general' ? en.nutriCategory : '',
    instructions: [...(en.steps ?? []), ...(en.tips ?? []).map((t) => t.trim()).filter(Boolean)].join('\n'),
    ...form,
  };
  const resolved = addLib.rowsToResolved(rows);
  const macro = addLib.computeNutrition(rows, servings, resolved);
  const validation = addLib.validateRows(rows, fullForm, resolved, macro);
  const method = addLib.validateMethod(fullForm.instructions);
  validation.errors.push(...method.errors);
  const houseErrors = validation.errors.filter((e) => HOUSE_CODES.has(e.code));
  const draft = addLib.buildDraft(fullForm, rows, macro, createdAt, replaces ? { computedAt: today, updatedAt: today } : {});
  const lineRows = rows.filter((r) => !r.parsed.isGroupHeader);
  lineRows.forEach((r, i) => {
    const group = en.ingredients[rows.indexOf(r)].group;
    if (group) draft.ingredients[i].group = group;
  });
  return { en, rows, macro, validation, houseErrors, fixes: fixed.changes, draft, form: fullForm };
}

/* ---- the build driver shared by the page-source importers ---- */

/** `--check` (default) / `--write` and `--ids a,b` of a build script; ids must match `idRe`. */
export function parseBuildArgs(argv, idRe) {
  const write = argv.includes('--write');
  if (write && argv.includes('--check')) throw new Error('pass --check or --write, not both');
  const i = argv.indexOf('--ids');
  let ids = null;
  if (i !== -1) {
    if (!argv[i + 1]) throw new Error('--ids needs a comma-separated list');
    ids = [...new Set(argv[i + 1].split(',').map((s) => s.trim()).filter(Boolean))];
    const bad = ids.filter((s) => !idRe.test(s));
    if (bad.length) throw new Error(`bad --ids: ${bad.join(', ')}`);
  }
  return { write, ids };
}

/**
 * Check or write every `<dataDir>/en/<id>.json` of an importer whose recipes come from fetched
 * pages (Medical Medium, Monash FODMAP). `buildOne(id, engine, foodById, existing, claimed,
 * today)` compiles one recipe (compileRecipe plus the importer's form fields) and returns it
 * with `id` and `pick` (chooseSlug). `rawPathOf(id)` names the raw page the id needs;
 * `excludedPath` is the importer's excluded-ids.json. Exits non-zero when a recipe fails or
 * is refused.
 */
export async function runImportBuild({ tag, dataDir, idRe, rawPathOf, excludedPath, sourceIdOf, buildOne, argv }) {
  const { write, ids: only } = parseBuildArgs(argv, idRe);
  const enDir = path.join(dataDir, 'en');
  const available = existsSync(enDir)
    ? readdirSync(enDir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).filter((s) => idRe.test(s)).sort()
    : [];
  const ids = only ?? available;
  const missing = ids.filter((id) => !available.includes(id) || !existsSync(rawPathOf(id)));
  if (missing.length) throw new Error(`no en/raw JSON for: ${missing.join(', ')}`);
  if (!ids.length) throw new Error(`nothing to build: ${path.relative(ROOT, enDir)}/ has no <id>.json`);

  const engine = compileEngine(tag);
  try {
    const foodById = primeFoods(engine);
    const foodDesc = (fdcId) => foodById.get(fdcId)?.description ?? '?';
    const existing = scanRecipes(sourceIdOf);
    const today = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, local
    // Recipes the owner removed are never rebuilt (excluded-ids.json).
    const excluded = new Set(Object.keys(readJson(excludedPath).ids));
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
      const label = `[${n + 1}/${targets.length}] ${id}`;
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
      for (const f of r.fixes) log(`${label} fixed: ${f}`);
      if (r.houseErrors.length) {
        log(`${label} REFUSED: breaks the house rules after auto-fix`);
        for (const e of r.houseErrors) log(`    ${e.code}: ${e.message}`);
        summary.refused.push(id);
        continue;
      }
      if (!r.pick.slug) {
        log(`${label} REFUSED: ${r.pick.reason}`);
        summary.refused.push(id);
        continue;
      }
      const mdPath = path.join(RECIPES, `${r.pick.slug}.md`);
      if (!r.pick.replaces && existsSync(mdPath)) {
        log(`${label} REFUSED: ${path.relative(ROOT, mdPath)} exists`);
        summary.refused.push(id);
        continue;
      }
      claimed.add(r.pick.slug);
      writeFileSync(mdPath, engine.markdown.toRecipeMarkdown(r.draft));
      summary.written++;
      log(`${label} wrote ${path.relative(ROOT, mdPath)}`);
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

/** Fold an importer's near-duplicate findings for a built recipe into its validation warnings. */
export function addDuplicateWarnings(r, engine, existing, pick, fallbackSlug) {
  const duplicates = engine.house
    .findDuplicateRecipes([{ slug: pick.slug ?? fallbackSlug, kifliId: null, ingredients: r.draft.ingredients }], existing.corpus.filter((c) => c.slug !== pick.slug))
    .map((d) => d.issue);
  r.validation.warnings.push(...duplicates.map(({ severity, ...issue }) => issue));
}

/* ---- reporting ---- */

export function report(r, foodDesc, sourceLabel) {
  const ours = r.macro.perServing.energyKcal;
  const theirs = r.form.sourceKcalPerServing;
  const diff = ours != null && theirs ? ` (${ours >= theirs ? '+' : ''}${Math.round(((ours - theirs) / theirs) * 100)} %)` : '';
  log(`\n■ ${r.id}  ${r.en.title}  →  ${r.pick.slug ? `${r.pick.slug}.md${r.pick.replaces ? ' (replaces own import)' : ''}` : `REFUSED: ${r.pick.reason}`}`);
  log(`  kcal/serving: ours ${ours ?? '-'} vs ${sourceLabel} ${theirs ?? '-'}${diff}  ·  ${r.form.servings} servings  ·  image ${r.hasImage ? 'yes' : r.draft.imageUrl ? 'linked' : 'no'}`);
  r.rows.forEach((row, i) => {
    if (row.parsed.isGroupHeader) return;
    const status = row.excludeFromNutrition ? 'EXCL' : row.selectedFdcId == null ? 'NOMATCH' : row.grams == null ? 'NOGRAMS' : 'ok';
    const food = row.selectedFdcId != null ? `${foodDesc(row.selectedFdcId)} [${row.selectedFdcId}]` : '—';
    log(
      `  ${status.padEnd(7)} ${String(row.grams ?? '-').padStart(6)} g  ${row.cooking.padEnd(9)} ${r.en.ingredients[i].en}  →  ${food}`,
    );
  });
  for (const f of r.fixes) log(`  fixed   ${f}`);
  for (const e of r.validation.errors) log(`  ERROR   ${e.code}: ${e.message}`);
  for (const w of r.validation.warnings) log(`  warn    ${w.code}: ${w.message}`);
}
