/**
 * Ingredient thumbnails: one Wikimedia Commons picture per food record (or per unmatched food line), built by
 * scripts/build-ingredient-images.mjs into public/ingredients/ with its credit in src/data/ingredient-images.json.
 */
import manifest from '../data/ingredient-images.json';
import { withBase } from './url';

export interface ImageCredit {
  item: string;
  image: string;
  file: string;
  source: string;
  author: string;
  licence: string;
  licenceUrl?: string;
}

export const ingredientImages = manifest as Record<string, ImageCredit>;

/** The manifest key for a recipe line: its fdcId, or "item:<item>" for a line with no food record. */
export function imageKey(line: { fdcId?: number | null; item: string }): string {
  return line.fdcId != null ? String(line.fdcId) : `item:${line.item.toLowerCase()}`;
}

export function ingredientImage(line: { fdcId?: number | null; item: string }): { src: string; credit: ImageCredit } | null {
  const credit = ingredientImages[imageKey(line)];
  return credit ? { src: withBase(`/ingredients/${credit.image}`), credit } : null;
}
