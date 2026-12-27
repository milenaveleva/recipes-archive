import { describe, expect, it } from 'vitest';
import foods from './usda-foods.json';
import fills from './nutrient-gap-fills.json';
import estimates from '../../scripts/nutrient-gap-estimates.json';
import transZeros from '../../scripts/trans-fat-zeros.json';

// Data contract for the bundled food table and its gap fills (scripts/fill-nutrient-gaps.mjs):
// every value is a finite non-negative number, every non-original value carries
// provenance from an allowed method, and nothing is imputed from a similar food except the
// reviewed estimates (scripts/nutrient-gap-estimates.json), each from the relative its entry names.
// Values a merged food takes from its twins in other tables are its own (scripts/merge-tables.mjs),
// not gap fills.

type Food = { fdcId: number; description: string; n: Record<string, number>; gapFill?: Record<string, string> };
const FOODS = foods as Food[];
const FILLS = fills as unknown as Record<string, Record<string, [number, string]>>;

const PANEL = [
  'energyKcal', 'energyKj', 'water_g', 'protein_g', 'fat_g', 'satFat_g', 'monoFat_g', 'polyFat_g',
  'transFat_g', 'cholesterol_mg', 'carbs_g', 'fiber_g', 'sugar_g', 'polyol_g', 'alcohol_g',
  'caffeine_mg', 'sodium_mg', 'potassium_mg', 'calcium_mg', 'iron_mg', 'magnesium_mg',
  'phosphorus_mg', 'zinc_mg', 'copper_mg', 'manganese_mg', 'selenium_ug', 'vitA_ug', 'vitC_mg',
  'vitD_ug', 'vitE_mg', 'vitK_ug', 'thiamin_mg', 'riboflavin_mg', 'niacin_mg', 'vitB6_mg',
  'folate_ug', 'vitB12_ug', 'pantothenicAcid_mg', 'choline_mg',
];
type Estimate = { fields?: string[]; source?: string; code?: string | number; zero?: string[]; ref?: string; values?: Record<string, number>; upperBound?: string[] };
const ESTIMATES = estimates as unknown as Record<string, Estimate | Estimate[]>;
/** An estimate is allowed only from a relative (or a reviewed zero) that the food's own entry names, for a field it covers. */
const isReviewedEstimate = (id: string | number, k: string, prov: string) =>
  ([] as Estimate[]).concat(ESTIMATES[String(id)] ?? []).some((e) =>
    e.zero
      ? e.zero.includes(k) && prov === 'ZERO:reviewed'
      : e.values
      ? k in e.values && prov === `ESTIMATED:literature:${e.ref}`
      : e.upperBound
      ? e.upperBound.includes(k) && prov === 'ESTIMATED:upper-bound:available-carbohydrate'
      : (!e.fields || e.fields.includes(k)) && new RegExp(`^ESTIMATED:(fat-scaled|solids-scaled|energy-scaled|as-is):${e.source}:${e.code}$`).test(prov));
const PROVENANCE = /^(ANALYSED:USDA-FDC:\d+#[\d.+]+|CALCULATED:(kcal×4\.184|kJ÷4\.184)|ZERO:(?!reviewed$)[a-z-]+|BORROWED:(USDA-SR|USDA-FOUNDATION|FR-CIQUAL|JP-MEXT|DK-FRIDA|UK-COFID|AU-AFCD|CH-SWISS):[\w-]+)$/;

describe('usda-foods.json nutrient data', () => {
  it('stores every nutrient as a finite, non-negative number', () => {
    const bad = FOODS.flatMap((f) =>
      Object.entries(f.n).filter(([, v]) => !Number.isFinite(v) || v < 0).map(([k, v]) => `${f.fdcId} ${k}=${v}`));
    expect(bad).toEqual([]);
  });

  it('keeps fibre inside total carbohydrate and plausible against it', () => {
    // carbs_g is total carbohydrate including fibre (EU 1169/2011 basis), so fibre never exceeds it.
    const over = FOODS.filter((f) => f.n.fiber_g != null && f.n.carbs_g != null && f.n.fiber_g > f.n.carbs_g + 0.01);
    expect(over.map((f) => `${f.fdcId} ${f.description}: fibre ${f.n.fiber_g} > carbs ${f.n.carbs_g}`)).toEqual([]);
    // A raw starchy tuber's carbohydrate is mostly starch: classic (AOAC 985.29/991.43) fibre is
    // under a third of it; a higher share is the AOAC 2011.25 value, which counts the raw
    // tuber's resistant starch (scripts/lib/fdc.mjs skips it for raw tubers).
    const tuber = /^(potato(e?s)?|sweet potato(es)?|cassava|yams?|taro)\b(?!.*\b(flour|starch|dried|leaves|shoots|stems?|vine|chips|flakes?|powder|canned)\b)/i;
    const raw = FOODS.filter((f) => tuber.test(f.description) && /\braw\b/i.test(f.description) && (f.n.carbs_g ?? 0) > 5);
    expect(raw.length).toBeGreaterThan(10);
    expect(raw.filter((f) => (f.n.fiber_g ?? 0) > f.n.carbs_g / 3).map((f) => `${f.fdcId} ${f.description}: fibre ${f.n.fiber_g} of carbs ${f.n.carbs_g}`)).toEqual([]);
  });

  it('gives the gold potato a classic fibre value, not the AOAC 2011.25 one', () => {
    const gold = FOODS.find((f) => f.fdcId === 2346403)!;
    expect(gold.n.fiber_g).toBeGreaterThan(1);
    expect(gold.n.fiber_g).toBeLessThan(3);
  });

  it('tags every AOAC 2011.25 fibre value with its method', () => {
    const tagged = (FOODS as (Food & { fiberMethod?: string })[]).filter((f) => f.fiberMethod);
    expect(tagged.every((f) => f.fiberMethod === 'AOAC 2011.25')).toBe(true);
    expect(tagged.every((f) => !/\braw\b/i.test(f.description) || !/^(potato|sweet potato|cassava|yam|taro)/i.test(f.description))).toBe(true);
  });

  it('puts every food on the EU 1169/2011 energy factors', () => {
    // protein 4, available carbohydrate 4, fat 9, fibre 2, polyols 2.4, alcohol 7, organic acids 3 kcal/g; carbs_g holds the fibre and polyols, never the organic acids.
    const off = FOODS.filter((f) => f.n.protein_g != null && f.n.fat_g != null && f.n.carbs_g != null).filter((f) => {
      const n = f.n;
      const fibre = n.fiber_g ?? 0;
      const polyol = n.polyol_g ?? 0;
      const eu = 4 * n.protein_g + 4 * Math.max(0, n.carbs_g - fibre - polyol) + 9 * n.fat_g + 2 * fibre + 2.4 * polyol + 7 * (n.alcohol_g ?? 0) + 3 * (n.organicAcids_g ?? 0);
      return Math.abs(n.energyKcal - eu) > 0.5 + 0.002 * eu;
    });
    expect(off.map((f) => `${f.fdcId} ${f.description}: ${f.n.energyKcal} kcal`)).toEqual([]);
  });

  it('keeps one record for a food the tables publish under several names', () => {
    // Folded twins (scripts/lib/tables/merge-overrides.json): rolled oats, tahini, button mushroom, olive oil.
    const ids = new Set(FOODS.map((f) => f.fdcId));
    for (const gone of [86000480, 81005042, 89011087, 84009076, 88107668, 171413]) expect(ids.has(gone), String(gone)).toBe(false);
    for (const home of [84006143, 169410, 169251, 84006177]) expect(ids.has(home), String(home)).toBe(true);
  });

  it('carries no food whose name says salt was added (the recipes use unsalted foods only)', () => {
    const SALTED = /\bsalted\b|\bwith (?:added )?salt\b|\bwith (?:[\w-]+ )+(?:and|&) salt\b|\bsalt added\b|\badded salt\b|\bw\/ salt\b|, salt$|\bsalt[- ](?:pickled|pressed)\b|\bpickled in salt (?:and \w+ )?brine\b|\bkippered\b/i;
    const SALT_FREE = /\b(?:unsalted|desalted|without (?:added )?salt|w\/o salt|no salt|no added (?:\w+ (?:or|and|&) )*salt|low[- ](?:salt|sodium))\b/i;
    const salted = FOODS.filter((f) => SALTED.test(f.description) && !SALT_FREE.test(f.description)).map((f) => `${f.fdcId} ${f.description}`);
    expect(salted).toEqual([]);
    // The salt-pickled, salt-brined and kippered records are gone; smoked fish, gravlax, olives in
    // brine, salt itself and merely salty foods stay.
    const ids = new Set(FOODS.map((f) => f.fdcId));
    for (const gone of [81006029, 81006040, 81006041, 81006053, 81006066, 81006074, 81006091, 81006107, 81006138, 81006146, 81006195, 81006230, 81006235, 81006242, 81006255, 81006273, 81007020, 81007022, 167646, 167647, 168024, 173668, 91000487, 91000490, 81004048]) {
      expect(ids.has(gone), String(gone)).toBe(false);
    }
    expect(FOODS.some((f) => /\bsmoked\b/i.test(f.description) && /\b(?:salmon|trout)\b/i.test(f.description))).toBe(true);
    for (const keep of ['Salt, black (kala namak)', 'Fish, salmon, chinook, smoked', 'Olive, green, pickled in brine', 'Cod, salted, dried, desalted, raw', 'Butter, plain, no added salt', 'Bulgur, soaked in water, no added fat or salt']) {
      expect(SALTED.test(keep) && !SALT_FREE.test(keep), keep).toBe(false);
    }
  });

  it('records allowed provenance for every gap-filled value, and none is imputed', () => {
    const bad: string[] = [];
    for (const f of FOODS) {
      for (const [k, prov] of Object.entries(f.gapFill ?? {})) {
        if (f.n[k] == null) bad.push(`${f.fdcId} ${k}: provenance without a value`);
        if ((!PROVENANCE.test(prov) && !isReviewedEstimate(f.fdcId, k, prov)) || /IMPUTED/i.test(prov)) bad.push(`${f.fdcId} ${k}: ${prov}`);
        const src = FILLS[f.fdcId]?.[k];
        if (!src || src[0] !== f.n[k] || src[1] !== prov) bad.push(`${f.fdcId} ${k}: not from nutrient-gap-fills.json`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('zeroes trans fat only in the reviewed plant foods made without refined fat', () => {
    const listed = Object.entries(transZeros).filter(([id]) => id !== '_doc');
    const byId = new Map(FOODS.map((f) => [f.fdcId, f]));
    for (const [id, name] of listed) {
      const f = byId.get(Number(id));
      expect(f?.description, id).toBe(name);
      expect(f!.n.transFat_g, name).toBe(0);
      expect(name).not.toMatch(/\b(oil roasted|in oil|deep-fried|soy "?cream|pastry|biscuits?|margarine|sauce|cheese|butter, (chunk|smooth))\b/i);
    }
    for (const f of FOODS) if (f.gapFill?.transFat_g === 'ZERO:unrefined-plant') expect(Object.hasOwn(transZeros, String(f.fdcId)), f.description).toBe(true);
    expect(byId.get(82011214)!.n.transFat_g).toBeUndefined(); // soy cream: made with refined oil
  });

  it('assumes no vitamin B12 zero for chanterelles, which hold some (Watanabe 2012)', () => {
    for (const f of FOODS.filter((x) => /chanterelle|black trumpet/i.test(x.description))) expect(f.gapFill?.vitB12_ug, f.description).not.toBe('ZERO:plant-food');
  });

  it('keeps the fills file free of imputed values', () => {
    const imputed = Object.entries(FILLS).flatMap(([id, byField]) =>
      Object.entries(byField).filter(([k, [, prov]]) => !PROVENANCE.test(prov) && !isReviewedEstimate(id, k, prov)).map(([k, [, prov]]) => `${id} ${k}: ${prov}`));
    expect(imputed).toEqual([]);
  });

  it('reports the remaining missing values per field (informational)', () => {
    const missing = Object.fromEntries(PANEL.map((k) => [k, FOODS.filter((f) => f.n[k] == null).length]));
    const open = Object.fromEntries(Object.entries(missing).filter(([, c]) => c > 0));
    console.info(`[usda-foods] ${FOODS.length} foods; still missing per field:`, open);
    expect(FOODS.length).toBeGreaterThan(0);
  });
});
