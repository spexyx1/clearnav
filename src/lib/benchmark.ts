import { supabase } from './supabase';
import type { FundMonth, Period } from './portfolioReturns';

export interface BenchmarkSeries { ticker: string; currency: string; name: string; closes: Record<string, number> }

export type BenchmarkState =
  | { status: 'off' }
  | { status: 'loading'; ticker: string }
  | { status: 'error'; ticker: string; message: string }
  | { status: 'ready'; series: BenchmarkSeries };

export interface BenchmarkMonth { month: string; fund: number | null; bench: number | null }

export interface PeriodComparison { bench: number | null; benchAnnualised: number | null; excess: number | null; excessAnnualised: number | null; reason: string | null }

export interface RelativeStats { beta: number | null; correlation: number | null; months: number; beatMonths: number; trackingError: number | null }

const MIN_PAIRS = 12;
const compound = (rets: number[]) => rets.reduce((acc, r) => acc * (1 + r), 1) - 1;
const years = (from: string, to: string) => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 / 365;

export function benchmarkDates(months: FundMonth[]): string[] {
  return [...new Set(months.flatMap((m) => [m.start, m.date]))].sort();
}

export async function loadBenchmark(ticker: string, dates: string[], full = false): Promise<BenchmarkSeries> {
  const { data, error } = await supabase.functions.invoke('market-prices', { body: { benchmark: ticker, dates, full } });
  if (error) throw new Error('The benchmark could not be looked up. Try again shortly.');
  const b = data?.benchmark;
  if (!b || typeof b.closes !== 'object' || b.closes === null) throw new Error(typeof data?.error === 'string' ? data.error : 'No prices were found for this benchmark.');
  const closes: Record<string, number> = {};
  for (const [d, v] of Object.entries(b.closes as Record<string, unknown>)) if (typeof v === 'number' && Number.isFinite(v) && v > 0) closes[d] = v;
  return { ticker: String(b.ticker), currency: String(b.currency || ''), name: String(b.name || ''), closes };
}

export function benchmarkMonths(months: FundMonth[], series: BenchmarkSeries): BenchmarkMonth[] {
  return months.map((m) => {
    const a = series.closes[m.start];
    const b = series.closes[m.date];
    return { month: m.month, fund: m.ret, bench: a && b ? b / a - 1 : null };
  });
}

export function comparePeriod(p: Period, rows: BenchmarkMonth[]): PeriodComparison {
  const empty = { bench: null, benchAnnualised: null, excess: null, excessAnnualised: null };
  if (!p.months.length) return { ...empty, reason: 'No months in this period.' };
  if (p.key === 'T12M' && p.months.length < 12) return { ...empty, reason: 'Needs 12 months.' };
  const set = new Set(p.months.map((m) => m.month));
  const mine = rows.filter((r) => set.has(r.month));
  const gaps = mine.filter((r) => r.bench == null);
  if (gaps.length) return { ...empty, reason: `No benchmark price for ${gaps.map((g) => g.month).join(', ')}.` };
  const bench = compound(mine.map((r) => r.bench as number));
  const yrs = years(p.from, p.to);
  const benchAnnualised = yrs >= 1 ? (1 + bench) ** (1 / yrs) - 1 : null;
  return {
    bench, benchAnnualised,
    excess: p.twr == null ? null : p.twr - bench,
    excessAnnualised: p.twrAnnualised != null && benchAnnualised != null ? p.twrAnnualised - benchAnnualised : null,
    reason: null,
  };
}

export function relativeStats(rows: BenchmarkMonth[]): RelativeStats {
  const pairs = rows.filter((r) => r.fund != null && r.bench != null) as Array<{ month: string; fund: number; bench: number }>;
  const n = pairs.length;
  const beatMonths = pairs.filter((p) => p.fund > p.bench).length;
  if (n < MIN_PAIRS) return { beta: null, correlation: null, months: n, beatMonths, trackingError: null };
  const mf = pairs.reduce((s, p) => s + p.fund, 0) / n;
  const mb = pairs.reduce((s, p) => s + p.bench, 0) / n;
  let cov = 0, vf = 0, vb = 0;
  for (const p of pairs) { cov += (p.fund - mf) * (p.bench - mb); vf += (p.fund - mf) ** 2; vb += (p.bench - mb) ** 2; }
  const diffs = pairs.map((p) => p.fund - p.bench);
  const md = diffs.reduce((s, d) => s + d, 0) / n;
  const te = Math.sqrt(diffs.reduce((s, d) => s + (d - md) ** 2, 0) / (n - 1)) * Math.sqrt(12);
  return {
    beta: vb > 0 ? cov / vb : null,
    correlation: vb > 0 && vf > 0 ? cov / Math.sqrt(vf * vb) : null,
    months: n, beatMonths, trackingError: te,
  };
}

export function growthOf100(rows: BenchmarkMonth[]) {
  const pts: Array<{ month: string; fund: number; bench: number }> = [];
  let f = 100, b = 100;
  for (const r of rows) {
    if (r.fund == null || r.bench == null) continue;
    if (!pts.length) pts.push({ month: '', fund: 100, bench: 100 });
    f *= 1 + r.fund;
    b *= 1 + r.bench;
    pts.push({ month: r.month, fund: f, bench: b });
  }
  return pts;
}
