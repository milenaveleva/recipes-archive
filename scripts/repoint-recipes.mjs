#!/usr/bin/env node
/**
 * Re-point every recipe ingredient line (src/content/recipes/*.md) to the merged food its
 * fdcId lives in (scripts/lib/tables/home.mjs): the `fdcId:` line is rewritten in place, so the
 * line keeps its grams, note, proxy flag and every other field. A line re-pointed from a cooked
 * record to its raw food (a repoint-orphans.json reason ending "(cooking method on the line)")
 * that names no `cooking` method gets `cooking: boiled`, so the engine still scores it cooked.
 *
 *   node scripts/repoint-recipes.mjs --merged <dir>/merged.json [--write]
 *
 * Without --write it only reports. An fdcId with no merged home stops the run (exit 1) with the
 * lines that use it and the three merged foods whose names share most words with the line's item.
 */
import { readdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { homeMap, readOrphans } from './lib/tables/home.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RECIPES = `${ROOT}src/content/recipes/`;
const log = (s) => writeSync(2, `${s}\n`);
const args = process.argv.slice(2);
const mergedFile = args.includes('--merged') ? args[args.indexOf('--merged') + 1] : null;
if (!mergedFile) throw new Error('--merged <dir>/merged.json is required');
const WRITE = args.includes('--write');

const merged = JSON.parse(readFileSync(mergedFile, 'utf8'));
const orphans = readOrphans();
const home = homeMap(merged, orphans);
const COOKED_ON_LINE = /\(cooking method on the line\)\s*$/;

const words = (s) => new Set(String(s).toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2));
const candidates = (item) => {
  const q = words(item);
  return merged
    .map((f) => ({ f, s: [...words(f.name)].filter((w) => q.has(w)).length }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, 3)
    .map(({ f }) => `${f.fdcId} ${f.name}`);
};

const unresolved = [];
const counts = { lines: 0, moved: 0, cookingAdded: 0, files: 0 };
for (const file of readdirSync(RECIPES).filter((f) => f.endsWith('.md')).sort()) {
  const lines = readFileSync(RECIPES + file, 'utf8').split('\n');
  let changed = false;
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s+)fdcId: (\d+)\s*$/.exec(lines[i]);
    if (!m) continue;
    counts.lines++;
    const id = Number(m[2]);
    const to = home.get(id);
    // The ingredient block: from its "- raw:" line to the line before the next item or key.
    let start = i;
    while (start > 0 && !/^\s*- /.test(lines[start])) start--;
    let end = i;
    while (end + 1 < lines.length && lines[end + 1].startsWith(m[1]) && !/^\s*- /.test(lines[end + 1])) end++;
    const item = lines.slice(start, end + 1).map((l) => /^\s*-?\s*item: (.*)$/.exec(l)?.[1]).find(Boolean) ?? '';
    if (to == null) { unresolved.push({ file, id, item }); continue; }
    if (to === id) continue;
    lines[i] = `${m[1]}fdcId: ${to}`;
    counts.moved++;
    changed = true;
    const hasCooking = lines.slice(start, end + 1).some((l) => /^\s*cooking: /.test(l));
    if (!hasCooking && COOKED_ON_LINE.test(orphans[id]?.why ?? '')) {
      lines.splice(end + 1, 0, `${m[1]}cooking: boiled`);
      counts.cookingAdded++;
      log(`  ${file}: ${item} → ${to}, cooking: boiled added`);
    }
  }
  if (changed) {
    counts.files++;
    if (WRITE) writeFileSync(RECIPES + file, lines.join('\n'));
  }
}

if (unresolved.length) {
  log(`✗ ${unresolved.length} lines on an fdcId with no merged home:`);
  for (const u of unresolved) log(`  ${u.file}: ${u.item} (${u.id}) — candidates: ${candidates(u.item).join('; ')}`);
  process.exit(1);
}
log(`${counts.moved} of ${counts.lines} lines re-pointed in ${counts.files} recipes; cooking added to ${counts.cookingAdded}${WRITE ? '' : ' (report only — pass --write)'}`);
