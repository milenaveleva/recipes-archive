#!/usr/bin/env node
/**
 * Report merged foods that may be one food under two names: pairs where one name is the other's
 * plus one identity word (a qualifier such as "button", "flakes", "paste") while their water, protein and
 * fat pass the merge's twin test (water within 6 g or 12 %, protein and fat within 1.5 g or 30 %).
 * Recipe-used foods come first. Each pair is a candidate for a reviewed fold in
 * scripts/lib/tables/merge-overrides.json or a synonym in scripts/merge-tables.mjs; the report
 * changes nothing.
 *
 *   node scripts/report-similar-foods.mjs --merged <dir>/merged.json [--all]
 *
 * Without --all only pairs where at least one food is used by a recipe are printed. The report
 * goes to stdout (TSV: lines using the foods, the two fdcIds and names, the word that differs);
 * progress goes to stderr.
 */
import { readFileSync, readdirSync, writeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { nameKey } from './lib/tables/shared.mjs';

const log = (s) => writeSync(2, `${s}\n`);
const args = process.argv.slice(2);
const mergedFile = args.includes('--merged') ? args[args.indexOf('--merged') + 1] : null;
if (!mergedFile) throw new Error('--merged <dir>/merged.json is required');
const all = args.includes('--all');

const near = (a, b, abs, rel) => a == null || b == null || Math.abs(a - b) <= Math.max(abs, rel * Math.max(a, b));
const sameFood = (a, b) => near(a.water_g, b.water_g, 6, 0.12) && near(a.protein_g, b.protein_g, 1.5, 0.3) && near(a.fat_g, b.fat_g, 1.5, 0.3);
/** Words that name a state or form, not a qualifier of the same food: a pair differing by one is two forms. */
const FORM = new Set(['dried', 'dry', 'frozen', 'canned', 'cooked', 'boiled', 'roasted', 'toasted', 'fried', 'juice', 'oil', 'flour', 'powder', 'meal', 'starch', 'paste', 'sauce', 'puree', 'jam', 'syrup', 'concentrate', 'pickled', 'fermented', 'smoked', 'sprouted', 'sprout', 'leaf', 'seed', 'peel', 'skin', 'germ', 'bran', 'milk', 'cream', 'butter', 'drink']);

log(`reading ${mergedFile} …`);
const merged = JSON.parse(readFileSync(mergedFile, 'utf8'));
const RECIPES = fileURLToPath(new URL('../src/content/recipes/', import.meta.url));
const uses = new Map();
for (const f of readdirSync(RECIPES).filter((x) => x.endsWith('.md'))) {
  for (const m of readFileSync(RECIPES + f, 'utf8').matchAll(/fdcId: (\d+)/g)) uses.set(Number(m[1]), (uses.get(Number(m[1])) ?? 0) + 1);
}
const lineCount = (m) => [m.fdcId, ...m.aliases].reduce((s, id) => s + (uses.get(id) ?? 0), 0);

// Index every food under each of its keys with one word removed: two foods differing by one word meet there.
const byCategory = new Map();
for (const m of merged) {
  const words = nameKey(m.name ?? '').split(' ').filter(Boolean);
  if (words.length < 2) continue;
  const c = m.category ?? '';
  if (!byCategory.has(c)) byCategory.set(c, new Map());
  const idx = byCategory.get(c);
  for (let i = 0; i < words.length; i++) {
    const k = words.filter((_, j) => j !== i).join(' ');
    if (!idx.has(k)) idx.set(k, []);
    idx.get(k).push({ m, word: words[i] });
  }
  const whole = words.join(' ');
  if (!idx.has(whole)) idx.set(whole, []);
  idx.get(whole).push({ m, word: '' });
}
const seen = new Set();
const pairs = [];
for (const idx of byCategory.values()) {
  for (const group of idx.values()) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = group[i];
        const b = group[j];
        if (a.m === b.m) continue;
        // One name is the other plus one word; two names each with a word of their own are two foods.
        const differ = [a.word, b.word].filter(Boolean);
        if (differ.length !== 1 || FORM.has(differ[0])) continue;
        const id = [a.m.fdcId, b.m.fdcId].sort((x, y) => x - y).join('|');
        if (seen.has(id)) continue;
        seen.add(id);
        if (!sameFood(a.m.per100g ?? {}, b.m.per100g ?? {})) continue;
        const n = lineCount(a.m) + lineCount(b.m);
        if (!all && !n) continue;
        pairs.push({ n, a: a.m, b: b.m, differ: differ.join(' / ') });
      }
    }
  }
}
pairs.sort((x, y) => y.n - x.n || x.a.name.localeCompare(y.a.name));
log(`${pairs.length} candidate pairs${all ? '' : ' with a recipe-used food'}`);
process.stdout.write('lines\tfdcId A\tname A\tfdcId B\tname B\tdiffering word\n');
for (const p of pairs) process.stdout.write(`${p.n}\t${p.a.fdcId}\t${p.a.name}\t${p.b.fdcId}\t${p.b.name}\t${p.differ}\n`);
