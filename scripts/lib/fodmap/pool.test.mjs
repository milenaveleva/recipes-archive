import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { pooled, supersededBy, borrowQuality, floorHolds, hasDirect, FRACTION } from './pool.mjs';
import { speciesOf } from './species.mjs';

const at = (rel) => fileURLToPath(new URL(rel, import.meta.url));
const source = (id) => JSON.parse(readFileSync(at(`sources/${id}.json`), 'utf8'));
const table = JSON.parse(readFileSync(at('../../../src/data/fodmap.json'), 'utf8'));
const entry = (ref, dm, more = {}) => ({ ref, dm, share: 0.1, cooked: false, superseded: false, ...more });

describe('votes of a FODMAP pool', () => {
  it('gives each source one vote and prefers uncooked values', () => {
    const p = pooled([entry('a', 1), entry('a', 3), entry('a', 5), entry('b', 1), entry('c', 9, { cooked: true })]);
    expect(p).toMatchObject({ dm: 2, refs: ['a', 'b'] });
    expect(pooled([])).toBeNull();
    expect(pooled(undefined)).toBeNull();
  });

  it('gives a compilation a vote only where none of its papers has the species and field', () => {
    const sp = { id: 'x' }, other = { id: 'y' };
    const rows = [{ ref: 'paper', sp, v: { fructan_g: 1 } }, { ref: 'comp', sp, v: { fructan_g: 1, gos_g: 2 } }, { ref: 'comp', sp: other, v: { fructan_g: 3 } }];
    const superseded = supersededBy(rows, { comp: ['paper'] });
    expect(superseded(rows[1], 'fructan_g')).toBe(true);
    expect(superseded(rows[1], 'gos_g')).toBe(false);
    expect(superseded(rows[2], 'fructan_g')).toBe(false);
    expect(superseded(rows[0], 'fructan_g')).toBe(false);
  });

  it('counts independent sources only for the quality letter', () => {
    const p = pooled([entry('paper', 1), entry('comp', 1, { superseded: true })]);
    expect(p.refs).toEqual(['paper']);
    expect(borrowQuality(p.refs)).toBe('single-source');
    expect(borrowQuality(['a', 'b'])).toBe('borrowed');
  });

  it('lets a species\' preferred source outrank the compilation rule', () => {
    const es = [entry('paper', 1), entry('comp', 7, { superseded: true })];
    expect(pooled(es, ['comp'])).toMatchObject({ dm: 7, refs: ['comp'] });
  });

  it('drops the inulin floor for a pulse with a fructan measurement of its own', () => {
    expect(floorHolds('fructan_g', 'pulse', true)).toBe(false);
    expect(floorHolds('fructan_g', 'pulse', false)).toBe(true);
    expect(floorHolds('fructan_g', 'wheat', true)).toBe(true);
    expect(floorHolds('gos_g', 'pulse', true)).toBe(true);
    expect(hasDirect([entry('a', 0, { fraction: true })])).toBe(false);
    expect(hasDirect([entry('a', 0, { fraction: true }), entry('a', 0)])).toBe(true);
    for (const name of ['Protein isolate, lupin', 'Lupin, sprouted, flour']) expect(FRACTION.test(name), name).toBe(true);
    expect(FRACTION.test('Flour, chickpea')).toBe(false);
  });
});

describe('FODMAP source files', () => {
  const ids = readdirSync(at('sources')).map((f) => f.replace(/\.json$/, ''));

  it('name existing source files in compiles', () => {
    for (const id of ids) for (const p of source(id).compiles ?? []) expect(ids, `${id} compiles ${p}`).toContain(p);
    expect(source('neyrinck-2020').compiles).toEqual(['biesiekierski-2011', 'muir-2007', 'muir-2009']);
  });

  it('enter the compilation\'s copies of cooked foods as cooked, under the food that was measured', () => {
    const foods = source('neyrinck-2020').foods;
    const row = (original, fructan) => foods.find((f) => f.nameOriginal === original && f.fructan_g === fructan);
    expect(row('Pasta, wheat', 0.34)).toMatchObject({ state: 'cooked-drained' });
    expect(row('Pasta, gnocchi', 0.6)).toMatchObject({ state: 'cooked-drained' });
    expect(speciesOf(row('Quinoa', 0.14).name).id).toBe('pasta-gf');
    expect(row('semolina', 0.73)).toMatchObject({ name: 'Couscous, cooked', state: 'cooked' });
    expect(speciesOf(row('Beans, green', 0.26).name).id).toBe('bean-dried');
  });

  it('enter a trace as the midpoint of the paper\'s range, else 0', () => {
    const traces = source('muir-2007').foods.filter((f) => /Fructan "tr"/.test(f.note));
    expect(traces.length).toBeGreaterThan(0);
    for (const f of traces) expect(f.fructan_g, f.name).toBeCloseTo((0.7 * (100 - f.moisture_g)) / 100, 3);
    expect(source('muir-2009').foods.find((f) => f.name === 'Chickpeas, boiled').fructose_g).toBe(0);
    expect(source('jovanovic-malinovska-2014').foods.find((f) => f.name === 'Apricot')).toMatchObject({ raffinose_g: 0.03, stachyose_g: 0.03 });
  });
});

describe('src/data/fodmap.json follows the vote rules', () => {
  const fructan = (id) => table[id].v[0];
  it('reads dry pasta near the dry-pasta assay, and wholegrain bread above white', () => {
    expect(fructan(169738)).toBeGreaterThan(1.2);
    expect(fructan(172688)).toBeGreaterThan(fructan(87004066));
  });
  it('gives chickpeas and lentils no inulin floor, and spring-onion greens the measured 0', () => {
    for (const id of [173756, 84005178, 84005181, 170006]) expect(fructan(id), String(id)).toBe(0);
  });
  it('keeps the ripe-banana policy off plantain and dried banana', () => {
    expect(fructan(173944)).toBeGreaterThan(0.5);
    expect(fructan(169130)).toBeLessThan(0.25);
    expect(fructan(81007108)).toBeLessThan(0.5);
  });
  it('classes mature French and flageolet beans as pulses', () => {
    expect(table[173738].c).toBe('pulse');
    expect(table[82020539].c).toBe('pulse');
  });
});
