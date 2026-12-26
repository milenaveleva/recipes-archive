import { describe, it, expect } from 'vitest';
import { fdcVector } from './fdc.mjs';

const rec = (values) => ({ nutrients: new Map(Object.entries(values)) });

describe('fdcVector alpha-linolenic acid', () => {
  it('reads ALA from 851 when the record differentiates it', () => {
    expect(fdcVector(rec({ 851: 2.1, 619: 2.5, 685: 0.4 })).n.ala_g).toBe(2.1);
  });

  it('takes the undifferentiated 18:3 (619) less its gamma-linolenic part (685)', () => {
    const { n, prov } = fdcVector(rec({ 619: 2.5, 685: 0.4 }));
    expect(n.ala_g).toBeCloseTo(2.1, 12);
    expect(prov.ala_g).toBe('619-685');
  });

  it('keeps 619 as is without a GLA value, and never goes below zero', () => {
    expect(fdcVector(rec({ 619: 1.2 })).n.ala_g).toBe(1.2);
    expect(fdcVector(rec({ 619: 0.1, 685: 0.3 })).n.ala_g).toBe(0);
  });
});
