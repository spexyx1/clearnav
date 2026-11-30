import { useMemo, useState } from 'react';
import { AlertTriangle, Layers, PieChart, Search, Wallet } from 'lucide-react';
import {
  QTY_EPSILON, money, qty,
  type Allocation, type FundHolding, type Grouping, type Strategy,
} from '../../../lib/analytics';
import { Stat } from '../history/useFunds';
import { Empty, Pill, Section, input } from '../onboarding/ui';
import AllocationEditor from './AllocationEditor';

interface Props {
  tenantId: string; fundId: string; holdings: FundHolding[]; strategies: Strategy[];
  allocations: Allocation[]; groupings: Grouping[]; canEdit: boolean; onChanged: (msg: string) => void;
}

type Status = 'full' | 'partial' | 'none' | 'over' | 'stale';
const STATUS: Record<Status, { label: string; tone: 'green' | 'amber' | 'slate' | 'red' }> = {
  full: { label: 'Fully split', tone: 'green' },
  partial: { label: 'Partly split', tone: 'amber' },
  none: { label: 'Not split', tone: 'slate' },
  over: { label: 'Over-allocated', tone: 'red' },
  stale: { label: 'No longer held', tone: 'red' },
};

export default function AllocationTab({ tenantId, fundId, holdings, strategies, allocations, groupings, canEdit, onChanged }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const rows = useMemo(() => {
    const symbols = [...new Set([...holdings.map((h) => h.symbol), ...allocations.map((a) => a.symbol)])];
    return symbols.map((symbol) => {
      const h = holdings.find((x) => x.symbol === symbol);
      const held = Math.abs(h?.quantity ?? 0);
      const allocated = allocations.filter((a) => a.symbol === symbol).reduce((t, a) => t + a.quantity, 0);
      const status: Status = !h ? 'stale' : allocated - held > QTY_EPSILON ? 'over' : allocated <= QTY_EPSILON ? 'none' : held - allocated > QTY_EPSILON ? 'partial' : 'full';
      return { symbol, h, held, allocated, status, g: groupings.find((x) => x.symbol === symbol) };
    }).sort((a, b) => Math.abs(b.h?.marketValue ?? 0) - Math.abs(a.h?.marketValue ?? 0));
  }, [holdings, allocations, groupings]);

  const buckets = useMemo(() => {
    const byStrategy = new Map<string, number>();
    let unallocated = 0;
    for (const r of rows) {
      if (!r.h || r.held < QTY_EPSILON) continue;
      const perUnit = r.h.marketValue / r.held;
      const mine = allocations.filter((a) => a.symbol === r.symbol);
      const capped = Math.min(r.allocated, r.held);
      const scale = r.allocated > QTY_EPSILON ? capped / r.allocated : 0;
      for (const a of mine) byStrategy.set(a.strategy_id, (byStrategy.get(a.strategy_id) ?? 0) + a.quantity * scale * perUnit);
      unallocated += (r.held - capped) * perUnit;
    }
    const list = strategies.map((s) => ({ id: s.id, name: s.name, value: byStrategy.get(s.id) ?? 0, target: s.target_weight_pct, archived: s.status === 'archived' }))
      .filter((b) => !b.archived || b.value !== 0);
    return { list, unallocated };
  }, [rows, allocations, strategies]);

  const totalValue = holdings.reduce((t, h) => t + h.marketValue, 0);
  const grossValue = holdings.reduce((t, h) => t + Math.abs(h.marketValue), 0);
  const issues = rows.filter((r) => r.status === 'over' || r.status === 'stale').length;
  const unsplit = rows.filter((r) => r.status === 'none' || r.status === 'partial').length;
  const asOf = holdings.reduce((m, h) => (h.asOf > m ? h.asOf : m), '');

  const q = query.trim().toLowerCase();
  const shown = q ? rows.filter((r) => r.symbol.toLowerCase().includes(q)) : rows;
  const current = editing ? rows.find((r) => r.symbol === editing) : undefined;
  const share = (v: number) => (grossValue ? `${((Math.abs(v) / grossValue) * 100).toFixed(2)}%` : '-');

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Stat icon={Layers} label="Holdings" value={String(holdings.length)} note={asOf ? `Latest month ending ${asOf}` : 'No holdings yet'} />
        <Stat icon={Wallet} label="Holdings value" value={money(totalValue)} note="Cash and fund value are on Allocation & exposure" />
        <Stat icon={PieChart} label="Still to split" value={String(unsplit)} note={unsplit ? 'Shown in the Unallocated bucket' : 'Every holding is split'} warn={unsplit > 0} />
        <Stat icon={AlertTriangle} label="Needs fixing" value={String(issues)} note={issues ? 'Over-allocated or no longer held' : 'No problems found'} warn={issues > 0} />
      </div>

      <Section title="By strategy" hint="Value of each strategy's share of holdings. Weights use gross value so short positions are not netted away.">
        <div className="px-5 pb-5 space-y-3">
          {[...buckets.list, { id: 'unallocated', name: 'Unallocated', value: buckets.unallocated, target: null, archived: false }].map((b) => {
            const pct = grossValue ? (Math.abs(b.value) / grossValue) * 100 : 0;
            return (
              <div key={b.id}>
                <div className="flex items-center justify-between text-sm mb-1.5">
                  <span className={b.id === 'unallocated' ? 'text-amber-300' : 'text-slate-200'}>{b.name}</span>
                  <span className="tabular-nums text-slate-400">
                    {money(b.value)} <span className="text-white ml-2">{pct.toFixed(2)}%</span>
                    {b.target !== null && <span className="text-slate-500 ml-2">target {b.target}%</span>}
                  </span>
                </div>
                <div className="relative h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div className={`h-full rounded-full transition-all duration-500 ${b.id === 'unallocated' ? 'bg-amber-400/70' : 'bg-cyan-500'}`} style={{ width: `${Math.min(pct, 100)}%` }} />
                  {b.target !== null && <div className="absolute top-0 h-full w-0.5 bg-white/70" style={{ left: `${Math.min(b.target, 100)}%` }} />}
                </div>
              </div>
            );
          })}
        </div>
      </Section>

      <Section title="Holdings" hint={canEdit ? 'Open a holding to split its quantity across strategies and tag its risk level.' : 'You can view splits. Ask the fund owner for edit access to change them.'}
        action={<div className="relative w-full sm:w-56"><Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a holding" className={`${input} pl-9`} /></div>}>
        {!shown.length ? <Empty>{rows.length ? 'No holdings match your search.' : 'No holdings yet. Connect Interactive Brokers on the Fund Value screen first.'}</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs uppercase tracking-wider text-slate-500 border-y border-slate-700/60">
                  {['Holding', 'Held', 'Split', 'Value', 'Weight', 'Risk', 'Type', 'Status'].map((h, i) => (
                    <th key={h} className={`font-medium px-4 py-2 ${i > 0 && i < 5 ? 'text-right' : 'text-left'} ${i === 0 ? 'pl-5' : ''}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.symbol} onClick={() => canEdit && setEditing(r.symbol)}
                    className={`border-b border-slate-800/60 transition-colors ${canEdit ? 'cursor-pointer hover:bg-slate-800/40' : ''}`}>
                    <td className="pl-5 px-4 py-3">
                      <p className="text-white font-medium">{r.symbol}</p>
                      <p className="text-xs text-slate-500">{r.g?.asset_class || r.h?.assetCategory || '-'}{r.h ? ` · ${r.h.currency}` : ''}</p>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-200">{qty(r.h?.quantity ?? 0)}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-400">{qty(r.allocated)}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-200">{money(r.h?.marketValue ?? 0)}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-400">{share(r.h?.marketValue ?? 0)}</td>
                    <td className="px-4 py-3"><Pill tone={r.g?.risk_level === 'High' ? 'red' : r.g?.risk_level === 'Medium' ? 'amber' : r.g?.risk_level === 'Low' ? 'green' : 'slate'}>{r.g?.risk_level ?? 'Unrated'}</Pill></td>
                    <td className="px-4 py-3 text-slate-400 whitespace-nowrap">{r.g?.investment_type ?? '-'}</td>
                    <td className="px-4 py-3"><Pill tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Pill></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {current && (
        <AllocationEditor tenantId={tenantId} fundId={fundId} symbol={current.symbol} holding={current.h} strategies={strategies}
          allocations={allocations.filter((a) => a.symbol === current.symbol)} grouping={current.g}
          onClose={() => setEditing(null)} onSaved={(m) => { setEditing(null); onChanged(m); }} />
      )}
    </div>
  );
}
