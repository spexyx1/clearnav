import type { FundMonth } from './portfolioReturns';

export const MIN_MONTHS = 12;
const Z95 = 1.6448536;

export type Metric = { value: number; note?: string } | { value: null; reason: string };

export interface RiskMetrics {
  months: number;
  from: string | null;
  to: string | null;
  provisional: boolean;
  meanMonthly: Metric;
  volatility: Metric;
  downsideDeviation: Metric;
  sharpe: Metric;
  sortino: Metric;
  maxDrawdown: Metric;
  varHistorical: Metric;
  varParametric: Metric;
  expectedShortfall: Metric;
}

const none = (reason: string): Metric => ({ value: null, reason });

/** Contiguous run of most recent months that all have a return; a gap breaks the series. */
function series(months: FundMonth[], window: number | null) {
  const out: FundMonth[] = [];
  for (let i = months.length - 1; i >= 0 && (window == null || out.length < window); i--) {
    if (months[i].ret == null || !Number.isFinite(months[i].ret)) break;
    out.unshift(months[i]);
  }
  return out;
}

function quantile(sorted: number[], q: number) {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function riskMetrics(months: FundMonth[], riskFreePct: number, window: number | null): RiskMetrics {
  const run = series(months, window);
  const r = run.map((m) => m.ret as number);
  const n = r.length;
  const base = { months: n, from: run[0]?.month ?? null, to: run[n - 1]?.month ?? null, provisional: run.some((m) => !m.final) };
  const short = `Needs at least ${MIN_MONTHS} months of returns in a row; there ${n === 1 ? 'is' : 'are'} ${n}.`;
  if (n < MIN_MONTHS) {
    return { ...base, meanMonthly: none(short), volatility: none(short), downsideDeviation: none(short), sharpe: none(short), sortino: none(short), maxDrawdown: none(short), varHistorical: none(short), varParametric: none(short), expectedShortfall: none(short) };
  }

  const rfM = (1 + riskFreePct / 100) ** (1 / 12) - 1;
  const mean = r.reduce((s, x) => s + x, 0) / n;
  const sd = Math.sqrt(r.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1));
  const excess = r.map((x) => x - rfM);
  const meanEx = excess.reduce((s, x) => s + x, 0) / n;
  const dd = Math.sqrt(excess.reduce((s, x) => s + Math.min(0, x) ** 2, 0) / n);

  let index = 1, peak = 1, worst = 0;
  for (const x of r) { index *= 1 + x; peak = Math.max(peak, index); worst = Math.min(worst, index / peak - 1); }

  const sorted = [...r].sort((a, b) => a - b);
  const cut = quantile(sorted, 0.05);
  const tail = sorted.filter((x) => x <= cut);

  return {
    ...base,
    meanMonthly: { value: mean },
    volatility: { value: sd * Math.sqrt(12) },
    downsideDeviation: { value: dd * Math.sqrt(12) },
    sharpe: sd > 0 ? { value: (meanEx * 12) / (sd * Math.sqrt(12)) } : none('Returns did not vary, so the ratio cannot be worked out.'),
    sortino: dd > 0 ? { value: (meanEx * 12) / (dd * Math.sqrt(12)) } : none('No month fell below the cash rate, so there is no downside to measure.'),
    maxDrawdown: { value: worst },
    varHistorical: { value: Math.max(0, -cut), note: n < 60 ? `Based on only ${n} months, so the 1-in-20 month is estimated between observed months.` : undefined },
    varParametric: { value: Math.max(0, -(mean - Z95 * sd)), note: 'Assumes returns follow a normal bell curve; real losses are often larger.' },
    expectedShortfall: { value: Math.max(0, -(tail.reduce((s, x) => s + x, 0) / tail.length)) },
  };
}
