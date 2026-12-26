/// <reference types="vite/client" />
import { describe, it, expect } from 'vitest';
import { parse as parseYaml } from 'yaml';

// Standing benchmark: recipes their source designs to be low FODMAP per serving (Monash
// University, FODMAP Everyday) should mostly read low. The floors are the current shares, so a
// change that pushes these recipes towards high fails here; the aim is 80 % low (see
// scripts/lib/fodmap/README.md for what still holds them back).
const RECIPE_FILES = import.meta.glob('../content/recipes/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

function bands(host: RegExp) {
  const out = { n: 0, low: 0, high: 0 };
  for (const text of Object.values(RECIPE_FILES)) {
    if (!host.test(text)) continue;
    const m = /^---\n([\s\S]*?)\n---/.exec(text);
    if (!m) continue;
    const d = parseYaml(m[1]) as { source?: { url?: string }; nutrition?: { fodmap?: { band: string } } };
    if (!host.test(d.source?.url ?? '') || !d.nutrition?.fodmap) continue;
    out.n++;
    if (d.nutrition.fodmap.band === 'low') out.low++;
    if (d.nutrition.fodmap.band === 'high') out.high++;
  }
  return out;
}

describe('low-FODMAP sources read mostly low', () => {
  it('Monash University recipes', { timeout: 60_000 }, () => {
    const b = bands(/monashfodmap\.com/);
    expect(b.n).toBeGreaterThan(100);
    expect(b.low / b.n).toBeGreaterThanOrEqual(0.43);
    // Monash spoons are Australian 20 ml tablespoons, a third more than a US spoon.
    expect(b.high / b.n).toBeLessThanOrEqual(0.31);
  });
  it('FODMAP Everyday recipes', { timeout: 60_000 }, () => {
    const b = bands(/fodmapeveryday\.com/);
    expect(b.n).toBeGreaterThan(500);
    expect(b.low / b.n).toBeGreaterThanOrEqual(0.66);
    expect(b.high / b.n).toBeLessThanOrEqual(0.13);
  });
});
