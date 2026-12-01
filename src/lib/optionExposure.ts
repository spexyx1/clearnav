import { supabase } from './supabase';
import { isOption, optionExpiry } from './fundValuation';
import type { FundHolding } from './analytics';

export interface OptionTerms { underlying: string; expiry: string; strike: number; right: 'C' | 'P' }

export interface OptionLine {
  symbol: string; terms: OptionTerms | null; quantity: number; multiplier: number;
  spot: number | null; vol: number | null; delta: number | null;
  notional: number | null; deltaExposure: number | null; reason: string | null;
}

export interface OptionTotals { lines: OptionLine[]; notionalGross: number; notionalNet: number; delta: number; measured: number; unknown: number }

export type UnderlyingSeries = Record<string, Record<string, number>>;

const TERMS_RE = /^(.+?)\s+(\d{2})[A-Z]{3}\d{2}\s+([\d.]+)\s+([CP])$/;
const MIN_RETURNS = 60;
const TRADING_DAYS = 252;

export function optionTerms(symbol: string): OptionTerms | null {
  const m = symbol.trim().match(TERMS_RE);
  const expiry = optionExpiry(symbol);
  if (!m || !expiry) return null;
  const strike = Number(m[3]);
  return strike > 0 ? { underlying: m[1].trim(), expiry, strike, right: m[4] as 'C' | 'P' } : null;
}

export async function loadUnderlyings(holdings: FundHolding[], asOf: string): Promise<{ series: UnderlyingSeries; errors: Record<string, string> }> {
  const want = new Map<string, string>();
  for (const h of holdings) {
    if (!isOption(h.assetCategory, h.symbol)) continue;
    const t = optionTerms(h.symbol);
    if (t) want.set(t.underlying, h.currency || 'USD');
  }
  if (!want.size) return { series: {}, errors: {} };
  const { data, error } = await supabase.functions.invoke('market-prices', {
    body: { underlyings: [...want].map(([symbol, currency]) => ({ symbol, currency })), asOf },
  });
  if (error || !data || typeof data.series !== 'object' || data.series === null) throw new Error('Underlying share prices could not be looked up. Try again shortly.');
  const series: UnderlyingSeries = {};
  for (const [sym, closes] of Object.entries(data.series as Record<string, Record<string, unknown>>)) {
    const clean: Record<string, number> = {};
    for (const [d, v] of Object.entries(closes ?? {})) if (typeof v === 'number' && Number.isFinite(v) && v > 0) clean[d] = v;
    series[sym] = clean;
  }
  return { series, errors: (data.errors ?? {}) as Record<string, string> };
}

function normCdf(x: number) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp((-x * x) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}

/** Black-Scholes delta with no interest rate or dividend assumed. */
export function bsDelta(spot: number, strike: number, years: number, vol: number, right: 'C' | 'P') {
  const d1 = (Math.log(spot / strike) + 0.5 * vol * vol * years) / (vol * Math.sqrt(years));
  const call = normCdf(d1);
  return right === 'C' ? call : call - 1;
}

export function historicalVol(closes: Record<string, number>, asOf: string) {
  const px = Object.keys(closes).filter((d) => d <= asOf).sort().slice(-(TRADING_DAYS + 1)).map((d) => closes[d]);
  const rets = px.slice(1).map((p, i) => Math.log(p / px[i]));
  if (rets.length < MIN_RETURNS) return null;
  const mean = rets.reduce((s, r) => s + r, 0) / rets.length;
  const v = rets.reduce((s, r) => s + (r - mean) ** 2, 0) / (rets.length - 1);
  return Math.sqrt(v * TRADING_DAYS);
}

function spotOn(closes: Record<string, number>, asOf: string) {
  const d = Object.keys(closes).filter((x) => x <= asOf).sort().pop();
  return d ? closes[d] : null;
}

export function optionExposure(holdings: FundHolding[], series: UnderlyingSeries, errors: Record<string, string>): OptionTotals {
  const lines: OptionLine[] = holdings.filter((h) => isOption(h.assetCategory, h.symbol)).map((h) => {
    const terms = optionTerms(h.symbol);
    const base = { symbol: h.symbol, terms, quantity: h.quantity, multiplier: h.multiplier, spot: null, vol: null, delta: null, notional: null, deltaExposure: null };
    if (!terms) return { ...base, reason: 'The option code could not be read, so strike and expiry are unknown.' };
    if (terms.expiry < h.asOf) return { ...base, notional: 0, deltaExposure: 0, delta: 0, reason: 'Expired.' };
    const closes = series[terms.underlying];
    const spot = closes ? spotOn(closes, h.asOf) : null;
    if (spot == null) return { ...base, reason: `No price for ${terms.underlying}${errors[terms.underlying] ? ` (${errors[terms.underlying]})` : ''}.` };
    const notional = h.quantity * h.multiplier * spot * h.fxRate;
    const vol = historicalVol(closes, h.asOf);
    if (vol == null || vol <= 0) return { ...base, spot, notional, reason: `Not enough price history for ${terms.underlying} to estimate volatility.` };
    const years = Math.max((Date.parse(`${terms.expiry}T00:00:00Z`) - Date.parse(`${h.asOf}T00:00:00Z`)) / 86_400_000, 1) / 365;
    const delta = bsDelta(spot, terms.strike, years, vol, terms.right);
    return { ...base, spot, vol, delta, notional, deltaExposure: notional * delta, reason: null };
  });
  const sum = (f: (l: OptionLine) => number) => lines.reduce((s, l) => s + f(l), 0);
  return {
    lines,
    notionalGross: sum((l) => Math.abs(l.notional ?? 0)),
    notionalNet: sum((l) => l.notional ?? 0),
    delta: sum((l) => l.deltaExposure ?? 0),
    measured: lines.filter((l) => l.deltaExposure != null).length,
    unknown: lines.filter((l) => l.deltaExposure == null).length,
  };
}
