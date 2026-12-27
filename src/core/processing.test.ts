import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  computeProcessing,
  identityText,
  MINIMAL_GOOD,
  NOVA_CAPS,
  NOVA_MARKERS,
  novaFromText,
  promoteNova,
  UPF_HIGH_PCT,
  UPF_MINIMAL_MAX_PCT,
  type NovaGroup,
  type ProcessingItem,
} from './processing';

describe('computeProcessing', () => {
  it('returns undefined when nothing is classifiable', () => {
    expect(computeProcessing([])).toBeUndefined();
    // A food with energy but no NOVA group can't be placed.
    expect(computeProcessing([{ energyKcal: 200, nova: null }])).toBeUndefined();
    // A classified food with no usable energy contributes no weight.
    expect(computeProcessing([{ energyKcal: null, nova: 1 }])).toBeUndefined();
    expect(computeProcessing([{ energyKcal: 0, nova: 1 }])).toBeUndefined();
  });

  it('weights NOVA shares by energy, not by ingredient count', () => {
    // One energy-dense NOVA-1 food vs. three trivial NOVA-4 foods: energy wins.
    const items: ProcessingItem[] = [
      { energyKcal: 900, nova: 1 },
      { energyKcal: 10, nova: 4 },
      { energyKcal: 10, nova: 4 },
      { energyKcal: 10, nova: 4 },
    ];
    const r = computeProcessing(items)!;
    expect(r.minimallyProcessedPct).toBeCloseTo(96.8, 1);
    expect(r.ultraProcessedPct).toBeCloseTo(3.2, 1);
    expect(r.band).toBe('minimally-processed');
  });

  it('bundles groups 1+2 into the minimally-processed headline; pct sums to ~100', () => {
    const r = computeProcessing([
      { energyKcal: 50, nova: 1 },
      { energyKcal: 30, nova: 2 },
      { energyKcal: 15, nova: 3 },
      { energyKcal: 5, nova: 4 },
    ])!;
    expect(r.minimallyProcessedPct).toBeCloseTo(80, 1); // 50+30 of 100
    expect(r.ultraProcessedPct).toBeCloseTo(5, 1);
    expect(r.pct).toEqual({ n1: 50, n2: 30, n3: 15, n4: 5 });
    const sum = r.pct.n1 + r.pct.n2 + r.pct.n3 + r.pct.n4;
    expect(sum).toBeCloseTo(100, 1);
  });

  it('bands by NOVA 4 share first, then needs both a sub-threshold UPF share and a NOVA 1+2 majority for minimally', () => {
    const band = (n1: number, n3: number, n4 = 0) =>
      computeProcessing([
        { energyKcal: n1, nova: 1 },
        { energyKcal: n3, nova: 3 },
        { energyKcal: n4, nova: 4 },
      ])!.band;
    expect(band(100 - UPF_HIGH_PCT, 0, UPF_HIGH_PCT)).toBe('highly-processed'); // exactly at the cut-off
    expect(band(100, 0, UPF_HIGH_PCT - 0.5)).toBe('moderately-processed');
    // "Minimally processed" carries no meaningful ultra-processed energy: a 10 % UPF share is out.
    expect(band(90, 0, UPF_MINIMAL_MAX_PCT)).toBe('moderately-processed');
    expect(band(90.5, 0, UPF_MINIMAL_MAX_PCT - 0.5)).toBe('minimally-processed');
    // A majority of energy from NOVA 1+2 is needed; a dish mostly NOVA 3 (canned legumes,
    // cheese, bread) with no NOVA 4 is processed, not ultra-processed.
    expect(band(MINIMAL_GOOD, 100 - MINIMAL_GOOD)).toBe('moderately-processed'); // a tie is not a majority
    expect(band(MINIMAL_GOOD + 1, 100 - MINIMAL_GOOD - 1)).toBe('minimally-processed');
    expect(band(0, 100)).toBe('moderately-processed');
    expect(band(70, 0, UPF_HIGH_PCT)).toBe('highly-processed'); // a UPF share outranks a whole-food share
  });

  it('flags an ultra-processed line whatever its energy and lists unclassified lines', () => {
    const r = computeProcessing([
      { energyKcal: 500, nova: 1, name: 'chickpeas' },
      { energyKcal: 0, nova: 4, name: 'liquid smoke' },
      { energyKcal: null, nova: 4, name: 'stevia' },
      { energyKcal: null, nova: null, name: 'mini marshmallows' },
    ])!;
    expect(r.ultraProcessedPct).toBe(0);
    expect(r.band).toBe('minimally-processed');
    expect(r.containsUltraProcessed).toBe(true);
    expect(r.ultraProcessedIngredients).toEqual(['liquid smoke', 'stevia']);
    expect(r.unclassified).toEqual(['mini marshmallows']);
    const plain = computeProcessing([{ energyKcal: 100, nova: 1, name: 'rice' }])!;
    expect(plain.containsUltraProcessed).toBe(false);
    expect(plain.ultraProcessedIngredients).toEqual([]);
    expect(plain.unclassified).toEqual([]);
  });

  it('excludes unclassified and energy-less items from the denominator', () => {
    // The null-nova 1000 kcal must not dilute the shares of the classified foods.
    const r = computeProcessing([
      { energyKcal: 80, nova: 1 },
      { energyKcal: 20, nova: 4 },
      { energyKcal: 1000, nova: null },
      { energyKcal: null, nova: 3 },
    ])!;
    expect(r.minimallyProcessedPct).toBeCloseTo(80, 1);
    expect(r.ultraProcessedPct).toBeCloseTo(20, 1);
  });
});

describe('NOVA text markers', () => {
  it('flags ultra-processed products (NOVA 4) from the original line', () => {
    for (const line of [
      '200 g ladyfingers',
      '24 savoiardi biscuits',
      '300 g puff pastry',
      '200 g wonton wrappers',
      '1 vegetable stock cube',
      '2 tsp bouillon powder',
      '1 pack instant noodles',
      '1 can (400 ml) coconut milk',
      '1/2 tsp liquid smoke',
      '1 tsp stevia',
      '1/4 tsp xanthan gum',
      '150 g strawberry-flavoured yoghurt',
      '50 g margarine',
      '4 pork sausages',
      '400 g vegan mascarpone-style cream',
      '100 g plant-based cheese',
      '2 tbsp dairy-free butter',
      '2 tbsp truffle oil or truffle paste',
      '150 g gluten-free flour',
      '4 slices whole-grain gluten-free bread, toasted',
    ]) {
      expect(novaFromText(line), line).toBe(4);
    }
  });

  it('flags cured, smoked, canned and cheese-type foods as processed (NOVA 3)', () => {
    for (const line of [
      '4 slices smoked salmon',
      '100 g prosciutto',
      '150 g bacon lardons',
      '1 can (400 g) chickpeas, drained',
      '2 tins chopped tomatoes',
      'canned tuna',
      '50 g parmesan, grated',
      '200 g feta cheese',
      '3 cloves pickled garlic',
      '1 handful roasted salted pistachios',
      '1 tbsp basil pesto',
      '2 tbsp hummus',
      '2 tbsp Thai red curry paste', // most retail curry-paste labels carry no cosmetic additive
      '1 can chopped tomatoes, juice reserved', // "juice" in another role keeps the can marker
      '2 tins tomatoes with their juice',
      'chickpeas (1 can, drained, liquid saved for the aquafaba)', // a parenthetical is read, only its use clause dropped
    ]) {
      expect(novaFromText(line), line).toBe(3);
    }
  });

  it('leaves whole foods, seasonings and look-alike words unmarked', () => {
    for (const line of [
      '1 tsp smoked paprika',
      'paprika, to taste (can be smoked)',
      '20 g salted butter',
      '1 tsp instant yeast',
      '1 tbsp instant coffee',
      '1 can (400 g) chopped tomatoes, no salt added',
      '400 g tomatoes in their own juice',
      '1 cup canned pineapple juice',
      '200 g quark (curd cheese)', // quark is soured, strained milk (NOVA 1), not a salted cheese
      '1 tsp extra virgin olive oil, for the tin', // a use clause does not describe the ingredient
      '11 tbsp extra virgin olive oil (plus a little for the tin)',
      '70 g peanut butter, for the hummus',
      '1 tsp unflavoured gelatine',
      '125 g gluten-free oat flour', // a single gluten-free grain, not a blend
      'yoghurt (optional; a plant-based alternative works too)',
      '1500 ml fish stock',
      '200 g cheesecake base', // "cheese" only as part of another word
      '2 graham crackers',
      '400 g chicken breast',
      '',
    ]) {
      expect(novaFromText(line), line).toBeNull();
    }
    expect(novaFromText(null)).toBeNull();
  });

  it('promotes a lower generic match, never demotes, and leaves unclassified foods alone', () => {
    expect(promoteNova(1, '300 g puff pastry')).toBe(4); // flour/fat generic → ready-made pastry
    expect(promoteNova(1, '4 slices smoked salmon')).toBe(3); // raw salmon → smoked
    expect(promoteNova(4, '1 can chickpeas')).toBe(4); // never lowered by a weaker marker
    expect(promoteNova(3, '200 g feta cheese')).toBe(3);
    expect(promoteNova(1, '400 g chicken breast')).toBe(1);
    expect(promoteNova(null, '1 tbsp basil pesto')).toBeNull();
    // An unmatched line is placed only when it names an ultra-processed product.
    expect(promoteNova(null, '300 g puff pastry')).toBe(4);
    expect(promoteNova(2, undefined)).toBe(2);
  });

  it('defers to the matched food when it already is the product the marker names', () => {
    // The reviewed canned record (no salt, 5 mg/100 g sodium) is NOVA 1; a "can" line matched
    // to it stays 1, while the same line matched to fresh tomatoes reads as a salted can.
    expect(promoteNova(1, '1 can (400 g) chopped tomatoes', 'Tomatoes, canned, whole contents')).toBe(1);
    expect(promoteNova(1, '1 can (400 g) chopped tomatoes', 'Tomatoes, red, ripe, raw, year round average')).toBe(3);
    // The reviewed curry-paste record decides a curry-paste line.
    expect(promoteNova(3, '2 tbsp Thai red curry paste', 'Thai red curry paste')).toBe(3);
    // A stock-cube or broth line matched to the label-reviewed house cube or broth keeps its group.
    expect(promoteNova(3, '2 vegetable stock cubes', 'Stock cube, vegetable, yeast-free, organic (Alnatura)')).toBe(3);
    // Plain cheddar, gouda and Edam are processed foods; a coloured cheddar and processed cheese are not plain.
    const CHEDDAR = 'Cheese, cheddar (Includes foods for USDA\'s Food Distribution Program)';
    for (const line of ['150 g cheddar, grated', '4 slices cheddar cheese', '50 g sharp cheddar, with red onion']) expect(promoteNova(3, line, CHEDDAR), line).toBe(3);
    for (const line of ['100 g red cheddar', '100 g orange mature cheddar, grated', '4 processed cheese slices', '4 slices processed cheddar cheese', '2 slices American cheese']) expect(promoteNova(3, line, CHEDDAR), line).toBe(4);
    // A plant-based yogurt line matched to a reviewed soy yogurt keeps the record's group.
    expect(promoteNova(4, '200 g plant-based yogurt', 'Plain fermented soy dessert (yogourt), unsweetened')).toBe(4);
    expect(promoteNova(3, '200 g plant-based sour cream', 'Soy dessert, plain, no added sugars, not fortified')).toBe(3);
    expect(promoteNova(1, '200 g plant-based yogurt', 'Yogurt, plain, whole milk')).toBe(4);
    // Canned coconut cream matched to the fresh pressed cream is the thickened canned product.
    expect(promoteNova(1, '1 can coconut cream', 'Nuts, coconut cream, raw (liquid expressed from grated meat)')).toBe(4);
  });

  it('caps a sourdough bread matched to a commercial-bread record at NOVA 3', () => {
    expect(promoteNova(4, '2 slices whole-wheat sourdough bread', 'Bread, whole-wheat, commercially prepared')).toBe(3);
    expect(promoteNova(4, '2 slices whole-wheat bread', 'Bread, whole-wheat, commercially prepared')).toBe(4);
    expect(promoteNova(1, '100 g sourdough starter', 'Flour, wheat, all-purpose')).toBe(1);
    expect(NOVA_CAPS.length).toBeGreaterThan(0);
  });
});

describe('text markers agree with the reviewed food classifications (one source of truth)', () => {
  const overrides = JSON.parse(readFileSync(new URL('../data/food-nova-overrides.json', import.meta.url), 'utf8')) as Record<
    string,
    { nova: NovaGroup; reason: string }
  >;
  const foods = JSON.parse(readFileSync(new URL('../data/usda-foods.json', import.meta.url), 'utf8')) as {
    fdcId: number;
    description: string;
    n: { sodium_mg?: number };
  }[];
  const reviewed = foods.filter((f) => overrides[String(f.fdcId)]?.nova != null);
  /**
   * Products the owner buys whose own label was reviewed below the marker's default for their kind:
   * the house stock cube (sea salt, palm oil, rice flour, dried vegetables, herbs and spices; no yeast
   * extract, flavouring or other cosmetic additive, so NOVA 3 by Monteiro 2019's ingredient test) and
   * the broth made from it. A line matched to them takes their reviewed group, as the marker defers.
   */
  const LABEL_REVIEWED = new Set([9000187, 9000188, 9000189, 9000190, 82019693, 87006987, 95139627]);
  const containerMarker = NOVA_MARKERS.find((m) => m.byAdditions)!;

  it('groups plain cheddar, gouda and Edam as processed, reduced-fat cheddar as ultra-processed', () => {
    for (const id of ['173414', '87000109', '84002448']) expect(overrides[id].nova, id).toBe(3);
    expect(overrides['171292'].nova).toBe(4);
  });

  it('reading a reviewed food\'s own name never puts it above its reviewed group', () => {
    const conflicts: string[] = [];
    for (const f of reviewed) {
      if (LABEL_REVIEWED.has(f.fdcId)) continue;
      const g = novaFromText(f.description);
      const group = overrides[String(f.fdcId)].nova;
      if (g == null || g <= group) continue;
      // A canned record is grouped by what was added: no added salt (≤ 70 mg/100 g sodium) keeps it in group 1.
      const onlyContainer = !NOVA_MARKERS.some((m) => m !== containerMarker && m.re.test(identityText(f.description)));
      if (onlyContainer && (f.n.sodium_mg ?? Infinity) <= 70) continue;
      conflicts.push(`${f.fdcId} ${f.description}: marker ${g} > reviewed ${group}`);
    }
    expect(conflicts).toEqual([]);
  });

  it('every reviewed record a marker defers to has at least that marker\'s group', () => {
    const conflicts: string[] = [];
    for (const m of NOVA_MARKERS) {
      if (m.byAdditions) continue;
      for (const f of reviewed) {
        const group = overrides[String(f.fdcId)].nova;
        if (LABEL_REVIEWED.has(f.fdcId)) continue;
        if (m.food.test(f.description) && group < m.group) conflicts.push(`${m.re.source.slice(0, 40)} → ${f.description} (${group})`);
      }
    }
    for (const m of NOVA_CAPS) {
      for (const f of reviewed) {
        const group = overrides[String(f.fdcId)].nova;
        if (m.food.test(f.description) && group > m.group) conflicts.push(`cap → ${f.description} (${group})`);
      }
    }
    expect(conflicts).toEqual([]);
  });
});

describe('NOVA markers read the identity part of the line', () => {
  it('drops alternatives and seasoning clauses before matching', () => {
    expect(identityText('50 g butter or margarine')).toBe('50 g butter');
    expect(identityText('butter/margarine')).toBe('butter');
    expect(identityText('1/2 cup olive oil (or a flavoured oil)')).toBe('1/2 cup olive oil');
    expect(identityText('150 g smoked mackerel, salt and pepper to taste')).toBe('150 g smoked mackerel');
  });

  it('ignores markers in alternatives and quality adjectives', () => {
    for (const line of [
      '50 g butter or margarine',
      '50 g butter/margarine',
      '2 tbsp olive oil (or a flavoured oil)',
      '1 l well-flavoured chicken stock',
      '500 ml full-flavoured vegetable stock',
    ]) {
      expect(novaFromText(line), line).toBeNull();
    }
  });

  it('keeps genuine flavoured-product and margarine hits', () => {
    expect(novaFromText('150 g flavoured yogurt')).toBe(4);
    expect(novaFromText('150 g strawberry-flavoured yoghurt')).toBe(4);
    expect(novaFromText('50 g margarine or butter')).toBe(4);
  });

  it('exempts only a preserved seasoning, not a preserved food named with a seasoning word', () => {
    for (const line of [
      '200 g pickled red peppers',
      '2 pickled jalapeño chillies',
      '150 g smoked mackerel, salt and pepper to taste',
      '100 g smoked salmon, black pepper to serve',
    ]) {
      expect(novaFromText(line), line).toBe(3);
    }
    for (const line of [
      '1 tsp smoked paprika',
      '1 tsp smoked sweet paprika',
      'a pinch of smoked sea salt',
      '1/2 tsp smoked black pepper',
      '1 tsp smoked chilli flakes',
      '2 tsp smoked pimentón',
    ]) {
      expect(novaFromText(line), line).toBeNull();
    }
  });
});
