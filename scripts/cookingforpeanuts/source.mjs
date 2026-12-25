/**
 * Cooking for Peanuts (Nisha Melvani) import ids, shared by fetch.mjs, build.mjs and
 * classify.mjs. A post's id is its path segment (https://cookingforpeanuts.com/<slug>/); a post
 * holding more than one recipe card gives its second and later cards the ids `<slug>--2`,
 * `<slug>--3`, ….
 */
export const LIST = 'Nisha Melvani';
export const SOURCE = 'cookingforpeanuts.com';
export const ORIGIN = 'https://cookingforpeanuts.com';
export const ID_RE = /^[a-z0-9][a-z0-9-]*(?:--(?:[2-9]|[1-9]\d+))?$/;
export const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

/** The post slug of an id (`<slug>--2` → `<slug>`) and the card index (0-based). */
export function splitId(id) {
  const m = /^(.*?)(?:--([2-9]|[1-9]\d+))?$/.exec(id);
  return { slug: m[1], card: m[2] ? Number(m[2]) - 1 : 0 };
}

/** The id of a post's card (0-based). */
export const cardId = (slug, card) => (card ? `${slug}--${card + 1}` : slug);

/** The URL of a post slug. */
export const pageUrl = (slug) => `${ORIGIN}/${slug}/`;

/**
 * The import id of an archive recipe this importer wrote (its frontmatter `data`), else null.
 * A hand-written recipe that only cites the source is not in the import list, so it is never
 * treated as an import and never replaced. The source URL of a later card carries `#recipe-<n>`.
 */
export function sourceIdOf(data) {
  if (data?.source?.name !== SOURCE || !(data.lists ?? []).includes(LIST)) return null;
  const m = /cookingforpeanuts\.com\/([a-z0-9-]+)\/?(?:#recipe-([2-9]|[1-9]\d+))?$/.exec(data.source.url ?? '');
  return m ? cardId(m[1], m[2] ? Number(m[2]) - 1 : 0) : null;
}

/** The source URL stored for an id. */
export function sourceUrlOf(id) {
  const { slug, card } = splitId(id);
  return card ? `${pageUrl(slug)}#recipe-${card + 1}` : pageUrl(slug);
}
