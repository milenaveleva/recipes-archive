/**
 * Ingredient → food matching.
 *
 * The authoring flow's "trustworthy" accuracy mode shows the top candidate
 * foods for each parsed ingredient so the user can confirm the right one. This
 * module is the pure search/scoring core; it takes the food list as an argument
 * (the dataset lives in `src/data/`, loaded lazily by the UI) so it stays
 * framework-agnostic and unit-testable.
 */
import type { NutrientVector } from './types';

/** A food in the bundled USDA subset: per-100g nutrients + optional portions. */
export interface FoodRecord {
  /** USDA FoodData Central id, when known (provenance for the stored match). */
  fdcId?: number;
  description: string;
  category?: string;
  /**
   * The food table that leads a food USDA does not lead (`'JP-MEXT'`, `'UK-COFID'`, …), or a
   * custom record's provenance line; absent on a USDA-led food. Read by the `searchFoods`
   * tie-break, which prefers a USDA-led food on an exact tie.
   */
  source?: string;
  /** Every food table that lent the food a value (credited by `dataSourcesFor`); absent when only its own table did. */
  src?: string[];
  /** Per-100g nutrients. */
  n: NutrientVector;
  /** 'AOAC 2011.25' when `n.fiber_g` is fibre by that method (it counts resistant starch and low-molecular-weight fibre), absent for the classic AOAC 985.29/991.43 methods. */
  fiberMethod?: string;
  /** Named portion weights (e.g. "1 large" egg → 50 g) for count units. */
  portions?: { label: string; grams: number }[];
  /**
   * Burnt-in density: the volume 100 g of this food occupies, in each volume
   * unit (a single density expressed four ways). Present only when derivable
   * from the food's own USDA volume portions; lets any volume amount be weighed.
   */
  per100g?: { cup: number; flOz: number; tsp: number; tbsp: number };
  /**
   * NOVA processing group (1 minimally processed, 2 culinary ingredient,
   * 3 processed, 4 ultra-processed), stamped at build time by scripts/nova.mjs.
   * Energy-weighted across a recipe into the processing score (core/processing.ts).
   */
  nova?: 1 | 2 | 3 | 4;
}

export type MatchConfidence = 'high' | 'medium' | 'low';

export interface FoodMatch {
  food: FoodRecord;
  score: number;
  confidence: MatchConfidence;
  /** The rank key the list is ordered by (score plus the rank-only adjustments). */
  rank?: number;
  /** The food is another form or part than the line names (an oil, a drink, a pasta, a yolk …). */
  otherForm?: boolean;
}

// Preparation/quantity words that carry no identity — dropped before scoring so
// "finely chopped onion" and "onion" match the same foods.
const STOP = new Set([
  'the', 'a', 'an', 'of', 'and', 'or', 'with', 'without', 'to', 'taste',
  'fresh', 'frozen', 'dried', 'raw', 'cooked', 'boiled', 'roasted', 'ground',
  'large', 'medium', 'small', 'chopped', 'minced', 'sliced', 'diced',
  'grated', 'crushed', 'peeled', 'rinsed', 'drained', 'finely', 'roughly',
  'ripe', 'organic', 'extra', 'for', 'into', 'cut', 'pieces',
  'shelled', 'thawed', 'shredded', 'skinless', 'boneless', 'pitted', 'seeded',
  'halved', 'quartered', 'softened', 'melted', 'beaten', 'packed', 'freshly',
  'trimmed', 'cubed', 'crumbled', 'blanched', 'steamed', 'cooled', 'divided',
  'leaf', 'leaves', 'squeezed', 'fillet', 'fillets', 'shucked',
]);
// Soft-optional tokens: kept (not stopped) so they still steer RANKING — "whole" is
// identity for grains and dairy ("whole wheat" vs refined, "whole milk" vs skim) — but
// NOT required in the all-tokens pass, so a quantity-descriptor use ("1 whole onion")
// still resolves to the base food ("Onions, raw") at full confidence instead of dropping
// to the relaxed pass. searchFoods retries requiring only the non-optional tokens.
// "unsweetened" and "plain" are the same kind of descriptor: most plain foods (gelatin, nuts,
// chestnut purée) never say it. "virgin" is identity for olive oil (an extra virgin oil keeps
// the olive phenolics that refining strips), yet most virgin oils are named without it.
const OPTIONAL = new Set(['whole', 'unsweetened', 'plain', 'virgin', 'gluten', 'free', 'aged']);
// NB: words that distinguish one food from another (e.g. "smoked", "toasted",
// colours, "sweet") are NOT stopwords — they are identity, and under the
// all-tokens-required rule they correctly steer "smoked salmon" to the smoked
// entry rather than collapsing it onto the raw one.

// Light singular/plural stemming so "onion" matches USDA's "Onions, raw" and
// "tomatoes" matches "tomato". Applied to both query and food tokens, so even
// imperfect stems still match consistently on each side.
function stem(w: string): string {
  if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`; // berries → berry
  // Strip "es" only for a genuine "-es" plural — a sibilant (boxes, dishes,
  // churches) or a consonant+o (tomatoes, potatoes). An "-e + s" plural (apples,
  // grapes, oranges) must lose only the "s" (→ apple, grape, orange), never the
  // "e" too ("appl"/"grap"), or a singular query never matches the plural USDA name.
  if (w.length > 4 && (w.endsWith('oes') || /(s|x|z|ch|sh)es$/.test(w))) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

// Alternate ingredient names mapped to the word USDA actually uses, so a
// Commonwealth/regional term still finds the food (USDA names are US English).
// Keyed and valued in STEMMED form and applied to query AND food tokens, so the
// mapping is symmetric; the keys don't appear in USDA names, so food-side
// application is a no-op and only the query is canonicalised.
const SYNONYMS = new Map<string, string>([
  ['beetroot', 'beet'], // British "beetroot(s)" → USDA "Beets"
  ['aubergine', 'eggplant'],
  ['courgette', 'zucchini'],
  ['rocket', 'arugula'],
  ['prawn', 'shrimp'], // British "prawns" → USDA "Shrimp"
  ['sultana', 'raisin'],
  ['swede', 'rutabaga'],
  ['maize', 'corn'],
  ['groundnut', 'peanut'],
  ['yoghurt', 'yogurt'], // British spelling → USDA "Yogurt"
  ['chilli', 'chili'], // British spelling → USDA "chili"
  ['portobello', 'portabella'], // USDA spells it "portabella"
  ['gelatine', 'gelatin'], // British spelling → USDA "Gelatin"
]);

// Whole-phrase query aliases, applied to the query text before tokenizing, for dishes
// whose name shares no identity word with the food that stands in for them: a
// plant-based sour cream or crème fraîche is, in the bundled data, plain fermented soy dessert
// (unsweetened soy yogurt).
const QUERY_ALIASES: [RegExp, string][] = [
  [/\b(?:plant(?:[\s-]*based)?|vegan|dairy[\s-]*free|soy|soya|oat)\s+(?:sour\s+cream|cr[eè]me\s+fra[iî]che)\b/gi, 'soy dessert plain fermented'],
  // A plant-based cooking cream is, in the bundled data, Ciqual's soy cream ('Soy "cream"').
  [/\b(?:plant(?:[\s-]*based)?|vegan|dairy[\s-]*free|soy|soya)\s+(?:cooking\s+)?cream\b(?!\s+cheese)/gi, 'soy cream'],
  // Dry mustard is ground mustard seed; USDA names it "Spices, mustard seed, ground".
  [/\b(?:mustard\s+powder|(?:ground|dry|powdered)\s+mustard)\b/gi, 'ground mustard seed'],
  // Citrus zest is the peel ("Lemon peel, raw").
  [/\bzest\b/gi, 'peel'],
  // Ice and plain sparkling water are water ("Water, bottled, generic").
  [/^\s*(?:ice(?:\s+cubes?)?|crushed\s+ice|(?:(?:sparkling|soda|mineral|still|filtered|cold|warm|hot|boiling|lukewarm|plain|tap)\s+)?water)\s*$/gi, 'water bottled'],
  [/\b(?:butter|bibb|boston)\s+lettuce\b/gi, 'lettuce butterhead'],
  // Whole-grain buns are "Rolls for burger/hotdog (buns), wholemeal".
  [/\bwhole[\s-]*(?:grain|wheat)\s+(?:hot\s*dog|hamburger|burger)\s+(?:buns?|rolls?)\b/gi, 'rolls burger hotdog buns wholemeal'],
  [/\b(?:mixed\s+(?:salad\s+)?greens|spring\s+mix|salad\s+greens|mixed\s+salad\s+leaves|mesclun)\b/gi, 'mixed leafy greens'],
  [/\b(?:(?:red\s+pepper|chil(?:l)?i|chile)\s+flakes|(?:crushed|ground)\s+red\s+pepper)\b/gi, 'spices pepper red cayenne'],
  // Ground coriander is the ground seed ("Spices, coriander seed").
  [/\b(?:ground\s+coriander|coriander\s+powder)\b/gi, 'coriander seed'],
  [/\b(?:unsweetened\s+)?(?:(?:shredded|desiccated|dried)\s+coconut|coconut\s+(?:flakes|chips))\b/gi, 'coconut meat dried desiccated'],
  // Kelp noodles are made of kelp ("Seaweed, kelp, raw").
  [/\bkelp\s+noodles?\b/gi, 'seaweed kelp'],
  // USDA and the national tables call a vegetable stock a broth; "stock" alone is a veal or poultry fond.
  [/\b(vegetable|veggie)\s+stock\b/gi, 'vegetable broth'],
  // Cauliflower or broccoli "rice" is the grated vegetable.
  [/\b(cauliflower|broccoli)\s+rice\b/gi, '$1'],
  // A soup stock is a broth ("Broth, vegetable, …"), not a stock cube or powder.
  [/\bsoup\s+stock\b/gi, 'broth'],
  // Squid tubes, tentacles and rings are cuts of the whole squid.
  [/\bsquid\s+(?:tubes?|tentacles?|rings?|bodies|body)\b/gi, 'squid'],
  // Instant coffee granules and espresso powder are instant coffee powder.
  [/\binstant\s+(?:coffee|espresso)(?:\s+(?:granules|powder|crystals))?\b|\bespresso\s+powder\b/gi, 'coffee instant powder'],
  // "Sugar-free" names the same absence as "unsweetened" (an optional descriptor).
  [/\bsugar[\s-]*free\b/gi, 'unsweetened'],
  // A fruit spread is one food whatever fruit it is made of ("apricot fruit spread").
  [/\b[a-z]+\s+fruit\s+spread\b/gi, 'fruit spread'],
  // Wholemeal biscuits are digestives, oat biscuits the oat digestive.
  [/\b(?:wholemeal|whole[\s-]*(?:wheat|grain))\s+(?:digestive\s+)?biscuits?\b|\bdigestive\s+biscuits?\b/gi, 'biscuits digestive plain'],
  [/\b(?:(?:wholemeal|whole[\s-]*(?:wheat|grain))\s+)?oat\s+biscuits?\b/gi, 'biscuits digestive oats'],
  // A sponge base or flan case is sponge cake.
  [/\b(?:(?:wholemeal|whole[\s-]*(?:wheat|grain))\s+)?sponge\s+(?:cake\s+)?(?:base|flan|layer|case)s?\b/gi, 'cake sponge'],
  // Bergkäse is an Alpine mountain cheese of the Gruyère kind.
  [/\bberg\s*k(?:ä|ae|a)se\b|\bmountain\s+cheese\b/gi, 'cheese gruyere'],
];

function aliasQuery(q: string): string {
  return QUERY_ALIASES.reduce((s, [re, to]) => s.replace(re, to), q);
}

function tokenize(s: string): string[] {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // jalapeño → jalapeno
    .toLowerCase()
    // Drop only PROVENANCE/processing parentheticals — those opening with "includes"
    // or "may contain" (e.g. "(Includes foods for USDA's Food Distribution Program)",
    // "(includes crisphead types)", "(may contain additives to retain moisture)").
    // Their ~5 noise tokens otherwise sink a food's precision so a query lands on an
    // unrelated food. A parenthetical that holds a COMMON NAME — "(fava beans)",
    // "(ghee)", "(sake)", "(pak-choi)" — is kept; it's often the only token a user
    // searches by, and USDA does not always put the identity before the parens.
    .replace(/\((?:includes|may contain)[^)]*\)/g, ' ')
    // How a record was compiled or sourced names no identity either ("Bread, whole-wheat,
    // commercially prepared", "Tomatoes, red, ripe, raw, year round average").
    .replace(/\b(?:commercially prepared|year round average)\b/g, ' ')
    .split(/[^a-z]+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map(stem)
    .map((w) => SYNONYMS.get(w) ?? w);
}

/** USDA class words a description may open with before the food's own name. */
const CLASS_PREFIX = new Set(['nut', 'spice', 'seed', 'cereal', 'beverage']);

/** "Lemons, raw, without peel": the word after "without" names what the record leaves out. */
const WITHOUT_PART = /\bwithout\s+([a-z]+)/gi;

function scoreMatch(queryTokens: string[], food: FoodRecord, requireAll: boolean): number {
  const desc = tokenize(food.description.replace(WITHOUT_PART, ' '));
  if (!desc.length || !queryTokens.length) return 0;
  const descSet = new Set(desc);
  let matched = 0; // exact token matches
  let soft = 0; // compound-word reaches ("mint" → "peppermint")
  for (const t of queryTokens) {
    if (descSet.has(t)) {
      matched++;
    } else if (t.length >= 4 && desc.some((d) => d.length > t.length && d.endsWith(t))) {
      // English food names are head-final, so the identity sits at the end of a
      // compound ("pepperMINT", "butterMILK", "chickPEA"). Crediting a query
      // token that's the suffix of a longer food token surfaces those foods that
      // an exact-token match misses; the >=4 length floor keeps short tokens
      // ("oil", "pea") from over-reaching.
      soft++;
    }
  }
  // Primary pass (requireAll): every query token must be present (exact or
  // compound-suffix), order-independent, so "peanut butter" only matches foods
  // carrying BOTH "peanut" and "butter" — never plain "Butter" or "Peanuts".
  // Relaxed fallback pass (used by searchFoods only when the strict pass finds
  // nothing): any token suffices, so a descriptor absent from every USDA name
  // ("crusty bread") still surfaces the base food rather than an empty list.
  if (requireAll ? matched + soft < queryTokens.length : !matched && !soft) return 0;

  const eff = matched + soft * 0.5; // a soft match counts for half an exact one
  const recall = eff / queryTokens.length; // share of the query covered
  const precision = eff / desc.length; // how focused the food name is
  const qHead = queryTokens[queryTokens.length - 1]; // the food noun
  const headIn = descSet.has(qHead) ? 0.1 : 0;
  // USDA descriptions lead with the food's identity ("Apples, raw" vs
  // "Croissants, apple"), so a leading-token match strongly favours the base
  // food over a product that merely contains it — essential at full-dataset scale.
  // A record filed under its class ("Nuts, cashew nuts", "Spices, pepper, black") leads with
  // the food named right after the class word.
  const leads = desc[0] === qHead || (CLASS_PREFIX.has(desc[0]) && desc[1] === qHead) ? 0.3 : 0;
  // Uncapped: returned so the caller can tie-break by the TRUE score among
  // candidates whose displayed score saturates at 1 — the precision term then
  // favours a focused name ("Beets", raw 1.15) over one that merely leads with
  // the same noun ("Beet greens", 1.025), which the cap would otherwise collapse.
  const raw = recall * 0.5 + precision * 0.25 + headIn + leads;
  // A purely-soft match (no exact token) is a guess — hold it in the 'low' band
  // so it shows as a pickable candidate but never auto-selects.
  return matched === 0 ? Math.min(raw, 0.5) : raw;
}

/*
 * Rank-only adjustments for the form and state a description names (none changes a match's
 * score or confidence, only the order of the candidates). USDA lists many forms of one food
 * under the same identity words — "Potato flour", "Apples, … cooked, boiled", "Thyme, fresh"
 * — and the identity tokens alone cannot tell them apart, so the form or state the line does
 * not ask for counts against the food:
 *   - a processed form or another part of the plant (flour, starch, paste, butter, juice,
 *     leaves, greens, chips, …), which outweighs a cooked state;
 *   - a cooked or preserved state (cooked, boiled, canned, roasted, stewed, frozen, …);
 *   - a fresh or raw plant record for a line that asks for a dried, ground or powdered one,
 *     which instead favours the dried record ("dried thyme" → "Spices, thyme, dried").
 */
const FORM_WORDS = /\b(noodles?|pasta|flour|starch|paste|butter|meal|powder|juices?|oil|sauce|pesto|chips|leaves|leaf|greens|tops|peel|sprouts?|concentrate|puree|jam|jelly|syrup|glaze|nectar|cones?|soup|liquid|pickled?|seeds?|bran|germ|crackers?|bread|crumbs|breadcrumbs|croutons?|pita|naan|bagels?|tortillas?|cake|pie|muffins?|drinks?|beverages?|yolks?)\b/g;
/** A pasta shape names pasta ("whole-wheat penne" → "Pasta, whole-wheat, dry"). */
const PASTA_SHAPE = /\b(penne|spaghetti|orzo|tagliatelle|fusilli|macaroni|linguine|lasagn[ae]|rigatoni|farfalle|fettuccine|pappardelle|conchiglie|rotini|ziti|vermicelli|capellini|bucatini|orecchiette|gemelli|ditalini|cavatappi|paccheri|tortiglioni|elbows?)\b/;
/**
 * A part of a plant a line may name with the food ("pomegranate seeds", "celery leaves"), or the
 * powder a ground spice is ("chipotle powder" → "Spices, chipotle chile, ground").
 */
const PART_WORDS = /\b(seeds?|leaves|leaf|arils?|kernels?|pods?|florets?|powder)\b/g;
/** An egg white record ("Egg, white, raw") — a part of the egg, not the colour of a food. */
const EGG_WHITE = /\beggs?,? whites?\b/;
/** A record a table compiles as the average of the food's varieties ("…, year round average"). */
const VARIETY_AVERAGE = /\byear round average\b/;
/** A skin-only record ("Potatoes, raw, skin"), or one without the skin the plain food keeps. */
const SKIN_PART = /(?<!\b(?:with|and|includes) )\bskins?\b/;
const STATE_WORDS = /\b(cooked|boiled|canned|fried|roasted|toasted|baked|stewed|sauteed|steamed|drained|microwaved|frozen|dehydrated|dried|sweetened|candied|salted|with salt)\b/g;
const DRY_QUERY = /(?<!sun[- ])\b(dried|ground|powder(?:ed)?)\b/;
/** Phrases naming the whole food rather than a part of it ("with peel", "mature seeds"). */
const WHOLE_FOOD_PHRASE = /\b(?:with(?:out)?|and) (?:peel|skin)\b|\bmature seeds\b|\bflesh and skin\b|\bskin on\b/g;
const DRY_FOOD = /\b(dried|ground|powder(?:ed)?|dehydrated|spices)\b/;
const PLANT_CATEGORY = /^(Vegetables|Fruits|Spices and Herbs)/;
/** A flavour a record adds after its identity ("Yogurt, Greek, strawberry, nonfat"). */
const FLAVOUR_WORDS = /\b(strawberry|strawberries|vanilla|chocolate|blueberry|raspberry|peach|cherry|banana|lemon|honey|coffee|caramel|mango|fruit|flavou?red)\b/g;
/** A stand-in or a mix rather than the food itself ("Feta, plant-based (vegan)", "Juice, apple and grape blend"). */
const STAND_IN_WORDS = /\b(plant-based|vegan|imitation|substitute|dairy-free|non-dairy|blend)\b/g;

function words(text: string, re: RegExp): Set<string> {
  return new Set([...text.matchAll(re)].map((m) => m[1].replace(/s$/, '')));
}

/**
 * Whether a food is another form or part of the food than the line names: it carries a form
 * word (oil, drink, pasta, flour, yolk …) the line does not, or is an egg white for a line
 * that names no white.
 */
export function namesOtherForm(queryText: string, food: FoodRecord): boolean {
  const d = food.description.toLowerCase().replace(/\((?:includes|may contain)[^)]*\)/g, ' ').replace(WITHOUT_PART, ' ');
  const q = queryText;
  const qForms = words(q.replace(WHOLE_FOOD_PHRASE, ' '), FORM_WORDS);
  // A ground spice is usually the ground seed ("ground caraway" → "Spices, caraway seed").
  if (DRY_QUERY.test(q) && /^spices\b/.test(d)) qForms.add('seed');
  if (PASTA_SHAPE.test(q)) qForms.add('pasta');
  if ([...words(d.replace(WHOLE_FOOD_PHRASE, ' '), FORM_WORDS)].some((w) => !qForms.has(w))) return true;
  return EGG_WHITE.test(d) && !/\bwhites?\b/.test(q);
}

/**
 * Rank penalty of a food that is another form than the line names. It outweighs every other
 * rank term together (leading word, precision, a weighable record), so a red chilli never ranks
 * a chili oil above the fresh pod, nor "cashews" a cashew drink; the other form still lists as a
 * candidate when nothing else matches.
 */
const OTHER_FORM_PENALTY = 0.45;

/** Rank adjustment of a food for a query (the line's item and note text, lowercase). */
function formAdjust(queryText: string, food: FoodRecord): number {
  const d = food.description.toLowerCase().replace(/\((?:includes|may contain)[^)]*\)/g, ' ');
  const q = queryText;
  let adj = 0;
  if (namesOtherForm(q, food)) adj -= OTHER_FORM_PENALTY;
  // With no variety named, the table's average of the varieties is the plain food.
  if (VARIETY_AVERAGE.test(d)) adj += 0.05;
  // The line asks for the peel or skin ("lemon zest") and the record leaves it out.
  if (/\bwithout (peel|skin)\b/.test(d) && (/\bpeel\b/.test(q) || /\bskins?\b/.test(q))) adj -= 0.25;
  // The line asks for the peel and the record is the flesh only.
  if (/\bflesh only\b/.test(d) && /\bpeel\b/.test(q)) adj -= 0.25;
  if (SKIN_PART.test(d) && !SKIN_PART.test(q)) adj -= 0.1;
  // A flavour or a stand-in the line does not name: the plain food is meant.
  const afterIdentity = d.split(',').slice(1).join(',');
  if ([...words(afterIdentity, FLAVOUR_WORDS)].some((w) => !q.includes(w))) adj -= 0.25;
  if (words(d, STAND_IN_WORDS).size && !words(q, STAND_IN_WORDS).size) adj -= 0.35;
  // A mix of two foods ("Juice, apple & blackcurrant") when the line names one.
  if (/\s&\s/.test(d) && !/&|\band\b/.test(q)) adj -= 0.35;
  // A sweet potato record for a plain potato line ("Starch, sweet potato" for "potato starch").
  if (/\bsweet potato/.test(d) && !/\bsweet\b/.test(q)) adj -= 0.3;
  const qStates = words(q, STATE_WORDS);
  // Dried is the plain state of seeds, nuts, spices, pulses and grains; only a dried fruit
  // or vegetable, or a dried egg or milk powder, is a distinct form.
  const driedIsForm = /^(Fruits|Vegetables|Dairy and Egg)/.test(food.category ?? '');
  // A shop juice is canned or bottled; that state names no other form of it.
  const dStates = /\bjuice\b/.test(d) && /\bjuice\b/.test(q) ? d.replace(/\bcanned or bottled\b/g, ' ') : d;
  const extraStates = [...words(dStates.replace(/\b(?:not |un)sweetened\b|\bunsalted\b/g, ' '), STATE_WORDS)].filter((w) => !qStates.has(w) && !(w === 'dried' && (DRY_QUERY.test(q) || !driedIsForm)));
  adj -= Math.min(0.2, extraStates.length * 0.1);
  // A line asking for the fresh food takes no dried, ground or spice record ("fresh ginger").
  if (/\bfresh\b/.test(q) && !DRY_QUERY.test(q) && DRY_FOOD.test(d)) adj -= 0.3;
  if (DRY_QUERY.test(q)) {
    if (DRY_FOOD.test(d)) adj += 0.1;
    else adj -= /\bfresh\b/.test(d) || (PLANT_CATEGORY.test(food.category ?? '') && /\b(raw|root)\b/.test(d)) ? 0.3 : 0.15;
  }
  return adj;
}

/**
 * Rank-only nudge toward a food a recipe line can weigh: one carrying a burnt-in volume density
 * (`per100g`) or a household portion (not a bare "portion" or "serving"). Among foods that match a line about equally well, the
 * documented one converts a cup, a spoon or a count to grams; most foods without either are
 * short table names ("Cream", "Potato gnocchi, raw") that the precision term would otherwise
 * favour over the fuller record of the plain food.
 */
const WEIGHABLE_BONUS = 0.1;
const GENERIC_PORTION = /\b(portion|serving)\b/i;
const weighable = (food: FoodRecord) => !!food.per100g || !!food.portions?.some((p) => !GENERIC_PORTION.test(p.label));

function confidenceFor(score: number): MatchConfidence {
  if (score >= 0.85) return 'high';
  if (score >= 0.55) return 'medium';
  return 'low';
}

/**
 * Rank the foods most likely to match an ingredient query (its item text),
 * best first, in three tiers so precision is preferred but never leaves an empty
 * list when a real food exists:
 *   1. item + `note` tokens, every token required — a DESCRIPTIVE note
 *      ("flour (all-purpose)", "broth (low sodium)") refines the match;
 *   2. item tokens alone, every token required — used when the note is free-text
 *      junk ("cream (for topping)") that tier 1 can't satisfy, so the note can
 *      only ever HELP, never surface a wrong food;
 *   3. item tokens, relaxed to a partial match — used when even the item alone
 *      has no all-token match ("crusty bread"), so the base food still surfaces.
 * Within a tier a food must contain EVERY token (AND, order-independent), so
 * "peanut butter" never lists plain "Butter"/"Peanuts". `preferIds` nudges foods
 * we hold richer curated data for ahead of equally-good matches; confidence
 * reflects the textual match only (pre-bonus). Empty only when nothing matches.
 */
export function searchFoods(
  query: string,
  foods: FoodRecord[],
  limit = 6,
  preferIds?: Set<number>,
  note?: string,
): FoodMatch[] {
  const itemTokens = tokenize(aliasQuery(query));
  if (!itemTokens.length) return [];
  // An "or …" clause in the note names an ALTERNATIVE ingredient ("chardonnay",
  // note "or other dry white wine"), not a refinement of this one — drop it from
  // the tokens that steer the match so it can't pull the result toward the
  // substitute, while the full note is still retained on the ingredient.
  const matchNote = note ? note.replace(/\bor\b[\s\S]*$/i, '').trim() : '';
  const noteTokens = matchNote ? tokenize(matchNote) : [];
  const queryText = `${aliasQuery(query)} ${matchNote}`.toLowerCase();
  // `steer`: note tokens that only nudge the order (+0.05 each found in the description).
  const rank = (tokens: string[], requireAll: boolean, steer: string[] = []) =>
    foods
      .map((food) => {
        const raw = scoreMatch(tokens, food, requireAll);
        const score = Math.min(1, raw); // displayed score + confidence basis, capped to 0..1
        if (score === 0) return { food, score, raw, ranked: 0, otherForm: false };
        // Small rank-only tie-breaker toward foods we hold curated data for, so a
        // common ingredient lands on its better-documented food among equally-good
        // matches. Gated on a non-low score so a weak curated match can't leapfrog
        // a better one to the top (where it would block auto-selection); `score`/
        // confidence stay the textual match.
        const boosted = preferIds && food.fdcId != null && preferIds.has(food.fdcId) && score >= 0.55;
        let ranked = (boosted ? score + 0.05 : score) + formAdjust(queryText, food) + (weighable(food) ? WEIGHABLE_BONUS : 0);
        if (steer.length) {
          const desc = new Set(tokenize(food.description));
          ranked += 0.05 * steer.filter((t) => desc.has(t)).length;
        }
        return { food, score, raw, ranked, otherForm: namesOtherForm(queryText, food) };
      })
      .filter((m) => m.score > 0)
      // Tie-break deterministically so selection never depends on the dataset's
      // file order: first prefer a food we can weigh by volume (one carrying a
      // burnt-in density), so a volume amount always converts to grams; then the
      // higher TRUE (uncapped) score, so a focused name ("Beets") outranks one that
      // merely leads with the same noun ("Beet greens") once both saturate the
      // displayed 1.0 cap; then, on an exact tie, a USDA-led food over one another table
      // or a custom record leads, so a higher-band national fdcId (81_000_000+) never wins
      // the id tie-break below and displaces the USDA generic (a regional food wins a
      // regional term by out-scoring, not by id); then the higher fdcId — Foundation
      // foods carry the larger ids and the fuller nutrient analyses.
      .sort(
        (a, b) =>
          b.ranked - a.ranked ||
          (b.food.per100g ? 1 : 0) - (a.food.per100g ? 1 : 0) ||
          b.raw - a.raw ||
          (b.food.source ? 0 : 1) - (a.food.source ? 0 : 1) ||
          (b.food.fdcId ?? 0) - (a.food.fdcId ?? 0),
      );
  // Note tokens go BEFORE item tokens so the item's last word stays the overall
  // head-noun — the leads/head ranking then favours a food whose identity is the
  // item ("Cream, …") over one led by the note word ("Toppings, … cream").
  let ranked = noteTokens.length ? rank([...noteTokens, ...itemTokens], true) : [];
  // A note pass that finds only weak guesses (a compound-word reach, "black beans, dry" →
  // "Soybeans, black, … dry") gives way to the passes below, so the note never sinks a line
  // whose item alone matches well.
  if (ranked.every((m) => confidenceFor(m.score) === 'low')) ranked = [];
  // Soft re-rank: the note may carry identity ("milk", note "…I used soy") that no
  // single food satisfies together with the item under the strict AND rule. Before
  // dropping the note entirely, try a relaxed note+item match so that identity still
  // steers ranking ("soy" → "Soy milk" over plain dairy "Milk"). Only runs when the
  // strict note pass found nothing, so it can never override a clean full match.
  if (!ranked.length && noteTokens.length) {
    // When some food carries every item token, the item decides the match and the note only
    // steers the order: a food that misses the item itself ("black pepper" → serrano on its
    // "pepper" alone) is no match, and free-text note words never dilute the score.
    const byItem = rank(itemTokens, true, noteTokens);
    ranked = byItem.length ? byItem : rank([...noteTokens, ...itemTokens], false);
  }
  if (!ranked.length) ranked = rank(itemTokens, true);
  // When every food carrying all the item's words is another form ("red lentils, dry" finds only
  // "Pasta, red lentil, dry"), the foods carrying its identity words alone compete with them.
  if (ranked.length && ranked.every((m) => m.otherForm)) {
    const required = itemTokens.filter((t) => !OPTIONAL.has(t));
    if (required.length) ranked = mergeRanked(ranked, rank(required, true, noteTokens));
  }
  // Soft-optional retry: a descriptor like "whole" ("whole onion") ranked in the passes
  // above (so "whole wheat" already preferred the whole-grain food) but no base food
  // carries it. Before relaxing to a partial match, require only the identity tokens so
  // the base food ("Onions, raw") still resolves under the strict AND rule at full score.
  if (!ranked.length) {
    const required = itemTokens.filter((t) => !OPTIONAL.has(t));
    if (required.length && required.length < itemTokens.length) ranked = rank(required, true);
  }
  // An item naming alternatives ("mozzarella or cheddar") matches its first one.
  if (!ranked.length) {
    const [first, ...rest] = query.split(/\s+or\s+/i);
    const firstTokens = rest.length ? tokenize(aliasQuery(first)) : [];
    if (firstTokens.length) ranked = rank(firstTokens, true);
  }
  // A line naming a part of the food ("pomegranate seeds", "celery leaves") that no record
  // carries together with the food matches the food itself before any partial match.
  if (!ranked.length) {
    const parts = words(queryText, PART_WORDS);
    const identity = itemTokens.filter((t) => !parts.has(t.replace(/s$/, '')));
    if (identity.length && identity.length < itemTokens.length) ranked = rank(identity, true);
  }
  if (!ranked.length) ranked = rank(itemTokens, false);
  return ranked.slice(0, limit).map(({ food, score, ranked: rank, otherForm }) => ({ food, score, confidence: confidenceFor(score), rank, otherForm }));
}

type Ranked = { food: FoodRecord; score: number; raw: number; ranked: number; otherForm: boolean };
/** Two ranked lists as one, each food once, in rank order. */
function mergeRanked(a: Ranked[], b: Ranked[]): Ranked[] {
  const seen = new Set(a.map((m) => m.food));
  return [...a, ...b.filter((m) => !seen.has(m.food))].sort((x, y) => y.ranked - x.ranked || y.raw - x.raw || (y.food.fdcId ?? 0) - (x.food.fdcId ?? 0));
}

/** The per-100g nutrient vector for a matched food. */
export function foodToNutrientVector(food: FoodRecord): NutrientVector {
  return food.n;
}

/** A named portion's weight in grams, if the food defines that portion. */
export function portionGrams(food: FoodRecord, label: string): number | null {
  const want = label.trim().toLowerCase();
  const hit = food.portions?.find((p) => p.label.toLowerCase() === want);
  return hit?.grams ?? null;
}
