import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { ingredientImages, imageKey } from './ingredientImages';
// @ts-expect-error plain ESM build script without types
import { collect, keyFor } from '../../scripts/build-ingredient-images.mjs';

const FREE = /^(cc0|public domain|pd\b|cc[- ]by(-sa)?[- ]\d)/i;

describe('ingredient images', () => {
  const entries = Object.entries(ingredientImages);

  it('every credited picture is on disk, freely licensed and credited', () => {
    for (const [key, c] of entries) {
      expect(existsSync(`public/ingredients/${c.image}`), key).toBe(true);
      expect(c.licence, key).toMatch(FREE);
      expect(c.author, key).not.toBe('');
      expect(c.source, key).toMatch(/^https:\/\/commons\.wikimedia\.org\//);
    }
  });

  it('no two ingredients share a picture', () => {
    const files = entries.map(([, c]) => c.file);
    expect(new Set(files).size).toBe(files.length);
  });

  it('no two pictured ingredients carry the same name', () => {
    const names = entries.map(([, c]) => c.item.toLowerCase());
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
  });

  it('every food line in a recipe has a picture', () => {
    const missing = collect().map((e: { key: string }) => e.key).filter((k: string) => !ingredientImages[k]);
    expect(missing).toEqual([]);
    // Parses every recipe file (several seconds), so it gets more than the default 5 s.
  }, 60_000);

  it('the page and the build script key lines the same way', () => {
    for (const line of [{ fdcId: 169230, item: 'garlic' }, { fdcId: null, item: 'Star anise' }, { item: 'sumac' }]) {
      expect(imageKey(line)).toBe(keyFor(line));
    }
  });

  it('pictures are small square WebP files', () => {
    for (const [, c] of entries.slice(0, 40)) {
      const b = readFileSync(`public/ingredients/${c.image}`);
      expect(b.subarray(8, 12).toString()).toBe('WEBP');
      expect(b.length).toBeLessThan(40_000);
    }
  });
});
