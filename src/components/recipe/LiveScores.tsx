/**
 * The recipe page's scores, as two islands on one store: `part="dials"` is the row of seven
 * equal dials under the photo, their four family names above them, and `part="facts"` the
 * per-serving nutrition panel. Server-rendered from the stored nutrition block; once the reader
 * switches an ingredient off (IngredientPanel), both show the live block from the shared store.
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
  const dials = buildScoreDials(live ?? nutrition, course);

  if (part === 'facts') return <NutritionFacts nutrition={live ?? nutrition} />;

  // One row of seven equal dials, evenly spaced; the family names span their dials above them.
  const groups = GROUPS.map((g) => ({ label: g.label, dials: dials.filter((d) => g.keys.includes(d.key)) })).filter(
    (g) => g.dials.length > 0,
  );
  const ordered = groups.flatMap((g) => g.dials);
  const last = ordered.length - 1;
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
      {groups.map((g) => (
        <h3
          key={g.label}
          className="hidden font-ui text-[0.58rem] font-semibold uppercase tracking-[0.16em] text-ink-faint lg:block"
          style={{ gridColumn: `span ${g.dials.length}` }}
        >
          {g.label}
        </h3>
      ))}
      {ordered.map((d, i) => (
        <ScoreDial key={d.key} dial={d} caption={false} align={i === 0 ? 'left' : i === last ? 'right' : 'center'} />
      ))}
    </div>
  );
}
