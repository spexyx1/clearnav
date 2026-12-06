import { supabase } from './supabase';
import { isOption } from './fundValuation';
import { optionTerms, type OptionLine, type OptionTotals } from './optionExposure';
import { analyticsRpc } from './rules';
import type { FundHolding } from './analytics';

export interface ProtectionRow {
  id: string; symbol: string; kind: 'stop' | 'hedge'; stop_price: number | null; cover_pct: number | null; instrument: string | null;
  note: string | null; status: 'active' | 'ended'; created_by: string; created_at: string; updated_by: string; updated_at: string;
  verified_by: string | null; verified_at: string | null; evidence: string | null; ended_by: string | null; ended_at: string | null; end_note: string | null;
}

export type Tri = 'yes' | 'no' | 'unknown';

export interface OptionCover { line: OptionLine; coverPct: number | null }

export interface HoldingProtection {
  holding: FundHolding; price: number | null;
  stop: Tri; stopReason: string; stopPrice: number | null; stopDistancePct: number | null; stops: ProtectionRow[];
  hedge: Tri; hedgeReason: string; coverPct: number; options: OptionCover[]; hedges: ProtectionRow[];
}

export const CHECK_VALID_DAYS = 31;

const ageDays = (iso: string, today: string) => (Date.parse(today) - Date.parse(iso.slice(0, 10))) / 86_400_000;
export const isFresh = (r: ProtectionRow, today: string) => !!r.verified_at && ageDays(r.verified_at, today) <= CHECK_VALID_DAYS;

export function unitPrice(h: FundHolding) {
  const units = Math.abs(h.quantity * (h.multiplier || 1) * (h.fxRate || 0));
  return units > 0 ? Math.abs(h.marketValue) / units : null;
}

function protects(h: FundHolding, l: OptionLine) {
  if (!l.terms || l.terms.underlying !== h.symbol) return false;
  const direction = Math.sign(l.quantity) * (l.terms.right === 'P' ? -1 : 1);
  return direction !== 0 && direction === -Math.sign(h.marketValue);
}

function assessStop(h: FundHolding, price: number | null, rows: ProtectionRow[], today: string) {
  if (!rows.length) return { stop: 'no' as Tri, stopReason: 'No stop recorded.', stopPrice: null, stopDistancePct: null };
  const fresh = rows.filter((r) => isFresh(r, today));
  if (!fresh.length) {
    const stale = rows.some((r) => r.verified_at);
    return { stop: 'unknown' as Tri, stopReason: stale ? `The check is more than ${CHECK_VALID_DAYS} days old. Check it again with the broker.` : 'Recorded but not yet checked with the broker.', stopPrice: null, stopDistancePct: null };
  }
  const long = h.quantity > 0;
  const best = fresh.reduce((a, b) => ((long ? Number(b.stop_price) > Number(a.stop_price) : Number(b.stop_price) < Number(a.stop_price)) ? b : a));
  const stopPrice = Number(best.stop_price);
  if (price == null) return { stop: 'yes' as Tri, stopReason: 'Checked with the broker.', stopPrice, stopDistancePct: null };
  const distance = long ? (price - stopPrice) / price : (stopPrice - price) / price;
  if (distance <= 0) return { stop: 'unknown' as Tri, stopReason: 'The price has reached the stop, so it may have been filled. Check with the broker.', stopPrice, stopDistancePct: distance * 100 };
  return { stop: 'yes' as Tri, stopReason: 'Checked with the broker.', stopPrice, stopDistancePct: distance * 100 };
}

export function assessProtection(holdings: FundHolding[], rows: ProtectionRow[], options: OptionTotals | null, optionsPending: boolean, today: string): HoldingProtection[] {
  const active = rows.filter((r) => r.status === 'active');
  const optionHoldings = holdings.filter((h) => isOption(h.assetCategory, h.symbol));
  return holdings.filter((h) => !isOption(h.assetCategory, h.symbol)).map((h) => {
    const price = unitPrice(h);
    const stops = active.filter((r) => r.symbol === h.symbol && r.kind === 'stop');
    const hedges = active.filter((r) => r.symbol === h.symbol && r.kind === 'hedge');
    const value = Math.abs(h.marketValue);

    const lines: OptionLine[] = options
      ? options.lines
      : optionHoldings.map((o) => ({ symbol: o.symbol, terms: optionTerms(o.symbol), quantity: o.quantity, multiplier: o.multiplier, spot: null, vol: null, delta: null, notional: null, deltaExposure: null, reason: optionsPending ? 'Still being measured.' : 'Option prices could not be looked up.' }));
    const opts: OptionCover[] = lines.filter((l) => protects(h, l)).map((line) => ({
      line, coverPct: line.deltaExposure == null || value <= 0 ? null : (Math.abs(line.deltaExposure) / value) * 100,
    }));
    const manualFresh = hedges.filter((r) => isFresh(r, today));
    const known = opts.reduce((s, o) => s + (o.coverPct ?? 0), 0) + manualFresh.reduce((s, r) => s + Number(r.cover_pct), 0);
    const coverPct = Math.min(100, known);
    const unmeasured = opts.filter((o) => o.coverPct == null).length;
    const unchecked = hedges.length - manualFresh.length;
    const gaps = [
      unmeasured ? `${unmeasured} option${unmeasured === 1 ? '' : 's'} could not be measured` : '',
      unchecked ? `${unchecked} hedge${unchecked === 1 ? '' : 's'} not checked in the last ${CHECK_VALID_DAYS} days` : '',
    ].filter(Boolean).join('; ');
    const hedge: Tri = coverPct > 0 ? 'yes' : gaps ? 'unknown' : 'no';
    const hedgeReason = hedge === 'no' ? 'No protective options held and no hedge recorded.'
      : hedge === 'unknown' ? `${gaps[0].toUpperCase()}${gaps.slice(1)}, so no cover is counted.`
      : `${coverPct.toFixed(1)}% covered by checked protection${gaps ? `. Not counted: ${gaps}` : ''}.`;

    return { holding: h, price, ...assessStop(h, price, stops, today), stops, hedge, hedgeReason, coverPct, options: opts, hedges };
  });
}

export interface ProtectionFigures { hasStop: number | null; hedgeCover: number | null }

export function protectionFigures(list: HoldingProtection[]): Map<string, ProtectionFigures> {
  return new Map(list.map((p) => [p.holding.symbol, {
    hasStop: p.stop === 'yes' ? 1 : p.stop === 'no' ? 0 : null,
    hedgeCover: p.hedge === 'unknown' ? null : p.coverPct,
  }]));
}

export async function loadProtections(fundId: string): Promise<ProtectionRow[]> {
  const { data, error } = await supabase.from('analytics_protections')
    .select('id, symbol, kind, stop_price, cover_pct, instrument, note, status, created_by, created_at, updated_by, updated_at, verified_by, verified_at, evidence, ended_by, ended_at, end_note')
    .eq('fund_id', fundId).order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []).map((r) => ({ ...r, stop_price: r.stop_price == null ? null : Number(r.stop_price), cover_pct: r.cover_pct == null ? null : Number(r.cover_pct) })) as ProtectionRow[];
}

export const saveProtection = (tenantId: string, fundId: string, id: string | null, p: { symbol: string; kind: 'stop' | 'hedge'; stopPrice: number | null; coverPct: number | null; instrument: string | null; note: string }) =>
  analyticsRpc('analytics_save_protection', { p_tenant: tenantId, p_fund: fundId, p_id: id, p_symbol: p.symbol, p_kind: p.kind, p_stop_price: p.stopPrice, p_cover_pct: p.coverPct, p_instrument: p.instrument, p_note: p.note });

export const verifyProtection = (id: string, evidence: string) => analyticsRpc('analytics_verify_protection', { p_id: id, p_evidence: evidence });

export const endProtection = (id: string, note: string) => analyticsRpc('analytics_end_protection', { p_id: id, p_note: note });
