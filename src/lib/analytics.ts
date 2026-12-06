import { supabase } from './supabase';
import { hasIbkrData } from './reconciliation';
import type { ClassValuation } from './fundValuation';

export const PERMISSIONS = [
  { key: 'view_analytics', label: 'View analytics', hint: 'See every analytics screen for the fund.' },
  { key: 'edit_allocations', label: 'Edit strategies & allocations', hint: 'Split holdings across strategies and tag risk levels.' },
  { key: 'approve_data_fixes', label: 'Approve data fixes', hint: 'Release quarantined prices and financials.' },
  { key: 'edit_rules', label: 'Edit rules', hint: 'Draft monitoring rules and limits.' },
  { key: 'approve_rules_limits', label: 'Approve rules & limits', hint: 'Make a drafted rule or limit live.' },
  { key: 'approve_exceptions', label: 'Approve exceptions', hint: 'Accept a breach as an approved exception.' },
  { key: 'run_stress_tests', label: 'Run stress tests', hint: 'Run margin and market decline scenarios.' },
  { key: 'export_reports', label: 'Export reports', hint: 'Download PDF, CSV and Excel reports.' },
  { key: 'use_ai', label: 'Use AI explanations', hint: 'Ask for plain-English explanations of results.' },
] as const;

export type Permission = typeof PERMISSIONS[number]['key'];

export const DEFAULT_STRATEGIES = ['Opportunistic', 'Quant – Value', 'High Conviction', 'High Liquidity', 'Moonshot'];
export const RISK_LEVELS = ['Low', 'Medium', 'High', 'Unrated'] as const;
export const INVESTMENT_TYPES = ['Distressed', 'Mispriced Value', 'Net Net', 'Other'] as const;

export interface Access { isAdmin: boolean; permissions: Permission[] }
export interface Settings {
  id: string; fund_id: string; base_currency: string; fiscal_year_start_month: number; lot_method: 'FIFO' | 'FILO' | 'SPECIFIC';
  borrowing_limit_pct: number; concentration_limit_pct: number; four_eyes: boolean; benchmark_symbol: string | null; risk_free_rate_pct: number; updated_at: string;
  borrowing_measure: 'both' | 'nlv' | 'aum'; warn_at_pct: number;
}
export interface Strategy { id: string; name: string; description: string | null; target_weight_pct: number | null; is_default: boolean; sort_order: number; status: 'active' | 'archived' }
export interface Allocation { id: string; symbol: string; strategy_id: string; quantity: number; unit_cost: number | null }
export interface Grouping { id: string; symbol: string; asset_class: string | null; risk_level: typeof RISK_LEVELS[number]; investment_type: typeof INVESTMENT_TYPES[number] | null }
export interface Grant { id: string; user_id: string; fund_id: string | null; permission: Permission; granted_at: string }
export interface AuditEntry { id: string; fund_id: string | null; actor: string | null; action: string; entity: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null; created_at: string }

/** fxRate converts the holding's own currency into the currency marketValue is shown in. */
export interface FundHolding { symbol: string; quantity: number; multiplier: number; fxRate: number; marketValue: number; assetCategory: string; currency: string; asOf: string }

export const QTY_EPSILON = 1e-8;

export async function loadAccess(tenantId: string, fundId: string): Promise<Access> {
  const { data, error } = await supabase.rpc('my_analytics_access', { p_tenant: tenantId, p_fund: fundId });
  if (error) throw error;
  const d = (data ?? {}) as { is_admin?: boolean; permissions?: Permission[] };
  return { isAdmin: !!d.is_admin, permissions: Array.isArray(d.permissions) ? d.permissions : [] };
}

export async function loadAnalyticsSetup(fundId: string) {
  const { error: seedErr } = await supabase.rpc('ensure_fund_analytics', { p_fund: fundId });
  if (seedErr) throw seedErr;
  const [s, st, al, gr] = await Promise.all([
    supabase.from('analytics_settings').select('id, fund_id, base_currency, fiscal_year_start_month, lot_method, borrowing_limit_pct, concentration_limit_pct, four_eyes, benchmark_symbol, risk_free_rate_pct, updated_at, borrowing_measure, warn_at_pct').eq('fund_id', fundId).maybeSingle(),
    supabase.from('analytics_strategies').select('id, name, description, target_weight_pct, is_default, sort_order, status').eq('fund_id', fundId).order('sort_order').order('name'),
    supabase.from('holding_strategy_allocations').select('id, symbol, strategy_id, quantity, unit_cost').eq('fund_id', fundId),
    supabase.from('holding_groupings').select('id, symbol, asset_class, risk_level, investment_type').eq('fund_id', fundId),
  ]);
  for (const r of [s, st, al, gr]) if (r.error) throw r.error;
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return {
    settings: s.data ? { ...s.data, borrowing_limit_pct: Number(s.data.borrowing_limit_pct), concentration_limit_pct: Number(s.data.concentration_limit_pct), warn_at_pct: Number(s.data.warn_at_pct) } as Settings : null,
    strategies: (st.data ?? []).map((x) => ({ ...x, target_weight_pct: num(x.target_weight_pct) })) as Strategy[],
    allocations: (al.data ?? []).map((x) => ({ ...x, quantity: Number(x.quantity), unit_cost: num(x.unit_cost) })) as Allocation[],
    groupings: (gr.data ?? []) as Grouping[],
  };
}

export function fundHoldings(valuations: ClassValuation[]): FundHolding[] {
  const bySymbol = new Map<string, FundHolding>();
  for (const v of valuations.filter(hasIbkrData)) {
    const last = v.months[v.months.length - 1];
    if (!last) continue;
    for (const h of last.holdings) {
      if (Math.abs(h.quantity) < QTY_EPSILON) continue;
      const cur = bySymbol.get(h.symbol);
      if (cur) {
        cur.quantity += h.quantity;
        cur.marketValue += h.marketValue;
        if (last.date > cur.asOf) { cur.asOf = last.date; cur.fxRate = h.fxRate; }
      } else {
        bySymbol.set(h.symbol, { symbol: h.symbol, quantity: h.quantity, multiplier: h.multiplier, fxRate: h.fxRate, marketValue: h.marketValue, assetCategory: h.assetCategory, currency: h.currency, asOf: last.date });
      }
    }
  }
  return [...bySymbol.values()].sort((a, b) => Math.abs(b.marketValue) - Math.abs(a.marketValue));
}

export const qty = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 6 });
export const money = (v: number) => v.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
