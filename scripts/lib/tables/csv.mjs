/**
 * A small RFC 4180 CSV reader for the food-composition table readers: quoted fields, doubled
 * quotes inside them, embedded commas and newlines, CRLF or LF line ends, and a leading UTF-8
 * byte-order mark.
 */
import { readFileSync } from 'node:fs';

/** Parse CSV text into an array of rows, each an array of field strings. */
export function parseCsv(text, delimiter = ',') {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const n = text.length;
  const d = delimiter.charCodeAt(0);
  while (i < n) {
    const c = text.charCodeAt(i);
    if (quoted) {
      if (c === 34) {
        if (text.charCodeAt(i + 1) === 34) { field += '"'; i += 2; continue; }
        quoted = false;
        i++;
        continue;
      }
      const next = text.indexOf('"', i);
      const end = next === -1 ? n : next;
      field += text.slice(i, end);
      i = end;
      continue;
    }
    if (c === 34 && field === '') { quoted = true; i++; continue; }
    if (c === d) { row.push(field); field = ''; i++; continue; }
    if (c === 10 || c === 13) {
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
      i += c === 13 && text.charCodeAt(i + 1) === 10 ? 2 : 1;
      continue;
    }
    let j = i + 1;
    while (j < n) {
      const cj = text.charCodeAt(j);
      if (cj === d || cj === 10 || cj === 13) break;
      j++;
    }
    field += text.slice(i, j);
    i = j;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Read a CSV file into objects keyed by its header row (`encoding` for non-UTF-8 files). */
export function readCsv(file, { encoding = 'utf8', delimiter = ',' } = {}) {
  const [header, ...rows] = parseCsv(readFileSync(file, encoding), delimiter);
  const keys = header.map((h) => h.trim());
  return rows.map((r) => Object.fromEntries(keys.map((k, j) => [k, r[j] ?? ''])));
}
