import { hasIbkrData } from './reconciliation';
import type { Charges, ClassValuation } from './fundValuation';

export type CostKey = Exclude<keyof Charges, 'manual'> | 'manualPaid';

export const COST_LABELS: Record<CostKey, string> = {
  management: 'Management fees',
  performance: 'Performance fees',
  subadvisor: 'Sub-adviser fees',
  trading: 'Brokerage and trading costs',
  other: 'Other costs',
  adjustments: 'Fee refunds and adjustments',
  manualPaid: 'Hand-entered charges paid',
};

const COST_KEYS = Object.keys(COST_LABELS) as CostKey[];

export interface Flow { date: string; amount: number }

export interface FundMonth {
  month: string;
  start: string;
  date: string;
  opening: number;
  closing: number;
  flows: Flow[];
  moneyIn: number;
  moneyOut: number;
  dividends: number;
  interest: number;
  costs: Record<CostKey, number>;
  totalCosts: number;
  gain: number;
  unexplained: number;
  continuityGap: number;
  final: boolean;
  ret: number | null;
}

export type PeriodKey = 'MTD' | 'QTD' | 'FYTD' | 'T12M' | 'ITD';

export interface Period {
  key: PeriodKey;
  label: string;
  from: string;
  to: string;
  months: FundMonth[];
  twr: number | null;
  twrAnnualised: number | null;
  mwr: number | null;
  mwrAnnualised: boolean;
  reason: string | null;
  provisional: boolean;
  bridge: Bridge | null;
}

export interface Bridge {
  opening: number;
  moneyIn: number;
  moneyOut: number;
  dividends: number;
  interest: number;
  costs: Record<CostKey, number>;
  totalCosts: number;
  gain: number;
  closing: number;
  difference: number;
  unexplained: number;
  continuityGap: number;
}

export interface RiskStats {
  volatility12m: number | null;
  maxDrawdown: number | null;
  best: FundMonth | null;
  worst: FundMonth | null;
  positiveMonths: number;
  monthsWithReturn: number;
}

export const pct = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(d)}%`);

const DAY = 86_400_000;
const r2 = (v: number) => Math.round(v * 100) / 100;
const daysBetween = (a: string, b: string) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY;

function prevMonthEnd(month: string) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
}

const isExternal = (mv: ClassValuation['months'][number]['movements'][number]) =>
  mv.label !== 'fee' && mv.label !== 'internal' && !mv.valueOnly && !mv.netted;

export function fundMonths(valuations: ClassValuation[]): FundMonth[] {
  const byMonth = new Map<string, FundMonth>();
  for (const v of valuations.filter(hasIbkrData)) {
    for (const m of v.months) {
      const cur = byMonth.get(m.month) ?? {
        month: m.month, start: prevMonthEnd(m.month), date: m.date, opening: 0, closing: 0, flows: [], moneyIn: 0, moneyOut: 0,
        dividends: 0, interest: 0, costs: Object.fromEntries(COST_KEYS.map((k) => [k, 0])) as Record<CostKey, number>,
        totalCosts: 0, gain: 0, unexplained: 0, continuityGap: 0, final: true, ret: null,
      };
      cur.opening += m.openingValue;
      cur.closing += m.accountValue;
      cur.dividends += m.dividends;
      cur.interest += m.interest;
      cur.unexplained += m.unexplained;
      cur.final = cur.final && m.final;
      if (m.date > cur.date) cur.date = m.date;
      for (const k of COST_KEYS) {
        cur.costs[k] += k === 'manualPaid' ? m.manualPaid : m.charges[k];
      }
      for (const mv of m.movements.filter(isExternal)) {
        cur.flows.push({ date: mv.date, amount: mv.amount });
        if (mv.amount >= 0) cur.moneyIn += mv.amount; else cur.moneyOut += mv.amount;
      }
      byMonth.set(m.month, cur);
    }
  }

  const months = [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
  months.forEach((m, i) => {
    for (const k of COST_KEYS) m.costs[k] = r2(m.costs[k]);
    m.totalCosts = r2(COST_KEYS.reduce((s, k) => s + m.costs[k], 0));
    const net = m.moneyIn + m.moneyOut;
    const income = m.dividends + m.interest;
    m.gain = r2(m.closing - m.opening - net - income + m.totalCosts);
    m.continuityGap = i > 0 ? r2(m.opening - months[i - 1].closing) : 0;
    m.ret = dietz(m);
  });
  return months;
}

export function dietz(m: FundMonth): number | null {
  const span = daysBetween(m.start, m.date);
  if (span <= 0) return null;
  const net = m.moneyIn + m.moneyOut;
  const weighted = m.flows.reduce((s, f) => s + f.amount * Math.min(1, Math.max(0, daysBetween(f.date, m.date) / span)), 0);
  const base = m.opening + weighted;
  if (base <= 0.01) return null;
  return (m.closing - m.opening - net) / base;
}

export function xirr(cashflows: Flow[]): number | null {
  if (cashflows.length < 2) return null;
  const t0 = cashflows[0].date;
  const pts = cashflows.map((c) => ({ t: daysBetween(t0, c.date) / 365, a: c.amount }));
  if (!pts.some((p) => p.a > 0) || !pts.some((p) => p.a < 0)) return null;
  const f = (r: number) => pts.reduce((s, p) => s + p.a / (1 + r) ** p.t, 0);
  const df = (r: number) => pts.reduce((s, p) => s - (p.t * p.a) / (1 + r) ** (p.t + 1), 0);

  let r = 0.1;
  for (let i = 0; i < 60; i++) {
    const d = df(r);
    if (!Number.isFinite(d) || d === 0) break;
    const next = r - f(r) / d;
    if (!Number.isFinite(next) || next <= -0.9999) break;
    if (Math.abs(next - r) < 1e-10) return next;
    r = next;
  }

  let lo = -0.9999, hi = 100;
  let flo = f(lo);
  if (!Number.isFinite(flo) || Math.sign(flo) === Math.sign(f(hi))) return null;
  for (let i = 0; i < 300; i++) {
    const mid = (lo + hi) / 2;
    const fm = f(mid);
    if (Math.abs(fm) < 1e-9 || hi - lo < 1e-12) return mid;
    if (Math.sign(fm) === Math.sign(flo)) { lo = mid; flo = fm; } else hi = mid;
  }
  return (lo + hi) / 2;
}

function fiscalYearEnd(month: string, startMonth: number) {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return startMonth === 1 ? y : m >= startMonth ? y + 1 : y;
}

function fiscalIndex(month: string, startMonth: number) {
  return (Number(month.slice(5, 7)) - startMonth + 12) % 12;
}

export function fiscalYearLabel(month: string, startMonth: number) {
  return `FY${fiscalYearEnd(month, startMonth)}`;
}

export function fiscalQuarterLabel(month: string, startMonth: number) {
  return `Q${Math.floor(fiscalIndex(month, startMonth) / 3) + 1} ${fiscalYearLabel(month, startMonth)}`;
}

const compound = (rets: number[]) => rets.reduce((acc, r) => acc * (1 + r), 1) - 1;

export function bridgeOf(months: FundMonth[]): Bridge {
  const sum = (fn: (m: FundMonth) => number) => r2(months.reduce((s, m) => s + fn(m), 0));
  const costs = Object.fromEntries(COST_KEYS.map((k) => [k, sum((m) => m.costs[k])])) as Record<CostKey, number>;
  const first = months[0];
  const last = months[months.length - 1];
  const b = {
    opening: r2(first.opening), moneyIn: sum((m) => m.moneyIn), moneyOut: sum((m) => m.moneyOut),
    dividends: sum((m) => m.dividends), interest: sum((m) => m.interest), costs, totalCosts: sum((m) => m.totalCosts),
    gain: sum((m) => m.gain), closing: r2(last.closing), unexplained: sum((m) => m.unexplained),
    continuityGap: r2(months.slice(1).reduce((s, m) => s + m.continuityGap, 0)), difference: 0,
  };
  b.difference = r2(b.closing - (b.opening + b.moneyIn + b.moneyOut + b.dividends + b.interest - b.totalCosts + b.gain + b.continuityGap));
  return b;
}

function buildPeriod(key: PeriodKey, label: string, months: FundMonth[], needed?: number): Period {
  const base = { key, label, months, twr: null, twrAnnualised: null, mwr: null, mwrAnnualised: false, provisional: months.some((m) => !m.final) };
  if (!months.length) return { ...base, from: '', to: '', reason: 'No months in this period yet.', bridge: null };
  const from = months[0].start;
  const to = months[months.length - 1].date;
  if (needed && months.length < needed) {
    return { ...base, from, to, reason: `Needs ${needed} months of history; ${months.length} available.`, bridge: bridgeOf(months) };
  }
  const missing = months.filter((m) => m.ret == null);
  const twr = missing.length ? null : compound(months.map((m) => m.ret as number));
  const years = daysBetween(from, to) / 365;

  const cashflows: Flow[] = [{ date: from, amount: -months[0].opening }];
  for (const m of months) for (const f of m.flows) cashflows.push({ date: f.date, amount: -f.amount });
  cashflows.push({ date: to, amount: months[months.length - 1].closing });
  const ordered = cashflows.filter((c) => Math.abs(c.amount) >= 0.005).sort((a, b) => a.date.localeCompare(b.date));
  const irr = xirr(ordered);
  const annualise = years >= 1;

  return {
    ...base, from, to,
    twr,
    twrAnnualised: twr != null && years >= 1 ? (1 + twr) ** (1 / years) - 1 : null,
    mwr: irr == null ? null : annualise ? irr : (1 + irr) ** years - 1,
    mwrAnnualised: annualise,
    reason: missing.length ? `No return could be measured for ${missing.map((m) => m.month).join(', ')} because the fund held no money at the start.` : null,
    bridge: bridgeOf(months),
  };
}

export function periodsOf(months: FundMonth[], fiscalStart: number): Period[] {
  if (!months.length) return [];
  const last = months[months.length - 1];
  const fy = fiscalYearEnd(last.month, fiscalStart);
  const q = Math.floor(fiscalIndex(last.month, fiscalStart) / 3);
  const sameFy = months.filter((m) => fiscalYearEnd(m.month, fiscalStart) === fy);
  const sameQ = sameFy.filter((m) => Math.floor(fiscalIndex(m.month, fiscalStart) / 3) === q);
  return [
    buildPeriod('MTD', 'Month to date', [last]),
    buildPeriod('QTD', `Quarter to date (${fiscalQuarterLabel(last.month, fiscalStart)})`, sameQ),
    buildPeriod('FYTD', `Financial year to date (FY${fy})`, sameFy),
    buildPeriod('T12M', 'Last 12 months', months.slice(-12), 12),
    buildPeriod('ITD', 'Since inception', months),
  ];
}

export interface GroupReturn { label: string; months: FundMonth[]; ret: number | null; complete: boolean }

export function groupReturns(months: FundMonth[], fiscalStart: number, by: 'quarter' | 'year'): GroupReturn[] {
  const groups = new Map<string, FundMonth[]>();
  for (const m of months) {
    const label = by === 'quarter' ? fiscalQuarterLabel(m.month, fiscalStart) : fiscalYearLabel(m.month, fiscalStart);
    groups.set(label, [...(groups.get(label) ?? []), m]);
  }
  return [...groups.entries()].map(([label, ms]) => ({
    label, months: ms,
    ret: ms.some((m) => m.ret == null) ? null : compound(ms.map((m) => m.ret as number)),
    complete: ms.length === (by === 'quarter' ? 3 : 12),
  }));
}

export function riskStats(months: FundMonth[]): RiskStats {
  const withRet = months.filter((m) => m.ret != null);
  const last12 = months.slice(-12);
  let volatility12m: number | null = null;
  if (last12.length === 12 && last12.every((m) => m.ret != null)) {
    const rets = last12.map((m) => m.ret as number);
    const mean = rets.reduce((s, r) => s + r, 0) / rets.length;
    volatility12m = Math.sqrt(rets.reduce((s, r) => s + (r - mean) ** 2, 0) / (rets.length - 1)) * Math.sqrt(12);
  }
  let index = 1, peak = 1, dd = 0;
  for (const m of withRet) {
    index *= 1 + (m.ret as number);
    peak = Math.max(peak, index);
    dd = Math.min(dd, index / peak - 1);
  }
  return {
    volatility12m,
    maxDrawdown: withRet.length ? dd : null,
    best: withRet.length ? withRet.reduce((a, b) => ((b.ret as number) > (a.ret as number) ? b : a)) : null,
    worst: withRet.length ? withRet.reduce((a, b) => ((b.ret as number) < (a.ret as number) ? b : a)) : null,
    positiveMonths: withRet.filter((m) => (m.ret as number) > 0).length,
    monthsWithReturn: withRet.length,
  };
}
