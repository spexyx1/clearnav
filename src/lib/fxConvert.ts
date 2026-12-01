import { loadBenchmark } from './benchmark';
import { dietz, type CostKey, type FundMonth } from './portfolioReturns';
import type { Balance } from './exposure';
import type { FundHolding } from './analytics';

export type Rate = (date: string) => number;

export interface FxRates { from: string; to: string; rate: Rate; latestDate: string; latest: number }

export type FxState =
  | { status: 'same' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; fx: FxRates };

const r2 = (v: number) => Math.round(v * 100) / 100;

export async function loadFxRates(from: string, to: string, firstDate: string): Promise<FxRates> {
  const series = await loadBenchmark(`${from}${to}=X`, [firstDate], true).catch(() => {
    throw new Error(`Daily ${from} to ${to} exchange rates could not be looked up. Try again shortly.`);
  });
  const days = Object.keys(series.closes).sort();
  if (!days.length || days[0] > firstDate) throw new Error(`No ${from} to ${to} exchange rates were found back to ${firstDate}.`);
  const values = days.map((d) => series.closes[d]);
  const rate: Rate = (date) => {
    let lo = 0, hi = days.length - 1;
    if (date < days[0]) return values[0];
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (days[mid] <= date) lo = mid; else hi = mid - 1;
    }
    return values[lo];
  };
  return { from, to, rate, latestDate: days[days.length - 1], latest: values[values.length - 1] };
}

/** Balances at their own dates, flows at their dates; income and costs at month-end. Gains are the residual, so they include currency movement. */
export function convertMonths(months: FundMonth[], rate: Rate): FundMonth[] {
  const out = months.map((m) => {
    const end = rate(m.date);
    const flows = m.flows.map((f) => ({ date: f.date, amount: f.amount * rate(f.date) }));
    const costs = Object.fromEntries(Object.entries(m.costs).map(([k, v]) => [k, r2(v * end)])) as Record<CostKey, number>;
    const c: FundMonth = {
      ...m,
      opening: m.opening * rate(m.start),
      closing: m.closing * end,
      flows,
      moneyIn: flows.filter((f) => f.amount >= 0).reduce((s, f) => s + f.amount, 0),
      moneyOut: flows.filter((f) => f.amount < 0).reduce((s, f) => s + f.amount, 0),
      dividends: m.dividends * end,
      interest: m.interest * end,
      costs,
      totalCosts: r2(Object.values(costs).reduce((s, v) => s + v, 0)),
      unexplained: m.unexplained * end,
    };
    c.gain = r2(c.closing - c.opening - c.moneyIn - c.moneyOut - c.dividends - c.interest + c.totalCosts);
    c.ret = dietz(c);
    return c;
  });
  out.forEach((m, i) => { m.continuityGap = i > 0 ? r2(m.opening - out[i - 1].closing) : 0; });
  return out;
}

export function convertHoldings(holdings: FundHolding[], rate: Rate): FundHolding[] {
  return holdings.map((h) => {
    const k = rate(h.asOf);
    return { ...h, marketValue: h.marketValue * k, fxRate: h.fxRate * k };
  });
}

export function convertBalance(b: Balance | null, rate: Rate): Balance | null {
  if (!b) return null;
  const k = rate(b.asOf);
  return { ...b, nav: b.nav * k, cash: b.cash * k, holdingsValue: b.holdingsValue * k, other: b.other * k, redemptionsPayable: b.redemptionsPayable * k, chargesPayable: b.chargesPayable * k };
}
