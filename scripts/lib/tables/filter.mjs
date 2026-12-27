/**
 * The plain-ingredient filter for the combined food database: decides, for every TableFood from
 * every table, whether it is an ingredient a home cook buys and adds to a recipe. `filterFood`
 * returns `{ keep, rule }`, `rule` naming the first rule that decided (for the report and for
 * review).
 *
 * Order: a salted food (its English or native name says salt was added: "salted", "with salt",
 * "with salt added", "salt added", "added salt", "w/ salt", "with … and salt", a trailing ", salt"
 * component, or the native salé, suolattu, gesalzen, saltet, saltad, salgado, salato; a
 * salt-pickled or salt-pressed vegetable or fruit (umeboshi), a food pickled in salt brine, and a
 * kippered fish; never a name that says "unsalted", "without salt", "no salt added", "low salt",
 * "low sodium" or "desalted", never salt itself, never smoked fish or gravlax, and never a food
 * that is merely salty such as soy sauce, miso, cheese, capers or olives in brine) is dropped
 * first, whatever a hand decision says, since the recipes use unsalted foods only; then a
 * hand decision in
 * filter-overrides/<table>.json ("<source>:<code>" → { keep, reason }) wins; then the data rules and the land-animal meat categories; then the keep-list of named
 * ingredients (leavening, pectin, plain sweeteners, mayonnaise, whole-wheat buns, plain protein
 * powder, collagen and gelatine), which no later rule may remove; then the remaining drop rules
 * (dish and category first), first match wins; a food no rule drops is kept.
 *
 * Drop rules:
 *   - data: no energy, or none of protein, fat and carbohydrate, or every core value zero (a
 *     food missing only some macronutrients stays; the merge fills them from other tables)
 *   - dish: the table marks it as a recipe or composite dish
 *   - category: fast food, restaurant food, meals and side dishes, baby food, breakfast cereals,
 *     snacks, and every land-animal meat category (beef, pork, poultry, lamb, veal, game, sausages
 *     and luncheon meats)
 *   - meat / offal: a land-animal meat, offal, blood or insect named anywhere in the name
 *   - cooked: a cooked state (cooked, boiled, fried, sautéed, grilled, steamed, stewed, braised,
 *     poached, simmered, broiled, microwaved, stir-fried, baked dishes); raw, dried, canned,
 *     frozen, smoked, roasted and toasted products stay
 *   - supplement: dietary supplements, infant formula, meal replacements, enteral and sports
 *     nutrition products
 *   - alcohol: cocktails, liqueurs and alcoholic mixes (wine, sake, mirin, beer and plain
 *     spirits stay)
 *   - milk: cow's (and other animal) milk and buttermilk; plant milks stay
 *   - processed: brand-name products (USDA's all-caps brand marker and brand list, and USDA's
 *     reviewed drop list in scripts/usda-curation-drop.json), sweetened, flavoured, fortified, enriched, instant,
 *     imitation, substitute, carbonated, nectar, breaded or battered, drink mixes, margarine and
 *     shortening, processed potato products, frog legs, lemonade, meatless analogues, macaroni and
 *     cheese, restaurant and cafe/bakery products
 *   - drink: soft drinks, milk teas, coffee drinks, smoothies and other ready drinks (juices, plant
 *     drinks, tea, coffee, wine and water stay)
 *   - dish (by name): soups, pizzas, sandwiches, burgers, salads, dressings, stews, filled and
 *     stuffed foods
 *   - dessert: sweets and baked products (candies, puddings, syrups, frostings, ice cream and
 *     frozen desserts, gelatin desserts, chewing gum, pie fillings, jams and jellies, cakes,
 *     cookies, biscuits, pastries, doughnuts, muffins, pancakes, waffles, pies)
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { isBranded, EXCLUDE_IDS, KEEP_IDS, CURATION_DROP_IDS } from '../../usda-brands.mjs';

// Hand decisions: filter-overrides/<table>.json per table, then filter-overrides/breadth-*.json (the
// owner's cut to common breads, cheeses and fish), which load last and win over a table file's keep;
// "<source>:<code>" → { keep, reason }.
const OVERRIDES_DIR = new URL('./filter-overrides/', import.meta.url);
const OVERRIDES = Object.assign(
  {},
  ...(existsSync(OVERRIDES_DIR) ? readdirSync(OVERRIDES_DIR).filter((f) => f.endsWith('.json')).sort((a, b) => a.startsWith('breadth') - b.startsWith('breadth') || a.localeCompare(b)) : []).map((f) => JSON.parse(readFileSync(new URL(f, OVERRIDES_DIR), 'utf8'))),
);

// Categories for foods a table publishes without one (category-overrides.json, "<source>:<code>"
// → USDA category), so the category rules below see them too.
const CATEGORY_URL = new URL('./category-overrides.json', import.meta.url);
const CATEGORY = existsSync(CATEGORY_URL) ? JSON.parse(readFileSync(CATEGORY_URL, 'utf8')) : {};

/** The food's category, or the reviewed one for a food its table publishes without one. */
export function categoryOf(food) {
  return food.category ?? CATEGORY[`${food.source}:${food.code}`] ?? null;
}

/** Named ingredients kept whatever a later rule says (matched against the English name). */
const KEEP = [
  /^(baking (powder|soda)|leavening agents?, (baking powder|baking soda|cream of tartar|yeast)|sodium bicarbonate|bicarbonate of soda|(baker'?s |brewer'?s |dry |fresh |active dry |instant dry )?yeast\b(?!.*\b(extract|spread|dough|cake|bread|ring|sweet|with|pancakes?|dumplings?)\b))/i,
  /^pectin\b/i,
  /^(honey|sugars?|molasses|date syrup|syrups?, (maple|date)|maple syrup|treacle)(,|$| \(|, )(?!.*\b(cake|candy|apple|pea|beet|cane|stevia|substitute)\b)|^sugar,? (white|brown|raw|granulated|caster|cane|coarse|powder(ed)?|icing|cube|turbinado|demerara|muscovado|coconut)\b/i,
  /^(mayonnaise|salad dressing, mayonnaise)\b(?!.*\b(salad|sandwich|sauce)\b)/i,
  /^((bread )?rolls?|buns?|rolls for burger)\b.*\b(whole[- ]?(wheat|meal|grain)|wholemeal)\b|^(whole[- ]?(wheat|meal|grain)|wholemeal)\b.*\b(buns?|rolls?)\b(?!.*\b(fortified|sweet)\b)/i,
  /^(protein powder|collagen|gelatine?\b(?!.*\bdessert)|(whey|pea|soy|rice) protein,? (isolate|powder|concentrate))\b/i,
  /^(eggs?|hen'?s eggs?)\b(?!.*\b(enriched|fortified|cooked|boiled|fried|poached|scrambled|omelet|pickled|century|tea|dish|substitute|white, dried)\b)/i,
  /^(chocolate, (dark|baking|unsweetened|bittersweet|semi-?sweet)|dark chocolate|cocoa(, dry)?( powder)?|baking chocolate)\b(?!.*\b(drink|beverage|spread|bar|filled|with)\b)/i,
  /^(wine|sherry|port( wine)?|vermouth|marsala|madeira|sake|mirin|beer|cider|rum|brandy|cognac|vodka|gin|whisk(e)?y|tequila|alcoholic beverages?, (wine|beer|distilled|rice|sake|rum|vodka|whisk|gin|brandy))\b(?!.*\b(alcohol[- ]free|non[- ]alcoholic|low[- ]alcohol|with cola|cocktail|liqueur|cream)\b)/i,
];

const MEAT_CATEGORIES = new Set([
  'Beef Products', 'Pork Products', 'Poultry Products', 'Lamb, Veal, and Game Products', 'Sausages and Luncheon Meats',
]);
const DROP_CATEGORIES = new Set([
  'Fast Foods', 'Restaurant Foods', 'Meals, Entrees, and Side Dishes', 'Baby Foods', 'Breakfast Cereals', 'Snacks', 'Sweets',
]);

// Land-animal meat and products, offal, blood, insects, land snails. MEAT_EXCEPT spares plant,
// fish and dairy names that share a word, in either word order ("Cheese, goat", "Beans, kidney").
const MEAT = /\b(beef|veal|pork|pig|piglet|svin|lamb|mutton|goat|chicken(?![- ]of[- ]the[- ]woods)|hen|turkey|duck|goose|quail|pheasant|partridge|ptarmigan|grouse|pigeon|venison|deer|elk|moose|caribou|reindeer|bison|buffalo|rabbit|hare|horse|boar|kangaroo|ostrich|emu|whale|seal|walrus|bear|squirrel|beaver|muskrat|game meat|poultry|meat|minced meat|meatballs?|ham|bacon|prosciutto|pancetta|salami|sausages?|bratwurst|wurst|frankfurters?|hot dogs?|bologna|pepperoni|chorizo|mortadella|pastrami|corned|jerky|schnitzel|kebab|gyros|lard|tallow|suet|dripping|snails?|escargots?|gelatin(?=.*\b(pork|beef|bone)\b))\b/i;
const MEAT_EXCEPT = /\beggs?\b|^(nuts, )?coconut\b|\bcoconut (meat|milk|cream|water|flesh)\b|\b(cheese|yogh?urt|yogourt|kefir|milk|butter|curd|quark|feta|ricotta|mozzarella)\b.*\b(goat|buffalo|sheep|ewe)\b|\b(goat|buffalo|sheep|ewe)'?s?\b.*\b(cheese|yogh?urt|yogourt|kefir|milk|butter|curd|mozzarella)\b|\bbeef(steak)? tomato|\bturkey berry|\bsea ?bear|\bhamachi\b|\bpigeon ?peas?\b|\bpeas?, pigeon\b|\bhorse ?(mackerel|gram|radish|bean)\b|\bhen[- ]of[- ]the[- ]woods\b|\b(crab|coconut|nut|clam|mussel|lobster|crayfish|shrimp|prawn|fish|shellfish|scallop|oyster|snail-free|walnut|soy|vegetable|plant)[- ](meat)\b|\bmeat (analogue|substitute|alternative)\b|\bsea snails?\b|\bwhelks?\b|\bmoon snails?\b/i;
const OFFAL = /\b(liver|kidneys?|hearts?|tripe|gizzards?|tongue|brains?|sweetbreads?|giblets?|offal|lungs?|spleen|intestines?|chitterlings|blood|insects?|crickets?|grasshoppers?|locusts?|larvae?|silkworms?|mealworms?|ants? eggs)\b/i;
const OFFAL_EXCEPT = /\bartichokes?\b.*\bhearts?\b|\bpalm\b.*\bhearts?\b|\b(kidney beans?|beans?, kidney|hearts? of palm|palm hearts?|artichoke hearts?|celery hearts?|lettuce hearts?|romaine hearts?|blood oranges?|oranges?, blood|blood clams?|blood cockles?|cod liver oil|monkfish liver|ankimo)\b/i;

// Cooking words. A dried, dehydrated or freeze-dried state named after the last cooking word keeps
// the food (the owner keeps dried products: "grilled and dried" fish), a cooking word named after
// it drops it ("dried, boiled").
const COOKED = /\b(cooked|boiled|bolied|fried|deep[- ]fried|pan[- ]fried|stir[- ]fried|sa[uú]t[eé]ed|grilled|steamed|stewed|braised|poached|simmered|broiled|microwaved|baked|oven[- ]baked|roasted|toasted|scrambled|omelet(te)?|parboiled|reheated|heated|mashed|gratinated|tempura|karaage|katsu|ready[- ]to[- ]eat|with (salt|oil) added in cooking|drained solids? after cooking|prepared from recipe)\b/gi;
const DRIED = /\b(dried|dehydrated|dry(?! heat)|freeze[- ]dried|lyophili[sz]ed|sun[- ]dried|air[- ]dried|powder(ed)?|flakes|granules)\b/gi;
// Forms whose name carries a cooking word but which are bought ready as an ingredient.
const COOKED_EXCEPT = /^(?!.*\b(heated|reheated)\b).*\b(canned|tinned|in brine|in (own )?juice|smoked|baked beans|tofu, fried|fried tofu|abura-?age|atsu-?age|puffed|parboiled rice|cornflakes)\b/i;
const ROAST_OK = /\b(nuts?|seeds?|peanuts?|almonds?|cashews?|pistachios?|hazelnuts?|chestnuts?|macadamias?|pecans?|walnuts?|coffee|cocoa|sesame|soy ?beans?|soya|chickpeas?|barley|buckwheat|tea|oils?|nori|seaweed|laver|kinako|chicory|wheat germ|coconut|flaxseed|linseed|peppers?, (jar|in oil|marinated|bottled|canned)|red peppers in)\b/i;
// BLS codes X and Y are dishes the table calculates from a recipe (pasta with sauce, egg fricassee,
// mayonnaise blends); only its raw fresh pasta doughs are ingredients.
const BLS_RAW_DOUGH = /\b(pasta|spaetzle)\b.*\braw\b/i;
// A sauce sold or made as a finished dish (béchamel, hunter-style, cream sauces …); condiment
// sauces a recipe uses as an ingredient (harissa, fish sauce, curry sauce, pesto, soy, chilli) stay.
const FINISHED_SAUCE = /\bsauce\b.*\b(prepacked|homemade)\b|\b(prepacked|homemade)\b.*\bsauce\b/i;
const CONDIMENT_SAUCE = /\b(harissa|nuoc mam|fish sauce|curry sauce|pesto|tartare|yogh?urt sauce|soy|chil+i|hot sauce|worcester|tabasco|sriracha|oyster sauce|hoisin)\b/i;
const BREAD = /\b(bread|breads|rolls?|buns?|crackers?|crispbreads?|crisp ?bread|flatbread|baguette|loaf|tortillas?|pitta|pita|naan|chapati|bagels?|rusk|matzo|knäckebröd|rye ?bread|wraps?)\b/i;

const SUPPLEMENT = /\b(supplements?|infant formula|follow-on formula|toddler formula|formula, (infant|toddler)|meal replacements?|enteral|tube feed|sports (drink|nutrition)|energy (drink|bar)|protein (bar|shake|drink)|nutrition(al)? (drink|shake)|vitamins? (tablet|pill|capsule)|multivitamin)\b/i;
const ALCOHOL_DROP = /\b(cocktails?|liqueurs?|cr[eè]me de|cream liqueur|alcoholic (beverage|drink)s?, (mixed|pre-?mixed|ready)|hard (lemonade|soda)|alcopop|daiquiri|margarita|pi[nñ]a colada|mojito|eggnog|advocaat|sangria|punch|schnapps)\b/i;

// Animal milk and its plain fluid, dried and cultured forms (buttermilk, piimä, kulturmelk); cheese,
// yogurt, kefir, cream, butter and foods made with milk stay; plant milks stay.
const MILK = /^((whole|skim(med)?|semi[- ]skim(med)?|low[- ]fat|full[- ]fat|fresh|sterili[sz]ed|pasteuri[sz]ed|uht|raw|lactose[- ]free)[, ]+)*((cow|goat|sheep|ewe|buffalo|camel|mare)'?s?,? )?(fresh )?milk\b|^milk, (cow|goat|sheep|whole|skim|low|reduced|nonfat|fluid|dry|dried|powder|evaporated|condensed|human|fresh|semi)|\bbutter ?milk\b|\b(cow|goat|sheep|ewe|buffalo|camel)'?s? milk\b|\b(milk powder|powdered milk|dried milk|dry milk|evaporated milk|condensed milk|breast milk|human milk)\b|\bsour milk\b|\bpiim[aä]\b|\bkulturmelk\b|\bcultured milk\b/i;
const MILK_EXCEPT = /\b(cheese|yogh?urt|yogourt|quark|kefir|skyr|cream(?! of)|butter(?! ?milk)|bread|breads|rolls?|buns?|chocolate|curd|whey|ghee|tofu|dessert|pudding|soup|sauce|coffee|tea|dulce)\b/i;
const PLANT_MILK = /\b(oat|almond|soy|soya|rice|coconut|cashew|hemp|pea|hazelnut|spelt|quinoa|macadamia|flax|plant[- ]based)\b/i;

const PROCESSED = /(?<![a-z])sweetened\b|(?<![a-z])flavou?r(ed|s)?\b|(?<![a-z])fortified\b|(?<![a-z])enriched\b|(?<![a-z])instant\b|\bimitation\b|\bsubstitutes?\b|\bcarbonated\b|\bnectar\b|\bbreaded\b|\bbatter(ed|-dipped)?\b|\bpar[- ]fried\b|\bdrink mix|\bcocktail mix|\b(soft|energy|sports) drinks?\b|\bmargarine|^shortening|\bmeatless\b|\bfrog legs?\b|\blemonade\b|macaroni and cheese|\bfast food\b|\brestaurant\b|\bcaf[eé]\/bakery\b|\bmicrowav|ultraviolet|\boverripe\b|with added (vitamins?|minerals?|calcium|iron|vitamin [a-z]|fib(re|er)|protein|omega)|(vitamins?|calcium|iron) added|\bdiet\b|low calorie|\bspread(s|able)?\b(?!.*\b(nut|peanut|almond|cashew|hazelnut|sesame|tahini|seed)\b)|\bfat spread|\b(high[- ]fructose|fructose-glucose|glucose-fructose|glucose|corn) syrup|\b(aspartame?|sucralose|saccharin|acesulfame|cyclamate|stevia|sweeteners?)\b|\bbreakfast cereals?\b|\bmuesli\b|\bgranola\b|\bgratin\b|\bquorn\b|\bspritzer\b|\bwith cola\b|\bshandy\b|\brusks?\b|\bcornets?\b|\bcandied\b|\bglazed\b|\b(apple|banana|fruit|vegetable|kale|potato|corn|tortilla) (chips|crisps)\b|\bin (light |heavy |extra light )?syrup\b|\bsyrup pack\b|\bwith sugars?\b|\bw\/ sugar\b|\bsugared\b|\b(added|with) sugar\b|\bpopcorn\b|\bpretzels?\b|\b(prawn|shrimp|fish|rice) crackers?\b(?!.*\bplain\b)|\b(peanut|corn|cheese|rice) puffs\b|\bcheese (doodles|curls|puffs|balls)\b|\bcorn snacks?\b|\bsnacks?\b|\(average\)|\baverage of\b/i;
// Phrases that negate a PROCESSED word; removed before PROCESSED is tested.
const NEGATED = /\b(un|not |no added |non-?|no |without (added )?)(sweetened|flavou?red|fortified|enriched|sugars?)\b|\b(no|without) (added )?sugars?( added)?\b|\bfortified wines?\b/gi;
const POTATO_PRODUCT = /\bpotato(es)?\b.*\b(hash browns?|o'?brien|au gratin|scalloped|puffs?|chips?|crisps|tots?|pancakes?|salad|french fr|fries|wedges|croquettes?|mashed, (dehydrated|granules|flakes))\b|\b(french fries|potato chips|potato crisps)\b/i;
const DRINK = /\b(drinks?|beverages?|milk tea|bubble tea|latte|cappuc+ino|cortado|frapp[eé]|milkshake|smoothie( mix)?|soda pop|iced tea|squash, (diluted|concentrated)|cordial|colas?|slush|tonic( water)?|alcohol[- ]free|non[- ]alcoholic|root beer|ginger ale|cream soda|sodas?)\b|\b(tea|coffee)\b.*\bwith (milk|sugar|cream)\b/i;
const DRINK_EXCEPT = /\b(oat|almond|soy|soya|rice|coconut|cashew|hemp|pea|hazelnut|spelt|quinoa|macadamia|plant)[- ]?(based )?(drink|beverage)|(drink|beverage)s?, (plant[- ]based, )?(oat|almond|soy|soya|rice|coconut|cashew|hemp|pea)\b|^(?!.*\b(drink|beverage|spritzer)\b).*\bjuice\b|^beverages?, (tea|coffee|water|cocoa|chicory|herbal)\b(?!.*\b(with (milk|sugar|cream)|sweetened|flavou?r|instant|ready|bottled tea)\b)|\bwater, (tap|bottled|mineral|municipal|well|spring)\b/i;
const COMPOSITE = /\b(soups?(?!.*\b(broth|stock|bouillon|consomm[eé]|crackers?)\b)|(?<!to[- ])bake(?![- ]off)|torte|pizzas?(?! (dough|base, raw|flour))|sandwich(es)?(?! (bread|loaf))|burgers?(?! buns?)|(?<!\boil, [a-z]+, )salads?(?![ ,]*(greens|leaves|rocket|lettuce|onions?|cress|spinach|mix(ed)? leaves|tomato|cucumber|burnet|or cooking|oil))|sallad|salad dressing|dressing, |casserole|lasagne|lasagna|stew|curry, (?!paste|powder)|ready meal|meal kit|filled|stuffed|stuffing|with (filling|cream filling)|cr[eê]pes?|sushi|p[aâ]t[eé]\b|porridge|tzatziki|ravioli|tortellini|dumplings?|samosas?|quiche|risotto|paella|pilaf|hummus|houmous|guacamole|dips?\b|(spring|cabbage|shrimp|egg|fish|sushi|summer) rolls?(?!.*\bwrappers?\b)(?! wrappers?)|onigiri|gravy|gravies|wraps?\b(?=.*\b(filled|with)\b))\b/i;
const DESSERT_ANY = /\b(cheesecakes?|cakes?|cookies?|tarts?|fruit (jelly|paste)|biscuits?(?!,? (savou?ry|crackers?))|gingerbread|brownies|(?<!(puff|filo|phyllo|shortcrust|strudel) )pastr(y|ies)(?![ ,]*(dough|puff|filo|phyllo|shortcrust|sheets?|raw))|doughnuts?|donuts?|muffins?(?!, english|\b.*\benglish)|pancakes?|waffles|pudding|ice creams?|sorbet|sherbet|candy|candies|confectionery|lollipops?|lolly|lollies|marshmallows?|gummies|jelly beans|toffee|fudge|nougat|marzipan|pralines?|brittle|sprinkles|truffles?(?! (mushroom|fungus))|chocolate (bar|bars|candy|spread|milk drink|coated|covered)|(milk|white) chocolate|chocolate, (milk|white)|cereal bars?|granola bars?|muesli bars?|jams?|marmalades?|jell(y|ies)(?!fish)|compotes?|preserves|liquorice|licorice|pastilles?|meringues?|mousse|pies?(?! spice)|sweet buns?|flan|panna cotta|[eé]clairs?|dulce de leche|custard|halva|baklava|wagashi|daifuku|dorayaki|yokan|manju)\b/i;
const DESSERT = /^(candies|candy|confectionery|sweets|puddings?|syrups?|frostings?|icing|ice creams?|ices|frozen (novelties|desserts|yogh?urts?)|sherbet|sorbet|desserts?|gelatin desserts?|jell(y|ies)|jams?|marmalades?|preserves|chewing gum|gums?|pie fillings?|cakes?|cookies|brownies|doughnuts?|pancakes?|waffles|pies?|tarts?|croissants?|danish|toaster pastries|cheesecake|tiramisu|custard|chocolate (bar|candy|spread|milk)|nougat|marzipan|halva|fudge|toffee|caramels?|lollipops?)\b/i;
// Flavoured dairy named by its fruit or flavour ("Yoghurt, strawberry").
const FLAVOURED_DAIRY = /\b(yogh?urts?|yogourts?|quark|skyr|kefir|fromage frais|curd|cultured milk)\b(?=.*\b(strawberr|raspberr|blueberr|vanilla|peach|cherr|fruit|apricot|banana|mango|lemon|chocolate|caramel|honey|coffee|forest|berries|rhubarb|pineapple))/i;
// Cooking state written only in the native name (Taiwan).
const CJK_COOKED = /(烤|煎|炸|蒸|炒|滷|燉|微波|煮熟|水煮(?!.*罐))/;

const CORE = ['energyKcal', 'water_g', 'protein_g', 'fat_g', 'carbs_g'];

/** Last index of a global regex's match in `s`, or -1. */
function lastIndex(re, s) {
  let at = -1;
  for (const m of s.matchAll(re)) at = m.index;
  return at;
}

/** The cooking word that makes this food a cooked form, or null. */
function cookedWord(name) {
  const words = [...name.matchAll(COOKED)].filter(([w], k, all) => {
    const lw = w.toLowerCase();
    if ((lw === 'roasted' || lw === 'grilled' || lw === 'toasted') && ROAST_OK.test(name)) return false;
    if ((lw === 'baked' || lw === 'toasted') && BREAD.test(name)) return false;
    return true;
  });
  if (!words.length || COOKED_EXCEPT.test(name)) return null;
  const lastCook = words.at(-1).index;
  if (lastIndex(DRIED, name) > lastCook) return null;
  return words.at(-1)[0];
}

/** Most core values (energy, water, protein, fat, carbohydrate) are copied from another table. */
export function isBorrowed(food) {
  const q = food.quality ?? {};
  const stated = CORE.filter((k) => q[k]);
  return stated.length >= 3 && stated.filter((k) => q[k] === 'borrowed').length > stated.length / 2;
}

// A salted food: "salted", "lightly salted", "salted and dried", "with salt", "with (added) salt",
// "with rice koji and salt" (MEXT goto-natto), "salt added", "w/ salt" (SE-SLV), a trailing
// ", salt" component (Fineli "Nut, cashew nut, salt"), "salt-pickled" and "salt-pressed" (MEXT
// shiozuke vegetables, takuan, umezuke and umeboshi), "pickled in salt (and sugar) brine" (SE-SLV
// salted gherkins), "kippered", or the native word for salted. "unsalted" and "desalted" have no
// word boundary before "salted"; a name that says the salt is absent or low stays, and so does a
// food salted then desalted ("salted, desalted"), most of whose salt is soaked out. Salt itself
// ("Salt, sea", "Table salt", kala namak) matches none of these, nor do olives "pickled in brine"
// or "salt-cured": the native 塩漬 also names brined olives, so the Japanese rule reads the
// English name only.
const SALTED = /\bsalted\b|\bwith (?:added )?salt\b|\bwith (?:[\w-]+ )+(?:and|&) salt\b|\bsalt added\b|\badded salt\b|\bw\/ salt\b|, salt$|\bsalt[- ](?:pickled|pressed)\b|\bpickled in salt (?:and \w+ )?brine\b|\bkippered\b/i;
const SALTED_NATIVE = /(?<!\p{L})(?:sal[ée]e?s?|suolattu|gesalzene?[nrs]?|saltet|saltade?|salgad[oa]s?|salat[oaie])(?!\p{L})/iu;
const SALT_FREE = /\b(?:unsalted|desalted|without (?:added )?salt|w\/o salt|no salt|no added (?:\w+ (?:or|and|&) )*salt|low[- ](?:salt|sodium))\b|\b(?:non|sans|sem|senza) sal/i;

// Smoked fish (and gravlax, cured with salt) is salted as part of the cure but kept: recipes use
// smoked salmon and trout, which have no unsalted twin. Only the word "salted" in its English
// name drops it, never the wider wording ("fumé et salé", "salt added"). Kippered fish is not
// spared: "kippered" in the English name drops it (SALTED).
const SMOKED = /\bsmoked\b|(?<!\p{L})fum[ée]e?s?(?!\p{L})/iu;

/** Whether a TableFood's name says salt was added to it. */
export function isSaltedName(food) {
  const names = [food.name, food.nameNative].filter(Boolean);
  if (names.some((n) => SALT_FREE.test(n))) return false;
  if (food.name != null && /\bkippered\b/i.test(food.name)) return true;
  if (names.some((n) => SMOKED.test(n))) return food.name != null && /\bsalted\b/i.test(food.name);
  return (food.name != null && SALTED.test(food.name)) || (food.nameNative != null && (SALTED.test(food.nameNative) || SALTED_NATIVE.test(food.nameNative)));
}

/** `{ keep, rule }` for one TableFood. */
export function filterFood(food) {
  const name = food.name ?? food.nameNative ?? '';
  if (isSaltedName(food)) return { keep: false, rule: 'salted: the recipes use unsalted foods only' };
  const key = `${food.source}:${food.code}`;
  const o = OVERRIDES[key];
  if (o) return { keep: o.keep, rule: `override: ${o.reason}` };
  const p = food.per100g ?? {};

  if (p.energyKcal == null || (p.protein_g == null && p.fat_g == null && p.carbs_g == null)) return { keep: false, rule: 'data: missing energy or every macronutrient' };
  if (CORE.every((k) => !p[k])) return { keep: false, rule: 'data: every core value is zero' };


  if (food.source === 'US-FDC') {
    if (CURATION_DROP_IDS.has(food.fdcId)) return { keep: false, rule: 'processed: USDA reviewed drop list' };
    if (EXCLUDE_IDS.has(food.fdcId) || (isBranded({ description: name }) && !KEEP_IDS.has(food.fdcId))) return { keep: false, rule: 'processed: brand' };
  }
  // A land-animal meat category drops a food even when its name hits the keep-list ("Beer ham").
  const category = categoryOf(food);
  if (MEAT_CATEGORIES.has(category)) return { keep: false, rule: `category: ${category}` };
  if (food.source === 'DE-BLS' && /^[XY]/.test(food.code ?? '') && !BLS_RAW_DOUGH.test(name)) return { keep: false, rule: 'dish: a BLS recipe dish (X/Y code)' };
  if (FINISHED_SAUCE.test(name) && !CONDIMENT_SAUCE.test(name)) return { keep: false, rule: 'dish: a finished sauce' };
  if (KEEP.some((re) => re.test(name))) return { keep: true, rule: 'keep-list' };

  // A bread the table computes from a recipe is still a bread.
  if (food.kind === 'dish' && !(BREAD.test(name) && !COMPOSITE.test(name))) return { keep: false, rule: 'dish' };
  if (DROP_CATEGORIES.has(category)) return { keep: false, rule: `category: ${category}` };
  if (MEAT.test(name) && !MEAT_EXCEPT.test(name)) return { keep: false, rule: `meat: ${name.match(MEAT)[0]}` };
  if (OFFAL.test(name) && !OFFAL_EXCEPT.test(name)) return { keep: false, rule: `offal: ${name.match(OFFAL)[0]}` };
  if (SUPPLEMENT.test(name)) return { keep: false, rule: `supplement: ${name.match(SUPPLEMENT)[0]}` };
  if (ALCOHOL_DROP.test(name)) return { keep: false, rule: `alcohol: ${name.match(ALCOHOL_DROP)[0]}` };
  if (MILK.test(name) && !MILK_EXCEPT.test(name) && !PLANT_MILK.test(name)) return { keep: false, rule: 'milk' };
  const cooked = cookedWord(name);
  if (cooked) return { keep: false, rule: `cooked: ${cooked}` };
  if (food.source === 'TW-FDA' && CJK_COOKED.test(food.nameNative ?? '')) return { keep: false, rule: `cooked: ${food.nameNative.match(CJK_COOKED)[0]}` };
  if (POTATO_PRODUCT.test(name)) return { keep: false, rule: 'processed: potato product' };
  const plain = name.replace(NEGATED, ' ');
  if (PROCESSED.test(plain)) return { keep: false, rule: `processed: ${plain.match(PROCESSED)[0]}` };
  if (FLAVOURED_DAIRY.test(name)) return { keep: false, rule: 'processed: flavoured dairy' };
  if (DESSERT.test(name)) return { keep: false, rule: `dessert: ${name.match(DESSERT)[0]}` };
  if (DESSERT_ANY.test(name) && !/\brice cakes?, (plain|puffed)|\boatcakes?\b(?!.*\bsweet)|\bfish cakes?\b/i.test(name)) return { keep: false, rule: `dessert: ${name.match(DESSERT_ANY)[0]}` };
  if (DRINK.test(name) && !DRINK_EXCEPT.test(name)) return { keep: false, rule: `drink: ${name.match(DRINK)[0]}` };
  if (COMPOSITE.test(name)) return { keep: false, rule: `dish: ${name.match(COMPOSITE)[0]}` };
  return { keep: true, rule: 'plain ingredient' };
}
