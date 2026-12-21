/**
 * Where an fdcId lives in the merged food database (scripts/merge-tables.mjs): every merged
 * food is its own home, every record folded into a merged food (its `aliases`) lives in that
 * food, and a record no merged food carries (a cooked form, a fortified variant, a record a
 * table no longer publishes) lives where scripts/lib/tables/repoint-orphans.json sends it.
 * An orphan's target may itself be folded into another merged food; the chain is followed to
 * the merged food. An entry marked `override` re-points a record that a merged food does carry,
 * when the merge folded it into a different food (another species, or another food with the
 * same core values).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ORPHANS_PATH = fileURLToPath(new URL('./repoint-orphans.json', import.meta.url));

/** The explicit re-point targets of records no merged food carries (old fdcId → { to, why }). */
export function readOrphans() {
  const raw = JSON.parse(readFileSync(ORPHANS_PATH, 'utf8'));
  return Object.fromEntries(Object.entries(raw).filter(([k]) => k !== '_doc'));
}

/**
 * fdcId → the fdcId of the merged food it lives in. `merged` is the merged food list;
 * `orphans` defaults to repoint-orphans.json. Ids with no home are absent from the map.
 */
export function homeMap(merged, orphans = readOrphans()) {
  const home = new Map();
  for (const f of merged) home.set(f.fdcId, f.fdcId);
  for (const f of merged) for (const a of f.aliases ?? []) if (!home.has(a)) home.set(a, f.fdcId);
  for (const [id, o] of Object.entries(orphans)) {
    const from = Number(id);
    if (home.has(from) && !o.override) continue; // the record has since gained a merged home
    let to = o.to;
    const seen = new Set();
    while (!home.has(to) && orphans[to] && !seen.has(to)) { seen.add(to); to = orphans[to].to; }
    if (home.has(to)) home.set(from, home.get(to));
    else if (o.override) home.delete(from);
  }
  return home;
}
