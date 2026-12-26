#!/usr/bin/env node
/**
 * Fetch FODMAP Everyday recipes into the local import cache.
 *
 *   node scripts/fodmapeveryday/fetch.mjs --list                  recipe slugs from the sitemaps
 *   node scripts/fodmapeveryday/fetch.mjs <slug,slug,...> [--force]
 *   node scripts/fodmapeveryday/fetch.mjs --all [--force]         every slug in index.json
 *
 * Permission: written consent from FODMAP Everyday (held by the archive owner, 2026-12-25)
 * covers this fetcher: one page at a time, a slow polite pass, nothing behind a login,
 * membership or paywall (see scripts/fodmapeveryday/README.md).
 *
 * --list reads robots.txt (stops when it disallows /recipes/ or names our crawlers), then the
 * recipe sitemaps (recipe-sitemap.xml, recipe-sitemap2.xml, … from sitemap_index.xml) for the
 * /recipes/<slug>/ pages and writes scripts/data-raw/fodmapeveryday/index.json
 * ([{ slug, lastmod }]).
 *
 * A page is parsed into scripts/data-raw/fodmapeveryday/raw/<slug>.json: the page title,
 * og:image, publish date, and `recipes[]`, one per WP Recipe Maker card: name, description,
 * image, yield / servings, prep / cook / total minutes, course, cuisine, keywords (schema.org
 * Recipe JSON-LD), the ingredient lines in their groups (`{ text, amount, unit, name, notes }`
 * from the card's HTML), the method steps in their groups, the recipe notes, and the nutrition
 * the card states. A page whose card is replaced by a login or membership prompt is recorded
 * with `gated: true` and no recipe content; it is never imported.
 *
 * Images are never downloaded: imports link the source image. Fetched pages are treated as
 * data only. One request at a time, at least 10 s apart plus up to 3 s of random jitter, or
 * robots.txt's Crawl-delay when that is longer, with a generic archive User-Agent. A 429 or
 * 503 pauses the run for the response's Retry-After, else 15 minutes, then the run resumes
 * once at 20 s or more between requests; a second 429 / 503, a 401 / 403 or a
 * bot-protection challenge stops the run for good.
 * Progress goes to stderr; stdout gets one summary JSON line.
 */
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORIGIN, SLUG_RE, pageUrl } from './source.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'scripts/data-raw/fodmapeveryday');
const RAW_DIR = path.join(OUT, 'raw');
const INDEX = path.join(OUT, 'index.json');
const UA = 'recipe-archive-importer/1.0';
const BASE_PAUSE_MS = 10_000;
const SLOW_PAUSE_MS = 20_000;
const JITTER_MS = 3000;
const DEFAULT_BACKOFF_MS = 15 * 60_000;
/** A Retry-After longer than this is read as a refusal: the run stops instead of waiting. */
const MAX_BACKOFF_MS = 60 * 60_000;
let pauseMs = BASE_PAUSE_MS;

const log = (...a) => process.stderr.write(a.join(' ') + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exists = (p) => access(p).then(() => true, () => false);

/** A refusal the run must not work around: it stops the whole fetch. */
class Blocked extends Error {}
/** A 429 / 503: the run backs off for `waitMs`, then may resume once at a slower pace. */
class RateLimited extends Error {
  constructor(message, waitMs) {
    super(message);
    this.waitMs = waitMs;
  }
}

/** Milliseconds a Retry-After header asks for (seconds or an HTTP date), else null. */
function retryAfterMs(v) {
  if (!v) return null;
  if (/^\d+$/.test(v.trim())) return Number(v.trim()) * 1000;
  const t = Date.parse(v);
  return Number.isFinite(t) ? Math.max(0, t - Date.now()) : null;
}

/** One polite GET: waits pauseMs plus jitter since the previous request. */
let lastRequest = 0;
async function getText(url, { allow404 = false } = {}) {
  const wait = lastRequest + pauseMs + Math.random() * JITTER_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastRequest = Date.now();
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xml' } });
  if (allow404 && res.status === 404) return null;
  if (res.status === 429 || res.status === 503) {
    throw new RateLimited(`HTTP ${res.status} for ${url}`, retryAfterMs(res.headers.get('retry-after')) ?? DEFAULT_BACKOFF_MS);
  }
  if ([401, 403].includes(res.status)) throw new Blocked(`HTTP ${res.status} for ${url}: the site refused the request, stopping`);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const body = await res.text();
  if (/cf-chl-|challenge-platform|Just a moment\.\.\.|Attention Required! \| Cloudflare/i.test(body.slice(0, 20000)) && !/wprm-recipe/.test(body)) {
    throw new Blocked(`bot-protection challenge on ${url}: stopping`);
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

/** Throws when robots.txt disallows /recipes/ for every agent or names our crawlers. */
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
      if (!cur || cur.rules.length || cur.crawlDelay != null) groups.push((cur = { agents: [], rules: [] }));
      cur.agents.push(val.toLowerCase());
    } else if (cur && (key === 'disallow' || key === 'allow')) cur.rules.push({ key, val });
    else if (cur && key === 'crawl-delay') cur.crawlDelay = Number(val);
  }
  for (const g of groups) {
    const named = g.agents.some((a) => /claudebot|anthropic|claude-web|claude-searchbot|recipe-archive-importer/.test(a));
    const all = g.agents.includes('*');
    if (!named && !all) continue;
    if (Number.isFinite(g.crawlDelay) && g.crawlDelay * 1000 > pauseMs) {
      pauseMs = g.crawlDelay * 1000;
      log(`  Crawl-delay ${g.crawlDelay} s for ${g.agents.join(', ')}: pausing that long between requests`);
    }
    const blocks = g.rules.filter((r) => r.key === 'disallow' && r.val && (r.val === '/' || /^\/\*?$/.test(r.val) || '/recipes/'.startsWith(r.val)));
    if (named && g.rules.some((r) => r.key === 'disallow' && r.val)) throw new Blocked(`robots.txt names ${g.agents.join(', ')}: stop`);
    if (blocks.length) throw new Blocked(`robots.txt disallows ${blocks.map((b) => b.val).join(', ')} for ${g.agents.join(', ')}: stop`);
  }
  log(`  /recipes/ allowed; ${pauseMs / 1000} s (+ jitter) between requests`);
}

/* ---- index ---- */

async function sweepList() {
  await checkRobots();
  log('→ sitemap_index.xml…');
  const idx = await getText(`${ORIGIN}/sitemap_index.xml`);
  const maps = [...idx.matchAll(/<loc>([^<]*\/recipe-sitemap\d*\.xml)<\/loc>/g)].map((m) => m[1].trim());
  if (!maps.length) throw new Error('sitemap_index.xml lists no recipe-sitemap');
  const out = new Map();
  for (const url of maps) {
    log(`→ ${url.replace(ORIGIN, '')}…`);
    const xml = await getText(url);
    let n = 0;
    for (const m of xml.matchAll(/<url>\s*<loc>([^<]+)<\/loc>(?:\s*<lastmod>([^<]+)<\/lastmod>)?/g)) {
      const slug = /fodmapeveryday\.com\/recipes\/([^/?#]+)\/?$/.exec(m[1].trim())?.[1];
      if (!slug) continue;
      if (!SLUG_RE.test(slug)) {
        log(`  skip: /recipes/${slug}/ has no usable id`);
        continue;
      }
      out.set(slug, m[2] ?? null);
      n++;
    }
    log(`  ${n} /recipes/<slug>/ page(s)`);
  }
  const index = [...out.entries()].map(([slug, lastmod]) => ({ slug, lastmod })).sort((a, b) => a.slug.localeCompare(b.slug));
  await mkdir(OUT, { recursive: true });
  await writeFile(INDEX, JSON.stringify(index, null, 2) + '\n');
  log(`done: ${index.length} entries → ${path.relative(ROOT, INDEX)}`);
  process.stdout.write(JSON.stringify({ entries: index.length }) + '\n');
}

/* ---- one page ---- */

/** Whole minutes of an ISO-8601 duration (PT1H30M), else null; zero is null. */
function isoMinutes(v) {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/i.exec(String(v ?? '').trim());
  if (!m) return null;
  const n = Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  return n > 0 ? n : null;
}

/** Every schema.org Recipe node in the page's JSON-LD, in document order. */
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
      if (t === 'Recipe' || (Array.isArray(t) && t.includes('Recipe'))) out.push(n);
    }
  }
  return out;
}

/** The HTML of each WP Recipe Maker card on the page. */
function cardsHtml(html) {
  const starts = [...html.matchAll(/<div id="wprm-recipe-container-\d+"/g)].map((m) => m.index);
  return starts.map((s, i) => {
    const articleEnd = html.indexOf('</article>', s);
    return html.slice(s, starts[i + 1] ?? (articleEnd > s ? articleEnd : undefined));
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
    const li = m[2];
    const span = (cls) => text(new RegExp(`<span class="wprm-recipe-ingredient-${cls}[^"]*"[^>]*>([\\s\\S]*?)<\\/span>(?!<\\/a>)`, 'i').exec(li)?.[1] ?? '');
    const name = text(/<span class="wprm-recipe-ingredient-name[^"]*"[^>]*>([\s\S]*?)<\/span>\s*(?:<span class="wprm-recipe-ingredient-notes|$)/i.exec(li)?.[1] ?? span('name'));
    const item = { text: text(li), amount: span('amount') || null, unit: span('unit') || null, name: name || null, notes: span('notes') || null };
    groups.at(-1).items.push(item);
  }
  return groups.filter((g) => g.items.length);
}

/** Method steps of a card in their groups. */
function parseSteps(card) {
  const box = /class="wprm-recipe-instructions-container[\s\S]*?(?=class="wprm-recipe-notes-container|class="wprm-nutrition-label-container|$)/.exec(card)?.[0] ?? '';
  const groups = [{ group: '', items: [] }];
  const re = /<h[2-6][^>]*class="wprm-recipe-group-name[^"]*"[^>]*>([\s\S]*?)<\/h[2-6]>|<div class="wprm-recipe-instruction-text"[^>]*>([\s\S]*?)<\/div>/g;
  for (const m of box.matchAll(re)) {
    if (m[1] != null) groups.push({ group: text(m[1]).replace(/:$/, ''), items: [] });
    else if (text(m[2])) groups.at(-1).items.push(text(m[2]));
  }
  return groups.filter((g) => g.items.length);
}

/**
 * The recipe notes of a card, one entry per paragraph or list item; a sub-heading of the notes
 * ("Tips", "FODMAP Information") is kept as an entry starting with "# ".
 */
function parseNotes(card) {
  const start = card.indexOf('class="wprm-recipe-notes-container');
  if (start < 0) return [];
  const ends = ['class="wprm-recipe-details-container', 'class="wprm-recipe-nutrition-container', 'class="wprm-nutrition-label-container']
    .map((m) => card.indexOf(m, start))
    .filter((i) => i > start);
  const box = card.slice(start, ends.length ? Math.min(...ends) : undefined).replace(/<h3 class="wprm-recipe-header[\s\S]*?<\/h3>/i, '');
  const lines = [...box.matchAll(/<(p|li|h[4-6])\b[^>]*>([\s\S]*?)<\/\1>/gi)]
    .map((m) => (/^h/i.test(m[1]) ? `# ${text(m[2])}` : text(m[2])))
    .filter((t) => t && t !== '# ');
  return lines.length ? [...new Set(lines)] : text(box.replace(/^[^>]*>/, '')) ? [text(box.replace(/^[^>]*>/, ''))] : [];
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

const asList = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const firstImage = (v) => {
  const x = asList(v)[0];
  return typeof x === 'string' ? x : x?.url ?? null;
};

/**
 * A card replaced by a login / membership prompt: no recipe lines, and the page asks to sign
 * in or join to see it. Such a page is never parsed further.
 */
const isGated = (html, recipes) =>
  !recipes.some((r) => r.ingredients.length) && /(members?[- ]only|log ?in to (?:view|see|access)|sign in to (?:view|see|access)|become a member|join (?:now|today) to)/i.test(html);

async function fetchOne(slug, entry, force) {
  const rawPath = path.join(RAW_DIR, `${slug}.json`);
  if (!force && (await exists(rawPath))) return { slug, status: 'skipped' };
  const url = pageUrl(slug);
  const html = await getText(url);
  const lds = ldRecipes(html);
  const cards = cardsHtml(html);
  const og = /<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i.exec(html)?.[1];
  const pageTitle = text(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '') || null;
  const published = /<meta[^>]+property="article:published_time"[^>]+content="([^"]+)"/i.exec(html)?.[1] ?? null;
  const n = Math.max(lds.length, cards.length);
  const recipes = [];
  for (let i = 0; i < n; i++) {
    const ld = lds[i] ?? {};
    const card = cards[i] ?? '';
    const yields = asList(ld.recipeYield).map(String);
    const servingsHtml = /class="wprm-recipe-servings[^"]*"[^>]*>(\d+(?:\.\d+)?)</.exec(card)?.[1];
    const servings = Number(servingsHtml ?? /\d+/.exec(yields[0] ?? '')?.[0] ?? NaN) || null;
    const ingredients = parseIngredients(card);
    const steps = parseSteps(card);
    recipes.push({
      name: ld.name ?? (text(/class="wprm-recipe-name[^"]*"[^>]*>([\s\S]*?)<\//.exec(card)?.[1] ?? '') || null),
      description: ld.description?.trim() || null,
      image: firstImage(ld.image) ?? (og ? decode(og) : null),
      yield: yields.at(-1) ?? null,
      servings,
      servingsUnit: text(/class="wprm-recipe-servings-unit[^"]*"[^>]*>([\s\S]*?)<\/span>/.exec(card)?.[1] ?? '') || null,
      prepMin: isoMinutes(ld.prepTime),
      cookMin: isoMinutes(ld.cookTime),
      totalMin: isoMinutes(ld.totalTime),
      course: asList(ld.recipeCategory),
      cuisine: asList(ld.recipeCuisine),
      keywords: ld.keywords ?? null,
      ingredients: ingredients.length
        ? ingredients
        : [{ group: '', items: asList(ld.recipeIngredient).map((t) => ({ text: text(t), amount: null, unit: null, name: null, notes: null })) }].filter((g) => g.items.length),
      steps: steps.length
        ? steps
        : [{ group: '', items: asList(ld.recipeInstructions).flatMap((s) => (s?.itemListElement ? asList(s.itemListElement) : [s])).map((s) => text(typeof s === 'string' ? s : s?.text)).filter(Boolean) }].filter((g) => g.items.length),
      notes: parseNotes(card),
      nutrition: ldNutrition(ld.nutrition) ?? parseNutritionLabel(card),
    });
  }
  const gated = isGated(html, recipes);
  const record = {
    slug,
    link: url,
    pageTitle,
    image: og ? decode(og) : null,
    published,
    lastmod: entry?.lastmod ?? null,
    ...(gated ? { gated: true, recipes: [] } : { recipes }),
  };
  await writeFile(rawPath, JSON.stringify(record, null, 2) + '\n');
  const lines = record.recipes.map((r) => r.ingredients.reduce((k, g) => k + g.items.length, 0));
  const stepCount = record.recipes.map((r) => r.steps.reduce((k, g) => k + g.items.length, 0));
  return { slug, status: 'fetched', title: pageTitle, gated, cards: record.recipes.length, lines, steps: stepCount };
}

async function fetchMany(slugs, index, force) {
  await mkdir(RAW_DIR, { recursive: true });
  const bySlug = new Map(index.map((e) => [e.slug, e]));
  const todo = force ? slugs : (await Promise.all(slugs.map(async (s) => ((await exists(path.join(RAW_DIR, `${s}.json`))) ? null : s)))).filter(Boolean);
  log(`fodmapeveryday fetch: ${todo.length} page(s) to fetch (${slugs.length - todo.length} cached), one at a time, ≥${pauseMs / 1000} s apart${force ? ', --force' : ''} → ${path.relative(ROOT, RAW_DIR)}/`);
  slugs = todo;
  const results = [];
  let stopped = null;
  let rateLimits = 0;
  for (let i = 0; i < slugs.length; i++) {
    const slug = slugs[i];
    let r;
    try {
      r = await fetchOne(slug, bySlug.get(slug), force);
    } catch (err) {
      if (err instanceof RateLimited) {
        rateLimits++;
        if (rateLimits > 1) {
          stopped = `${err.message}: second rate limit, stopping for good`;
          log(`STOP: ${stopped}`);
          break;
        }
        if (err.waitMs > MAX_BACKOFF_MS) {
          stopped = `${err.message}: Retry-After asks for ${Math.round(err.waitMs / 60_000)} min, stopping for good`;
          log(`STOP: ${stopped}`);
          break;
        }
        pauseMs = Math.max(pauseMs, SLOW_PAUSE_MS);
        log(`RATE LIMITED: ${err.message}; waiting ${Math.round(err.waitMs / 1000)} s, then resuming once at ≥${pauseMs / 1000} s between requests`);
        await sleep(err.waitMs);
        lastRequest = Date.now();
        i--;
        continue;
      }
      if (err instanceof Blocked) {
        stopped = err.message;
        log(`STOP: ${err.message}`);
        break;
      }
      r = { slug, status: 'failed', error: err.message };
    }
    results.push(r);
    const tag = `[${String(results.length).padStart(String(slugs.length).length)}/${slugs.length}]`;
    if (r.status === 'failed') log(`${tag} ${slug} FAILED: ${r.error}`);
    else if (r.status === 'skipped') log(`${tag} ${slug} cached (skip; --force to refetch)`);
    else if (r.gated) log(`${tag} ${slug} GATED (login / membership): not parsed`);
    else log(`${tag} ${slug} ok  cards=${r.cards}${r.cards ? `  lines=${r.lines.join('+')}  steps=${r.steps.join('+')}` : ''}  ${r.title}`);
  }
  const count = (s) => results.filter((r) => r.status === s).length;
  const failed = results.filter((r) => r.status === 'failed').map((r) => r.slug);
  const gated = results.filter((r) => r.gated).map((r) => r.slug);
  const noCard = results.filter((r) => r.status === 'fetched' && !r.gated && !r.cards).map((r) => r.slug);
  log(`done: ${count('fetched')} fetched, ${count('skipped')} cached, ${failed.length} failed, ${gated.length} gated, ${noCard.length} without a recipe card, ${rateLimits} rate limit(s)${stopped ? ' — STOPPED early' : ''}`);
  process.stdout.write(JSON.stringify({ fetched: count('fetched'), skipped: count('skipped'), failed, gated, noCard, rateLimits, stopped }) + '\n');
  if (failed.length || stopped) process.exitCode = 1;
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
  process.exit(2);
});
