import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { indexReference, identityGi, variantKeys, resolveRef } from './lib/gi-identities.mjs';
import { nonGlycemicCarbOf, availableOf, carbTableOf } from './lib/gi-ngc.mjs';
import { suggestIdentity } from './lib/gi-identity-rules.mjs';
import { makeSuggester } from './lib/gi-suggest.mjs';
import { refCategoryFor } from './lib/gi-category.mjs';
import { formFor } from './lib/starch-forms.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
// The Atkinson tables, then the reviewed literature rows (src/data/gi-literature.json).
const reference = [...read('src/data/gi-reference.json'), ...read('src/data/gi-literature.json').rows];
const identities = read('src/data/gi-identities.json');
const foodIdentity = read('src/data/gi-food-identity.json');
const overrides = read('src/data/gi-overrides.json');
const fodmap = read('src/data/fodmap.json');
const scoring = read('src/data/food-scoring.json');
const foods = read('src/data/usda-foods.json');
const foodById = new Map(foods.map((f) => [String(f.fdcId), f]));
const index = indexReference(reference);

const usedIds = new Set();
for (const f of readdirSync(join(ROOT, 'src/content/recipes')).filter((x) => x.endsWith('.md'))) {
  for (const m of readFileSync(join(ROOT, 'src/content/recipes', f), 'utf8').matchAll(/fdcId:\s*(\d+)/g)) usedIds.add(m[1]);
}

describe('Atkinson reference table (build-gi.mjs)', () => {
  const rows = (t) => reference.filter((r) => r.t === t && !r.mean);
  it.each([['2021', 2091], ['2008', 1879], ['2008-A2', 2487]])('table %s numbers its rows without gaps up to %i', (t, last) => {
    const nos = [...new Set(rows(t).map((r) => r.no))].sort((a, b) => a - b);
    const first = nos[0];
    expect(nos.at(-1)).toBe(last);
    expect(nos.length).toBe(last - first + 1);
  });
  it('gives every row a food name, a category and a GI', () => {
    for (const r of reference) {
      expect(r.food?.length, JSON.stringify(r)).toBeGreaterThan(2);
      expect(r.cat, JSON.stringify(r)).toBeTruthy();
      expect(Number.isFinite(r.gi), JSON.stringify(r)).toBe(true);
    }
  });
  it('glues no row name to a heading or to the next row', () => {
    for (const r of reference.filter((x) => !x.mean)) {
      // "…tapioca) 11 White bread": a second row's number and name inside one name.
      expect(r.food, `${r.t}#${r.no}`).not.toMatch(/\)\s+\d{1,4}\s+[A-Z]/);
      // "Lentils, boiled Lentil, Asterix…": a multi-word subgroup heading run into the name.
      if (r.sub && /[ ,]/.test(r.sub) && r.food.startsWith(`${r.sub} `)) {
        expect(r.food.slice(r.sub.length + 1), `${r.t}#${r.no}`).not.toMatch(/^[A-Z]/);
      }
    }
  });
  it('recovers the nut, legume and grain rows glued together by the PDF layout', () => {
    expect(resolveRef(index, '2008#1324').food).toMatch(/peanut/i);
    expect(resolveRef(index, '2021|Barley, mean of 20 foods').gi).toBe(30);
    expect(reference.filter((r) => r.t === '2021' && r.cat === 'LEGUMES').length).toBeGreaterThan(30);
  });
  it('keeps the two brown rice rows the table prints (87 and 78) as plain rows, and WonderWhite once per study', () => {
    expect(resolveRef(index, '2021#620').gi).toBe(87);
    expect(resolveRef(index, '2021#622').gi).toBe(78);
    const wonder = reference.filter((r) => r.t === '2021' && !r.mean && /wonderwhite/i.test(r.food));
    expect(new Set(wonder.map((r) => r.no)).size).toBe(wonder.length);
  });
});

describe('GI food identities (gi-identities.json)', () => {
  it('resolves every citation and every variant', () => {
    for (const [key, id] of Object.entries(identities)) {
      expect(() => identityGi(index, id, key)).not.toThrow();
      expect(['measured', 'related', 'subgroup', 'minor']).toContain(id.basis);
      for (const v of variantKeys(id)) expect(identities[v], `${key} → ${v}`).toBeDefined();
    }
  });
  it('cites no brand row or GI-lowered variant in a subgroup median', () => {
    const BRAND = /™|®|\((?:[^()]*\b(?:ltd|pty|inc|limited|brands?|compan(?:y|ies)|group)\b[^()]*)\)/i;
    for (const id of Object.values(identities).filter((i) => i.stat === 'median')) {
      for (const ref of id.refs) {
        const row = resolveRef(index, ref);
        expect(row.food, ref).not.toMatch(/\b(low|reduced|decreased)[- ]GI\b|GI variant/i);
        if (!row.mean) expect(row.food, ref).not.toMatch(BRAND);
      }
    }
  });
  it('gives pearled barley the boiled-barley mean, not a barley flour bread', () => {
    expect(identityGi(index, identities.barley)).toBeGreaterThanOrEqual(25);
    expect(identityGi(index, identities.barley)).toBeLessThanOrEqual(30);
    expect(scoring['84000379'].gi).toBe(identityGi(index, identities.barley));
  });
});

describe('food-scoring.json GI fields (match-gi.mjs)', () => {
  const entries = Object.entries(scoring);
  it('gives every record that shares an identity the same GI, equal to the identity GI', () => {
    for (const [id, s] of entries) {
      if (!s.giIdentity) continue;
      expect(s.gi, `${id} ${s.giIdentity}`).toBe(identityGi(index, identities[s.giIdentity]));
    }
  });
  it('maps every food a recipe uses to a reviewed identity', () => {
    const unreviewed = [...usedIds].filter((id) => scoring[id]?.giUnreviewed);
    expect(unreviewed).toEqual([]);
    for (const [id, key] of Object.entries(foodIdentity)) expect(identities[key], id).toBeDefined();
  });
  it('gives GI 0 exactly to foods under 2.5 g glycemic carbohydrate per 100 g, and a cited GI above it', () => {
    for (const [id, s] of entries) {
      const food = foodById.get(id);
      if (!food) continue;
      const glycemic = availableOf(food.n ?? {}) - nonGlycemicCarbOf(food, fodmap[id], overrides[id]).ngc;
      if (glycemic >= 2.5 && s.giConfidence !== 'minor') {
        expect(s.gi, `${id} ${food.description}`).toBeGreaterThan(0);
        expect(s.giIdentity, id).toBeTruthy();
      } else if (glycemic >= 2.5) {
        // Herbs, spices, seasonings, leavening, coffee and tea: GI 0 as minor sources (Louie 2015; Sluik 2016).
        expect(s.gi).toBe(0);
        expect(identities[s.giIdentity].basis).toBe('minor');
      } else {
        expect(s.gi, `${id} ${food.description}`).toBe(0);
        expect(['low-carb', 'none']).toContain(s.giConfidence);
      }
    }
  });
  it('gives glucose, the reference food, GI 100 and no identity more than its tested rows allow', () => {
    expect(identityGi(index, identities.glucose)).toBe(100);
    expect(scoring['172184'].gi).toBe(100); // egg yolk: carbohydrate of egg is glucose
  });
  it('uses only the identity tiers', () => {
    const tiers = new Set(entries.map(([, s]) => s.giConfidence));
    for (const t of tiers) expect(['measured', 'related', 'subgroup', 'minor', 'low-carb', 'none']).toContain(t);
  });
  it('fixes the wrong-food matches', () => {
    for (const id of ['169097', '169916', '169917', '169918']) expect(scoring[id].giIdentity).toBe('orange');
    expect(scoring['169303'].giIdentity).not.toMatch(/sweet-potato/);
    expect(scoring['170026'].gi).toBe(identityGi(index, identities.potato));
  });
  it('gives carbohydrate foods with no tested relative their identity GI, not a flat value', () => {
    // Dried wakame takes the vegetable subgroup; dry yeast is a minor source (GI 0, Sluik 2016).
    expect(scoring['81009040'].gi).toBeGreaterThan(15);
    for (const id of ['175043', '81017083']) expect(scoring[id].giIdentity).toBe('minor-source');
  });
  it('gives instant oats their own higher GI and gnocchi the measured potato gnocchi', () => {
    expect(identityGi(index, identities['oats-instant'])).toBeGreaterThan(identityGi(index, identities['oats-rolled']));
    expect(resolveRef(index, '2008#1336').food).toMatch(/gnocchi/i);
    expect(identityGi(index, identities.gnocchi)).toBe(68);
  });
  it('cites lentils from the table\'s own boiled-lentil rows', () => {
    for (const id of ['172420', '174284']) {
      expect(scoring[id].giIdentity).toBe('lentils');
      expect(scoring[id].giSource).not.toMatch(/ISO\)/);
      expect(scoring[id].gi).toBeLessThan(25);
    }
  });
  it('gives lentils bought canned the tested canned value', () => {
    for (const id of ['172420', '174284', '84005178']) expect(scoring[id].giForms.canned, id).toMatchObject({ gi: 42, giIdentity: 'lentils-canned' });
  });
  it('reads brown-rice pasta from both rice-pasta tests, and raw peach and pineapple from every raw test', () => {
    expect(scoring['9000172']).toMatchObject({ gi: 72, giConfidence: 'related' });
    expect(scoring['169928'].gi).toBe(53);
    expect(scoring['169124'].gi).toBe(66);
    for (const ref of [...identities.peach.refs, ...identities.pineapple.refs]) expect(resolveRef(index, ref).food).toMatch(/^(Peach|Pineapple)\b(?!.*(canned|dried|juice))/);
  });
  it('calls a stand-in related, and only the tested food measured', () => {
    const basis = (id) => scoring[id].giConfidence;
    for (const id of ['170457', '171186', '172886', '9000121', '84003983', '84006497', '83110851']) expect(basis(id), foodById.get(id).description).toBe('related');
    for (const id of ['170545', '169655', '172790']) expect(basis(id), foodById.get(id).description).toBe('measured');
    expect(scoring['81001157'].giForms.biscuit.giConfidence).toBe('related'); // rice flour in a wheat biscuit's value
    expect(scoring['790085'].giForms.biscuit.giConfidence).toBe('measured');
  });
  it('carries the cooking, form and juice variants of an identity', () => {
    const potato = scoring['170026'];
    expect(potato.giCooking.baked.gi).toBeGreaterThan(potato.gi);
    expect(potato.giCooking.fried.gi).toBeDefined();
    expect(potato.giForms.mashed.gi).toBeDefined();
    expect(scoring['169097'].giForms.juice.giIdentity).toBe('orange-juice');
    expect(scoring['790085'].giForms.dough.gi).toBeLessThan(scoring['790085'].gi);
    expect(scoring['790085'].giForms.biscuit).toBeDefined();
  });
});

describe('non-glycemic carbohydrate (gi-ngc.mjs)', () => {
  const food = (id) => foodById.get(id);
  it('takes fructans out of a USDA allium and gives it the related-vegetable GI', () => {
    const { ngc } = nonGlycemicCarbOf(food('171325'), fodmap['171325']);
    expect(ngc).toBeGreaterThan(40);
    expect(scoring['171325'].ngc).toBeCloseTo(ngc, 2);
    expect(scoring['169230'].giIdentity).toBe('vegetables-other');
    expect(scoring['171325'].giIdentity).toBe('vegetables-other');
  });
  it('never takes a food below its measured sugars', () => {
    for (const [id, s] of Object.entries(scoring)) {
      if (!s.ngc || overrides[id]) continue; // a cited override may take everything
      const f = food(id);
      const avail = availableOf(f.n);
      expect(avail - s.ngc + 1e-6, id).toBeGreaterThanOrEqual(Math.min(avail, f.n.sugar_g ?? 0));
    }
  });
  it('subtracts nothing for a table that measures available carbohydrate or counts fructans as fibre', () => {
    const jp = foods.find((f) => carbTableOf(f) === 'JP-MEXT' && (fodmap[f.fdcId]?.v?.[0] ?? 0) > 1);
    expect(nonGlycemicCarbOf(jp, fodmap[jp.fdcId]).ngc).toBe(0);
    const bls = foods.find((f) => f.source === 'DE-BLS' && (fodmap[f.fdcId]?.v?.[0] ?? 0) > 1);
    expect(nonGlycemicCarbOf(bls, fodmap[bls.fdcId]).ngc).toBe(0);
  });
  it('takes lemon and lime citric acid out (Penniston 2008), unless the measured organic acids already are', () => {
    // Lime juice (USDA, by difference, no organic-acid value): the Penniston citric acid.
    expect(scoring['168156'].ngc).toBeGreaterThan(4);
    // Lemon juice carries its MEXT organic acids, already out of its carbohydrate (scripts/lib/organic-acids.mjs).
    const lemon = foods.find((f) => f.fdcId === 167747);
    expect(lemon.n.organicAcids_g).toBeGreaterThan(4);
    expect(scoring['167747'].ngc ?? 0).toBe(0);
  });
  it('applies the cited overrides', () => {
    for (const id of Object.keys(overrides)) {
      expect(overrides[id].reason.length).toBeGreaterThan(20);
      expect(scoring[id].gi).toBe(0);
    }
  });
  it('gives polyol-bearing foods the Livesey 2003 polyol GI', () => {
    expect(scoring['169118'].polyolGi).toBe(9); // pear: sorbitol
  });
});

describe('identity suggestions (review aid only)', () => {
  const suggest = makeSuggester(reference);
  it('ignores state words, so pearl barley meets boiled barley', () => {
    expect(suggest({ description: 'Barley, pearl, uncooked', category: 'Cereal Grains and Pasta' })[0].gi).toBe(30);
  });
  it('routes jam, chocolate, cocoa and nut butters to their own reference categories', () => {
    expect(refCategoryFor({ description: 'Jams and preserves', category: 'Sweets' })).toBe('FRUIT AND FRUIT PRODUCTS');
    expect(refCategoryFor({ description: 'Cocoa, dry powder, unsweetened', category: 'Sweets' })).toBe('SNACK FOODS AND CONFECTIONERY');
    expect(refCategoryFor({ description: 'Peanut butter, smooth style', category: 'Legumes and Legume Products' })).toBe('NUTS');
  });
  it('suggests identities by food, form and state', () => {
    const s = (description, category = '') => suggestIdentity({ description, category });
    expect(s('Rye crispbread')).toBe('crispbread-rye');
    expect(s('Oats, instant, dry')).toBe('oats-instant');
    expect(s('Tostada shells, corn')).toBe('taco-shell');
    expect(s('Tortillas, ready-to-bake or -fry, flour, shelf stable')).toBe('tortilla-wheat');
    for (const d of ['Salmonberries, raw', 'Lambsquarters, raw', 'Crabapples, raw', 'Pasta, egg, white, dried', 'Fish sauce, Thai (nam pla)', 'Veal stock', 'Egg custard']) {
      expect(s(d), d).not.toBe('glucose');
    }
    for (const d of ['Shrimp, raw', 'Egg, yolk, raw, fresh', 'Fish, salmon, Atlantic, raw']) expect(s(d), d).toBe('glucose');
    for (const d of ['Sugar, coffee crystals', 'Pickles, chowchow, with cauliflower onion mustard, sweet', 'Kombu tea powder', 'Karashi sumiso (mustard miso dressing)']) {
      expect(s(d), d).not.toBe('minor-source');
    }
    expect(s('Oats, rolled, uncooked')).toBe('oats-rolled');
    expect(s('Oat beverage, fluid, unfortified')).toBe('milk-oat');
    expect(s('Gnocchi, from potato, raw')).toBe('gnocchi');
    expect(s('Gnocchi, from semolina, raw')).toBe('semolina');
    expect(s('Sweet potato leaves, raw')).toBe('vegetables-other');
    expect(s('Spices, cumin seed', 'Spices and Herbs')).toBe('minor-source');
    expect(s('Seeds, pumpkin and squash seed kernels, dried', 'Nut and Seed Products')).toBe('nuts-seeds');
    expect(s('Plant-based cheese alternative, vegetable fat based, vegan')).toBe('starch-tapioca');
  });
});

describe('starch forms marked on recipe lines (set-starch-forms.mjs)', () => {
  const forms = { mashed: { gi: 79 }, biscuit: { gi: 50 } };
  it('marks a mashed potato and a cookie flour, and nothing else', () => {
    expect(formFor({ title: 'Colcannon', method: 'Mash the potatoes with the milk.', raw: '1 kg potatoes', forms, cooking: 'boiled' })).toBe('mashed');
    expect(formFor({ title: 'Oat cookies', method: '', raw: '100 g oat flour', forms, cooking: 'baked' })).toBe('biscuit');
    expect(formFor({ title: 'Buttermilk biscuits', method: '', raw: '100 g flour', forms, cooking: 'baked' })).toBeNull();
    expect(formFor({ title: 'Roast potatoes', method: 'Roast the potatoes with a potato masher nearby.', raw: '1 kg potatoes', forms, cooking: 'baked' })).toBeNull();
  });
});

describe('reviewed literature GI rows (gi-literature.json)', () => {
  const lit = read('src/data/gi-literature.json').rows;
  it('records each study with its DOI and an ISO 26642 method', () => {
    for (const r of lit) {
      expect(r.t).toBe('lit');
      expect(r.study).toMatch(/doi 10\./);
      expect(r.method).toMatch(/ISO 26642: n = (\d+)/);
      expect(Number(/n = (\d+)/.exec(r.method)[1])).toBeGreaterThanOrEqual(10);
      expect(r.method).toMatch(/glucose|white bread/);
      expect(r.method).toMatch(/(50|25) g available carbohydrate/);
    }
  });
  it('gives chickpea pasta the mean of Banza and the 100 % chickpea fusilli served fresh', () => {
    expect(identityGi(index, identities['pasta-chickpea'], 'pasta-chickpea')).toBe(Math.round((44 + 39) / 2));
  });
  it('treats soy sauce and rice vinegar as minor sources, miso and coconut aminos as carbohydrate sources', () => {
    expect(scoring['172473'].gi).toBe(0);
    expect(scoring['81017016'].gi).toBe(0);
    expect(scoring['81017044'].gi).toBe(98);
    expect(scoring['9000122'].giIdentity).toBe('coconut-aminos');
    expect(scoring['9000122'].gi).toBe(54);
  });
});
