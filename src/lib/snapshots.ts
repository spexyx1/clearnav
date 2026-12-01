import { supabase } from './supabase';
import { periodsOf, type FundMonth, type PeriodKey } from './portfolioReturns';
import { exposureOf, type Balance, type Exposure } from './exposure';
import type { FundHolding } from './analytics';

export interface SnapMonth { month: string; opening: number; closing: number; moneyIn: number; moneyOut: number; income: number; costs: number; gain: number; ret: number | null; final: boolean }
export interface SnapPeriod { key: PeriodKey; label: string; twr: number | null; twrAnnualised: number | null; mwr: number | null }
export interface Figures {
  version: 1; months: SnapMonth[]; periods: SnapPeriod[]; balance: Balance | null; exposure: Exposure;
  holdings: Array<{ symbol: string; quantity: number; marketValue: number }>; checks: { released: number; notices: number };
}
export interface Snapshot { id: string; as_of_month: string; currency: string; figures: Figures; note: string | null; created_by: string; created_at: string }
export interface Change { label: string; then: string; now: string }

const r2 = (v: number) => Math.round(v * 100) / 100;

export function buildFigures(months: FundMonth[], fiscalStart: number, balance: Balance | null, holdings: FundHolding[], checks: Figures['checks']): Figures {
  return {
    version: 1,
    months: months.map((m) => ({
      month: m.month, opening: r2(m.opening), closing: r2(m.closing), moneyIn: r2(m.moneyIn), moneyOut: r2(m.moneyOut),
      income: r2(m.dividends + m.interest), costs: r2(m.totalCosts), gain: r2(m.gain), ret: m.ret, final: m.final,
    })),
    periods: periodsOf(months, fiscalStart).map((p) => ({ key: p.key, label: p.label, twr: p.twr, twrAnnualised: p.twrAnnualised, mwr: p.mwr })),
    balance, exposure: exposureOf(holdings),
    holdings: holdings.map((h) => ({ symbol: h.symbol, quantity: h.quantity, marketValue: r2(h.marketValue) })),
    checks,
  };
}

export async function loadSnapshots(fundId: string): Promise<Snapshot[]> {
  const { data, error } = await supabase.from('analytics_snapshots').select('id, as_of_month, currency, figures, note, created_by, created_at')
    .eq('fund_id', fundId).order('created_at', { ascending: false }).limit(200);
  if (error) throw error;
  return ((data ?? []) as Snapshot[]).filter((s) => s.figures?.version === 1 && Array.isArray(s.figures.months));
}

export async function takeSnapshot(tenantId: string, fundId: string, asOfMonth: string, currency: string, figures: Figures, note: string) {
  const { error } = await supabase.from('analytics_snapshots')
    .insert({ tenant_id: tenantId, fund_id: fundId, as_of_month: asOfMonth, currency, figures, note: note.trim() || null });
  if (error) throw error;
}

/** Months the snapshot covered whose figures have since changed, plus period returns and fund value. */
export function compareFigures(then: Figures, now: Figures, fmt: (v: number) => string, pct: (v: number | null) => string): Change[] {
  const out: Change[] = [];
  const nowMonths = new Map(now.months.map((m) => [m.month, m]));
  for (const t of then.months) {
    const n = nowMonths.get(t.month);
    if (!n) { out.push({ label: `${t.month} month`, then: fmt(t.closing), now: 'No longer present' }); continue; }
    if (Math.abs(n.closing - t.closing) >= 1) out.push({ label: `${t.month} closing value`, then: fmt(t.closing), now: fmt(n.closing) });
    if ((t.ret == null) !== (n.ret == null) || (t.ret != null && n.ret != null && Math.abs(t.ret - n.ret) >= 0.00005)) out.push({ label: `${t.month} return`, then: pct(t.ret), now: pct(n.ret) });
  }
  const last = then.months[then.months.length - 1]?.month;
  const covered = now.months.filter((m) => !last || m.month <= last);
  if (covered.length === now.months.length) {
    const np = new Map(now.periods.map((p) => [p.key, p]));
    for (const p of then.periods) {
      const n = np.get(p.key);
      if (n && (p.twr == null) !== (n.twr == null)) out.push({ label: `${p.label} return`, then: pct(p.twr), now: pct(n.twr) });
      else if (n && p.twr != null && n.twr != null && Math.abs(p.twr - n.twr) >= 0.00005) out.push({ label: `${p.label} return`, then: pct(p.twr), now: pct(n.twr) });
    }
  }
  return out;
}
