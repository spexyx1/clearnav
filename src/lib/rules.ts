import { supabase } from './supabase';
import { byGrouping, byStrategy, exposureOf, type Balance } from './exposure';
import { marginNow } from './margin';
import type { Allocation, FundHolding, Grouping, Settings, Strategy } from './analytics';
import type { ProtectionFigures } from './protection';

export type Op = '>' | '>=' | '<' | '<=';
export type Metric =
  | 'fund.loan_to_nlv_pct' | 'fund.loan_to_aum_pct' | 'fund.gross_exposure_pct' | 'fund.net_exposure_pct'
  | 'fund.cash_pct' | 'fund.unclassified_pct' | 'fund.unallocated_pct'
  | 'holding.weight_pct' | 'holding.has_stop' | 'holding.hedge_cover_pct' | 'strategy.weight_pct' | 'strategy.drift_pct';

export interface Condition { metric: Metric; op: Op; value: number }

export interface RuleRow {
  id: string; rule_key: string; version: number; name: string; description: string | null; conditions: Condition[];
  severity: 'breach' | 'warning'; status: 'pending' | 'active' | 'superseded' | 'rejected' | 'retired';
  created_by: string; created_at: string; decided_by: string | null; decided_at: string | null; decision_note: string | null;
}

export interface BreachReview {
  id: string; breach_key: string; status: 'acknowledged' | 'investigating' | 'approved_exception' | 'resolved';
  note: string; exception_until: string | null; updated_by: string; updated_at: string;
}

export interface LiveRule { key: string; ruleId: string | null; name: string; severity: 'breach' | 'warning'; conditions: Condition[]; builtin: boolean; version: number | null }

export interface Check { metric: Metric; op: Op; threshold: number; value: number | null; met: boolean | null }

export interface Result {
  key: string; rule: LiveRule; subject: string; subjectLabel: string; state: 'breach' | 'clear' | 'unknown'; checks: Check[];
}

export const METRICS: Record<Metric, { label: string; scope: 'fund' | 'holding' | 'strategy' }> = {
  'fund.loan_to_nlv_pct': { label: 'Borrowing as % of net value', scope: 'fund' },
  'fund.loan_to_aum_pct': { label: 'Borrowing as % of assets', scope: 'fund' },
  'fund.gross_exposure_pct': { label: 'Gross exposure % of fund value', scope: 'fund' },
  'fund.net_exposure_pct': { label: 'Net exposure % of fund value', scope: 'fund' },
  'fund.cash_pct': { label: 'Cash % of fund value (negative when borrowing)', scope: 'fund' },
  'fund.unclassified_pct': { label: 'Unclassified holdings % of fund value', scope: 'fund' },
  'fund.unallocated_pct': { label: 'Holdings not split to a strategy % of fund value', scope: 'fund' },
  'holding.weight_pct': { label: 'Single holding % of fund value', scope: 'holding' },
  'holding.has_stop': { label: 'Holding has a checked stop (1 = yes, 0 = no)', scope: 'holding' },
  'holding.hedge_cover_pct': { label: 'Holding % covered by checked hedges', scope: 'holding' },
  'strategy.weight_pct': { label: 'Strategy % of fund value', scope: 'strategy' },
  'strategy.drift_pct': { label: 'Strategy distance from target (points)', scope: 'strategy' },
};

export const OPS: Record<Op, string> = { '>': 'above', '>=': 'at or above', '<': 'below', '<=': 'at or below' };

const unit = (m: Metric) => (m === 'strategy.drift_pct' ? ' points' : m === 'holding.has_stop' ? '' : '%');
export const fmtMetric = (m: Metric, v: number | null) => (v == null ? 'Unknown' : m === 'holding.has_stop' ? (v >= 1 ? 'Yes' : 'No') : `${v.toFixed(2)}${unit(m)}`);
const PROTECTION_METRICS: Metric[] = ['holding.has_stop', 'holding.hedge_cover_pct'];
export const conditionText = (c: { metric: Metric; op: Op; value: number }) => `${METRICS[c.metric].label} ${OPS[c.op]} ${c.value}${unit(c.metric)}`;

export const STATUS_LABELS = {
  new: 'New', acknowledged: 'Acknowledged', investigating: 'Investigating', approved_exception: 'Approved exception', resolved: 'Resolved',
} as const;
export type RegisterStatus = keyof typeof STATUS_LABELS;

const EPS = 1e-9;

export function builtinRules(s: Settings): LiveRule[] {
  return [
    { key: 'builtin:concentration', ruleId: null, version: null, builtin: true, severity: 'breach', name: 'Single holding concentration', conditions: [{ metric: 'holding.weight_pct', op: '>', value: s.concentration_limit_pct }] },
    { key: 'builtin:borrow_nlv', ruleId: null, version: null, builtin: true, severity: 'breach', name: 'Borrowing limit (net value)', conditions: [{ metric: 'fund.loan_to_nlv_pct', op: '>', value: s.borrowing_limit_pct }] },
    { key: 'builtin:borrow_aum', ruleId: null, version: null, builtin: true, severity: 'breach', name: 'Borrowing limit (assets)', conditions: [{ metric: 'fund.loan_to_aum_pct', op: '>', value: s.borrowing_limit_pct }] },
  ];
}

export function liveRules(rows: RuleRow[]): LiveRule[] {
  return rows.filter((r) => r.status === 'active').map((r) => ({ key: r.rule_key, ruleId: r.id, version: r.version, builtin: false, name: r.name, severity: r.severity, conditions: r.conditions }));
}

interface Inputs { balance: Balance; holdings: FundHolding[]; allocations: Allocation[]; strategies: Strategy[]; groupings: Grouping[]; borrowingLimitPct: number; protection: Map<string, ProtectionFigures> }

interface Measures { fund: Partial<Record<Metric, number | null>>; holding: Map<string, number | null>; strategy: Map<string, { label: string; weight: number | null; drift: number | null }> }

function measure(i: Inputs): Measures {
  const nav = i.balance.nav;
  const ok = nav > 0.01 && i.balance.classesMissing === 0;
  const pctOf = (v: number) => (ok ? (v / nav) * 100 : null);
  const m = marginNow(i.balance, i.holdings, i.borrowingLimitPct);
  const e = exposureOf(i.holdings);
  const cls = byGrouping(i.holdings, i.groupings, i.balance, 'asset_class');
  const strat = byStrategy(i.holdings, i.allocations, i.strategies, i.balance);
  const fund: Measures['fund'] = {
    'fund.loan_to_nlv_pct': m.toNlv.value == null ? null : m.toNlv.value * 100,
    'fund.loan_to_aum_pct': m.toAum.value == null ? null : m.toAum.value * 100,
    'fund.gross_exposure_pct': pctOf(e.gross),
    'fund.net_exposure_pct': pctOf(e.net),
    'fund.cash_pct': pctOf(i.balance.cash),
    'fund.unclassified_pct': pctOf(cls.filter((b) => b.label === 'Unclassified').reduce((s, b) => s + b.gross, 0)),
    'fund.unallocated_pct': pctOf(strat.filter((b) => b.key === 'unallocated').reduce((s, b) => s + b.gross, 0)),
  };
  const bySymbol = new Map<string, number>();
  for (const h of i.holdings) bySymbol.set(h.symbol, (bySymbol.get(h.symbol) ?? 0) + h.marketValue);
  const holding = new Map<string, number | null>([...bySymbol].map(([s, v]) => [s, pctOf(Math.abs(v))]));
  const strategy = new Map<string, { label: string; weight: number | null; drift: number | null }>();
  for (const s of i.strategies.filter((x) => x.status === 'active')) {
    const b = strat.find((x) => x.key === s.id);
    const weight = pctOf(b?.net ?? 0);
    strategy.set(s.id, { label: s.name, weight, drift: weight == null || s.target_weight_pct == null ? null : Math.abs(weight - s.target_weight_pct) });
  }
  return { fund, holding, strategy };
}

function compare(v: number, op: Op, t: number) {
  if (op === '>') return v - t > EPS;
  if (op === '>=') return v - t > -EPS;
  if (op === '<') return t - v > EPS;
  return t - v > -EPS;
}

function evaluate(rule: LiveRule, subject: string, subjectLabel: string, valueOf: (m: Metric) => number | null): Result {
  const checks: Check[] = rule.conditions.map((c) => {
    const value = valueOf(c.metric);
    return { metric: c.metric, op: c.op, threshold: c.value, value, met: value == null || !Number.isFinite(value) ? null : compare(value, c.op, c.value) };
  });
  const state = checks.some((c) => c.met === false) ? 'clear' : checks.some((c) => c.met == null) ? 'unknown' : 'breach';
  return { key: `${rule.key}|${subject}`, rule, subject, subjectLabel, state, checks };
}

export function runRules(rules: LiveRule[], i: Inputs): Result[] {
  const ms = measure(i);
  const out: Result[] = [];
  for (const rule of rules) {
    const scope = rule.conditions.some((c) => METRICS[c.metric].scope === 'holding') ? 'holding'
      : rule.conditions.some((c) => METRICS[c.metric].scope === 'strategy') ? 'strategy' : 'fund';
    const fundValue = (m: Metric) => ms.fund[m] ?? null;
    if (scope === 'fund') out.push(evaluate(rule, 'fund', 'Whole fund', fundValue));
    else if (scope === 'holding') {
      const needsProtection = rule.conditions.some((c) => PROTECTION_METRICS.includes(c.metric));
      for (const [sym, w] of ms.holding) {
        const p = i.protection.get(sym);
        if (needsProtection && !p) continue;
        out.push(evaluate(rule, sym, sym, (m) => (m === 'holding.weight_pct' ? w : m === 'holding.has_stop' ? p?.hasStop ?? null : m === 'holding.hedge_cover_pct' ? p?.hedgeCover ?? null : fundValue(m))));
      }
    } else {
      for (const [id, s] of ms.strategy) out.push(evaluate(rule, id, s.label, (m) => (m === 'strategy.weight_pct' ? s.weight : m === 'strategy.drift_pct' ? s.drift : fundValue(m))));
    }
  }
  return out;
}

export interface RegisterEntry {
  key: string; result: Result | null; review: BreachReview | null; status: RegisterStatus;
  flag: 'recurred' | 'expired' | 'expiring' | 'cleared' | null; escalated: boolean;
}

const daysBetween = (from: string, to: string) => (Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / 86_400_000;

export const ESCALATE_DAYS = { new: 3, acknowledged: 7, investigating: 10 } as const;

export function register(results: Result[], reviews: BreachReview[], asOf: string, today: string): RegisterEntry[] {
  const byKey = new Map(reviews.map((r) => [r.breach_key, r]));
  const out: RegisterEntry[] = [];
  const seen = new Set<string>();
  for (const result of results.filter((r) => r.state === 'breach')) {
    seen.add(result.key);
    const review = byKey.get(result.key) ?? null;
    let status: RegisterStatus = review?.status ?? 'new';
    let flag: RegisterEntry['flag'] = null;
    if (review?.status === 'resolved') { status = 'new'; flag = 'recurred'; }
    if (review?.status === 'approved_exception' && review.exception_until) {
      if (review.exception_until < today) { status = 'new'; flag = 'expired'; }
      else if (daysBetween(today, review.exception_until) <= 14) flag = 'expiring';
    }
    const since = status === 'new' ? (flag && review ? review.updated_at : asOf) : review?.updated_at ?? asOf;
    const limit = status === 'new' || status === 'acknowledged' || status === 'investigating' ? ESCALATE_DAYS[status] : null;
    out.push({ key: result.key, result, review, status, flag, escalated: limit != null && !!since && daysBetween(since, today) > limit });
  }
  for (const review of reviews) {
    if (seen.has(review.breach_key)) continue;
    out.push({ key: review.breach_key, result: results.find((r) => r.key === review.breach_key) ?? null, review, status: review.status, flag: review.status === 'resolved' ? null : 'cleared', escalated: false });
  }
  return out;
}

export async function loadRules(fundId: string): Promise<{ rules: RuleRow[]; reviews: BreachReview[] }> {
  const [r, b] = await Promise.all([
    supabase.from('analytics_rules').select('id, rule_key, version, name, description, conditions, severity, status, created_by, created_at, decided_by, decided_at, decision_note').eq('fund_id', fundId).order('created_at', { ascending: false }),
    supabase.from('analytics_breach_reviews').select('id, breach_key, status, note, exception_until, updated_by, updated_at').eq('fund_id', fundId),
  ]);
  if (r.error) throw r.error;
  if (b.error) throw b.error;
  return {
    rules: (r.data ?? []).map((x) => ({ ...x, conditions: (Array.isArray(x.conditions) ? x.conditions : []).map((c: Condition) => ({ ...c, value: Number(c.value) })) })) as RuleRow[],
    reviews: (b.data ?? []) as BreachReview[],
  };
}

const friendly = (e: { message?: string; code?: string } | null) => {
  if (!e) return null;
  if (e.code === '42501' || e.code === '22023' || e.code === '23505') return e.message || 'That change was not allowed.';
  return 'The change could not be saved. Please try again.';
};

export async function analyticsRpc(name: string, args: Record<string, unknown>) {
  const { error } = await supabase.rpc(name, args);
  const msg = friendly(error);
  if (msg) { console.error(`${name} failed`, error); throw new Error(msg); }
}

export const proposeRule = (tenantId: string, fundId: string, ruleKey: string | null, name: string, description: string, conditions: Condition[], severity: 'breach' | 'warning') =>
  analyticsRpc('analytics_propose_rule', { p_tenant: tenantId, p_fund: fundId, p_rule_key: ruleKey, p_name: name, p_description: description, p_conditions: conditions, p_severity: severity });

export const decideRule = (id: string, approve: boolean, note: string) => analyticsRpc('analytics_decide_rule', { p_id: id, p_approve: approve, p_note: note });

export const retireRule = (id: string, note: string) => analyticsRpc('analytics_retire_rule', { p_id: id, p_note: note });

export const setBreachStatus = (tenantId: string, fundId: string, key: string, status: RegisterStatus, note: string, until: string | null) =>
  analyticsRpc('analytics_set_breach_status', { p_tenant: tenantId, p_fund: fundId, p_key: key, p_status: status, p_note: note, p_until: until });
