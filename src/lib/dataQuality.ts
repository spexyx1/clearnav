import { supabase } from './supabase';
import { hasIbkrData } from './reconciliation';
import type { ClassValuation } from './fundValuation';
import type { FundMonth } from './portfolioReturns';

export type IssueKind = 'missing_price' | 'missing_fx' | 'unexplained' | 'holdings_gap' | 'continuity' | 'price_jump' | 'unofficial_price';
export type Severity = 'hold' | 'notice';

export interface Issue { key: string; kind: IssueKind; severity: Severity; month: string; classId: string; subject: string; detail: string }

export interface Review { id: string; issue_key: string; decision: 'released' | 'held'; reason: string; decided_by: string; decided_at: string }

export type IssueStatus = 'open' | 'released' | 'confirmed' | 'notice';

export const KIND_LABELS: Record<IssueKind, string> = {
  missing_price: 'Missing price',
  missing_fx: 'Missing exchange rate',
  unexplained: 'Value does not reconcile',
  holdings_gap: 'Holdings differ from broker',
  continuity: 'Break between months',
  price_jump: 'Sudden price move',
  unofficial_price: 'Price not from Interactive Brokers',
};

const JUMP_UP = 2;
const JUMP_DOWN = 0.5;
const tolerance = (value: number) => Math.max(1, Math.abs(value) * 0.001);
const amt = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function detectIssues(valuations: ClassValuation[], months: FundMonth[], classNames: Record<string, string>): Issue[] {
  const out: Issue[] = [];
  const add = (kind: IssueKind, severity: Severity, month: string, classId: string, subject: string, detail: string) =>
    out.push({ key: `${kind}|${month}|${classId}|${subject}`, kind, severity, month, classId, subject, detail });

  for (const v of valuations.filter(hasIbkrData)) {
    const cls = classNames[v.classId] ?? 'a class';
    v.months.forEach((m, i) => {
      for (const s of m.missingPrices) add('missing_price', 'hold', m.month, v.classId, s, `${s} in ${cls} has no price for ${m.date}, so it is valued at nil.`);
      for (const c of m.missingFx) add('missing_fx', 'hold', m.month, v.classId, c, `No ${c} exchange rate within a week of ${m.date} for ${cls}.`);
      for (const s of m.unofficialPrices) add('unofficial_price', 'notice', m.month, v.classId, s, `${s} in ${cls} is priced from another source because Interactive Brokers gave none.`);
      if (Math.abs(m.unexplained) > tolerance(m.accountValue)) add('unexplained', 'hold', m.month, v.classId, '', `${cls} has ${amt(m.unexplained)} that the statement lines do not explain.`);
      if (m.holdingsGap != null && Math.abs(m.holdingsGap) > tolerance(m.accountValue)) add('holdings_gap', 'hold', m.month, v.classId, '', `Holdings in ${cls} are ${amt(m.holdingsGap)} away from the broker's own total.`);
      const prev = v.months[i - 1];
      if (!prev) return;
      const corp = new Set(m.corporate.map((c) => c.symbol));
      for (const h of m.holdings) {
        const p = prev.holdings.find((x) => x.symbol === h.symbol);
        if (!p || p.price <= 0 || h.price <= 0 || corp.has(h.symbol)) continue;
        if (['missing', 'expired', 'escrow'].includes(h.priceSource) || ['missing', 'expired', 'escrow'].includes(p.priceSource)) continue;
        const ratio = h.price / p.price;
        if (ratio >= JUMP_UP || ratio <= JUMP_DOWN) add('price_jump', 'hold', m.month, v.classId, h.symbol, `${h.symbol} moved from ${p.price} to ${h.price} (${((ratio - 1) * 100).toFixed(0)}%) with no corporate action recorded.`);
      }
    });
  }
  for (const m of months) {
    if (Math.abs(m.continuityGap) > 1) add('continuity', 'hold', m.month, 'fund', '', `The fund opened ${m.month} at ${amt(m.continuityGap)} different from where the previous month closed.`);
  }
  return out.sort((a, b) => b.month.localeCompare(a.month) || (a.severity === b.severity ? 0 : a.severity === 'hold' ? -1 : 1));
}

export function statusOf(issue: Issue, reviews: Map<string, Review>): IssueStatus {
  if (issue.severity === 'notice') return 'notice';
  const r = reviews.get(issue.key);
  return !r ? 'open' : r.decision === 'released' ? 'released' : 'confirmed';
}

export function heldMonths(issues: Issue[], reviews: Map<string, Review>): Set<string> {
  return new Set(issues.filter((i) => { const s = statusOf(i, reviews); return s === 'open' || s === 'confirmed'; }).map((i) => i.month));
}

/** Held months stay in the figures (returns must chain), but are marked provisional. */
export function applyHolds(months: FundMonth[], held: Set<string>): FundMonth[] {
  return held.size ? months.map((m) => (held.has(m.month) && m.final ? { ...m, final: false } : m)) : months;
}

export async function loadReviews(fundId: string): Promise<Review[]> {
  const { data, error } = await supabase.from('analytics_dq_reviews').select('id, issue_key, decision, reason, decided_by, decided_at').eq('fund_id', fundId);
  if (error) throw error;
  return (data ?? []) as Review[];
}

export async function saveReview(tenantId: string, fundId: string, issueKey: string, decision: Review['decision'], reason: string, existing?: Review) {
  const { error } = existing
    ? await supabase.from('analytics_dq_reviews').update({ decision, reason }).eq('id', existing.id)
    : await supabase.from('analytics_dq_reviews').insert({ tenant_id: tenantId, fund_id: fundId, issue_key: issueKey, decision, reason });
  if (error) throw error;
}

export async function reopenReview(id: string) {
  const { error } = await supabase.from('analytics_dq_reviews').delete().eq('id', id);
  if (error) throw error;
}
