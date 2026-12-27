/**
 * Mixed products made with onion or garlic: sauces, broths and stocks, bouillon, curry pastes,
 * pesto, salsa, ketchup and spice blends. No table or paper measures their fructans, so
 * scripts/build-fodmap.mjs estimates each one by recipe calculation (Liljebo 2020's rule for
 * composite foods): the product's own value (its species or category, as for any food) plus its
 * assumed share of each allium ingredient times that ingredient's measured value in the pools
 * (the species median per gram of dry matter, at the species' fresh or dry water).
 *
 * COMPOSITES is ordered: the first pattern that matches the lower-cased full name wins. Each
 * share is grams of the ingredient, as it goes in (fresh bulb or dried powder), per 100 g of the
 * product as sold. `basis` says where the share comes from: a typical recipe or the ingredient
 * order of product labels. A strained broth keeps the onion's fructans, which are water-soluble.
 *
 * Ingredient keys: onion, garlic, shallot, spring-onion and leek (fresh), onion-powder,
 * garlic-powder and leek-dry (dried).
 */

/** Ingredient key → [species id, water class]. */
export const INGREDIENTS = {
  onion: ['onion', 'fresh'],
  garlic: ['garlic', 'fresh'],
  shallot: ['shallot', 'fresh'],
  'spring-onion': ['spring-onion', 'fresh'],
  'onion-powder': ['onion', 'dry'],
  'garlic-powder': ['garlic', 'dry'],
  leek: ['leek', 'fresh'],
  'leek-dry': ['leek', 'dry'],
};

/** Names that say the product is made without alliums, or that are dishes rather than products. */
export const NOT_COMPOSITE = /\b(low[- ]fodmap|onion[- ]free|garlic[- ]free|without (onions?|garlic)|dashi|tucupi|passata|tomato paste|mentsuyu|egg pasta|fricassee|beans?\b.*\b(tomato|chil[il]i?) sauce|baked beans|soup mix)\b/;

/** [id, pattern, shares, basis] */
export const COMPOSITES = [
  // Frozen and canned vegetable mixes that name an allium among other vegetables: the allium is
  // one of the listed vegetables, taken as an equal part unless the label gives the order.
  ['peas-and-onions', /\bpeas and onions\b/, { onion: 20 }, 'label: peas with small whole onions, about one part onion to four of peas'],
  ['mix-potato-onion', /\bvegetable mix, potato-onion\b/, { onion: 30 }, 'label: diced potato with onion, potato first'],
  ['mix-three-onion', /\bvegetable mix, root vegetables, carrot-swede-onion\b/, { onion: 33 }, 'label: three vegetables in equal parts'],
  ['mix-four-leek', /\bcarrot-swede-celeriac-leek\b|\bvegetable mix w\/ carrot parsnip leek celeriac\b/, { leek: 25 }, 'label: four vegetables in equal parts'],
  ['mix-five-onion', /^swede, carrot, celeriac root, onion, parsnip\b|^spring vegetables, frozen\b.*\bonions\b/, { onion: 20 }, 'label: five vegetables in equal parts'],
  ['mix-five-leek', /^potato, carrot, celeriac root, swede, leek\b/, { leek: 20 }, 'label: five vegetables in equal parts'],
  // Seasoning salts and blends (dry)
  ['ginger-garlic-paste', /\bginger[- ]garlic paste\b/, { garlic: 50 }, 'recipe: equal parts ginger and garlic ground with a little oil and salt'],
  ['garlic-salt', /\bgarlic salt\b/, { 'garlic-powder': 25 }, 'recipe: 3 parts salt to 1 part garlic powder'],
  ['onion-salt', /\bonion salt\b/, { 'onion-powder': 25 }, 'recipe: 3 parts salt to 1 part onion powder'],
  ['umami-seasoning', /\bumami seasoning \(mushroom and onion/, { 'onion-powder': 15, 'garlic-powder': 10 }, 'label: onion and garlic follow salt and mushroom'],
  ['taco-seasoning', /\b(taco|fajita|burrito) (seasoning|spice)|\btaco spice mix\b/, { 'onion-powder': 10, 'garlic-powder': 8 }, 'recipe: onion and garlic powder about a tenth each of the chili-cumin blend'],
  ['cajun-seasoning', /\b(cajun|creole) (seasoning|spice)/, { 'onion-powder': 10, 'garlic-powder': 10 }, 'recipe: onion and garlic powder about a tenth each'],
  ['chili-powder-blend', /^spices, chili powder$/, { 'garlic-powder': 5 }, 'label: the US chili powder blend (chili, cumin, oregano, garlic), garlic after the herbs'],
  ['curry-roux', /\bcurry roux\b/, { 'onion-powder': 3, 'garlic-powder': 1 }, 'label: onion and garlic powder after the flour, fat and spices'],
  ['kimchi-base', /\bkimchi seasoning\b/, { garlic: 10, onion: 5 }, 'recipe: kimchi paste of chili, garlic, onion and fish sauce'],
  ['shacha', /\bshacha\b/, { shallot: 10, garlic: 5 }, 'recipe: dried shrimp, fish, fried shallot and garlic in oil'],
  // Garlic sauces, before the broth one of them is made with
  ['aioli', /\b(aioli|aïoli|rouille|garlic sauce|garlic hot sauce)\b/, { garlic: 5 }, 'recipe: garlic mayonnaise or garlic-chili sauce, about 4 cloves per 250 g'],
  // The house stock cube (scripts/build-alnatura-stock.mjs), from its label: onion 6.5 % as dried
  // onion, plus its fried onion (after the leek, taken as 2 g dried onion); leek between the 3.7 %
  // carrot and the fried onion (3 g dried); garlic after the dried herbs (0.5 g dried). The broth
  // made from it is one 11 g cube in 500 g water, the same shares × 11 / 511.
  ['alnatura-stock-broth', /^vegetable broth, prepared from alnatura\b/, { 'onion-powder': 8.5 * 11 / 511, 'leek-dry': 3 * 11 / 511, 'garlic-powder': 0.5 * 11 / 511 }, 'label: the house stock cube below, one 11 g cube per 500 g water'],
  ['alnatura-stock-cube', /^stock cube, vegetable\b.*\balnatura\b/, { 'onion-powder': 8.5, 'leek-dry': 3, 'garlic-powder': 0.5 }, 'label: onion 6.5 % (dried) and fried onion about 2 g, leek about 3 g dried, garlic about 0.5 g dried'],
  // Bouillon and stock made up to strength, then dry (cubes, powders, pastes, granules)
  ['broth-prepared', /\b(bouillon|stock|broth)\b.*\b(reconstituted|prepared|dissolved|rte|ready)\b/, { onion: 3, garlic: 0.3 }, 'recipe: a bouillon or stock made up to drinking strength, as the liquid broths below'],
  ['bouillon-dry', /\b(bouillon|stock|broth)\b.*\b(cubes?|powder|granulated|dehydrated|paste|base|concentrated|gel)\b|\b(cubes?|powder|granulated|dehydrated)\b.*\b(bouillon|stock|broth)\b|\bstock (cubes?|gel)\b|\bbouillon (cube|powder)\b/, { 'onion-powder': 4, 'garlic-powder': 1 }, 'label: onion powder 2–5 % on bouillon cubes and powders, garlic powder less'],
  // Liquid broth, stock, bouillon and soup
  ['onion-soup', /\bonion soup\b/, { onion: 20 }, 'recipe: French onion soup, about 1 kg onion per 5 l'],
  ['broth', /\b(broth|stock|bouillon|consomm[eé])\b/, { onion: 3, garlic: 0.3 }, 'recipe: about 1 part mirepoix (half onion) to 12 parts water, strained; a little garlic'],
  ['soup', /\bsoup\b(?!.*\b(beer|wine|fruit|sweet)\b)(?<!\b(beer|wine) soup)/, { onion: 3, garlic: 0.3 }, 'recipe: onion sweated as the base of a soup'],
  // Curry pastes and sauces
  ['curry-paste-indian', /\bpaste, indian|\bcurry paste, mild, tikka|\bindian[- ]style curry paste/, { garlic: 5, onion: 5 }, 'recipe: Indian curry pastes, garlic and onion among the first ingredients'],
  ['curry-paste', /\bcurry paste\b|\bpaste,? (green|red|yellow|massaman|panang) curry\b/, { shallot: 12, garlic: 8 }, 'recipe: Thai curry paste, pounded chili, shallot, garlic, lemongrass and galangal'],
  ['curry-sauce', /\b(curry sauce, warm|indian[- ]style sauce|cook in, korma|korma|tikka masala|butter chicken|rogan josh|simmer for chicken|simmer, commercial)\b|\bcurry sauce\b(?!, cold)/, { onion: 8, garlic: 1.5 }, 'recipe: onion-based Indian gravy'],
  ['yakiniku', /\byakiniku sauce\b|\bkorean-style barbecue sauce\b/, { onion: 5, garlic: 3 }, 'label: soy, sugar, apple, onion and garlic'],
  ['barbecue', /\b(barbe(c|q)ue|bbq)\b(?!.*mayonnaise)|\bsteak sauce\b|\bburger sauce\b/, { 'onion-powder': 0.5, 'garlic-powder': 0.3 }, 'label: onion and garlic powder after the tomato, sugar and vinegar'],
  // Pesto, salsa, tomato and pasta sauces
  ['pesto', /\bpesto\b/, { garlic: 2 }, 'recipe: pesto alla genovese, 1–2 garlic cloves per 100 g basil'],
  ['pico-de-gallo', /\bpico de gallo\b/, { onion: 15, garlic: 0.5 }, 'recipe: fresh tomato, onion, chili and coriander'],
  ['salsa', /\bsalsa\b|\btaco sauce\b/, { onion: 8, garlic: 1 }, 'label: jarred salsa, onion after tomato and peppers'],
  ['ketchup', /\b(ketchup|catsup)\b/, { 'onion-powder': 0.4, 'garlic-powder': 0.1 }, 'label: onion and garlic powder after salt and spices'],
  ['chili-sauce-tomato', /\bchil[il]i? sauce,? (w\/ |with )?tomato|\btomato chil[il]i? sauce\b|\bchil[il]i sauce, tomato-based\b/, { 'onion-powder': 1, 'garlic-powder': 0.1 }, 'label: US chili sauce, a chunky ketchup with onion'],
  ['tomato-sauce-onion', /\btomato\b.*\bsauce\b.*\bwith onions?\b/, { onion: 8, garlic: 0.5 }, 'label: tomato sauce with onion as the second ingredient'],
  ['tomato-sauce-canned', /\btomato(,| products, canned,)? sauce,? canned\b|\btomato products, canned, sauce\b/, { 'onion-powder': 0.3, 'garlic-powder': 0.1 }, 'label: US canned tomato sauce (tomato purée, salt, spices, onion and garlic powder)'],
  ['tomato-sauce', /\b(tomato sauce|sauce, tomato|pasta sauce|sauce, pasta(?!, (four cheese|cheese or cream))|pizza sauce|sauce, pizza|marinara|napoletana|bolognese|basque-style sauce|cook in, tomato)\b/, { onion: 5, garlic: 1 }, 'recipe: Italian tomato sauce, onion and garlic softened in oil'],
  // Other sauces with onion or garlic
  ['worcestershire', /\b(worcestershire|okonomiyaki sauce|tonkatsu)\b/, { onion: 3, garlic: 1 }, 'label: onion and garlic after vinegar, molasses, tamarind and anchovy'],
  ['black-bean-garlic', /\bblack bean sauce,? with garlic\b/, { garlic: 5 }, 'label: fermented black beans and garlic'],
  ['harissa', /\bharissa\b/, { garlic: 5 }, 'recipe: chili, garlic, caraway, coriander and oil'],
  ['sriracha', /\bsriracha\b/, { garlic: 4 }, 'label: chili, sugar, garlic, salt and vinegar'],
  ['sweet-chili', /\bsweet chil[il]i?\b/, { garlic: 4 }, 'label: sugar, chili, garlic and vinegar'],
  ['hoisin', /\bhoi ?sin\b/, { garlic: 2 }, 'label: garlic after soybean paste, sugar and vinegar'],
  ['teriyaki', /\bteriyaki\b/, { garlic: 1 }, 'label: garlic after soy sauce, sugar and mirin'],
  ['gochujang', /\bgochujang\b/, { garlic: 1, onion: 1 }, 'label: commercial gochujang lists garlic and onion after the chili, rice and salt'],
  ['xo-sauce', /\bxo-style\b|\bdried scallop sauce\b/, { shallot: 8, garlic: 8 }, 'recipe: dried seafood fried with shallot and garlic'],
  ['rou-zao', /\brou zao\b/, { shallot: 10 }, 'recipe: braised with fried shallots'],
  ['mapo', /\bmapo\b/, { garlic: 3, 'spring-onion': 2 }, 'recipe: chili bean paste with garlic and spring onion'],
  ['scallion-sauce', /\bscallion sauce\b/, { 'spring-onion': 30 }, 'recipe: spring onion and ginger in oil'],
  ['hummus', /\b(hummus|houmous)\b/, { garlic: 1.5 }, 'recipe: chickpeas, tahini, lemon and 1–2 garlic cloves per 250 g'],
  ['tzatziki', /\btzatziki\b/, { garlic: 1.5 }, 'recipe: yogurt, cucumber and garlic'],
  ['demi-glace', /\bdemi-glace\b/, { onion: 3 }, 'recipe: brown stock reduced with mirepoix'],
  ['shallot-sauce', /\b(madeira|burgundy-style|red wine|hunter-style|huntsman) sauce\b|\bsauce with shallots\b|\bb[eé]arnaise\b/, { shallot: 3 }, 'recipe: shallots reduced in wine or vinegar'],
  ['gravy-onion', /\bbrown with onion\b|\bgravy\b/, { 'onion-powder': 0.5 }, 'label: onion powder in gravy mixes'],
  ['dressing-caesar', /\bcaesar dressing\b/, { garlic: 1 }, 'recipe: garlic, anchovy, lemon and oil'],
  ['relish-onion', /\b(hamburger|hot dog)\b.*\brelish\b|\brelish\b.*\b(hamburger|hot dog|onion)\b/, { onion: 5 }, 'label: relishes with onion after cucumber and peppers'],
  ['ajvar', /\bajvar\b/, { garlic: 1 }, 'recipe: roasted pepper and aubergine with garlic'],
];

const compiled = COMPOSITES.map(([id, re, shares, basis]) => ({ id, re, shares, basis }));

/** The composite rule a food name matches, or null. */
export function compositeOf(name) {
  const s = String(name).toLowerCase();
  if (NOT_COMPOSITE.test(s)) return null;
  return compiled.find((c) => c.re.test(s)) ?? null;
}
