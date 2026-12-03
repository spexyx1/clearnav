import { isOption } from './fundValuation';
import type { FundHolding } from './analytics';
import type { Balance } from './exposure';
import type { OptionTotals } from './optionExposure';

export type Ratio = { value: number; breach: boolean } | { value: null; reason: string };

export interface MarginView {
  loan: number;
  aum: number;
  nlv: number;
  toAum: Ratio;
  toNlv: Ratio;
}

export interface Scenario {
  fall: number;
  view: MarginView;
  unmeasuredOptions: number;
}

const EPS = 1e-9;

function ratio(loan: number, denom: number, limitPct: number, label: string, incomplete: string | null): Ratio {
  if (incomplete) return { value: null, reason: incomplete };
  if (!Number.isFinite(denom) || denom <= 0.01) return { value: null, reason: `${label} is zero or below, so this ratio cannot be measured.` };
  const value = loan / denom;
  return { value, breach: value * 100 > limitPct + EPS };
}

function viewOf(loan: number, aum: number, nlv: number, limitPct: number, incomplete: string | null): MarginView {
  return {
    loan, aum, nlv,
    toAum: ratio(loan, aum, limitPct, 'Assets under management', incomplete),
    toNlv: ratio(loan, nlv, limitPct, 'Net liquidation value', incomplete),
  };
}

function incompleteReason(b: Balance) {
  return b.classesMissing > 0 ? `${b.classesMissing} class account${b.classesMissing === 1 ? ' has' : 's have'} no statement for the latest month, so the borrowing position is incomplete.` : null;
}

export function marginNow(b: Balance, holdings: FundHolding[], limitPct: number): MarginView {
  const loan = Math.max(0, -b.cash);
  const longAssets = holdings.reduce((s, h) => s + Math.max(0, h.marketValue), 0);
  return viewOf(loan, longAssets + Math.max(0, b.cash), b.nav, limitPct, incompleteReason(b));
}

export function scenario(b: Balance, holdings: FundHolding[], options: OptionTotals | null, limitPct: number, fall: number): Scenario {
  const deltas = new Map((options?.lines ?? []).map((l) => [l.symbol, l.deltaExposure]));
  let change = 0;
  let longAssets = 0;
  let unmeasuredOptions = 0;
  for (const h of holdings) {
    let after: number;
    if (isOption(h.assetCategory, h.symbol)) {
      const d = deltas.get(h.symbol);
      if (d == null) { unmeasuredOptions += 1; after = h.marketValue; }
      else {
        const moved = h.marketValue - d * fall;
        after = h.marketValue >= 0 ? Math.max(0, moved) : Math.min(0, moved);
      }
    } else after = h.marketValue * (1 - fall);
    change += after - h.marketValue;
    longAssets += Math.max(0, after);
  }
  const loan = Math.max(0, -b.cash);
  return { fall, unmeasuredOptions, view: viewOf(loan, longAssets + Math.max(0, b.cash), b.nav + change, limitPct, incompleteReason(b)) };
}

export function fallToBreach(b: Balance, holdings: FundHolding[], options: OptionTotals | null, limitPct: number): number | null {
  for (let step = 0; step <= 1000; step += 1) {
    const { view } = scenario(b, holdings, options, limitPct, step / 1000);
    const hit = [view.toAum, view.toNlv].some((r) => r.value == null ? view.nlv <= 0.01 : r.breach);
    if (hit) return step / 1000;
  }
  return null;
}
