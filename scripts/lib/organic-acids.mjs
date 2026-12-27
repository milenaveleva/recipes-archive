/**
 * Organic acids of a bundled food (src/data/organic-acids.json, scripts/build-organic-acids.mjs)
 * and where its carbohydrate stands on them.
 *
 * A table whose carbohydrate is by difference (100 g − water − protein − fat − ash) counts the
 * food's organic acids as carbohydrate: USDA FoodData Central (Food Composition and Nutrition
 * Data, "Carbohydrate, by difference", nutrient 205), the Canadian Nutrient File (205, the same
 * definition), TACO ("Carboidrato" by difference) and the Taiwan FDA table (總碳水化合物 by
 * difference). A food led by one of those tables has its organic acids taken out of `carbs_g`,
 * so they are counted once, at their own factor. The other tables never held them:
 * Ciqual (31000, sugars + starch + polyols), Fineli (CHOAVL, sugars + starch), MEXT and Frida
 * (carbohydrate by difference less organic acids), CoFID, AFCD, BLS, the Swiss, Norwegian,
 * Swedish, Portuguese and Italian tables (sums of sugars and starch, plus fibre).
 *
 * The leading table is the one the GI pipeline reads (`carbTableOf`, scripts/lib/gi-ngc.mjs):
 * a national record's tag, the table a custom record copies, else USDA.
 */
import { carbTableOf } from './gi-ngc.mjs';

/** Tables whose carbohydrate holds the organic acids (undefined = USDA). */
export const ORGANIC_ACIDS_IN_CARBS = new Set([undefined, 'CA-CNF', 'BR-TACO', 'TW-FDA']);

/**
 * Lay a food's organic acids onto its nutrient vector `n` (in place) and take them out of a
 * by-difference carbohydrate that holds them. `f` is the record being normalised; a record
 * normalised before carries its carbohydrate as published (`carbsWithOrganicAcids_g`), which is
 * put back first (unless `carbsFreshlyFilled`: a gap-filled carbohydrate was just re-applied from
 * its fill), so re-normalising is idempotent. The carbohydrate never drops below its fibre,
 * polyols and measured sugars. Returns the published carbohydrate when organic acids were taken
 * out of it, else undefined.
 */
export function layerOrganicAcids(f, n, table, carbsFreshlyFilled = false) {
  if (!carbsFreshlyFilled && Number.isFinite(f.carbsWithOrganicAcids_g) && n.carbs_g != null) n.carbs_g = f.carbsWithOrganicAcids_g;
  delete n.organicAcids_g;
  const oa = table[f.fdcId]?.organicAcids_g;
  if (!Number.isFinite(oa)) return undefined;
  n.organicAcids_g = oa;
  if (n.carbs_g == null || !ORGANIC_ACIDS_IN_CARBS.has(carbTableOf(f))) return undefined;
  const floor = (n.fiber_g ?? 0) + (n.polyol_g ?? 0) + (n.sugar_g ?? 0);
  const take = Math.min(oa, n.carbs_g - floor);
  if (!(take > 0)) return undefined;
  const published = n.carbs_g;
  n.carbs_g = Number((published - take).toPrecision(4));
  return published;
}
