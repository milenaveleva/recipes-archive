/**
 * Estimate a food's NOVA processing group from its name + category.
 *
 * NOVA (Monteiro 2019) sorts foods by the nature, extent and purpose of processing:
 *   1 — unprocessed / minimally processed (raw, dried, frozen, pasteurised, plain-fermented,
 *       canned with nothing added)
 *   2 — processed culinary ingredients (oils, butter, sugar, honey, salt, vinegar, starches)
 *   3 — processed foods (NOVA-1 foods preserved or made with NOVA-2 ingredients: cheese,
 *       bread, salted nuts, canned/brined/pickled/cured/smoked foods, fermented condiments)
 *   4 — ultra-processed (formulations carrying a substance of no or rare culinary use —
 *       protein isolates, gluten, hydrolysed protein, maltodextrin, glucose syrup — or a
 *       cosmetic additive: flavours, enhancers, colours, emulsifiers, thickeners, sweeteners)
 *
 * The food database merges USDA, national tables and custom records (5,800+ foods), whose
 * names rarely carry the ingredient list NOVA's test reads. Every food a recipe uses is
 * therefore classified by hand in src/data/food-nova-overrides.json (override wins, with
 * a reason; src/core/novaCoverage.test.ts enforces full coverage). These rules estimate the
 * group of every other food — a candidate for a future match — from name markers, each
 * product-type rule following the group the hand review gave that product type (most from
 * the label majority in scripts/nova-label-survey/survey.mjs). A food stays at the LOWER group
 * unless a marker promotes it. NOVA assignment has modest inter-rater agreement (Braesco
 * 2022), so every value is an estimate.
 */

// NOVA 4 — ultra-processed markers, checked first so an "imitation cheese" or a "meatless
// sausage" is ultra-processed, not merely processed. "instant" is not read after "non"
// ("non instant coffee"), and plain instant coffee (100 % soluble coffee) is exempt below.
// Carbonated/soft drinks are pruned by name already, so no bare "soda" marker (it would
// mis-fire on "soda bread" and "baking soda"). `confectionery|confections?` is bounded so it
// can't reach "confectioners' " (icing) sugar, a NOVA-2 ingredient. Chocolate has its own rule.
const RE_NOVA4 =
  /\b(imitat\w*|plant[- ]based|vegan|dairy[- ]free|non[- ]dairy|analog(?:ue)?s?|meatless|substitutes?|alternatives?|(?<!\bnon[- ])instant|hydrolyzed|hydrolysed|textured (?:vegetable|soy|soya) protein|infant formula|soft drink|energy drink|sports drink|margarine|shortening|(?<!\b(?:no|un|not)[- ]?)flavou?red|candies|candy|confectionery|confections?|ketchup|catsup)\b/i;

// Substances of no or rare culinary use (Monteiro 2019): protein isolates and concentrates,
// textured (fibrous) soy protein, vital wheat gluten, whey protein, protein powders, collagen
// peptides, lecithin, seed gums.
const RE_NOVA4_SUBSTANCE =
  /\bprotein (?:isolate|concentrate|powder)|\b(?:soy|soya|pea|whey|milk|rice|wheat) protein\b|^soy protein\b|\bvital wheat gluten\b|^gluten\b(?![- ]free)|\bseitan\b|\bcollagen peptides?\b|\blecithin\b|^gums?\b|\bxanthan\b/i;

// Ultra-processed product types (Monteiro 2016, 2019 examples, and the label majority the
// hand review found): distilled spirits; packaged and commercial breads, buns, rolls,
// tortillas, pita and breadcrumbs; biscuits, cookies, cakes and industrial pastry; instant
// stock (cubes, powders, bouillon) and ready-to-serve broth; formulated sauces, pastes and
// condiments; jams; flavoured or sweetened pickles; cream and cottage cheese, buttermilk and
// ricotta, whose retail labels carry thickeners; reduced-fat cheddar, whose labels carry colour or milk protein;
// mayonnaise and dressings; plant-based yogurts; sweeteners.
const RE_NOVA4_PRODUCT = new RegExp(
  [
    String.raw`^alcoholic beverages?, distilled\b`,
    String.raw`\b(?:gin|rum|vodka|whisk(?:e)?y|brandy|cognac|grappa|tequila|mezcal|schnapps|liqueurs?)\b|\bspirits?\b(?!\s+vinegar)`,
    String.raw`\bbread\b.*\bcommercially prepared\b`,
    String.raw`\b(?:prepacked|packaged|industrially (?:made|produced))\b.*\b(?:bread|rolls?|buns?)\b|\b(?:rolls?|buns?)\b.*\b(?:prepacked|packaged|industrially (?:made|produced))\b`,
    String.raw`\b(?:hamburger|hot ?dog|burger)\b.*\b(?:rolls?|buns?)\b|\bbagels?\b|\benglish muffins?\b|\bcroissants?\b|\bbrioche\b`,
    String.raw`\bbiscuits?\b(?!.*\bdough\b)|\bcookies?\b|\bcrackers?, graham\b|\bgraham crackers?\b|\brice crackers?\b|\brice cracker\b|(?<!\bbanana\b.*)\blady ?fingers?\b|\bsavoiardi\b|\bgingersnaps?\b|\brusks?\b|\bzwieback\b|(?<!\b(?:rice|fish|potato|oat|crab|corn|soy|bean|tofu|pan|griddle|gluten)\s)\bcakes?\b(?!\s+flour)|\bmuffins?\b|\bdoughnuts?\b|\bwafers?\b|\bcroutons?\b|\bbread ?crumbs?\b|\bpanko\b|\btortillas?\b(?!\s+chips)(?!.*\b(?:hopi|navajo|home[- ]?made)\b)|\bpita\b|\bwon ?ton\b|\begg roll wrappers?\b|\bpotato ?flakes?\b|\bbanana chips?\b`,
    String.raw`\bflour, gluten[- ]free\b|\bgluten[- ]free\b.*\b(?:bread|buns?|rolls?|flour blend|flour mix|all[- ]purpose)\b|^bread, gluten-free`,
    String.raw`\bpuff pastry\b|\bpastry, (?:puff|shortcrust|short)\b|\bshortcrust\b|\bpie crust\b|\bfil+o\b|\bphyllo\b|\bice cream cones?\b`,
    String.raw`\b(?:stock|broth|bouillon)\b.*\b(?:cubes?|powder|granules|granulated|dehydrated|concentrate|base)\b|\bbouillon\b|\b(?:cubes?|powder|granulated)\b.*\b(?:stock|broth)\b|\bbroth\b.*\bready[- ]to[- ]serve\b|\bmeat extract\b|\byeast extract\b`,
    String.raw`\bmayonnaise\b(?!.*\bhome[- ]?made\b)|\bsalad dressing\b|\bdressing, \b|\bhoisin\b|\boyster sauce\b|\bsauce, oyster\b|\bteriyaki\b|\bworcestershire\b|\bbarbecue sauce\b|\bsauce, barbecue\b|\bsriracha\b|\brelish\b|\bsauce, salsa\b|\bhot sauce\b|\bsauce, (?:ready-to-serve, )?pepper or hot\b|^(?:tomato|pasta) sauce\b|^sauce, tomato\b|^tomato products, canned, sauce\b|\bcurry sauce\b|\bblack bean sauce\b|\bsweet soy\b|\bteri shoyu\b|\bkecap\b|\bclam and tomato\b|\bgochujang\b|\bdoubanjiang\b|\bchil(?:l)?i bean paste\b|\bsambal\b|\bhorseradish, prepared\b|\bprepared horseradish\b|\bmentsuyu\b|\bfurikake\b|\bhondashi\b`,
    String.raw`\bjams?\b|\bpreserves\b|\bjelly\b|\bjellies\b|\bmarmalade\b|\bdill pickles?\b|\bpickles, cucumber, dill\b|\bpickles?, sweet\b|\bgherkins?\b.*\b(?:pickled|vinegar)\b|(?<!\bgrapes?\b.*)\bcornichons?\b|\bpickled ginger\b|\bginger, pickled\b|\bgari\b(?!.*\bflour\b)`,
    String.raw`\bcheese, cream\b|\bcream cheese\b|\bcheese, cottage\b|\bcottage cheese\b|\bprocessed cheese\b|\bcheese spread\b|\bcheese food\b|^buttermilk\b|^milk, buttermilk\b|^(?:cheese, )?ricotta\b|\bcheddar, reduced fat\b`,
    String.raw`\b(?:soy|soya|coconut|almond|oat|cashew|plant)[- ]?(?:milk[- ]?)?(?:based )?(?:yogh?urts?|yogourt)\b|\byogh?urt, (?:soy|coconut|almond|oat|cashew)\b|\byogourt \(yogurt\), soy\b|\bsoy dessert\b`,
    String.raw`\bcream topping\b|\bpressurized\b|^sweetener, (?!syrup)|\b(stevia|sucralose|aspartame|saccharin|acesulfame)\b`,
    String.raw`^butter\b.*\b(?:light|reduced[- ]fat|low[- ]fat|half[- ]fat|spreadable)\b|\bcream style\b|\bwasabi\b(?!.*\b(?:root|raw|rhizome|leaves|fresh|powder)\b)|\bflour mix\b.*\bgluten[- ]free\b|^soy\s*"?cream\b|\b(?:soy|oat) cream\b|\bsweet chil+i\b|\bglaze\b|\bumami seasoning\b|\bcreatine\b|\bkelp noodles\b|\blumpfish roe\b`,
    String.raw`\bmarzipan\b|\balmond paste\b|\bnuts, almond paste\b|\bcurry roux\b|\btaco seasoning\b|\bseasoning mix\b|\bseasoning, salt-based\b|\bseasoned salt\b|\bliquid smoke\b`,
  ].join('|'),
  'i',
);
const RE_FLAVOURED_YOGURT = /\byogh?urt\b.*\b(strawberr\w*|vanilla|fruit|blueberr\w*|raspberr\w*|peach|cherry|lemon|coffee|chocolate)\b/i;

// Nut & seed butters/pastes are graded by what is added to the ground nut — grinding is a
// NOVA-1 process (Monteiro 2019), so a plain paste stays with the nut:
//   - sweetened, honey, hydrogenated / added-oil, omega-3 or reduced-fat reformulations → 4
//     (a "no added sugar" or "unsweetened" statement is not a sugar marker);
//   - salted, reduced-sodium, or a retail butter with no stated recipe (which conventionally
//     carries salt) → 3;
//   - tahini / sesame paste, or a butter stated plain, unsalted, without (added) salt,
//     stone-ground, natural or 100 % pure → 1.
// RE_NUT_BUTTER does NOT touch dairy "Butter, …" (no nut/seed word in front), the
// cocoa/nutmeg/ucuhuba "… butter" oils (no standalone "nut" token), "Fruit butters, …",
// or "butternut" squash (one word, no " butter" suffix).
const RE_NUT_BUTTER =
  /\b(?:peanut|almond|cashew|hazelnut|walnut|pecan|macadamia|pistachio|sunflower|sesame|nut|seed)\s+(?:butter|paste)\b|\btahini\b/i;
const RE_NUT_BUTTER_UPF =
  /\b(?<!\b(?:no|without|not)\s+(?:added\s+)?)(?:sweetened|honey|sugar|hydrogenated|omega-3|reduced fat|chocolate|spread)\b|\bwith added (?!salt\b)/i;
const RE_NUT_BUTTER_SALTED = /\bwith salt\b|(?<!\bun)\bsalted\b|(?<!\b(?:no|without)\s)\bsalt added\b|\breduced sodium\b/i;
const RE_NUT_BUTTER_PLAIN =
  /\b(tahini|sesame butter, paste|without (?:added )?salt(?: added)?|unsalted|no (?:added )?salt|no salt added|no added sugar or salt|plain|stone ground|natural|100 ?% pure|pure)\b/i;

// Plant drinks are formulated milk substitutes in retail: 71–98 % of plain oat, soy and
// almond drink labels carry gums, emulsifiers or flavourings (scripts/nova-label-survey/survey.mjs;
// Drewnowski 2021 found the same for the US market). A drink whose recipe is known (the
// house unsweetened, unfortified drinks) is classified by its ingredients in the overrides.
// Coffee drinks made with a plant drink carry the drink and read the same way.
const RE_PLANT_DRINK = /\b(?:oat|soy|soya|almond|rice|cashew|hazelnut|hemp|spelt|macadamia|coconut|plant)[- ]?(?:nut )?(?:based )?(?:drink|beverage)s?\b|\bplant-based beverage\b|\b(?:oat|almond|rice|cashew|hazelnut|hemp) milk\b|\bsoy(?:a)?(?: ?bean)? milk\b|\bsoymilk\b|^soy, milk\b|^milk, (?:oat|soy|almond|rice|cashew|hazelnut|hemp|macadamia)\b/i;

// Canned coconut milk: 75 % of plain labels carry guar gum or another thickener.
const RE_COCONUT_MILK_CANNED = /\bcoconut,? milk\b.*\bcanned\b|\bmilk, coconut, canned\b/i;

// NOVA 1 forms a later marker would misread: plain yoghurt, kefir and quark (non-alcoholic
// fermentation keeps a food in group 1, Monteiro 2016); 100 % or unsweetened juice and
// foods canned without salt (pasteurising and placing in containers are NOVA-1 processes,
// Monteiro 2019); fruit canned in its own juice or water; plain instant coffee (soluble
// coffee only).
const RE_NOVA1_FORM =
  /\byogh?urt\b.*\b(?:plain|natural|unsweetened)\b|^(?:milk )?kefir\b|\bquark\b(?!.*\b(?:bar|dessert|flavou?red|sweetened)\b)|\bjuice\b.*(?:\b100 ?%|\b(?:unsweetened|without added|not from concentrate)\b)|^[^,]*juice, raw\b|\bmatzo\b|^flour\b(?!, (?:arrowroot|tapioca|potato starch|cassava starch))(?!.*\bbread ?crumbs?\b)|^yeast, flakes\b|\bnutritional yeast\b|^coconut butter\b|^spices,|\bapplesauce\b.*\bunsweetened\b|(?<!\bsauce\b.*)\b(?:canned|bottled)\b.*\b(?:without salt|without added salt|no salt added)\b/i;
const RE_FRUIT_PACK = /\b(?:juice|water) pack\b|\bcanned in (?:its own |natural )?(?:juice|water)\b|\bin (?:natural )?juice\b/i;
const RE_INSTANT_COFFEE = /^beverages, coffee, instant, (?:regular|decaffeinated), powder$|^(?:instant coffee|coffee, instant)(?:, (?:powder|regular|decaffeinated))*$/i;

// NOVA 3 — processed-food markers: preservation/transformation that turns a whole food into
// a durable processed one. Word-bounded to avoid sub-word hits ("bread" must not fire on
// "breadfruit"; "ham" must not fire on "graham"; "sauce" stays off "applesauce"). Table
// olives are always cured/brined; nuts and seeds roasted in oil or "with salt (added)"
// carry a NOVA-2 ingredient; sardines and anchovies are processed only when canned,
// salted or in oil (a raw sardine is NOVA 1). "fermented" and a bare "paste" are not
// markers: plain fermentation and grinding are NOVA-1 processes.
const RE_NOVA3_FORM = /^olives?\b|\boil roasted\b|\bwith salt(?: added)?\b|\bwith added salt\b|\bmustard\b.*\bpaste\b|\b(?:shrimp|toon|red pepper|red yeast rice|rice and soybean|chil(?:l)?i) paste\b|^bean paste$|\bfermented black beans?\b|\bwith (?:rice koji and )?salt\b|\byuzu kosho\b|\btapenade\b|\bkombucha\b|^tea fermented\b|(?<!\b(?:no|without)\s)\bsalt added\b|\b(?:sardines?|pilchards?|anchov\w*)\b.*\b(?:canned|in oil|salted|in brine|in tomato)\b/i;
const RE_NOVA3 =
  /\b(cheese|mozzarella|parmesan|parmigiano|pecorino|feta|halloumi|haloumi|brie|camembert|emmental|gruy[eè]re|gorgonzola|mascarpone|paneer|burrata|tofu|aburaage|miso|doenjang|kimchi|sauerkraut|pickle[sd]?|canned|cured|smoked|salted|corned|brined|in brine|sausages?|bacon|hams?|salami|pastrami|prosciutto|jerky|lox|bread|naan|crackers?|crispbread|pretzels?|bretzel|sauces?|curry paste|tomato paste|pesto|hummus|houmous|dijon|prepared mustard|mustard, (?:prepared|smooth|wholegrain|yellow|dijon)|fish sauce|soy sauce|tamari|shoyu|in syrup|in oil|marinated|chil(?:l)?i oil|fish cakes?|kamaboko|satsuma-age|tsukudani|katsuobushi|bonito flakes|caviar|roe, salted|ikura|broth|stock|paste, (?:\w+ )*curry|taco shells?|dough|gnocchi|mirin|rice paper|corn flakes|aquafaba|tortilla chips|granola|fruit butters?|pomegranate molasses|candied|crystalli[sz]ed|guacamole|pico de gallo|mayonnaise)\b|^mustard$|^paste, soybean\b/i;

// Fermented alcoholic drinks (wine, beer, cider, sake) are processed foods (NOVA 3;
// distilled spirits are caught as NOVA 4 above), matched by USDA's "Alcoholic
// beverage[s], …" leading phrase rather than the bare words "wine"/"beer"/"cider" — those
// also name the raw fruit/grain ("Grapes, wine, raw"), non-alcoholic "apple cider" and
// "root beer". Vinegar (incl. "wine vinegar") is diverted to NOVA 2 first.
const RE_ALCOHOL = /^alcoholic beverages?\b|^(?:wine|beer|cider|sake)\b(?![- ]cup)/i;

// NOVA 2 — processed culinary ingredients, recognised by the "Fats and Oils" category plus
// leading-noun markers. Dairy/animal fats (butter, ghee, lard, tallow) sit in other
// categories, so they're caught by leading noun — and checked before NOVA 3 so "Butter,
// salted" reads as a culinary fat, not a "salted" food. Sugars/honey/syrup/molasses, salt
// and starch/leavening are substances used to season and cook, not foods eaten alone.
const RE_NOVA2_DESC =
  /^(sugars?|honey|syrups?|maple syrup|molasses|salt|sea salt|table salt|common salt|cornstarch|starch|potato starch|tapioca starch|arrowroot|baking soda|baking powder|cream of tartar|leavening|yeast|butter|ghee|lard|tallow|suet|gelatine?|agar)\b/i;
// Culinary ingredients named under another lead noun: plant syrups filed as
// "Sweetener, syrup, …" (agave), flavouring extracts (vanilla) and maple sugar.
const RE_NOVA2_OTHER = /^sweetener, syrup\b|^vanilla extract\b|^(?:[a-z]+ )?starch\b(?!.*\bnoodles?\b)|^flour, arrowroot\b|\bmaple (?:syrup|sugar)\b|^seaweed, agar\b|^citric acid\b|^leavening agents\b/i;
const RE_VINEGAR = /\bvinegar\b/i;
const RE_NOVA3_CANNED_FOOD = /\b(?:sauce|pickle[sd]?|cured|smoked|brine|salt(?:ed)?)\b(?<!\b(?:no|without|unsalted|w\/o)\s\w*)/i;
// Pickles, sauces and condiments made with vinegar are NOVA-3 foods, not the vinegar itself.
const RE_VINEGAR_FOOD = /\b(?:pickled?|sumiso|gomazu|in (?:sweet )?vinegar)\b/i;

/** Leading noun of a description (the food group token before the first comma). */
function leadNoun(desc) {
  return (desc || '').split(/[,(]/)[0].trim();
}

/**
 * Estimate the NOVA group (1–4) for a compact food record ({ description, category }).
 * Pure and deterministic; callers layer the reviewed fdcId overrides on top.
 */
export function classifyNova(food) {
  const desc = food?.description || '';
  const category = food?.category || '';
  const lead = leadNoun(desc);

  if (RE_INSTANT_COFFEE.test(desc)) return 1;

  // Ultra-processed markers win over everything (an imitation/instant form of an
  // otherwise-whole food is still ultra-processed). Nut/seed butters are graded here,
  // before the NOVA-2 "butter" leading-noun rule below could read them as dairy fat.
  if (RE_NOVA4.test(desc)) return 4;
  if (RE_NUT_BUTTER.test(desc)) {
    if (RE_NUT_BUTTER_UPF.test(desc)) return 4;
    return !RE_NUT_BUTTER_SALTED.test(desc) && RE_NUT_BUTTER_PLAIN.test(desc) ? 1 : 3;
  }
  if (RE_NOVA4_SUBSTANCE.test(desc)) return 4;
  if (RE_NOVA4_PRODUCT.test(desc) || RE_FLAVOURED_YOGURT.test(desc)) return 4;
  if (RE_PLANT_DRINK.test(desc) && !/\bglutinous\b/i.test(desc)) return 4;
  if (RE_COCONUT_MILK_CANNED.test(desc)) return 4;
  // Chocolate: a SWEETENED chocolate is a NOVA-4 confection (88 % of plain 70–85 % dark
  // chocolate labels carry lecithin or vanillin); UNSWEETENED baking chocolate is cocoa
  // mass only, which stays low like cocoa powder.
  if (/\bchocolate\b/i.test(desc) && !/\bunsweetened\b/i.test(desc)) return 4;

  // Minimally processed forms the NOVA-3 markers below would misread. A canned fruit,
  // vegetable or nut with at most 50 mg/100 g sodium carries no added salt: canning alone
  // is a NOVA-1 process (Monteiro 2019).
  if (RE_NOVA1_FORM.test(desc)) return 1;
  const sodium = food?.n?.sodium_mg;
  if (/\bcanned\b/i.test(desc) && !RE_NOVA3_CANNED_FOOD.test(desc) && /^(?:Vegetables|Fruits|Nut and Seed)/.test(category) && Number.isFinite(sodium) && sodium <= 50 && !/\b(?:syrup|sweetened|in oil)\b/i.test(desc)) return 1;
  if (RE_FRUIT_PACK.test(desc) && /^Fruits/.test(category)) return 1;

  // Culinary ingredients: the Fats and Oils category (a fat-based food such as a plant
  // cheese is caught above), sugar/salt/butter-type leading nouns, and vinegar — unless
  // the vinegar names a pickle or condiment made with it.
  if (category === 'Fats and Oils' && !RE_NOVA3.test(desc)) return 2;
  if (RE_NOVA2_DESC.test(lead)) return 2;
  if (RE_NOVA2_OTHER.test(desc)) return 2;
  if (RE_VINEGAR.test(desc) && !RE_VINEGAR_FOOD.test(desc)) return 2;

  // Processed foods: alcoholic drinks, then preservation/transformation markers.
  if (RE_ALCOHOL.test(desc)) return 3;
  if (RE_VINEGAR_FOOD.test(desc)) return 3;
  if (RE_NOVA3.test(desc) || RE_NOVA3_FORM.test(desc)) return 3;
  // Lacto-fermented vegetables are fermented in a salt brine (sauerkraut, kimchi, sour
  // pickles): processed, unless the record says no salt or brine was used.
  if (/^Vegetables/.test(category) && /\bfermented\b/i.test(desc) && !/\b(?:w\/o|without|no) (?:brine|salt)\b/i.test(desc)) return 3;

  // Everything else is a generic whole / minimally processed food.
  return 1;
}
