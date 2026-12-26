/**
 * Which GI-changing form (`starchForm`) an ingredient line's starch is eaten in, read from
 * the recipe's own words (scripts/set-starch-forms.mjs).
 */
export const BISCUIT_TITLE = /\b(cookies?|biscuits?|biscotti|shortbread|snickerdoodles?|gingersnaps?)\b/i;
/** The American biscuit is a scone-like quick bread, not a baked biscuit. */
const QUICK_BREAD = /\b(buttermilk biscuits?|biscuits? and gravy|drop biscuits?)\b/i;
/** A method sentence that mashes the potato itself ("mash the potatoes", "potatoes … until mashed"). */
const MASH_POTATO = /\bmash(ed|ing)?\b(\s+\S+){0,3}\s+potato|\bpotato(es)?\b(\s+\S+){0,5}\s+(until\s+)?(mash|mashed)\b|\bpotato mash\b/i;
const MASH = /\bmash(ed|ing)?\b/i;

/** The form a line takes, or null. */
export function formFor({ title, method, raw, item, cooking, forms }) {
  if (!forms) return null;
  const text = `${raw ?? ''} ${item ?? ''}`;
  if (forms.mashed && (MASH.test(text) || MASH_POTATO.test(method))) return 'mashed';
  if (forms.biscuit && cooking === 'baked' && BISCUIT_TITLE.test(title) && !QUICK_BREAD.test(title)) return 'biscuit';
  return null;
}
