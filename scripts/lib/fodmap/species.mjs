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
 * (yeast-leavened bread keeps about half the flour's fructans, Laurent 2020). `derived` marks a species that is
 * itself a drink (soy milk): its drinks lend their values, which other drinks and sauces do not.
 * `borrow` names species whose values come before the family's (a whole spring onion takes the
 * onion bulb's). `prefer` limits a component's species pool to the named sources (an owner rule,
 * `preferNote` saying which); two entries may share an id, so a rule can hold for some names of a
 * species only.
 */

// Any bread, roll, cracker, wrap or pastry; not a sauce, "bread and butter" pickles or breadfruit.
const BREAD = String.raw`(?!.*\b(sauce|pickles?|bread-?fruit)\b).*\b(bread|rolls?|bagels?|baguettes?|buns?|pita|naan|focaccia|ciabatta|brioche|croissants?|mantou|tortillas?|chapati|roti|crackers?|grissini|breadcrumbs?|croutons?|pastry|wonton)\b`;

/** [id, family, pattern, options] */
export const SPECIES = [
  // Yeast is a fungus: no plant fructans or raffinose-family sugars (build-fodmap.mjs), and its
  // sugars come only from yeast records.
  ['yeast', 'yeast', /^(leavening agents?, )?yeast\b|\b(nutritional|brewer'?s|baker'?s|dried|fresh|active dry|instant) yeast\b|\byeast (flakes|extract)\b/],
  // Seed spices, before the vegetables that share their names
  // Fenugreek is a legume: its seed carries pulse GOS, not a seed spice's.
  ['fenugreek', 'pulse', /\bfenugreek\b(?!,? (leaves|greens))/],
  ['spice-seed', 'spice', /\b(celery|fennel|coriander|cumin|caraway|dill|anise|aniseed|mustard|nigella|ajwain),? ?seeds?\b|\bseeds?,? (celery|fennel|coriander|cumin|caraway|dill|anise|mustard)\b/],
  // Gels and algae sold as noodles, before the wheat pasta and noodles they are named after
  ['spirulina', 'microalgae', /\b(spirulina|chlorella)\b/],
  ['agar', 'agar', /\bagar\b/],
  ['kelp-noodle', 'agar', /\bkelp noodles?\b|\b(konjac|konnyaku|shirataki)\b/],
  // Squash named after pasta, potato dumplings named as pasta
  ['pumpkin', 'squash', /\bspaghetti squash\b|\bsquash\b.*\bspaghetti\b/],
  ['gnocchi', 'root', /\bgnocchi\b/],
  // Starch noodles (mung bean or sweet potato starch), before the pulses they are named after
  ['rice-noodle', 'rice', /\b(glass|cellophane|bean thread|mung bean|starch) noodles?\b|\bnoodles?,? (glass|cellophane|bean thread)\b|\b(harusame|dangmyeon|fensi)\b/],
  // Pasta made without wheat, before the pulses and grains it is made from
  ['pasta-pulse', 'pulse', /\b(lentil|chickpea|pea|bean|edamame|soy) (pasta|spaghetti|penne|fusilli|noodles?|macaroni)\b/],
  ['pasta-gf', 'maize', /^(?=.*\bgluten[- ]free\b).*\b(pasta|spaghetti|penne|fusilli|macaroni|lasagn\w*|noodles?)\b|\b(corn|maize|quinoa|brown rice|rice) (pasta|spaghetti|penne|fusilli|macaroni|lasagn\w*)\b|\bpasta,? (corn|rice|quinoa)\b/],
  // Onion family (fructans)
  ['garlic-chive', 'allium', /\b(garlic chives?|chinese chives?|nira)\b/],
  // The green parts of spring onion and leek hold no detectable fructan (Muir 2007), unlike their
  // bulbs, and the spring-onion greens are the low-FODMAP swap for onion (Iacovou 2015): each is its
  // own species, which neither takes nor lends the bulb's value.
  ['spring-onion-green', 'allium', /\bonions?, young green, tops only\b|\bonions?, spring,? (leaves|greens?|tops?)\b|\b(spring onions?|scallions?|green onions?|welsh onions?|negi)[, ]+(greens?|green tops?|tops?( only)?|green parts?|leaves|leaf[- ]type)\b|\bgreen (parts?|tops?) of (spring onions?|scallions?|green onions?)\b|\bha-?negi\b/],
  ['leek-green', 'allium', /\bleeks?,? (leaves|greens?|green (parts?|tops?)|tops?)\b|\bgreen (parts?|tops?) of leeks?\b/],
  // AFCD's "Shallot" is the Australian name for spring onion (92 % water); wakegi is a leaf onion.
  // A whole spring onion (bulb and leaves) borrows the onion bulb's values, never the allium
  // family's, whose median is lifted by garlic, shallot and chives.
  ['spring-onion', 'allium', /\b(spring onions?|scallions?|green onions?|welsh onions?|negi|salad onions?|wakegi)\b|^shallot, peeled, fresh, raw$/, { borrow: ['onion'] }],
  // Chives follow the direct assay, which finds no fructan (Muir 2007) and agrees with their low
  // Monash rating; the compilation's 6.5 g is the top of a range that starts at not detected.
  ['chive', 'allium', /\bchives?\b/, { prefer: { fructan_g: ['muir-2007'] }, preferNote: 'the direct assay, in line with the Monash low rating' }],
  ['shallot', 'allium', /\bshallots?\b/],
  ['leek', 'allium', /\bleeks?\b/],
  ['wild-garlic', 'allium', /\b(wild garlic|ramsons|bear'?s garlic|gyoja)\b/],
  ['garlic-green', 'allium', /\bgarlic,? (green|scapes?|shoots?)\b|\bgreen garlic\b|\bgarlic (scapes?|shoots?)\b/],
  ['garlic', 'allium', /\bgarlic\b/],
  ['onion', 'allium', /\bonions?\b/],
  // Chicory and thistle family roots (inulin)
  ['jerusalem-artichoke', 'inulin-root', /\b(jerusalem[- ]artichokes?|artichokes?,? jerusalem|sunchokes?|topinambur)\b/],
  ['artichoke', 'inulin-root', /\bartichokes?\b/],
  ['chicory-root', 'inulin-root', /\bchicory,? root|\bchicory root\b/],
  ['salsify', 'inulin-root', /\b(salsify|scorzonera)\b/],
  ['burdock', 'inulin-root', /\b(burdock|gobo)\b/],
  ['yacon', 'inulin-root', /\byacon\b/],
  ['dandelion', 'inulin-root', /\bdandelion,? (root|coffee)\b/],
  ['dandelion-leaf', 'leafy', /\bdandelion\b/],
  ['cardoon', 'inulin-root', /\bcardoons?\b/],
  // Pulses (galacto-oligosaccharides)
  ['bean-sprout', 'sprout', /\b(bean ?sprouts?|mung bean sprouts?|soybean sprouts?|moyashi)\b|\bsprouted (mung|soy|lentils?|chickpeas?|beans?)\b|\b(mung|soy) ?beans?,?.*\bsprouted\b|\bsprouts?,? (mung|soy)/],
  // Pod beans grown to maturity and sold dry (flageolet, French, runner) are pulses; a dried green
  // pod, filed under vegetables, is not. Mature yardlong beans are cowpeas.
  ['cowpea', 'pulse', /\byardlong beans?\b.*\b(mature|dried|dry)\b/, { cat: /Legumes/ }],
  ['bean-dried', 'pulse', /\bflageolets?\b|\b(french|runner|wax) beans?\b.*\b(mature|dried|dry)\b|\bbeans?,? (french|runner|wax)\b.*\b(mature|dried|dry)\b/, { cat: /Legumes/ }],
  ['green-bean', 'pod', /\b(green|string|snap|french|wax|runner|yardlong|haricots? verts?) beans?\b|\bbeans?,? (green|string|snap|french|wax|runner|yardlong)\b/],
  ['snow-pea', 'pod', /\b(snow ?peas?|peas?, (snow|edible[- ]podded)|sugar ?snap|mange ?tout|mangetout|pea pods?)\b/],
  ['edamame', 'pulse', /\b(edamame|green soybeans?|soybeans?,? green)\b/],
  ['tofu-silken', 'soymilk', /\b(silken|silky|soft|kinugoshi) tofu\b|\btofu,? (silken|silky|soft)\b|\bdouhua\b/],
  ['tofu', 'soy-product', /\b(tofu|bean ?curd|aburaage|atsuage|yuba|douhua|okara)\b/],
  ['tempeh', 'soy-product', /\btempeh\b/],
  ['soy-milk', 'soymilk', /\bso(y|ya)[- ]["“]?(milk|drink|beverage|yog\w*|cream|cuisine|dessert)\b|\bso(y|ya)-based\b/, { derived: true }],
  ['soybean', 'pulse', /\b(soy ?beans?|soya ?beans?|soya\b|kinako|natto)\b/],
  ['chana-dal', 'pulse', /\b(chana dal|chickpeas?,? split|split chickpeas?|bengal gram,? dal)\b/],
  ['chickpea', 'pulse', /\b(chick ?peas?|garbanzos?|bengal gram|chana)\b/],
  ['lentil', 'pulse', /\b(lentils?|masoor|dahl?)\b/],
  ['mung-bean', 'pulse', /\b(mung|green gram|moong)\b/],
  ['urad', 'pulse', /\b(urad|black gram|mungo)\b/],
  ['adzuki', 'pulse', /\b(adzuki|azuki)\b/],
  ['broad-bean', 'pulse', /\b(broad ?beans?|beans?,? broad|fava|faba)\b/],
  ['lima-bean', 'pulse', /\b(lima|butter) beans?\b|\bbeans?,? (lima|butter)\b/],
  ['cowpea', 'pulse', /\b(cowpeas?|black[- ]?eyed?|blackeye)\b/],
  ['pigeon-pea', 'pulse', /\b(pigeon ?peas?|red gram|toor|tuvar)\b/],
  ['lupin', 'pulse', /\blupin/],
  ['pea-dried', 'pulse', /\b(split peas?|peas?,? (dried|dry|split|mature))\b/],
  ['bean-dried', 'pulse', /\b(beans?|kidney|pinto|navy|haricot|cannellini|borlotti|flageolet|rajma|moth ?beans?|horse gram|rice ?beans?)\b/, { cat: /Legumes/ }],
  ['pea-green', 'pod', /\bpeas?\b/, { cat: /Vegetables/ }],
  ['peanut', 'groundnut', /\b(peanuts?|groundnuts?|ground nut)\b/],
  // Nuts and seeds
  ['cashew', 'nut-gos', /\bcashews?\b/],
  ['pistachio', 'nut-gos', /\bpistachios?\b/],
  ['almond', 'nut', /\balmonds?\b/],
  ['hazelnut', 'nut', /\b(hazelnuts?|filberts?|barcelona nuts?)\b/],
  ['walnut', 'nut', /\bwalnuts?\b/],
  ['pecan', 'nut', /\bpecans?\b/],
  ['macadamia', 'nut', /\bmacadamias?\b/],
  ['brazil-nut', 'nut', /\bbrazil ?nuts?\b/],
  ['pine-nut', 'nut', /\bpine ?nuts?|pignoli|pinon\b/],
  ['chestnut', 'nut', /\bchestnuts?\b(?!.*(water|mushroom))/],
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
  ['rice-noodle', 'rice', /\brice (noodles?|sticks?|vermicelli|paper)|\bnoodles?,? rice\b|\bbee ?hoon|\bpho\b/],
  // Miso named without its koji grain is rice miso, the common kind; the miso condiments are barley koji.
  ['rice', 'rice', /^(miso|sumiso|karashi sumiso)\b(?!.*\b(barley|mugi|soy ?beans?|mame|hatcho|sesame|goma)\b)/],
  ['barley', 'wheat', /\b(kinzanji|hishio) miso\b/],
  ['rice', 'rice', /\brice\b(?! ?beans?)/],
  ['oat', 'oat', /\boat(s|meal|bran)?\b|\boat\b/],
  ['sweetcorn', 'sweetcorn', /\b(sweet ?corn|corn,? sweet|baby corn|corn,? baby|corn on the cob)\b/],
  ['corn', 'maize', /\b(corn|maize|polenta|hominy|masa|cornmeal|cornflour)\b/],
  ['millet', 'millet', /\b(millet|bajra|ragi|samai|varagu|fonio)\b/],
  ['sorghum', 'millet', /\b(sorghum|jowar)\b/],
  ['teff', 'millet', /\bteff\b/],
  ['bread-sourdough', 'wheat', /\bsourdough\b/, { factor: 0.3 }],
  ['bread-rye', 'wheat', /\b(rye bread|pumpernickel|bread,? rye|rye,? bread|crispbread)\b/, { factor: 0.5 }],
  // Bread flour, chapati flour and pastry flour are flours, not breads.
  ['wheat', 'wheat', /^(?!.*\b(gluten[- ]free|bread ?crumbs?|tortillas?)\b)(flours?|wheat flours?|grains, wheat flour)\b.*\b(bread|pastry|chapati|rolls?)\b/],
  // A gluten-free bread is made of rice, maize or tapioca flour: it neither takes nor lends a wheat bread's values.
  ['bread-gf', 'maize', new RegExp(`^(?=.*\\b(gluten|grain)[- ]free\\b)${BREAD}`)],
  // Wholegrain wheat breads hold more fructan than white ones. The brown soda bread of the sources is a wheatmeal bread.
  ['bread-wholegrain', 'wheat', new RegExp(`^(?=.*\\b(whole[- ]?(wheat|meal|grain)|graham|soda,? brown)\\b)${BREAD}`), { factor: 0.5 }],
  ['bread', 'wheat', new RegExp(`^${BREAD}`), { factor: 0.5 }],
  ['pasta', 'wheat', /^(?!.*\bsauce\b).*\b(pasta|spaghetti|macaroni|penne|fusilli|lasagn\w*|noodles?|udon|somen|ramen|vermicelli|tagliatelle|linguine|orzo)\b/],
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
  ['cabbage', 'brassica', /\b(cabbages?|bok choy|pak choi|kale|collards?|kohlrabi|sauerkraut|kimchi|mustard greens?|mustard,? leaves|komatsuna|choy sum|choi sum)\b/],
  ['agaricus', 'mushroom', /\b(button|white|brown|cremini|crimini|common|swiss brown|chestnut) mushrooms?\b|\bmushrooms?,? (white|brown|button|italian|cremini|crimini|portabell[ao]|portobell[ao]|common|champignon)\b|\b(portobell[ao]|portabell[ao]|champignons?|agaricus)\b/, { cat: /Vegetables|Spices|Soups/ }],
  ['mushroom', 'mushroom', /\b(mushrooms?|shiitake|shimeji|enoki|maitake|chanterelles?|porcini|ceps?|morels?|oyster mushrooms?|mushrooms?,? oyster|eringi|truffles?|nameko|wood ?ears?|cloud ears?|kikurage)\b/, { cat: /Vegetables|Spices|Soups/ }],
  ['asparagus', 'other-veg', /^(?!.*\broots?\b).*\basparagus\b/],
  ['fennel', 'other-veg', /\bfennel\b/],
  ['okra', 'other-veg', /\bokra\b/],
  // Ginger and rhubarb stand alone: no other food lends to or borrows from them.
  // Candied, crystallised, pickled, preserved, stem (in syrup) and sushi ginger are sugar- or
  // vinegar-cured products, and a ginger sauce or dressing is mostly other things: none is the root.
  ['ginger', 'ginger', /^(?!.*\b(candied|crystalli[sz]ed|pickled|preserved|stem|sushi) ginger\b)(?!.*\b(sauces?|dressings?)\b).*\bginger\b(?!,? ?(ale|beer|bread|snaps?|nuts?|cookies?|biscuits?|cake|candied|crystalli[sz]ed|pickled|preserved|in syrup|sweet vinegar))(?!.*\b(ale|beer|bread|snaps?|cookies?|biscuits?|cake)\b)/],
  ['rhubarb', 'rhubarb', /\brhubarb\b/],
  ['chicory-leaf', 'other-veg', /\b(radicchio|endive|chicory|witlof|whitlof)\b/],
  // Kabocha and the other dense Cucurbita maxima squashes (Hokkaido, red kuri, Japanese pumpkin)
  // are their own species: they hold about 75 % water against about 90 % in the watery pumpkins
  // and butternut, so a pumpkin value scaled to their dry matter would be another variety's.
  ['kabocha', 'squash', /\b(kabocha|hokkaido|red kuri|japanese pumpkin)\b/],
  ['butternut', 'squash', /\bbutternut\b/],
  ['bitter-gourd', 'other-veg', /\b(bitter (gourd|melon)|karela)\b/],
  ['zucchini', 'squash', /\b(zucchini|courgettes?|summer squash|squash,? summer|marrows?|chayote|pattypan)\b/],
  ['pumpkin', 'squash', /\b(pumpkins?(?! pie spice)|squash|kabocha|hokkaido|red kuri|gourd)\b/],
  ['tomato', 'nightshade', /(?<!tree[- ])\btomato(es)?\b/],
  ['pepper', 'nightshade', /(?<!(black|white|pink|long|sichuan|szechuan|sansho) )\b(peppers?|capsicum|paprika|chil(l)?i(es)?|jalape\w+|pimiento)\b(?!corn|,? (black|white|pink|sichuan|szechuan|long)\b)/, { cat: /Vegetables|Spices/ }],
  ['eggplant', 'nightshade', /\b(eggplants?|aubergines?|brinjal)\b/],
  ['cucumber', 'other-veg', /\b(cucumbers?|gherkins?)\b/],
  ['lettuce', 'leafy', /\b(lettuce|rocket|arugula|lamb'?s lettuce|watercress|cress)\b/],
  ['spinach', 'leafy', /\b(spinach|chard|silverbeet)\b/],
  // Brown kelps store mannitol (Laminaria about a fifth of dry matter); red and green seaweeds do not.
  ['kombu', 'brown-seaweed', /\b(kombu|kelp|laminaria|saccharina)\b/],
  ['wakame', 'brown-seaweed', /\b(wakame|mekabu|hijiki|arame|mozuku|alaria)\b/],
  ['seaweed', 'seaweed', /\b(seaweed|nori|dulse|laver|aonori)\b/],
  // Fruit
  ['apple', 'pome', /\bapples?\b(?! bananas?\b)(?!.*\b(custard|rose|wood|star|sugar|cashew)\b)(?<!(custard|rose|wood|star|sugar|cashew)[- ]apples?)/],
  ['pear', 'pome', /\bpears?\b(?!.*prickly)/],
  ['quince', 'pome', /\bquinces?\b/],
  ['prune', 'stone', /\bprunes?\b/],
  ['plum', 'stone', /\bplums?\b/],
  ['peach', 'stone', /\bpeach(es)?\b/],
  ['nectarine', 'stone', /\bnectarines?\b/],
  ['apricot', 'stone', /\bapricots?\b/],
  ['cherry', 'stone', /\bcherr(y|ies)\b(?!.*tomato)/],
  ['blackberry', 'berry-sorbitol', /\b(blackberr(y|ies)|boysenberr(y|ies)|dewberr(y|ies))\b/],
  ['olive', 'olive', /\bolives?\b/],
  ['avocado', 'other-fruit', /\bavocados?\b/],
  ['lychee', 'other-fruit', /\b(lychees?|litchis?)\b/],
  ['longan', 'other-fruit', /\blongans?\b/],
  ['rambutan', 'other-fruit', /\brambutans?\b/],
  ['durian', 'other-fruit', /\bdurians?\b/],
  ['carambola', 'other-fruit', /\b(carambolas?|star ?fruit)\b/],
  ['dragon-fruit', 'other-fruit', /\b(dragon ?fruit|pitaya|pitahaya)\b/],
  ['custard-apple', 'other-fruit', /\b(custard[- ]apples?|cherimoyas?|sugar[- ]apples?|sweetsops?)\b/],
  ['mulberry', 'other-fruit', /\bmulberr(y|ies)\b/],
  ['medlar', 'pome', /\bmedlars?\b/],
  ['tamarillo', 'nightshade', /\b(tamarillos?|tree[- ]tomato(es)?)\b/],
  ['watermelon', 'melon', /\bwatermelons?\b/],
  ['melon', 'melon', /\b(melons?|cantaloupe|honeydew)\b/],
  ['date', 'dried-fruit', /\bdates?\b/, { cat: /Fruit/ }],
  ['fig', 'dried-fruit', /\bfigs?\b/],
  ['raisin', 'dried-fruit', /\b(raisins?|sultanas?|currants?,? (dried|zante))\b/],
  ['grape', 'other-fruit', /\bgrapes?\b(?!fruit)/],
  // Banana fructan: the owner's policy is to follow Monash's rating of a ripe banana as high in
  // fructans, above what most direct assays find (0.1–0.2 g per 100 g). It holds for the ripe
  // fruit, raw or dried (the same fruit without its water); plantain, firm or unripe banana, chips
  // and flour, which are made of unripe fruit, take every source.
  ['banana', 'other-fruit', /\bplantains?\b|\bbananas?\b.*\b(chips?|flour|firm|unripe|underripe|green)\b|\b(firm|unripe|underripe|green) bananas?\b/],
  ['banana', 'other-fruit', /\bbananas?\b/, { prefer: { fructan_g: ['neyrinck-2020'] }, preferNote: 'owner policy: the ripe fruit follows the Monash high-fructan rating' }],
  ['mango', 'other-fruit', /\bmangos?(es)?\b/],
  ['persimmon', 'other-fruit', /\b(persimmons?|kaki)\b/],
  ['pomegranate', 'other-fruit', /\bpomegranates?\b/],
  ['grapefruit', 'citrus', /\bgrapefruits?\b/],
  ['citrus', 'citrus', /\b(oranges?|mandarins?|tangerines?|clementines?|lemons?|limes?|yuzu|pomelo|kumquats?)\b(?! ?(grass|balm|verbena|myrtle|thyme|leaves|leaf))/],
  ['cranberry', 'berry', /\b(cranberr(y|ies)|lingonberr(y|ies))\b/],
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
  sprout: 'pod', soymilk: 'soy-product', 'soy-product': 'pulse', groundnut: 'nut', 'nut-gos': 'nut', coconut: 'nut', sweetcorn: 'other-veg', pseudocereal: 'millet', oat: 'millet',
  rice: 'millet', maize: 'millet', gluten: 'wheat', 'mannitol-veg': 'other-veg', squash: 'other-veg', nightshade: 'other-veg',
  leafy: 'other-veg', brassica: 'other-veg', root: 'other-veg', pome: 'stone', 'berry-sorbitol': 'berry', melon: 'other-fruit',
  'dried-fruit': 'other-fruit', citrus: 'other-fruit',
};
// microalgae, agar, seaweeds and olives borrow from nothing: their own measured values or the category.

const compiled = SPECIES.map(([id, family, re, opts = {}]) => ({
  id, family, re, cat: opts.cat ?? null, factor: opts.factor ?? 1, derived: opts.derived ?? false,
  borrow: opts.borrow ?? [],
  prefer: opts.prefer ?? null, preferNote: opts.preferNote ?? null,
}));

/** The species a food name (and USDA category, when known) resolves to, or null. */
export function speciesOf(name, category = null) {
  // A "with …" or "without …" clause names an addition or an absence, not the food
  // ("black bean sauce, with garlic", "mixed nuts, without peanuts").
  const s = String(name).toLowerCase().replace(/[,(]?\s*\bwith(out)?\b.*$/, '');
  for (const sp of compiled) {
    if (sp.cat && category && !sp.cat.test(category)) continue;
    if (sp.re.test(s)) return sp;
  }
  return null;
}
