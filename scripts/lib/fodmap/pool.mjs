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

/**
 * The compilation rows that carry no independent vote: a literature compilation (a source file
 * that lists the source files it draws on in `compiles`) repeats its primary papers, so its value
 * for a species and field stands only when none of those papers has one of its own.
 * `rows` are { ref, sp, v: { field: value } }; `compiles` maps a compilation's id to its primaries'.
 * Returns a test (row, field) → superseded.
 */
export function supersededBy(rows, compiles) {
  const key = (ref, sp, field) => `${ref}|${sp.id}|${field}`;
  const measured = new Set(rows.filter((r) => r.sp).flatMap((r) => Object.keys(r.v).map((field) => key(r.ref, r.sp, field))));
  return (row, field) => !!row.sp && (compiles[row.ref] ?? []).some((primary) => measured.has(key(primary, row.sp, field)));
}

/**
 * Median per g dry matter of a pool, preferring uncooked values, with the donors' median dry
 * share; null when empty. Each source (a table or a paper) gets one vote: its own values
 * (several cultivars or ripeness stages) are reduced to their median first, so a paper that
 * prints many rows of one food does not outweigh the others, and a superseded compilation value
 * has none. `only` limits the pool to the named sources (a species' `prefer`), compilations
 * included. `refs` are the voting sources, each independent of the others.
 */
export function pooled(entries, only = null) {
  const live = (entries ?? []).filter((e) => (only ? only.includes(sourceId(e.ref)) : !e.superseded));
  if (!live.length) return null;
  const raw = live.filter((e) => !e.cooked);
  const use = raw.length ? raw : live;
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
