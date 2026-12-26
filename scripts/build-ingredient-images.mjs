// Build one distinct thumbnail per ingredient from Wikimedia Commons.
//
// Every food record a recipe line points at (and every unmatched food line, keyed by its item name) gets a
// 160 px square WebP in public/ingredients/ and a credit entry in src/data/ingredient-images.json. A picture
// comes from the lead image of the English Wikipedia food article named like the ingredient (the editors'
// chosen photo), or else from the best-scoring Commons search hit. Only CC0, public-domain,
// CC BY and CC BY-SA files are kept, and no file is used for two ingredients unless one is marked the
// other's twin.
//
// scripts/ingredient-images.json holds manual picks: { "<key>": { "file": "File:Name.jpg" } } to force a file,
// { "<key>": { "query": "words" } } to change the search, or { "<key>": { "sameAs": "<key>" } } to show the
// picture of another record of the same food in another form (frozen peas, drained canned pears), so a
// recipe line keeps the record that matches it and still gets a picture. Keys are the fdcId, or
// "item:<item name>".
//
// Usage: node scripts/build-ingredient-images.mjs [--refresh <key>[,<key>]] [--refresh-all] [--limit N]
// Existing pictures are kept unless refreshed; the overrides file always wins for keys it lists.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { parse } from 'yaml';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RECIPES = ROOT + 'src/content/recipes/';
const OUT_DIR = ROOT + 'public/ingredients/';
const MANIFEST = ROOT + 'src/data/ingredient-images.json';
const OVERRIDES = ROOT + 'scripts/ingredient-images.json';
const UA = 'recipes-archive-ingredient-images/1.0 (static recipe site build script)';
const SIZE = 160;
const PACE = 1000;

const args = process.argv.slice(2);
const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const REFRESH_ALL = args.includes('--refresh-all');
const REFRESH = new Set((arg('--refresh') ?? '').split(',').filter(Boolean));
const LIMIT = args.includes('--limit') ? Number(arg('--limit')) : Infinity;
if (!(LIMIT > 0)) throw new Error('--limit needs a positive number');
const log = (s) => process.stderr.write(s + '\n');

/** Lines that are kitchen kit or serving notes, not food. */
const NOT_FOOD = /\b(paper|parchment|foil|string|wrap|cling film|jars?|ice cubes|of your choice|to serve|to garnish|spice mix|brine)\b/i;
/** Prep and state words that don't change what the food looks like in a search. */
const NOISE = /\b(fresh(ly)?|chopped|diced|sliced|minced|grated|frozen|large|small|medium|organic|raw|whole|finely|roughly|peeled|cooked|dried|ground|heaped|extra|virgin|good|quality|baby|mixed|plain|unsweetened|unsalted|of|to taste)\b/gi;
const LICENCE = /^(cc0|public domain|pd\b|cc[- ]by(-sa)?[- ]\d)/i;
/** Commons titles that usually show a dish, a plant in the field or a diagram rather than the ingredient. */
const BAD_TITLE = /\b(recipe|dish|plate|meal|logo|map|drawing|diagram|illustration|label|packag|advert|field|farm|market|stall|shop|store|festival|plant|flower|tree|leaf|leaves|harvest|botanical|stamp|coat of arms|svg)\b/i;

export const keyFor = (line) => (line.fdcId != null ? String(line.fdcId) : `item:${line.item.toLowerCase()}`);
const fileName = (key) => `${key.replace(/^item:/, 'item-').replace(/[^a-z0-9-]+/gi, '-').replace(/-+$/, '')}.webp`;

function clean(name) {
  return name.toLowerCase().replace(/\(.*?\)/g, '').split(/,|\bor\b|:/)[0].replace(NOISE, ' ').replace(/\s+/g, ' ').trim();
}
const singular = (s) => s.replace(/ies$/, 'y').replace(/(oes|shes|ches)$/, (m) => m.slice(0, -2)).replace(/([^s])s$/, '$1');

export function collect() {
  const foods = new Map(JSON.parse(readFileSync(ROOT + 'src/data/usda-foods.json', 'utf8')).map((f) => [f.fdcId, f]));
  const names = new Map();
  for (const file of readdirSync(RECIPES).filter((f) => f.endsWith('.md'))) {
    const fm = parse(/^---\n([\s\S]*?)\n---/.exec(readFileSync(RECIPES + file, 'utf8'))[1]);
    for (const line of fm.ingredients ?? []) {
      if (line.fdcId == null && NOT_FOOD.test(line.item)) continue;
      const key = keyFor(line);
      const tally = names.get(key) ?? {};
      tally[line.item] = (tally[line.item] ?? 0) + 1;
      names.set(key, tally);
    }
  }
  return [...names].map(([key, tally]) => {
    const item = Object.entries(tally).sort((a, b) => b[1] - a[1])[0][0];
    const desc = foods.get(Number(key))?.description;
    // "Spices, coriander seed" → "coriander seed"; "Garlic, raw" → "garlic".
    const parts = desc?.toLowerCase().split(', ').filter((p) => !/^(raw|spices|fresh|mature seeds|nfs)$/.test(p));
    const fromDesc = parts ? (parts.length > 1 && /^(spices|oil|cheese|fish|nuts|seeds|beans|flour)$/.test(desc.split(', ')[0].toLowerCase()) ? `${parts[1]} ${parts[0]}` : parts[0]) : undefined;
    return { key, item, desc, queries: [...new Set([singular(clean(item)), clean(item), fromDesc && clean(fromDesc)].filter(Boolean))] };
  });
}

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
let lastCall = 0;
/** Fetch with one request at a time, at least PACE ms apart, backing off on 429 as Retry-After asks. */
async function politeFetch(url) {
  for (let attempt = 0; ; attempt++) {
    await sleep(Math.max(0, lastCall + PACE - Date.now()));
    lastCall = Date.now();
    const r = await fetch(url, { headers: { 'User-Agent': UA } });
    if (r.status !== 429 && r.status < 500) return r;
    if (attempt > 6) throw new Error(`HTTP ${r.status}`);
    const wait = Number(r.headers.get('retry-after')) * 1000 || 5000 * 2 ** attempt;
    log(`  ${r.status} from ${new URL(url).host}, waiting ${Math.round(wait / 1000)} s`);
    await sleep(wait);
  }
}

async function api(host, params) {
  const url = `https://${host}/w/api.php?` + new URLSearchParams({ format: 'json', formatversion: '2', maxlag: '5', ...params });
  for (let attempt = 0; ; attempt++) {
    const r = await politeFetch(url);
    if (!r.ok) throw new Error(`${host}: HTTP ${r.status}`);
    const j = await r.json();
    if (!j.error) return j;
    if (!(j.error.code === 'maxlag' || /too busy/i.test(j.error.info)) || attempt > 4) throw new Error(`${host}: ${j.error.info}`);
    await sleep(5000);
  }
}

/** Wikipedia short descriptions of food articles, as opposed to books, places or people named like a food. */
const FOOD_ITEM = /\b(food|vegetables?|fruits?|berr(y|ies)|spices?|herbs?|condiment|sauce|paste|dish|ingredient|cheese|dairy|milk|yogh?urt|oil|fat|butter|seeds?|nuts?|grains?|cereal|flour|legumes?|beans?|pulses?|lentils?|meat|fish|seafood|beverage|drink|juice|vinegar|sweetener|sugar|syrup|bread|pasta|noodles?|rice|tofu|species|cultivar|variety|plant|mushroom|fungus|seaweed|algae|egg|stock|broth|tea|coffee|chocolate|cocoa|salt|pepper|edible|culinary|cooking|cuisine|preparation|product)\b/i;

const chunks = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

/**
 * The lead picture of the English Wikipedia food article titled like each query (after redirects), 50 titles a
 * request. A lead picture is the article editors' chosen photo of the food, and pilicense=free keeps it free.
 */
async function leadImages(queries) {
  const found = new Map();
  for (const batch of chunks(queries, 50)) {
    const j = await api('en.wikipedia.org', { action: 'query', titles: batch.join('|'), redirects: '1', prop: 'pageimages|description|pageprops', piprop: 'name', pilicense: 'free', ppprop: 'disambiguation' });
    const pages = new Map((j.query.pages ?? []).map((p) => [p.title, p]));
    const hop = new Map([...(j.query.normalized ?? []), ...(j.query.redirects ?? [])].map((n) => [n.from, n.to]));
    for (const q of batch) {
      let t = q;
      for (let i = 0; i < 3 && hop.has(t); i++) t = hop.get(t);
      const page = pages.get(t);
      if (!page?.pageimage || page.pageprops?.disambiguation !== undefined || !FOOD_ITEM.test(page.description ?? '')) continue;
      found.set(q, `File:${page.pageimage.replace(/_/g, ' ')}`);
    }
    log(`  Wikipedia: ${found.size} lead pictures so far`);
  }
  return found;
}

async function imageInfo(titles) {
  if (!titles.length) return [];
  if (titles.length > 50) {
    const all = [];
    for (const batch of chunks(titles, 50)) all.push(...(await imageInfo(batch)));
    return all;
  }
  const j = await api('commons.wikimedia.org', { action: 'query', titles: titles.join('|'), prop: 'imageinfo', iiprop: 'url|extmetadata|size|mime', iiurlwidth: '330' });
  const byTitle = new Map(j.query.pages.map((p) => [p.title, p]));
  const norm = new Map((j.query.normalized ?? []).map((n) => [n.from, n.to]));
  return titles.map((t) => byTitle.get(norm.get(t) ?? t)).filter((p) => p?.imageinfo);
}

async function commonsSearch(query) {
  const j = await api('commons.wikimedia.org', { action: 'query', generator: 'search', gsrsearch: `${query} filetype:bitmap`, gsrnamespace: '6', gsrlimit: '25', prop: 'imageinfo', iiprop: 'url|extmetadata|size|mime', iiurlwidth: '330' });
  return (j.query?.pages ?? []).sort((a, b) => a.index - b.index);
}

const meta = (p, k) => p.imageinfo[0].extmetadata?.[k]?.value ?? '';
const stripHtml = (s) => s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
/** Old botanical plates and drawings show the plant, not the ingredient. */
const ARTWORK = /k(ö|oe)hler|medizinal|illustration|drawing|engraving|lithograph|botanical|herbarium|\bplate\b|\.svg$/i;
const licenceOk = (p) => !ARTWORK.test(p.title) && LICENCE.test(meta(p, 'LicenseShortName')) && /^image\/(jpeg|png|webp)$/.test(p.imageinfo[0].mime);

function score(p, query, rank) {
  const { width, height } = p.imageinfo[0];
  const title = p.title.toLowerCase();
  const words = query.split(' ');
  let s = -rank;
  s += 10 * words.filter((w) => title.includes(singular(w))).length / words.length;
  if (BAD_TITLE.test(title)) s -= 8;
  if (Math.min(width, height) < 300) s -= 10;
  const aspect = width / height;
  if (aspect > 2 || aspect < 0.5) s -= 6;
  if (/white background|isolated|cut ?out/i.test(title + meta(p, 'ImageDescription'))) s += 3;
  return s;
}

async function pick(entry, override, used, leads, infos) {
  const free = (p) => licenceOk(p) && !used.has(p.title);
  if (override?.file) {
    const [p] = await imageInfo([override.file]);
    if (!p || !licenceOk(p)) throw new Error(`${entry.key}: override ${override.file} missing or not freely licensed`);
    if (used.has(p.title)) throw new Error(`${entry.key}: override ${override.file} is already another ingredient's picture`);
    return { p, via: 'override' };
  }
  const queries = override?.query ? [override.query] : entry.queries;
  for (const q of queries) {
    const p = infos.get(leads.get(q)) ?? (leads.has(q) ? (await imageInfo([leads.get(q)]))[0] : undefined);
    if (p && free(p)) return { p, via: `wikipedia "${q}"` };
  }
  let best;
  for (const q of queries) {
    for (const [rank, p] of (await commonsSearch(q)).entries()) {
      if (!free(p)) continue;
      const s = score(p, q, rank);
      if (!best || s > best.s) best = { p, s, via: `commons "${q}"` };
    }
    if (best?.s > 0) break;
  }
  return best;
}

async function main() {
  const manifest = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : {};
  const overrides = existsSync(OVERRIDES) ? JSON.parse(readFileSync(OVERRIDES, 'utf8')) : {};
  mkdirSync(OUT_DIR, { recursive: true });
  const entries = collect();
  const byName = new Map();
  for (const e of entries) {
    const clash = byName.get(fileName(e.key));
    if (clash) throw new Error(`${clash} and ${e.key} would share ${fileName(e.key)}`);
    byName.set(fileName(e.key), e.key);
  }
  const keys = new Set(entries.map((e) => e.key));
  // A twin keeps its picture while a line shows it, even when no recipe points at the twin itself.
  for (const e of entries) if (overrides[e.key]?.sameAs) keys.add(overrides[e.key].sameAs);
  for (const k of Object.keys(manifest)) {
    if (keys.has(k)) continue;
    log(`drop ${k} (no recipe uses it)`);
    const shared = Object.entries(manifest).some(([o, m]) => o !== k && m.image === manifest[k].image);
    if (!shared && existsSync(OUT_DIR + manifest[k].image)) unlinkSync(OUT_DIR + manifest[k].image);
    delete manifest[k];
  }
  for (const e of entries) if (manifest[e.key]) manifest[e.key].item = e.item;
  const todo = entries.filter((e) => {
    if (overrides[e.key]?.sameAs) return false;
    const m = manifest[e.key];
    const o = overrides[e.key];
    return REFRESH_ALL || REFRESH.has(e.key) || !m || !existsSync(OUT_DIR + m.image) || (o?.file && o.file !== m.file) || (o?.query && o.query !== m.query);
  });
  log(`${entries.length} ingredients, ${entries.length - todo.length} already have a picture, ${todo.length} to fetch`);
  todo.splice(LIMIT);
  const used = new Set(Object.entries(manifest).filter(([k]) => !todo.some((e) => e.key === k)).map(([, m]) => m.file));
  const missing = [];
  const queries = [...new Set(todo.flatMap((e) => (overrides[e.key]?.query ? [overrides[e.key].query] : e.queries)))];
  log(`looking up ${queries.length} names on Wikipedia`);
  const leads = await leadImages(queries);
  const infos = new Map((await imageInfo([...new Set(leads.values())])).map((p) => [p.title, p]));
  for (const [n, entry] of todo.entries()) {
    const tag = `[${n + 1}/${todo.length}] ${entry.key} ${entry.item}`;
    try {
      const got = await pick(entry, overrides[entry.key], used, leads, infos);
      if (!got) {
        missing.push(entry);
        log(`${tag}: no freely licensed picture`);
        continue;
      }
      const { p, via } = got;
      const info = p.imageinfo[0];
      const r = await politeFetch(info.thumburl ?? info.url);
      if (!r.ok) throw new Error(`download HTTP ${r.status}`);
      const image = fileName(entry.key);
      await sharp(Buffer.from(await r.arrayBuffer())).resize(SIZE, SIZE, { fit: 'cover', position: sharp.strategy.attention }).webp({ quality: 78 }).toFile(OUT_DIR + image);
      used.add(p.title);
      manifest[entry.key] = {
        item: entry.item,
        image,
        file: p.title,
        source: info.descriptionurl,
        author: stripHtml(meta(p, 'Artist')) || 'Unknown',
        licence: meta(p, 'LicenseShortName'),
        licenceUrl: meta(p, 'LicenseUrl') || undefined,
        ...(overrides[entry.key]?.query ? { query: overrides[entry.key].query } : {}),
      };
      log(`${tag}: ${p.title} (${via}, ${manifest[entry.key].licence})`);
    } catch (err) {
      missing.push(entry);
      log(`${tag}: ERROR ${err.message}`);
    }
    if (n % 25 === 24) writeFileSync(MANIFEST, JSON.stringify(sortKeys(manifest), null, 2) + '\n');
  }
  // Twins are resolved after the fetch, so a twin fetched in this run is already there.
  for (const e of entries) {
    const twin = overrides[e.key]?.sameAs;
    if (!twin) continue;
    if (!manifest[twin]) {
      missing.push(e);
      log(`${e.key} ${e.item}: sameAs ${twin} has no picture`);
      continue;
    }
    manifest[e.key] = { ...manifest[twin], item: e.item };
  }
  writeFileSync(MANIFEST, JSON.stringify(sortKeys(manifest), null, 2) + '\n');
  log(`done: ${Object.keys(manifest).length} pictures, ${missing.length} without one${missing.length ? ': ' + missing.map((e) => e.key).join(', ') : ''}`);
}

const sortKeys = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
