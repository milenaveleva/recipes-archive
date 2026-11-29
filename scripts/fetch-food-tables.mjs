#!/usr/bin/env node
/**
 * Download the national food-composition tables listed in scripts/food-tables.json into the
 * git-ignored cache scripts/data-raw/tables/<id>/.
 *
 *   node scripts/fetch-food-tables.mjs                 # every table
 *   node scripts/fetch-food-tables.mjs --only usda,bls # just these ids
 *
 * For each file entry: stream `url` to `<id>/<path>` (via a `.part` file), hash it while it
 * downloads, compare against the recorded `sha256` (a mismatch only warns, since publishers
 * republish files in place), and unzip `.zip` files into the same directory (`unzip -q -o -d`).
 * A table with an `api` block is crawled once instead of downloaded: `kind: "livsmedelsverket"` pages
 * through the Livsmedelsverket food list and fetches each food's nutrient values, paced to
 * `maxRequestsPerSecond`, and writes the snapshot as one JSON file. A failed download is retried
 * up to three times, and one that receives no data for two minutes is aborted and retried; an unzip error (e.g. an archive member whose name the local unzip cannot
 * write) is reported as a warning and leaves the downloaded archive in place. A table with a `manual` note
 * is skipped with that note and its publisher page, for a hand download.
 *
 * Progress goes to stderr, written synchronously so it stays visible when piped; the summary of
 * downloaded files (id, path, bytes, sha256, status) goes to stdout as tab-separated lines.
 * Requests send the generic User-Agent "recipes-archive-food-tables/1.0".
 */
import { createHash } from 'node:crypto';
import { createWriteStream, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const MANIFEST = join(HERE, 'food-tables.json');
const ROOT = join(HERE, 'data-raw', 'tables');
const UA = 'recipes-archive-food-tables/1.0';
const TTY = process.stderr.isTTY;

// Distant hosts (e.g. mext.go.jp) need longer than Node's 250 ms per-address connect attempt
// when an unreachable IPv6 address is tried first.
setDefaultAutoSelectFamilyAttemptTimeout(3000);

const log = (msg) => writeSync(2, `${msg}\n`);
const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;
const IDLE_MS = 120_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const i = argv.indexOf('--only');
  if (i === -1) return null;
  const v = argv[i + 1];
  if (!v || v.startsWith('--')) throw new Error('--only needs a comma-separated list of ids');
  return new Set(v.split(',').map((s) => s.trim()).filter(Boolean));
}

/** Stream `url` to `dest`, reporting progress; returns { bytes, sha256 }. */
async function download(url, dest, label) {
  // Abort when no data arrives for IDLE_MS, so a stalled connection fails and is retried.
  const ctrl = new AbortController();
  let idle = setTimeout(() => ctrl.abort(new Error('stalled')), IDLE_MS);
  const touch = () => {
    clearTimeout(idle);
    idle = setTimeout(() => ctrl.abort(new Error('stalled')), IDLE_MS);
  };
  const res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: ctrl.signal });
  if (!res.ok) clearTimeout(idle);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
  const total = Number(res.headers.get('content-length')) || 0;
  log(`[${label}] start ${total ? mb(total) : 'size unknown'} ← ${url}`);
  const hash = createHash('sha256');
  const part = `${dest}.part`;
  const out = createWriteStream(part);
  let writeError;
  out.on('error', (err) => (writeError = err));
  const drained = () => new Promise((resolve, reject) => {
    if (writeError) return reject(writeError);
    out.once('drain', resolve);
    out.once('error', reject);
  });
  let bytes = 0;
  let lastLog = Date.now();
  let lastStep = 0;
  try {
    for await (const chunk of res.body) {
      touch();
      if (writeError) throw writeError;
      hash.update(chunk);
      bytes += chunk.length;
      if (!out.write(chunk)) await drained();
      const now = Date.now();
      if (TTY && now - lastLog > 500) {
        writeSync(2, `\r[${label}] ${mb(bytes)}${total ? ` / ${mb(total)} (${Math.floor((bytes / total) * 100)}%)` : ''}   `);
        lastLog = now;
      } else if (!TTY) {
        // Piped: one line per 10% of a known size, or every 10 s of an unknown one.
        const step = total ? Math.floor((bytes / total) * 10) : Math.floor((now - lastLog) / 10000);
        if (total ? step > lastStep : step >= 1) {
          log(`[${label}] ${mb(bytes)}${total ? ` / ${mb(total)} (${step * 10}%)` : ''}`);
          lastStep = step;
          if (!total) lastLog = now;
        }
      }
    }
    await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
  } catch (err) {
    out.destroy();
    rmSync(part, { force: true });
    throw err;
  } finally {
    clearTimeout(idle);
  }
  if (TTY) writeSync(2, '\n');
  renameSync(part, dest);
  return { bytes, sha256: hash.digest('hex') };
}

/** GET JSON with retries, used by the paced API crawls. */
async function getJson(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(60000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      if (attempt >= 4) throw new Error(`${url}: ${err.message}`);
      log(`  retry ${attempt} after ${err.message}: ${url}`);
      await sleep(2000 * attempt);
    }
  }
}

/** Livsmedelsverket LivsmedelData API: every food plus its nutrient values, one JSON file. */
async function crawlLivsmedelsverket(api, dest, label) {
  const gap = 1000 / (api.maxRequestsPerSecond ?? 2);
  let last = 0;
  const paced = async (url) => {
    const wait = last + gap - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
    return getJson(url);
  };
  const q = `sprak=${api.sprak ?? 1}`;
  const info = await paced(`${api.base}/api-info`);
  const foods = [];
  for (let offset = 0; ; offset += api.pageSize) {
    const page = await paced(`${api.base}/livsmedel?offset=${offset}&limit=${api.pageSize}&${q}`);
    foods.push(...page.livsmedel);
    log(`[${label}] food list ${foods.length} / ${page._meta.totalRecords}`);
    if (foods.length >= page._meta.totalRecords || page.livsmedel.length === 0) break;
  }
  log(`[${label}] start nutrient values for ${foods.length} foods (≈${Math.ceil((foods.length * gap) / 60000)} min at ${api.maxRequestsPerSecond ?? 2} req/s)`);
  const out = [];
  for (const [i, food] of foods.entries()) {
    const { links, ...rest } = food;
    out.push({ ...rest, naringsvarden: await paced(`${api.base}/livsmedel/${food.nummer}/naringsvarden?${q}`) });
    if ((i + 1) % 100 === 0 || i + 1 === foods.length) log(`[${label}] nutrient values ${i + 1} / ${foods.length}`);
  }
  const body = `${JSON.stringify({ apiInfo: info, livsmedel: out })}\n`;
  writeFileSync(`${dest}.part`, body);
  renameSync(`${dest}.part`, dest);
  return { bytes: Buffer.byteLength(body), sha256: createHash('sha256').update(body).digest('hex') };
}

async function withRetry(fn, label) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const why = err.cause?.code ?? err.message;
      if (attempt >= 4) throw new Error(why);
      log(`[${label}] retry ${attempt} after ${why}`);
      await sleep(3000 * attempt);
    }
  }
}

function unzip(file, dir, label) {
  log(`[${label}] unzip into ${dir}`);
  const r = spawnSync('unzip', ['-q', '-o', '-d', dir, file], { stdio: ['ignore', 'inherit', 'inherit'] });
  if (r.error) throw new Error(`unzip could not run: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`unzip exited with ${r.status}`);
}

async function main() {
  const only = parseArgs(process.argv.slice(2));
  const tables = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  if (only) {
    const unknown = [...only].filter((id) => !tables.some((t) => t.id === id));
    if (unknown.length) throw new Error(`unknown id(s): ${unknown.join(', ')}`);
  }
  const chosen = tables.filter((t) => !only || only.has(t.id));
  log(`Fetching ${chosen.length} table(s) into ${ROOT}`);
  let failures = 0;
  for (const t of chosen) {
    const dir = join(ROOT, t.id);
    if (t.manual) {
      log(`[${t.id}] manual download needed: ${t.manual} Page: ${t.page}`);
      continue;
    }
    mkdirSync(dir, { recursive: true });
    for (const f of t.api ? t.files.slice(0, 1) : t.files) {
      const label = `${t.id}/${f.path}`;
      const dest = join(dir, f.path);
      try {
        const got = t.api ? await crawlLivsmedelsverket(t.api, dest, label) : await withRetry(() => download(f.url, dest, label), label);
        let status = 'ok';
        if (!f.sha256) status = 'no-recorded-hash';
        else if (f.sha256 !== got.sha256) {
          status = 'sha256-mismatch';
          log(`[${label}] WARNING sha256 differs from food-tables.json (publisher may have updated the file): got ${got.sha256}, recorded ${f.sha256}`);
        }
        log(`[${label}] done ${mb(got.bytes)} sha256 ${got.sha256.slice(0, 12)}… ${status}`);
        process.stdout.write(`${t.id}\t${f.path}\t${got.bytes}\t${got.sha256}\t${status}\n`);
        if (f.path.toLowerCase().endsWith('.zip')) {
          try {
            unzip(dest, dir, label);
          } catch (err) {
            log(`[${label}] WARNING ${err.message}; some archive members may be missing`);
          }
        }
      } catch (err) {
        failures++;
        log(`[${label}] FAILED: ${err.message}`);
        process.stdout.write(`${t.id}\t${f.path}\t\t\tfailed\n`);
      }
    }
  }
  log(failures ? `Finished with ${failures} failed file(s).` : 'Finished.');
  if (failures) process.exitCode = 1;
}

main().catch((err) => {
  log(`fetch-food-tables: ${err.message}`);
  process.exit(1);
});
