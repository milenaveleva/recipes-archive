/**
 * The food identities FODMAP values are pooled by. A merged food and a literature food that
 * resolve to the same species share their measured values, scaled by dry matter (an onion
 * powder carries the onion's FODMAPs per gram of solids); a species without any measured value
 * borrows from its botanical family, the grouping in which FODMAP content is shared (Liljebo
 * 2020's compiler rule): the onion family's fructans, the wheat tribe's fructans, the pulses'
 * galacto-oligosaccharides, the stone and pome fruits' sorbitol, the mushrooms' mannitol.
 *
 * SPECIES is ordered: the first pattern that matches a lower-cased food name wins, so the
 * specific names ("spring onion", "sweet potato", "green beans", "buckwheat noodles") come
 * before the general ones. `cat` limits a pattern to names in one USDA category (regex), when
 * the same word names different foods ("rice beans" are pulses). `factor` scales what a
 * species borrows from its family, for a processing step the family's raw foods have not had
 * (yeast-leavened bread keeps about half the flour's fructans, Laurent 2020).
 */

/** [id, family, pattern, options] */
export const SPECIES = [
  // Seed spices, before the vegetables that share their names
  ['spice-seed', 'spice', /\b(celery|fennel|coriander|cumin|caraway|dill|anise|aniseed|mustard|nigella|ajwain|fenugreek) ?seeds?\b|\bseeds?,? (celery|fennel|coriander|cumin|caraway|dill|anise|mustard|fenugreek)\b/],
  // Pasta made without wheat, before the pulses and grains it is made from
  ['pasta-pulse', 'pulse', /\b(lentil|chickpea|pea|bean|edamame|soy) (pasta|spaghetti|penne|fusilli|noodles?|macaroni)\b/],
  ['pasta-gf', 'maize', /\b(gluten[- ]free|corn|maize|quinoa|brown rice|rice) (pasta|spaghetti|penne|fusilli|macaroni|lasagn\w*)\b|\bpasta,? (gluten[- ]free|corn|rice)\b/],
  // Onion family (fructans)
  ['garlic-chive', 'allium', /\b(garlic chives?|chinese chives?|nira)\b/],
  // AFCD's "Shallot" is the Australian name for spring onion (92 % water); wakegi is a leaf onion.
  ['spring-onion', 'allium', /\b(spring onions?|scallions?|green onions?|welsh onions?|negi|salad onions?|wakegi)\b|^shallot, peeled, fresh, raw$/],
  ['chive', 'allium', /\bchives?\b/],
  ['shallot', 'allium', /\bshallots?\b/],
  ['leek', 'allium', /\bleeks?\b/],
  ['wild-garlic', 'allium', /\b(wild garlic|ramsons|bear'?s garlic|gyoja)\b/],
  ['garlic-green', 'allium', /\bgarlic,? (green|scapes?|shoots?)\b|\bgreen garlic\b|\bgarlic (scapes?|shoots?)\b/],
  ['garlic', 'allium', /\bgarlic\b/],
  ['onion', 'allium', /\bonions?\b/],
  // Chicory and thistle family roots (inulin)
  ['jerusalem-artichoke', 'inulin-root', /\b(jerusalem artichokes?|sunchokes?|topinambur)\b/],
  ['artichoke', 'inulin-root', /\bartichokes?\b/],
  ['chicory-root', 'inulin-root', /\bchicory,? root|\bchicory root\b/],
  ['salsify', 'inulin-root', /\b(salsify|scorzonera)\b/],
  ['burdock', 'inulin-root', /\b(burdock|gobo)\b/],
  ['yacon', 'inulin-root', /\byacon\b/],
  ['dandelion', 'inulin-root', /\bdandelion\b/],
  ['cardoon', 'inulin-root', /\bcardoons?\b/],
  // Pulses (galacto-oligosaccharides)
  ['bean-sprout', 'sprout', /\b(bean ?sprouts?|mung bean sprouts?|soybean sprouts?|moyashi)\b/],
  ['green-bean', 'pod', /\b(green|string|snap|french|wax|runner|yardlong|haricots? verts?) beans?\b|\bbeans?,? (green|string|snap|french|wax|runner|yardlong)\b/],
  ['snow-pea', 'pod', /\b(snow ?peas?|sugar ?snap|mange ?tout|mangetout|pea pods?)\b/],
  ['edamame', 'pulse', /\b(edamame|green soybeans?|soybeans?,? green)\b/],
  ['tofu', 'soy-product', /\b(tofu|bean ?curd|aburaage|atsuage|yuba|douhua|okara)\b/],
  ['tempeh', 'soy-product', /\btempeh\b/],
  ['soy-milk', 'soy-product', /\bso(y|ya) (milk|drink|beverage)\b/],
  ['soybean', 'pulse', /\b(soy ?beans?|soya ?beans?|soya\b|kinako|natto)\b/],
  ['chickpea', 'pulse', /\b(chick ?peas?|garbanzos?|bengal gram|chana)\b/],
  ['lentil', 'pulse', /\b(lentils?|masoor|dahl?)\b/],
  ['mung-bean', 'pulse', /\b(mung|green gram|moong)\b/],
  ['urad', 'pulse', /\b(urad|black gram|mungo)\b/],
  ['adzuki', 'pulse', /\b(adzuki|azuki)\b/],
  ['broad-bean', 'pulse', /\b(broad ?beans?|fava|faba)\b/],
  ['lima-bean', 'pulse', /\b(lima|butter) beans?\b/],
  ['cowpea', 'pulse', /\b(cowpeas?|black[- ]?eyed?|blackeye)\b/],
  ['pigeon-pea', 'pulse', /\b(pigeon ?peas?|red gram|toor|tuvar)\b/],
  ['lupin', 'pulse', /\blupin/],
  ['pea-dried', 'pulse', /\b(split peas?|peas?,? (dried|dry|split|mature))\b/],
  ['bean-dried', 'pulse', /\b(beans?|kidney|pinto|navy|haricot|cannellini|borlotti|flageolet|rajma|moth ?beans?|horse gram|rice ?beans?)\b/, { cat: /Legumes/ }],
  ['pea-green', 'pod', /\bpeas?\b/, { cat: /Vegetables/ }],
  ['peanut', 'groundnut', /\b(peanuts?|groundnuts?|ground nut)\b/],
  // Nuts and seeds
  ['cashew', 'nut', /\bcashews?\b/],
  ['pistachio', 'nut', /\bpistachios?\b/],
  ['almond', 'nut', /\balmonds?\b/],
  ['hazelnut', 'nut', /\b(hazelnuts?|filberts?|barcelona nuts?)\b/],
  ['walnut', 'nut', /\bwalnuts?\b/],
  ['pecan', 'nut', /\bpecans?\b/],
  ['macadamia', 'nut', /\bmacadamias?\b/],
  ['brazil-nut', 'nut', /\bbrazil ?nuts?\b/],
  ['pine-nut', 'nut', /\bpine ?nuts?|pignoli|pinon\b/],
  ['chestnut', 'nut', /\bchestnuts?\b(?!.*water)/],
  ['coconut', 'coconut', /\bcoconut\b/],
  ['sesame', 'seed', /\b(sesame|gingelly|tahini|tahina)\b/],
  ['sunflower', 'seed', /\bsunflower\b/],
  ['pumpkin-seed', 'seed', /\b(pumpkin|squash) (seeds?|kernels?)|pepitas?\b/],
  ['flax', 'seed', /\b(flax|linseeds?)\b/],
  ['chia', 'seed', /\bchia\b/],
  ['hemp', 'seed', /\bhemp\b/],
  ['poppy', 'seed', /\bpoppy\b/],
  // Grains
  ['buckwheat', 'pseudocereal', /\b(buckwheat|soba)\b/],
  ['quinoa', 'pseudocereal', /\bquinoa\b/],
  ['amaranth', 'pseudocereal', /\bamaranth\b/, { cat: /Cereal|Nut/ }],
  ['rice-noodle', 'rice', /\brice (noodles?|sticks?|vermicelli|paper)|\bbee ?hoon|\bpho\b/],
  ['rice', 'rice', /\brice\b(?! ?beans?)/],
  ['oat', 'oat', /\boat(s|meal|bran)?\b|\boat\b/],
  ['corn', 'maize', /\b(corn|maize|polenta|hominy|masa|cornmeal|cornflour|sweetcorn)\b/],
  ['millet', 'millet', /\b(millet|bajra|ragi|samai|varagu|fonio)\b/],
  ['sorghum', 'millet', /\b(sorghum|jowar)\b/],
  ['teff', 'millet', /\bteff\b/],
  ['bread-sourdough', 'wheat', /\bsourdough\b/, { factor: 0.3 }],
  ['bread-rye', 'wheat', /\b(rye bread|pumpernickel|bread,? rye|rye,? bread|crispbread)\b/, { factor: 0.5 }],
  ['bread', 'wheat', /\b(bread|rolls?|bagels?|baguettes?|buns?|pita|naan|focaccia|ciabatta|brioche|croissants?|mantou|tortillas?|chapati|roti|crackers?|grissini|breadcrumbs?|croutons?|pastry|wonton)\b/, { factor: 0.5 }],
  ['pasta', 'wheat', /\b(pasta|spaghetti|macaroni|penne|fusilli|lasagn\w*|noodles?|udon|somen|ramen|vermicelli|tagliatelle|linguine|orzo|gnocchi)\b/],
  ['rye', 'wheat', /\brye\b/],
  ['barley', 'wheat', /\b(barley|pearl barley)\b/],
  ['spelt', 'wheat', /\b(spelt|einkorn|emmer|farro|khorasan|kamut|dinkel)\b/],
  ['wheat-bran', 'wheat', /\bwheat ?bran\b/],
  ['wheat-germ', 'wheat', /\bwheat ?germ\b/],
  ['seitan', 'gluten', /\b(seitan|wheat gluten|gluten)\b/],
  ['wheat', 'wheat', /\b(wheat|durum|semolina|bulgur|bulghur|couscous|freekeh|triticale|atta)\b/],
  // Vegetables
  ['sweet-potato', 'root', /\bsweet ?potato(es)?\b|\bkumara\b|\bsatsumaimo\b/],
  ['potato', 'root', /\bpotato(es)?\b/],
  ['cassava', 'root', /\b(cassava|tapioca|manioc|yuca)\b/],
  ['taro', 'root', /\b(taro|dasheen|eddo|satoimo)\b/],
  ['yam', 'root', /\byams?\b/],
  ['beetroot', 'root', /\bbeet(root)?s?\b/],
  ['carrot', 'root', /\bcarrots?\b/],
  ['parsnip', 'root', /\bparsnips?\b/],
  ['celeriac', 'mannitol-veg', /\bceleriac|celery root\b/],
  ['celery', 'mannitol-veg', /\bcelery\b/],
  ['radish', 'brassica', /\b(radish(es)?|daikon)\b/],
  ['turnip', 'brassica', /\b(turnips?|swede|rutabaga)\b/],
  ['cauliflower', 'mannitol-veg', /\bcauliflower\b/],
  ['broccoli', 'brassica', /\b(broccoli|broccolini|rapini)\b/],
  ['brussels-sprout', 'brassica', /\bbrussels? sprouts?\b/],
  ['savoy-cabbage', 'brassica', /\bsavoy\b/],
  ['cabbage', 'brassica', /\b(cabbages?|bok choy|pak choi|kale|collards?|kohlrabi|sauerkraut|kimchi|mustard greens?|mustard,? leaves|komatsuna)\b/],
  ['mushroom', 'mushroom', /\b(mushrooms?|shiitake|shimeji|enoki|maitake|chanterelles?|porcini|ceps?|morels?|oyster|portobello|champignons?|eringi|truffles?|nameko)\b/, { cat: /Vegetables|Spices|Soups/ }],
  ['asparagus', 'other-veg', /\basparagus\b/],
  ['fennel', 'other-veg', /\bfennel\b/],
  ['okra', 'other-veg', /\bokra\b/],
  ['chicory-leaf', 'other-veg', /\b(radicchio|endive|chicory|witlof|whitlof)\b/],
  ['butternut', 'squash', /\bbutternut\b/],
  ['bitter-gourd', 'other-veg', /\b(bitter (gourd|melon)|karela)\b/],
  ['pumpkin', 'squash', /\b(pumpkins?|squash|kabocha|zucchini|courgettes?|marrow|chayote|gourd)\b/],
  ['tomato', 'nightshade', /\btomato(es)?\b/],
  ['pepper', 'nightshade', /(?<!(black|white|pink|long|sichuan|szechuan|sansho) )\b(peppers?|capsicum|paprika|chil(l)?i(es)?|jalape\w+|pimiento)\b(?!corn)/, { cat: /Vegetables|Spices/ }],
  ['eggplant', 'nightshade', /\b(eggplants?|aubergines?|brinjal)\b/],
  ['cucumber', 'other-veg', /\b(cucumbers?|gherkins?)\b/],
  ['lettuce', 'leafy', /\b(lettuce|rocket|arugula|lamb'?s lettuce|watercress|cress)\b/],
  ['spinach', 'leafy', /\b(spinach|chard|silverbeet)\b/],
  ['spirulina', 'microalgae', /\b(spirulina|chlorella)\b/],
  ['agar', 'agar', /\bagar\b/],
  ['kelp-noodle', 'agar', /\bkelp noodles?\b/],
  ['seaweed', 'seaweed', /\b(seaweed|kombu|kelp|wakame|nori|hijiki|agar|dulse|arame|mozuku|laver)\b/],
  // Fruit
  ['apple', 'pome', /\bapples?\b(?!.*\b(custard|rose|wood|star|sugar|cashew)\b)(?<!(custard|rose|wood|star|sugar|cashew) apples?)/],
  ['pear', 'pome', /\bpears?\b(?!.*prickly)/],
  ['quince', 'pome', /\bquinces?\b/],
  ['prune', 'stone', /\bprunes?\b/],
  ['plum', 'stone', /\bplums?\b/],
  ['peach', 'stone', /\bpeach(es)?\b/],
  ['nectarine', 'stone', /\bnectarines?\b/],
  ['apricot', 'stone', /\bapricots?\b/],
  ['cherry', 'stone', /\bcherr(y|ies)\b(?!.*tomato)/],
  ['blackberry', 'berry-sorbitol', /\b(blackberr(y|ies)|boysenberr(y|ies)|dewberr(y|ies))\b/],
  ['avocado', 'other-fruit', /\bavocados?\b/],
  ['lychee', 'other-fruit', /\b(lychees?|litchis?)\b/],
  ['watermelon', 'melon', /\bwatermelons?\b/],
  ['melon', 'melon', /\b(melons?|cantaloupe|honeydew)\b/],
  ['date', 'dried-fruit', /\bdates?\b/, { cat: /Fruit/ }],
  ['fig', 'dried-fruit', /\bfigs?\b/],
  ['raisin', 'dried-fruit', /\b(raisins?|sultanas?|currants?,? (dried|zante))\b/],
  ['grape', 'other-fruit', /\bgrapes?\b(?!fruit)/],
  ['banana', 'other-fruit', /\b(bananas?|plantains?)\b/],
  ['mango', 'other-fruit', /\bmangos?(es)?\b/],
  ['persimmon', 'other-fruit', /\b(persimmons?|kaki)\b/],
  ['pomegranate', 'other-fruit', /\bpomegranates?\b/],
  ['grapefruit', 'citrus', /\bgrapefruits?\b/],
  ['citrus', 'citrus', /\b(oranges?|mandarins?|tangerines?|clementines?|lemons?|limes?|yuzu|pomelo|kumquats?)\b/],
  ['berry', 'berry', /\b(strawberr(y|ies)|raspberr(y|ies)|blueberr(y|ies)|cranberr(y|ies)|lingonberr(y|ies)|currants?|gooseberr(y|ies)|bilberr(y|ies)|cloudberr(y|ies)|elderberr(y|ies))\b/],
  ['guava', 'other-fruit', /\bguavas?\b/],
  ['tamarind', 'other-fruit', /\btamarinds?\b/],
  ['pineapple', 'other-fruit', /\bpineapples?\b/],
  ['kiwi', 'other-fruit', /\bkiwi/],
  ['papaya', 'other-fruit', /\bpapayas?\b/],
  ['passionfruit', 'other-fruit', /\bpassion ?fruit|\bpassion\b/],
];

/** Families that borrow from another family when they have no measured value at all. */
export const FAMILY_FALLBACK = {
  sprout: 'pod', 'soy-product': 'pulse', groundnut: 'nut', coconut: 'nut', pseudocereal: 'millet', oat: 'millet',
  rice: 'millet', maize: 'millet', gluten: 'wheat', 'mannitol-veg': 'other-veg', squash: 'other-veg', nightshade: 'other-veg',
  leafy: 'other-veg', brassica: 'other-veg', root: 'other-veg', pome: 'stone', 'berry-sorbitol': 'berry', melon: 'other-fruit',
  'dried-fruit': 'other-fruit', citrus: 'other-fruit',
};
// microalgae and agar borrow from nothing: their own measured zeros (Tuck 2018) or the category.

const compiled = SPECIES.map(([id, family, re, opts = {}]) => ({ id, family, re, cat: opts.cat ?? null, factor: opts.factor ?? 1 }));

/** The species a food name (and USDA category, when known) resolves to, or null. */
export function speciesOf(name, category = null) {
  // A "with …" clause names an addition, not the food ("black bean sauce, with garlic").
  const s = String(name).toLowerCase().replace(/[,(]?\s*\bwith\b.*$/, '');
  for (const sp of compiled) {
    if (sp.cat && category && !sp.cat.test(category)) continue;
    if (sp.re.test(s)) return sp;
  }
  return null;
}
