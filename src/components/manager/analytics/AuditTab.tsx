import { useEffect, useState } from 'react';
import { History } from 'lucide-react';
import { supabase } from '../../../lib/supabase';
import { PERMISSIONS, type AuditEntry, type Strategy } from '../../../lib/analytics';
import { formatDateTime } from '../../../lib/format';
import { Empty, Pill, Section, Warning } from '../onboarding/ui';

const ENTITY: Record<string, string> = {
  analytics_permissions: 'Access',
  analytics_settings: 'Settings',
  analytics_strategies: 'Strategy',
  holding_strategy_allocations: 'Strategy split',
  holding_groupings: 'Holding tags',
  analytics_dq_reviews: 'Data check',
  analytics_snapshots: 'Snapshot',
  analytics_rules: 'Rule',
  analytics_breach_reviews: 'Breach review',
  analytics_protections: 'Protection',
};
const FIELD: Record<string, string> = {
  base_currency: 'Reporting currency', fiscal_year_start_month: 'Financial year start', lot_method: 'Cost method',
  borrowing_limit_pct: 'Borrowing limit %', concentration_limit_pct: 'Concentration limit %', four_eyes: 'Second approval', borrowing_measure: 'Borrowing limit applies to', warn_at_pct: 'Early warning %',
  benchmark_symbol: 'Benchmark', name: 'Name', description: 'Description', target_weight_pct: 'Target %', status: 'Status',
  quantity: 'Quantity', unit_cost: 'Unit cost', asset_class: 'Asset class', risk_level: 'Risk level', investment_type: 'Investment type',
  permission: 'Permission', fund_id: 'Fund', decision: 'Decision', reason: 'Reason', risk_free_rate_pct: 'Cash rate %',
  note: 'Note', exception_until: 'Exception ends', severity: 'Severity', conditions: 'Conditions', decision_note: 'Decision note', version: 'Version',
  stop_price: 'Stop price', cover_pct: 'Cover %', instrument: 'Hedge', evidence: 'How it was checked', end_note: 'Why it ended', verified_at: 'Checked on', ended_at: 'Ended on', kind: 'Type',
};
const SKIP = new Set(['id', 'tenant_id', 'updated_at', 'updated_by', 'created_at', 'granted_at', 'granted_by', 'is_default', 'sort_order', 'decided_at', 'decided_by', 'rule_key', 'created_by', 'breach_key', 'verified_by', 'ended_by']);
const PERM_LABEL = Object.fromEntries(PERMISSIONS.map((p) => [p.key, p.label]));
const show = (v: unknown) => (v === null || v === undefined || v === '' ? 'blank' : typeof v === 'boolean' ? (v ? 'on' : 'off') : typeof v === 'object' ? JSON.stringify(v) : String(v));

export default function AuditTab({ tenantId, fundId, strategies, names }: { tenantId: string; fundId: string; strategies: Strategy[]; names: Record<string, string> }) {
  const [rows, setRows] = useState<AuditEntry[] | null>(null);
  const [error, setError] = useState('');
  const strategyName = Object.fromEntries(strategies.map((s) => [s.id, s.name]));

  useEffect(() => {
    setRows(null);
    supabase.from('analytics_audit_log').select('id, fund_id, actor, action, entity, before, after, created_at')
      .eq('tenant_id', tenantId).or(`fund_id.eq.${fundId},fund_id.is.null`).order('created_at', { ascending: false }).limit(200)
      .then(({ data, error: e }) => {
        if (e) { setError('Could not load the change history. Please try again.'); setRows([]); return; }
        setRows((data ?? []) as AuditEntry[]);
      });
  }, [tenantId, fundId]);

  function describe(r: AuditEntry) {
    const row = (r.after ?? r.before ?? {}) as Record<string, unknown>;
    const subject = r.entity === 'analytics_permissions'
      ? `${PERM_LABEL[String(row.permission)] ?? row.permission} for ${names[String(row.user_id)] ?? 'a team member'}${row.fund_id ? '' : ' (all funds)'}`
      : r.entity === 'holding_strategy_allocations' ? `${row.symbol} in ${strategyName[String(row.strategy_id)] ?? 'a strategy'}`
      : r.entity === 'holding_groupings' ? String(row.symbol)
      : r.entity === 'analytics_strategies' ? String(row.name)
      : r.entity === 'analytics_dq_reviews' ? `${String(row.issue_key ?? '').split('|').slice(0, 2).join(' ').replace(/_/g, ' ')} (${row.decision === 'released' ? 'released' : 'confirmed wrong'})`
      : r.entity === 'analytics_snapshots' ? `up to ${row.as_of_month} in ${row.currency}`
      : r.entity === 'analytics_rules' ? `"${row.name}" version ${row.version}`
      : r.entity === 'analytics_breach_reviews' ? `${String(row.breach_key ?? '').startsWith('builtin:') ? String(row.breach_key).split('|')[0].slice(8).replace(/_/g, ' ') : 'custom rule'} for ${String(row.breach_key ?? '').split('|').slice(1).join('|')}`
      : r.entity === 'analytics_protections' ? `${row.symbol} ${row.kind}` : '';
    const verb = r.entity === 'analytics_permissions'
      ? r.action === 'insert' ? 'Granted' : r.action === 'delete' ? 'Removed' : 'Changed'
      : r.action === 'insert' ? 'Added' : r.action === 'delete' ? 'Removed' : 'Changed';
    const changes = r.action === 'update' && r.before && r.after
      ? Object.keys(r.after).filter((k) => !SKIP.has(k) && JSON.stringify(r.after?.[k]) !== JSON.stringify(r.before?.[k]))
        .map((k) => `${FIELD[k] ?? k}: ${show(r.before?.[k])} → ${show(r.after?.[k])}`)
      : r.action === 'insert' && r.entity === 'holding_strategy_allocations' ? [`Quantity: ${show(row.quantity)}`]
      : r.action === 'insert' && r.entity === 'analytics_dq_reviews' ? [`Reason: ${show(row.reason)}`]
      : r.action === 'insert' && r.entity === 'analytics_breach_reviews' ? [`Status: ${show(row.status)}`, `Note: ${show(row.note)}`, ...(row.exception_until ? [`Exception ends: ${row.exception_until}`] : [])]
      : r.action === 'insert' && r.entity === 'analytics_rules' ? [`Status: ${show(row.status)}`]
      : r.action === 'insert' && r.entity === 'analytics_protections' ? [row.kind === 'stop' ? `Stop price: ${show(row.stop_price)}` : `Hedge: ${show(row.instrument)}, ${show(row.cover_pct)}% cover`] : [];
    return { title: `${verb} ${subject}`.trim(), changes };
  }

  return (
    <Section title="Change history" hint="Every change to access, settings, strategies, splits, data checks and snapshots, newest first. Entries cannot be edited or deleted.">
      {error && <div className="px-5 pb-3"><Warning>{error}</Warning></div>}
      {rows === null ? <Empty>Loading...</Empty> : !rows.length ? <Empty>No changes recorded yet.</Empty> : (
        <ol className="relative px-5 pb-5">
          {rows.map((r) => {
            const d = describe(r);
            return (
              <li key={r.id} className="relative pl-7 pb-4 border-l border-slate-700/70 last:border-transparent">
                <span className="absolute -left-[9px] top-0.5 w-[18px] h-[18px] rounded-full bg-slate-900 border border-slate-600 flex items-center justify-center">
                  <History className="w-2.5 h-2.5 text-slate-400" />
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <Pill tone={r.action === 'delete' ? 'red' : r.action === 'insert' ? 'green' : 'cyan'}>{ENTITY[r.entity] ?? r.entity}</Pill>
                  <span className="text-sm text-white">{d.title}</span>
                </div>
                {d.changes.length > 0 && <ul className="mt-1 text-xs text-slate-400 space-y-0.5">{d.changes.map((c) => <li key={c}>{c}</li>)}</ul>}
                <p className="text-xs text-slate-500 mt-1">{r.actor ? names[r.actor] ?? 'Team member' : 'System'} · {formatDateTime(r.created_at)}</p>
              </li>
            );
          })}
        </ol>
      )}
    </Section>
  );
}
