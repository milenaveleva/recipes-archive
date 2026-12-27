/**
 * Volume density (g/ml) of a food whose record carries no burnt-in density (`per100g`), from the
 * generated src/data/food-density.json (scripts/build-food-density.mjs): the food's own Fineli
 * household measure, else a reviewed USDA FoodData Central portion of the same food, else the
 * FAO/INFOODS Density Database 2.0. A cut, grated or whole-piece solid poured into a cup is
 * low-confidence (Partridge 2018).
 */
import densityData from '../data/food-density.json';

export interface FoodDensity {
  gPerMl: number;
  confidence: 'high' | 'low';
  source: string;
}
interface DensityEntry extends FoodDensity {
  forms?: Record<string, { gPerMl: number; source: string }>;
}

/** Form words that name a step that may follow the measuring. */
const POST_MEASURE = new Set(['sifted']);

const TABLE = densityData as unknown as Record<string, DensityEntry | string>;

/**
 * The density of a food for a line, or null when the table has none. A preparation word the
 * entry lists (`sliced`, `packed`, `sifted`, …) in the line's text selects that form's density.
 */
export function densityFor(fdcId: number | null | undefined, text = ''): FoodDensity | null {
  if (fdcId == null) return null;
  const e = TABLE[String(fdcId)];
  if (!e || typeof e !== 'object') return null;
  const t = text.toLowerCase();
  // A step done after measuring ("2 cups icing sugar, sifted", "icing sugar (sifted)", an appended
  // note "icing sugar sifted") does not change the cup: a post-measure word counts only as an
  // adjective before the food ("2 cups sifted icing sugar"), outside brackets and before the
  // line's first comma, followed by a word that is not a connective.
  const head = t.replace(/\([^)]*\)/g, ' ').split(',')[0];
  for (const [word, f] of Object.entries(e.forms ?? {})) {
    const re = POST_MEASURE.has(word) ? new RegExp(`\\b${word}\\s+(?!(?:and|or|then|before|after|again|twice|once|well|through|into|onto|over|to|if)\\b)[a-z]`) : new RegExp(`\\b${word}\\b`);
    if (re.test(POST_MEASURE.has(word) ? head : t)) return { gPerMl: f.gPerMl, confidence: e.confidence, source: f.source };
  }
  return { gPerMl: e.gPerMl, confidence: e.confidence, source: e.source };
}
