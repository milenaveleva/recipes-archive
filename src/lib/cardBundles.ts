/**
 * The recipe cards the home page fetches, grouped into a fixed number of HTML fragments
 * (`/cards/<n>/`). A card's bundle depends on its slug alone, so the page needs no lookup table
 * and stays right when a newer build is deployed while it is open.
 */
export const BUNDLES = 400;

/** The bundle holding a recipe's card: FNV-1a over the slug. */
export function bundleOf(slug: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < slug.length; i++) h = Math.imul(h ^ slug.charCodeAt(i), 0x01000193) >>> 0;
  return h % BUNDLES;
}

/** `count` of the items, picked at random. */
export function sample<T>(items: readonly T[], count: number, random: () => number = Math.random): T[] {
  const pool = [...items];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}
