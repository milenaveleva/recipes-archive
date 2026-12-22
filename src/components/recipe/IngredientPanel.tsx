/**
 * The recipe page's ingredient list as a live panel: a servings stepper that scales every
 * amount, a switch on each line that takes it out of the scores, and under each line its
 * share of every score dial (recipeLab.ts). Server-rendered with the recipe's own amounts;
 * the switches and shares come alive on hydration. The score rail (LiveScores) reads the
 * same store, so switching a line off moves the dials.
 */
import { useEffect } from 'react';
import { formatIngredientAmount, showRawFallback, displayItemNote, type IngredientAmountSource } from '../../lib/recipe';
import { DIAL_KEYS, DIAL_SHORT, scaleAmount, type DialKey, type LabData } from '../../lib/recipeLab';
import { initLab, resetLab, setServings, toggleLine, useLab } from './labStore';

export interface PanelIngredient extends IngredientAmountSource {
  item: string;
  group?: string | null;
  /** Thumbnail (src + credit line), resolved at build time. */
  pic?: { src: string; credit: string } | null;
}

interface Props {
  ingredients: PanelIngredient[];
  servings: number;
  /** Scoring inputs; absent for a recipe without scores (the stepper still works). */
  lab?: LabData | null;
}

const DIAL_NAME: Record<DialKey, string> = {
  gi: 'glycemic index',
  gl: 'glycemic load',
  nutri: 'Nutrition Score',
  balance: 'nutrient balance',
  inflam: 'inflammation',
  processing: 'processing',
  fodmap: 'FODMAP',
};

function ShareChips({ shares, line }: { shares: Record<DialKey, (number | null)[]>; line: number }) {
  const chips = DIAL_KEYS.map((k) => ({ k, v: shares[k][line] })).filter((c): c is { k: DialKey; v: number } => c.v != null && Math.abs(c.v) >= 1);
  if (!chips.length) return null;
  return (
    <span className="mt-1 flex flex-wrap gap-1" aria-label="Share of each score">
      {chips.map(({ k, v }) => (
        <span
          key={k}
          title={
            v > 0
              ? `${v}% of what raises the ${DIAL_NAME[k]} dial comes from this ingredient`
              : `Takes back ${-v}% of what raises the ${DIAL_NAME[k]} dial`
          }
          className={`rounded-full px-1.5 py-px font-ui text-[0.62rem] font-semibold tabular-nums leading-tight ${
            v > 0 ? (v >= 25 ? 'bg-band-bad/15 text-band-bad' : 'bg-band-mid/20 text-ink-soft') : 'bg-band-good/15 text-band-good'
          }`}
        >
          {DIAL_SHORT[k]} {v > 0 ? `+${v}` : `−${-v}`}%
        </span>
      ))}
    </span>
  );
}

export default function IngredientPanel({ ingredients, servings, lab }: Props) {
  useEffect(() => initLab(lab ?? null, servings), [lab, servings]);
  const s = useLab();
  const current = s.ready ? s.servings : servings;
  const factor = current / servings;
  const anyOff = s.off.some(Boolean);
  const changed = anyOff || current !== servings;
  const canToggle = s.ready && !!lab;

  const groups: { name: string | null; items: { ing: PanelIngredient; i: number }[] }[] = [];
  ingredients.forEach((ing, i) => {
    const g = ing.group ?? null;
    let bucket = groups.find((x) => x.name === g);
    if (!bucket) groups.push((bucket = { name: g, items: [] }));
    bucket.items.push({ ing, i });
  });

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="inline-flex items-center rounded-full border border-line bg-card" role="group" aria-label="Servings">
          <button
            type="button"
            onClick={() => setServings(current - 1)}
            disabled={!s.ready || current <= 1}
            aria-label="Fewer servings"
            className="h-8 w-8 rounded-full font-ui text-lg leading-none text-ink-soft transition-colors hover:text-spice disabled:opacity-40"
          >
            −
          </button>
          <span className="min-w-[6.5rem] text-center font-ui text-sm font-semibold tabular-nums text-ink" aria-live="polite">
            {current} {current === 1 ? 'serving' : 'servings'}
          </span>
          <button
            type="button"
            onClick={() => setServings(current + 1)}
            disabled={!s.ready || current >= 99}
            aria-label="More servings"
            className="h-8 w-8 rounded-full font-ui text-lg leading-none text-ink-soft transition-colors hover:text-spice disabled:opacity-40"
          >
            +
          </button>
        </div>
        {changed && (
          <button type="button" onClick={resetLab} className="font-ui text-xs text-ink-soft underline decoration-line-strong underline-offset-2 hover:text-spice">
            Reset
          </button>
        )}
      </div>
      {canToggle && (
        <p className="mb-3 font-ui text-[0.66rem] leading-snug text-ink-faint">
          Each line shows its share of the score dials: + raises a dial (worse), − lowers it. Switch a line off to see the
          scores without it.
        </p>
      )}

      <div className="flex flex-col gap-6">
        {groups.map((group, gi) => (
          <div key={gi}>
            {group.name && <h3 className="eyebrow mb-3 !text-ink-soft">{group.name}</h3>}
            <ul className="flex flex-col">
              {group.items.map(({ ing, i }) => {
                const shown = scaleAmount(ing, factor);
                const amt = formatIngredientAmount(shown);
                const name = displayItemNote(ing.item, ing.note);
                const off = !!s.off[i];
                return (
                  <li key={i} className="flex items-center gap-3 border-b border-line/70 py-2 last:border-0">
                    {canToggle && (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={!off}
                        aria-label={`Count ${ing.item} in the scores`}
                        onClick={() => toggleLine(i)}
                        className={`relative h-4 w-7 shrink-0 rounded-full transition-colors ${off ? 'bg-line' : 'bg-spice'}`}
                      >
                        <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-paper transition-all ${off ? 'left-0.5' : 'left-3.5'}`} />
                      </button>
                    )}
                    {ing.pic ? (
                      <img
                        src={ing.pic.src}
                        alt=""
                        width={40}
                        height={40}
                        loading="lazy"
                        decoding="async"
                        title={ing.pic.credit}
                        className={`h-10 w-10 shrink-0 rounded-full bg-line/40 object-cover ring-1 ring-line ${off ? 'opacity-40 grayscale' : ''}`}
                      />
                    ) : (
                      <span aria-hidden="true" className="h-10 w-10 shrink-0 rounded-full bg-line/40 ring-1 ring-line" />
                    )}
                    <span className={`min-w-[4.5rem] shrink-0 font-ui text-sm font-semibold tabular-nums text-spice ${off ? 'opacity-40' : ''}`}>
                      {amt ?? ''}
                    </span>
                    <span className={`min-w-0 font-body text-ink ${off ? 'text-ink-faint line-through decoration-line-strong' : ''}`}>
                      {name.item}
                      {name.note && <span className="text-ink-faint"> · {name.note}</span>}
                      {showRawFallback(shown, amt) && <span className="text-ink-faint"> {ing.raw}</span>}
                      {!off && s.shares && <ShareChips shares={s.shares} line={i} />}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
