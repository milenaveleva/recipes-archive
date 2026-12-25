#!/usr/bin/env node
/**
 * Fetch Nisha Melvani's Cooking for Peanuts recipes into the local import cache.
 *
 *   node scripts/cookingforpeanuts/fetch.mjs --list                  post slugs from the sitemap
 *   node scripts/cookingforpeanuts/fetch.mjs <slug,slug,...> [--force]
 *   node scripts/cookingforpeanuts/fetch.mjs --all [--force]         every slug in index.json
 *
 * --list reads robots.txt (stops when it disallows the post paths or names our crawlers), then
 * the Yoast sitemap index for its post sitemaps, and writes
 * scripts/data-raw/cookingforpeanuts/index.json ([{ slug, lastmod }]).
 *
 * A post is parsed into scripts/data-raw/cookingforpeanuts/raw/<slug>.json: the post title,
 * og:image, publish date, and `recipes[]`, one per WP Recipe Maker card in page order: the card's
 * WPRM id, name, image, yield / servings, prep / cook / total minutes, course, cuisine and
 * keywords (from the schema.org Recipe JSON-LD of that card, when the page carries one), the
 * ingredient lines in their groups (`{ text, amount, unit, name, notes }` from the card's HTML),
 * the method steps in their groups, the recipe notes and the nutrition the card states. A post
 * without a card is kept with `recipes: []` (an article or a roundup).
 *
 * The owner holds written permission from Nisha Melvani for this import (scripts/cookingforpeanuts/
 * README.md): one pass, public pages only, one request at a time at least 1.5 s apart, with a
 * User-Agent that names this client. A 401 / 403 / 429 / 503 answer stops the whole run: the
 * fetcher never retries around a block or a rate limit. Images are never downloaded: imports
 * link the source image. Fetched pages are treated as data only. Progress goes to stderr; stdout
 * gets one summary JSON line.
 */
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORIGIN, SLUG_RE, pageUrl } from './source.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'scripts/data-raw/cookingforpeanuts');
const RAW_DIR = path.join(OUT, 'raw');
const INDEX = path.join(OUT, 'index.json');
const UA = 'recipe-archive-importer/1.0 (personal recipe archive; one request at a time)';
const PAUSE_MS = 1500;
/** Statuses that mean the site is refusing or throttling us: stop, never work around them. */
const STOP_STATUS = new Set([401, 403, 429, 503]);

const log = (...a) => process.stderr.write(a.join(' ') + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exists = (p) => access(p).then(() => true, () => false);

class Blocked extends Error {}

/** One polite GET: waits until PAUSE_MS has passed since the previous request. */
let lastRequest = 0;
async function getText(url, { allow404 = false } = {}) {
  const wait = lastRequest + PAUSE_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastRequest = Date.now();
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xml' } });
  if (STOP_STATUS.has(res.status)) throw new Blocked(`HTTP ${res.status} for ${url}: the site refused or throttled the request, stopping`);
  if (allow404 && res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const body = await res.text();
  if (/<title>[^<]*(just a moment|attention required|access denied)/i.test(body) || /cf-challenge|challenge-platform/.test(body.slice(0, 5000))) {
    throw new Blocked(`bot challenge on ${url}, stopping`);
  }
  return body;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', frac12: '½', frac14: '¼', frac34: '¾', frac13: '⅓', deg: '°', eacute: 'é', egrave: 'è', hellip: '…', times: '×' };
const codePoint = (m, n) => (n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : m);
function decode(s) {
  return s
    .replace(/&#(\d+);/g, (m, n) => codePoint(m, Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => codePoint(m, parseInt(n, 16)))
    .replace(/&([a-z0-9]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}
/** Plain text of an HTML fragment, whitespace collapsed. */
const text = (h) => decode(String(h ?? '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').replace(/\s+([,.;:!?)])/g, '$1').trim();

/* ---- robots.txt ---- */

/** Throws when robots.txt disallows the post paths for every agent or names our crawlers. */
async function checkRobots() {
  log('→ robots.txt…');
  const txt = (await getText(`${ORIGIN}/robots.txt`, { allow404: true })) ?? '';
  const groups = [];
  let cur = null;
  for (const line of txt.split('\n').map((l) => l.replace(/#.*/, '').trim()).filter(Boolean)) {
    const [k, ...v] = line.split(':');
    const key = k.trim().toLowerCase();
    const val = v.join(':').trim();
    if (key === 'user-agent') {
      if (!cur || cur.rules.length) groups.push((cur = { agents: [], rules: [] }));
      cur.agents.push(val.toLowerCase());
    } else if (cur && (key === 'disallow' || key === 'allow')) cur.rules.push({ key, val });
  }
  for (const g of groups) {
    const named = g.agents.some((a) => /claudebot|anthropic|claude-web|claude-searchbot|recipe-archive/.test(a));
    const all = g.agents.includes('*');
    if (!named && !all) continue;
    const blocks = g.rules.filter((r) => r.key === 'disallow' && r.val && (r.val === '/' || /^\/\*?$/.test(r.val)));
    if (named && g.rules.some((r) => r.key === 'disallow' && r.val)) throw new Blocked(`robots.txt names ${g.agents.join(', ')}: stop`);
    if (blocks.length) throw new Blocked(`robots.txt disallows ${blocks.map((b) => b.val).join(', ')} for ${g.agents.join(', ')}: stop`);
  }
  log('  post paths allowed');
}

/* ---- index ---- */

async function sitemapPosts() {
  log('→ sitemap_index.xml…');
  const idx = await getText(`${ORIGIN}/sitemap_index.xml`);
  const maps = [...idx.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim()).filter((u) => /\/post-sitemap\d*\.xml$/.test(u));
  const out = new Map();
  for (const map of maps) {
    log(`→ ${map.replace(ORIGIN, '')}…`);
    const xml = await getText(map);
    for (const m of xml.matchAll(/<url>\s*<loc>([^<]+)<\/loc>(?:\s*<lastmod>([^<]+)<\/lastmod>)?/g)) {
      const slug = /cookingforpeanuts\.com\/([^/?#]+)\/?$/.exec(m[1].trim())?.[1];
      if (slug && SLUG_RE.test(slug)) out.set(slug, m[2] ?? null);
    }
  }
  log(`  ${out.size} post(s)`);
  return out;
}

async function sweepList() {
  await checkRobots();
  const posts = await sitemapPosts();
  const index = [...posts].map(([slug, lastmod]) => ({ slug, lastmod })).sort((a, b) => a.slug.localeCompare(b.slug));
  await mkdir(OUT, { recursive: true });
  await writeFile(INDEX, JSON.stringify(index, null, 2) + '\n');
  log(`done: ${index.length} entries → ${path.relative(ROOT, INDEX)}`);
  process.stdout.write(JSON.stringify({ entries: index.length }) + '\n');
}

/* ---- one post ---- */

/** Whole minutes of an ISO-8601 duration (PT1H30M), else null; zero is null. */
function isoMinutes(v) {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/i.exec(String(v ?? '').trim());
  if (!m) return null;
  const n = Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  return n > 0 ? n : null;
}

const asList = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

/** Every schema.org Recipe node in the page's JSON-LD, with the WPRM id its step URLs carry. */
function ldRecipes(html) {
  const out = [];
  for (const m of html.matchAll(/<script[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/g)) {
    let d;
    try {
      d = JSON.parse(m[1]);
    } catch {
      continue;
    }
    const nodes = Array.isArray(d) ? d : d['@graph'] ?? [d];
    for (const n of nodes) {
      const t = n?.['@type'];
      if (!(t === 'Recipe' || (Array.isArray(t) && t.includes('Recipe')))) continue;
      const steps = asList(n.recipeInstructions).flatMap((s) => (s?.itemListElement ? asList(s.itemListElement) : [s]));
      const wprmId = steps.map((s) => /#wprm-recipe-(\d+)-step/.exec(s?.url ?? '')?.[1]).find(Boolean) ?? null;
      out.push({ node: n, wprmId });
    }
  }
  return out;
}

/** The HTML and WPRM id of each WP Recipe Maker card on the page. */
function cardsHtml(html) {
  const starts = [...html.matchAll(/<div id="wprm-recipe-container-(\d+)"/g)].map((m) => ({ at: m.index, id: m[1] }));
  return starts.map((s, i) => {
    const articleEnd = html.indexOf('</article>', s.at);
    return { id: s.id, html: html.slice(s.at, starts[i + 1]?.at ?? (articleEnd > s.at ? articleEnd : undefined)) };
  });
}

/** Ingredient groups of a card: group headings and `<li class="wprm-recipe-ingredient">` lines in order. */
function parseIngredients(card) {
  const box = /class="wprm-recipe-ingredients-container[\s\S]*?(?=class="wprm-recipe-instructions-container|class="wprm-recipe-notes-container|$)/.exec(card)?.[0] ?? '';
  const groups = [{ group: '', items: [] }];
  const re = /<h[2-6][^>]*class="wprm-recipe-group-name[^"]*"[^>]*>([\s\S]*?)<\/h[2-6]>|<li class="wprm-recipe-ingredient"[^>]*>([\s\S]*?)<\/li>/g;
  for (const m of box.matchAll(re)) {
    if (m[1] != null) {
      groups.push({ group: text(m[1]).replace(/:$/, ''), items: [] });
      continue;
    }
    const li = m[2].replace(/<span class="wprm-checkbox-container">[\s\S]*?<\/label><\/span>/, '');
    const span = (cls) => text(new RegExp(`<span class="wprm-recipe-ingredient-${cls}[^"]*"[^>]*>([\\s\\S]*?)<\\/span>(?!<\\/a>)`, 'i').exec(li)?.[1] ?? '');
    const name = text(/<span class="wprm-recipe-ingredient-name[^"]*"[^>]*>([\s\S]*?)<\/span>(?:\s|&#32;)*(?:<span class="wprm-recipe-ingredient-notes|$)/i.exec(li)?.[1] ?? span('name'));
    groups.at(-1).items.push({ text: text(li), amount: span('amount') || null, unit: span('unit') || null, name: name || null, notes: span('notes') || null });
  }
  return groups.filter((g) => g.items.length);
}

/**
 * Method steps of a card in their groups. Each step runs from its `<li id="wprm-recipe-<id>-step-…">`
 * to the next step or group heading, so a step whose text holds nested blocks (a sub-list, a
 * second paragraph) keeps all of it rather than stopping at its first closing tag.
 */
function parseSteps(card) {
  const box = /class="wprm-recipe-instructions-container[\s\S]*?(?=class="wprm-recipe-notes-container|class="wprm-nutrition-label-container|$)/.exec(card)?.[0] ?? '';
  const marks = [...box.matchAll(/<h[2-6][^>]*class="wprm-recipe-group-name[^"]*"[^>]*>([\s\S]*?)<\/h[2-6]>|<li id="wprm-recipe-\d+-step-[^"]*"[^>]*>/g)];
  const groups = [{ group: '', items: [] }];
  marks.forEach((m, i) => {
    if (m[1] != null) {
      groups.push({ group: text(m[1]).replace(/:$/, ''), items: [] });
      return;
    }
    const body = box.slice(m.index + m[0].length, marks[i + 1]?.index ?? box.length);
    const clean = body
      .replace(/<[^>]*$/, '')
      .replace(/<span class="wprm-checkbox-container">[\s\S]*?<\/label><\/span>/g, '')
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
      .replace(/<\/(li|p|div)>/gi, ' ');
    const t = text(clean).replace(/^▢\s*/, '');
    if (t) groups.at(-1).items.push(t);
  });
  return groups.filter((g) => g.items.length);
}

/** The recipe notes of a card, one entry per paragraph or list item. */
function parseNotes(card) {
  const box = /<div class="wprm-recipe-notes[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/.exec(card)?.[1] ?? '';
  const lines = [...box.matchAll(/<(p|li|span)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((m) => text(m[2])).filter(Boolean);
  return lines.length ? [...new Set(lines)] : text(box) ? [text(box)] : [];
}

/** The card's nutrition label values ({ calories, protein, … } as numbers where possible). */
function parseNutritionLabel(card) {
  const out = {};
  for (const m of card.matchAll(/wprm-nutrition-label-text-nutrition-container-([a-z_]+)[\s\S]*?wprm-nutrition-label-text-nutrition-value[^>]*>([^<]*)</g)) {
    const n = Number(m[2].replace(/,/g, ''));
    out[m[1]] = Number.isFinite(n) ? n : m[2].trim();
  }
  return Object.keys(out).length ? out : null;
}

/** A schema.org nutrition block as numbers ({ calories: 250, proteinContent: 8, … }). */
function ldNutrition(n) {
  if (!n) return null;
  const out = {};
  for (const [k, v] of Object.entries(n)) {
    if (k.startsWith('@')) continue;
    const num = Number(/[\d.]+/.exec(String(v))?.[0] ?? NaN);
    out[k] = Number.isFinite(num) ? num : v;
  }
  return Object.keys(out).length ? out : null;
}

const firstImage = (v) => {
  const x = asList(v)[0];
  return typeof x === 'string' ? x : x?.url ?? null;
};

/** The card's own photo (its `wprm-recipe-image` img), else null. */
function cardImage(card) {
  const box = /class="wprm-recipe-image[^"]*"[\s\S]*?<img[^>]+>/.exec(card)?.[0] ?? '';
  const src = /\sdata-lazy-src="([^"]+)"/.exec(box)?.[1] ?? /\ssrc="(https:[^"]+)"/.exec(box)?.[1];
  return src ? decode(src).replace(/-\d+x\d+(\.[a-z]+)$/i, '$1') : null;
}

async function fetchOne(slug, entry, force) {
  const rawPath = path.join(RAW_DIR, `${slug}.json`);
  if (!force && (await exists(rawPath))) return { slug, status: 'skipped' };
  const url = pageUrl(slug);
  const html = await getText(url);
  const lds = ldRecipes(html);
  const cards = cardsHtml(html);
  const og = /<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i.exec(html)?.[1];
  const postTitle = text(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '') || null;
  const published = /<meta[^>]+property="article:published_time"[^>]+content="([^"]+)"/i.exec(html)?.[1] ?? null;
  const recipes = cards.map((c, i) => {
    const card = c.html;
    const ld = (lds.find((l) => l.wprmId === c.id) ?? (cards.length === 1 && lds.length === 1 ? lds[0] : null))?.node ?? null;
    const yields = asList(ld?.recipeYield).map(String);
    const servingsAttr = /data-servings="(\d+(?:\.\d+)?)"/.exec(card)?.[1];
    const servingsHtml = /class="wprm-recipe-servings[^"]*"[^>]*>(\d+(?:\.\d+)?)</.exec(card)?.[1];
    const servings = Number(servingsAttr ?? servingsHtml ?? /\d+/.exec(yields[0] ?? '')?.[0] ?? NaN) || null;
    const ingredients = parseIngredients(card);
    const steps = parseSteps(card);
    return {
      wprmId: c.id,
      ld: !!ld,
      name: ld?.name ?? (text(/class="wprm-recipe-name[^"]*"[^>]*>([\s\S]*?)<\//.exec(card)?.[1] ?? '') || null),
      description: ld?.description?.trim() || text(/class="wprm-recipe-summary[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(card)?.[1] ?? '') || null,
      image: (i === 0 && og ? decode(og) : null) ?? firstImage(ld?.image) ?? cardImage(card),
      yield: yields.at(-1) ?? null,
      servings,
      servingsUnit: text(/class="wprm-recipe-servings-unit[^"]*"[^>]*>([\s\S]*?)<\/span>/.exec(card)?.[1] ?? '') || null,
      prepMin: isoMinutes(ld?.prepTime) ?? cardMinutes(card, 'prep'),
      cookMin: isoMinutes(ld?.cookTime) ?? cardMinutes(card, 'cook'),
      totalMin: isoMinutes(ld?.totalTime) ?? cardMinutes(card, 'total'),
      course: asList(ld?.recipeCategory),
      cuisine: asList(ld?.recipeCuisine),
      keywords: ld?.keywords ?? null,
      ingredients,
      steps,
      notes: parseNotes(card),
      nutrition: parseNutritionLabel(card) ?? ldNutrition(ld?.nutrition),
    };
  });
  const record = { slug, link: url, postTitle, image: og ? decode(og) : null, published, lastmod: entry?.lastmod ?? null, recipes };
  await writeFile(rawPath, JSON.stringify(record, null, 2) + '\n');
  const lines = recipes.map((r) => r.ingredients.reduce((k, g) => k + g.items.length, 0));
  return { slug, status: 'fetched', title: postTitle, cards: recipes.length, lines };
}

/** The minutes a card's time block shows (`wprm-recipe-<kind>_time-hours` / `-minutes`), else null. */
function cardMinutes(card, kind) {
  const h = Number(new RegExp(`wprm-recipe-${kind}_time-hours"[^>]*>(\\d+)`).exec(card)?.[1] ?? 0);
  const m = Number(new RegExp(`wprm-recipe-${kind}_time-minutes"[^>]*>(\\d+)`).exec(card)?.[1] ?? 0);
  const n = h * 60 + m;
  return n > 0 ? n : null;
}

async function fetchMany(slugs, index, force) {
  await mkdir(RAW_DIR, { recursive: true });
  const bySlug = new Map(index.map((e) => [e.slug, e]));
  log(`cookingforpeanuts fetch: ${slugs.length} post(s), one at a time, ≥${PAUSE_MS / 1000} s apart${force ? ', --force' : ''} → ${path.relative(ROOT, RAW_DIR)}/`);
  const results = [];
  for (const slug of slugs) {
    let r;
    try {
      r = await fetchOne(slug, bySlug.get(slug), force);
    } catch (err) {
      if (err instanceof Blocked) {
        log(`STOPPED at ${slug}: ${err.message}`);
        process.stdout.write(JSON.stringify({ stopped: slug, reason: err.message, done: results.length }) + '\n');
        process.exit(3);
      }
      r = { slug, status: 'failed', error: err.message };
    }
    results.push(r);
    const tag = `[${String(results.length).padStart(String(slugs.length).length)}/${slugs.length}]`;
    if (r.status === 'failed') log(`${tag} ${slug} FAILED: ${r.error}`);
    else if (r.status === 'skipped') log(`${tag} ${slug} cached (skip; --force to refetch)`);
    else log(`${tag} ${slug} ok  cards=${r.cards}${r.cards ? `  lines=${r.lines.join('+')}` : ''}  ${r.title}`);
  }
  const count = (s) => results.filter((r) => r.status === s).length;
  const failed = results.filter((r) => r.status === 'failed').map((r) => r.slug);
  const noCard = results.filter((r) => r.status === 'fetched' && !r.cards).map((r) => r.slug);
  log(`done: ${count('fetched')} fetched, ${count('skipped')} cached, ${failed.length} failed, ${noCard.length} without a recipe card`);
  process.stdout.write(JSON.stringify({ fetched: count('fetched'), skipped: count('skipped'), failed, noCard }) + '\n');
  if (failed.length) process.exitCode = 1;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--list')) return sweepList();
  const force = argv.includes('--force');
  const index = (await exists(INDEX)) ? JSON.parse(await readFile(INDEX, 'utf8')) : [];
  let slugs;
  if (argv.includes('--all')) {
    if (!index.length) throw new Error('no index.json: run --list first');
    slugs = index.map((e) => e.slug);
  } else {
    slugs = argv.filter((a) => !a.startsWith('--')).join(',').split(',').map((s) => s.trim()).filter(Boolean);
  }
  slugs = [...new Set(slugs)];
  const bad = slugs.filter((s) => !SLUG_RE.test(s));
  if (bad.length) throw new Error(`not slugs: ${bad.join(', ')}`);
  if (!slugs.length) throw new Error('usage: fetch.mjs --list | --all | <slug,slug,...> [--force]');
  await checkRobots();
  return fetchMany(slugs, index, force);
}

main().catch((err) => {
  log(`error: ${err.message}`);
  process.exit(err instanceof Blocked ? 3 : 2);
});
