/**
 * Energy of a food from its own components with the Regulation (EU) 1169/2011 Annex XIV
 * conversion factors (kcal/g, kJ/g): protein 4/17, available carbohydrate other than
 * polyols 4/17, fat 9/37, dietary fibre 2/8, polyols 2.4/10, alcohol 7/29, organic acids
 * 3/13. It is the energy basis of Ciqual, the Swiss, Danish and UK labelling conventions,
 * and the one shared basis every European table in the combined food database can be put
 * on, so a national record whose table publishes no usable energy reads on the same scale
 * as one that does.
 *
 * `availableCarb_g` is the weight of sugars + starch (+ polyols where the table counts them
 * in it; pass `polyolsIncluded: true` and the polyols are scored at their own factor).
 * Protein, fat and available carbohydrate are required; an unmeasured fibre, polyol,
 * alcohol or organic-acid value contributes nothing. Returns null when a required
 * component is missing.
 */
export function euEnergy({
  protein_g, fat_g, availableCarb_g, fiber_g = 0, polyol_g = 0, alcohol_g = 0, organicAcids_g = 0,
  polyolsIncluded = false,
}) {
  if (protein_g == null || fat_g == null || availableCarb_g == null) return null;
  const polyol = polyol_g ?? 0;
  const carb = polyolsIncluded ? Math.max(0, availableCarb_g - polyol) : availableCarb_g;
  const parts = [
    [protein_g, 4, 17], [carb, 4, 17], [fat_g, 9, 37], [fiber_g ?? 0, 2, 8],
    [polyol, 2.4, 10], [alcohol_g ?? 0, 7, 29], [organicAcids_g ?? 0, 3, 13],
  ];
  const sum = (i) => Math.round(parts.reduce((s, p) => s + p[0] * p[i], 0) * 10) / 10;
  return { energyKcal: sum(1), energyKj: sum(2) };
}
