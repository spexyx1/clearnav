import { supabase } from './supabase';
import type { Result } from './rules';

export type AlertKind = 'breach' | 'approaching' | 'cleared' | 'escalated';

export interface Alert {
  id: string; fund_id: string; user_id: string; kind: AlertKind; title: string; body: string;
  as_of: string | null; read_at: string | null; email_status: 'pending' | 'sending' | 'sent' | 'skipped' | 'failed'; created_at: string;
}

export interface AlertPrefs {
  notify_breach: boolean; notify_approaching: boolean; notify_cleared: boolean; notify_escalated: boolean;
  email_mode: 'all' | 'breaches' | 'off'; muted_funds: string[];
}

export const DEFAULT_PREFS: AlertPrefs = { notify_breach: true, notify_approaching: true, notify_cleared: true, notify_escalated: true, email_mode: 'breaches', muted_funds: [] };

export type Trend = 'closer' | 'steady' | 'away';

const ALERT_COLS = 'id, fund_id, user_id, kind, title, body, as_of, read_at, email_status, created_at';

export async function recordReadings(tenantId: string, fundId: string, asOf: string, results: Result[]): Promise<number> {
  const rows = results.map((r) => ({ key: r.key, subject: r.subjectLabel, state: r.state, value: r.checks[0]?.value ?? null }));
  const { data, error } = await supabase.rpc('analytics_record_readings', { p_tenant: tenantId, p_fund: fundId, p_as_of: asOf, p_rows: rows });
  if (error) throw error;
  return typeof data === 'number' ? data : 0;
}

export async function sendPendingEmails(tenantId: string) {
  const { error } = await supabase.functions.invoke('analytics-alerts', { body: { tenant_id: tenantId } });
  if (error) console.error('alert emails failed', error);
}

export async function loadPreviousReadings(fundId: string, asOf: string): Promise<Map<string, number | null>> {
  const { data, error } = await supabase.from('analytics_readings').select('result_key, value, as_of')
    .eq('fund_id', fundId).lt('as_of', asOf).order('as_of', { ascending: false }).limit(3000);
  if (error) throw error;
  const out = new Map<string, number | null>();
  for (const r of data ?? []) if (!out.has(r.result_key)) out.set(r.result_key, r.value == null ? null : Number(r.value));
  return out;
}

export function trendOf(r: Result, prev: number | null | undefined): Trend | null {
  const c = r.checks[0];
  if (!c || c.value == null || prev == null || c.metric === 'holding.has_stop') return null;
  const eps = Math.max(Math.abs(c.threshold) * 0.02, 0.01);
  const delta = c.value - prev;
  if (Math.abs(delta) < eps) return 'steady';
  const towards = c.op === '>' || c.op === '>=' ? delta > 0 : delta < 0;
  return towards ? 'closer' : 'away';
}

export async function loadMyAlerts(tenantId: string, userId: string): Promise<Alert[]> {
  const { data, error } = await supabase.from('analytics_notifications').select(ALERT_COLS)
    .eq('tenant_id', tenantId).eq('user_id', userId).order('created_at', { ascending: false }).limit(50);
  if (error) throw error;
  return (data ?? []) as Alert[];
}

export async function loadFundAlertLog(fundId: string): Promise<Alert[]> {
  const { data, error } = await supabase.from('analytics_notifications').select(ALERT_COLS)
    .eq('fund_id', fundId).order('created_at', { ascending: false }).limit(300);
  if (error) throw error;
  return (data ?? []) as Alert[];
}

export async function markAlertsRead(ids: string[] | null) {
  const { error } = await supabase.rpc('analytics_mark_alerts_read', { p_ids: ids });
  if (error) throw error;
}

export async function loadPrefs(tenantId: string, userId: string): Promise<AlertPrefs> {
  const { data, error } = await supabase.from('analytics_alert_prefs')
    .select('notify_breach, notify_approaching, notify_cleared, notify_escalated, email_mode, muted_funds')
    .eq('tenant_id', tenantId).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return data ? { ...DEFAULT_PREFS, ...data, muted_funds: data.muted_funds ?? [] } as AlertPrefs : DEFAULT_PREFS;
}

export async function savePrefs(tenantId: string, p: AlertPrefs) {
  const { error } = await supabase.rpc('analytics_save_alert_prefs', {
    p_tenant: tenantId, p_breach: p.notify_breach, p_approaching: p.notify_approaching, p_cleared: p.notify_cleared,
    p_escalated: p.notify_escalated, p_email_mode: p.email_mode, p_muted: p.muted_funds,
  });
  if (error) throw error;
}
