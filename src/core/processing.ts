/**
 * Recipe food-processing score from the NOVA classification (Monteiro 2019).
 *
 * Each matched food carries a reviewed NOVA group (1 unprocessed or minimally processed,
 * 2 culinary ingredient, 3 processed, 4 ultra-processed) from
 * src/data/food-nova-overrides.json, stamped into the food records (scripts/nova.mjs places
 * foods no recipe uses yet). Ingredients are classified one by one and home preparation is
 * not counted, as NOVA classifies the items of a culinary preparation (Monteiro 2016). The
 * recipe figure is the share of dish ENERGY in each group, the reference way NOVA is
 * aggregated in dietary surveys (Juul 2022; Martínez Steele 2023), at the cost of giving
 * energy-free additives no share, which the `containsUltraProcessed` flag covers instead.
 *
 * The band reads the ultra-processed (NOVA 4) share first:
 *   highly-processed     — UPF share ≥ UPF_HIGH_PCT
 *   minimally-processed  — UPF share < UPF_MINIMAL_MAX_PCT and NOVA 1+2 more than MINIMAL_GOOD
 *   moderately-processed — everything else: some ultra-processed energy below the high
 *                          cut-off, or a dish whose energy is mostly NOVA 3 (canned legumes,
 *                          cheese, bread), processed but not ultra-processed
 * The cut-offs are our design choice, in the 10 % steps the dose-response evidence is reported
 * in. For the share of energy, risk rises linearly: all-cause mortality HR 1.15 per 10 %
 * (Suksatan 2021), cardiovascular events RR 1.016 per 10 % (Qu 2024). Most pooled steps are
 * shares of food weight, or mix weight and energy (all-cause mortality HR 1.10 per 10 %, Liang
 * 2025; type 2 diabetes RR 1.12 per 10 %, Lane 2024, Barbaresko 2025), and no threshold in the
 * energy share is known. So "minimally processed" allows less than one 10 % step,
 * "highly processed" starts at two, and a majority of energy from groups 1–2 is the plain
 * meaning of "mostly minimally processed". For scale, the US adult diet draws 57 % of its
 * energy from ultra-processed food and 33 % from groups 1–2 (Juul 2022). The cohort figures
 * describe habitual whole diets, so applying them to one dish is a convention, not a
 * validated dish-level threshold.
 *
 * A matched food can be less processed than what the line calls for ("puff pastry" matched
 * to flour and butter). `novaFromText` reads the line for explicit processing markers and
 * `promoteNova` raises the group, unless the matched food already is the product the marker
 * names, in which case the reviewed food decides (NovaMarker.food); a sourdough bread matched
 * to a commercial-bread record is capped at the bread it names (NOVA_CAPS).
 *
 * Every figure is an estimate: NOVA assignment has modest inter-rater agreement (Fleiss'
 * κ 0.32 for marketed foods with ingredient lists, 0.34 for generic foods, Braesco 2022).
 */

export type NovaGroup = 1 | 2 | 3 | 4;

/**
 * An ingredient-text marker: `re` reads the line's identity part, `group` is the NOVA
 * group the named product has, and `food` recognises a food record that IS that product.
 * When the matched food is such a record its reviewed group (src/data/food-nova-overrides.json)
 * is authoritative and the marker is not applied, so a line marker can only raise a
 * line matched to a less processed proxy ("puff pastry" matched to flour and butter,
 * "vegan cream cheese" matched to cashews) and never contradicts the reviewed food.
 * processing.test.ts checks every marker against the reviewed foods it names.
 */
export interface NovaMarker {
  re: RegExp;
  group: 3 | 4;
  food: RegExp;
  /** The container marker (canned, tinned): its records are grouped by what was added
   *  (salt, syrup, oil), read from their sodium and sugar, not by the container. */
  byAdditions?: true;
}

const ANALOGUE_FOOD =
  /\b(?:plant[- ]based|vegan|dairy[- ]free|non[- ]dairy|alternatives?|imitat\w*|analog(?:ue)?s?)\b|\b(?:soy|soya|almond|cashew|oat|rice|hemp|pea)\b[^,]*\b(?:cheese|cream|yogh?urts?|yogourt|dessert|butter spread)\b|\byogh?urts?\b.*\b(?:soy|soya|almond|cashew|coconut|oat)\b|^soy\s*"?cream|\bsoy dessert\b/i;

/**
 * Ingredient-text markers of ultra-processed (NOVA 4) products, following the NOVA
 * definition of industrial formulations (Monteiro 2019): ready-made pastry and
 * biscuits, wrappers, instant stock (cubes, powders, granules: Monteiro 2019 lists
 * "powdered and packaged 'instant' soups", Monteiro 2016 meat and chicken extracts, and
 * 98 % of US stock-powder labels carry yeast extract or flavouring), instant products, flavoured
 * products (truffle oil), margarine, dairy analogues, gluten-free bread and flour blends,
 * reconstituted meat (sausages, hot dogs), and energy-free cosmetic additives (liquid
 * smoke, non-nutritive sweeteners, colourings, flavour enhancers, thickening gums).
 */
const NOVA4_MARKERS: NovaMarker[] = [
  { re: /\blady ?fingers?\b|\bsavoiardi\b/i, group: 4, food: /\blady ?fingers?\b|\bsavoiardi\b|\bsponge (?:biscuits?|fingers?)\b/i },
  { re: /\bpuff[- ]pastry\b/i, group: 4, food: /\bpuff\b/i },
  // Canned coconut milk and cream: 75 % and 79 % of plain US labels carry a thickener or
  // emulsifier (scripts/nova-label-survey/survey.mjs), so a canned line matched to fresh coconut
  // cream is the formulated product.
  {
    re: /\bcoconut (?:milk|cream)\b.*\b(?:cans?|tins?|canned|tinned)\b|\b(?:cans?|tins?|canned|tinned)\b.*\bcoconut (?:milk|cream)\b/i,
    group: 4,
    food: /\bcoconut\b.*\b(?:milk|cream)\b.*\bcanned\b|\bcanned\b.*\bcoconut\b/i,
  },
  {
    // Wheat wrappers (65 % of wonton-wrapper labels carry an additive); rice-paper
    // wrappers are rice, tapioca and salt, a processed food, and are not this marker.
    re: /\b(?:wonton|won ton|gyoza|dumpling|(?<!\brice\s)spring[- ]roll|egg[- ]roll)\s+(?:wrappers?|skins?|sheets?)\b/i,
    group: 4,
    food: /\b(?:won ?ton|egg[- ]roll|gyoza|dumpling)\b.*\b(?:wrappers?|skins?|sheets?)\b|^won ?ton\b/i,
  },
  {
    re: /\b(?:stock|bouillon)\s+(?:cubes?|powder|granules|pots?|concentrate|paste)\b|\bbouillon\b|\b(?:vegetable|chicken|beef|fish)\s+stock\s+(?:cubes?|powder)\b/i,
    group: 4,
    food: /\bbouillon\b|\b(?:stock|broth)\b.*\b(?:cubes?|powder|granul\w*|dehydrated|base|concentrate|paste)\b/i,
  },
  {
    re: /\binstant\s+(?:noodles?|ramen|soup|mash(?:ed)?|potato(?:es)?|pudding|custard|gravy|dessert|broth|stock|oats|polenta)\b/i,
    group: 4,
    food: /^(?!.*\bcoffee\b).*(?<!\bnon[- ])\binstant\b|\bpotato (?:flakes|granules)\b/i,
  },
  // A flavoured product, not a quality adjective ("well-flavoured stock", "full-flavoured").
  {
    re: /(?<!\b(?:well|full|richly|highly|strongly|deeply|nicely|delicately|mildly|lightly|subtly|un|non)[- ]?)\bflavou?red\b/i,
    group: 4,
    food: /(?<!\bun)flavou?red\b/i,
  },
  // A cheddar sold red or orange is coloured with annatto or carotenes, a cosmetic additive; the
  // plain cheddar it is matched to is not.
  { re: /\b(?:red|orange)\s+(?:(?:mature|mild|sharp|vintage|grated|shredded)\s+)?cheddar\b/i, group: 4, food: /\b(?:red|orange)\b.*\bcheddar\b/i },
  // Processed cheese (slices, singles, spread) is cheese melted with emulsifying salts.
  { re: /\bprocess(?:ed)?\s+(?:[a-z]+\s+)?cheese\b|\bcheese,?\s+processed\b|\bamerican\s+cheese\b|\bcheese\s+singles\b/i, group: 4, food: /\bprocess cheese\b/i },
  { re: /\bmargarine\b/i, group: 4, food: /\bmargarine\b|\b(?:vegetable|plant|butter)[- ](?:oil )?spread\b/i },
  // Dairy analogues are industrial formulations (Monteiro 2019): a vegan / plant-based /
  // dairy-free cheese, cream, butter, yogurt or mayonnaise is NOVA 4 even when matched to a
  // whole-food proxy (coconut cream for a "vegan mascarpone-style cream").
  {
    re: /\b(?:vegan|plant[- ]based|dairy[- ]free|non[- ]dairy)\s+(?:[a-z]+[- ])?(?:mascarpone|cheese|cream cheese|feta|parmesan|mozzarella|ricotta|butter|mayo(?:nnaise)?|yogh?urt|cream|cr[eè]me fra[iî]che|sour cream)\b/i,
    group: 4,
    food: ANALOGUE_FOOD,
  },
  // Truffle oil is olive oil flavoured with a synthetic aroma (2,4-dithiapentane).
  { re: /\btruffle\s+oil\b/i, group: 4, food: /\btruffle\b/i },
  // A gluten-free bread or flour blend is a formulation of starches with hydrocolloid gums;
  // a single gluten-free grain or flour ("gluten-free oat flour") is not.
  {
    re: /\bgluten[- ]free\s+(?:bread|flour|flour blend|baking mix|wraps?|crackers?|tortillas?)\b/i,
    group: 4,
    food: /\bgluten[- ]free\b.*\b(?:bread|flour|mix|blend|wraps?|crackers?|tortillas?)\b|\b(?:bread|flour|mix|blend)\b.*\bgluten[- ]free\b/i,
  },
  {
    re: /\b(?:sausages?|hot ?dogs?|frankfurters?|wieners?|bratwurst|chipolatas?)\b/i,
    group: 4,
    food: /\b(?:sausages?|hot ?dogs?|frankfurters?|wieners?|bratwurst|chipolatas?|chorizo)\b/i,
  },
  // Energy-free cosmetic additives (Monteiro 2019): they add no energy share but make the
  // dish contain an ultra-processed ingredient (ProcessingResult.ultraProcessedIngredients).
  {
    re: /\bliquid smoke\b|\b(?:stevia|sucralose|aspartame|saccharin|acesulfame|erythritol|xylitol|monk ?fruit sweetener|allulose)\b|\b(?:artificial |non[- ]nutritive |zero[- ]calorie )sweetener\b|\bfood colou?r(?:ing)?\b|\b(?:gel|liquid) colou?r(?:ing)?\b|\bmonosodium glutamate\b|\bmsg\b|\bxanthan\b|\bguar gum\b|\blecithin\b/i,
    group: 4,
    food: /\bliquid smoke\b|\b(?:stevia|sucralose|aspartame|saccharin|acesulfame|erythritol|xylitol|monk ?fruit|allulose|sweetener)\b|\bcolou?ring\b|\bglutamate\b|\bxanthan\b|\bguar\b|\blecithin\b/i,
  },
];

/**
 * Ingredient-text markers of processed (NOVA 3) foods (Monteiro 2019): cured meats,
 * canned foods, cheeses and ready-made pastes and spreads (pesto, hummus, curry paste:
 * most retail curry-paste labels carry no cosmetic additive, scripts/nova-label-survey/survey.mjs);
 * cured / smoked / salted / pickled foods are matched by PRESERVED_MARKERS, which exempt
 * preserved seasonings (smoked paprika, smoked salt) and salted butter (a NOVA 2 culinary
 * fat). A canned food record is classified by what was added to it (its sodium against the
 * raw food's), so the canned marker defers to a canned record.
 */
const NOVA3_MARKERS: NovaMarker[] = [
  {
    re: /\b(?:ham|bacon|prosciutto|pancetta|speck|salami|pepperoni|chorizo|guanciale|lardons?)\b/i,
    group: 3,
    food: /\b(?:ham|bacon|prosciutto|pancetta|speck|salami|pepperoni|chorizo|guanciale|lardons?|pork, cured)\b/i,
  },
  {
    // A canned vegetable, legume or fish is salted in most retail cans (66–84 % of plain US
    // canned tomato, bean and corn labels list salt, scripts/nova-label-survey/survey.mjs); a line
    // that says it was canned without salt, in water or juice, or is a juice, is not marked.
    re: /^(?!.*\b(?:no[- ]salt(?:[- ]added)?|without (?:added )?salt|unsalted|salt[- ]free|in (?:its own |their own |own |natural )?(?:water|juice)|(?:water|juice)[- ]pack(?:ed)?)\b)(?!^[^,(]*(?<!\bwith\s(?:their|its|the)\s)\bjuices?\s*(?:[,(]|$)).*(?:\b(?:canned|tinned)\b|\b\d+(?:[.,]\d+)?\s*(?:x\s*)?(?:cans?|tins?)\b|\b(?:cans?|tins?)\s+of\b|\bin\s+(?:brine|syrup)\b)/i,
    group: 3,
    food: /\b(?:canned|tinned|bottled|jarred|in (?:brine|water|juice|oil|syrup)|(?:juice|water) pack|drained|solids and liquids|aquafaba|puree, canned)\b/i,
    byAdditions: true,
  },
  // Ready-made spreads, pastes and sauces bought as one ingredient: jarred pesto, hummus, curry paste.
  { re: /\b(?:pesto|hummus|houmous)\b/i, group: 3, food: /\b(?:pesto|hummus|houmous)\b/i },
  { re: /\bcurry\s+paste\b/i, group: 3, food: /\bcurry\b.*\bpaste\b|\bpaste\b.*\bcurry\b|^curry$/i },
  {
    re: /(?<!\b(?:quark|curd)\s)\bcheese\b(?!,\s*(?:quark|curd))|\b(?:parmesan|parmigiano|pecorino|grana padano|feta|mozzarella|cheddar|gouda|halloumi|gruy[eè]re|emmental|brie|camembert|mascarpone|ricotta|manchego|roquefort|gorgonzola)\b/i,
    group: 3,
    food: /(?<!\b(?:quark|curd)\s)\bcheese\b(?!,\s*(?:quark|curd))|\b(?:parmesan|parmigiano|pecorino|grana padano|feta|mozzarella|cheddar|gouda|edam|halloumi|haloumi|gruy[eè]re|emmental|brie|camembert|mascarpone|ricotta|manchego|roquefort|gorgonzola|paneer|burrata)\b/i,
  },
];

/** Preservation markers (NOVA 3) — read after the seasoning phrases below are removed. */
const PRESERVED_MARKERS: NovaMarker[] = [
  {
    re: /\b(?:cured|smoked|pickled|brined)\b|\bsalted\b(?!\s+butter)/i,
    group: 3,
    food: /^(?!.*\b(?:paprika|piment[oó]n|salt|pepper)\b).*\b(?:cured|smoked|pickled?|pickles|brined|in brine|salted|lox|gravlax|kimchi|sauerkraut|kippered|jerky)\b/i,
  },
];

/**
 * A preserved SEASONING — smoked paprika / pimentón / salt / black pepper / chilli flakes,
 * chipotle — whose smoking or salting is not dish-level processing. Only the preserved
 * phrase itself is exempt: "pickled red peppers" or "pickled jalapeño chillies" are
 * preserved vegetables and still read as processed.
 */
const PRESERVED_SEASONING =
  /\b(?:cured|smoked|pickled|brined|salted)\s+(?:(?:sweet|hot|bittersweet|dulce|picante|sea|flaky|rock|dried|ground|crushed)\s+)*(?:paprika|piment[oó]n|salt|(?:black|white)\s+pepper(?:corns?)?|peppercorns?|chil(?:l)?i\s+(?:flakes|powder)|chipotles?(?:\s+(?:powder|flakes))?)\b|\b(?:paprika|piment[oó]n|salt|pepper)\b[^,]*,\s*smoked\b/gi;

/**
 * The identity part of an ingredient line that markers are read from: alternatives
 * ("butter or margarine", "butter/margarine", "olive oil (or a flavoured oil)") are
 * dropped so only the first-named ingredient counts, and a trailing seasoning clause
 * (", salt and pepper to taste") and a use clause (", for the tin", "(plus extra for the
 * hummus)") are dropped so their words don't describe the ingredient. A fraction's slash
 * ("1/2 cup") is not an alternative.
 */
export function identityText(text: string): string {
  return text
    .replace(/\(\s*or\b[^)]*\)/gi, ' ')
    .replace(/\(\s*(?:plus|for)\b[^)]*\)/gi, ' ')
    .replace(/,?\s*(?:plus\s+[^,)]*\s+)?\bfor\s+the\s+(?:tins?|cans?|pans?|dish|glasses|hummus|frosting|serving|garnish|topping|filling|top)\b[^,)]*/gi, '')
    .replace(/,\s*(?:plus\s+[^,]*\s+)?for\s+(?:the\s+|a\s+|an\s+)?(?:[a-z]+\s+)*?(?:tins?|cans?|pans?|dish|glasses|hummus|frosting|brushing|frying|greasing|serving|garnish|coating|dressing|sauce|topping|filling|dough|crust|glaze|marinade|batter|base|cheese|pesto)\b.*$/i, '')
    .split(/\s+or\s+|(?<!\d)\s*\/\s*|\s*\/\s*(?!\d)/i)[0]
    .replace(/,\s*(?:(?:and\s+)?(?:salt|(?:freshly\s+)?(?:ground\s+)?(?:black\s+)?pepper)|to taste|season(?:ed|ing)?)\b.*$/i, '')
    .trim();
}

/**
 * Lines that name a less processed form than the generic record they match: a sourdough
 * bread matched to a commercial-bread record is a processed (NOVA 3) bread — 52 % of US
 * sourdough-bread labels carry no ultra-processed marker, against 99 % of whole-wheat
 * sandwich-bread labels that do (scripts/nova-label-survey/survey.mjs) — so the line is capped at
 * the group of the product it names. Like a raising marker, a cap is skipped when the
 * matched food already is that product.
 */
export const NOVA_CAPS: readonly NovaMarker[] = [
  { re: /\bsourdough\b(?!\s+(?:starter|discard|levain))(?:.*\b(?:bread|loaf|boule|slices?)\b)?/i, group: 3, food: /\bsourdough\b/i },
];

/** Every marker, in the order they are read. */
export const NOVA_MARKERS: readonly NovaMarker[] = [...NOVA4_MARKERS, ...NOVA3_MARKERS, ...PRESERVED_MARKERS];

/**
 * The NOVA group an ingredient's original text explicitly signals (4 for an
 * ultra-processed product, 3 for a cured/canned/cheese-type processed food), or null
 * when the text carries no marker. Markers are read from the line's identity part
 * (`identityText`), not from alternatives or seasoning clauses. With `foodDescription`,
 * a marker whose product the matched food already is (its `food` pattern) is skipped,
 * so the reviewed food classification decides.
 */
export function novaFromText(text: string | null | undefined, foodDescription?: string | null): NovaGroup | null {
  if (!text) return null;
  const id = identityText(text);
  if (!id) return null;
  const applies = (m: NovaMarker, line: string) => m.re.test(line) && !(foodDescription && m.food.test(foodDescription));
  if (NOVA4_MARKERS.some((m) => applies(m, id))) return 4;
  if (NOVA3_MARKERS.some((m) => applies(m, id))) return 3;
  const unseasoned = id.replace(PRESERVED_SEASONING, ' ');
  if (PRESERVED_MARKERS.some((m) => applies(m, unseasoned))) return 3;
  return null;
}

/**
 * The matched food's NOVA group, capped when the line names a less processed bread than the
 * commercial-bread record it matched (NOVA_CAPS), then raised to the group its original
 * text signals when that is higher and the food is not itself the product the marker names. An
 * unclassified food (null) stays unclassified unless the text names an ultra-processed
 * product — markers refine a classification, they place only that one kind of line.
 */
export function promoteNova(
  foodNova: NovaGroup | null | undefined,
  text: string | null | undefined,
  foodDescription?: string | null,
): NovaGroup | null {
  const marker = novaFromText(text, foodDescription);
  // A line with no classified food is placed only when its text names an ultra-processed
  // product (liquid smoke, a sweetener), so the dish is still flagged as containing one.
  if (foodNova == null) return marker === 4 ? 4 : null;
  const id = text ? identityText(text) : '';
  const cap = NOVA_CAPS.find((m) => m.re.test(id) && !(foodDescription && m.food.test(foodDescription)) && /\bbread\b/i.test(foodDescription ?? ''));
  const base = cap && foodNova > cap.group ? cap.group : foodNova;
  return marker != null && marker > base ? marker : base;
}

/** One ingredient's contribution: its absolute dish energy and its NOVA group. */
export interface ProcessingItem {
  /** Absolute energy this ingredient contributes (kcal), or null when unknown. */
  energyKcal: number | null;
  /** Line's NOVA group (the matched food's, raised by its text markers), or null when unclassified. */
  nova: NovaGroup | null;
  /** The ingredient's name, listed when it is ultra-processed or unclassified. */
  name?: string | null;
}

export type ProcessingBand =
  | 'minimally-processed'
  | 'moderately-processed'
  | 'highly-processed';

export interface ProcessingResult {
  /** Energy share (%) of each NOVA group across the classified, energy-bearing mass. */
  pct: { n1: number; n2: number; n3: number; n4: number };
  /** % of energy from NOVA 1+2 (whole foods + culinary ingredients). */
  minimallyProcessedPct: number;
  /** % of energy from NOVA 4 (ultra-processed) — the risk signal the band reads first. */
  ultraProcessedPct: number;
  band: ProcessingBand;
  /** Whether any line is ultra-processed, energy-bearing or not (liquid smoke, a sweetener). */
  containsUltraProcessed: boolean;
  /** Names of the ultra-processed lines, in recipe order. */
  ultraProcessedIngredients: string[];
  /** Names of the lines that could not be classified (no matched food) and so carry no share. */
  unclassified: string[];
}

/** Ultra-processed (NOVA 4) energy share at/above which a dish is 'highly-processed':
 *  two of the 10 % steps the dose-response evidence is reported in (a design choice). */
export const UPF_HIGH_PCT = 20;
/** Ultra-processed energy share below which a dish can be 'minimally-processed': less
 *  than one 10 % step (a design choice). */
export const UPF_MINIMAL_MAX_PCT = 10;
/** NOVA 1+2 energy share a 'minimally-processed' dish must exceed: a majority of its energy. */
export const MINIMAL_GOOD = 50;

/** The band from the two shares (see the header for the cut-offs and their basis). */
export function processingBandFor(minimallyProcessedPct: number, ultraProcessedPct: number): ProcessingBand {
  if (ultraProcessedPct >= UPF_HIGH_PCT) return 'highly-processed';
  if (ultraProcessedPct < UPF_MINIMAL_MAX_PCT && minimallyProcessedPct > MINIMAL_GOOD) return 'minimally-processed';
  return 'moderately-processed';
}

/**
 * Energy-weighted NOVA distribution for a recipe. Only ingredients that carry both
 * a NOVA group and a positive energy contribution count toward the shares (an
 * energy-less line can't take a share of energy, exactly as a food with no usable energy
 * is left out of the Nutri-Score basis); an ultra-processed line counts toward
 * `containsUltraProcessed` whatever its energy, and a line with no group is listed in
 * `unclassified`. Returns undefined when nothing is classifiable, so the caller emits no
 * processing block.
 */
export function computeProcessing(items: ProcessingItem[]): ProcessingResult | undefined {
  const energy = { 1: 0, 2: 0, 3: 0, 4: 0 } as Record<NovaGroup, number>;
  let total = 0;
  const upf: string[] = [];
  const unclassified: string[] = [];
  let anyUpf = false;
  for (const it of items) {
    const name = it.name?.trim() || null;
    if (it.nova == null) {
      if (name && !unclassified.includes(name)) unclassified.push(name);
      continue;
    }
    if (it.nova === 4) {
      anyUpf = true;
      if (name && !upf.includes(name)) upf.push(name);
    }
    const kcal = it.energyKcal;
    if (kcal == null || !Number.isFinite(kcal) || kcal <= 0) continue;
    energy[it.nova] += kcal;
    total += kcal;
  }
  if (total <= 0) return undefined;

  const share = (g: NovaGroup) => round1((energy[g] / total) * 100);
  const pct = { n1: share(1), n2: share(2), n3: share(3), n4: share(4) };
  const minimallyProcessedPct = round1(((energy[1] + energy[2]) / total) * 100);
  const ultraProcessedPct = pct.n4;
  return {
    pct,
    minimallyProcessedPct,
    ultraProcessedPct,
    band: processingBandFor(minimallyProcessedPct, ultraProcessedPct),
    containsUltraProcessed: anyUpf,
    ultraProcessedIngredients: upf,
    unclassified,
  };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
