#!/usr/bin/env node
/**
 * Build the records of the house vegetable stock: the stock cube the owner buys (Alnatura
 * BIO yeast-free vegetable stock cubes, kifli.hu product 58898, EAN 4104420028586: 6 cubes in a
 * 66 g pack, one 11 g cube to 500 ml of boiling water) and the broth made from it.
 *
 * The label gives one column, headed "per 100 g" on kifli.hu but by its values per 100 ml of
 * prepared broth: energy 15 kJ / 4 kcal, fat 0.5 g, saturates 0.2 g, carbohydrate 0.5 g, sugars
 * 0.5 g, fibre 0.5 g, protein 0.5 g, salt 1.1 g. The 0.5 g values are the label's "< 0.5 g"
 * (Regulation (EU) 1169/2011 rounding): taken at 0.5 they give 9.5 kcal by the EU factors, more
 * than the declared 4 kcal, so fat, carbohydrate (sugars and fibre with it) and protein are scaled
 * by one factor until their EU energy is the declared 4 kcal (× 4 / 9.5); the declared saturates
 * (0.2 g) stay, still below the scaled fat. Sodium = salt / 2.5. One cube makes 500 ml, so the
 * cube per 100 g is 500 / 100 × the per-100-ml column per 11 g. The label declares no water,
 * vitamins or minerals, and none are invented: the cube carries no water value, and the broth's
 * water is the added water (500 g per 511 g; the cube's own moisture is not declared).
 *
 * Each has a twin scored without salt (sodium 0), for lines that ask for a low-sodium or salt-free stock.
 *
 * The broth is cube + water at 11 g per 500 g, per 100 g: every cube value × 11 / 511. Its density
 * is taken as water's (1 g/ml): 11 g of solids in half a litre.
 *
 * FODMAP: no table measures the cube, so its fructans and GOS are estimated by recipe calculation
 * (Liljebo 2020), as for every mixed product with onion or garlic (scripts/lib/fodmap/composites.mjs
 * rules `alnatura-stock-cube` and `alnatura-stock-broth`): the label's 6.5 % onion, as dried onion,
 * plus its fried onion, listed after the leek and taken as 2 g of dried onion; leek, listed
 * between the 3.7 % carrot and the fried onion, taken as 3 g dried; garlic, after the dried herbs,
 * taken as 0.5 g dried; each times the bundled dried form's values (onion powder 171327, leek
 * freeze-dried 170485, garlic powder 171325, themselves the species medians per gram of dry matter),
 * on the category default of the soups-and-sauces category per gram of dry matter (the cube taken
 * as 97 g dry matter per 100 g, as a dehydrated stock). The broth is the cube diluted, × 11 / 511.
 *
 * Writes both records into src/data/custom-foods.json (merged as custom records by
 * scripts/merge-tables.mjs on every rebuild) and src/data/usda-foods.json (normalised as the bundle
 * writes them), and their entries into src/data/fodmap.json. Idempotent; progress goes to stderr.
 *
 * Usage: node scripts/build-alnatura-stock.mjs
 *   Then node scripts/build-fii-food-classes.mjs, node scripts/build-nutriscore-foods.mjs and
 *   node scripts/rescore-recipes.mjs.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { normalizeFood } from './usda-brands.mjs';
import { COMPOSITES } from './lib/fodmap/composites.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const log = (...a) => process.stderr.write(a.join(' ') + '\n');
const path = (p) => join(ROOT, 'src/data', p);
const sig = (x) => (x === 0 ? 0 : Number(x.toPrecision(4)));

export const CUBE_ID = 9000187;
export const BROTH_ID = 9000188;
/** The same cube and broth scored without their salt, for lines that ask for a low-sodium or salt-free stock and for a homemade stock the cube stands in for. */
export const SALT_FREE_CUBE_ID = 9000190;
export const SALT_FREE_BROTH_ID = 9000189;
/** One cube, g, and the broth it makes, g (500 ml of water at 1 g/ml). */
export const CUBE_G = 11;
export const WATER_G = 500;

/** The label column, per 100 ml of prepared broth. */
const LABEL = { energyKcal: 4, fat_g: 0.5, satFat_g: 0.2, availableCarb_g: 0.5, sugar_g: 0.5, fiber_g: 0.5, protein_g: 0.5, salt_g: 1.1 };
/** EU energy of the label's components taken at face value (Regulation (EU) 1169/2011 Annex XIV). */
const labelKcal = 9 * LABEL.fat_g + 4 * LABEL.availableCarb_g + 2 * LABEL.fiber_g + 4 * LABEL.protein_g;
const scale = LABEL.energyKcal / labelKcal;
/** Per 100 ml of broth → per 100 g of cube: one cube makes 500 ml. */
const toCube = WATER_G / 100 / CUBE_G * 100;

const per100ml = {
  fat_g: LABEL.fat_g * scale,
  satFat_g: LABEL.satFat_g,
  availableCarb_g: LABEL.availableCarb_g * scale,
  sugar_g: LABEL.sugar_g * scale,
  fiber_g: LABEL.fiber_g * scale,
  protein_g: LABEL.protein_g * scale,
  sodium_mg: (LABEL.salt_g / 2.5) * 1000,
};
if (per100ml.satFat_g > per100ml.fat_g) throw new Error('declared saturates exceed the scaled fat');
log(`  label energy at face value ${labelKcal} kcal → scale ${scale.toFixed(4)} to the declared ${LABEL.energyKcal} kcal`);

/** Zero by nature for a plant-and-palm-oil product made without hydrogenation or fermentation. */
const ZERO = { cholesterol_mg: 0, transFat_g: 0, alcohol_g: 0, caffeine_mg: 0, epa_g: 0, dha_g: 0, vitB12_ug: 0, vitD_ug: 0, polyol_g: 0 };

const cubeN = {
  protein_g: sig(per100ml.protein_g * toCube),
  fat_g: sig(per100ml.fat_g * toCube),
  satFat_g: sig(per100ml.satFat_g * toCube),
  carbs_g: sig((per100ml.availableCarb_g + per100ml.fiber_g) * toCube),
  sugar_g: sig(per100ml.sugar_g * toCube),
  fiber_g: sig(per100ml.fiber_g * toCube),
  sodium_mg: sig(per100ml.sodium_mg * toCube),
  ...ZERO,
};
const dilution = CUBE_G / (CUBE_G + WATER_G);
const brothN = Object.fromEntries(Object.entries(cubeN).map(([k, v]) => [k, sig(v * dilution)]));
brothN.water_g = sig((WATER_G / (CUBE_G + WATER_G)) * 100);

const PRODUCT = 'Alnatura BIO yeast-free vegetable stock cubes (kifli.hu 58898, EAN 4104420028586; sea salt, palm oil, wholegrain rice flour, onion 6.5 %, carrot 3.7 %, leek, fried onion, parsley, lovage, garlic, turmeric, nutmeg, black pepper)';
const LABEL_NOTE = 'label per 100 ml prepared broth: 4 kcal, fat < 0.5 g, saturates 0.2 g, carbohydrate < 0.5 g, sugars < 0.5 g, fibre < 0.5 g, protein < 0.5 g, salt 1.1 g; the "< 0.5 g" fat, carbohydrate (with its sugars and fibre) and protein scaled × 4/9.5 so their EU energy is the declared 4 kcal; sodium = salt / 2.5; no water, vitamins or minerals declared';

const custom = [
  {
    fdcId: CUBE_ID,
    description: 'Stock cube, vegetable, yeast-free, organic (Alnatura)',
    category: 'Soups, Sauces, and Gravies',
    nova: 3,
    portions: [{ label: '1 cube', grams: CUBE_G }],
    n: cubeN,
    source: `${PRODUCT}: ${LABEL_NOTE}; per 100 g of cube = the label × 500/100 per 11 g cube (one cube to 500 ml)`,
  },
  {
    fdcId: BROTH_ID,
    description: 'Vegetable broth, prepared from Alnatura organic stock cube (1 cube per 500 ml)',
    category: 'Soups, Sauces, and Gravies',
    nova: 3,
    portions: [{ label: '1 cup', grams: 236.6 }],
    n: brothN,
    source: `${CUBE_ID} (${PRODUCT}) dissolved at one 11 g cube per 500 g water: every value × 11/511, water the added 500 g per 511 g; density taken as water's (1 g/ml); ${LABEL_NOTE}`,
  },
];

/** The salt-free twins: every value of the cube and broth but sodium, which is all the cube's sea salt (the vegetables of one cube carry well under 1 mg); the mass is kept, so one cube still makes 500 ml. */
const SALT_NOTE = 'scored without salt: the record above with sodium 0, since the sodium is the added sea salt (the dried vegetables of one cube carry well under 1 mg); mass kept so one cube still makes 500 ml';
custom.push(
  { ...custom[0], fdcId: SALT_FREE_CUBE_ID, description: 'Stock cube, vegetable, yeast-free, organic (Alnatura), scored without salt', n: { ...custom[0].n, sodium_mg: 0 }, source: `${CUBE_ID} ${SALT_NOTE}; ${custom[0].source}` },
  { ...custom[1], fdcId: SALT_FREE_BROTH_ID, description: 'Vegetable broth, prepared from Alnatura organic stock cube (1 cube per 500 ml), scored without salt', n: { ...custom[1].n, sodium_mg: 0 }, source: `${BROTH_ID} ${SALT_NOTE}; ${custom[1].source}` },
);

log('→ writing custom-foods.json…');
{
  const ids = new Set(custom.map((c) => c.fdcId));
  const lines = readFileSync(path('custom-foods.json'), 'utf8').split('\n').filter((l) => ![...ids].some((id) => l.startsWith(`  {"fdcId":${id},`)));
  const close = lines.lastIndexOf(']');
  let prev = close - 1;
  while (prev >= 0 && lines[prev].trim() === '') prev--;
  lines[prev] = lines[prev].replace(/,?$/, ',');
  lines.splice(close, 0, custom.map((c) => '  ' + JSON.stringify(c)).join(',\n'));
  const next = lines.join('\n');
  JSON.parse(next);
  writeFileSync(path('custom-foods.json'), next);
}

log('→ writing usda-foods.json…');
{
  // The reviewed NOVA group of each record (food-nova-overrides.json) is kept over the name rules.
  const bundled = custom.map((c) => ({ ...normalizeFood({ ...c }), nova: c.nova }));
  const ids = new Set(custom.map((c) => c.fdcId));
  const lines = readFileSync(path('usda-foods.json'), 'utf8').split('\n').filter((l) => ![...ids].some((id) => l.startsWith(`  {"fdcId":${id},`)));
  const close = lines.lastIndexOf(']');
  let prev = close - 1;
  while (prev >= 0 && lines[prev].trim() === '') prev--;
  lines[prev] = lines[prev].replace(/,?$/, ',');
  lines.splice(close, 0, bundled.map((f) => '  ' + JSON.stringify(f)).join(',\n'));
  const next = lines.join('\n');
  JSON.parse(next);
  writeFileSync(path('usda-foods.json'), next);
  for (const f of bundled) log(`  ${f.fdcId} ${f.description}: ${f.n.energyKcal} kcal, sodium ${f.n.sodium_mg} mg per 100 g`);
}

log('→ writing fodmap.json…');
{
  const fodmap = JSON.parse(readFileSync(path('fodmap.json'), 'utf8'));
  const cat = JSON.parse(readFileSync(join(ROOT, 'scripts/lib/fodmap/category-defaults.json'), 'utf8')).categories['Soups, Sauces, and Gravies'].fields;
  const FIELDS = ['fructan_g', 'gos_g', 'fructose_g', 'glucose_g', 'lactose_g', 'sorbitol_g', 'mannitol_g'];
  /** Dried allium forms whose bundled values stand for the composite ingredients. */
  const DRIED = { 'onion-powder': 171327, 'leek-dry': 170485, 'garlic-powder': 171325 };
  const CUBE_DM = 97;
  const rule = (id) => COMPOSITES.find((c) => c[0] === id)[2];
  const base = FIELDS.map((f) => (cat[f]?.dm ?? 0) * CUBE_DM);
  const cube = [...base];
  for (const [key, g] of Object.entries(rule('alnatura-stock-cube'))) {
    const v = fodmap[String(DRIED[key])].v;
    cube[0] += (g / 100) * v[0];
    cube[1] += (g / 100) * v[1];
  }
  const r4 = (x) => Math.round(x * 1e4) / 1e4;
  const entry = (v) => ({ v: v.map(r4), q: 'eeeeeee', c: 'other' });
  fodmap[CUBE_ID] = entry(cube);
  fodmap[`${CUBE_ID}:low-fodmap`] = entry(base);
  fodmap[BROTH_ID] = entry(cube.map((x) => x * dilution));
  fodmap[`${BROTH_ID}:low-fodmap`] = entry(base.map((x) => x * dilution));
  fodmap[SALT_FREE_CUBE_ID] = fodmap[CUBE_ID];
  fodmap[`${SALT_FREE_CUBE_ID}:low-fodmap`] = fodmap[`${CUBE_ID}:low-fodmap`];
  fodmap[SALT_FREE_BROTH_ID] = fodmap[BROTH_ID];
  fodmap[`${SALT_FREE_BROTH_ID}:low-fodmap`] = fodmap[`${BROTH_ID}:low-fodmap`];
  writeFileSync(path('fodmap.json'), `${JSON.stringify(fodmap)}\n`);
  log(`  cube fructan ${r4(cube[0])} g, GOS ${r4(cube[1])} g per 100 g; broth fructan ${r4(cube[0] * dilution)} g`);
}
log(`✓ stock cube ${CUBE_ID} and broth ${BROTH_ID}, salt-free ${SALT_FREE_CUBE_ID} and ${SALT_FREE_BROTH_ID}`);
