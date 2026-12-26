/**
 * Monash FODMAP import ids, shared by fetch.mjs, build.mjs and classify.mjs. An id is the
 * source page's path segment (https://www.monashfodmap.com/recipe/<segment>/), URL-decoded
 * and folded to ASCII (`kartoffelkn%C3%B6del-…` → `kartoffelknodel-…`); every page holds one
 * recipe. The segment itself is kept as `path` in index.json and the raw record.
 */
export const LIST = 'Monash FODMAP';
export const SOURCE = 'monashfodmap.com';
export const ORIGIN = 'https://www.monashfodmap.com';
export const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
/** Monash recipes are Australian: a tablespoon is the 20 ml Australian tablespoon. */
export const SPOON = 'AU';

/** The import id of a /recipe/<segment>/ path segment, or null when it folds to no valid id. */
export function idOf(segment) {
  let s;
  try {
    s = decodeURIComponent(segment);
  } catch {
    return null;
  }
  const id = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').toLowerCase();
  return ID_RE.test(id) ? id : null;
}

/** The page URL of a path segment (as written in the sitemap, percent-encoded). */
export const pageUrl = (segment) => `${ORIGIN}/recipe/${segment}/`;

/**
 * The import id of an archive recipe this importer wrote (its frontmatter `data`), else null.
 * A hand-written recipe that only cites the source is not in the import list, so it is never
 * treated as an import and never replaced.
 */
export function sourceIdOf(data) {
  if (data?.source?.name !== SOURCE || !(data.lists ?? []).includes(LIST)) return null;
  const segment = /monashfodmap\.com\/recipe\/([^/?#]+)/.exec(data.source.url ?? '')?.[1];
  return segment ? idOf(segment) : null;
}
