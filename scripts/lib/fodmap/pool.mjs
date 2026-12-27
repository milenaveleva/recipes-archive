/**
 * The pools of measured FODMAP values the build borrows from (scripts/build-fodmap.mjs steps 2
 * and 3), and the rules that decide which source has a vote. An entry is one measured value:
 * { dm: g per g dry matter, share: the sample's dry share, ref: "<source>[:<code>]", cooked,
 * superseded, fraction }.
 */

export const median = (xs) => {
  const a = [...xs].sort((x, y) => x - y);
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};

const sourceId = (ref) => ref.split(':')[0];

/** States that count as cooked: a food whose preparation the paper does not state counts so too. */
export const COOKED_STATES = new Set(['cooked', 'cooked-drained', 'canned', 'unknown']);

/** Printed values within this many g per 100 g are one value (the coarser table's last digit). */
const SAME_VALUE = 0.0101;

/**
 * The compilation rows that carry no independent vote: a literature compilation (a source file
 * that lists the source files it draws on in `compiles`) repeats some rows of its primary papers,
 * so a row whose value equals, within rounding, a primary's value of the same species in the same
 * state (cooked or not), or prints a trace where the primary prints one, counts once, for the
 * primary. Any other row rests on papers that have no
 * source file of their own and is an independent vote.
 * `rows` are { ref, sp, state, basis, v: { field: value }, trace: [field] }; `compiles` maps a compilation's id to
 * its primaries'. Returns a test (row, field) → superseded.
 */
export function supersededBy(rows, compiles) {
  const cooked = (r) => COOKED_STATES.has(r.state);
  const same = (p, row, field) => Math.abs(p.v[field] - row.v[field]) <= SAME_VALUE || (!!p.trace?.includes(field) && !!row.trace?.includes(field));
  return (row, field) => !!row.sp && !!compiles[row.ref] && rows.some((p) => compiles[row.ref].includes(p.ref)
    && p.sp?.id === row.sp.id && p.v[field] != null && cooked(p) === cooked(row) && (p.basis ?? 'fresh') === (row.basis ?? 'fresh')
    && same(p, row, field));
}

/**
 * The value a compilation row adds of its own. A row that prints the midpoint of a two-value range
 * ("0.1 - 0.27") is the median of two studies; when one end is a primary's value of the same
 * species and state, the primary already votes with it, so the row votes with the other end.
 * `row.range` is { field: [low, high] }, present only where the source prints two numbers.
 */
export function ownValue(row, field, rows, compiles) {
  const v = row.v[field];
  const range = row.range?.[field];
  if (!range || !row.sp || !compiles[row.ref] || Math.abs((range[0] + range[1]) / 2 - v) > 1e-6) return v;
  const isPrimary = (x) => rows.some((p) => compiles[row.ref].includes(p.ref) && p.sp?.id === row.sp.id && p.v[field] != null
    && COOKED_STATES.has(p.state) === COOKED_STATES.has(row.state) && Math.abs(p.v[field] - x) < 0.005);
  const [lo, hi] = range;
  if (isPrimary(lo) === isPrimary(hi)) return v;
  return isPrimary(lo) ? hi : lo;
}

/**
 * Median per g dry matter of a pool, preferring uncooked values, with the donors' median dry
 * share; null when empty. Each source (a table or a paper) gets one vote: its own values
 * (several cultivars or ripeness stages) are reduced to their median first, so a paper that
 * prints many rows of one food does not outweigh the others, and a superseded compilation value
 * has none. Cooked values vote beside the uncooked ones when every uncooked value is 0 and a
 * cooked one is not: cooking takes these sugars out and never makes them, so the zeros are not
 * the whole evidence. `only` limits the pool to the named sources (a species' `prefer`),
 * compilations included. `refs` are the voting sources, each independent of the others.
 */
export function pooled(entries, only = null) {
  const live = (entries ?? []).filter((e) => (only ? only.includes(sourceId(e.ref)) : !e.superseded));
  if (!live.length) return null;
  const raw = live.filter((e) => !e.cooked);
  const use = raw.some((e) => e.dm > 0) || live.every((e) => e.dm === 0) ? (raw.length ? raw : live) : live;
  const bySource = new Map();
  for (const e of use) {
    const k = sourceId(e.ref);
    if (!bySource.has(k)) bySource.set(k, []);
    bySource.get(k).push(e);
  }
  const votes = [...bySource.values()].map((es) => ({ dm: median(es.map((e) => e.dm)), share: median(es.map((e) => e.share)) }));
  return { dm: median(votes.map((v) => v.dm)), share: median(votes.map((v) => v.share)), n: use.length, refs: [...bySource.keys()].sort() };
}

/** A borrowed value's quality: one independent source is a single-source estimate. */
export const borrowQuality = (refs) => (refs.length < 2 ? 'single-source' : 'borrowed');

/**
 * Whether a partial table value (inulin only, or raffinose alone) is a floor under the borrowed
 * one. Not for the fructans of a pulse whose own seed has a total-fructan assay (`direct`): the
 * inulin columns print 1.7–2.8 g per 100 g dry chickpea and lentil where those assays find none
 * to a few tenths, so the direct measurement stands.
 */
export const floorHolds = (field, family, direct) => !(field === 'fructan_g' && family === 'pulse' && direct);

/** A protein isolate, concentrate or protein-rich fraction, or a sprouted seed: not an assay of the plain seed. */
export const FRACTION = /\b(isolate|concentrate|protein[- ]rich|sprouted)\b/i;

/** Whether a voting value of the pool was measured on the plain food, not on a fraction of it. */
export const hasDirect = (entries) => (entries ?? []).some((e) => !e.superseded && !e.fraction);
