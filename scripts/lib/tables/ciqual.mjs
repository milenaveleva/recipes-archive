/**
 * Reader for the ANSES Ciqual 2025 XML release (scripts/data-raw/tables/ciqual/: alim, alim_grp,
 * compo, const and sources files; UTF-8 with a byte-order mark, CRLF line ends, decimal commas,
 * XML-escaped "<"). Returns every Ciqual food as a TableFood (scripts/lib/tables/contract.mjs).
 *
 * Values: "traces" → 0; "-" / blank → unknown; "< x" (below the quantification limit) → unknown.
 * An unknown field is omitted.
 *
 * Definitions, aligned with USDA's:
 *   - energy: Ciqual's Regulation (EU) 1169/2011 kJ and kcal (constituents 327/328,
 *     energyBasis "table"); a food published without both gets them from its components with
 *     `euEnergy` (energyBasis "EU-1169"), reading "< x" core components as 0 for that sum only;
 *   - carbs_g: Ciqual's available carbohydrate (31000, sugars + starch + polyols, by weight)
 *     + dietary fibre (34100) when fibre is known;
 *   - vitA_ug: µg RAE = retinol (51200) + β-carotene (51330) / 12, when both are known (Ciqual
 *     publishes no other provitamin-A carotenoid; its 51104 "retinol equivalent" is the older
 *     RE basis and is not read);
 *   - vitE_mg: α-tocopherol (71010), else Ciqual's vitamin E (53100), which Ciqual publishes
 *     only for foods without a 71010 value;
 *   - sodium_mg: sodium (10110), else salt (10004) / 2.5 × 1000;
 *   - ala_g: FA 18:3 c9,c12,c15 n-3 (41833); EPA 42053, DHA 42263; fatty-acid classes and
 *     C4:0–C12:0 are per 100 g food as published. Ciqual publishes no trans fatty acids;
 *   - fructose_g (32210), glucose_g (32250), lactose_g (32410) as published, by weight. Ciqual
 *     publishes no single polyols (only total polyols, 34000), fructans or raffinose-family
 *     sugars.
 *
 * Provenance (`quality`) comes per value from its source citation and confidence code
 * (code_confiance A–D, A most reliable): a source naming another food composition table or
 * database (USDA, Souci-Fachmann-Kraut, McCance and Widdowson, the Danish, Italian and other
 * national tables) → "borrowed"; a Ciqual recipe or composition calculation → "calculated";
 * label, industry or retailer data → "estimated"; otherwise code A or B → "analytical" and C
 * or D → "estimated". Ciqual's generic "adjusted/calculated/imputed" source (protein as
 * N × Jones factor, available carbohydrate from its parts) goes by its confidence code, which
 * grades the inputs. A derived field takes the worst quality of its inputs; energy computed
 * here is "calculated".
 *
 * kind: "dish" for group 01 (starters and dishes), "food" otherwise. category: the review map
 * scripts/national/ciqual.json (`groups` by "grp/ssgrp", `foods` overrides by alim_code), with
 * the groups it leaves without a USDA category filled below. fdcId = 82 000 000 + alim_code.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { euEnergy } from '../eu-energy.mjs';
import { SOURCES } from './contract.mjs';
import { meatCategory, worstQuality, round6 } from './shared.mjs';

const REVIEW = fileURLToPath(new URL('../../national/ciqual.json', import.meta.url));
const STAMP = '2025_11_03';

// const_code → TableFood field, units as published (g, mg, µg per 100 g).
const FIELD = {
  327: 'energyKj', 328: 'energyKcal', 400: 'water_g', 25000: 'protein_g', 40000: 'fat_g',
  40302: 'satFat_g', 40303: 'monoFat_g', 40304: 'polyFat_g', 42053: 'epa_g', 42263: 'dha_g', 41833: 'ala_g',
  40400: 'fa4_0_g', 40600: 'fa6_0_g', 40800: 'fa8_0_g', 41000: 'fa10_0_g', 41200: 'fa12_0_g',
  75100: 'cholesterol_mg', 34100: 'fiber_g', 32000: 'sugar_g', 34000: 'polyol_g',
  10110: 'sodium_mg', 10190: 'potassium_mg', 10200: 'calcium_mg', 10120: 'magnesium_mg', 10260: 'iron_mg',
  55100: 'vitC_mg', 71010: 'vitE_mg', 32210: 'fructose_g', 32250: 'glucose_g', 32410: 'lactose_g',
};
const C = { GLUCIDES: 31000, FIBRE: 34100, RETINOL: 51200, BETA_CAROTENE: 51330, VIT_E: 53100, SALT: 10004, ALCOHOL: 60000, ORGANIC_ACIDS: 65000 };
const CORE = [400, 25000, 40000, C.GLUCIDES, C.FIBRE, 34000, C.ALCOHOL, C.ORGANIC_ACIDS];

// USDA categories for the review groups that carry none.
const FILL = {
  '01/0101': 'Meals, Entrees, and Side Dishes', '01/0103': 'Meals, Entrees, and Side Dishes',
  '01/0104': 'Meals, Entrees, and Side Dishes', '01/0105': 'Fast Foods', '01/0106': 'Baked Products',
  '04/0403': 'Sausages and Luncheon Meats',
  '11/1101': 'Baby Foods', '11/1102': 'Baby Foods', '11/1103': 'Baby Foods', '11/1104': 'Baby Foods',
};
// Sub-groups new in the 2025 release, not in the review map.
const NEW_GROUPS = { '03/0304': 'Cereal Grains and Pasta', '10/1010': 'Soups, Sauces, and Gravies' };
const MEAT_GROUPS = new Set(['04/0401', '04/0402', '04/0404']);

const TABLE_SOURCE = /USDA|Department of Agriculture|Souci|McCance|Paul AA|Composition of Foods|Food Composition|Nutrient Database|Nutrient Data|Banca Dati|Danish Food|Fineli|NEVO|Frida|Livsmedel|Matvaretabell|BEDCA|Bundeslebensmittelschl|Nährwert|Tables? de composition|Table de composition|Tabla|Composition Tables?|Food Tables?|Nutrition Tables|composition des aliments|FoodData/i;
const CALC_SOURCE = /calcul|recette/i;
// Ciqual's generic per-value derivation (protein from nitrogen, carbohydrate from its parts,
// adjustments); its confidence code carries the provenance of the inputs.
const GENERIC_SOURCE = /^Valeur ajustée\/calculée\/imputée Ciqual$/;
const LABEL_SOURCE = /Oqali|industri|étiquet|etiquet|label|fabricant|groupe Casino|Distribution|fournisseur|syndicat|professionnel/i;

const entities = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const readXml = (root, name) => readFileSync(`${root}${name}_${STAMP}.xml`, 'utf8').replace(/^﻿/, '');

/** The records of one element type → [{ tag: decoded trimmed text }]; self-closing (missing) tags are absent. */
function records(xml, element) {
  const out = [];
  for (const m of xml.matchAll(new RegExp(`<${element}>([\\s\\S]*?)</${element}>`, 'g'))) {
    const rec = {};
    for (const f of m[1].matchAll(/<(\w+)>([^<]*)<\/\1>/g)) rec[f[1]] = entities(f[2]).trim();
    out.push(rec);
  }
  return out;
}

/** A `teneur` → { x: number | null, lt: below the quantification limit }. */
function parseValue(s) {
  const t = String(s ?? '').trim();
  if (t === '' || t === '-') return { x: null, lt: false };
  if (/^traces$/i.test(t)) return { x: 0, lt: false };
  if (t.startsWith('<')) return { x: null, lt: true };
  const n = Number(t.replace(',', '.'));
  return { x: Number.isFinite(n) ? n : null, lt: false };
}

/** Provenance of one value from its source citation and confidence code (see the header). */
function valueQuality(citation, code) {
  if (citation && TABLE_SOURCE.test(citation)) return 'borrowed';
  if (citation && CALC_SOURCE.test(citation) && !GENERIC_SOURCE.test(citation)) return 'calculated';
  if (citation && LABEL_SOURCE.test(citation)) return 'estimated';
  if (code === 'A' || code === 'B') return 'analytical';
  return 'estimated';
}

export async function readTable({ root }) {
  const { band, source } = SOURCES.ciqual;
  const review = JSON.parse(readFileSync(REVIEW, 'utf8'));
  const citations = new Map(records(readXml(root, 'sources'), 'SOURCES').map((s) => [s.source_code, s.ref_citation]));
  const groupNames = new Map();
  for (const g of records(readXml(root, 'alim_grp'), 'ALIM_GRP')) {
    const parts = [g.alim_grp_nom_eng, g.alim_ssgrp_nom_eng, g.alim_ssssgrp_nom_eng].filter((x) => x && x !== '-');
    groupNames.set(`${g.alim_grp_code}/${g.alim_ssgrp_code}/${g.alim_ssssgrp_code}`, parts.join(' / '));
    groupNames.set(`${g.alim_grp_code}/${g.alim_ssgrp_code}`, groupNames.get(`${g.alim_grp_code}/${g.alim_ssgrp_code}`) ?? parts.slice(0, 2).join(' / '));
  }

  // alim_code → Map<const_code, { x, lt, q }>
  const values = new Map();
  for (const c of records(readXml(root, 'compo'), 'COMPO')) {
    const { x, lt } = parseValue(c.teneur);
    if (x == null && !lt) continue;
    const id = Number(c.alim_code);
    const m = values.get(id) ?? values.set(id, new Map()).get(id);
    m.set(Number(c.const_code), { x, lt, q: valueQuality(citations.get(c.source_code), c.code_confiance) });
  }

  const out = [];
  for (const a of records(readXml(root, 'alim'), 'ALIM')) {
    const code = Number(a.alim_code);
    const v = values.get(code) ?? new Map();
    const get = (k) => v.get(k)?.x ?? null;
    const q = (k) => (v.get(k)?.x != null ? v.get(k).q : undefined);
    const per100g = {};
    const quality = {};
    const set = (field, x, qual) => {
      if (x == null) return;
      per100g[field] = round6(x);
      if (qual) quality[field] = qual;
    };
    for (const [k, field] of Object.entries(FIELD)) set(field, get(Number(k)), q(Number(k)));
    if (per100g.vitE_mg == null) set('vitE_mg', get(C.VIT_E), q(C.VIT_E));
    if (per100g.sodium_mg == null && get(C.SALT) != null) set('sodium_mg', (get(C.SALT) / 2.5) * 1000, q(C.SALT));
    const glu = get(C.GLUCIDES);
    if (glu != null) set('carbs_g', glu + (per100g.fiber_g ?? 0), worstQuality(q(C.GLUCIDES), q(C.FIBRE)));
    if (get(C.RETINOL) != null && get(C.BETA_CAROTENE) != null) {
      set('vitA_ug', get(C.RETINOL) + get(C.BETA_CAROTENE) / 12, worstQuality(q(C.RETINOL), q(C.BETA_CAROTENE)));
    }

    let energyBasis = 'table';
    if (per100g.energyKcal == null && per100g.energyKj == null) {
      const core = (k) => get(k) ?? (v.get(k)?.lt || !CORE.includes(k) ? 0 : null);
      const e = euEnergy({
        protein_g: core(25000), fat_g: core(40000), availableCarb_g: core(C.GLUCIDES), fiber_g: core(C.FIBRE) ?? 0,
        polyol_g: core(34000) ?? 0, alcohol_g: core(C.ALCOHOL) ?? 0, organicAcids_g: core(C.ORGANIC_ACIDS) ?? 0, polyolsIncluded: true,
      });
      if (e) {
        energyBasis = 'EU-1169';
        set('energyKcal', e.energyKcal, 'calculated');
        set('energyKj', e.energyKj, 'calculated');
      }
    }

    const key = `${a.alim_grp_code}/${a.alim_ssgrp_code}`;
    const nameEn = (a.alim_nom_eng ?? '').replace(/\s*->\s*ARCHIVE\s*$/, '').trim();
    const g = review.groups[key];
    let category = review.foods[code]?.category ?? g?.category ?? FILL[key] ?? NEW_GROUPS[key] ?? null;
    if (!category && MEAT_GROUPS.has(key)) category = meatCategory(nameEn);
    out.push({
      source,
      code: String(code),
      fdcId: band + code,
      name: nameEn || null,
      nameNative: a.alim_nom_fr || null,
      group: groupNames.get(`${key}/${a.alim_ssssgrp_code}`) || groupNames.get(key) || key,
      category,
      kind: a.alim_grp_code === '01' ? 'dish' : 'food',
      per100g,
      quality,
      energyBasis,
      portions: [],
    });
  }
  out.sort((x, y) => x.fdcId - y.fdcId);
  return out;
}
