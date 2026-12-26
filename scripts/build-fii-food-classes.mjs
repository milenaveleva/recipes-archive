#!/usr/bin/env node
/**
 * Classify every bundled food for the inflammation-score inputs that composition alone
 * cannot see, and write them to src/data/fii-food-classes.json (read by src/core/fii.ts):
 *
 *   fs     — the FREE-SUGAR FRACTION of the food's total sugars (WHO 2015 free sugars:
 *            added mono- and disaccharides plus the sugars naturally in honey, syrups and
 *            fruit juices; NOT the sugars of intact fruit, vegetables or milk). Estimated by
 *            the category decision tree of Louie 2015 as refined for the WHO definition by
 *            Wanselius 2019, run per food:
 *              1. no sugar                                         → 0
 *              2. intact fruit, vegetables, legumes, nuts, grains, plain dairy and
 *                 unsweetened plant milks, unsweetened dried fruit → 0
 *              3. sugars, honey, syrups, jams, confectionery, juices, sugar-containing
 *                 non-dairy drinks, sugar in a food with no intrinsic sugar (meat, fish) → 1
 *              5. a sweetened variety of a step-2 food (canned in syrup, sweetened yogurt,
 *                 sweetened plant milk, sweet bakery) → compared with the unsweetened
 *                 reference: free = total − the reference's sugar per gram of dry matter ×
 *                 the food's dry matter (steps 5 and 7, "borrow from a similar food")
 *              6. sweetened dairy with an analysed lactose value → total − lactose
 *             10. anything else with sugar                         → 0.5 (last resort)
 *            Label-derived condiments whose sugar source the name does not state are
 *            classified by hand from their labels (scripts/lib/fii/free-sugar-overrides.json,
 *            rule `reviewed`). A record without a water value takes its dry matter as the sum
 *            of its protein, fat and carbohydrate.
 *            Purées and pastes (structure broken down) take the configured purée fraction
 *            (fii-parameters.json `pureeFreeSugarFraction`), the same one an ingredient
 *            marked `prep: blended` takes — WHO-as-operationalised by Wanselius excludes
 *            purées, the UK (SACN, Swan 2018) counts them, and the inflammation evidence
 *            does not separate them from whole fruit (Thomassen 2026).
 *   fv     — true for fruit and vegetables, the foods whose sugars an ingredient-level
 *            `prep: blended` (or `juiced`) re-classifies.
 *   matrix — the dairy food-matrix class (fii-parameters.json `dairyMatrix`, whose
 *            saturated-fat discount applies inside the pooled composition): milk, cheese
 *            (not the cream-based fresh cheeses) or fermented-milk (yogurt, kefir).
 *   aromatic — the food is credited by the aromatic term (src/data/fii-aromatics.json), so its
 *            flavonoid subclasses do not enter the polyphenol term as well.
 *   trans  — the origin of the food's trans fat: 'industrial' (partially hydrogenated oils;
 *            processed fats and the foods made with them) or 'natural' (ruminant fat in dairy
 *            and ruminant meat, plus the traces in other unprocessed foods). Only industrial
 *            trans is scored pro-inflammatory (Bendsen 2011; Baer 2004); ruminant trans at
 *            dietary levels left the markers unchanged (Radtke 2017).
 *
 * Each entry carries the rule that decided it, so the classification is auditable; the run
 * prints the count per rule. Re-run after the food data changes.
 *
 * The step-5 references — the class medians (sugar per gram of dry matter of the plain foods of
 * a class) and the same-fruit medians (the plain raw and dried records of each fruit) — are read
 * from the frozen scripts/lib/fii/free-sugar-references.json, so a database change never moves
 * them; --refreeze-references recomputes and rewrites that file.
 *
 * Usage: node scripts/build-fii-food-classes.mjs [--refreeze-references]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadFdc } from './lib/fdc.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const log = (...a) => process.stderr.write(a.join(' ') + '\n');
const read = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));

log('→ loading foods…');
// The bundled food database holds every food a recipe can match, custom records included.
const foods = read('src/data/usda-foods.json');
const { pureeFreeSugarFraction: PUREE } = read('src/data/fii-parameters.json');
if (!(PUREE >= 0 && PUREE <= 1)) throw new Error('fii-parameters.json pureeFreeSugarFraction must be in [0, 1]');
log(`  ${foods.length} foods; purée free-sugar fraction ${PUREE}`);
log('→ loading USDA FDC records (analysed lactose, nutrient 213)…');
const fdc = loadFdc({ log });

const text = (f) => `${f.description ?? ''} ${f.nameJa ?? ''} ${f.nameFr ?? ''}`.toLowerCase();
const sugarOf = (f) => (Number.isFinite(f.n?.sugar_g) ? f.n.sugar_g : null);
/**
 * Dry matter (g/100 g): 100 − water, or, for a record that reports no water (label-derived
 * custom records), the sum of its protein, fat and carbohydrate — the solids the label declares.
 */
const dryMatter = (f) => {
  if (Number.isFinite(f.n?.water_g)) return Math.max(1, 100 - f.n.water_g);
  const parts = ['protein_g', 'fat_g', 'carbs_g'].map((k) => f.n?.[k]);
  return parts.every(Number.isFinite) ? Math.max(1, Math.min(100, parts.reduce((a, b) => a + b, 0))) : null;
};
/** Analysed dry matter only (100 − water), the basis of the frozen references. */
const measuredDryMatter = (f) => (Number.isFinite(f.n?.water_g) ? Math.max(1, 100 - f.n.water_g) : null);

// ---- vocabulary (English USDA/Ciqual descriptions + Japanese MEXT names) ----
const SWEETENER = /\b(sugars?|honey|syrups?|molasses|agave|treacle|jams?|jelly|jellies|marmalade|preserves|candies|candy|confection\w*|frosting|icing|fondant|marshmallow\w*|caramel\w*|toffee|fudge|chocolate|cocoa mix|gelatin dessert|sorbet|sweetened condensed|dulce)\b|砂糖|はちみつ|蜂蜜|シロップ|ジャム|マーマレード|水あめ|黒蜜|メープル|ようかん|まんじゅう|キャンデー|チョコレート|ゼリー/;
const JUICE = /\bjuices?\b|\bnectar\b|\bconcentrate\b|\bcoconut water\b|ジュース|果汁|ネクター|ココナッツウォーター/;
const SWEETENED = /\bsweetened\b|\bwith (added )?sugar\b|\b(heavy|light|extra heavy|extra light) syrup\b|\bsyrup pack\b|\bin syrup\b|\bjamu\b|maamareedo|缶詰|甘煮|佃煮|tsukuda煮|uzura豆|budou豆|\bcandied\b|\bglazed\b|\bhoney[- ]roasted\b|\bflavou?red\b|\bfruit\b.*\byogurt\b|\byogurt\b.*\b(fruit|vanilla|strawberry|blueberry|peach|cherry|raspberry|lemon)\b|\bice cream\b|\bpudding\b|\bcustard\b|\bmilkshake\b|\bchocolate\b|加糖|シラップ漬|甘露煮|砂糖漬|甘納豆|あん|アイスクリーム|調製豆乳/;
const UNSWEETENED = /\bunsweetened\b|\bnot sweetened\b|\bwithout added sugar\b|\bno sugar\b|\bwithout (added )?sugar\b|\bplain\b|無糖/;
const JUICE_PACK = /\bjuice pack\b|\bpacked in [a-z ]*juice\b|\bin (its own )?juice\b|\b(pulp|solids) and juice\b|果汁漬/;
const PUREE_FORM = /\bpur[eé]e\b|\bpaste\b|\bapplesauce\b|\bsauce, (apple|cranberry)\b|\bbutter, (apple|pumpkin)\b|ピューレー|ペースト|裏ごし/;
const PLANT_MILK = /\bmilk, (soy|almond|oat|rice|coconut|cashew|hemp|pea)\b|\b(soy|almond|oat|rice|cashew) (milk|drink|beverage)\b|豆乳/;
const DRINK_NOT_SUGAR = /\b(tea|coffee|espresso|water)\b|茶|コーヒー/;
const DRIED = /\bdried\b|\bdehydrated\b|\braisins?\b|\bprunes?\b|\bdates?\b|干し|乾/;
const SAVOURY_SAUCE = /\b(ketchup|catsup|barbecue|bbq|sauce|dressing|relish|chutney|salsa|pickles?|mustard|teriyaki|hoisin|marinade)\b|ケチャップ|ソース|ドレッシング|漬|たれ/;

const INTACT_PLANT_CATS = /^(Vegetables( and Vegetable Products)?|Fruits( and Fruit Juices)?|Legumes( and Legume Products)?|Nut and Seed Products|Nuts and Seeds|Cereal Grains and Pasta|Spices and Herbs|Mushrooms|Seaweeds|Potatoes and Starches)$/;
const NO_INTRINSIC_SUGAR_CATS = /^(Meats|Beef Products|Pork Products|Poultry Products|Lamb, Veal, and Game Products|Sausages and Luncheon Meats|Finfish and Shellfish Products|Fish and Shellfish)$/;
const DAIRY_CATS = /^(Dairy and Egg Products|Dairy|Eggs|Dairy substitutes)$/;
const SWEET_CATS = /^(Sweets|Sugars and Sweeteners|Confectionery)$/;
const BAKERY_CATS = /^(Baked Products|Cereals and Cereal Products|Breakfast Cereals|Snacks|Prepared Foods)$/;
const SWEET_BAKERY = /\b(biscuits?|cookies?|cakes?|wafers?|croissants?|pastr(y|ies))\b/;

// ---- step 5/7 references: sugar per gram of dry matter of the plain foods of a class ----
function medianOf(xs) {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const plainFoods = (pred) =>
  foods.filter((f) => pred(f) && !SWEETENED.test(text(f)) && !JUICE.test(text(f)) && !SWEETENER.test(text(f)) && sugarOf(f) != null && measuredDryMatter(f));
const REF_CLASSES = {
  fruit: (f) => /^Fruits/.test(f.category) && !DRIED.test(text(f)),
  driedFruit: (f) => /^Fruits/.test(f.category) && DRIED.test(text(f)),
  vegetable: (f) => /^Vegetables/.test(f.category),
  legume: (f) => /^Legumes/.test(f.category),
  nut: (f) => /^Nut/.test(f.category),
  grain: (f) => f.category === 'Cereal Grains and Pasta' || (f.category === 'Cereals and Cereal Products' && (sugarOf(f) ?? 0) < 2),
  milk: (f) => DAIRY_CATS.test(f.category) && /\bmilk\b|牛乳/.test(text(f)) && !/\b(chocolate|condensed|dry|powder)\b/.test(text(f)),
  plantMilk: (f) => PLANT_MILK.test(text(f)) && UNSWEETENED.test(text(f)),
};
// The class references are frozen (scripts/lib/fii/free-sugar-references.json, with the foods
// each median was computed from), so adding or removing a food never moves another food's
// free-sugar fraction; --refreeze-references recomputes and rewrites them.
const REF_FILE = join(ROOT, 'scripts/lib/fii/free-sugar-references.json');
let frozenRefs;
let frozenSameFruit;
if (process.argv.includes('--refreeze-references')) {
  frozenRefs = Object.fromEntries(Object.entries(REF_CLASSES).map(([k, pred]) => {
    const fs = plainFoods(pred).sort((a, b) => a.fdcId - b.fdcId);
    return [k, { ratio: medianOf(fs.map((f) => sugarOf(f) / measuredDryMatter(f))), n: fs.length, foods: Object.fromEntries(fs.map((f) => [f.fdcId, f.description])) }];
  }));
  const doc = 'GENERATED by scripts/build-fii-food-classes.mjs --refreeze-references — the frozen step-5 references of the free-sugar classifier. `references`: per class of plain food, the median total sugar per gram of dry matter (ratio), the number of foods (n) and the foods (fdcId → name) it was computed from; a sweetened food of the class takes its free sugar against this ratio. `sameFruit`: per fruit (the first segment of its name) and form (raw, dried), the median sugar per 100 g (sugar) and per gram of dry matter (ratio) of its plain records and the foods it came from; a sweetened form of that fruit takes its free sugar against them.';
  const body = Object.entries(frozenRefs).map(([k, v]) => `    ${JSON.stringify(k)}: { "ratio": ${JSON.stringify(v.ratio)}, "n": ${v.n}, "foods": ${JSON.stringify(v.foods)} }`).join(',\n');
  frozenSameFruit = sameFruitPools();
  const sameBody = ['raw', 'dried'].map((form) => `    ${JSON.stringify(form)}: {\n${Object.entries(frozenSameFruit[form]).map(([k, v]) => `      ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n    }`).join(',\n');
  writeFileSync(REF_FILE, `{\n  "_doc": ${JSON.stringify(doc)},\n  "references": {\n${body}\n  },\n  "sameFruit": {\n${sameBody}\n  }\n}\n`);
  log(`  step-5 references refrozen → ${REF_FILE}`);
} else {
  const frozen = JSON.parse(readFileSync(REF_FILE, 'utf8'));
  frozenRefs = frozen.references;
  frozenSameFruit = frozen.sameFruit;
  if (!frozenSameFruit) throw new Error(`${REF_FILE} has no sameFruit block — run with --refreeze-references`);
}
const REF = Object.fromEntries(Object.entries(frozenRefs).map(([k, v]) => [k, v.ratio]));
log(`  step-5 references (g sugar per g dry matter): ${Object.entries(REF).map(([k, v]) => `${k}=${v?.toFixed(3)}`).join(' ')}`);

/**
 * Step 5 on a dry-matter basis: a sweetened food's dry matter is its base's dry matter plus
 * the added sugar, so with r = the plain reference's sugar per gram of dry matter,
 * total sugar S = r·(DM − FS) + FS, giving FS = (S − r·DM) / (1 − r). Used for products
 * whose base is a class (bakery on grain, sauces on vegetables, sweetened dairy on milk).
 */
function step5(f, refKey, r = REF[refKey]) {
  const s = sugarOf(f);
  const dm = dryMatter(f);
  if (!(s > 0) || dm == null || r == null || !(r < 1)) return { fs: 0.5, rule: 'last-resort' };
  const free = Math.min(s, Math.max(0, (s - r * dm) / (1 - r)));
  return { fs: Math.round((free / s) * 100) / 100, rule: `step5:${refKey}` };
}

// Same-fruit references for sweetened fruit: the plain raw (or dried) records of the fruit
// named by the description's first segment ("Peaches, canned, heavy syrup" → "Peaches, raw"),
// frozen with the class references (free-sugar-references.json `sameFruit`: per fruit and
// form the median sugar per 100 g and per gram of dry matter, and the foods it came from), so a
// new raw record of a fruit never moves the free sugar of that fruit's canned forms.
function fruitKey(f) { return (f.description ?? '').toLowerCase().split(',')[0].trim(); }
function sameFruitPools() {
  const pools = { raw: new Map(), dried: new Map() };
  for (const f of foods) {
    if (!/^Fruits/.test(f.category ?? '') || f.source) continue;
    const t = text(f);
    if (SWEETENED.test(t) || JUICE.test(t) || /\bcanned\b|\bfrozen\b|\bcooked\b|\bstewed\b/.test(t) || sugarOf(f) == null) continue;
    const m = /\bdried\b|\bdehydrated\b/.test(t) ? pools.dried : /\braw\b/.test(t) ? pools.raw : null;
    if (!m) continue;
    const k = fruitKey(f);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(f);
  }
  const freeze = (m) => Object.fromEntries([...m].sort(([a], [b]) => a.localeCompare(b)).map(([k, fs]) => {
    fs.sort((a, b) => a.fdcId - b.fdcId);
    return [k, {
      sugar: medianOf(fs.map(sugarOf)),
      ratio: medianOf(fs.map((x) => (measuredDryMatter(x) ? sugarOf(x) / measuredDryMatter(x) : NaN))),
      foods: Object.fromEntries(fs.map((x) => [x.fdcId, x.description])),
    }];
  }));
  return { raw: freeze(pools.raw), dried: freeze(pools.dried) };
}
const median = (fs, fn) => medianOf(fs.map(fn));

/**
 * Sweetened fruit. Canned or frozen in syrup / with sugar: Wanselius 2019 step 5 on a fresh
 * basis against the same fruit raw, FS = (S − S_us) / (1 − S_us / 100). Sweetened dried fruit:
 * the dry-matter form against the same fruit (dried, else raw), since the added sugar is
 * most of the dry matter.
 */
function sweetenedFruit(f) {
  const k = fruitKey(f);
  const s = sugarOf(f);
  if (DRIED.test(text(f))) {
    const ref = frozenSameFruit.dried[k] ?? frozenSameFruit.raw[k];
    return ref?.ratio != null ? step5(f, 'same-fruit', ref.ratio) : step5(f, 'driedFruit');
  }
  const raw = frozenSameFruit.raw[k];
  if (!raw) return step5(f, 'fruit');
  const sUs = raw.sugar;
  const free = Math.min(s, Math.max(0, (s - sUs) / (1 - sUs / 100)));
  return { fs: Math.round((free / s) * 100) / 100, rule: 'step5:same-fruit' };
}

function lactoseOf(f) {
  const r = f.source ? null : fdc.get(f.fdcId);
  const v = r?.nutrients.get('213');
  return Number.isFinite(v) ? v : null;
}

// Hand-classified foods the tree cannot place from their name (scripts/lib/fii/free-sugar-overrides.json).
const FS_OVERRIDES = read('scripts/lib/fii/free-sugar-overrides.json').foods;
for (const [id, o] of Object.entries(FS_OVERRIDES)) {
  if (!(o.fs >= 0 && o.fs <= 1) || !o.reason) throw new Error(`free-sugar-overrides.json ${id}: needs fs in [0, 1] and a reason`);
}

/** The WHO free-sugar fraction of one food and the tree step that decided it. */
function freeSugar(f) {
  const s = sugarOf(f);
  if (s == null || s <= 0) return { fs: 0, rule: 'no-sugar' };
  const o = FS_OVERRIDES[String(f.fdcId)];
  if (o) return { fs: o.fs, rule: 'reviewed' };
  const t = text(f);
  const c = f.category ?? '';
  // Step 3: free under every definition.
  if (SWEET_CATS.test(c) && UNSWEETENED.test(t) && s < 5) return { fs: 0, rule: 'intact-plant' }; // unsweetened cocoa
  if (SWEET_CATS.test(c) || (SWEETENER.test(t) && !/\bsugar[- ]free\b|\bno sugar\b|無糖/.test(t) && !INTACT_PLANT_CATS.test(c) && !DAIRY_CATS.test(c))) {
    return { fs: 1, rule: 'sweetener' };
  }
  if (JUICE_PACK.test(t) && INTACT_PLANT_CATS.test(c)) {
    // Fruit canned in juice: the packing juice is free sugar (step 5 against the same fruit);
    // vegetables canned in their own juice (tomatoes) are canned vegetables.
    return /^Fruits/.test(c) ? sweetenedFruit(f) : { fs: 0, rule: 'intact-plant' };
  }
  // WHO 2015: the sugars of fruit and vegetable juices are free, with or without their pulp.
  if (JUICE.test(t)) return { fs: 1, rule: 'juice' };
  // Muscle meat and fish carry no intrinsic sugar beyond glycogen traces, so sugar there
  // was added (cures, glazes, marinades); shellfish glycogen is intrinsic.
  if (NO_INTRINSIC_SUGAR_CATS.test(c)) {
    if (/\b(mollusks?|oysters?|clams?|mussels?|scallops?|crustaceans?|shrimp|crab|lobster)\b|貝|かき|えび|かに/.test(t)) return { fs: 0, rule: 'intact-animal' };
    return s >= 1 ? { fs: 1, rule: 'added-to-animal-food' } : { fs: 0, rule: 'trace' };
  }
  if (c === 'Beverages') {
    if (PLANT_MILK.test(t)) return UNSWEETENED.test(t) ? { fs: 0, rule: 'plant-milk-unsweetened' } : step5(f, 'plantMilk');
    if (DRINK_NOT_SUGAR.test(t) && s < 0.5) return { fs: 0, rule: 'trace' };
    return { fs: 1, rule: 'non-dairy-drink' }; // UK/WHO: sugars in non-dairy drinks
  }
  // Dairy: lactose is intrinsic (WHO excludes milk sugars); sweetened dairy by step 6 or 5.
  if (DAIRY_CATS.test(c)) {
    if (PLANT_MILK.test(t) || /plant-based|soy/.test(t)) return UNSWEETENED.test(t) ? { fs: 0, rule: 'plant-milk-unsweetened' } : step5(f, 'plantMilk');
    if (!SWEETENED.test(t) && !/\bsugared\b|\bwhipped\b.*\btopping\b/.test(t)) return { fs: 0, rule: 'plain-dairy' };
    const lac = lactoseOf(f);
    if (lac != null) return { fs: Math.round((Math.max(0, s - lac) / s) * 100) / 100, rule: 'step6:total-minus-lactose' };
    return step5(f, 'milk');
  }
  // Intact plant foods: sweetened or canned-in-syrup varieties by step 5, purées at the
  // purée fraction, everything else intrinsic.
  if (INTACT_PLANT_CATS.test(c)) {
    const ref = /^Fruits/.test(c) ? (DRIED.test(t) ? 'driedFruit' : 'fruit')
      : /^Legumes/.test(c) ? 'legume' : /^Nut/.test(c) ? 'nut' : /^Cereal/.test(c) ? 'grain' : 'vegetable';
    if (/\b(almond paste|marzipan|praline|nougat|halva|halvah)\b/.test(t)) return { fs: 1, rule: 'sweetener' };
    if (SWEETENED.test(t) && !UNSWEETENED.test(t)) return /^Fruits/.test(c) ? sweetenedFruit(f) : step5(f, ref);
    if (PUREE_FORM.test(t) || /\btomato(es)?\b.*\b(sauce|products)\b/.test(t)) return { fs: PUREE, rule: 'puree' };
    if (SAVOURY_SAUCE.test(t)) return step5(f, ref);
    // Plain cooked legumes hold < 5 g sugar; ≥ 10 g in a non-flour legume dish means it was
    // simmered in sugar (Japanese nimame, sweetened bean pastes).
    if (ref === 'legume' && s >= 10 && !/\bflour\b|\bdried\b|\bmature seeds\b|\bpeanut butter\b|乾|粉/.test(t)) return step5(f, 'legume');
    return { fs: 0, rule: 'intact-plant' };
  }
  // "Plain" names an unfilled, unflavoured biscuit or cake, not an unsweetened one.
  if (BAKERY_CATS.test(c)) return UNSWEETENED.test(SWEET_BAKERY.test(t) ? t.replace(/\bplain\b/g, ' ') : t) ? { fs: 0, rule: 'intact-plant' } : step5(f, 'grain');
  if (c === 'Soups, Sauces, and Gravies' || c === 'Seasonings and Spices' || SAVOURY_SAUCE.test(t)) {
    if (/\bmirin\b|みりん/.test(t)) return { fs: 1, rule: 'sweetener' };
    return step5(f, 'vegetable');
  }
  if (c === 'Fats and Oils' && /\b(butter|ghee|cream)\b|bataa|バター/.test(t)) return { fs: 0, rule: 'plain-dairy' };
  return { fs: 0.5, rule: 'last-resort' };
}

// ---- trans-fat origin ----
const NATURAL_TRANS_CATS = /^(Dairy and Egg Products|Dairy|Eggs|Beef Products|Lamb, Veal, and Game Products|Meats|Pork Products|Poultry Products|Sausages and Luncheon Meats|Finfish and Shellfish Products|Fish and Shellfish|Vegetables( and Vegetable Products)?|Fruits( and Fruit Juices)?|Legumes( and Legume Products)?|Nut and Seed Products|Nuts and Seeds|Cereal Grains and Pasta|Spices and Herbs|Mushrooms|Seaweeds)$/;
const PROCESSED_FAT = /\b(margarine|shortening|hydrogenated|spread|frying|fried|breaded|imitation|non-?dairy|creamer|whipped topping|vegetable oil spread)\b|マーガリン|ショートニング/;
function transOrigin(f) {
  if (!(f.n?.transFat_g > 0)) return null;
  const t = text(f);
  if (NATURAL_TRANS_CATS.test(f.category ?? '') && !PROCESSED_FAT.test(t)) return 'natural';
  if (f.category === 'Fats and Oils' && /\b(butter|ghee|lard|tallow|suet|beef|mutton|chicken fat|duck fat)\b|バター|ラード|牛脂/.test(t) && !PROCESSED_FAT.test(t)) return 'natural';
  return 'industrial';
}

// ---- fruit/vegetable flag and food-matrix class ----
const FV_CATS = /^(Vegetables( and Vegetable Products)?|Fruits( and Fruit Juices)?)$/;
/**
 * Dairy food-matrix class (fii-parameters.json `dairyMatrix`): plain milk and buttermilk,
 * fermented milk (yogurt, kefir) and cheese — ripened, hard and fresh curd cheeses, not the
 * cream-based fresh cheeses (cream cheese, Neufchâtel, mascarpone, burrata), which are
 * compositionally cream. Butter, cream and processed cheese carry no class.
 */
const CREAM_CHEESE = /\bcheese, cream\b|\bcream cheese\b|\bneufch[aâ]tel\b|\bmascarpone\b|\bburrata\b|\b(double|triple)[- ]cream\b|クリームチーズ|マスカルポーネ/;
function matrixOf(f) {
  const t = text(f);
  const c = f.category ?? '';
  if (!DAIRY_CATS.test(c) || /plant-based|vegan|imitation|substitute|\bsoy\b|\balmond\b|\boat\b|\brice\b|\bcoconut\b/.test(t)) return null;
  // Butter, butter oil and ghee are milk fat, not a dairy matrix (a "cheese dairy" butter included).
  if (/^butter\b(?!milk)|\bbutter ?oil\b|\bghee\b|^(anhydrous )?milk ?fat\b/.test(t)) return null;
  if (/\byogh?urt\b|\bkefir\b|yooguruto|ヨーグルト/.test(t)) return 'fermented-milk';
  if (/\bcheese\b|chiizu|チーズ/.test(t)) {
    if (CREAM_CHEESE.test(t) || /\bprocess|\bspread\b|\bcheese food\b|\bsauce\b|\bproduct\b/.test(t)) return null;
    return 'cheese';
  }
  // Cream is milk fat too (the trials' plain dairy is milk, yogurt and cheese).
  if (/\bcream\b|クリーム/.test(t)) return null;
  if (/（液状乳類）/.test(t)) return /乳飲料/.test(t) ? null : 'milk';
  if (/\bmilk\b|\bbuttermilk\b/.test(t) && !/牛乳及/.test(t) && !/\bchocolate\b|\bdry\b|\bpowder\b|\bcondensed\b|\bmilkshake\b|\bcreamer\b/.test(t)) return 'milk';
  return null;
}

// Foods the aromatic term credits (src/data/fii-aromatics.json): their flavonoids are not
// credited again by the polyphenol term.
const AROMATIC_IDS = new Set(Object.values(read('src/data/fii-aromatics.json').aromatics).flatMap((a) => Object.keys(a.foods)));

log('→ classifying…');
const out = {
  _doc: 'GENERATED by scripts/build-fii-food-classes.mjs — do not hand-edit. Per fdcId: `fs` = the WHO free-sugar fraction of the food\'s total sugars (Louie 2015 / Wanselius 2019 decision tree; `fsRule` names the step that decided it, `reviewed` a hand classification in scripts/lib/fii/free-sugar-overrides.json), `trans` = the origin of its trans fat (industrial or natural), `fv` marks fruit and vegetables (whose sugars `prep: blended|juiced` re-classifies), `matrix` the dairy food-matrix class (fii-parameters.json dairyMatrix), `aromatic` a food the aromatic term credits (src/data/fii-aromatics.json), whose flavonoids the polyphenol term then leaves out. Read by src/core/fii.ts. A food with no sugar, no trans fat and no class is omitted (nothing to classify); the engine treats a sugar-bearing food missing from the file as unclassified (Louie step 10, half free), and a test requires every recipe-used food with sugar to be classified by a rule other than the last resort.',
  pureeFreeSugarFraction: PUREE,
  foods: {},
};
const ruleCount = {};
for (const f of foods) {
  const fsr = freeSugar(f);
  const tr = transOrigin(f);
  const fv = FV_CATS.test(f.category ?? '') && !JUICE.test(text(f));
  const matrix = matrixOf(f);
  const aromatic = AROMATIC_IDS.has(String(f.fdcId));
  if (fsr.rule === 'no-sugar' && !tr && !fv && !matrix && !aromatic) continue;
  ruleCount[fsr.rule] = (ruleCount[fsr.rule] ?? 0) + 1;
  const e = {};
  if (fsr.rule !== 'no-sugar') { e.fs = fsr.fs; e.fsRule = fsr.rule; }
  if (tr) e.trans = tr;
  if (fv) e.fv = true;
  if (matrix) e.matrix = matrix;
  if (aromatic) e.aromatic = true;
  out.foods[String(f.fdcId)] = e;
}
const matrixCount = {};
for (const e of Object.values(out.foods)) if (e.matrix) matrixCount[e.matrix] = (matrixCount[e.matrix] ?? 0) + 1;
log(`  matrix classes: ${JSON.stringify(matrixCount)}`);
for (const [r, n] of Object.entries(ruleCount).sort((a, b) => b[1] - a[1])) log(`  ${r.padEnd(28)} ${n}`);
writeFileSync(join(ROOT, 'src/data/fii-food-classes.json'), JSON.stringify(out, null, 1) + '\n');
log(`✓ wrote src/data/fii-food-classes.json (${Object.keys(out.foods).length} foods)`);
