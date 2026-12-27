import { describe, it, expect, beforeAll } from 'vitest';
import type { FoodRecord } from './match';
import foodsData from '../data/usda-foods.json';
import { primeFoods, buildRow, normalizeRows } from '../components/add/addLib';

/*
 * Matcher regression set: the most frequent recipe lines (by item, from the stored recipes,
 * each line's most common raw text) with the food record a reviewed match gives them, run
 * through the real authoring path (buildRow, then the house rules of normalizeRows). Where
 * several records are equally right (shredded or hard Parmesan, raw or frozen wild
 * blueberries), each is accepted. Seasoning-salt lines are left out (the house rules drop
 * them) and citrus-zest lines are checked on their own below.
 *
 * Match coverage (a food is selected) and correctness (the selected food is an accepted one)
 * are reported apart: a matcher can cover every line and still pick the wrong food for many.
 */
const EXPECTED: [raw: string, accepted: number[]][] = [
  ["2 tbsp extra virgin olive oil", [92008112]], // Oil, olive, Extra Virgin
  ["1 tbsp honey", [169640]], // Honey
  ["2 cloves garlic", [169230]], // Garlic, raw
  ["15 ml lemon juice", [167747]], // Lemon juice, raw
  ["black pepper, to taste", [170931]], // Spices, pepper, black
  ["1 pinch ground black pepper", [170931]], // Spices, pepper, black
  ["2 eggs", [171287]], // Egg, whole, raw, fresh
  ["15 g parsley, fresh", [170416]], // Parsley, fresh
  ["500 g whole-wheat flour", [790085]], // Flour, whole wheat, unenriched
  ["1 tsp vanilla extract", [173471]], // Vanilla extract
  ["1 tsp ground cinnamon", [171320]], // Spices, cinnamon, ground
  ["250 ml oat milk, unsweetened", [9000103]], // Milk, oat, unsweetened, unfortified
  ["1 onion", [170000]], // Onions, raw
  ["2 tbsp raw honey", [169640]], // Honey
  ["1 tbsp olive oil", [84006177]], // Oil, olive, salad or cooking
  ["1 tsp ground cumin", [170923]], // Spices, cumin seed
  ["1 tsp baking powder", [172804]], // Leavening agents, baking powder, double-acting, 
  ["100 ml vegetable broth", [171583]], // Soup, vegetable broth, ready to serve
  ["30 ml lime juice", [168156]], // Lime juice, raw
  ["2 tbsp low-sodium soy sauce", [172473]], // Soy sauce made from soy and wheat (shoyu), low s
  ["290 g brown rice flour", [81001157]], // Rice flour, brown rice
  ["1 tsp garlic powder", [171325]], // Spices, garlic powder
  ["2 tbsp sunflower oil", [171017]], // Oil, sunflower, linoleic (less than 60%)
  ["20 g fresh ginger", [169231]], // Ginger root, raw
  ["1 red onion", [89034234]], // Onion, red onion
  ["150 g plant-based sour cream", [82019693]], // Soy dessert, plain, no added sugars, not fortifi
  ["2 carrots", [170393]], // Carrots, raw
  ["1 tsp dried oregano", [171328]], // Spices, oregano, dried
  ["250 g cherry tomatoes", [81006183]], // Tomato, cherry, raw
  ["1 egg", [171287]], // Egg, whole, raw, fresh
  ["150 ml plant-based cooking cream", [82011214]], // Soy "cream"
  ["10 g basil, fresh", [172232]], // Basil, fresh
  ["50 g walnuts", [170187]], // Nuts, walnuts, english
  ["86 g chickpeas, dry", [173756]], // Chickpeas (garbanzo beans, bengal gram), mature 
  ["2 tbsp garlic-infused olive oil", [84006177]], // Oil, olive, salad or cooking
  ["50 g Parmesan, grated", [170848, 173431]], // Cheese, parmesan, hard | Cheese, parmesan, shredded
  ["1 tsp paprika", [171329]], // Spices, paprika
  ["32 g spring onion greens, chopped", [170006]], // Onions, young green, tops only
  ["1 tsp onion powder", [171327]], // Spices, onion powder
  ["1 cucumber", [168409]], // Cucumber, with peel, raw
  ["400 g potatoes", [170026]], // Potatoes, flesh and skin, raw
  ["60 g tahini", [169410]], // Seeds, sesame butter, tahini, from raw and stone
  ["1 tsp ground turmeric", [172231]], // Spices, turmeric, ground
  ["200 g Greek yogurt", [171304]], // Yogurt, Greek, plain, whole milk
  ["1 red bell pepper", [2258590]], // Peppers, bell, red, raw
  ["1 tsp Dijon mustard", [82011013]], // Mustard
  ["4 g cilantro, fresh, chopped", [169997]], // Coriander (cilantro) leaves, raw
  ["1 tsp smoked paprika", [9000108]], // Spices, paprika, smoked
  ["1 tsp baking soda", [175040]], // Leavening agents, baking soda
  ["15 g coriander, fresh", [169997]], // Coriander (cilantro) leaves, raw
  ["10 g dill, fresh", [172233]], // Dill weed, fresh
  ["1 carrot", [170393]], // Carrots, raw
  ["2 tbsp nutritional yeast", [82011009]], // Yeast, flakes
  ["1 zucchini", [169291]], // Squash, summer, zucchini, includes skin, raw
  ["2 spring onions", [170005]], // Onions, spring or scallions (includes tops and b
  ["400 ml reduced-fat coconut milk", [9000104]], // Milk, coconut, canned, reduced fat
  ["240 ml almond milk, unsweetened", [9000101]], // Milk, almond, unsweetened, unfortified
  ["2 tbsp tomato paste", [170459]], // Tomato products, canned, paste, without salt add
  ["600 ml vegetable stock", [171583]], // Soup, vegetable broth, ready to serve
  ["1 tsp sweet paprika", [171329]], // Spices, paprika
  ["1 tbsp sesame seeds", [169412]], // Seeds, sesame seed kernels, dried (decorticated)
  ["1 pinch ground nutmeg", [171326]], // Spices, nutmeg, ground
  ["2 tomatoes", [170457]], // Tomatoes, red, ripe, raw, year round average
  ["1 tbsp rice vinegar", [81017016]], // Rice vinegar
  ["10 g mint, fresh", [173475]], // Spearmint, fresh
  ["99 g rolled oats", [84006143]], // Oats, rolled, oat flakes
  ["1 tbsp cornstarch", [169698]], // Cornstarch
  ["¼ tsp cayenne pepper", [170932]], // Spices, pepper, red or cayenne
  ["2 Medjool dates, pitted", [168191]], // Dates, medjool
  ["1 tsp dried thyme", [170938]], // Spices, thyme, dried
  ["10 g basil leaves, fresh", [172232]], // Basil, fresh
  ["32 g pumpkin seeds", [170556]], // Seeds, pumpkin and squash seed kernels, dried
  ["1 tbsp white miso", [81017044, 172442]], // Miso, rice, light (shiro) | Miso
  ["10 g chives, fresh", [169994]], // Chives, raw
  ["100 g dark chocolate", [170273]], // Chocolate, dark, 70-85% cacao solids
  ["1 tbsp apple cider vinegar", [173469]], // Vinegar, cider
  ["4 sprigs thyme, fresh", [173470]], // Thyme, fresh
  ["2 tbsp cocoa powder", [169593]], // Cocoa, dry powder, unsweetened
  ["black pepper to taste", [170931]], // Spices, pepper, black
  ["240 ml water", [174158]], // Water, bottled, generic
  ["2 tbsp balsamic vinegar", [94975471]], // Balsamic vinegar
  ["1 tbsp chia seeds", [84008209]], // Seed, chia, dried
  ["100 g baby spinach", [168462]], // Spinach, raw
  ["50 g whole-wheat breadcrumbs", [9000124]], // Bread crumbs, whole-wheat, dry
  ["1 tsp ground ginger", [170926]], // Spices, ginger, ground
  ["400 g canned chopped tomatoes", [170501]], // Tomatoes, crushed, canned
  ["2 shallots", [170499]], // Shallots, raw
  ["150 g strawberries", [84008952]], // Strawberries, raw
  ["1 avocado", [171705]], // Avocados, raw, all commercial varieties
  ["1 tbsp rapeseed oil", [84006159]], // Oil, canola
  ["2 onions", [170000]], // Onions, raw
  ["1 pinch chilli flakes", [170932]], // Spices, pepper, red or cayenne
  ["200 ml plant-based whipping cream", [82011214]], // Soy "cream"
  ["60 ml canola oil", [84006159]], // Oil, canola
  ["1 tsp ground coriander", [92006194]], // Coriander seeds
  ["1 tbsp sesame oil", [171016]], // Oil, sesame, salad or cooking
  ["50 g raisins", [168165]], // Raisins, dark, seedless
  ["½ tsp red pepper flakes", [170932]], // Spices, pepper, red or cayenne
  ["400 g extra-firm tofu", [172475]], // Tofu, raw, firm, prepared with calcium sulfate
  ["30 ml orange juice", [169098]], // Orange juice, raw
  ["30 ml fresh lemon juice", [167747]], // Lemon juice, raw
  ["1 tbsp red wine vinegar", [82011220]], // Vinegar, red wine
  ["30 g pine nuts", [170591]], // Nuts, pine nuts, dried
  ["150 g feta", [87000108]], // Cheese, feta
  ["100 g rocket", [169387]], // Arugula, raw
  ["1 tsp alcohol-free vanilla extract", [173471]], // Vanilla extract
  ["1 tsp toasted sesame oil", [171016]], // Oil, sesame, salad or cooking
  ["1 tomato", [170457]], // Tomatoes, red, ripe, raw, year round average
  ["125 g mozzarella", [83120360]], // Cheese, Mozzarella, fresh
  ["42 g kale, chopped", [168421]], // Kale, raw
  ["85 g quinoa, dry", [81001167]], // Quinoa, whole grain, raw
  ["1 red chilli", [170106, 84002901]], // Peppers, hot chili, red, raw | Chilli (chili), red, raw
  ["2 large cloves garlic, minced", [169230]], // Garlic, raw
  ["2 apples", [171688]], // Apples, raw, with skin
  ["140 g red cabbage, shredded", [169977]], // Cabbage, red, raw
  ["10 g mint leaves, fresh", [173475]], // Spearmint, fresh
  ["320 g brown rice, dry", [169703, 169706, 84007648]], // Rice, brown, long-grain, raw | Rice, brown, medium-grain, raw | Rice, brown, uncooked
  ["75 g blueberries", [171711]], // Blueberries, raw
  ["1 lime", [168155]], // Limes, raw
  ["2 sprigs rosemary, fresh", [173473]], // Rosemary, fresh
  ["1 large clove garlic", [169230]], // Garlic, raw
  ["30 g capers", [172238]], // Capers, canned
  ["50 g Parmesan cheese", [170848, 173431]], // Cheese, parmesan, hard | Cheese, parmesan, shredded
  ["1 stalk celery", [169988]], // Celery, raw
  ["1 tsp garam masala", [9000110]], // Spices, garam masala
  ["8 g flat-leaf parsley, chopped", [170416]], // Parsley, fresh
  ["1 banana", [173944]], // Bananas, raw
  ["¼ tsp ground cloves", [171321]], // Spices, cloves, ground
  ["150 g plain yogurt", [81013025]], // Yogurt, whole milk, plain, unsweetened
  ["½ tsp chili powder", [171319]], // Spices, chili powder
  ["192 g red lentils, dry", [174284]], // Lentils, pink or red, raw
  ["3 tbsp Dutch-process cocoa powder", [169593]], // Cocoa, dry powder, unsweetened
  ["1 tsp sriracha", [171186]], // Sauce, hot chile, sriracha
  ["320 g brown basmati rice, dry", [83110866]], // Rice, brown, basmati, raw
  ["1 tsp curry powder", [170924]], // Spices, curry powder
  ["2 cups gluten-free oat flour", [89030190, 169741]], // Flour, oat flour | Oat flour, partially debranned
  ["140 g cashews, raw", [170162]], // Nuts, cashew nuts, raw
  ["1 tbsp fish sauce", [174531]], // Sauce, fish, ready-to-serve
  ["2 egg yolks", [172184]], // Egg, yolk, raw, fresh
  ["20 g fresh yeast", [175042, 96503100]], // Leavening agents, yeast, baker's, compressed | Yeast, compressed
  ["1 cup almond flour", [91006087]], // Almond flour
  ["¼ tsp ground cardamom", [170919]], // Spices, cardamom
  ["500 g cauliflower", [169986]], // Cauliflower, raw
  ["250 g quark (túró)", [91000076]], // Quark 10% fat
  ["300 g cremini mushrooms", [168434]], // Mushrooms, brown, italian, or crimini, raw
  ["81 g white beans, dry", [175202]], // Beans, white, mature seeds, raw
  ["1 tbsp white wine vinegar", [82011220, 89000929, 81017017]], // Vinegar, red wine | Vinegar, wine vinegar | Vinegar, grape (wine vinegar)
  ["320 g whole-wheat penne, dry", [169738]], // Pasta, whole-wheat, dry
  ["2 tbsp peanut butter", [172470]], // Peanut butter, smooth style, without salt
  ["150 g feta cheese", [87000108]], // Cheese, feta
  ["400 g sweet potato", [168482]], // Sweet potato, raw, unprepared
  ["1 egg yolk", [172184]], // Egg, yolk, raw, fresh
  ["1 medium yellow onion, diced", [91000344]], // Onion yellow
  ["400 g firm tofu", [172475]], // Tofu, raw, firm, prepared with calcium sulfate
  ["60 g spinach", [168462]], // Spinach, raw
  ["250 g ricotta", [170851]], // Cheese, ricotta, whole milk
  ["160 g brown jasmine rice, dry", [169703, 169706, 84007648]], // Rice, brown, long-grain, raw | Rice, brown, medium-grain, raw | Rice, brown, uncooked
  ["1 mango", [169910]], // Mangos, raw
  ["225 g cream cheese", [173418]], // Cheese, cream
  ["½ cup applesauce, unsweetened", [171695, 89000472]], // Applesauce, canned, unsweetened, without added a; Fineli Applesauce, unsweetened (weighed by its own decilitre)
  ["320 g whole-wheat spaghetti, dry", [169738]], // Pasta, whole-wheat, dry
  ["80 g sun-dried tomatoes", [168567]], // Tomatoes, sun-dried
  ["1 tbsp coconut aminos", [9000122]], // Coconut aminos (coconut sap seasoning sauce)
  ["4 medium sweet potatoes", [168482]], // Sweet potato, raw, unprepared
  ["30 g dried cranberries", [9000120]], // Cranberries, dried, unsweetened
  ["2 bananas", [173944]], // Bananas, raw
  ["1 apple", [171688]], // Apples, raw, with skin
  ["200 g whole-grain spelt flour", [91003786]], // Spelt flour wholegrain
  ["40 g hemp hearts", [170148]], // Seeds, hemp seed, hulled
  ["66 g black beans, dry", [175186]], // Beans, black turtle, mature seeds, raw
  ["1 tsp ground caraway", [170918]], // Spices, caraway seed
  ["100 g green beans", [169961]], // Beans, snap, green, raw
  ["1 tbsp hemp seeds", [170148]], // Seeds, hemp seed, hulled
  ["2 red bell peppers", [2258590]], // Peppers, bell, red, raw
  ["200 g broccoli florets", [170379, 81006263]], // Broccoli, raw | Broccoli, florets, raw
  ["2 tbsp potato starch", [92005020]], // Potato starch
  ["30 g desiccated coconut", [170170]], // Nuts, coconut meat, dried (desiccated), not swee
  ["240 ml soy milk, unsweetened", [9000102]], // Milk, soy, unsweetened, unfortified
  ["320 g whole-wheat pasta, dry", [169738]], // Pasta, whole-wheat, dry
  ["1 pinch freshly ground black pepper", [170931]], // Spices, pepper, black
  ["1 shallot", [170499]], // Shallots, raw
  ["50 g almonds", [170567]], // Nuts, almonds
  ["4 g cilantro leaves, fresh", [169997]], // Coriander (cilantro) leaves, raw
  ["1 tbsp thyme leaves, fresh", [173470]], // Thyme, fresh
  ["50 g pecans", [170182]], // Nuts, pecans
  ["1 jalapeño", [168576]], // Peppers, jalapeno, raw
  ["1 tbsp ground flaxseed", [2262075]], // Flaxseed, ground
  ["35 g sunflower seeds", [84008215]], // Seed, sunflower
  ["50 g green onions, chopped", [170005, 88162802]], // Onions, spring or scallions (includes tops and b | Welsh onion, Bunching onion, Green onion
  ["100 g celeriac", [170400]], // Celeriac, raw
  ["100 g frozen green peas", [170419]], // Peas, green, raw
  ["30 g flaked almonds", [83140870]], // Almonds, flaked and ground
  ["400 g cod fillet", [95401253]], // Cod, fresh, raw
  ["3 egg whites", [172183]], // Egg, white, raw, fresh
  ["80 g arugula", [169387]], // Arugula, raw
  ["30 ml fresh lime juice", [168156]], // Lime juice, raw
  ["400 g salmon fillet", [175167]], // Fish, salmon, Atlantic, farmed, raw
  ["2 tbsp extra-virgin olive oil", [92008112]], // Oil, olive, Extra Virgin
  ["500 g butternut squash", [169295]], // Squash, winter, butternut, raw
  ["1 cup oat flour", [89030190, 169741]], // Flour, oat flour | Oat flour, partially debranned
  ["150 g shiitake mushrooms", [91007034]], // Shiitake mushroom
  ["¼ tsp chipotle powder", [9000109]], // Spices, chipotle chile, ground
  ["100 g ice cubes", [174158]], // Water, bottled, generic
  ["80 g pomegranate seeds", [169134]], // Pomegranates, raw
  ["150 g frozen shelled edamame", [81006017]], // Edamame (green soybeans), frozen
  ["125 g raspberries", [167755]], // Raspberries, raw
  ["1 tbsp almond butter", [168588]], // Nuts, almond butter, plain, without salt added
  ["3 scallions, thinly sliced", [170005]], // Onions, spring or scallions (includes tops and b
  ["2 ripe bananas", [173944]], // Bananas, raw
  ["1 tsp dried marjoram", [170928]], // Spices, marjoram, dried
  ["1 whole-wheat baguette", [174091]], // Bread, french or vienna, whole wheat
  ["500 g oyster mushrooms", [168580]], // Mushrooms, oyster, raw
  ["9 g wild blueberries, fresh or thawed", [173949, 167640]], // Blueberries, wild, frozen | Blueberries, wild, raw (Alaska Native)
  ["1 tbsp avocado oil", [173573]], // Oil, avocado
  ["2 radishes", [169276]], // Radishes, raw
  ["250 g mascarpone", [82019584]], // Mascarpone cheese, from cow's milk
  ["2 celery stalks", [169988]], // Celery, raw
  ["50 g hazelnuts", [170581]], // Nuts, hazelnuts or filberts
  ["10 g coriander leaves, fresh", [169997]], // Coriander (cilantro) leaves, raw
  ["1 spring onion", [170005]], // Onions, spring or scallions (includes tops and b
  ["400 g beetroot", [169145]], // Beets, raw
  ["4 whole-wheat tortillas", [174081]], // Tortillas, ready-to-bake or -fry, whole wheat
  ["1 eggplant", [169228]], // Eggplant, raw
  ["320 g whole-wheat orzo, dry", [169738]], // Pasta, whole-wheat, dry
  ["250 g brown lentils, dry", [172420]], // Lentils, raw
  ["1 tsp dried basil", [171317]], // Spices, basil, dried
  ["80 g hulled hemp seeds", [170148]], // Seeds, hemp seed, hulled
  ["170 g semisweet chocolate, finely chopped", [93000498]], // Chocolate, semisweet
  ["100 g ice", [174158]], // Water, bottled, generic
  ["20 g shredded coconut, unsweetened", [170170]], // Nuts, coconut meat, dried (desiccated), not swee
  ["2 pears", [169118]], // Pears, raw
  ["200 g broccoli", [170379]], // Broccoli, raw
  ["1 Medjool date, pitted", [168191]], // Dates, medjool
  ["60 g aged pecorino", [9000139]], // Cheese, pecorino romano
  ["1 leek", [169246]], // Leeks, (bulb and lower leaf-portion), raw
  ["1 large potato, diced", [170026]], // Potatoes, flesh and skin, raw
  ["320 g bulgur, dry", [84001929]], // Bulgur, uncooked
  ["2 leeks", [169246]], // Leeks, (bulb and lower leaf-portion), raw
  ["46 g chickpea flour", [174288]], // Chickpea flour (besan)
  ["400 g canned diced tomatoes", [170501]], // Tomatoes, crushed, canned
  ["¼ tsp mustard powder", [84005972, 170929]], // Mustard powder | Spices, mustard seed, ground
  ["1 kg floury potatoes", [170026]], // Potatoes, flesh and skin, raw
  ["1 ripe banana", [173944]], // Bananas, raw
  ["2 frozen bananas", [173944]], // Bananas, raw
  ["2 red onions", [89034234]], // Onion, red onion
  ["30 g grated Parmesan", [170848, 173431]], // Cheese, parmesan, hard | Cheese, parmesan, shredded
  ["4 slices whole-wheat bread", [172688]], // Bread, whole-wheat, commercially prepared
  ["60 g tapioca starch", [9000149]], // Tapioca starch (tapioca flour)
  ["40 g sliced almonds", [170567]], // Nuts, almonds
  ["400 g Brussels sprouts", [170383]], // Brussels sprouts, raw
  ["2 aubergines", [169228]], // Eggplant, raw
  ["320 g whole-wheat tagliatelle, dry", [169738]], // Pasta, whole-wheat, dry
  ["1 head romaine lettuce", [169247]], // Lettuce, cos or romaine, raw
  ["3 tbsp smooth peanut butter", [172470]], // Peanut butter, smooth style, without salt
  ["200 g fresh spinach", [168462]], // Spinach, raw
  ["150 g plain Greek yogurt", [171304]], // Yogurt, Greek, plain, whole milk
];

/** Lines the matcher gets wrong today, with what it picks instead. */
const KNOWN_MISSES = new Map<string, string>([
  // Picks Taiwan FDA "Coriander, fragrant (xiang yuan sui), raw": the cilantro record is filed under "leaves", a form word the line does not name.
  ['15 g coriander, fresh', 'Coriander, fragrant (xiang yuan sui), raw'],
]);

/** Accuracy the set must keep (measured: every line but the known misses). */
const MIN_CORRECT = 0.995;

beforeAll(() => primeFoods(foodsData as FoodRecord[]));

const CONTEXT = { title: '', course: '', servings: 1, instructions: '' };
/** The food the authoring flow selects for a line: the matcher's pick, then the house rules. */
function selected(raw: string): number | null {
  const row = buildRow(raw);
  const rows = normalizeRows([row], CONTEXT as Parameters<typeof normalizeRows>[1]).rows;
  return rows[0]?.selectedFdcId ?? row.selectedFdcId;
}

describe('matcher regression set (most common recipe lines)', () => {
  it('selects an accepted record for every line but the known misses', () => {
    const misses: string[] = [];
    let covered = 0;
    let correct = 0;
    for (const [raw, accepted] of EXPECTED) {
      const id = selected(raw);
      if (id != null) covered++;
      if (id != null && accepted.includes(id)) correct++;
      else misses.push(raw);
    }
    const n = EXPECTED.length;
    console.log(`matcher regression set: ${n} lines, coverage ${((100 * covered) / n).toFixed(1)} %, correct ${((100 * correct) / n).toFixed(1)} %`);
    expect(misses.filter((m) => !KNOWN_MISSES.has(m))).toEqual([]);
    expect(correct / n).toBeGreaterThanOrEqual(MIN_CORRECT);
  }, 60_000);

  it('lists only misses that still miss', () => {
    for (const raw of KNOWN_MISSES.keys()) {
      const accepted = EXPECTED.find(([r]) => r === raw)![1];
      expect(accepted, raw).not.toContain(selected(raw));
    }
  });
});

describe('the matcher does not take another form of the food than the line names', () => {
  const foods = foodsData as FoodRecord[];
  const desc = (raw: string) => {
    const id = selected(raw);
    return foods.find((f) => f.fdcId === id)?.description ?? '';
  };
  const candidates = (raw: string) => buildRow(raw).candidates.map((m) => m.food.description);
  it('a red chilli is the fresh pod, not chili oil', () => {
    expect(desc('1 red chilli')).not.toMatch(/\boil\b/i);
    expect(desc('1 red chili')).not.toMatch(/\boil\b/i);
  });
  it('raw cashews are the nut, not a cashew drink', () => expect(desc('140 g cashews, raw')).toMatch(/^Nuts, cashew/));
  it('dry red lentils are the pulse, not red lentil pasta', () => expect(desc('200 g red lentils, dry')).toMatch(/^Lentils\b/));
  it('sliced almonds list no almond drink among the first candidates', () => {
    expect(candidates('2 tbsp sliced almonds').slice(0, 3).some((d) => /\bdrink\b/i.test(d))).toBe(false);
  });
  it('whole-wheat bread is the sliced loaf, not pita or crumbs', () => expect(desc('2 slices whole-wheat bread')).toMatch(/^Bread, whole-wheat\b/));
  it('pomegranate seeds are the fruit, not flaxseed', () => expect(desc('1/4 cup pomegranate seeds')).toMatch(/^Pomegranates?\b/));
  it('black pepper is the spice', () => expect(desc('1/2 tsp black pepper')).toMatch(/pepper, black/i));
  it('eggs list the whole egg first, not the yolk', () => expect(candidates('2 eggs')[0]).toMatch(/^Egg, whole/));
  it('tomatoes list the plain tomato first', () => expect(candidates('3 tomatoes')[0]).toMatch(/^Tomatoes, red, ripe, raw/));
  it('lemon zest is the raw peel, dried lemon peel the dried record', () => {
    expect(desc('1 tsp lemon zest')).toBe('Lemon peel, raw');
    expect(desc('zest of 1 lemon')).toBe('Lemon peel, raw');
    expect(desc('3 tbsp dried lemon peel, ground')).toBe('Lemon peel, dried');
  });
  it('white mushrooms are the button mushroom, not white beech', () => expect(desc('600 g white mushrooms')).toBe('Mushrooms, white, raw'));
});
