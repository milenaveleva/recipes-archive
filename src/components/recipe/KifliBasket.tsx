/**
 * "Add to kifli basket" for one recipe, shown only to the owner signed in with GitHub. Reads the servings and switched-off lines from the
 * shared lab store, matches each line to the owner's kifli favourites (`src/lib/kifliBasket.ts`),
 * reads pack sizes, and shows the plan — what goes in, which lines have no favourite or only a
 * sold-out one — before anything is added. Talks to kifli's official MCP server
 * (`src/lib/kifliMcp.ts`). kifli's login accepts only loopback redirects, so off localhost the
 * button opens Claude (claude.ai/new?q=, kifli's supported assistant, with the kifli connector)
 * with the same scaled request prefilled (`claudeBasketPrompt`), plus the Claude Code command.
 */
import { useEffect, useState } from 'react';
import { useLab } from './labStore';
import { claudeBasketPrompt, planBasket, withPacks, type BasketLine, type BasketPlan, type KifliTerms } from '../../lib/kifliBasket';
import { onSession } from '../add/auth';
import { RECIPE_REPO } from '../../core/github';
import { addToCart, canConnect, connect, disconnect, getFavourites, getPackLabels, isConnected } from '../../lib/kifliMcp';

interface Props {
  slug: string;
  title: string;
  servings: number;
  lines: BasketLine[];
  terms: Record<string, KifliTerms>;
}

/**
 * Whether a GitHub token belongs to the archive's owner, asked of GitHub itself (the stored login
 * is display-only and editable). Cached per token for the page's lifetime.
 */
const ownerChecks = new Map<string, Promise<boolean>>();
function isOwnerToken(token: string): Promise<boolean> {
  let p = ownerChecks.get(token);
  if (!p) {
    p = fetch('https://api.github.com/user', { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((u) => typeof u?.login === 'string' && u.login.toLowerCase() === RECIPE_REPO.owner.toLowerCase())
      .catch(() => false);
    ownerChecks.set(token, p);
  }
  return p;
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

export default function KifliBasket({ slug, title, servings, lines, terms }: Props) {
  const s = useLab();
  const [local, setLocal] = useState(false);
  const [connected, setConnected] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  // Hidden unless signed in to GitHub as the owner.
  const [owner, setOwner] = useState(false);
  useEffect(() => {
    // Only the latest session's answer counts: a slow check for a token that was signed out
    // (or replaced) meanwhile is dropped.
    let latest: string | null = null;
    const off = onSession((session) => {
      latest = session?.accessToken ?? null;
      setOwner(false);
      const token = latest;
      if (token) isOwnerToken(token).then((ok) => token === latest && setOwner(ok));
    });
    return () => {
      latest = null;
      off();
    };
  }, []);
  useEffect(() => {
    setLocal(canConnect());
    setConnected(isConnected());
  }, []);

  const current = s.ready ? s.servings : servings;
  const factor = current / servings;

  if (!owner) return null;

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

  const claudeUrl = () => `https://claude.ai/new?q=${encodeURIComponent(claudeBasketPrompt(title, current, lines, factor, terms, s.off))}`;
  const servingsText = `${current} ${current === 1 ? 'serving' : 'servings'}`;
  // Local: kifli sign-in works here, so the button plans and fills the basket in place.
  const label = !local
    ? `Add to kifli basket with Claude (${servingsText})`
    : connected
      ? `Add to kifli basket (${servingsText})`
      : 'Connect kifli';
  const onFab = () => {
    if (!local) window.open(claudeUrl(), '_blank', 'noopener');
    else if (!connected) connect(location.pathname);
    else if (phase.kind !== 'busy') plan();
  };
  const panelOpen = local && phase.kind !== 'idle';

  // Same shape as the page's Edit / Delete floating buttons (Fab.astro), in green so it stands apart.
  return (
    <div className="relative">
      <button
        type="button"
        aria-label={label}
        onClick={onFab}
        className="group relative flex h-14 w-14 items-center justify-center rounded-full bg-band-good text-paper no-underline shadow-xl shadow-band-good/25 ring-1 ring-band-good/20 transition-[transform,background-color] duration-200 hover:scale-110 active:scale-95 hover:bg-card hover:text-ink active:bg-card active:text-ink focus-visible:bg-card focus-visible:text-ink"
      >
        <span className="pointer-events-none absolute right-full mr-3 hidden whitespace-nowrap rounded-full bg-ink px-3 py-1.5 font-ui text-xs text-paper opacity-0 shadow-md transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100 sm:block">
          {label}
        </span>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 10h14l-1.5 9.5a1 1 0 0 1-1 .5h-9a1 1 0 0 1-1-.5z" />
          <path d="M9 10l3-6 3 6" />
          <line x1="10" y1="14" x2="10" y2="17" />
          <line x1="14" y1="14" x2="14" y2="17" />
        </svg>
      </button>

      {panelOpen && (
        <div className="absolute bottom-0 right-full mr-3 w-80 max-w-[80vw] rounded-xl border border-line bg-card p-3 font-ui text-xs text-ink shadow-2xl">
          {phase.kind === 'busy' && <p className="text-ink-soft">{phase.label}</p>}
          {phase.kind === 'error' && <p className="text-band-bad">{phase.message}</p>}
          {phase.kind === 'review' && (
            <>
              {phase.plan.items.length ? (
                <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto">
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
              <div className="mt-3 flex items-center gap-2">
                {phase.plan.items.length > 0 && (
                  <button type="button" className={btn} onClick={() => add(phase.plan)}>
                    Add {phase.plan.items.length} {phase.plan.items.length === 1 ? 'product' : 'products'}
                  </button>
                )}
                <button type="button" className="text-ink-faint underline underline-offset-2 hover:text-spice" onClick={() => setPhase({ kind: 'idle' })}>
                  Cancel
                </button>
              </div>
            </>
          )}
          {phase.kind === 'done' && (
            <>
              <p>
                Added {phase.added} {phase.added === 1 ? 'product' : 'products'} to your{' '}
                <a href="https://www.kifli.hu/" target="_blank" rel="noopener" className="underline underline-offset-2 hover:text-spice">
                  kifli basket
                </a>
                .
              </p>
              <Warnings plan={phase.plan} />
            </>
          )}
          {phase.kind !== 'busy' && (
            <div className="mt-3 flex justify-between gap-2 text-ink-faint">
              <button
                type="button"
                className="underline underline-offset-2 hover:text-spice"
                onClick={() => {
                  disconnect();
                  setConnected(false);
                  setPhase({ kind: 'idle' });
                }}
              >
                Disconnect kifli
              </button>
              {phase.kind !== 'review' && (
                <button type="button" className="underline underline-offset-2 hover:text-spice" onClick={() => setPhase({ kind: 'idle' })}>
                  Close
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
