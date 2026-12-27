import { describe, it, expect } from 'vitest';
import foods from '../data/usda-foods.json';
import scoring from '../data/food-scoring.json';
import polyphenols from '../data/polyphenols.json';
import crosswalk from '../data/phenol-crosswalk.json';
import betaCarotene from '../data/beta-carotene.json';
import borrow from '../data/flavonoid-borrow.json';
import bcBorrow from '../../scripts/lib/fii/beta-carotene-borrow.json';
import olivePhenolics from '../data/olive-phenolics.json';

type Food = { fdcId?: number; description: string };
type Scoring = { gi?: number; giConfidence?: string; fvl?: boolean };

const FOODS = foods as Food[];
const SCORING = scoring as Record<string, Scoring>;
const POLYPHENOLS = polyphenols as unknown as Record<string, Record<string, number | undefined> & { source?: string }>;

describe('food-scoring.json integrity', () => {
  // Scoring is curated + cited per food, so it covers a subset of the full USDA
  // dataset (foods without an entry still contribute nutrients, and inflammation is
  // computed from composition regardless). Each entry must still point at a
  // real food and carry valid, cited values.
  it('has no orphan keys — every key is a real food fdcId', () => {
    const ids = new Set(FOODS.map((f) => String(f.fdcId)));
    const orphans = Object.keys(SCORING).filter((k) => !ids.has(k));
    expect(orphans).toEqual([]);
  });

  // A measured GI can pass 100 (maltose-rich beer, Atkinson 2021: 119); scripts/match-gi.mjs caps every value at 120.
  it('keeps GI in 0..120', () => {
    for (const [id, s] of Object.entries(SCORING)) {
      if (s.gi != null) {
        expect(s.gi, `gi ${id}`).toBeGreaterThanOrEqual(0);
        expect(s.gi, `gi ${id}`).toBeLessThanOrEqual(120);
      }
    }
  });

  it('cites a source for every GI value (transcribe-and-cite)', () => {
    const uncited = Object.entries(SCORING)
      .filter(([, s]) => s.gi != null && !(s as { giSource?: string }).giSource)
      .map(([id]) => id);
    expect(uncited).toEqual([]);
  });

  it('never marks potatoes/starchy tubers as FVL', () => {
    // Potatoes (fdcId 170026) are excluded from the Nutri-Score FVL share.
    expect(SCORING['170026']?.fvl ?? false).toBe(false);
  });
});

describe('polyphenols.json integrity', () => {
  const entries = Object.entries(POLYPHENOLS).filter(([k]) => !k.startsWith('_'));
  const FIELDS = ['anthocyanidins_mg', 'flavan3ols_mg', 'flavanones_mg', 'flavones_mg', 'flavonols_mg', 'tyrosols_mg', 'isoflavones_mg'];

  it('keys every value to a real food fdcId with non-negative, sourced subclass contents', () => {
    const ids = new Set(FOODS.map((f) => String(f.fdcId)));
    expect(entries.length).toBeGreaterThan(300);
    for (const [id, p] of entries) {
      expect(ids.has(id), `orphan fdcId ${id}`).toBe(true);
      const vals = FIELDS.map((k) => p[k]).filter((v) => v !== undefined);
      expect(vals.length, `subclass values ${id}`).toBeGreaterThan(0);
      for (const v of vals) expect(v, `${id}`).toBeGreaterThanOrEqual(0);
      expect(p.source, `source ${id}`).toBeTruthy();
    }
  });
});

/** fdcIds the recipes use. */
const RECIPE_IDS = (() => {
  const files = import.meta.glob('../content/recipes/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  const ids = new Set<string>();
  for (const text of Object.values(files)) for (const m of text.matchAll(/fdcId:\s*(\d+)/g)) ids.add(m[1]);
  return ids;
})();

describe('beta-carotene.json coverage', () => {
  const BC = betaCarotene as unknown as Record<string, { betaCarotene_ug?: number; source?: string; missing?: string }>;
  it('gives every food a sourced value or a recorded reason it is missing', () => {
    for (const f of FOODS) {
      const e = BC[String(f.fdcId)];
      expect(e, `beta-carotene ${f.fdcId}`).toBeTruthy();
      if (e.missing) expect(e.betaCarotene_ug, `${f.fdcId}`).toBeUndefined();
      else {
        expect(e.betaCarotene_ug, `${f.fdcId}`).toBeGreaterThanOrEqual(0);
        expect(e.source, `${f.fdcId}`).toBeTruthy();
      }
    }
  });

  it('covers every food a recipe uses: a value, or a reason from its source', () => {
    const uncovered = [...RECIPE_IDS].filter((id) => {
      const e = BC[id];
      return !e || (!Number.isFinite(e.betaCarotene_ug) && !e.missing);
    });
    expect(uncovered).toEqual([]);
  });
});

describe('beta-carotene-borrow.json (same-food borrowing)', () => {
  const bc = betaCarotene as unknown as Record<string, { betaCarotene_ug?: number; borrowed?: boolean; missing?: string }>;
  it('fills each listed food from a measured record and marks it borrowed', () => {
    for (const [id, b] of Object.entries(bcBorrow as unknown as Record<string, { from: number }>)) {
      if (id.startsWith('_')) continue;
      expect(bc[id]?.borrowed, id).toBe(true);
      expect(bc[id]?.betaCarotene_ug, id).toBeGreaterThan(0);
      expect(bc[String(b.from)]?.borrowed, `${id} borrows from a borrowed value`).toBeUndefined();
    }
  });
});

describe('olive-phenolics.json (reviewed olive values)', () => {
  const olive = olivePhenolics as { foods: Record<string, { tyrosols_mg: number }> };
  const poly = polyphenols as unknown as Record<string, { tyrosols_mg?: number }>;
  it('reaches polyphenols.json unchanged for every listed food', () => {
    for (const [id, e] of Object.entries(olive.foods)) expect(poly[id]?.tyrosols_mg, id).toBe(e.tyrosols_mg);
  });
});

describe('flavonoid-borrow.json (same-species borrowing)', () => {
  const B = borrow as unknown as Record<string, { from?: string; components?: Record<string, number>; note: string }>;
  it('borrows only for foods without a measured value, and marks every borrowed entry', () => {
    for (const [id, b] of Object.entries(B)) {
      if (id.startsWith('_')) continue;
      expect(b.note, id).toBeTruthy();
      expect(Boolean(b.from) !== Boolean(b.components), `${id}: from or components`).toBe(true);
      if (b.components) expect(Object.values(b.components).reduce((a, x) => a + x, 0)).toBeCloseTo(1, 12);
      const p = POLYPHENOLS[id] as (Record<string, unknown> & { borrowed?: boolean }) | undefined;
      expect(p, `borrowed ${id} is placed`).toBeTruthy();
      if (p!.borrowed) expect(String(p!.source)).toContain('borrowed');
    }
  });
});

describe('phenol-crosswalk.json integrity', () => {
  // The crosswalk (Phenol-Explorer name → fdcId) places the tyrosols and the rule-based zeros
  // in polyphenols.json. Guard it so a typo or a USDA re-ingest that drops a food can't
  // silently orphan a mapping.
  // A name maps to one fdcId or a list of them (several USDA records of the same food);
  // the `_absent` rule lists join the same pool, so every placed fdcId is checked once.
  const raw = crosswalk as Record<string, unknown>;
  const absent = (raw._absent ?? {}) as Record<string, unknown>;
  const ids = [
    ...Object.entries(raw).filter(([k]) => !k.startsWith('_')).map(([, v]) => v),
    ...Object.entries(absent).filter(([k]) => !k.startsWith('_')).map(([, v]) => v),
  ].flat() as number[];

  it('maps every entry to a real food fdcId', () => {
    const real = new Set(FOODS.map((f) => String(f.fdcId)));
    expect(ids.filter((id) => !real.has(String(id)))).toEqual([]);
  });

  it('has no duplicate fdcId targets (one food per entry)', () => {
    expect([...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))]).toEqual([]);
  });
});

describe('flavonoid links for pulses, nuts, chocolate and honey', () => {
  const P = polyphenols as unknown as Record<string, Record<string, unknown>>;
  it('carries the R3.3 values of the same food', () => {
    expect(P['169640'].flavonols_mg).toBe(0.79); // honey ← R3.3 99035
    expect(P['84008209'].flavonols_mg).toBe(30.72); // chia ← 99602
    expect(P['89000161'].flavan3ols_mg).toBe(3.8); // buckwheat flour ← 20011
    expect(P['173734'].anthocyanidins_mg).toBe(44.52); // black beans, raw ← 16014
  });
  it('gives every dark chocolate the mean of the two R3.3 dark chocolates', () => {
    for (const id of ['170273', '94662726', '91006908', '170272', '170271', '95567626', '93000498']) {
      expect(P[id].flavan3ols_mg, id).toBeCloseTo((108.6 + 53.49) / 2, 1);
      expect(P[id].borrowed, id).toBe(true);
    }
  });
  it('leaves blanched almond flour and quinoa unknown', () => {
    expect(P['91006087']).toBeUndefined();
    expect(P['81001167']).toBeUndefined();
  });
});
