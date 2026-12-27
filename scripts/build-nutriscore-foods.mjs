#!/usr/bin/env node
/**
 * Classify every bundled food for the Nutri-Score 2023 inputs that its nutrient values cannot
 * show, and write src/data/nutriscore-foods.json (read by src/core/nutriscoreDish.ts):
 *
 *   fvl     — the food's weight factor in the fruit/vegetables/legumes (FVL) share:
 *             1 = an intact or minimally processed fruit, vegetable, pulse or herb (fresh,
 *                 frozen, canned, cooked, puréed, pickled, a 100 % juice);
 *             2 = dried or concentrated produce (dried fruit, sun-dried tomatoes, dried
 *                 seaweed and mushrooms, tomato paste), whose weight counts twice whatever the
 *                 concentration (FAQ V11 pp. 46–47);
 *             0 = not counted (absent from the entry).
 *             The groups that count are Eurocode 2 7.10 (pulses), 8.10–8.60 except the 8.34
 *             tubers, 9.10–9.60 and 12.20 (herbs), per FAQ V11 Appendix 1–2. Powders,
 *             freeze-dried and candied produce, flours, starches, protein isolates, textured
 *             soy, water extracts (broths, infusions, plant drinks, tofu) and spices (group 4)
 *             do not count (FAQ V11 p. 45).
 *   share   — for a composite product (jam, hummus), the fraction of its weight that is the
 *             counted produce; the FVL weight is grams × fvl × share.
 *   oilFvl  — olive, avocado and soybean oils: an oil from the whole edible part of a
 *             counted fruit or legume, which counts in the FVL share of the fats, oils, nuts
 *             and seeds category only (FAQ V11 p. 30).
 *   class   — the food's role in choosing the dish's category and flags:
 *               oil    — fats and oils sold as such (oils, butter, ghee, margarine, cream,
 *                        plant-based cooking creams; FAQ V11 pp. 16, 19);
 *               nut    — nuts, peanuts, oil seeds and products made from them (butters,
 *                        pastes, flours) and coconut, chestnuts excluded (FAQ V11 pp. 19–21);
 *               cheese — dairy cheeses, quark and plant-based cheese alternatives excluded
 *                        (FAQ V11 p. 16);
 *               nns    — a non-nutritive sweetener (R23 Table 2; polyols excluded, FAQ V11
 *                        Appendix 3);
 *               redmeat — mammalian muscle meat and its products (FAQ V11 p. 18);
 *               water  — plain drinking water;
 *               egg    — eggs and aquafaba (an emulsifier: a fat-rich dish holding one is a
 *                        cold-emulsified sauce, not a fat, FAQ V11 p. 16);
 *               fish   — fish and seafood (with eggs, pulses, cereals and meat, the component
 *                        that makes a cheese-rich dish a composite dish rather than a cheese).
 *   group   — the Eurocode 2 group (or the reason a food does not count), for audit.
 *
 * Soy and pulse products: tempeh (whole soybeans, fermented) is an intact pulse and counts;
 * tofu and soy drinks are water extracts and soy proteins, miso and soy sauce fermented
 * seasoning pastes and sauces, pulse flours and pastas flours — none counts (FAQ V11 p. 45). A
 * bought hummus counts 0 because its chickpea share is not declared; a hummus made in the
 * recipe counts its own chickpeas. Herbs are decided per food by name (fresh ×1, dried ×2,
 * ground or freeze-dried 0; FAQ V11 Appendix 2), parsley and chives as the leaf vegetables
 * they are coded as (8.10.60, 8.30.50). Dashi, stocks and broths are water extracts, 0.
 *
 * Every entry carries `rule`, the lexicon rule that decided it, and the run prints the count
 * per rule. Name lexicons decide, never a food-table category string, so the same kind of food
 * gets the same answer from every national table. Re-run after the food data changes.
 *
 * Usage: node scripts/build-nutriscore-foods.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const log = (...a) => process.stderr.write(a.join(' ') + '\n');
const read = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));

const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const w = (alts) => new RegExp(`\\b(?:${alts})\\b`, 'i');

/* ------------------------------------------------------------- lexicons --- */

// Plain drinking water (src/core/houseRules.ts isPlainWater).
const WATER = /^(water, (bottled|tap|municipal|well)|beverages, water\b)/i;

// Non-nutritive sweeteners (R23 Table 2: the EU-authorised sweeteners of Regulation 1333/2008
// Annex II Part B less the polyols), plus mogrosides (monk fruit), a non-caloric natural
// sweetener in R23's sense. Polyols (erythritol, xylitol, sorbitol, maltitol …) do not count.
const NNS = w('stevia|steviol|rebaudioside|sucralose|aspartame|acesulfame|saccharin|cyclamate|neotame|advantame|thaumatin|neohesperidin|monk ?fruit|luo han guo|mogrosides?|tagatose sweetener|sweetener, (?:tabletop|artificial)');

// Red meat (mammalian muscle and its products).
const NOT_LAMB = /\blamb.?s (?:lettuce|quarters)|lambsquarters/i;
const RED_MEAT = w('beef|veal|pork|lamb|mutton|goat meat|horse ?meat|venison|ham|bacon|salami|chorizo|pepperoni|prosciutto|pancetta|bresaola|mortadella|frankfurters?|sausages?|corned beef|pastrami');
const NOT_MEAT = w('stock|stocks|broth|bouillon|extract|cubes?|casserole|pasta|soup|sauce|gravy|vegan|vegetarian|meatless|plant[- ]based|imitation|analog|substitute|soy|tofu|seitan|mushroom|jackfruit|lentil|bean|chickpea|tempeh');

// Fats and oils sold as such.
const OIL_WORD = /\boils?\b/i;
const IN_OIL = /\b(in|packed in|canned in|with|preserved in) (?:\w+ )?oils?\b|\boil[- ]roasted\b|\boil[- ]?cured\b|\bwith oil\b|\boil blanched off\b|\bw\/ ?(?:\w+ )?oils?\b/i;
const OIL_FVL = /\b(olive|avocado|soy(?:bean)?)\b/i;
// Foods named after an oil or a fat that are not one: made without oil, or a composite whose
// name only mentions butter or oil (butter beans, bread-and-butter pickles, butter pastry).
const NOT_A_FAT = /\b(without|no) (?:added )?oil\b|\boil[- ]?less\b|\boil noodles?\b|\bbutter ?beans?\b|\bbread[- ]and[- ]butter\b|\bbutter(?:nut| lettuce|milk|scotch|head)\b|\b(?:butter|oil)\b.*\b(pastry|biscuits?|cookies?|cake|croissants?|chicken|sauce|pickles?|crackers?|bread|popcorn|noodles?|rolls?)\b|\b(pastry|biscuits?|cookies?|cake|croissants?|chicken|pickles?|crackers?|bread|popcorn|noodles?|rolls?)\b.*\b(?:butter|oil)\b/i;
const FAT_SOLID = w('butter|ghee|margarine|shortening|lard|tallow|suet|dripping|vegetable fat spread|fat spread|cocoa butter|butter oil|clarified butter');
const NUT_BUTTER = w('peanut butter|almond butter|cashew butter|nut butter|seed butter|sunflower(?: seed)? butter|apple butter|pumpkin butter|fruit butter|shea butter|sesame butter|tahini|hazelnut butter|pistachio butter|walnut butter|macadamia butter|pecan butter|coconut butter|butterhead|butternut|butter beans?|butterbur|buttermilk|butterscotch|buttercup');
const CREAM_FAT = /^(cream|creme fraiche|crème fraîche|sour cream|soured cream|smetana|schmand|clotted cream|double cream|single cream|whipping cream|heavy cream|light cream|half and half)\b|\b(cream, (?:fluid|heavy|light|whipping|sour|half)|whipped cream|cooking cream|sour cream|creme fraiche|soured cream)\b|^soy "cream"|\bplant[- ]based cream|\b(oat|soy|coconut|almond|rice) (?:based )?(?:cooking )?cream\b(?! cheese)/i;
const NOT_CREAM = w('cream style|ice cream|cream cheese|cheese, cream|cream of|creamer|creamed|cream sauce|cream soup|cream puff|cream-filled|sandwich|cookie|cream of tartar|creamy|coconut cream|cream substitute, powdered');

// Nuts, peanuts and oil seeds (HS 0801, 0802, 1202, 1204, 1206, 1207 and their products).
const NUTS = w('almonds?|walnuts?|hazelnuts?|filberts?|cashews?|pecans?|pistachios?|macadamias?|brazil ?nuts?|pine ?nuts?|pinon|pignolia|peanuts?|groundnuts?|coconuts?|kola nuts?|areca|hickory ?nuts?|butternuts? \\(nut\\)|beechnuts?|mixed nuts|nuts');
const SEEDS = w('sunflower seeds?|sunflower kernels?|pumpkin seeds?|pumpkin and squash seed|squash seeds?|pepitas?|sesame(?: seeds?)?|tahini|flax ?seeds?|linseeds?|chia(?: seeds?)?|seed, chia|hemp ?seeds?|hemp hearts|seeds, hemp|poppy ?seeds?|melon seeds?|watermelon seeds?|safflower seeds?|mustard seeds?|seeds?, (?:sunflower|pumpkin|sesame|flax|chia|hemp|poppy)|flaxseed|seed, sunflower|cotton ?seeds?|nigella seeds?|black seeds?');
const NUT_EXCLUDED = w('chestnuts?|water chestnuts?|coconut water|nutmeg|nut ?meg|tiger ?nuts?|nutritional|doughnuts?|donuts?|coconut sugar|coconut aminos|coconut nectar|coconut vinegar|coconut flour|coconut milk beverage|coconut drink|almond milk|milk, almond|cashew milk|milk, cashew|hazelnut milk|walnut milk|nut milk|hemp milk|milk, hemp|oat milk|extract|flavou?r(?:ed|ing)?|essence|liqueur|praline|nougat|marzipan|candies|candy|chocolate|cookies?|biscuits?|bars?|cereal|granola|muesli|cake|bread|crackers?|nut ?cheese|cheese|za.?atar|yogh?urt|dessert|ice cream|spread, (?:chocolate|cocoa)|chocolate spread|hazelnut spread|cocoa|seed oil|sauce|dressing|pesto|soup|beverage|drink');
// A nut milk is a plant-based drink (a beverage), not a nut product; a coconut flour is
// defatted coconut (still a nut product, HS 0801 flours qualify).
const NUT_FLOUR = w('almond flour|almond meal|ground almonds|hazelnut flour|hazelnut meal|ground hazelnuts|coconut flour|peanut flour|walnut flour|cashew flour|pistachio flour|sunflower seed flour|pumpkin seed flour|sesame flour|flaxseed meal|flax meal|ground flax|hemp flour|chia flour');

// Dairy cheeses; quark and plant-based alternatives are not cheese for Nutri-Score.
const CHEESE = w('cheese|cheeses|feta|parmesan|parmigiano|mozzarella|ricotta|halloumi|haloumi|paneer|mascarpone|gorgonzola|gouda|edam|cheddar|brie|camembert|pecorino|burrata|emmental|emmentaler|gruyere|manchego|roquefort|stilton|provolone|fontina|taleggio|comte|raclette|reblochon|asiago|grana padano|scamorza|stracchino|cottage|chevre|queso|kashkaval|labane cheese|mizithra|kefalotyri|graviera|bocconcini|boursin|leerdammer|jarlsberg|havarti|monterey|colby|muenster|limburger|tilsit|fromage');
const NOT_CHEESE = w('dairy alternative|alternative|quark|skyr|fromage frais|plant[- ]based|vegan|dairy[- ]free|non[- ]dairy|cashew|almond|soy|tofu|nutritional yeast|imitation|substitute|analog|cheese sauce|cheesecake|cheese-flavou?red|cheese flavou?r|crackers?|puffs|curls|macaroni|pizza|sandwich|burger|danish pastry|pastry|bread|biscuits?|cake|soup|dip|spread, cheese|fondue');

// Spices (Eurocode 12.10 / group 4) — never FVL, fresh or ground.
const SPICE = w('pepper, black|pepper, white|black pepper|white pepper|peppercorns?|paprika|cayenne|cumin|cinnamon|cassia|nutmeg|mace|cloves?|allspice|cardamom|ginger|galangal|turmeric|saffron|vanilla|star anise|anise|aniseed|caraway|coriander seeds?|coriander, seed|seed, coriander|fenugreek seeds?|fenugreek, seed|mustard|celery seeds?|dill seeds?|juniper|sumac|za.?atar|garam masala|curry powder|curry paste|chili powder|chilli powder|chile powder|chili flakes|chilli flakes|red pepper flakes|crushed red pepper|gochugaru|chipotle chile, ground|ground chipotle|five spice|ras el hanout|baharat|berbere|pumpkin pie spice|apple pie spice|mixed spice|seasoning|spice blend|spice mix|horseradish|wasabi|asafoetida|asafetida|amchur|mahleb|nigella|grains of paradise|long pepper|sichuan pepper|szechuan pepper|pink peppercorns|annatto|achiote|tamarind powder|licorice|liquorice');

// Herbs (Eurocode 12.20, plus parsley 8.10.60 and chives 8.30.50).
const HERB = w('basil|bay leaf|bay leaves|laurel|bergamot leaves|burnet|borage|chervil|chamomile|camomile|comfrey|coriander leaves|coriander, leaves|cilantro|coriander \\(cilantro\\)|coriander herb|fresh coriander|curry leaf|curry leaves|dill|dill weed|fennel leaves|fennel seeds?|fennel, seed|fenugreek leaves|methi leaves|hop|hops|hyssop|lemon balm|lemon ?grass|lemon verbena|lovage|marigold|marjoram|mint|spearmint|peppermint|nasturtium|oregano|rosemary|sage|savory|tansy|tarragon|thyme|woodruff|yarrow|angelica|italian seasoning|herbes de provence|mixed herbs|herbs, mixed|dried herbs|fines herbes|bouquet garni|shiso|perilla|thai basil|holy basil|culantro|rau ram|vietnamese coriander|epazote|parsley|chives?|chinese chives|garlic chives|sorrel');
// A herb seasoning blend, not the leaf (onion/garlic "seasoning", "herb salt").
const HERB_NOT = w('mint chocolate|peppermint candy|candies|candy|extract|oil|essence|flavou?r|tea|infusion|sauce|pesto|syrup|liqueur|jelly|salt|butter|dressing|vinegar|paste|cream|sweets?');

// Starchy tubers and other produce the FAQ excludes (8.34; maize, quinoa, flours).
const TUBER = w('potato|potatoes|sweet ?potato(?:es)?|yams?|cassava|manioc|yuca|tapioca|taro|dasheen|eddoes?|malanga|jerusalem artichokes?|sunchokes?|arrowroot|jicama|jerusalem[- ]artichokes?|yam bean|konjac|konnyaku|shirataki|oca|ulluco|mashua|lotus root|water chestnuts?|tiger ?nuts?|chufa');

// Produce lexicons (Eurocode 2 groups). Order matters only for the group label.
const PRODUCE = [
  ['7.10', 'pulses', w('beans?|lentils?|chickpeas?|chick peas|garbanzos?|garbanzo beans|split peas?|peas?, split|dried peas|yellow peas|cowpeas?|black[- ]eyed peas|blackeyed peas|pigeon peas|lupins?|lupines?|lupini|soybeans?|soya beans?|edamame|mung beans?|urad|urd|adzuki|azuki|aduki|fava|faba|broad beans?|butter beans?|lima beans?|navy beans|pinto|kidney|cannellini|borlotti|flageolet|haricot|dal|dhal|toor|chana|moong|masoor|natto|tempeh|carob|refried beans|bean sprouts|beansprouts|lablab|hyacinth beans?|winged beans?|moth beans?|horse ?gram|bambara')],
  ['8.10', 'leaf vegetables', w('lettuce|lettuces|romaine|iceberg|endive|escarole|frisee|radicchio|lamb.?s lettuce|mache|corn salad|chard|silverbeet|silver beet|spinach|orache|cress|watercress|land cress|vine leaf|vine leaves|grape leaves|dandelion|nettles?|purslane|arugula|rocket|mesclun|mixed leafy greens|salad greens|leafy greens|greens|beet greens|amaranth leaves|amaranth, leaves|callaloo|mizuna|tatsoi|komatsuna|ong choy|water spinach|morning glory|malabar spinach|moringa leaves|sweet potato leaves|pumpkin leaves|taro leaves|cassava leaves|jute leaves|molokhia|mallow|ice plant|samphire|sea beans?|salicornia|lambsquarters|chicory greens|pea shoots|pea sprouts|microgreens|sprouts|alfalfa|broccoli sprouts|radish sprouts|sunflower sprouts')],
  ['8.15', 'brassicas', w('broccoli|broccolini|broccoli rabe|rapini|cauliflower|cabbage|cabbages|red cabbage|savoy|napa|chinese cabbage|bok ?choy|pak ?cho[iy]|choy sum|kai lan|gai lan|brussels sprouts|kale|cavolo nero|collards?|collard greens|kohlrabi|turnip greens|turnip tops|mustard greens|romanesco|sauerkraut|kimchi')],
  ['8.20', 'stalk vegetables', w('celery|fennel|rhubarb|sea kale|cardoons?')],
  ['8.25', 'shoot vegetables', w('asparagus|chicory|witloof|belgian endive|artichokes?|bamboo shoots?|palm hearts?|hearts of palm|heart of palm|fiddleheads?|nopales|nopalitos|cactus pads?|bracken')],
  ['8.30', 'onion family', w('onions?|scallions?|spring onions?|green onions?|shallots?|leeks?|garlic|ramps|wild garlic|ramsons|chives?|garlic scapes')],
  ['8.38', 'root vegetables', w('carrots?|salsify|scorzonera|celeriac|celery root|parsnips?|turnips?|swedes?|rutabagas?|radish(?:es)?|daikon|mooli|beetroots?|beets?|parsley root|root parsley|hamburg parsley|burdock|gobo|chicory root')],
  ['8.40', 'fruit vegetables', w('tomato(?:es)?|tomatillos?|aubergines?|eggplants?|brinjal|bell peppers?|sweet peppers?|peppers?, (?:sweet|bell|hot|chili|chilli|jalapeno|serrano|banana|hungarian|poblano|anaheim|ancho|pasilla|guajillo|habanero|scotch bonnet|cayenne, raw|padron|shishito|pimiento|piquillo|cherry)|capsicums?|paprika pods?|chill?i peppers?|chile peppers?|pimentos?|chil(?:i|li|e)s?, (?:green|red|raw|fresh)|jalapenos?|serranos?|poblanos?|habaneros?|scotch bonnets?|bird.?s eye chil(?:i|li)|thai chil(?:i|li)|anaheim|pasilla|guajillo|ancho chil(?:e|i|li)s?|chipotles? in adobo|pimientos?|piquillo|padron|shishito|cucumbers?|gherkins?|pickles?|cornichons?|courgettes?|zucchinis?|squash|squashes|pumpkins?|butternut|kabocha|gourds?|chayote|marrows?|ackee|akee|breadfruit|matoke|green bananas?|plantains?|avocados?|olives?|okra|bitter melon|karela|luffa|loofah|snake gourd|tinda|calabash')],
  ['8.45', 'pod and seed vegetables', w('peas|green peas|garden peas|snow peas|sugar snap|mangetout|edible-podded|pea pods|green beans|french beans|string beans|snap beans|runner beans|wax beans|yellow beans|beans, snap|sweet ?corn|corn on the cob|corn, sweet|corn kernels?|corn kernals?|baby corn|corn kernels|okra|yardlong beans?|long beans|drumstick pods?|moringa pods?')],
  ['8.50', 'edible fungi', w('mushrooms?|champignons?|chanterelles?|cantharelles?|girolles?|morels?|porcini|ceps?|boletus|truffles?|shiitake|oyster mushrooms?|enoki|enokitake|maitake|shimeji|king trumpet|eryngii|portobello|portabella|cremini|crimini|chestnut mushrooms?|wood ear|cloud ear|black fungus|auricularia|straw mushrooms?|nameko|lion.?s mane|matsutake|honey mushrooms?|hedgehog mushrooms?|trumpets? of death|black trumpet|jew.?s ear|fungi|fungus|saffron milk[- ]cap')],
  ['8.55', 'seaweeds', w('seaweeds?|kombu|kelp|konbu|nori|laver|wakame|dulse|arame|hijiki|sea lettuce|irish moss|sea moss|carrageen|sea grapes|kanten')],
  ['9.10', 'malaceous fruit', w('apples?|applesauce|apple sauce|pears?|quinces?|medlars?|loquats?|nashi')],
  ['9.20', 'prunus fruit', w('apricots?|peaches|peach|nectarines?|plums?|prunes?|damsons?|mirabelles?|greengages?|cherries|cherry|sloes?|umeboshi|ume')],
  ['9.25', 'other stone fruit', w('dates?|lychees?|litchis?|persimmons?|kaki|sharon fruit|acerolas?|barbados cherr(?:y|ies)|longans?|jujubes?')],
  ['9.30', 'berries', w('grapes?|raisins?|sultanas?|currants?|redcurrants?|blackcurrants?|whitecurrants?|strawberr(?:y|ies)|raspberr(?:y|ies)|loganberr(?:y|ies)|blackberr(?:y|ies)|dewberr(?:y|ies)|boysenberr(?:y|ies)|cloudberr(?:y|ies)|gooseberr(?:y|ies)|cranberr(?:y|ies)|bilberr(?:y|ies)|huckleberr(?:y|ies)|lingonberr(?:y|ies)|cowberr(?:y|ies)|blueberr(?:y|ies)|elderberr(?:y|ies)|rowanberr(?:y|ies)|physalis|cape gooseberr(?:y|ies)|golden ?berr(?:y|ies)|goldenberr(?:y|ies)|ground cherr(?:y|ies)|mulberr(?:y|ies)|bearberr(?:y|ies)|sea buckthorn|goji|wolfberr(?:y|ies)|aronia|chokeberr(?:y|ies)|saskatoons?|juneberr(?:y|ies)|berries|acai|açaí|schisandra|maqui')],
  ['9.40', 'citrus fruit', w('lemons?|oranges?|tangerines?|mandarins?|clementines?|satsumas?|grapefruits?|pomelos?|pummelos?|limes?|kumquats?|yuzu|bergamot|citron|calamansi|kalamansi|blood oranges?|key limes?|kaffir lime|makrut|lemon peel|orange peel|lime peel|lemon zest|orange zest|lime zest|citrus')],
  ['9.50', 'miscellaneous fruit', w('bananas?|pineapples?|kiwi ?fruits?|kiwis?|kiwifruit|melons?|cantaloupes?|honeydew|watermelons?|figs?|mangoes|mangos?|pomegranates?|passion ?fruits?|granadillas?|cashew apples?|guavas?|papayas?|pawpaws?|papaws?|custard apples?|cherimoyas?|soursops?|guanabana|sweetsops?|sugar apples?|prickly pears?|cactus pears?|rose ?hips?|sapodillas?|carambolas?|star ?fruits?|durians?|jack ?fruits?|rambutans?|tamarillos?|tree tomato|tamarinds?|dragon ?fruits?|pitayas?|pitahayas?|mangosteens?|feijoas?|lucuma|jabuticaba|salak|baobab fruit|amla|indian gooseberr(?:y|ies)|naranjillas?|lulo')],
  ['8.60', 'vegetable mixtures', w('mixed vegetables|vegetables, mixed|vegetable mix|mixed veg|stir[- ]fry vegetables|soup vegetables|pot[- ]herbs?')],
  ['9.60', 'fruit mixtures', w('fruit cocktail|fruit salad|mixed fruit|fruit mix|tropical fruit')],
];

// Forms that take produce out of the FVL share (FAQ V11 p. 45).
const PROCESSED_OUT = w('molasses|gums?|guar|chips?|powder|powdered|freeze[- ]dried|lyophili[sz]ed|candied|crystalli[sz]ed|glac[eé]|flour|flours|starch|meal|semolina|protein|isolate|concentrate, protein|textured|tvp|chips|crisps|puffs|snacks?|extract|extracts|essence|flavou?r|flavou?red|flavou?ring|syrup|nectar|cocktail|drink|beverage|soda|juice drink|ade|lemonade|limeade|wine|vinegar|beer|cider|liqueur|brandy|spirit|tea|teas|infusion|tisane|broth|stock|bouillon|consomme|soup|soups|sauce|sauces|ketchup|catsup|gravy|dressing|mayonnaise|pesto|relish|chutney|salsa|dip|dips|spread|aminos|seasoning|bitters|gum|pectin|agar|carrageenan|gel|jelly|jellies|gummy|gummies|candy|candies|sweets|marmalade|preserves|jam|jams|compote|pie|pies|tart|cake|cakes|bread|breads|muffin|cookies?|biscuits?|crackers?|bars?|cereal|granola|muesli|pastry|pancakes?|waffles?|fritters?|tempura|battered|breaded|fried in batter|frozen dessert|sorbet|ice cream|yogh?urt|milk|cream|cheese|butter|oil|oils|fat|tofu|tempura|burger|patty|patties|sausage|nuggets|veggie|vegetarian|vegan|meatless|plant[- ]based|imitation|substitute|analog|supplement|capsule|tablet|zest powder|peel powder|chocolate|cocoa|coffee|chicory, roasted|roasted chicory|caffeine');
// Water extracts and protein fractions of soy (FAQ V11 p. 45: soy proteins; water-extracted juices).
const SOY_OUT = w('tofu|bean curd|soy ?milk|soymilk|milk, soy|soy beverage|soy drink|soy yogh?urt|soy dessert|soy "cream"|soy cream|yuba|okara|miso|soy sauce|shoyu|tamari|soy protein|textured soy|tvp|soya mince|soy mince|aquafaba|bean paste|paste, soy(?:bean)?|soybean paste|doenjang|gochujang|douchi|fermented black beans|black bean sauce|bean sauce|bean flour|pea protein|lentil pasta|bean pasta|chickpea pasta|pulse pasta|edamame pasta|bean noodles?|glass noodles|mung bean noodles|cellophane noodles|vermicelli|falafel|hummus|houmous|bean dip');
// Dried and concentrated forms (×2).
const DRIED = w('dried|dry|dehydrated|sun[- ]dried|sundried|raisins?|sultanas?|currants?, (?:zante|dried)|zante currants|prunes?|dried or dehydrated|dessicated|desiccated|semi[- ]dried|figs, dried|apricots, dried|kombu|konbu|nori|laver|wakame|dulse|arame|hijiki|kanten');
const CONCENTRATE = w('paste|pur[eé]e, concentrated|concentrated pur[eé]e|double concentrated|triple concentrated|concentrate|concentrated|tomato puree, concentrated');
const JUICE = /\bjuices?\b/i;
// 100 % juice counts, also one made from concentrate or a frozen concentrate diluted back to juice
// strength (FAQ V11 p. 45); juice drinks, frozen or undiluted concentrates and juice-based mixes
// with non-produce ingredients do not. A nectar's fruit counts less its added sugar, but no record
// declares the share, so a nectar counts 0.
const NOT_PURE_JUICE = /\bjuice\b.*\b(drink|cocktail|beverages?|sweetened|added sugar|sugar added|with sugar|concentrate, frozen|frozen concentrate|undiluted|added ingredients)\b|\b(drink|cocktail|beverages?|nectar|clam)\b|\bconcentrated?\b/i;
// Words that say how a juice was made or restored, not that it still is a concentrate.
const RECONSTITUTED = /\b(?:includes |not )?from concentrate\b|\bfrozen concentrate\b(?=.*\bdiluted with \d+ volumes? (?:of )?water\b)/gi;

// Composite products with a documented produce share.
const COMPOSITES = [
  // Fresh salsas made only of counted produce (tomato, onion, chilli, avocado, herbs, lime) and salt.
  { re: /\b(pico de gallo|guacamole)\b/i, share: 1, fvl: 1, group: '8.40 composite of counted produce only', rule: 'composite:produce-only' },
  // Jam, extra jam, jelly and marmalade: at least 35 g fruit per 100 g (Directive 2001/113/EC Annex I).
  { re: /\b(jams?|preserves|marmalades?|fruit spread|conserves?)\b/i, share: 0.35, fvl: 1, group: '9.xx (jam, Directive 2001/113/EC minimum fruit)', rule: 'composite:jam' },
];

/* --------------------------------------------------------------- classify --- */

/** The Nutri-Score entry of one food record (`{ description, n }`). */
export function classify(f) {
  const d = fold(f.description ?? '');
  const n = f.n ?? {};
  const out = {};

  if (WATER.test(d)) return { class: 'water', group: 'water', rule: 'water' };
  // A blend holding an authorised sweetener is one; polyols alone (erythritol) are not.
  if (NNS.test(d)) return { class: 'nns', group: 'non-nutritive sweetener', rule: 'nns' };
  // Dashi, stocks and broths are water extracts (FAQ V11 p. 46: excluded), whatever they extract.
  // A broth "prepared from" a cube is the made-up broth, not the cube.
  if (/\b(dashi|stocks?|broths?|bouillon|consomme|court[- ]bouillon)\b/i.test(d) && !/\b(cubes?|granules|powder|concentrate|paste|dehydrated)\b/i.test(d.replace(/\bprepared from\b.*$/i, ''))) {
    return { group: 'water extract (stock, broth, dashi; excluded)', rule: 'out:water-extract' };
  }

  // Meat
  if (RED_MEAT.test(d) && !NOT_LAMB.test(d) && !NOT_MEAT.test(d) && !/\b(fish|salmon|tuna|chicken|turkey|duck)\b/i.test(d) && !/\b(butter|ham(?:burger)? bun)\b/i.test(d)) {
    return { class: 'redmeat', group: 'red meat', rule: 'redmeat' };
  }

  // Oils and fats sold as such.
  const nutButter = NUT_BUTTER.test(d);
  if (OIL_WORD.test(d) && !IN_OIL.test(d) && !NOT_A_FAT.test(d) && !/\b(oil[- ]free|tuna|sardines?|anchov|fish, |dressing|mayonnaise|spread, |pesto|sauce)\b/i.test(d)) {
    const e = { class: 'oil', group: 'fats and oils', rule: 'oil' };
    if (OIL_FVL.test(d) && !/\b(pomace|blend|mixed|mix|combined|average|and|spray|lecithin)\b|,.*,.*\boil\b/i.test(d)) { e.oilFvl = 1; e.rule = 'oil:fvl-source'; }
    return e;
  }
  if (FAT_SOLID.test(d) && !nutButter && !NOT_A_FAT.test(d)) return { class: 'oil', group: 'fats and oils', rule: 'fat' };
  if (CREAM_FAT.test(d) && !NOT_CREAM.test(d)) return { class: 'oil', group: 'fats and oils (cream, cooking cream)', rule: 'cream' };

  // Chestnut flour is a starchy flour, not a nut product: a dough base like a cereal flour.
  if (/\bchestnut (?:flour|meal)\b/i.test(d)) return { group: 'chestnut flour (excluded)', rule: 'out:chestnut-flour' };

  // Nuts and seeds (incl. coconut); chestnuts, nut milks and composite products excluded.
  const isNutFlour = NUT_FLOUR.test(d);
  if ((NUTS.test(d) || SEEDS.test(d) || nutButter && /\b(peanut|almond|cashew|nut|seed|sunflower|sesame|tahini|hazelnut|pistachio|walnut|macadamia|pecan|coconut)\b/i.test(d) || isNutFlour)
      && (!NUT_EXCLUDED.test(d) || isNutFlour)
      && !/\b(apple|pumpkin|fruit|shea) butter\b/i.test(d)
      && !/^milk, (?!coconut)|\bmilk\b(?!, coconut).*\bunsweetened\b|\b(?:macadamia|pistachio|peanut|sesame|flax|pecan) milk\b/i.test(d)) {
    if (/\bcoconut\b/i.test(d) && /\b(water|juice)\b/i.test(d)) { /* coconut water is a beverage */ }
    else return { class: 'nut', group: 'nuts and seeds', rule: isNutFlour ? 'nut:flour' : 'nut' };
  }

  // Cheese
  if (CHEESE.test(d) && !NOT_CHEESE.test(d)) return { class: 'cheese', group: 'cheese', rule: 'cheese' };
  // Eggs and the egg replacer aquafaba: an emulsifier or binder, marking a composite dish.
  if (/^(egg|eggs)\b|\begg, (?:whole|white|yolk|quail|duck)|\begg (?:white|yolk)s?\b|\baquafaba\b/i.test(d) && !/\b(pasta|noodles?|nog|substitute|replacer|roll|salad|sandwich|custard|casserole)\b/i.test(d)) {
    return { class: 'egg', group: 'egg', rule: 'egg' };
  }
  if (/^(fish|crustaceans|mollusks|molluscs)\b|\b(salmon|tuna|cod|hake|haddock|pollock|sardines?|pilchards?|mackerel|anchov(?:y|ies)|herring|trout|bream|sea ?bass|seabream|swordfish|halibut|plaice|sole|flounder|carp|catfish|snapper|redfish|zander|pike|sturgeon|prawns?|shrimps?|crab|lobster|scallops?|mussels?|clams?|oysters?|squid|octopus|cuttlefish|roe|caviar|ikura|bonito|seafood)\b/i.test(d) && !/\b(sauce|stock|broth|vegan|plant|imitation|fish oil|liver oil|mushrooms?|squash|eringi|plant)\b/i.test(d)) {
    return { class: 'fish', group: 'fish and seafood', rule: 'fish' };
  }

  // FVL
  if (SOY_OUT.test(d)) {
    if (/\b(hummus|houmous)\b/i.test(d)) return { ...out, group: 'hummus (composite; chickpea share not declared)', rule: 'soy-pulse:hummus' };
    return { ...out, group: 'processed soy or pulse product (soy proteins, water extracts, flours)', rule: 'out:soy-pulse-processed' };
  }
  for (const c of COMPOSITES) {
    if (c.re.test(d) && !/\b(jelly|gelatin|gummy|candy)\b/i.test(d)) return { fvl: c.fvl, share: c.share, group: c.group, rule: c.rule };
  }
  if (TUBER.test(d) && !/\b(leaves|leaf|greens|sprouts)\b/i.test(d)) return { group: '8.34 tubers and starchy roots (excluded)', rule: 'out:tuber' };
  if (/\b(corn|maize)\b/i.test(d) && (!/\b(sweet ?corn|corn, sweet|baby corn|corn on the cob|kernels?|kernals?)\b/i.test(d) || /\b(dried|unpopped|popcorn|popping|meal|flour|grits)\b/i.test(d))) return { group: 'maize product (excluded)', rule: 'out:maize' };
  if (/\b(quinoa|buckwheat|amaranth(?! leaves)|millet|teff|sorghum|rice|wheat|oats?|barley|rye|spelt|farro|bulgur|couscous|pasta|noodles)\b/i.test(d) && !/\bleaves\b/i.test(d)) return { group: 'cereal (excluded)', rule: 'out:cereal' };

  if (/\b(spirulina|chlorella)\b/i.test(d)) return { group: '8.55 microalgae, dried powder (excluded)', rule: 'out:algae-powder' };
  // Za'atar is a blend of herbs with sumac, sesame and salt: a seasoning, which does not count.
  const herb = HERB.test(d) && !HERB_NOT.test(d) && !/\bza.?atar\b/i.test(d) && !/\b(root parsley|parsley root|hamburg parsley)\b/i.test(d);
  if (herb) {
    if (/\b(ground|powder|powdered|rubbed)\b/i.test(d)) return { group: '12.20 herb, ground (powder, excluded)', rule: 'out:herb-ground' };
    if (/\bfreeze[- ]dried\b/i.test(d)) return { group: '12.20 herb, freeze-dried (excluded)', rule: 'out:herb-freeze-dried' };
    const dried = DRIED.test(d) || /^spices, (?!.*\bfresh\b)/i.test(d) || /\b(italian seasoning|herbes de provence|mixed herbs|herbs, mixed|dried herbs|bay leaf|bay leaves|bouquet garni)\b/i.test(d) && !/\bfresh\b/i.test(d);
    return { fvl: dried ? 2 : 1, group: /\bparsley\b/i.test(d) ? '8.10.60 parsley' : /\bchives?\b/i.test(d) ? '8.30.50 chives' : '12.20 herbs', rule: dried ? 'herb:dried' : 'herb:fresh' };
  }
  if (SPICE.test(d) && !/\b(peppers?, (?:sweet|bell|hot|chili|jalapeno|serrano|banana|hungarian|poblano)|bell pepper|sweet pepper|ginger ?ale|gingerbread|mustard greens|mustard spinach|mustard cabbage)\b/i.test(d)) {
    return { group: 'spice (excluded)', rule: 'out:spice' };
  }
  if (/\bcapers?\b/i.test(d)) return { group: 'capers (excluded, FAQ V11 p. 44)', rule: 'out:capers' };
  if (/\b(coconut water|nuts, coconut water)\b/i.test(d)) return { group: 'coconut water (excluded, FAQ V11 p. 21)', rule: 'out:coconut-water' };

  if (/\b(fish|sardines?|tuna|anchov(?:y|ies)|mackerel|salmon|cod|shrimps?|prawns?|squid|octopus|mussels?|clams?|crab|lobster|scallops?|herring|trout)\b/i.test(d) && !/\b(squash|mushrooms?)\b/i.test(d)) return { group: 'fish and seafood', rule: 'none' };
  const produce = PRODUCE.find(([, , re]) => re.test(d.replace(/\b(?:packed |canned )?in (?:extra virgin )?olive oil\b/g, ' ')));
  if (!produce) return { group: 'not fruit, vegetable or legume', rule: 'none' };
  const [code, label] = produce;

  if (JUICE.test(d) && !/\bwithout [a-z ]*juice\b/i.test(d) && !PROCESSED_OUT.test(d.replace(/\b(?:canned|packed) in (?:\w+ )?juice\b|\bjuice pack\b|\bjuice\b|\btart(?=,? cherr)|(?<=cherr(?:y|ies)(?: juice)?,? )tart\b/g, ' '))) {
    if (NOT_PURE_JUICE.test(d.replace(RECONSTITUTED, ' '))) return { group: `${code} juice drink or concentrate (excluded)`, rule: 'out:juice-not-100' };
    if (/\b(powder|dehydrated|crystals)\b/i.test(d)) return { group: `${code} powdered juice (excluded)`, rule: 'out:juice-powder' };
    return { fvl: 1, group: `${code} ${label}, 100 % juice`, rule: 'fvl:juice' };
  }
  if (/\btomato\b/i.test(d) && /\b(paste|concentrate|concentrated|puree, concentrated)\b/i.test(d) && !/\b(sauce|ketchup|soup)\b/i.test(d)) {
    return { fvl: 2, group: `${code} ${label}, concentrated purée`, rule: 'fvl:concentrate' };
  }
  if (/\btamarind\b/i.test(d) && /\b(paste|concentrate)\b/i.test(d)) return { fvl: 2, group: `${code} ${label}, concentrated pulp`, rule: 'fvl:concentrate' };
  // Packing media and compound names that are not a processing step.
  const dp = d.replace(/\b(?:packed |canned |preserved )?in (?:extra virgin )?(?:olive )?(?:oil|brine|water|its own juice|own juice|juice|vinegar)\b|\bw\/ ?(?:\w+ )?oils?\b|\bdrained(?: solids)?\b|\boil[- ]cured\b|\bbutter ?beans?\b|\bbread[- ]and[- ]butter\b|\bbutterhead\b|\bbuttercup\b|\bbutternut\b|\bwater ?melons?\b|\bwater ?cress\b|\bwater spinach\b/g, ' ');
  if (PROCESSED_OUT.test(dp)) {
    // Tomato sauce / passata / purée is a minimally processed purée.
    if (/\btomato(?:es)?\b/i.test(d) && /\b(sauce|passata|pur[eé]e|crushed)\b/i.test(d) && !/\b(ketchup|catsup|soup|barbecue|bbq|chili sauce|pasta sauce with|meat|cheese|cream)\b/i.test(d)) {
      return { fvl: 1, group: `${code} ${label}, purée`, rule: 'fvl:puree' };
    }
    return { group: `${code} ${label}, processed form (excluded)`, rule: 'out:processed' };
  }
  // A pulse sold dry is a "dried legume" only when eaten dry; the engine counts it once when its
  // cooking yield rehydrates it (src/core/nutriscoreDish.ts), so dry pulses carry factor 2 too.
  // Dried produce by moisture: no fresh, frozen or canned fruit, vegetable or pulse holds under
  // 35 g water per 100 g, while dried fruit (dates, figs, raisins ~15–25 g), dry pulses (~10 g),
  // dried mushrooms and seaweeds (~10 g) and sun-dried tomatoes (~15 g) all do.
  const lowWater = Number.isFinite(n.water_g) && n.water_g < 35 && !/\btamarinds?, raw\b/i.test(d);
  const dried = DRIED.test(d) || lowWater;
  return { fvl: dried ? 2 : 1, group: `${code} ${label}${dried ? ', dried' : ''}`, rule: dried ? (lowWater && !DRIED.test(d) ? 'fvl:dried-by-moisture' : 'fvl:dried') : 'fvl:whole' };
}

/* -------------------------------------------------------------- overrides --- */

// Per-food decisions the lexicons cannot reach, each with its reason.
// None is needed while the lexicons reach every food; an entry here takes `{ fvl, share,
// oilFvl, class, group }` and is recorded with rule 'override'.
const OVERRIDES = {};

/**
 * A flour, meal, starch or ready dough: the base of a baked dough whose water the oven drives
 * off (Bognár 2002 Table 31). Whole grains, pasta, rice and tubers are not doughs.
 */
const DOUGH_BASE = /\b(flours?|meal|semolina|starch|doughs?|batter|masa|besan|wrappers?)\b/i;
const NOT_DOUGH_BASE = /\b(oatmeal|meal replacement|bone meal|cooked|porridge|pasta|noodles?|spaghetti|macaroni|lasagn\w*|vermicelli|gnocchi|couscous)\b/i;
const STARCH_RULES = new Set(['out:cereal', 'out:maize', 'out:tuber', 'out:chestnut-flour', 'nut:flour', 'out:soy-pulse-processed']);
const UNBAKED = /\b(raw|uncooked|ready-to-bake|frozen|prepacked|doughs?|wrappers?)\b|^pastry,|^puff pastry,? (?:roll|egg)/i;
const READY_DOUGH = /\b(doughs?|pastry|filo|phyllo|batter|wrappers?)\b/i;
export const isDoughBase = (f, e) =>
  !NOT_DOUGH_BASE.test(f.description) &&
  ((STARCH_RULES.has(e.rule) && DOUGH_BASE.test(f.description)) || (!e.class && !e.fvl && READY_DOUGH.test(f.description) && UNBAKED.test(f.description) && !/\bglaze\b/i.test(f.description)));

function main() {
log('→ loading foods…');
const foods = read('src/data/usda-foods.json');
log(`→ classifying ${foods.length} foods…`);
const table = {};
const counts = {};
for (const f of foods) {
  let e = classify(f);
  if (OVERRIDES[f.fdcId]) e = { ...OVERRIDES[f.fdcId], rule: 'override' };
  counts[e.rule] = (counts[e.rule] ?? 0) + 1;
  const entry = {};
  for (const k of ['fvl', 'share', 'oilFvl', 'class', 'group', 'rule']) if (e[k] != null) entry[k] = e[k];
  if (isDoughBase(f, e)) entry.dough = true;
  table[f.fdcId] = entry;
}

const ids = Object.keys(table).sort((a, b) => Number(a) - Number(b));
const lines = ids.map((id) => `  ${JSON.stringify(id)}: ${JSON.stringify(table[id])}`);
writeFileSync(join(ROOT, 'src/data/nutriscore-foods.json'), `{\n${lines.join(',\n')}\n}\n`);
log(`✓ wrote src/data/nutriscore-foods.json (${ids.length} foods)`);
for (const [r, c] of Object.entries(counts).sort((a, b) => b[1] - a[1])) log(`  ${String(c).padStart(5)}  ${r}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
