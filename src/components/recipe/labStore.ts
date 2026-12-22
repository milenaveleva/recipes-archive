/**
 * Shared state of the recipe page's two live islands — the ingredient panel and the score
 * rail — which hydrate separately but import this one module, so they read one store.
 * Holds the chosen servings, which lines are switched off, the live scores and each line's
 * dial shares. Scoring runs on the main thread in short chunks (recipeLab.ts `shapley`
 * yields between them), and a newer toggle cancels a running attribution.
 */
import { useSyncExternalStore } from 'react';
import { createLab, liveNutrition, shapley, sharesOf, MAX_PLAYERS, type DialKey, type Lab, type LabData } from '../../lib/recipeLab';

export interface LabState {
  ready: boolean;
  baseServings: number;
  servings: number;
  /** Per line: switched off by the reader. */
  off: boolean[];
  /** Live display block (stored shape) once any line is off; null = show the stored block. */
  nutrition: ReturnType<typeof liveNutrition> | null;
  /** Each line's share of each dial, once computed for the current set of lines. */
  shares: Record<DialKey, (number | null)[]> | null;
}

let state: LabState = { ready: false, baseServings: 1, servings: 1, off: [], nutrition: null, shares: null };
let lab: Lab | null = null;
let run = 0;
const listeners = new Set<() => void>();

function set(patch: Partial<LabState>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useLab(): LabState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

/** Bind the store to one recipe (idempotent: the first call wins). */
export function initLab(data: LabData | null, servings: number) {
  if (state.ready) return;
  lab = data ? createLab(data) : null;
  set({ ready: true, baseServings: servings, servings, off: new Array(lab?.base.length ?? 0).fill(false) });
  recompute();
}

export function setServings(n: number) {
  set({ servings: Math.max(1, Math.min(99, Math.round(n))) });
}

export function toggleLine(i: number) {
  const off = state.off.slice();
  off[i] = !off[i];
  set({ off });
  recompute();
}

export function resetLab() {
  set({ servings: state.baseServings, off: state.off.map(() => false) });
  recompute();
}

/** Re-score the dish with the lines that are on, then attribute it in the background. */
function recompute() {
  const token = ++run;
  if (!lab) return;
  const on = state.off.map((o) => !o);
  const full = lab.score(on);
  set({ nutrition: state.off.some(Boolean) ? liveNutrition(full) : null, shares: null });

  const players = lab.scoring.map((s, i) => (s && on[i] ? i : -1)).filter((i) => i >= 0);
  if (players.length > MAX_PLAYERS) return;
  const gen = shapley(lab, players);
  const step = () => {
    if (token !== run) return;
    const until = performance.now() + 12;
    for (;;) {
      const r = gen.next();
      if (r.done) {
        set({ shares: sharesOf(r.value, players, on.length, full.scores) });
        return;
      }
      if (performance.now() > until) break;
    }
    setTimeout(step, 0);
  };
  setTimeout(step, 0);
}
