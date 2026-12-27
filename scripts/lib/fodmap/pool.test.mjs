import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { pooled, supersededBy, ownValue, borrowQuality, floorHolds, hasDirect, FRACTION } from './pool.mjs';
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

  it('takes the vote of a compilation row only when it repeats a row of its papers', () => {
    const sp = { id: 'x' }, other = { id: 'y' };
    const row = (ref, state, v, of = sp) => ({ ref, sp: of, state, v });
    const rows = [row('paper', 'raw', { fructan_g: 1.2, gos_g: 0 }), row('paper', 'cooked', { fructan_g: 0.73 }),
      row('comp', 'raw', { fructan_g: 1.2, gos_g: 2 }), row('comp', 'as-sold', { fructan_g: 0.73 }), row('comp', 'raw', { fructan_g: 1.2 }, other),
      row('comp', 'cooked-drained', { fructan_g: 0.73 }), row('third', 'raw', { fructan_g: 1.2 })];
    const superseded = supersededBy(rows, { comp: ['paper'] });
    expect(superseded(rows[2], 'fructan_g')).toBe(true);
    expect(superseded(rows[2], 'gos_g')).toBe(false); // another value rests on another paper
    expect(superseded(rows[3], 'fructan_g')).toBe(false); // a raw food is no copy of a cooked one
    expect(superseded(rows[4], 'fructan_g')).toBe(false); // nor is another species
    expect(superseded(rows[5], 'fructan_g')).toBe(true);
    expect(superseded(rows[6], 'fructan_g')).toBe(false); // a paper the compilation does not draw on
    expect(superseded(rows[0], 'fructan_g')).toBe(false);
  });

  it('reads a trace printed by both as one value, whatever number stands for it', () => {
    const sp = { id: 'x' };
    const rows = [{ ref: 'paper', sp, state: 'raw', v: { fructan_g: 0.133 }, trace: ['fructan_g'] }, { ref: 'comp', sp, state: 'raw', v: { fructan_g: 0 }, trace: ['fructan_g'] }, { ref: 'comp', sp, state: 'raw', v: { fructan_g: 0 }, trace: [] }];
    const superseded = supersededBy(rows, { comp: ['paper'] });
    expect(superseded(rows[1], 'fructan_g')).toBe(true);
    expect(superseded(rows[2], 'fructan_g')).toBe(false);
  });

  it('lets the midpoint of two studies vote with the study that is not a primary', () => {
    const sp = { id: 'x' };
    const paper = { ref: 'paper', sp, state: 'raw', v: { fructan_g: 0.27 } };
    const row = (v, range, state = 'raw') => ({ ref: 'comp', sp, state, v: { fructan_g: v }, range: { fructan_g: range } });
    const own = (r) => ownValue(r, 'fructan_g', [paper, r], { comp: ['paper'] });
    expect(own(row(0.185, [0.1, 0.27]))).toBe(0.1);
    expect(own(row(0.5, [0.1, 0.27]))).toBe(0.5); // not the midpoint: a median of more studies
    expect(own(row(0.15, [0.1, 0.2]))).toBe(0.15); // neither end is the primary's
    expect(own(row(0.185, [0.1, 0.27], 'cooked'))).toBe(0.185);
  });

  it('lets cooked values vote beside uncooked ones that are all 0', () => {
    const zero = entry('raw-paper', 0), cooked = entry('cooked-paper', 0.6, { cooked: true });
    expect(pooled([zero, cooked])).toMatchObject({ dm: 0.3, refs: ['cooked-paper', 'raw-paper'] });
    expect(pooled([zero, entry('b', 0.2), cooked])).toMatchObject({ dm: 0.1, refs: ['b', 'raw-paper'] });
    expect(pooled([zero, entry('c', 0, { cooked: true })])).toMatchObject({ dm: 0, refs: ['raw-paper'] });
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
  it('gives spring-onion greens the measured 0', () => {
    expect(fructan(170006)).toBe(0);
  });
  it('reads chickpeas and lentils from the cooked assays too, without the inulin floor', () => {
    for (const id of [173756, 172420, 174284, 84005178, 84005181]) {
      expect(fructan(id), String(id)).toBeGreaterThan(0.1);
      expect(fructan(id), String(id)).toBeLessThan(0.5);
    }
  });
  it('rests asparagus and globe artichoke on more than one source', () => {
    for (const id of [168389, 169205]) expect(table[id].q[0], String(id)).toBe('b');
    expect(fructan(168389)).toBeGreaterThan(0.5);
    expect(fructan(169205)).toBeGreaterThan(2);
  });
  it('gives the ripe-banana policy to dried banana, not to plantain or chips', () => {
    const perDry = (id, dry) => fructan(id) / dry;
    expect(fructan(173944)).toBeGreaterThan(0.5);
    expect(fructan(93000178)).toBeGreaterThan(0.5);
    expect(fructan(81007108)).toBeGreaterThan(1.5);
    expect(fructan(169130)).toBeLessThan(0.25);
    expect(perDry(89011505, 95)).toBeLessThan(perDry(173944, 25) / 2);
  });
  it('classes mature French and flageolet beans as pulses', () => {
    expect(table[173738].c).toBe('pulse');
    expect(table[82020539].c).toBe('pulse');
  });
});
