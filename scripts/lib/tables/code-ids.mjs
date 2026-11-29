/**
 * fdcIds for tables whose food codes do not fit a 1,000,000-wide band by arithmetic (Taiwan's
 * letter + 5–7 digits, BLS's letter + 6 alphanumerics). The assignment is kept in
 * scripts/lib/tables/ids/<table>.json (code → fdcId), so a code keeps its id across releases.
 * A code not yet in that file gets the FNV-1a 32-bit hash of the code modulo 1,000,000 added to
 * the table's band, moved to the next free slot when taken; the file is then rewritten with the
 * new codes and the change is reported on stderr. Codes that leave the table keep their entry, so
 * their id is never reused.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, writeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('./ids/', import.meta.url));

/** FNV-1a 32-bit hash of a string's UTF-16 code units. */
function fnv1a(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** Map of code → fdcId (band + slot) for a table's codes; throws on a duplicate code. */
export function codeIds(table, codes, band) {
  const file = `${DIR}${table}.json`;
  const saved = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const taken = new Set(Object.values(saved).map((id) => id - band));
  const ids = new Map();
  const added = [];
  for (const code of [...codes].sort()) {
    if (ids.has(code)) throw new Error(`duplicate food code ${code}`);
    if (saved[code] != null) {
      ids.set(code, saved[code]);
      continue;
    }
    let slot = fnv1a(code) % 1_000_000;
    while (taken.has(slot)) slot = (slot + 1) % 1_000_000;
    taken.add(slot);
    saved[code] = band + slot;
    ids.set(code, band + slot);
    added.push(code);
  }
  if (added.length) {
    mkdirSync(DIR, { recursive: true });
    const sorted = Object.fromEntries(Object.entries(saved).sort(([a], [b]) => a.localeCompare(b)));
    writeFileSync(file, JSON.stringify(sorted, null, 0).replace(/,"/g, ',\n"') + '\n');
    writeSync(2, `[${table}] assigned ${added.length} new food id(s) in ${file}\n`);
  }
  return ids;
}
