/**
 * Plans a kifli.hu basket for one recipe: each ingredient line, scaled to the chosen servings,
 * is matched to one of the owner's kifli favourites and turned into a whole number of packs.
 *
 * Matching runs on `src/data/kifli-terms.json`, which maps each food record the recipes use to
 * the Hungarian words kifli product names use for it (`any`, plus an optional AND-group `also`
 * and disqualifying `not` words, all accent-folded). The favourites themselves are fetched live
 * and never stored. Amounts are metric: a line's stored grams (or millilitres, read as grams)
 * times servings ÷ the recipe's servings, divided by the product's pack weight and rounded up.
 * A food bought as whole units (`units`: stock cubes) is rounded up to whole units first, and a
 * food made from them (a broth) needs one unit per `madeGrams` of the line.
 */

export interface KifliTerms {
  any: string[];
  also?: string[];
  not?: string[];
  /** Never bought (water, ice). */
  skip?: boolean;
  /**
   * Bought as whole units of `unitGrams` (a stock cube). With `madeGrams`, the line's food is made
   * from the units (a broth from cubes): one unit per `madeGrams` of the line.
   */
  units?: { unitGrams: number; madeGrams?: number };
}

export interface KifliFavourite {
  productId: number;
  productName: string;
  inStock: boolean;
}

export interface BasketLine {
  /** Display name of the ingredient line. */
  name: string;
  fdcId?: number | null;
  grams?: number | null;
  milliliters?: number | null;
  /** Never bought: the line stands for what the recipe itself makes (`yieldLine`). */
  skip?: boolean;
}

export interface PlannedItem {
  productId: number;
  productName: string;
  /** Metric amount the matched lines need, or null when no line gives one. */
  needGrams: number | null;
  /** Packs to add; filled in by `withPacks` once pack sizes are known. */
  quantity: number;
  packGrams: number | null;
  /** Weight of one unit when the product is bought as whole units (stock cubes). */
  unitGrams?: number;
  lines: string[];
}

export interface BasketPlan {
  items: PlannedItem[];
  /** Lines with no favourite match. */
  missing: string[];
  /** Lines whose only matching favourites are sold out (name of the best one). */
  soldOut: { line: string; productName: string }[];
  /** Lines never bought (water, ice) or switched off. */
  skipped: string[];
}

/** Lowercase and strip accents, so "Vöröshagyma" reads as "voroshagyma". */
export function fold(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

const hits = (name: string, words: string[] | undefined) => (words ?? []).filter((w) => w && name.includes(w));

/**
 * Hungarian endings that make the food a part of another product: "with" (sóval, olajjal),
 * "in" (olívaolajban), "from" (-ból) and the "-flavoured" adjective (fokhagymás).
 */
const PART_OF = /^(?:val|vel|jal|jel|ban|ben|bol|rol|os|es|as|s )/;

/** Terms found as the product itself: at least one occurrence not followed by a PART_OF ending. */
const standalone = (name: string, words: string[]) =>
  words.filter((w) => {
    for (let i = name.indexOf(w); i >= 0; i = name.indexOf(w, i + 1)) {
      if (w.endsWith(' ') || !PART_OF.test(name.slice(i + w.length))) return true;
    }
    return false;
  });

/**
 * Words that mark a product as a snack, a flavoured product or something packed IN the food
 * ("tuna in olive oil", "sea-salt protein chips"). A product carrying one is skipped unless the
 * food's own `any` terms contain that word too (so a chips record can still match chips).
 */
const PRODUCT_NOT = [' chips', ' izesites', ' izesitesu', ' izu ', ' protein', ' snack', ' szelet ', ' tonhal', ' szardinia', ' makrela', ' cukorka', ' nyalóka'].map(
  (w) => w.normalize('NFD').replace(/[\u0300-\u036f]/g, ''),
);

/**
 * The best favourite for one food, or null. A product qualifies when its folded name contains
 * one of `any`, one of `also` (when given) and none of `not`. In-stock products come first, then
 * the longest matched word (the most specific match), then the shorter name (fewer extras).
 */
export function matchFavourite(terms: KifliTerms, favourites: KifliFavourite[]): KifliFavourite | null {
  let best: { f: KifliFavourite; key: [number, number, number] } | null = null;
  for (const f of favourites) {
    // Punctuation reads as a space and the name is space-padded, so whole-word terms written
    // with a space ("tok ", " iro") also match at the start or end of a name.
    const name = ` ${fold(f.productName).replace(/[^a-z0-9%]+/g, ' ').trim()} `;
    const anyHits = standalone(name, hits(name, terms.any));
    if (!anyHits.length) continue;
    if (terms.also?.length && !hits(name, terms.also).length) continue;
    if (hits(name, terms.not).length) continue;
    if (PRODUCT_NOT.some((w) => name.includes(w) && !terms.any.some((t) => t.includes(w.trim())))) continue;
    const key: [number, number, number] = [f.inStock ? 1 : 0, Math.max(...anyHits.map((w) => w.length)), -name.length];
    if (!best || key[0] > best.key[0] || (key[0] === best.key[0] && (key[1] > best.key[1] || (key[1] === best.key[1] && key[2] > best.key[2])))) {
      best = { f, key };
    }
  }
  return best?.f ?? null;
}

/** A line's metric amount at `factor` × the recipe's servings (millilitres read as grams). */
export function needGrams(line: BasketLine, factor: number): number | null {
  const g = line.grams ?? line.milliliters ?? null;
  return g != null && g > 0 ? g * factor : null;
}

/**
 * A line's amount of the product it is bought as: its metric amount (`needGrams`), or for a food
 * made from units (a broth from stock cubes) the units' weight, one unit per `madeGrams`.
 */
export function productGrams(line: BasketLine, factor: number, terms?: KifliTerms): number | null {
  const g = needGrams(line, factor);
  const u = terms?.units;
  return g != null && u?.madeGrams ? (g / u.madeGrams) * u.unitGrams : g;
}

/** Whole units covering `grams` of a product bought as units of `unitGrams`, at least one. */
export function wholeUnits(grams: number, unitGrams: number): number {
  return Math.max(1, Math.ceil(grams / unitGrams - 1e-9));
}

/**
 * Pack weight in grams from kifli's `textualAmount` ("500 g", "kb. 120 g", "1 kg", "330 ml",
 * "1,5 l"; millilitres read as grams). Null for counts ("6 db") or anything else.
 */
export function packGrams(textualAmount: string | null | undefined): number | null {
  if (!textualAmount) return null;
  const m = /(\d+(?:[.,]\d+)?)\s*(kg|g|l|ml|dl|cl)\b/i.exec(textualAmount);
  if (!m) return null;
  const n = Number(m[1].replace(',', '.'));
  const per = { kg: 1000, g: 1, l: 1000, ml: 1, dl: 100, cl: 10 }[m[2].toLowerCase() as 'kg'];
  const g = n * per;
  return g > 0 ? g : null;
}

/** Units in a pack from kifli's `textualAmount` ("6 db", "6db"), or null. */
export function packCount(textualAmount: string | null | undefined): number | null {
  const m = /(\d+)\s*db\b/i.exec(textualAmount ?? '');
  return m && Number(m[1]) > 0 ? Number(m[1]) : null;
}

/** Packs covering `need` grams: rounded up, at least one; one when either amount is unknown. */
export function packsFor(need: number | null, pack: number | null): number {
  if (need == null || pack == null) return 1;
  return Math.max(1, Math.ceil(need / pack - 1e-9));
}

/**
 * Match every line that is on to a favourite. Lines matching the same product are merged and
 * their amounts summed. Quantities stay 1 until `withPacks` reads the pack sizes.
 */
export function planBasket(
  lines: BasketLine[],
  factor: number,
  favourites: KifliFavourite[],
  terms: Record<string, KifliTerms>,
  off: boolean[] = [],
): BasketPlan {
  const plan: BasketPlan = { items: [], missing: [], soldOut: [], skipped: [] };
  const byProduct = new Map<number, PlannedItem>();
  lines.forEach((line, i) => {
    const t = line.fdcId != null ? terms[String(line.fdcId)] : undefined;
    if (off[i] || t?.skip || line.skip) {
      plan.skipped.push(line.name);
      return;
    }
    const f = t && t.any.length ? matchFavourite(t, favourites) : null;
    if (!f) {
      plan.missing.push(line.name);
      return;
    }
    if (!f.inStock) {
      plan.soldOut.push({ line: line.name, productName: f.productName });
      return;
    }
    const need = productGrams(line, factor, t);
    const item = byProduct.get(f.productId);
    if (item) {
      item.lines.push(line.name);
      item.needGrams = item.needGrams == null ? need : need == null ? item.needGrams : item.needGrams + need;
    } else {
      const fresh: PlannedItem = { productId: f.productId, productName: f.productName, needGrams: need, quantity: 1, packGrams: null, ...(t?.units ? { unitGrams: t.units.unitGrams } : {}), lines: [line.name] };
      byProduct.set(f.productId, fresh);
      plan.items.push(fresh);
    }
  });
  // A product bought as whole units: the merged lines' need rounded up to whole units.
  for (const it of plan.items) if (it.unitGrams && it.needGrams != null) it.needGrams = wholeUnits(it.needGrams, it.unitGrams) * it.unitGrams;
  return plan;
}

/**
 * Fill in pack sizes and pack counts from product details (productId → textualAmount). A pack
 * given as a count ("6 db") of a product bought as units weighs that many units.
 */
export function withPacks(plan: BasketPlan, amounts: Record<string, string | null | undefined>): BasketPlan {
  return {
    ...plan,
    items: plan.items.map((it) => {
      const text = amounts[String(it.productId)];
      const count = it.unitGrams ? packCount(text) : null;
      const pack = packGrams(text) ?? (count != null ? count * it.unitGrams! : null);
      return { ...it, packGrams: pack, quantity: packsFor(it.needGrams, pack) };
    }),
  };
}

const fmtGrams = (g: number) => (g >= 100 ? `${Math.round(g)} g` : g >= 1 ? `${Math.round(g * 10) / 10} g` : 'a pinch');

/**
 * A request for Claude (with the kifli connector) to fill the basket: the recipe's lines that
 * are on, scaled to the servings in metric, each with its Hungarian product words, and the same
 * rules the in-page planner follows (favourites only, whole packs, warnings, confirm first).
 */
export function claudeBasketPrompt(
  title: string,
  servings: number,
  lines: BasketLine[],
  factor: number,
  terms: Record<string, KifliTerms>,
  off: boolean[] = [],
): string {
  const rows: string[] = [];
  lines.forEach((line, i) => {
    const t = line.fdcId != null ? terms[String(line.fdcId)] : undefined;
    if (off[i] || t?.skip || line.skip) return;
    const need = productGrams(line, factor, t);
    const u = t?.units;
    const asUnits = u && need != null ? ` (${wholeUnits(need, u.unitGrams)} whole ${u.unitGrams} g stock cubes${u.madeGrams ? `, one per ${u.madeGrams} g of broth` : ''})` : '';
    const words = t?.any.length
      ? ` — product words: ${t.any.join(' / ')}${t.also?.length ? ` + ${t.also.join(' / ')}` : ''}${t.not?.length ? ` (not: ${t.not.map((w) => w.trim()).join(', ')})` : ''}`
      : '';
    rows.push(`- ${line.name}: ${need != null ? fmtGrams(need) : 'some'}${asUnits}${words}`);
  });
  return [
    `Using the kifli connector, put the ingredients for "${title}" (${servings} ${servings === 1 ? 'serving' : 'servings'}) into my kifli basket.`,
    '',
    'Rules:',
    '1. Call get_all_user_favorites and pick each ingredient ONLY from my favourites, matching the Hungarian product words (ignore accents; skip products whose name has a "not" word, and snacks or products where the ingredient is only a flavour or packed in it). Never substitute a non-favourite.',
    '2. Read pack sizes with get_product_details (textualAmount; ml counts as g). Packs = amount ÷ pack size, rounded up, at least 1. Merge lines that land on the same product. Stock cubes: round the merged amount up to whole cubes first; a pack given as a count ("6 db") holds that many cubes.',
    '3. Show me the plan (packs × product — for which lines) and clearly WARN about ingredients with no favourite and favourites that are sold out.',
    '4. Add to the cart with add_items_to_cart only after I confirm. Never check out or change delivery or payment.',
    '',
    'Ingredients (metric, already scaled):',
    ...rows,
  ].join('\n');
}
