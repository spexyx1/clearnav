import { hasIbkrData } from './reconciliation';
import { isOption, type ClassValuation } from './fundValuation';
import { QTY_EPSILON, type Allocation, type FundHolding, type Grouping, type Strategy } from './analytics';

export interface Balance {
  asOf: string;
  nav: number;
  cash: number;
  holdingsValue: number;
  other: number;
  redemptionsPayable: number;
  chargesPayable: number;
  classesMissing: number;
}

export interface Exposure {
  long: number;
  short: number;
  gross: number;
  net: number;
  optionsLong: number;
  optionsShort: number;
  optionCount: number;
}

export interface Bucket { key: string; label: string; net: number; gross: number; tone?: 'cash' | 'warn' | 'muted'; target?: number | null }

export function fundBalance(valuations: ClassValuation[]): Balance | null {
  const lasts = valuations.filter(hasIbkrData).map((v) => v.months[v.months.length - 1]).filter(Boolean);
  if (!lasts.length) return null;
  const latestMonth = lasts.reduce((m, x) => (x.month > m ? x.month : m), '');
  const current = lasts.filter((m) => m.month === latestMonth);
  const sum = (fn: (m: typeof current[number]) => number) => current.reduce((s, m) => s + fn(m), 0);
  const nav = sum((m) => m.accountValue);
  const cash = sum((m) => m.cash);
  const holdingsValue = sum((m) => m.holdingsValue);
  return {
    asOf: current.reduce((d, m) => (m.date > d ? m.date : d), ''),
    nav, cash, holdingsValue, other: nav - cash - holdingsValue,
    redemptionsPayable: sum((m) => m.redemptionsPayable),
    chargesPayable: sum((m) => m.chargesPayable),
    classesMissing: lasts.length - current.length,
  };
}

export function exposureOf(holdings: FundHolding[]): Exposure {
  const e: Exposure = { long: 0, short: 0, gross: 0, net: 0, optionsLong: 0, optionsShort: 0, optionCount: 0 };
  for (const h of holdings) {
    const opt = isOption(h.assetCategory, h.symbol);
    if (opt) {
      e.optionCount += 1;
      if (h.marketValue >= 0) e.optionsLong += h.marketValue; else e.optionsShort += h.marketValue;
    } else if (h.marketValue >= 0) e.long += h.marketValue;
    else e.short += h.marketValue;
    e.gross += Math.abs(h.marketValue);
    e.net += h.marketValue;
  }
  return e;
}

function cashBuckets(b: Balance): Bucket[] {
  const out: Bucket[] = [{ key: 'cash', label: b.cash >= 0 ? 'Cash' : 'Borrowed cash (margin loan)', net: b.cash, gross: Math.abs(b.cash), tone: 'cash' }];
  if (Math.abs(b.other) >= 0.5) out.push({ key: 'other', label: 'Accruals and adjustments', net: b.other, gross: Math.abs(b.other), tone: 'muted' });
  return out;
}

function addTo(map: Map<string, Bucket>, key: string, label: string, value: number, extra?: Partial<Bucket>) {
  const cur = map.get(key) ?? { key, label, net: 0, gross: 0, ...extra };
  cur.net += value;
  cur.gross += Math.abs(value);
  map.set(key, cur);
}

const sorted = (m: Map<string, Bucket>) => [...m.values()].sort((a, b) => b.gross - a.gross);

export function byStrategy(holdings: FundHolding[], allocations: Allocation[], strategies: Strategy[], b: Balance): Bucket[] {
  const map = new Map<string, Bucket>();
  for (const s of strategies.filter((x) => x.status === 'active')) map.set(s.id, { key: s.id, label: s.name, net: 0, gross: 0, target: s.target_weight_pct });
  const unallocated = new Map<string, Bucket>();
  for (const h of holdings) {
    const held = Math.abs(h.quantity);
    if (held < QTY_EPSILON) continue;
    const mine = allocations.filter((a) => a.symbol === h.symbol);
    const allocated = mine.reduce((s, a) => s + a.quantity, 0);
    const scale = allocated > QTY_EPSILON ? Math.min(allocated, held) / allocated : 0;
    const perUnit = h.marketValue / held;
    for (const a of mine) {
      const s = strategies.find((x) => x.id === a.strategy_id);
      addTo(map, a.strategy_id, s?.name ?? 'Unknown strategy', a.quantity * scale * perUnit, { target: s?.target_weight_pct ?? null });
    }
    const rest = held - Math.min(allocated, held);
    if (rest > QTY_EPSILON) addTo(unallocated, 'unallocated', 'Unallocated', rest * perUnit, { tone: 'warn' });
  }
  return [...[...map.values()].filter((x) => x.gross > 0 || x.target != null), ...unallocated.values(), ...cashBuckets(b)];
}

export function byGrouping(holdings: FundHolding[], groupings: Grouping[], b: Balance, field: 'asset_class' | 'risk_level' | 'investment_type'): Bucket[] {
  const map = new Map<string, Bucket>();
  for (const h of holdings) {
    const g = groupings.find((x) => x.symbol === h.symbol);
    const raw = field === 'asset_class' ? g?.asset_class || h.assetCategory : field === 'risk_level' ? g?.risk_level : g?.investment_type;
    const unknown = !raw || raw === 'Unrated';
    const label = unknown ? (field === 'risk_level' ? 'Unrated' : 'Unclassified') : raw;
    addTo(map, label, label, h.marketValue, unknown ? { tone: 'warn' } : undefined);
  }
  return [...sorted(map), ...cashBuckets(b)];
}
