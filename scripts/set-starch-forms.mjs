#!/usr/bin/env node
/**
 * Mark the ingredient lines whose starch is eaten in a form with its own GI
 * (`starchForm`, src/content.config.ts), from the recipe's own words:
 *
 *   biscuit — a flour or oat line, baked, in a recipe whose title names a cookie or
 *             biscuit, when the food's identity has a measured biscuit value;
 *   mashed  — a potato line whose text says mashed, or whose method mashes the potato.
 *
 * Only a food that carries the form's GI (`giForms` in src/data/food-scoring.json) is
 * marked, and a line that already names a form keeps it. Cakes, breads and muffins keep
 * the bread value of their flour: the table has no matching cake identity per flour.
 *
 * Usage: node scripts/set-starch-forms.mjs [--write]   (default: dry-run list on stderr)
 */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { formFor } from './lib/starch-forms.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'src/content/recipes');
const WRITE = process.argv.includes('--write');
const log = (...a) => process.stderr.write(a.join(' ') + '\n');

const scoring = JSON.parse(readFileSync(join(ROOT, 'src/data/food-scoring.json'), 'utf8'));
const files = readdirSync(DIR).filter((f) => f.endsWith('.md'));
log(`Scanning ${files.length} recipes for biscuit and mashed starch lines…`);
let changedFiles = 0, changedLines = 0;
for (const f of files) {
  const text = readFileSync(join(DIR, f), 'utf8');
  const end = text.indexOf('\n---', 3);
  const front = text.slice(0, end);
  const method = text.slice(end);
  const title = /^title:\s*["']?(.*?)["']?$/m.exec(front)?.[1] ?? '';
  const lines = front.split('\n');
  const inserts = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^  - raw:/.test(lines[i])) continue;
    let j = i + 1;
    const block = {};
    while (j < lines.length && /^    \S/.test(lines[j])) {
      const m = /^    (\w+):\s*(.*)$/.exec(lines[j]);
      if (m) block[m[1]] = m[2].replace(/^["']|["']$/g, '');
      j++;
    }
    block.raw = lines[i].replace(/^  - raw:\s*/, '').replace(/^["']|["']$/g, '');
    if (block.starchForm || !block.fdcId || block.excludeFromNutrition === 'true') continue;
    const form = formFor({ title, method, raw: block.raw, item: block.item, cooking: block.cooking, forms: scoring[block.fdcId]?.giForms });
    if (form) inserts.push({ at: j, line: `    starchForm: ${form}`, desc: `${f}: ${block.raw} → ${form}` });
  }
  if (!inserts.length) continue;
  changedFiles++;
  changedLines += inserts.length;
  for (const ins of inserts) log(`  ${ins.desc}`);
  for (const ins of inserts.reverse()) lines.splice(ins.at, 0, ins.line);
  if (WRITE) writeFileSync(join(DIR, f), lines.join('\n') + method);
}
log(`${changedLines} lines in ${changedFiles} recipes${WRITE ? ' marked' : ' would be marked (dry-run — pass --write)'}.`);
