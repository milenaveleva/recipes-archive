/**
 * The recipe page's score rail: the seven dials in their four families plus the per-serving
 * nutrition panel. Server-rendered from the stored nutrition block; once the reader switches
 * an ingredient off (IngredientPanel), it shows the live block from the shared store instead,
 * with each moved dial noting its stored value.
 */
import { buildScoreDials, type ScoreDial as ScoreDialData } from '../../lib/recipe';
import ScoreDial from '../add/ScoreDial';
import NutritionFacts, { type NutritionFactsBlock } from './NutritionFacts';
import { resetLab, useLab } from './labStore';

type Nutrition = Parameters<typeof buildScoreDials>[0] & NutritionFactsBlock;

interface Props {
  nutrition: Nutrition;
  course?: string | null;
  showScores: boolean;
  showPanel: boolean;
}

// The seven dials read as four families, so the wall scans by group.
const GROUPS: { label: string; keys: ScoreDialData['key'][] }[] = [
  { label: 'Blood Sugar', keys: ['gi', 'gl'] },
  { label: 'Nutrition Quality', keys: ['nutri', 'balance'] },
  { label: 'Inflammation & Processing', keys: ['inflam', 'processing'] },
  { label: 'Digestion', keys: ['fodmap'] },
];

export default function LiveScores({ nutrition, course, showScores, showPanel }: Props) {
  const s = useLab();
  const live = (s.nutrition ?? null) as Nutrition | null;
  const stored = buildScoreDials(nutrition, course);
  const dials = live
    ? buildScoreDials(live, course).map((d, i) =>
        d.value !== stored[i].value ? { ...d, caption: `${d.caption ? `${d.caption} · ` : ''}was ${stored[i].value}` } : d,
      )
    : stored;
  const offCount = s.off.filter(Boolean).length;

  return (
    <div className="flex flex-col gap-5">
      {showScores && (
        <div>
          <div className="flex flex-col gap-4">
            {GROUPS.map((g) => (
              <section key={g.label}>
                <h3 className="mb-1.5 font-ui text-[0.58rem] font-semibold uppercase tracking-[0.16em] text-ink-faint">{g.label}</h3>
                <div className="grid grid-cols-2 gap-3">
                  {dials
                    .filter((d) => g.keys.includes(d.key))
                    .map((d, i) => (
                      <ScoreDial key={d.key} dial={d} align={i === 0 ? 'left' : 'right'} />
                    ))}
                </div>
              </section>
            ))}
          </div>
          <p className="mt-3 font-ui text-[0.64rem] leading-snug text-ink-faint">Estimates for comparison — not medical or dietary advice.</p>
          {/* Under the dials, and its space is always kept, so switching a line on or off never
              shifts the layout. */}
          <div
            aria-hidden={!live}
            className={`mt-3 rounded-lg border border-spice/40 bg-spice/10 px-3 py-2 font-ui text-xs text-ink ${live ? '' : 'invisible'}`}
          >
            Scores without {Math.max(offCount, 1)} switched-off {offCount > 1 ? 'ingredients' : 'ingredient'}.{' '}
            <button type="button" onClick={resetLab} tabIndex={live ? 0 : -1} className="underline decoration-line-strong underline-offset-2 hover:text-spice">
              Reset
            </button>
          </div>
        </div>
      )}
      {showPanel && <NutritionFacts nutrition={live ?? nutrition} />}
    </div>
  );
}
