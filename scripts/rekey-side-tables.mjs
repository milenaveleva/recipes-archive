#!/usr/bin/env node
/**
 * Re-key every hand-kept table that names foods by fdcId to the merged food database
 * (scripts/merge-tables.mjs): each fdcId moves to the merged food it lives in
 * (scripts/lib/tables/home.mjs), an entry whose food has no merged home is dropped, and when
 * two entries land on one merged food the better one is kept. Every clash and every dropped
 * entry is printed.
 *
 *   node scripts/rekey-side-tables.mjs --merged <dir>/merged.json [--write]
 *
 * Without --write it only reports. Tables:
 *   - src/data/food-scoring.json — a clash keeps a published GI (high or medium confidence) over
 *     an estimate, the higher-confidence one of two published GIs, and between estimates the
 *     merged food's own entry (else the higher confidence: predicted > low > none);
 *   - src/data/flavonoid-crosswalk.json, food-nova-overrides.json, gi-food-identity.json,
 *     flavonoid-borrow.json, olive-phenolics.json (`foods`), juice-yields.json (keys and
 *     `juice` targets), nutrient-gap-fills.json, fii-aromatics.json (`foods` of each aromatic),
 *     phenol-crosswalk.json (values and `_absent` lists; an fdcId stays under its first name),
 *     ingredient-images.json (and its picture files, renamed with `git mv`),
 *     scripts/nutrient-gap-crosswalk.json, nutrient-gap-estimates.json and ingredient-images.json
 *     — a clash keeps the merged food's own entry, else the first.
 * Tables built from scratch by a script (polyphenols, beta-carotene, organic acids, FII food classes, FODMAP,
 * inflammation reference) are rebuilt instead, and the cooking-factor tables keep the USDA raw/cooked record
 * pairs they cite as evidence.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { homeMap } from './lib/tables/home.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const log = (s) => writeSync(2, `${s}\n`);
const args = process.argv.slice(2);
const mergedFile = args.includes('--merged') ? args[args.indexOf('--merged') + 1] : null;
if (!mergedFile) throw new Error('--merged <dir>/merged.json is required');
const WRITE = args.includes('--write');

const merged = JSON.parse(readFileSync(mergedFile, 'utf8'));
const home = homeMap(merged);
const names = new Map(merged.map((f) => [f.fdcId, f.name]));
const before = new Map(JSON.parse(readFileSync(`${ROOT}src/data/usda-foods.json`, 'utf8')).map((f) => [f.fdcId, f.description]));
const label = (id) => `${id} ${(before.get(Number(id)) ?? names.get(Number(id)) ?? '?').slice(0, 50)}`;
const isId = (k) => /^\d+$/.test(k);
const read = (rel) => JSON.parse(readFileSync(ROOT + rel, 'utf8'));

/**
 * Re-key one id-keyed object. `better(a, b, aOwn, bOwn)` (optional) returns true when entry a
 * beats entry b (aOwn / bOwn: the entry is the merged food's own); otherwise the merged food's own
 * entry wins, then the first. Non-id keys are kept as they are.
 */
function rekey(obj, tag, better) {
  const out = {};
  const from = {};
  const report = { moved: 0, lost: [], clashes: [] };
  for (const [k, v] of Object.entries(obj)) {
    if (!isId(k)) { out[k] = v; continue; }
    const to = home.get(Number(k));
    if (to == null) { report.lost.push(k); continue; }
    if (to !== Number(k)) report.moved++;
    const key = String(to);
    if (!(key in out)) { out[key] = v; from[key] = k; continue; }
    const own = (id) => Number(id) === to;
    const takeNew = better ? better(v, out[key], own(k), own(from[key])) : own(k) && !own(from[key]);
    report.clashes.push(`${label(takeNew ? k : from[key])} kept over ${label(takeNew ? from[key] : k)} → ${key}`);
    if (takeNew) { out[key] = v; from[key] = k; }
  }
  log(`${tag}: ${report.moved} moved, ${report.lost.length} dropped, ${report.clashes.length} clashes`);
  for (const id of report.lost) log(`  dropped ${label(id)}`);
  for (const c of report.clashes) log(`  clash: ${c}`);
  return { out, report, from };
}

/** One entry per line, in the original key order (`spaced` writes `{ "k": v }` objects). */
function lines(obj, spaced) {
  const one = (v) => (spaced ? JSON.stringify(v, null, 1).replace(/\n\s*/g, ' ') : JSON.stringify(v));
  return `{\n${Object.entries(obj).map(([k, v]) => `  ${JSON.stringify(k)}: ${one(v)}`).join(',\n')}\n}\n`;
}
const save = (rel, text) => { if (WRITE) writeFileSync(ROOT + rel, text); };

// ---- food-scoring.json: GI per food ----
{
  const CONF = ['high', 'medium', 'predicted', 'low', 'none'];
  const rank = (e) => (e.gi == null ? CONF.length : CONF.indexOf(e.giConfidence ?? 'none'));
  const scoring = read('src/data/food-scoring.json');
  // A published GI of the food (high or medium confidence) beats an estimate; between estimates
  // the merged food's own entry wins, being derived from the values the merged food keeps.
  const measured = (e) => e.gi != null && (e.giConfidence === 'high' || e.giConfidence === 'medium');
  const better = (a, b, aOwn, bOwn) => {
    if (measured(a) !== measured(b)) return measured(a);
    if (!measured(a) && aOwn !== bOwn) return aOwn;
    return rank(a) < rank(b);
  };
  const { out } = rekey(scoring, 'food-scoring.json', better);
  const ordered = Object.entries(out).sort((a, b) => Number(a[0]) - Number(b[0]));
  const line = (v) => JSON.stringify(v, null, 1).replace(/\n\s*/g, ' ');
  save('src/data/food-scoring.json', `{\n${ordered.map(([k, v]) => `  ${JSON.stringify(k)}: ${line(v)}`).join(',\n')}\n}\n`);
}

// ---- one-line-per-entry tables ----
for (const [rel, spaced] of [
  ['src/data/flavonoid-crosswalk.json', true],
  ['src/data/food-nova-overrides.json', true],
  ['src/data/gi-food-identity.json', false],
  ['src/data/flavonoid-borrow.json', true],
  ['src/data/nutrient-gap-fills.json', false],
  ['scripts/nutrient-gap-crosswalk.json', false],
  ['scripts/nutrient-gap-estimates.json', false],
]) {
  const { out } = rekey(read(rel), rel);
  save(rel, lines(out, spaced));
}

// ---- olive-phenolics.json: reviewed olive tyrosols under `foods` ----
{
  const olive = read('src/data/olive-phenolics.json');
  const { out } = rekey(olive.foods, 'olive-phenolics.json');
  const body = Object.entries(out).map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v, null, 1).replace(/\n\s*/g, ' ')}`).join(',\n');
  save('src/data/olive-phenolics.json', `{\n  "_doc": ${JSON.stringify(olive._doc)},\n  "foods": {\n${body}\n  }\n}\n`);
}

// ---- juice-yields.json: whole fruit → its juice record ----
{
  const { out } = rekey(read('src/data/juice-yields.json'), 'juice-yields.json');
  for (const [k, v] of Object.entries(out)) {
    if (!isId(k)) continue;
    const to = home.get(v.juice);
    if (to == null) { log(`  juice-yields: ${label(k)} loses its juice record ${label(v.juice)}`); delete out[k]; continue; }
    out[k] = { ...v, juice: to };
  }
  save('src/data/juice-yields.json', lines(out, true));
}

// ---- fii-aromatics.json: the fdcIds of each aromatic's forms ----
{
  const aro = read('src/data/fii-aromatics.json');
  for (const [name, a] of Object.entries(aro.aromatics)) a.foods = rekey(a.foods, `fii-aromatics.json ${name}`).out;
  const text = JSON.stringify(aro, null, 2)
    // Each food form on one line, as written by hand.
    .replace(/\{\n\s+"form": ("[^"]*"),\n\s+"doseG": ([\d.]+)\n\s+\}/g, '{ "form": $1, "doseG": $2 }')
    .replace(/"foods": \{\n\s+("\d+": \{[^}\n]*\})\n\s+\}/g, '"foods": { $1 }');
  save('src/data/fii-aromatics.json', `${text}\n`);
}

// ---- phenol-crosswalk.json: Phenol-Explorer name → fdcId(s) ----
{
  const cw = read('src/data/phenol-crosswalk.json');
  const seen = new Map();
  const place = (name, ids) => {
    const kept = [];
    for (const id of [ids].flat()) {
      const to = home.get(id);
      if (to == null) { log(`  phenol-crosswalk: dropped ${label(id)} (${name})`); continue; }
      if (seen.has(to) && seen.get(to) !== name) { log(`  phenol-crosswalk: ${label(id)} → ${to} already under "${seen.get(to)}"; left out of "${name}"`); continue; }
      seen.set(to, name);
      if (!kept.includes(to)) kept.push(to);
    }
    return kept;
  };
  let text = readFileSync(`${ROOT}src/data/phenol-crosswalk.json`, 'utf8');
  for (const [name, ids] of Object.entries(cw)) {
    if (name.startsWith('_')) continue;
    const kept = place(name, ids);
    const re = new RegExp(`^(\\s*${JSON.stringify(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: )[^\\n]*?(,?)$`, 'm');
    text = kept.length
      ? text.replace(re, (_, head, comma) => `${head}${kept.length === 1 ? kept[0] : JSON.stringify(kept).replace(/,/g, ', ')}${comma}`)
      : text.replace(new RegExp(`${re.source}\\n`, 'm'), '');
  }
  for (const [rule, ids] of Object.entries(cw._absent ?? {})) {
    if (rule.startsWith('_')) continue;
    const kept = place(`_absent.${rule}`, ids);
    text = text.replace(new RegExp(`^(\\s*"${rule}": )\\[[^\\]]*\\]`, 'm'), (_, head) => `${head}${JSON.stringify(kept).replace(/,/g, ', ')}`);
  }
  JSON.parse(text); // still valid JSON
  save('src/data/phenol-crosswalk.json', text);
}

// ---- ingredient pictures: manifest, overrides and the picture files ----
{
  const manifest = read('src/data/ingredient-images.json');
  const { out, from } = rekey(manifest, 'ingredient-images.json');
  const moves = [];
  const removals = [];
  for (const [k, v] of Object.entries(manifest)) {
    if (!isId(k) || !v.image) continue;
    const to = home.get(Number(k));
    if (to == null || from[String(to)] !== k) removals.push(v.image);
  }
  // A picture follows its entry to the new id; an entry that stays on its own id and shows
  // another food's picture (a `sameAs` override) keeps pointing at that file.
  const shown = new Set(Object.entries(out).filter(([k, v]) => from[k] === k && v.image).map(([, v]) => v.image));
  for (const [k, v] of Object.entries(out)) {
    if (!isId(k) || !v.image || v.image === `${k}.webp` || from[k] === k || shown.has(v.image)) continue;
    moves.push([v.image, `${k}.webp`]);
    out[k] = { ...v, image: `${k}.webp` };
  }
  const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
  log(`  pictures: ${moves.length} renamed, ${removals.length} removed`);
  if (WRITE) {
    const pic = (f) => `public/ingredients/${f}`;
    const kept = new Set(Object.values(out).map((v) => v.image));
    for (const f of removals) if (!kept.has(f) && existsSync(ROOT + pic(f))) execFileSync('git', ['rm', '-q', pic(f)], { cwd: ROOT });
    // Two passes through a temporary name, so a rename never lands on a file still to be moved.
    for (const [a] of moves) execFileSync('git', ['mv', pic(a), pic(`${a}.tmp`)], { cwd: ROOT });
    for (const [a, b] of moves) execFileSync('git', ['mv', pic(`${a}.tmp`), pic(b)], { cwd: ROOT });
    writeFileSync(`${ROOT}src/data/ingredient-images.json`, `${JSON.stringify(sorted, null, 2)}\n`);
  }
  const overrides = rekey(read('scripts/ingredient-images.json'), 'scripts/ingredient-images.json').out;
  save('scripts/ingredient-images.json', `${JSON.stringify(Object.fromEntries(Object.entries(overrides).sort(([a], [b]) => a.localeCompare(b))), null, 2)}\n`);
}

log(WRITE ? '✓ tables re-keyed' : '(report only — pass --write to re-key)');
