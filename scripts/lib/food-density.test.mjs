import { describe, it, expect } from 'vitest';
import { portionDensity, faoValue } from './food-density.mjs';

describe('portionDensity', () => {
  it('reads the leading amount and the volume word', () => {
    expect(portionDensity('1 cup', 236.588)).toBeCloseTo(1, 6);
    expect(portionDensity('0.25 cup', 63)).toBeCloseTo(63 / 59.147, 4);
    expect(portionDensity('2 tsp', 5.7)).toBeCloseTo(5.7 / (2 * 4.92892), 4);
    expect(portionDensity('1 cup packed', 220)).toBeCloseTo(220 / 236.588, 4);
  });
  it('takes the volume in brackets', () => {
    expect(portionDensity('1 envelope (1 tbsp)', 7)).toBeCloseTo(7 / 14.7868, 4);
    expect(portionDensity('1 cup (8 fl oz)', 237)).toBeCloseTo(237 / (8 * 29.5735), 4);
  });
  it('gives nothing for a count or mass portion', () => {
    expect(portionDensity('1 large', 50)).toBeNull();
    expect(portionDensity('1 oz', 28.35)).toBeNull();
  });
});

describe('faoValue', () => {
  it('reads a number or a range midpoint with its spread', () => {
    expect(faoValue(0.55)).toEqual({ value: 0.55, spread: 0 });
    const r = faoValue('0.30-0.38');
    expect(r.value).toBeCloseTo(0.34, 6);
    expect(r.spread).toBeCloseTo(0.04 / 0.34, 6);
    expect(faoValue('')).toBeNull();
  });
});
