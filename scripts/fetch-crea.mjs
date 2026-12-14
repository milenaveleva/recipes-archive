#!/usr/bin/env node
/**
 * Download the Italian CREA food composition tables (Tabelle di composizione degli alimenti,
 * https://www.alimentinutrizione.it/sezioni/tabelle-nutrizionali), which are published only as one
 * web page per food, into the git-ignored scripts/data-raw/tables/crea/.
 *
 * The food codes come from the site's own alphabetical list page; each food page is saved as
 * pages/<code>.html. A page already on disk is never fetched again, so a rerun resumes where the
 * last one stopped. The crawler checks robots.txt first and stops if it disallows the pages,
 * sends one request at a time with an honest generic User-Agent, and waits between requests.
 *
 *   node scripts/fetch-crea.mjs [--delay <ms>]   # default 1500 ms between requests
 *
 * Progress goes to stderr.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SITE = 'https://www.alimentinutrizione.it';
const LIST = '/tabelle-nutrizionali/ricerca-per-ordine-alfabetico';
const FOOD = '/tabelle-nutrizionali/';
const UA = 'recipes-archive food-table importer';
const ROOT = fileURLToPath(new URL('./data-raw/tables/crea/', import.meta.url));
const PAGES = `${ROOT}pages/`;

const args = process.argv.slice(2);
const DELAY = args.includes('--delay') ? Number(args[args.indexOf('--delay') + 1]) : 1500;
if (!(DELAY >= 1000)) throw new Error('--delay must be at least 1000 ms');

const log = (s) => writeSync(2, `${s}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let last = 0;

/** GET a path on the site as text, at most one request per DELAY ms. */
async function get(path) {
  const wait = last + DELAY - Date.now();
  if (wait > 0) await sleep(wait);
  last = Date.now();
  const res = await fetch(SITE + path, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.text();
}

/** Whether robots.txt's "User-agent: *" group disallows `path`. */
function disallowed(robots, path) {
  let applies = false;
  for (const raw of robots.split('\n')) {
    const line = raw.replace(/#.*/, '').trim();
    const [field, ...rest] = line.split(':');
    const value = rest.join(':').trim();
    if (/^user-agent$/i.test(field)) applies = value === '*';
    else if (applies && /^disallow$/i.test(field) && value && path.startsWith(value)) return true;
  }
  return false;
}

mkdirSync(PAGES, { recursive: true });
log('checking robots.txt');
const robots = await get('/robots.txt');
for (const p of [LIST, FOOD]) if (disallowed(robots, p)) throw new Error(`robots.txt disallows ${p}; stopping`);

const listFile = `${ROOT}list.html`;
if (!existsSync(listFile)) {
  log(`fetching the food list ${LIST}`);
  writeFileSync(listFile, await get(LIST));
}
const codes = [...new Set([...readFileSync(listFile, 'utf8').matchAll(/href="\/tabelle-nutrizionali\/(\d{6})"/g)].map((m) => m[1]))].sort();
const todo = codes.filter((c) => !existsSync(`${PAGES}${c}.html`));
log(`${codes.length} foods listed, ${codes.length - todo.length} cached, ${todo.length} to fetch (≈${Math.ceil((todo.length * DELAY) / 60000)} min)`);

let n = codes.length - todo.length;
for (const code of todo) {
  const html = await get(FOOD + code);
  if (!html.includes(`tabelle-nutrizionali/${code}`)) throw new Error(`${code}: page does not name its own code`);
  writeFileSync(`${PAGES}${code}.html`, html);
  n++;
  log(`${n}/${codes.length} ${code}`);
}
log(`done: ${codes.length} food pages in ${PAGES}`);
