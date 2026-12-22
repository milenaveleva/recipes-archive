#!/usr/bin/env node
/**
 * Fetch Monash FODMAP recipes into the local import cache.
 *
 *   node scripts/monash/fetch.mjs --list                  recipe slugs + categories
 *   node scripts/monash/fetch.mjs <slug,slug,...> [--force]
 *   node scripts/monash/fetch.mjs --all [--force]         every slug in index.json
 *
 * --list reads https://www.monashfodmap.com/sitemap.xml for the /recipe/<slug>/ pages, then
 * walks the recipe listing once per category (`/recipe/?category=<n>&page=<p>`) to tag each
 * slug with its categories (Breakfast, Desserts, Mains, Sides, Snacks, Vegetarian & Vegan,
 * Certified), and writes scripts/data-raw/monash/index.json ([{ slug, path, lastmod,
 * categories }]); `slug` is the import id (source.mjs `idOf`), `path` the URL segment.
 *
 * A recipe page is parsed into scripts/data-raw/monash/raw/<slug>.json: title, description
 * (JSON-LD), hero image URL, the "Serves" / "Prep" / "Cook" texts and minutes, the intro
 * paragraphs, the ingredient lines (`text`, with the metric quantity, and the source's metric
 * weight `grams`), the method steps, the hints, the per-serve nutrition table and the
 * categories from index.json (`certified` when one of them is "Certified").
 * Images are never downloaded: imports link the source image.
 *
 * Fetched pages are treated as data only. One request at a time, at least 1.5 s apart.
 * Progress goes to stderr; stdout gets one summary JSON line.
 */
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORIGIN, ID_RE, idOf, pageUrl } from './source.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'scripts/data-raw/monash');
const RAW_DIR = path.join(OUT, 'raw');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PAUSE_MS = 1500;
const MAX_PAGES = 40;
const CATEGORIES = { 1: 'Breakfast', 2: 'Desserts', 3: 'Mains', 4: 'Sides', 5: 'Snacks', 6: 'Vegetarian & Vegan', 7: 'Certified' };

const log = (...a) => process.stderr.write(a.join(' ') + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exists = (p) => access(p).then(() => true, () => false);

/** One polite GET: waits until PAUSE_MS has passed since the previous request. */
let lastRequest = 0;
async function getText(url, { allow404 = false } = {}) {
  const wait = lastRequest + PAUSE_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastRequest = Date.now();
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xml' } });
  if (allow404 && res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.text();
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', frac12: '½', frac14: '¼', frac34: '¾', frac13: '⅓', deg: '°', eacute: 'é', egrave: 'è', hellip: '…', times: '×' };
/** A numeric entity's character; an out-of-range one stays as written. */
const codePoint = (m, n) => (n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : m);
function decode(s) {
  return s
    .replace(/&#(\d+);/g, (m, n) => codePoint(m, Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => codePoint(m, parseInt(n, 16)))
    .replace(/&([a-z0-9]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}
/** Plain text of an HTML fragment, whitespace collapsed. */
const text = (h) => decode(h.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').replace(/\s+([,.;:!?)])/g, '$1').trim();

/** Paragraph and list-item texts of a rich-text fragment, in document order. */
const richLines = (h) => [...h.matchAll(/<(p|li|h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((m) => text(m[2])).filter(Boolean);

/* ---- index ---- */

async function sitemapSlugs() {
  log('→ sitemap.xml…');
  const xml = await getText(`${ORIGIN}/sitemap.xml`);
  const out = new Map();
  for (const m of xml.matchAll(/<url>\s*<loc>([^<]+)<\/loc>(?:\s*<lastmod>([^<]+)<\/lastmod>)?/g)) {
    const segment = /monashfodmap\.com\/recipe\/([^/?#]+)\/?$/.exec(m[1].trim())?.[1];
    const slug = segment ? idOf(segment) : null;
    if (slug) out.set(slug, { path: segment, lastmod: m[2] ?? null });
    else if (segment) log(`  skip: /recipe/${segment}/ has no usable id`);
  }
  log(`  ${out.size} /recipe/<slug>/ page(s)`);
  return out;
}

/** The recipe path segments a listing page links to. */
const listingPaths = (html) =>
  [...new Set([...html.matchAll(/<h2><a href="\/recipe\/([^"/?#]+)\/">/g)].map((m) => m[1]))];

async function sweepList() {
  const pages = await sitemapSlugs();
  const cats = new Map([...pages.keys()].map((s) => [s, []]));
  for (const [id, name] of Object.entries(CATEGORIES)) {
    const seen = new Set();
    for (let page = 1; page <= MAX_PAGES; page++) {
      const html = await getText(`${ORIGIN}/recipe/?page=${page}&search=&category=${id}`, { allow404: true });
      const paths = html ? listingPaths(html) : [];
      const added = paths.filter((p) => !seen.has(p));
      for (const p of added) seen.add(p);
      log(`→ ${name} page ${page}: ${paths.length} recipe(s), ${added.length} new`);
      if (!added.length || !/class="next"/.test(html ?? '')) break;
    }
    for (const p of seen) {
      const s = idOf(p);
      if (!s) continue;
      if (!pages.has(s)) {
        log(`  note: ${s} is listed under ${name} but not in the sitemap — added`);
        pages.set(s, { path: p, lastmod: null });
      }
      cats.set(s, [...(cats.get(s) ?? []), name]);
    }
  }
  const index = [...cats.entries()]
    .map(([slug, categories]) => ({ slug, path: pages.get(slug).path, lastmod: pages.get(slug).lastmod, categories }))
    .sort((a, b) => a.slug.localeCompare(b.slug));
  await mkdir(OUT, { recursive: true });
  await writeFile(path.join(OUT, 'index.json'), JSON.stringify(index, null, 2) + '\n');
  const uncategorised = index.filter((e) => !e.categories.length).length;
  log(`done: ${index.length} entries (${uncategorised} in no category) → ${path.relative(ROOT, path.join(OUT, 'index.json'))}`);
  process.stdout.write(JSON.stringify({ entries: index.length, uncategorised }) + '\n');
}

/* ---- one recipe page ---- */

/** Whole minutes of an ISO-8601 duration (PT1H30M), else null; zero is null. */
function isoMinutes(v) {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/i.exec(String(v ?? '').trim());
  if (!m) return null;
  const n = Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  return n > 0 ? n : null;
}

/** Minutes of a "1 hour 20 minutes" / "45 mins" text, else null. */
function textMinutes(t) {
  if (!t) return null;
  const h = /(\d+(?:\.\d+)?)\s*(?:hours?|hrs?)\b/i.exec(t);
  const m = /(\d+)\s*(?:minutes?|mins?)\b/i.exec(t);
  const n = (h ? Number(h[1]) * 60 : 0) + (m ? Number(m[1]) : 0);
  return n > 0 ? Math.round(n) : null;
}

/** The main article: from the page's <h1> to the print layout copy. */
function articleHtml(html) {
  const start = html.indexOf('<div class="row post-article">');
  if (start < 0) throw new Error('no post-article block');
  const end = html.indexOf('<div class="recipe-print-layout">', start);
  return html.slice(start, end > 0 ? end : undefined);
}

/**
 * The ingredient table: each row with an `ingredientItemText` is a line (the metric quantity
 * span + the item text, the metric weight in grams when given, and the imperial line for
 * reference); any other row with text other than the "ingredients" header, and a weightless
 * line that is only a short label ending in ":" or written in capitals, is a group heading.
 */
function parseIngredients(article) {
  const table = /<table class="ingredients">([\s\S]*?)<\/table>/i.exec(article)?.[1] ?? '';
  const groups = [{ group: '', items: [] }];
  for (const row of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const r = row[1];
    const item = /<span class="ingredientItemText">([\s\S]*?)<\/span>/i.exec(r);
    if (!item) {
      const t = text(r);
      if (t && !/^ingredients?$/i.test(t)) groups.push({ group: t.replace(/:$/, ''), items: [] });
      continue;
    }
    const qty = text(/<span class="ingredient_metric_desc">([\s\S]*?)<\/span>/i.exec(r)?.[1] ?? '');
    const qtyImperial = text(/<span class="ingredient_imperial_desc">([\s\S]*?)<\/span>/i.exec(r)?.[1] ?? '');
    const itemText = text(item[1]);
    const metric = text(/<span class="ingredient_weight_metric">([\s\S]*?)<\/span>/i.exec(r)?.[1] ?? '');
    const imperial = text(/<span class="ingredient_weight_imperial">([\s\S]*?)<\/span>/i.exec(r)?.[1] ?? '');
    const g = /^(\d+(?:\.\d+)?)\s*g$/i.exec(metric);
    // A weightless "Dressing:" or "SALAD" line is a group heading written as an ingredient.
    if (!qty && !g && (/^[^,.;()]{1,40}:$/.test(itemText) || (/^[^a-z]{3,40}$/.test(itemText) && /[A-Z]{3}/.test(itemText)))) {
      groups.push({ group: itemText.replace(/:$/, '').trim(), items: [] });
      continue;
    }
    groups.at(-1).items.push({
      text: [qty, itemText].filter(Boolean).join(' '),
      grams: g ? Number(g[1]) : null,
      metric: metric || null,
      ...(qtyImperial && qtyImperial !== qty ? { imperialQty: qtyImperial } : {}),
      imperial: imperial || null,
    });
  }
  return groups.filter((g) => g.items.length);
}

/** The section after an `<h2> Name </h2>` up to the next <h2>, nutrition table or share box. */
function sectionAfter(article, name) {
  const re = new RegExp(`<h2[^>]*>\\s*${name}\\s*<\\/h2>([\\s\\S]*?)(?=<h2\\b|<table class="nutritioninfo"|<div class="social-share"|$)`, 'i');
  return re.exec(article)?.[1] ?? '';
}

function parseNutrition(article) {
  const table = /<table class="nutritioninfo">([\s\S]*?)<\/table>/i.exec(article)?.[1];
  if (!table) return null;
  const out = {};
  for (const m of table.matchAll(/<td class="nutirtiondesc">([\s\S]*?)<\/td>\s*<td class="nutritionvalue">([\s\S]*?)<\/td>/gi)) {
    const key = text(m[1]);
    const val = text(m[2]);
    if (/^energy$/i.test(key)) {
      out.energyKj = Number(/([\d.]+)\s*kj/i.exec(val)?.[1] ?? NaN) || null;
      out.energyKcal = Number(/([\d.]+)\s*(?:k?cal)/i.exec(val.replace(/[\d.]+\s*kj/i, ''))?.[1] ?? NaN) || null;
    } else {
      const k = key.toLowerCase().replace(/[^a-z]+(.)/g, (_, c) => c.toUpperCase()).replace(/[^a-zA-Z]/g, '');
      const n = /([\d.]+)\s*g/i.exec(val);
      out[k] = n ? Number(n[1]) : val;
    }
  }
  return Object.keys(out).length ? out : null;
}

async function fetchOne(slug, entry, force) {
  const rawPath = path.join(RAW_DIR, `${slug}.json`);
  if (!force && (await exists(rawPath))) return { slug, status: 'skipped' };
  const url = pageUrl(entry?.path ?? slug);
  const html = await getText(url);
  const ld = [...html.matchAll(/<script[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/g)]
    .map((m) => {
      try {
        return JSON.parse(m[1]);
      } catch {
        return null;
      }
    })
    .find((d) => d?.['@type'] === 'Recipe');
  const article = articleHtml(html);
  const div = (cls) => text(new RegExp(`<div class="${cls}">([\\s\\S]*?)<\\/div>`, 'i').exec(article)?.[1] ?? '');
  const servesText = div('number_of_serves_data').replace(/^serves:\s*/i, '') || null;
  const prepText = div('prep_time_data').replace(/^prep:\s*/i, '') || null;
  const cookText = div('cooking_time_data').replace(/^cook:\s*/i, '') || null;
  // Intro: the rich text between the timing block and the metric/imperial switch.
  const introHtml = /<div class="clear"><\/div>([\s\S]*?)<div class="metricimperialswitch">/i.exec(article)?.[1] ?? '';
  const og = /<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i.exec(html)?.[1];
  const hero = /<h1>[\s\S]*?<\/h1>\s*<img[^>]+src="([^"]+)"/i.exec(article)?.[1];
  const steps = [...(/<ol class="steps">([\s\S]*?)<\/ol>/i.exec(article)?.[1] ?? '').matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)]
    .map((m) => text(m[1]))
    .filter(Boolean);
  const categories = entry?.categories ?? [];
  const record = {
    slug,
    path: entry?.path ?? slug,
    link: url,
    title: text(/<h1>([\s\S]*?)<\/h1>/i.exec(article)?.[1] ?? '') || ld?.name || slug,
    description: ld?.description?.trim() || null,
    image: og ? decode(og) : typeof ld?.image === 'string' ? ld.image : null,
    imageOriginal: hero ? decode(hero) : null,
    published: ld?.datePublished ?? null,
    categories,
    certified: categories.includes('Certified'),
    serves: servesText,
    servings: Number(/\d+/.exec(servesText ?? '')?.[0] ?? NaN) || null,
    prep: prepText,
    cook: cookText,
    prepMin: textMinutes(prepText) ?? isoMinutes(ld?.prepTime),
    cookMin: textMinutes(cookText) ?? isoMinutes(ld?.cookTime),
    intro: richLines(introHtml),
    ingredients: parseIngredients(article),
    steps,
    hints: richLines(sectionAfter(article, 'Hints')),
    nutrition: parseNutrition(article),
  };
  await writeFile(rawPath, JSON.stringify(record, null, 2) + '\n');
  const lines = record.ingredients.reduce((n, g) => n + g.items.length, 0);
  return { slug, status: 'fetched', title: record.title, lines, steps: steps.length, noGrams: record.ingredients.flatMap((g) => g.items).filter((i) => i.grams == null).length };
}

async function fetchMany(slugs, index, force) {
  await mkdir(RAW_DIR, { recursive: true });
  const bySlug = new Map(index.map((e) => [e.slug, e]));
  log(`monash fetch: ${slugs.length} page(s), one at a time, ≥${PAUSE_MS / 1000} s apart${force ? ', --force' : ''} → ${path.relative(ROOT, RAW_DIR)}/`);
  const results = [];
  for (const slug of slugs) {
    let r;
    try {
      r = await fetchOne(slug, bySlug.get(slug), force);
    } catch (err) {
      r = { slug, status: 'failed', error: err.message };
    }
    results.push(r);
    const tag = `[${String(results.length).padStart(String(slugs.length).length)}/${slugs.length}]`;
    if (r.status === 'failed') log(`${tag} ${slug} FAILED: ${r.error}`);
    else if (r.status === 'skipped') log(`${tag} ${slug} cached (skip; --force to refetch)`);
    else log(`${tag} ${slug} ok  lines=${r.lines}  steps=${r.steps}${r.noGrams ? `  no-grams=${r.noGrams}` : ''}  ${r.title}`);
  }
  const count = (s) => results.filter((r) => r.status === s).length;
  const failed = results.filter((r) => r.status === 'failed').map((r) => r.slug);
  const empty = results.filter((r) => r.status === 'fetched' && (!r.lines || !r.steps)).map((r) => r.slug);
  log(`done: ${count('fetched')} fetched, ${count('skipped')} cached, ${failed.length} failed, ${empty.length} without ingredients or method`);
  process.stdout.write(JSON.stringify({ fetched: count('fetched'), skipped: count('skipped'), failed, empty }) + '\n');
  if (failed.length) process.exitCode = 1;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--list')) return sweepList();
  const force = argv.includes('--force');
  const indexPath = path.join(OUT, 'index.json');
  const index = (await exists(indexPath)) ? JSON.parse(await readFile(indexPath, 'utf8')) : [];
  let slugs;
  if (argv.includes('--all')) {
    if (!index.length) throw new Error('no index.json: run --list first');
    slugs = index.map((e) => e.slug);
  } else {
    slugs = argv.filter((a) => !a.startsWith('--')).join(',').split(',').map((s) => s.trim()).filter(Boolean);
  }
  slugs = [...new Set(slugs)];
  const bad = slugs.filter((s) => !ID_RE.test(s));
  if (bad.length) throw new Error(`not slugs: ${bad.join(', ')}`);
  if (!slugs.length) throw new Error('usage: fetch.mjs --list | --all | <slug,slug,...> [--force]');
  if (!index.length) log('note: no index.json yet — categories are left empty (run --list first)');
  return fetchMany(slugs, index, force);
}

main().catch((err) => {
  log(`error: ${err.message}`);
  process.exit(2);
});
