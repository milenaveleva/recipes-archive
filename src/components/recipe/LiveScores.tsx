/**
 * The recipe page's scores, as two islands on one store: `part="dials"` is the horizontal panel
 * of the seven dials in their four families, and
 * `part="facts"` the per-serving nutrition panel. Server-rendered from the stored nutrition block; once the reader switches
 * an ingredient off (IngredientPanel), it shows the live block from the shared store instead,
 * with each moved dial noting its stored value.
 */
import { buildScoreDials, type ScoreDial as ScoreDialData } from '../../lib/recipe';
import ScoreDial from '../add/ScoreDial';
import NutritionFacts, { type NutritionFactsBlock } from './NutritionFacts';
import { useLab } from './labStore';

type Nutrition = Parameters<typeof buildScoreDials>[0] & NutritionFactsBlock;

interface Props {
  nutrition: Nutrition;
  course?: string | null;
  part: 'dials' | 'facts';
}

// The seven dials read as four families, so the wall scans by group.
const GROUPS: { label: string; keys: ScoreDialData['key'][] }[] = [
  { label: 'Blood Sugar', keys: ['gi', 'gl'] },
  { label: 'Nutrition Quality', keys: ['nutri', 'balance'] },
  { label: 'Inflammation & Processing', keys: ['inflam', 'processing'] },
  { label: 'Digestion', keys: ['fodmap'] },
];

export default function LiveScores({ nutrition, course, part }: Props) {
  const s = useLab();
  const live = (s.nutrition ?? null) as Nutrition | null;
  const stored = buildScoreDials(nutrition, course);
  const dials = live
    ? buildScoreDials(live, course).map((d, i) =>
        d.value !== stored[i].value ? { ...d, caption: `${d.caption ? `${d.caption} · ` : ''}was ${stored[i].value}` } : d,
      )
    : stored;

  if (part === 'facts') return <NutritionFacts nutrition={live ?? nutrition} />;

  const last = dials.length - 1;
  let n = -1;
  return (
    <div className="rounded-2xl border border-line bg-card/60 p-4">
      <div className="flex flex-wrap gap-x-6 gap-y-4">
        {GROUPS.map((g, gi) => (
          <section key={g.label} className={gi > 0 ? 'sm:border-l sm:border-line sm:pl-6' : ''}>
            <h3 className="mb-1.5 font-ui text-[0.58rem] font-semibold uppercase tracking-[0.16em] text-ink-faint">{g.label}</h3>
            <div className="flex gap-3">
              {dials
                .filter((d) => g.keys.includes(d.key))
                .map((d) => {
                  n += 1;
                  return (
                    <div key={d.key} className="w-28">
                      <ScoreDial dial={d} align={n === 0 ? 'left' : n === last ? 'right' : 'center'} />
                    </div>
                  );
                })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
