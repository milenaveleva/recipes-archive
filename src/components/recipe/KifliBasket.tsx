/**
 * "Add to kifli basket" for one recipe. Reads the servings and switched-off lines from the
 * shared lab store, matches each line to the owner's kifli favourites (`src/lib/kifliBasket.ts`),
 * reads pack sizes, and shows the plan — what goes in, which lines have no favourite or only a
 * sold-out one — before anything is added. Talks to kifli's official MCP server
 * (`src/lib/kifliMcp.ts`); where this page can't sign in to kifli, it shows the Claude Code
 * command that fills the basket instead.
 */
import { useEffect, useState } from 'react';
import { useLab } from './labStore';
import { planBasket, withPacks, type BasketLine, type BasketPlan, type KifliTerms } from '../../lib/kifliBasket';
import { addToCart, canConnect, connect, disconnect, getFavourites, getPackLabels, isConnected } from '../../lib/kifliMcp';

interface Props {
  slug: string;
  servings: number;
  lines: BasketLine[];
  terms: Record<string, KifliTerms>;
}

type Phase =
  | { kind: 'idle' }
  | { kind: 'busy'; label: string }
  | { kind: 'review'; plan: BasketPlan }
  | { kind: 'done'; added: number; plan: BasketPlan }
  | { kind: 'error'; message: string };

const fmt = (g: number | null) =>
  g == null ? '' : g >= 1000 ? `${(g / 1000).toFixed(g % 1000 ? 1 : 0)} kg` : g < 1 ? '<1 g' : `${Math.round(g)} g`;

function Warnings({ plan }: { plan: BasketPlan }) {
  if (!plan.missing.length && !plan.soldOut.length) return null;
  return (
    <div className="mt-2 rounded-md border border-band-bad/40 bg-band-bad/10 p-2 font-ui text-xs text-ink">
      {plan.missing.length > 0 && (
        <p>
          <strong>No favourite found:</strong> {plan.missing.join(', ')}
        </p>
      )}
      {plan.soldOut.length > 0 && (
        <p className={plan.missing.length ? 'mt-1' : ''}>
          <strong>Favourite sold out:</strong> {plan.soldOut.map((s) => `${s.line} (${s.productName})`).join(', ')}
        </p>
      )}
    </div>
  );
}

export default function KifliBasket({ slug, servings, lines, terms }: Props) {
  const s = useLab();
  const [local, setLocal] = useState(false);
  const [connected, setConnected] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  useEffect(() => {
    setLocal(canConnect());
    setConnected(isConnected());
  }, []);

  const current = s.ready ? s.servings : servings;
  const factor = current / servings;

  async function plan() {
    try {
      setPhase({ kind: 'busy', label: 'Reading your kifli favourites…' });
      const favourites = await getFavourites();
      const draft = planBasket(lines, factor, favourites, terms, s.off);
      setPhase({ kind: 'busy', label: 'Checking pack sizes…' });
      const labels = await getPackLabels(draft.items.map((i) => i.productId));
      setPhase({ kind: 'review', plan: withPacks(draft, labels) });
    } catch (e) {
      setConnected(isConnected());
      setPhase({ kind: 'error', message: (e as Error).message });
    }
  }

  async function add(p: BasketPlan) {
    try {
      setPhase({ kind: 'busy', label: 'Adding to your kifli basket…' });
      await addToCart(p.items.map((i) => ({ productId: i.productId, quantity: i.quantity })));
      setPhase({ kind: 'done', added: p.items.length, plan: p });
    } catch (e) {
      setConnected(isConnected());
      setPhase({ kind: 'error', message: (e as Error).message });
    }
  }

  const btn =
    'rounded-full border border-line bg-card px-3 py-1 font-ui text-xs font-semibold text-ink transition-colors hover:border-spice hover:text-spice disabled:opacity-40';

  if (!local) {
    return (
      <details className="mt-5 font-ui text-xs text-ink-soft">
        <summary className="cursor-pointer select-none font-semibold text-ink">Add to kifli basket</summary>
        <p className="mt-2 leading-snug">
          kifli sign-in works only from the site running on your own computer (<code>npm run dev</code>). Or ask Claude Code:
        </p>
        <code className="mt-1 block select-all rounded bg-card px-2 py-1 text-ink">
          /kifli-basket {slug} {current}
        </code>
      </details>
    );
  }

  return (
    <div className="mt-5 font-ui text-xs">
      <div className="flex flex-wrap items-center gap-2">
        {!connected ? (
          <button type="button" className={btn} onClick={() => connect(location.pathname)}>
            Connect kifli
          </button>
        ) : (
          <>
            <button type="button" className={btn} disabled={phase.kind === 'busy'} onClick={plan}>
              Add to kifli basket ({current} {current === 1 ? 'serving' : 'servings'})
            </button>
            <button
              type="button"
              className="text-ink-faint underline decoration-line-strong underline-offset-2 hover:text-spice"
              onClick={() => {
                disconnect();
                setConnected(false);
                setPhase({ kind: 'idle' });
              }}
            >
              Disconnect
            </button>
          </>
        )}
      </div>

      {phase.kind === 'busy' && <p className="mt-2 text-ink-soft">{phase.label}</p>}
      {phase.kind === 'error' && <p className="mt-2 text-band-bad">{phase.message}</p>}

      {phase.kind === 'review' && (
        <div className="mt-3 rounded-md border border-line bg-card p-3">
          {phase.plan.items.length ? (
            <ul className="flex flex-col gap-1 text-ink">
              {phase.plan.items.map((it) => (
                <li key={it.productId}>
                  <strong className="tabular-nums">{it.quantity} ×</strong> {it.productName}
                  <span className="text-ink-faint">
                    {' '}
                    — {it.lines.join(', ')}
                    {it.needGrams != null && ` · needs ${fmt(it.needGrams)}`}
                    {it.packGrams != null && ` · pack ${fmt(it.packGrams)}`}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-ink-soft">None of the ingredients matched a favourite in stock.</p>
          )}
          <Warnings plan={phase.plan} />
          <div className="mt-3 flex gap-2">
            {phase.plan.items.length > 0 && (
              <button type="button" className={btn} onClick={() => add(phase.plan)}>
                Add {phase.plan.items.length} {phase.plan.items.length === 1 ? 'product' : 'products'}
              </button>
            )}
            <button type="button" className="text-ink-faint underline underline-offset-2 hover:text-spice" onClick={() => setPhase({ kind: 'idle' })}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {phase.kind === 'done' && (
        <div className="mt-2">
          <p className="text-ink">
            Added {phase.added} {phase.added === 1 ? 'product' : 'products'} to your{' '}
            <a href="https://www.kifli.hu/" target="_blank" rel="noopener" className="underline underline-offset-2 hover:text-spice">
              kifli basket
            </a>
            .
          </p>
          <Warnings plan={phase.plan} />
        </div>
      )}
    </div>
  );
}
