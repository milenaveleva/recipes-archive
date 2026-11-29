/**
 * Samsung Food import ids, shared by build.mjs. An id is the Samsung Food recipe id (the
 * hex path segment of https://app.samsungfood.com/recipes/<id>); the archive recipe's
 * `source.url` is that page.
 */
export const SOURCE = 'samsungfood.com';
export const ID_RE = /^[0-9a-f]{20,40}$/;
export const urlOf = (id) => `https://app.samsungfood.com/recipes/${id}`;

/** The import id of an archive recipe whose source is a Samsung Food recipe page (its frontmatter `data`), else null. */
export function sourceIdOf(data) {
  if (data?.source?.name !== SOURCE) return null;
  return /samsungfood\.com\/recipes\/([0-9a-f]+)/.exec(data.source.url ?? '')?.[1] ?? null;
}
