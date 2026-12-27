import { describe, expect, it } from 'vitest';
import { claudeBasketPrompt, fold, matchFavourite, needGrams, packCount, packGrams, packsFor, planBasket, productGrams, withPacks, type KifliFavourite, type KifliTerms } from './kifliBasket';

const fav = (productId: number, productName: string, inStock = true): KifliFavourite => ({ productId, productName, inStock });

const FAVOURITES = [
  fav(1, 'Vöröshagyma lédig'),
  fav(2, 'Hazai fokhagyma, lédig'),
  fav(3, 'Lucullus fokhagymagranulátum'),
  fav(4, 'Barilla Integrale Spaghetti teljes kiőrlésű szálas durum száraztészta'),
  fav(5, 'Alnatura BIO Spagetti száraztészta durumbúzadarából'),
  fav(6, 'Bazsalikom vágott', false),
  fav(7, 'Lucullus bazsalikom morzsolt'),
];

const TERMS: Record<string, KifliTerms> = {
  '1': { any: ['voroshagyma'] },
  '2': { any: ['fokhagyma'], not: ['granulatum', 'orolt'] },
  '3': { any: ['spaghetti', 'spagetti'], also: ['teljes kiorlesu', 'integrale'] },
  '4': { any: ['bazsalikom'], not: ['morzsolt', 'szaritott'] },
  '5': { any: ['tejfol'] },
  '6': { any: [], skip: true },
};

describe('kifli basket', () => {
  it('folds accents', () => {
    expect(fold('Vöröshagyma Kiőrlésű')).toBe('voroshagyma kiorlesu');
  });

  it('matches the right form and honours also/not', () => {
    expect(matchFavourite(TERMS['2'], FAVOURITES)?.productId).toBe(2);
    expect(matchFavourite(TERMS['3'], FAVOURITES)?.productId).toBe(4);
    expect(matchFavourite(TERMS['5'], FAVOURITES)).toBeNull();
    // A whole-word term with a space matches at the end of a name and across punctuation.
    expect(matchFavourite({ any: ['tok '] }, [fav(9, 'Hokkaidó tök')])?.productId).toBe(9);
    expect(matchFavourite({ any: ['citromle'] }, [fav(10, 'Culinary Citromlé 100%')])?.productId).toBe(10);
    // Snacks, flavoured products and foods packed in the ingredient never stand in for it.
    expect(matchFavourite({ any: ['olivaolaj'] }, [fav(11, 'Kitchin Tonhal extra szűz olívaolajban (185 g)')])).toBeNull();
    expect(matchFavourite({ any: ['tengeri so'] }, [fav(12, 'Protein Chips - GymBeam - Tengeri só')])).toBeNull();
    expect(matchFavourite({ any: ['chips'] }, [fav(13, 'Rice Up Chips Fehérje')])?.productId).toBe(13);
    // A food named with a 'with / in / -flavoured' ending is part of another product.
    expect(matchFavourite({ any: ['tengeri so'] }, [fav(14, 'Alnatura BIO Paradicsomlé tengeri sóval')])).toBeNull();
    expect(matchFavourite({ any: ['tengeri so'] }, [fav(15, 'Tengeri só, finom')])?.productId).toBe(15);
  });

  it('reads pack sizes in metric', () => {
    expect(packGrams('kb. 120 g')).toBe(120);
    expect(packGrams('1 kg')).toBe(1000);
    expect(packGrams('1,5 l')).toBe(1500);
    expect(packGrams('330 ml')).toBe(330);
    expect(packGrams('6 db')).toBeNull();
    expect(packsFor(300, 120)).toBe(3);
    expect(packsFor(240, 120)).toBe(2);
    expect(packsFor(null, 120)).toBe(1);
  });

  it('scales amounts with the servings', () => {
    expect(needGrams({ name: 'x', grams: 100 }, 1.5)).toBe(150);
    expect(needGrams({ name: 'x', milliliters: 30 }, 2)).toBe(60);
    expect(needGrams({ name: 'x' }, 2)).toBeNull();
  });

  it('plans a basket: merges, warns, skips, counts packs', () => {
    const lines = [
      { name: 'onion', fdcId: 1, grams: 150 },
      { name: 'garlic', fdcId: 2, grams: 10 },
      { name: 'more onion', fdcId: 1, grams: 90 },
      { name: 'spaghetti', fdcId: 3, grams: 320 },
      { name: 'basil', fdcId: 4, grams: 5 },
      { name: 'sour cream', fdcId: 5, grams: 100 },
      { name: 'water', fdcId: 6, grams: 500 },
      { name: 'switched off', fdcId: 2, grams: 5 },
      { name: 'unknown food', fdcId: 999 },
    ];
    const off = lines.map((l) => l.name === 'switched off');
    const plan = withPacks(planBasket(lines, 2, FAVOURITES, TERMS, off), { '1': 'kb. 120 g', '2': 'kb. 50 g', '4': '500 g' });
    expect(plan.items.map((i) => [i.productId, i.quantity])).toEqual([
      [1, 4], // (150 + 90) × 2 = 480 g onion ÷ 120 g
      [2, 1],
      [4, 2], // 640 g spaghetti ÷ 500 g
    ]);
    expect(plan.items[0].lines).toEqual(['onion', 'more onion']);
    expect(plan.soldOut).toEqual([{ line: 'basil', productName: 'Bazsalikom vágott' }]);
    expect(plan.missing).toEqual(['sour cream', 'unknown food']);
    expect(plan.skipped).toEqual(['water', 'switched off']);
  });
});

describe('stock cubes', () => {
  const CUBES = fav(20, 'Alnatura BIO Élesztőmentes zöldségleves-kocka 6db');
  const STOCK: Record<string, KifliTerms> = {
    // The cube itself (9000187) and the broth made from it (9000188), as in kifli-terms.json.
    cube: { any: ['zoldsegleves kocka'], units: { unitGrams: 11 } },
    broth: { any: ['zoldsegleves kocka'], units: { unitGrams: 11, madeGrams: 500 } },
  };
  const ids = (t: Record<string, KifliTerms>) => ({ '1': t.cube, '2': t.broth });

  it('matches the Alnatura stock-cube product', () => {
    expect(matchFavourite(STOCK.broth, [fav(21, 'Alnatura BIO Paradicsomlé'), CUBES])?.productId).toBe(20);
  });

  it('turns broth into whole cubes at one per 500 g, then whole packs of 6', () => {
    expect(productGrams({ name: 'broth', grams: 750 }, 1, STOCK.broth)).toBeCloseTo(16.5);
    expect(packCount('6 db')).toBe(6);
    expect(packCount('66 g')).toBeNull();
    // 750 g of broth → 1.5 cubes → 2 cubes → one pack of 6.
    let plan = withPacks(planBasket([{ name: 'vegetable broth', fdcId: 2, grams: 750 }], 1, [CUBES], ids(STOCK)), { '20': '6 db' });
    expect(plan.items.map((i) => [i.needGrams, i.packGrams, i.quantity])).toEqual([[22, 66, 1]]);
    // 1.75 l broth + 2 cubes, × 2 servings: 7 + 4 = 11 cubes → 2 packs of 6 (66 g by weight too).
    const lines = [
      { name: 'vegetable broth', fdcId: 2, milliliters: 1750 },
      { name: 'vegetable stock cubes', fdcId: 1, grams: 22 },
    ];
    plan = withPacks(planBasket(lines, 2, [CUBES], ids(STOCK)), { '20': '66 g' });
    expect(plan.items.map((i) => [i.needGrams, i.quantity, i.lines.length])).toEqual([[121, 2, 2]]);
    // 3.1 l → 6.2 cubes → 7 cubes → 2 packs, read from a count label too.
    plan = withPacks(planBasket([{ name: 'broth', fdcId: 2, grams: 3100 }], 1, [CUBES], ids(STOCK)), { '20': '6db' });
    expect(plan.items[0].quantity).toBe(2);
  });

  it('never buys a line that stands for the recipe\'s own yield', () => {
    const plan = planBasket([{ name: 'strained stock', fdcId: 2, grams: 750, skip: true }], 1, [CUBES], ids(STOCK));
    expect(plan.items).toEqual([]);
    expect(plan.skipped).toEqual(['strained stock']);
    expect(claudeBasketPrompt('Stock', 3, [{ name: 'strained stock', fdcId: 2, grams: 750, skip: true }], 1, ids(STOCK))).not.toContain('strained stock');
  });

  it('asks Claude for whole cubes', () => {
    const p = claudeBasketPrompt('Soup', 4, [{ name: 'vegetable broth', fdcId: 2, grams: 1000 }], 1, ids(STOCK));
    expect(p).toContain('- vegetable broth: 22 g (2 whole 11 g stock cubes, one per 500 g of broth)');
  });

  it('the dictionary buys the house cube for both records', async () => {
    const terms = (await import('../data/kifli-terms.json')).default as unknown as Record<string, KifliTerms>;
    expect(terms['9000187'].units).toEqual({ unitGrams: 11 });
    expect(terms['9000188'].units).toEqual({ unitGrams: 11, madeGrams: 500 });
    expect(matchFavourite(terms['9000188'], [CUBES])?.productId).toBe(20);
  });
});

describe('Claude basket prompt', () => {
  it('lists the lines that are on, scaled in metric, with their product words', () => {
    const p = claudeBasketPrompt(
      'Test Pasta',
      4,
      [
        { name: 'red onions', fdcId: 1, grams: 225 },
        { name: 'water', fdcId: 6, grams: 500 },
        { name: 'garlic', fdcId: 2, grams: 4.5 },
        { name: 'chilli', fdcId: 999, grams: 0.25 },
      ],
      2,
      TERMS,
      [false, false, true, false],
    );
    expect(p).toContain('"Test Pasta" (4 servings)');
    expect(p).toContain('- red onions: 450 g — product words: voroshagyma');
    expect(p).toContain('- chilli: a pinch');
    expect(p).not.toContain('water');
    expect(p).not.toContain('garlic');
  });
});

describe('kifli terms dictionary', () => {
  it('covers every food in the database with well-formed terms', async () => {
    const terms = (await import('../data/kifli-terms.json')).default as unknown as Record<string, KifliTerms>;
    const foods = (await import('../data/usda-foods.json')).default as unknown as { fdcId: number }[];
    const missing = foods.filter((f) => !terms[String(f.fdcId)]).map((f) => f.fdcId);
    expect(missing).toEqual([]);
    const malformed: string[] = [];
    for (const [id, t] of Object.entries(terms)) {
      if (!Array.isArray(t.any)) malformed.push(`${id}: no any`);
      // Terms are written the way product names are read: folded, lowercase, punctuation as spaces.
      for (const w of [...(t.any ?? []), ...(t.also ?? []), ...(t.not ?? [])]) if (!/^[a-z0-9% ]+$/.test(w)) malformed.push(`${id}: ${w}`);
      // A `not` word inside every `any` word would block the food's own products.
      for (const n of t.not ?? []) if (t.any.length && t.any.every((a) => a.includes(n))) malformed.push(`${id}: not "${n}" blocks any`);
    }
    expect(malformed).toEqual([]);
  });
});
