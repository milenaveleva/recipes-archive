/**
 * The reviewed GI food-identity table (src/data/gi-identities.json): each identity is one
 * food in one form and state, its GI the mean (or, for a subgroup, the median) of the
 * Atkinson (or reviewed literature) rows it cites, so the value is a pure function of the
 * reference table.
 *
 * A reference is "<table>#<food number>" for a study row (2021 = Atkinson 2021
 * Supplemental Table 1; 2008 / 2008-A2 = Atkinson 2008 Tables A1 / A2; lit = a reviewed
 * study row of src/data/gi-literature.json) or
 * "<table>|<exact name>" for one of the table's own official means.
 */

/** Index the parsed reference by row number and by official-mean name. */
export function indexReference(reference) {
  const rows = new Map();
  const means = new Map();
  const ambiguous = new Set();
  for (const r of reference) {
    if (!r.mean) { rows.set(`${r.t}#${r.no}`, r); continue; }
    const key = `${r.t}|${r.food}`;
    // Two official means can share a name (2021 prints "Roasted sweet potato, mean of 11
    // studies" for the oven and the charcoal sets); such a mean is cited by its rows instead.
    if (means.has(key)) ambiguous.add(key);
    means.set(key, r);
  }
  for (const k of ambiguous) means.delete(k);
  return { rows, means, ambiguous };
}

/** The reference entry a citation names, or null. */
export function resolveRef(index, ref) {
  return ref.includes('#') ? index.rows.get(ref) ?? null : index.means.get(ref) ?? null;
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * The GI an identity's citations give: the mean of the cited GIs ("stat": "median" takes
 * the median), rounded to a whole number. An identity with "definition" is the test's own
 * reference food (glucose, GI 100 by definition, ISO 26642): its cited mean only documents
 * the tested scatter around that value. Throws on a citation the table does not hold.
 */
export function identityGi(index, identity, key = '?') {
  if (identity.basis === 'minor') return 0;
  if (identity.definition != null) return identity.definition;
  const gis = identity.refs.map((ref) => {
    const hit = resolveRef(index, ref);
    if (!hit) throw new Error(`GI identity ${key}: reference ${ref} is not in gi-reference.json`);
    return hit.gi;
  });
  if (!gis.length) throw new Error(`GI identity ${key} cites no reference`);
  const v = identity.stat === 'median' ? median(gis) : gis.reduce((a, b) => a + b, 0) / gis.length;
  return Math.round(v);
}

/** Every identity a key's variants point to (cooking, mashed, dough, biscuit, juice, canned). */
export function variantKeys(identity) {
  const v = identity.variants ?? {};
  return [...Object.values(v.cooking ?? {}), v.mashed, v.dough, v.biscuit, v.juice, v.canned].filter(Boolean);
}

const TABLE = { 2021: 'Atkinson 2021', 2008: 'Atkinson 2008 Table A1', '2008-A2': 'Atkinson 2008 Table A2', lit: 'literature (gi-literature.json)' };

/**
 * Citation line for an identity: its label, then each table it draws on with the rows or
 * official means cited ("Potato, boiled — Atkinson 2021: Boiled potato, mean of 29 studies").
 */
export function identitySource(index, identity) {
  if (identity.basis === 'minor') return `${identity.label} (Louie 2015; Sluik 2016)`;
  const byTable = new Map();
  for (const ref of identity.refs) {
    const [table, rest] = ref.includes('#') ? ref.split('#') : ref.split('|');
    const list = byTable.get(table) ?? byTable.set(table, []).get(table);
    list.push(ref.includes('#') ? `#${rest}` : rest);
  }
  const parts = [...byTable].map(([t, list]) => {
    const rows = list.filter((x) => x.startsWith('#')).map((x) => Number(x.slice(1))).sort((a, b) => a - b);
    const means = list.filter((x) => !x.startsWith('#'));
    const span = rows.length > 2 && rows[rows.length - 1] - rows[0] === rows.length - 1
      ? [`rows ${rows[0]}–${rows[rows.length - 1]}`]
      : rows.length ? [`row${rows.length > 1 ? 's' : ''} ${rows.join(', ')}`] : [];
    return `${TABLE[t] ?? t}: ${[...means, ...span].join('; ')}`;
  });
  const stat = identity.stat === 'median' ? ' (median)' : '';
  const def = identity.definition != null ? ` (the reference food, GI ${identity.definition} by definition, ISO 26642)` : '';
  return `${identity.label} — ${parts.join('; ')}${stat}${def}`;
}
