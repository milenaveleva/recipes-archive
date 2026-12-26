/**
 * Reference rows that may name the same food as a composition record: a token (Jaccard)
 * match within the record's reference category (gi-category.mjs). It only suggests rows
 * for a reviewer choosing a food's identity (`node scripts/match-gi.mjs --suggest`); a GI
 * always comes from the reviewed identity table, never from a suggestion.
 *
 * Brand rows (a manufacturer in parentheses) and GI-lowered variants are left out, and
 * words that describe a state rather than a food (uncooked, dry, pearl, raw …) are not
 * tokens, so "Barley, pearl, uncooked" meets "Pearl barley, boiled".
 */
import { refCategoryFor } from './gi-category.mjs';

const STOP = new Set(['raw', 'cooked', 'boiled', 'prepared', 'with', 'without', 'and', 'or', 'the',
  'of', 'in', 'all', 'commercial', 'varieties', 'includes', 'usda', 'ns', 'as', 'to', 'from', 'made',
  'unenriched', 'enriched', 'regular', 'plain', 'fresh', 'whole', 'generic', 'drained', 'salt', 'added',
  'low', 'fat', 'reduced', 'skim', 'nonfat', 'lowfat', 'unprepared', 'seedless', 'brand',
  'uncooked', 'dry', 'dried', 'pearl', 'pearled', 'hulled', 'mature', 'seeds', 'mean', 'foods', 'studies']);
const BRAND = /\([^()]*(?:™|®|\b(?:ltd|pty|inc|co|llc|gmbh|limited|brand|company|companies|foods|australia|usa|canada|uk|italy|japan|china|new zealand|france|germany|sweden|denmark)\b)[^()]*\)?/i;
const GI_VARIANT = /\b(?:low|lower|reduced|decreased|increased)[- ]GI\b|\bGI variant\b/i;
const singular = (w) => (w.length > 4 && /ies$/.test(w) ? w.slice(0, -3) + 'y'
  : w.length > 4 && /(oes|ches|shes|sses|xes)$/.test(w) ? w.slice(0, -2)
    : w.length > 3 && /s$/.test(w) && !/(ss|us|is)$/.test(w) ? w.slice(0, -1) : w);
const SPELLING = new Map([['chilli', ['chili']], ['wholemeal', ['whole', 'wheat']], ['wholewheat', ['whole', 'wheat']], ['yoghurt', ['yogurt']]]);
export const tokens = (s) => new Set(
  s.replace(/\(includes foods for usda[^)]*\)?/gi, ' ').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w)).flatMap((w) => SPELLING.get(w) ?? [w]).map(singular));
const jaccard = (a, b) => {
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter || 1);
};

/** Builds a suggester over the parsed reference (src/data/gi-reference.json). */
export function makeSuggester(reference) {
  const rows = reference.filter((r) => !BRAND.test(r.food) && !GI_VARIANT.test(r.food))
    .map((r) => ({ ...r, tok: tokens(r.food) }));
  /** The `n` best reference rows for a food, best first: { ref, food, gi, score }. */
  return (food, n = 3) => {
    const cat = refCategoryFor(food);
    const ft = tokens(food.description ?? '');
    return rows.filter((r) => !cat || r.cat === cat)
      .map((r) => ({ ref: r.mean ? `${r.t}|${r.food}` : `${r.t}#${r.no}`, food: r.food, gi: r.gi, score: jaccard(ft, r.tok) }))
      .filter((s) => s.score > 0).sort((a, b) => b.score - a.score).slice(0, n);
  };
}
