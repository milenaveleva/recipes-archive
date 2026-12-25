/**
 * Build-time slice of `src/data/kifli-terms.json` (food record → Hungarian kifli product words)
 * holding only the foods one recipe uses, so each page embeds just its own entries.
 */
import TERMS from '../data/kifli-terms.json';
import type { KifliTerms } from './kifliBasket';

const ALL = TERMS as unknown as Record<string, KifliTerms>;

export function kifliTermsFor(fdcIds: (number | null | undefined)[]): Record<string, KifliTerms> {
  const out: Record<string, KifliTerms> = {};
  for (const id of fdcIds) if (id != null && ALL[String(id)]) out[String(id)] = ALL[String(id)];
  return out;
}
