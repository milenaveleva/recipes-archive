/**
 * House rules: the owner's ingredient rules for every recipe on the site, as a gate
 * (`checkHouseRules`, wired into validate.ts `validateRecipe`) and as auto-fixes
 * (`normalizeIngredient` / `normalizeRecipe`, applied by the kifli import and the /add
 * authoring island before a recipe is written).
 *
 * Gate codes (severity in brackets):
 *   - FORBIDDEN_INGREDIENT [error]: meat as a dish component (fish and seafood are fine; a
 *     meat broth, stock, fat or gelatin is allowed), cow's milk, butter/ghee (dairy or vegan), coconut oil, dairy cream /
 *     sour cream / crème fraîche, mayonnaise, any alcohol (wine vinegar, mirin, sake and
 *     rice vinegar are not), refined grains (white rice, white pasta and noodles, white
 *     flour, white bread and breadcrumbs; plain couscous, gnocchi, starches and corn products
 *     are allowed) and every sweetener but honey (a low-FODMAP recipe, `isLowFodmapRecipe`, keeps
 *     its sugars and low-FODMAP syrups as written). Read from the ingredient item and the matched
 *     food; a note can clear a line ("flour, whole-wheat") but never forbid one.
 *   - FORBIDDEN_WORDING [error]: "handful", "≈" conversion notes, substitution annotations
 *     ("in place of", "instead of", …), and "dried"/"uncooked" on a staple (the lists say "dry").
 *   - KITCHEN_EQUIPMENT [error]: baking paper, foil, cling film, string, jars listed as ingredients
 *   - SALT [error]: a salt line (table, sea, kosher, flaky, rock, seasoned salts) in a recipe whose
 *     method only seasons with it; the house cooks without added salt (saltFree.ts). A line the
 *     method uses for a technique (a brine, drawing out water, a crust, a rim, a glaze, a pickle,
 *     a preservation) passes (`saltLinesToKeep`). The fix drops the line, keeps the pepper of a
 *     "salt and pepper" line, and takes the seasoning salt out of the method.
 *   - MEAT_SUGGESTION [error]: the method or tips suggest adding meat.
 *   - NOT_DRY_STAPLE [error]: a grain, pasta or pulse listed canned/cooked instead of as the
 *     dry record, its note just "dry" and its soaking and cooking a method step
 *     ("82 g chickpeas, dry" + "Soak the chickpeas … simmer until tender").
 *   - PORTION_80 [error]: a main course's single pasta/grain line is not 80 g dry per serving,
 *     when the grain is the base of the dish (`grainIsBase`).
 *   - DRINK_WATER [error; warn for a drink with no liquid]: in a drink the water and ice
 *     that are drunk count, and tea leaves / coffee are the brewed record.
 *   - OLIVE_OIL_UNIT, GINGER_UNIT, SOY_SAUCE_SALT, FORTIFIED_PLANT_MILK, FULL_FAT_COCONUT_MILK, EGG_COUNT [warn]: olive oil stored in another unit than tbsp/tsp,
 *     soy sauce or tamari that is not low-sodium soy sauce, FORTIFIED_PLANT_MILK a plant drink on a
 *     fortified record, FULL_FAT_COCONUT_MILK coconut milk that is not reduced-fat coconut milk,
 *     fresh ginger in another unit than grams, eggs stored
 *     by weight or with a size word ("large").
 *   - DUPLICATE_RECIPE [warn]: `findDuplicateRecipes`, which needs the whole corpus: a near-identical
 *     pair, or a kifli id excluded-ids.json lists as a near-duplicate or as removed by the owner.
 *
 * Pure and isomorphic like validate.ts: the food lookup is passed in.
 */
import type { FoodRecord } from './match';
import type { Issue, ValidatableIngredient, ValidatableRecipe } from './validate';
import { normalizeCourse } from './course';
import { parseIngredientLine, estimateMetric } from './parse';
import { canonicalUnit, classifyUnit, isSpoonUnit, volumeToMilliliters } from './units';
import { BLACK_PEPPER_ID, isSaltLine, pepperOfSaltLine, saltFreeMethod, saltLinesToKeep } from './saltFree';

export interface HouseIssue extends Issue {
  severity: 'error' | 'warn';
}

/* ----------------------------------------------------------------- text --- */

/** Lowercase, accent-free text for matching. */
export function fold(text: string | null | undefined): string {
  return (text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’‘]/g, "'");
}

/**
 * A line's ingredient itself, folded: the item without a parenthetical or a purpose clause
 * ("water for cooking the rice" → "water", "honey (for the chocolate cream)" → "honey").
 * A note or purpose names what the ingredient is used for, never what it is, so the house
 * rules read only this.
 */
export function ingredientCore(item: string | null | undefined): string {
  return fold(item)
    .replace(/\([^)]*\)?/g, ' ')
    .replace(/[,;].*$/, ' ')
    .replace(/\s+(?:for|to (?:serve|taste|garnish|finish|decorate|sprinkle|drizzle|brush|grease|dust|top))\b.*$/, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Plain drinking water (bottled / tap) — the only food a water line may match. */
export function isPlainWater(description: string): boolean {
  return /^(water, (bottled|tap|municipal|well)|beverages, water\b)/i.test(description);
}

/** Water / ice / soda-water lines (no other food word). */
export function isWaterLike(item: string): boolean {
  const words = fold(item).replace(/\([^)]*\)/g, ' ').split(/[^a-z]+/).filter(Boolean);
  if (!words.some((w) => /^(water|ice|soda)$/.test(w))) return false;
  const ok = /^(water|ice|soda|cube|cubes|sparkling|mineral|carbonated|still|tap|filtered|crushed|cold|hot|warm|lukewarm|boiling|chilled|iced|a|some|little|of|for|the|to|plus|extra|more|about|serving|serve|or|and|very|room|temperature|few|handful|cup|cups)$/;
  return words.every((w) => ok.test(w));
}

/* ------------------------------------------------------------ lexicons --- */

/** Meat words (fish and seafood are not meat here). */
const MEAT =
  /\b(chicken|chickens|beef|pork|lamb|mutton|veal|turkey|duck|goose|venison|rabbit|boar|bacon|hams?|prosciutto|pancetta|guanciale|lardons?|salami|chorizo|sausages?|pepperoni|mortadella|bresaola|speck|meatballs?|meat|minced meat|mincemeat|liver pate|offal|tripe|oxtail|brisket|gammon|jamon|quail|pheasant|kabanos|frankfurters?|hot dogs?|grouse|partridge|pigeon|bison|elk)\b/;
/** Meat-named phrases that are allowed: broths, fats, gelatin, plant-based stand-ins, homonyms. */
const MEAT_ALLOWED = [
  /\b(chicken|beef|pork|lamb|veal|turkey|duck|goose|bone|meat|ham|game)\s+(broth|stock|bouillon|consomme|fat|dripping|drippings|lard|gelatine?|stock cubes?|cubes?|base|powder|jus)\b/g,
  /\b(vegan|vegetarian|plant[- ]based|meatless|meat[- ]free|soy|soya|tofu|seitan|veggie|vegetable|mushroom|jackfruit|imitation|faux|mock|lentil|bean|chickpea)\s+(\w+\s+)?(chicken|beef|pork|bacon|ham|sausages?|meatballs?|mince|meat|chorizo|salami|burgers?|steaks?|cutlets?)\b/g,
  /\bchicken of the woods\b|\blamb'?s lettuce\b|\blambs lettuce\b|\bbeef(steak)? tomato(es)?\b|\bduck eggs?\b|\bquail eggs?\b|\bhot ?dog (buns?|rolls?)\b/g,
  /\b(coconut|crab|lobster|nut|walnut|pecan|mussel|shrimp|prawn|clam|scallop|oyster|squid|octopus|fish|crayfish|langoustine|sea urchin) ?meat\b/g,
  // Dish and shape names: Lúdláb ("goose foot") cake, goosefoot (a leaf vegetable).
  /\bgoose[- ]?f(oo|ee)t\b|\bludlab\b/g,
  /\bmeat[- ]free\b|\bmeatless\b|\bwithout (any )?meat\b|\bno meat\b|\bmeaty\b|\bmeat (substitutes?|alternatives?|analogues?|replacements?)\b|\bmeat-style\b|\bmeatball[- ]sized\b/g,
];
const MEAT_CATEGORY = /^(Poultry Products|Beef Products|Pork Products|Lamb, Veal, and Game Products|Sausages and Luncheon Meats)$/;

function stripAllowedMeat(text: string): string {
  let t = text;
  for (const re of MEAT_ALLOWED) t = t.replace(re, ' ');
  return t;
}

/** The meat word a text names, or null. */
export function meatWord(text: string): string | null {
  return MEAT.exec(stripAllowedMeat(fold(text)))?.[1] ?? null;
}

const PLANT_MILK = /\b(oat|almond|soy|soya|coconut|rice|cashew|hazelnut|pea|hemp|plant[- ]based|vegan|macadamia|walnut|pistachio|quinoa|flax|spelt|nut|tiger ?nut|grain|chocolate oat)\s+(milk|drink)\b/g;
const MILK_ALLOWED = /\bmilk (bread|loaf|loaves|rolls?|buns?)\b|\bbutter ?milk\b|\bmilk chocolate\b|\bmilk kefir\b|\bkefir\b|\bmilk thistle\b|\bbreast ?milk\b/g;
/** Allowed dairy made from milk: in a line naming one, "milk" only says what it is made of
 *  ("whole-milk Greek yogurt", "sheep's milk feta", "buffalo milk mozzarella"). */
const MILK_PRODUCT =
  /\b(yogh?urts?|kefir|skyr|labneh|quark|cheeses?|feta|mozzarella|ricotta|burrata|halloumi|paneer|cottage|mascarpone|parmesan|pecorino|manchego|brie|camembert|gouda|cheddar|haloumi|tvarog|curd)\b/;
const NUT_BUTTER =
  /\b(peanut|almond|cashew|hazelnut|nut|seed|sesame|sunflower|pistachio|pumpkin seed|cocoa|cacao|shea|apple|coconut|soy|macadamia|walnut|pecan|plum|apricot|pear|pumpkin|prune|quince|peach|fig|cherry|damson|fruit|berry|mango|date)\s+butter\b|\bbutter ?beans?\b|\bbutter ?nut\b|\bbutterhead\b|\bbutter lettuce\b|\bbutterbur\b/g;
const CREAM_ALLOWED =
  /\bice ?cream\b|\bcream cheese\b|\bcoconut cream\b|\bcream of\b|\bcashew cream\b|\b(plant[- ]based|vegan|soy|soya|oat|rice|almond|coconut|cashew)\s+([\w-]+\s+)?(cream|creme fraiche|sour cream)\b|\bcream crackers?\b|\bsalad cream\b|\bsour cream and onion\b/g;
const ALCOHOL =
  /\b(wines?|beers?|ales?|lagers?|stout|hard cider|alcoholic cider|scrumpy|perry|sherry|vermouth|marsala|madeira|port wine|brandy|cognac|armagnac|calvados|rum|vodka|gin|whisk(e)?y|bourbon|tequila|mezcal|liqueurs?|liquor|amaretto|kirsch|grappa|ouzo|pastis|schnapps|palinka|prosecco|champagne|cava|sangria|limoncello|cointreau|triple sec|baileys|kahlua|campari|aperol|alcohol|spirits?|absinthe|sambuca|grand marnier|pisco|cachaca|soju|shaoxing|makgeolli|unicum)\b/;
const ALCOHOL_ALLOWED =
  /\b(red |white |rice |sherry |champagne |cider |apple cider |balsamic |malt )?(wine )?vinegar\b|\bmirin\b|\bsake\b|\bginger (ale|beer)\b|\broot beer\b|\bnon[- ]alcoholic\b|\balcohol[- ]free\b|\b0\.0\b|\bde-?alcoholi[sz]ed\b/g;

const VINEGAR_ALTERNATIVE = /\b(apple )?(cider|(red |white )?wine)\b(?=\s*(or|and|\/|,)[^,;()]*\bvinegar\b)/g;

const PASTA_SHAPE =
  /\b(pasta|spaghetti(ni)?|penne|fusilli|linguine|tagliatelle|orecchiette|macaroni|lasagne|lasagna|farfalle|rigatoni|orzo|fettuccine|conchiglie|pappardelle|tortiglioni|paccheri|ditalini|bucatini|casarecce|gemelli|cavatappi|strozzapreti|trofie|tagliolini|capellini|vermicelli|ziti|mafaldine|lumache|pipe rigate|radiatori|maccheroni)\b/;
const WHOLE = /\bwhole[- ]?(wheat|meal|grain|spelt)\b|\bwholemeal\b|\bwholegrain\b|\bwholewheat\b|\bbrown\b|\bwild\b|\bblack\b|\bred rice\b|\bspelt\b|\bbuckwheat\b|\bsoba\b|\brye\b|\blentil\b|\bchickpea\b|\bbean\b|\bpea\b|\bedamame\b|\bkonjac\b|\bshirataki\b|\bzucchini\b|\bcourgette\b|\bglass\b|\bcellophane\b|\bmung\b|\bsweet potato\b|\bkelp\b|\btofu\b|\bmillet\b|\bquinoa\b|\bteff\b|\bsorghum\b|\bamaranth\b|\boat\b|\bbarley\b|\bkamut\b|\bgluten[- ]free\b|\bcorn\b|\bmaize\b|\bpolenta\b|\bcornmeal\b/;
const NOT_GRAIN_RICE =
  /\brice (paper|vinegar|wine|flour|starch|milk|drink|cakes?|crackers?|(malt )?syrup|bran|noodle soup)\b|\b(cauliflower|broccoli|puffed) rice\b|\briced\b|\brice[- ]based\b|\bpasta (cooking )?water\b|\bpasta sauce\b|\bspaghetti squash\b/g;
const FLOUR_OK =
  /\b(whole[- ]?(wheat|meal|grain)|wholemeal|wholegrain|wholewheat|spelt|rye|buckwheat|chickpea|gram|besan|almond|coconut|oat|rice|corn|maize|potato|tapioca|cassava|arrowroot|chestnut|hazelnut|teff|quinoa|millet|sorghum|amaranth|barley|lentil|pea|banana|semolina|durum|cornflour|cornstarch|flaxseed|linseed|psyllium|soy|soya|tigernut|acorn|gluten[- ]free)\b/;
const SWEETENER =
  /\b(sugars?|syrups?|molasses|treacle|jaggery|agave|stevia|erythritol|xylitol|sweeteners?|dextrose|glucose|fructose|sucrose|panela|muscovado|demerara|piloncillo|condensed milk|dulce de leche|maltodextrin|sucralose|aspartame|saccharin|isomalt|maltitol|monk ?fruit)\b|\b(caramels?)(?=\s*$|\s+(?:sauce|syrup|topping|drizzle|candies|candy|chips|bits|pieces|chews)\b)/;
/** Allowed: sweetener words that name no sweetener, and a honey syrup / caramel / glaze (its sweetener is honey). */
const SWEETENER_ALLOWED =
  /\b(pomegranate|date|grape|carob) molasses\b|\bsugar[- ]?snap\b|\bsnap peas?\b|\bno[- ]added[- ]sugars?\b|\bsugar[- ]free\b|\bno sugar\b|\bwithout sugar\b|\bunsweetened\b|\bsugar beets?\b|\bsugar ?(pumpkin|loaf)\b|\bsugarloaf\b|\bhoney[- ](syrup|caramel|glaze|water|sauce|drizzle)s?\b|\b(syrup|caramel|glaze)s? (made )?(of|from|with) honey\b/g;

const strip = (text: string, re: RegExp) => text.replace(re, ' ');

/**
 * Sweeteners a low-FODMAP recipe keeps as written (`isLowFodmapRecipe`): every sugar (white,
 * caster, brown, raw, icing), maple, golden, rice malt, brown rice, corn, glucose and simple
 * syrup, molasses, treacle, glucose and dextrose. The source designed the dish low FODMAP with
 * them; honey, their house swap, is high in excess fructose. Agave, fructose, high-fructose corn
 * syrup and the polyol and intense sweeteners are not on the list: they still take the house rule.
 */
const LOW_FODMAP_SWEETENER =
  /\b(?:(?:white|caster|castor|superfine|granulated|cane|brown|light brown|dark brown|raw|turbinado|demerara|muscovado|icing|powdered|confectioners'?|pure icing|coarse|pearl|sanding|vanilla|palm|coconut)\s+)*sugars?\b|\b(?:pure\s+)?(?:maple|golden|rice malt|brown rice|rice|light corn|corn|glucose|simple|sugar)\s+syrups?\b|\b(?:unsulph?ured\s+|blackstrap\s+)?molasses\b|\btreacle\b|\bdextrose\b|\bglucose\b/g;
/** A sweetener the low-FODMAP rule does not keep, even in a low-FODMAP recipe. */
const NOT_LOW_FODMAP_SWEETENER = /\b(agave|fructose|high[- ]fructose|hfcs|sorbitol|mannitol|xylitol|maltitol|isomalt|erythritol)\b/;

/**
 * The lists and source names of the archive's low-FODMAP imports: Monash FODMAP
 * (scripts/monash), FODMAP Everyday (scripts/fodmapeveryday) and Desiree Nielsen RD, whose
 * import is her "Low FODMAP Recipes" category (scripts/desireerd).
 */
export const LOW_FODMAP_LISTS = ['Monash FODMAP', 'FODMAP Everyday', 'Desiree Nielsen'];
export const LOW_FODMAP_SOURCES = ['monashfodmap.com', 'FODMAP Everyday', 'desireerd.com'];

/**
 * A low-FODMAP recipe, which keeps its sugars as written (`LOW_FODMAP_SWEETENER`): one imported
 * from a low-FODMAP source (`LOW_FODMAP_SOURCES` by `source.name`, or `LOW_FODMAP_LISTS`), one on
 * any list named low FODMAP, and one whose title or source page names it low FODMAP
 * ("…/vegan-low-fodmap-peanut-butter-cookies/").
 */
export function isLowFodmapRecipe(r: { title?: string | null; lists?: readonly string[] | null; source?: { name?: string | null; url?: string | null } | null }): boolean {
  const lowWords = /\blow[- ]fodmaps?\b/i;
  if (r.source?.name && LOW_FODMAP_SOURCES.includes(r.source.name)) return true;
  if ((r.lists ?? []).some((l) => LOW_FODMAP_LISTS.includes(l) || lowWords.test(l))) return true;
  if (r.title && lowWords.test(r.title)) return true;
  return !!r.source?.url && /low-fodmaps?\b/i.test(r.source.url);
}

/** Whether a line's sweetener words are all ones a low-FODMAP recipe keeps. */
function keptLowFodmapSweetener(t: string): boolean {
  const rest = strip(strip(t, SWEETENER_ALLOWED), LOW_FODMAP_SWEETENER);
  return !NOT_LOW_FODMAP_SWEETENER.test(t) && !SWEETENER.test(rest) && rest !== strip(t, SWEETENER_ALLOWED);
}

/** The recipe context a line's verdict can depend on. */
export interface HouseContext {
  /** The recipe is low FODMAP (`isLowFodmapRecipe`): its sugars stay as written. */
  lowFodmap?: boolean;
}

/** A note's descriptive words, without its purpose clauses and amounts ("whole-wheat, for the base" → "whole-wheat"). */
function noteWords(note: string | null | undefined): string {
  return fold(note)
    .split(/[,;()]/)
    .map((seg) => seg.trim())
    .filter((seg) => seg && !/^(?:(?:for|to|plus|about|approx|optional|or)\b|\d)/.test(seg))
    .join(' ');
}

/**
 * Why a line is forbidden by the house rules, or null. The line's item decides ("honey, for
 * the chocolate cream" is honey); its note can only clear it, when it names the allowed form
 * ("flour, whole-wheat"), never forbid it. Purpose clauses in the note are not read.
 */
export function forbiddenReason(itemText: string, food?: FoodRecord, note?: string | null, ctx: HouseContext = {}): string | null {
  const t = ingredientCore(itemText);
  const why = itemReason(t, food, ctx);
  // An item that keeps a comma ("flour, whole-wheat" when the parser left a parenthetical as the
  // note) carries descriptive words after it: they are read as note words.
  const tail = /[,;](.*)$/.exec(fold(itemText).replace(/\([^)]*\)?/g, ' '))?.[1];
  const n = why ? noteWords([tail, note].filter(Boolean).join(', ')) : '';
  return why && n && !itemReason(`${t} ${n}`, food, ctx) ? null : why;
}

/** forbiddenReason for a whole ingredient line as written ("200 g flour, whole-wheat"): its item and note read apart. */
export function lineForbiddenReason(raw: string, food?: FoodRecord, ctx: HouseContext = {}): string | null {
  const p = parseIngredientLine(raw);
  return forbiddenReason(p.item || raw, food, p.note, ctx);
}

function itemReason(t: string, food?: FoodRecord, ctx: HouseContext = {}): string | null {
  const d = fold(food?.description);
  const meat = meatWord(t);
  if (meat) return `meat ("${meat}")`;
  if (food && MEAT_CATEGORY.test(food.category ?? '') && !/\b(broth|stock|bouillon|fat|lard|gelatin)/.test(`${t} ${d}`)) {
    return `meat (matched "${food.description}")`;
  }

  const milkText = MILK_PRODUCT.test(t) ? strip(t, /\bmilk\b/g) : strip(strip(t, PLANT_MILK), MILK_ALLOWED);
  if (/\bmilk\b/.test(milkText) && !/\b(coconut|condensed)\b/.test(milkText)) return "cow's milk (use unsweetened oat milk)";
  if (/^milk,/.test(d) && !/\b(oat|almond|soy|soya|rice|coconut|cashew|hemp|pea|buttermilk|plant)\b/.test(d) && milkText === t) {
    return `cow's milk (matched "${food!.description}")`;
  }

  const butterText = strip(t, NUT_BUTTER);
  if (/\b(butter|ghee)\b/.test(butterText)) return 'butter/ghee (use extra virgin olive oil)';
  if (/^butter\b|\bghee\b|^butter oil/.test(d) && butterText === t) return `butter (matched "${food!.description}")`;
  if (/\bcoconut oil\b/.test(t)) return 'coconut oil (use extra virgin olive oil)';
  if (/^oil, coconut\b/.test(d)) return `coconut oil (matched "${food!.description}")`;

  const creamText = strip(t, CREAM_ALLOWED);
  if (/\b(cream|creme fraiche|creme|sour cream|smetana)\b/.test(creamText)) return 'dairy cream (use the plant-based version)';
  if (creamText === t && (/^cream,/.test(d) || /^sour cream|^cream, sour/.test(d)) && !/plant-based/.test(d)) {
    return `dairy cream (matched "${food!.description}")`;
  }

  if (/\bmayo(nnaise)?\b/.test(t) || /\bmayonnaise\b/.test(d)) return 'mayonnaise (use Greek yogurt)';

  // "apple cider or white wine vinegar": a cider/wine named as one of the vinegars.
  const alcoholText = strip(strip(t, VINEGAR_ALTERNATIVE), ALCOHOL_ALLOWED);
  const alc = ALCOHOL.exec(alcoholText);
  if (alc) return `alcohol ("${alc[1]}")`;
  if ((/^alcoholic beverage|\bbeer\b|\bliqueur\b/.test(d) || (/\bwine\b/.test(d) && !/vinegar/.test(d))) && alcoholText === t) {
    return `alcohol (matched "${food!.description}")`;
  }

  const refined = refinedGrain(t, d);
  if (refined) return refined;

  // A low-FODMAP recipe keeps its sugars as written.
  if (ctx.lowFodmap && keptLowFodmapSweetener(t)) return null;
  const sweetText = strip(t, SWEETENER_ALLOWED);
  const sweet = SWEETENER.exec(sweetText);
  if (sweet) return `sweetener ("${sweet[1] ?? sweet[2]}"; honey is the only sweetener)`;
  if (/^(sugars?|syrups?|sweeteners?|molasses)\b|^candies, caramel/.test(d) && sweetText === t && !/\bhoney\b/.test(t)) {
    return `sweetener (matched "${food!.description}")`;
  }
  return null;
}

/** A rice, by name or by a white-rice variety ("basmati", "arborio"). */
const WHITE_RICE_WORD = /\b(rice|risotto|basmati|jasmine|arborio|carnaroli)\b/;

/** Why a grain/flour/bread line is a refined grain, or null. */
function refinedGrain(t: string, d: string): string | null {
  const g = strip(t, NOT_GRAIN_RICE);
  const whole = WHOLE.test(g);
  if (WHITE_RICE_WORD.test(g) && !/\bnoodles?\b/.test(g) && !whole) {
    return 'white rice (use brown rice)';
  }
  if (/^rice, white\b/.test(d) && !whole) return 'white rice (use brown rice)';
  if (PASTA_SHAPE.test(g) && !whole && !/\b(sauce|gnocchi)\b/.test(g)) return 'refined pasta (use whole-wheat)';
  if (/\b(noodles?|udon|ramen|lo mein|chow mein)\b/.test(g) && !whole) return 'refined noodles (use the whole-grain version)';
  if (/^(pasta|noodles|spaghetti|macaroni)\b/.test(d) && !/whole-wheat|whole wheat|gluten-free|soba|cellophane|mung|buckwheat/.test(d) && !whole && !/\bgnocchi\b/.test(g)) {
    return 'refined pasta (use whole-wheat)';
  }
  if (/\bflour\b/.test(g) && !FLOUR_OK.test(g)) return 'refined flour (use whole-wheat flour)';
  if (/^(flour, wheat, all-purpose|wheat flour, white|flour, bread|flour, cake|flour, pastry)/.test(d) && !FLOUR_OK.test(g)) {
    return 'refined flour (use whole-wheat flour)';
  }
  if (/\bwhite bread\b|\bwhite breadcrumbs\b|\b(white|plain) (toast|baguette|rolls?|buns?)\b/.test(g) || (/\bpanko\b/.test(g) && !whole)) {
    return 'white bread (use whole-wheat)';
  }
  if (/\b(bread ?crumbs|breadcrumbs)\b/.test(g) && !whole) return 'white breadcrumbs (use whole-wheat)';
  if (/^bread, (white|crumbs)/.test(d) && !whole) return 'white bread (use whole-wheat)';
  return null;
}

/* -------------------------------------------------------------- staples --- */

/** Grains and pasta weighed for a portion (starch noodles count: rice, mung bean / pea glass noodles). */
const GRAIN =
  /\b(pasta|spaghetti(ni)?|penne|fusilli|linguine|tagliatelle|orecchiette|macaroni|lasagne|lasagna|farfalle|rigatoni|orzo|fettuccine|conchiglie|pappardelle|tortiglioni|paccheri|ditalini|bucatini|casarecce|gemelli|cavatappi|strozzapreti|trofie|tagliolini|capellini|maccheroni|noodles?|udon|soba|rice|couscous|bulgur|bulghur|quinoa|barley|farro|freekeh|buckwheat|millet|spelt)\b/;
/** Dried pulses. */
const LEGUME =
  /\b(chickpeas?|garbanzos?|lentils?|(kidney|black|white|cannellini|borlotti|pinto|navy|haricot|butter|adzuki|aduki|mung|cranberry|black-eyed|flageolet|great northern|black turtle) beans?|split peas|black-eyed peas|dal|dhal)\b/;
const NOT_STAPLE =
  /\b(broad beans?|fava beans?|lima beans?|edamame|soy ?beans?|wax beans?|yellow beans?|rice (paper|vinegar|wine|flour|milk|drink|cakes?|crackers?|syrup|bran)|(cauliflower|broccoli|puffed) rice|riced|flour|pasta sauce|noodle soup|bean sprouts?|bean paste|baked beans|green beans|runner beans|french beans|string beans|vanilla|coffee|cocoa|jelly|sauce|hummus|crisps|chips|flakes|crackers|tortillas?|breads?|sourdough|rolls?|buns?|breadcrumbs?|croutons?|pita|focaccia|ciabatta|baguettes?|lentil pasta|chickpea pasta|bean pasta|spaghetti squash|zoodles|(kelp|seaweed|zucchini|courgette|sweet potato|konjac|shirataki|cucumber|daikon|carrot|squash|butternut|beet|beetroot|vegetable|veggie|spiralized|spiralised|palm|hearts of palm|tofu) (noodles?|spaghetti|pasta|linguine|fettuccine|ribbons))\b/;

/** Whether a line's item is a staple (grain, pasta, rice or dried pulse). */
export function isStaple(item: string): boolean {
  const t = ingredientCore(item);
  if (NOT_STAPLE.test(t)) return false;
  return GRAIN.test(t) || LEGUME.test(t);
}
/** Whether a line's item is a grain or pasta weighed for the 80 g main-course portion. */
export function isPortionGrain(item: string): boolean {
  const t = ingredientCore(item);
  return !NOT_STAPLE.test(t) && GRAIN.test(t);
}

const COOKED_WORD = /\b(canned|tinned|cooked|pre-?cooked|precooked|leftover|drained|boiled|ready[- ]to[- ]eat|microwave(able)?|instant)\b/;
const FOOD_COOKED_STATE = /\b(cooked|boiled|canned|drained|steamed|microwaved|ready-to-heat|ready to eat)\b/;

/* ------------------------------------------------------------- wording --- */

const SUBSTITUTION = /\b(in place of|instead of|replaces? the|replacing|swap(ped)? for|classic version)\b/;
const STAPLE_STATE_WORD = /\b(dried|uncooked)\b/;

/** Kitchen kit that imported recipes sometimes list as an ingredient; it belongs in the method, not the list. */
const KITCHEN_KIT = /^(?:\d+\s*)?(?:(?:pieces?|sheets?|rolls?) (?:of )?)?(?:baking paper|baking parchment|parchment(?: paper)?|greaseproof paper|cling ?film|plastic wrap|(?:aluminium|aluminum|tin) foil|foil|kitchen (?:string|twine|paper)|butcher'?s twine|skewers?|toothpicks?|cocktail sticks?|muffin (?:cases|liners)|cupcake liners|(?:preserving|glass|mason|kilner) jars?|jars?)$/i;
export function isKitchenKit(item: string): boolean {
  return KITCHEN_KIT.test(item.trim());
}

/** Wording problems on one line (raw, item, note). */
export function wordingProblems(ing: Pick<ValidatableIngredient, 'raw' | 'item' | 'note'>): string[] {
  const text = fold(`${ing.raw} ${ing.item ?? ''} ${ing.note ?? ''}`);
  const out: string[] = [];
  if (/\bhandfuls?\b/.test(text)) out.push('"handful" — write the weight in grams');
  if (/≈/.test(text)) out.push('"≈" conversion note — list the dry/raw weight itself');
  const sub = SUBSTITUTION.exec(text);
  if (sub) out.push(`substitution annotation ("${sub[1]}") — the recipe simply uses the ingredient`);
  if (STAPLE_STATE_WORD.test(text) && isStaple(ing.item || ing.raw)) {
    out.push(`"${STAPLE_STATE_WORD.exec(text)![1]}" on a staple — the note says "dry"`);
  }
  return out;
}

/* ---------------------------------------------------------------- eggs --- */

const EGG_ITEM = /^(?:whole |large |medium |small |extra-large |free-range |organic )*eggs?(?: (?:yolks?|whites?))?$/i;
const EGG_SIZE_WORD = /\b(small|medium|large|extra-large|xl|jumbo|size [smlx]+)\b/i;
export function isEggItem(item?: string | null): boolean {
  return !!item && EGG_ITEM.test(item.trim());
}

/* ---------------------------------------------------------------- drinks --- */

const STEEP_SOLID = /\btea ?bags?\b|\b(tea|rooibos|chamomile|hibiscus|mate|earl grey|sencha|oolong|darjeeling)\s+(leaves|leaf)\b|\bloose[- ]leaf\b|\bcoffee (beans?|grounds?)\b|\bground coffee\b|\bespresso beans\b|\bcoffee, ground\b/;
const LIQUID_WORD = /\b(water|ice|soda|milk|juice|tea|coffee|espresso|kefir|kombucha|lemonade|broth|smoothie|yogurt|yoghurt|cream|drink|tonic|cider|nectar|buttermilk|lassi|ayran|infusion|cordial)\b/;

/* ---------------------------------------------------------------- check --- */

const MAIN_GRAMS_PER_SERVING = 80;
const PORTION_TOLERANCE_G = 5;
const MIN_PORTION_GRAIN_G = 30;

/** Mass units a weighed line is stored in. */
const isMassUnit = (unit?: string | null) => classifyUnit(unit) === 'mass';

/** The recipe's single pasta/grain line weighed for a portion (≥ 30 g per serving), or null. */
export function portionGrainLine<T extends ValidatableIngredient>(ings: T[], servings: number): { index: number; ing: T } | null {
  const hits: number[] = [];
  ings.forEach((ing, i) => {
    if (ing.excludeFromNutrition || !isPortionGrain(ing.item || ing.raw)) return;
    if (!isMassUnit(ing.unit) || ing.grams == null) return;
    if (ing.grams / servings >= MIN_PORTION_GRAIN_G) hits.push(i);
  });
  return hits.length === 1 ? { index: hits[0], ing: ings[hits[0]] } : null;
}

/** Main-course recipes exempt from the 80 g rule (a pasta frittata uses leftover pasta as a binder). */
const PORTION_EXEMPT_TITLE = /\bfrittata\b/i;

/** A title naming a grain, pasta or grain dish. */
const GRAIN_DISH_TITLE = new RegExp(
  `${GRAIN.source}|\\b(risotto|pilaf|pilau|plov|paella|biryani|jambalaya|fried rice|congee|tabbouleh|mac(aroni)? (and|&|n) cheese|ramen|pho|pad thai|lo mein|chow mein|gnocchi|polenta)\\b`,
);
/** A title naming a dish that only contains some grain: a bake, fritter, casserole, gratin, patty, croquette, stuffed vegetable or soup. */
const GRAIN_INSIDE_TITLE =
  /\b(bakes?|rakott|fritters?|casseroles?|gratins?|patt(y|ies)|croquettes?|cakes|burgers?|balls|stuffed|filled|soups?|chowders?|broth)\b/;

/** An ingredient group holding a separately cooked side ("Side", "To serve", "For serving"). */
const SIDE_GROUP = /\b(sides?|serv(e|ing)|accompaniments?)\b/;

/**
 * Whether the main course's grain line is the base of the dish, so the 80 g-per-serving rule
 * applies. A separately cooked side grain (its own "Side" / "To serve" / "For serving" group, or
 * a "to serve" note) always counts, whatever the dish. Otherwise the title must not name a dish
 * that merely contains some grain (a bake, fritter, casserole, gratin, patty, croquette,
 * stuffed vegetable or soup; a "Pasta" or "For the rice filling" group does not override it),
 * and either the grain's group or the title names the grain, pasta or a grain dish, or the
 * grain is the heaviest ingredient by dry weight. `dryGrams` gives each line's dry weight, or
 * null when unknown (an unknown line is left out of the comparison).
 */
export function grainIsBase(title: string | undefined, grainIndex: number, dryGrams: (number | null)[], grainGroup?: string | null): boolean {
  // `grainGroup`: the grain line's group name and note.
  const t = fold(title);
  const group = fold(grainGroup);
  if (SIDE_GROUP.test(group)) return true;
  if (GRAIN_INSIDE_TITLE.test(t)) return false;
  if (GRAIN.test(group) || GRAIN_DISH_TITLE.test(t)) return true;
  const g = dryGrams[grainIndex] ?? 0;
  return dryGrams.every((d, i) => i === grainIndex || d == null || d <= g);
}

/**
 * Dry weight of a line: its grams less the matched food's water, or null when the food's water
 * is unknown (an unmatched 500 g of spinach is mostly water, so its wet weight would mislead).
 */
function dryWeight(grams: number | null | undefined, food?: FoodRecord): number | null {
  const w = food?.n?.water_g;
  return grams == null || w == null ? null : grams * (1 - w / 100);
}

/** The house-rule findings for one recipe. `recipe.body` (method + tips markdown) feeds MEAT_SUGGESTION. */
export function checkHouseRules(recipe: ValidatableRecipe, foodById: Map<number, FoodRecord>): HouseIssue[] {
  const out: HouseIssue[] = [];
  const ings = recipe.ingredients ?? [];
  const label = (ing: ValidatableIngredient) => `"${ing.raw}"`;
  const course = normalizeCourse(recipe.course);
  const lowFodmap = isLowFodmapRecipe(recipe);
  const steps = (recipe.body ?? '').split('\n').filter((l) => /^\d+\.\s/.test(l)).map((l) => l.replace(/^\d+\.\s+/, ''));
  const saltKept = saltLinesToKeep(
    ings.map((ing) => ({ raw: ing.raw, item: ing.item || ing.raw, fdcId: ing.fdcId, note: ing.note, group: ing.group })),
    steps,
    recipe.title,
  );

  ings.forEach((ing, idx) => {
    const item = ing.item || ing.raw;
    const food = ing.fdcId != null ? foodById.get(ing.fdcId) : undefined;
    const why = forbiddenReason(item, food, ing.note, { lowFodmap });
    if (why) out.push({ severity: 'error', code: 'FORBIDDEN_INGREDIENT', ingredientIndex: idx, message: `${label(ing)}: ${why}` });
    if (isKitchenKit(item)) out.push({ severity: 'error', code: 'KITCHEN_EQUIPMENT', ingredientIndex: idx, message: `${label(ing)}: kitchen kit, not an ingredient; drop the line` });
    if (!saltKept.has(idx) && isSaltLine({ raw: ing.raw, item, fdcId: ing.fdcId })) out.push({ severity: 'error', code: 'SALT', ingredientIndex: idx, message: `${label(ing)}: the house cooks without salt and the method uses none for a brine, drawing out water, a crust, a rim, a glaze, a pickle or a preservation; drop the line` });
    for (const w of wordingProblems(ing)) out.push({ severity: 'error', code: 'FORBIDDEN_WORDING', ingredientIndex: idx, message: `${label(ing)}: ${w}` });
    const nd = notDryStaple(ing, food);
    if (nd) out.push({ severity: 'error', code: 'NOT_DRY_STAPLE', ingredientIndex: idx, message: `${label(ing)}: ${nd}` });

    if (/\bolive oil\b/i.test(item) && ing.quantity != null) {
      if (!isSpoonUnit(ing.unit)) {
        out.push({ severity: 'warn', code: 'OLIVE_OIL_UNIT', ingredientIndex: idx, message: `${label(ing)}: olive oil is stored in tbsp/tsp` });
      }
    }
    if (ing.fdcId != null && UNFORTIFIED_PLANT_MILK[ing.fdcId] != null) {
      out.push({ severity: 'warn', code: 'FORTIFIED_PLANT_MILK', ingredientIndex: idx, message: `${label(ing)}: plant milks are unfortified (fdcId ${UNFORTIFIED_PLANT_MILK[ing.fdcId]})` });
    }
    if (isCoconutMilk(item, ing.fdcId) && !isReducedFatCoconutMilk(item, ing.fdcId)) {
      out.push({ severity: 'warn', code: 'FULL_FAT_COCONUT_MILK', ingredientIndex: idx, message: `${label(ing)}: coconut milk is reduced-fat coconut milk (fdcId ${HOUSE_FOODS.coconutMilk})` });
    }
    if (isSoySauce(item) && (ing.fdcId !== HOUSE_FOODS.lowSodiumSoySauce || !/^low-sodium soy sauce$/i.test(item.trim()))) {
      out.push({ severity: 'warn', code: 'SOY_SAUCE_SALT', ingredientIndex: idx, message: `${label(ing)}: soy sauce is low-sodium soy sauce (fdcId ${HOUSE_FOODS.lowSodiumSoySauce})` });
    }
    if (isFreshGinger(item, ing.note, ing.unit) && ing.quantity != null && canonicalUnit(ing.unit) !== 'gram') {
      out.push({ severity: 'warn', code: 'GINGER_UNIT', ingredientIndex: idx, message: `${label(ing)}: fresh ginger is stored in grams` });
    }
    if (isEggItem(item) && ing.quantity != null) {
      const dim = classifyUnit(ing.unit);
      if (dim === 'mass' || dim === 'volume' || EGG_SIZE_WORD.test(`${ing.unit ?? ''} ${item}`)) {
        out.push({ severity: 'warn', code: 'EGG_COUNT', ingredientIndex: idx, message: `${label(ing)}: eggs are stored as a count without a size word` });
      }
    }
  });

  if (course === 'main' && !PORTION_EXEMPT_TITLE.test(recipe.title ?? '')) {
    const servings = recipe.servings ?? 4;
    const grain = portionGrainLine(ings, servings);
    const dry = ings.map((i) => (i.excludeFromNutrition ? null : dryWeight(i.grams, i.fdcId != null ? foodById.get(i.fdcId) : undefined)));
    // A dry grain is nearly all dry matter: an unmatched grain line counts at its own weight.
    if (grain) dry[grain.index] ??= grain.ing.grams ?? null;
    if (grain && grainIsBase(recipe.title, grain.index, dry, `${grain.ing.group ?? ''} ${grain.ing.note ?? ''}`)) {
      const want = servings * MAIN_GRAMS_PER_SERVING;
      if (Math.abs(grain.ing.grams! - want) > PORTION_TOLERANCE_G) {
        out.push({
          severity: 'error',
          code: 'PORTION_80',
          ingredientIndex: grain.index,
          message: `${label(grain.ing)}: ${grain.ing.grams} g for ${servings} servings — a main course takes ${MAIN_GRAMS_PER_SERVING} g dry per serving (${want} g)`,
        });
      }
    }
  }

  if (course === 'drink') {
    let liquid = false;
    ings.forEach((ing, idx) => {
      const item = ing.item || ing.raw;
      const t = fold(item);
      const food = ing.fdcId != null ? foodById.get(ing.fdcId) : undefined;
      if (isWaterLike(item)) {
        if (ing.excludeFromNutrition) {
          out.push({ severity: 'error', code: 'DRINK_WATER', ingredientIndex: idx, message: `${label(ing)}: water and ice in a drink are drunk — count them, matched to plain water` });
        }
        liquid = true;
        return;
      }
      if (STEEP_SOLID.test(t) && !ing.excludeFromNutrition && !(food && /\bbrewed\b/i.test(food.description))) {
        out.push({ severity: 'error', code: 'DRINK_WATER', ingredientIndex: idx, message: `${label(ing)}: list the steeped tea/coffee as the brewed beverage (e.g. "250 ml black tea, brewed from 1 tbsp loose leaves")` });
      }
      if (LIQUID_WORD.test(t) || food?.category === 'Beverages' || /\bjuice\b/i.test(food?.description ?? '')) liquid = true;
    });
    if (!liquid && ings.length) out.push({ severity: 'warn', code: 'DRINK_WATER', message: 'a drink with no liquid line (water, milk, juice, tea…)' });
  }

  if (recipe.body) out.push(...methodIssues(recipe.body));
  return out;
}

/** MEAT_SUGGESTION findings for a recipe's method and tips text. */
export function methodIssues(body: string): HouseIssue[] {
  return meatSuggestions(body).map((m) => ({
    severity: 'error' as const,
    code: 'MEAT_SUGGESTION' as const,
    message: `method/tips suggest meat ("${m}") — fish and seafood are fine, meat is not`,
  }));
}

/** Why a staple line is not stored as its dry record, or null. */
export function notDryStaple(ing: ValidatableIngredient, food?: FoodRecord): string | null {
  const item = ing.item || ing.raw;
  if (ing.excludeFromNutrition || !isStaple(item)) return null;
  const text = fold(`${item} ${ing.note ?? ''}`);
  const saysDry = /\b(dry|raw)\b/.test(text);
  const cookedWord = COOKED_WORD.exec(text) ?? (isCanned(ing.raw, ing.unit) ? ['can', 'canned'] : null);
  const foodCooked = food ? FOOD_COOKED_STATE.test(fold(food.description)) && !/\b(raw|dry|uncooked)\b/.test(fold(food.description)) : false;
  if (foodCooked) return `matched the cooked/canned record "${food!.description}" — store the dry record at its dry weight, note "dry", with the soaking and cooking as a method step ("82 g chickpeas, dry")`;
  if (cookedWord && !saysDry) return `says "${cookedWord[1]}" — store the dry weight, note "dry", with the soaking and cooking as a method step ("82 g chickpeas, dry")`;
  if (isFreshPasta(item) && !saysDry) return 'fresh pasta — store the dry pasta at its dry-matter weight with the note "dry" and the cooking as a method step';
  return null;
}

/** A line measured in cans or tins ("1 can chickpeas", "2 tins cannellini beans") is canned. */
function isCanned(raw: string, unit?: string | null): boolean {
  return /\b(cans?|tins?)\b/.test(fold(raw)) || /^(cans?|tins?)$/i.test(unit ?? '');
}

/** Fresh pasta or noodles ("fresh tagliatelle"), which the lists give as the dry weight. */
function isFreshPasta(item: string): boolean {
  const t = fold(item);
  return /\bfresh\b/.test(t) && GRAIN.test(t) && !/\brice\b/.test(t) && !NOT_STAPLE.test(t);
}

/** Shellfish whose flesh a method calls "the meat". */
const SHELLFISH = /\b(mussels?|shrimps?|prawns?|crabs?|lobsters?|clams?|scallops?|oysters?|squid|octopus|langoustines?|crayfish|shells?)\b/;

/**
 * Meat words the method/tips text suggests, deduplicated. A bare "meat" in a sentence about
 * shellfish ("open the mussels and put the meat in a bowl") is the shellfish's flesh, unless the
 * sentence offers meat as an alternative ("meat or fish").
 */
export function meatSuggestions(body: string): string[] {
  const found = new Set<string>();
  const re = new RegExp(MEAT.source, 'g');
  for (const sentence of fold(body).split(/(?<=[.!?])\s+|\n+/)) {
    const t = stripAllowedMeat(sentence);
    for (const m of t.matchAll(re)) {
      if (m[1] === 'meat' && SHELLFISH.test(t) && !/\bmeat (or|and)\b|\b(or|and) meat\b/.test(t)) continue;
      found.add(m[1]);
    }
  }
  return [...found];
}

/* ------------------------------------------------------------ duplicates --- */

export interface CorpusRecipe {
  slug: string;
  kifliId?: number | null;
  ingredients?: ValidatableIngredient[];
}

/** Ingredient fdcId → share of the recipe's counted weight. */
function weightProfile(ings: ValidatableIngredient[] = []): Map<number, number> {
  const w = new Map<number, number>();
  for (const i of ings) {
    if (i.excludeFromNutrition || i.fdcId == null || !(i.grams! > 0)) continue;
    w.set(i.fdcId, (w.get(i.fdcId) ?? 0) + i.grams!);
  }
  const total = [...w.values()].reduce((a, b) => a + b, 0);
  for (const [k, v] of w) w.set(k, total > 0 ? v / total : 0);
  return w;
}

/** Jaccard of two fdcId sets and the histogram intersection of their weight shares. */
export function recipeSimilarity(a: ValidatableIngredient[] = [], b: ValidatableIngredient[] = []): { jaccard: number; weight: number } {
  const pa = weightProfile(a);
  const pb = weightProfile(b);
  if (!pa.size || !pb.size) return { jaccard: 0, weight: 0 };
  let inter = 0;
  let weight = 0;
  for (const [k, v] of pa) {
    if (pb.has(k)) {
      inter++;
      weight += Math.min(v, pb.get(k)!);
    }
  }
  return { jaccard: inter / (pa.size + pb.size - inter), weight };
}

export const DUPLICATE_JACCARD = 0.75;
export const DUPLICATE_WEIGHT = 0.75;

/**
 * DUPLICATE_RECIPE warnings over a set of candidates checked against a corpus: a pair whose
 * ingredient-fdcId Jaccard and weight similarity both reach 0.75, or a candidate whose kifli id
 * is listed as a near-duplicate in scripts/kifli/excluded-ids.json (`excluded`: id → kept slug).
 */
export function findDuplicateRecipes(
  candidates: CorpusRecipe[],
  corpus: CorpusRecipe[],
  excluded: Record<string, string> = {},
): { slug: string; issue: HouseIssue }[] {
  const out: { slug: string; issue: HouseIssue }[] = [];
  const seenPair = new Set<string>();
  for (const c of candidates) {
    const listed = c.kifliId != null ? excluded[String(c.kifliId)] : undefined;
    if (listed) {
      const removed = /^removed:\s*(.*)$/.exec(listed);
      const message = removed
        ? `kifli id ${c.kifliId} was removed by the owner (${removed[1]}) — listed in excluded-ids.json`
        : `kifli id ${c.kifliId} is listed in excluded-ids.json as a near-duplicate of ${listed}`;
      out.push({ slug: c.slug, issue: { severity: 'warn', code: 'DUPLICATE_RECIPE', message } });
    }
    for (const o of corpus) {
      if (o.slug === c.slug) continue;
      const key = [c.slug, o.slug].sort().join('|');
      if (seenPair.has(key)) continue;
      const s = recipeSimilarity(c.ingredients, o.ingredients);
      if (s.jaccard >= DUPLICATE_JACCARD && s.weight >= DUPLICATE_WEIGHT) {
        seenPair.add(key);
        out.push({
          slug: c.slug,
          issue: {
            severity: 'warn',
            code: 'DUPLICATE_RECIPE',
            message: `near-duplicate of ${o.slug} (ingredient overlap ${Math.round(s.jaccard * 100)} %, weight similarity ${Math.round(s.weight * 100)} %)`,
          },
        });
      }
    }
  }
  return out;
}

/* ============================================================ normalize === */

/** One ingredient line as the importers hold it before parsing and matching. */
export interface NormalizableLine {
  /** The ingredient line as written ("2 tbsp olive oil"). */
  raw: string;
  /** Pinned food, when known. */
  fdcId?: number | null;
  /** Known weight in grams, when the line carries one beyond its text. */
  grams?: number | null;
  exclude?: boolean;
  cooking?: string | null;
  proxyOk?: boolean;
  /** The eaten share of a mostly discarded ingredient (a brine, a frying oil); kept by every fix. */
  eatenFraction?: number | null;
  group?: string;
  /** The pulse was bought canned; set when the canned line becomes its dry equivalent. */
  canned?: boolean;  /** The recipe's own yield (a stock scored as what it makes); kept by every fix. */
  yieldLine?: boolean;
}

export interface NormalizableRecipe {
  title?: string;
  course?: string;
  /** Curated lists and the source: a low-FODMAP recipe keeps its sugars (isLowFodmapRecipe). */
  lists?: string[];
  source?: { name?: string; url?: string } | null;
  servings?: number;
  ingredients: NormalizableLine[];
  /** Method steps, one per entry. */
  steps?: string[];
  tips?: string[];
}

export interface NormalizeResult<T> {
  value: T;
  /** Human-readable list of what was changed. */
  changes: string[];
}

/** Foods the auto-fixes pin. */
export const HOUSE_FOODS = {
  oliveOil: 84006177,
  extraVirginOliveOil: 92008112,
  oatMilk: 9000103,
  plantCream: 82011214,
  plantSourCream: 82019693,
  greekYogurt: 171304,
  /** The house vegetable broth: the owner's stock cube (stockCube) made up at one per 500 ml. */
  vegetableBroth: 9000188,
  stockCube: 9000187,
  /** The house broth and cube scored without their salt: a line asking for a low-sodium or salt-free stock, and a homemade stock the house broth stands in for. */
  saltFreeVegetableBroth: 9000189,
  saltFreeStockCube: 9000190,
  /** A low-FODMAP (onion- and garlic-free) vegetable broth: the generic ready-to-serve record. */
  lowFodmapVegetableBroth: 171583,
  honey: 169640,
  water: 174158,
  blackTea: 173227,
  greenTea: 171917,
  herbalTea: 173232,
  coffee: 171890,
  wholeWheatPasta: 169738,
  brownRice: 169703,
  wholeWheatFlour: 790085,
  wholeWheatBread: 172688,
  wholeWheatBreadcrumbs: 9000124,
  lemonJuice: 167747,
  redWineVinegar: 82011220,
  lowSodiumSoySauce: 172473,
  almondMilk: 9000101,
  soyMilk: 9000102,
  coconutMilk: 9000104,
  vanillaExtract: 173471,
} as const;

/** USDA coconut-milk records the house rules move to reduced-fat coconut milk (canned, frozen, raw). */
const FULL_FAT_COCONUT_MILK: ReadonlySet<number> = new Set([170173, 169409, 94383025]);

/** Coconut products that are not coconut milk, even when matched to a coconut-milk record as a proxy. */
const NOT_COCONUT_MILK = /\b(yogh?urt|cream|powder|water|beverage|drink)\b/i;

/**
 * A coconut-milk line: named so, or on a full-fat coconut-milk record (not coconut cream,
 * coconut water or a coconut yogurt that uses the record as a proxy).
 */
export function isCoconutMilk(item?: string | null, fdcId?: number | null): boolean {
  const t = item ?? '';
  if (NOT_COCONUT_MILK.test(t)) return false;
  return /\bcoconut milk\b/i.test(t) || (fdcId != null && FULL_FAT_COCONUT_MILK.has(fdcId));
}

/** True when a coconut-milk line is already the house reduced-fat coconut milk. */
function isReducedFatCoconutMilk(item: string, fdcId?: number | null): boolean {
  return fdcId === HOUSE_FOODS.coconutMilk && /^reduced-fat coconut milk$/i.test(item.trim());
}

/**
 * Fortified plant drinks (USDA and the national tables) → the unfortified record the house milks
 * match: the house plant milks carry no added vitamins or minerals
 * (scripts/build-unfortified-plant-milks.mjs).
 */
export const UNFORTIFIED_PLANT_MILK: Readonly<Record<number, number>> = {
  174832: HOUSE_FOODS.almondMilk, // Milk, almond, unsweetened, shelf stable
  92013099: HOUSE_FOODS.almondMilk, // Almond based beverage, with calcium and vitamins
  95327475: HOUSE_FOODS.almondMilk, // Almond drink, no sugars (calcium-fortified)
  89034738: HOUSE_FOODS.almondMilk, // Almond drink, unsweetened (calcium-fortified)
  92013123: HOUSE_FOODS.oatMilk, // Oat based beverage, with calcium and vitamin D
  92013068: HOUSE_FOODS.oatMilk, // Oat based beverage, with calcium and vitamins
  92013124: HOUSE_FOODS.oatMilk, // Oat based beverage, with iodine, calcium, vitamins
  95353467: HOUSE_FOODS.oatMilk, // Oat drink, no sugars (calcium-fortified)
  92013067: HOUSE_FOODS.soyMilk, // Soy based beverage, with calcium and vitamins
  89030207: HOUSE_FOODS.soyMilk, // Soya drink, calcium
  89031246: HOUSE_FOODS.soyMilk, // Soya drink, vitamins
};

/** A stock, broth or bouillon line that asks for a low-sodium or salt-free kind. */
export const SALT_FREE_STOCK = /\b(low|reduced|less)[- ]?(sodium|salt)\b|\bno[- ]salt\b|\bsalt[- ]free\b|\bsodium[- ]free\b|\bunsalted\b|\bwithout salt\b/i;

/** A stock, broth or bouillon line that names the low-FODMAP (onion- and garlic-free) kind. */
export const LOW_FODMAP_STOCK = /\blow[- ]?fodmap\b|\bfodmap[- ]friendly\b|\b(onion|garlic)[- ](and[- ](onion|garlic)[- ])?free\b/i;

/** A line that names an extra virgin olive oil. */
const EXTRA_VIRGIN = /\bextra[\s-]*virgin\b|\bEVOO\b/i;

/** A line that means the green tops of spring onions only. */
const SPRING_ONION_GREENS = /\b(spring|green) onion (greens?|tops?)\b|\bscallion (greens?|tops?)\b/i;

/**
 * Records the matcher tends to pick for a generic line, and the record the line means: a
 * variety or form USDA lists first (Florida avocado, grape tomatoes, baby zucchini, the merged
 * courgette, which carries no portion weights, frozen sweet
 * potato, nonfat yogurt), a cooked record for a line stored raw, or a near-namesake (grapeseed
 * for rapeseed oil, maitake for cremini, fresh herb for a dried one). `when` must match the line
 * for the swap, and `unless` must not; the line keeps its grams.
 */
export const VARIANT_RECORDS: Readonly<Record<number, readonly { to: number; when?: RegExp; unless?: RegExp }[]>> = {
  171707: [{ to: 171705, unless: /\bflorida\b/i }],
  81006116: [{ to: 169291 }],
  321360: [{ to: 170457, unless: /\b(grape|cherry)\b/i }],
  168565: [{ to: 169291, unless: /\bbaby\b/i }],
  169306: [{ to: 168482, unless: /\bfrozen\b/i }],
  170894: [{ to: HOUSE_FOODS.greekYogurt, unless: /non-?fat|fat-free|\b0 ?%|skimmed|\bskyr\b/i }],
  81013054: [{ to: 81013025, unless: /non-?fat|fat-free|\b0 ?%|skimmed/i }],
  168411: [{ to: 81006017, unless: /\b(cooked|prepared)\b/i }],
  172184: [{ to: 171287, when: /\beggs?\b/i, unless: /\b(yolks?|whites?)\b/i }],
  173428: [{ to: 171287, when: /\beggs?\b/i, unless: /\b(yolks?|whites?|dried|powder(ed)?)\b/i }],
  171028: [{ to: 84006159, when: /\b(rapeseed|canola)\b/i }],
  169403: [
    { to: 168434, when: /\b(cremini|crimini|brown|chestnut) mushrooms?\b/i },
    { to: 169251, when: /\bmushrooms?\b/i, unless: /\b(maitake|hen[- ]of[- ]the[- ]woods|wild)\b/i },
  ],
  170924: [{ to: 9000110, when: /\bgaram masala\b/i }],
  173470: [{ to: 170938, when: /\bdried\b/i }],
  9000119: [{ to: 171328, when: /\bdried\b/i }],
  172232: [{ to: 171317, when: /\bdried\b/i }],
  167714: [{ to: 170148, when: /\bhemp\b/i }],
  84001971: [{ to: 172470, when: /\bpeanut butter\b/i }],
  174294: [{ to: 172470, unless: /\bsalted\b/i }], // salted smooth peanut butter only when named
  170053: [{ to: 168570, when: /\bdried (red )?chil/i }],
  170935: [{ to: 82011069, when: /\bfresh\b|\bleaves\b/i, unless: /\b(dried|ground|rubbed)\b/i }],
  // Salt and plain yogurt: the plain record over a variant listed under the same name.
  89035555: [{ to: 94402918 }],
  89000036: [{ to: 94402918, unless: /\blow[- ]sodium\b|\breduced[- ]salt\b/i }],
  9000159: [{ to: 94402918, unless: /\bblack salt\b|\bkala namak\b/i }],
  172805: [{ to: 172804, unless: /\blow[- ]sodium\b/i }], // low-sodium baking powder only when named
  87006616: [{ to: 84009788, unless: /\bmesclun\b|\bspring mix\b/i }], // mixed salad leaves
  // Spoon-measured spices, salts, oils and vinegars: the record with a volume density over a
  // same-food record listed per 100 g only, so a "1 tsp" or "1 pinch" line gets a weight.
  81017063: [{ to: 170931 }], // Pepper, black, ground → Spices, pepper, black
  88756712: [{ to: 171326 }], // Nutmeg powder → Spices, nutmeg, ground
  83130847: [{ to: 170932 }], // Pepper, cayenne, ground → Spices, pepper, red or cayenne
  84002980: [{ to: 169593 }], // Cocoa powder → Cocoa, dry powder, unsweetened
  92012026: [{ to: 94402918 }], // Salt, sea → Common salt/table salt
  91001975: [{ to: 94402918 }], // Table salt w/ iodine → Common salt/table salt
  81017013: [{ to: 94402918 }], // Salt, coarse (namishio) → Common salt/table salt
  88928155: [{ to: 171016 }], // Sesame oil: black → Oil, sesame, salad or cooking
  91001967: [{ to: 173469 }], // Cider vinegar acetic acid 7% → Vinegar, cider
  85001068: [{ to: 172338 }], // Sunflower oil HO, refined → Oil, sunflower, high oleic
  170887: [{ to: 81013025, unless: /\bskim|non-?fat|fat-free|\b0 ?%/i }],
  170886: [{ to: 81013025, unless: /\blow[- ]?fat\b|\blight\b|\b[12](\.\d)? ?%/i }],
  // A form or variety the matcher prefers for a generic line: the plain record unless named.
  168436: [{ to: 91007034, unless: /\bdried\b/i }],
  94413228: [{ to: 170187, unless: /\bground\b/i }],
  172338: [{ to: 171017, unless: /\bhigh[- ]oleic\b/i }],
  86001725: [{ to: 81001167, unless: /\bred\b/i }],
  89000119: [{ to: 169738, unless: /\bmacaroni\b/i }],
  170027: [{ to: 170026, unless: /\brusset\b|\bbaking potato|\bidaho\b/i }], // russet → Potatoes, flesh and skin
  2346403: [{ to: 170026, unless: /\b(gold|golden|yukon|yellow)\b/i }], // gold → Potatoes, flesh and skin
  170489: [{ to: 81006048, when: /\bkabocha\b/i }, { to: 168448, when: /\bpumpkin\b/i }], // Squash, winter, all varieties → kabocha, pumpkin
  172469: [{ to: 172470, unless: /\bchunk|\bcrunch/i }], // chunky → smooth peanut butter
  173474: [{ to: 173475, unless: /\bpeppermint\b/i }], // peppermint → spearmint, the plain mint
  // Vegetable broth and stock → the house broth made from the owner's stock cube, and stock
  // cubes, powder and bouillon → the cube itself; a line naming the low-FODMAP kind keeps it.
  171583: [{ to: HOUSE_FOODS.vegetableBroth, unless: LOW_FODMAP_STOCK }],
  9000130: [{ to: HOUSE_FOODS.vegetableBroth, unless: LOW_FODMAP_STOCK }],
  82011041: [{ to: HOUSE_FOODS.stockCube, unless: LOW_FODMAP_STOCK }],
  // A near-namesake the matcher picks for a plain line.
  87006298: [{ to: 169205, unless: /\bmarinated\b|\bjar(red)?\b/i }], // Artichoke, marinated → Artichokes, raw
  9000123: [{ to: 173756, unless: /\brice\b|\bpasta\b|\borzo\b/i }], // Chickpea rice → Chickpeas
  168556: [{ to: 9000121 }], // Catsup → Ketchup, unsweetened
  // A second record of a food the recipes already use, kept for the variant only when the line names it.
  173417: [{ to: 172179, unless: /\blight\b|low[- ]?fat|\blean\b|\b1 ?%/i }], // lowfat cottage cheese → creamed
  170271: [{ to: 170273, when: /\bdark chocolate\b/i }], // dark chocolate 45-59 % → 70-85 %
  170272: [{ to: 170273, when: /\bdark chocolate\b/i }], // dark chocolate 60-69 % → 70-85 %
  95567626: [{ to: 170273, when: /\bdark chocolate\b/i, unless: /\b[45]\d ?%/i }], // dark chocolate about 50 % → 70-85 %
  168585: [{ to: 170170, when: /\b(desiccated|shredded|grated)\b/i }], // creamed coconut → desiccated coconut
  172234: [{ to: 82011013, when: /\bdijon\b/i }], // yellow mustard → Dijon (French) mustard
  83170364: [{ to: 82011013, when: /\bdijon\b/i }], // smooth mustard → Dijon (French) mustard
  81017071: [{ to: 170938, unless: /\bground\b/i }], // Thyme, ground → Spices, thyme, dried
  748236: [{ to: 172184, when: /\byolks?\b/i }], // Eggs, Grade A, egg yolk → Egg, yolk, raw
  82011194: [{ to: 174531, when: /\bfish sauce\b/i }], // Nuoc mam → Sauce, fish
  83170379: [{ to: 175042, when: /\bfresh\b/i }, { to: 175043 }], // Yeast, dried → compressed yeast on a fresh-yeast line, else active dry
  83120354: [{ to: 82012524, when: /\bgorgonzola\b/i }], // Danish blue → Gorgonzola
  170903: [{ to: HOUSE_FOODS.greekYogurt, unless: /low[- ]?fat|\blight\b|non-?fat|fat-free|\b[0-2](\.\d)? ?%/i }],
  94967865: [{ to: 169246, unless: /\bfrozen\b/i }], // Leek deep-frozen → Leeks, raw
  169249: [{ to: 84009788, when: /\bmixed (salad )?(leaves|greens|salad)\b|\bsalad leaves\b/i }], // green leaf lettuce → mixed leaves
  86000635: [{ to: 174216, unless: /\b(canned|tinned)\b/i }], // Mussels, canned → Mussel, blue, raw
  168458: [{ to: 82020987, when: /\bnori\b/i }], // Laver, raw → dried laver (nori)
  169918: [{ to: 169097, unless: /\bflorida\b/i }], // Oranges, Florida → all commercial varieties
  88658850: [{ to: 168580, when: /\boyster mushrooms?\b/i }, { to: 169403, when: /\bwild mushrooms?\b/i }], // tian xi gu → oyster; wild-mushroom lines → maitake
  84006328: [{ to: 91000296, when: /\bparsley roots?\b/i }], // Parsnip → Root parsley
  9000158: [{ to: 81006019, when: /\bpea shoots?\b/i }], // Sunflower sprouts → Pea shoots
  332791: [{ to: 82013033, unless: /\b(stuffed|pimiento|pimento)\b/i }], // Manzanilla stuffed → green olive in brine
  167706: [{ to: 169641, unless: /\b(reduced|low)[- ]sugar\b|\bno[- ]added[- ]sugar\b|\bsugar[- ]free\b|\bfruit spread\b/i }], // reduced-sugar jam only when named
  // Quark / túró: plain, semi-fat and semi-skimmed lines sit on the 10 % fat record (typical
  // Hungarian túró); full-fat and low-fat only when the line says so.
  83120174: [{ to: 85000070, when: /\bfull[- ]fat\b|\b40 ?%/i }, { to: 95583803, when: /\blow[- ]fat\b|\blean\b|\bskimmed\b|\bfat[- ]free\b|\b0 ?%/i, unless: /\bsemi[- ]skimmed\b/i }, { to: 91000076 }], // Quark (fat-free) → Quark 10 % fat
  85000070: [{ to: 9000182, when: /\bquark bars?\b|\bmagija\b/i }, { to: 91000076, when: /\bquark\b|\btúró\b/i, unless: /\bfull[- ]fat\b|\b40 ?%|\bbars?\b/i }], // chocolate-coated quark bars; full-fat curds → Quark 10 % fat
  85000071: [{ to: 95583803, when: /\blow[- ]fat\b|\blean\b|\bskimmed\b|\bfat[- ]free\b|\b0 ?%/i, unless: /\bsemi[- ]skimmed\b/i }, { to: 91000076 }], // curds ≤ 10 % fidm
  169813: [{ to: 96122410, when: /\bsmoked\b/i }, { to: 175167 }], // smoked sockeye → Salmon, smoked; a fillet line → Salmon, Atlantic, raw
  171316: [{ to: 88713412, when: /\bstar anise\b/i }], // anise seed → star anise
  81014026: [{ to: 171017, unless: /\bmid[- ]oleic\b/i }], // mid-oleic → the house sunflower oil
  171604: [{ to: 9000165, when: /\btabasco\b/i }], // canned hot chili sauce → Louisiana hot sauce
  174523: [{ to: 9000165, when: /\btabasco\b|\bhot sauce\b/i }], // barbecue sauce → Louisiana hot sauce
  88976827: [{ to: 86000483, when: /\bice cream\b/i }], // ice-cream lines share one cream record
  84004004: [{ to: 91003786, when: /\bwhole/i }], // Flour, spelt → wholegrain spelt flour
  169750: [{ to: 169697, unless: /\bwhite\b/i }], // white whole-grain cornmeal → yellow
  168885: [{ to: 89034247, when: /\bwhole/i }], // dark rye flour → wholegrain rye flour
  172688: [{ to: 174091, when: /\bbaguettes?\b/i }], // whole-wheat bread → whole-wheat french bread
  86000688: [{ to: 174091, when: /\bwhole/i }], // white baguette → whole-wheat french bread
  81001079: [{ to: HOUSE_FOODS.wholeWheatBreadcrumbs, when: /\bwhole/i, unless: /\bpanko\b/i }],
  89000111: [{ to: HOUSE_FOODS.wholeWheatFlour, unless: /\bgraham\b/i }], // graham flour → whole wheat flour
  94720223: [{ to: 89000113, when: /\bwhole/i }], // durum semolina → whole wheat semolina
  88221195: [{ to: 170005, when: /\bspring onions?\b|\bscallions?\b/i }], // Scallion sauce → spring onions
  172197: [{ to: 95710049, when: /\bfresh\b/i }, { to: 87000098, unless: /\b(hard|aged|mature)\b/i }], // hard goat cheese → fresh / soft
  94741502: [{ to: HOUSE_FOODS.redWineVinegar, unless: /\bherb/i }], // herb vinegar → the house wine vinegar
  89000929: [{ to: HOUSE_FOODS.redWineVinegar }], // Vinegar, wine vinegar → the house wine vinegar
  84008933: [{ to: HOUSE_FOODS.stockCube, when: /\bvegetable\b/i, unless: LOW_FODMAP_STOCK }, { to: 82011041, when: /\bvegetable\b/i }], // Stock, dry powder or cube → the house cube
  168546: [{ to: 82020275, when: /\broasted\b/i }], // canned red peppers → the roasted red pepper record
  170583: [{ to: 170582, when: /\bhazelnut butter\b/i }], // dry-roasted hazelnuts → the hazelnut-butter record
  2779261: [{ to: 81001157, when: /\bbrown rice flour\b/i }, { to: 84003990, when: /\bgluten[- ]free\b.*\bflour\b/i }],
  173904: [{ to: 84006143, when: /\bquick/i }], // oats, regular and quick → oat flakes
  82020078: [{ to: 169988, unless: /\b(canned|tinned|jarred)\b/i }], // Celery stalk, canned, drained → Celery, raw (fresh stalks)
  88214562: [{ to: 84003239, when: /\bcouscous\b/i }], // Dry lily bulb → Couscous
  83140132: [{ to: 168155, when: /\bzest\b/i }], // lime flesh weighed with peel → Limes, raw
  81007117: [{ to: 168164, when: /\bgolden\b|\bsultanas?\b/i }, { to: 168165 }], // Raisins → golden / dark seedless
  89000541: [{ to: 84006159, when: /\brapeseed\b/i }], // cooking-oil blend → rapeseed oil
  94730274: [{ to: 172751, when: /\bcroutons?\b/i }], // Seasoned salt → Croutons, plain
  94383025: [{ to: 170580, when: /\bcoconut cream\b/i }], // Coconut milk → coconut cream
  // A stand-in for a food that has its own record.
  91006998: [{ to: 9000183, when: /\bparmesan\b/i }], // Nutritional yeast → vegan parmesan
  174158: [{ to: 9000184, when: /\baquafaba\b|\bchickpea (cooking )?(liquid|water)\b/i, unless: /\bwater or\b/i }], // Water → aquafaba
  175206: [{ to: 9000184, when: /\baquafaba\b|\bliquid (from|of)\b/i }], // canned chickpeas, solids and liquids → aquafaba
  171686: [{ to: 89000455, when: /\bbuckthorn\b/i }], // Acerola → sea buckthorn berry
  169703: [{ to: 88889317, when: /\btteok|\btopokki\b/i }], // brown rice → non-glutinous rice cake (tteok)
  171597: [{ to: 82011132, when: /\bcurry sauce\b/i }], // marinara sauce → ready curry sauce
  82011214: [{ to: 82011132, when: /\bcurry sauce\b/i }], // soy cream → ready curry sauce
  81006046: [{ to: 81006048, when: /\bkabocha\b/i }], // Japanese pumpkin (nihon kabocha) → kabocha (seiyo kabocha)
  89029499: [{ to: 168446, when: /\bpotato flour\b/i }], // gluten-free flour mixture → potato flour
  169884: [{ to: 81001115, when: /\brice\b/i }], // soy vermicelli → rice vermicelli
  81017027: [{ to: HOUSE_FOODS.stockCube, when: /\bvegetable\b/i, unless: LOW_FODMAP_STOCK }, { to: 82011041, when: /\bvegetable\b/i }], // Bouillon cube → the house cube
  92010100: [{ to: HOUSE_FOODS.stockCube, when: /\bvegetable\b/i, unless: LOW_FODMAP_STOCK }, { to: 82011041, when: /\bvegetable\b/i }], // Bouillon powder → the house cube
  95497299: [{ to: 82013131, when: /\bkalamata\b/i }], // Olives → black Greek olives in oil (kalamata)
  82001028: [{ to: 9000003, when: /\bfeta\b/i }], // cashew cheese → plant-based feta
  // A form of the food the line does not name: fresh peanuts, dried yam, cornstarch.
  88078982: [{ to: 172430, unless: /\b(fresh|green|boiled|in[- ]shell)\b/i }], // fresh in-shell peanuts → Peanuts, all types, raw
  88754614: [{ to: 170071, unless: /\bdried\b|\bhuai shan\b/i }], // dried Chinese yam → Yam, raw
  169698: [{ to: 170290, when: /\bmaize flour\b|\bcorn ?meal\b|\bwhole[- ]?grain corn flour\b/i }], // Cornstarch (the UK's "cornflour") → whole-grain corn flour
  // Spring onion greens are the green tops alone (the low-FODMAP part), not the whole onion.
  170005: [{ to: 170006, when: SPRING_ONION_GREENS, unless: /\bwhites?\b/i }], // Onions, spring (tops and bulb) → young green tops only
  82020267: [{ to: 170006, when: SPRING_ONION_GREENS }, { to: 170005, when: /\b(spring|green) onions?\b|\bscallions?\b/i }], // Spring vegetables, frozen (mix) → spring onions
  // A namesake in another food the matcher picks for a plain line.
  88608222: [{ to: 81006308, when: /\bleeks?\b/i }], // Green peppercorns, dried → Leek, bulb and leaves
  88248084: [{ to: 170931, when: /\bblack\b/i }], // Red peppercorns, whole → Spices, pepper, black
  93000559: [{ to: 170919, when: /\bcardamom\b/i }], // Peas, green, in pod → Spices, cardamom, green
  88179650: [{ to: 95236198, unless: /\bXO\b|\bsauce\b|\bdried\b|\bconpoy\b/i }], // Dried scallop sauce (XO) → Scallops, raw
  172344: [{ to: 172470, when: /\bpeanut butter\b/i }], // Butter, light, stick → Peanut butter, smooth
  88412597: [{ to: 2685572, when: /\bbok choy\b|\bpak choi\b/i }], // Choy sum → Cabbage, bok choy, raw
  88666779: [{ to: 2685572, when: /\bbok choy\b|\bpak choi\b/i }], // Stem lettuce → Cabbage, bok choy, raw
  81001071: [{ to: 84007493, when: /\bprotein powder\b/i, unless: /\b(wheat|gluten|pea|soy|rice|hemp|vegan|plant[- ]based|dairy[- ]free|pumpkin|seed)\b/i }], // Wheat protein (gluten), powder → whey protein powder
  169396: [{ to: 9000109, when: /\bchipotle\b/i }], // Peppers, ancho, dried → ground chipotle
  84004256: [{ to: 94207008, when: /\bcornichons?\b|\bgherkins?\b/i }], // Grape, cornichon (a grape variety) → Cornichons, pickled
  87000138: [{ to: HOUSE_FOODS.plantCream, when: /\bplant[- ]based\b|\bvegan\b|\bdairy[- ]free\b|\bnon[- ]dairy\b/i }], // Cream, whipping, 35 % (dairy) → soy cream
  // A ripeness, form or variety the line does not name.
  83130273: [{ to: 169910, unless: /\b(green|unripe|raw) mango\b|\bunripe\b/i }], // Mango, unripe, green flesh → Mangos, raw
  89000438: [{ to: 169124, unless: /(?<!\bwith (?:its|the) )\bjuice\b/i }], // Pineapple juice → Pineapple, raw
  89033268: [{ to: 94893889, unless: /\byog(h)?urt\b/i }], // Dried pineapple coated with yoghurt → Pineapple dried
  84009766: [{ to: 169291, unless: /\b(golden|yellow)\b/i }], // Zucchini, golden → Squash, summer, zucchini
  81006177: [{ to: 169998, unless: /\bfrozen\b/i }], // Sweet corn, on the cob, frozen → Corn, sweet, yellow, raw
  174182: [{ to: 174183, unless: /\b(fresh|raw|whole)\b/i }], // Fish, anchovy, raw → canned in oil (fillets)
  171192: [{ to: 171597, unless: /\bregular\b|\bfull[- ]sodium\b/i }], // marinara sauce → its low-sodium record (no added salt)
};

/**
 * Records of the same food as a record the recipes already use (another food table's entry, a
 * second USDA record, a roasted, frozen or blanched form): every line is moved to the one record,
 * so an ingredient has one composition and one picture across all recipes. Applied after
 * VARIANT_RECORDS; the line keeps its grams.
 */
export const SAME_FOOD_RECORDS: Readonly<Record<number, number>> = {
  170108: 2258590, // Peppers, sweet, red, raw → Peppers, bell, red, raw
  91004456: 89000455, // Sea Buckthorn (SE-SLV) → Sea buckthorn berry (FI-FINELI)
  168166: 168165, // Raisins, seeded → Raisins, dark, seedless
  168173: 84008952, // Strawberries, frozen, unsweetened → Strawberries, raw
  168209: 167755, // Raspberries, frozen, red, unsweetened → Raspberries, raw
  81006249: 2258589, // Peppers, sweet, yellow, raw → Peppers, bell, yellow, raw
  169968: 170379, // Broccoli, frozen, chopped, unprepared → Broccoli, raw
  170016: 170419, // Peas, green, frozen, unprepared → Peas, green, raw
  170028: 170026, // Potatoes, white, flesh and skin, raw → Potatoes, flesh and skin, raw
  170152: 169412, // Seeds, sesame seed kernels, toasted, without  → Seeds, sesame seeds, whole, dried
  170158: 170567, // Nuts, almonds, dry roasted, without salt adde → Nuts, almonds
  170185: 170184, // Nuts, pistachio nuts, dry roasted, without sa → Nuts, pistachio nuts, raw
  170189: 169410, // Seeds, sesame butter, tahini, from roasted an → Seeds, sesame butter, tahini, from raw and st
  170557: 170556, // Seeds, pumpkin and squash seed kernels, roast → Seeds, pumpkin and squash seed kernels, dried
  170568: 170567, // Nuts, almonds, blanched → Nuts, almonds
  170579: 170170, // Nuts, coconut meat, dried (desiccated), toast → Nuts, coconut meat, dried (desiccated), not s
  171706: 171705, // Avocados, raw, California → Avocados, raw, all commercial varieties
  171726: 168191, // Dates, deglet noor → Dates, medjool
  173734: 175186, // Beans, black, mature seeds, raw → Beans, black turtle, mature seeds, raw
  173806: 172430, // Peanuts, all types, dry-roasted, without salt → Peanuts, raw
  174263: 172430, // Peanuts, spanish, raw → Peanuts, raw
  174928: 9000124, // Bread, crumbs, dry, grated, plain → Bread crumbs, whole-wheat, dry
  175193: 173744, // Beans, kidney, all types, mature seeds, raw → Beans, kidney, red, mature seeds, raw
  172202: 171287, // Egg, whole, raw, frozen, pasteurized → Egg, whole, raw, fresh
  748967: 171287, // Eggs, Grade A, Large, egg whole → Egg, whole, raw, fresh
  84008749: 168462, // Spinach, baby → Spinach, raw
  84005700: 173475, // Mint, fresh → Spearmint, fresh
  82011083: 94402918, // Salt, grey sea → Salt, table
  82015044: 170184, // Pistachios, roasted → Nuts, pistachio nuts, raw
  82015054: 170162, // Cashews, roasted, unsalted → Nuts, cashew nuts, raw
  82025948: HOUSE_FOODS.vegetableBroth, // Broth, vegetable, from dehydrated, reconstituted → the house broth from the cube
  88291462: 169279, // Sauerkraut, drained → Sauerkraut, canned, solids and liquids
  81006116: 169291, // Courgette, raw → Squash, summer, zucchini, includes skin, raw
  83140371: 168153, // Kiwi fruit, flesh only, raw → Kiwifruit (kiwi), green, peeled, raw
  84002896: 170497, // Chilli (chili), green, raw → Peppers, hot chili, green, raw
  84002901: 170106, // Chilli (chili), red, raw → Peppers, hot chili, red, raw
  81006286: 168384, // Sprout, alfalfa, fresh, raw → Alfalfa seeds, sprouted, raw
  91005135: 169910, // Mango, frozen → Mangos, raw
  167748: 167747, // Lemon juice from concentrate → Lemon juice, raw
  81008059: 168434, // Mushrooms, brown (cremini) → crimini
  2685569: 168464, // Squash, summer, yellow → crookneck and straightneck
  83110718: 169738, // Pasta, wholewheat, spaghetti → Pasta, whole-wheat, dry
  83130510: 169975, // Cabbage, green → Cabbage, raw
  89034244: 170010, // Sugar snap peas → Peas, edible-podded
  83140838: 170182, // Pecan nuts → Nuts, pecans
  81017035: 170459, // Tomato paste → Tomato products, canned, paste
  91004659: 92008112, // Olive oil extra virgine → Oil, olive, Extra Virgin
  85000628: 171695, // Applesauce, unsweetened, canned → Applesauce, canned, unsweetened
  89000399: 172420, // Lentils, green/brown, dried → Lentils, raw
  82013997: 9000167, // Red berries → Berries, mixed, frozen
  81009020: 82020990, // Kombu, shredded → Kombu
  83110899: 87006184, // Flour, gari → Cassava (manioc), flour
  89000433: 173933, // Apple juice, unsweetened, vitamin c (no density) → Apple juice, canned or bottled, unsweetened
  86001692: 9000101, // Almond drink, unfortified → Milk, almond, unsweetened, unfortified
  88553650: 170567, // Almond Slices (Raw) → Nuts, almonds
  84000091: 171688, // Apple, fuji, unpeeled → Apples, raw, with skin
  172803: 172804, // Baking powder, sodium aluminum sulfate → straight phosphate
  84008029: 86001958, // Sauce, pasta, basil pesto → Pesto, basil (alla genovese)
  82020066: 169214, // Corn, sweet, canned, drained → Corn, sweet, yellow, canned, whole kernel, drained solids
  168397: 169214, // Corn, sweet, canned, rinsed → Corn, sweet, yellow, canned, whole kernel, drained solids
  96122100: 175165, // Catfish, raw → Fish, catfish, channel, raw
  84002982: 170580, // Coconut, cream, regular fat → Nuts, coconut cream, raw
  171955: 95401253, // Fish, cod, Atlantic, raw → Cod, fresh, raw
  2758997: 173241, // Tortilla, corn, shelf stable → Tortillas, corn, without added salt
  92013069: 82018071, // Espresso, single → Espresso coffee
  172885: 171606, // Soup, stock, fish → Fish broth
  93000514: 175042, // Yeast, baker's, compressed (BR) → Leavening agents, yeast, compressed
  81017082: 175042, // Yeast, baker's, fresh (JP) → Leavening agents, yeast, compressed
  96162410: 82012123, // Cheese, Grana Padano (IT) → Grana Padano cheese
  88152656: 173033, // Grapefruit → Grapefruit, raw
  86001764: 171304, // Yogurt, Greek style, 10 % fat → Yogurt, Greek, plain, whole milk
  81006010: 169961, // Green beans (JP) → Beans, snap, green, raw
  88084189: 170392, // Kimchi, Korean → Cabbage, kimchi
  88433061: 81016025, // Mirin → Mirin, hon-mirin
  170845: 83120360, // Cheese, mozzarella, whole milk → Cheese, Mozzarella, fresh (the ball the recipes mean)
  96164820: 83120360, // Mozzarella, cow milk (no saturated-fat value) → Cheese, Mozzarella, fresh
  81006291: 169957, // Mung bean sprouts (JP) → Mung beans, sprouted, raw
  84006198: 169094, // Olive, green or black, drained → Olives, ripe, canned
  84008026: 174529, // Sauce, oyster, commercial → Sauce, oyster
  88699855: 2685572, // Pak-choi → Cabbage, bok choy, raw
  82013195: 169928, // Peach, yellow-flesh, without skin → Peaches, yellow, raw
  88004037: 169928, // Peach → Peaches, yellow, raw
  86001730: 84000379, // Barley, pearled → Barley, pearl, uncooked
  89028923: 169124, // Pineapple, with skin → Pineapple, raw
  86001751: 169336, // Cabbage, pointed, Danish → Cabbage, common (pointed types)
  96006590: 82026264, // Potato gnocchi (IT) → Gnocchi, from potato
  81006240: 169276, // Radish, red (JP) → Radishes, raw
  82015021: 170190, // Chestnut, grilled → Nuts, chestnuts, roasted
  88493240: 169247, // Romaine Lettuce (TW) → Lettuce, cos or romaine
  83170043: 171016, // Oil, sesame (UK) → Oil, sesame, salad or cooking
  81004033: 82020906, // Tofu, silken (JP) → Tofu, silky
  86001552: 96122410, // Salmon, cold-smoked → Salmon, smoked
  82011086: 170495, // Spirulina, dried (FR) → Seaweed, spirulina, dried
  82020256: 169384, // Tomato, dried, in oil → Tomatoes, sun-dried, packed in oil
  84006189: 171017, // Oil, sunflower (AU) → Oil, sunflower, linoleic
  168400: 2710826, // Corn, sweet, frozen kernels → Corn, sweet, kernels, raw
  89000363: 2710826, // Sweet corn kernels (FI) → Corn, sweet, kernels, raw
  86001723: 91003786, // Spelt flour, wholemeal (DK) → Spelt flour wholegrain
  89031226: 91003786, // Spelt flour, whole meal (FI) → Spelt flour wholegrain
  168893: 790085, // Wheat flour, whole-grain → Flour, whole wheat, unenriched
  87004500: 790085, // Grains, wheat flour, whole wheat → Flour, whole wheat, unenriched
  87007258: 174081, // Tortilla, whole grain (CA) → Tortillas, whole wheat
  94969080: 170581, // Hazelnut (DE) → Nuts, hazelnuts or filberts
  86000825: 173709, // Tuna, canned in water (DK) → Fish, tuna, light, canned in water
  85014282: 172238, // Capers, pickled in vinegar → Capers, canned
  88312153: 171333, // Rosemary powder → Spices, rosemary, dried
  83130246: 82011004, // Gherkins, pickled, drained → Gherkin, pickled in vinegar
  170687: 89000161, // Buckwheat flour, whole-groat → Flour, buckwheat
  92010133: 175040, // Baking soda (NO) → Leavening agents, baking soda
  87006291: 82019865, // Kefir, 2-3.9% M.F. → Milk kefir
  95027329: 174183, // Anchovies, canned in oil (PT) → Fish, anchovy, canned in oil
  84008212: 170556, // Seed, pumpkin, hulled & dried → Seeds, pumpkin seed kernels, dried
  81017077: 171317, // Basil, dried, ground → Spices, basil, dried
  94181361: 174290, // Tofu (DE) → Tofu, extra firm
  81006228: 170006, // Welsh onion, small green, leaves → Onions, young green, tops only
  2758989: 172470, // Peanut butter, Creamy → Peanut butter, smooth style, without salt
  1105314: 173944, // Bananas, ripe and slightly ripe → Bananas, raw
  91006998: 82011009, // Nutritional yeast → Yeast, flakes
  83140178: 169108, // Passion fruit, flesh and pips → Passion-fruit, purple, raw
  93000233: 169108, // Passion fruit pulp, frozen → Passion-fruit, purple, raw
  88571982: 168389, // Asparagus, green, short spears → Asparagus, green, raw
  84003331: 171724, // Currant, dried → Currants, zante, dried
  81017018: 173469, // Vinegar, apple (cider vinegar) → Vinegar, cider
  84006043: 168906, // Noodle, soba, dry → Noodles, japanese, soba, dry
  89035220: 170148, // Hemp seed, without hull → Seeds, hemp seed, hulled
  91006159: 170148, // Hemp seeds w/o husk → Seeds, hemp seed, hulled
  91006154: 84007502, // Psyllium husk → Psyllium, uncooked
  2346394: 170187, // Nuts, walnuts, English, halves, raw → Nuts, walnuts, english
  2346395: 170182, // Nuts, pecans, halves, raw → Nuts, pecans
  89034245: 169412, // Sesame seed, white, without hull → Seeds, sesame seed kernels, dried (decorticated)
  86001806: 81006017, // Edamame, shelled, frozen → Edamame (green soybeans), frozen
  169917: 169097, // Oranges, raw, navels → Oranges, raw, all commercial varieties
  2710822: 169387, // Arugula, baby, raw → Arugula, raw
  170179: 84006099, // Nuts, macadamia nuts, dry roasted, without salt → Nut, macadamia, raw, unsalted
  2262074: 168588, // Almond butter, creamy → Nuts, almond butter, plain, without salt added
  94398708: 170685, // Buckwheat groats → Buckwheat groats, roasted, dry
  83140397: 169926, // Papaya, flesh, weighed with skin and pips → Papayas, raw             
  81010234: 174196, // Flounder, olive (hirame) → Fish, flatfish (flounder and sole), raw
};

/** Dry/raw record and its cooked or canned counterpart, for converting a cooked staple to dry by dry matter. */
interface StapleRecord {
  re: RegExp;
  name: string;
  dryId: number;
  /** Bundled cooked or canned record, when there is one; otherwise `cookedDm` alone gives the
   *  cooked dry matter (USDA SR's boiled record, which the bundle does not carry). */
  cookedId?: number;
  /** Dry-matter fallback when no food lookup is passed: (100 − water) of cooked and dry. */
  cookedDm: number;
  dryDm: number;
  legume: boolean;
  /** Pulses cooked without soaking (lentils, split peas, mung beans). */
  noSoak?: boolean;
  /** An item naming another variety than the record ("brown basmati rice", "udon") keeps the
   *  converted dry weight but is left unpinned, so the matcher resolves its own record. */
  otherVariety?: RegExp;
}
export const STAPLES: readonly StapleRecord[] = [
  { re: /\bchickpeas?\b|\bgarbanzos?\b/, name: 'chickpeas', dryId: 173756, cookedId: 173801, cookedDm: 33.1, dryDm: 88.3, legume: true },
  { re: /\bkidney beans?\b/, name: 'kidney beans', dryId: 173744, cookedId: 174285, cookedDm: 31.9, dryDm: 88.2, legume: true },
  { re: /\bblack beans?\b|\bblack turtle beans?\b/, name: 'black beans', dryId: 175186, cookedId: 175188, cookedDm: 24.4, dryDm: 89, legume: true },
  { re: /\bpinto beans?\b/, name: 'pinto beans', dryId: 175199, cookedId: 173797, cookedDm: 30, dryDm: 88.7, legume: true },
  { re: /\bborlotti beans?\b|\bcranberry beans?\b/, name: 'borlotti beans', dryId: 175189, cookedDm: 35.4, dryDm: 87.6, legume: true },
  { re: /\bnavy beans?\b|\bharicot beans?\b/, name: 'navy beans', dryId: 173745, cookedId: 173747, cookedDm: 29.6, dryDm: 87.9, legume: true },
  { re: /\bgreat northern beans?\b/, name: 'great northern beans', dryId: 175190, cookedId: 175192, cookedDm: 30.1, dryDm: 89.3, legume: true },
  { re: /\bflageolet beans?\b|\bfrench beans?\b/, name: 'flageolet beans', dryId: 173738, cookedDm: 33.4, dryDm: 89.2, legume: true },
  { re: /\ba[dz]u?ki beans?\b/, name: 'adzuki beans', dryId: 88969732, cookedDm: 33.7, dryDm: 86.6, legume: true },
  { re: /\bmung beans?\b/, name: 'mung beans', dryId: 174256, cookedDm: 27.3, dryDm: 91, legume: true, noSoak: true },
  { re: /\bblack-eyed (beans?|peas)\b/, name: 'black-eyed peas', dryId: 173758, cookedId: 173760, cookedDm: 20.4, dryDm: 88, legume: true },
  { re: /\bsplit peas\b/, name: 'split peas', dryId: 172428, cookedDm: 30.5, dryDm: 91.3, legume: true, noSoak: true },
  { re: /\b(white|cannellini|butter) beans?\b|\bbeans\b/, name: 'white beans', dryId: 175202, cookedId: 175204, cookedDm: 29.9, dryDm: 88.7, legume: true, otherVariety: /\b(mixed|baked|refried)\b/ },
  { re: /\blentils?\b|\bdh?al\b/, name: 'lentils', dryId: 172420, cookedDm: 30.4, dryDm: 91.7, legume: true, noSoak: true, otherVariety: /\b(red|pink|yellow|beluga|black|puy|dh?al)\b/ },
  { re: /\bquinoa\b/, name: 'quinoa', dryId: 81001167, cookedDm: 28.4, dryDm: 86.7, legume: false },
  { re: /\bbulgu?h?r\b/, name: 'bulgur', dryId: 84001929, cookedDm: 22.2, dryDm: 91, legume: false },
  { re: /\bcouscous\b/, name: 'couscous', dryId: 84003239, cookedDm: 27.4, dryDm: 91.4, legume: false },
  { re: /\bbarley\b/, name: 'pearl barley', dryId: 86001730, cookedDm: 31.2, dryDm: 89.9, legume: false },
  { re: /\bmillet\b/, name: 'millet', dryId: 94704962, cookedDm: 28.6, dryDm: 91.3, legume: false },
  { re: /\bspelt\b|\bfarro\b/, name: 'spelt', dryId: 169745, cookedDm: 33.4, dryDm: 89, legume: false, otherVariety: /\bfarro\b/ },
  { re: /\bbuckwheat\b/, name: 'buckwheat groats', dryId: 170685, cookedDm: 24.4, dryDm: 91.6, legume: false },
  { re: /\bsoba\b/, name: 'soba noodles', dryId: 168906, cookedDm: 27, dryDm: 93.1, legume: false },
  { re: /\bwild rice\b/, name: 'wild rice', dryId: 169726, cookedDm: 26.1, dryDm: 92.2, legume: false },
  {
    re: /\brice\b/,
    name: 'brown rice',
    dryId: 169703,
    cookedDm: 29.7,
    dryDm: 88.2,
    legume: false,
    otherVariety: /\b(basmati|jasmine|arborio|carnaroli|sushi|short[- ]grain|medium[- ]grain|black|red|glutinous|sticky|noodles?)\b/,
  },
  {
    re: GRAIN,
    name: 'whole-wheat pasta',
    dryId: 169738,
    cookedDm: 38.2,
    dryDm: 91.8,
    legume: false,
    otherVariety: /\b(noodles?|udon|ramen|somen|spelt|lentil|chickpea|bean|pea|gluten[- ]free|corn|maize|quinoa|millet|buckwheat|couscous|bulgu?h?r|freekeh|farro)\b/,
  },
];

/** USDA "Pasta, fresh-refrigerated, plain, as purchased". */
const FRESH_PASTA_ID = 169727;

/** A standard can of pulses: 400 g of contents (solids and liquid), 240 g drained. */
const CAN_GROSS_G = 400;
const CAN_DRAINED_G = 240;
/**
 * A canned-pulse weight at or above this many grams per can is the can's gross contents and is
 * converted at the drained share (240 / 400); below it the weight is already drained
 * ("510 g canned kidney beans (2 cans)" is 255 g a can, so 510 g drained → ≈ 185 g dry).
 * The cut sits between the drained (240 g) and the gross (400 g) weight of one can.
 */
const CAN_GROSS_MIN_G = 320;

/** Whether `grams` is a whole number (≥ 1) of `size`-gram cans, within 5 %. */
const canMultiple = (grams: number, size: number) => grams / size >= 0.95 && Math.abs(grams / size - Math.round(grams / size)) <= 0.05;

/**
 * Cans or tins a canned line's weight spans ("2 cans", "(2 × 400 g tins)", "1 can"), or null when
 * the line is not canned. Without a count, "drained" says the weight is already drained (one can
 * per 240 g); otherwise a whole multiple of the standard can (400 g gross, then 240 g drained)
 * gives the count, and any other weight is counted in 400 g cans.
 */
function canCount(raw: string, p: ReturnType<typeof parseIngredientLine>, grams: number | null): number | null {
  const t = fold(raw);
  if (!/\b(cans?|tins?|canned|tinned)\b/.test(t)) return null;
  if (/^(cans?|tins?)$/i.test(p.unit ?? '') && p.quantity != null) return p.quantity;
  const n = /(\d+(?:[.,]\d+)?)\s*(?:x\s*[\d.,]+\s*g\s*)?(?:cans?|tins?)\b/.exec(t);
  if (n) return Number(n[1].replace(',', '.'));
  if (grams == null) return 1;
  if (/\bdrained\b/.test(t)) return Math.max(1, Math.round(grams / CAN_DRAINED_G));
  if (canMultiple(grams, CAN_GROSS_G)) return Math.round(grams / CAN_GROSS_G);
  if (canMultiple(grams, CAN_DRAINED_G)) return Math.round(grams / CAN_DRAINED_G);
  return Math.max(1, Math.round(grams / CAN_GROSS_G));
}

/* ---- formatting ---- */

const FRACTION_TEXT: [number, string][] = [[0.25, '¼'], [1 / 3, '⅓'], [0.5, '½'], [2 / 3, '⅔'], [0.75, '¾']];
function qty(n: number): string {
  const whole = Math.floor(n + 1e-9);
  const rest = n - whole;
  if (rest < 0.02) return String(whole);
  const f = FRACTION_TEXT.find(([v]) => Math.abs(rest - v) < 0.02);
  if (f) return `${whole || ''}${f[1]}`;
  return String(Math.round(n * 100) / 100);
}
const round1 = (n: number) => Math.round(n * 10) / 10;
const roundG = (n: number) => (n >= 20 ? Math.round(n) : round1(n));

function lineText(amount: string | null, item: string, note?: string | null): string {
  const n = note?.trim();
  return `${amount ? `${amount} ` : ''}${item}${n ? `, ${n}` : ''}`.replace(/\s+/g, ' ').trim();
}

/** Soy sauce, tamari or shoyu (not a soy-sauce-based product such as a marinade or kecap manis). */
export function isSoySauce(item?: string | null): boolean {
  return !!item && /\b(soy sauce|soya sauce|tamari|shoyu)\b/i.test(item) && !/\b(sweet|kecap|manis|marinade|glaze|dressing|mushroom)\b/i.test(item);
}

/** Fresh ginger root (not ground ginger, a spice measured by the spoon). */
export function isFreshGinger(item?: string | null, note?: string | null, unit?: string | null): boolean {
  if (!item || !/\bginger\b/i.test(item)) return false;
  if (/\b(ground|powder(ed)?|dried|crystalli[sz]ed|candied|pickled|syrup|ale|beer|juice|tea|paste|biscuits?|snaps|cookies?|bread)\b/i.test(item)) return false;
  // A bare "ginger" in spoons is the ground spice in most recipes; only call it fresh when the
  // line says so (fresh, grated, root, piece, slice, knob, thumb) or measures it by length.
  return /\b(fresh|freshly|grated|root|piece|pieces|slices?|knob|thumb|minced|chopped|young)\b/i.test(`${item} ${note ?? ''} ${unit ?? ''}`) || /^(cm|inch(es)?|in)$/i.test(unit ?? '');
}

/** Lines whose missing amount is deliberate (to taste, optional, a garnish). */
const NO_AMOUNT_LINE = /\b(to taste|optional|to serve|for serving|garnish|as needed|if needed|a little|a pinch)\b/i;

/**
 * Honey for a dry sugar, by weight: honey is about 80 % sugars, and its fructose tastes sweeter
 * than sucrose, so ¾ of the sugar's weight sweetens about as much.
 */
const HONEY_PER_SUGAR = 0.75;
const HONEY_G_PER_TBSP = 21;
const SUGAR_G_PER_ML = 0.85;
const POWDERED_SUGAR_G_PER_ML = 0.53;

/** Honey in spoons: tbsp in ½ steps, tsp (½ steps) under ½ tbsp. */
function honeyAmount(grams: number): string {
  const tbsp = grams / HONEY_G_PER_TBSP;
  if (tbsp < 0.5) return `${qty(Math.max(0.5, Math.round(tbsp * 3 * 2) / 2))} tsp`;
  return `${qty(Math.round(tbsp * 2) / 2)} tbsp`;
}

/** A dusting purpose ("for dusting", "to dust"). */
const DUSTING = /\b(for|to) dust(ing)?\b|\bdusting\b/;
/** A purpose clause that adds an amount on top of the line's own ("plus extra for dusting", "and more to dust"). */
const EXTRA_AMOUNT = /\b(plus|and|with)\b[^,;]*\b(extra|more)\b|\bplus\b/;

/** Whether a sugar line is used only for dusting ("icing sugar, for dusting"), not "100 g sugar, plus extra for dusting". */
function onlyDusting(p: ReturnType<typeof parseIngredientLine>): boolean {
  const text = fold(p.raw);
  return DUSTING.test(text) && !EXTRA_AMOUNT.test(text);
}
/** One sachet of vanilla sugar and the vanilla extract that replaces it (1 tsp). */
const VANILLA_SUGAR_SACHET_G = 8;
const VANILLA_EXTRACT_G_PER_TSP = 4.2;

/** Grams of olive oil per tablespoon. */
export const OLIVE_OIL_G_PER_TBSP = 13.5;

/** Olive-oil amount in spoons: tbsp in ½ steps, tsp (½ steps) under ½ tbsp. */
export function oliveOilAmount(grams: number): { amount: string; grams: number } {
  const tbsp = grams / OLIVE_OIL_G_PER_TBSP;
  if (tbsp < 0.5) {
    const tsp = Math.max(0.5, Math.round(tbsp * 3 * 2) / 2);
    return { amount: `${qty(tsp)} tsp`, grams: round1((tsp / 3) * OLIVE_OIL_G_PER_TBSP) };
  }
  const t = Math.round(tbsp * 2) / 2;
  return { amount: `${qty(t)} tbsp`, grams: round1(t * OLIVE_OIL_G_PER_TBSP) };
}

/** Approximate weight of a line from its text (mass units exact; spoons/cups by a density). */
function lineGrams(parsed: ReturnType<typeof parseIngredientLine>, gPerMl: number): number | null {
  const est = estimateMetric(parsed);
  if (est.grams != null) return est.grams;
  if (est.milliliters != null) return est.milliliters * gPerMl;
  return null;
}

/** Grams for "N handfuls" of an item. */
function handfulGrams(item: string): number {
  const t = fold(item);
  if (/\b(parsley|cilantro|coriander|basil|mint|dill|chives?|herbs?|tarragon|chervil|sage|thyme|oregano)\b/.test(t)) return 10;
  if (/\b(spinach|rocket|arugula|lettuce|leaves|greens|kale|chard|watercress|salad|lamb'?s lettuce|sprouts)\b/.test(t)) return 30;
  if (/\b(nuts?|almonds?|walnuts?|pecans?|cashews?|hazelnuts?|pistachios?|seeds?|peanuts?|pine nuts|raisins?|cranberries)\b/.test(t)) return 30;
  if (/\b(berries|blueberries|raspberries|strawberries|cherries|grapes|tomatoes)\b/.test(t)) return 70;
  return 30;
}

/** Remove substitution annotations and "≈" notes from a line's text. */
function stripAnnotations(raw: string): string {
  return raw
    .replace(/\s*\([^)]*\b(in place of|instead of|replaces?|replacing|swap(ped)?|classic version)\b[^)]*\)/gi, '')
    .replace(/\s*[,;–-]\s*(in place of|instead of|replacing|swapped for)\b[^,;]*/gi, '')
    .replace(/\s*\(\s*≈[^)]*\)/g, '')
    .replace(/\s*≈\s*[\d.,]+\s*\w*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Words of a butter note that make no sense on oil. */
const BUTTER_NOTE = /^(melted|softened|cold|cubed|diced|chilled|at room temperature|room temperature|unsalted|salted|cut into (small )?(pieces|cubes)|grated|for greasing|plus extra for greasing)$/i;

/** A butter line's note for its olive oil: the butter-only state words ("cold, diced") left out. */
function oilNote(note: string | null): string | null {
  const kept = (note ?? '').split(/\s*,\s*|\s+and\s+/).filter((seg) => seg && !BUTTER_NOTE.test(seg.trim()));
  return kept.length ? kept.join(', ') : null;
}

interface LineContext {
  course: ReturnType<typeof normalizeCourse>;
  foodById?: Map<number, FoodRecord>;
  /** A low-FODMAP recipe: a broth the rules swap in is the low-FODMAP (onion- and garlic-free) kind. */
  lowFodmap?: boolean;
}

/** Dry-matter fraction of a record (from its water), or the fallback. */
function dmOf(foodById: Map<number, FoodRecord> | undefined, id: number, fallback: number): number {
  const w = foodById?.get(id)?.n?.water_g;
  return w != null ? 100 - w : fallback;
}

export interface NormalizedLine extends NormalizableLine {
  /** Extra lines the fix adds right after this one (lemon juice with a wine swap). */
  extra?: NormalizableLine[];
  /** The line is dropped (salt, alcohol in a drink). */
  drop?: boolean;
  /** A method step the fix needs ("Soak the chickpeas overnight…"). */
  step?: string;
}

/**
 * Auto-fix one ingredient line to the house rules: forbidden ingredients swapped, cooked
 * staples to their dry weight, handfuls to grams, olive oil to spoons, eggs to a count, state
 * words to the note, and substitution annotations removed. The swap is never annotated.
 */
export function normalizeIngredient(
  line: NormalizableLine,
  ctx: { course?: string; foodById?: Map<number, FoodRecord>; keepSalt?: boolean; lowFodmap?: boolean } = {},
): NormalizeResult<NormalizedLine> {
  const c: LineContext = { course: normalizeCourse(ctx.course), foodById: ctx.foodById, lowFodmap: ctx.lowFodmap };
  const reasons: string[] = [];
  let cur: NormalizedLine = { ...line };
  const set = (next: Partial<NormalizedLine>, why: string) => {
    cur = { ...cur, ...next };
    if (!reasons.includes(why)) reasons.push(why);
  };
  // One entry per line: the original and the final text, with the rules that changed it.
  const result = (): NormalizeResult<NormalizedLine> => ({
    value: cur,
    changes: reasons.length ? [`"${line.raw}" → ${cur.drop ? '(removed)' : `"${cur.raw}"`} (${reasons.join('; ')})`] : [],
  });

  const stripped = stripAnnotations(cur.raw);
  if (stripped !== cur.raw) set({ raw: stripped }, 'annotation removed');
  // "2 x 400 g cans chickpeas" → "800 g canned chickpeas (2 cans)", which the dry conversion reads.
  const multiCan = /^(\d+)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*g\s+(cans?|tins?)\s+(?:of\s+)?([^,(]+)(.*)$/i.exec(cur.raw);
  if (multiCan && isStaple(multiCan[4])) {
    const n = Number(multiCan[1]);
    const each = Number(multiCan[2].replace(',', '.'));
    set({ raw: `${roundG(n * each)} g canned ${multiCan[4].trim()} (${n} ${n === 1 ? 'can' : 'cans'})${multiCan[5]}` }, 'cans in grams');
  }

  let p = parseIngredientLine(cur.raw);
  if (p.isGroupHeader || !p.item) return result();
  // Salt goes, unless the method uses it for a technique (`keepSalt`); a "salt and pepper" line
  // keeps its pepper.
  if (!ctx.keepSalt && isSaltLine({ raw: cur.raw, item: p.item, fdcId: cur.fdcId })) {
    const pepper = pepperOfSaltLine(cur.raw);
    if (!pepper) {
      set({ drop: true }, 'no added salt');
      return result();
    }
    // Grams from the pepper's own amount (ground black pepper ≈ 0.47 g/ml, 1 tsp ≈ 2.3 g);
    // a pinch or an amount-free "to taste" line keeps a token dose.
    const own = lineGrams(parseIngredientLine(pepper), 0.47);
    const grams = /\bpinch\b/i.test(pepper) ? 0.1 : own != null && own > 0 ? Math.round(own * 10) / 10 : 0.5;
    set({ raw: pepper, fdcId: BLACK_PEPPER_ID, grams, proxyOk: undefined }, 'no added salt (the pepper stays)');
    p = parseIngredientLine(cur.raw);
  }
  const t = ingredientCore(p.item);
  const food = cur.fdcId != null ? c.foodById?.get(cur.fdcId) : undefined;
  const why = forbiddenReason(p.item, food, p.note, { lowFodmap: ctx.lowFodmap });
  if (why) {
    const swapped = swapForbidden(p, t, why, c);
    if (swapped) {
      set(swapped, why.replace(/ \(use [^)]*\)$/, '').replace(/ \(".*$/, '').replace(/ \(matched.*$/, ''));
      p = parseIngredientLine(cur.raw);
    }
  }

  // Cooked / canned staple → its dry record by dry matter.
  if (!cur.drop && !cur.exclude && isStaple(p.item)) {
    const text = fold(`${p.item} ${p.note ?? ''} ${line.raw}`);
    const approx = /≈\s*([\d.,]+)\s*(g|kg)\s*(uncooked|dry|raw)/i.exec(line.raw);
    const notDry = !/\b(dry|raw)\b/.test(fold(`${p.item} ${p.note ?? ''}`));
    const fresh = notDry && isFreshPasta(p.item);
    const cooked = ((COOKED_WORD.test(text) || isCanned(line.raw, p.unit)) && notDry) || fresh;
    const rec0 = STAPLES.find((s) => s.re.test(fold(p.item)));
    // A staple with no dry/cooked record pair is left for the gate to report.
    if ((cooked || approx) && rec0) {
      // Fresh pasta converts from its own as-purchased record (≈ 31 % water).
      const rec = fresh && !approx ? { ...rec0, cookedId: FRESH_PASTA_ID, cookedDm: 69 } : rec0;
      let cookedG = lineGrams(p, 1);
      const cans = canCount(line.raw, p, cookedG);
      if (cookedG != null && cans != null && cans > 0 && rec.legume && cookedG / cans >= CAN_GROSS_MIN_G) cookedG *= CAN_DRAINED_G / CAN_GROSS_G;
      if (cookedG == null && p.quantity != null && (/^(cans?|tins?)$/i.test(p.unit ?? '') || /^(cans?|tins?)\b/i.test(p.item))) {
        cookedG = p.quantity * CAN_DRAINED_G;
      }
      if (cookedG == null && cur.grams != null) cookedG = cur.grams;
      const dryG = approx
        ? Number(approx[1].replace(',', '.')) * (approx[2].toLowerCase() === 'kg' ? 1000 : 1)
        : cookedG != null
          ? (cookedG * (rec.cookedId != null ? dmOf(c.foodById, rec.cookedId, rec.cookedDm) : rec.cookedDm)) / dmOf(c.foodById, rec.dryId, rec.dryDm)
          : null;
      if (dryG != null) {
        const g = Math.round(dryG);
        const name = cleanStapleName(p.item, rec);
        const soak = rec.legume && !rec.noSoak;
        const fdcId = rec.otherVariety?.test(fold(name)) ? null : rec.dryId;
        set(
          { raw: lineText(`${g} g`, name, 'dry'), fdcId, grams: g, cooking: 'boiled', proxyOk: undefined, step: stapleStep(name, rec, soak), ...(rec.legume && cans != null ? { canned: true } : {}) },
          'cooked staple → dry weight by dry matter',
        );
        p = parseIngredientLine(cur.raw);
      }
    }
  }

  // "handful" → grams.
  if (/\bhandfuls?\b/i.test(cur.raw)) {
    const item = p.item.replace(/^handfuls?\s+(of\s+)?/i, '').trim();
    const n = p.quantity ?? 1;
    // A written weight ("2 handfuls spinach (about 50 g)") wins and leaves the note.
    const about = /\b(?:about|approx\.?|roughly)\s*([\d.]+)\s*g\b/i.exec(p.note ?? '');
    const note = about ? (p.note ?? '').replace(about[0], '').replace(/^[\s,;]+|[\s,;]+$/g, '') || null : p.note;
    const g = about ? Number(about[1]) : cur.grams != null && cur.grams > 0 ? cur.grams : n * handfulGrams(item);
    const raw = lineText(`${roundG(g)} g`, item, note);
    set({ raw, grams: roundG(g) }, 'handful → grams');
    p = parseIngredientLine(cur.raw);
  }

  // Olive oil → spoons.
  if (/\bolive oil\b/i.test(p.item) && p.quantity != null) {
    if (!isSpoonUnit(p.unitId ?? p.unit)) {
      const g = lineGrams(p, 0.91) ?? cur.grams;
      if (g != null && g > 0) {
        const o = oliveOilAmount(g);
        const raw = lineText(o.amount, p.item, p.note);
        set({ raw, grams: o.grams }, 'olive oil in spoons');
        p = parseIngredientLine(cur.raw);
      }
    } else if (!(cur.grams != null && cur.grams > 0)) {
      // A spoon line the matched record cannot weigh (no density) weighs at the house spoon.
      const ml = estimateMetric(p).milliliters;
      const tbsp = volumeToMilliliters(1, 'tbsp');
      if (ml != null && ml > 0 && tbsp) set({ grams: round1((ml / tbsp) * OLIVE_OIL_G_PER_TBSP) }, 'olive oil spoon weight');
    }
  }

  // A fortified plant drink → its unfortified record.
  if (cur.fdcId != null && UNFORTIFIED_PLANT_MILK[cur.fdcId] != null) {
    // Same food without its fortificants, so a reviewed proxyOk carries over.
    set({ fdcId: UNFORTIFIED_PLANT_MILK[cur.fdcId] }, 'plant milk → unfortified record');
  }

  // A variety, form or namesake the matcher picks for a generic line → the record the line means.
  // A low-FODMAP recipe's stock is the low-FODMAP broth, never the house cube (it holds onion and garlic).
  const cubeStock = (to: number) => to === HOUSE_FOODS.vegetableBroth || to === HOUSE_FOODS.stockCube;
  const variant = cur.fdcId != null ? VARIANT_RECORDS[cur.fdcId]?.find((v) => (!v.when || v.when.test(cur.raw)) && !(v.unless && v.unless.test(cur.raw)) && !(ctx.lowFodmap && cubeStock(v.to))) : undefined;
  if (variant) set({ fdcId: variant.to }, 'generic record for the line');
  if (cur.fdcId != null && SAME_FOOD_RECORDS[cur.fdcId] != null) {
    const to = SAME_FOOD_RECORDS[cur.fdcId];
    set({ fdcId: ctx.lowFodmap && cubeStock(to) ? HOUSE_FOODS.lowFodmapVegetableBroth : to }, 'one record per food');
  }
  // The house broth or cube on a line asking for a low-sodium or salt-free stock → its salt-free twin.
  if (SALT_FREE_STOCK.test(cur.raw)) {
    if (cur.fdcId === HOUSE_FOODS.vegetableBroth) set({ fdcId: HOUSE_FOODS.saltFreeVegetableBroth }, 'salt-free house broth');
    else if (cur.fdcId === HOUSE_FOODS.stockCube) set({ fdcId: HOUSE_FOODS.saltFreeStockCube }, 'salt-free house cube');
  }
  // An extra virgin olive oil keeps the olive phenolics that refining strips: its own record.
  if (cur.fdcId === HOUSE_FOODS.oliveOil && EXTRA_VIRGIN.test(cur.raw)) set({ fdcId: HOUSE_FOODS.extraVirginOliveOil }, 'extra virgin olive oil record');

  // Coconut milk → reduced-fat coconut milk, on its record (the same volume).
  if (isCoconutMilk(p.item, cur.fdcId) && !isReducedFatCoconutMilk(p.item, cur.fdcId)) {
    const note = p.note?.replace(/\b(full[- ]fat|canned|tinned|unsweetened)\b,?\s*/gi, '').replace(/^[,\s(]+|[,\s)]+$/g, '').trim() || null;
    const amount = p.quantity != null ? `${qty(p.quantity)}${p.quantity2 != null ? `–${qty(p.quantity2)}` : ''}${p.unit ? ` ${p.unit}` : ''}` : null;
    set({ raw: lineText(amount, 'reduced-fat coconut milk', note), fdcId: HOUSE_FOODS.coconutMilk, proxyOk: undefined }, 'coconut milk → reduced-fat');
    p = parseIngredientLine(cur.raw);
  }

  // Soy sauce and tamari → low-sodium soy sauce (≈ 35 % less sodium), on its record.
  if (isSoySauce(p.item) && (cur.fdcId !== HOUSE_FOODS.lowSodiumSoySauce || !/^low-sodium soy sauce$/i.test(p.item.trim()))) {
    const note = p.note?.replace(/\(?\s*(low[- ]sodium|reduced[- ]salt)( preferred)?\s*\)?,?\s*/gi, '').replace(/^,\s*|,\s*$/g, '').trim() || null;
    const amount = p.quantity != null ? `${qty(p.quantity)}${p.quantity2 != null ? `–${qty(p.quantity2)}` : ''}${p.unit ? ` ${p.unit}` : ''}` : null;
    set({ raw: lineText(amount, 'low-sodium soy sauce', note), fdcId: HOUSE_FOODS.lowSodiumSoySauce, proxyOk: undefined }, 'soy sauce → low-sodium');
    p = parseIngredientLine(cur.raw);
  }

  // Fresh ginger → grams (a spoon of grated ginger or "5 cm" is no measure; ground ginger is a spice).
  if (p.quantity != null && isFreshGinger(p.item, p.note, p.unit) && !NO_AMOUNT_LINE.test(cur.raw) && canonicalUnit(p.unitId ?? p.unit) !== 'gram' && cur.grams != null && cur.grams > 0) {
    const g = cur.grams >= 5 ? Math.round(cur.grams) : Math.round(cur.grams * 10) / 10;
    set({ raw: lineText(`${g} g`, p.item, p.note), grams: g }, 'fresh ginger in grams');
    p = parseIngredientLine(cur.raw);
  }

  // Eggs → a count without size words.
  const eggItem = p.item.replace(EGG_SIZE_WORD, '').replace(/\s+/g, ' ').trim();
  if (p.quantity != null && (isEggItem(p.item) || (EGG_SIZE_WORD.test(p.unit ?? '') && isEggItem(eggItem)))) {
    const dim = classifyUnit(p.unitId ?? p.unit);
    const sized = EGG_SIZE_WORD.test(`${p.unit ?? ''} ${p.item}`);
    if (dim === 'mass' || dim === 'volume' || sized) {
      const yolkOrWhite = /\b(yolks?|whites?)\b/i.test(eggItem);
      const per = /\byolks?\b/i.test(eggItem) ? 17 : /\bwhites?\b/i.test(eggItem) ? 33 : 50;
      const g = dim === 'mass' || dim === 'volume' ? lineGrams(p, 1.03) : null;
      const count = g != null ? Math.max(1, Math.round(g / per)) : p.quantity;
      const name = yolkOrWhite ? eggItem.replace(/^(whole )?/, '').replace(/\beggs? (yolk|white)\b/i, (_, w) => `egg ${w}`) : count === 1 ? 'egg' : 'eggs';
      const item = yolkOrWhite ? (count === 1 ? name.replace(/s$/, '') : /s$/.test(name) ? name : `${name}s`) : name;
      const raw = lineText(qty(count), item, p.note);
      set({ raw, grams: g != null ? roundG(g) : cur.grams }, 'eggs as a count');
      p = parseIngredientLine(cur.raw);
    }
  }

  // State words to the note: "dried/uncooked" on a staple → "dry"; a leading "dry"/"unsweetened"/herb "fresh".
  const stated = stateToNote(p);
  if (stated && stated !== cur.raw) set({ raw: stated }, 'state word to the note');

  return result();
}

/** The staple's name for a dry line ("canned chickpeas" → "chickpeas", "cooked rice" → "brown rice"). */
function cleanStapleName(item: string, rec: StapleRecord): string {
  let name = item
    .replace(/\s*\([^)]*\b(cans?|tins?|drained|cooked)\b[^)]*\)/gi, ' ')
    .replace(/\b(canned|tinned|cooked|pre-?cooked|precooked|leftover|drained|boiled|ready[- ]to[- ]eat|microwave(able)?|instant|dried|dry|uncooked|fresh|cans?|tins?|of)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const f = fold(name);
  if (/\brice\b/.test(f) && !WHOLE.test(f)) name = name.replace(/\b(white\s+)?rice\b/i, 'brown rice');
  if (GRAIN.test(f) && !/\brice\b/.test(f) && !rec.legume && rec.name === 'whole-wheat pasta' && !WHOLE.test(f)) name = `whole-wheat ${name}`;
  return name || rec.name;
}

/** The method step that cooks a dry staple (the line itself says only "dry"). */
export function stapleStep(name: string, rec: Pick<StapleRecord, 'legume'>, soak: boolean): string {
  if (rec.legume && soak) {
    return `Soak the ${name} in plenty of cold water overnight, then drain, cover with fresh water and simmer until tender, about 1–1½ hours; drain.`;
  }
  if (rec.legume) return `Simmer the ${name} in plenty of water until tender, about 20–30 minutes; drain.`;
  return `Cook the ${name} in plenty of boiling water until tender; drain.`;
}

/** Move a state word to the note: "dried chickpeas" → "chickpeas, dry"; "fresh basil" → "basil, fresh". */
function stateToNote(p: ReturnType<typeof parseIngredientLine>): string | null {
  const amount = p.quantity != null ? `${qty(p.quantity)}${p.quantity2 != null ? `–${qty(p.quantity2)}` : ''}${p.unit ? ` ${p.unit}` : ''}` : null;
  const item = p.item.trim();
  const origNote = p.note?.trim() ?? '';
  let note = origNote;
  const staple = isStaple(item);
  // "uncooked" / "dried" in the note of a staple → "dry"
  if (staple && /\b(dried|uncooked)\b/i.test(note)) note = note.replace(/\((uncooked|dried)( weight)?\)/gi, 'dry').replace(/\b(uncooked|dried)( weight)?\b/gi, 'dry');
  const lead = /^(dry|dried|uncooked|unsweetened)\s+(.+)$/i.exec(item);
  const herb = /^fresh\s+((?:flat-leaf |curly |thai |lemon |wild )?(?:parsley|basil|coriander|cilantro|mint|dill|chives?|thyme|rosemary|sage|oregano|tarragon|marjoram|bay lea(?:f|ves)|chervil|lovage|herbs?)\b.*)$/i.exec(item);
  let newItem = item;
  let word: string | null = null;
  if (lead && (staple || /^unsweetened$/i.test(lead[1]))) {
    newItem = lead[2];
    word = /^unsweetened$/i.test(lead[1]) ? 'unsweetened' : 'dry';
  } else if (herb) {
    newItem = herb[1];
    word = 'fresh';
  } else if (staple && /\b(dried|uncooked)\b/i.test(item)) {
    newItem = item.replace(/\s*\b(dried|uncooked)\b\s*/i, ' ').trim();
    word = 'dry';
  }
  // Only a moved word rewrites the line, so an untouched line keeps its own wording.
  if (!word && note === origNote) return null;
  if (word && !new RegExp(`^${word}\\b`, 'i').test(note)) note = note ? `${word}, ${note}` : word;
  note = note.replace(/\bdry,\s*dry\b/gi, 'dry');
  const out = lineText(amount, newItem, note || null);
  return out === p.raw.trim() ? null : out;
}

/** A coconut-oil note that only describes its solid state ("melted", "softened", "at room temperature"). */
const COCONUT_OIL_NOTE = /^(\s*(melted|softened|solid|liquid|room temperature|at room temperature|warmed|virgin|refined|unrefined|cold[- ]pressed)\s*(,|and|$))+$/i;

/** The replacement for a forbidden line, or null when no automatic swap applies. */
function swapForbidden(
  p: ReturnType<typeof parseIngredientLine>,
  t: string,
  why: string,
  c: LineContext,
): Partial<NormalizedLine> | null {
  const amount = p.quantity != null ? `${qty(p.quantity)}${p.quantity2 != null ? `–${qty(p.quantity2)}` : ''}${p.unit ? ` ${p.unit}` : ''}` : null;
  const note = p.note?.trim() || null;
  const ml = estimateMetric(p).milliliters;
  const sameAmount = (item: string, fdcId: number, gPerMl: number | null, extra: Partial<NormalizedLine> = {}) => ({
    raw: lineText(amount, item, note),
    fdcId,
    grams: gPerMl != null && ml != null ? roundG(ml * gPerMl) : estimateMetric(p).grams ?? null,
    proxyOk: undefined,
    ...extra,
  });

  if (why.startsWith('butter')) {
    const butterG = lineGrams(p, 0.959);
    if (butterG == null) return { raw: lineText(null, 'extra virgin olive oil', oilNote(note)), fdcId: HOUSE_FOODS.extraVirginOliveOil, grams: null };
    const o = oliveOilAmount(butterG * 0.75);
    return { raw: lineText(o.amount, 'extra virgin olive oil', oilNote(note)), fdcId: HOUSE_FOODS.extraVirginOliveOil, grams: o.grams, proxyOk: undefined };
  }
  if (why.startsWith('coconut oil')) {
    // Both are pure fat: the same weight of olive oil, in spoons, without a melted/solid note.
    const keep = note && !COCONUT_OIL_NOTE.test(note) ? note : null;
    const g = lineGrams(p, 0.92);
    if (g == null) return { raw: lineText(null, 'extra virgin olive oil', keep), fdcId: HOUSE_FOODS.extraVirginOliveOil, grams: null, proxyOk: undefined };
    const o = oliveOilAmount(g);
    return { raw: lineText(o.amount, 'extra virgin olive oil', keep), fdcId: HOUSE_FOODS.extraVirginOliveOil, grams: o.grams, proxyOk: undefined };
  }
  if (why.startsWith("cow's milk")) return sameAmount('unsweetened oat milk', HOUSE_FOODS.oatMilk, 1.03);
  if (why.startsWith('dairy cream')) {
    if (/\bsour cream\b|\bsmetana\b/.test(t)) return sameAmount('plant-based sour cream', HOUSE_FOODS.plantSourCream, 1.0);
    if (/\bcreme fraiche\b/.test(t)) return sameAmount('plant-based crème fraîche', HOUSE_FOODS.plantCream, 1.0);
    if (/\bwhip(ping|ped)?\b/.test(t)) return sameAmount('plant-based whipping cream', HOUSE_FOODS.plantCream, 1.0);
    return sameAmount('plant-based cooking cream', HOUSE_FOODS.plantCream, 1.0);
  }
  if (why.startsWith('mayonnaise')) return sameAmount('Greek yogurt', HOUSE_FOODS.greekYogurt, 1.03);
  if (why.startsWith('alcohol')) {
    if (c.course === 'drink') return { drop: true, raw: p.raw };
    const kind = fold(`${p.item} ${p.note ?? ''}`);
    const wine = /\b(wines?|sherry|vermouth|marsala|madeira|port|prosecco|champagne|cava|shaoxing)\b/.test(kind);
    const red = /\bred\b|\bport\b|\bmarsala\b/.test(kind);
    const base = c.lowFodmap ? sameAmount('low-FODMAP vegetable broth', HOUSE_FOODS.lowFodmapVegetableBroth, 1.0) : sameAmount('vegetable broth', HOUSE_FOODS.vegetableBroth, 1.0);
    if (!wine || ml == null) return base;
    const tbsp = Math.max(0.5, Math.round((ml / 100) * 2) / 2);
    const extra: NormalizableLine = red
      ? { raw: `${qty(tbsp)} tbsp red wine vinegar`, fdcId: HOUSE_FOODS.redWineVinegar }
      : { raw: `${qty(tbsp)} tbsp lemon juice`, fdcId: HOUSE_FOODS.lemonJuice };
    return { ...base, extra: [{ ...extra, cooking: undefined }] };
  }
  // A refined-grain swap rewrites a line whose item names the grain; a line flagged only by
  // its matched record ("water" on a rice record) is left for the gate and the author.
  const g = strip(t, NOT_GRAIN_RICE);
  if (why.startsWith('white rice')) {
    if (!WHITE_RICE_WORD.test(g)) return null;
    // A rice named only by its variety ("300 g basmati") gains the word "rice".
    const item = /\brice\b/i.test(p.item)
      ? p.item.replace(/\b(white\s+)?((?:[\w-]+\s+)?rice)\b/i, (_m, _w, r) => `brown ${r}`)
      : p.item.replace(/\b(white\s+)?(basmati|jasmine|arborio|carnaroli|risotto)\b/i, (_m, _w, v) => `brown ${v} rice`);
    return { raw: lineText(amount, item.replace(/\bbrown (long-grain|short-grain)\b/i, '$1 brown'), note), fdcId: null };
  }
  if (why.startsWith('refined pasta')) {
    if (!PASTA_SHAPE.test(g)) return null;
    return { raw: lineText(amount, `whole-wheat ${p.item.replace(/\b(white|regular|durum wheat|semolina|egg)\s+/i, '')}`, note), fdcId: HOUSE_FOODS.wholeWheatPasta };
  }
  if (why.startsWith('refined noodles')) {
    if (!/\b(noodles?|udon|ramen|lo mein|chow mein)\b/.test(g)) return null;
    if (/\brice\b/.test(t)) return { raw: lineText(amount, p.item.replace(/\b(white\s+)?rice\b/i, 'brown rice'), note), fdcId: HOUSE_FOODS.brownRice, proxyOk: true };
    return { raw: lineText(amount, `whole-wheat ${p.item.replace(/\b(egg|wheat|white)\s+/i, '')}`, note), fdcId: HOUSE_FOODS.wholeWheatPasta, proxyOk: true };
  }
  if (why.startsWith('refined flour')) {
    return { raw: lineText(amount, 'whole-wheat flour', note), fdcId: HOUSE_FOODS.wholeWheatFlour };
  }
  if (why.startsWith('white bread') || why.startsWith('white breadcrumbs')) {
    if (/\bcrumbs\b|\bbreadcrumbs\b|\bpanko\b/.test(t)) return { raw: lineText(amount, 'whole-wheat breadcrumbs', note), fdcId: HOUSE_FOODS.wholeWheatBreadcrumbs };
    return { raw: lineText(amount, p.item.replace(/\b(white|plain)\s+/i, 'whole-wheat '), note), fdcId: HOUSE_FOODS.wholeWheatBread };
  }
  if (why.startsWith('sweetener')) {
    // Vanilla sugar is a flavouring: vanilla extract, 1 tsp per 8 g sachet.
    if (/\bvanill(a|in) sugar\b/.test(t)) {
      const sachet = /^(sachets?|packets?|packs?|bags?|envelopes?)$/i.test(p.unit ?? '');
      const g = sachet ? null : estimateMetric(p).grams;
      const tsp = sachet && p.quantity != null ? p.quantity : g != null ? Math.max(0.5, Math.round((g / VANILLA_SUGAR_SACHET_G) * 2) / 2) : 1;
      return { raw: lineText(`${qty(tsp)} tsp`, 'vanilla extract', null), fdcId: HOUSE_FOODS.vanillaExtract, grams: round1(tsp * VANILLA_EXTRACT_G_PER_TSP), proxyOk: undefined };
    }
    // Sugar only for dusting has no honey counterpart: the line goes, the method drizzles honey.
    // A line with a main amount besides ("100 g sugar, plus extra for dusting") keeps that amount as honey.
    if (/\bsugar\b/.test(t) && onlyDusting(p)) return { drop: true, raw: p.raw };
    const honeyNote = note && !/\b(sifted|packed|granulated|caster|dusting)\b/i.test(note) ? note : null;
    // A dry sugar becomes honey by weight, not by the same spoon count.
    if (/\bsugars?\b/.test(t) && !/\b(syrups?|molasses|treacle)\b/.test(t)) {
      const mass = classifyUnit(p.unitId ?? p.unit) === 'mass';
      const sugarG = lineGrams(p, /\b(powdered|icing|confectioners'?)\b/.test(t) ? POWDERED_SUGAR_G_PER_ML : SUGAR_G_PER_ML);
      if (sugarG != null) {
        const g = sugarG * HONEY_PER_SUGAR;
        return { raw: lineText(mass ? `${roundG(g)} g` : honeyAmount(g), 'honey', honeyNote), fdcId: HOUSE_FOODS.honey, grams: roundG(g), proxyOk: undefined };
      }
    }
    return { raw: lineText(amount, 'honey', honeyNote), fdcId: HOUSE_FOODS.honey, grams: estimateMetric(p).grams ?? null };
  }
  // Meat: no automatic swap (a meat line needs a human decision).
  return null;
}

/** Alcohol named in a method step (wine, beer, spirits; not the generic "alcohol"). */
const STEP_ALCOHOL = new RegExp(
  `\\b(dry |white |red )*${ALCOHOL.source.replace(/\|alcohol\|spirits\?/, '').replace(/^\\b/, '')}(?! vinegar)`,
  'gi',
);

/** The swap kind of a forbiddenReason ("butter/ghee (use …)", "butter (matched …)" → "butter"). */
function kindOf(why: string): string {
  if (/^coconut oil/.test(why)) return 'coconut oil';
  return /^butter/.test(why) ? 'butter' : why.split(/[ (/]/)[0];
}

/** Method-step word swaps that follow an ingredient swap (only for words outside allowed phrases). */
type StepTo = string | ((m: string, ...groups: (string | undefined)[]) => string);
const STEP_SWAPS: [RegExp, StepTo, RegExp, string][] = [
  // A dropped dusting sugar: the dusting becomes a drizzle of honey.
  [
    /\b(dust|sprinkle|sift|dredge)(ed|s)?((?:\s+(?:it|them|everything|the top|the \w+))?)((?:\s+(?:generously|lightly))?)\s+with\s+(?:a little\s+|some\s+|the\s+)?(?:icing|powdered|confectioners'?)\s+sugar\b/gi,
    (_m, _v, ed, obj) => `drizzle${ed === 'ed' ? 'd' : ed ?? ''}${obj ?? ''} with a little honey`,
    /$^/,
    'dusting',
  ],
  [/\b(?:dust|sprinkle|sift|dredge)\s+(?:a little\s+|some\s+|the\s+)?(?:icing|powdered|confectioners'?)\s+sugar\s+over\b/gi, 'drizzle a little honey over', /$^/, 'dusting'],
  [/\b(?:icing|powdered|confectioners'?)\s+sugar\b/gi, 'honey', /$^/, 'dusting'],
  [/\bmelt the coconut oil\b/gi, 'heat the olive oil', /$^/, 'coconut oil'],
  [/\b(melted )?coconut oil\b/gi, 'olive oil', /$^/, 'coconut oil'],
  [/\bmelt the (?:(?:vegan|plant[- ]based|dairy[- ]free) )?butter\b/gi, 'heat the olive oil', /$^/, 'butter'],
  [/\b(melted )?(?:(?:vegan|plant[- ]based|dairy[- ]free) )?butter\b/gi, 'olive oil', NUT_BUTTER, 'butter'],
  [/\bghee\b/gi, 'olive oil', /$^/, 'butter'],
  [/\bmayonnaise\b|\bmayo\b/gi, 'Greek yogurt', /$^/, 'mayonnaise'],
  [STEP_ALCOHOL, 'broth', ALCOHOL_ALLOWED, 'alcohol'],
  [/\b(caster |brown |granulated |icing |powdered )?sugar\b/gi, 'honey', SWEETENER_ALLOWED, 'sweetener'],
  [/\b(maple |golden |agave |rice )?syrup\b/gi, 'honey', SWEETENER_ALLOWED, 'sweetener'],
];

/**
 * Auto-fix a whole recipe: every line through normalizeIngredient, plus the recipe-level rules —
 * a main course's single pasta/grain line set to servings × 80 g dry when the grain is the base
 * of the dish (servings never change),
 * and in a drink the water/ice counted, tea/coffee merged into its brewed record, and strained
 * infusers excluded. Method steps follow the swaps and gain the step a dry staple needs.
 */
export function normalizeRecipe(
  recipe: NormalizableRecipe,
  foodById?: Map<number, FoodRecord>,
): NormalizeResult<NormalizableRecipe> {
  const changes: string[] = [];
  // The archive has no Salad or Breakfast course: either is filed as a main course (an
  // appetizer or dessert is the author's call on review), so the main-course portion rule
  // applies to it.
  const retired = normalizeCourse(recipe.course);
  if (retired === 'salad' || retired === 'breakfast') {
    changes.push(`course "${recipe.course}" → "Main Course" (no ${retired === 'salad' ? 'Salad' : 'Breakfast'} course)`);
    recipe = { ...recipe, course: 'Main Course' };
  }
  const course = normalizeCourse(recipe.course);
  const servings = recipe.servings && recipe.servings > 0 ? recipe.servings : 4;
  let ings: NormalizableLine[] = [];
  const newSteps: string[] = [];
  const swappedKinds = new Set<string>();
  const droppedWords: string[] = [];
  const swappedFat = new Set<NormalizableLine>();
  // A low-FODMAP recipe keeps its sugars as written (isLowFodmapRecipe).
  const lowFodmap = isLowFodmapRecipe(recipe);

  // Salt that does a job in the method (a brine, drawing out water, a crust, a rim) stays.
  const keepSalt = saltLinesToKeep(
    recipe.ingredients.map((l) => ({ raw: l.raw, item: parseIngredientLine(l.raw).item, fdcId: l.fdcId, group: l.group })),
    recipe.steps ?? [],
    recipe.title,
  );
  for (const [i, line] of recipe.ingredients.entries()) {
    const r = normalizeIngredient(line, { course: recipe.course, foodById, keepSalt: keepSalt.has(i), lowFodmap });
    changes.push(...r.changes);
    const { extra, drop, step, ...value } = r.value;
    let fat = false;
    if (r.changes.length) {
      const p = parseIngredientLine(line.raw);
      const why = forbiddenReason(p.item, line.fdcId != null ? foodById?.get(line.fdcId) : undefined, p.note, { lowFodmap });
      const kind = why ? kindOf(why) : null;
      if (kind && !drop) swappedKinds.add(kind);
      if (kind === 'sweetener' && DUSTING.test(fold(line.raw))) swappedKinds.add('dusting');
      fat = !drop && (kind === 'butter' || kind === 'coconut oil') && value.fdcId === HOUSE_FOODS.extraVirginOliveOil;
      const word = drop && kind === 'alcohol' ? ALCOHOL.exec(fold(p.item))?.[1] : null;
      if (word) droppedWords.push(word);
    }
    if (drop) continue;
    if (step && !newSteps.includes(step)) newSteps.push(step);
    if (fat) swappedFat.add(value);
    ings.push(value);
    for (const e of extra ?? []) {
      ings.push({ ...e, group: line.group, cooking: line.cooking });
      changes.push(`added "${e.raw}"`);
    }
  }

  // A butter or coconut oil swapped onto olive oil joins the group's own olive-oil line with the
  // same note, so the list names olive oil once ("for greasing the tin" stays its own line). Lines
  // scored differently (eaten share, cooking, exclusion, proxy) stay apart.
  const noteOf = (l: NormalizableLine) => fold(parseIngredientLine(l.raw).note).trim();
  const scoredAlike = (a: NormalizableLine, b: NormalizableLine) =>
    (a.eatenFraction ?? null) === (b.eatenFraction ?? null) && (a.cooking ?? null) === (b.cooking ?? null) && !!a.exclude === !!b.exclude && !!a.proxyOk === !!b.proxyOk;
  for (const fatLine of swappedFat) {
    const into = ings.find(
      (l) => l !== fatLine && !swappedFat.has(l) && l.group === fatLine.group && /\bolive oil\b/i.test(l.raw) && noteOf(l) === noteOf(fatLine) && scoredAlike(l, fatLine),
    );
    if (!into || fatLine.grams == null) continue;
    const ip = parseIngredientLine(into.raw);
    const intoG = lineGrams(ip, 0.91) ?? into.grams ?? null;
    if (intoG == null) continue;
    const o = oliveOilAmount(intoG + fatLine.grams);
    const raw = lineText(o.amount, ip.item, ip.note);
    ings = ings.filter((l) => l !== fatLine).map((l) => (l === into ? { ...into, raw, grams: o.grams } : l));
    changes.push(`"${fatLine.raw}" merged into "${into.raw}" → "${raw}"`);
  }

  // Main-course pasta/grain portion: servings × 80 g dry.
  if (course === 'main' && !PORTION_EXEMPT_TITLE.test(recipe.title ?? '')) {
    const parsed = ings.map((l) => {
      const p = parseIngredientLine(l.raw);
      return { raw: l.raw, item: p.item, unit: p.unit, note: p.note, grams: estimateMetric(p).grams ?? (classifyUnit(p.unitId ?? p.unit) === 'mass' ? l.grams : null), excludeFromNutrition: l.exclude };
    });
    const grain = portionGrainLine(parsed, servings);
    const want = servings * MAIN_GRAMS_PER_SERVING;
    const dry = ings.map((l, i) => (l.exclude ? null : dryWeight(parsed[i].grams ?? l.grams, l.fdcId != null ? foodById?.get(l.fdcId) : undefined)));
    if (grain) dry[grain.index] ??= grain.ing.grams ?? null;
    if (grain && grainIsBase(recipe.title, grain.index, dry, `${ings[grain.index].group ?? ''} ${parsed[grain.index].note ?? ''}`) && Math.abs(grain.ing.grams! - want) > PORTION_TOLERANCE_G) {
      const old = ings[grain.index];
      const p = parseIngredientLine(old.raw);
      const raw = lineText(`${want} g`, p.item, p.note);
      ings[grain.index] = { ...old, raw, grams: want };
      changes.push(`"${old.raw}" → "${raw}" (${MAIN_GRAMS_PER_SERVING} g dry per serving × ${servings})`);
    }
  }

  let steps = [...(recipe.steps ?? [])];
  if (course === 'drink') ({ ings, steps } = normalizeDrink(ings, steps, changes));

  // Method steps follow the ingredient swaps.
  const kinds = swappedKinds;
  const stepSwaps = STEP_SWAPS.filter(([, , , kind]) => kinds.has(kind));
  steps = steps.map((s) => {
    let out = s;
    for (const [re, to, allowed] of stepSwaps) {
      out = out.replace(re, (m, ...rest) => {
        const offset = rest[rest.length - 2] as number;
        const window = fold(out.slice(Math.max(0, offset - 20), offset + m.length + 12));
        const a = new RegExp(allowed.source, allowed.flags.replace('g', ''));
        if (a.test(window)) return m;
        const text = typeof to === 'function' ? to(m, ...(rest.slice(0, -2) as (string | undefined)[])) : to;
        return /^[A-Z]/.test(m) ? text[0].toUpperCase() + text.slice(1) : text;
      });
    }
    // A swap onto a food the method already names ("the oil and the butter" → olive oil twice).
    out = out.replace(/\b(the )?(extra virgin )?olive oil,? (?:and|with|or|plus) (?:the )?(?:extra virgin )?olive oil\b/gi, (m, the) => `${the ?? ''}olive oil`);
    if (out !== s) changes.push(`method: "${s.slice(0, 60)}${s.length > 60 ? '…' : ''}" follows the swap`);
    return out;
  });
  // An alcohol dropped from a drink leaves the method too: its sentences are removed.
  if (droppedWords.length) {
    const named = new RegExp(`\\b(${droppedWords.join('|')})\\b`, 'i');
    steps = steps
      .map((s) => {
        const kept = s.split(/(?<=[.!?])\s+/).filter((sentence) => !named.test(fold(sentence))).join(' ');
        if (kept !== s) changes.push(`method: removed the ${droppedWords.join('/')} from "${s.slice(0, 60)}${s.length > 60 ? '…' : ''}"`);
        return kept;
      })
      .filter((s) => s.trim());
  }
  // No step seasons with salt: salt leaves its lists, salted water is water, a salting-only step
  // goes; the sentences where salt does a job stay as written.
  const saltFree = saltFreeMethod(steps, recipe.title);
  steps.forEach((s, i) => {
    const out = saltFree[i];
    if (out !== s) changes.push(out ? `method: "${s.slice(0, 60)}${s.length > 60 ? '…' : ''}" without the salt` : `method: removed "${s.slice(0, 60)}${s.length > 60 ? '…' : ''}" (salting only)`);
  });
  steps = saltFree.filter((s) => s.trim());
  const added = newSteps.filter((st) => !steps.some((s) => s.startsWith(st.slice(0, 30))));
  steps.unshift(...added);
  for (const st of added) changes.push(`method: added "${st.slice(0, 60)}…"`);

  return { value: { ...recipe, ingredients: ings, steps, tips: recipe.tips }, changes };
}

/** Strained infusers: whole spices, sprigs and slices that flavour the drink and are left behind. */
const INFUSER = /\b(cinnamon sticks?|star anise|whole cloves|cloves|cardamom pods?|sprigs?|ginger slices|slices? (of )?(fresh )?ginger|bay leaves|vanilla (pods?|beans?)|peppercorns|lemongrass( stalks?)?)\b/;

function normalizeDrink(ings: NormalizableLine[], steps: string[], changes: string[]): { ings: NormalizableLine[]; steps: string[] } {
  const strained = steps.some((s) => /\b(strain|sieve|remove the|discard|fish out)\b/i.test(s));
  let out = ings.map((l) => {
    const p = parseIngredientLine(l.raw);
    if (isWaterLike(p.item)) {
      const ml = estimateMetric(p).milliliters;
      const g = estimateMetric(p).grams ?? (ml != null ? ml : /\bcubes?\b/i.test(p.item) && p.quantity != null ? p.quantity * 25 : l.grams ?? null);
      if (l.exclude || l.fdcId !== HOUSE_FOODS.water) {
        changes.push(`"${l.raw}": water/ice counted (matched to plain water)`);
        return { ...l, exclude: false, fdcId: HOUSE_FOODS.water, grams: g != null ? roundG(g) : l.grams, cooking: 'raw' };
      }
      return l;
    }
    if (strained && !l.exclude && INFUSER.test(fold(p.item))) {
      changes.push(`"${l.raw}": strained infuser excluded from nutrition`);
      return { ...l, exclude: true };
    }
    return l;
  });

  // Steeped tea/coffee + its water → the brewed record.
  const steepIdx = out.findIndex((l) => !l.exclude && STEEP_SOLID.test(fold(parseIngredientLine(l.raw).item)));
  if (steepIdx >= 0) {
    const steep = out[steepIdx];
    const sp = parseIngredientLine(steep.raw);
    const st = fold(sp.item);
    const coffee = /\bcoffee|espresso\b/.test(st);
    const green = /\b(green|sencha|matcha)\b/.test(st);
    const herbal = /\b(rooibos|chamomile|hibiscus|herbal|mint|fruit)\b/.test(st);
    const waters = out
      .map((l, i) => ({ l, i, p: parseIngredientLine(l.raw) }))
      .filter(({ p }) => isWaterLike(p.item) && !/\bice\b/i.test(p.item) && !/\bsoda|sparkling\b/i.test(p.item));
    const w = waters.sort((a, b) => (estimateMetric(b.p).milliliters ?? 0) - (estimateMetric(a.p).milliliters ?? 0))[0];
    if (w) {
      const ml = estimateMetric(w.p).milliliters ?? w.l.grams ?? null;
      const kind = coffee ? 'coffee' : green ? 'green tea' : herbal ? `${sp.item.replace(/\s*(tea ?bags?|leaves|leaf|loose[- ]leaf)\b/gi, '').trim() || 'herbal'} tea` : 'black tea';
      const fdcId = coffee ? HOUSE_FOODS.coffee : green ? HOUSE_FOODS.greenTea : herbal ? HOUSE_FOODS.herbalTea : HOUSE_FOODS.blackTea;
      const from = lineText(sp.quantity != null ? `${qty(sp.quantity)}${sp.unit ? ` ${sp.unit}` : ''}` : null, sp.item, null);
      const raw = `${w.p.quantity != null ? `${qty(w.p.quantity)}${w.p.unit ? ` ${w.p.unit}` : ''} ` : ''}${kind}, brewed from ${from}`;
      const brewed: NormalizableLine = { ...w.l, raw, fdcId, grams: ml != null ? roundG(ml) : w.l.grams, exclude: false, cooking: 'raw', proxyOk: undefined };
      changes.push(`"${steep.raw}" + "${w.l.raw}" → "${raw}"`);
      out = out.map((l, i) => (i === w.i ? brewed : l)).filter((_, i) => i !== steepIdx);
    } else {
      changes.push(`"${steep.raw}": steeped solid excluded (no water line to brew it with)`);
      out = out.map((l, i) => (i === steepIdx ? { ...l, exclude: true } : l));
    }
  }
  return { ings: out, steps };
}
