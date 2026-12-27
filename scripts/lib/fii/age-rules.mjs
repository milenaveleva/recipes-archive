/**
 * Which reviewed CML value (age-values.json) each food reads in each cooking state, for
 * scripts/build-dietary-age.mjs. The first rule whose pattern, category and nutrient test fit the
 * food wins; a food no rule names has no value (unknown, never zero). A rule's `m` maps a cooking
 * method to a key of `values`; `moist` stands for boiled, steamed, blanched and microwaved, `dry`
 * for baked and grilled, `heated` for every method but raw, and `*` for every method. `bake: true`
 * marks a flour, whose baked and fried value depends on what the dish is (`bakes`). `est`
 * marks a value measured on a sister food (wholemeal for white pasta), so it counts as estimated.
 *
 * Left unrated on purpose, since no usable measurement comes near them: soba, quinoa, bulgur,
 * couscous, barley, farro, spelt grain, millet, corn, teff and other boiled grains, dates, raisins,
 * prunes and other dried fruit, dried vegetables, coconut, chestnuts, spices, miso and other
 * fermented pastes, seitan, protein powders, halloumi and ricotta.
 */
const MOIST = ['boiled', 'steamed', 'blanched', 'microwaved'];
const DRY = ['baked', 'grilled'];
export const METHODS = ['raw', ...MOIST, 'fried', ...DRY];
const GROUPS = { moist: MOIST, dry: DRY, heated: [...MOIST, 'fried', ...DRY], '*': METHODS };

const VEG = 'Vegetables and Vegetable Products';
const FRUIT = 'Fruits and Fruit Juices';
const DAIRY = 'Dairy and Egg Products';
const NUT = 'Nut and Seed Products';
const LEG = 'Legumes and Legume Products';
const GRAIN = 'Cereal Grains and Pasta';
const FISH = 'Finfish and Shellfish Products';
const BAKED = 'Baked Products';
const kcal = (f) => f.n.energyKcal ?? 0;
const protein = (f) => f.n.protein_g ?? 0;

/** A watery vegetable roasts moist; a starchy or sweet one browns like a potato. */
const ROASTED = (f) => (kcal(f) >= 50 ? 'roasted vegetable' : 'cooked vegetable');

export const RULES = [
  // --- no protein, no protein-bound CML -------------------------------------------------------
  { re: /^honey|, honey$|honey, /i, cat: ['Sweets'], m: { '*': 'honey' } },
  { re: /jam|marmalade|jelly|preserves/i, cat: ['Sweets'], m: { '*': 'none' } },
  { re: /mayonnaise/i, m: { '*': 'mayonnaise' } },
  { re: /ketchup/i, m: { '*': 'ketchup' } },
  { re: /^butter, (?!.*(nut|almond|peanut))|^butter$|butter, unsalted|ghee|clarified butter/i, cat: [DAIRY, 'Fats and Oils'], m: { '*': 'butter' } },
  { re: /./, test: (f) => f.n.protein_g != null && protein(f) <= 0.5 && !/feta|cheese|chilli|almond/i.test(f.description), not: [VEG, FRUIT], m: { '*': 'none' } },
  { re: /vinegar|coffee, brewed|tea,.*brewed|vegetable broth/i, m: { '*': 'none' } },

  // --- fruit ----------------------------------------------------------------------------------
  { re: /juice/i, cat: [FRUIT], m: { '*': 'juice' } },
  { re: /^olives?,|olive, /i, cat: [FRUIT, VEG], m: { '*': 'olives' } },
  { re: /^bananas?, raw/i, cat: [FRUIT], m: { '*': 'banana' } },
  { re: /^apples?, |^applesauce/i, cat: [FRUIT], test: (f) => kcal(f) < 90, m: { '*': 'apple' } },
  { re: /^oranges?, /i, cat: [FRUIT], m: { '*': 'orange' } },
  { re: /./, cat: [FRUIT], test: (f) => kcal(f) < 230 && !/dried|dry|syrup|candied|canned|sauce/i.test(f.description), m: { '*': 'fresh fruit' } },

  // --- vegetables -----------------------------------------------------------------------------
  { re: /tomato.*(canned|crushed|passata|puree)/i, not: ['Soups, Sauces, and Gravies'], test: (f) => !/paste/i.test(f.description) && kcal(f) < 60, m: { '*': 'tomato, canned' } },
  { re: /tomato.*paste/i, m: { '*': 'tomato paste' } },
  { re: /pasta, spaghetti\/marinara|tomato sauce/i, m: { '*': 'tomato sauce' } },
  { re: /^tomato(es)?[, ]/i, cat: [VEG], test: (f) => kcal(f) < 60, m: { raw: 'raw tomato', moist: 'tomato, cooked', fried: 'tomato, cooked', dry: 'tomato, cooked' } },
  { re: /^potato(es)?[, ]/i, cat: [VEG], test: (f) => kcal(f) < 130 && /raw/i.test(f.description), m: { raw: 'raw vegetable', moist: 'potato, boiled', fried: 'potato, fried', dry: 'potato, roasted' } },
  { re: /gnocchi, from potato/i, m: { moist: 'cooked vegetable', fried: 'cooked vegetable', dry: 'roasted vegetable' } },
  { re: /^peas?, (green|frozen)/i, cat: [VEG], m: { raw: 'raw vegetable', heated: 'peas, boiled' } },
  { re: /edamame/i, m: { '*': 'pulse, boiled' } },
  { re: /^(carrots?|lettuce|peppers?, (sweet|bell))/i, cat: [VEG], test: (f) => kcal(f) < 60, m: (f) => ({ raw: 'raw vegetable, measured', moist: 'cooked vegetable', fried: 'cooked vegetable', dry: ROASTED(f) }) },
  { re: /^mushrooms?|mushroom/i, cat: [VEG], test: (f) => kcal(f) < 60, m: (f) => ({ raw: 'raw vegetable', moist: 'cooked vegetable', fried: 'mushroom, fried', dry: ROASTED(f) }) },
  { re: /./, cat: [VEG], test: (f) => kcal(f) < 160 && protein(f) < 8 && !/dried|dehydrated|powder|flour|chips|kimchi|fried|paste/i.test(f.description), m: (f) => ({ raw: 'raw vegetable', moist: 'cooked vegetable', fried: 'cooked vegetable', dry: ROASTED(f) }) },

  // --- pulses, soy, peanuts -------------------------------------------------------------------
  { re: /peanut butter/i, m: { '*': 'peanut butter' } },
  { re: /^peanuts?,/i, test: (f) => !/flour/i.test(f.description), m: /** a "roasted" record is already browned */ (f) => (/roast/i.test(f.description) ? { '*': 'peanuts, roasted' } : { raw: 'raw nut or seed', moist: 'raw nut or seed', fried: 'peanuts, roasted', dry: 'peanuts, roasted' }) },
  { re: /hummus/i, m: { '*': 'hummus' } },
  { re: /chickpea flour|besan|gram flour/i, bake: true },
  { re: /tofu/i, test: (f) => kcal(f) < 300 && !/yuba|dried/i.test(f.description), m: (f) => (/fried/i.test(f.description) ? { '*': 'tofu, browned' } : /smoked/i.test(f.description) ? { '*': 'tofu, smoked' } : { raw: protein(f) < 8 ? 'tofu, soft' : 'tofu, firm', moist: protein(f) < 8 ? 'tofu, soft' : 'tofu, firm', fried: protein(f) < 8 ? 'tofu, soft, browned' : 'tofu, browned', dry: protein(f) < 8 ? 'tofu, soft, browned' : 'tofu, browned' }) },
  { re: /^tempeh/i, m: { raw: 'tempeh, boiled', moist: 'tempeh, boiled', fried: 'tempeh, browned', dry: 'tempeh, browned' } },
  { re: /milk, soy|soy milk|soya milk/i, test: (f) => kcal(f) < 100, m: { '*': 'soy milk' } },
  { re: /soy "cream"|soy dessert|yogurt\), soy|yogurt, soy/i, m: { '*': 'soy cream or yogurt' } },
  { re: /^beans?, kidney/i, cat: [LEG], m: { '*': 'kidney beans, boiled' } },
  { re: /^(beans?|lentils?|chickpeas?|mung|peas?|lima|broad|soybeans?|cowpeas?|pigeon)[,\s(]/i, cat: [LEG], test: (f) => !/flour|noodle|pasta|sprout|roast|crumb|protein/i.test(f.description), m: { '*': 'pulse, boiled' } },

  // --- nuts and seeds -------------------------------------------------------------------------
  { re: /milk, almond/i, m: { '*': 'almond milk' } },
  { re: /almond butter/i, m: { '*': 'almond butter' } },
  { re: /tahini|sesame butter/i, m: { '*': 'tahini' } },
  { re: /(cashew|hazelnut|walnut|pecan|pistachio|nut) butter/i, cat: [NUT], m: { '*': 'nut butter' } },
  { re: /almond/i, cat: [NUT], test: (f) => kcal(f) > 400 && !/paste/i.test(f.description), m: (f) => (/roast/i.test(f.description) ? { '*': 'almonds, roasted' } : { raw: 'almonds, raw', moist: 'almonds, raw', fried: 'almonds, roasted', dry: 'almonds, roasted' }) },
  { re: /pistachio/i, cat: [NUT], m: (f) => (/roasted/i.test(f.description) ? { '*': 'nut, roasted' } : { raw: 'pistachio, raw', moist: 'pistachio, raw', fried: 'nut, roasted', dry: 'nut, roasted' }) },
  { re: /pecan/i, cat: [NUT], m: (f) => (/roast/i.test(f.description) ? { '*': 'pecans, roasted' } : { raw: 'raw nut or seed', moist: 'raw nut or seed', fried: 'pecans, roasted', dry: 'pecans, roasted' }) },
  { re: /seed|chia|psyllium/i, cat: [NUT], test: (f) => kcal(f) > 350, m: (f) => (/roast|toasted/i.test(f.description) ? { '*': 'seed, roasted' } : { raw: 'raw nut or seed', moist: 'raw nut or seed', fried: 'seed, roasted', dry: 'seed, roasted' }) },
  { re: /walnut|cashew|hazelnut|filbert|macadamia|pine nut|brazil|mixed nuts/i, cat: [NUT], test: (f) => kcal(f) > 400, m: (f) => (/roast/i.test(f.description) ? { '*': 'nut, roasted' } : { raw: 'raw nut or seed', moist: 'raw nut or seed', fried: 'nut, roasted', dry: 'nut, roasted' }) },

  // --- grains and bakes -----------------------------------------------------------------------
  { re: /milk, oat|\boat (milk|drink)/i, m: { '*': 'oat milk' } },
  { re: /granola/i, m: { '*': 'granola' } },
  { re: /puffed.*rice|rice, puffed|rice.*puffed/i, m: { '*': 'puffed rice' } },
  { re: /rice paper|noodles?, brown rice|ramen noodles, brown rice|pasta, brown rice|rice (noodle|vermicelli)/i, m: { raw: 'rice noodles', moist: 'rice noodles', fried: 'rice noodles' } },
  { re: /^noodles?, (egg|whole wheat)/i, est: (f) => !/egg/i.test(f.description), m: { moist: 'egg noodles' } },
  { re: /^(pasta|macaroni|spaghetti)/i, cat: [GRAIN], est: (f) => /whole/i.test(f.description), test: (f) => !/rice|corn|lentil|gluten|bean|pea/i.test(f.description), m: { moist: 'pasta, boiled', dry: 'pasta, boiled', fried: 'pasta, boiled' } },
  { re: /^rice, (?!flour)/i, cat: [GRAIN], test: (f) => kcal(f) > 300, m: { moist: 'rice, boiled', fried: 'rice, fried', dry: 'rice, boiled' } },
  { re: /^(oats?,|oat groats)/i, cat: [GRAIN], m: { raw: 'oats, dry', moist: 'oats, porridge', fried: 'oats, baked', dry: 'oats, baked' } },
  { re: /flour|semolina|polenta|cornmeal|oat bran/i, cat: [GRAIN], test: (f) => kcal(f) > 250 && !/potato|roasted/i.test(f.description), bake: true },
  { re: /cassava.*flour|pizza dough|pastry, filo|wonton wrappers/i, bake: true },
  { re: /^bread, pita|^pita/i, cat: [BAKED], m: { '*': 'pita' } },
  { re: /^tortillas?, (?!grain)/i, cat: [BAKED], m: { '*': 'tortilla' } },
  { re: /bread crumbs, whole-wheat|breadcrumbs/i, m: { raw: 'breadcrumbs, dry', moist: 'breadcrumbs, dry', fried: 'breadcrumbs, browned', dry: 'breadcrumbs, browned' } },
  { re: /rolls/i, cat: [BAKED], test: (f) => /whole/i.test(f.description), m: { '*': 'soft roll' } },
  { re: /baguette/i, cat: [BAKED], m: { '*': 'baguette' } },
  { re: /^bread, white/i, cat: [BAKED], m: { raw: 'bread, white', moist: 'bread, white', fried: 'bread, white, toasted', dry: 'bread, white, toasted' } },
  { re: /^bread, multi|spelt bread/i, cat: [BAKED], est: true, m: { raw: 'bread, wholemeal', moist: 'bread, wholemeal', fried: 'bread, toasted', dry: 'bread, toasted' } },
  { re: /^bread, rye/i, m: { '*': 'bread, rye' } },
  { re: /^bread, (whole|french|brown|wheat, wholemeal)/i, cat: [BAKED], m: { raw: 'bread, wholemeal', moist: 'bread, wholemeal', fried: 'bread, toasted', dry: 'bread, toasted' } },
  { re: /croissant/i, m: { '*': 'croissant' } },
  { re: /puff pastry|pastry, puff/i, m: { dry: 'puff pastry', fried: 'puff pastry', raw: 'puff pastry' } },
  { re: /^rusk/i, m: { '*': 'rusk' } },
  { re: /^crackers, whole/i, m: { '*': 'cracker' } },
  { re: /digestive/i, m: { '*': 'digestive' } },
  { re: /speculoos/i, m: { '*': 'speculoos' } },

  // --- egg and dairy --------------------------------------------------------------------------
  { re: /^egg, whole, raw/i, m: { raw: 'egg, raw', moist: 'egg, boiled', fried: 'egg, fried', baked: 'egg, in a bake', grilled: 'egg, in a bake' } },
  { re: /^egg, white, raw/i, m: { raw: 'egg, raw', moist: 'egg white, boiled', fried: 'egg, fried', dry: 'egg, in a bake' } },
  { re: /^egg, yolk, raw/i, m: { raw: 'egg, raw', moist: 'egg yolk, boiled', fried: 'egg, fried', dry: 'egg, in a bake' } },
  { re: /yogh?ourt|yogh?urt|kefir|buttermilk|curds/i, cat: [DAIRY], test: (f) => !/coconut|soy|fruit|berry/i.test(f.description), m: (f) => (/greek|turkish|strained|curds/i.test(f.description) ? { '*': 'yogurt, strained' } : { '*': 'yogurt' }) },
  { re: /quark|kwark/i, cat: [DAIRY], m: { '*': 'quark' } },
  { re: /mascarpone/i, m: { '*': 'mascarpone' } },
  { re: /cheese, cream|cream cheese/i, cat: [DAIRY], m: { '*': 'cream cheese' } },
  { re: /cottage/i, cat: [DAIRY], m: { '*': 'cottage cheese' } },
  { re: /halloumi|haloumi|ricotta|processed/i, cat: [DAIRY], m: {} },
  { re: /cheese, feta/i, cat: [DAIRY], m: { '*': 'feta' } },
  { re: /mozzarella/i, cat: [DAIRY], m: { '*': 'mozzarella' } },
  { re: /gouda/i, cat: [DAIRY], m: { '*': 'gouda' } },
  { re: /parmesan/i, cat: [DAIRY], m: { '*': 'parmesan' } },
  { re: /pecorino|grana|asiago/i, cat: [DAIRY], m: { '*': 'grating cheese' } },
  { re: /cheese.*brie/i, cat: [DAIRY], m: { '*': 'brie' } },
  { re: /camembert/i, cat: [DAIRY], m: { '*': 'camembert' } },
  { re: /cheddar|edam|emmental|gruy|comt|provolone|swiss|manchego|fontina|maasdam/i, cat: [DAIRY], m: { '*': 'firm cheese' } },
  { re: /goat|burrata|queso|blue|gorgonzola|roquefort|stilton/i, cat: [DAIRY], m: { '*': 'soft cheese' } },
  { re: /^cream|sour cream|crème/i, cat: [DAIRY], m: { '*': 'cream' } },

  // --- fish -----------------------------------------------------------------------------------
  { re: /trout.*smoked/i, cat: [FISH], est: true, m: { '*': 'salmon, smoked' } },
  { re: /salmon.*smoked/i, cat: [FISH], m: { '*': 'salmon, smoked' } },
  { re: /salmon.*canned/i, cat: [FISH], m: { '*': 'salmon, canned' } },
  { re: /(sardine|mackerel).*canned/i, cat: [FISH], est: true, m: { '*': 'tuna, canned' } },
  { re: /tuna.*canned/i, cat: [FISH], m: { '*': 'tuna, canned' } },
  { re: /dried|roe|salted|flakes|paste|surimi|anchov/i, cat: [FISH], m: {} },
  { re: /shrimp|prawn/i, cat: [FISH], m: { raw: 'fish, raw', moist: 'prawns, moist', fried: 'prawns, fried', dry: 'shellfish' } },
  { re: /mollusk|scallop|mussel|clam|oyster|squid|octopus|crab|lobster/i, cat: [FISH], m: { raw: 'fish, raw', heated: 'shellfish' } },
  { re: /^cod|, cod/i, cat: [FISH], m: { raw: 'fish, raw', moist: 'cod, moist', dry: 'cod, baked', fried: 'cod, fried' } },
  { re: /salmon/i, cat: [FISH], m: { raw: 'fish, raw', moist: 'fish, moist', baked: 'fish, baked', grilled: 'fish, grilled', fried: 'salmon, fried' } },
  { re: /./, cat: [FISH], m: { raw: 'fish, raw', moist: 'fish, moist', baked: 'fish, baked', grilled: 'fish, grilled', fried: 'fish, fried' } },

  // --- chocolate ------------------------------------------------------------------------------
  { re: /baking chocolate, unsweetened/i, m: { '*': 'chocolate, unsweetened' } },
  { re: /cocoa, dry powder/i, m: { '*': 'cocoa powder' } },
  { re: /white chocolate/i, m: { '*': 'chocolate, white' } },
  { re: /milk chocolate/i, m: { '*': 'chocolate, milk' } },
  { re: /semisweet|45- ?59|about 50|60-69/i, cat: ['Sweets'], m: { '*': 'chocolate, semisweet' } },
  { re: /dark chocolate|chocolate, dark/i, test: (f) => !/toffee|coated/i.test(f.description), m: { '*': 'chocolate, dark' } },
];

/** The food's rule expanded to `{ method: valueKey, est? }`, `{ bake: true }` for a flour, or null. */
export function ageStatesOf(food) {
  const cat = food.category ?? '';
  const rule = RULES.find((r) => (!r.cat || r.cat.includes(cat)) && !r.not?.includes(cat) && r.re.test(food.description) && (!r.test || r.test(food)));
  if (!rule) return null;
  if (rule.bake) return { bake: true };
  const m = typeof rule.m === 'function' ? rule.m(food) : rule.m;
  const out = {};
  for (const [k, key] of Object.entries(m)) for (const method of GROUPS[k] ?? [k]) out[method] ??= key;
  if (!Object.keys(out).length) return null;
  const est = typeof rule.est === 'function' ? rule.est(food) : !!rule.est;
  return est ? { ...out, est: true } : out;
}
