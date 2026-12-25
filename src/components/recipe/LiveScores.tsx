/**
 * The recipe page's scores, as two islands on one store: `part="dials"` is the row of seven
 * equal dials under the photo, and `part="facts"` the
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

// Dial order on the page: blood sugar, nutrition quality, inflammation & processing, digestion.
const ORDER: ScoreDialData['key'][] = ['gi', 'gl', 'nutri', 'balance', 'inflam', 'processing', 'fodmap'];

export default function LiveScores({ nutrition, course, part }: Props) {
  const s = useLab();
  const live = (s.nutrition ?? null) as Nutrition | null;
  const dials = buildScoreDials(live ?? nutrition, course);

  if (part === 'facts') return <NutritionFacts nutrition={live ?? nutrition} />;

  // One row of seven equal dials, evenly spaced.
  const ordered = ORDER.flatMap((k) => dials.filter((d) => d.key === k));
  const last = ordered.length - 1;
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
      {ordered.map((d, i) => (
        <ScoreDial key={d.key} dial={d} caption={false} align={i === 0 ? 'left' : i === last ? 'right' : 'center'} />
      ))}
    </div>
  );
}
