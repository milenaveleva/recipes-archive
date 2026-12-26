/**
 * Category defaults of the FODMAP build (scripts/build-fodmap.mjs step 5), frozen into a
 * committed table (category-defaults.json) so they do not move when foods are added to or
 * removed from the database: a food with no measured, species, family or by-nature value takes
 * the frozen median per gram of dry matter of its USDA category, times its own dry matter.
 * The table lists, per category and component, the median, the number of foods and the exact
 * foods (fdcId and name) it was computed from. `freezeCategoryDefaults` recomputes it, and
 * build-fodmap.mjs calls it only on the explicit `--refreeze-categories` flag.
 */

/** The table key of a food's category (a food without one shares the "(no category)" default). */
export const categoryKey = (category) => category ?? '(no category)';

const median = (xs) => {
  const a = [...xs].sort((x, y) => x - y);
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};

/**
 * Build the frozen table from a category pool: Map(category → { field: [{ dm, fdcId, name }] }).
 * Categories and foods are sorted, so the same pool always writes the same file.
 */
export function freezeCategoryDefaults(pool) {
  const categories = {};
  for (const raw of [...pool.keys()].sort((a, b) => categoryKey(a).localeCompare(categoryKey(b)))) {
    const cat = categoryKey(raw);
    const fields = pool.get(raw);
    const foods = {};
    const entry = { foods, fields: {} };
    for (const field of Object.keys(fields).sort()) {
      const es = [...fields[field]].sort((a, b) => a.fdcId - b.fdcId);
      if (!es.length) continue;
      for (const e of es) foods[e.fdcId] = e.name;
      entry.fields[field] = { dm: median(es.map((e) => e.dm)), n: es.length, from: es.map((e) => e.fdcId) };
    }
    categories[cat] = entry;
  }
  return categories;
}

/** The frozen default of one category and component: { dm, n } (g per g dry matter), or null. */
export function categoryDefault(table, category, field) {
  const f = table?.[categoryKey(category)]?.fields?.[field];
  return f ? { dm: f.dm, n: f.n } : null;
}

/** The table as committed: one line per category's food list and per component, for readable diffs. */
export function serializeCategoryDefaults(doc, table) {
  const cats = Object.entries(table).map(([cat, e]) => {
    const fields = Object.entries(e.fields).map(([k, v]) => `      ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n');
    return `    ${JSON.stringify(cat)}: {\n      "foods": ${JSON.stringify(e.foods)},\n      "fields": {\n${fields.replace(/^ {6}/gm, '        ')}\n      }\n    }`;
  });
  return `{\n  "_doc": ${JSON.stringify(doc)},\n  "categories": {\n${cats.join(',\n')}\n  }\n}\n`;
}
