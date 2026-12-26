#!/usr/bin/env node
/**
 * Re-match every stored recipe line with the current matcher and house rules and report the
 * lines whose stored food differs materially from what the line would get today: another USDA
 * category, or an energy density more than 3× apart (either way). Stale matches kept by an import
 * (a "red chilli" line on chili oil, a "white mushrooms" line on beech mushroom) show up here, so
 * stored lines are checked against the matcher and not only the other way round.
 *
 * A line marked `proxyOk` (a reviewed stand-in) and an excluded line are skipped. The report is a
 * review aid: it prints and never edits a recipe, and exits 0.
 *
 *   node scripts/rematch-report.mjs [--json <path>] [--all]
 *
 * `--all` lists every line whose food differs (not only the material differences). Progress goes
 * to stderr, the report to stdout.
 */
import { readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { compileEngine, primeFoods, RECIPES, log } from './lib/recipe-import.mjs';

const args = process.argv.slice(2);
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
const all = args.includes('--all');
/** Energy densities further apart than this factor are a material difference. */
export const ENERGY_RATIO = 3;

const engine = compileEngine('rematch');
try {
  const foodById = primeFoods(engine);
  const { addLib } = engine;
  const files = readdirSync(RECIPES).filter((f) => f.endsWith('.md'));
  log(`→ re-matching the lines of ${files.length} recipes…`);
  const cache = new Map();
  /** The food a line gets today: the matcher's pick, then the house rules' redirects. */
  const today = (raw, recipe) => {
    const key = raw;
    if (cache.has(key)) return cache.get(key);
    const row = addLib.buildRow(raw);
    let id = row.selectedFdcId;
    try {
      const { rows } = addLib.normalizeRows([row], { title: recipe.title ?? '', course: recipe.course ?? '', servings: recipe.servings ?? 1, instructions: '' });
      id = rows[0]?.selectedFdcId ?? id;
    } catch { /* a line the house rules cannot normalise alone keeps the matcher's pick */ }
    cache.set(key, id);
    return id;
  };
  const kcal = (f) => f?.n?.energyKcal ?? null;
  const findings = [];
  let checked = 0;
  files.forEach((file, i) => {
    if (i % 500 === 0) log(`  ${i}/${files.length}`);
    const text = readFileSync(path.join(RECIPES, file), 'utf8');
    const fm = /^---\n([\s\S]*?)\n---/.exec(text);
    if (!fm) return;
    const recipe = parseYaml(fm[1]);
    for (const ing of recipe.ingredients ?? []) {
      if (ing.excludeFromNutrition || ing.proxyOk || ing.fdcId == null || !ing.raw) continue;
      checked++;
      const now = today(ing.raw, recipe);
      if (now == null || now === ing.fdcId) continue;
      const a = foodById.get(ing.fdcId);
      const b = foodById.get(now);
      const ea = kcal(a);
      const eb = kcal(b);
      const otherCategory = (a?.category ?? '') !== (b?.category ?? '');
      const ratio = ea != null && eb != null ? Math.max(ea, eb) / Math.max(1, Math.min(ea, eb)) : null;
      const material = otherCategory || (ratio != null && ratio > ENERGY_RATIO);
      if (!material && !all) continue;
      findings.push({
        slug: file.slice(0, -3), raw: ing.raw,
        stored: { fdcId: ing.fdcId, description: a?.description ?? null, category: a?.category ?? null, kcal: ea },
        today: { fdcId: now, description: b?.description ?? null, category: b?.category ?? null, kcal: eb },
        why: [otherCategory ? 'category' : null, ratio != null && ratio > ENERGY_RATIO ? `energy ×${ratio.toFixed(1)}` : null].filter(Boolean).join(', ') || 'other record',
      });
    }
  });
  // Group by (stored food, today's food) so a stale match shared by many lines reads as one row.
  const groups = new Map();
  for (const f of findings) {
    const k = `${f.stored.fdcId}→${f.today.fdcId}`;
    if (!groups.has(k)) groups.set(k, { ...f, lines: 0, slugs: [] });
    const g = groups.get(k);
    g.lines++;
    if (g.slugs.length < 5) g.slugs.push(f.slug);
  }
  const rows = [...groups.values()].sort((x, y) => y.lines - x.lines);
  process.stdout.write(`${checked} stored lines checked; ${findings.length} lines (${rows.length} food pairs) differ${all ? '' : ' materially'} from today's match\n\n`);
  for (const g of rows) {
    process.stdout.write(`${String(g.lines).padStart(4)} × ${g.why}: "${g.raw}"\n       stored ${g.stored.fdcId} ${g.stored.description} (${g.stored.kcal} kcal)\n       today  ${g.today.fdcId} ${g.today.description} (${g.today.kcal} kcal)\n       e.g. ${g.slugs.join(', ')}\n`);
  }
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify(findings, null, 1));
} finally {
  rmSync(engine.outDir, { recursive: true, force: true });
}
