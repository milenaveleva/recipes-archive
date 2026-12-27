import { describe, it, expect } from 'vitest';
import { BUNDLES, bundleOf, sample } from './cardBundles';

describe('card bundles', () => {
  it('gives a slug the same bundle every time, inside the range', () => {
    expect(bundleOf('lentil-soup')).toBe(bundleOf('lentil-soup'));
    for (const s of ['', 'a', 'lentil-soup', 'crème-brûlée']) {
      expect(bundleOf(s)).toBeGreaterThanOrEqual(0);
      expect(bundleOf(s)).toBeLessThan(BUNDLES);
    }
  });

  it('spreads recipes evenly', () => {
    const sizes = new Array(BUNDLES).fill(0);
    for (let i = 0; i < 4500; i++) sizes[bundleOf(`recipe-with-a-name-${i}`)]++;
    expect(Math.max(...sizes)).toBeLessThan(35);
  });

  it('samples without repeats, and gives what there is when there is less', () => {
    const s = sample([1, 2, 3, 4, 5], 3);
    expect(new Set(s).size).toBe(3);
    expect(sample(['a'], 3)).toEqual(['a']);
    expect(sample([], 3)).toEqual([]);
  });
});
