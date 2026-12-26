#!/usr/bin/env node
/**
 * Parse the published GI tables into one row-level reference, src/data/gi-reference.json,
 * that the reviewed identity table (src/data/gi-identities.json) cites by row number.
 *
 * Sources (git-ignored, under scripts/data-raw/):
 *   - Atkinson 2021, Supplemental Table 1 (atkinson-2021-gi-table1.pdf): values tested with
 *     a method consistent with ISO 26642:2010. Every study row is read with its food number,
 *     and every official "…, mean of N foods" row is kept as a mean.
 *   - Atkinson 2008, Online Table A1 (atkinson-2008/atkinson-2008-table-a1.pdf): values in
 *     subjects with normal glucose tolerance, the published source for foods the 2021
 *     ISO-compliant list does not contain (buckwheat groats, black beans, peanuts…), read
 *     from the open supplement of Atkinson 2008 (Europe PMC PMC2584181).
 *   - Atkinson 2008, Online Table A2 (atkinson-2008/atkinson-2008-table-a2.pdf): values in
 *     people with impaired glucose tolerance, small subject numbers or wide variability. It is
 *     the lowest tier: an identity cites it only for a food no other table holds (bulgur).
 *
 * Both PDFs are read as positioned text (`pdftohtml -xml`), never as wrapped layout text: a
 * category heading and a subgroup heading are the bold cells of the name column, a 2021
 * official mean is an italic cell, and a study row is the food-number cell with the GI cell
 * on the same baseline. In the 2021 table (a Word table, cells centred vertically) a long
 * name wraps both above and below its number, so a row's name is the run of name-column
 * lines centred on the number: lines are taken in pairs, one above and one below, while the
 * pair is equidistant from the number and contiguous with the block; a line already claimed
 * by the row above is never taken again. In the 2008 table the number sits on the first name
 * line and the name continues on the lines below it.
 *
 * Integrity checks fail the build: every food number of a table is read exactly once and the
 * numbers run without a gap; no row name is empty; no name-column line is left unassigned;
 * every row lies inside one category section.
 *
 * Usage: node scripts/build-gi.mjs
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RAW = join(ROOT, 'scripts/data-raw');
const OUT = join(ROOT, 'src/data/gi-reference.json');
const log = (...a) => process.stderr.write(a.join(' ') + '\n');

/** The 20 top-level food categories that head the table sections. */
const CATEGORIES = new Set([
  'BAKERY PRODUCTS', 'BEVERAGES', 'BREADS', 'BREAKFAST CEREALS', 'CEREAL GRAINS',
  'COOKIES', 'CRACKERS', 'DAIRY PRODUCTS AND ALTERNATIVES', 'FRUIT AND FRUIT PRODUCTS',
  'INFANT FORMULA AND WEANING FOODS', 'LEGUMES', 'MEAL REPLACEMENT & WEIGHT MANAGEMENT PRODUCTS',
  'NUTRITIONAL SUPPORT PRODUCTS', 'NUTS', 'PASTA AND NOODLES', 'SNACK FOODS AND CONFECTIONERY',
  'SOUPS', 'SUGARS AND SYRUPS', 'VEGETABLES', 'REGIONAL OR TRADITIONAL FOODS',
]);
/** The 2008 tables use some different section names; map them onto the 2021 set. */
const CATEGORY_ALIAS = new Map([
  ['DAIRY PRODUCTS AND ALTERNATIVES', 'DAIRY PRODUCTS AND ALTERNATIVES'],
  ['DAIRY PRODUCTS & ALTERNATIVES', 'DAIRY PRODUCTS AND ALTERNATIVES'],
  ['FRUIT & FRUIT PRODUCTS', 'FRUIT AND FRUIT PRODUCTS'],
  ['SNACK FOODS & CONFECTIONERY', 'SNACK FOODS AND CONFECTIONERY'],
  ['PASTA & NOODLES', 'PASTA AND NOODLES'],
  ['MEAL REPLACEMENT PRODUCTS', 'MEAL REPLACEMENT & WEIGHT MANAGEMENT PRODUCTS'],
  ['MIXED MEALS AND CONVENIENCE FOODS', 'MIXED MEALS AND CONVENIENCE FOODS'],
  ['MIXED MEALS & CONVENIENCE FOODS', 'MIXED MEALS AND CONVENIENCE FOODS'],
  ['SPORTS BARS', 'SPORTS BARS'],
  ['INFANT FORMULA & WEANING FOODS', 'INFANT FORMULA AND WEANING FOODS'],
  ['NUTRITIONAL SUPPORT PRODUCTS', 'NUTRITIONAL SUPPORT PRODUCTS'],
]);
const categoryOf = (text) => {
  const t = text.replace(/\s+/g, ' ').trim().toUpperCase();
  if (CATEGORIES.has(t)) return t;
  return CATEGORY_ALIAS.get(t) ?? null;
};

const decode = (s) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d))).replace(/ /g, ' ');
/** Tidy a name: collapse whitespace and drop a trailing footnote superscript ("Bread11"). */
const tidy = (s) => s.replace(/\s+/g, ' ').trim();

/** Positioned text items of a PDF: { page, top, left, width, height, text, bold, italic }. */
function itemsOf(pdf) {
  const xml = execFileSync('pdftohtml', ['-xml', '-i', '-q', '-stdout', pdf], { encoding: 'utf8', maxBuffer: 256 << 20 });
  const items = [];
  let page = 0;
  for (const line of xml.split('\n')) {
    const p = line.match(/^<page number="(\d+)"/);
    if (p) { page = Number(p[1]); continue; }
    const m = line.match(/^<text top="(\d+)" left="(\d+)" width="(\d+)" height="(\d+)" font="\d+">(.*)<\/text>$/);
    if (!m) continue;
    const inner = m[5];
    const text = tidy(decode(inner));
    if (!text) continue;
    items.push({ page, top: +m[1], left: +m[2], width: +m[3], height: +m[4], text, bold: /<b>/.test(inner), italic: /<i>/.test(inner) });
  }
  return items;
}

/** Group a page's name-column items into lines by baseline (items within 3 px). */
function linesOf(items) {
  const sorted = [...items].sort((a, b) => a.page - b.page || a.top - b.top || a.left - b.left);
  const lines = [];
  for (const it of sorted) {
    const last = lines[lines.length - 1];
    if (last && last.page === it.page && Math.abs(last.top - it.top) <= 3) {
      last.parts.push(it);
      last.bold &&= it.bold; last.italic &&= it.italic;
    } else lines.push({ page: it.page, top: it.top, height: it.height, parts: [it], bold: it.bold, italic: it.italic });
  }
  for (const l of lines) {
    l.text = tidy(l.parts.sort((a, b) => a.left - b.left).map((p) => p.text).join(' '));
    l.mid = l.top + l.height / 2;
  }
  return lines;
}

/** First GI integer of a GI cell ("50±6", "50", "50 ± 6", "-1±7"), as published; null outside −10…150. */
const giOf = (s) => {
  const m = String(s).match(/^(-?\d{1,3})(?:\s*[±+]\s*[\d.]+)?\*?(?:\s|$)/);
  const n = m ? Number(m[1]) : NaN;
  return n >= -10 && n <= 150 ? n : null;
};

/**
 * Parse one table. `layout` gives the column bounds (px) and the wrap style:
 *   numMax  — a food-number cell starts left of this
 *   name    — [left, right) of the name column
 *   gi      — [left, right) of the GI (glucose = 100) column
 *   wrap    — 'centred' (2021: name centred on the number) or 'below' (2008: name starts on it)
 *   firstPage — the first page holding table rows (earlier pages are notes and contents)
 */
function parseTable(pdf, tag, layout) {
  let items = itemsOf(pdf).filter((it) => it.page >= layout.firstPage && it.page <= layout.lastPage);
  // The footnotes that follow the last row are not table rows.
  const foot = items.find((it) => /^(Footnotes for Table|FOOTNOTES)\b/.test(it.text));
  if (foot) items = items.filter((it) => it.page < foot.page || (it.page === foot.page && it.top < foot.top));
  // Superscript footnote markers are set in a smaller font; they are not part of a name.
  items = items.filter((it) => it.height >= 9);
  // The 2008 table prints a two-or-more-digit food number in the same text run as the name.
  items = items.flatMap((it) => {
    const m = it.left < layout.numMax && it.text.match(/^(\d{1,4})\s+(\S.*)$/);
    if (!m) return [it];
    return [{ ...it, text: m[1] }, { ...it, left: layout.name[0], text: m[2] }];
  });
  // Running header/footer and column headings sit outside the body band of each page.
  const body = items.filter((it) => it.top >= layout.bodyTop && it.top < layout.bodyBottom && !/^: GI, Glycemic index/.test(it.text));
  const nums = body.filter((it) => it.left < layout.numMax && /^\d{1,4}$/.test(it.text) && !it.bold && !it.italic);
  const gis = body.filter((it) => it.left >= layout.gi[0] && it.left < layout.gi[1]);
  const meanGis = body.filter((it) => it.left >= layout.meanGi[0] && it.left < layout.meanGi[1]);
  const nameItems = body.filter((it) => it.left >= layout.name[0] && it.left < layout.name[1] && !/^\d{1,2}$/.test(it.text));
  const lines = linesOf(nameItems);

  const rows = [];
  const means = [];
  const problems = [];
  const anchors = nums.map((n) => {
    const g = gis.filter((x) => x.page === n.page && Math.abs(x.top - n.top) <= 4)
      .map((x) => giOf(x.text)).find((v) => v != null);
    return { page: n.page, top: n.top, mid: n.top + n.height / 2, no: Number(n.text), gi: g ?? null, parts: [] };
  }).sort((a, b) => a.page - b.page || a.top - b.top);
  const hasAnchor = (l) => anchors.some((a) => a.page === l.page && Math.abs(a.mid - l.mid) <= 5);

  // Tag every line with its category/subgroup and classify it.
  let cat = null, sub = null;
  const ordered = [...lines].sort((a, b) => a.page - b.page || a.top - b.top);
  const headingAt = []; // { page, top, cat, sub }
  for (const l of ordered) {
    const c = categoryOf(l.text) ?? (layout.capsSections && /^[A-Z][A-Z &(),-]{3,}$/.test(l.text) ? l.text : null);
    if (l.bold && c) { cat = c; sub = null; l.kind = 'category'; headingAt.push({ page: l.page, top: l.top, cat, sub }); continue; }
    if (/^Average (available )?carbohydrate portion|^Special K™ - formulation|^countries$|^varies in different countries$/i.test(l.text)) { l.kind = 'note'; continue; }
    if (l.bold) { sub = l.text; l.kind = 'subgroup'; headingAt.push({ page: l.page, top: l.top, cat, sub }); continue; }
    l.kind = 'name'; l.cat = cat; l.sub = sub;
  }
  const contextAt = (page, top) => {
    let ctx = { cat: null, sub: null };
    for (const h of headingAt) { if (h.page < page || (h.page === page && h.top <= top)) ctx = h; else break; }
    return ctx;
  };
  for (const a of anchors) Object.assign(a, (({ cat, sub }) => ({ cat, sub }))(contextAt(a.page, a.top)));

  // Official means: a "…, mean of N foods|studies|types" cell on a line with no food number,
  // possibly wrapped onto one neighbouring line, with a plain GI number on one of its lines.
  const LINE = layout.lineGap; // max baseline gap between two lines of one cell
  const nameLines = ordered.filter((l) => l.kind === 'name');
  for (let i = 0; i < nameLines.length; i++) {
    const l = nameLines[i];
    if (!/\bmean\b/i.test(l.text) || hasAnchor(l) || l.kind !== 'name') continue;
    const block = [l];
    const next = nameLines[i + 1], prev = nameLines[i - 1];
    const near = (x) => x && x.page === l.page && Math.abs(x.mid - l.mid) <= LINE && !hasAnchor(x) && x.kind === 'name';
    if (/\bmean(?: of(?: \w+)?)?$/i.test(l.text) && near(next)) block.push(next);
    // In the 2021 table a mean's name can wrap upwards ("Barley," over "mean of 20 foods");
    // in the 2008 tables a bare "mean of N studies" line names the mean of its subgroup and
    // the line above it is the last wrap of the previous numbered row.
    else if (/^mean of/i.test(l.text) && layout.wrap === 'centred' && near(prev)) block.unshift(prev);
    const g = meanGis.filter((x) => x.page === l.page && x.top >= block[0].top - 4 && x.top <= block[block.length - 1].top + 4)
      .map((x) => giOf(x.text)).find((v) => v != null);
    if (g == null) { problems.push(`mean without GI: p${l.page} "${l.text}"`); continue; }
    for (const b of block) b.kind = 'mean';
    const text = tidy(block.map((b) => b.text).join(' '));
    means.push({ t: tag, cat: l.cat, sub: l.sub, food: /^mean of/i.test(text) ? `${l.sub}, ${text}` : text, gi: g, mean: true });
  }

  const names = ordered.filter((l) => l.kind === 'name');
  const claimed = new Set();
  if (layout.wrap === 'centred') {
    const byPage = new Map();
    for (const l of names) (byPage.get(l.page) ?? byPage.set(l.page, []).get(l.page)).push(l);
    for (const a of anchors) {
      const pl = byPage.get(a.page) ?? [];
      const own = pl.filter((l) => Math.abs(l.mid - a.mid) <= 4 && !claimed.has(l));
      for (const l of own) { claimed.add(l); a.parts.push(l); }
      let up = own.length ? own[0] : null, down = own.length ? own[own.length - 1] : null;
      let upEdge = up ? up.mid : a.mid, downEdge = down ? down.mid : a.mid;
      for (;;) {
        const above = pl.filter((l) => l.mid < upEdge - 2 && !claimed.has(l)).sort((x, y) => y.mid - x.mid)[0];
        const below = pl.filter((l) => l.mid > downEdge + 2 && !claimed.has(l)).sort((x, y) => x.mid - y.mid)[0];
        if (!above || !below) break;
        const da = a.mid - above.mid, db = below.mid - a.mid;
        const contiguous = (upEdge === a.mid ? da <= LINE : upEdge - above.mid <= LINE) &&
          (downEdge === a.mid ? db <= LINE : below.mid - downEdge <= LINE);
        if (!contiguous || Math.abs(da - db) > 7) break;
        // A heading between the number and the line would make it another row's cell.
        claimed.add(above); claimed.add(below); a.parts.push(above, below);
        upEdge = above.mid; downEdge = below.mid;
      }
    }
  } else {
    // 'below': each name line belongs to the nearest number at or above it on its page,
    // as long as the lines run contiguously from that number.
    for (const a of anchors) {
      const pl = names.filter((l) => l.page === a.page && l.mid >= a.mid - 4).sort((x, y) => x.mid - y.mid);
      let edge = null;
      for (const l of pl) {
        if (claimed.has(l)) break;
        if (edge == null) { if (Math.abs(l.mid - a.mid) > 4) break; }
        else if (l.mid - edge > LINE) break;
        // The next numbered row starts a new cell.
        if (edge != null && anchors.some((b) => b !== a && b.page === l.page && Math.abs(b.mid - l.mid) <= 4)) break;
        claimed.add(l); a.parts.push(l); edge = l.mid;
      }
    }
  }

  // A row whose GI cell sits on a wrapped line rather than the number's line (2008, a few rows).
  for (const a of anchors) if (a.gi == null) {
    a.gi = gis.filter((x) => x.page === a.page && a.parts.some((p) => Math.abs(x.top - p.top) <= 4))
      .map((x) => giOf(x.text)).find((v) => v != null) ?? null;
  }
  for (const l of names) if (!claimed.has(l)) problems.push(`unassigned name line: p${l.page} @${l.top} "${l.text}"`);
  for (const a of anchors) {
    const food = tidy(a.parts.sort((x, y) => x.mid - y.mid).map((p) => p.text).join(' ')).replace(/(\D)\d{1,2}$/, '$1');
    if (!food) problems.push(`row ${a.no} has no name`);
    if (a.gi == null) problems.push(`row ${a.no} has no GI (p${a.page}) "${food}"`);
    if (!a.cat) problems.push(`row ${a.no} lies outside any category`);
    rows.push({ t: tag, no: a.no, cat: a.cat, sub: a.sub, food, gi: a.gi });
  }
  // Numbering: every number once, no gaps.
  const seen = new Map();
  for (const r of rows) seen.set(r.no, (seen.get(r.no) ?? 0) + 1);
  const ns = [...seen.keys()].sort((x, y) => x - y);
  for (const [n, c] of seen) if (c > 1 && !(layout.printedTwice ?? []).includes(n)) problems.push(`food number ${n} read ${c} times`);
  for (let i = 1; i < ns.length; i++) if (ns[i] !== ns[i - 1] + 1) problems.push(`numbering gap ${ns[i - 1]} → ${ns[i]}`);
  return { rows, means, problems, first: ns[0], last: ns[ns.length - 1] };
}

const SOURCES = [
  {
    tag: '2021', pdf: join(RAW, 'atkinson-2021-gi-table1.pdf'), label: 'Atkinson 2021 Supplemental Table 1',
    layout: { firstPage: 2, lastPage: 138, bodyTop: 140, bodyBottom: 815, numMax: 110, name: [110, 430], gi: [565, 630], meanGi: [500, 630], wrap: 'centred', lineGap: 19 },
  },
  {
    tag: '2008', pdf: join(RAW, 'atkinson-2008/atkinson-2008-table-a1.pdf'), label: 'Atkinson 2008 Table A1',
    layout: { firstPage: 1, lastPage: 999, bodyTop: 150, bodyBottom: 1100, numMax: 135, name: [135, 385], gi: [385, 428], meanGi: [385, 428], wrap: 'below', lineGap: 24, capsSections: true, printedTwice: [995, 1025] },
  },
  {
    tag: '2008-A2', pdf: join(RAW, 'atkinson-2008/atkinson-2008-table-a2.pdf'), label: 'Atkinson 2008 Table A2',
    layout: { firstPage: 1, lastPage: 999, bodyTop: 150, bodyBottom: 1100, numMax: 135, name: [135, 385], gi: [385, 428], meanGi: [385, 428], wrap: 'below', lineGap: 24, capsSections: true },
  },
];

const reference = [];
let failed = false;
for (const s of SOURCES) {
  if (!existsSync(s.pdf)) { log(`✗ missing ${s.pdf} — see the header of this script for where it comes from`); process.exit(1); }
  log(`→ reading ${s.label} (${s.pdf.replace(ROOT + '/', '')})…`);
  const { rows, means, problems, first, last } = parseTable(s.pdf, s.tag, s.layout);
  log(`  ${rows.length} study rows (numbers ${first}–${last}), ${means.length} official means`);
  if (problems.length) {
    failed = true;
    log(`  ✗ ${problems.length} integrity problems:`);
    for (const p of problems.slice(0, 60)) log('    ' + p);
  }
  reference.push(...rows, ...means);
}
const perCat = {};
for (const r of reference) if (!r.mean) perCat[`${r.t} ${r.cat}`] = (perCat[`${r.t} ${r.cat}`] ?? 0) + 1;
log('  rows per section: ' + Object.entries(perCat).map(([k, v]) => `${k} ${v}`).join(' | '));
if (failed && !process.argv.includes('--force')) { log('✗ not written (fix the parse, or --force to inspect the output)'); process.exit(1); }
writeFileSync(OUT, '[\n' + reference.map((r) => JSON.stringify(r)).join(',\n') + '\n]\n');
log(`✓ wrote ${reference.length} entries → src/data/gi-reference.json`);
