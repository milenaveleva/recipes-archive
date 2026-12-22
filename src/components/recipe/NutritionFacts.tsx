/**
 * Per-serving nutrition panel of the recipe page: macros, the vitamins and minerals one
 * serving supplies at 10 %+ of the Daily Value, and what drives the nutrient-balance score.
 * Renders a stored nutrition block or the live one (LiveScores).
 */
import { round } from '../../lib/recipe';
import { micronutrientLabel, HIGH_SOURCE_PCT } from '../../core/micronutrients';

export interface NutritionFactsBlock {
  perServing?: {
    energyKcal?: number | null;
    protein_g?: number | null;
    carbs_g?: number | null;
    sugar_g?: number | null;
    fiber_g?: number | null;
    fat_g?: number | null;
    satFat_g?: number | null;
    sodium_mg?: number | null;
  } | null;
  micronutrients?: Record<string, number> | null;
  balance?: {
    nr?: number | null;
    lim?: number | null;
    penalties?: { satFat: number; freeSugar: number; sodium: number } | null;
    energySources?: { name: string; pct: number }[] | null;
    coverage?: number | null;
  } | null;
}

export default function NutritionFacts({ nutrition }: { nutrition: NutritionFactsBlock }) {
  const p = nutrition?.perServing;
  const rows = p
    ? [
        { label: 'Energy', value: p.energyKcal, unit: 'kcal', em: true },
        { label: 'Protein', value: p.protein_g, unit: 'g' },
        { label: 'Carbs', value: p.carbs_g, unit: 'g' },
        { label: '— of which sugars', value: p.sugar_g, unit: 'g' },
        { label: '— fiber', value: p.fiber_g, unit: 'g' },
        { label: 'Fat', value: p.fat_g, unit: 'g' },
        { label: '— saturated', value: p.satFat_g, unit: 'g' },
        { label: 'Sodium', value: p.sodium_mg, unit: 'mg' },
      ]
    : [];
  const visible = rows.filter((r) => r.value != null);
  if (!visible.length) return null;

  const micros = Object.entries(nutrition?.micronutrients ?? {}).map(([key, pct]) => ({ key, label: micronutrientLabel(key), pct }));
  const bal = nutrition?.balance;
  const shownParts = (
    bal?.penalties
      ? [
          { label: 'saturated fat', v: bal.penalties.satFat },
          { label: 'free sugars', v: bal.penalties.freeSugar },
          { label: 'sodium', v: bal.penalties.sodium },
        ]
      : []
  )
    .filter((x) => x.v >= 0.5)
    .sort((a, b) => b.v - a.v)
    .map((x) => ({ ...x, r: Math.round(x.v) }))
    .filter((x) => x.r > 0);
  const shownLim = shownParts.reduce((t, x) => t + x.r, 0);
  const showBalance = bal?.nr != null && bal?.lim != null;

  return (
    <div className="rounded-xl border border-line bg-card p-5">
      <div className="mb-3 flex items-baseline justify-between">
        <h3 className="font-display text-lg text-ink">Nutrition</h3>
        <span className="font-ui text-[0.66rem] uppercase tracking-[0.14em] text-ink-faint">per serving</span>
      </div>
      <dl className="flex flex-col">
        {visible.map((r) => (
          <div
            key={r.label}
            className={`flex items-baseline justify-between border-b border-line/60 py-1.5 last:border-0${r.label.startsWith('—') ? ' pl-3' : ''}`}
          >
            <dt className={`font-ui text-sm ${r.em ? 'font-semibold text-ink' : 'text-ink-soft'}`}>{r.label}</dt>
            <dd className={`font-ui tabular-nums ${r.em ? 'text-base font-semibold text-ink' : 'text-sm text-ink'}`}>
              {round(r.value, r.unit === 'g' ? 1 : 0)}
              <span className="text-ink-faint"> {r.unit}</span>
            </dd>
          </div>
        ))}
      </dl>
      {micros.length > 0 && (
        <div className="mt-4 border-t border-line pt-3">
          <h4 className="mb-2 font-ui text-[0.66rem] uppercase tracking-[0.14em] text-ink-faint">Vitamins &amp; minerals · % daily value</h4>
          <ul className="flex flex-wrap gap-1.5">
            {micros.map((m) => (
              <li
                key={m.key}
                className={`rounded-full border px-2.5 py-0.5 font-ui text-xs tabular-nums ${
                  m.pct >= HIGH_SOURCE_PCT ? 'border-spice/40 bg-spice/10 text-ink' : 'border-line text-ink-soft'
                }`}
              >
                {m.label} <span className="text-ink-faint">{m.pct}%</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {showBalance && (
        <div className="mt-4 border-t border-line pt-3 font-ui text-xs leading-relaxed text-ink-soft">
          <h4 className="mb-1 text-[0.66rem] uppercase tracking-[0.14em] text-ink-faint">Nutrient balance, per 100 kcal</h4>
          <p>
            +{round(bal!.nr, 0)} from nutrients to encourage
            {shownLim > 0
              ? `, −${shownLim} for ${shownParts.map((x) => `${x.label} ${x.r}`).join(', ')}`
              : ', nothing lost to nutrients to limit'}
            .
          </p>
          {bal!.energySources && bal!.energySources.length > 0 && (
            <p>Most energy from {bal!.energySources.map((e) => `${e.name} (${e.pct}%)`).join(', ')}.</p>
          )}
          {bal!.coverage != null && bal!.coverage < 0.8 && (
            <p className="text-ink-faint">
              Only {Math.round(bal!.coverage * 100)}% of the dish reports every counted nutrient, so the score may read low.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
