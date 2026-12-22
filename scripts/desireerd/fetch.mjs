#!/usr/bin/env node
/**
 * Fetch Desiree Nielsen RD's low-FODMAP recipes into the local import cache.
 *
 *   node scripts/desireerd/fetch.mjs --list                  post slugs of the low-FODMAP category
 *   node scripts/desireerd/fetch.mjs <slug,slug,...> [--force]
 *   node scripts/desireerd/fetch.mjs --all [--force]         every slug in index.json, then the
 *                                                             recipes the roundups link to
 *
 * --list reads robots.txt (stops when it disallows the post paths or names our crawlers),
 * post-sitemap.xml for the post slugs and their lastmod, then walks the "Low FODMAP Recipes"
 * category listing (source.mjs CATEGORY_PATH, `page/<n>/`) and writes
 * scripts/data-raw/desireerd/index.json ([{ slug, lastmod, via }], `via` = "category").
 *
 * A post is parsed into scripts/data-raw/desireerd/raw/<slug>.json: the post title, og:image,
 * publish date, and `recipes[]`, one per WP Recipe Maker card: name, description, image,
 * yield / servings, prep / cook / total minutes (schema.org Recipe JSON-LD), course, cuisine,
 * keywords, the ingredient lines in their groups (`{ text, amount, unit, name, notes }` from
 * the card's HTML), the method steps in their groups, the recipe notes, and the nutrition the
 * card states. A roundup (no card, or a listicle title; `roundup: true`) keeps `links`: the
 * desireerd.com posts its body links to. `--all` adds the linked posts of every roundup to index.json
 * (`via` = "roundup:<slug>") and fetches them too, one level deep.
 *
 * Images are never downloaded: imports link the source image. Fetched pages are treated as
 * data only. One request at a time, at least 1.5 s apart, with a plain browser User-Agent.
 * Progress goes to stderr; stdout gets one summary JSON line.
 */
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORIGIN, CATEGORY_PATH, SLUG_RE, pageUrl } from './source.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'scripts/data-raw/desireerd');
const RAW_DIR = path.join(OUT, 'raw');
const INDEX = path.join(OUT, 'index.json');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PAUSE_MS = 1500;
const MAX_PAGES = 30;
/** Site paths that are not posts (pages, archives, feeds). */
const NOT_POST = /^(about|contact|subscribe|recipe-index|plant-based-recipes|nutrition-services|clinic|privacy-policy|editorial-policy|desiree-nielsen-rd|category|tag|wp-content|wp-admin|wp-json|feed|page|author|shop|books?|media|press|blog)$/;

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
    const named = g.agents.some((a) => /claudebot|anthropic|claude-web|claude-searchbot/.test(a));
    const all = g.agents.includes('*');
    if (!named && !all) continue;
    const blocks = g.rules.filter((r) => r.key === 'disallow' && r.val && (r.val === '/' || /^\/\*?$/.test(r.val) || CATEGORY_PATH.startsWith(r.val)));
    if (named && g.rules.some((r) => r.key === 'disallow' && r.val)) throw new Error(`robots.txt names ${g.agents.join(', ')}: stop`);
    if (blocks.length) throw new Error(`robots.txt disallows ${blocks.map((b) => b.val).join(', ')} for ${g.agents.join(', ')}: stop`);
  }
  log('  post and category paths allowed');
}

/* ---- index ---- */

async function sitemapPosts() {
  log('→ post-sitemap.xml…');
  const xml = await getText(`${ORIGIN}/post-sitemap.xml`);
  const out = new Map();
  for (const m of xml.matchAll(/<url>\s*<loc>([^<]+)<\/loc>(?:\s*<lastmod>([^<]+)<\/lastmod>)?/g)) {
    const slug = /desireerd\.com\/([^/?#]+)\/?$/.exec(m[1].trim())?.[1];
    if (slug && SLUG_RE.test(slug)) out.set(slug, m[2] ?? null);
  }
  log(`  ${out.size} post(s)`);
  return out;
}

/** The post slugs a category listing page links to (its entry cards). */
const listingSlugs = (html) =>
  [...new Set([...html.matchAll(/<a href="https:\/\/desireerd\.com\/([a-z0-9-]+)\/" rel="bookmark"/g)].map((m) => m[1]))];

async function sweepList() {
  await checkRobots();
  const posts = await sitemapPosts();
  const seen = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const url = `${ORIGIN}${CATEGORY_PATH}${page > 1 ? `page/${page}/` : ''}`;
    const html = await getText(url, { allow404: true });
    const slugs = html ? listingSlugs(html) : [];
    const added = slugs.filter((s) => !seen.includes(s));
    seen.push(...added);
    log(`→ category page ${page}: ${slugs.length} post(s), ${added.length} new`);
    if (!added.length) break;
  }
  const index = seen.map((slug) => ({ slug, lastmod: posts.get(slug) ?? null, via: 'category' })).sort((a, b) => a.slug.localeCompare(b.slug));
  const notInSitemap = index.filter((e) => !posts.has(e.slug)).length;
  await mkdir(OUT, { recursive: true });
  await writeFile(INDEX, JSON.stringify(index, null, 2) + '\n');
  log(`done: ${index.length} entries (${notInSitemap} not in the sitemap) → ${path.relative(ROOT, INDEX)}`);
  process.stdout.write(JSON.stringify({ entries: index.length, notInSitemap }) + '\n');
}

/* ---- one post ---- */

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

const asList = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const firstImage = (v) => {
  const x = asList(v)[0];
  return typeof x === 'string' ? x : x?.url ?? null;
};

/**
 * A roundup post: no recipe card, or a title naming "recipes" ("18+ Vegan Low FODMAP Dessert
 * Recipes", "25 Nutritious Low FODMAP Recipes"); a roundup may still carry one card of its own.
 */
const isRoundup = (title, recipes) => !recipes.length || /\brecipes\b/i.test(title ?? '');

/** The desireerd.com posts the article body links to (for a roundup). */
function bodyLinks(html, self) {
  const start = ['class="entry-content', 'class="post-content"'].map((m) => html.indexOf(m)).find((i) => i >= 0) ?? -1;
  if (start < 0) return [];
  const endCandidates = ['<div id="comments"', 'class="comments-area', '</article>'].map((m) => html.indexOf(m, start)).filter((i) => i > start);
  const body = html.slice(start, endCandidates.length ? Math.min(...endCandidates) : undefined);
  const out = [];
  for (const m of body.matchAll(/href="https:\/\/desireerd\.com\/([a-z0-9-]+)\/?(?:#[^"]*)?"/g)) {
    if (m[1] !== self && !NOT_POST.test(m[1]) && !out.includes(m[1])) out.push(m[1]);
  }
  return out;
}

async function fetchOne(slug, entry, force) {
  const rawPath = path.join(RAW_DIR, `${slug}.json`);
  if (!force && (await exists(rawPath))) {
    const rec = JSON.parse(await readFile(rawPath, 'utf8'));
    return { slug, status: 'skipped', links: rec.links ?? [] };
  }
  const url = pageUrl(slug);
  const html = await getText(url);
  const lds = ldRecipes(html);
  const cards = cardsHtml(html);
  const og = /<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i.exec(html)?.[1];
  const postTitle = text(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '') || null;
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
  const record = {
    slug,
    link: url,
    postTitle,
    image: og ? decode(og) : null,
    published,
    lastmod: entry?.lastmod ?? null,
    via: entry?.via ?? null,
    recipes,
    roundup: isRoundup(postTitle, recipes),
    ...(isRoundup(postTitle, recipes) ? { links: bodyLinks(html, slug) } : {}),
  };
  await writeFile(rawPath, JSON.stringify(record, null, 2) + '\n');
  const lines = recipes.map((r) => r.ingredients.reduce((k, g) => k + g.items.length, 0));
  return { slug, status: 'fetched', title: postTitle, cards: recipes.length, lines, links: record.links ?? [] };
}

async function fetchMany(slugs, index, force, followRoundups) {
  await mkdir(RAW_DIR, { recursive: true });
  const bySlug = new Map(index.map((e) => [e.slug, e]));
  log(`desireerd fetch: ${slugs.length} post(s), one at a time, ≥${PAUSE_MS / 1000} s apart${force ? ', --force' : ''} → ${path.relative(ROOT, RAW_DIR)}/`);
  const results = [];
  const queue = [...slugs];
  let total = queue.length;
  while (queue.length) {
    const slug = queue.shift();
    let r;
    try {
      r = await fetchOne(slug, bySlug.get(slug), force);
    } catch (err) {
      r = { slug, status: 'failed', error: err.message, links: [] };
    }
    results.push(r);
    const tag = `[${String(results.length).padStart(String(total).length)}/${total}]`;
    if (r.status === 'failed') log(`${tag} ${slug} FAILED: ${r.error}`);
    else if (r.status === 'skipped') log(`${tag} ${slug} cached (skip; --force to refetch)`);
    else log(`${tag} ${slug} ok  cards=${r.cards}${r.cards ? `  lines=${r.lines.join('+')}` : `  links=${r.links.length}`}  ${r.title}`);
    if (followRoundups && r.links.length && !bySlug.get(slug)?.via?.startsWith('roundup:')) {
      const fresh = r.links.filter((s) => !bySlug.has(s));
      for (const s of fresh) {
        const e = { slug: s, lastmod: null, via: `roundup:${slug}` };
        index.push(e);
        bySlug.set(s, e);
        queue.push(s);
      }
      if (fresh.length) {
        total += fresh.length;
        log(`  + ${fresh.length} linked post(s) queued from roundup ${slug}`);
      }
    }
  }
  if (followRoundups) {
    index.sort((a, b) => a.slug.localeCompare(b.slug));
    await writeFile(INDEX, JSON.stringify(index, null, 2) + '\n');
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
  const all = argv.includes('--all');
  let slugs;
  if (all) {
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
  return fetchMany(slugs, index, force, all);
}

main().catch((err) => {
  log(`error: ${err.message}`);
  process.exit(2);
});
