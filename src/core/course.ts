/**
 * Recipe course → canonical course key.
 *
 * `course` is free text in frontmatter ("Main Course", "mains", "Entrée", "Starter"), so it
 * is normalised (case, whitespace, accents, plural, common synonyms) before it is read.
 * This is the one course normaliser: the validation gate's kcal-per-serving ranges and
 * carbohydrate-base checks (validate.ts) key off `normalizeCourse`.
 */

export type CourseKey =
  | 'main'
  | 'soup'
  | 'salad'
  | 'breakfast'
  | 'appetizer'
  | 'side'
  | 'bread'
  | 'snack'
  | 'dessert'
  | 'drink'
  | 'sauce'
  | 'condiment';

/** Normalised spellings → course key. Keys are lowercase, accent-free, single-spaced. */
const COURSE_SYNONYMS: Record<string, CourseKey> = {
  main: 'main',
  'main course': 'main',
  'main dish': 'main',
  'main meal': 'main',
  entree: 'main',
  dinner: 'main',
  lunch: 'main',
  supper: 'main',
  soup: 'soup',
  stew: 'soup',
  broth: 'soup',
  salad: 'salad',
  breakfast: 'breakfast',
  brunch: 'breakfast',
  appetizer: 'appetizer',
  appetiser: 'appetizer',
  starter: 'appetizer',
  'hors d oeuvre': 'appetizer',
  antipasto: 'appetizer',
  antipasti: 'appetizer',
  tapa: 'appetizer',
  tapas: 'appetizer',
  mezze: 'appetizer',
  meze: 'appetizer',
  side: 'side',
  'side dish': 'side',
  bread: 'bread',
  loaf: 'bread',
  flatbread: 'bread',
  roll: 'bread',
  snack: 'snack',
  dessert: 'dessert',
  pudding: 'dessert',
  sweet: 'dessert',
  cake: 'dessert',
  baking: 'dessert',
  'baked good': 'dessert',
  drink: 'drink',
  beverage: 'drink',
  cocktail: 'drink',
  mocktail: 'drink',
  smoothie: 'drink',
  juice: 'drink',
  sauce: 'sauce',
  dip: 'sauce',
  dressing: 'sauce',
  condiment: 'condiment',
  spread: 'condiment',
  preserve: 'condiment',
  jam: 'condiment',
  pickle: 'condiment',
  chutney: 'condiment',
  relish: 'condiment',
};

function canonical(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z]+/g, ' ')
    .trim();
}

function lookup(text: string): CourseKey | null {
  const key = canonical(text);
  if (!key) return null;
  // Exact, then plural forms ("Side dishes", "Mains", "Desserts").
  for (const form of [key, key.replace(/es$/, ''), key.replace(/s$/, '')]) {
    if (Object.hasOwn(COURSE_SYNONYMS, form)) return COURSE_SYNONYMS[form];
  }
  return null;
}

/**
 * Canonical course key for a free-text course, or null when unrecognised/empty. A list
 * ("Main Course, Side Dish") resolves to its first recognised entry.
 */
export function normalizeCourse(course?: string | null): CourseKey | null {
  if (course == null) return null;
  for (const part of course.split(/[,;/|]/)) {
    const key = lookup(part);
    if (key) return key;
  }
  return null;
}
